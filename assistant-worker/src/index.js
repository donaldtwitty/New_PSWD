/**
 * Glyph chat assistant: a Cloudflare Worker between the website and Claude.
 *
 * The website can't hold an API key (anyone could read it), so the chat
 * widget sends the conversation here. This worker checks the request, adds
 * the business knowledge from knowledge.js, asks Claude, and streams the
 * reply back as plain text.
 *
 * POST /chat   body: { "messages": [{ "role": "user" | "assistant", "content": "..." }] }
 *              reply: text/plain, streamed. If something fails after the reply
 *              has started, the stream ends with ERROR_MARK so the widget can
 *              show a friendly message.
 *
 * POST /auto-reply   body: { "name": "...", "email": "..." }
 *              emails the contact form's confirmation (see auto-reply.js)
 *
 * Settings (wrangler.toml [vars] and secrets):
 *   ANTHROPIC_API_KEY  secret, set with `npx wrangler secret put ANTHROPIC_API_KEY`
 *   RESEND_API_KEY     secret, set with `npx wrangler secret put RESEND_API_KEY`
 *   ALLOWED_ORIGINS    comma-separated sites allowed to use the chat
 *   MOCK               "1" sends canned replies without calling Claude (local testing)
 */
import Anthropic from '@anthropic-ai/sdk';
import { checkVisitor, sendAutoReply } from './auto-reply.js';
import { SYSTEM_PROMPT } from './knowledge.js';

const MODEL = 'claude-opus-5-5';
const ERROR_MARK = '\u0000ERROR';

// Limits that keep one visitor from running up the bill
const MAX_MESSAGES = 20; // about 10 questions per conversation
const MAX_MESSAGE_CHARS = 1500;
const MAX_TOTAL_CHARS = 16000;

export default {
    async fetch(request, env, ctx) {
        const cors = corsHeaders(request, env);
        const url = new URL(request.url);

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
        }
        if (url.pathname === '/auto-reply' && request.method === 'POST') {
            return handleAutoReply(request, env, cors);
        }
        if (url.pathname !== '/chat' || request.method !== 'POST') {
            return reply(404, 'Not found.', cors);
        }
        if (!cors) {
            return reply(403, 'This site is not allowed to use the chat.', null);
        }

        // Per-visitor rate limit (configured in wrangler.toml)
        if (env.CHAT_LIMITER) {
            const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
            const { success } = await env.CHAT_LIMITER.limit({ key: ip });
            if (!success) {
                return reply(429, 'Too many messages. Please wait a minute and try again.', cors);
            }
        }

        let messages;
        try {
            messages = checkMessages((await request.json()).messages);
        } catch (error) {
            return reply(400, error.message || 'Invalid request.', cors);
        }

        const { readable, writable } = new TransformStream();
        const writer = writable.getWriter();
        const encoder = new TextEncoder();
        const write = (text) => writer.write(encoder.encode(text));

        const work =
            env.MOCK === '1' ? mockReply(messages, write) : claudeReply(messages, env, write);
        ctx.waitUntil(
            work
                .catch((error) => {
                    console.error('Chat failed:', error);
                    return write(ERROR_MARK);
                })
                .finally(() => writer.close())
        );

        return new Response(readable, {
            headers: {
                ...cors,
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-store',
            },
        });
    },
};

async function handleAutoReply(request, env, cors) {
    if (!cors) {
        return reply(403, 'This site is not allowed to use the auto reply.', null);
    }
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const limits = [
        [env.REPLY_LIMITER, ip],
        [env.REPLY_TOTAL_LIMITER, 'all'],
    ];
    for (const [limiter, key] of limits) {
        // No limiter means no sending, so a config mistake can't open this up
        if (!limiter || !(await limiter.limit({ key })).success) {
            return reply(429, 'Too many requests.', cors);
        }
    }

    let visitor;
    try {
        visitor = checkVisitor(await request.json());
    } catch (error) {
        return reply(400, 'Invalid request.', cors);
    }
    try {
        await sendAutoReply(visitor, env);
    } catch (error) {
        console.error('Auto reply failed:', error.message);
        return reply(502, 'The auto reply was not sent.', cors);
    }
    return reply(202, 'OK', cors);
}

async function claudeReply(messages, env, write) {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });

    const stream = client.beta.messages.stream({
        model: MODEL,
        max_tokens: 2000,
        // Short front-desk answers don't need deep thinking
        output_config: { effort: 'low' },
        // If Claude declines on a safety rule, the API retries on a fallback model
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        messages,
    });

    let wroteText = false;
    for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            wroteText = true;
            await write(event.delta.text);
        }
    }

    const final = await stream.finalMessage();
    if (final.stop_reason === 'refusal' || !wroteText) {
        await write(
            (wroteText ? '\n\n' : '') +
                "Sorry, I can't help with that one. For anything about your website, I'm happy to help, or you can reach Donald at info@purposefulsolutionswebdesign.com."
        );
    } else if (final.stop_reason === 'max_tokens') {
        await write('...');
    }
}

/** Canned replies for testing the widget locally without an API key. */
async function mockReply(messages, write) {
    const question = messages[messages.length - 1].content.toLowerCase();
    let text =
        "I'm Glyph, running in test mode, so this is a sample answer. Donald builds websites for small businesses, churches and nonprofits. Want to talk it through? Book a free call: https://purposefulsolutionswebdesign.zohobookings.com/5023664000000038010";
    if (/cost|price|how much/.test(question)) {
        text =
            'Test mode answer: Starter starts at $800, Standard is $1,200 to $1,800, and Pro starts at $2,000. You get a fixed quote in writing first. Details: https://purposefulsolutionswebdesign.com/pricing.html';
    }
    for (const word of text.split(/(?<= )/)) {
        await write(word);
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
}

/** Throws with a visitor-friendly message if the conversation isn't usable. */
function checkMessages(messages) {
    if (!Array.isArray(messages) || messages.length === 0) {
        throw new Error('Send at least one message.');
    }
    if (messages.length > MAX_MESSAGES) {
        throw new Error(
            'This chat is getting long. Start a new chat, or book a free call to keep going.'
        );
    }
    let total = 0;
    const clean = messages.map((message, index) => {
        const expected = index % 2 === 0 ? 'user' : 'assistant';
        if (!message || message.role !== expected || typeof message.content !== 'string') {
            throw new Error('Invalid conversation.');
        }
        const content = message.content.trim();
        if (!content) {
            throw new Error('Messages cannot be empty.');
        }
        if (message.role === 'user' && content.length > MAX_MESSAGE_CHARS) {
            throw new Error('That message is too long. Please shorten it.');
        }
        total += content.length;
        return { role: message.role, content };
    });
    if (total > MAX_TOTAL_CHARS) {
        throw new Error(
            'This chat is getting long. Start a new chat, or book a free call to keep going.'
        );
    }
    if (clean[clean.length - 1].role !== 'user') {
        throw new Error('Invalid conversation.');
    }
    return clean;
}

/** CORS headers for an allowed site, or null if the site isn't on the list. */
function corsHeaders(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((item) => item.trim());
    if (!origin || !allowed.includes(origin)) {
        return null;
    }
    return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
    };
}

function reply(status, message, cors) {
    return new Response(message, {
        status,
        headers: { ...(cors || {}), 'Content-Type': 'text/plain; charset=utf-8' },
    });
}
