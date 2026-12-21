// Sign-up list for the WellRed holiday dinner party, Saturday Jan 2 2027, 6 to 9 PM, at a member's home.
// Free. To get in, everyone brings a new kids' book for a local literacy foundation.
// The address is never public: hosts text it to people on the list.
// POST /api/holiday {action:'join', name, phone, email?, book?}   -> {ok, id, left}
// GET  /api/holiday                                               -> {left, cap, closed}
// GET  /api/holiday?key=PASSCODE                                  -> {spots, cap, left, reserved}
// POST /api/holiday {action:'texted'|'remove'|'restore'|'note', key, id, ...}
// Storage: the site's Upstash Redis. Host passcode is the Vercel env var HOLIDAY_KEY
// (its own password for this list); falls back to HOST_KEY until HOLIDAY_KEY is set.
import { send } from './_mail.js';

const KEY = 'wellred:event:2026-12-20:holiday';
const SETTINGS_KEY = KEY + ':settings';
const SECRET = process.env.HOLIDAY_KEY || process.env.HOST_KEY || '';
const CAP = 20;
// Meg and Kaitlyn's own seats, counted as taken.
const RESERVED = 2;
// Sign-ups closed Dec 21 2026: all 20 spots booked.
const CLOSES = Date.parse('2026-12-21T17:00:00-05:00');

async function pushAlert(title, message) {
  const topic = (process.env.NTFY_TOPIC || '').trim();
  if (!topic) return;
  try {
    await Promise.race([
      fetch('https://ntfy.sh/' + encodeURIComponent(topic), {
        method: 'POST',
        headers: { Title: title, Tags: 'christmas_tree', Click: 'https://wellred.club/holly-ledger-1220', Priority: 'high' },
        body: message,
      }),
      new Promise((r) => setTimeout(r, 4000)),
    ]);
  } catch (e) {}
}

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const first = (n) => {
  const w = String(n || '').trim().split(/\s+/)[0] || '';
  if (w.length < 2 || /[^A-Za-zÀ-ɏ'\-]/.test(w)) return 'there';
  return w.charAt(0).toUpperCase() + w.slice(1);
};

function guestEmail(s) {
  const text = `Hi ${first(s.name)},

You're on the list for the WellRed holiday dinner party.

Saturday, January 2, 6 to 9 PM
The party is at a member's home, so we'll text you the address before January 2.

Dinner is on us, Meg is cooking. Just bring a new kids' book. We're working with a local literacy foundation this season, and every book goes to kids in South Florida.

If your plans change, just text Meg at 954-806-3579 so someone else can have your spot.

Kaitlyn & Meg
wellred.club`;
  const P = 'margin:0 0 16px;font-size:16px;line-height:1.5;color:#241412';
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#F6EFE3">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6EFE3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FDFAF4;border:1px solid #D39D96;border-radius:16px">
<tr><td style="padding:28px 28px 8px;font-family:Georgia,'Times New Roman',serif">
<p style="margin:0 0 18px;font-size:22px;font-weight:bold;color:#241412">Well<span style="color:#8C1C1C">Red</span></p>
<p style="${P}">Hi ${esc(first(s.name))},</p>
<p style="${P}">You're on the list for the WellRed holiday dinner party.</p>
<p style="${P};background:#F3DCD7;border-radius:12px;padding:14px 16px"><b>Saturday, January 2, 6 to 9 PM</b><br>The party is at a member's home, so we'll text you the address before January 2.</p>
<p style="${P}">Dinner is on us, Meg is cooking. Just bring a new kids' book. We're working with a local literacy foundation this season, and every book goes to kids in South Florida.</p>
<p style="${P}">If your plans change, just text Meg at 954-806-3579 so someone else can have your spot.</p>
<p style="margin:0 0 24px;font-size:16px;color:#241412">Kaitlyn &amp; Meg<br><a href="https://wellred.club" style="color:#8C1C1C">wellred.club</a></p>
</td></tr></table></td></tr></table></body></html>`;
  return { to: s.email, subject: "You're on the list for the WellRed holiday dinner party", text, html };
}

function hostEmail(s, left) {
  const to = (process.env.NOTIFY_TO || '').trim();
  const text = `${s.name} signed up for the holiday party.
Phone: ${s.phone}
Email: ${s.email || 'not given'}
Book: ${s.book || 'not given'}

${left} of ${CAP} spots left.
Host list: https://wellred.club/holly-ledger-1220`;
  return { to, subject: 'Holiday party sign-up: ' + s.name, text };
}

export default async function handler(req, res) {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return res.status(200).json({ error: 'no store configured' });
  res.setHeader('Cache-Control', 'no-store');

  const call = (cmd) => fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  }).then((r) => r.json());

  const load = async () => {
    const r = await call(['HGETALL', KEY]);
    const flat = r.result || [];
    const out = [];
    for (let i = 0; i < flat.length; i += 2) {
      try { out.push(JSON.parse(flat[i + 1])); } catch (e) {}
    }
    out.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
    return out;
  };
  const save = (s) => call(['HSET', KEY, s.id, JSON.stringify(s)]);
  const active = (s) => !s.removed;
  const now = Date.now();

  if (req.method === 'GET') {
    const spots = await load();
    const left = Math.max(0, CAP - RESERVED - spots.filter(active).length);
    if (SECRET && (req.query.key || '') === SECRET) {
      const st = await call(['GET', SETTINGS_KEY]);
      let settings = {};
      try { settings = JSON.parse(st.result || '{}') || {}; } catch (e) {}
      return res.status(200).json({ spots, cap: CAP, left, reserved: RESERVED, settings });
    }
    return res.status(200).json({ left, cap: CAP, closed: now >= CLOSES });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};

  if (body.action === 'join') {
    if (now >= CLOSES) return res.status(403).json({ error: 'closed' });
    const name = String(body.name || '').trim().slice(0, 120);
    const phone = String(body.phone || '').trim().slice(0, 40);
    const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
    const book = String(body.book || '').trim().slice(0, 200);
    if (name.length < 3 || name.indexOf(' ') === -1) return res.status(400).json({ error: 'name' });
    if (phone.replace(/\D/g, '').length < 10) return res.status(400).json({ error: 'phone' });
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'email' });

    const spots = await load();
    const digits = phone.replace(/\D/g, '').slice(-10);
    const taken = spots.filter(active).length + RESERVED;
    const mine = spots.find((s) => active(s) && s.phone.replace(/\D/g, '').slice(-10) === digits);
    if (mine) return res.status(200).json({ ok: true, id: mine.id, again: true, left: Math.max(0, CAP - taken) });
    if (taken >= CAP) return res.status(409).json({ error: 'full', left: 0 });

    const s = {
      id: 'h' + now.toString(36) + Math.random().toString(36).slice(2, 6),
      name, phone, email, book,
      t: new Date(now).toISOString(),
    };
    const left = Math.max(0, CAP - taken - 1);
    await save(s);
    await Promise.all([
      s.email ? send(guestEmail(s)) : null,
      send(hostEmail(s, left)),
      pushAlert('Holiday party sign-up', s.name + ' is in. ' + left + ' of ' + CAP + ' spots left.'),
    ]);
    return res.status(200).json({ ok: true, id: s.id, left });
  }

  if (!SECRET || body.key !== SECRET) return res.status(403).json({ error: 'nope' });
  if (body.action === 'settings') {
    // Host-only details (area, address, host phone numbers). Never public: only returned with the passcode.
    const settings = {
      area: String(body.area || '').trim().slice(0, 200),
      address: String(body.address || '').trim().slice(0, 300),
      hosts: String(body.hosts || '').trim().slice(0, 200),
    };
    await call(['SET', SETTINGS_KEY, JSON.stringify(settings)]);
    return res.status(200).json({ ok: true, settings });
  }
  const spots = await load();
  const s = spots.find((x) => x.id === body.id);
  if (!s) return res.status(404).json({ error: 'not found' });

  if (body.action === 'texted') {
    s.textedAt = body.texted ? new Date(now).toISOString() : null;
  } else if (body.action === 'remove') {
    s.removed = true;
  } else if (body.action === 'restore') {
    s.removed = false;
  } else if (body.action === 'note') {
    s.note = String(body.note || '').trim().slice(0, 300);
  } else {
    return res.status(400).json({ error: 'bad action' });
  }
  await save(s);
  return res.status(200).json({ ok: true, spot: s });
}
