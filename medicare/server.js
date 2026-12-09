'use strict';
// MediCare backend: Node.js built-in http + node:sqlite (no npm packages required).
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const AVG_MIN = 7;                       // estimated minutes per patient
const OPEN = 7 * 60, CLOSE = 17 * 60;    // clinic hours (minutes from midnight), Mon-Sat
const CAP = 5;                           // max active bookings per time slot; the slot locks when full
const DEFAULT_SLOTS = ['7:00 AM','7:30 AM','8:00 AM','8:30 AM','9:00 AM','9:30 AM','10:00 AM','10:30 AM','11:00 AM','11:30 AM',
  '1:00 PM','1:30 PM','2:00 PM','2:30 PM','3:00 PM','3:30 PM','4:00 PM'];
const PUB = path.join(__dirname, 'public');
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'medicare.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, pass TEXT NOT NULL,
  full_name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','nurse','doctor','intern')),
  status TEXT NOT NULL DEFAULT 'offline');
CREATE TABLE IF NOT EXISTS appointments(
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, age INTEGER NOT NULL, gender TEXT NOT NULL,
  phone TEXT NOT NULL, email TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL, reason TEXT NOT NULL,
  concern TEXT NOT NULL, started TEXT, symptoms TEXT, details TEXT, type TEXT NOT NULL DEFAULT 'General',
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK(status IN ('upcoming','waiting','serving','completed','cancelled')),
  arrived_at TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_appt_date ON appointments(date, status);
CREATE TABLE IF NOT EXISTS consultations(
  id INTEGER PRIMARY KEY, appt_id INTEGER UNIQUE NOT NULL REFERENCES appointments(id),
  temperature TEXT, blood_pressure TEXT, pulse TEXT, notes TEXT, assessment TEXT, recommendation TEXT,
  staff_id INTEGER, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS slots(time TEXT PRIMARY KEY, mins INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS inventory(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, category TEXT NOT NULL DEFAULT 'Medicine', units INTEGER NOT NULL DEFAULT 0, low_at INTEGER NOT NULL DEFAULT 50);
CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT, at TEXT NOT NULL);
`);

// ---------- helpers ----------
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const toMin = t => { const [h, m, ap] = t.match(/(\d+):(\d+) (AM|PM)/).slice(1); return ((h % 12) + (ap === 'PM' ? 12 : 0)) * 60 + Number(m); };
const isOpen = () => { const n = new Date(), m = n.getHours() * 60 + n.getMinutes(); return n.getDay() !== 0 && m >= OPEN && m < CLOSE; };
const effStatus = a => { if (a.status !== 'upcoming') return a.status; const t = ymd(new Date()); return a.date === t ? 'pending' : a.date < t ? 'missed' : 'upcoming'; }; // pending = due today, not arrived; missed = past date, never arrived
if (!db.prepare('SELECT 1 FROM slots').get()) { const ins = db.prepare('INSERT INTO slots(time, mins) VALUES(?,?)'); for (const t of DEFAULT_SLOTS) ins.run(t, toMin(t)); }
const getSlots = () => db.prepare('SELECT time FROM slots ORDER BY mins').all().map(r => r.time);
const to12 = m => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m >= 720 ? 'PM' : 'AM'}`;
if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='active'").get()) db.exec('ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
if (!db.prepare('SELECT 1 FROM inventory').get()) {
  const ins = db.prepare('INSERT INTO inventory(name, category, units, low_at) VALUES(?,?,?,?)');
  for (const [n, c, u] of [['Paracetamol', 'Medicine', 120], ['Ibuprofen', 'Medicine', 100], ['Bandage', 'Supply', 30], ['Alcohol', 'Supply', 40], ['Surgical Gloves', 'Supply', 0]]) ins.run(n, c, u, 50);
}
const log = (kind, title, detail = '') => db.prepare('INSERT INTO activity(kind, title, detail, at) VALUES(?,?,?,?)').run(kind, title, detail, new Date().toISOString());
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

function slotsFor(date) {
  const now = new Date(), today = date === ymd(now), nowMin = now.getHours() * 60 + now.getMinutes();
  const used = Object.fromEntries(db.prepare("SELECT time, COUNT(*) n FROM appointments WHERE date=? AND status!='cancelled' GROUP BY time").all(date).map(r => [r.time, r.n]));
  return getSlots().map(time => {
    const n = used[time] || 0, past = today && toMin(time) <= nowMin;
    return { time, booked: n, left: Math.max(CAP - n, 0), full: n >= CAP, past, available: n < CAP && !past };
  });
}
function clinicDates() {
  const out = [], n = new Date();
  for (let i = 0; i < 14; i++) {
    const x = new Date(n.getFullYear(), n.getMonth(), n.getDate() + i);
    if (x.getDay() !== 0 && slotsFor(ymd(x)).some(s => s.available)) out.push(ymd(x));
  }
  return out;
}
function queueInfo(a) {
  const t = ymd(new Date());
  if (a.date !== t) return null;
  if (a.status === 'serving') return { position: 0, ahead: 0, wait: 0, serving: a.code };
  const serving = db.prepare("SELECT code FROM appointments WHERE date=? AND status='serving'").get(t);
  const waiting = db.prepare("SELECT code FROM appointments WHERE date=? AND status='waiting' ORDER BY arrived_at, id").all(t);
  const i = waiting.findIndex(w => w.code === a.code);
  if (i < 0) return null;
  const ahead = i + (serving ? 1 : 0);
  return { position: ahead + 1, ahead, wait: ahead * AVG_MIN, serving: serving ? serving.code : null };
}
function newCode() {
  for (;;) {
    const c = 'A' + String(crypto.randomInt(0, 100000)).padStart(5, '0');
    if (!db.prepare('SELECT 1 FROM appointments WHERE code=?').get(c)) return c;
  }
}
function validate(b) {
  const s = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
  const d = { name: s(b.name, 100), age: Number(b.age), gender: s(b.gender, 20), phone: s(b.phone, 20), email: s(b.email, 120),
    date: s(b.date, 10), time: s(b.time, 10), reason: s(b.reason, 500), concern: s(b.concern, 300), started: s(b.started, 40),
    symptoms: Array.isArray(b.symptoms) ? b.symptoms.map(x => s(x, 40)).filter(Boolean).slice(0, 8).join(', ') : '', details: s(b.details, 1000) };
  const e = {};
  if (d.name.length < 2) e.name = 'Enter the patient name.';
  if (!Number.isInteger(d.age) || d.age < 0 || d.age > 120) e.age = 'Select a valid age.';
  if (!['Male', 'Female', 'Other'].includes(d.gender)) e.gender = 'Select a gender.';
  if (!/^[0-9+\-\s()]{7,20}$/.test(d.phone)) e.phone = 'Enter a valid phone number.';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) e.email = 'Enter a valid email address.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || d.date < ymd(new Date()) || new Date(d.date + 'T00:00:00').getDay() === 0) e.date = 'Choose a clinic day (Mon-Sat) from today onward.';
  if (!getSlots().includes(d.time)) e.time = 'Select a time.';
  if (!d.reason) e.reason = 'Describe your reason for visit.';
  if (!d.concern) e.concern = 'Enter your main concern.';
  if (!d.started) e.started = 'Select when it started.';
  return { d, e };
}

// ---------- auth ----------
const sessions = new Map(); // token -> { user, exp }  (cleared when the server restarts)
const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
const verifyPw = (pw, stored) => { const [salt, h] = stored.split(':'); return crypto.timingSafeEqual(crypto.scryptSync(pw, salt, 64), Buffer.from(h, 'hex')); };
if (!db.prepare('SELECT 1 FROM users').get()) {
  const pw = process.env.ADMIN_PASSWORD || 'medicare2026';
  const ins = db.prepare('INSERT INTO users(username, pass, full_name, role) VALUES(?,?,?,?)');
  for (const [u, n, r] of [['admin', 'Administrator', 'admin'], ['anna', 'Anna Apelin', 'nurse'], ['jaime', 'Jaime Jacinto', 'doctor'], ['jess', 'Jess Abellana', 'intern']])
    ins.run(u, hashPw(pw), n, r);
}
const hits = new Map();
function limited(ip, key, max) {
  const k = key + ip, n = Date.now(), a = (hits.get(k) || []).filter(t => n - t < 60000);
  a.push(n); hits.set(k, a); return a.length > max;
}
const cookies = req => Object.fromEntries((req.headers.cookie || '').split('; ').filter(Boolean).map(s => { const i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1)]; }));
function sessionUser(req) {
  const s = sessions.get(cookies(req).sid);
  if (!s || s.exp < Date.now()) return null;
  s.seen = Date.now();
  return s.user;
}

// ---------- routes ----------
const routes = [];
const add = (method, pattern, handler, auth = false) =>
  routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, auth });
const text = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';

add('GET', '/api/clinic', (req, res) => {
  const t = ymd(new Date());
  const n = db.prepare("SELECT COUNT(*) n FROM appointments WHERE date=? AND status='waiting'").get(t).n;
  send(res, 200, { open: isOpen(), waiting: n, waitMins: n * AVG_MIN });
});
add('GET', '/api/dates', (req, res) => send(res, 200, clinicDates()));
add('GET', '/api/slots', (req, res, c) => {
  const date = c.url.searchParams.get('date') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { error: 'Invalid date.' });
  send(res, 200, slotsFor(date));
});
add('POST', '/api/appointments', (req, res, c) => {
  const { d, e } = validate(c.body);
  if (Object.keys(e).length) return send(res, 400, { error: 'Please correct the highlighted fields.', fields: e });
  const sl = slotsFor(d.date).find(s => s.time === d.time);
  if (!sl || !sl.available) return send(res, 409, { error: 'That time slot is no longer available.', fields: { time: 'Slot unavailable.' } });
  const code = newCode();
  db.prepare(`INSERT INTO appointments(code,name,age,gender,phone,email,date,time,reason,concern,started,symptoms,details,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(code, d.name, d.age, d.gender, d.phone, d.email, d.date, d.time, d.reason, d.concern, d.started, d.symptoms, d.details, new Date().toISOString());
  log('appointment', 'New Appointment Requested', 'Appointment #' + code);
  send(res, 201, { code });
});
add('GET', '/api/appointments/:code', (req, res, c) => {
  if (limited(c.ip, 'code', 30)) return send(res, 429, { error: 'Too many attempts. Please wait a minute.' });
  const a = db.prepare('SELECT * FROM appointments WHERE code=?').get(c.params.code.toUpperCase());
  if (!a) return send(res, 404, { error: 'Appointment code not found.' });
  send(res, 200, { code: a.code, name: a.name, date: a.date, time: a.time, status: effStatus(a), queue: queueInfo(a) }); // no phone/email on the public endpoint
});

add('POST', '/api/login', (req, res, c) => {
  if (limited(c.ip, 'login', 10)) return send(res, 429, { error: 'Too many attempts. Please wait a minute.' });
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(text(c.body.username, 40).toLowerCase());
  if (!u || !u.active || typeof c.body.password !== 'string' || !verifyPw(c.body.password, u.pass)) return send(res, 401, { error: 'Invalid username or password.' });
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { user: { id: u.id, name: u.full_name, role: u.role }, exp: Date.now() + 8 * 3600e3, seen: Date.now() });
  db.prepare("UPDATE users SET status='online' WHERE id=?").run(u.id);
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800`);
  send(res, 200, { name: u.full_name, role: u.role });
});
add('POST', '/api/logout', (req, res, c) => {
  sessions.delete(cookies(req).sid);
  if (c.user) db.prepare("UPDATE users SET status='offline' WHERE id=?").run(c.user.id);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  send(res, 200, { ok: true });
});
add('GET', '/api/me', (req, res, c) => c.user ? send(res, 200, c.user) : send(res, 401, { error: 'Not logged in.' }));

add('GET', '/api/staff/overview', (req, res) => {
  const t = ymd(new Date()), cnt = s => db.prepare('SELECT COUNT(*) n FROM appointments WHERE date=? AND status=?').get(t, s).n;
  const total = db.prepare("SELECT COUNT(*) n FROM appointments WHERE date=? AND status!='cancelled'").get(t).n;
  const queue = db.prepare("SELECT code, name, time FROM appointments WHERE date=? AND status='waiting' ORDER BY arrived_at, id").all(t);
  const serving = db.prepare("SELECT code, name, time FROM appointments WHERE date=? AND status='serving'").get(t) || null;
  send(res, 200, { total, waiting: cnt('waiting'), completed: cnt('completed'), serving, queue: queue.map(q => ({ ...q })) });
}, true);
add('GET', '/api/staff/appointments', (req, res, c) => {   // scope: today | upcoming (today + future) | all
  const q = '%' + text(c.url.searchParams.get('q') || '', 40) + '%', scope = c.url.searchParams.get('scope') || 'today', t = ymd(new Date());
  const where = scope === 'all' ? '1=1' : scope === 'upcoming' ? "date>=? AND status!='cancelled'" : "date=? AND status!='cancelled'";
  const rows = db.prepare(`SELECT code, name, date, time, type, status FROM appointments WHERE ${where} AND (name LIKE ? OR code LIKE ?) LIMIT 500`).all(...(scope === 'all' ? [] : [t]), q, q);
  const dir = scope === 'all' ? -1 : 1;
  send(res, 200, rows.map(r => ({ ...r, status: effStatus(r) })).sort((a, b) => dir * a.date.localeCompare(b.date) || toMin(a.time) - toMin(b.time)));
}, true);
add('GET', '/api/staff/appointments/:code', (req, res, c) => {
  const a = db.prepare('SELECT * FROM appointments WHERE code=?').get(c.params.code);
  if (!a) return send(res, 404, { error: 'Not found.' });
  const consult = db.prepare('SELECT temperature, blood_pressure, pulse, notes, assessment, recommendation FROM consultations WHERE appt_id=?').get(a.id) || null;
  send(res, 200, { ...a, status: effStatus(a), consultation: consult && { ...consult } });
}, true);

function transition(res, code, from, to, extra = '', anyDate = false) {
  const a = db.prepare('SELECT * FROM appointments WHERE code=?').get(code);
  if (!a) return send(res, 404, { error: 'Not found.' });
  if (!anyDate && a.date !== ymd(new Date())) return send(res, 409, { error: 'Only today\'s appointments can be processed.' });
  if (!from.includes(effStatus(a))) return send(res, 409, { error: `Appointment is ${effStatus(a)}; cannot change to ${to}.` });
  db.prepare(`UPDATE appointments SET status=?${extra} WHERE id=?`).run(to, ...(extra ? [new Date().toISOString()] : []), a.id);
  if (to === 'completed') log('consultation', 'Consultation Completed', 'Appointment #' + a.code);
  if (to === 'cancelled') log('appointment', 'Appointment Cancelled', 'Appointment #' + a.code);
  send(res, 200, { ok: true, status: to });
}
add('POST', '/api/staff/appointments/:code/checkin', (req, res, c) => transition(res, c.params.code, ['pending'], 'waiting', ', arrived_at=?'), true);
add('POST', '/api/staff/queue/:code/call', (req, res, c) => {
  if (db.prepare("SELECT 1 FROM appointments WHERE date=? AND status='serving'").get(ymd(new Date())))
    return send(res, 409, { error: 'Complete the current patient before calling the next one.' });
  transition(res, c.params.code, ['waiting'], 'serving');
}, true);
add('POST', '/api/staff/queue/:code/complete', (req, res, c) => transition(res, c.params.code, ['serving'], 'completed'), true);
add('POST', '/api/staff/appointments/:code/cancel', (req, res, c) => transition(res, c.params.code, ['upcoming', 'pending', 'waiting'], 'cancelled', '', true), true); // frees the time slot
add('GET', '/api/staff/slots', (req, res) => {
  const t = ymd(new Date()), q = db.prepare("SELECT COUNT(*) n FROM appointments WHERE time=? AND date>=? AND status IN ('upcoming','waiting','serving')");
  send(res, 200, getSlots().map(time => ({ time, active: q.get(time, t).n })));
}, true);
add('POST', '/api/admin/slots', (req, res, c) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text(c.body.time, 5));
  const mins = m ? Number(m[1]) * 60 + Number(m[2]) : -1;
  if (mins < OPEN || mins >= CLOSE || Number(m[2]) > 59) return send(res, 400, { error: 'Enter a time within clinic hours (7:00 AM - 4:59 PM).' });
  const time = to12(mins);
  if (db.prepare('SELECT 1 FROM slots WHERE time=?').get(time)) return send(res, 409, { error: `${time} already exists.` });
  db.prepare('INSERT INTO slots(time, mins) VALUES(?,?)').run(time, mins);
  send(res, 201, { time });
}, 'admin');
add('POST', '/api/admin/slots/remove', (req, res, c) => {
  const time = text(c.body.time, 10);
  if (!db.prepare('SELECT 1 FROM slots WHERE time=?').get(time)) return send(res, 404, { error: 'Time slot not found.' });
  if (getSlots().length <= 1) return send(res, 409, { error: 'At least one time slot must remain.' });
  const n = db.prepare("SELECT COUNT(*) n FROM appointments WHERE time=? AND date>=? AND status IN ('upcoming','waiting','serving')").get(time, ymd(new Date())).n;
  if (n) return send(res, 409, { error: `${n} active booking(s) use ${time}. Cancel or complete them first.` });
  db.prepare('DELETE FROM slots WHERE time=?').run(time);
  send(res, 200, { ok: true });
}, 'admin');
add('PUT', '/api/staff/consultations/:code', (req, res, c) => {
  const a = db.prepare('SELECT * FROM appointments WHERE code=?').get(c.params.code);
  if (!a) return send(res, 404, { error: 'Not found.' });
  if (!['serving', 'completed'].includes(a.status)) return send(res, 409, { error: 'Call the patient before saving a consultation.' });
  const b = c.body, v = [text(b.temperature, 20), text(b.blood_pressure, 20), text(b.pulse, 20), text(b.notes, 2000), text(b.assessment, 2000), text(b.recommendation, 2000)];
  db.prepare(`INSERT INTO consultations(appt_id,temperature,blood_pressure,pulse,notes,assessment,recommendation,staff_id,updated_at) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(appt_id) DO UPDATE SET temperature=excluded.temperature, blood_pressure=excluded.blood_pressure, pulse=excluded.pulse,
    notes=excluded.notes, assessment=excluded.assessment, recommendation=excluded.recommendation, staff_id=excluded.staff_id, updated_at=excluded.updated_at`)
    .run(a.id, ...v, c.user.id, new Date().toISOString());
  send(res, 200, { ok: true });
}, true);

// ---------- Milestone 2: records, inventory, staff, admin appointments, reports ----------
const like = v => '%' + text(v || '', 40) + '%';
const dup = err => /UNIQUE/i.test(err.message);
const ROLES = ['admin', 'nurse', 'doctor', 'intern'];
const bad = (res, fields, msg = 'Please correct the highlighted fields.') => send(res, 400, { error: msg, fields });

add('GET', '/api/staff/records', (req, res, c) => {
  const q = like(c.url.searchParams.get('q'));
  send(res, 200, db.prepare(`SELECT a.code, a.name, a.age, a.gender, a.date, a.time, a.concern, c.assessment FROM appointments a
    JOIN consultations c ON c.appt_id = a.id WHERE a.status='completed' AND (a.name LIKE ? OR a.code LIKE ?) ORDER BY a.date DESC, a.id DESC LIMIT 300`).all(q, q).map(r => ({ ...r })));
}, true);

// inventory (status: unavailable = 0 units, low = at or below the item's low-stock level)
const invRow = i => ({ ...i, status: i.units <= 0 ? 'unavailable' : i.units <= i.low_at ? 'low' : 'available' });
function invInput(b) {
  const blank = v => String(v ?? '').trim() === '', e = {};
  const name = text(b.name, 60), category = ['Medicine', 'Equipment', 'Supply'].includes(b.category) ? b.category : 'Medicine';
  const units = blank(b.units) ? NaN : Number(b.units), low_at = blank(b.low_at) ? 50 : Number(b.low_at);
  if (name.length < 2) e.name = 'Enter a name (2+ characters).';
  if (!Number.isInteger(units) || units < 0 || units > 1e6) e.units = 'Units must be a whole number, 0 or more.';
  if (!Number.isInteger(low_at) || low_at < 0 || low_at > 1e6) e.low_at = 'Low-stock level must be a whole number.';
  return { v: { name, category, units, low_at }, e };
}
add('GET', '/api/staff/inventory', (req, res, c) => send(res, 200, db.prepare('SELECT * FROM inventory WHERE name LIKE ? ORDER BY name').all(like(c.url.searchParams.get('q'))).map(invRow)), true);
add('POST', '/api/admin/inventory', (req, res, c) => {
  const { v, e } = invInput(c.body); if (Object.keys(e).length) return bad(res, e);
  try { const r = db.prepare('INSERT INTO inventory(name, category, units, low_at) VALUES(?,?,?,?)').run(v.name, v.category, v.units, v.low_at); log('inventory', 'Inventory Updated', v.name + ' added'); send(res, 201, { id: Number(r.lastInsertRowid) }); }
  catch (err) { if (dup(err)) return send(res, 409, { error: `${v.name} already exists.`, fields: { name: 'Already exists.' } }); throw err; }
}, 'admin');
add('PUT', '/api/admin/inventory/:id', (req, res, c) => {
  const cur = db.prepare('SELECT * FROM inventory WHERE id=?').get(c.params.id); if (!cur) return send(res, 404, { error: 'Item not found.' });
  const { v, e } = invInput({ ...cur, ...c.body }); if (Object.keys(e).length) return bad(res, e);
  try { db.prepare('UPDATE inventory SET name=?, category=?, units=?, low_at=? WHERE id=?').run(v.name, v.category, v.units, v.low_at, cur.id); log('inventory', 'Inventory Updated', v.name + ' updated'); send(res, 200, { ok: true }); }
  catch (err) { if (dup(err)) return send(res, 409, { error: `${v.name} already exists.`, fields: { name: 'Already exists.' } }); throw err; }
}, 'admin');
add('POST', '/api/admin/inventory/:id/remove', (req, res, c) => {
  const cur = db.prepare('SELECT * FROM inventory WHERE id=?').get(c.params.id); if (!cur) return send(res, 404, { error: 'Item not found.' });
  db.prepare('DELETE FROM inventory WHERE id=?').run(cur.id); log('inventory', 'Inventory Updated', cur.name + ' removed'); send(res, 200, { ok: true });
}, 'admin');

// staff management (online = active in the last 5 minutes, sleep = logged in but idle, offline = no session)
const presence = id => { const n = Date.now(); let last = 0; for (const s of sessions.values()) if (s.user.id === id && s.exp > n) last = Math.max(last, s.seen); return !last ? 'offline' : n - last < 300000 ? 'online' : 'sleep'; };
add('GET', '/api/admin/staff', (req, res, c) => {
  const q = like(c.url.searchParams.get('q'));
  send(res, 200, db.prepare("SELECT id, username, full_name, role, active FROM users WHERE full_name LIKE ? OR username LIKE ? ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'nurse' THEN 1 WHEN 'doctor' THEN 2 ELSE 3 END, full_name").all(q, q).map(u => ({ ...u, status: u.active ? presence(u.id) : 'offline' })));
}, 'admin');
add('POST', '/api/admin/staff', (req, res, c) => {
  const b = c.body, username = text(b.username, 30).toLowerCase(), full = text(b.full_name, 60), e = {};
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) e.username = '3-30 letters, numbers, dots, dashes or underscores.';
  if (full.length < 2) e.full_name = 'Enter the staff name.';
  if (!ROLES.includes(b.role)) e.role = 'Select a role.';
  if (typeof b.password !== 'string' || b.password.length < 8) e.password = 'Password must be at least 8 characters.';
  if (Object.keys(e).length) return bad(res, e);
  try { db.prepare('INSERT INTO users(username, pass, full_name, role) VALUES(?,?,?,?)').run(username, hashPw(b.password), full, b.role); log('staff', 'Staff Added', full); send(res, 201, { ok: true }); }
  catch (err) { if (dup(err)) return send(res, 409, { error: 'That username is already taken.', fields: { username: 'Already taken.' } }); throw err; }
}, 'admin');
add('PUT', '/api/admin/staff/:id', (req, res, c) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(c.params.id); if (!u) return send(res, 404, { error: 'Staff member not found.' });
  const b = c.body, e = {}, full = b.full_name === undefined ? u.full_name : text(b.full_name, 60), role = b.role === undefined ? u.role : b.role, active = b.active === undefined ? u.active : (b.active ? 1 : 0);
  const newPw = typeof b.password === 'string' && b.password !== '';
  if (full.length < 2) e.full_name = 'Enter the staff name.';
  if (!ROLES.includes(role)) e.role = 'Select a role.';
  if (b.password !== undefined && b.password !== '' && (typeof b.password !== 'string' || b.password.length < 8)) e.password = 'Password must be at least 8 characters.';
  if (Object.keys(e).length) return bad(res, e);
  if (u.id === c.user.id && (role !== u.role || !active)) return send(res, 409, { error: 'You cannot change your own role or deactivate your own account.' });
  db.prepare('UPDATE users SET full_name=?, role=?, active=? WHERE id=?').run(full, role, active, u.id);
  if (newPw) db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPw(b.password), u.id);
  if (u.id !== c.user.id && (newPw || role !== u.role || !active)) for (const [k, s] of sessions) if (s.user.id === u.id) sessions.delete(k);
  log('staff', 'Staff Updated', full); send(res, 200, { ok: true });
}, 'admin');
add('POST', '/api/me/password', (req, res, c) => {
  if (limited(c.ip, 'pw', 10)) return send(res, 429, { error: 'Too many attempts. Please wait a minute.' });
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(c.user.id), b = c.body;
  if (typeof b.current !== 'string' || !verifyPw(b.current, u.pass)) return bad(res, { current: 'Incorrect password.' }, 'Current password is incorrect.');
  if (typeof b.next !== 'string' || b.next.length < 8) return bad(res, { next: 'At least 8 characters.' }, 'New password must be at least 8 characters.');
  db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPw(b.next), u.id); send(res, 200, { ok: true });
}, true);

// admin appointments (any date, filtered by month) + edit/reschedule
add('GET', '/api/admin/appointments', (req, res, c) => {
  const cur = ymd(new Date()).slice(0, 7), m = c.url.searchParams.get('month') || '', month = /^\d{4}-\d{2}$/.test(m) ? m : cur, q = like(c.url.searchParams.get('q'));
  const months = db.prepare('SELECT DISTINCT substr(date, 1, 7) m FROM appointments').all().map(r => r.m); if (!months.includes(cur)) months.push(cur);
  const rows = db.prepare('SELECT code, name, date, time, type, status FROM appointments WHERE date LIKE ? AND (name LIKE ? OR code LIKE ?) LIMIT 500').all(month + '-%', q, q);
  send(res, 200, { month, months: months.sort().reverse(), rows: rows.map(r => ({ ...r, status: effStatus(r) })).sort((a, b) => b.date.localeCompare(a.date) || toMin(a.time) - toMin(b.time)) });
}, 'admin');
add('PUT', '/api/admin/appointments/:code', (req, res, c) => {
  const a = db.prepare('SELECT * FROM appointments WHERE code=?').get(c.params.code); if (!a) return send(res, 404, { error: 'Appointment not found.' });
  const b = c.body, n = { type: a.type, date: a.date, time: a.time, status: a.status };
  if (b.type !== undefined) { if (!['General', 'Follow-up'].includes(b.type)) return send(res, 400, { error: 'Invalid type.' }); n.type = b.type; }
  if (b.status !== undefined) { if (!['upcoming', 'waiting', 'serving', 'completed', 'cancelled'].includes(b.status)) return send(res, 400, { error: 'Invalid status.' }); n.status = b.status; }
  const moved = (b.date !== undefined && b.date !== a.date) || (b.time !== undefined && b.time !== a.time);
  if (moved) {
    n.date = text(b.date ?? a.date, 10); n.time = text(b.time ?? a.time, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(n.date) || n.date < ymd(new Date()) || new Date(n.date + 'T00:00:00').getDay() === 0) return send(res, 400, { error: 'Choose a clinic day (Mon-Sat) from today onward.' });
    if (!getSlots().includes(n.time)) return send(res, 400, { error: 'Unknown time slot.' });
  }
  if (n.status !== 'cancelled' && (moved || a.status === 'cancelled')) {
    const used = db.prepare("SELECT COUNT(*) n FROM appointments WHERE date=? AND time=? AND status!='cancelled' AND id!=?").get(n.date, n.time, a.id).n;
    if (used >= CAP) return send(res, 409, { error: `${n.time} on ${n.date} is full (${CAP} patients).` });
  }
  if (n.status === 'serving' && db.prepare("SELECT 1 FROM appointments WHERE date=? AND status='serving' AND id!=?").get(n.date, a.id)) return send(res, 409, { error: 'Another patient is already being served.' });
  const arrived = ['waiting', 'serving'].includes(n.status) && !a.arrived_at ? new Date().toISOString() : a.arrived_at;
  db.prepare('UPDATE appointments SET type=?, date=?, time=?, status=?, arrived_at=? WHERE id=?').run(n.type, n.date, n.time, n.status, arrived, a.id);
  log('appointment', 'Appointment Updated', 'Appointment #' + a.code); send(res, 200, { ok: true });
}, 'admin');

// dashboard + reports (clinic week = Monday to Saturday)
function weekRange(offset = 0) {
  const n = new Date(), mon = new Date(n.getFullYear(), n.getMonth(), n.getDate() - ((n.getDay() + 6) % 7) + offset * 7);
  return [ymd(mon), ymd(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 5)), mon];
}
const countRange = (f, t) => { const r = db.prepare("SELECT COUNT(*) total, SUM(status='completed') completed, SUM(status='cancelled') cancelled FROM appointments WHERE date BETWEEN ? AND ?").get(f, t); return { total: r.total, completed: r.completed || 0, cancelled: r.cancelled || 0 }; };
const BLOCKS = [['7 - 9 AM', 420, 540], ['9 - 11 AM', 540, 660], ['11 AM - 1 PM', 660, 780], ['1 - 3 PM', 780, 900], ['3 - 5 PM', 900, 1020]];
const trends = (f, t) => { const rows = db.prepare("SELECT time FROM appointments WHERE date BETWEEN ? AND ? AND status!='cancelled'").all(f, t); return BLOCKS.map(([label, a, b]) => ({ label, n: rows.filter(r => toMin(r.time) >= a && toMin(r.time) < b).length })); };
add('GET', '/api/admin/overview', (req, res) => {
  const [f, t] = weekRange();
  send(res, 200, { week: countRange(f, t), trends: trends(f, t), activity: db.prepare('SELECT kind, title, detail, at FROM activity ORDER BY id DESC LIMIT 8').all().map(a => ({ ...a })) });
}, 'admin');
add('GET', '/api/staff/reports', (req, res, c) => {
  const period = c.url.searchParams.get('period') || 'week', type = c.url.searchParams.get('type') || 'appointments';
  if (type === 'inventory') {
    const items = db.prepare('SELECT * FROM inventory ORDER BY name').all().map(invRow);
    return send(res, 200, { type, cards: [['Items', items.length], ['Low Stock', items.filter(i => i.status === 'low').length], ['Unavailable', items.filter(i => i.status === 'unavailable').length]], chart: { xLabel: 'Medicine / Equipment', yLabel: 'Units', bars: items.map(i => ({ label: i.name, n: i.units })) } });
  }
  const n = new Date(); let from, to, mon, bars, xLabel;
  const live = (f, t) => db.prepare("SELECT date, time FROM appointments WHERE date BETWEEN ? AND ? AND status!='cancelled'").all(f, t);
  if (period === 'today') { from = to = ymd(n); bars = trends(from, to); xLabel = 'Time of Day'; }
  else if (period === 'month') {
    from = ymd(new Date(n.getFullYear(), n.getMonth(), 1)); to = ymd(new Date(n.getFullYear(), n.getMonth() + 1, 0)); const rows = live(from, to);
    bars = [[1, 7], [8, 14], [15, 21], [22, 28], [29, 31]].map(([a, b]) => ({ label: `${a}-${b}`, n: rows.filter(r => Number(r.date.slice(8)) >= a && Number(r.date.slice(8)) <= b).length })); xLabel = 'Days of the Month';
  } else {
    [from, to, mon] = weekRange(period === 'lastweek' ? -1 : 0); const rows = live(from, to);
    bars = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label, i) => { const d = ymd(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i)); return { label, n: rows.filter(r => r.date === d).length }; }); xLabel = 'Clinic Days';
  }
  const k = countRange(from, to);
  send(res, 200, { type, period, from, to, cards: [['Appointments', k.total], ['Completed', k.completed], ['Cancelled', k.cancelled]], chart: { xLabel, yLabel: 'Appointments', bars } });
}, true);

// ---------- static files + server ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon' };
function serveStatic(res, pathname) {
  const f = path.normalize(path.join(PUB, decodeURIComponent(pathname === '/' ? '/index.html' : pathname)));
  if (!f.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(f, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(buf);
  });
}
function readBody(req) {
  return new Promise((ok, no) => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 1e5) { no(new Error('Request too large.')); req.destroy(); } });
    req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch { no(new Error('Invalid JSON.')); } });
  });
}
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return serveStatic(res, url.pathname);
    const route = routes.find(r => r.method === req.method && r.re.test(url.pathname));
    if (!route) return send(res, 404, { error: 'Unknown endpoint.' });
    if (req.method !== 'GET' && !(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'JSON required.' });
    const user = sessionUser(req);
    if (route.auth && !user) return send(res, 401, { error: 'Please log in.' });
    if (route.auth === 'admin' && user.role !== 'admin') return send(res, 403, { error: 'Administrator access required.' });
    const body = req.method === 'GET' ? {} : await readBody(req);
    route.handler(req, res, { url, body, user, ip: req.socket.remoteAddress, params: { ...route.re.exec(url.pathname).groups } });
  } catch (err) {
    if (res.headersSent) return;
    const bad = /JSON|large/.test(err.message);
    if (!bad) console.error(err);
    send(res, bad ? 400 : 500, { error: bad ? err.message : 'Server error.' });
  }
});
if (require.main === module) server.listen(PORT, () => console.log(`MediCare running at http://localhost:${PORT}`));
module.exports = server;
