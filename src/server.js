'use strict';
/**
 * «الزعيم» — مدرسة تعليم سواقة
 * سيرفر Node واحد (http مدمج، من غير فريموورك): بيخدم الموقع + الـAPI.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { db, q, DRIVER, ROOT } = require('./db');
const { hashPassword, verifyPassword, newSessionToken, hashToken, newId } = require('./auth');
const { notify } = require('./mail');

const PORT = Number(process.env.PORT || 8090);
const PUBLIC_DIR = path.join(ROOT, 'public');

const cfg = {
  brandName: process.env.BRAND_NAME || 'الزعيم',
  tagline: process.env.BRAND_TAGLINE || 'مدرسة تعليم سواقة',
  phone: process.env.BRAND_PHONE || '',
  address: process.env.BRAND_ADDRESS || '',
  notifyEmail: process.env.NOTIFY_EMAIL || 'oshimaa473@gmail.com',
  resendKey: process.env.RESEND_API_KEY || '',
  mailFrom: process.env.MAIL_FROM || 'الزعيم <onboarding@resend.dev>',
  webhookUrl: process.env.NOTIFY_WEBHOOK_URL || '',
  baseUrl: process.env.BASE_URL || '',
  sessionDays: Number(process.env.SESSION_DAYS || 30),
  maxPerSlot: Number(process.env.MAX_PER_SLOT || 2),
  adminEmail: process.env.ADMIN_EMAIL || '',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminName: process.env.ADMIN_NAME || 'إدارة الزعيم',
};

/* ------------------------------------------------------------------ */
/* أدمن أول تشغيل                                                      */
/* ------------------------------------------------------------------ */
(function seedAdmin() {
  if (!cfg.adminEmail || !cfg.adminPassword) return;
  try {
    const email = cfg.adminEmail.trim().toLowerCase();
    const existing = q.userByEmail(email);
    const p = hashPassword(cfg.adminPassword);
    if (!existing) {
      q.createUser({
        id: newId(),
        name: cfg.adminName,
        email,
        phone: null,
        pass_hash: p.hash,
        salt: p.salt,
        role: 'admin',
      });
      console.log('[seed] حساب الإدارة اتعمل: ' + email);
    } else if (existing.role !== 'admin') {
      db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
    }
  } catch (e) {
    console.error('[seed] حساب الإدارة فشل:', e.message);
  }
})();

/* ------------------------------------------------------------------ */
/* أدوات                                                               */
/* ------------------------------------------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, obj, extra) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign(
    {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    },
    extra || {}
  ));
  res.end(body);
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookieHeader(name, value, maxAgeSeconds) {
  const bits = [name + '=' + encodeURIComponent(value), 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeSeconds !== undefined) bits.push('Max-Age=' + maxAgeSeconds);
  if ((process.env.BASE_URL || '').startsWith('https') || process.env.NODE_ENV === 'production') bits.push('Secure');
  return bits.join('; ');
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > (limit || 100 * 1024)) {
        reject(new Error('body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('bad_json'));
      }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return f || (req.socket && req.socket.remoteAddress) || '';
}

const rate = new Map();
function rateLimited(key, max, windowMs) {
  const now = Date.now();
  const rec = rate.get(key);
  if (!rec || now > rec.reset) {
    rate.set(key, { n: 1, reset: now + windowMs });
    return false;
  }
  rec.n += 1;
  return rec.n > max;
}

function currentUser(req) {
  const cookies = parseCookies(req);
  const tok = cookies.ez_sess;
  if (!tok) return null;
  return q.sessionUser(hashToken(tok));
}

function startSession(res, req, user) {
  const token = newSessionToken();
  const expires = new Date(Date.now() + cfg.sessionDays * 86400 * 1000).toISOString();
  q.createSession({ token_hash: hashToken(token), user_id: user.id, ip: clientIp(req), ua: String(req.headers['user-agent'] || '').slice(0, 200), expires_at: expires });
  res.setHeader('Set-Cookie', cookieHeader('ez_sess', token, cfg.sessionDays * 86400));
  return token;
}

function publicUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, created_at: u.created_at };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function todayCairo() {
  // يوم القاهرة بصيغة YYYY-MM-DD
  const now = new Date();
  const cairo = new Date(now.getTime() + 2 * 3600 * 1000);
  return cairo.toISOString().slice(0, 10);
}

function cleanStr(v, max) {
  return String(v === undefined || v === null ? '' : v).trim().slice(0, max || 200);
}

const STATUS_LABEL = { pending: 'قيد التأكيد', confirmed: 'متأكد', cancelled: 'ملغي', done: 'تم' };

function bookingPayload(b) {
  return {
    id: b.id,
    name: b.name,
    phone: b.phone,
    email: b.email,
    package_code: b.package_code,
    package_name: b.package_name,
    package_lessons: b.package_lessons,
    package_price: b.package_price,
    day: b.day,
    slot: b.slot,
    notes: b.notes,
    status: b.status,
    status_label: STATUS_LABEL[b.status] || b.status,
    created_at: b.created_at,
  };
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */
async function handleApi(req, res, url) {
  const p = url.pathname.replace(/\/+$/, '') || '/api';
  const method = req.method.toUpperCase();
  const ip = clientIp(req);

  if (p === '/api/healthz' && method === 'GET') {
    return sendJson(res, 200, { ok: true, db: DRIVER, ...q.counts() });
  }

  if (p === '/api/brand' && method === 'GET') {
    return sendJson(res, 200, {
      name: cfg.brandName,
      tagline: cfg.tagline,
      phone: cfg.phone,
      address: cfg.address,
      logo: '/img/logo.svg',
      packages: q.packages().map((x) => ({
        code: x.code,
        name: x.name,
        lessons: x.lessons,
        price: x.price_egp,
        description: x.description,
      })),
      slots: q.slots().map((s) => s.time),
      max_per_slot: cfg.maxPerSlot,
    });
  }

  if (p === '/api/me' && method === 'GET') {
    return sendJson(res, 200, { user: publicUser(currentUser(req)) });
  }

  if (p === '/api/register' && method === 'POST') {
    if (rateLimited('reg:' + ip, 8, 15 * 60 * 1000)) return sendJson(res, 429, { error: 'محاولات كتير، جرّب بعد شوية' });
    const body = await readBody(req);
    const name = cleanStr(body.name, 80);
    const email = cleanStr(body.email, 120).toLowerCase();
    const phone = cleanStr(body.phone, 20).replace(/[^\d+]/g, '');
    const password = String(body.password || '');
    if (name.length < 2) return sendJson(res, 400, { error: 'اكتب اسمك' });
    if (!EMAIL_RE.test(email)) return sendJson(res, 400, { error: 'الإيميل مش صح' });
    if (phone.replace(/\D/g, '').length < 10) return sendJson(res, 400, { error: 'رقم الموبايل مش صح' });
    if (password.length < 6) return sendJson(res, 400, { error: 'الباسورد لازم ٦ حروف على الأقل' });
    if (q.userByEmail(email)) return sendJson(res, 409, { error: 'الإيميل ده متسجل قبل كده — سجّل دخول' });

    const p2 = hashPassword(password);
    const user = q.createUser({ id: newId(), name, email, phone, pass_hash: p2.hash, salt: p2.salt, role: 'student' });
    startSession(res, req, user);
    await notify(db, cfg, 'register', { name, phone, email, at: new Date().toISOString(), ip });
    return sendJson(res, 201, { user: publicUser(user) });
  }

  if (p === '/api/login' && method === 'POST') {
    if (rateLimited('login:' + ip, 12, 15 * 60 * 1000)) return sendJson(res, 429, { error: 'محاولات كتير، جرّب بعد شوية' });
    const body = await readBody(req);
    const email = cleanStr(body.email, 120).toLowerCase();
    const password = String(body.password || '');
    const user = q.userByEmail(email);
    if (!user || !verifyPassword(password, user.salt, user.pass_hash)) {
      return sendJson(res, 401, { error: 'الإيميل أو الباسورد غلط' });
    }
    startSession(res, req, user);
    await notify(db, cfg, 'login', { name: user.name, phone: user.phone, email: user.email, at: new Date().toISOString(), ip });
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (p === '/api/logout' && method === 'POST') {
    const cookies = parseCookies(req);
    if (cookies.ez_sess) q.deleteSession(hashToken(cookies.ez_sess));
    res.setHeader('Set-Cookie', cookieHeader('ez_sess', '', 0));
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/availability' && method === 'GET') {
    const day = cleanStr(url.searchParams.get('day'), 10);
    if (!DATE_RE.test(day)) return sendJson(res, 400, { error: 'التاريخ مش صح' });
    const taken = {};
    for (const r of q.takenPerSlot(day)) taken[r.slot] = Number(r.n);
    const slots = q.slots().map((s) => ({
      time: s.time,
      left: Math.max(0, cfg.maxPerSlot - (taken[s.time] || 0)),
    }));
    return sendJson(res, 200, { day, slots });
  }

  if (p === '/api/bookings' && method === 'POST') {
    const user = currentUser(req);
    if (!user) return sendJson(res, 401, { error: 'لازم تسجل دخول الأول' });
    if (rateLimited('book:' + user.id, 10, 60 * 60 * 1000)) return sendJson(res, 429, { error: 'حجوزات كتير في وقت قصير' });
    const body = await readBody(req);
    const pkg = q.packageByCode(cleanStr(body.package_code, 30));
    const day = cleanStr(body.day, 10);
    const slot = cleanStr(body.slot, 5);
    const name = cleanStr(body.name, 80) || user.name;
    const phone = cleanStr(body.phone, 20).replace(/[^\d+]/g, '') || user.phone || '';
    const notes = cleanStr(body.notes, 400);
    if (!pkg) return sendJson(res, 400, { error: 'اختار الباقة' });
    if (!DATE_RE.test(day)) return sendJson(res, 400, { error: 'اختار اليوم' });
    if (day < todayCairo()) return sendJson(res, 400, { error: 'اليوم اللي اخترته عدّى' });
    if (!q.slots().some((s) => s.time === slot)) return sendJson(res, 400, { error: 'اختار الميعاد' });
    if (phone.replace(/\D/g, '').length < 10) return sendJson(res, 400, { error: 'اكتب رقم موبايل صح' });
    const taken = q.takenPerSlot(day).find((r) => r.slot === slot);
    if (taken && Number(taken.n) >= cfg.maxPerSlot) return sendJson(res, 409, { error: 'الميعاد ده اتملى — اختار ميعاد تاني' });
    if (q.duplicateOpen(day, slot, user.id)) return sendJson(res, 409, { error: 'عندك حجز بنفس اليوم والميعاد' });

    const b = q.createBooking({
      id: newId(),
      user_id: user.id,
      name,
      phone,
      email: user.email,
      package_code: pkg.code,
      day,
      slot,
      notes,
      status: 'pending',
    });
    await notify(db, cfg, 'booking_new', {
      name,
      phone,
      email: user.email,
      package: pkg.name + ' (' + pkg.lessons + ' حصص)',
      date: day,
      slot,
      notes,
      status: STATUS_LABEL.pending,
      at: new Date().toISOString(),
    });
    return sendJson(res, 201, { booking: bookingPayload(b) });
  }

  if (p === '/api/bookings' && method === 'GET') {
    const user = currentUser(req);
    if (!user) return sendJson(res, 401, { error: 'لازم تسجل دخول' });
    return sendJson(res, 200, { bookings: q.bookingsForUser(user.id).map(bookingPayload) });
  }

  const cancelMatch = p.match(/^\/api\/bookings\/([\w-]+)\/cancel$/);
  if (cancelMatch && method === 'POST') {
    const user = currentUser(req);
    if (!user) return sendJson(res, 401, { error: 'لازم تسجل دخول' });
    const b = q.bookingById(cancelMatch[1]);
    if (!b) return sendJson(res, 404, { error: 'الحجز مش موجود' });
    if (b.user_id !== user.id && user.role !== 'admin') return sendJson(res, 403, { error: 'ده مش حجزك' });
    if (b.status === 'cancelled') return sendJson(res, 200, { booking: bookingPayload(b) });
    const updated = q.setBookingStatus(b.id, 'cancelled');
    await notify(db, cfg, 'booking_cancelled', {
      name: b.name,
      phone: b.phone,
      package: b.package_name,
      date: b.day,
      slot: b.slot,
      by: user.role === 'admin' ? 'الإدارة' : 'الطالب',
      at: new Date().toISOString(),
    });
    return sendJson(res, 200, { booking: bookingPayload(updated) });
  }

  /* ---------------- بوابة الإدارة ---------------- */
  if (p.startsWith('/api/admin/')) {
    const user = currentUser(req);
    if (!user) return sendJson(res, 401, { error: 'لازم تسجل دخول' });
    if (user.role !== 'admin') return sendJson(res, 403, { error: 'الصفحة دي للإدارة بس' });

    if (p === '/api/admin/bookings' && method === 'GET') {
      return sendJson(res, 200, { bookings: q.allBookings(300).map(bookingPayload) });
    }
    if (p === '/api/admin/stats' && method === 'GET') {
      return sendJson(res, 200, { stats: q.counts() });
    }
    if (p === '/api/admin/notifications' && method === 'GET') {
      return sendJson(res, 200, { notifications: q.notifications(100) });
    }
    if (p === '/api/admin/packages' && method === 'GET') {
      return sendJson(res, 200, { packages: q.packages() });
    }
    const pm = p.match(/^\/api\/admin\/packages\/([\w-]+)$/);
    if (pm && method === 'POST') {
      const body = await readBody(req);
      const raw = body.price === '' || body.price === null || body.price === undefined ? null : Number(body.price);
      if (raw !== null && (!Number.isFinite(raw) || raw < 0)) return sendJson(res, 400, { error: 'السعر مش صح' });
      q.setPackagePrice(pm[1], raw);
      return sendJson(res, 200, { packages: q.packages() });
    }
    const sm = p.match(/^\/api\/admin\/bookings\/([\w-]+)\/status$/);
    if (sm && method === 'POST') {
      const body = await readBody(req);
      const status = cleanStr(body.status, 20);
      if (!STATUS_LABEL[status]) return sendJson(res, 400, { error: 'حالة غير معروفة' });
      const before = q.bookingById(sm[1]);
      if (!before) return sendJson(res, 404, { error: 'الحجز مش موجود' });
      const updated = q.setBookingStatus(sm[1], status);
      await notify(db, cfg, 'booking_status', {
        name: before.name,
        phone: before.phone,
        package: before.package_name,
        date: before.day,
        slot: before.slot,
        status: STATUS_LABEL[status],
        at: new Date().toISOString(),
      });
      return sendJson(res, 200, { booking: bookingPayload(updated) });
    }
    return sendJson(res, 404, { error: 'مش موجود' });
  }

  return sendJson(res, 404, { error: 'مش موجود' });
}

/* ------------------------------------------------------------------ */
/* الملفات الاستاتيكية                                                  */
/* ------------------------------------------------------------------ */
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  if (!path.extname(rel)) rel += '.html';
  const file = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html dir="rtl"><body style="font-family:Tahoma"><h1>الصفحة مش موجودة</h1><a href="/">الرئيسية</a></body></html>');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    };
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  });
}

/* ------------------------------------------------------------------ */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  try {
    if (url.pathname === '/healthz') return sendJson(res, 200, { ok: true, db: DRIVER, ...q.counts() });
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method' });
    return serveStatic(req, res, url);
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (msg === 'bad_json' || msg === 'body_too_large') return sendJson(res, 400, { error: 'الطلب مش سليم' });
    console.error('[server] ' + req.method + ' ' + url.pathname + ' → ' + msg);
    if (!res.headersSent) sendJson(res, 500, { error: 'حصل خطأ في السيرفر' });
  }
});

server.listen(PORT, () => {
  console.log('الزعيم شغال على البورت ' + PORT + ' — قاعدة البيانات: ' + DRIVER);
});

process.on('unhandledRejection', (e) => console.error('[unhandled]', e && e.message));
process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
