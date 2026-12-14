'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Автоподгонка текста под видео.
// Обработчик звука сообщает, когда в ролике звучит голос (центр панорамы с ясной
// высотой тона). Текст говорит, когда голос должен звучать. Сдвиг, при котором
// эти две картины совпадают лучше всего, и есть сдвиг текста относительно видео.
KRK.autosync = (() => {
  const BIN = 0.1; // секунды
  let obs = new Map(); // номер интервала → [кадров с голосом, всего кадров]

  function add(videoTime, voiced) {
    if (!(videoTime >= 0)) return;
    const b = Math.round(videoTime / BIN);
    let o = obs.get(b);
    if (!o) obs.set(b, (o = [0, 0]));
    o[1]++;
    if (voiced) o[0]++;
  }

  function intervals(lines) {
    const iv = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].text) iv.push([lines[i].t, lines[i].t + KRK.lineDuration(lines, i)]);
    }
    return iv;
  }

  // opts: { min, max, recent } — диапазон сдвигов (с) и окно по последним секундам
  function estimate(lines, opts = {}) {
    if (!lines || !lines.length) return null;
    let pts = [];
    for (const [b, [v, n]] of obs) if (n >= 2) pts.push([b * BIN, v / n]);
    if (!pts.length) return null;
    pts.sort((a, b) => a[0] - b[0]);
    if (opts.recent) {
      const tmax = pts[pts.length - 1][0];
      pts = pts.filter((p) => p[0] >= tmax - opts.recent);
    }
    const n = pts.length;
    if (n < (opts.minBins || 120)) return null;
    let sa = 0, saa = 0;
    for (const p of pts) { sa += p[1]; saa += p[1] * p[1]; }
    const va = saa - (sa * sa) / n;
    if (va < 1e-6 || sa / n < 0.03) return null; // голоса почти не было

    const iv = intervals(lines);
    if (!iv.length) return null;
    // Вступления голоса: активность резко растёт после тишины
    const onsets = [];
    for (let k = 3; k < n - 3; k++) {
      if (pts[k][0] - pts[k - 3][0] > 0.45 || pts[k + 2][0] - pts[k][0] > 0.35) continue;
      const before = (pts[k - 1][1] + pts[k - 2][1] + pts[k - 3][1]) / 3;
      const after = (pts[k][1] + pts[k + 1][1] + pts[k + 2][1]) / 3;
      if (before < 0.25 && after > 0.5 && (!onsets.length || pts[k][0] - onsets[onsets.length - 1] > 1)) onsets.push(pts[k][0]);
    }
    const t0 = pts[0][0], t1 = pts[n - 1][0];
    const onsetScore = (o) => {
      if (onsets.length < 2) return 0;
      let hit = 0, cnt = 0, j = 0;
      for (const [s] of iv) {
        const vt = s + o;
        if (vt < t0 + 1 || vt > t1 - 1) continue;
        cnt++;
        while (j < onsets.length && onsets[j] < vt - 0.35) j++;
        if (j < onsets.length && Math.abs(onsets[j] - vt) <= 0.35) hit++;
      }
      return cnt >= 2 ? hit / cnt : 0;
    };
    const min = opts.min ?? -10, max = opts.max ?? 45;
    let best = -Infinity, bestO = 0, bestCorr = 0;
    const res = [];
    for (let o = min; o <= max + 1e-9; o += 0.1) {
      let j = 0, sb = 0, sab = 0;
      for (const [t, a] of pts) {
        const lt = t - o;
        while (j < iv.length && iv[j][1] <= lt) j++;
        const inside = j < iv.length && iv[j][0] <= lt ? 1 : 0;
        sb += inside;
        sab += a * inside;
      }
      const vb = sb - (sb * sb) / n;
      const corr = vb > 0 ? (sab - (sa * sb) / n) / Math.sqrt(va * vb) : 0;
      // Итог: совпадение «поёт / не поёт» плюс совпадение вступлений с началами строк
      const c = corr + 0.35 * onsetScore(o);
      res.push([o, c, corr]);
      if (c > best) { best = c; bestO = o; bestCorr = corr; }
    }
    // Второй по силе пик (не ближе 1 с к лучшему) — для оценки уверенности
    let second = -Infinity;
    for (const [o, c] of res) if (Math.abs(o - bestO) > 1 && c > second) second = c;
    const scoreAt = (o) => {
      let bestD = Infinity, v = -Infinity;
      for (const r of res) { const d = Math.abs(r[0] - o); if (d < bestD) { bestD = d; v = r[1]; } }
      return bestD <= 0.06 ? v : -Infinity; // вне диапазона поиска
    };
    return {
      offset: Math.round(bestO * 100) / 100,
      corr: best,
      bestCorr,
      margin: best - second,
      bins: n,
      onsets: onsets.length,
      scoreAt,
      ok: bestCorr > 0.25 && best - second > 0.06,
    };
  }

  // Вступления голоса за последние `recent` секунд
  function recentOnsets(recent) {
    const pts = [];
    for (const [b, [v, n]] of obs) if (n >= 2) pts.push([b * BIN, v / n]);
    pts.sort((a, b) => a[0] - b[0]);
    if (!pts.length) return { list: [], t0: 0, t1: 0 };
    const tmax = pts[pts.length - 1][0];
    const p = pts.filter((x) => x[0] >= tmax - recent);
    const list = [];
    for (let k = 3; k < p.length - 3; k++) {
      if (p[k][0] - p[k - 3][0] > 0.45 || p[k + 2][0] - p[k][0] > 0.35) continue;
      const before = (p[k - 1][1] + p[k - 2][1] + p[k - 3][1]) / 3;
      const after = (p[k][1] + p[k + 1][1] + p[k + 2][1]) / 3;
      if (before < 0.25 && after > 0.5 && (!list.length || p[k][0] - list[list.length - 1] > 1)) list.push(p[k][0]);
    }
    return { list, t0: p.length ? p[0][0] : 0, t1: tmax };
  }

  // Совпадают ли начала строк (при сдвиге o) со вступлениями голоса в последние секунды
  function linesMatchOnsets(lines, o, recent) {
    const { list, t0, t1 } = recentOnsets(recent);
    let cnt = 0, hit = 0;
    for (const l of lines) {
      if (!l.text) continue;
      const vt = l.t + o;
      if (vt < t0 + 0.5 || vt > t1 - 0.5) continue;
      cnt++;
      if (list.some((x) => Math.abs(x - vt) <= 0.4)) hit++;
    }
    return { cnt, hit };
  }

  // Решение «двигать ли текст». Главное правило: текущий сдвиг меняем, только если
  // новый объясняет голос заметно лучше, и только после нескольких одинаковых оценок
  // подряд. Если текущий сдвиг уже хорош — «запираемся» и дальше двигаем ещё неохотнее.
  function makeTracker() {
    let pend = null, count = 0, locked = false;
    return {
      reset() { pend = null; count = 0; locked = false; },
      get locked() { return locked; },
      step(lines, cur) {
        let cand = null, strong = false;
        if (!locked) {
          const g = estimate(lines);
          if (!g) return { note: 'listen' };
          // Пока голоса услышано мало (меньше ~20 с), первый сдвиг не делаем
          if (g.bins < 200) return { note: 'listen' };
          const improve = g.corr - g.scoreAt(cur);
          if (g.ok && improve > 0.08 && Math.abs(g.offset - cur) > 0.15) cand = g.offset;
          else if (g.ok) {
            // Текущий сдвиг объясняет голос не хуже лучшего — подтверждён
            locked = true;
            pend = null;
            count = 0;
            return { note: 'locked' };
          }
        } else {
          // Сдвиг подтверждён. Ищем новый, только если текущий явно перестал подходить
          // к последним 12 секундам (вставка или вырезанный кусок посреди клипа).
          const l = estimate(lines, { recent: 12, min: cur - 8, max: cur + 8, minBins: 100 });
          if (l) {
            const fit = l.scoreAt(cur);
            const gain = l.corr - fit;
            const broken = (fit < 0.2 && gain > 0.25) || gain > 0.45;
            if (broken && l.bestCorr > 0.45 && l.margin > 0.1 && Math.abs(l.offset - cur) > 0.3) {
              // Проверка: с новым сдвигом начала последних строк попадают во вступления голоса
              const m = linesMatchOnsets(lines, l.offset, 12);
              if (m.cnt >= 2 && m.hit >= 2 && m.hit / m.cnt >= 0.6) {
                cand = l.offset;
                strong = gain > 0.4 && m.hit / m.cnt >= 0.8;
              }
            }
          }
        }
        if (cand == null) {
          pend = null;
          count = 0;
          return { note: locked ? 'locked' : 'listen' };
        }
        if (pend != null && Math.abs(pend - cand) <= 0.25) count++;
        else { pend = cand; count = 1; }
        if (count >= (locked && !strong ? 3 : 2)) {
          pend = null;
          count = 0;
          locked = true;
          return { note: 'moved', offset: cand };
        }
        return { note: 'pending' };
      },
    };
  }
  const tracker = makeTracker();

  return {
    add,
    estimate,
    tracker,
    makeTracker,
    reset() {
      obs = new Map();
      tracker.reset();
    },
    get seconds() {
      return obs.size * BIN;
    },
  };
})();
