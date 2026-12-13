'use strict';
/**
 * «الزعيم» — قاعدة البيانات
 *
 * التخزين: DATABASE_URL (Postgres مستضاف على Neon أو أي Postgres) —
 * ولو مش موجود، SQLite المدمجة في Node للتشغيل المحلي.
 * الاتنين بنفس واجهة الاستعلامات المتزامنة (db.prepare(...).get/run/all)
 * عن طريق جسر pg-sync.js المتنقل من مشروع dmp-platform.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

// تحميل .env محليًا (على Render المتغيرات بتيجي من لوحة الخدمة)
(function loadEnv() {
  const p = path.join(ROOT, '.env');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    if (/^\s*#/.test(line)) continue;
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
})();

const DATABASE_URL = String(process.env.DATABASE_URL || '').trim();
const DRIVER = DATABASE_URL ? 'postgres' : 'sqlite';

let db;
if (DATABASE_URL) {
  const { createPgSync } = require('./pg-sync');
  db = createPgSync(DATABASE_URL);
} else {
  const { DatabaseSync } = require('node:sqlite');
  const dir = String(process.env.DATA_DIR || path.join(ROOT, 'data'));
  fs.mkdirSync(dir, { recursive: true });
  db = new DatabaseSync(path.join(dir, 'elzaeem.db'));
  db.exec('PRAGMA journal_mode = WAL');
}

/** بينفّذ سكربت فيه أكتر من جملة: جملة جملة (عشان Postgres مايقبلش كذا جملة في استعلام واحد) */
function execScript(sql) {
  for (const raw of String(sql).split(/;\s*(?:\r?\n|$)/)) {
    const stmt = raw.trim();
    if (!stmt) continue;
    db.exec(stmt);
  }
}

/* ------------------------------------------------------------------ */
/* المخطط                                                              */
/* ------------------------------------------------------------------ */
execScript(`
CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL UNIQUE,
  phone      TEXT,
  pass_hash  TEXT NOT NULL,
  salt       TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'student',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  ip         TEXT,
  ua         TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS packages (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  lessons     INTEGER NOT NULL,
  price_egp   INTEGER,
  description TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS slots (
  time   TEXT PRIMARY KEY,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS bookings (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  name         TEXT NOT NULL,
  phone        TEXT NOT NULL,
  email        TEXT,
  package_code TEXT NOT NULL,
  day          TEXT NOT NULL,
  slot         TEXT NOT NULL,
  notes        TEXT,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  to_email   TEXT,
  subject    TEXT,
  status     TEXT NOT NULL,
  error      TEXT,
  meta       TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
)
`);

/* ------------------------------------------------------------------ */
/* البيانات الأساسية                                                   */
/* ------------------------------------------------------------------ */
const PACKAGES = [
  ['single', 'حصة تدريب واحدة', 1, null, 'حصة ورا بعضها مع مدرب — مناسبة للتجربة أو مراجعة حاجة معينة'],
  ['pack8', '٨ حصص تدريب', 8, null, 'البداية المعتادة: أساسيات العربية والطريق والركن'],
  ['pack12', '١٢ حصة تدريب', 12, null, 'تدريب أوسع: طريق مفتوح، إشارات، ومواقف صعبة'],
  ['course', 'كورس كامل لحد الاختبار', 16, null, 'كل التدريب المطلوب + تجهيز لاختبار المرور'],
];

const SLOTS = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'];

function seed() {
  for (const p of PACKAGES) {
    const row = db.prepare('SELECT code FROM packages WHERE code = ?').get(p[0]);
    if (!row) {
      db.prepare('INSERT INTO packages (code, name, lessons, price_egp, description, active, sort) VALUES (?,?,?,?,?,1,?)').run(
        p[0], p[1], p[2], p[3], p[4], PACKAGES.indexOf(p)
      );
    }
  }
  for (const t of SLOTS) {
    const row = db.prepare('SELECT time FROM slots WHERE time = ?').get(t);
    if (!row) db.prepare('INSERT INTO slots (time, active) VALUES (?, 1)').run(t);
  }
}
seed();

/* ------------------------------------------------------------------ */
/* استعلامات                                                           */
/* ------------------------------------------------------------------ */
const nowIso = () => new Date().toISOString();

const q = {
  createUser(u) {
    db.prepare(
      'INSERT INTO users (id, name, email, phone, pass_hash, salt, role, created_at) VALUES (?,?,?,?,?,?,?,?)'
    ).run(u.id, u.name, u.email, u.phone || null, u.pass_hash, u.salt, u.role || 'student', nowIso());
    return q.userById(u.id);
  },
  userByEmail(email) {
    return db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(String(email || '').trim());
  },
  userById(id) {
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  },
  createSession(s) {
    db.prepare('INSERT INTO sessions (token_hash, user_id, ip, ua, created_at, expires_at) VALUES (?,?,?,?,?,?)').run(
      s.token_hash, s.user_id, s.ip || null, s.ua || null, nowIso(), s.expires_at
    );
  },
  sessionUser(tokenHash) {
    const s = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash);
    if (!s) return null;
    if (new Date(s.expires_at).getTime() < Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    const u = q.userById(s.user_id);
    return u || null;
  },
  deleteSession(tokenHash) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  },
  packages() {
    return db.prepare('SELECT * FROM packages WHERE active = 1 ORDER BY sort ASC').all();
  },
  packageByCode(code) {
    return db.prepare('SELECT * FROM packages WHERE code = ?').get(code);
  },
  setPackagePrice(code, price) {
    db.prepare('UPDATE packages SET price_egp = ? WHERE code = ?').run(price === null ? null : Math.round(Number(price)), code);
  },
  slots() {
    return db.prepare('SELECT * FROM slots WHERE active = 1 ORDER BY time ASC').all();
  },
  takenPerSlot(day) {
    return db.prepare(
      "SELECT slot, count(*) AS n FROM bookings WHERE day = ? AND status IN ('pending','confirmed') GROUP BY slot"
    ).all(day);
  },
  createBooking(b) {
    db.prepare(
      'INSERT INTO bookings (id, user_id, name, phone, email, package_code, day, slot, notes, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
    ).run(b.id, b.user_id, b.name, b.phone, b.email || null, b.package_code, b.day, b.slot, b.notes || null, b.status || 'pending', nowIso(), nowIso());
    return q.bookingById(b.id);
  },
  bookingById(id) {
    return db.prepare(
      'SELECT b.*, p.name AS package_name, p.lessons AS package_lessons, p.price_egp AS package_price FROM bookings b LEFT JOIN packages p ON p.code = b.package_code WHERE b.id = ?'
    ).get(id);
  },
  duplicateOpen(day, slot, user_id) {
    return db.prepare(
      "SELECT * FROM bookings WHERE day = ? AND slot = ? AND user_id = ? AND status IN ('pending','confirmed')"
    ).get(day, slot, user_id);
  },
  bookingsForUser(user_id) {
    return db.prepare(
      'SELECT b.*, p.name AS package_name, p.lessons AS package_lessons, p.price_egp AS package_price FROM bookings b LEFT JOIN packages p ON p.code = b.package_code WHERE b.user_id = ? ORDER BY b.day DESC, b.slot DESC'
    ).all(user_id);
  },
  allBookings(limit) {
    return db.prepare(
      'SELECT b.*, p.name AS package_name, p.lessons AS package_lessons, p.price_egp AS package_price, u.email AS user_email FROM bookings b LEFT JOIN packages p ON p.code = b.package_code LEFT JOIN users u ON u.id = b.user_id ORDER BY b.created_at DESC LIMIT ?'
    ).all(Number(limit) || 200);
  },
  setBookingStatus(id, status) {
    db.prepare('UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), id);
    return q.bookingById(id);
  },
  notifications(limit) {
    return db.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT ?').all(Number(limit) || 50);
  },
  counts() {
    const one = (sql) => {
      const r = db.prepare(sql).get();
      if (!r) return 0;
      const v = Object.values(r)[0];
      return Number(v) || 0;
    };
    return {
      users: one('SELECT count(*) AS n FROM users'),
      bookings: one('SELECT count(*) AS n FROM bookings'),
      pending: one("SELECT count(*) AS n FROM bookings WHERE status = 'pending'"),
      notifications: one('SELECT count(*) AS n FROM notifications'),
    };
  },
};

module.exports = { db, q, DRIVER, execScript, ROOT };
