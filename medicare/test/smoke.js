'use strict';
// API smoke test. Starts the server on a temporary database, then walks the full patient -> nurse flow.
const { spawn } = require('node:child_process'), path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const PORT = 3100, BASE = `http://localhost:${PORT}`, DB = path.join(os.tmpdir(), 'medicare-smoke.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });
let pass = 0, fail = 0, cookie = '';
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  -> ' + extra}`); };
async function call(method, url, body, auth = true) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(auth && cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('sid=') && !sc.includes('Max-Age=0')) cookie = sc.split(';')[0];
  return { status: r.status, data: await r.json().catch(() => null), headers: r.headers };
}
(async () => {
  const srv = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT, DB_PATH: DB }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/api/clinic'); break; } catch { await new Promise(r => setTimeout(r, 150)); } }
    const today = new Date(); const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dates = (await call('GET', '/api/dates')).data;
    ok('GET /api/dates returns clinic days', Array.isArray(dates) && dates.length > 0);
    const date = dates[0], slots = (await call('GET', '/api/slots?date=' + date)).data, slot = slots.find(s => s.available);
    ok('GET /api/slots returns available slot', !!slot);

    const good = { name: 'Test Patient', age: 30, gender: 'Female', phone: '09171234567', email: 'test@example.com', date, time: slot.time, reason: 'Check-up', concern: 'Headache', started: 'Today', symptoms: ['Headache', 'Fever'], details: '<b>x</b>' };
    ok('rejects invalid appointment (400 + field errors)', await call('POST', '/api/appointments', { ...good, email: 'bad', age: 500 }).then(r => r.status === 400 && r.data.fields.email && r.data.fields.age));
    ok('rejects past date', await call('POST', '/api/appointments', { ...good, date: '2020-01-01' }).then(r => r.status === 400 && r.data.fields.date));
    const created = await call('POST', '/api/appointments', good);
    ok('creates appointment', created.status === 201 && /^A\d{5}$/.test(created.data.code), JSON.stringify(created));
    const code = created.data.code;
    const pub = await call('GET', '/api/appointments/' + code);
    ok('public lookup works and hides phone/email', pub.status === 200 && pub.data.name === 'Test Patient' && !('phone' in pub.data) && !('email' in pub.data));
    ok('unknown code returns 404', (await call('GET', '/api/appointments/A00000')).status === 404);

    // slot capacity (5 per slot): the 5th booking locks the slot; the 6th must fail; other slots stay available
    const getSlot = async t => (await call('GET', '/api/slots?date=' + date)).data.find(s => s.time === t);
    let s1 = await getSlot(slot.time);
    ok('slot shows 4 left after one booking', s1.left === 4 && !s1.full, JSON.stringify(s1));
    const extra = [];
    for (let i = 0; i < 4; i++) extra.push((await call('POST', '/api/appointments', good)).data.code);
    s1 = await getSlot(slot.time);
    ok('slot is locked at 5 bookings', s1.full && !s1.available && s1.left === 0, JSON.stringify(s1));
    ok('6th booking rejected (409)', (await call('POST', '/api/appointments', good)).status === 409);
    const others = (await call('GET', '/api/slots?date=' + date)).data.filter(s => s.time !== slot.time);
    ok('other time slots remain available', others.some(s => s.available));

    ok('staff endpoint requires login (401)', (await call('GET', '/api/staff/overview', null, false)).status === 401);
    ok('wrong password rejected', (await call('POST', '/api/login', { username: 'anna', password: 'nope' }, false)).status === 401);
    const login = await call('POST', '/api/login', { username: 'anna', password: 'medicare2026' }, false);
    ok('nurse login works + sets HttpOnly cookie', login.status === 200 && /HttpOnly/.test(login.headers.get('set-cookie')) && login.data.role === 'nurse');

    const isToday = date === ymd(today);
    if (isToday) {
      ok('status is pending for a same-day booking', pub.data.status === 'pending');
      ok('cannot call a patient who has not checked in', (await call('POST', `/api/staff/queue/${code}/call`)).status === 409);
      ok('check in -> waiting', (await call('POST', `/api/staff/appointments/${code}/checkin`)).status === 200);
      const w = await call('GET', '/api/appointments/' + code);
      ok('queue position 1, 0 ahead after check-in', w.data.status === 'waiting' && w.data.queue.position === 1 && w.data.queue.ahead === 0, JSON.stringify(w.data));
      ok('notes blocked before patient is called', (await call('PUT', `/api/staff/consultations/${code}`, { notes: 'x' })).status === 409);
      ok('call -> serving', (await call('POST', `/api/staff/queue/${code}/call`)).status === 200);
      ok('save consultation', (await call('PUT', `/api/staff/consultations/${code}`, { temperature: '36.8', blood_pressure: '120/80', pulse: '72', notes: 'n', assessment: 'a', recommendation: 'r' })).status === 200);
      const d = await call('GET', '/api/staff/appointments/' + code);
      ok('consultation persisted', d.data.consultation && d.data.consultation.pulse === '72' && d.data.status === 'serving');
      ok('complete -> completed', (await call('POST', `/api/staff/queue/${code}/complete`)).status === 200);
      const ov = (await call('GET', '/api/staff/overview')).data;
      ok('overview counts completed', ov.completed === 1 && ov.serving === null, JSON.stringify(ov));
    } else {
      console.log('SKIP  same-day queue tests (no slots left today; run again earlier in the day)');
    }
    ok('cancel frees the slot', (await call('POST', `/api/staff/appointments/${extra[0]}/cancel`)).status === 200 && (await getSlot(slot.time)).left === 1 && (await getSlot(slot.time)).available);
    ok('cannot cancel an already cancelled appointment', (await call('POST', `/api/staff/appointments/${extra[0]}/cancel`)).status === 409);
    ok('nurse cannot manage time slots (403)', (await call('POST', '/api/admin/slots', { time: '09:15' })).status === 403);
    await call('POST', '/api/logout');
    ok('admin login', (await call('POST', '/api/login', { username: 'admin', password: 'medicare2026' }, false)).data.role === 'admin');
    const add1 = await call('POST', '/api/admin/slots', { time: '09:15' });
    ok('admin adds a time slot (9:15 AM)', add1.status === 201 && add1.data.time === '9:15 AM', JSON.stringify(add1));
    const ns = await getSlot('9:15 AM'); ok('new slot appears with 5 places', !!ns && ns.left === 5 && !ns.full, JSON.stringify(ns));
    ok('duplicate slot rejected (409)', (await call('POST', '/api/admin/slots', { time: '09:15' })).status === 409);
    ok('slot outside clinic hours rejected (400)', (await call('POST', '/api/admin/slots', { time: '05:00' })).status === 400);
    ok('slot with active bookings cannot be removed (409)', (await call('POST', '/api/admin/slots/remove', { time: slot.time })).status === 409);
    ok('admin removes an unused slot', (await call('POST', '/api/admin/slots/remove', { time: '9:15 AM' })).status === 200);
    ok('removed slot disappears from list', !(await call('GET', '/api/slots?date=' + date)).data.some(s => s.time === '9:15 AM'));

    // ---------------- Milestone 2 ----------------
    const future = dates[dates.length - 1], fs = (await call('GET', '/api/slots?date=' + future)).data.find(s => s.available);
    const fut = await call('POST', '/api/appointments', { ...good, name: 'Future Patient', date: future, time: fs.time });
    ok('future-dated booking created', fut.status === 201, JSON.stringify(fut));
    const upc = (await call('GET', '/api/staff/appointments?scope=upcoming')).data;
    ok('REGRESSION: upcoming list shows future bookings (visibility bug)', upc.some(r => r.code === fut.data.code));
    if (future !== ymd(today)) ok('today-only list excludes the future booking', !(await call('GET', '/api/staff/appointments?scope=today')).data.some(r => r.code === fut.data.code));
    ok('all-dates list shows it', (await call('GET', '/api/staff/appointments?scope=all')).data.some(r => r.code === fut.data.code));
    const am = (await call('GET', '/api/admin/appointments?month=' + future.slice(0, 7))).data;
    ok('REGRESSION: admin month list shows the booking', am.rows.some(r => r.code === fut.data.code) && am.months.includes(future.slice(0, 7)));
    ok('admin edits appointment type', (await call('PUT', '/api/admin/appointments/' + fut.data.code, { type: 'Follow-up' })).status === 200 && (await call('GET', '/api/admin/appointments?month=' + future.slice(0, 7))).data.rows.find(r => r.code === fut.data.code).type === 'Follow-up');
    ok('admin rejects invalid status', (await call('PUT', '/api/admin/appointments/' + fut.data.code, { status: 'bogus' })).status === 400);
    await call('POST', '/api/appointments', good);   // refill the slot to 5/5 (an earlier test cancelled one booking)
    ok('admin cannot reschedule into a full slot (409)', (await call('PUT', '/api/admin/appointments/' + fut.data.code, { date, time: slot.time })).status === 409);
    ok('admin cancels via edit', (await call('PUT', '/api/admin/appointments/' + fut.data.code, { status: 'cancelled' })).status === 200 && (await call('GET', '/api/appointments/' + fut.data.code)).data.status === 'cancelled');

    let inv = (await call('GET', '/api/staff/inventory')).data; const by = n => inv.find(i => i.name === n);
    ok('inventory seeded with statuses (available/low/unavailable)', inv.length >= 5 && by('Ibuprofen').status === 'available' && by('Bandage').status === 'low' && by('Surgical Gloves').status === 'unavailable', JSON.stringify(inv.map(i => [i.name, i.status])));
    const ni = await call('POST', '/api/admin/inventory', { name: 'Test Syrup', category: 'Medicine', units: 10 });
    ok('admin adds inventory item', ni.status === 201);
    ok('duplicate inventory name rejected (409)', (await call('POST', '/api/admin/inventory', { name: 'Test Syrup', units: 1 })).status === 409);
    ok('negative units rejected (400)', (await call('POST', '/api/admin/inventory', { name: 'Bad Item', units: -1 })).status === 400);
    ok('admin edits stock -> status updates', (await call('PUT', '/api/admin/inventory/' + ni.data.id, { units: 200 })).status === 200 && (await call('GET', '/api/staff/inventory?q=Test Syrup')).data[0].status === 'available');
    ok('admin removes inventory item', (await call('POST', `/api/admin/inventory/${ni.data.id}/remove`)).status === 200 && !(await call('GET', '/api/staff/inventory')).data.some(i => i.name === 'Test Syrup'));

    const ov = (await call('GET', '/api/admin/overview')).data;
    ok('admin overview: week counts, 5 trend blocks, activity feed', ov.week.total >= 1 && ov.trends.length === 5 && ov.activity.some(a => a.title === 'New Appointment Requested'), JSON.stringify(ov.week));
    for (const p of ['today', 'week', 'lastweek', 'month']) { const r = (await call('GET', '/api/staff/reports?period=' + p)).data; ok(`report period "${p}" returns cards + bars`, r.cards.length === 3 && r.chart.bars.length >= 5); }
    ok('week report has 6 clinic days (Mon-Sat)', (await call('GET', '/api/staff/reports?period=week')).data.chart.bars.length === 6);
    ok('inventory report works', (await call('GET', '/api/staff/reports?type=inventory')).data.cards[0][0] === 'Items');
    if (isToday) ok('records list shows the completed consultation', (await call('GET', '/api/staff/records')).data.some(r => r.code === code));

    const st = await call('POST', '/api/admin/staff', { username: 'newnurse', full_name: 'New Nurse', role: 'nurse', password: 'medicare2026' });
    ok('admin creates staff account', st.status === 201);
    ok('duplicate username rejected (409)', (await call('POST', '/api/admin/staff', { username: 'newnurse', full_name: 'X Y', role: 'nurse', password: 'medicare2026' })).status === 409);
    ok('short staff password rejected (400)', (await call('POST', '/api/admin/staff', { username: 'another', full_name: 'A B', role: 'nurse', password: 'short' })).status === 400);
    let list = (await call('GET', '/api/admin/staff')).data; const nn = list.find(u => u.username === 'newnurse'), me2 = list.find(u => u.username === 'admin');
    ok('staff list shows presence (admin online, new nurse offline)', me2.status === 'online' && nn.status === 'offline', JSON.stringify(list.map(u => [u.username, u.status])));
    ok('admin cannot demote or deactivate themselves (409)', (await call('PUT', '/api/admin/staff/' + me2.id, { role: 'nurse' })).status === 409 && (await call('PUT', '/api/admin/staff/' + me2.id, { active: false })).status === 409);
    ok('new nurse can log in with medicare2026', (await call('POST', '/api/login', { username: 'newnurse', password: 'medicare2026' }, false)).status === 200);
    ok('new nurse is blocked from staff management (403)', (await call('GET', '/api/admin/staff')).status === 403);
    ok('admin re-login', (await call('POST', '/api/login', { username: 'admin', password: 'medicare2026' }, false)).status === 200);
    ok('admin deactivates the nurse', (await call('PUT', '/api/admin/staff/' + nn.id, { active: false })).status === 200);
    ok('deactivated account cannot log in (401)', (await call('POST', '/api/login', { username: 'newnurse', password: 'medicare2026' }, false)).status === 401);
    ok('wrong current password rejected', (await call('POST', '/api/me/password', { current: 'nope', next: 'brandnew2026' })).status === 400);
    ok('password change works', (await call('POST', '/api/me/password', { current: 'medicare2026', next: 'brandnew2026' })).status === 200 && (await call('POST', '/api/login', { username: 'admin', password: 'brandnew2026' }, false)).status === 200);
    await call('POST', '/api/me/password', { current: 'brandnew2026', next: 'medicare2026' });
    ok('invalid JSON returns 400', await fetch(BASE + '/api/appointments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' }).then(r => r.status === 400));
    ok('non-JSON POST rejected (415)', await fetch(BASE + '/api/appointments', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' }).then(r => r.status === 415));
    ok('serves index.html', await fetch(BASE + '/').then(async r => r.status === 200 && (await r.text()).includes('Your Health, Our Priority')));
    ok('blocks path traversal', await fetch(BASE + '/..%2Fserver.js').then(r => r.status === 403 || r.status === 404));
    ok('server.js not exposed', await fetch(BASE + '/server.js').then(r => r.status === 404));
    ok('logout works', (await call('POST', '/api/logout')).status === 200);
  } catch (e) { fail++; console.log('FAIL  unexpected error:', e); }
  srv.kill(); for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
