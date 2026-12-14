'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Время слогов внутри строки.
// Поётся слог, а не буква: каждое слово делится на слоги (по гласным), каждому
// слогу — одинаковая доля времени, последний слог строки тянется дольше.
// Скорость пения (секунд на слог) берётся из самой песни: по строкам, которые
// идут подряд без проигрыша, известно и начало строки, и начало следующей.
(() => {
  const VOW = /[аяоуёюеиэыaeiouyäöüàâéèêëîïôùûœ]/i;
  const SOFT = /[йьъ]/i; // остаются с предыдущим слогом
  const LAST_WEIGHT = 2; // последний слог строки обычно тянут
  const NOVOWEL_WEIGHT = 0.35; // «в», «с», «к» — почти без времени

  // Ядра слогов: в русском — каждая гласная, в латинице — группа гласных подряд
  // (beau-ti-ful), немая «e» на конце не считается (time — один слог).
  function nuclei(chars) {
    const latin = chars.some((c) => /[a-z]/i.test(c)) && !chars.some((c) => /[а-яё]/i.test(c));
    const g = [];
    chars.forEach((c, i) => {
      if (!VOW.test(c)) return;
      if (latin && g.length && g[g.length - 1][1] === i - 1) g[g.length - 1][1] = i;
      else g.push([i, i]);
    });
    if (latin && g.length > 1) {
      const lastIdx = chars.length - 1 - (chars.length && /[^\p{L}]/u.test(chars[chars.length - 1]) ? 1 : 0);
      const L = g[g.length - 1];
      if (L[0] === L[1] && L[0] === lastIdx && /e/i.test(chars[L[0]]) && !VOW.test(chars[L[0] - 1] || '')) g.pop();
    }
    return g;
  }

  // Слоги слова: границы по символам. «перемен» → [пе][ре][мен]
  function syllables(word) {
    const chars = [...word];
    const g = nuclei(chars);
    if (g.length <= 1) return [[0, chars.length]];
    const cuts = [];
    for (let k = 0; k < g.length - 1; k++) {
      const a = g[k][1], b = g[k + 1][0];
      let cut;
      if (b - a === 1) cut = b; // гласные подряд: по-эт
      else {
        // согласные между гласными: последняя уходит к следующему слогу;
        // «й», «ь», «ъ» остаются с предыдущим
        cut = b - 1;
        if (SOFT.test(chars[cut])) cut = b;
      }
      cuts.push(cut);
    }
    const out = [];
    let s = 0;
    for (const c of cuts) {
      out.push([s, c]);
      s = c;
    }
    out.push([s, chars.length]);
    return out;
  }

  const letters = (w) => w.replace(/[^\p{L}\p{N}]/gu, '');
  const sylCount = (w) => {
    const l = letters(w);
    if (!l) return 0;
    return Math.max(1, nuclei([...l]).length);
  };

  // Слова строки с весами слогов
  function lineUnits(text) {
    const toks = String(text || '').split(/\s+/).filter(Boolean);
    const words = toks.map((tok) => {
      const l = letters(tok);
      if (!l) return { tok, syl: [], w: 0 };
      const hasV = [...l].some((c) => VOW.test(c));
      const syl = syllables(tok).map(([a, b]) => ({ c0: a, c1: b, w: hasV ? 1 : NOVOWEL_WEIGHT }));
      return { tok, syl, w: syl.reduce((s, x) => s + x.w, 0) };
    });
    // Последний слог строки — длиннее
    for (let k = words.length - 1; k >= 0; k--) {
      if (words[k].syl.length && words[k].w >= 1) {
        const last = words[k].syl[words[k].syl.length - 1];
        last.w = LAST_WEIGHT;
        words[k].w = words[k].syl.reduce((s, x) => s + x.w, 0);
        break;
      }
    }
    return words;
  }
  const unitsOf = (text) => lineUnits(text).reduce((s, w) => s + w.w, 0);

  // Темп песни: медиана «секунд на слог» по строкам, идущим подряд
  const tempoCache = new WeakMap();
  function tempo(lines) {
    if (tempoCache.has(lines)) return tempoCache.get(lines);
    const rates = [];
    for (let i = 0; i < lines.length - 1; i++) {
      const a = lines[i], b = lines[i + 1];
      if (!a.text || !b.text) continue;
      const gap = b.t - a.t;
      const u = unitsOf(a.text);
      if (gap <= 0.5 || gap > 9 || u < 3) continue;
      rates.push((gap * 0.88) / u); // ~12% — вдох между строками
    }
    rates.sort((x, y) => x - y);
    const r = rates.length >= 3 ? rates[rates.length >> 1] : 0.27;
    const val = Math.min(0.6, Math.max(0.12, r));
    tempoCache.set(lines, val);
    return val;
  }

  // Сколько длится пение строки
  function lineDuration(lines, i) {
    const l = lines[i];
    if (!l || !l.text) return 0.3;
    const next = lines[i + 1];
    const gap = next ? next.t - l.t : 8;
    if (l.words && l.words.length) {
      // Есть время слов (субтитры) — до конца последнего слова плюс его слоги
      const lw = l.words[l.words.length - 1];
      const tail = unitsOf(lw.text) * tempo(lines);
      return Math.max(0.3, Math.min(gap * 0.97, lw.t - l.t + tail));
    }
    const d = unitsOf(l.text) * tempo(lines);
    return Math.max(0.3, Math.min(gap * 0.95, Math.max(0.6, d)));
  }

  // Раскладка строки: для каждого слова — время начала/конца и слоги
  // { words: [{ text, t0, t1, syl: [{ c0, c1, t0, t1 }] }] }
  function layout(lines, i) {
    const line = lines[i];
    const units = lineUnits(line.text);
    const dur = lineDuration(lines, i);
    const end = line.t + dur;
    const words = [];
    if (line.words && line.words.length === units.length) {
      // Начало слов известно — слоги раскладываем внутри каждого слова
      units.forEach((u, k) => {
        const t0 = line.words[k].t;
        const nextT = k + 1 < units.length ? line.words[k + 1].t : end;
        const t1 = Math.max(t0 + 0.05, Math.min(nextT, t0 + Math.max(0.15, u.w * tempo(lines) * 1.6)));
        words.push(spread(u, t0, t1));
      });
    } else {
      const total = units.reduce((s, u) => s + u.w, 0) || 1;
      let acc = 0;
      units.forEach((u) => {
        const t0 = line.t + (dur * acc) / total;
        acc += u.w;
        const t1 = line.t + (dur * acc) / total;
        words.push(spread(u, t0, Math.max(t0 + 0.02, t1)));
      });
    }
    return { words, end };
  }
  function spread(u, t0, t1) {
    const total = u.w || 1;
    let acc = 0;
    const syl = u.syl.length
      ? u.syl.map((s) => {
          const a = t0 + ((t1 - t0) * acc) / total;
          acc += s.w;
          return { c0: s.c0, c1: s.c1, t0: a, t1: t0 + ((t1 - t0) * acc) / total };
        })
      : [{ c0: 0, c1: [...u.tok].length, t0, t1 }];
    return { text: u.tok, t0, t1, syl, len: [...u.tok].length };
  }

  // Доля залитых символов слова к моменту lt
  function wordProgress(w, lt) {
    if (lt <= w.t0) return 0;
    if (lt >= w.t1) return 1;
    for (const s of w.syl) {
      if (lt < s.t0) return s.c0 / w.len;
      if (lt < s.t1) return (s.c0 + ((s.c1 - s.c0) * (lt - s.t0)) / Math.max(0.01, s.t1 - s.t0)) / w.len;
    }
    return 1;
  }

  KRK.syllables = syllables;
  KRK.sylCount = sylCount;
  KRK.tempo = tempo;
  KRK.lineDuration = lineDuration;
  KRK.layoutLine = layout;
  KRK.wordProgress = wordProgress;
})();
