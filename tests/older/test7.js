const {JSDOM} = require('jsdom');
const fs = require('fs'); const path = require('path');
require('fake-indexeddb/auto');
const dir = process.argv[2];
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace('<script src="app.js"></script>', '');
const js = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
const errors = [];
let fetchMock = async () => { throw new TypeError('no fetch'); };
const calls = [];
function boot() {
  const dom = new JSDOM(html, {url: 'http://example.test/envelopes/', runScripts: 'outside-only', pretendToBeVisual: true});
  const w = dom.window;
  w.indexedDB = indexedDB; w.TextEncoder = TextEncoder; Object.defineProperty(w, 'crypto', {value: require('crypto').webcrypto}); w.IDBKeyRange = IDBKeyRange;
  w.Element.prototype.animate = function () { return {finished: Promise.resolve(), cancel() {}}; };
  w.Element.prototype.getAnimations = function () { return []; };
  w.Element.prototype.scrollIntoView = function () {};
  w.scrollTo = () => {}; w.scrollBy = () => {}; w.Element.prototype.scrollTo = function () {};
  w.addEventListener('error', e => errors.push(e.error || e.message));
  w.addEventListener('unhandledrejection', e => errors.push(e.reason));
  w.fetch = (...a) => fetchMock(...a);
  if (global.beforeEval) global.beforeEval(w);
  w.eval(js);
  return w;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const click = (w, el) => { if (!el) throw new Error('missing element'); el.dispatchEvent(new w.MouseEvent('click', {bubbles: true})); };
const q = (w, s) => w.document.querySelector(s);
const qa = (w, s) => Array.from(w.document.querySelectorAll(s));
const keys = async (w, str) => { for (const ch of str) { click(w, qa(w, '#sheet .keypad button').find(b => b.dataset.k === ch)); } };
const pad = async (w, str) => { await sleep(20); if (!q(w, '#pad').classList.contains('on')) throw new Error('pad not open'); for (const ch of str) click(w, qa(w, '#pad .keypad button').find(b => b.dataset.k === ch)); click(w, q(w, '#pad [data-p="done"]')); await sleep(20); };
const ptr = (w, el, type) => el.dispatchEvent(new w.MouseEvent(type, {bubbles: true, clientX: 5, clientY: 5}));
const fmtT = c => '$' + (c / 100).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const assert = (c, m) => { if (!c) { throw new Error('FAIL: ' + m); } console.log('ok -', m); };


(async () => {
  let w = boot(); await sleep(200);
  click(w, q(w, '[data-go="1"]')); q(w, '#wName').value = 'Sam';
  click(w, q(w, '#wPay')); await pad(w, '100000');
  click(w, q(w, '[data-go="2"]')); click(w, q(w, '[data-go="3"]')); click(w, q(w, '[data-go="4"]')); click(w, q(w, '#wDone')); await sleep(150);
  const E = w.__envelopes, S = E.S, B = w.document.body;
  assert(E.VERSION === (process.env.VER || '1.9.0'), 'version ' + (process.env.VER || '1.9.0'));
  assert(S.settings.theme === 'classic' && S.settings.mode === 'auto' && S.settings.simple === false, 'starts on Classic, auto day and night, Simple off');
  assert(B.classList.contains('th-classic') && !B.classList.contains('night'), 'classic day look applied (phone in light mode)');
  const tab = q(w, '#shelfTab');
  assert(tab && q(w, '#app').firstElementChild === tab, 'small tab sits at the very top of the screen');
  assert(qa(w, '.top button, .top .hello').every(el => el.id !== 'shelfTab'), 'greeting is not used as the button');
  click(w, tab); await sleep(50);
  assert(q(w, '#shelf').classList.contains('on') && qa(w, '#shelfPanel .look').length === 5, 'tapping the tab drops down a shelf with 5 buttons');
  const look = k => q(w, `#shelfPanel [data-l="${k}"]`);
  // day / night toggles back and forth
  click(w, look('mode')); await sleep(20);
  assert(S.settings.mode === 'night' && B.classList.contains('night'), 'day/night button switches to night');
  assert(look('mode').textContent.includes('Night') && look('mode').textContent.includes('Hold for auto'), 'button now says Night');
  click(w, look('mode')); await sleep(20);
  assert(S.settings.mode === 'day' && !B.classList.contains('night'), 'and back to day');
  // hold for auto
  look('mode').querySelector('.lk-i').dispatchEvent(new w.MouseEvent('pointerdown', {bubbles:true})); await sleep(750);
  look('mode').dispatchEvent(new w.MouseEvent('pointerup', {bubbles:true})); click(w, look('mode')); await sleep(20);
  assert(S.settings.mode === 'auto', 'holding it goes back to following the phone');
  // themes cycle
  const seen = [];
  for (let i = 0; i < 4; i++) { click(w, look('theme')); await sleep(20); seen.push(S.settings.theme); }
  assert(seen.join(',') === 'kraft,ledger,mint,classic', 'theme button cycles Kraft paper, Night ledger, Fresh mint, back to Classic: ' + seen);
  click(w, look('theme')); await sleep(20);
  assert(B.classList.contains('th-kraft') && B.classList.contains('lt'), 'Kraft paper by day gives a light main screen');
  assert(look('theme').textContent.includes('Kraft'), 'theme button shows the theme name');
  click(w, look('mode')); await sleep(20);
  assert(B.classList.contains('night') && !B.classList.contains('lt'), 'Kraft paper at night is dark');
  // simple + sound
  click(w, look('simple')); await sleep(20);
  assert(S.settings.simple && B.classList.contains('simple') && look('simple').classList.contains('on'), 'Simple mode turns on');
  const snd = S.settings.sound; click(w, look('sound')); await sleep(20);
  assert(S.settings.sound === !snd, 'sound button toggles sound');
  // close by tapping outside
  click(w, q(w, '#shelfBg')); await sleep(400);
  assert(!q(w, '#shelf').classList.contains('on') && q(w, '#shelf').classList.contains('hidden'), 'tapping outside closes the shelf');
  // remembered
  const saved = JSON.parse(w.localStorage.getItem('envelopes-look'));
  assert(saved.theme === 'kraft' && saved.mode === 'night' && saved.simple === true, 'look is remembered for the next launch');
  const n = E.normalize(JSON.parse(JSON.stringify(S)));
  assert(n.settings.theme === 'kraft' && n.settings.mode === 'night' && n.settings.simple, 'look survives save and load');
  const bad = E.normalize({settings:{theme:'nope', mode:'x'}});
  assert(bad.settings.theme === 'classic' && bad.settings.mode === 'auto', 'bad values fall back to Classic and auto');
  // More tab row opens the shelf
  click(w, q(w, '[data-view="more"]')); await sleep(100);
  const row = q(w, '[data-a="look"]');
  assert(row && row.textContent.includes('Kraft paper') && row.textContent.includes('Night'), 'More shows the current look');
  click(w, row); await sleep(50);
  assert(q(w, '#shelf').classList.contains('on'), 'and opens the shelf');
  click(w, q(w, '#shelfPanel [data-l="close"]')); await sleep(400);
  // auto mode follows the phone
  { // a phone in dark mode, look on auto, opens at night and follows changes
    const lsState = w.localStorage.getItem('envelopes-state'); let listener = null, dark = true;
    global.beforeEval = w2 => { w2.localStorage.setItem('envelopes-state', lsState.replace('"mode":"night"', '"mode":"auto"')); w2.localStorage.removeItem('envelopes-look');
      w2.matchMedia = () => ({get matches() { return dark; }, addEventListener:(t, f) => { listener = f; }}); };
    await w.__envelopes; await sleep(300);
    const w2 = boot(); await sleep(400);
    w2.__envelopes.S.settings.mode = 'auto'; w2.__envelopes.applyLook();
    assert(w2.__envelopes.S.settings.mode === 'auto' && w2.document.body.classList.contains('night'), 'auto mode opens at night when the phone is in dark mode');
    dark = false; listener && listener();
    assert(!w2.document.body.classList.contains('night'), 'and switches to day when the phone does');
    global.beforeEval = null;
  }
  // rewards: a move into an envelope makes sparkles
  click(w, q(w, '[data-view="env"]')); await sleep(100);
  S.settings.motion = 'full';
  const fx = q(w, '#fx'); let sparks = 0;
  new w.MutationObserver(m => m.forEach(r => r.addedNodes.forEach(nd => { if (nd.classList && nd.classList.contains('fspark')) sparks++; }))).observe(fx, {childList:true});
  const id = S.envelopes[0].id; S.cash = Math.max(S.cash, 5000);
  const before = S.envelopes[0].bal;
  click(w, q(w, `#favs .fav[data-id="${id}"] [data-fav="add"]`) || q(w, '#favs [data-fav="add"]')); await sleep(400);
  assert(sparks > 0, 'adding money makes a sparkle burst (' + sparks + ' stars)');
  console.log('errors:', errors.filter(e => !String(e && e.message || e).includes('Not implemented')).map(e => String(e && e.stack || e)).join('\n') || 'none');
  process.exit(0);
})().catch(e => { console.log(e); console.log('errors:', errors.map(String).join('\n')); process.exit(1); });
