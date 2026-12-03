# Glyph assistant worker

A Cloudflare Worker that answers the Glyph chat on purposefulsolutionswebdesign.com.
The website sends the conversation here; the worker adds what Glyph knows about the
business (`src/knowledge.js`), asks Claude (`claude-opus-5-5`), and streams the reply back.

The API key lives only in Cloudflare as a secret. It is never in the website or this repo.

## Files

| File               | What it is                                                         |
| ------------------ | ------------------------------------------------------------------ |
| `src/index.js`     | The worker: checks the request, rate-limits, calls Claude, streams |
| `src/knowledge.js` | Glyph's instructions and business facts. Update when prices change |
| `wrangler.toml`    | Worker name, allowed sites, rate limit (15 messages a minute)      |

## Protections

- Only the sites in `ALLOWED_ORIGINS` can use it.
- 15 messages a minute per visitor; at most 20 messages and 1,500 characters per message.
- Replies are short (low effort, `max_tokens` 2000).
- Set a monthly spend limit in the Claude Console as the final backstop.

## Go live (one time)

1. **Claude API key.** At https://platform.claude.com, create an account, add a payment method,
   set a **monthly spend limit** (Settings > Limits, for example $20), and create an API key
   named `glyph-assistant`.
2. **Cloudflare account.** Sign up free at https://dash.cloudflare.com.
3. From this folder, in PowerShell:

    ```powershell
    npm install
    npx wrangler login                          # opens the browser to approve
    npx wrangler secret put ANTHROPIC_API_KEY   # paste the key when asked
    npm run deploy
    ```

    The deploy prints the worker's address, like `https://glyph-assistant.<name>.workers.dev`.

4. In `src/_data/assistant.js` at the repo root, set the default endpoint to that address plus
   `/chat`, then commit and push. The chat button and the "Meet Glyph" section appear on the
   live site after the deploy.

## Contact form auto reply

`POST /auto-reply` (`src/auto-reply.js`) emails people who use the contact form, through Resend.
Web3Forms still delivers the request, so a failed auto reply never loses a lead.

1. In Resend, add the domain, then add the DNS records it shows in Porkbun. Don't change the
   Zoho MX or SPF records on the root domain.
2. Create an API key that can only send, for this domain, if Resend offers that.
3. From this folder: `npx wrangler secret put RESEND_API_KEY`, then `npm run deploy`.

Limits: one email per address per 24 hours, 2 requests a minute per visitor, 10 a minute overall
(per Cloudflare location), plus Resend's free limit of 100 a day. The visitor's message is never
included. Turn it off by building the site with `AUTO_REPLY_ENDPOINT` empty.

## Local testing

- `npm run mock` runs the worker on http://localhost:8787 with canned replies (no key, no cost).
- `npm run dev` gives real answers; first copy `.dev.vars.example` to `.dev.vars` and add the key.
- Start the site with the chat pointed at the local worker, from the repo root:

    ```powershell
    $env:ASSISTANT_ENDPOINT = 'http://localhost:8787/chat'; npm start
    ```

## Updating what Glyph knows

Edit `src/knowledge.js`, then `npm run deploy`. No website change is needed.

## Cost

Each answer sends the business facts plus the conversation to Claude Opus 5.5. Expect roughly
5 to 10 cents per conversation, so about $5 to $10 for 100 conversations a month. Switching
MODEL in src/index.js to claude-haiku-5-5 would cut that by over 90%, with somewhat less polished
answers. Check usage any time in the Claude Console.
