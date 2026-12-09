# MediCare Web System

Clinic appointment, queue, records and inventory system. Stack: HTML, CSS, vanilla JavaScript, Node.js (built-in `http`), SQLite (built-in `node:sqlite`). No `npm install` is needed.

## Run (PowerShell, from the project folder)
```powershell
node --version              # must be v22.13 or newer
npm.cmd start               # then open http://localhost:3000   (do not use Live Server)
npm.cmd test                # API smoke tests on a temporary database
npm.cmd run seed-demo       # OPTIONAL: adds sample patients for a demo (stop the server first; deletes nothing)
```

## Staff logins - default password for every account: `medicare2026`
| Username | Role | Menu |
|---|---|---|
| admin | Administrator | Dashboard, Appointments, Staff Management, Edit Inventory, Reports, Time Slots |
| anna | Nurse | Dashboard, Appointments, Records, Check Inventory, Reports |
| jaime | Doctor | same as nurse |
| jess | Intern | same as nurse |

The default is applied only when the database is first created. On an existing database run once (server stopped):
```powershell
node scripts/reset-password.js --all medicare2026
```
Single account: `node scripts/reset-password.js anna "NewPassword"`. Users can also change their own password under the gear icon (Settings).

## Full flow
1. **Patient:** Home -> Make Appointments (1 Details, 2 Pre-Consultation, 3 Review) -> Confirm -> receives code `A#####` -> Queue page (updates every 10 s). Each time slot accepts 5 patients, then locks.
2. **Nurse/Doctor:** Appointments (filter: today / today and upcoming / all dates) -> Check in -> Dashboard: Call -> Patient Notes (vitals, consultation notes, assessment, recommendation) -> Save Consultation -> Complete. Records shows saved consultations; Check Inventory shows stock.
3. **Administrator:** Dashboard (weekly report, trends, recent activity), Appointments (by month, Edit/reschedule/cancel), Staff Management (add users, edit role/permission, reset password, deactivate), Edit Inventory (add/edit/remove), Reports, Time Slots (add/remove times).

## Inventory status rule
Unavailable = 0 units. Low Stock = at or below the item's low-stock level (default 50). Otherwise Available.

## Optional images
Place your photo at `public/img/hero.jpg` for the homepage banner (falls back to a blue gradient).

## Files
`server.js` (API + database) - `public/` (pages, `css/style.css`, `js/`) - `scripts/` (reset-password, seed-demo) - `test/smoke.js` - `data/medicare.db` (created on first start; do not edit by hand).
