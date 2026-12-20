// Envelopes 1.14.0: Close the Loop. A Basket receipt (contract A, basket.receipt, Handoff 1) replaces Basket's
// dated estimate so one shop counts once. Fictional amounts and ids only.
// Usage: node tests/receipt-test.js <envelopes folder> [<older envelopes folder> [<Morning Prep 0.5 app folder with signals.js>]]
const {JSDOM} = require('jsdom');
const fs = require('fs'), path = require('path');
const dir = process.argv[2], olderDir = process.argv[3], mpDir = process.argv[4];
const H = require(path.resolve(dir, 'handoff.js'));
let pass = 0; const errors = [];
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); pass++; console.log('ok -', m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let NOW = Date.parse('2026-12-19T10:00:00');
function boot(stateJSON, from = dir) {
  const html = fs.readFileSync(path.join(from, 'index.html'), 'utf8').replace(/<script src="[a-z]+\.js"><\/script>/g, '');
  const dom = new JSDOM(html, {url:'http://example.test/envelopes/', runScripts:'outside-only', pretendToBeVisual:true});
  const w = dom.window;
  w.__now = () => NOW;
  w.eval(`(() => { const D = Date; class F extends D { constructor(...a) { if (a.length) super(...a); else super(window.__now()); } static now() { return window.__now(); } } F.parse = D.parse; F.UTC = D.UTC; window.Date = F; })();`);
  w.Element.prototype.animate = function () { return {finished:Promise.resolve(), cancel() {}}; };
  w.Element.prototype.getAnimations = function () { return []; };
  w.Element.prototype.scrollIntoView = function () {};
  w.scrollTo = () => {}; w.scrollBy = () => {};
  w.addEventListener('error', e => errors.push(e.error || e.message));
  w.addEventListener('unhandledrejection', e => errors.push(e.reason));
  w.fetch = async () => { throw new TypeError('no network in tests'); };
  if (stateJSON) w.localStorage.setItem('envelopes-state', stateJSON);
  for (const f of ['core.js', 'handoff.js', 'app.js']) if (fs.existsSync(path.join(from, f))) w.eval(fs.readFileSync(path.join(from, f), 'utf8'));
  return w;
}
const q = (w, s, r) => (r || w.document).querySelector(s);
const qa = (w, s) => Array.from(w.document.querySelectorAll(s));
const click = (w, el) => { if (!el) throw new Error('missing element'); el.dispatchEvent(new w.MouseEvent('click', {bubbles:true})); };
const setVal = (w, sel, v) => { const i = q(w, sel); i.value = v; i.dispatchEvent(new w.Event(i.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true})); };
const txt = (w, sel) => (q(w, sel)?.textContent || '').replace(/\s+/g, ' ').trim();
const toastBtn = w => q(w, '#toast .tact');

const E = (id, name, emoji, plan, bal) => ({id, name, emoji, color:'#ffd166', plan, bal, createdAt:1, updatedAt:1});
const createdAt = NOW - 3600e3;
const estimate = (planId = 'plan_sample_1', revision = 2, amountCents = 8200) => JSON.stringify({kind:'flapjack.basket', version:1, planId, revision, createdAt, through:'2026-12-21', currency:'USD', amountCents, missing:0, lines:12});
const start = {v:1, setupDone:true, name:'Test', period:'biweekly', usualPay:0, cash:3000, nextPayday:'2026-12-19', lastPayday:'2026-12-05T17:00:00.000Z',
  envelopes:[E('groc', 'Groceries', '🛒', 15000, 6000), E('gas', 'Gas', '⛽', 6000, 1000), E('rent', 'Rent', '🏠', 0, 0)],
  tx:[], settings:{sound:false, motion:'calm', pin:null, hideGuide:true}, bank:{bal:null}, createdAt:1, updatedAt:1};
const clone = o => JSON.parse(JSON.stringify(o));
const receipt = ({id = 'rc_sample0001', paid = 8743, paidOn = '2026-12-19', planId = 'plan_sample_1', rev = 2, est = 8200, lines = 12, missing = 0, created = '2026-12-19T16:30:00.000Z'} = {}) =>
  JSON.stringify({format:'flapjack-handoff', formatVersion:1, kind:'basket.receipt', kindVersion:1, source:{app:'basket', version:'1.6.0'}, createdAt:created, id,
    data:{receiptId:id, currency:'USD', paidCents:paid, paidOn, planId, estimateRevision:planId ? rev : null, estimatedCents:est, lines, missing}});
// the reference writer accepts the sample receipt, so the samples above match what Basket 1.6.0 writes
H.wrap({kind:'basket.receipt', app:'basket', appVersion:'1.6.0', id:'rc_sample0001', createdAt:'2026-12-19T16:30:00.000Z', data:JSON.parse(receipt()).data});
const money = S => S.cash + S.envelopes.reduce((a, e) => a + e.bal, 0);

async function importEstimate(w, text) {
  click(w, q(w, '#fcCheck')); await sleep(30);
  setVal(w, '#fcPaste', text); click(w, q(w, '#fcImport')); await sleep(30);
}
async function openReceipt(w, text) {
  click(w, q(w, '#fcCheck')); await sleep(30);
  click(w, q(w, '#fcReceipt')); await sleep(300);
  setVal(w, '#rcPaste', text); click(w, q(w, '#rcRead')); await sleep(20);
}
async function record(w) { click(w, q(w, '#rcGo')); await sleep(400); }

(async () => {
  let w = boot(JSON.stringify(start)); await sleep(250);
  let A = w.__envelopes, S = A.S;
  assert(A.VERSION === '1.14.0' && A.BACKUP_VERSION === '1.10.0-core.1' && A.FEATURES.payRules === false, 'app is 1.14.0, backups keep the 1.10.0-core.1 label, Payday Rules still off');
  assert(JSON.stringify(S.loop) === '{"v":1,"done":[]}', 'a save from before 1.14 opens with no receipts');

  // 1. The estimate import is unchanged
  await importEstimate(w, estimate());
  assert(S.core.trip.active && S.core.trip.active.planId === 'plan_sample_1' && S.core.trip.active.amountCents === 8200, 'Basket estimate imports as before');
  assert(/add Basket’s receipt below/.test(txt(w, '.fc-summary')) && q(w, '#fcReceipt'), 'the estimate says the receipt replaces it, and the receipt button is there');

  // 2. Preview: estimate vs paid, from Groceries then loose cash, nothing moves yet
  await openReceipt(w, receipt());
  assert(/Basket estimate ?\$82\.00/.test(txt(w, '#rcSum')) && /\$87\.43/.test(txt(w, '#rcSum')) && /Replaces the estimate/.test(txt(w, '#rcSum')), 'preview shows the estimate, what was paid and that it replaces the estimate');
  assert(q(w, '#rcEnv').value === 'groc' && /From Groceries ?\$60\.00/.test(txt(w, '#rcWhere')) && /From loose cash ?\$27\.43/.test(txt(w, '#rcWhere')), 'paid from Groceries first ($60.00), the rest from loose cash ($27.43)');
  assert(S.cash === 3000 && S.envelopes[0].bal === 6000 && S.tx.length === 0 && S.core.trip.active, 'the preview moves nothing');
  const before = money(S);
  await record(w);
  assert(money(S) === before - 8743 && S.envelopes[0].bal === 0 && S.cash === 3000 - 2743, 'recording spends exactly $87.43 once: Groceries to $0, loose cash $2.57');
  assert(S.tx.length === 2 && S.tx[0].kind === 'spend' && S.tx[0].amt === 8743 && S.tx[0].from === 'groc' && S.tx[1].kind === 'move' && S.tx[1].amt === 2743 && S.tx.every(t => t.rc === 'rc_sample0001'), 'it is two ordinary entries: loose cash to Groceries, then one $87.43 spend');
  assert(S.core.trip.active === null && S.core.trip.seen.plan_sample_1 === 2 && S.core.reserved === null, 'the estimate is retired: the trip is closed and remembered');
  assert(S.loop.done.length === 1 && S.loop.done[0].id === 'rc_sample0001' && S.loop.done[0].est === 8200 && S.loop.done[0].replaced, 'the receipt is recorded with what the estimate was');

  // 3. A shop counts once
  await openReceipt(w, receipt());
  assert(/already recorded/.test(txt(w, '#rcError')) && !q(w, '#rcGo'), 'the same receipt again is refused with a plain message');
  click(w, q(w, '.x') || q(w, '#sheetBg')); await sleep(300);
  await importEstimate(w, estimate('plan_sample_1', 3, 9000));
  assert(/already has its receipt/.test(txt(w, '#fcImportError')) && S.core.trip.active === null, 'a newer estimate for a shop that has its receipt is refused');
  click(w, q(w, '.x') || q(w, '#sheetBg')); await sleep(300);

  // 4. Undo puts everything back, including the estimate; then the receipt can be recorded again
  const untouched = JSON.stringify({cash:3000, env:start.envelopes.map(e => e.bal)});
  w = boot(JSON.stringify(start)); await sleep(250); A = w.__envelopes; S = A.S;
  await importEstimate(w, estimate()); click(w, q(w, '.x') || q(w, '#sheetBg')); await sleep(300);
  const coreBefore = JSON.stringify(S.core);
  await openReceipt(w, receipt()); await record(w);
  assert(toastBtn(w) && /Undo/.test(toastBtn(w).textContent), 'an Undo appears right after recording');
  click(w, toastBtn(w)); await sleep(50);
  assert(JSON.stringify({cash:S.cash, env:S.envelopes.map(e => e.bal)}) === untouched && S.tx.every(t => t.undone) && JSON.stringify(S.core) === coreBefore && S.loop.done.length === 0, 'Undo restores balances, the estimate and the receipt list exactly');
  await openReceipt(w, receipt()); await record(w);
  assert(S.loop.done.length === 1 && S.core.trip.active === null, 'after Undo the same receipt can be recorded again');

  // 5. "I already logged it": closes the estimate, moves no money
  w = boot(JSON.stringify(start)); await sleep(250); A = w.__envelopes; S = A.S;
  await importEstimate(w, estimate()); click(w, q(w, '.x') || q(w, '#sheetBg')); await sleep(300);
  await openReceipt(w, receipt());
  click(w, q(w, '#rcMode [data-m="have"]')); await sleep(10);
  assert(q(w, '#rcEnvRow').hidden && /No money moves/.test(txt(w, '#rcWhere')), 'I already logged it hides the envelope picker and says no money moves');
  await record(w);
  assert(S.tx.length === 0 && money(S) === 3000 + 7000 && S.core.trip.active === null && S.loop.done[0].logged === false, 'the estimate stops counting and nothing is spent twice');

  // 6. A shop with no estimate (planId null, or a plan that isn't active) is recorded on its own, once
  w = boot(JSON.stringify(start)); await sleep(250); A = w.__envelopes; S = A.S;
  await openReceipt(w, receipt({id:'rc_sample0002', paid:419, planId:null, est:0, lines:1}));
  assert(/recorded on its own/.test(txt(w, '#rcSum')) && !/Basket estimate/.test(txt(w, '#rcSum')), 'no estimate: says it is recorded on its own');
  setVal(w, '#rcEnv', ''); await sleep(10);
  assert(/From loose cash ?\$4\.19/.test(txt(w, '#rcWhere')), 'paying from loose cash is offered');
  await record(w);
  assert(S.cash === 3000 - 419 && S.tx.length === 1 && S.tx[0].from === 'loose' && S.core.trip.active === null, 'a $4.19 shop comes out of loose cash once');
  await openReceipt(w, receipt({id:'rc_sample0003', planId:'plan_other_9'}));
  assert(/recorded on its own/.test(txt(w, '#rcSum')), 'a receipt for a plan that is not here is recorded on its own');
  click(w, q(w, '.x') || q(w, '#sheetBg')); await sleep(300);
  await importEstimate(w, estimate('plan_sample_4', 1)); click(w, q(w, '.x') || q(w, '#sheetBg')); await sleep(300);
  await openReceipt(w, receipt({id:'rc_sample0004', planId:'plan_sample_4', rev:1})); await record(w);
  await openReceipt(w, receipt({id:'rc_sample0005', planId:'plan_sample_4', rev:1, paid:1500}));
  assert(/already sent a receipt for this shopping list/.test(txt(w, '#rcSum')), 'a second, different receipt for the same list gets a caution before it can count');
  click(w, q(w, '.x') || q(w, '#sheetBg')); await sleep(300);

  // 7. Short of money: loose cash can go below zero, and the preview says so
  w = boot(JSON.stringify({...clone(start), cash:500})); await sleep(250); A = w.__envelopes; S = A.S;
  await openReceipt(w, receipt({id:'rc_sample0006', planId:null, paid:9000}));
  assert(/goes \$25\.00 below zero/.test(txt(w, '#rcWhere')), 'a shop bigger than Groceries plus loose cash is shown as $25.00 below zero');
  await record(w);
  assert(S.cash === -2500 && S.envelopes[0].bal === 0 && money(S) === 500 + 7000 - 9000, 'it still counts exactly once; the gap stays visible in loose cash');

  // 8. Bad files are refused before anything changes
  w = boot(JSON.stringify(start)); await sleep(250); A = w.__envelopes; S = A.S;
  const refuse = async (text, re, why) => { await openReceipt(w, text); const m = txt(w, '#rcError'); click(w, q(w, '.x') || q(w, '#sheetBg')); await sleep(300); assert(re.test(m) && S.tx.length === 0 && S.loop.done.length === 0, why); };
  await refuse(estimate(), /isn't a Flapjack file/, 'a Basket estimate pasted as a receipt is refused');
  await refuse('{oops', /isn't a Flapjack file/, 'broken text is refused');
  await refuse(receipt({paidOn:'2026-12-20'}), /incomplete|future/, 'a receipt dated tomorrow is refused');
  NOW = Date.parse('2027-01-25T10:00:00');
  await refuse(receipt({paidOn:'2026-12-19'}), /31 days/, 'a receipt over 31 days old is refused');
  NOW = Date.parse('2026-12-19T10:00:00');
  await refuse(receipt().replace('"kindVersion":1', '"kindVersion":2'), /newer app/, 'a newer receipt version asks to update');
  await refuse(receipt().replace('"paidCents":8743', '"paidCents":87.43'), /incomplete/, 'a fraction of a cent is refused');
  await refuse(receipt().replace('"missing":0', '"missing":13'), /incomplete/, 'more missing lines than lines is refused');
  await refuse(receipt().replace('"currency":"USD"', '"currency":"CAD"'), /incomplete/, 'only US dollars');
  await refuse(receipt().replace('"data":{', '"data":{"__proto__":{"x":1},'), /isn't a Flapjack file/, 'a booby-trapped key is refused');
  await refuse('x'.repeat(5000), /too large/, 'an oversized paste is refused');
  const odd = JSON.parse(receipt({id:'rc_sample0007', planId:null})); odd.extra = 'ignored';
  await openReceipt(w, JSON.stringify(odd));
  assert(q(w, '#rcGo') && !txt(w, '#rcError'), 'an unknown extra top-level field is ignored, not fatal');
  click(w, q(w, '.x') || q(w, '#sheetBg')); await sleep(300);

  // 9. Stored data: bad receipt records are cleaned; backups; older versions; Morning Prep
  w = boot(JSON.stringify({...clone(start), loop:{done:[{id:'rc_ok_one', paid:100, paidOn:'2026-12-01'}, {id:'bad id!', paid:5}, {id:'rc_neg', paid:-4}, null]}})); await sleep(250);
  assert(w.__envelopes.S.loop.done.length === 1 && w.__envelopes.S.loop.done[0].id === 'rc_ok_one', 'bad saved receipt records are dropped, good ones kept');
  w = boot(JSON.stringify(start)); await sleep(250); A = w.__envelopes; S = A.S;
  await importEstimate(w, estimate()); click(w, q(w, '.x') || q(w, '#sheetBg')); await sleep(300);
  await openReceipt(w, receipt()); await record(w);
  const bk = A.backupData();
  assert(bk.version === '1.10.0-core.1' && !('payRules' in bk.state) && bk.state.loop.done.length === 1 && bk.state.settings.pin === null, 'backup keeps its label and carries the receipt list');
  const back = JSON.stringify({app:'envelopes', version:bk.version, exportedAt:new Date(NOW).toISOString(), state:bk.state});
  if (mpDir) {
    const Signals = require(path.resolve(mpDir, 'signals.js'));
    assert(Signals.payday(back, NOW + 1000).status === 'none', 'Morning Prep reads this backup with its existing reader');
  } else console.log('skip - no Morning Prep folder given');
  const saved = w.localStorage.getItem('envelopes-state');
  if (olderDir) {
    const o = boot(saved, olderDir); await sleep(300); const OS = o.__envelopes.S;
    assert(OS.cash === S.cash && OS.envelopes.map(e => e.bal).join() === S.envelopes.map(e => e.bal).join() && OS.tx.length === 2 && OS.core.trip.active === null, `older ${o.__envelopes.VERSION} opens 1.14 data with the same balances, history and closed trip`);
    assert(o.__envelopes.undoTx(OS.tx[0]) && o.__envelopes.undoTx(OS.tx[1]) && OS.cash === 3000 && OS.envelopes[0].bal === 6000, 'the older version can undo the receipt entries one by one');
  } else console.log('skip - no older folder given');
  const re = boot(saved); await sleep(250);
  assert(re.__envelopes.S.loop.done[0].id === 'rc_sample0001' && re.__envelopes.S.core.trip.active === null, 'a reload keeps the receipt list and the closed trip');

  assert(!errors.length, 'no errors: ' + errors.map(e => e && e.message || e).join('; '));
  console.log(`${pass} checks passed`);
  process.exit(0);
})().catch(e => { console.error(e.message || e); console.error(errors.map(x => x && x.stack || x).join('\n')); process.exit(1); });
