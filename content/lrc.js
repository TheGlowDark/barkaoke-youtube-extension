'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Разбор LRC, включая расширенный формат с метками слов <mm:ss.xx>.
// Результат: { lines: [{ t, text, words: [{ t, text }] | null }], meta }
KRK.parseLRC = function parseLRC(input) {
  const STAMP = /^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/;
  const WORD = /<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>/g;
  const toSec = (m, s) => parseInt(m, 10) * 60 + parseFloat(String(s).replace(':', '.'));
  const meta = {};
  const out = [];
  let offsetMs = 0;

  for (const raw of String(input || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const tag = line.match(/^\[([a-z#]+):(.*)\]$/i);
    if (tag && !/^\d/.test(tag[1])) {
      const k = tag[1].toLowerCase();
      meta[k] = tag[2].trim();
      if (k === 'offset') offsetMs = parseInt(tag[2], 10) || 0;
      continue;
    }
    const stamps = [];
    let rest = line;
    let m;
    while ((m = rest.match(STAMP))) {
      stamps.push(toSec(m[1], m[2]));
      rest = rest.slice(m[0].length);
    }
    if (!stamps.length) continue;

    let words = null;
    WORD.lastIndex = 0;
    if (WORD.test(rest)) {
      words = [];
      WORD.lastIndex = 0;
      let last = 0;
      let lastT = stamps[0];
      let wm;
      while ((wm = WORD.exec(rest))) {
        const chunk = rest.slice(last, wm.index);
        if (chunk.trim()) words.push({ t: lastT, text: chunk });
        else if (chunk && words.length) words[words.length - 1].text += chunk;
        lastT = toSec(wm[1], wm[2]);
        last = wm.index + wm[0].length;
      }
      const tail = rest.slice(last);
      if (tail.trim()) words.push({ t: lastT, text: tail });
      if (!words.length) words = null;
    }
    const text = rest.replace(WORD, '').replace(/\s+/g, ' ').trim();
    for (const t of stamps) {
      const shift = t - stamps[0];
      out.push({
        t,
        text,
        words: words ? words.map((w) => ({ t: w.t + shift, text: w.text })) : null,
      });
    }
  }

  // [offset:+500] — текст появляется на 0,5 с раньше
  const off = offsetMs / 1000;
  if (off) for (const l of out) {
    l.t -= off;
    if (l.words) for (const w of l.words) w.t -= off;
  }
  out.sort((a, b) => a.t - b.t);
  return { lines: out, meta };
};

// Индекс последней строки, начавшейся к моменту t (или -1)
KRK.lineIndexAt = function (lines, t) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
};

// Длительность строки и время слогов — в timing.js
