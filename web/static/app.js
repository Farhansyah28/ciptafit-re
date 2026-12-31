(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const boot = $('#boot');
  const loginView = $('#login-view');
  const appView = $('#app-view');
  const page = $('#page');
  const modal = $('#modal');
  const modalTitle = $('#modal-title');
  const modalBody = $('#modal-body');
  const toastRegion = $('#toast-region');
  const loginError = $('#login-error');

  const state = {
    settings: { name: 'Gym Management System', logo: '' },
    user: {},
    loginTab: 'password',
    viewToken: 0,
    scanner: null,
    notificationsUnread: 0,
    chartRange: 'week',
    installPrompt: null,
    monitor: {
      open: false,
      search: '',
      date: '',
      page: 1,
      loading: false,
      lastData: null,
      lastId: 0,
      alertInit: false,
      seenKeys: new Set(),
      alertTimer: null
    }
  };

  const ROUTE_TITLES = {
    home: 'Home',
    packages: 'Langganan & Paket',
    checkin: 'Check-in',
    programs: 'Program',
    progress: 'Progress',
    videos: 'Video',
    notifications: 'Notifikasi',
    payments: 'Riwayat Pembayaran',
    profile: 'Akun'
  };

  /* ---------- Utilities ---------- */

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[ch]);
  }

  function isObj(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function pick(obj, ...keys) {
    if (!isObj(obj)) return undefined;
    for (const key of keys) {
      const v = obj[key];
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
  }

  function text(v, fallback = '') {
    if (v === undefined || v === null || v === '') return fallback;
    if (typeof v === 'object') return fallback;
    return String(v);
  }

  function num(v) {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function bool(v) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (typeof v === 'string') return ['1', 'true', 'yes', 'ya', 'on'].includes(v.toLowerCase());
    return false;
  }

  function icon(name, extraClass = '') {
    return `<svg class="icon${extraClass ? ' ' + extraClass : ''}" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;
  }

  function initials(name) {
    const parts = text(name, 'Member').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'M';
    return parts.slice(0, 2).map((p) => p.charAt(0).toUpperCase()).join('');
  }

  function safeImg(url) {
    const s = text(url).trim();
    if (!s) return '';
    if (/^https:\/\//i.test(s)) return s;
    if (/^\/(?!\/)/.test(s)) return s;
    if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(s)) return s;
    return '';
  }

  function safeLink(url) {
    const s = text(url).trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function listOf(payload, keys = []) {
    if (Array.isArray(payload)) return payload.filter(isObj);
    if (!isObj(payload)) return [];
    const pools = [payload];
    if (isObj(payload.data)) pools.push(payload.data);
    for (const k of keys) {
      if (isObj(payload[k])) pools.push(payload[k]);
      if (isObj(payload.data) && isObj(payload.data[k])) pools.push(payload.data[k]);
    }
    for (const key of [...keys, 'data', 'items', 'results', 'records', 'rows']) {
      for (const pool of pools) {
        if (Array.isArray(pool[key])) return pool[key].filter(isObj);
      }
    }
    return [];
  }

  function unwrap(payload, keys = []) {
    if (Array.isArray(payload)) return isObj(payload[0]) ? payload[0] : {};
    if (!isObj(payload)) return {};
    for (const key of keys) {
      if (isObj(payload[key])) return payload[key];
      if (Array.isArray(payload[key]) && isObj(payload[key][0])) return payload[key][0];
    }
    if (isObj(payload.data)) return payload.data;
    if (Array.isArray(payload.data) && isObj(payload.data[0])) return payload.data[0];
    return payload;
  }

  const rupiahFmt = new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0
  });

  function money(value) {
    if (value === undefined || value === null || value === '') return '-';
    const n = num(value);
    if (n === null) return text(value, '-');
    return rupiahFmt.format(n);
  }

  const MONTH_INDEX = {
    jan: 0, januari: 0, january: 0,
    feb: 1, februari: 1, february: 1,
    mar: 2, maret: 2, march: 2,
    apr: 3, april: 3,
    mei: 4, may: 4,
    jun: 5, juni: 5, june: 5,
    jul: 6, juli: 6, july: 6,
    agu: 7, agt: 7, agustus: 7, aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    okt: 9, oktober: 9, oct: 9, october: 9,
    nov: 10, november: 10, nop: 10,
    des: 11, desember: 11, dec: 11, december: 11
  };

  function parseDate(value) {
    if (value === undefined || value === null || value === '') return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    if (typeof value === 'number' && Number.isFinite(value)) {
      const d = new Date(value < 1e12 ? value * 1000 : value);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const s = String(value).trim();
    if (!s) return null;
    if (/^\d{10,13}$/.test(s)) {
      const n = Number(s);
      const d = new Date(s.length <= 10 ? n * 1000 : n);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (dateOnly) {
      const d = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[,\sT]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\s*(?:WIB|WITA|WIT))?)?$/i.exec(s);
    if (dmy) {
      const d = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]), Number(dmy[4] || 0), Number(dmy[5] || 0), Number(dmy[6] || 0));
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const dMonY = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:[,\s]+(?:pukul\s+)?(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\s*(?:WIB|WITA|WIT))?)?$/i.exec(s);
    if (dMonY) {
      const mIdx = MONTH_INDEX[dMonY[2].toLowerCase()];
      if (mIdx !== undefined) {
        const d = new Date(Number(dMonY[3]), mIdx, Number(dMonY[1]), Number(dMonY[4] || 0), Number(dMonY[5] || 0), Number(dMonY[6] || 0));
        return Number.isNaN(d.getTime()) ? null : d;
      }
    }
    let iso = s.replace(/\s+(WIB|WITA|WIT)$/i, '');
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(iso) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso)) {
      iso = iso.replace(' ', 'T');
    }
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function fmtDate(value, withTime = false, withSeconds = false) {
    const d = parseDate(value);
    if (!d) return text(value, '-');
    const base = d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
    if (!withTime) return base;
    const p = (n) => String(n).padStart(2, '0');
    const clock = withSeconds
      ? `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
      : `${p(d.getHours())}:${p(d.getMinutes())}`;
    return `${base}, ${clock}`;
  }

  function fmtTime(value) {
    const d = parseDate(value);
    if (!d) return '';
    return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  }

  function relTime(value) {
    const d = parseDate(value);
    if (!d) return fmtDate(value);
    const diffMs = Date.now() - d.getTime();
    if (diffMs < 0) return fmtDate(value, true);
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'Baru saja';
    if (mins < 60) return `${mins} menit lalu`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} jam lalu`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days} hari lalu`;
    return fmtDate(value);
  }

  function dayName(value) {
    const d = parseDate(value);
    if (!d) return '';
    return d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short' });
  }

  function todayLong() {
    return new Date().toLocaleDateString('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  }

  function greeting() {
    const h = new Date().getHours();
    if (h < 11) return 'Selamat pagi';
    if (h < 15) return 'Selamat siang';
    if (h < 18) return 'Selamat sore';
    return 'Selamat malam';
  }

  function mergeDefined(dst, ...sources) {
    for (const src of sources) {
      if (!isObj(src)) continue;
      for (const [k, v] of Object.entries(src)) {
        if (v !== undefined && v !== null && v !== '') dst[k] = v;
      }
    }
    return dst;
  }

  function normalizeUser(raw) {
    const src = isObj(raw) ? raw : {};
    return mergeDefined({}, src, src.data, src.user, src.member, src.profile, src.account);
  }

  function findDeepValue(obj, keys, depth = 0) {
    if (!isObj(obj) || depth > 4) return '';
    const v = pick(obj, ...keys);
    if (v !== undefined && v !== null && v !== '') {
      const s = text(v);
      if (s) return s;
    }
    for (const val of Object.values(obj)) {
      if (isObj(val)) {
        const hit = findDeepValue(val, keys, depth + 1);
        if (hit) return hit;
      } else if (Array.isArray(val)) {
        for (const item of val) {
          if (isObj(item)) {
            const hit = findDeepValue(item, keys, depth + 1);
            if (hit) return hit;
          }
        }
      }
    }
    return '';
  }

  function findCFCode(obj, depth = 0) {
    if (!obj || depth > 4) return '';
    if (typeof obj === 'string') {
      const s = obj.trim();
      return /^CF[-_A-Z0-9]{2,}$/i.test(s) ? s : '';
    }
    if (Array.isArray(obj)) {
      for (const item of obj) {
        const hit = findCFCode(item, depth + 1);
        if (hit) return hit;
      }
      return '';
    }
    if (isObj(obj)) {
      for (const val of Object.values(obj)) {
        const hit = findCFCode(val, depth + 1);
        if (hit) return hit;
      }
    }
    return '';
  }

  function userName() {
    const u = state.user || {};
    return text(pick(u, 'name', 'full_name', 'nama', 'username', 'display_name'), 'Member');
  }

  function userCode() {
    const u = state.user || {};
    return findDeepValue(u, ['member_code', 'kode_member', 'membership_code', 'member_no', 'member_number', 'no_member', 'card_number', 'card_code', 'code', 'barcode']) || findCFCode(u);
  }

  function userPhoto() {
    const u = state.user || {};
    return safeImg(pick(u, 'photo_url', 'photo', 'avatar_url', 'avatar', 'image_url'));
  }

  /* ---------- QR helper ---------- */

  function qrMarkup(value) {
    const v = text(value).trim();
    if (!v || typeof window.qrcode !== 'function') return '';
    for (const level of ['M', 'L']) {
      try {
        const qr = window.qrcode(0, level);
        qr.addData(v, 'Byte');
        qr.make();
        return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      } catch (err) {
        /* try lower correction level */
      }
    }
    return '';
  }

  /* ---------- HTTP + auth ---------- */

  class ApiError extends Error {
    constructor(message, status, data) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.data = data;
    }
  }

  async function readBody(res) {
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('json')) {
      try {
        return await res.json();
      } catch (err) {
        return null;
      }
    }
    try {
      const t = await res.text();
      return t || null;
    } catch (err) {
      return null;
    }
  }

  function errorMessage(body, status) {
    if (isObj(body)) {
      if (typeof body.message === 'string' && body.message.trim()) return body.message;
      if (isObj(body.errors)) {
        for (const value of Object.values(body.errors)) {
          if (Array.isArray(value) && value.length) return String(value[0]);
          if (typeof value === 'string' && value) return value;
        }
      }
      if (typeof body.error === 'string' && body.error) return body.error;
    }
    if (typeof body === 'string' && body.trim() && body.length < 300) return body.trim();
    if (status === 0) return 'Koneksi ke server gagal. Periksa jaringan Anda.';
    if (status === 413) return 'Ukuran permintaan terlalu besar.';
    return `Terjadi kesalahan (${status}). Coba lagi.`;
  }

  async function request(url, options = {}) {
    const { auth = true, ...init } = options;
    let res;
    try {
      res = await fetch(url, Object.assign({ credentials: 'same-origin' }, init));
    } catch (err) {
      throw new ApiError('Koneksi ke server gagal. Periksa jaringan Anda.', 0, null);
    }
    const body = await readBody(res);
    if (!res.ok) {
      const err = new ApiError(errorMessage(body, res.status), res.status, body);
      if (res.status === 401 && auth) handleUnauthorized();
      throw err;
    }
    return body;
  }

  function api(path, options = {}) {
    const { method = 'GET', json, form } = options;
    const headers = { Accept: 'application/json' };
    const init = { method, headers };
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(json);
    } else if (form) {
      init.body = form;
    }
    return request('/bff/api' + path, init);
  }

  function bffPost(path, json) {
    return request(path, {
      method: 'POST',
      auth: false,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(json || {})
    });
  }

  function setUnreadCount(count) {
    state.notificationsUnread = count;
    ['#mobile-notif-dot', '#topbar-notif-dot'].forEach((sel) => {
      const dot = $(sel);
      if (dot) dot.hidden = !count;
    });
  }

  function openMobileMenuModal() {
    const active = routeFromHash() || 'home';
    const items = [
      ['home', 'home', 'Home'],
      ['checkin', 'qr', 'Check-in'],
      ['programs', 'dumbbell', 'Program'],
      ['progress', 'activity', 'Progress'],
      ['packages', 'package', 'Langganan & Paket'],
      ['payments', 'receipt', 'Riwayat Pembayaran'],
      ['videos', 'play', 'Video Latihan'],
      ['notifications', 'bell', `Notifikasi${state.notificationsUnread ? ` (${state.notificationsUnread})` : ''}`],
      ['profile', 'user', 'Akun']
    ];
    openModal('Menu Portal', `
      <div class="stack">
        <div class="menu-grid">
          ${items.map(([route, ic, label]) => `
            <a class="menu-tile${active === route ? ' is-active' : ''}" href="#/${route}" data-action="modal-close">
              ${icon(ic)}<span>${esc(label)}</span>
            </a>
          `).join('')}
        </div>
        <button type="button" class="btn btn-secondary btn-block" data-action="open-support">
          ${icon('help')}<span>Bantuan &amp; Dukungan</span>
        </button>
        <button type="button" class="btn btn-danger btn-block" data-action="ask-logout">
          ${icon('logout')}<span>Keluar Akun</span>
        </button>
      </div>
    `);
  }

  function openSupportModal() {
    openModal('Bantuan & Dukungan', `
      <div class="stack">
        <div class="alert alert-info">
          ${icon('help')}
          <div>
            <strong>Butuh bantuan cepat?</strong>
            <div class="small">Hubungi front office atau admin gym saat jam operasional untuk kendala akun, reset password, atau verifikasi pembayaran.</div>
          </div>
        </div>
        <div class="list">
          <div class="list-item">
            <span class="list-icon">${icon('qr')}</span>
            <div class="list-item-main">
              <div class="list-item-title">Check-in &amp; Kartu Member</div>
              <div class="list-item-sub">Tunjukkan QR di menu Check-in atau scan QR resepsionis saat tiba di gym.</div>
            </div>
          </div>
          <div class="list-item">
            <span class="list-icon">${icon('receipt')}</span>
            <div class="list-item-main">
              <div class="list-item-title">Pembayaran &amp; Verifikasi</div>
              <div class="list-item-sub">Unggah bukti transfer di menu Riwayat Pembayaran agar paket segera aktif.</div>
            </div>
          </div>
          <div class="list-item">
            <span class="list-icon">${icon('dumbbell')}</span>
            <div class="list-item-main">
              <div class="list-item-title">Program &amp; Progress</div>
              <div class="list-item-sub">Hubungi personal trainer Anda untuk pembaruan program latihan dan catatan komposisi tubuh.</div>
            </div>
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-block" data-action="modal-close">
          <span class="btn-label">Tutup</span>
        </button>
      </div>
    `);
  }

  const USER_CODE_CACHE_KEY = 'gms_member_code_v1';

  function saveUserCodeCache(u) {
    if (!isObj(u)) return;
    const mc = findDeepValue(u, ['member_code', 'kode_member', 'membership_code', 'member_no', 'member_number', 'no_member', 'card_number', 'card_code', 'code']) || findCFCode(u);
    const qc = findDeepValue(u, ['qr_code', 'qr_data', 'qr_string', 'qr_value', 'barcode']);
    if (!mc && !qc) return;
    try {
      const payload = { id: text(pick(u, 'id'), '') };
      if (mc) payload.member_code = mc;
      if (qc) payload.qr_code = qc;
      localStorage.setItem(USER_CODE_CACHE_KEY, JSON.stringify(payload));
    } catch (err) { /* ignore storage restrictions */ }
  }

  function loadUserCodeCache(u) {
    try {
      const raw = localStorage.getItem(USER_CODE_CACHE_KEY);
      if (!raw) return null;
      const cached = JSON.parse(raw);
      if (!isObj(cached)) return null;
      const uid = isObj(u) ? text(pick(u, 'id'), '') : '';
      if (cached.id && uid && cached.id !== uid) return null;
      return cached;
    } catch (err) {
      return null;
    }
  }

  function clearUserCodeCache() {
    try { localStorage.removeItem(USER_CODE_CACHE_KEY); } catch (err) { /* ignore */ }
  }

  function clearCache() {
    setUnreadCount(0);
    clearUserCodeCache();
    stopCheckinAlertPolling();
    state.monitor.open = false;
    state.monitor.lastData = null;
    state.monitor.lastId = 0;
    state.monitor.alertInit = false;
    state.monitor.seenKeys.clear();
    cache.packages = [];
    cache.paymentMethods = [];
    cache.promos = [];
    cache.payments = [];
    cache.videos = [];
    cache.checkins = [];
  }

  function handleUnauthorized() {
    if (appView.hidden) return;
    state.viewToken += 1;
    state.user = {};
    clearCache();
    showLogin('Sesi Anda berakhir. Silakan masuk kembali.');
  }

  /* ---------- Settings + chrome ---------- */

  function applySettings() {
    const name = 'Gym Management System';
    state.settings = { name, logo: '' };
    const nameEls = ['#login-gym-name', '#sidebar-gym-name', '#mobile-gym-name'];
    nameEls.forEach((sel) => {
      const el = $(sel);
      if (el) el.textContent = 'Portal Member';
    });
    const activeRoute = routeFromHash();
    const titlePrefix = activeRoute && ROUTE_TITLES[activeRoute] ? `${ROUTE_TITLES[activeRoute]} - ` : '';
    document.title = activeRoute ? `${titlePrefix}${name}` : name;
  }

  function applyUserBranding() {
    /* Header brand tetap Gym Management System */
  }

  async function loadSettings() {
    applySettings();
  }

  function syncAvatarPair(img, fallback, photo, name) {
    if (fallback) fallback.textContent = initials(name);
    if (!img || !fallback) return;
    if (photo) {
      img.onerror = () => {
        img.hidden = true;
        fallback.hidden = false;
      };
      img.src = photo;
      img.hidden = false;
      fallback.hidden = true;
    } else {
      img.hidden = true;
      img.removeAttribute('src');
      fallback.hidden = false;
    }
  }

  function applyChrome() {
    const name = userName();
    const code = userCode();
    const photo = userPhoto();
    const nameEl = $('#sidebar-user-name');
    const codeEl = $('#sidebar-user-code');
    const topNameEl = $('#topbar-user-name');
    if (nameEl) nameEl.textContent = name;
    if (codeEl) codeEl.textContent = code || '-';
    if (topNameEl) topNameEl.textContent = name;
    syncAvatarPair($('#sidebar-avatar'), $('#sidebar-avatar-fallback'), photo, name);
    syncAvatarPair($('#topbar-avatar'), $('#topbar-avatar-fallback'), photo, name);
    applyUserBranding(state.user);
    setUserInHomeHint();
  }

  function setUserInHomeHint() {
    /* placeholder kept for views that read state.user directly */
  }

  function setLoginError(message) {
    if (!loginError) return;
    loginError.textContent = message || '';
    loginError.hidden = !message;
  }

  function showLogin(message = '') {
    state.viewToken += 1;
    stopCheckinAlertPolling();
    closeModal();
    appView.hidden = true;
    loginView.hidden = false;
    boot.hidden = true;
    setLoginError(message);
    setLoginTab(state.loginTab);
  }

  function showApp() {
    boot.hidden = true;
    loginView.hidden = true;
    setLoginError('');
    appView.hidden = false;
  }

  function setBusy(btn, busy, busyLabel = 'Memproses...') {
    if (!btn) return;
    const label = btn.querySelector('.btn-label') || btn.querySelector('span:not(.icon)');
    if (label) {
      if (!label.dataset.idle) label.dataset.idle = label.textContent;
      label.textContent = busy ? busyLabel : label.dataset.idle;
    }
    btn.disabled = !!busy;
    if (busy) btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
  }

  async function onLoginSuccess(data) {
    const incoming = normalizeUser(data && data.user ? data.user : {});
    const cached = loadUserCodeCache(incoming);
    state.user = mergeDefined({}, cached, state.user, incoming);
    saveUserCodeCache(state.user);
    applyChrome();
    loadSettings().then(() => applyUserBranding(state.user)).catch(() => {});
    const pass = $('#login-password');
    const qr = $('#login-qr-data');
    if (pass) pass.value = '';
    if (qr) qr.value = '';
    const route = routeFromHash();
    if (!route) history.replaceState(null, '', '#/home');
    showApp();
    startCheckinAlertPolling();
    renderRoute();
  }

  /* ---------- Toast + modal + scanner ---------- */

  function toast(message, type = 'info') {
    if (!toastRegion || !message) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type === 'error' ? 'error' : type === 'success' ? 'success' : 'info'}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = `${icon(type === 'error' ? 'alert' : type === 'success' ? 'check' : 'info')}<span>${esc(message)}</span>`;
    toastRegion.appendChild(el);
    while (toastRegion.children.length > 4) toastRegion.removeChild(toastRegion.firstElementChild);
    window.setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 4200);
  }

  function openModal(title, html) {
    stopScanner();
    modal.classList.remove('scanner-dialog');
    modalTitle.textContent = title;
    modalBody.innerHTML = html;
    if (!modal.open) modal.showModal();
  }

  function closeModal() {
    stopScanner();
    if (modal.open) modal.close();
    modal.classList.remove('scanner-dialog');
    modalBody.innerHTML = '';
    modalTitle.textContent = '';
  }

  function cleanupScannerResources() {
    const sc = state.scanner;
    if (!sc) return;
    if (sc.timer) window.clearInterval(sc.timer);
    if (sc.stream) sc.stream.getTracks().forEach((track) => {
      try { track.stop(); } catch (err) { /* ignore */ }
    });
    const video = $('#scanner-video');
    if (video) video.srcObject = null;
    state.scanner = null;
  }

  function stopScanner() {
    cleanupScannerResources();
    modal.classList.remove('scanner-dialog');
  }

  function createQrDecoder() {
    if (typeof window.BarcodeDetector === 'function') {
      try {
        const bd = new window.BarcodeDetector({ formats: ['qr_code'] });
        return async (source) => {
          const codes = await bd.detect(source);
          return codes && codes.length && codes[0].rawValue ? String(codes[0].rawValue) : '';
        };
      } catch (err) {
        try {
          const bd = new window.BarcodeDetector();
          return async (source) => {
            const codes = await bd.detect(source);
            return codes && codes.length && codes[0].rawValue ? String(codes[0].rawValue) : '';
          };
        } catch (err2) { /* fallback to jsQR */ }
      }
    }
    if (typeof window.jsQR === 'function') {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      return async (source) => {
        if (!ctx) return '';
        const sw = source.videoWidth || source.naturalWidth || source.width || 0;
        const sh = source.videoHeight || source.naturalHeight || source.height || 0;
        if (!sw || !sh) return '';
        const scale = Math.min(1, 720 / Math.max(sw, sh));
        const w = Math.max(1, Math.round(sw * scale));
        const h = Math.max(1, Math.round(sh * scale));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(source, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        const res = window.jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' });
        return res && res.data ? String(res.data) : '';
      };
    }
    return null;
  }

  async function decodeQrFile(file, decode) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('Gambar tidak valid.'));
        img.src = url;
      });
      return await decode(img);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function openScanner({ onDetect, onError }) {
    const fail = (msg) => {
      if (typeof onError === 'function') onError(msg);
    };
    const decode = createQrDecoder();
    if (!decode) {
      fail('Pemindai QR otomatis tidak didukung browser ini. Masukkan kode secara manual.');
      return;
    }

    const canCamera = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');

    openModal('Scan QR', `
      <div class="stack">
        ${canCamera ? `
          <div class="scanner-wrap" id="scanner-wrap">
            <video id="scanner-video" playsinline muted aria-label="Pratinjau kamera untuk scan QR"></video>
            <div class="scanner-frame" aria-hidden="true"></div>
          </div>
          <p class="muted small" id="scanner-status">Arahkan kamera ke QR Code. Posisikan kode di dalam kotak.</p>
        ` : `
          <div class="alert alert-info">${icon('info')}<span>Kamera tidak tersedia. Pilih gambar QR atau masukkan kode manual.</span></div>
        `}
        <div class="field">
          <label for="scanner-file">Atau pilih gambar QR</label>
          <input id="scanner-file" class="input-file" type="file" accept="image/*">
        </div>
        <div id="scanner-error" class="alert alert-error" role="alert" hidden></div>
        <button type="button" class="btn btn-secondary btn-block" data-action="modal-close">
          ${icon('x')}<span class="btn-label">Tutup</span>
        </button>
      </div>
    `);
    modal.classList.add('scanner-dialog');

    let done = false;
    const finishDetect = (value) => {
      if (done) return;
      done = true;
      const cb = typeof onDetect === 'function' ? onDetect : null;
      closeModal();
      if (cb) cb(value);
    };

    const fileInput = $('#scanner-file');
    if (fileInput) {
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        const errBox = $('#scanner-error');
        if (errBox) errBox.hidden = true;
        try {
          const val = await decodeQrFile(file, decode);
          if (val) {
            finishDetect(val);
          } else if (errBox) {
            errBox.textContent = 'QR Code tidak terbaca pada gambar tersebut.';
            errBox.hidden = false;
          }
        } catch (err) {
          if (errBox) {
            errBox.textContent = 'Gagal membaca file gambar QR.';
            errBox.hidden = false;
          }
        }
      });
    }

    if (!canCamera) return;

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' } }
      });
    } catch (err) {
      const wrap = $('#scanner-wrap');
      const statusEl = $('#scanner-status');
      const errBox = $('#scanner-error');
      if (wrap) wrap.hidden = true;
      if (statusEl) statusEl.hidden = true;
      const name = err && err.name;
      const msg = (name === 'NotAllowedError' || name === 'SecurityError')
        ? 'Izin kamera ditolak. Anda tetap bisa pilih gambar QR di bawah atau masukkan kode manual.'
        : (name === 'NotFoundError' || name === 'OverconstrainedError')
          ? 'Kamera tidak ditemukan. Pilih gambar QR di bawah atau masukkan kode manual.'
          : 'Tidak dapat membuka kamera. Pilih gambar QR di bawah atau masukkan kode manual.';
      if (errBox) {
        errBox.textContent = msg;
        errBox.hidden = false;
      } else {
        closeModal();
        fail(msg);
      }
      return;
    }

    const video = $('#scanner-video');
    if (!video || !modal.open) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    video.srcObject = stream;
    try {
      await video.play();
    } catch (err) {
      /* autoplay attributes usually suffice; detection loop below tolerates paused preview */
    }

    let busy = false;
    const sc = {
      stream,
      timer: null
    };
    state.scanner = sc;

    sc.timer = window.setInterval(async () => {
      if (busy || done || !state.scanner || state.scanner !== sc) return;
      if (video.readyState < 2) return;
      busy = true;
      try {
        const value = await decode(video);
        if (value) finishDetect(value);
      } catch (err) {
        /* transient detection error; keep scanning */
      } finally {
        busy = false;
      }
    }, 240);
  }

  /* ---------- Login UI ---------- */

  function setLoginTab(tab) {
    state.loginTab = tab === 'qr' ? 'qr' : 'password';
    const isQR = state.loginTab === 'qr';
    const tabList = $('.tabs');
    if (tabList) tabList.classList.toggle('is-qr', isQR);
    $$('[data-login-tab]').forEach((btn) => {
      const active = btn.dataset.loginTab === state.loginTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.setAttribute('tabindex', active ? '0' : '-1');
    });
    const pw = $('#login-form');
    const qr = $('#login-qr-form');
    if (pw) pw.hidden = isQR;
    if (qr) qr.hidden = !isQR;
    setLoginError('');
  }

  function bindLogin() {
    $$('[data-login-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setLoginTab(btn.dataset.loginTab));
      btn.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const next = state.loginTab === 'password' ? 'qr' : 'password';
        setLoginTab(next);
        const target = $(`[data-login-tab="${next}"]`);
        if (target) target.focus();
      });
    });

    const loginForm = $('#login-form');
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const phone = $('#login-phone').value.trim();
      const password = $('#login-password').value;
      if (!phone || !password) {
        setLoginError('No. HP dan Password harus diisi.');
        (!phone ? $('#login-phone') : $('#login-password')).focus();
        return;
      }
      const btn = $('#login-submit');
      setLoginError('');
      setBusy(btn, true, 'Memeriksa...');
      try {
        const data = await bffPost('/bff/login', { phone, password });
        if (!data || data.authenticated === false) throw new ApiError('Gagal login. Coba lagi.', 0, null);
        await onLoginSuccess(data);
      } catch (err) {
        setLoginError(err.message || 'Gagal login. Coba lagi.');
      } finally {
        setBusy(btn, false);
      }
    });

    const qrForm = $('#login-qr-form');
    qrForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('#login-qr-data');
      const qrData = input.value.trim();
      if (!qrData) {
        setLoginError('Kode QR harus diisi.');
        input.focus();
        return;
      }
      const btn = $('#login-qr-submit');
      setLoginError('');
      setBusy(btn, true, 'Memeriksa...');
      try {
        const data = await bffPost('/bff/login-qr', { qr_data: qrData });
        if (!data || data.authenticated === false) throw new ApiError('Gagal login. Coba lagi.', 0, null);
        await onLoginSuccess(data);
      } catch (err) {
        setLoginError(err.message || 'Gagal login. Coba lagi.');
      } finally {
        setBusy(btn, false);
      }
    });

    const scanBtn = $('#login-scan-btn');
    scanBtn.addEventListener('click', () => {
      setLoginError('');
      openScanner({
        onDetect(value) {
          const input = $('#login-qr-data');
          input.value = value;
          input.focus();
          const form = $('#login-qr-form');
          if (form) form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true }));
        },
        onError(msg) {
          setLoginError(msg);
        }
      });
    });
  }

  /* ---------- Logout ---------- */

  function askLogout() {
    openModal('Keluar Akun', `
      <div class="stack">
        <p>Apakah Anda yakin ingin keluar dari akun Anda?</p>
        <div class="row">
          <button type="button" class="btn btn-danger" data-action="logout-confirm">
            ${icon('logout')}<span class="btn-label">Ya, Keluar</span>
          </button>
          <button type="button" class="btn btn-secondary" data-action="modal-close">
            <span class="btn-label">Batal</span>
          </button>
        </div>
      </div>
    `);
  }

  async function doLogout(btn) {
    setBusy(btn, true, 'Keluar...');
    try {
      await bffPost('/bff/logout', {});
    } catch (err) {
      /* cookie tetap dihapus server saat logout gagal menjangkau upstream */
    }
    state.user = {};
    state.viewToken += 1;
    clearCache();
    showLogin();
    history.replaceState(null, '', location.pathname + location.search);
  }

  /* ---------- Scanner / modal global listeners ---------- */

  function bindModal() {
    $('#modal-close').addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    modal.addEventListener('cancel', () => {
      stopScanner();
    });
    modal.addEventListener('close', () => {
      stopScanner();
      modalBody.innerHTML = '';
      modalTitle.textContent = '';
    });
  }

  /* ---------- Shared view helpers ---------- */

  const cache = {
    packages: [],
    paymentMethods: [],
    promos: [],
    payments: [],
    videos: [],
    checkins: []
  };

  function skeletonHtml(cards = 3, withHero = false) {
    const hero = withHero ? '<div class="sk-card tall"></div>' : '';
    const items = Array.from({ length: cards }, () => '<div class="sk-card"></div>').join('');
    return `<div class="skeleton" aria-busy="true" aria-label="Memuat data">${hero}${items}</div>`;
  }

  function emptyHtml(iconName, title, desc, actionHtml = '') {
    return `
      <div class="empty">
        <span class="empty-icon">${icon(iconName)}</span>
        <strong>${esc(title)}</strong>
        ${desc ? `<p>${esc(desc)}</p>` : ''}
        ${actionHtml}
      </div>
    `;
  }

  function errorHtml(message) {
    return `
      <div class="stack">
        <div class="alert alert-error" role="alert">${icon('alert')}<span>${esc(message || 'Gagal memuat data.')}</span></div>
        <div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="retry-route">
            ${icon('refresh')}<span class="btn-label">Muat ulang</span>
          </button>
        </div>
      </div>
    `;
  }

  function badgeMeta(rawStatus) {
    const s = text(rawStatus).trim();
    const l = s.toLowerCase();
    if (!s) return { label: '-', cls: '' };
    if (/^(checked_in|check_in|hadir|present)$/.test(l)) return { label: 'Hadir', cls: 'badge-success' };
    if (/^(active|aktif|paid|lunas|verified|approved|success|completed|done|selesai)$/.test(l)) {
      return { label: s, cls: 'badge-success' };
    }
    if (/^(pending|waiting|menunggu|checking|process|processing|in_progress|ongoing|berlangsung)$/.test(l)) {
      return { label: s, cls: 'badge-warn' };
    }
    if (/^(expired|kadaluarsa|rejected|ditolak|failed|gagal|cancelled|batal|inactive|nonaktif|unpaid)$/.test(l)) {
      return { label: s, cls: 'badge-danger' };
    }
    return { label: s, cls: 'badge-info' };
  }

  function formatCheckinMethod(raw) {
    const s = text(raw).trim();
    if (!s) return '';
    const l = s.toLowerCase().replace(/[\s-]+/g, '_');
    if (/^(qr|qr_code|scan_qr|qr_scan|barcode)$/.test(l)) return 'Scan QR';
    if (/^(face|face_recognition|facial|wajah)$/.test(l)) return 'Face Recognition';
    if (/^(manual|admin|front_office|reception|resepsionis)$/.test(l)) return 'Manual';
    if (/^(self|member_scan|self_checkin)$/.test(l)) return 'Self Check-in';
    return s;
  }

  function checkinDateValue(c) {
    if (!isObj(c)) return '';
    const primary = pick(
      c,
      'checked_in_at', 'check_in_at', 'checkin_at',
      'checkin_time', 'check_in_time', 'date_time', 'datetime',
      'attended_at', 'attendance_at', 'scanned_at', 'visited_at',
      'created_at', 'timestamp',
      'checkin_date', 'check_in_date', 'attendance_date', 'date'
    );
    const timePart = text(pick(c, 'time', 'jam', 'waktu')).trim();
    if (primary !== undefined && primary !== null && primary !== '') {
      const pStr = text(primary).trim();
      const dateOnlyLike = /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{1,2}\s+[A-Za-z]+\s+\d{4})$/.test(pStr);
      if (dateOnlyLike && timePart && !/^\d{4}-\d{2}-\d{2}[ T]/.test(pStr)) {
        return `${pStr} ${timePart}`;
      }
      return primary;
    }
    return timePart;
  }

  function normalizeCheckinItem(c) {
    const rawDate = checkinDateValue(c);
    const dateObj = parseDate(rawDate);
    const hasTime = Boolean(
      dateObj && (
        dateObj.getHours() !== 0 || dateObj.getMinutes() !== 0 || dateObj.getSeconds() !== 0 ||
        /\d{1,2}[:.]\d{2}/.test(text(rawDate)) || typeof rawDate === 'number'
      )
    );
    const dateText = dateObj
      ? fmtDate(dateObj, hasTime, hasTime)
      : text(pick(c, 'time_ago', 'date', 'time', 'created_at'), '-');

    const gymName = text(
      pick(c, 'branch_name', 'gym_name', 'location', 'title', 'name')
      || (isObj(c && c.branch) ? pick(c.branch, 'name', 'branch_name', 'title') : '')
      || (isObj(c && c.gym) ? pick(c.gym, 'name', 'gym_name', 'title') : '')
      || (isObj(c && c.location) ? pick(c.location, 'name', 'title') : ''),
      text(pick(state.user, 'gym_name', 'branch_name'), 'Check-in Gym')
    );

    const method = formatCheckinMethod(pick(c, 'method', 'type', 'scan_type', 'source', 'via'));
    const rawStatus = text(pick(c, 'status', 'state')).trim();
    const statusLabel = rawStatus ? badgeMeta(rawStatus).label : (method || 'Hadir');
    const sub = [dateText, method && method !== statusLabel ? method : ''].filter(Boolean).join(' · ');

    return { dateObj, title: gymName, sub: sub || '-', badge: statusLabel };
  }

  function sortCheckinsNewest(list) {
    return list
      .map((item, idx) => ({ item, idx, norm: normalizeCheckinItem(item) }))
      .sort((a, b) => {
        const ta = a.norm.dateObj ? a.norm.dateObj.getTime() : -1;
        const tb = b.norm.dateObj ? b.norm.dateObj.getTime() : -1;
        return tb - ta || a.idx - b.idx;
      });
  }

  function extractCheckinTotal(payload, fallbackLen) {
    if (!isObj(payload)) return fallbackLen;
    const pools = [payload, payload.data, payload.meta, payload.pagination, payload.summary, payload.checkins].filter(isObj);
    for (const p of pools) {
      const n = num(pick(p, 'total', 'total_checkins', 'total_count', 'count'));
      if (n !== null && n >= fallbackLen) return n;
    }
    return fallbackLen;
  }

  function renderBadge(rawStatus, fallback = '-') {
    const m = badgeMeta(rawStatus || fallback);
    return `<span class="badge ${m.cls}">${esc(m.label)}</span>`;
  }

  function memberQRValue(u = state.user) {
    const direct = findDeepValue(u, ['qr_code', 'qr_data', 'qr_string', 'qr_value', 'barcode', 'member_code', 'kode_member', 'membership_code', 'member_no', 'member_number', 'no_member', 'card_number', 'card_code', 'code']);
    return direct || findCFCode(u) || text(pick(u, 'id'), '');
  }

  function renderQRCodeCaption(qrVal, className) {
    const memberCode = userCode();
    const parts = [];
    if (qrVal) parts.push(`<span class="${className}">${esc(qrVal)}</span>`);
    if (memberCode && memberCode !== qrVal) {
      parts.push(`<span class="${className}">${esc(memberCode)}</span>`);
    }
    return parts.join('');
  }

  function activeMembership(u = state.user) {
    const nested = pick(u, 'membership', 'active_membership', 'subscription', 'current_package', 'package');
    const src = isObj(nested) ? nested : u;
    const pkgObj = isObj(src.package) ? src.package : {};
    const name = text(
      pick(src, 'package_name', 'name', 'title') || pick(pkgObj, 'name', 'package_name', 'title'),
      ''
    );
    const status = text(pick(src, 'status', 'membership_status'), '');
    const endDate = pick(src, 'end_date', 'expired_at', 'expires_at', 'valid_until');
    const startDate = pick(src, 'start_date', 'started_at');
    const remaining = pick(src, 'remaining_sessions', 'sessions_left', 'sisa_sesi');
    const trainer = text(pick(src, 'trainer_name', 'coach_name') || (isObj(src.trainer) ? pick(src.trainer, 'name') : ''), '');
    return { name, status, endDate, startDate, remaining, trainer };
  }

  async function refreshMe() {
    const data = await api('/me');
    const incoming = normalizeUser(data);
    const cached = loadUserCodeCache(incoming);
    state.user = mergeDefined({}, cached, state.user, incoming);
    saveUserCodeCache(state.user);
    applyChrome();
    return state.user;
  }

  async function copyText(val, label = 'Teks') {
    const s = text(val).trim();
    if (!s) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(s);
      } else {
        const ta = document.createElement('textarea');
        ta.value = s;
        ta.setAttribute('readonly', '');
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      toast(`${label} disalin.`, 'success');
    } catch (err) {
      toast('Gagal menyalin ke clipboard.', 'error');
    }
  }

  function youtubeId(url) {
    const s = text(url).trim();
    if (!s) return '';
    const m = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,15})/.exec(s);
    return m ? m[1] : '';
  }

  function renderQRBox(value, large = false) {
    const svg = qrMarkup(value);
    if (!svg) return '';
    return `<div class="qr-box${large ? ' qr-box-lg' : ''}"><div class="qr-svg">${svg}</div></div>`;
  }

  function buildActivityBuckets(checkins, range) {
    const now = new Date();
    const dates = checkins
      .map((c) => parseDate(checkinDateValue(c)))
      .filter(Boolean);

    if (range === 'year') {
      const buckets = [];
      for (let i = 5; i >= 0; i--) {
        const ref = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const y = ref.getFullYear();
        const m = ref.getMonth();
        const count = dates.filter((d) => d.getFullYear() === y && d.getMonth() === m).length;
        buckets.push({ label: ref.toLocaleDateString('id-ID', { month: 'short' }), count });
      }
      return buckets;
    }

    if (range === 'month') {
      const buckets = [];
      const dayMs = 86400000;
      const endMs = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
      for (let i = 3; i >= 0; i--) {
        const to = endMs - i * 7 * dayMs;
        const from = to - 7 * dayMs;
        const count = dates.filter((d) => d.getTime() >= from && d.getTime() < to).length;
        buckets.push({ label: `Mgg ${4 - i}`, count });
      }
      return buckets;
    }

    const buckets = [];
    for (let i = 6; i >= 0; i--) {
      const ref = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const y = ref.getFullYear();
      const m = ref.getMonth();
      const day = ref.getDate();
      const count = dates.filter((d) => d.getFullYear() === y && d.getMonth() === m && d.getDate() === day).length;
      const lbl = i === 0 ? 'Hari ini' : ref.toLocaleDateString('id-ID', { weekday: 'short' });
      buckets.push({ label: lbl, count });
    }
    return buckets;
  }

  function activityPeriodSummary(checkins, range) {
    const buckets = buildActivityBuckets(checkins, range);
    const sum = buckets.reduce((acc, b) => acc + b.count, 0);
    const label = range === 'year' ? '6 bulan terakhir' : range === 'month' ? '4 minggu terakhir' : '7 hari terakhir';
    return `${sum} kunjungan dalam ${label}`;
  }

  function renderActivityChartSvg(checkins, range) {
    const buckets = buildActivityBuckets(checkins, range);
    const maxVal = Math.max(1, ...buckets.map((b) => b.count));
    const w = 420;
    const h = 164;
    const padX = 14;
    const topY = 24;
    const baseY = 132;
    const chartH = baseY - topY;
    const step = (w - padX * 2) / buckets.length;
    const barW = Math.min(34, Math.max(20, step * 0.52));

    const gridLines = [0, 0.5, 1].map((f) => {
      const y = Math.round(topY + chartH * f);
      const dash = f === 1 ? '' : ' stroke-dasharray="4 4"';
      return `<line x1="${padX}" y1="${y}" x2="${w - padX}" y2="${y}" stroke="#E9E1DC" stroke-width="1"${dash}/>`;
    }).join('');

    const bars = buckets.map((b, idx) => {
      const cx = padX + step * idx + step / 2;
      const x = Math.round(cx - barW / 2);
      const bh = b.count > 0 ? Math.max(10, Math.round((b.count / maxVal) * (chartH - 10))) : 4;
      const y = baseY - bh;
      const fill = b.count > 0 ? '#8C293D' : '#E9E1DC';
      const valColor = b.count > 0 ? '#641C2B' : '#6E6664';
      return `
        <g>
          <title>${esc(b.label)}: ${b.count} check-in</title>
          <text x="${cx}" y="${y - 6}" text-anchor="middle" fill="${valColor}" font-size="11" font-weight="700" font-family="ui-monospace, Consolas, monospace">${b.count}</text>
          <rect x="${x}" y="${y}" width="${Math.round(barW)}" height="${bh}" rx="2" fill="${fill}"/>
          <text x="${cx}" y="${baseY + 18}" text-anchor="middle" fill="#6E6664" font-size="11" font-weight="600" font-family="system-ui, sans-serif">${esc(b.label)}</text>
        </g>
      `;
    }).join('');

    return `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Grafik aktivitas check-in">${gridLines}${bars}</svg>`;
  }

  /* ---------- Views ---------- */

  async function renderHome(token) {
    page.innerHTML = skeletonHtml(3, true);
    const [meRes, checkinsRes, programsRes, notifRes, promosRes] = await Promise.allSettled([
      refreshMe(),
      api('/checkins'),
      api('/programs'),
      api('/notifications'),
      api('/promos')
    ]);
    if (token !== state.viewToken) return;
    if (meRes.status === 'rejected' && meRes.reason && meRes.reason.status === 401) return;
    if ([meRes, checkinsRes, programsRes, notifRes, promosRes].every((r) => r.status === 'rejected')) {
      page.innerHTML = errorHtml(meRes.reason && meRes.reason.message);
      return;
    }

    const u = state.user;
    const ms = activeMembership(u);
    const qrVal = memberQRValue(u);
    const checkinsRaw = checkinsRes.status === 'fulfilled' ? listOf(checkinsRes.value, ['checkins']) : [];
    const totalCheckins = checkinsRes.status === 'fulfilled' ? extractCheckinTotal(checkinsRes.value, checkinsRaw.length) : 0;
    const checkinsSorted = sortCheckinsNewest(checkinsRaw);
    const checkins = checkinsSorted.map((x) => x.item);
    const programs = programsRes.status === 'fulfilled' ? listOf(programsRes.value, ['programs']) : [];
    const notifs = notifRes.status === 'fulfilled' ? listOf(notifRes.value, ['notifications']) : [];
    const promos = promosRes.status === 'fulfilled' ? listOf(promosRes.value, ['promos']) : [];
    const unread = notifs.filter((n) => !bool(pick(n, 'is_read', 'read')) && !pick(n, 'read_at')).length;
    setUnreadCount(unread);

    const activeProg = programs.find((p) => !/^(completed|done|selesai)$/i.test(text(pick(p, 'status')))) || programs[0];
    cache.checkins = checkins;
    const range = state.chartRange || 'week';

    page.innerHTML = `
      <div class="page-head">
        <div>
          <p class="eyebrow">${esc(todayLong())}</p>
          <h1>${esc(greeting())}, ${esc(userName())}</h1>
        </div>
        <div class="page-actions">
          <a class="btn btn-primary btn-sm" href="#/checkin">
            ${icon('qr')}<span>+ Check-in</span>
          </a>
          <a class="btn btn-secondary btn-sm" href="#/packages">
            ${icon('package')}<span>Lihat Paket</span>
          </a>
        </div>
      </div>

      <section class="membership-hero" aria-label="Status Membership">
        <div>
          <div class="hero-top-row">
            <p class="eyebrow">Member Pass</p>
            <span class="badge badge-gold">${esc(ms.status || 'Tidak Aktif')}</span>
          </div>
          <h2 class="hero-title">${esc(ms.name || 'Belum Ada Paket Aktif')}</h2>
          <p class="hero-sub">${ms.status ? `Akses membership ${esc(ms.status.toLowerCase())}` : 'Pilih paket untuk mengaktifkan akses gym Anda.'}</p>
          <div class="hero-meta">
            <div class="hero-meta-item">
              <small>Status</small>
              <strong>${esc(ms.status || 'Tidak Aktif')}</strong>
            </div>
            <div class="hero-meta-item">
              <small>Berlaku s/d</small>
              <strong>${esc(ms.endDate ? fmtDate(ms.endDate) : '-')}</strong>
            </div>
            <div class="hero-meta-item">
              <small>Sisa Sesi</small>
              <strong>${esc(ms.remaining !== undefined ? String(ms.remaining) : '-')}</strong>
            </div>
            <div class="hero-meta-item">
              <small>Kode Member</small>
              <strong>${esc(userCode() || '-')}</strong>
            </div>
          </div>
        </div>
        <div class="hero-qr">
          <span class="hero-qr-label">QR Member</span>
          ${qrVal ? renderQRBox(qrVal) : `<span class="muted small">QR belum tersedia</span>`}
          ${renderQRCodeCaption(qrVal, 'hero-qr-code')}
        </div>
      </section>

      <section class="section">
        <div class="grid grid-4">
          <div class="stat-card">
            <div class="stat-head">
              <small>Total Check-in</small>
              <span class="stat-icon">${icon('qr')}</span>
            </div>
            <strong>${esc(String(totalCheckins))}</strong>
            <span class="stat-trend">Riwayat tercatat</span>
          </div>
          <div class="stat-card">
            <div class="stat-head">
              <small>Program Latihan</small>
              <span class="stat-icon">${icon('dumbbell')}</span>
            </div>
            <strong>${esc(String(programs.length))}</strong>
            <span>Program tersedia</span>
          </div>
          <div class="stat-card">
            <div class="stat-head">
              <small>Notifikasi Baru</small>
              <span class="stat-icon">${icon('bell')}</span>
            </div>
            <strong>${esc(String(unread))}</strong>
            <span>Belum dibaca</span>
          </div>
          <div class="stat-card">
            <div class="stat-head">
              <small>Sisa Sesi</small>
              <span class="stat-icon">${icon('activity')}</span>
            </div>
            <strong>${esc(ms.remaining !== undefined ? String(ms.remaining) : '-')}</strong>
            <span>${esc(ms.trainer ? `PT: ${ms.trainer}` : 'Personal Trainer')}</span>
          </div>
        </div>
      </section>

      <section class="section chart-panel" aria-label="Grafik Aktivitas">
        <div class="chart-head">
          <div>
            <h2>Aktivitas Check-in</h2>
            <p id="activity-chart-sub" class="muted small">${esc(activityPeriodSummary(checkins, range))}</p>
          </div>
          <div class="chart-tabs" data-active-idx="${range === 'year' ? 2 : range === 'month' ? 1 : 0}" role="tablist" aria-label="Rentang waktu grafik">
            <button type="button" class="chart-tab${range === 'week' ? ' is-active' : ''}" data-action="chart-range" data-range="week">7 Hari</button>
            <button type="button" class="chart-tab${range === 'month' ? ' is-active' : ''}" data-action="chart-range" data-range="month">4 Minggu</button>
            <button type="button" class="chart-tab${range === 'year' ? ' is-active' : ''}" data-action="chart-range" data-range="year">6 Bulan</button>
          </div>
        </div>
        <div id="activity-chart-body">${renderActivityChartSvg(checkins, range)}</div>
      </section>

      ${promos.length ? `
        <section class="section">
          <div class="section-head">
            <h2>Promo Aktif</h2>
            <a href="#/packages">Lihat semua</a>
          </div>
          <div class="promo-strip">
            ${promos.slice(0, 6).map((pr) => {
              const code = text(pick(pr, 'code', 'promo_code'));
              return `
                <article class="promo-card">
                  <strong>${esc(text(pick(pr, 'title', 'name', 'promo_name'), 'Promo'))}</strong>
                  <p>${esc(text(pick(pr, 'description', 'subtitle', 'desc'), ''))}</p>
                  ${code ? `<button type="button" class="promo-code" data-action="copy-text" data-copy="${esc(code)}" data-label="Kode promo">${esc(code)}</button>` : ''}
                </article>
              `;
            }).join('')}
          </div>
        </section>
      ` : ''}

      <section class="section grid grid-2">
        <div class="card">
          <div class="section-head">
            <h2>Program Saat Ini</h2>
            <a href="#/programs">Buka</a>
          </div>
          ${activeProg ? `
            <div class="stack-sm">
              <div class="row-between">
                <strong>${esc(text(pick(activeProg, 'title', 'name', 'program_name'), 'Program Latihan'))}</strong>
                ${renderBadge(pick(activeProg, 'status'), 'Aktif')}
              </div>
              <p class="muted small">${esc(text(pick(activeProg, 'description', 'notes'), 'Lanjutkan latihan terjadwal Anda.'))}</p>
              <div>
                <a class="btn btn-secondary btn-sm" href="#/programs">${icon('dumbbell')}<span>Lihat Detail</span></a>
              </div>
            </div>
          ` : emptyHtml('dumbbell', 'Belum ada program', 'Program latihan dari trainer akan tampil di sini.')}
        </div>

        <div class="card">
          <div class="section-head">
            <h2>Check-in Terakhir</h2>
            <a href="#/checkin">Riwayat</a>
          </div>
          ${checkinsSorted.length ? `
            <div class="list">
              ${checkinsSorted.slice(0, 3).map(({ norm }) => `
                <div class="list-item">
                  <span class="list-icon">${icon('qr')}</span>
                  <div class="list-item-main">
                    <div class="list-item-title">${esc(norm.title)}</div>
                    <div class="list-item-sub">${esc(norm.sub)}</div>
                  </div>
                  <div class="list-item-end">${renderBadge(norm.badge, 'Hadir')}</div>
                </div>
              `).join('')}
            </div>
          ` : emptyHtml('qr', 'Belum ada check-in', 'Gunakan QR member atau scan QR lokasi saat tiba di gym.')}
        </div>
      </section>
    `;
  }

  async function renderPackages(token) {
    page.innerHTML = skeletonHtml(4);
    const [pkgRes, promoRes, methodRes] = await Promise.allSettled([
      api('/packages'),
      api('/promos'),
      api('/payment-methods')
    ]);
    if (token !== state.viewToken) return;
    if (pkgRes.status === 'rejected') {
      if (pkgRes.reason && pkgRes.reason.status === 401) return;
      page.innerHTML = errorHtml(pkgRes.reason && pkgRes.reason.message);
      return;
    }

    const packages = listOf(pkgRes.value, ['packages']);
    const promos = promoRes.status === 'fulfilled' ? listOf(promoRes.value, ['promos']) : [];
    const methods = methodRes.status === 'fulfilled' ? listOf(methodRes.value, ['payment_methods', 'methods']) : [];
    cache.packages = packages;
    cache.promos = promos;
    cache.paymentMethods = methods;

    page.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Paket Membership</h1>
          <p>Pilih paket latihan dan lanjutkan checkout dengan metode pembayaran yang tersedia.</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary btn-sm" href="#/payments">${icon('receipt')}<span>Riwayat Pembayaran</span></a>
        </div>
      </div>

      ${promos.length ? `
        <section class="section">
          <div class="section-head"><h2>Promo Tersedia</h2></div>
          <div class="promo-strip">
            ${promos.map((pr) => {
              const code = text(pick(pr, 'code', 'promo_code'));
              return `
                <article class="promo-card">
                  <strong>${esc(text(pick(pr, 'title', 'name', 'promo_name'), 'Promo'))}</strong>
                  <p>${esc(text(pick(pr, 'description', 'desc'), ''))}</p>
                  ${code ? `<button type="button" class="promo-code" data-action="copy-text" data-copy="${esc(code)}" data-label="Kode promo">${esc(code)}</button>` : ''}
                </article>
              `;
            }).join('')}
          </div>
        </section>
      ` : ''}

      <section class="section">
        <div class="section-head"><h2>Daftar Paket</h2></div>
        ${packages.length ? `
          <div class="grid grid-3">
            ${packages.map((p, idx) => {
              const dur = pick(p, 'duration_days', 'duration');
              const sess = pick(p, 'session_count', 'sessions');
              const trainer = text(pick(p, 'trainer_name', 'type', 'category'));
              return `
                <article class="package-card">
                  <div class="row-between">
                    <h3>${esc(text(pick(p, 'name', 'package_name', 'title'), 'Paket'))}</h3>
                    ${pick(p, 'is_popular', 'featured') ? '<span class="badge badge-warn">Populer</span>' : ''}
                  </div>
                  <div class="package-price">${esc(money(pick(p, 'price', 'amount', 'final_price')))}</div>
                  <p class="package-desc">${esc(text(pick(p, 'description', 'desc'), 'Akses fasilitas gym.'))}</p>
                  <div class="chips">
                    ${dur ? `<span class="chip">${icon('calendar')}<span>${esc(String(dur))} hari</span></span>` : ''}
                    ${sess ? `<span class="chip">${icon('dumbbell')}<span>${esc(String(sess))} sesi</span></span>` : ''}
                    ${trainer ? `<span class="chip">${icon('user')}<span>${esc(trainer)}</span></span>` : ''}
                  </div>
                  <button type="button" class="btn btn-primary btn-block" data-action="open-checkout" data-pkg-idx="${idx}">
                    ${icon('card')}<span class="btn-label">Pilih Paket</span>
                  </button>
                </article>
              `;
            }).join('')}
          </div>
        ` : emptyHtml('package', 'Belum ada paket', 'Daftar paket belum tersedia saat ini.')}
      </section>

      ${methods.length ? `
        <section class="section">
          <div class="section-head"><h2>Metode Pembayaran</h2></div>
          <div class="grid grid-2">
            ${methods.map((m) => {
              const acct = text(pick(m, 'account_number', 'number', 'va_number'));
              return `
                <div class="pay-method">
                  <span class="list-icon">${icon('card')}</span>
                  <div class="list-item-main">
                    <strong>${esc(text(pick(m, 'name', 'method_name', 'title', 'type'), 'Metode Bayar'))}</strong>
                    ${pick(m, 'account_name', 'holder_name') ? `<p>a.n. ${esc(text(pick(m, 'account_name', 'holder_name')))}</p>` : ''}
                    ${acct ? `<div class="pay-account">${esc(acct)}</div>` : ''}
                    ${pick(m, 'instructions', 'description') ? `<p>${esc(text(pick(m, 'instructions', 'description')))}</p>` : ''}
                  </div>
                  ${acct ? `<button type="button" class="icon-btn" data-action="copy-text" data-copy="${esc(acct)}" data-label="Nomor rekening" aria-label="Salin nomor rekening">${icon('copy')}</button>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </section>
      ` : ''}
    `;
  }

  function openCheckoutModal(pkg) {
    if (!pkg) return;
    const pkgId = pick(pkg, 'id', 'package_id');
    const name = text(pick(pkg, 'name', 'package_name', 'title'), 'Paket');
    const price = pick(pkg, 'price', 'amount', 'final_price');
    const methods = cache.paymentMethods.length
      ? cache.paymentMethods
      : [
          { id: 'bank_transfer', code: 'bank_transfer', name: 'Transfer Bank' },
          { id: 'qris', code: 'qris', name: 'QRIS' }
        ];

    openModal('Checkout Paket', `
      <form id="checkout-form" class="form-stack">
        <div class="invoice-box kv">
          <div class="kv-row"><dt class="kv-key">Paket</dt><dd class="kv-val">${esc(name)}</dd></div>
          <div class="kv-row total"><dt class="kv-key">Harga</dt><dd class="kv-val">${esc(money(price))}</dd></div>
        </div>
        <div class="field">
          <label for="co-method">Metode Pembayaran</label>
          <select id="co-method" name="payment_method" required>
            ${methods.map((m) => {
              const val = text(pick(m, 'code', 'slug', 'type', 'id', 'name'));
              const label = text(pick(m, 'name', 'title', 'label'), val);
              return `<option value="${esc(val)}" data-method-id="${esc(text(pick(m, 'id')))}">${esc(label)}</option>`;
            }).join('')}
          </select>
        </div>
        <div class="field">
          <label for="co-promo">Kode Promo (opsional)</label>
          <input id="co-promo" name="promo_code" type="text" placeholder="Masukkan kode promo jika ada">
        </div>
        <div id="co-error" class="alert alert-error" role="alert" hidden></div>
        <div class="row">
          <button type="submit" class="btn btn-primary" id="co-submit">
            ${icon('check')}<span class="btn-label">Buat Tagihan</span>
          </button>
          <button type="button" class="btn btn-secondary" data-action="modal-close">
            <span class="btn-label">Batal</span>
          </button>
        </div>
      </form>
    `);

    const form = $('#checkout-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = $('#co-error');
      const btn = $('#co-submit');
      const sel = $('#co-method');
      const opt = sel.options[sel.selectedIndex];
      const promoCode = $('#co-promo').value.trim();
      const payload = {
        package_id: pkgId,
        payment_method: sel.value
      };
      const methodId = opt && opt.dataset.methodId;
      if (methodId && methodId !== sel.value) payload.payment_method_id = methodId;
      if (promoCode) {
        payload.promo_code = promoCode;
        payload.promo = promoCode;
      }

      errBox.hidden = true;
      setBusy(btn, true, 'Memproses...');
      try {
        const res = await api('/checkout', { method: 'POST', json: payload });
        showInvoiceModal(unwrap(res, ['payment', 'invoice', 'transaction']));
        toast('Tagihan berhasil dibuat.', 'success');
      } catch (err) {
        errBox.textContent = err.message || 'Checkout gagal.';
        errBox.hidden = false;
      } finally {
        setBusy(btn, false);
      }
    });
  }

  function showInvoiceModal(inv) {
    const invNo = text(pick(inv, 'invoice_number', 'code', 'reference', 'id'), '-');
    const amount = pick(inv, 'total', 'amount', 'final_amount', 'price');
    const method = text(pick(inv, 'payment_method', 'method', 'payment_type'), '-');
    const acctNo = text(pick(inv, 'account_number', 'va_number', 'bank_account'));
    const acctName = text(pick(inv, 'account_name', 'holder_name'));
    const qrisImg = safeImg(pick(inv, 'qris_url', 'qris_image', 'qr_url'));
    const qrisRaw = !qrisImg ? text(pick(inv, 'qris_data', 'qris_string', 'qris', 'qr_string')) : '';
    const qrisSvg = qrisRaw ? qrMarkup(qrisRaw) : '';
    const payId = text(pick(inv, 'id', 'payment_id'));

    openModal('Detail Tagihan', `
      <div class="stack">
        <div class="invoice-box kv">
          <div class="kv-row"><dt class="kv-key">No. Invoice</dt><dd class="kv-val">${esc(invNo)}</dd></div>
          <div class="kv-row"><dt class="kv-key">Metode</dt><dd class="kv-val">${esc(method)}</dd></div>
          ${acctName ? `<div class="kv-row"><dt class="kv-key">Atas Nama</dt><dd class="kv-val">${esc(acctName)}</dd></div>` : ''}
          ${acctNo ? `<div class="kv-row"><dt class="kv-key">No. Rekening / VA</dt><dd class="kv-val">${esc(acctNo)}</dd></div>` : ''}
          <div class="kv-row"><dt class="kv-key">Status</dt><dd class="kv-val">${renderBadge(pick(inv, 'status'), 'Pending')}</dd></div>
          <div class="kv-row total"><dt class="kv-key">Total Bayar</dt><dd class="kv-val">${esc(money(amount))}</dd></div>
        </div>
        ${qrisImg ? `<img class="qris-img" src="${esc(qrisImg)}" alt="Kode QRIS Pembayaran">` : ''}
        ${qrisSvg ? `<div class="qr-box qr-box-lg"><div class="qr-svg">${qrisSvg}</div></div>` : ''}
        <div class="row">
          ${acctNo ? `<button type="button" class="btn btn-secondary btn-sm" data-action="copy-text" data-copy="${esc(acctNo)}" data-label="Nomor rekening">${icon('copy')}<span>Salin Rekening</span></button>` : ''}
          <button type="button" class="btn btn-primary btn-sm" data-action="open-upload-proof" data-payment-id="${esc(payId)}" data-invoice="${esc(invNo !== '-' ? invNo : '')}">
            ${icon('upload')}<span>Upload Bukti Bayar</span>
          </button>
        </div>
      </div>
    `);
  }

  async function renderCheckin(token) {
    page.innerHTML = skeletonHtml(2);
    const [meRes, ciRes] = await Promise.allSettled([refreshMe(), api('/checkins')]);
    if (token !== state.viewToken) return;
    if (meRes.status === 'rejected' && meRes.reason && meRes.reason.status === 401) return;
    if ([meRes, ciRes].every((r) => r.status === 'rejected')) {
      page.innerHTML = errorHtml(meRes.reason && meRes.reason.message);
      return;
    }

    const qrVal = memberQRValue(state.user);
    const checkins = sortCheckinsNewest(ciRes.status === 'fulfilled' ? listOf(ciRes.value, ['checkins']) : []);

    page.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Check-in Gym</h1>
          <p>Tunjukkan kartu QR Anda di resepsionis atau scan QR lokasi gym untuk check-in mandiri.</p>
        </div>
      </div>

      <div class="checkin-grid">
        <div class="stack">
          <section class="member-pass" aria-label="Kartu Member Digital">
            <h2>Kartu Member Digital</h2>
            ${qrVal ? renderQRBox(qrVal, true) : '<p class="muted">Kode QR member belum tersedia.</p>'}
            ${renderQRCodeCaption(qrVal, 'member-pass-code')}
            <p>Tunjukkan QR ini ke petugas atau scanner pintu masuk gym.</p>
            ${qrVal ? `<button type="button" class="btn btn-secondary" data-action="copy-text" data-copy="${esc(qrVal)}" data-label="Kode barcode">${icon('copy')}<span>Salin Kode</span></button>` : ''}
          </section>

          <div class="monitor-release${state.monitor.open ? ' is-open' : ''}" id="gym-monitor-wrap">
            <button type="button" class="btn-monitor-release" id="gm-toggle-btn" data-action="toggle-gym-monitor" aria-expanded="${state.monitor.open ? 'true' : 'false'}" aria-controls="gym-monitor-card">
              <span class="monitor-release-icon" aria-hidden="true">${icon('monitoring-gym')}</span>
              <span class="monitor-release-text">
                <strong>Monitoring Check-in Gym</strong>
                <small id="gm-toggle-sub">${state.monitor.open ? 'Klik untuk tutup pantauan live' : 'Klik untuk buka pantauan live'}</small>
              </span>
              <span class="monitor-release-state" aria-hidden="true">
                <span class="live-dot is-on"></span>
                ${icon('chevron')}
              </span>
            </button>
            <section class="card monitor-card" id="gym-monitor-card" aria-label="Monitoring Check-in Gym"${state.monitor.open ? '' : ' hidden'}>
              ${skeletonHtml(2)}
            </section>
          </div>

          <section class="card">
            <h2 class="card-title">Self Check-in (Scan QR Gym)</h2>
            <p class="card-sub">Pindai QR yang tersedia di meja resepsionis atau tempel kodenya.</p>
            <form id="self-checkin-form" class="form-stack section">
              <div class="field">
                <label for="checkin-qr-input">Kode QR Lokasi</label>
                <input id="checkin-qr-input" name="qr_data" type="text" placeholder="Tempel atau scan kode QR" required>
              </div>
              <div class="row">
                <button type="submit" class="btn btn-primary" id="checkin-submit">
                  ${icon('check')}<span class="btn-label">Kirim Check-in</span>
                </button>
                <button type="button" class="btn btn-secondary" data-action="scan-checkin">
                  ${icon('camera')}<span>Scan Kamera</span>
                </button>
              </div>
            </form>
          </section>
        </div>

        <section class="card">
          <div class="section-head">
            <h2>Riwayat Check-in Saya</h2>
          </div>
          ${checkins.length ? `
            <div class="list">
              ${checkins.map(({ norm }) => `
                <div class="list-item">
                  <span class="list-icon">${icon('pin')}</span>
                  <div class="list-item-main">
                    <div class="list-item-title">${esc(norm.title)}</div>
                    <div class="list-item-sub">${esc(norm.sub)}</div>
                  </div>
                  <div class="list-item-end">${renderBadge(norm.badge, 'Hadir')}</div>
                </div>
              `).join('')}
            </div>
          ` : emptyHtml('qr', 'Belum ada riwayat check-in', 'Riwayat kunjungan gym Anda akan tercatat di sini.')}
        </section>
      </div>
    `;

    if (state.monitor.open) {
      renderGymMonitorCard();
      loadGymMonitor(token, Boolean(state.monitor.lastData));
    }

    const form = $('#self-checkin-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = $('#checkin-qr-input');
        const qrData = input.value.trim();
        if (!qrData) {
          input.focus();
          return;
        }
        await submitSelfCheckin(qrData, $('#checkin-submit'));
      });
    }
  }

  async function submitSelfCheckin(qrData, btn) {
    setBusy(btn, true, 'Memproses...');
    try {
      const res = await api('/member-scan-checkin', { method: 'POST', json: { qr_data: qrData } });
      const msg = text(pick(unwrap(res), 'message'), 'Check-in berhasil dicatat.');
      toast(msg, 'success');
      if (routeFromHash() === 'checkin') renderRoute();
    } catch (err) {
      toast(err.message || 'Check-in gagal.', 'error');
    } finally {
      setBusy(btn, false);
    }
  }

  async function renderPrograms(token) {
    page.innerHTML = skeletonHtml(3);
    const [progRes, histRes, sessRes] = await Promise.allSettled([
      api('/programs'),
      api('/programs/history'),
      api('/sessions')
    ]);
    if (token !== state.viewToken) return;
    if (progRes.status === 'rejected') {
      if (progRes.reason && progRes.reason.status === 401) return;
      page.innerHTML = errorHtml(progRes.reason && progRes.reason.message);
      return;
    }

    const programs = listOf(progRes.value, ['programs']);
    const history = histRes.status === 'fulfilled' ? listOf(histRes.value, ['history', 'programs', 'sessions']) : [];
    const sessions = sessRes.status === 'fulfilled' ? listOf(sessRes.value, ['sessions']) : [];
    const activeSession = sessions.find((s) => /^(active|ongoing|in_progress|started|berlangsung)$/i.test(text(pick(s, 'status'))));

    page.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Program Latihan</h1>
          <p>Panduan gerakan, target set/repetisi, dan catatan sesi latihan Anda.</p>
        </div>
      </div>

      ${activeSession ? `
        <div class="alert alert-info">
          ${icon('activity')}
          <div class="list-item-main">
            <strong>Sesi latihan sedang berlangsung</strong>
            <div class="small">${esc(text(pick(activeSession, 'program_name', 'title'), 'Sesi aktif'))} · Mulai ${esc(fmtTime(pick(activeSession, 'started_at', 'created_at')) || 'baru saja')}</div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="complete-session" data-session-id="${esc(text(pick(activeSession, 'id', 'session_id')))}">
            ${icon('check')}<span class="btn-label">Selesaikan</span>
          </button>
        </div>
      ` : ''}

      <section class="section">
        <div class="section-head"><h2>Daftar Program</h2></div>
        ${programs.length ? `
          <div class="stack">
            ${programs.map((p) => {
              const progId = text(pick(p, 'id', 'program_id'));
              const exercises = listOf(p, ['exercises', 'items', 'workouts']);
              const trainer = text(pick(p, 'trainer_name', 'coach_name') || (isObj(p.trainer) ? pick(p.trainer, 'name') : ''));
              const sessNum = pick(p, 'session_count', 'total_sessions', 'sessions_count');
              return `
                <article class="program-card">
                  <div class="program-head">
                    <div>
                      <h3 class="program-title">${esc(text(pick(p, 'title', 'name', 'program_name'), 'Program Latihan'))}</h3>
                      <div class="program-meta">
                        ${trainer ? `<span>${icon('user')}<span>${esc(trainer)}</span></span>` : ''}
                        ${sessNum ? `<span>${icon('calendar')}<span>${esc(String(sessNum))} sesi</span></span>` : ''}
                        ${pick(p, 'level', 'goal') ? `<span>${icon('activity')}<span>${esc(text(pick(p, 'level', 'goal')))}</span></span>` : ''}
                      </div>
                    </div>
                    ${renderBadge(pick(p, 'status'), 'Aktif')}
                  </div>
                  ${pick(p, 'description', 'notes') ? `<p class="card-sub">${esc(text(pick(p, 'description', 'notes')))}</p>` : ''}
                  ${exercises.length ? `
                    <ul class="exercise-list">
                      ${exercises.map((ex) => {
                        const sets = pick(ex, 'sets', 'total_sets');
                        const reps = pick(ex, 'reps', 'total_reps');
                        const dose = [sets ? `${sets} set` : '', reps ? `${reps} rep` : ''].filter(Boolean).join(' × ');
                        const note = text(pick(ex, 'notes', 'description', 'instructions', 'rest'));
                        return `
                          <li class="exercise-item">
                            <details>
                              <summary>
                                <span class="exercise-name">${esc(text(pick(ex, 'name', 'exercise_name', 'title'), 'Gerakan'))}</span>
                                <span class="exercise-dose">${esc(dose || text(pick(ex, 'duration'), '-'))}</span>
                              </summary>
                              ${note ? `<p class="exercise-note">${esc(note)}</p>` : ''}
                            </details>
                          </li>
                        `;
                      }).join('')}
                    </ul>
                  ` : ''}
                  ${progId && !activeSession ? `
                    <div class="program-actions">
                      <button type="button" class="btn btn-primary btn-sm" data-action="start-session" data-program-id="${esc(progId)}">
                        ${icon('play')}<span class="btn-label">Mulai Sesi Latihan</span>
                      </button>
                    </div>
                  ` : ''}
                </article>
              `;
            }).join('')}
          </div>
        ` : emptyHtml('dumbbell', 'Belum ada program latihan', 'Program latihan dari trainer Anda akan muncul di sini.')}
      </section>

      ${history.length ? `
        <section class="section">
          <div class="section-head"><h2>Riwayat Latihan</h2></div>
          <div class="list">
            ${history.map((h) => `
              <div class="list-item">
                <span class="list-icon">${icon('check')}</span>
                <div class="list-item-main">
                  <div class="list-item-title">${esc(text(pick(h, 'program_name', 'title', 'name'), 'Sesi Latihan'))}</div>
                  <div class="list-item-sub">${esc(fmtDate(pick(h, 'completed_at', 'ended_at', 'date', 'created_at'), true))}</div>
                </div>
                <div class="list-item-end">${renderBadge(pick(h, 'status'), 'Selesai')}</div>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}
    `;
  }

  async function renderProgress(token) {
    page.innerHTML = skeletonHtml(3);
    let data;
    try {
      data = await api('/progress');
    } catch (err) {
      if (token !== state.viewToken) return;
      if (err.status === 401) return;
      page.innerHTML = errorHtml(err.message);
      return;
    }
    if (token !== state.viewToken) return;

    const entries = listOf(data, ['progress', 'records', 'history', 'logs']);
    const latest = entries[0] || unwrap(data, ['latest', 'summary']);
    const hasLatest = isObj(latest) && (pick(latest, 'weight', 'body_fat', 'muscle_mass', 'bmi', 'height') !== undefined);

    page.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Progress Tubuh</h1>
          <p>Pantau perkembangan berat badan, lemak tubuh, massa otot, dan komposisi tubuh.</p>
        </div>
      </div>

      ${hasLatest ? `
        <section class="grid grid-4">
          <div class="metric-card">
            <small>Berat Badan</small>
            <strong>${esc(pick(latest, 'weight') !== undefined ? `${pick(latest, 'weight')} kg` : '-')}</strong>
            <span>Pengukuran terbaru</span>
          </div>
          <div class="metric-card">
            <small>Lemak Tubuh</small>
            <strong>${esc(pick(latest, 'body_fat') !== undefined ? `${pick(latest, 'body_fat')}%` : '-')}</strong>
            <span>Body fat</span>
          </div>
          <div class="metric-card">
            <small>Massa Otot</small>
            <strong>${esc(pick(latest, 'muscle_mass') !== undefined ? `${pick(latest, 'muscle_mass')} kg` : '-')}</strong>
            <span>Muscle mass</span>
          </div>
          <div class="metric-card">
            <small>BMI / Tinggi</small>
            <strong>${esc(text(pick(latest, 'bmi', 'height'), '-'))}</strong>
            <span>${pick(latest, 'bmi') !== undefined ? 'Indeks massa tubuh' : 'cm'}</span>
          </div>
        </section>
      ` : ''}

      <section class="section">
        <div class="section-head"><h2>Riwayat Pengukuran</h2></div>
        ${entries.length ? `
          <div class="progress-list">
            ${entries.map((e) => `
              <article class="progress-entry">
                <div class="progress-entry-head">
                  <span>${esc(dayName(pick(e, 'recorded_at', 'date', 'created_at')) || fmtDate(pick(e, 'recorded_at', 'date', 'created_at')))}</span>
                  ${pick(e, 'trainer_name') ? `<span class="muted small">Trainer: ${esc(text(pick(e, 'trainer_name')))}</span>` : ''}
                </div>
                <div class="progress-entry-grid">
                  ${pick(e, 'weight') !== undefined ? `<div class="progress-mini"><small>Berat</small><strong>${esc(String(pick(e, 'weight')))} kg</strong></div>` : ''}
                  ${pick(e, 'body_fat') !== undefined ? `<div class="progress-mini"><small>Body Fat</small><strong>${esc(String(pick(e, 'body_fat')))}%</strong></div>` : ''}
                  ${pick(e, 'muscle_mass') !== undefined ? `<div class="progress-mini"><small>Massa Otot</small><strong>${esc(String(pick(e, 'muscle_mass')))} kg</strong></div>` : ''}
                  ${pick(e, 'bmi') !== undefined ? `<div class="progress-mini"><small>BMI</small><strong>${esc(String(pick(e, 'bmi')))}</strong></div>` : ''}
                </div>
                ${pick(e, 'notes', 'note') ? `<p class="card-sub">${esc(text(pick(e, 'notes', 'note')))}</p>` : ''}
              </article>
            `).join('')}
          </div>
        ` : emptyHtml('activity', 'Belum ada data progress', 'Hasil pengukuran komposisi tubuh dari trainer akan tampil di sini.')}
      </section>
    `;
  }

  async function renderVideos(token) {
    page.innerHTML = skeletonHtml(3);
    let data;
    try {
      data = await api('/videos');
    } catch (err) {
      if (token !== state.viewToken) return;
      page.innerHTML = errorHtml(err.message);
      return;
    }
    if (token !== state.viewToken) return;

    const videos = listOf(data, ['videos']);
    cache.videos = videos;

    page.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Video Latihan</h1>
          <p>Panduan teknik gerakan dan materi latihan.</p>
        </div>
      </div>

      ${videos.length ? `
        <div class="grid grid-3">
          ${videos.map((v, idx) => {
            const url = text(pick(v, 'video_url', 'url', 'link'));
            const yt = youtubeId(url);
            const thumb = safeImg(pick(v, 'thumbnail_url', 'thumbnail', 'image_url')) || (yt ? `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` : '');
            const title = text(pick(v, 'title', 'name'), 'Video Latihan');
            return `
              <article class="video-card">
                <div class="video-thumb">
                  ${thumb ? `<img src="${esc(thumb)}" alt="${esc(title)}" loading="lazy">` : ''}
                  <span class="video-play">${icon('play')}</span>
                </div>
                <div class="video-body">
                  <h3>${esc(title)}</h3>
                  <p>${esc(text(pick(v, 'description', 'desc'), 'Tonton panduan gerakan dengan benar.'))}</p>
                  <button type="button" class="btn btn-secondary btn-sm" data-action="play-video" data-video-idx="${idx}">
                    ${icon('play')}<span>Tonton Video</span>
                  </button>
                </div>
              </article>
            `;
          }).join('')}
        </div>
      ` : emptyHtml('play', 'Belum ada video', 'Video panduan latihan akan ditambahkan di sini.')}
    `;

    $$('.video-thumb img', page).forEach((img) => {
      img.addEventListener('error', () => { img.hidden = true; }, { once: true });
    });
  }

  function openVideoModal(v) {
    if (!v) return;
    const title = text(pick(v, 'title', 'name'), 'Video Latihan');
    const url = safeLink(pick(v, 'video_url', 'url', 'link'));
    const yt = youtubeId(url);
    let player = '';
    if (yt) {
      player = `<iframe class="video-embed" src="https://www.youtube-nocookie.com/embed/${esc(yt)}?rel=0" title="${esc(title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    } else if (url && /\.(mp4|webm|ogg)(\?|$)/i.test(url)) {
      player = `<video class="video-embed" src="${esc(url)}" controls playsinline></video>`;
    } else if (url) {
      player = `<a class="btn btn-primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>Buka Video</span></a>`;
    } else {
      player = `<p class="muted">URL video tidak tersedia.</p>`;
    }

    openModal(title, `
      <div class="stack">
        ${player}
        ${pick(v, 'description', 'desc') ? `<p class="small muted">${esc(text(pick(v, 'description', 'desc')))}</p>` : ''}
      </div>
    `);
  }

  async function renderNotifications(token) {
    page.innerHTML = skeletonHtml(3);
    let data;
    try {
      data = await api('/notifications');
    } catch (err) {
      if (token !== state.viewToken) return;
      if (err.status === 401) return;
      page.innerHTML = errorHtml(err.message);
      return;
    }
    if (token !== state.viewToken) return;

    const items = listOf(data, ['notifications']);
    setUnreadCount(items.filter((n) => !bool(pick(n, 'is_read', 'read')) && !pick(n, 'read_at')).length);

    page.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Notifikasi</h1>
          <p>Informasi membership, pembayaran, dan pengingat jadwal latihan.</p>
        </div>
      </div>

      ${items.length ? `
        <div class="list">
          ${items.map((n) => {
            const unread = !bool(pick(n, 'is_read', 'read')) && !pick(n, 'read_at');
            return `
              <article class="list-item${unread ? ' is-unread' : ''}">
                <span class="list-icon">${icon('bell')}</span>
                <div class="list-item-main">
                  <div class="list-item-title">${esc(text(pick(n, 'title', 'subject', 'type'), 'Notifikasi'))}</div>
                  <div class="list-item-sub">${esc(text(pick(n, 'message', 'body', 'content', 'description'), ''))}</div>
                </div>
                <div class="list-item-end">
                  <span class="muted small">${esc(relTime(pick(n, 'created_at', 'sent_at', 'date')))}</span>
                  ${unread ? '<span class="badge badge-warn">Baru</span>' : ''}
                </div>
              </article>
            `;
          }).join('')}
        </div>
      ` : emptyHtml('bell', 'Tidak ada notifikasi', 'Semua pembaruan akun Anda akan muncul di sini.')}
    `;
  }

  async function renderPayments(token) {
    page.innerHTML = skeletonHtml(3);
    const [payRes, methodRes] = await Promise.allSettled([api('/payments'), api('/payment-methods')]);
    if (token !== state.viewToken) return;
    if (payRes.status === 'rejected') {
      if (payRes.reason && payRes.reason.status === 401) return;
      page.innerHTML = errorHtml(payRes.reason && payRes.reason.message);
      return;
    }

    const payments = listOf(payRes.value, ['payments', 'transactions']);
    if (methodRes.status === 'fulfilled') {
      cache.paymentMethods = listOf(methodRes.value, ['payment_methods', 'methods']);
    }
    cache.payments = payments;

    page.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Riwayat Pembayaran</h1>
          <p>Pantau tagihan paket, status verifikasi, dan unggah bukti transfer Anda.</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="open-upload-proof">
            ${icon('upload')}<span>Upload Bukti Bayar</span>
          </button>
        </div>
      </div>

      ${payments.length ? `
        <div class="list">
          ${payments.map((p, idx) => {
            const invNo = text(pick(p, 'invoice_number', 'code', 'reference', 'id'), '-');
            const payId = text(pick(p, 'id', 'payment_id'));
            const status = text(pick(p, 'status'), 'Pending');
            const pkgName = text(pick(p, 'package_name', 'title') || (isObj(p.package) ? pick(p.package, 'name') : ''), 'Pembayaran Paket');
            const canUpload = !/^(paid|lunas|verified|approved|success)$/i.test(status);
            return `
              <article class="list-item">
                <span class="list-icon">${icon('receipt')}</span>
                <div class="list-item-main">
                  <div class="list-item-title">${esc(pkgName)} · <span class="muted">${esc(invNo)}</span></div>
                  <div class="list-item-sub">${esc(money(pick(p, 'total', 'amount', 'price')))} · ${esc(text(pick(p, 'payment_method', 'method'), '-'))} · ${esc(fmtDate(pick(p, 'created_at', 'paid_at', 'date'), true))}</div>
                  <div class="row section">
                    <button type="button" class="btn btn-ghost btn-sm" data-action="payment-detail" data-pay-idx="${idx}">Detail</button>
                    ${canUpload ? `<button type="button" class="btn btn-secondary btn-sm" data-action="open-upload-proof" data-payment-id="${esc(payId)}" data-invoice="${esc(invNo !== '-' ? invNo : '')}">${icon('upload')}<span>Upload Bukti</span></button>` : ''}
                  </div>
                </div>
                <div class="list-item-end">${renderBadge(status)}</div>
              </article>
            `;
          }).join('')}
        </div>
      ` : emptyHtml('receipt', 'Belum ada pembayaran', 'Tagihan dan bukti pembayaran Anda akan muncul di sini.', '<a class="btn btn-primary btn-sm" href="#/packages">Pilih Paket</a>')}
    `;
  }

  function openUploadProofModal(paymentId = '', invoiceNumber = '') {
    openModal('Upload Bukti Pembayaran', `
      <form id="upload-proof-form" class="form-stack">
        ${invoiceNumber ? `
          <div class="invoice-box kv">
            <div class="kv-row"><dt class="kv-key">No. Invoice</dt><dd class="kv-val">${esc(invoiceNumber)}</dd></div>
          </div>
        ` : `
          <div class="field">
            <label for="up-invoice">No. Invoice / Referensi (opsional)</label>
            <input id="up-invoice" name="invoice_number" type="text" placeholder="Contoh: INV-2026-001">
          </div>
        `}
        <div class="field">
          <label for="up-file">Foto / Bukti Transfer</label>
          <input id="up-file" class="input-file" name="payment_proof" type="file" accept="image/*" required>
          <p class="field-hint">Format JPG/PNG/WebP, maksimal 10 MB.</p>
        </div>
        <div class="field">
          <label for="up-notes">Catatan (opsional)</label>
          <textarea id="up-notes" name="notes" placeholder="Nama pengirim atau keterangan tambahan"></textarea>
        </div>
        <div id="up-error" class="alert alert-error" role="alert" hidden></div>
        <div class="row">
          <button type="submit" class="btn btn-primary" id="up-submit">
            ${icon('upload')}<span class="btn-label">Kirim Bukti</span>
          </button>
          <button type="button" class="btn btn-secondary" data-action="modal-close">
            <span class="btn-label">Batal</span>
          </button>
        </div>
      </form>
    `);

    const form = $('#upload-proof-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = $('#up-error');
      const btn = $('#up-submit');
      const file = $('#up-file').files[0];
      errBox.hidden = true;
      if (!file) {
        errBox.textContent = 'Pilih file bukti pembayaran terlebih dahulu.';
        errBox.hidden = false;
        return;
      }
      if (file.size > 10 << 20) {
        errBox.textContent = 'Ukuran file maksimal 10 MB.';
        errBox.hidden = false;
        return;
      }

      const fd = new FormData();
      fd.append('payment_proof', file);
      if (paymentId) fd.append('payment_id', paymentId);
      const inv = invoiceNumber || ($('#up-invoice') ? $('#up-invoice').value.trim() : '');
      if (inv) fd.append('invoice_number', inv);
      const notes = $('#up-notes').value.trim();
      if (notes) fd.append('notes', notes);

      setBusy(btn, true, 'Mengunggah...');
      try {
        await api('/payments', { method: 'POST', form: fd });
        closeModal();
        toast('Bukti pembayaran berhasil dikirim.', 'success');
        if (routeFromHash() === 'payments') renderRoute();
      } catch (err) {
        errBox.textContent = err.message || 'Gagal mengunggah bukti pembayaran.';
        errBox.hidden = false;
      } finally {
        setBusy(btn, false);
      }
    });
  }

  async function renderProfile(token) {
    page.innerHTML = skeletonHtml(2);
    try {
      await refreshMe();
    } catch (err) {
      if (token !== state.viewToken) return;
      if (err.status === 401) return;
      page.innerHTML = errorHtml(err.message);
      return;
    }
    if (token !== state.viewToken) return;

    const u = state.user;
    const ms = activeMembership(u);
    const photo = userPhoto();
    const name = userName();

    page.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Akun</h1>
          <p>Kelola langganan, riwayat aktivitas, dan informasi keanggotaan Anda.</p>
        </div>
      </div>

      <div class="stack">
        <section class="card">
          <div class="profile-head">
            ${photo
              ? `<img id="profile-avatar-img" class="avatar avatar-xl" src="${esc(photo)}" alt="${esc(name)}"><span id="profile-avatar-fb" class="avatar avatar-xl avatar-fallback" hidden>${esc(initials(name))}</span>`
              : `<span class="avatar avatar-xl avatar-fallback">${esc(initials(name))}</span>`}
            <div class="list-item-main">
              <h2 class="profile-name">${esc(name)}</h2>
              <p class="muted small">Kode Member: ${esc(userCode() || '-')}</p>
              <div class="row section">
                ${renderBadge(ms.status, 'Member')}
                <button type="button" class="btn btn-secondary btn-sm" data-action="open-upload-photo">
                  ${icon('camera')}<span>Ganti Foto</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        <nav class="account-menu" aria-label="Menu Akun">
          <a class="account-row" href="#/packages">
            <span class="list-icon">${icon('package')}</span>
            <div class="account-row-body">
              <strong>Langganan &amp; Paket</strong>
              <span>${esc(ms.name ? `Paket aktif: ${ms.name}` : 'Lihat paket, promo & perpanjangan')}</span>
            </div>
            <span class="account-row-chevron">${icon('chevron')}</span>
          </a>
          <a class="account-row" href="#/checkin">
            <span class="list-icon">${icon('qr')}</span>
            <div class="account-row-body">
              <strong>Riwayat Check-in</strong>
              <span>Catatan kehadiran &amp; kartu QR member</span>
            </div>
            <span class="account-row-chevron">${icon('chevron')}</span>
          </a>
          <a class="account-row" href="#/payments">
            <span class="list-icon">${icon('receipt')}</span>
            <div class="account-row-body">
              <strong>Riwayat Pembayaran</strong>
              <span>Tagihan, status &amp; upload bukti transfer</span>
            </div>
            <span class="account-row-chevron">${icon('chevron')}</span>
          </a>
          <button type="button" class="account-row" data-action="open-support">
            <span class="list-icon">${icon('help')}</span>
            <div class="account-row-body">
              <strong>Bantuan &amp; Dukungan</strong>
              <span>Panduan aplikasi &amp; kontak front office</span>
            </div>
            <span class="account-row-chevron">${icon('chevron')}</span>
          </button>
          ${state.installPrompt ? `
            <button type="button" class="account-row" data-action="install-pwa">
              <span class="list-icon">${icon('upload')}</span>
              <div class="account-row-body">
                <strong>Install Aplikasi</strong>
                <span>Tambahkan ke layar utama perangkat Anda</span>
              </div>
              <span class="account-row-chevron">${icon('chevron')}</span>
            </button>
          ` : ''}
        </nav>

        <section class="card">
          <h2 class="card-title">Data Akun</h2>
          <dl class="kv section">
            <div class="kv-row"><dt>Nama Lengkap</dt><dd>${esc(name)}</dd></div>
            <div class="kv-row"><dt>No. HP</dt><dd>${esc(text(pick(u, 'phone', 'no_hp', 'phone_number'), '-'))}</dd></div>
            <div class="kv-row"><dt>Email</dt><dd>${esc(text(pick(u, 'email'), '-'))}</dd></div>
            <div class="kv-row"><dt>Jenis Kelamin</dt><dd>${esc(text(pick(u, 'gender', 'jenis_kelamin'), '-'))}</dd></div>
            <div class="kv-row"><dt>Alamat</dt><dd>${esc(text(pick(u, 'address', 'alamat'), '-'))}</dd></div>
            <div class="kv-row"><dt>Paket Aktif</dt><dd>${esc(ms.name || '-')}</dd></div>
            <div class="kv-row"><dt>Berlaku s/d</dt><dd>${esc(ms.endDate ? fmtDate(ms.endDate) : '-')}</dd></div>
            <div class="kv-row"><dt>Bergabung</dt><dd>${esc(pick(u, 'created_at', 'joined_at') ? fmtDate(pick(u, 'created_at', 'joined_at')) : '-')}</dd></div>
          </dl>
        </section>

        <div>
          <button type="button" class="btn btn-danger" data-action="ask-logout">
            ${icon('logout')}<span>Keluar Akun</span>
          </button>
        </div>
      </div>
    `;

    const pImg = $('#profile-avatar-img');
    const pFb = $('#profile-avatar-fb');
    if (pImg && pFb) {
      pImg.addEventListener('error', () => {
        pImg.hidden = true;
        pFb.hidden = false;
      }, { once: true });
    }
  }

  function openUploadPhotoModal() {
    openModal('Ganti Foto Profil', `
      <form id="upload-photo-form" class="form-stack">
        <div class="field">
          <label for="photo-file">Pilih Foto</label>
          <input id="photo-file" class="input-file" name="photo" type="file" accept="image/*" required>
          <p class="field-hint">Format JPG/PNG/WebP, maksimal 7 MB.</p>
        </div>
        <div id="photo-error" class="alert alert-error" role="alert" hidden></div>
        <div class="row">
          <button type="submit" class="btn btn-primary" id="photo-submit">
            ${icon('upload')}<span class="btn-label">Simpan Foto</span>
          </button>
          <button type="button" class="btn btn-secondary" data-action="modal-close">
            <span class="btn-label">Batal</span>
          </button>
        </div>
      </form>
    `);

    const form = $('#upload-photo-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = $('#photo-error');
      const btn = $('#photo-submit');
      const file = $('#photo-file').files[0];
      errBox.hidden = true;
      if (!file) {
        errBox.textContent = 'Pilih file foto terlebih dahulu.';
        errBox.hidden = false;
        return;
      }
      if (file.size > 7 << 20) {
        errBox.textContent = 'Ukuran foto maksimal 7 MB.';
        errBox.hidden = false;
        return;
      }

      const fd = new FormData();
      fd.append('photo', file);
      setBusy(btn, true, 'Mengunggah...');
      try {
        await api('/me/photo', { method: 'POST', form: fd });
        closeModal();
        toast('Foto profil diperbarui.', 'success');
        if (routeFromHash() === 'profile') renderRoute();
        else refreshMe().catch(() => {});
      } catch (err) {
        errBox.textContent = err.message || 'Gagal mengunggah foto.';
        errBox.hidden = false;
      } finally {
        setBusy(btn, false);
      }
    });
  }

  /* ---------- Router ---------- */

  const ROUTE_RENDERERS = {
    home: renderHome,
    packages: renderPackages,
    checkin: renderCheckin,
    programs: renderPrograms,
    progress: renderProgress,
    videos: renderVideos,
    notifications: renderNotifications,
    payments: renderPayments,
    profile: renderProfile
  };

  function routeFromHash() {
    const clean = location.hash.replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(ROUTE_RENDERERS, clean) ? clean : '';
  }

  function setActiveNav(route) {
    $$('[data-nav]').forEach((link) => {
      const active = link.dataset.nav === route;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    ['.sidebar-nav', '.bottom-nav'].forEach((sel) => {
      const nav = $(sel);
      if (!nav) return;
      const idx = $$('[data-nav]', nav).findIndex((el) => el.dataset.nav === route);
      nav.dataset.activeIdx = String(idx);
    });
    const base = state.settings.name || 'Gym Management System';
    const title = ROUTE_TITLES[route] || 'Portal Member';
    document.title = `${title} - ${base}`;
  }

  function applySearchFilter(query) {
    const q = text(query).trim().toLowerCase();
    const targets = $$('.list-item, .package-card, .program-card, .video-card, .progress-entry, .pay-method', page);
    targets.forEach((el) => {
      el.hidden = q ? !el.textContent.toLowerCase().includes(q) : false;
    });
  }

  function renderRoute() {
    const route = routeFromHash() || 'home';
    const token = ++state.viewToken;
    setActiveNav(route);
    const searchInput = $('#global-search');
    if (searchInput) searchInput.value = '';
    const main = $('#main');
    if (main) main.scrollTop = 0;
    window.scrollTo({ top: 0, behavior: 'auto' });
    Promise.resolve(ROUTE_RENDERERS[route](token)).catch((err) => {
      if (token === state.viewToken) {
        page.innerHTML = errorHtml((err && err.message) || 'Gagal menampilkan halaman.');
      }
    });
  }

  /* ---------- Global actions & init ---------- */

  function bindActions() {
    document.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;

      switch (action) {
        case 'modal-close':
          closeModal();
          break;
        case 'open-mobile-menu':
          openMobileMenuModal();
          break;
        case 'open-support':
          openSupportModal();
          break;
        case 'install-pwa': {
          const promptEvent = state.installPrompt;
          if (!promptEvent) break;
          state.installPrompt = null;
          promptEvent.prompt();
          promptEvent.userChoice.catch(() => {}).finally(() => {
            if (routeFromHash() === 'profile') renderRoute();
          });
          break;
        }
        case 'chart-range': {
          const next = btn.dataset.range || 'week';
          state.chartRange = next;
          const tabs = $('.chart-tabs', page);
          if (tabs) tabs.dataset.activeIdx = String(next === 'year' ? 2 : next === 'month' ? 1 : 0);
          $$('.chart-tab', page).forEach((t) => t.classList.toggle('is-active', t.dataset.range === next));
          const body = $('#activity-chart-body');
          if (body) body.innerHTML = renderActivityChartSvg(cache.checkins || [], next);
          const sub = $('#activity-chart-sub');
          if (sub) sub.textContent = activityPeriodSummary(cache.checkins || [], next);
          break;
        }
        case 'logout-confirm':
          await doLogout(btn);
          break;
        case 'ask-logout':
          askLogout();
          break;
        case 'retry-route':
          renderRoute();
          break;
        case 'copy-text':
          await copyText(btn.dataset.copy, btn.dataset.label || 'Teks');
          break;
        case 'open-checkout': {
          const pkg = cache.packages[Number(btn.dataset.pkgIdx)];
          openCheckoutModal(pkg);
          break;
        }
        case 'payment-detail': {
          const pay = cache.payments[Number(btn.dataset.payIdx)];
          if (pay) showInvoiceModal(pay);
          break;
        }
        case 'open-upload-proof':
          openUploadProofModal(btn.dataset.paymentId || '', btn.dataset.invoice || '');
          break;
        case 'open-upload-photo':
          openUploadPhotoModal();
          break;
        case 'play-video': {
          const v = cache.videos[Number(btn.dataset.videoIdx)];
          openVideoModal(v);
          break;
        }
        case 'scan-checkin':
          openScanner({
            onDetect(value) {
              const input = $('#checkin-qr-input');
              if (input) input.value = value;
              submitSelfCheckin(value, $('#checkin-submit'));
            },
            onError(msg) {
              toast(msg, 'error');
            }
          });
          break;
        case 'start-session': {
          const rawId = btn.dataset.programId;
          if (!rawId) return;
          const programId = /^\d+$/.test(rawId) ? Number(rawId) : rawId;
          setBusy(btn, true, 'Memulai...');
          try {
            await api('/sessions', { method: 'POST', json: { program_id: programId } });
            toast('Sesi latihan dimulai.', 'success');
            renderRoute();
          } catch (err) {
            toast(err.message || 'Gagal memulai sesi.', 'error');
          } finally {
            setBusy(btn, false);
          }
          break;
        }
        case 'complete-session': {
          const sessionId = btn.dataset.sessionId;
          if (!sessionId) return;
          setBusy(btn, true, 'Menyelesaikan...');
          try {
            await api(`/sessions/${encodeURIComponent(sessionId)}/complete`, { method: 'POST', json: {} });
            toast('Sesi latihan selesai. Kerja bagus!', 'success');
            renderRoute();
          } catch (err) {
            toast(err.message || 'Gagal menyelesaikan sesi.', 'error');
          } finally {
            setBusy(btn, false);
          }
          break;
        }
        case 'toggle-gym-monitor': {
          state.monitor.open = !state.monitor.open;
          const wrap = $('#gym-monitor-wrap');
          const card = $('#gym-monitor-card');
          const sub = $('#gm-toggle-sub');
          if (wrap) wrap.classList.toggle('is-open', state.monitor.open);
          btn.setAttribute('aria-expanded', state.monitor.open ? 'true' : 'false');
          if (sub) sub.textContent = state.monitor.open ? 'Klik untuk tutup pantauan live' : 'Klik untuk buka pantauan live';
          if (card) card.hidden = !state.monitor.open;
          if (state.monitor.open) {
            renderGymMonitorCard();
            loadGymMonitor(state.viewToken, Boolean(state.monitor.lastData));
          }
          break;
        }
      }
    });

    const sidebarLogout = $('#sidebar-logout');
    if (sidebarLogout) sidebarLogout.addEventListener('click', askLogout);

    const searchInput = $('#global-search');
    const searchForm = $('#global-search-form');
    if (searchInput) {
      searchInput.addEventListener('input', () => applySearchFilter(searchInput.value));
    }
    if (searchForm) {
      searchForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
        if (!q) return;
        const routes = [
          [['home', 'beranda'], 'home'],
          [['check', 'qr', 'hadir'], 'checkin'],
          [['program', 'latihan', 'sesi'], 'programs'],
          [['progress', 'berat', 'bmi', 'otot'], 'progress'],
          [['paket', 'langganan', 'promo'], 'packages'],
          [['bayar', 'tagihan', 'invoice'], 'payments'],
          [['video', 'tonton'], 'videos'],
          [['notif', 'pesan'], 'notifications'],
          [['akun', 'profil', 'bantuan'], 'profile']
        ];
        const hit = routes.find(([keys]) => keys.some((k) => q.includes(k)));
        if (hit && routeFromHash() !== hit[1]) {
          location.hash = '#/' + hit[1];
        } else {
          applySearchFilter(q);
        }
      });
    }

    window.addEventListener('hashchange', () => {
      if (!appView.hidden) renderRoute();
    });
  }

  function registerPWA() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.installPrompt = e;
      if (!appView.hidden && routeFromHash() === 'profile') renderRoute();
    });
    window.addEventListener('appinstalled', () => {
      state.installPrompt = null;
      if (!appView.hidden && routeFromHash() === 'profile') renderRoute();
    });
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      });
    }
  }

  function renderGymMonitorCard(errorMsg = '') {
    const host = $('#gym-monitor-card');
    if (!host) return;
    if (!state.monitor.open) {
      host.hidden = true;
      return;
    }
    const d = state.monitor.lastData;
    if (d && d.configured === false) {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    const items = d && Array.isArray(d.items) ? d.items : [];
    const total = d && typeof d.total === 'number' ? d.total : 0;
    const todayCount = d && typeof d.today_count === 'number' ? d.today_count : 0;
    const curPage = d && d.page ? d.page : state.monitor.page;
    const lastPage = d && d.last_page ? d.last_page : 1;
    const updated = d && d.updated_at ? fmtTime(d.updated_at) : '';
    const todayIso = new Date().toLocaleDateString('en-CA');

    host.innerHTML = `
      <div class="section-head monitor-head">
        <div>
          <h2>Monitoring Check-in Gym</h2>
          <p class="card-sub">Pantauan check-in live${updated ? ` · Update ${esc(updated)}` : ''}</p>
        </div>
        <div class="monitor-head-actions">
          <span class="badge badge-success">Hari ini ${esc(String(todayCount))}</span>
          <button type="button" class="btn btn-secondary btn-sm" id="gm-refresh">
            ${icon('refresh')}<span class="btn-label">Refresh</span>
          </button>
        </div>
      </div>

      <form id="gm-filter-form" class="admin-filters section">
        <input id="gm-search" class="input" type="search" value="${esc(state.monitor.search)}" placeholder="Cari nama atau kode member…">
        <input id="gm-date" class="input" type="date" value="${esc(state.monitor.date)}" aria-label="Filter tanggal">
        <button type="button" class="btn btn-secondary btn-sm" id="gm-today">Hari Ini</button>
        <button type="button" class="btn btn-ghost btn-sm" id="gm-reset">Reset</button>
      </form>

      ${errorMsg ? `<div class="section alert alert-error" role="alert">${icon('alert')}<span>${esc(errorMsg)}</span></div>` : ''}

      <div class="section">
        ${!d && !errorMsg ? skeletonHtml(2) : items.length ? `
          <div class="gm-list">
            ${items.map((it) => `
              <div class="gm-row">
                <span class="avatar avatar-sm avatar-fallback">${esc(initials(it.name))}</span>
                <div class="gm-row-main">
                  <div class="gm-row-top">
                    <strong>${esc(text(it.name, '-'))}</strong>
                    ${renderBadge(it.method, 'Check-in')}
                  </div>
                  <div class="gm-row-meta">
                    <span class="code-pill">${esc(text(it.member_code, '-'))}</span>
                    <span class="gm-time">${icon('clock')}<span>${esc(text(it.time, '-'))}</span></span>
                  </div>
                </div>
              </div>
            `).join('')}
          </div>
          <div class="section pagination">
            <span class="muted small">Hal. ${esc(String(curPage))}/${esc(String(lastPage))} · ${esc(String(total))} total</span>
            <div class="row pagination-actions">
              <button type="button" class="btn btn-secondary btn-sm" id="gm-prev"${curPage <= 1 ? ' disabled' : ''}>Sebelumnya</button>
              <button type="button" class="btn btn-secondary btn-sm" id="gm-next"${curPage >= lastPage ? ' disabled' : ''}>Berikutnya</button>
            </div>
          </div>
        ` : emptyHtml('qr', 'Belum ada data check-in', state.monitor.date === todayIso ? 'Belum ada member yang check-in hari ini.' : 'Tidak ada data check-in sesuai filter.')}
      </div>
    `;

    const refreshBtn = $('#gm-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', () => loadGymMonitor(state.viewToken, false));

    const filterForm = $('#gm-filter-form');
    if (filterForm) {
      filterForm.addEventListener('submit', (e) => {
        e.preventDefault();
        state.monitor.search = $('#gm-search').value.trim();
        state.monitor.date = $('#gm-date').value;
        state.monitor.page = 1;
        loadGymMonitor(state.viewToken, false);
      });
    }

    const dateInput = $('#gm-date');
    if (dateInput) {
      dateInput.addEventListener('change', () => {
        state.monitor.search = $('#gm-search').value.trim();
        state.monitor.date = dateInput.value;
        state.monitor.page = 1;
        loadGymMonitor(state.viewToken, false);
      });
    }

    let searchTimer = null;
    const searchInput = $('#gm-search');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        window.clearTimeout(searchTimer);
        searchTimer = window.setTimeout(() => {
          state.monitor.search = searchInput.value.trim();
          state.monitor.page = 1;
          loadGymMonitor(state.viewToken, false);
        }, 380);
      });
    }

    const todayBtn = $('#gm-today');
    if (todayBtn) {
      todayBtn.addEventListener('click', () => {
        state.monitor.date = todayIso;
        state.monitor.page = 1;
        loadGymMonitor(state.viewToken, false);
      });
    }

    const resetBtn = $('#gm-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        state.monitor.search = '';
        state.monitor.date = '';
        state.monitor.page = 1;
        loadGymMonitor(state.viewToken, false);
      });
    }

    const prevBtn = $('#gm-prev');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (state.monitor.page > 1) {
          state.monitor.page -= 1;
          loadGymMonitor(state.viewToken, false);
        }
      });
    }

    const nextBtn = $('#gm-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (state.monitor.page < lastPage) {
          state.monitor.page += 1;
          loadGymMonitor(state.viewToken, false);
        }
      });
    }
  }

  async function loadGymMonitor(token, silent = false) {
    if (state.monitor.loading) return;
    state.monitor.loading = true;
    const btn = $('#gm-refresh');
    if (!silent && btn) setBusy(btn, true, 'Memuat...');
    try {
      const qs = new URLSearchParams();
      if (state.monitor.search) qs.set('search', state.monitor.search);
      if (state.monitor.date) qs.set('date', state.monitor.date);
      if (state.monitor.page > 1) qs.set('page', String(state.monitor.page));
      const data = await api('/gym-checkins' + (qs.toString() ? '?' + qs.toString() : ''));
      if (token !== state.viewToken) return;
      state.monitor.lastData = data;
      renderGymMonitorCard();
    } catch (err) {
      if (token !== state.viewToken) return;
      if (err.status === 401) return;
      if (!silent) renderGymMonitorCard(err.message || 'Gagal memuat monitoring check-in.');
    } finally {
      state.monitor.loading = false;
      const curBtn = $('#gm-refresh');
      if (curBtn) setBusy(curBtn, false);
    }
  }

  function stopCheckinAlertPolling() {
    if (state.monitor.alertTimer) {
      window.clearInterval(state.monitor.alertTimer);
      state.monitor.alertTimer = null;
    }
  }

  async function pollCheckinAlerts() {
    if (appView.hidden || document.visibilityState !== 'visible') return;
    try {
      const res = await request(`/bff/api/gym-checkins/alerts?last_id=${encodeURIComponent(String(state.monitor.lastId || 0))}`, { auth: true });
      const alerts = res && Array.isArray(res.alerts) ? res.alerts : [];
      if (!alerts.length) {
        state.monitor.alertInit = true;
        return;
      }
      let maxId = state.monitor.lastId || 0;
      let hasNew = false;
      alerts.forEach((a) => {
        const aid = Number(a.attendance_id) || 0;
        if (aid > maxId) maxId = aid;
        if (!state.monitor.alertInit) return;
        const key = `${aid}:${text(a.user_name)}:${text(a.message)}`;
        if (state.monitor.seenKeys.has(key)) return;
        state.monitor.seenKeys.add(key);
        hasNew = true;
        const cleanMsg = text(a.message).replace(/^(?:⚠️\s*PENGINGAT CHECK-IN:\s*|✅\s*)/, '').trim();
        const label = text(a.user_name) ? `${text(a.user_name)}: ${cleanMsg || 'Check-in baru'}` : (cleanMsg || 'Check-in baru masuk');
        toast(label, a.type === 'warning' ? 'info' : 'success');
        window.setTimeout(() => state.monitor.seenKeys.delete(key), 30000);
      });
      state.monitor.lastId = maxId;
      state.monitor.alertInit = true;
      if (hasNew && routeFromHash() === 'checkin' && state.monitor.open) {
        loadGymMonitor(state.viewToken, true);
      }
    } catch (err) {
      /* silent transient error on background polling */
    }
  }

  function startCheckinAlertPolling() {
    stopCheckinAlertPolling();
    pollCheckinAlerts();
    state.monitor.alertTimer = window.setInterval(pollCheckinAlerts, 1500);
  }

  async function init() {
    bindModal();
    bindLogin();
    bindActions();
    registerPWA();

    const settingsTask = loadSettings();
    try {
      const session = await request('/bff/session', { auth: false });
      await settingsTask;
      if (session && session.authenticated) {
        await onLoginSuccess(session);
      } else {
        showLogin();
      }
    } catch (err) {
      await settingsTask;
      showLogin('Gagal memeriksa sesi. Silakan masuk.');
    }
  }

  init();
})();
