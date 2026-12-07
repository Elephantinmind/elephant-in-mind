// Sends email through Cloudflare Email Sending (the send_email binding named EMAIL).

const FRIENDLY = {
  E_SENDER_NOT_VERIFIED: 'The sending address is not verified in Cloudflare Email Sending.',
  E_SENDER_DOMAIN_NOT_AVAILABLE: 'The sending domain is not available in Cloudflare Email Sending.',
  E_SENDER_DOMAIN_NOT_CONFIGURED: 'The sending domain has not been set up in Cloudflare Email Sending yet.',
  E_EMAIL_SENDING_NOT_READY: 'Cloudflare Email Sending is still being set up for this domain. Try again in a few minutes.',
  E_RECIPIENT_NOT_ALLOWED: 'This recipient is not allowed for the current email settings.',
  E_RECIPIENT_PLAN_RESTRICTED: 'The current Cloudflare plan can only email verified addresses. The Workers Paid plan is needed to email participants.',
  E_RECIPIENT_SUPPRESSED: 'Cloudflare is not delivering to this address because earlier mail to it bounced.',
  E_DAILY_LIMIT_EXCEEDED: "Today's email sending limit for this account has been reached.",
  E_RATE_LIMIT_EXCEEDED: 'Too many emails were sent in a short time. Try again shortly.',
  E_CONTENT_TOO_LARGE: 'The email was too large to send.',
  E_ACCOUNT_SUSPENDED: 'Email sending is suspended for this account.',
  E_NO_EMAIL: 'The email binding is not configured.',
};

export const explain = (err) => FRIENDLY[err && err.code] || 'The email service returned an error.';

/**
 * message: { to, bcc?, replyTo?, subject, html, text, attachments? }
 * Returns { messageId }. Throws an Error with a `code` on failure.
 */
export async function sendMail(env, message) {
  if (!env.EMAIL) throw Object.assign(new Error('Email binding is not configured'), { code: 'E_NO_EMAIL' });
  const from = { email: env.FROM_EMAIL, name: env.FROM_NAME || 'Elephant in Mind' };
  return env.EMAIL.send({ from, ...message });
}

export const pdfAttachment = (bytes, filename) => ({
  content: bytes,
  filename,
  type: 'application/pdf',
  disposition: 'attachment',
});
