'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Подсчёт баллов: участие (пел ли человек во время строки) + попадание в ноты
// оригинального вокала. Время эталона и микрофона — по часам одного AudioContext.
KRK.scoring = (() => {
  const REF_KEEP = 2.0; // секунд истории эталона
  let ref = []; // { t, f0, voiced }
  let line = -1; // индекс строки, которая сейчас поётся
  let cur = null; // накопители текущей строки
  let lines = []; // итоги строк: { score, presence, pitch }
  let floor = 0.004; // уровень фона микрофона (музыка из колонок, шум)
  let semis = 0; // сдвиг тональности
  let lastSungT = -Infinity; // когда в последний раз шла строка (часы AudioContext)
  let live = { f0: 0, voiced: false, hit: 0 };

  const fresh = () => ({ frames: 0, voice: 0, refFrames: 0, both: 0, hits: 0 });
  const semiDist = (a, b) => {
    const d = Math.abs(12 * Math.log2(a / b)) % 12;
    return Math.min(d, 12 - d); // без учёта октавы
  };

  function onRef(m) {
    const voiced = m.f0 > 0 && m.conf > 0.7 && m.ratio > 0.15;
    ref.push({ t: m.t, f0: m.f0 * Math.pow(2, semis / 12), voiced });
    while (ref.length && ref[0].t < m.t - REF_KEEP) ref.shift();
  }

  function onMic(m) {
    const singing = line >= 0;
    if (!singing) {
      // Уровень «тишины» (фон, музыка из колонок) учим только в настоящих паузах:
      // сразу после строки человек ещё может допевать.
      if (m.t - lastSungT > 1.5) {
        const r = Math.min(m.rms, 0.2);
        floor = r < floor ? floor * 0.7 + r * 0.3 : Math.min(r, floor * 1.004);
      }
      live = { f0: 0, voiced: false, hit: 0 };
      return;
    }
    lastSungT = m.t;
    const thr = Math.max(0.006, floor * 2.2);
    const voiced = m.rms > thr && m.f0 > 60 && m.conf > 0.6;
    cur.frames++;
    if (voiced) cur.voice++;
    // Эталон рядом по времени: человек поёт чуть позже (или чуть раньше), чем слышит
    let best = Infinity, anyRef = false;
    for (const r of ref) {
      if (!r.voiced || r.t < m.t - 0.6 || r.t > m.t + 0.25) continue;
      anyRef = true;
      if (voiced) best = Math.min(best, semiDist(m.f0, r.f0));
    }
    let hit = 0;
    if (anyRef) {
      cur.refFrames++;
      if (voiced) {
        cur.both++;
        hit = best <= 0.5 ? 1 : best >= 2 ? 0 : 1 - (best - 0.5) / 1.5;
        cur.hits += hit;
      }
    }
    live = { f0: voiced ? m.f0 : 0, voiced, hit };
  }

  // Строка закончилась — итог строки
  function finishLine() {
    if (!cur || cur.frames < 10) return null;
    const presence = cur.voice / cur.frames;
    // Точность — среди моментов, когда пели и вы, и оригинал
    const pitchKnown = cur.both >= 6;
    const pitch = pitchKnown ? cur.hits / cur.both : presence;
    const p = Math.min(1, pitch);
    const score = presence < 0.15 ? presence : 0.35 * Math.min(1, presence * 1.4) + 0.65 * p;
    const res = { score: Math.min(1, score), presence, pitch: p, pitchKnown };
    lines.push(res);
    return res;
  }

  function total(mode) {
    if (!lines.length) return 0;
    const raw = lines.reduce((a, l) => a + l.score, 0) / lines.length;
    const sang = lines.some((l) => l.presence > 0.15);
    if (!sang) return 0;
    if (mode === 'honest') return Math.round(100 * raw);
    return Math.round(Math.min(100, 40 + 60 * Math.pow(raw, 0.8)));
  }

  return {
    onRef,
    onMic,
    // Вызывается каждый кадр: какая строка сейчас поётся (-1 — никакая)
    setLine(idx) {
      if (idx === line) return null;
      const done = line >= 0 ? finishLine() : null;
      line = idx;
      cur = idx >= 0 ? fresh() : null;
      return done;
    },
    setSemitones(v) {
      semis = v;
    },
    reset() {
      ref = [];
      line = -1;
      cur = null;
      lines = [];
      lastSungT = -Infinity;
      live = { f0: 0, voiced: false, hit: 0 };
    },
    total,
    // Средние за песню: попадание в ноты и участие (0..1)
    stats() {
      if (!lines.length) return { pitch: 0, presence: 0 };
      const pk = lines.filter((l) => l.pitchKnown && l.presence >= 0.15);
      return {
        pitch: pk.length ? pk.reduce((a, l) => a + l.pitch, 0) / pk.length : 0,
        presence: lines.reduce((a, l) => a + Math.min(1, l.presence * 1.4), 0) / lines.length,
      };
    },
    get lineCount() {
      return lines.length;
    },
    get live() {
      return live;
    },
  };
})();
