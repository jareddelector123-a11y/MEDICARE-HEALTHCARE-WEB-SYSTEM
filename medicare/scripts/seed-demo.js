'use strict';
// Adds SAMPLE patients (this week, last week, and today's queue) so reports and dashboards look realistic for a demo.
// It only adds rows - nothing is deleted. Stop the server first.   Usage: node scripts/seed-demo.js --yes
if (!process.argv.includes('--yes')) { console.log('This adds sample appointments to data/medicare.db.\nRun again with --yes to continue:  node scripts/seed-demo.js --yes'); process.exit(0); }
const path = require('node:path'), crypto = require('node:crypto');
require('../server.js');                                    // creates tables if the database is new (does not start listening)
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'medicare.db'));
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const NAMES = ['Dominador Sabino', 'Juan Dela Cruz', 'Jesebel Morato', 'Cardo Dalisay', 'Maria Santos', 'Ramon Reyes', 'Liza Mercado', 'Carlo Bautista', 'Ana Villanueva', 'Pedro Navarro', 'Grace Ocampo', 'Mark Aquino', 'Rosa Castillo', 'Jun Delos Santos', 'Ella Ramos', 'Noel Garcia'];
const SLOTS = db.prepare('SELECT time FROM slots ORDER BY mins').all().map(r => r.time);
let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const code = () => { for (;;) { const c = 'A' + String(crypto.randomInt(0, 100000)).padStart(5, '0'); if (!db.prepare('SELECT 1 FROM appointments WHERE code=?').get(c)) return c; } };
const ins = db.prepare(`INSERT INTO appointments(code,name,age,gender,phone,email,date,time,reason,concern,started,symptoms,details,type,status,arrived_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const cons = db.prepare('INSERT INTO consultations(appt_id,temperature,blood_pressure,pulse,notes,assessment,recommendation,updated_at) VALUES(?,?,?,?,?,?,?,?)');
const used = {}; let added = 0;
function add(date, time, name, status, type = 'General') {
  const k = date + time; if ((used[k] = (used[k] || 0) + 1) > 5) return;
  const c = code(), now = new Date().toISOString(), arrived = ['waiting', 'serving', 'completed'].includes(status) ? now : null;
  const r = ins.run(c, name, 20 + rnd(50), rnd(2) ? 'Male' : 'Female', '0917' + String(1000000 + rnd(8999999)), 'sample@example.com', date, time, 'Check-up', 'Cough and headache', '1-2 days ago', 'Cough, Headache', 'Sample data', type, status, arrived, now);
  if (status === 'completed') cons.run(r.lastInsertRowid, '36.8', '120/80', '72', 'Sample consultation notes.', 'Common cold', 'Rest, fluids, paracetamol as needed.', now);
  added++;
}
const n = new Date(), dow = (n.getDay() + 6) % 7;
for (const wk of [-1, 0]) for (let d = 0; d < 6; d++) {
  const day = new Date(n.getFullYear(), n.getMonth(), n.getDate() - dow + wk * 7 + d); if (ymd(day) >= ymd(n)) continue;
  for (let i = 0, cnt = 5 + rnd(10); i < cnt; i++) add(ymd(day), SLOTS[rnd(SLOTS.length)], NAMES[rnd(NAMES.length)], rnd(10) < 3 ? 'cancelled' : 'completed');
}
const t = ymd(n);   // today's queue, as in the prototype
if (n.getDay() !== 0) { add(t, SLOTS[0], 'Dominador Sabino', 'completed'); add(t, SLOTS[1], 'Juan Dela Cruz', 'waiting'); add(t, SLOTS[2], 'Jesebel Morato', 'upcoming', 'Follow-up'); add(t, SLOTS[3], 'Cardo Dalisay', 'upcoming'); }
const act = db.prepare('INSERT INTO activity(kind, title, detail, at) VALUES(?,?,?,?)'), at = m => new Date(Date.now() - m * 60000).toISOString();
act.run('inventory', 'Inventory Updated', 'Clinic Supplies', at(5)); act.run('consultation', 'Consultation Completed', 'Sample consultation', at(20)); act.run('appointment', 'New Appointment Requested', 'Sample appointment', at(35));
console.log(`Added ${added} sample appointment(s). Start the server with: npm.cmd start`);
