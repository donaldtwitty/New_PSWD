/**
 * Glyph, the AI chat assistant.
 *
 * endpoint is the Cloudflare Worker's /chat address (see assistant-worker/README.md).
 * If it is empty, the chat button and the "Meet Glyph" section are left out of the
 * site entirely.
 *
 * Override it with the ASSISTANT_ENDPOINT environment variable:
 *   - Build without the chat:       $env:ASSISTANT_ENDPOINT = ''; npm start
 *   - Test against the mock worker: $env:ASSISTANT_ENDPOINT = 'http://localhost:8787/chat'
 */
export default {
    name: 'Glyph',
    endpoint:
        process.env.ASSISTANT_ENDPOINT ?? 'https://glyph-assistant.donald-74f.workers.dev/chat',
};
