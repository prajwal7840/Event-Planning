const { getConfig } = require('../config/env');

const htmlEscape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));

const emailConfigured = ({ email }) => Boolean(email.from && (email.smtp.host ? email.smtp.user && email.smtp.password : email.apiKey));

let smtpTransport = null;
async function sendWithSmtp({ smtp, from, timeoutMs }, payload) {
  if (!smtpTransport) {
    smtpTransport = require('nodemailer').createTransport({ host: smtp.host, port: smtp.port, secure: smtp.port === 465,
      requireTLS: smtp.port !== 465, auth: { user: smtp.user, pass: smtp.password },
      connectionTimeout: timeoutMs, greetingTimeout: timeoutMs, socketTimeout: timeoutMs });
  }
  await smtpTransport.sendMail({ from, to: payload.to, subject: payload.subject, text: payload.text, html: payload.html });
  return { configured: true, sent: true };
}

async function sendEmail(payload) {
  const config = getConfig();
  if (!emailConfigured(config)) return { configured: false };
  if (config.email.smtp.host) return sendWithSmtp(config.email, payload);
  let response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.email.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.email.from, ...payload }),
      signal: AbortSignal.timeout(config.email.timeoutMs)
    });
  } catch (error) {
    if (error.name === 'TimeoutError') throw new Error('Email provider timed out');
    throw error;
  }
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    throw new Error(details.message || `Email provider returned ${response.status}`);
  }
  return { configured: true, sent: true };
}

async function sendInvitation(to, event) {
  const config = getConfig();
  if (!emailConfigured(config)) return { configured: false };
  const date = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${String(event.event_date).slice(0, 10)}T12:00:00Z`));
  const time = String(event.start_time || '').slice(0, 5) || 'To be announced';
  const place = event.venue_name ? `${event.venue_name}${event.venue_address ? `, ${event.venue_address}` : ''}` : 'Location to be announced';
  const name = htmlEscape(event.name);
  const pageUrl = `${getConfig().appBaseUrl}/login?role=invitee`;
  const text = `You're invited to ${event.name} (${event.event_type}) on ${date} at ${time}. Location: ${place}. Open Gather to view the invitation and RSVP: ${pageUrl}`;
  return sendEmail({ to: [to], subject: `You're invited: ${event.name}`, text,
    html: `<main style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:28px;color:#14362a"><p style="color:#ee6c4d;text-transform:uppercase;letter-spacing:.15em">You're invited</p><h1>${name}</h1><p>${htmlEscape(event.event_type || 'Gathering')}</p><p><strong>When:</strong> ${htmlEscape(date)} at ${htmlEscape(time)}</p><p><strong>Where:</strong> ${htmlEscape(place)}</p><p><a href="${htmlEscape(pageUrl)}">Open Gather and RSVP</a></p></main>` });
}

async function sendAccountEmail(to, subject, text, html) { return sendEmail({ to: [to], subject, text, html }); }

module.exports = { sendInvitation, sendAccountEmail };
