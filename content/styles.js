'use strict';
var KRK = globalThis.KRK || (globalThis.KRK = {});

// Стиль японских караоке-автоматов 80–90-х: телоп-строки «лесенкой» с толстой
// обводкой, табло с номером песни и шкалой KEY, титульная карточка, пульт с ЖК-экраном.
KRK.CSS = `
:host {
  all: initial;
  position: absolute; inset: 0; z-index: 61;
  pointer-events: none;
  container-type: size;
  font-family: "Arial Black", "Segoe UI Black", "Helvetica Neue", Arial, sans-serif;
  --navy: #0a1a4f;
  --navy2: #13307f;
  --ink: #071033;
  --cyan: #29c5f6;
  --magenta: #ff3f9a;
  --yellow: #ffe14d;
  --fill: #4fd8ff;
  --scale: 1;
  --sheet: none;
}
* { box-sizing: border-box; }
.hidden { opacity: 0 !important; pointer-events: none !important; visibility: hidden; }
:host(.off) .stage { display: none; }
.stage { position: absolute; inset: 0; }

/* ---------- Строки текста ---------- */
.shade {
  position: absolute; left: 0; right: 0; bottom: 0; height: 46%;
  background: linear-gradient(to top, rgba(5,10,40,.7), rgba(5,10,40,.25) 60%, transparent);
  opacity: 0; transition: opacity .35s;
}
.shade.on { opacity: 1; }
.lyrics {
  position: absolute; left: 5%; right: 5%; bottom: 13%; z-index: 1; isolation: isolate;
  display: flex; flex-direction: column; gap: 1.6cqh;
  transition: opacity .25s;
}
:host(.po) .lyrics { right: calc(min(340px, 94%) + 2%); }
.line {
  display: grid; max-width: 92%;
  font-weight: 900; line-height: 1.16; letter-spacing: .02em;
  font-size: calc(6.2cqh * var(--scale));
  min-height: 1.16em; overflow-wrap: anywhere;
}
.line.a { align-self: flex-start; text-align: left; }
.line.b { align-self: flex-end; text-align: right; }
.line > .ol, .line > .fl { grid-area: 1 / 1; position: relative; }
.line > .ol { z-index: 0; }
.line > .fl { z-index: 1; }
/* Толстая тёмно-синяя обводка + тонкая белая кромка снаружи */
.line > .ol {
  color: var(--ink); -webkit-text-stroke: .26em var(--ink);
  filter: drop-shadow(0 .14em 0 rgba(0,0,0,.45));
}
:host(.glow) .line > .ol { filter: drop-shadow(0 0 .12em #fff) drop-shadow(0 .14em 0 rgba(0,0,0,.45)); }
.line.enter { animation: krk-in .2s ease-out; }
@keyframes krk-in { from { opacity: 0; transform: translateY(.5cqh); } to { opacity: 1; transform: none; } }
.w {
  --p: 0%;
  color: transparent; -webkit-background-clip: text; background-clip: text;
  background-image: linear-gradient(90deg, var(--fill) 0, var(--fill) var(--p), #fff var(--p), #fff 100%);
}
.line:not(.act) .w, :host(.nohl) .w { background-image: none; color: #fff; }

/* ---------- Бигль ---------- */
.sprite {
  background-image: var(--sheet); background-size: calc(var(--frames, 9) * 100%) 100%; background-repeat: no-repeat;
  background-position: 0 0; image-rendering: pixelated;
}
.prig {
  position: absolute; left: 0; top: 0; z-index: 3;
  width: calc(8.5cqh * var(--scale)); height: calc(8.5cqh * var(--scale));
  transform-origin: 50% 100%; will-change: transform;
  filter: drop-shadow(0 .4cqh .3cqh rgba(0,0,0,.5));
}
:host(.glow) .prig { filter: drop-shadow(0 0 .25cqh #fff) drop-shadow(0 .4cqh .3cqh rgba(0,0,0,.5)); }
.pop {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, 0); z-index: 4;
  font-size: calc(3.4cqh * var(--scale)); color: #fff; white-space: nowrap; pointer-events: none;
  -webkit-text-stroke: .18em var(--ink); paint-order: stroke fill;
}
.pop.good { color: var(--yellow); }
.pop.go { animation: krk-pop 1.1s ease-out forwards; }
@keyframes krk-pop { 0% { opacity: 0; transform: translate(-50%, .8cqh) scale(.7); } 15% { opacity: 1; transform: translate(-50%, 0) scale(1.12); } 70% { opacity: 1; transform: translate(-50%, -2.2cqh) scale(1); } 100% { opacity: 0; transform: translate(-50%, -3.5cqh); } }

/* ---------- Табло ---------- */
.tl, .tr { position: absolute; top: 3.2%; display: flex; align-items: stretch; gap: 1cqh; transition: opacity .3s; }
.tl { left: 2.5%; }
.tr { right: 2.5%; }
.box {
  display: flex; align-items: center; gap: .9cqh;
  padding: .5cqh 1.2cqh; border-radius: .7cqh;
  background: linear-gradient(180deg, var(--navy2), var(--navy));
  border: .3cqh solid #fff; box-shadow: 0 .4cqh 0 rgba(0,0,0,.35);
  font-size: calc(2.5cqh * var(--scale)); color: #fff;
}
.box .l { font-size: .72em; color: var(--yellow); letter-spacing: .08em; font-family: "Hiragino Kaku Gothic Pro", "Meiryo", "Yu Gothic", "Arial Black", sans-serif; font-weight: 700; }
.box .v { font-family: "Courier New", ui-monospace, monospace; font-weight: 700; letter-spacing: .12em; }
.box.score .v { color: var(--yellow); }
.meter { display: inline-flex; gap: .25cqh; align-items: center; }
.meter i { width: .75cqh; height: 1.6cqh; background: rgba(255,255,255,.22); border-radius: .15cqh; }
.meter i.c0 { height: 2.2cqh; background: rgba(255,255,255,.5); }
.meter i.on { background: var(--magenta); box-shadow: 0 0 .6cqh var(--magenta); height: 2.2cqh; }
.badge {
  display: flex; align-items: center; gap: .8cqh;
  padding: .5cqh 1.4cqh; border-radius: 999px;
  background: var(--fill); color: var(--ink); border: .3cqh solid #fff;
  font-size: calc(2.5cqh * var(--scale)); box-shadow: 0 .4cqh 0 rgba(0,0,0,.35);
  text-transform: uppercase; letter-spacing: .04em;
}
.badge .note { font-family: Arial, sans-serif; }
.nextup {
  position: absolute; right: 2.5%; top: 12%;
  display: flex; align-items: center; gap: 1cqh;
  padding: .7cqh 1.5cqh; border-radius: .7cqh;
  background: rgba(7,16,51,.88); border: .3cqh solid var(--magenta); color: #fff;
  font-size: calc(2.2cqh * var(--scale)); font-family: Arial, sans-serif; font-weight: 700;
}
.nextup .l { color: var(--magenta); font-family: "Meiryo", "Arial Black", sans-serif; }
.nextup b { color: var(--yellow); font-family: "Arial Black", Arial, sans-serif; }
:host(.po) .tr, :host(.po) .nextup { right: calc(min(340px, 94%) + 2.5%); }

.micbox .bars5 { display: inline-flex; gap: .3cqh; align-items: flex-end; height: 2.2cqh; }
.micbox .bars5 i { width: .7cqh; background: rgba(255,255,255,.22); border-radius: .1cqh; }
.micbox .bars5 i:nth-child(1) { height: 30%; } .micbox .bars5 i:nth-child(2) { height: 48%; }
.micbox .bars5 i:nth-child(3) { height: 66%; } .micbox .bars5 i:nth-child(4) { height: 83%; }
.micbox .bars5 i:nth-child(5) { height: 100%; }
.micbox .bars5 i.on { background: #6dff7a; box-shadow: 0 0 .5cqh #6dff7a; }
.micbox .bars5 i.on.hot { background: var(--magenta); box-shadow: 0 0 .5cqh var(--magenta); }

/* ---------- Титульная карточка и результат ---------- */
.card {
  position: absolute; inset: 0; z-index: 5; overflow: hidden;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.2cqh;
  background:
    repeating-linear-gradient(0deg, rgba(255,255,255,.035) 0 .4cqh, transparent .4cqh .9cqh),
    radial-gradient(ellipse at 50% 35%, #1d47b8 0%, #0d2470 45%, #050d33 100%);
  pointer-events: auto; cursor: pointer; text-align: center; color: #fff;
  transition: opacity .4s;
}
.card .stripes {
  position: absolute; left: 0; right: 0; bottom: 9%; height: 4.5cqh;
  background: linear-gradient(180deg, #e63946 0 20%, #f4a261 20% 40%, #ffd60a 40% 60%, #2ec4b6 60% 80%, #3a86ff 80% 100%);
  opacity: .85;
}
.card .cardno { position: absolute; top: 5%; left: 4%; font-size: 3cqh; }
.card .big { width: 20cqh; height: 20cqh; animation: krk-bob .34s ease-in-out infinite alternate; filter: drop-shadow(0 .6cqh 0 rgba(0,0,0,.35)); }
.card .big.withmic { position: relative; margin-bottom: 9cqh; } /* место под ручку микрофона */
.card .big .mic {
  /* картинка 16×16 в сетке кадра; сдвиг на 7 пикселей вниз — головка сразу под пастью (рот в строках 10–12), рот не закрыт */
  position: absolute; left: 0; right: 0; top: calc(100% * 7 / 16); height: 100%; pointer-events: none;
  background-size: 100% 100%; background-repeat: no-repeat; image-rendering: pixelated;
}
:host(.glow) .card .big { filter: drop-shadow(0 0 .4cqh #fff) drop-shadow(0 .6cqh 0 rgba(0,0,0,.35)); }
@keyframes krk-bob { from { transform: translateY(0) scale(1.06, .94); } to { transform: translateY(-2cqh) scale(.97, 1.04); } }
.card .who {
  font-size: 2.6cqh; color: var(--ink); background: var(--yellow);
  padding: .4cqh 1.6cqh; border-radius: .5cqh; letter-spacing: .12em;
}
.card .title {
  font-size: 9cqh; line-height: 1.05; max-width: 90%;
  -webkit-text-stroke: .16em var(--ink); paint-order: stroke fill;
  filter: drop-shadow(0 .5cqh 0 rgba(0,0,0,.4));
}
.card .artist { font-size: 3.2cqh; color: #cfe0ff; font-family: Arial, sans-serif; font-weight: 700; }
.card .ckey { font-size: 2.4cqh; color: var(--cyan); font-family: "Meiryo", Arial, sans-serif; font-weight: 700; letter-spacing: .08em; }
.result .rlabel { font-size: 2.8cqh; color: var(--yellow); letter-spacing: .2em; font-family: "Meiryo", "Arial Black", sans-serif; }
.result .rrow { display: flex; align-items: center; gap: 3cqh; }
.result .rnum { display: flex; align-items: baseline; gap: 1cqh; }
.result .num {
  font-family: "Courier New", ui-monospace, monospace; font-weight: 700; font-size: 20cqh; line-height: 1;
  color: var(--yellow); text-shadow: 0 0 2cqh rgba(255,225,77,.55), .5cqh .5cqh 0 var(--ink);
}
.result .pts { font-size: 6cqh; color: #fff; font-family: "Meiryo", "Arial Black", sans-serif; }
.result .verdict { font-size: 6cqh; -webkit-text-stroke: .14em var(--ink); paint-order: stroke fill; color: #fff; }
.result.high .verdict { color: var(--magenta); }
.result .bars { display: grid; gap: 1cqh; width: min(70%, 70cqh); }
.result .bar { display: grid; grid-template-columns: 18cqh 1fr; align-items: center; gap: 1.5cqh; font-size: 2.4cqh; font-family: "Meiryo", Arial, sans-serif; font-weight: 700; text-align: right; }
.result .bar b { display: block; height: 2.4cqh; background: rgba(255,255,255,.15); border: .25cqh solid #fff; border-radius: .4cqh; overflow: hidden; }
.result .bar i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, var(--cyan), var(--magenta)); transition: width 1s ease-out; }
/* ---------- Рекорды в аркадном духе ---------- */
.result .rbody { display: flex; align-items: center; justify-content: center; gap: 6cqh; width: 100%; }
.result .rmain { display: flex; flex-direction: column; align-items: center; gap: 1.2cqh; }
.result.withhs .num { font-size: 16cqh; }
.result.withhs .rmain .big { width: 16cqh; height: 16cqh; }
.result.withhs .bars { width: 52cqh; }
.card .crec {
  font-family: "Courier New", ui-monospace, monospace; font-weight: 700; font-size: 2.8cqh; letter-spacing: .14em;
  color: var(--yellow); white-space: pre; text-shadow: .3cqh .3cqh 0 var(--ink);
  animation: krk-blink 1s steps(1) infinite;
}
.hs {
  min-width: 46cqh; padding: 1.6cqh 2.4cqh 2cqh;
  background: rgba(0,0,0,.55); border: .35cqh solid #fff; border-radius: .8cqh;
  box-shadow: 0 0 0 .35cqh var(--ink), 0 .8cqh 0 rgba(0,0,0,.4);
  font-family: "Courier New", ui-monospace, monospace; font-weight: 700;
}
.hs .hstitle { font-size: 4.2cqh; letter-spacing: .3em; color: var(--yellow); text-shadow: .35cqh .35cqh 0 #c62a3b; animation: krk-hue 1.6s linear infinite; }
.hs .hsmode { font-size: 1.8cqh; letter-spacing: .25em; color: #9fb4ff; margin: .4cqh 0 1.2cqh; }
.hs .hsrows { display: grid; gap: .5cqh; }
.hs .hsr { display: grid; grid-template-columns: 7cqh 1fr 7cqh 11cqh; gap: 1.4cqh; align-items: baseline; text-align: left; font-size: 3.1cqh; color: var(--cyan); letter-spacing: .08em; }
.hs .hsr .nm { overflow: hidden; white-space: nowrap; text-overflow: clip; }
.hs .hsr .sc { text-align: right; }
.hs .hsr .dt { font-size: .62em; color: #9fb4ff; text-align: right; }
.hs .hsr:nth-child(1) { color: #ffd60a; }
.hs .hsr:nth-child(2) { color: #e6ecff; }
.hs .hsr:nth-child(3) { color: #f4a261; }
.hs .hsr.me { animation: krk-blink .5s steps(1) infinite; }
.hs .hsr.me .nm::after { content: " ◀"; color: var(--magenta); }
.result .newrec {
  position: absolute; top: 6%; left: 0; right: 0; z-index: 1;
  font-family: "Arial Black", Arial, sans-serif; font-weight: 900; font-size: 7.5cqh; letter-spacing: .06em;
  color: #ffd60a; -webkit-text-stroke: .1em var(--ink); paint-order: stroke fill;
  animation: krk-rec .9s ease-in-out infinite alternate, krk-hue 1.2s linear infinite;
}
.result:not(.rec) .newrec { font-size: 5cqh; animation: krk-hue 2s linear infinite; }
@keyframes krk-blink { 50% { opacity: .15; } }
@keyframes krk-rec { from { transform: scale(.94) rotate(-1.5deg); } to { transform: scale(1.06) rotate(1.5deg); } }
@keyframes krk-hue { to { filter: hue-rotate(360deg); } }

/* ---------- Подстройка и уведомления ---------- */
.tapbox {
  position: absolute; left: 50%; top: 22%; transform: translateX(-50%);
  width: min(80%, 900px); padding: 2cqh 3cqh; border-radius: 1cqh; text-align: center;
  background: rgba(7,16,51,.92); border: .35cqh solid var(--yellow); color: #fff;
}
:host(.po) .tapbox { left: calc((100% - min(340px, 94%)) / 2); width: min(calc(96% - min(340px, 94%)), 900px); }
.tapbox .tl { font-size: 4.2cqh; color: var(--yellow); margin: 1cqh 0; }
.tapbox .th { font-size: 2.1cqh; font-family: Arial, sans-serif; font-weight: 700; opacity: .85; }
.toast {
  position: absolute; left: 50%; top: 5%; transform: translateX(-50%); max-width: 80%;
  padding: 9px 16px; border-radius: 6px; border: 2px solid #fff;
  background: linear-gradient(180deg, var(--navy2), var(--navy)); color: #fff;
  font: 700 14px/1.35 Arial, sans-serif; text-align: center; box-shadow: 0 4px 0 rgba(0,0,0,.35);
  transition: opacity .3s; pointer-events: none; z-index: 3;
}

/* ---------- Пульт ---------- */
.panel {
  position: absolute; top: 0; right: 0; bottom: 0; width: min(340px, 94%);
  display: flex; flex-direction: column; z-index: 4;
  background: linear-gradient(180deg, #3b3e47 0%, #2a2c33 18%, #202227 100%);
  border-left: 1px solid #5c606b; border-radius: 16px 0 0 16px;
  box-shadow: -12px 0 30px rgba(0,0,0,.5), inset 1px 0 0 rgba(255,255,255,.08);
  color: #e9eaee; font: 12px/1.35 Arial, "Segoe UI", sans-serif;
  transform: translateX(105%); transition: transform .22s ease; pointer-events: auto;
}
.panel.open { transform: none; }
.ph { display: flex; align-items: center; gap: 8px; padding: 12px 12px 8px 14px; }
.ico { width: 32px; height: 32px; flex: none; }
.logo { flex: 1; min-width: 0; }
.logo .name {
  font: italic 900 21px/1 "Arial Black", "Segoe UI Black", Arial, sans-serif; letter-spacing: .02em;
  color: #fff; text-shadow: 2px 2px 0 #c2185b;
}
.rainbow { display: flex; height: 4px; margin-top: 4px; width: 132px; }
.rainbow i { flex: 1; }
.rainbow i:nth-child(1) { background: #e63946; } .rainbow i:nth-child(2) { background: #f4a261; }
.rainbow i:nth-child(3) { background: #ffd60a; } .rainbow i:nth-child(4) { background: #2ec4b6; }
.rainbow i:nth-child(5) { background: #3a86ff; }
.kana { font: 700 11px "Hiragino Kaku Gothic Pro", "Meiryo", "Yu Gothic", sans-serif; color: #9aa0ab; writing-mode: vertical-rl; letter-spacing: .1em; }
.x { all: unset; cursor: pointer; width: 24px; height: 24px; border-radius: 50%; text-align: center; line-height: 24px; color: #cfd2d8; background: #16171b; box-shadow: inset 0 1px 2px #000, 0 1px 0 rgba(255,255,255,.1); }
.x:hover { color: #fff; }

.lcdrow { display: flex; gap: 8px; padding: 0 12px 10px; align-items: stretch; }
.lcd {
  flex: 1; min-width: 0; padding: 7px 9px; border-radius: 6px;
  background: linear-gradient(180deg, #a9bb8f, #96aa7c);
  border: 3px solid #121316; box-shadow: inset 0 2px 6px rgba(0,0,0,.45), 0 1px 0 rgba(255,255,255,.08);
  color: #1b2a12; font: 700 12px/1.45 "Courier New", ui-monospace, monospace; letter-spacing: .04em;
  text-transform: uppercase; white-space: nowrap; overflow: hidden;
}
.lcd div { overflow: hidden; text-overflow: ellipsis; }
.pwr {
  all: unset; cursor: pointer; width: 58px; flex: none; border-radius: 8px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  background: linear-gradient(180deg, #e04050, #a81c2b); border-bottom: 3px solid #6d0f19;
  color: #fff; font: 900 10px Arial, sans-serif; letter-spacing: .1em;
  box-shadow: 0 2px 0 rgba(0,0,0,.35);
}
.pwr:active { transform: translateY(1px); border-bottom-width: 2px; }
.pwr .led { width: 9px; height: 9px; border-radius: 50%; background: #3a0d10; box-shadow: inset 0 1px 2px #000; }
.pwr.on .led { background: #6dff7a; box-shadow: 0 0 8px #6dff7a; }

.tabs { display: flex; gap: 6px; padding: 0 12px 10px; }
.body { flex: 1; overflow-y: auto; padding: 4px 12px 12px; scrollbar-width: thin; scrollbar-color: #555 transparent; }
.foot { padding: 7px 12px 10px; font: 700 9px/1.5 Arial, sans-serif; letter-spacing: .06em; color: #868b96; border-top: 1px solid #34363d; }

.sec { margin: 4px 0 12px; padding: 9px; border-radius: 8px; background: #191a1e; box-shadow: inset 0 1px 3px rgba(0,0,0,.6), 0 1px 0 rgba(255,255,255,.05); }
.lbl { display: flex; align-items: center; gap: 8px; margin-bottom: 7px; font: 900 10px Arial, sans-serif; letter-spacing: .14em; color: #aab0bb; }
.lbl::after { content: ""; flex: 1; height: 1px; background: #3a3d45; }
.row { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
.grow { flex: 1; min-width: 0; }
.cap { font: 900 10px Arial, sans-serif; letter-spacing: .1em; color: #9aa0ab; }
.note { margin-top: 6px; color: #9196a1; font-size: 11px; line-height: 1.45; }

/* Резиновые кнопки */
.key {
  all: unset; cursor: pointer; box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 28px; padding: 4px 9px; border-radius: 7px;
  background: linear-gradient(180deg, #686c77, #4a4d56); border-bottom: 3px solid #26272c;
  box-shadow: 0 1px 0 rgba(0,0,0,.4), inset 0 1px 0 rgba(255,255,255,.18);
  color: #f3f4f6; font: 900 11px Arial, sans-serif; letter-spacing: .06em; white-space: nowrap; text-align: center;
}
.key:hover { filter: brightness(1.12); }
.key.grow { flex: 1; }
.key:active { transform: translateY(1px); border-bottom-width: 2px; }
.key[disabled] { opacity: .4; cursor: default; filter: none; transform: none; }
.key.on { background: linear-gradient(180deg, #4fd8ff, #1f9fd1); color: #04223a; border-bottom-color: #0f5f80; }
.key.yellow { background: linear-gradient(180deg, #ffe46a, #f2c21b); color: #3a2a00; border-bottom-color: #9c7a00; }
.key.red { background: linear-gradient(180deg, #ff5a6a, #c62a3b); border-bottom-color: #74131e; }
.key.blue { background: linear-gradient(180deg, #5a8cff, #2c58c9); border-bottom-color: #172f73; }
.key.big { min-width: 42px; min-height: 42px; font-size: 20px; font-family: Arial, sans-serif; }
.key.mini { min-height: 24px; padding: 2px 7px; font-size: 11px; }
.key.tab { flex: 1; min-height: 34px; flex-direction: column; gap: 3px; font-size: 10px; letter-spacing: .1em; }
.key.tab .led { width: 7px; height: 7px; border-radius: 50%; background: #2d0e10; box-shadow: inset 0 1px 1px #000; }
.key.tab.on { background: linear-gradient(180deg, #686c77, #4a4d56); color: #fff; border-bottom-color: #26272c; }
.key.tab.on .led { background: #ff4a3d; box-shadow: 0 0 7px #ff4a3d; }
.seg { display: flex; gap: 4px; flex: 1; }
.seg .key { flex: 1; }

/* Цифры как на табло */
.digits {
  padding: 4px 8px; border-radius: 5px; text-align: center;
  background: #0b0c0f; box-shadow: inset 0 1px 3px #000;
  color: #ff4a3d; text-shadow: 0 0 6px rgba(255,74,61,.7);
  font: 700 17px "Courier New", ui-monospace, monospace; letter-spacing: .08em;
}
.digits.sm { font-size: 13px; padding: 3px 6px; color: #ffe14d; text-shadow: 0 0 6px rgba(255,225,77,.6); }

/* Переключатели-лампочки */
.sw { display: flex; align-items: center; gap: 9px; padding: 4px 0; cursor: pointer; user-select: none; color: #dfe1e6; }
.sw input { display: none; }
.sw .lamp { width: 12px; height: 12px; border-radius: 50%; flex: none; background: #1d2a1e; box-shadow: inset 0 1px 2px #000, 0 0 0 2px #0f1012; transition: background .15s, box-shadow .15s; }
.sw input:checked + .lamp { background: #6dff7a; box-shadow: 0 0 8px #6dff7a, 0 0 0 2px #0f1012; }

/* Фейдер */
input[type=range] { -webkit-appearance: none; appearance: none; width: 100%; height: 22px; background: transparent; cursor: pointer; }
input[type=range]::-webkit-slider-runnable-track { height: 6px; border-radius: 3px; background: #0b0c0f; box-shadow: inset 0 1px 2px #000; }
input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 22px; margin-top: -8px; border-radius: 3px; background: linear-gradient(180deg, #e9ebef, #9ba0aa); border: 1px solid #2a2c31; box-shadow: inset 0 -2px 0 rgba(0,0,0,.25); }

.kmeter { display: flex; gap: 3px; justify-content: center; margin-bottom: 5px; }
.kmeter i { width: 8px; height: 14px; border-radius: 2px; background: #2b2d33; box-shadow: inset 0 1px 1px #000; }
.kmeter i.c0 { height: 18px; background: #3d4048; }
.kmeter i.on { background: #ff3f9a; box-shadow: 0 0 7px #ff3f9a; height: 18px; }

.vu { display: flex; gap: 2px; flex: 1; height: 16px; padding: 3px; border-radius: 5px; background: #0b0c0f; box-shadow: inset 0 1px 3px #000; }
.vu i { flex: 1; border-radius: 1px; background: #1e2a1f; }
.vu i.on { background: #6dff7a; box-shadow: 0 0 4px #6dff7a; }
.vu i.on.y { background: #ffe14d; box-shadow: 0 0 4px #ffe14d; }
.vu i.on.r { background: #ff4a3d; box-shadow: 0 0 4px #ff4a3d; }
select {
  font: 700 12px Arial, sans-serif; color: #e9f5e0; width: 100%;
  background: #0f1012; border: 0; border-radius: 6px; padding: 7px 9px; outline: none;
  box-shadow: inset 0 1px 3px #000, 0 0 0 1px #34363d;
}
select:focus { box-shadow: inset 0 1px 3px #000, 0 0 0 2px #4fd8ff; }
.warnnote { margin-top: 6px; padding: 6px 8px; border-radius: 6px; background: #2a2210; color: #ffd36a; font-size: 11px; line-height: 1.45; }
input[type=text] {
  font: 700 12px Arial, sans-serif; color: #e9f5e0; width: 100%;
  background: #0f1012; border: 0; border-radius: 6px; padding: 7px 9px; outline: none;
  box-shadow: inset 0 1px 3px #000, 0 0 0 1px #34363d;
}
input[type=text]:focus { box-shadow: inset 0 1px 3px #000, 0 0 0 2px #4fd8ff; }
input[type=text]::placeholder { color: #61656e; }

.q { display: flex; align-items: center; gap: 6px; padding: 6px 7px; border-radius: 6px; background: #24262c; margin-top: 5px; box-shadow: 0 1px 0 rgba(255,255,255,.04); }
.q .n { font: 700 12px "Courier New", monospace; color: #ff4a3d; width: 20px; text-align: center; }
.q .who { font: 900 11px Arial, sans-serif; letter-spacing: .06em; color: #ffe14d; text-transform: uppercase; }
.q .what { font-size: 11px; color: #b9bdc6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;
