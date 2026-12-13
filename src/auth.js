'use strict';
/**
 * كلمات السر والجلسات.
 * - كلمة السر: scrypt (مدمج في Node) + ملح عشوائي لكل مستخدم.
 * - الجلسة: توكن عشوائي في كوكي HttpOnly، وفي قاعدة البيانات بنحفظ هاش التوكن بس.
 */
const crypto = require('node:crypto');

const SCRYPT_KEYLEN = 64;

function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), s, SCRYPT_KEYLEN).toString('hex');
  return { salt: s, hash };
}

function verifyPassword(password, salt, expectedHash) {
  try {
    const got = crypto.scryptSync(String(password), String(salt), SCRYPT_KEYLEN);
    const exp = Buffer.from(String(expectedHash), 'hex');
    if (got.length !== exp.length) return false;
    return crypto.timingSafeEqual(got, exp);
  } catch (e) {
    return false;
  }
}

function newSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function newId() {
  return crypto.randomUUID();
}

module.exports = { hashPassword, verifyPassword, newSessionToken, hashToken, newId };
