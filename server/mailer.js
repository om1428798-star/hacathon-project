import nodemailer from 'nodemailer';

let transporter = null;

function getTransporter(allowSelfSigned = false) {
  const user = process.env.SENDER_EMAIL;
  const pass = (process.env.SENDER_PASSWORD || '').replace(/\s+/g, '');
  if (!user || !pass) return null;

  if (!transporter || allowSelfSigned) {
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user,
        pass,
      },
      ...(allowSelfSigned ? { tls: { rejectUnauthorized: false } } : {}),
    });
  }
  return transporter;
}

export function isMailerConfigured() {
  return Boolean(process.env.SENDER_EMAIL && process.env.SENDER_PASSWORD);
}

export async function verifySmtpConnection() {
  const tx = getTransporter();
  if (!tx) return { ok: false, reason: 'Gmail SMTP credentials not configured' };
  try {
    await tx.verify();
    return { ok: true, sender: process.env.SENDER_EMAIL };
  } catch (err) {
    if (String(err.message).includes('self-signed certificate')) {
      try {
        await getTransporter(true).verify();
        return { ok: true, sender: process.env.SENDER_EMAIL, tlsFallback: true };
      } catch (retryErr) {
        return { ok: false, reason: retryErr.message };
      }
    }
    return { ok: false, reason: err.message };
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
        return { sent: false, error: retryErr.message };
      }
    }
    return { sent: false, error: err.message };
  }
}

export async function sendVerificationOtpEmail({ to, fullName, otp, role }) {
  const sender = process.env.SENDER_EMAIL;
  const html = `
    <div style="font-family: Inter, Arial, sans-serif; max-width: 520px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden;">
      <div style="background: #312e81; color: #ffffff; padding: 20px 24px;">
        <h2 style="margin: 0; font-size: 18px;">VeriOffer — Email Verification</h2>
        <p style="margin: 4px 0 0; font-size: 12px; color: #c7d2fe;">Secure Recruitment Offer Trust Platform</p>
      </div>
      <div style="padding: 24px; color: #0f172a; background: #ffffff;">
        <p style="margin-top: 0;">Hi <strong>${fullName}</strong>,</p>
        <p style="font-size: 14px; color: #334155;">
          Thank you for registering as a <strong style="text-transform: uppercase;">${role}</strong> on VeriOffer.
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
    text: `Hi ${fullName}, your VeriOffer verification code is ${otp}. It expires in 15 minutes.`,
    html,
  });
}

export async function sendAlertEmail({ to, subject, heading, bodyText }) {
  if (!to) return { sent: false };
  return sendWithRetry({
    from: `"VeriOffer Trust Network" <${process.env.SENDER_EMAIL}>`,
    to,
    subject,
    text: `${heading}\n\n${bodyText}`,
    html: `
      <div style="font-family: Inter, Arial, sans-serif; max-width: 520px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 14px; padding: 20px;">
        <h3 style="margin-top: 0; color: #312e81;">${heading}</h3>
        <p style="font-size: 14px; color: #334155; line-height: 1.5;">${bodyText}</p>
        <p style="font-size: 11px; color: #94a3b8; margin-bottom: 0;">Sent via VeriOffer Recruitment Trust Network</p>
      </div>
    `,
  });
}
