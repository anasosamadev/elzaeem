/* أدوات مشتركة لكل الصفحات */
(function () {
  const AR_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  async function api(path, opts) {
    const o = Object.assign({ headers: {} }, opts || {});
    if (o.body && typeof o.body !== 'string') {
      o.body = JSON.stringify(o.body);
      o.headers['Content-Type'] = 'application/json';
    }
    const r = await fetch(path, o);
    let data = {};
    try {
      data = await r.json();
    } catch (e) {
      data = {};
    }
    if (!r.ok) {
      const err = new Error(data.error || 'حصل خطأ، جرّب تاني');
      err.status = r.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function money(n) {
    if (n === null || n === undefined || n === '') return null;
    return Number(n).toLocaleString('ar-EG') + ' جنيه';
  }

  function dayLabel(iso) {
    if (!iso) return '';
    const [y, m, d] = String(iso).split('-').map(Number);
    if (!y || !m || !d) return iso;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return AR_DAYS[dt.getUTCDay()] + ' ' + d + ' ' + AR_MONTHS[m - 1];
  }

  function timeLabel(t) {
    if (!t) return '';
    const [h, m] = String(t).split(':').map(Number);
    const suffix = h < 12 ? 'ص' : 'م';
    const hh = h % 12 === 0 ? 12 : h % 12;
    return hh + ':' + String(m || 0).padStart(2, '0') + ' ' + suffix;
  }

  function el(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }

  function showAlert(id, msg, kind) {
    const box = document.getElementById(id);
    if (!box) return;
    box.textContent = msg;
    box.className = 'alert show ' + (kind === 'ok' ? 'ok' : 'err');
  }

  function hideAlert(id) {
    const box = document.getElementById(id);
    if (box) box.className = 'alert';
  }

  function qs(name) {
    return new URLSearchParams(location.search).get(name);
  }

  async function me() {
    const d = await api('/api/me');
    return d.user;
  }

  async function brand() {
    if (!window.__brand) window.__brand = await api('/api/brand');
    return window.__brand;
  }

  function todayIso() {
    const now = new Date(Date.now() + 2 * 3600 * 1000);
    return now.toISOString().slice(0, 10);
  }

  window.EZ = { api, money, dayLabel, timeLabel, el, showAlert, hideAlert, qs, me, brand, todayIso };
})();
