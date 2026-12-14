// Barkaoke: мост в «мире страницы» YouTube.
// Только читает субтитры ролика для синхронизации текста:
// - запоминает ответы плеера на запросы субтитров (/api/timedtext);
// - по просьбе расширения отдаёт список дорожек и нужную дорожку.
// Если YouTube не отдаёт дорожку напрямую, просим плеер загрузить её сам
// и потом возвращаем субтитры в прежнее состояние.
(() => {
  if (window.__barkaokeBridge) return;
  window.__barkaokeBridge = true;

  const captured = [];
  let waiters = [];
  const isTT = (u) => typeof u === 'string' && u.indexOf('/api/timedtext') !== -1;
  function store(url, text) {
    if (!text || text.length < 20) return;
    try {
      captured.push({ url: new URL(url, location.href).toString(), text });
      if (captured.length > 30) captured.shift();
      waiters.slice().forEach((w) => w());
    } catch (e) {}
  }

  const ofetch = window.fetch;
  window.fetch = function (input, init) {
    const p = ofetch.apply(this, arguments);
    try {
      const url = typeof input === 'string' ? input : input && input.url;
      if (isTT(url)) p.then((r) => r.clone().text().then((t) => store(url, t))).catch(() => {});
    } catch (e) {}
    return p;
  };
  const oopen = XMLHttpRequest.prototype.open;
  const osend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) {
    this.__bkUrl = u;
    return oopen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    const url = String(this.__bkUrl || '');
    if (isTT(url)) {
      this.addEventListener('load', () => {
        try {
          store(url, typeof this.response === 'string' ? this.response : this.responseText);
        } catch (e) {}
      });
    }
    return osend.apply(this, arguments);
  };

  const player = () => document.querySelector('#movie_player');
  function response() {
    const p = player();
    let pr = null;
    try {
      pr = p && p.getPlayerResponse && p.getPlayerResponse();
    } catch (e) {}
    return pr || window.ytInitialPlayerResponse || null;
  }
  function tracks() {
    const pr = response();
    const list =
      (pr && pr.captions && pr.captions.playerCaptionsTracklistRenderer && pr.captions.playerCaptionsTracklistRenderer.captionTracks) || [];
    return {
      videoId: pr && pr.videoDetails && pr.videoDetails.videoId,
      list: list.map((t) => ({
        baseUrl: t.baseUrl,
        lang: t.languageCode,
        kind: t.kind || '',
        name: (t.name && (t.name.simpleText || (t.name.runs && t.name.runs.map((r) => r.text).join('')))) || '',
      })),
    };
  }
  function findCaptured(track) {
    for (let i = captured.length - 1; i >= 0; i--) {
      try {
        const u = new URL(captured[i].url);
        if (u.searchParams.get('lang') === track.lang && (u.searchParams.get('kind') || '') === track.kind) return captured[i].text;
      } catch (e) {}
    }
    return null;
  }
  async function getTrack(track) {
    let t = findCaptured(track);
    if (t) return t;
    try {
      const u = new URL(track.baseUrl, location.href);
      u.searchParams.set('fmt', 'json3');
      const r = await ofetch(u.toString(), { credentials: 'include' });
      const txt = await r.text();
      if (txt && txt.length > 20) return txt;
    } catch (e) {}
    const p = player();
    if (!p || !p.setOption) return null;
    let before = null;
    try {
      before = p.getOption('captions', 'track');
    } catch (e) {}
    const wasOn = !!(before && before.languageCode);
    try {
      if (p.loadModule) p.loadModule('captions');
      const opt = { languageCode: track.lang };
      if (track.kind) opt.kind = track.kind;
      p.setOption('captions', 'track', opt);
    } catch (e) {}
    t = await new Promise((resolve) => {
      const done = () => {
        const x = findCaptured(track);
        if (x) finish(x);
      };
      const timer = setTimeout(() => finish(null), 7000);
      function finish(x) {
        clearTimeout(timer);
        waiters = waiters.filter((w) => w !== done);
        resolve(x);
      }
      waiters.push(done);
      done();
    });
    try {
      if (wasOn) p.setOption('captions', 'track', before);
      else {
        p.setOption('captions', 'track', {});
        if (p.unloadModule) p.unloadModule('captions');
      }
    } catch (e) {}
    return t;
  }

  window.addEventListener('message', async (e) => {
    if (e.source !== window || !e.data || e.data.__barkaoke !== 'req') return;
    const { id, op, track } = e.data;
    let result = null;
    try {
      if (op === 'tracks') result = tracks();
      else if (op === 'track' && track) result = await getTrack(track);
    } catch (err) {
      result = null;
    }
    window.postMessage({ __barkaoke: 'res', id, result }, '*');
  });
})();
