'use strict';
// Общие помощники. Все файлы контент-скрипта делят одно пространство имён KRK.
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Создание элементов без innerHTML (на YouTube действует Trusted Types).
KRK.h = function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
};

KRK.svg = function svg(pathD, size = 24) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', pathD);
  p.setAttribute('fill', 'currentColor');
  s.append(p);
  return s;
};

KRK.ICON_MIC =
  'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z';

KRK.store = {
  async get(key, def) {
    try {
      const r = await chrome.storage.local.get(key);
      return r[key] === undefined ? def : r[key];
    } catch (e) {
      return def;
    }
  },
  async set(key, value) {
    try {
      await chrome.storage.local.set({ [key]: value });
    } catch (e) {
      /* расширение перезагружено — данные сохранятся после обновления страницы */
    }
  },
  async remove(key) {
    try {
      await chrome.storage.local.remove(key);
    } catch (e) {}
  },
};

KRK.clamp = (v, a, b) => Math.min(b, Math.max(a, v));

KRK.fmtTime = function (sec) {
  if (!isFinite(sec) || sec < 0) return '—';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

KRK.fmtOffset = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)} с`;

KRK.sleep = (ms) => new Promise((r) => setTimeout(r, ms));

KRK.videoIdFromUrl = function (url) {
  try {
    const u = new URL(url, location.href);
    if (u.hostname === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
    if (u.pathname === '/watch') return u.searchParams.get('v');
    const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/);
    return m ? m[1] : null;
  } catch (e) {
    return null;
  }
};

// Отправка сообщения фоновому скрипту с понятной ошибкой
KRK.bg = function (msg) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(msg, (resp) => {
        const err = chrome.runtime.lastError;
        if (err) return reject(new Error(err.message));
        if (!resp) return reject(new Error('нет ответа'));
        if (!resp.ok) return reject(new Error(resp.error || 'ошибка'));
        resolve(resp.data);
      });
    } catch (e) {
      reject(new Error('Расширение обновилось — перезагрузите страницу'));
    }
  });
};
