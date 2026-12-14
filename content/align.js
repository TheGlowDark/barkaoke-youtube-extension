'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Привязка текста из LRCLIB к словам субтитров ролика.
// Субтитры (особенно автоматические) часто с ошибками, но у каждого слова есть время
// именно в этом видео. Сопоставляем две последовательности слов (динамическое
// программирование, как при сравнении текстов), а затем по совпавшим словам
// пересчитываем начало каждой строки и время каждого слова.
KRK.align = (() => {
  const norm = (w) =>
    String(w)
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^\p{L}\p{N}]+/gu, '');

  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = new Array(n + 1), cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      [prev, cur] = [cur, prev];
    }
    return prev[n];
  }

  // Похожесть слов: 2 — совпадают, 1 — похожи (опечатка распознавания), 0 — разные
  function sim(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 2;
    const L = Math.max(a.length, b.length);
    if (L >= 4 && (a.startsWith(b) || b.startsWith(a)) && Math.min(a.length, b.length) >= 3) return 1;
    if (L >= 3 && 1 - lev(a, b) / L >= 0.7) return 1;
    return 0;
  }

  // Слова строк LRC с оценкой времени (как при раскладке заливки)
  function lrcWords(lines) {
    const out = [];
    lines.forEach((line, li) => {
      if (!line.text) return;
      const toks = line.text.split(/\s+/).filter(Boolean);
      const dur = KRK.lineDuration(lines, li);
      const total = toks.reduce((a, t) => a + t.length, 0) || 1;
      let pos = 0;
      toks.forEach((tok, wi) => {
        // Вес слова для раскладки во времени — число слогов (поётся слог, а не буква)
        const syl = Math.max(1, (tok.toLowerCase().match(/[аяоуёюеиэыaeiouy]/g) || []).length);
        out.push({ li, wi, text: tok, n: norm(tok), tEst: line.t + (dur * pos) / total, chars: syl });
        pos += tok.length;
      });
    });
    return out;
  }

  // Выравнивание двух последовательностей; пропуски почти бесплатные,
  // потому что распознавание часто теряет слова.
  function dp(A, B) {
    const n = A.length, m = B.length;
    const W = m + 1;
    const score = new Float32Array((n + 1) * W);
    const move = new Uint8Array((n + 1) * W); // 1 — диагональ, 2 — вверх, 3 — влево
    const GAP = -0.15;
    for (let i = 1; i <= n; i++) { score[i * W] = score[(i - 1) * W] + GAP; move[i * W] = 2; }
    for (let j = 1; j <= m; j++) { score[j] = 0; move[j] = 3; } // начало субтитров можно пропустить бесплатно
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        const s = sim(A[i - 1].n, B[j - 1].n);
        let best = score[(i - 1) * W + j] + GAP, mv = 2;
        const left = score[i * W + j - 1] + (i === n ? 0 : GAP);
        if (left > best) { best = left; mv = 3; }
        if (s > 0) {
          const d = score[(i - 1) * W + j - 1] + s;
          if (d > best) { best = d; mv = 1; }
        }
        score[i * W + j] = best;
        move[i * W + j] = mv;
      }
    }
    const pairs = [];
    let i = n, j = m;
    while (i > 0 && j > 0) {
      const mv = move[i * W + j];
      if (mv === 1) { pairs.push([i - 1, j - 1]); i--; j--; }
      else if (mv === 2) i--;
      else j--;
    }
    return pairs.reverse();
  }

  const median = (arr) => {
    if (!arr.length) return NaN;
    const s = [...arr].sort((a, b) => a - b);
    return s[s.length >> 1];
  };

  // capWords: [{ t, w }] — слова субтитров со временем в видео (секунды)
  function run(lines, capWords, opts = {}) {
    const A = lrcWords(lines);
    const B = capWords.map((c) => ({ t: c.t, n: norm(c.w) })).filter((c) => c.n);
    if (A.length < 6 || B.length < 6) return null;
    const pairs = dp(A, B);
    if (pairs.length < 6) return null;

    // Сдвиг каждого совпавшего слова; выбросы отбрасываем по скользящей медиане
    let pts = pairs.map(([a, b]) => ({ a, li: A[a].li, d: B[b].t - A[a].tEst, t: B[b].t }));
    pts = pts.filter((p, k) => {
      const win = pts.slice(Math.max(0, k - 6), k + 7).map((q) => q.d);
      return Math.abs(p.d - median(win)) < 2.5;
    });
    const coverage = pts.length / A.length;
    if (pts.length < 6 || coverage < (opts.minCoverage ?? 0.2)) return null;

    // Сдвиг каждой строки: медиана по самой строке и соседям
    const textLines = [...new Set(A.map((w) => w.li))];
    const byLine = new Map();
    for (const p of pts) {
      if (!byLine.has(p.li)) byLine.set(p.li, []);
      byLine.get(p.li).push(p);
    }
    const lineOff = new Map();
    textLines.forEach((li, k) => {
      let ds = [];
      for (let r = 0; r <= 3 && ds.length < 3; r++) {
        for (const nb of new Set([textLines[k - r], textLines[k + r]])) {
          if (nb != null && byLine.has(nb)) ds = ds.concat(byLine.get(nb).map((p) => p.d));
        }
      }
      if (ds.length) lineOff.set(li, median(ds));
    });
    // Строки без данных — по ближайшим соседям
    let last = null;
    for (const li of textLines) {
      if (lineOff.has(li)) last = lineOff.get(li);
      else if (last != null) lineOff.set(li, last);
    }
    last = null;
    for (const li of [...textLines].reverse()) {
      if (lineOff.has(li)) last = lineOff.get(li);
      else if (last != null) lineOff.set(li, last);
    }

    // Новые строки: время начала и время слов
    const matchedByWord = new Map(pts.map((p) => [p.a, p.t]));
    const out = lines.map((l) => ({ t: l.t, text: l.text, words: null }));
    let prevT = -Infinity;
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      if (!line.text) {
        // пустые строки (проигрыш) сдвигаем как ближайшую строку с текстом
        let off = null;
        for (let k = li - 1; k >= 0 && off == null; k--) if (lineOff.has(k)) off = lineOff.get(k);
        out[li].t = line.t + (off ?? 0);
        continue;
      }
      const ws = A.filter((w) => w.li === li);
      const off = lineOff.get(li) ?? 0;
      let times = ws.map((w, k) => (matchedByWord.has(A.indexOf(w)) ? matchedByWord.get(A.indexOf(w)) : null));
      const known = times.filter((x) => x != null).length;
      let start = line.t + off;
      if (known >= Math.max(2, ws.length * 0.4)) {
        // Неизвестные слова — между известными соседями; по краям — с темпом
        // самой строки (секунд на слог по совпавшим словам)
        const cp = [];
        ws.reduce((acc, w) => (cp.push(acc), acc + w.chars), 0);
        const ki = times.map((x, k) => (x != null ? k : -1)).filter((k) => k >= 0);
        const k0 = ki[0], k1 = ki[ki.length - 1];
        let rate = cp[k1] > cp[k0] ? (times[k1] - times[k0]) / (cp[k1] - cp[k0]) : 0.25;
        rate = Math.min(0.8, Math.max(0.08, rate));
        for (let k = 0; k < ws.length; k++) {
          if (times[k] != null) continue;
          let a = k - 1; while (a >= 0 && times[a] == null) a--;
          let b = k + 1; while (b < ws.length && times[b] == null) b++;
          if (a >= 0 && b < ws.length) times[k] = times[a] + ((times[b] - times[a]) * (cp[k] - cp[a])) / Math.max(1, cp[b] - cp[a]);
          else if (a >= 0) times[k] = times[a] + (cp[k] - cp[a]) * rate;
          else times[k] = times[b] - (cp[b] - cp[k]) * rate;
        }
        for (let k = 1; k < times.length; k++) if (times[k] < times[k - 1] + 0.05) times[k] = times[k - 1] + 0.05;
        start = times[0];
        const toks = line.text.split(/\s+/).filter(Boolean);
        out[li].words = toks.map((tok, k) => ({ t: times[k], text: k < toks.length - 1 ? tok + ' ' : tok }));
      }
      if (start < prevT + 0.1) {
        const sh = prevT + 0.1 - start;
        start += sh;
        if (out[li].words) out[li].words.forEach((w) => (w.t += sh));
      }
      out[li].t = start;
      prevT = start;
    }
    for (let li = 0; li < out.length; li++) {
      if (!out[li].words) continue;
      const end = out[li + 1] ? out[li + 1].t : Infinity;
      out[li].words = out[li].words.map((w) => ({ ...w, t: Math.min(w.t, end - 0.05) }));
    }
    const offs = textLines.map((li) => lineOff.get(li)).filter((x) => x != null);
    return { lines: out, coverage, matched: pts.length, total: A.length, offset: median(offs) };
  }

  return { run, norm, sim };
})();
