import nodemailer from 'nodemailer';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// The mail settings, read from the environment first and from the local
// config file second — the same order the sync engine uses.
/**
 * Who sends the mail, and who it lands in.
 *
 * The sending account is **`apirishab@gmail.com`** — the account the project
 * moved to — and the mail lands at **`ateliernextplate@gmail.com`**. They are
 * two different things on purpose, so a business address can send the mail
 * and the alert can arrive wherever the owner watches for it.
 */
export const DEFAULT_SMTP_USER = 'apirishab@gmail.com';
export const DEFAULT_RECIPIENT = 'ateliernextplate@gmail.com';

export function mailConfig() {
  const cfgPath = join(__dirname, '../scripts/petpooja-config.json');
  let cfg = {};
  if (existsSync(cfgPath)) {
    try {
      cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    } catch {}
  }
  return {
    cfg,
    // Where the mail goes. The sending account and the receiving address are
    // two different things: a business address can send the mail to the
    // owner's own inbox, and the owner may want both on the server.
    recipient: process.env.NOTIFICATION_EMAIL || cfg.NOTIFICATION_EMAIL || DEFAULT_RECIPIENT,
    smtpUser: process.env.SMTP_USER || cfg.SMTP_USER,
    smtpPass: process.env.SMTP_PASS || cfg.SMTP_PASS,
    smtpHost: process.env.SMTP_HOST || cfg.SMTP_HOST || 'smtp.gmail.com',
    smtpPort: Number(process.env.SMTP_PORT || cfg.SMTP_PORT || 465),
  };
}

/**
 * The app password, from what Google shows.
 *
 * Google shows an app password as four groups of four — "abcd efgh ijkl
 * mnop" — and the spaces are pasted along with it. They are **not** part of
 * the password, so they are stripped here, the way `setup-smtp-alerts.sh`
 * strips them for the server. Without that, the password is 19 characters
 * long and the mail server refuses it with a message about a login that says
 * nothing about the real cause.
 *
 * @param {string} text what was pasted
 * @returns {string} the password itself
 */
export function appPasswordFrom(text) {
  return String(text || '').replace(/[\r\n \t]/g, '');
}

/**
 * Send a mail. Used by anything that needs to tell the owner something —
 * the compliance reminders, for one.
 *
 * Returns true when the mail went out, and false when it could not be sent
 * (no credentials, or the server refused). A caller that needs to know the
 * difference should read the reason out of the log.
 *
 * @param {{subject: string, html: string, text?: string, to?: string}} message
 * @returns {Promise<boolean>}
 */
export async function sendMail({ subject, html, text = '', to = null }) {
  const { recipient, smtpUser, smtpPass, smtpHost, smtpPort } = mailConfig();
  const toAddress = to || recipient;

  if (!smtpUser || !smtpPass) {
    console.warn('\n⚠️  [Email Skipped]: SMTP credentials (SMTP_USER & SMTP_PASS / App Password) are not configured.');
    console.warn(`   The mail would have gone to: ${toAddress}`);
    return false;
  }

  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: { user: smtpUser, pass: smtpPass },
    });

    await transporter.sendMail({
      from: `"Atelier HR" <${smtpUser}>`,
      to: toAddress,
      subject,
      text: text || undefined,
      html,
    });

    console.log(`📧 Mail sent to ${toAddress}: ${subject}`);
    return true;
  } catch (err) {
    console.error('❌ Failed to send the mail:', err.message);
    return false;
  }
}

/**
 * Is the failure mail switched on?
 *
 * A scheduled run on the office computer sends **its own** mail — one a day,
 * with the whole day's story in it — so the engine's per-run mail would be a
 * second mail for the same thing. `SYNC_FAILURE_EMAIL=off` switches this one
 * off and nothing else.
 *
 * The default is on, so the serverless run is unchanged.
 */
export function failureEmailEnabled() {
  return String(process.env.SYNC_FAILURE_EMAIL ?? '').toLowerCase() !== 'off';
}

/**
 * The failure mail: the sync engine's own, when a report did not come
 * through.
 *
 * @param {{subject?: string, message: string, errorDetails?: string, failedReports?: {name: string, error?: string}[]}} input
 * @returns {Promise<boolean>} true when the mail went out
 */
export async function sendFailureEmail({ subject, message, errorDetails, failedReports = [] }) {
  if (!failureEmailEnabled()) {
    console.log('📧 The failure mail is switched off on this machine (SYNC_FAILURE_EMAIL=off).');
    return false;
  }

  const { recipient, smtpUser, smtpPass, smtpHost, smtpPort } = mailConfig();

  const reportListHtml = failedReports.length > 0
    ? `<h3>Failed Reports / Metrics:</h3><ul>${failedReports.map(r => `<li><b>${r.name}</b>: ${r.error || 'Timed out or not found'}</li>`).join('')}</ul>`
    : '';

  const htmlBody = `
    <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
      <div style="background-color: #dc2626; color: white; padding: 16px 20px;">
        <h2 style="margin: 0; font-size: 20px;">⚠️ Atelier Automated Sync Failure</h2>
      </div>
      <div style="padding: 20px;">
        <p style="font-size: 15px; margin-top: 0;"><b>Time:</b> ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} (IST)</p>
        <p style="font-size: 15px;"><b>Status:</b> ${message}</p>
        ${reportListHtml}
        ${errorDetails ? `<div style="background: #f3f4f6; padding: 12px; border-radius: 6px; font-family: monospace; font-size: 12px; overflow-x: auto; margin-top: 15px;"><b>Error Details:</b><br/>${errorDetails}</div>` : ''}
        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
        <p style="font-size: 12px; color: #6b7280; margin-bottom: 0;">This is an automated alert from Atelier HR & Variable Pay Engine running on the local office computer.</p>
      </div>
    </div>
  `;

  if (!smtpUser || !smtpPass) {
    console.warn('\n⚠️  [Email Alert Skipped]: SMTP credentials (SMTP_USER & SMTP_PASS / App Password) are not configured in petpooja-config.json.');
    console.warn(`   Notification would have been sent to: ${recipient}`);
    return false;
  }

  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass
      }
    });

    await transporter.sendMail({
      from: `"Atelier Sync Engine" <${smtpUser}>`,
      to: recipient,
      subject: subject || `⚠️ Sync Alert: Petpooja & Google Sheets Failed (${new Date().toLocaleDateString('en-IN')})`,
      html: htmlBody
    });

    console.log(`📧 Failure notification email sent to ${recipient}`);
    return true;
  } catch (err) {
    console.error('❌ Failed to send alert email:', err.message);
    return false;
  }
}
