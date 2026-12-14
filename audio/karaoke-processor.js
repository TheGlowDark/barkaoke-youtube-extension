/*
 * Аудиообработка караоке: подавление вокала и смена тональности.
 * Работает в AudioWorklet. Один STFT-конвейер (окно 2048, шаг 512):
 *   1) подавление центра по частотным бинам только в полосе голоса;
 *   2) смена тональности фазовым вокодером (метод Бернси).
 * Задержка обработки постоянна: FFT_N сэмплов (~43 мс при 48 кГц).
 */
'use strict';

const FFT_N = 2048;
const HOP = 512;
const OSAMP = FFT_N / HOP;
const FIFO_LAT = FFT_N - HOP;
const LATENCY = FFT_N; // фактическая задержка выхода относительно входа, сэмплов
const TWO_PI = Math.PI * 2;

class FFT {
  constructor(n) {
    this.n = n;
    const levels = Math.log2(n) | 0;
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      let x = i;
      for (let b = 0; b < levels; b++) {
        r = (r << 1) | (x & 1);
        x >>= 1;
      }
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((TWO_PI * i) / n);
      this.sin[i] = Math.sin((TWO_PI * i) / n);
    }
  }

  // На месте; обратное преобразование без деления на n.
  run(re, im, inverse) {
    const n = this.n;
    const rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    const sgn = inverse ? 1 : -1;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const wr = this.cos[k];
          const wi = sgn * this.sin[k];
          const a = i + j;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  }
}

// Определение высоты тона (алгоритм YIN). buf: n + tauMax сэмплов.
function yin(buf, n, sr, tauMin, tauMax, d) {
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const df = buf[i] - buf[i + tau];
      sum += df * df;
    }
    d[tau] = sum;
  }
  d[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    run += d[tau];
    d[tau] = run > 0 ? (d[tau] * tau) / run : 1;
  }
  let best = -1;
  for (let tau = tauMin; tau < tauMax; tau++) {
    if (d[tau] < 0.15) {
      while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++;
      best = tau;
      break;
    }
  }
  if (best < 0) {
    let mv = Infinity;
    for (let tau = tauMin; tau < tauMax; tau++) if (d[tau] < mv) { mv = d[tau]; best = tau; }
    if (mv > 0.35) return { f0: 0, conf: 0 };
  }
  let t = best;
  if (best > 1 && best < tauMax) {
    const a = d[best - 1], b = d[best], c = d[best + 1];
    const den = a - 2 * b + c;
    if (den > 0) t = best + (a - c) / (2 * den);
  }
  return { f0: sr / t, conf: Math.max(0, 1 - d[best]) };
}

class KaraokeDSP {
  constructor(sampleRate) {
    const N = FFT_N;
    const H = N / 2 + 1;
    this.sr = sampleRate;
    this.fft = new FFT(N);
    this.win = new Float64Array(N);
    for (let i = 0; i < N; i++) this.win[i] = 0.5 - 0.5 * Math.cos((TWO_PI * i) / N);
    // Сумма квадратов окна при перекрытии (для периодического Ханна при шаге N/4 = 1.5)
    let olaFull = 0;
    for (let off = 0; off < HOP; off++) {
      let s = 0;
      for (let i = off; i < N; i += HOP) s += this.win[i] * this.win[i];
      olaFull += s;
    }
    this.olaNorm = olaFull / HOP;

    this.inL = new Float32Array(N);
    this.inR = new Float32Array(N);
    this.outL = new Float32Array(N);
    this.outR = new Float32Array(N);
    this.accL = new Float64Array(N);
    this.accR = new Float64Array(N);
    this.rover = FIFO_LAT;

    this.zr = new Float64Array(N);
    this.zi = new Float64Array(N);
    this.Lr = new Float64Array(H);
    this.Li = new Float64Array(H);
    this.Rr = new Float64Array(H);
    this.Ri = new Float64Array(H);

    this.lastPhL = new Float64Array(H);
    this.lastPhR = new Float64Array(H);
    this.sumPhL = new Float64Array(H);
    this.sumPhR = new Float64Array(H);
    this.anaMag = new Float64Array(H);
    this.anaFreq = new Float64Array(H);
    this.synMag = new Float64Array(H);
    this.synFreq = new Float64Array(H);
    this.maskPrev = new Float64Array(H);

    this.analyze = false; // анализ высоты оригинального вокала (для баллов)
    this.onRef = null;
    this.frameNo = 0;
    this.fft512 = new FFT(512);
    this.ar = new Float64Array(512);
    this.ai = new Float64Array(512);
    this.yinD = new Float64Array(260);
    this.vocal = 0; // 0..1 — сила подавления
    this.ratio = 1; // коэффициент высоты тона
    this.shiftActive = false;
    this.setBand(100, 200, 7000, 11000);
  }

  setBand(lo0, lo1, hi0, hi1) {
    const H = FFT_N / 2 + 1;
    this.bandW = new Float64Array(H);
    for (let k = 0; k < H; k++) {
      const f = (k * this.sr) / FFT_N;
      let w = 0;
      if (f <= lo0 || f >= hi1) w = 0;
      else if (f < lo1) w = (f - lo0) / (lo1 - lo0);
      else if (f <= hi0) w = 1;
      else w = (hi1 - f) / (hi1 - hi0);
      this.bandW[k] = w;
    }
  }

  setParams(p) {
    if (typeof p.vocal === 'number' && isFinite(p.vocal)) this.vocal = Math.min(1, Math.max(0, p.vocal));
    if (typeof p.analyze === 'boolean') this.analyze = p.analyze;
    if (typeof p.ratio === 'number' && isFinite(p.ratio) && p.ratio > 0.25 && p.ratio < 4) this.ratio = p.ratio;
  }

  process(inL, inR, outL, outR, len) {
    for (let i = 0; i < len; i++) {
      this.inL[this.rover] = inL[i];
      this.inR[this.rover] = inR[i];
      outL[i] = this.outL[this.rover - FIFO_LAT];
      outR[i] = this.outR[this.rover - FIFO_LAT];
      this.rover++;
      if (this.rover >= FFT_N) {
        this.rover = FIFO_LAT;
        this.frame();
      }
    }
  }

  frame() {
    const N = FFT_N;
    const half = N / 2;
    const { zr, zi, win, Lr, Li, Rr, Ri } = this;

    // Два вещественных канала одним комплексным БПФ: z = L + iR
    for (let n = 0; n < N; n++) {
      zr[n] = this.inL[n] * win[n];
      zi[n] = this.inR[n] * win[n];
    }
    this.fft.run(zr, zi, false);
    for (let k = 0; k <= half; k++) {
      const nk = (N - k) & (N - 1);
      const ar = zr[k], ai = zi[k], br = zr[nk], bi = zi[nk];
      Lr[k] = 0.5 * (ar + br);
      Li[k] = 0.5 * (ai - bi);
      Rr[k] = 0.5 * (ai + bi);
      Ri[k] = -0.5 * (ar - br);
    }

    // Эталон берём до подавления вокала и смены тональности
    if (this.analyze && this.onRef && (this.frameNo++ & 1) === 0) this.analyzeRef();
    if (this.vocal > 0) this.removeCenter();

    const wantShift = Math.abs(this.ratio - 1) > 1e-4;
    const fresh = wantShift && !this.shiftActive;
    this.pitchChannel(Lr, Li, this.lastPhL, this.sumPhL, wantShift, fresh);
    this.pitchChannel(Rr, Ri, this.lastPhR, this.sumPhR, wantShift, fresh);
    this.shiftActive = wantShift;

    // Бины 0 и N/2 должны быть вещественными, иначе каналы «протекают» друг в друга
    Li[0] = 0; Ri[0] = 0; Li[half] = 0; Ri[half] = 0;

    for (let k = 0; k < N; k++) {
      let lr, li, rr, ri;
      if (k <= half) {
        lr = Lr[k]; li = Li[k]; rr = Rr[k]; ri = Ri[k];
      } else {
        const m = N - k;
        lr = Lr[m]; li = -Li[m]; rr = Rr[m]; ri = -Ri[m];
      }
      zr[k] = lr - ri;
      zi[k] = li + rr;
    }
    this.fft.run(zr, zi, true);

    const g = 1 / (N * this.olaNorm);
    const accL = this.accL, accR = this.accR;
    for (let n = 0; n < N; n++) {
      accL[n] += zr[n] * win[n] * g;
      accR[n] += zi[n] * win[n] * g;
    }
    for (let n = 0; n < HOP; n++) {
      this.outL[n] = accL[n];
      this.outR[n] = accR[n];
    }
    accL.copyWithin(0, HOP, N);
    accR.copyWithin(0, HOP, N);
    accL.fill(0, N - HOP, N);
    accR.fill(0, N - HOP, N);
    this.inL.copyWithin(0, HOP, N);
    this.inR.copyWithin(0, HOP, N);
  }

  // Высота тона «центра» (обычно это вокал) в полосе 150–4000 Гц.
  // Спектр центра сворачиваем в 512 точек — это сигнал с частотой sr/4.
  analyzeRef() {
    const N = FFT_N;
    const { Lr, Li, Rr, Ri, ar, ai } = this;
    const kLo = Math.ceil((150 * N) / this.sr);
    const kHi = Math.min(255, Math.floor((4000 * N) / this.sr));
    ar.fill(0);
    ai.fill(0);
    let eC = 0, eT = 0;
    for (let k = kLo; k <= kHi; k++) {
      const lr = Lr[k], li = Li[k], rr = Rr[k], ri = Ri[k];
      const e = 0.5 * (lr * lr + li * li + rr * rr + ri * ri) + 1e-12;
      eT += e;
      let m = (lr * rr + li * ri) / e;
      if (m <= 0) continue;
      const m2 = m * m;
      m = m2 * m2 * m2;
      const cr = 0.5 * (lr + rr) * m, ci = 0.5 * (li + ri) * m;
      eC += cr * cr + ci * ci;
      ar[k] = cr; ai[k] = ci;
      ar[512 - k] = cr; ai[512 - k] = -ci;
    }
    this.fft512.run(ar, ai, true);
    const sr4 = this.sr / 4;
    const res = yin(ar, 256, sr4, Math.floor(sr4 / 1100), Math.min(250, Math.ceil(sr4 / 65)), this.yinD);
    this.onRef(res.f0, res.conf, eC / (eT + 1e-12), Math.sqrt(eT));
  }

  // Убирает из каждого бина часть, одинаковую в обоих каналах (центр панорамы),
  // но только в полосе голоса — бас, бочка и «воздух» остаются.
  removeCenter() {
    const half = FFT_N / 2;
    const { Lr, Li, Rr, Ri, bandW, maskPrev } = this;
    const v = this.vocal;
    for (let k = 1; k < half; k++) {
      const w = bandW[k] * v;
      if (w <= 0) {
        maskPrev[k] = 0;
        continue;
      }
      const lr = Lr[k], li = Li[k], rr = Rr[k], ri = Ri[k];
      const dot = lr * rr + li * ri;
      const e = 0.5 * (lr * lr + li * li + rr * rr + ri * ri) + 1e-12;
      let m = dot / e;
      if (m < 0) m = 0;
      const m2 = m * m;
      m = m2 * m2 * m2; // чем выше степень, тем меньше страдают инструменты не по центру
      m = 0.65 * m + 0.35 * maskPrev[k];
      maskPrev[k] = m;
      const gm = w * m;
      const cr = 0.5 * (lr + rr) * gm;
      const ci = 0.5 * (li + ri) * gm;
      Lr[k] = lr - cr; Li[k] = li - ci;
      Rr[k] = rr - cr; Ri[k] = ri - ci;
    }
  }

  // Смена тональности с фиксацией фаз вокруг пиков (Laroche–Dolson):
  // каждый спектральный пик вместе с окрестностью сдвигается целиком,
  // поэтому форма пика и громкость сохраняются.
  pitchChannel(re, im, lastPh, outPh, active, fresh) {
    const half = FFT_N / 2;
    const expct = (TWO_PI * HOP) / FFT_N;
    if (!active) {
      for (let k = 0; k <= half; k++) lastPh[k] = Math.atan2(im[k], re[k]);
      return;
    }
    const { anaMag, anaFreq, synMag: ph, synFreq: newPh } = this;
    const ratio = this.ratio;
    let maxMag = 0;
    for (let k = 0; k <= half; k++) {
      const p = Math.atan2(im[k], re[k]);
      let d = p - lastPh[k] - k * expct;
      lastPh[k] = p;
      d -= TWO_PI * Math.round(d / TWO_PI);
      ph[k] = p;
      const m = Math.hypot(re[k], im[k]);
      anaMag[k] = m;
      if (m > maxMag) maxMag = m;
      anaFreq[k] = k + (d * OSAMP) / TWO_PI;
    }
    if (fresh) for (let k = 0; k <= half; k++) outPh[k] = ph[k];

    re.fill(0);
    im.fill(0);
    if (maxMag <= 1e-9) return;
    const thr = maxMag * 1e-5;

    // Пики и границы областей (середина между соседними пиками)
    const peaks = this.peaks || (this.peaks = new Int32Array(half + 1));
    let np = 0;
    for (let k = 1; k < half; k++) {
      const m = anaMag[k];
      if (m > thr && m > anaMag[k - 1] && m >= anaMag[k + 1]) peaks[np++] = k;
    }
    newPh.fill(NaN);
    for (let i = 0; i < np; i++) {
      const p = peaks[i];
      const lo = i === 0 ? 0 : ((peaks[i - 1] + p) >> 1) + 1;
      const hi = i === np - 1 ? half : (p + peaks[i + 1]) >> 1;
      const shift = Math.round(anaFreq[p] * ratio - anaFreq[p]);
      const q = p + shift;
      if (q < 0 || q > half) continue;
      // Фаза пика на выходе продолжает фазу того же бина в прошлом кадре
      const peakOut = outPh[q] + (anaFreq[p] * ratio * TWO_PI) / OSAMP;
      const rot = peakOut - ph[p];
      for (let k = lo; k <= hi; k++) {
        const t = k + shift;
        if (t < 0 || t > half) continue;
        const a = ph[k] + rot;
        re[t] += anaMag[k] * Math.cos(a);
        im[t] += anaMag[k] * Math.sin(a);
        newPh[t] = a;
      }
    }
    for (let k = 0; k <= half; k++) {
      let a = newPh[k];
      if (a !== a) a = outPh[k] + k * expct; // бин без энергии — просто ведём фазу
      outPh[k] = a - TWO_PI * Math.floor(a / TWO_PI);
    }
  }
}

if (typeof registerProcessor === 'function') {
  class KaraokeProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.dsp = new KaraokeDSP(sampleRate);
      this.zero = new Float32Array(128);
      this.scratch = new Float32Array(128);
      this.port.onmessage = (e) => this.dsp.setParams(e.data || {});
      this.dsp.onRef = (f0, conf, ratio, level) =>
        this.port.postMessage({ type: 'ref', t: currentTime, f0, conf, ratio, level });
      this.port.postMessage({ type: 'ready', latency: LATENCY / sampleRate });
    }

    process(inputs, outputs) {
      const out = outputs[0];
      if (!out || !out[0]) return true;
      const n = out[0].length;
      if (this.zero.length !== n) {
        this.zero = new Float32Array(n);
        this.scratch = new Float32Array(n);
      }
      const inp = inputs[0];
      const L = inp && inp[0] ? inp[0] : this.zero;
      const R = inp && inp[1] ? inp[1] : L;
      this.dsp.process(L, R, out[0], out[1] || this.scratch, n);
      return true;
    }
  }
  registerProcessor('karaoke-processor', KaraokeProcessor);

  // Анализ голоса с микрофона: громкость и высота тона ~47 раз в секунду
  class MicAnalyzer extends AudioWorkletProcessor {
    constructor() {
      super();
      this.ring = new Float64Array(1024);
      this.w = 0;
      this.phase = 0;
      this.count = 0;
      this.acc = 0;
      this.accN = 0;
      this.buf = new Float64Array(512);
      this.d = new Float64Array(260);
      // ФНЧ 2,4 кГц перед прореживанием в 4 раза
      const w0 = (2 * Math.PI * 2400) / sampleRate, al = Math.sin(w0) / (2 * 0.707), c = Math.cos(w0), a0 = 1 + al;
      this.b0 = (1 - c) / 2 / a0; this.b1 = (1 - c) / a0; this.b2 = this.b0;
      this.a1 = (-2 * c) / a0; this.a2 = (1 - al) / a0;
      this.x1 = this.x2 = this.y1 = this.y2 = 0;
    }
    process(inputs) {
      const ch = inputs[0] && inputs[0][0];
      if (!ch) return true;
      for (let i = 0; i < ch.length; i++) {
        const x = ch[i];
        this.acc += x * x;
        this.accN++;
        const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
        this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
        if (++this.phase >= 4) {
          this.phase = 0;
          this.ring[this.w] = y;
          this.w = (this.w + 1) & 1023;
        }
      }
      this.count += ch.length;
      if (this.count >= 1024) {
        this.count = 0;
        for (let i = 0; i < 512; i++) this.buf[i] = this.ring[(this.w - 512 + i + 1024) & 1023];
        const sr4 = sampleRate / 4;
        const r = yin(this.buf, 256, sr4, Math.floor(sr4 / 1100), Math.min(250, Math.ceil(sr4 / 65)), this.d);
        this.port.postMessage({ type: 'mic', t: currentTime, f0: r.f0, conf: r.conf, rms: Math.sqrt(this.acc / Math.max(1, this.accN)) });
        this.acc = 0;
        this.accN = 0;
      }
      return true;
    }
  }
  registerProcessor('mic-analyzer', MicAnalyzer);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { KaraokeDSP, FFT, FFT_N, HOP, LATENCY, yin };
}
