'use strict';
const S = JSON.parse(sessionStorage.getItem('mc_form') || '{}'); S.symptoms = S.symptoms || [];
const save = () => sessionStorage.setItem('mc_form', JSON.stringify(S));
const IN = ['name', 'age', 'gender', 'phone', 'email', 'date', 'reason', 'concern', 'started', 'other', 'details'];
const STEP1 = ['name', 'age', 'gender', 'phone', 'email', 'date', 'time', 'reason'], STEP2 = ['concern', 'started'];
const SYMS = ['Cough', 'Fever', 'Headache', 'Dizziness', 'Discomfort', 'Others...'];
let step = 1;

// age options
$('#age').append(h('option', { value: '' }, 'Age'), ...Array.from({ length: 121 }, (_, i) => h('option', { value: i }, String(i))));

function showErrors(f = {}) {
  document.querySelectorAll('[data-err]').forEach(p => { p.textContent = f[p.dataset.err] || ''; });
}
function clientCheck(keys) {
  const e = {};
  for (const k of keys) if (S[k] === undefined || S[k] === '') e[k] = 'This field is required.';
  if (!e.phone && !/^[0-9+\-\s()]{7,20}$/.test(S.phone || '')) e.phone = 'Enter a valid phone number.';
  if (!e.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(S.email || '')) e.email = 'Enter a valid email address.';
  if (!e.name && S.name.trim().length < 2) e.name = 'Enter the patient name.';
  return Object.fromEntries(Object.entries(e).filter(([k]) => keys.includes(k)));
}
function go(n) {
  step = n; $('#formErr').textContent = '';
  [1, 2, 3].forEach(i => { $('#p' + i).hidden = i !== n; $('#st' + i).classList.toggle('on', i === n); });
  if (n === 3) renderReview();
  window.scrollTo(0, 0);
}
function symptomList() { return S.symptoms.map(s => s === 'Others...' ? 'Other: ' + (S.other || '').trim() : s).filter(s => s !== 'Other: '); }

// inputs <-> state
for (const id of IN) {
  const el = $('#' + id); if (S[id] !== undefined) el.value = S[id];
  el.addEventListener('input', () => { S[id] = el.value; save(); });
}
$('#date').addEventListener('change', () => { S.time = ''; save(); loadSlots(); });

async function loadDates() {
  try {
    const dates = await api('/dates');
    $('#date').append(...dates.map(d => h('option', { value: d }, new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))));
    if (S.date && dates.includes(S.date)) { $('#date').value = S.date; loadSlots(); } else { S.date = ''; }
  } catch (e) { $('#formErr').textContent = 'Could not load available dates. Is the server running?'; }
}
async function loadSlots() {
  const box = $('#times'); box.replaceChildren();
  if (!S.date) { box.append(h('span', { class: 'sub' }, 'Select a date to see available times.')); return; }
  try {
    const slots = await api('/slots?date=' + S.date);
    for (const s of slots) {
      const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(S.time === s.time), onclick: () => { S.time = s.time; save(); [...box.children].forEach(c => c.setAttribute('aria-pressed', String(c === b))); } }, h('span', {}, s.time), h('small', {}, s.full ? '\u{1F512} Full' : s.past ? 'Passed' : s.left + ' left'));
      b.classList.add(s.available ? 'avail' : s.full ? 'full' : 'past');
      if (!s.available) { b.disabled = true; b.title = s.full ? 'Fully booked' : 'This time has passed'; if (S.time === s.time) S.time = ''; }
      box.append(b);
    }
  } catch (e) { box.append(h('span', { class: 'err' }, e.message)); }
}
function buildSymptoms() {
  const box = $('#symptoms');
  for (const s of SYMS) {
    const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(S.symptoms.includes(s)), onclick: () => {
      const on = !S.symptoms.includes(s); S.symptoms = on ? [...S.symptoms, s] : S.symptoms.filter(x => x !== s);
      b.setAttribute('aria-pressed', String(on)); if (s === 'Others...') { $('#other').hidden = !on; if (on) $('#other').focus(); } save();
    } }, s);
    box.append(b);
  }
  $('#other').hidden = !S.symptoms.includes('Others...');
}
function renderReview() {
  const f = (label, val) => h('div', {}, h('span', { class: 'lbl' }, label), h('div', { class: 'ro' }, val || '-'));
  $('#p3').replaceChildren(
    h('p', { style: 'font-style:italic' }, 'Review your appointment'), h('hr', { class: 'hr' }),
    h('div', { class: 'row' }, f("Patient's Name", S.name), f("Patient's Age", String(S.age)), f("Patient's Gender", S.gender)),
    h('div', { class: 'row' }, f('Phone Number', S.phone), f('Email Address', S.email)),
    h('div', { class: 'row' }, f('Date', S.date && fmtDate(S.date)), f('Time', S.time)),
    f('Additional Details', S.reason), h('hr', { class: 'hr' }),
    f('Main Concern', S.concern), h('div', { class: 'row' }, f('Started...', S.started), f('Symptoms', symptomList().join(', '))), f('Add. Details', S.details),
    h('p', { style: 'font-style:italic;margin-top:18px' }, 'Review your appointment carefully. It cannot be edited once you are queued.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => go(1) }, 'Edit'),
      h('button', { class: 'btn', type: 'button', id: 'confirm', onclick: confirmAppt }, 'Confirm Appointment')));
}
async function confirmAppt() {
  const btn = $('#confirm'); btn.disabled = true; $('#formErr').textContent = '';
  try {
    const { code } = await api('/appointments', { method: 'POST', body: { ...S, symptoms: symptomList() } });
    sessionStorage.removeItem('mc_form'); localStorage.setItem('medicare_code', code); location.href = 'queue.html?code=' + code;
  } catch (e) {
    btn.disabled = false; $('#formErr').textContent = e.message;
    const f = e.fields || {}; const back = Object.keys(f).some(k => STEP1.includes(k)) ? 1 : 2; go(back); showErrors(f); $('#formErr').textContent = e.message;
    if (f.time) loadSlots();
  }
}
$('#next1').onclick = () => { const e = clientCheck(STEP1); showErrors(e); if (!Object.keys(e).length) go(2); };
$('#back2').onclick = () => go(1);
$('#next2').onclick = () => { const e = clientCheck(STEP2); showErrors(e); if (!Object.keys(e).length) go(3); };
$('#st1').onclick = () => go(1);
$('#st2').onclick = () => { const e = clientCheck(STEP1); showErrors(e); if (!Object.keys(e).length) go(2); };
$('#st3').onclick = () => { const e = clientCheck([...STEP1, ...STEP2]); showErrors(e); if (!Object.keys(e).length) go(3); else go(Object.keys(e).some(k => STEP1.includes(k)) ? 1 : 2); };
buildSymptoms(); loadDates();
