/**
 * Auto reply for the contact form (see assistant-worker/README.md).
 *
 * endpoint is the Cloudflare Worker's /auto-reply address. If it is empty, no
 * auto reply is requested. Override it with the AUTO_REPLY_ENDPOINT
 * environment variable.
 */
export default {
    endpoint:
        process.env.AUTO_REPLY_ENDPOINT ??
        'https://glyph-assistant.donald-74f.workers.dev/auto-reply',
};
