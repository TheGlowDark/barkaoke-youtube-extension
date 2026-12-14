'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Из названия ролика и канала выделяет исполнителя и название песни.
KRK.parseTitle = function parseTitle(rawTitle, channel) {
  const NOISE =
    /(official|video|audio|lyric|lyrics|clip|visuali[sz]er|\bmv\b|m\/v|\bhd\b|\bhq\b|\b4k\b|remaster|premiere|explicit|feat\.?|\bft\.?|клип|официальн|премьера|видео|аудио|текст|караоке|karaoke|минус|instrumental|инструментал|\bfull\b|version|версия|prod\.?|music\s+video|live\s+session|subtitles|субтитр|перевод|\bcc\b)/i;
  let t = String(rawTitle || '').replace(/\s+/g, ' ').trim();

  // (Official Video), [HD], 【MV】 — убираем только «шумовые» скобки
  t = t.replace(/[\(\[【][^\)\]】]*[\)\]】]/g, (m) => (NOISE.test(m) ? ' ' : m));
  t = t.replace(/\s*[|｜/]\s*(official|клип|премьера|lyrics?|текст|караоке).*$/i, '');
  t = t.replace(/\s*\|.*$/, '');
  t = t.replace(/^(премьера(\s+(клипа|песни|трека))?|новинка|new|хит)\s*[!:.\-–—]*\s*/i, '');
  t = t.replace(/[«»"“”„]/g, '').replace(/#\S+/g, '');
  t = t.replace(/\s+/g, ' ').trim();

  let artist = '';
  let track = t;
  const m = t.match(/^(.+?)\s+[-–—~]\s+(.+)$/) || t.match(/^(.+?)\s*[–—]\s*(.+)$/) || t.match(/^(.+?)-\s+(.+)$/);
  if (m) {
    artist = m[1];
    track = m[2];
  } else if (channel) {
    artist = String(channel)
      .replace(/\s*-\s*topic$/i, '')
      .replace(/\s*-\s*тема$/i, '')
      .replace(/vevo$/i, '')
      .replace(/\b(official|music|channel|records)\b/gi, '')
      .replace(/официальный\s+канал/gi, '')
      .trim();
  }
  const cleanup = (s) =>
    s
      .replace(/\s+(feat\.?|ft\.?|featuring)\s+.+$/i, '')
      .replace(/\s+(official\s+(music\s+)?video|official\s+audio|lyric\s+video|клип|премьера\s+клипа)$/i, '')
      .replace(/^[\s\-–—:.,]+|[\s\-–—:.,]+$/g, '')
      .trim();
  artist = cleanup(artist);
  track = cleanup(track);
  return { artist, track, query: [artist, track].filter(Boolean).join(' ') };
};

// Нормализация для сравнения названий
KRK.normName = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// Доля слов из a, найденных в b (0..1)
KRK.nameSimilarity = function (a, b) {
  const A = KRK.normName(a).split(' ').filter(Boolean);
  const B = new Set(KRK.normName(b).split(' ').filter(Boolean));
  if (!A.length || !B.size) return 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / A.length;
};
