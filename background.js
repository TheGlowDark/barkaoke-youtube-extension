'use strict';
// Фоновый скрипт: запросы к LRCLIB и кнопка расширения / горячая клавиша.
const LRCLIB = 'https://lrclib.net/api';
const CLIENT = 'Barkaoke/0.4 (browser extension)';

async function lrclib(path, params) {
  if (!/^\/(search|get\/\d+)$/.test(path)) throw new Error('недопустимый запрос');
  const url = new URL(LRCLIB + path);
  for (const [k, v] of Object.entries(params || {})) {
    if (v != null && v !== '') url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, { headers: { 'Lrclib-Client': CLIENT } });
  if (res.status === 404) return path === '/search' ? [] : null;
  if (!res.ok) throw new Error(`LRCLIB ответил ${res.status}`);
  return res.json();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'lrclib') {
    lrclib(msg.path, msg.params).then(
      (data) => sendResponse({ ok: true, data }),
      (err) => sendResponse({ ok: false, error: String((err && err.message) || err) })
    );
    return true;
  }
  return false;
});

function togglePanel(tabId) {
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, { type: 'toggle-panel' }).catch(() => {});
}

chrome.action.onClicked.addListener((tab) => togglePanel(tab && tab.id));

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'toggle-panel') return;
  let id = tab && tab.id;
  if (id == null) {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    id = active && active.id;
  }
  togglePanel(id);
});
