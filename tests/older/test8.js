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


const pe = (w, el, type, x, y) => el.dispatchEvent(new w.MouseEvent(type, {bubbles: true, clientX: x, clientY: y}));

(async () => {
  let w = boot(); await sleep(200);
  click(w, q(w, '[data-go="1"]')); q(w, '#wName').value = 'Sam';
  click(w, q(w, '#wPay')); await pad(w, '100000');
  click(w, q(w, '[data-go="2"]')); click(w, q(w, '[data-go="3"]')); click(w, q(w, '[data-go="4"]')); click(w, q(w, '#wDone')); await sleep(150);
  const E = w.__envelopes, S = E.S, D = w.document;
  assert(E.VERSION === (process.env.VER || '1.9.0'), 'version ' + (process.env.VER || '1.9.0'));
  S.settings.motion = 'calm';
  E.doPayday(100000, S.envelopes.map(e => ({id:e.id, amt:Math.min(e.plan, 5000)})), '');
  click(w, q(w, '[data-view="more"]')); click(w, q(w, '[data-view="env"]')); await sleep(100);
  const e0 = S.envelopes[0], el0 = () => q(w, `#envGrid .env[data-id="${e0.id}"]`);
  // swipe right opens Add
  pe(w, el0(), 'pointerdown', 100, 300); pe(w, D, 'pointermove', 115, 302); pe(w, D, 'pointermove', 200, 304);
  assert(q(w, '#fx .swipe-pill.add.go'), 'swiping right shows a green Add strip');
  assert(el0().style.transform.includes('translateX(100px)'), 'the envelope follows the finger');
  pe(w, D, 'pointerup', 200, 304); click(w, el0()); await sleep(100);
  assert(q(w, '#sheet h2').textContent.startsWith('Add to ' + e0.name), 'letting go opens Add for that envelope (and the tap after it is ignored)');
  await keys(w, '500'); click(w, q(w, '#sheet #kGo')); await sleep(400);
  q(w, '#sheet [data-a="close"]') && 0;
  // swipe left opens Spend
  pe(w, el0(), 'pointerdown', 200, 300); pe(w, D, 'pointermove', 185, 300); pe(w, D, 'pointermove', 100, 301);
  assert(q(w, '#fx .swipe-pill.spend.go'), 'swiping left shows a red Spend strip');
  pe(w, D, 'pointerup', 100, 301); await sleep(50);
  assert(q(w, '#sheet h2').textContent.startsWith('Spend from ' + e0.name), 'letting go opens Spend');
  const b0 = e0.bal; await keys(w, '250'); click(w, q(w, '#sheet #kGo')); await sleep(400);
  assert(e0.bal === b0 - 250, 'spent $2.50 from a swipe');
  // short swipe does nothing
  pe(w, el0(), 'pointerdown', 100, 300); pe(w, D, 'pointermove', 115, 300); pe(w, D, 'pointermove', 140, 300); pe(w, D, 'pointerup', 140, 300); await sleep(50);
  assert(!q(w, '#sheetWrap').classList.contains('on'), 'a short swipe springs back and opens nothing');
  // a mostly vertical move is a scroll, not a swipe
  pe(w, el0(), 'pointerdown', 100, 300); pe(w, D, 'pointermove', 105, 330); pe(w, D, 'pointermove', 110, 400); pe(w, D, 'pointerup', 110, 400); await sleep(50);
  assert(!q(w, '#fx .swipe-pill:not(.bye)') && !q(w, '#sheetWrap').classList.contains('on'), 'scrolling up and down does not swipe');
  // file box
  click(w, q(w, '#shelfTab')); await sleep(30);
  const lay = q(w, '#shelfPanel [data-l="layout"]');
  assert(lay && lay.textContent.includes('Cards'), 'shelf has a Layout button showing Cards');
  click(w, lay); await sleep(50);
  assert(S.settings.layout === 'box' && q(w, '#envGrid').classList.contains('box') && q(w, '#envGrid .fbox .fbox-in .env'), 'Layout switches to the file box');
  assert(qa(w, '#envGrid .fbox .env').length === S.envelopes.length, 'every envelope is a folder in the box');
  assert(q(w, '#shelfPanel [data-l="layout"]').textContent.includes('File box'), 'button now says File box');
  click(w, q(w, '#shelfBg')); await sleep(400);
  click(w, el0()); await sleep(260);
  assert(q(w, '#sheet h2').textContent.includes(e0.name), 'tapping a folder pulls it up and opens it');
  click(w, q(w, '#sheet [data-a="close"]')); await sleep(300);
  pe(w, el0(), 'pointerdown', 100, 300); pe(w, D, 'pointermove', 115, 300); pe(w, D, 'pointermove', 200, 300); pe(w, D, 'pointerup', 200, 300); await sleep(50);
  assert(q(w, '#sheet h2').textContent.startsWith('Add to'), 'swipes work in the file box too');
  click(w, q(w, '#sheet [data-a="close"]')); await sleep(300);
  assert(E.normalize(JSON.parse(JSON.stringify(S))).settings.layout === 'box' && E.normalize({settings:{layout:'x'}}).settings.layout === 'cards', 'layout is saved, bad values fall back to cards');
  // receipts
  const today = new Date(); const ds = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  S.bank.bal = 500000; S.bank.asOf = new Date().toISOString(); S.bank.sortFrom = '2000-01-01';
  S.bank.tx = [{k:'a', d:ds, amt:-1234, desc:'CORNER MARKET', s:'', m:''}, {k:'b', d:ds, amt:-999, desc:'BOOK SHOP', s:'', m:''}, {k:'c', d:ds, amt:-500, desc:'CAR WASH', s:'', m:''}];
  E.renderAll(); await sleep(100);
  assert(q(w, '#bankBtn').textContent.includes('🧾 3 to sort'), 'bank chip says 3 receipts to sort');
  click(w, q(w, '#bankBtn')); await sleep(100);
  assert(q(w, '#sheet .rcpt-wrap.pile #sCard.rcpt') && q(w, '#sCard .rc-top').textContent === 'Receipt', 'charges show as a paper receipt on a pile');
  const t1 = q(w, '#sCard .bcn').textContent;
  const amtOf = { 'CORNER MARKET':1234, 'BOOK SHOP':999, 'CAR WASH':500 };
  const e1 = S.envelopes[1], p1 = q(w, `#sGrid .pick[data-id="${e1.id}"]`), bal1 = e1.bal;
  // drag onto an envelope
  w.document.elementFromPoint = () => p1;
  const card = q(w, '#sCard');
  pe(w, card, 'pointerdown', 150, 100); pe(w, card, 'pointermove', 160, 140); pe(w, card, 'pointermove', 170, 300);
  assert(card.classList.contains('held') && p1.classList.contains('hot'), 'the receipt lifts and the envelope under it lights up');
  pe(w, card, 'pointerup', 170, 300); await sleep(500);
  assert(e1.bal === bal1 - amtOf[t1] && S.tx[0].bk, 'dropping the receipt on an envelope takes the charge out of it');
  // flick toward an envelope
  const t2 = q(w, '#sCard .bcn').textContent, e2 = S.envelopes[2], p2 = q(w, `#sGrid .pick[data-id="${e2.id}"]`), bal2 = e2.bal;
  w.document.elementFromPoint = () => null;
  p2.getBoundingClientRect = () => ({left:150, top:400, width:80, height:80, right:230, bottom:480});
  const c2 = q(w, '#sCard');
  pe(w, c2, 'pointerdown', 190, 100); await sleep(20); pe(w, c2, 'pointermove', 190, 110); await sleep(16); pe(w, c2, 'pointermove', 190, 140); await sleep(16); pe(w, c2, 'pointermove', 190, 180);
  pe(w, c2, 'pointerup', 190, 180); await sleep(500);
  assert(e2.bal === bal2 - amtOf[t2], 'flicking the receipt toward an envelope sorts it there');
  // a drag that goes nowhere springs back
  const c3 = q(w, '#sCard'), n3 = S.tx.length;
  pe(w, c3, 'pointerdown', 100, 100); pe(w, c3, 'pointermove', 110, 110); await sleep(150); pe(w, c3, 'pointerup', 110, 112); await sleep(400);
  assert(S.tx.length === n3 && !c3.classList.contains('held'), 'dropping it nowhere puts it back');
  click(w, q(w, '#sGrid .pick[data-id="loose"]')); await sleep(600);
  assert(!q(w, '#bankBtn').classList.contains('todo'), 'tapping still works, and all receipts are sorted');
  // ledger pages
  E.doSpend(e0.id, 100, 'Old coffee'); S.tx[0].at = new Date(Date.now() - 20 * 864e5).toISOString();
  E.doPayday(5000, [{id:e0.id, amt:5000}], 'Second payday');
  E.doSpend(e0.id, 300, 'Lunch');
  click(w, q(w, '[data-view="hist"]')); await sleep(100);
  assert(q(w, '.lg-stamp').textContent.includes('Payday') && q(w, '.lg-stamp').textContent.includes('$50.00'), 'newest page has the payday stamp');
  assert(qa(w, '.lg-row').length === 1 && q(w, '.lg-row').textContent.includes('Lunch') && q(w, '#hOut').textContent === '$3.00', 'newest page shows only this pay period');
  const pg = q(w, '.lg-pg').textContent; assert(/Page (\d+) of \1$/.test(pg), 'it is the last page: ' + pg);
  click(w, q(w, '[data-pg="1"]')); await sleep(100);
  assert(qa(w, '.lg-row').some(r => r.textContent.includes('Old coffee')) && q(w, '.lg-title').textContent.includes(' to '), 'turning the page shows the pay period before');
  click(w, q(w, '[data-pg="-1"]')); await sleep(100);
  assert(q(w, '.lg-row').textContent.includes('Lunch'), 'and back');
  click(w, q(w, '.lg-stamp')); await sleep(50);
  assert(q(w, '#sheet h2').textContent === 'Second payday', 'tapping the stamp opens that payday');
  console.log('errors:', errors.filter(e => !String(e && e.message || e).includes('Not implemented')).map(e => String(e && e.stack || e)).join('\n') || 'none');
  process.exit(0);
})().catch(e => { console.log(e); console.log('errors:', errors.map(String).join('\n')); process.exit(1); });
