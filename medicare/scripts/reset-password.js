'use strict';
// Usage (stop the server first):
//   node scripts/reset-password.js <username> <new-password>     one account
//   node scripts/reset-password.js --all <new-password>          every account (e.g. medicare2026)
const path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const [who, password] = process.argv.slice(2);
if (!who || !password) { console.error('Usage: node scripts/reset-password.js <username|--all> <new-password>'); process.exit(1); }
if (password.length < 8) { console.error('Password must be at least 8 characters.'); process.exit(1); }

const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'medicare.db'));
const hash = () => { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex'); }; // same format as server.js
if (who === '--all') {
  const users = db.prepare('SELECT id, username FROM users').all(), up = db.prepare('UPDATE users SET pass=? WHERE id=?');
  for (const u of users) up.run(hash(), u.id);
  console.log(`Password updated for ${users.length} account(s): ${users.map(u => u.username).join(', ')}.`);
} else {
  const r = db.prepare('UPDATE users SET pass=? WHERE username=?').run(hash(), who.toLowerCase());
  if (!r.changes) { console.error(`No user named "${who}". Existing usernames: ` + db.prepare('SELECT username FROM users').all().map(u => u.username).join(', ')); process.exit(1); }
  console.log(`Password updated for "${who}".`);
}
console.log('Restart the server (Ctrl+C, then npm.cmd start) so existing logins are cleared.');
