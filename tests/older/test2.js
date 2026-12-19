const {JSDOM} = require('jsdom'); const fs = require('fs'); const path = require('path');
require('fake-indexeddb/auto');
const dir = process.argv[2];
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace('<script src="app.js"></script>', '');
const js = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
const errors = [];
function boot() {
  const dom = new JSDOM(html, {url: 'http://example.test/envelopes/', runScripts: 'outside-only', pretendToBeVisual: true});
  const w = dom.window;
  w.indexedDB = indexedDB; w.TextEncoder = TextEncoder; Object.defineProperty(w, 'crypto', {value: require('crypto').webcrypto});
  w.Element.prototype.animate = function () { return {finished: Promise.resolve(), cancel() {}}; };
  w.Element.prototype.getAnimations = function () { return []; };
  w.Element.prototype.scrollIntoView = function () {}; w.Element.prototype.scrollTo = function () {};
  w.scrollTo = () => {}; w.scrollBy = () => {};
  w.addEventListener('error', e => errors.push(String(e.error || e.message)));
  w.eval(js); return w;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const q = (w, s) => w.document.querySelector(s);
const click = (w, el) => el.dispatchEvent(new w.MouseEvent('click', {bubbles: true}));
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m); };
(async () => {
  const w = boot(); await sleep(200);
  // restore from the welcome screen with a backup file
  const backup = {app: 'envelopes', version: '1.0.0', exportedAt: '2026-12-15T12:00:00Z', state: {setupDone: true, name: 'Pat', cash: 1000,
    envelopes: [{id: 'a1', name: 'Rent', emoji: '🏠', color: '#ffd166', plan: 50000, bal: 25000}, {id: 'b2', name: 'Gas', emoji: '⛽', color: '#8ecdf7', plan: 5000, bal: 0}], tx: [], settings: {motion: 'calm'}}};
  const input = q(w, '#wFile');
  const file = new w.File([JSON.stringify(backup)], 'b.json', {type: 'application/json'});
  Object.defineProperty(input, 'files', {value: [file]});
  input.dispatchEvent(new w.Event('change', {bubbles: true})); await sleep(300);
  console.log('TOAST:', q(w,'#toast').textContent, typeof w.Blob.prototype.text, 'SHEET:', q(w, '#sheet').textContent.slice(0,200), 'WELCOME hidden:', q(w,'#welcome').className);
  assert(q(w, '#sheet').textContent.includes('2 envelopes holding $260.00'), 'restore sheet describes the backup');
  click(w, q(w, '#rGo')); await sleep(500);
  const S = w.__envelopes.S;
  assert(S.envelopes.length === 2 && S.cash === 1000 && S.name === 'Pat', 'restore replaced the data');
  assert(q(w, '#welcome').classList.contains('hidden'), 'welcome closed after restore');
  assert(w.document.body.classList.contains('calm') || S.settings.motion === 'calm', 'calm setting came back');
  w.document.body.classList.toggle('calm', true);
  // a bad file
  const bad = new w.File(['nope'], 'x.json'); const inp2 = q(w, '#restoreFile') || (click(w, q(w, '#tabs [data-view="more"]')), q(w, '#restoreFile'));
  Object.defineProperty(inp2, 'files', {value: [bad]}); inp2.dispatchEvent(new w.Event('change', {bubbles: true})); await sleep(200);
  assert(q(w, '#toast').textContent.includes("isn't an Envelopes backup"), 'bad file is refused');
  // spend in calm mode from Rent
  click(w, q(w, '#tabs [data-view="env"]'));
  click(w, w.document.querySelectorAll('#envGrid .env')[0]); await sleep(200);
  for (const k of '5000') click(w, Array.from(w.document.querySelectorAll('#sheet .keypad button')).find(b => b.dataset.k === k));
  click(w, q(w, '#qSpend')); await sleep(800);
  assert(S.envelopes[0].bal === 20000, 'calm mode spend works');
  console.log('errors:', errors.filter(e => !e.includes('getContext')).length ? errors : 'none');
  process.exit(0);
})().catch(e => { console.error(e); console.log(errors); process.exit(1); });
