'use strict';
const code = (new URLSearchParams(location.search).get('code') || localStorage.getItem('medicare_code') || '').toUpperCase();
let showDetails = false;
function render(a) {
  const q = a.queue, live = a.status === 'waiting' || a.status === 'serving';
  const heading = { upcoming: 'Please visit the clinic at:', pending: 'Please visit the clinic at:', waiting: 'Waiting on queue...', serving: "It's your turn!", completed: 'Consultation completed', cancelled: 'Appointment cancelled', missed: 'Appointment missed' }[a.status];
  const copy = h('button', { class: 'copy', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(a.code); copy.textContent = 'Copied'; } catch { copy.textContent = 'Press Ctrl+C to copy'; } } }, 'Copy');
  const right = live && q
    ? h('div', { class: 'card' }, h('h2', { style: 'text-align:center;font-size:30px' }, 'Your queue'),
        h('div', { class: 'nums' }, h('div', {}, h('b', {}, '#' + (q.position || 'Now')), h('i', {}, 'Current position')), h('div', {}, h('b', {}, String(q.ahead)), h('i', {}, 'Patients ahead of you'))),
        h('p', { style: 'text-align:center' }, q.wait + ' mins. estimated wait'), h('hr', { class: 'hr' }),
        h('h2', { style: 'text-align:center;font-size:30px' }, 'Now Serving'), h('p', { class: 'big', style: 'text-align:center' }, q.serving ? '#' + q.serving : 'No one yet'))
    : h('div', { class: 'card placeholder' }, a.status === 'completed' ? 'Thank you for visiting MediCare.' : 'This tab will open when you arrive at the clinic');
  $('#view').replaceChildren(
    h('div', {}, h('h1', {}, 'Hello! ' + a.name), h('p', { style: 'font-style:italic' }, a.status === 'completed' || a.status === 'cancelled' ? 'Your appointment is closed' : 'Your appointment queue is ongoing')),
    h('div', { class: 'card codecard' }, h('h2', {}, 'Appointment Code'), h('div', { class: 'c' }, '#' + a.code + ' ', copy), h('i', {}, 'Do not forget this code')),
    h('div', {}, h('h2', { style: 'font-size:34px;margin-top:20px' }, heading), h('p', { class: 'big' }, fmtDate(a.date) + ' (' + fmtTime(a.time) + ')'),
      h('p', { class: 'big', style: 'margin:28px 0' }, statusEl(a.status)),
      h('div', {}, h('button', { class: 'btn', type: 'button', onclick: () => { showDetails = !showDetails; render(a); } }, 'Check Appointment'), ' ', h('a', { class: 'btn', href: 'index.html' }, 'Back to Home Page')),
      showDetails ? h('div', { class: 'card', style: 'margin-top:16px' }, h('b', {}, 'Patient: '), a.name, h('br'), h('b', {}, 'Date: '), fmtDate(a.date), h('br'), h('b', {}, 'Time: '), a.time, h('br'), h('b', {}, 'Status: '), (STATUS[a.status] || [])[1]) : null),
    right);
}
async function load() {
  if (!/^A\d{5}$/.test(code)) { $('#view').replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'No appointment selected'), h('p', {}, 'Enter your appointment code on the home page.'), h('a', { class: 'btn', href: 'index.html' }, 'Back to Home Page'))); return; }
  try { render(await api('/appointments/' + code)); }
  catch (e) { if (e.status === 404) { clearInterval(timer); $('#view').replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Appointment not found'), h('p', {}, e.message), h('a', { class: 'btn', href: 'index.html' }, 'Back to Home Page'))); } }
}
const timer = setInterval(load, 10000); load();
