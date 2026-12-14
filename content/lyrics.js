'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Поиск текстов в LRCLIB (через фоновый скрипт) и выбор лучшего варианта.
KRK.lyricsApi = {
  search(params) {
    return KRK.bg({ type: 'lrclib', path: '/search', params });
  },
  getById(id) {
    return KRK.bg({ type: 'lrclib', path: `/get/${Number(id)}` });
  },

  score(rec, parsed, videoDuration) {
    let s = 0;
    s += 3 * KRK.nameSimilarity(parsed.track, rec.trackName);
    s += 0.5 * KRK.nameSimilarity(rec.trackName, parsed.track);
    if (parsed.artist) s += 2 * KRK.nameSimilarity(parsed.artist, rec.artistName);
    if (isFinite(videoDuration) && videoDuration > 0 && rec.duration) {
      // Клип часто длиннее аудио из-за вступления и концовки
      const d = videoDuration - rec.duration;
      s -= d >= -3 && d <= 45 ? Math.abs(d) / 40 : Math.abs(d) / 10;
    }
    if (!rec.syncedLyrics) s -= 10;
    if (rec.instrumental) s -= 20;
    return s;
  },

  async find(parsed, videoDuration) {
    const seen = new Map();
    const add = (arr) => {
      for (const r of arr || []) if (r && r.id != null && !seen.has(r.id)) seen.set(r.id, r);
    };
    const tasks = [];
    if (parsed.track && parsed.artist) {
      tasks.push(this.search({ track_name: parsed.track, artist_name: parsed.artist }).then(add, () => {}));
    }
    if (parsed.query) tasks.push(this.search({ q: parsed.query }).then(add, () => {}));
    await Promise.all(tasks);
    if (!seen.size && parsed.track) await this.search({ q: parsed.track }).then(add, () => {});
    return this.rank([...seen.values()], parsed, videoDuration);
  },

  rank(list, parsed, videoDuration) {
    return list
      .map((r) => ({ rec: r, score: this.score(r, parsed, videoDuration) }))
      .sort((a, b) => b.score - a.score)
      .map((x) => Object.assign(x.rec, { _score: x.score }));
  },
};
