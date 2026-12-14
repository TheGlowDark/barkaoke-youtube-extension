'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Подключение звука ролика к обработчику караоке.
// Подключаемся только когда AudioContext реально запущен: иначе ролик замолчит.
KRK.audio = (() => {
  let ctx = null;
  let node = null;
  let workletReady = null;
  let current = null;
  const sources = new WeakMap();
  let params = { vocal: 0, semitones: 0 };
  let bypass = false;
  let analyze = false;
  let lastError = '';
  const handlers = { ref: null, mic: null };
  let mic = null; // { stream, src, node, sink }

  async function loadWorklet() {
    const url = chrome.runtime.getURL('audio/karaoke-processor.js');
    try {
      await ctx.audioWorklet.addModule(url);
    } catch (e) {
      const code = await (await fetch(url)).text();
      const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(blobUrl);
    }
  }

  function send() {
    if (!node) return;
    const vocal = bypass ? 0 : params.vocal;
    const ratio = bypass ? 1 : Math.pow(2, params.semitones / 12);
    node.port.postMessage({ vocal, ratio, analyze });
  }

  async function attach(video) {
    if (!video) return false;
    try {
      if (!ctx) ctx = new AudioContext({ latencyHint: 'interactive' });
      if (!workletReady) workletReady = loadWorklet();
      try {
        await workletReady;
      } catch (e) {
        workletReady = null;
        throw e;
      }
      if (ctx.state !== 'running') {
        try {
          await Promise.race([ctx.resume(), KRK.sleep(400)]);
        } catch (e) {}
      }
      if (ctx.state !== 'running') {
        lastError = 'gesture';
        return false;
      }
      if (!node) {
        node = new AudioWorkletNode(ctx, 'karaoke-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
        });
        node.connect(ctx.destination);
        node.port.onmessage = (e) => {
          if (e.data && e.data.type === 'ref' && handlers.ref) handlers.ref(e.data);
        };
        send();
      }
      if (current !== video) {
        let src = sources.get(video);
        if (!src) {
          src = ctx.createMediaElementSource(video);
          sources.set(video, src);
        }
        if (current && sources.get(current)) {
          try {
            sources.get(current).disconnect();
          } catch (e) {}
        }
        src.connect(node);
        current = video;
      }
      lastError = '';
      return true;
    } catch (e) {
      lastError = String((e && e.message) || e);
      console.warn('[Barkaoke] обработка звука недоступна:', e);
      return false;
    }
  }

  // ---------- Микрофон ----------
  // Голос анализируется (баллы, индикатор) и по желанию выводится в колонки/наушники
  // с эхом и реверберацией. Мониторинг идёт мимо обработчика ролика — без лишней задержки.
  let mon = null;
  let monParams = { on: false, gain: 0.9, fx: 0.35 };

  function makeImpulse(seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return buf;
  }

  function buildMonitor() {
    if (mon || !ctx) return;
    const n = {};
    n.in = ctx.createGain();
    n.hp = ctx.createBiquadFilter();
    n.hp.type = 'highpass';
    n.hp.frequency.value = 90;
    n.dry = ctx.createGain();
    n.delay = ctx.createDelay(1);
    n.delay.delayTime.value = 0.16;
    n.lp = ctx.createBiquadFilter();
    n.lp.type = 'lowpass';
    n.lp.frequency.value = 3500;
    n.fb = ctx.createGain();
    n.fb.gain.value = 0.32;
    n.echo = ctx.createGain();
    n.conv = ctx.createConvolver();
    n.conv.buffer = makeImpulse(1.8);
    n.rev = ctx.createGain();
    n.lim = ctx.createDynamicsCompressor();
    n.lim.threshold.value = -12;
    n.lim.knee.value = 0;
    n.lim.ratio.value = 20;
    n.lim.attack.value = 0.003;
    n.lim.release.value = 0.1;
    n.out = ctx.createGain();
    n.out.gain.value = 0;
    n.in.connect(n.hp);
    n.hp.connect(n.dry).connect(n.lim);
    n.hp.connect(n.delay);
    n.delay.connect(n.lp);
    n.lp.connect(n.fb).connect(n.delay);
    n.lp.connect(n.echo).connect(n.lim);
    n.hp.connect(n.conv);
    n.conv.connect(n.rev).connect(n.lim);
    n.lim.connect(n.out).connect(ctx.destination);
    mon = n;
    applyMonitor();
  }

  function applyMonitor() {
    if (!mon) return;
    const t = ctx.currentTime;
    const fx = monParams.fx;
    mon.in.gain.setTargetAtTime(monParams.gain, t, 0.02);
    mon.dry.gain.setTargetAtTime(1 - fx * 0.45, t, 0.02);
    mon.echo.gain.setTargetAtTime(fx * 0.55, t, 0.02);
    mon.rev.gain.setTargetAtTime(fx * 0.6, t, 0.02);
    mon.out.gain.setTargetAtTime(monParams.on && mic ? 1 : 0, t, 0.03);
  }

  async function openMic(opts = {}) {
    const deviceId = opts.deviceId || '';
    const aec = opts.aec !== false;
    if (mic && mic.deviceId === deviceId && mic.aec === aec) return mic.label;
    if (!ctx || ctx.state !== 'running') throw new Error('сначала нужен звук ролика');
    closeMic();
    const base = { echoCancellation: aec, noiseSuppression: false, autoGainControl: false };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { ...base, deviceId: { exact: deviceId } } : base });
    } catch (e) {
      if (!deviceId || (e.name !== 'OverconstrainedError' && e.name !== 'NotFoundError')) throw e;
      stream = await navigator.mediaDevices.getUserMedia({ audio: base }); // устройство пропало — берём стандартное
    }
    const src = ctx.createMediaStreamSource(stream);
    const an = new AudioWorkletNode(ctx, 'mic-analyzer', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    const sink = ctx.createGain();
    sink.gain.value = 0;
    src.connect(an).connect(sink).connect(ctx.destination);
    an.port.onmessage = (e) => {
      if (e.data && e.data.type === 'mic' && handlers.mic) handlers.mic(e.data);
    };
    const track = stream.getAudioTracks()[0];
    mic = { stream, src, node: an, sink, deviceId, aec, label: (track && track.label) || '' };
    buildMonitor();
    src.connect(mon.in);
    applyMonitor();
    return mic.label;
  }

  function closeMic() {
    if (!mic) return;
    try {
      mic.stream.getTracks().forEach((t) => t.stop());
      mic.src.disconnect();
      mic.node.disconnect();
      mic.sink.disconnect();
    } catch (e) {}
    mic = null;
    applyMonitor();
  }

  async function listMics() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      return all.filter((d) => d.kind === 'audioinput').map((d) => ({ id: d.deviceId, label: d.label }));
    } catch (e) {
      return [];
    }
  }

  return {
    attach,
    openMic,
    closeMic,
    listMics,
    setMonitor(p) {
      monParams = { ...monParams, ...p };
      applyMonitor();
    },
    get micOn() {
      return !!mic;
    },
    get micLabel() {
      return mic ? mic.label : '';
    },
    setAnalyze(on) {
      if (analyze !== on) {
        analyze = on;
        send();
      }
    },
    on(type, fn) {
      handlers[type] = fn;
    },
    now: () => (ctx ? ctx.currentTime : 0),
    setParams(p) {
      params = { ...params, ...p };
      send();
    },
    setBypass(b) {
      if (bypass !== b) {
        bypass = b;
        send();
      }
    },
    isActive: (video) => !!node && current === video && ctx && ctx.state === 'running',
    // На сколько звук отстаёт от картинки (текст подстраивается под звук)
    latency() {
      if (!node || !ctx) return 0;
      return 2048 / ctx.sampleRate + (ctx.baseLatency || 0);
    },
    get error() {
      return lastError;
    },
  };
})();
