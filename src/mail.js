'use strict';
/**
 * إشعارات الإيميل.
 *
 * بيتبعت عن طريق Resend (https://resend.com) بـAPI بسيطة من غير أي مكتبة:
 *   POST https://api.resend.com/emails  { from, to, subject, html }
 *
 * لو RESEND_API_KEY مش موجود، الإشعار بيتسجل في جدول notifications بحالة
 * "no_provider" وبيرجع فشل واضح — مش بنسكت ونقول تم.
 *
 * كمان لو NOTIFY_WEBHOOK_URL موجود، بيتبعتله نفس الحدث كـJSON (Slack/Discord/Zapier).
 */

const { newId } = require('./auth');

const RESEND_URL = 'https://api.resend.com/emails';

function esc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** قالب الإيميل — عربي، بسيط، وبيبان في الجيميل من غير صور خارجية */
function wrap(rows, opts) {
  const o = opts || {};
  const brand = o.brand || 'الزعيم';
  const title = o.title || 'إشعار جديد';
  const body = rows
    .map(
      (r) =>
        '<tr><td style="padding:10px 14px;border-bottom:1px solid #E7E1D2;color:#5C6B80;font-size:14px;white-space:nowrap;vertical-align:top">' +
        esc(r[0]) +
        '</td><td style="padding:10px 14px;border-bottom:1px solid #E7E1D2;color:#0E1726;font-size:15px">' +
        esc(r[1]) +
        '</td></tr>'
    )
    .join('');
  return (
    '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;background:#F7F3EA;padding:24px">' +
    '<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #E7E1D2;border-radius:14px;overflow:hidden">' +
    '<div style="background:#0B1B33;padding:18px 20px">' +
    '<div style="color:#C9A227;font-size:20px;font-weight:bold">' +
    esc(brand) +
    '</div>' +
    '<div style="color:#C9D3E3;font-size:13px;margin-top:4px">مدرسة تعليم سواقة</div>' +
    '</div>' +
    '<div style="padding:20px">' +
    '<h2 style="margin:0 0 14px;color:#0E1726;font-size:18px">' +
    esc(title) +
    '</h2>' +
    '<table style="width:100%;border-collapse:collapse">' +
    body +
    '</table>' +
    (o.link
      ? '<p style="margin:18px 0 0"><a href="' +
        esc(o.link) +
        '" style="background:#C9A227;color:#0B1B33;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:bold;display:inline-block">افتح الموقع</a></p>'
      : '') +
    '<p style="margin:18px 0 0;color:#8A97A8;font-size:12px">الإيميل ده بيتبعت تلقائيًا من موقع الزعيم عند أي تسجيل دخول أو حجز.</p>' +
    '</div></div></div>'
  );
}

function subjectFor(kind, data) {
  const d = data || {};
  switch (kind) {
    case 'register':
      return 'الزعيم — حساب جديد: ' + (d.name || '');
    case 'login':
      return 'الزعيم — تسجيل دخول: ' + (d.name || '');
    case 'booking_new':
      return 'الزعيم — حجز جديد: ' + (d.name || '') + ' — ' + (d.date || '') + ' ' + (d.slot || '');
    case 'booking_cancelled':
      return 'الزعيم — إلغاء حجز: ' + (d.name || '') + ' — ' + (d.date || '');
    case 'booking_status':
      return 'الزعيم — تغيير حالة حجز: ' + (d.date || '') + ' ' + (d.slot || '') + ' → ' + (d.status || '');
    default:
      return 'الزعيم — إشعار';
  }
}

function titleFor(kind, data) {
  const d = data || {};
  switch (kind) {
    case 'register':
      return 'حساب جديد على الموقع';
    case 'login':
      return 'تسجيل دخول جديد';
    case 'booking_new':
      return 'حجز جديد';
    case 'booking_cancelled':
      return 'حجز اتلغى';
    case 'booking_status':
      return 'حجز اتغيّرت حالته';
    default:
      return 'إشعار جديد';
  }
}

function rowsFor(kind, data) {
  const d = data || {};
  const rows = [];
  if (d.name) rows.push(['الاسم', d.name]);
  if (d.phone) rows.push(['الموبايل', d.phone]);
  if (d.email) rows.push(['الإيميل', d.email]);
  if (d.package) rows.push(['الباقة', d.package]);
  if (d.date) rows.push(['اليوم', d.date]);
  if (d.slot) rows.push(['الميعاد', d.slot]);
  if (d.status) rows.push(['الحالة', d.status]);
  if (d.notes) rows.push(['ملاحظات', d.notes]);
  if (d.at) rows.push(['الوقت', d.at]);
  if (d.ip) rows.push(['IP', d.ip]);
  return rows;
}

/**
 * بيبعت إشعار ويسجله في قاعدة البيانات.
 * بيرجع {ok, id, error}.
 */
async function notify(db, cfg, kind, data) {
  const to = cfg.notifyEmail;
  const subject = subjectFor(kind, data);
  const html = wrap(rowsFor(kind, data), { brand: cfg.brandName, title: titleFor(kind, data), link: cfg.baseUrl });
  const id = newId();
  const at = new Date().toISOString();
  let status = 'sent';
  let error = null;

  if (!cfg.resendKey) {
    status = 'no_provider';
    error = 'RESEND_API_KEY مش متظبط';
  } else if (!to) {
    status = 'no_recipient';
    error = 'NOTIFY_EMAIL مش متظبط';
  } else {
    try {
      const r = await fetch(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + cfg.resendKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: cfg.mailFrom,
          to: [to],
          subject,
          html,
        }),
      });
      const txt = await r.text();
      if (!r.ok) {
        status = 'failed';
        error = 'resend ' + r.status + ': ' + txt.slice(0, 300);
      }
    } catch (e) {
      status = 'failed';
      error = String((e && e.message) || e).slice(0, 300);
    }
  }

  try {
    db.prepare(
      'INSERT INTO notifications (id, kind, to_email, subject, status, error, meta, created_at) VALUES (?,?,?,?,?,?,?,?)'
    ).run(id, kind, to || '', subject, status, error, JSON.stringify(data || {}), at);
  } catch (e) {
    console.error('[notify] سجل الإشعار ما اتكتبش:', e.message);
  }
  if (status !== 'sent') console.error('[notify] ' + kind + ' → ' + status + ' — ' + (error || ''));

  if (cfg.webhookUrl) {
    try {
      await fetch(cfg.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app: 'elzaeem', kind, data, at }),
      });
    } catch (e) {
      console.error('[notify] webhook فشل:', e.message);
    }
  }

  return { ok: status === 'sent', id, status, error };
}

module.exports = { notify, wrap, subjectFor };
