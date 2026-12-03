/**
 * Auto reply for the contact form: emails the visitor to say their request arrived.
 *
 * Web3Forms delivers the request itself, so a failure here never loses a lead.
 *
 * Anyone can type someone else's address into a form, so:
 *   - the wording is fixed, and the visitor's message is never included
 *   - only a plain first name is used, so links or text can't be slipped in
 *   - Resend's Idempotency-Key limits each address to one email per 24 hours
 */
const RESEND_URL = 'https://api.resend.com/emails';
const FROM = 'Purposeful Solutions Web Design <info@purposefulsolutionswebdesign.com>';
const REPLY_TO = 'info@purposefulsolutionswebdesign.com';
const SUBJECT = 'I got your request';
const BOOKING_URL = 'https://purposefulsolutionswebdesign.zohobookings.com/5023664000000038010';

const EMAIL_PATTERN = /^[^\s@<>,;:"()[\]\\]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

/** Returns { name, email }, or throws if the email address isn't usable. */
export function checkVisitor(body) {
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
        throw new Error('Invalid email address.');
    }
    return { email, name: firstName(body.name) };
}

/** The first word of the name, or "there" if it doesn't look like a name. */
export function firstName(value) {
    const word = typeof value === 'string' ? value.trim().split(/\s+/)[0] : '';
    return /^\p{L}[\p{L}\p{M}'’-]{0,24}$/u.test(word) ? word : 'there';
}

export function buildText(name) {
    return `Hi ${name},

Thanks for reaching out to Purposeful Solutions Web Design. I received your request and will reply personally within two business days.

If you'd prefer to talk it through, you can book a free 30-minute call: ${BOOKING_URL}

You can also reply to this email with anything you'd like to add.

Donald C. Twitty, Jr.
Purposeful Solutions Web Design
(915) 704-6261
`;
}

/** The same key for the same mailbox: ignores capitals and "+tag" aliases. */
export async function mailboxKey(email) {
    const at = email.lastIndexOf('@');
    const mailbox = email.slice(0, at).split('+')[0] + email.slice(at);
    const bytes = new TextEncoder().encode(mailbox.toLowerCase());
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return 'auto-reply-' + Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sendAutoReply({ name, email }, env) {
    if (env.MOCK === '1') {
        console.log(`Mock auto reply (not sent)\n\n${buildText(name)}`);
        return;
    }
    const response = await fetch(RESEND_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
            'User-Agent': 'contact-auto-reply/1.0',
            'Idempotency-Key': await mailboxKey(email),
        },
        body: JSON.stringify({
            from: FROM,
            to: [email],
            reply_to: REPLY_TO,
            subject: SUBJECT,
            // Marks this as automatic, so out-of-office replies don't answer it
            headers: { 'Auto-Submitted': 'auto-replied' },
            text: buildText(name),
        }),
    });
    // 409: this address was already emailed in the last 24 hours
    if (!response.ok && response.status !== 409) {
        throw new Error(`Resend returned ${response.status}`);
    }
}
