'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Barkaoke — интерфейс в духе японских караоке-автоматов 80–90-х.
(() => {
  if (globalThis.__krkStarted) return;
  globalThis.__krkStarted = true;

  const { h, store, clamp } = KRK;

  const DEFAULTS = {
    autoOn: true, // включаться на новых видео
    vocalOn: false,
    vocalStrength: 0.85,
    lyricsOn: true,
    size: 'm',
    shade: true,
    autoNext: true,
    mascot: true,
    mascotPos: 'words', // words — прыгает по словам, top — сидит наверху рядом с табло, off — скрыт
    intro: true,
    scoreOn: true,
    cfgVer: 2,
    scoreMode: 'festive', // festive | honest
    highlight: true, // заливка спетых слов
    glow: false, // белое свечение вокруг текста и бигля
    micId: '',
    monitorOn: false,
    monitorGain: 0.9,
    monitorFx: 0.35,
  };
  const SHEET = chrome.runtime.getURL('assets/beagle_sheet.png');
  // Кадры спрайта: 0 закрыт, 1 приоткрыт, 2 «е/и», 3 «о/у», 4 «а», 5 долгая нота,
  // 6 моргание, 7–8 сон (слюна и «Z»)
  let FRAMES = 9;
  const SLEEP = [7, 8];
  {
    const probe = new Image();
    probe.onload = () => {
      FRAMES = Math.max(1, Math.round(probe.naturalWidth / Math.max(1, probe.naturalHeight)));
      host.style.setProperty('--frames', FRAMES);
      btnSprite.style.backgroundSize = `${FRAMES * 100}% 100%`;
    };
    probe.src = SHEET;
  }
  const SINGER_COLORS = ['#ffe14d', '#4fd8ff', '#7dff7a', '#ff7ac8', '#c9a0ff', '#ffb347'];
  const singerColor = (name) => {
    if (!name) return SINGER_COLORS[1];
    let x = 0;
    for (const ch of name.toLowerCase()) x = (x * 31 + ch.codePointAt(0)) >>> 0;
    return SINGER_COLORS[x % SINGER_COLORS.length];
  };
  const SIZES = { s: 0.8, m: 1, l: 1.25 };
  const PITCH_MAX = 6;
  const pad4 = (n) => String(n).padStart(4, '0');

  const S = {
    settings: { ...DEFAULTS },
    queue: [],
    results: [],
    videoId: null,
    video: null,
    player: null,
    parsed: { artist: '', track: '', query: '' },
    rawTitle: '',
    vdata: {},
    lines: null,
    ord: null, // индекс строки → порядковый номер среди строк с текстом
    lyricsState: 'idle', // idle | loading | ok | notfound | error
    alts: [], // другие варианты текста для автоподбора
    altChecked: false,
    syncNote: '',
    syncMode: 'none', // subs | asr | voice
    syncPend: null,
    dispOffset: 0,
    hintShown: false,
    singer: '',
    adShowing: false,
    panelOpen: false,
    tap: null,
    audioState: 'off', // off | on | gesture | error
    micState: 'off', // off | on | denied | error
    micLevel: 0,
    micTestUntil: 0,
    mics: [],
    fbCount: 0,
    songNo: 0,
    introUntil: 0,
    resultUntil: 0,
    hs: null, // таблица рекордов текущей песни
    prig: { x: null, y: null },
    ui: { tab: 'song', qSinger: '', qUrl: '' },
    loadToken: 0,
  };

  // ---------- Данные ----------
  const vkey = (id) => 'v:' + id;
  const saveVData = () => S.videoId && store.set(vkey(S.videoId), S.vdata);
  const saveSettings = () => store.set('settings', S.settings);
  const saveQueue = () => store.set('queue', S.queue);
  const offset = () => Number(S.vdata.offset) || 0;
  const pitch = () => Number(S.vdata.pitch) || 0;
  const isOff = () => (S.vdata.off === undefined ? !S.settings.autoOn : !!S.vdata.off);
  const fmtKey = (v) => (v > 0 ? '+' + v : v < 0 ? '−' + Math.abs(v) : '0');

  // ---------- Элементы YouTube ----------
  const findPlayer = () => document.querySelector('#movie_player') || document.querySelector('.html5-video-player');
  const findVideo = (p) => (p && p.querySelector('video')) || document.querySelector('video.html5-main-video');
  function readTitle() {
    const pick = (...sels) => {
      for (const s of sels) {
        const el = document.querySelector(s);
        const t = el && el.textContent && el.textContent.trim();
        if (t) return t;
      }
      return '';
    };
    const title =
      pick('ytd-watch-metadata h1 yt-formatted-string', 'ytd-watch-metadata #title h1', '#title h1', '.ytp-title-link') ||
      document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '');
    const channel = pick('ytd-watch-metadata ytd-channel-name a', '#owner ytd-channel-name a', '#upload-info ytd-channel-name a');
    return { title, channel };
  }

  // ---------- Сцена (Shadow DOM внутри плеера) ----------
  const host = h('div', { id: 'krk-host' });
  const root = host.attachShadow({ mode: 'open' });
  root.append(h('style', { text: KRK.CSS }));
  host.style.setProperty('--sheet', `url("${SHEET}")`);

  const ui = {};
  ui.shade = h('div', { class: 'shade' });
  ui.slotA = h('div', { class: 'line slot a' });
  ui.slotB = h('div', { class: 'line slot b' });
  ui.lyrics = h('div', { class: 'lyrics hidden' }, ui.slotA, ui.slotB);
  ui.prig = h('div', { class: 'sprite prig hidden' });
  ui.pop = h('div', { class: 'pop hidden' });

  // Табло: номер песни и исполнитель слева, тональность и очки справа
  ui.noVal = h('span', { class: 'v' });
  ui.boxNo = h('div', { class: 'box' }, h('span', { class: 'l' }, '曲番号'), ui.noVal);
  ui.badgeName = h('span');
  ui.badge = h('div', { class: 'badge hidden' }, h('span', { class: 'note' }, '♪'), ui.badgeName);
  ui.tl = h('div', { class: 'tl hidden' }, ui.boxNo, ui.badge);
  ui.keyCells = Array.from({ length: 13 }, (_, i) => h('i', { class: i === 6 ? 'c0' : '' }));
  ui.keyVal = h('span', { class: 'v' });
  ui.boxKey = h('div', { class: 'box keybox' }, h('span', { class: 'l' }, 'KEY'), h('span', { class: 'meter' }, ui.keyCells), ui.keyVal);
  ui.scoreVal = h('span', { class: 'v' });
  ui.boxScore = h('div', { class: 'box score hidden' }, h('span', { class: 'l' }, '得点'), ui.scoreVal);
  ui.micBars = Array.from({ length: 5 }, () => h('i'));
  ui.boxMic = h('div', { class: 'box micbox hidden' }, h('span', { class: 'l' }, 'MIC'), h('span', { class: 'bars5' }, ui.micBars));
  ui.tr = h('div', { class: 'tr hidden' }, ui.boxMic, ui.boxScore, ui.boxKey);
  ui.vuCells = Array.from({ length: 16 }, (_, i) => h('i', { class: i >= 14 ? 'r' : i >= 11 ? 'y' : '' }));
  ui.vu = h('div', { class: 'vu' }, ui.vuCells);
  ui.nextup = h('div', { class: 'nextup hidden' });

  // Титульная карточка песни
  ui.cardNo = h('span', { class: 'v' });
  // Микрофон — отдельная картинка 16×16 в той же сетке, что и кадр бигля: кладём поверх (чуть ниже, у пасти)
  ui.cardSprite = h('div', { class: 'sprite big withmic' },
    h('div', { class: 'mic', style: { backgroundImage: `url("${chrome.runtime.getURL('assets/micro.png')}")` } }));
  ui.cardWho = h('div', { class: 'who' });
  ui.cardTitle = h('div', { class: 'title' });
  ui.cardArtist = h('div', { class: 'artist' });
  ui.cardKey = h('div', { class: 'ckey' });
  ui.cardRec = h('div', { class: 'crec hidden' });
  ui.intro = h('div', { class: 'card hidden', onclick: () => hideIntro() },
    h('div', { class: 'stripes' }), h('div', { class: 'box cardno' }, h('span', { class: 'l' }, '曲番号'), ui.cardNo),
    ui.cardSprite, ui.cardWho, ui.cardTitle, ui.cardArtist, ui.cardKey, ui.cardRec);

  // Экран результата
  ui.resSprite = h('div', { class: 'sprite big' });
  ui.resNum = h('div', { class: 'num' });
  ui.resVerdict = h('div', { class: 'verdict' });
  ui.barPitch = h('i');
  ui.barSing = h('i');
  ui.resWho = h('div', { class: 'artist' });
  ui.newRec = h('div', { class: 'newrec hidden' });
  ui.hsRows = h('div', { class: 'hsrows' });
  ui.hsMode = h('div', { class: 'hsmode' });
  ui.hsTable = h('div', { class: 'hs hidden' },
    h('div', { class: 'hstitle' }, 'HIGH SCORE'), ui.hsMode, ui.hsRows);
  ui.result = h('div', { class: 'card result hidden', onclick: () => hideResult() },
    h('div', { class: 'stripes' }), ui.newRec,
    h('div', { class: 'rbody' },
      h('div', { class: 'rmain' },
        h('div', { class: 'rlabel' }, '採点結果 · РЕЗУЛЬТАТ'),
        h('div', { class: 'rrow' }, ui.resSprite, h('div', { class: 'rnum' }, ui.resNum, h('span', { class: 'pts' }, '点'))),
        ui.resVerdict,
        h('div', { class: 'bars' },
          h('div', { class: 'bar' }, h('span', {}, '音程 НОТЫ'), h('b', {}, ui.barPitch)),
          h('div', { class: 'bar' }, h('span', {}, '歌唱 ПЕНИЕ'), h('b', {}, ui.barSing))),
        ui.resWho),
      ui.hsTable));

  ui.tap = h('div', { class: 'tapbox hidden' });
  ui.toast = h('div', { class: 'toast hidden' });
  ui.stage = h('div', { class: 'stage' }, ui.shade, ui.lyrics, ui.prig, ui.pop, ui.tl, ui.tr, ui.nextup, ui.tap, ui.intro, ui.result);

  // ---------- Панель-пульт ----------
  ui.lcd = h('div', { class: 'lcd' });
  ui.power = h('button', { class: 'pwr', title: 'Включить/выключить на этом видео', onclick: () => setOff(!isOff()) },
    h('span', { class: 'led' }), 'POWER');
  ui.tabs = h('div', { class: 'tabs' });
  ui.body = h('div', { class: 'body' });
  ui.panel = h(
    'div',
    { class: 'panel' },
    h(
      'div',
      { class: 'ph' },
      h('span', { class: 'sprite ico' }),
      h('div', { class: 'logo' }, h('div', { class: 'name' }, 'BARKAOKE'), h('div', { class: 'rainbow' }, h('i'), h('i'), h('i'), h('i'), h('i'))),
      h('span', { class: 'kana' }, 'カラオケ'),
      h('button', { class: 'x', title: 'Закрыть (Alt+K)', onclick: () => togglePanel(false) }, '✕')
    ),
    h('div', { class: 'lcdrow' }, ui.lcd, ui.power),
    ui.tabs,
    ui.body,
    h('div', { class: 'foot' }, 'ALT+K ПУЛЬТ · ALT+V ВОКАЛ · ALT+↑↓ KEY · ALT+[ ] СДВИГ · ALT+T ПОДСТРОЙКА · ALT+L ТЕКСТ')
  );
  root.append(ui.stage, ui.toast, ui.panel);

  // Клики и клавиши из панели не должны доходить до плеера YouTube
  for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'keypress', 'wheel', 'contextmenu']) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }

  let toastTimer = 0;
  function toast(text, ms = 2600) {
    ui.toast.textContent = text;
    ui.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.toast.classList.add('hidden'), ms);
  }

  function mountHost() {
    const p = findPlayer();
    if (!p) return;
    S.player = p;
    if (host.parentNode !== p) p.append(host);
    host.style.setProperty('--scale', SIZES[S.settings.size] || 1);
    host.style.setProperty('--fill', singerColor(S.singer));
    host.classList.toggle('off', isOff());
    host.classList.toggle('nohl', !S.settings.highlight);
    host.classList.toggle('glow', !!S.settings.glow);
  }

  // Кнопка с биглем в плеере
  const btnSprite = h('span', {
    style: {
      display: 'inline-block', width: '32px', height: '32px', backgroundImage: `url("${SHEET}")`,
      backgroundSize: '900% 100%', backgroundPosition: '0 0', imageRendering: 'pixelated', transition: 'opacity .2s, filter .2s',
    },
  });
  const playerBtn = h('button', {
    class: 'ytp-button krk-btn',
    title: 'Barkaoke (Alt+K)',
    'aria-label': 'Barkaoke',
    style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', verticalAlign: 'top' },
    onclick: (e) => {
      e.stopPropagation();
      togglePanel();
    },
  }, btnSprite);
  function mountButton() {
    const bar = document.querySelector('#movie_player .ytp-right-controls') || document.querySelector('.ytp-right-controls');
    if (bar && playerBtn.parentNode !== bar) bar.prepend(playerBtn);
    const off = isOff();
    btnSprite.style.opacity = off ? '0.45' : '1';
    btnSprite.style.filter = off ? 'grayscale(1)' : '';
  }

  function togglePanel(force) {
    S.panelOpen = typeof force === 'boolean' ? force : !S.panelOpen;
    mountHost();
    ui.panel.classList.toggle('open', S.panelOpen);
    host.classList.toggle('po', S.panelOpen);
    if (S.panelOpen) renderPanel();
  }

  // ---------- Пульт: содержимое ----------
  const TABS = [
    ['song', 'ПЕСНЯ'],
    ['sound', 'ЗВУК'],
    ['queue', 'ОЧЕРЕДЬ'],
  ];

  function lcdLines() {
    if (!S.videoId) return ['ОТКРОЙТЕ ВИДЕО', '', ''];
    if (isOff()) return ['ВЫКЛЮЧЕНО', 'НА ЭТОМ ВИДЕО', 'НАЖМИТЕ POWER'];
    let st;
    switch (S.lyricsState) {
      case 'loading': st = 'ИЩУ ТЕКСТ…'; break;
      case 'notfound': st = 'ТЕКСТ НЕ НАЙДЕН'; break;
      case 'error': st = 'ОШИБКА СЕТИ'; break;
      case 'ok': st = S.vdata.offsetManual ? `СИНХР: РУЧН ${KRK.fmtOffset(offset())}` : S.syncNote || 'ТЕКСТ НАЙДЕН'; break;
      default: st = '—';
    }
    const voc = S.settings.vocalOn ? `ВОК−${Math.round(S.settings.vocalStrength * 100)}%` : 'ВОК ВКЛ';
    const sc = S.settings.scoreOn && S.micState === 'on' ? `ОЧК ${String(KRK.scoring.total(S.settings.scoreMode)).padStart(3, '0')}` : '';
    return [st, `KEY ${fmtKey(pitch())}  ${voc}`, sc || (S.singer ? '♪ ' + S.singer.toUpperCase() : `№ ${pad4(S.songNo)}`)];
  }
  function renderLcd() {
    const lines = lcdLines();
    const key = lines.join('|');
    if (ui.lcd._k === key) return;
    ui.lcd._k = key;
    ui.lcd.textContent = '';
    for (const l of lines) ui.lcd.append(h('div', {}, l || ' '));
    ui.power.classList.toggle('on', !!S.videoId && !isOff());
  }

  function renderPanel() {
    renderLcd();
    if (!S.panelOpen) return;
    const scroll = ui.body.scrollTop;
    ui.tabs.textContent = '';
    for (const [id, name] of TABS) {
      ui.tabs.append(h('button', { class: 'key tab' + (S.ui.tab === id ? ' on' : ''), onclick: () => { S.ui.tab = id; renderPanel(); } }, h('span', { class: 'led' }), name));
    }
    ui.body.textContent = '';
    if (!S.videoId) {
      ui.body.append(h('div', { class: 'note' }, 'Откройте любое видео — пульт заработает на странице ролика.'));
      return;
    }
    if (S.ui.tab === 'song') renderSongTab();
    else if (S.ui.tab === 'sound') renderSoundTab();
    else renderQueueTab();
    ui.body.scrollTop = scroll;
  }

  const sec = (label, ...children) => h('div', { class: 'sec' }, label ? h('div', { class: 'lbl' }, h('span', {}, label)) : null, ...children);
  const sw = (label, checked, onchange) =>
    h('label', { class: 'sw' }, h('input', { type: 'checkbox', checked, onchange: (e) => onchange(e.target.checked) }), h('span', { class: 'lamp' }), h('span', {}, label));
  const key = (label, onclick, cls = '', extra = {}) => h('button', { class: 'key ' + cls, onclick, ...extra }, label);
  const seg = (items, current, onpick) =>
    h('div', { class: 'seg' }, items.map(([k, n]) => key(n, () => onpick(k), current === k ? 'on' : '')));

  function renderSongTab() {
    const auto = !S.vdata.offsetManual;
    ui.body.append(
      sec(
        'СИНХРОНИЗАЦИЯ',
        h('div', { class: 'row' },
          key('−0.5', () => nudge(-0.5)), key('−0.1', () => nudge(-0.1)),
          h('div', { class: 'digits grow' }, KRK.fmtOffset(offset())),
          key('+0.1', () => nudge(0.1)), key('+0.5', () => nudge(0.5))),
        h('div', { class: 'row' },
          key(S.tap ? 'ЖМИТЕ В НАЧАЛЕ СТРОКИ!' : 'ПОДСТРОИТЬ (ALT+T)', tapSync, 'yellow grow', { disabled: !S.lines }),
          key('АВТО', setAuto, auto ? 'on' : ''),
          key('СБРОС', () => setOffset(0, true)))
      ),
      sec(
        'ВКЛЮЧЕНИЕ',
        sw('Включаться на новых видео', S.settings.autoOn, (v) => { S.settings.autoOn = v; saveSettings(); mountHost(); renderPanel(); })
      )
    );
  }

  function renderSoundTab() {
    const st = S.settings;
    let audioNote;
    if (S.audioState === 'on') audioNote = `Обработка звука включена · задержка ${Math.round(KRK.audio.latency() * 1000)} мс`;
    else if (S.audioState === 'gesture') audioNote = 'Кликните по странице, чтобы браузер разрешил обработку звука';
    else if (S.audioState === 'error') audioNote = 'Обработка недоступна: ' + KRK.audio.error;
    else audioNote = 'Звук идёт без обработки';

    const strengthVal = h('span', { class: 'digits sm' }, Math.round(st.vocalStrength * 100) + '%');
    const fader = h('input', {
      type: 'range', min: 0, max: 100, step: 1, value: String(Math.round(st.vocalStrength * 100)),
      oninput: (e) => {
        st.vocalStrength = e.target.value / 100;
        strengthVal.textContent = e.target.value + '%';
        applyAudio();
        renderLcd();
      },
      onchange: saveSettings,
    });
    const meter = h('div', { class: 'kmeter' }, Array.from({ length: 13 }, (_, i) => h('i', { class: (i - 6 === pitch() ? 'on ' : '') + (i === 6 ? 'c0' : '') })));

    ui.body.append(
      sec('ВОКАЛ',
        sw('Убрать вокал (Alt+V)', st.vocalOn, (v) => setVocal(v)),
        h('div', { class: 'row' }, h('span', { class: 'cap' }, 'СИЛА'), h('div', { class: 'grow' }, fader), strengthVal)),
      sec('KEY · ТОНАЛЬНОСТЬ',
        h('div', { class: 'row' }, key('♭', () => setPitch(pitch() - 1), 'blue big'), h('div', { class: 'grow' }, meter, h('div', { class: 'digits' }, pitch() ? fmtKey(pitch()) : '原曲キー')), key('♯', () => setPitch(pitch() + 1), 'red big')),
        h('div', { class: 'row' }, key('ИСХОДНАЯ ТОНАЛЬНОСТЬ', () => setPitch(0), 'grow'))),
      sec('ЭКРАН',
        sw('Показывать текст (Alt+L)', st.lyricsOn, (v) => { st.lyricsOn = v; saveSettings(); }),
        sw('Подсвечивать спетые слова', st.highlight, (v) => { st.highlight = v; saveSettings(); mountHost(); }),
        sw('Белое свечение текста и бигля', st.glow, (v) => { st.glow = v; saveSettings(); mountHost(); }),
        h('div', { class: 'row' }, h('span', { class: 'cap' }, 'БИГЛЬ'),
          seg([['words', 'ПО СЛОВАМ'], ['top', 'СВЕРХУ'], ['off', 'НЕТ']], st.mascotPos, (k) => { st.mascotPos = k; st.mascot = k !== 'off'; S.prig.x = null; saveSettings(); renderPanel(); })),
        sw('Титул перед песней', st.intro, (v) => { st.intro = v; saveSettings(); }),
        sw('Затемнять низ видео', st.shade, (v) => { st.shade = v; saveSettings(); }),
        h('div', { class: 'row' }, h('span', { class: 'cap' }, 'РАЗМЕР'),
          seg([['s', 'S'], ['m', 'M'], ['l', 'L']], st.size, (k) => { st.size = k; saveSettings(); mountHost(); renderPanel(); }))),
      micSection(),
      sec('採点 · БАЛЛЫ',
        sw('Ставить баллы (микрофон)', st.scoreOn, (v) => setScoring(v)),
        h('div', { class: 'row' }, seg([['festive', 'ПРАЗДНИЧНЫЙ'], ['honest', 'ЧЕСТНЫЙ']], st.scoreMode, (k) => { st.scoreMode = k; saveSettings(); renderPanel(); })),
        h('div', { class: 'note' },
          S.micState === 'denied' ? 'Нет доступа к микрофону: разрешите его для youtube.com в адресной строке. ' :
          S.micState === 'error' ? 'Микрофон не запустился. ' : '',
          'Звук анализируется только на этом компьютере. Честнее всего — в наушниках или с убранным вокалом.')),
      h('div', { class: 'note' }, audioNote)
    );
  }

  function micSection() {
    const st = S.settings;
    const sel = h('select', {
      onchange: async (e) => {
        st.micId = e.target.value;
        saveSettings();
        await ensureMic();
        renderPanel();
      },
    });
    sel.append(h('option', { value: '' }, 'Стандартный (как в системе)'));
    for (const d of S.mics) {
      if (!d.id || d.id === 'default') continue;
      const o = h('option', { value: d.id }, d.label || 'Микрофон ' + d.id.slice(0, 6));
      if (d.id === st.micId) o.selected = true;
      sel.append(o);
    }
    const testing = S.micTestUntil > performance.now();
    const monGain = h('span', { class: 'digits sm' }, Math.round(st.monitorGain * 100) + '%');
    const monFx = h('span', { class: 'digits sm' }, Math.round(st.monitorFx * 100) + '%');
    const fader = (val, out, set) =>
      h('input', {
        type: 'range', min: 0, max: 100, step: 1, value: String(Math.round(val * 100)),
        oninput: (e) => { out.textContent = e.target.value + '%'; set(e.target.value / 100); },
        onchange: saveSettings,
      });
    let state = '';
    if (S.micState === 'denied') state = 'Нет доступа к микрофону: разрешите его для youtube.com в адресной строке.';
    else if (S.micState === 'error') state = 'Микрофон не запустился. Проверьте, что он подключён и не занят другой программой.';
    else if (!KRK.audio.micOn) state = 'Микрофон выключен. Он включается для баллов, прослушивания или проверки.';
    return sec('MIC · МИКРОФОН',
      sel,
      h('div', { class: 'row' }, ui.vu, key(testing ? 'ИДЁТ ТЕСТ' : 'ПРОВЕРКА', testMic, testing ? 'on' : '')),
      state ? h('div', { class: 'note' }, state) : null,
      sw('Слышать себя', st.monitorOn, (v) => setMonitor(v)),
      h('div', { class: 'row' }, h('span', { class: 'cap' }, 'ГОЛОС'), h('div', { class: 'grow' },
        fader(st.monitorGain, monGain, (v) => { st.monitorGain = v; KRK.audio.setMonitor({ gain: v }); })), monGain),
      h('div', { class: 'row' }, h('span', { class: 'cap' }, 'ЭХО'), h('div', { class: 'grow' },
        fader(st.monitorFx, monFx, (v) => { st.monitorFx = v; KRK.audio.setMonitor({ fx: v }); })), monFx),
      st.monitorOn
        ? h('div', { class: 'warnnote' }, 'Пойте в проводных наушниках. С Bluetooth-наушниками голос будет запаздывать, а в колонках может засвистеть — тогда прослушивание выключится само.')
        : null
    );
  }

  function renderQueueTab() {
    const singerInput = h('input', {
      type: 'text', value: S.singer, placeholder: 'Имя',
      onchange: (e) => setSinger(e.target.value.trim()),
      onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    });
    const qSinger = h('input', { type: 'text', value: S.ui.qSinger, placeholder: 'Кто поёт', oninput: (e) => (S.ui.qSinger = e.target.value) });
    const qUrl = h('input', {
      type: 'text', value: S.ui.qUrl, placeholder: 'Ссылка на видео YouTube',
      oninput: (e) => (S.ui.qUrl = e.target.value),
      onkeydown: (e) => { if (e.key === 'Enter') addByUrl(); },
    });
    const list = h('div', {});
    if (!S.queue.length) list.append(h('div', { class: 'note' }, 'Очередь пуста.'));
    S.queue.forEach((it, i) => {
      list.append(
        h('div', { class: 'q' },
          h('span', { class: 'n' }, String(i + 1).padStart(2, '0')),
          h('div', { class: 'grow' }, h('div', { class: 'who' }, it.singer || 'БЕЗ ИМЕНИ'), h('div', { class: 'what', title: it.title }, it.title || it.id)),
          key('▶', () => playFromQueue(i), 'mini', { title: 'Включить сейчас' }),
          key('▲', () => moveQueue(i, -1), 'mini', { title: 'Выше', disabled: i === 0 }),
          key('✕', () => { S.queue.splice(i, 1); saveQueue(); renderPanel(); }, 'mini', { title: 'Удалить' }))
      );
    });
    ui.body.append(
      sec('歌手 · СЕЙЧАС ПОЁТ', singerInput),
      sec('予約 · ДОБАВИТЬ',
        qSinger,
        h('div', { class: 'row' }, key('＋ ЭТО ВИДЕО', addCurrent, 'grow')),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, qUrl), key('＋', addByUrl))),
      sec(`ОЧЕРЕДЬ${S.queue.length ? ' · ' + S.queue.length : ''}`,
        list,
        h('div', { class: 'row' }, key('СЛЕДУЮЩАЯ ▶', () => playFromQueue(0), 'yellow grow', { disabled: !S.queue.length })),
        sw('Включать следующую автоматически', S.settings.autoNext, (v) => { S.settings.autoNext = v; saveSettings(); }))
    );
    const mode = S.settings.scoreMode;
    const mine = S.results.filter((r) => (r.mode || 'festive') === mode && r.sung !== false);
    if (mine.length) {
      const top = [...mine].sort((a, b) => b.score - a.score || a.at - b.at).slice(0, 10);
      const songHs = hsList(mode);
      ui.body.append(
        sec(`ランキング · РЕКОРДЫ · ${mode === 'honest' ? 'ЧЕСТНЫЙ' : 'ПРАЗДНИЧНЫЙ'}`,
          songHs.length ? h('div', { class: 'note' }, `Рекорд этой песни: ${songHs[0].score} — ${songHs[0].name}`) : null,
          top.map((r, i) =>
            h('div', { class: 'q' },
              h('span', { class: 'n' }, String(i + 1).padStart(2, '0')),
              h('div', { class: 'grow' }, h('div', { class: 'who' }, (r.singer || 'БЕЗ ИМЕНИ') + ' · ' + fmtDate(r.at)), h('div', { class: 'what', title: r.title }, r.title)),
              h('div', { class: 'digits sm' }, String(r.score)))),
          h('div', { class: 'note' }, `Всего исполнений: ${S.results.length}. Хранится только в этом браузере.`),
          h('div', { class: 'row' }, key(S.ui.clearArm ? 'ТОЧНО СТЕРЕТЬ ВСЁ?' : 'СТЕРЕТЬ РЕКОРДЫ', clearRecords, S.ui.clearArm ? 'red grow' : 'grow')))
      );
    }
  }

  // Двойное нажатие: первое «взводит», второе в течение 4 с стирает
  async function clearRecords() {
    if (!S.ui.clearArm) {
      S.ui.clearArm = true;
      renderPanel();
      setTimeout(() => { if (S.ui.clearArm) { S.ui.clearArm = false; renderPanel(); } }, 4000);
      return;
    }
    S.ui.clearArm = false;
    const all = await chrome.storage.local.get(null).catch(() => ({}));
    const keys = Object.keys(all).filter((k) => k.startsWith('hs:'));
    if (keys.length) await chrome.storage.local.remove(keys).catch(() => {});
    S.results = [];
    S.hs = null;
    await store.set('results', []);
    toast('Рекорды стёрты', 1400);
    renderPanel();
  }

  // ---------- Действия ----------
  async function setOff(off) {
    S.vdata.off = off;
    saveVData();
    mountHost();
    mountButton();
    if (off) {
      hideIntro();
      hideResult();
      cancelTap();
      KRK.audio.setBypass(true);
      KRK.audio.setAnalyze(false);
      KRK.audio.closeMic();
      KRK.audio.setMonitor({ on: false });
      KRK.scoring.setLine(-1);
      toast('Barkaoke выключен на этом видео', 1500);
    } else {
      toast('Barkaoke включён', 1200);
      await applyAudio(true);
      if (S.lyricsState === 'idle') loadLyrics();
    }
    renderPanel();
  }

  async function setVocal(on) {
    S.settings.vocalOn = on;
    saveSettings();
    await applyAudio(true);
    toast(on ? `Вокал убран (${Math.round(S.settings.vocalStrength * 100)}%)` : 'Вокал возвращён', 1300);
    renderPanel();
  }

  async function setPitch(v) {
    v = clamp(Math.round(v), -PITCH_MAX, PITCH_MAX);
    S.vdata.pitch = v;
    saveVData();
    KRK.scoring.setSemitones(v);
    await applyAudio(true);
    toast(`KEY ${fmtKey(v)}`, 1000);
    renderPanel();
  }

  function setOffset(v, manual) {
    S.vdata.offset = Math.round(v * 100) / 100;
    if (manual) S.vdata.offsetManual = true;
    saveVData();
    renderPanel();
  }
  function nudge(d) {
    setOffset(offset() + d, true);
    toast('Сдвиг текста: ' + KRK.fmtOffset(offset()), 900);
  }
  function setAuto() {
    S.vdata.offsetManual = false;
    if (S.syncMode === 'subs' || S.syncMode === 'asr') {
      S.vdata.offset = 0;
      S.syncNote = syncLabel();
    } else {
      S.syncNote = 'СЛУШАЮ ГОЛОС…';
      S.syncPend = null;
      KRK.autosync.tracker.reset();
      runAutoSync(true);
    }
    saveVData();
    renderPanel();
  }
  function syncLabel() {
    if (S.syncMode === 'subs') return 'СИНХР: СУБТИТРЫ';
    if (S.syncMode === 'asr') return `СИНХР: АВТОСУБТ ${Math.round((S.syncCoverage || 0) * 100)}%`;
    return S.syncNote;
  }

  function setSinger(name) {
    S.singer = name;
    S.vdata.singer = name;
    saveVData();
    mountHost();
    renderLcd();
  }

  // Звук ролика идёт через обработчик всегда, когда Barkaoke включён:
  // по нему текст подстраивается под видео.
  async function applyAudio(fromGesture) {
    const video = S.video;
    if (!video) return;
    if (isOff()) {
      KRK.audio.setBypass(true);
      KRK.audio.setAnalyze(false);
      KRK.audio.closeMic();
      return;
    }
    if (!KRK.audio.isActive(video)) {
      const ok = await KRK.audio.attach(video);
      if (ok) S.audioState = 'on';
      else if (KRK.audio.error === 'gesture') {
        S.audioState = 'gesture';
        waitGesture();
        if (fromGesture === false && (S.settings.vocalOn || pitch())) toast('Кликните по странице, чтобы включить обработку звука', 3500);
      } else S.audioState = 'error';
    } else S.audioState = 'on';
    KRK.audio.setParams({ vocal: S.settings.vocalOn ? S.settings.vocalStrength : 0, semitones: pitch() });
    KRK.audio.setBypass(S.adShowing);
    KRK.audio.setAnalyze(true);
    await ensureMic();
  }

  let gestureWaiting = false;
  function waitGesture() {
    if (gestureWaiting) return;
    gestureWaiting = true;
    const handler = async () => {
      window.removeEventListener('pointerdown', handler, true);
      window.removeEventListener('keydown', handler, true);
      gestureWaiting = false;
      await applyAudio(true);
      renderPanel();
    };
    window.addEventListener('pointerdown', handler, true);
    window.addEventListener('keydown', handler, true);
  }

  // ---------- Анализ звука: автоподгонка и баллы ----------
  KRK.audio.on('ref', (m) => {
    KRK.scoring.onRef(m);
    const v = S.video;
    if (!v || v.paused || v.seeking || S.adShowing || isOff()) return;
    const vt = v.currentTime - (KRK.audio.now() - m.t) - 0.02;
    KRK.autosync.add(vt, m.f0 > 0 && m.conf > 0.7 && m.ratio > 0.15);
  });
  KRK.audio.on('mic', (m) => {
    S.micLevel = Math.max(m.rms, S.micLevel * 0.6);
    feedbackGuard(m);
    KRK.scoring.onMic(m);
  });

  function linesFrom(rec) {
    return rec && rec.syncedLyrics ? KRK.parseLRC(rec.syncedLyrics).lines : null;
  }

  function runAutoSync(force) {
    if (!S.lines || isOff() || S.vdata.offsetManual || S.syncMode !== 'voice') return;
    const v = S.video;
    if (!force && (!v || v.paused)) return;

    // Подбор текста под видео: если другой вариант совпадает с голосом заметно лучше
    if (!S.altChecked && KRK.autosync.seconds > 25 && S.alts.length) {
      S.altChecked = true;
      const glob = KRK.autosync.estimate(S.lines);
      if (glob) {
        let best = { corr: glob.corr, rec: null, est: null };
        for (const rec of S.alts) {
          const e = KRK.autosync.estimate(linesFrom(rec));
          if (e && e.ok && e.corr > best.corr + 0.1) best = { corr: e.corr, rec, est: e };
        }
        if (best.rec) {
          applyRecord(best.rec);
          KRK.autosync.tracker.reset();
          S.vdata.offset = best.est.offset;
          saveVData();
          toast('Подобран текст, который лучше совпадает с видео', 2200);
        }
      }
    }

    const r = KRK.autosync.tracker.step(S.lines, offset());
    if (r.offset != null) {
      S.vdata.offset = Math.round(r.offset * 100) / 100;
      saveVData();
      if (!S.syncToasted) {
        S.syncToasted = true;
        toast(`Текст подстроен под видео: ${KRK.fmtOffset(S.vdata.offset)}`, 2200);
      }
    }
    if (r.note === 'moved' || r.note === 'locked') S.syncNote = `СИНХР: ГОЛОС ${KRK.fmtOffset(offset())}`;
    else if (!/ГОЛОС \S/.test(S.syncNote)) S.syncNote = 'СЛУШАЮ ГОЛОС…';
    renderPanel();
  }
  setInterval(() => runAutoSync(false), 3000);

  // ---------- Микрофон ----------
  const needMic = () => !isOff() && (S.settings.scoreOn || S.settings.monitorOn || S.micTestUntil > performance.now());

  async function ensureMic() {
    if (!needMic() || !KRK.audio.isActive(S.video)) {
      KRK.audio.closeMic();
      KRK.audio.setMonitor({ on: false });
      if (S.micState === 'on') S.micState = 'off';
      return;
    }
    KRK.scoring.setSemitones(pitch());
    try {
      // Эхоподавление мешает слышать себя — при прослушивании выключаем его
      await KRK.audio.openMic({ deviceId: S.settings.micId, aec: !S.settings.monitorOn });
      S.micState = 'on';
      KRK.audio.setMonitor({ on: S.settings.monitorOn, gain: S.settings.monitorGain, fx: S.settings.monitorFx });
      S.mics = await KRK.audio.listMics();
    } catch (e) {
      const was = S.micState;
      S.micState = e && e.name === 'NotAllowedError' ? 'denied' : 'error';
      console.warn('[Barkaoke] микрофон:', e);
      if (was !== S.micState) toast(S.micState === 'denied' ? 'Нет доступа к микрофону' : 'Микрофон не запустился', 2800);
    }
  }

  async function setScoring(on) {
    S.settings.scoreOn = on;
    saveSettings();
    await applyAudio(true);
    if (on && S.micState === 'on') toast('Баллы включены — пойте!', 1400);
    renderPanel();
  }

  async function setMonitor(on) {
    S.settings.monitorOn = on;
    S.fbCount = 0;
    saveSettings();
    await applyAudio(true);
    if (on && S.micState === 'on') toast('Вы слышите себя. Лучше — в проводных наушниках', 2200);
    renderPanel();
  }

  async function testMic() {
    S.micTestUntil = performance.now() + 20000;
    await applyAudio(true);
    renderPanel();
  }

  // Свист обратной связи: очень громкий, ровный по высоте тон дольше ~1,2 с
  let fbF0 = 0;
  function feedbackGuard(m) {
    if (!S.settings.monitorOn) return;
    const steady = m.f0 > 0 && fbF0 > 0 && Math.abs(m.f0 / fbF0 - 1) < 0.01;
    fbF0 = m.f0;
    S.fbCount = m.rms > 0.4 && m.conf > 0.9 && steady ? S.fbCount + 1 : 0;
    if (S.fbCount > 56) {
      S.fbCount = 0;
      S.settings.monitorOn = false;
      saveSettings();
      KRK.audio.setMonitor({ on: false });
      applyAudio(true);
      toast('Похоже на свист — прослушивание выключено. Убавьте громкость или наденьте наушники', 4000);
      renderPanel();
    }
  }

  const verdict = (n) => (n >= 95 ? 'КОРОЛЬ КАРАОКЕ!' : n >= 85 ? 'ОТЛИЧНО!' : n >= 70 ? 'ХОРОШО!' : n >= 50 ? 'НЕПЛОХО' : 'ЕЩЁ РАЗОК?');

  let popTimer = 0;
  function showPop(text, good) {
    ui.pop.textContent = text;
    ui.pop.classList.toggle('good', !!good);
    const P = S.prig;
    if (P.x != null) {
      ui.pop.style.left = P.x + 'px';
      // наверху над псом места нет — показываем оценку под ним
      ui.pop.style.top = (S.settings.mascotPos === 'top' ? P.y + 4 : P.y - (ui.prig.offsetHeight || 40) * 1.2) + 'px';
    }
    ui.pop.classList.remove('hidden', 'go');
    void ui.pop.offsetWidth;
    ui.pop.classList.add('go');
    clearTimeout(popTimer);
    popTimer = setTimeout(() => ui.pop.classList.add('hidden'), 1100);
  }

  function lineVerdict(r) {
    if (r.presence < 0.15) return ['ПОЙТЕ!', false];
    if (r.score >= 0.8) return ['ОТЛИЧНО!', true];
    if (r.score >= 0.6) return ['ХОРОШО', true];
    if (r.score >= 0.35) return [r.pitchKnown && r.pitch < 0.4 ? 'МИМО НОТ' : 'НЕПЛОХО', false];
    return ['МИМО НОТ', false];
  }

  function showResult() {
    const n = KRK.scoring.total(S.settings.scoreMode);
    const st = KRK.scoring.stats();
    ui.resNum.textContent = String(n);
    ui.resVerdict.textContent = verdict(n);
    ui.barPitch.style.width = Math.round(st.pitch * 100) + '%';
    ui.barSing.style.width = Math.round(st.presence * 100) + '%';
    ui.resWho.textContent = [S.singer, S.parsed.track].filter(Boolean).join(' · ');
    const rec = recordScore(n, st);
    ui.result.classList.toggle('high', n >= 70 || rec.kind === 'new');
    ui.result.classList.toggle('rec', rec.kind === 'new');
    ui.newRec.textContent = rec.kind === 'new' ? 'НОВЫЙ РЕКОРД!' : rec.kind === 'first' ? 'ПЕРВЫЙ РЕКОРД ПЕСНИ!' : '';
    ui.newRec.classList.toggle('hidden', !rec.kind);
    renderHs(rec.rank);
    S.resultUntil = performance.now() + (rec.table ? 8000 : 5000);
    ui.result.classList.remove('hidden');
    renderPanel();
    return rec;
  }

  // ---------- Рекорды (chrome.storage.local) ----------
  // hs:<videoId> → { title, festive: [...10], honest: [...10] }, запись: { name, score, at }
  // results → история всех исполнений (последние 500)
  const HS_MAX = 10;
  const hsKey = (id) => 'hs:' + id;
  const hsName = (s) => (s || '').trim().toUpperCase().slice(0, 12) || '???';
  const hsList = (mode) => (S.hs && S.hs[mode]) || [];
  const fmtDate = (at) => { const d = new Date(at); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getFullYear()).slice(2)}`; };

  function recordScore(n, st) {
    const mode = S.settings.scoreMode;
    const title = S.parsed.track || S.rawTitle;
    const entry = { name: hsName(S.singer), score: n, at: Date.now() };
    S.results.push({ singer: S.singer, title, id: S.videoId, score: n, mode, at: entry.at, sung: st.presence >= 0.25 });
    S.results = S.results.slice(-500);
    store.set('results', S.results);
    // Если почти не пели — в таблицу рекордов не пишем
    if (!S.videoId || st.presence < 0.25) return { kind: '', rank: -1, table: false };
    const hs = S.hs || { title };
    hs.title = title;
    const list = (hs[mode] || []).slice();
    const prevBest = list.length ? list[0].score : -1;
    let rank = list.findIndex((e) => n > e.score);
    if (rank < 0) rank = list.length;
    if (rank < HS_MAX) list.splice(rank, 0, entry);
    hs[mode] = list.slice(0, HS_MAX);
    S.hs = hs;
    store.set(hsKey(S.videoId), hs);
    const kind = rank === 0 ? (prevBest < 0 ? 'first' : 'new') : '';
    return { kind, rank: rank < HS_MAX ? rank : -1, table: true };
  }

  function renderHs(mark) {
    const list = hsList(S.settings.scoreMode);
    ui.hsTable.classList.toggle('hidden', !list.length);
    ui.result.classList.toggle('withhs', !!list.length);
    ui.hsMode.textContent = S.settings.scoreMode === 'honest' ? 'ЧЕСТНЫЙ РЕЖИМ' : 'ПРАЗДНИЧНЫЙ РЕЖИМ';
    ui.hsRows.replaceChildren(...list.slice(0, 5).map((e, i) =>
      h('div', { class: 'hsr' + (i === mark ? ' me' : '') + (i === 0 ? ' top' : '') },
        h('span', { class: 'rk' }, ['1ST', '2ND', '3RD', '4TH', '5TH'][i]),
        h('span', { class: 'nm' }, e.name),
        h('span', { class: 'sc' }, String(e.score).padStart(3, '0')),
        h('span', { class: 'dt' }, fmtDate(e.at)))));
    // попал в таблицу ниже 5-го места — покажем свою строку последней
    if (mark >= 5) {
      const e = list[mark];
      ui.hsRows.append(h('div', { class: 'hsr me' },
        h('span', { class: 'rk' }, `${mark + 1}TH`), h('span', { class: 'nm' }, e.name),
        h('span', { class: 'sc' }, String(e.score).padStart(3, '0')), h('span', { class: 'dt' }, fmtDate(e.at))));
    }
  }
  function hideResult() {
    S.resultUntil = 0;
    ui.result.classList.add('hidden');
  }

  // ---------- Титул песни ----------
  function showIntro() {
    const p = S.parsed;
    ui.cardNo.textContent = pad4(S.songNo);
    ui.cardWho.textContent = S.singer ? `НА СЦЕНУ ВЫХОДИТ · ${S.singer.toUpperCase()}` : 'BARKAOKE';
    ui.cardTitle.textContent = p.track || S.rawTitle || '';
    ui.cardArtist.textContent = p.artist ? `ИСП. ${p.artist}` : '';
    ui.cardKey.textContent = pitch() ? `KEY ${fmtKey(pitch())}` : '原曲キー · ИСХОДНАЯ ТОНАЛЬНОСТЬ';
    const best = S.settings.scoreOn ? hsList(S.settings.scoreMode)[0] : null;
    ui.cardRec.textContent = best ? `HIGH SCORE  ${String(best.score).padStart(3, '0')}  ${best.name}` : '';
    ui.cardRec.classList.toggle('hidden', !best);
    S.introUntil = performance.now() + 4200;
    ui.intro.classList.remove('hidden');
  }
  function hideIntro() {
    S.introUntil = 0;
    ui.intro.classList.add('hidden');
  }

  // ---------- Тексты ----------
  function setLyrics(text) {
    const lines = KRK.parseLRC(text).lines;
    if (!lines.some((l) => l.text)) return false;
    S.lines = lines;
    S.ord = new Map();
    let o = 0;
    lines.forEach((l, i) => l.text && S.ord.set(i, o++));
    S.lyricsState = 'ok';
    slotKeys = ['', ''];
    return true;
  }

  function applyRecord(rec) {
    if (!rec || !rec.syncedLyrics) return false;
    setLyrics(rec.syncedLyrics);
    S.vdata.lrclibId = rec.id;
    saveVData();
    return true;
  }

  // ---------- Синхронизация по субтитрам ролика ----------
  const detectLang = (lines) => (/[а-яё]/i.test(lines.map((l) => l.text).join(' ')) ? 'ru' : 'en');
  const lrcStamp = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;

  function useLines(lines) {
    S.lines = lines;
    S.ord = new Map();
    let o = 0;
    lines.forEach((l, i) => l.text && S.ord.set(i, o++));
    slotKeys = ['', ''];
    S.lyricsState = 'ok';
  }

  function applyAligned(lines, mode, coverage) {
    useLines(lines);
    S.syncMode = mode;
    S.syncCoverage = coverage;
    S.vdata.offset = 0;
    S.vdata.offsetManual = false;
    saveVData();
    S.syncNote = syncLabel();
    renderPanel();
  }

  async function syncFromCaptions(token) {
    const stale = () => token !== S.loadToken;
    S.syncNote = 'ИЩУ СУБТИТРЫ…';
    renderPanel();
    let info = null;
    for (let k = 0; k < 6; k++) {
      info = await KRK.captions.tracks();
      if (stale()) return false;
      if (info && (!info.videoId || info.videoId === S.videoId)) break;
      info = null;
      await KRK.sleep(600);
    }
    if (!info || !info.list || !info.list.length) return false;
    const lang = S.lines ? detectLang(S.lines) : /[а-яё]/i.test(S.rawTitle) ? 'ru' : 'en';
    const byLang = (arr) => [...arr.filter((t) => t.lang.startsWith(lang)), ...arr.filter((t) => !t.lang.startsWith(lang))];
    const order = [
      ...byLang(info.list.filter((t) => t.kind !== 'asr')).slice(0, 2).map((t) => [t, 'subs']),
      ...byLang(info.list.filter((t) => t.kind === 'asr')).slice(0, 1).map((t) => [t, 'asr']),
    ];
    for (const [track, mode] of order) {
      const raw = await KRK.captions.fetch(track);
      if (stale()) return false;
      if (!raw) continue;
      const cues = KRK.captions.parse(raw);
      if (cues.length < 4) continue;
      if (S.lines) {
        const res = KRK.align.run(S.lines, cues.flatMap((c) => c.words), { minCoverage: mode === 'subs' ? 0.35 : 0.2 });
        if (res) {
          applyAligned(res.lines, mode, res.coverage);
          return true;
        }
      } else if (mode === 'subs' && cues.length >= 5) {
        // Текста в базе нет — берём строки прямо из субтитров
        const avg = cues.reduce((a, c) => a + c.text.split(' ').length, 0) / cues.length;
        if (avg < 2 || avg > 14) continue;
        const lines = [];
        cues.forEach((c, k) => {
          lines.push({ t: c.t, text: c.text, words: c.words.map((w, i) => ({ t: w.t, text: i < c.words.length - 1 ? w.w + ' ' : w.w })) });
          const next = cues[k + 1];
          if (c.d > 0 && (!next || next.t - (c.t + c.d) > 2)) lines.push({ t: c.t + c.d, text: '', words: null });
        });
        applyAligned(lines, 'subs', 1);
        return true;
      }
    }
    return false;
  }

  function startVoiceSync() {
    S.syncMode = 'voice';
    S.syncPend = null;
    S.syncNote = S.vdata.offsetManual ? '' : 'СЛУШАЮ ГОЛОС…';
    renderPanel();
  }

  const videoDuration = () => (S.video && !S.adShowing && isFinite(S.video.duration) ? S.video.duration : NaN);

  async function loadLyrics() {
    const token = ++S.loadToken;
    const stale = () => token !== S.loadToken;
    S.lyricsState = 'loading';
    S.alts = [];
    S.altChecked = false;
    renderPanel();
    try {
      if (S.vdata.lrclibId) {
        const rec = await KRK.lyricsApi.getById(S.vdata.lrclibId);
        if (stale()) return;
        if (applyRecord(rec)) {
          S.altChecked = true;
          afterLyrics();
          if (!(await syncFromCaptions(token)) && !stale()) startVoiceSync();
          return;
        }
      }
      for (let i = 0; i < 30 && !isFinite(videoDuration()); i++) await KRK.sleep(500);
      if (stale()) return;
      const list = await KRK.lyricsApi.find(S.parsed, videoDuration());
      if (stale()) return;
      const synced = list.filter((r) => r.syncedLyrics && KRK.nameSimilarity(S.parsed.track, r.trackName) >= 0.5);
      if (synced.length && applyRecord(synced[0])) {
        S.alts = synced.slice(1, 4);
        afterLyrics();
        if (!(await syncFromCaptions(token)) && !stale()) startVoiceSync();
        return;
      }
      // В базе текста нет — может, он есть в субтитрах ролика
      if (await syncFromCaptions(token)) {
        afterLyrics();
        return;
      }
      if (stale()) return;
      S.lyricsState = 'notfound';
    } catch (e) {
      if (stale()) return;
      S.lyricsState = 'error';
    }
    renderPanel();
  }

  function afterLyrics() {
    renderPanel();
    if (S.settings.intro && S.video && S.video.currentTime < 8 && !S.introShown) {
      S.introShown = true;
      showIntro();
    }
  }

  // ---------- Смена видео ----------
  async function onNewVideo(id) {
    S.videoId = id;
    S.lines = null;
    S.lyricsState = 'idle';
    S.tap = null;
    S.syncNote = '';
    S.syncMode = 'none';
    S.syncPend = null;
    S.hintShown = false;
    S.syncToasted = false;
    S.introShown = false;
    slotKeys = ['', ''];
    S.vdata = (await store.get(vkey(id), {})) || {};
    S.hs = (await store.get(hsKey(id), null)) || null;
    S.dispOffset = offset();
    KRK.scoring.reset();
    KRK.scoring.setSemitones(pitch());
    KRK.autosync.reset();
    hideResult();
    hideIntro();

    const now = await store.get('now', null);
    if (now && now.id === id) {
      if (now.singer) S.vdata.singer = now.singer;
      store.remove('now');
      saveVData();
    }
    S.singer = S.vdata.singer || '';

    const prevTitle = S.rawTitle;
    let info = readTitle();
    for (let i = 0; i < 12 && (!info.title || info.title === prevTitle); i++) {
      await KRK.sleep(250);
      if (S.videoId !== id) return;
      info = readTitle();
    }
    S.rawTitle = info.title;
    S.parsed = KRK.parseTitle(info.title, info.channel);
    S.songNo = ((await store.get('songNo', 0)) % 9999) + 1;
    store.set('songNo', S.songNo);
    mountHost();
    mountButton();
    renderPanel();
    applyAudio(false);
    if (!isOff()) loadLyrics();
  }

  // ---------- Очередь ----------
  async function fetchTitle(id) {
    try {
      const r = await fetch(`/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`);
      if (r.ok) return (await r.json()).title || id;
    } catch (e) {}
    return id;
  }
  function addCurrent() {
    if (!S.videoId) return;
    S.queue.push({ id: S.videoId, title: S.rawTitle, singer: S.ui.qSinger.trim() });
    saveQueue();
    toast(`В очереди: ${S.queue.length}`, 1100);
    S.ui.qSinger = '';
    renderPanel();
  }
  async function addByUrl() {
    const id = KRK.videoIdFromUrl(S.ui.qUrl.trim());
    if (!id) {
      toast('Не похоже на ссылку на видео YouTube', 1800);
      return;
    }
    S.queue.push({ id, title: '…', singer: S.ui.qSinger.trim() });
    S.ui.qUrl = '';
    S.ui.qSinger = '';
    saveQueue();
    renderPanel();
    const title = await fetchTitle(id);
    for (const q of S.queue) if (q.id === id && q.title === '…') q.title = title;
    saveQueue();
    renderPanel();
  }
  function moveQueue(i, d) {
    const j = i + d;
    if (j < 0 || j >= S.queue.length) return;
    [S.queue[i], S.queue[j]] = [S.queue[j], S.queue[i]];
    saveQueue();
    renderPanel();
  }
  async function playFromQueue(i) {
    const [item] = S.queue.splice(i, 1);
    if (!item) return;
    await saveQueue();
    await store.set('now', { id: item.id, singer: item.singer });
    if (item.id === S.videoId && S.video) {
      S.video.currentTime = 0;
      await onNewVideo(item.id);
      S.video.play();
      return;
    }
    location.href = '/watch?v=' + encodeURIComponent(item.id);
  }
  function onEnded() {
    if (S.adShowing || isOff()) return;
    let wait = 1500;
    if (S.settings.scoreOn && S.micState === 'on') {
      KRK.scoring.setLine(-1);
      if (KRK.scoring.lineCount >= 2) {
        const rec = showResult();
        wait = rec && rec.table ? 8200 : 5200;
      }
    }
    if (!S.settings.autoNext || !S.queue.length) return;
    const next = S.queue[0];
    setTimeout(() => toast(`Следующая песня${next.singer ? ': поёт ' + next.singer : ''}`, 2000), Math.max(0, wait - 1500));
    setTimeout(() => playFromQueue(0), wait);
  }

  // ---------- Подстройка тапом ----------
  function lyricTime() {
    if (!S.video) return 0;
    const lat = KRK.audio.isActive(S.video) ? KRK.audio.latency() : 0;
    return S.video.currentTime - lat - S.dispOffset;
  }
  function tapSync() {
    if (!S.lines || !S.video || isOff()) return;
    const lines = S.lines;
    if (!S.tap) {
      const lt = lyricTime();
      let idx = lines.findIndex((l) => l.text && l.t > lt - 0.3);
      if (idx < 0) idx = lines.findIndex((l) => l.text);
      if (idx < 0) return;
      S.tap = { index: idx };
      ui.tap.textContent = '';
      ui.tap.append(
        h('div', { class: 'th' }, 'ПОДСТРОЙКА · нажмите Alt+T, когда начнут петь:'),
        h('div', { class: 'tl' }, lines[idx].text),
        h('div', { class: 'th' }, 'Esc — отмена')
      );
      ui.tap.classList.remove('hidden');
    } else {
      const line = lines[S.tap.index];
      const lat = KRK.audio.isActive(S.video) ? KRK.audio.latency() : 0;
      setOffset(S.video.currentTime - lat - line.t - 0.12, true);
      S.tap = null;
      ui.tap.classList.add('hidden');
      toast('Сдвиг текста: ' + KRK.fmtOffset(offset()), 1400);
    }
    renderPanel();
  }
  function cancelTap() {
    if (!S.tap) return false;
    S.tap = null;
    ui.tap.classList.add('hidden');
    renderPanel();
    return true;
  }

  // ---------- Горячие клавиши ----------
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.code === 'Escape' && cancelTap()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey || !S.videoId || isOff()) return;
      let done = true;
      switch (e.code) {
        case 'KeyV': setVocal(!S.settings.vocalOn); break;
        case 'KeyL':
          S.settings.lyricsOn = !S.settings.lyricsOn;
          saveSettings();
          toast(S.settings.lyricsOn ? 'Текст включён' : 'Текст скрыт', 900);
          renderPanel();
          break;
        case 'KeyT': tapSync(); break;
        case 'BracketLeft': nudge(-0.1); break;
        case 'BracketRight': nudge(0.1); break;
        case 'ArrowUp': setPitch(pitch() + 1); break;
        case 'ArrowDown': setPitch(pitch() - 1); break;
        default: done = false;
      }
      if (done) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'toggle-panel') togglePanel();
  });

  // ---------- Строки текста ----------
  // Две строки «лесенкой», как в японских автоматах: верхняя слева, нижняя справа.
  // Спетая строка сменяется следующей через одну, вторая остаётся на месте.
  let slotKeys = ['', ''];

  function buildLine(el, lines, i) {
    const line = lines[i];
    el.textContent = '';
    el._spans = [];
    if (!line || !line.text) {
      el.append('\u00a0');
      return;
    }
    // Время каждого слова и его слогов (timing.js)
    const lay = KRK.layoutLine(lines, i);
    const ol = h('span', { class: 'ol', 'aria-hidden': 'true' });
    const fl = h('span', { class: 'fl' });
    lay.words.forEach((w, k) => {
      if (k) {
        ol.append(' ');
        fl.append(' ');
      }
      ol.append(h('span', {}, w.text));
      const sp = h('span', { class: 'w' }, w.text);
      sp._w = w;
      sp._t0 = w.t0;
      sp._t1 = w.t1;
      sp._text = w.text;
      fl.append(sp);
      el._spans.push(sp);
    });
    el.append(ol, fl);
  }

  function setP(span, p) {
    const v = Math.round(p * 1000) / 10;
    if (span._p !== v) {
      span._p = v;
      span.style.setProperty('--p', v + '%');
    }
  }
  const paintLine = (el, lt) => { for (const sp of el._spans || []) setP(sp, KRK.wordProgress(sp._w, lt)); };
  const clearLine = (el) => { for (const sp of el._spans || []) setP(sp, 0); };

  // ---------- Бигль ----------
  // Кадры: 0 закрыт, 1 приоткрыт, 2 «е/и», 3 «о/у», 4 «а», 5 долгая нота, 6 моргание
  const VOWEL = /[аяоуёюеиэыaeiouyäöü]/i;
  function viseme(w, lt) {
    const s = w.syl.find((x) => lt >= x.t0 && lt < x.t1) || w.syl[w.syl.length - 1];
    const chars = [...w.text].slice(s.c0, s.c1);
    const vi = chars.findIndex((c) => VOWEL.test(c));
    if (vi < 0) return 1;
    const within = (lt - s.t0) / Math.max(0.01, s.t1 - s.t0);
    if (vi > 0 && within < 0.2) return 1; // согласная перед гласной
    if (s.t1 - s.t0 > 0.8 && lt - s.t0 > 0.3) return 5; // тянет ноту — зажмуривается
    const v = chars[vi].toLowerCase();
    if (/[аяaä]/.test(v)) return 4;
    if (/[оуёюouö]/.test(v)) return 3;
    return 2;
  }
  function setFrame(el, n) {
    if (el._f !== n) {
      el._f = n;
      el.style.backgroundPosition = `${(Math.min(n, FRAMES - 1) * 100) / Math.max(1, FRAMES - 1)}% 0`;
    }
  }
  const blinkFrame = (now) => (now % 3700 < 140 ? 6 : 0);
  // Сон: кадры 7 и 8 по очереди (если в спрайте их нет — просто закрытые глаза)
  const sleepFrame = (now) => (FRAMES > 8 ? SLEEP[Math.floor(now / 550) % 2] : 6);

  function placePrig(x, y, sx, sy, f, snap) {
    const P = S.prig;
    if (P.x == null || snap) { P.x = x; P.y = y; }
    else { P.x += (x - P.x) * 0.35; P.y += (y - P.y) * 0.35; }
    ui.prig.style.transform = `translate(${P.x}px, ${P.y}px) translate(-50%, -100%) scale(${sx}, ${sy})`;
    setFrame(ui.prig, f);
  }

  function updatePrig(el, lt, lines, curIdx, upcoming, countdown, now) {
    const mode = S.settings.mascotPos || 'words';
    const show = mode !== 'off' && (curIdx >= 0 || upcoming >= 0);
    ui.prig.classList.toggle('hidden', !show);
    if (!show) { S.prig.x = null; return; }
    if (mode === 'top') return sitOnTop(el, lt, lines, curIdx, upcoming, countdown, now);
    const spans = el._spans || [];
    if (!spans.length) return;
    const hr = host.getBoundingClientRect();
    const size = ui.prig.offsetWidth || 40;
    const pos = (sp, side) => {
      const r = sp.getBoundingClientRect();
      const x = side === 'left' ? r.left - size * 0.55 : r.left + r.width / 2;
      return [x - hr.left, r.top - hr.top + r.height * 0.12];
    };
    if (curIdx < 0) {
      let [x, y] = pos(spans[0], 'left');
      y += size * 0.55;
      let sx = 1, sy = 1, f = blinkFrame(now);
      if (countdown) {
        const ph = 1 - ((lines[upcoming].t - lt) % 1);
        y -= Math.sin(Math.PI * ph) * size * 0.8;
        if (ph < 0.12 || ph > 0.9) { sx = 1.15; sy = 0.85; }
        f = 1;
      } else if (lines[upcoming].t - lt > 6 || (S.video && S.video.paused)) f = sleepFrame(now);
      placePrig(x, y, sx, sy, f);
      return;
    }
    let k = -1;
    for (let j = 0; j < spans.length; j++) if (spans[j]._t0 <= lt) k = j;
    const cur = spans[Math.max(0, k)];
    const next = spans[k + 1];
    let [x, y] = pos(cur);
    let sx = 1, sy = 1, f = 0, snap = false;
    if (S.video && S.video.paused) f = sleepFrame(now);
    else if (k < 0) f = blinkFrame(now);
    else if (lt < cur._t1) f = viseme(cur._w, lt);
    const paused = !!(S.video && S.video.paused);
    if (k >= 0 && next && !paused) {
      const gap = next._t0 - cur._t0;
      const hop = clamp(gap * 0.5, 0.08, 0.3);
      const start = next._t0 - hop;
      if (lt >= start) {
        const t = clamp((lt - start) / hop, 0, 1);
        const [nx, ny] = pos(next);
        x += (nx - x) * t;
        y += (ny - y) * t;
        y -= Math.sin(Math.PI * t) * size * 0.9 * clamp(gap / 0.35, 0.3, 1);
        sx = 0.92; sy = 1.1;
        snap = true;
      }
    }
    if (k >= 0 && lt - cur._t0 < 0.08 && !paused) { sx = 1.18; sy = 0.82; }
    placePrig(x, y, sx, sy, f, snap);
  }

  // Бигль без прыжков: сидит наверху по центру экрана, на одной высоте с табло
  // (баллы, KEY); рот, моргание и сон — те же, что и в режиме «по словам».
  function sitOnTop(el, lt, lines, curIdx, upcoming, countdown, now) {
    const hr = host.getBoundingClientRect();
    const tr = ui.tr.getBoundingClientRect();
    const size = ui.prig.offsetWidth || 40;
    const x = hr.width / 2;
    const midY = tr.height ? tr.top - hr.top + tr.height / 2 : hr.height * 0.06;
    const y = Math.max(size + 2, midY + size / 2);
    const paused = !!(S.video && S.video.paused);
    let f = blinkFrame(now);
    if (paused) f = sleepFrame(now);
    else if (curIdx < 0) {
      if (countdown) f = 1;
      else if (lines[upcoming].t - lt > 6) f = sleepFrame(now);
    } else {
      const spans = (el && el._spans) || [];
      let k = -1;
      for (let j = 0; j < spans.length; j++) if (spans[j]._t0 <= lt) k = j;
      if (k >= 0 && lt < spans[k]._t1) f = viseme(spans[k]._w, lt);
    }
    placePrig(x, y, 1, 1, f, true);
  }

  // ---------- Кадр ----------
  let lcdTick = 0;
  function frame() {
    requestAnimationFrame(frame);
    const now = performance.now();
    const off = isOff();
    const on = !!S.videoId && !off && !S.adShowing;
    if (S.player) {
      // классы для content/page.css: прячем концевые карточки и стену рекомендаций YouTube
      const lyr = on && S.lyricsState === 'ok';
      if (S.player.classList.contains('krk-on') !== lyr) S.player.classList.toggle('krk-on', lyr);
      const res = !!S.resultUntil;
      if (S.player.classList.contains('krk-res') !== res) S.player.classList.toggle('krk-res', res);
    }

    if (now - lcdTick > 300) { lcdTick = now; renderLcd(); }
    // Сдвиг текста меняется плавно, без рывков
    const dt = Math.min(0.1, (now - (frame.last || now)) / 1000);
    frame.last = now;
    const dOff = offset() - S.dispOffset;
    S.dispOffset = Math.abs(dOff) < 0.005 ? offset() : S.dispOffset + dOff * Math.min(1, dt * 5);

    // Табло
    const boardOn = on && S.lyricsState === 'ok';
    ui.tl.classList.toggle('hidden', !boardOn);
    ui.tr.classList.toggle('hidden', !boardOn);
    if (boardOn) {
      const no = pad4(S.songNo);
      if (ui.noVal.textContent !== no) ui.noVal.textContent = no;
      const pv = pitch();
      if (ui.keyVal._v !== pv) {
        ui.keyVal._v = pv;
        ui.keyVal.textContent = fmtKey(pv);
        ui.keyCells.forEach((c, i) => c.classList.toggle('on', i - 6 === pv));
      }
      const scoring = S.settings.scoreOn && S.micState === 'on';
      ui.boxScore.classList.toggle('hidden', !scoring);
      if (scoring) {
        const sc = String(KRK.scoring.total(S.settings.scoreMode)).padStart(3, '0');
        if (ui.scoreVal.textContent !== sc) ui.scoreVal.textContent = sc;
      }
    }
    // Микрофон: табло и VU-метр на пульте
    const micOn = KRK.audio.micOn;
    const db = micOn ? 20 * Math.log10(Math.max(S.micLevel, 1e-5)) : -100;
    const lvl = clamp((db + 60) / 54, 0, 1);
    ui.boxMic.classList.toggle('hidden', !micOn);
    const b5 = Math.round(lvl * 5);
    ui.micBars.forEach((b, i) => { b.classList.toggle('on', i < b5); b.classList.toggle('hot', i >= 4); });
    if (S.panelOpen) {
      const v16 = Math.round(lvl * 16);
      ui.vuCells.forEach((c, i) => c.classList.toggle('on', i < v16));
    }
    S.micLevel *= 0.92;
    if (S.micTestUntil && now > S.micTestUntil) {
      S.micTestUntil = 0;
      applyAudio(true).then(renderPanel);
    }
    ui.badge.classList.toggle('hidden', !S.singer);
    if (ui.badgeName.textContent !== S.singer) ui.badgeName.textContent = S.singer;

    if (S.resultUntil) {
      if (now > S.resultUntil) hideResult();
      else setFrame(ui.resSprite, ui.result.classList.contains('high') ? [4, 2, 4, 3][Math.floor(now / 160) % 4] : [0, 0, 0, 6][Math.floor(now / 300) % 4]);
    }
    if (S.introUntil) {
      if (now > S.introUntil || S.adShowing) hideIntro();
      else setFrame(ui.cardSprite, [1, 4, 2, 3, 1, 4, 5, 5][Math.floor(now / 170) % 8]);
    }

    const v = S.video;
    const remain = v && isFinite(v.duration) ? v.duration - v.currentTime : Infinity;
    const showNext = !!(on && S.queue.length && remain < 20 && v && v.duration > 40);
    ui.nextup.classList.toggle('hidden', !showNext);
    if (showNext) {
      const n = S.queue[0];
      const txt = `${n.singer}|${n.title}`;
      if (ui.nextup._k !== txt) {
        ui.nextup._k = txt;
        ui.nextup.textContent = '';
        ui.nextup.append(h('span', { class: 'l' }, '次 · ДАЛЕЕ'), h('b', {}, (n.singer || '—').toUpperCase()), (n.title || '').slice(0, 40));
      }
    }

    const visible = !!(on && S.settings.lyricsOn && S.lines && v);
    ui.lyrics.classList.toggle('hidden', !visible);
    ui.shade.classList.toggle('on', visible && S.settings.shade);
    if (!visible) {
      ui.prig.classList.add('hidden');
      if (S.settings.scoreOn) KRK.scoring.setLine(-1);
      return;
    }

    const lines = S.lines;
    const lt = lyricTime();
    const i = KRK.lineIndexAt(lines, lt);
    let curIdx = i >= 0 && lines[i].text ? i : -1;
    let upcoming = -1;
    for (let k = i + 1; k < lines.length; k++) if (lines[k].text) { upcoming = k; break; }
    if (curIdx >= 0 && upcoming >= 0) {
      const lineEnd = lines[curIdx].t + KRK.lineDuration(lines, curIdx);
      if (lines[upcoming].t - lineEnd > 6 && lt - lineEnd > 2) curIdx = -1;
    }
    const showIdx = curIdx >= 0 ? curIdx : upcoming;

    // Раскладка по двум позициям
    const slots = [ui.slotA, ui.slotB];
    let active = ui.slotA;
    if (showIdx >= 0) {
      const ord = S.ord.get(showIdx);
      let nextIdx = -1;
      for (let k = showIdx + 1; k < lines.length; k++) if (lines[k].text) { nextIdx = k; break; }
      const want = [];
      want[ord % 2] = showIdx;
      want[(ord + 1) % 2] = nextIdx;
      for (let s = 0; s < 2; s++) {
        const key = String(want[s]);
        if (slotKeys[s] !== key) {
          slotKeys[s] = key;
          buildLine(slots[s], lines, want[s]);
          slots[s].classList.remove('enter');
          void slots[s].offsetWidth;
          slots[s].classList.add('enter');
        }
      }
      active = slots[ord % 2];
      const other = slots[(ord + 1) % 2];
      active.classList.add('act');
      other.classList.remove('act');
      if (curIdx >= 0) paintLine(active, lt);
      else clearLine(active);
      clearLine(other);
    }

    // Отсчёт перед вступлением после паузы
    let countdown = 0;
    if (curIdx < 0 && upcoming >= 0) {
      const wait = lines[upcoming].t - lt;
      const prevEnd = i >= 0 && lines[i].text ? lines[i].t + KRK.lineDuration(lines, i) : i >= 0 ? lines[i].t : -Infinity;
      if (wait > 0 && wait <= 3 && lines[upcoming].t - prevEnd >= 3.5) countdown = Math.ceil(wait);
    }
    updatePrig(active, lt, lines, curIdx, upcoming, countdown, now);

    // Без субтитров: один раз подсказываем точную привязку перед первой строкой
    if (S.syncMode === 'voice' && !S.hintShown && !S.vdata.offsetManual && !/ГОЛОС \S/.test(S.syncNote) && !v.paused) {
      const first = lines.find((l) => l.text);
      if (first && first.t - lt < 4 && first.t - lt > 0) {
        S.hintShown = true;
        toast('Для точной привязки нажмите Alt+T, когда начнут петь первую строку', 4500);
      }
    }

    if (S.settings.scoreOn && S.micState === 'on') {
      let singIdx = -1;
      if (i >= 0 && lines[i].text && lt <= lines[i].t + KRK.lineDuration(lines, i) + 0.4) singIdx = i;
      const done = KRK.scoring.setLine(v.paused ? -1 : singIdx);
      if (done) {
        const [txt, good] = lineVerdict(done);
        showPop(txt, good);
      }
    }
  }

  // ---------- Основной цикл ----------
  function attachVideo(v) {
    if (S.video === v) return;
    if (S.video) S.video.removeEventListener('ended', onEnded);
    S.video = v;
    if (v) v.addEventListener('ended', onEnded);
  }

  function tick() {
    const id = location.pathname === '/watch' ? new URL(location.href).searchParams.get('v') : null;
    if (!id) {
      if (S.videoId) {
        S.videoId = null;
        S.lines = null;
        S.loadToken++;
        renderPanel();
      }
      return;
    }
    mountHost();
    mountButton();
    attachVideo(findVideo(S.player));
    const ad = !!(S.player && S.player.classList.contains('ad-showing'));
    if (ad !== S.adShowing) {
      S.adShowing = ad;
      KRK.audio.setBypass(ad || isOff());
    }
    if (id !== S.videoId) onNewVideo(id);
  }

  async function init() {
    const saved = await store.get('settings', {});
    S.settings = { ...DEFAULTS, ...saved };
    // со старых версий: выключенный «бигль прыгает по словам» = скрыт
    if (!saved.mascotPos && saved.mascot === false) S.settings.mascotPos = 'off';
    // 0.7.5: баллы теперь включены по умолчанию — один раз включаем и тем,
    // у кого сохранились старые настройки; дальше выбор пользователя уважается
    if ((saved.cfgVer || 1) < 2) { S.settings.scoreOn = true; S.settings.cfgVer = 2; saveSettings(); }
    S.queue = (await store.get('queue', [])) || [];
    S.results = (await store.get('results', [])) || [];
    tick();
    setInterval(tick, 400);
    window.addEventListener('yt-navigate-finish', () => setTimeout(tick, 50));
    requestAnimationFrame(frame);
    chrome.storage.onChanged.addListener((ch) => {
      if (ch.queue && JSON.stringify(ch.queue.newValue || []) !== JSON.stringify(S.queue)) {
        S.queue = ch.queue.newValue || [];
        renderPanel();
      }
    });
  }

  init();
})();
