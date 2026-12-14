'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Субтитры ролика: запрос через мост в странице и разбор форматов YouTube.
KRK.captions = (() => {
  let seq = 0;
  function call(op, payload, timeout = 10000) {
    const id = 'bk' + ++seq + Math.random().toString(36).slice(2, 6);
    return new Promise((resolve) => {
      const onMsg = (e) => {
        if (e.source !== window || !e.data || e.data.__barkaoke !== 'res' || e.data.id !== id) return;
        cleanup();
        resolve(e.data.result);
      };
      const timer = setTimeout(() => { cleanup(); resolve(null); }, timeout);
      function cleanup() {
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
      }
      window.addEventListener('message', onMsg);
      window.postMessage({ __barkaoke: 'req', id, op, ...payload }, '*');
    });
  }

  const clean = (s) => String(s || '').replace(/\[[^\]]*\]|\([^)]*\)|[♪♫♬]/g, ' ').replace(/\s+/g, ' ').trim();

  // Слова со временем. У автосубтитров время каждого слова точное,
  // у обычных — раскладываем слова по длительности фразы.
  function parse(text) {
    const cues = [];
    const t = String(text || '').trim();
    if (!t) return cues;
    if (t[0] === '{') {
      let j;
      try { j = JSON.parse(t); } catch (e) { return cues; }
      for (const ev of j.events || []) {
        if (!ev.segs) continue;
        const t0 = (ev.tStartMs || 0) / 1000;
        const dur = (ev.dDurationMs || 0) / 1000;
        const segs = ev.segs.filter((s) => s.utf8 && s.utf8 !== '\n');
        if (!segs.length) continue;
        const timed = segs.some((s) => s.tOffsetMs != null);
        const words = [];
        if (timed) {
          for (const s of segs) {
            const w = clean(s.utf8);
            if (w) for (const part of w.split(' ')) words.push({ t: t0 + (s.tOffsetMs || 0) / 1000, w: part });
          }
        }
        const line = clean(segs.map((s) => s.utf8).join(''));
        if (!line) continue;
        cues.push({ t: t0, d: dur, text: line, words: words.length ? words : null });
      }
    } else if (t[0] === '<') {
      const doc = new DOMParser().parseFromString(t, 'text/xml');
      const ps = doc.querySelectorAll('p');
      if (ps.length) {
        ps.forEach((p) => {
          const t0 = Number(p.getAttribute('t') || 0) / 1000;
          const dur = Number(p.getAttribute('d') || 0) / 1000;
          const ss = p.querySelectorAll('s');
          const words = [];
          ss.forEach((s) => {
            const w = clean(s.textContent);
            if (w) for (const part of w.split(' ')) words.push({ t: t0 + Number(s.getAttribute('t') || 0) / 1000, w: part });
          });
          const line = clean(p.textContent);
          if (line) cues.push({ t: t0, d: dur, text: line, words: words.length > 1 ? words : null });
        });
      } else {
        doc.querySelectorAll('text').forEach((n) => {
          const line = clean(n.textContent.replace(/&#39;/g, "'"));
          if (line) cues.push({ t: Number(n.getAttribute('start') || 0), d: Number(n.getAttribute('dur') || 0), text: line, words: null });
        });
      }
    }
    // Без пословного времени — раскладываем по слогам внутри фразы
    for (const c of cues) {
      if (c.words) continue;
      const toks = c.text.split(' ');
      const syl = toks.map((w) => Math.max(1, (w.toLowerCase().match(/[аяоуёюеиэыaeiouy]/g) || []).length));
      const total = syl.reduce((a, b) => a + b, 0);
      const d = c.d > 0 ? Math.min(c.d, total * 0.4) : total * 0.25;
      let acc = 0;
      c.words = toks.map((w, k) => {
        const r = { t: c.t + (d * acc) / total, w };
        acc += syl[k];
        return r;
      });
    }
    return cues;
  }

  return {
    tracks: () => call('tracks', {}, 4000),
    fetch: (track) => call('track', { track }, 12000),
    parse,
  };
})();
