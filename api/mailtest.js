// Temporary check for WellRed email and push alerts. Delete after testing.
// GET /api/mailtest sends one test email to the host addresses in NOTIFY_TO only,
// plus one test push alert, and reports what happened. One run every 2 minutes.
import nodemailer from 'nodemailer';

const mask = (e) => {
  const [u, d] = String(e).split('@');
  return (u ? u[0] : '') + '***@' + (d || '?');
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (url && token) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(['SET', 'wellred:mailtest:lock', '1', 'NX', 'EX', '120']),
    }).then((x) => x.json()).catch(() => ({}));
    if (r.result !== 'OK') return res.status(429).json({ error: 'wait 2 minutes and try again' });
  }

  const user = process.env.SMTP_USER || 'support@wellred.club';
  const pass = process.env.SMTP_PASS || '';
  const to = (process.env.NOTIFY_TO || '').split(',').map((x) => x.trim()).filter(Boolean);
  const out = {
    emailsLive: process.env.EMAILS_LIVE === undefined ? 'missing' : JSON.stringify(process.env.EMAILS_LIVE),
    emailsLiveOk: process.env.EMAILS_LIVE === 'yes',
    smtpUser: user,
    smtpPassLength: pass.length,
    smtpPassHasSpaces: /\s/.test(pass),
    notifyTo: to.map(mask),
    ntfyTopicSet: !!(process.env.NTFY_TOPIC || '').trim(),
  };

  if (!pass || !to.length) {
    out.email = 'not tried: SMTP_PASS or NOTIFY_TO is empty';
  } else {
    try {
      const t = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });
      await Promise.race([
        t.sendMail({
          from: 'WellRed <' + user + '>',
          to: to.join(', '),
          subject: 'WellRed test: sign-up alerts',
          text: 'This is a test from wellred.club. If you got this, sign-up emails can send.',
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout after 10s')), 10000)),
      ]);
      out.email = 'sent';
    } catch (e) {
      out.email = 'failed: ' + String((e && e.message) || e);
    }
  }

  const topic = (process.env.NTFY_TOPIC || '').trim();
  if (topic) {
    try {
      const r = await fetch('https://ntfy.sh/' + encodeURIComponent(topic), {
        method: 'POST',
        headers: { Title: 'WellRed test', Tags: 'christmas_tree' },
        body: 'Test push from wellred.club. If you see this, sign-up alerts reach your phone.',
      });
      out.push = 'ntfy answered ' + r.status;
    } catch (e) {
      out.push = 'failed: ' + String((e && e.message) || e);
    }
  } else {
    out.push = 'not tried: NTFY_TOPIC is empty';
  }

  return res.status(200).json(out);
}
