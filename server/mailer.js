import nodemailer from 'nodemailer';

let transporter = null;
let transporterKey = '';
let tlsFallbackKey = '';

function getCredentials() {
  const user = (process.env.SENDER_EMAIL || '').trim();
  const pass = (process.env.SENDER_PASSWORD || '').replace(/\s+/g, '');
  const isPlaceholder =
    !user ||
    !pass ||
    user === 'your-sender@gmail.com' ||
    pass === 'your-16-char-google-app-password';
  return isPlaceholder ? null : { user, pass };
}

function getTransporter(allowSelfSigned = false) {
  const creds = getCredentials();
  if (!creds) return null;

  const credKey = `${creds.user}:${creds.pass}`;
  const useInsecureTls = allowSelfSigned || tlsFallbackKey === credKey;
  if (allowSelfSigned) tlsFallbackKey = credKey;

  const key = `${credKey}:${useInsecureTls}`;
  if (!transporter || transporterKey !== key) {
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: creds.user,
        pass: creds.pass,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      ...(useInsecureTls ? { tls: { rejectUnauthorized: false } } : {}),
    });
    transporterKey = key;
  }
  return transporter;
}

function formatMailerError(err) {
  const msg = String(err?.message || err || 'Unknown SMTP error');
  if (msg.includes('535') || msg.includes('BadCredentials') || err?.code === 'EAUTH') {
    return 'Gmail SMTP authentication failed (535 BadCredentials). Enable 2-Step Verification on SENDER_EMAIL and set SENDER_PASSWORD in .env to a valid 16-character Google App Password.';
  }
  return msg;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isMailerConfigured() {
  return Boolean(getCredentials());
}

export async function verifySmtpConnection() {
  const tx = getTransporter();
  if (!tx) return { ok: false, reason: 'Gmail SMTP credentials not configured in .env' };
  try {
    await tx.verify();
    return { ok: true, sender: process.env.SENDER_EMAIL.trim() };
  } catch (err) {
    if (String(err.message).includes('self-signed certificate')) {
      try {
        await getTransporter(true).verify();
        return { ok: true, sender: process.env.SENDER_EMAIL.trim(), tlsFallback: true };
      } catch (retryErr) {
        return { ok: false, reason: formatMailerError(retryErr) };
      }
    }
    return { ok: false, reason: formatMailerError(err) };
  }
}

async function sendWithRetry(mailOptions) {
  const tx = getTransporter();
  if (!tx) return { sent: false, error: 'Gmail SMTP not configured in .env' };
  try {
    const info = await tx.sendMail(mailOptions);
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    if (String(err.message).includes('self-signed certificate')) {
      try {
        const info = await getTransporter(true).sendMail(mailOptions);
        return { sent: true, messageId: info.messageId, tlsFallback: true };
      } catch (retryErr) {
        return { sent: false, error: formatMailerError(retryErr) };
      }
    }
    return { sent: false, error: formatMailerError(err) };
  }
}

export async function sendVerificationOtpEmail({ to, fullName, otp, role }) {
  const sender = (process.env.SENDER_EMAIL || '').trim();
  const safeName = escapeHtml(fullName || 'Applicant');
  const safeRole = escapeHtml(role || 'candidate');
  const html = `
    <div style="font-family: Inter, Arial, sans-serif; max-width: 520px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden;">
      <div style="background: #312e81; color: #ffffff; padding: 20px 24px;">
        <h2 style="margin: 0; font-size: 18px;">VeriOffer — Email Verification</h2>
        <p style="margin: 4px 0 0; font-size: 12px; color: #c7d2fe;">Secure Recruitment Offer Trust Platform</p>
      </div>
      <div style="padding: 24px; color: #0f172a; background: #ffffff;">
        <p style="margin-top: 0;">Hi <strong>${safeName}</strong>,</p>
        <p style="font-size: 14px; color: #334155;">
          Thank you for registering as a <strong style="text-transform: uppercase;">${safeRole}</strong> on VeriOffer.
          Use the 6-digit verification code below to verify your email address:
        </p>
        <div style="margin: 20px 0; padding: 16px; text-align: center; background: #eef2ff; border: 1px dashed #6366f1; border-radius: 12px;">
          <span style="font-size: 28px; font-weight: 800; letter-spacing: 6px; color: #312e81;">${otp}</span>
        </div>
        <p style="font-size: 12px; color: #64748b; margin-bottom: 0;">
          This code expires in 15 minutes. If you did not request this, you can safely ignore this email.
        </p>
      </div>
    </div>
  `;

  return sendWithRetry({
    from: `"VeriOffer Security" <${sender}>`,
    to,
    subject: `VeriOffer Verification Code: ${otp}`,
    text: `Hi ${fullName || 'Applicant'}, your VeriOffer verification code is ${otp}. It expires in 15 minutes.`,
    html,
  });
}

export async function sendAlertEmail({ to, subject, heading, bodyText }) {
  if (!to) return { sent: false };
  const sender = (process.env.SENDER_EMAIL || '').trim();
  return sendWithRetry({
    from: `"VeriOffer Trust Network" <${sender}>`,
    to,
    subject,
    text: `${heading}\n\n${bodyText}`,
    html: `
      <div style="font-family: Inter, Arial, sans-serif; max-width: 520px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 14px; padding: 20px;">
        <h3 style="margin-top: 0; color: #312e81;">${escapeHtml(heading)}</h3>
        <p style="font-size: 14px; color: #334155; line-height: 1.5;">${escapeHtml(bodyText)}</p>
        <p style="font-size: 11px; color: #94a3b8; margin-bottom: 0;">Sent via VeriOffer Recruitment Trust Network</p>
      </div>
    `,
  });
}
