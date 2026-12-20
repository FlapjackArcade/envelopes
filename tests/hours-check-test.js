// Envelopes 1.13.0+: the optional paycheck hours check on the Payday screen. Fictional amounts only.
// Usage: node tests/hours-check-test.js <envelopes folder> [<older envelopes folder> [<Morning Prep 0.5.x app folder with signals.js>]]
// The older folder (for example a checkout of 1.12.0) checks that the older version opens data saved by this one.
const {JSDOM} = require('jsdom');
const fs = require('fs'), path = require('path');
const dir = process.argv[2], olderDir = process.argv[3], mpDir = process.argv[4];
let pass = 0; const errors = [];
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); pass++; console.log('ok -', m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let NOW = Date.parse('2026-12-05T10:00:00');
function boot(stateJSON, from = dir, features = null) {
  const html = fs.readFileSync(path.join(from, 'index.html'), 'utf8').replace('<script src="core.js"></script>', '').replace('<script src="app.js"></script>', '');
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
  if (features) w.__envelopesFeatures = features;
  w.eval(fs.readFileSync(path.join(from, 'core.js'), 'utf8')); w.eval(fs.readFileSync(path.join(from, 'app.js'), 'utf8'));
  return w;
}
const q = (w, s, r) => (r || w.document).querySelector(s);
const qa = (w, s) => Array.from(w.document.querySelectorAll(s));
const click = (w, el) => { if (!el) throw new Error('missing element'); el.dispatchEvent(new w.MouseEvent('click', {bubbles:true})); };
const keys = (w, str) => { for (const ch of str) click(w, qa(w, '#sheet .keypad button').find(b => b.dataset.k === ch)); };
const pad = async (w, str) => { await sleep(20); for (let i = 0; i < 10; i++) click(w, qa(w, '#pad .keypad button').find(b => b.dataset.k === '⌫')); for (const ch of str) click(w, qa(w, '#pad .keypad button').find(b => b.dataset.k === ch)); click(w, q(w, '#pad [data-p="done"]')); await sleep(20); };
const type = (w, sel, v) => { const i = q(w, sel); i.value = v; i.dispatchEvent(new w.Event('input', {bubbles:true})); };
const out = w => q(w, '#hcOut').textContent.replace(/\s+/g, ' ').trim();

const E = (id, name, emoji, plan, bal) => ({id, name, emoji, color:'#ffd166', plan, bal, createdAt:1, updatedAt:1});
const start = {v:1, setupDone:true, name:'Test', period:'biweekly', usualPay:0, cash:2000, nextPayday:'2026-12-05', lastPayday:'2026-11-21T17:00:00.000Z',
  envelopes:[E('groc', 'Groceries', '🛒', 15000, 4000), E('gas', 'Gas', '⛽', 6000, 1000), E('fun', 'Fun', '🎉', 3000, 0)],
  tx:[], settings:{sound:false, motion:'calm', pin:null, hideGuide:true}, bank:{bal:null}, createdAt:1, updatedAt:1};
const clone = o => JSON.parse(JSON.stringify(o));

async function payday(w, amount, {source = null, hours = null, ot = null, rate = null, stub = null, open = true} = {}) {
  click(w, q(w, '#paydayBtn')); await sleep(30);
  if (source) { click(w, qa(w, '#pSrc .chip').find(c => c.textContent === source)); await sleep(10); }
  for (let i = 0; i < 9; i++) click(w, qa(w, '#sheet .keypad button').find(b => b.dataset.k === '⌫'));
  keys(w, amount);
  if (open && !q(w, '#hcOpen').classList.contains('hidden')) {
    if (q(w, '#hc').classList.contains('hidden')) click(w, q(w, '#hcOpen'));
    if (hours !== null) type(w, '#hcH', hours);
    if (ot !== null) type(w, '#hcOt', ot);
    if (rate !== null) { click(w, q(w, '#hcRate')); await pad(w, rate); }
    if (stub !== null) { click(w, q(w, '#hcStub')); await pad(w, stub); }
    await sleep(20);
  }
}
async function stuff(w) { click(w, q(w, '#pNext')); await sleep(30); click(w, q(w, '#pGo')); await sleep(700); }

(async () => {
  let w = boot(JSON.stringify(start)); await sleep(250);
  let A = w.__envelopes, S = A.S;
  assert(A.VERSION === (process.env.VER || '1.14.0') && A.FEATURES.payRules === false && A.BACKUP_VERSION === '1.10.0-core.1', 'app is ' + A.VERSION + ', Payday Rules still off, backups keep the 1.10.0-core.1 label');

  // 1. Hours and money math: whole hundredths of an hour, whole cents
  const ph = A.parseHours;
  assert(ph('80') === 8000 && ph('37.5') === 3750 && ph('37.25') === 3725 && ph('.5') === 50 && ph('1,5') === 150 && ph(' 40 ') === 4000 && ph('') === 0, 'hours read as whole hundredths (80, 37.5, 37.25, .5, a comma, spaces, blank)');
  assert(ph('abc') === null && ph('-4') === null && ph('1000') === null && ph('3.333') === null && ph('4e2') === null, 'bad hours are refused, not guessed');
  assert(A.hoursGross(8000, 0, 1850) === 148000, '80 h at $18.50 is $1,480.00');
  assert(A.hoursGross(8000, 400, 1850) === 159100, '80 h + 4 h overtime at $18.50 is $1,591.00 (overtime at time and a half)');
  assert(A.hoursGross(3333, 0, 1777) === 59227 && A.hoursGross(1, 0, 1) === 0 && A.hoursGross(0, 1, 1777) === 27, 'odd hours and rates round to the nearest cent');
  let bad = 0;
  for (let i = 0; i < 3000; i++) {
    const h = Math.floor(Math.random() * 99999), ot = Math.floor(Math.random() * 3000), r = 1 + Math.floor(Math.random() * 999999), got = A.hoursGross(h, ot, r);
    const want = Number((BigInt(h) * BigInt(r) * 2n + 100n) / 200n + (BigInt(ot) * BigInt(r) * 3n + 100n) / 200n);
    if (got !== want || !Number.isSafeInteger(got)) bad++;
  }
  assert(bad === 0, 'expected pay matches exact whole-number math on 3,000 random checks');

  // 2. The check itself
  let r = A.checkHours({h:null, ot:0, rate:1850, stub:0, net:120000});
  assert(!r.ok && /hours like 80/.test(r.why), 'unreadable hours ask for a plain number');
  r = A.checkHours({h:8000, ot:0, rate:0, stub:0, net:120000});
  assert(!r.ok && /hourly rate/.test(r.why), 'no rate asks for the rate');
  r = A.checkHours({h:8000, ot:0, rate:1850, stub:0, net:120000});
  assert(r.ok && r.kind === 'ok' && r.gross === 148000 && r.th === 811 && r.rec.stub === 0, 'no stub: compares with hours × rate, kept 81.1%');
  r = A.checkHours({h:8000, ot:0, rate:1850, stub:148050, net:120000});
  assert(r.ok && r.kind === 'ok' && /off by \$0\.50/.test(r.notes[0]) && r.base === 148050, 'stub within $1 of hours × rate counts as a match');
  r = A.checkHours({h:8000, ot:0, rate:1850, stub:139250, net:112000});
  assert(r.kind === 'warn' && /\$87\.50 less/.test(r.notes[0]), 'stub short of hours × rate is flagged with the exact gap');
  r = A.checkHours({h:8000, ot:0, rate:1850, stub:0, net:150000});
  assert(r.kind === 'warn' && /More came in/.test(r.notes.join(' ')), 'more in than before taxes is flagged');

  // 3. Screen: optional, collapsed, never blocks the split
  click(w, q(w, '#paydayBtn')); await sleep(30);
  assert(q(w, '#hc').classList.contains('hidden') && !q(w, '#hcOpen').classList.contains('hidden'), 'the hours check starts closed, with one button to open it');
  keys(w, '120000');
  assert(!q(w, '#pNext').disabled, 'Split it up works without the check');
  click(w, q(w, '#hcOpen')); await sleep(10);
  type(w, '#hcH', 'eighty'); await sleep(10);
  assert(/hours like 80/.test(out(w)) && !q(w, '#pNext').disabled, 'bad hours show a hint and still never block Split it up');
  click(w, qa(w, '#pSrc .chip').find(c => c.textContent === 'Tips')); await sleep(10);
  assert(q(w, '#hcOpen').classList.contains('hidden') && q(w, '#hc').classList.contains('hidden'), 'the check only shows for a Paycheck');
  click(w, q(w, '#sheet .x') || q(w, '[data-close]') || q(w, '#sheetBg')); await sleep(300);

  w = boot(JSON.stringify(start)); await sleep(250); A = w.__envelopes; S = A.S;
  await payday(w, '120000', {hours:'80', rate:'1850'});
  assert(/Hours × rate, before taxes ?\$1,480\.00/.test(out(w)) && /Came in ?\$1,200\.00/.test(out(w)) && /You kept ?81\.1%/.test(out(w)) && /Looks right/.test(out(w)), 'result shows hours × rate, what came in and the share kept');
  assert(q(w, '#hcOut').dataset.kind === 'ok', 'a normal check is marked fine');
  keys(w, '0'); await sleep(10);
  assert(/More came in/.test(out(w)) && q(w, '#hcOut').dataset.kind === 'warn', 'changing the amount updates the check right away ($12,000.00 is more than hours × rate)');
  for (let i = 0; i < 1; i++) click(w, qa(w, '#sheet .keypad button').find(b => b.dataset.k === '⌫'));
  await sleep(10);
  await stuff(w);
  let t = S.tx[0];
  assert(t.kind === 'payday' && t.amt === 120000 && t.hours && t.hours.h === 8000 && t.hours.rate === 1850 && t.hours.gross === 148000 && t.hours.stub === 0 && t.hours.th === 811, 'the payday keeps the hours, rate and result');
  assert(S.settings.payRate === 1850 && S.settings.payHours === 8000, 'the rate and usual hours are remembered for next time');
  assert(S.cash + S.envelopes.reduce((a, e) => a + e.bal, 0) === 2000 + 5000 + 120000, 'payday money moved exactly as without the check');

  // 4. Next payday: remembered rate and hours, plus "usual take-home" after two checks
  NOW = Date.parse('2026-12-19T10:00:00');
  await payday(w, '121000', {});
  assert(q(w, '#hcH').value === '80' && /\$18\.50/.test(q(w, '#hcRate').textContent), 'hours and rate come back filled in');
  await stuff(w);
  NOW = Date.parse('2027-01-02T10:00:00');
  await payday(w, '104000', {stub:'148000'});
  assert(/usually keep about 81\.5%/.test(out(w)) && /70\.3%/.test(out(w)) && q(w, '#hcOut').dataset.kind === 'warn', 'a check that keeps much less than usual is pointed out');
  assert(!q(w, '#pNext').disabled, 'even then, payday is not blocked');
  await stuff(w);
  assert(S.tx[0].hours.stub === 148000 && S.tx[0].hours.th === 703, 'the stub amount is kept with that payday');

  // 5. Undo, other sources, no check
  const undoBtn = () => q(w, '#toast button') || q(w, '.toast button');
  const last = S.tx[0];
  assert(A.undoTx(last) && last.undone, 'Undo still undoes a payday that had an hours check');
  assert(A.usualTakeHome() === 815, 'an undone payday no longer counts toward the usual take-home');
  NOW = Date.parse('2027-01-03T10:00:00');
  await payday(w, '5000', {source:'Side job'});
  await stuff(w);
  assert(S.tx[0].note === 'Side job' && !('hours' in S.tx[0]), 'a side job payday never gets an hours record');
  await payday(w, '120000', {open:false});
  await stuff(w);
  assert(!('hours' in S.tx[0]), 'a paycheck without opening the check is saved exactly as before');
  await payday(w, '120000', {hours:'abc'});
  await stuff(w);
  assert(!('hours' in S.tx[0]), 'an unfinished check is not saved');

  // 6. Upgrade, bad data, backups
  const tampered = clone(start);
  tampered.settings.payRate = 'lots'; tampered.settings.payHours = -5;
  tampered.tx = [{id:'x1', kind:'payday', at:'2026-11-21T17:00:00.000Z', amt:100, alloc:[], loose:100, note:'Paycheck', names:{}, hours:{h:'8', rate:1}}];
  w = boot(JSON.stringify(tampered)); await sleep(250); A = w.__envelopes;
  assert(A.S.settings.payRate === 0 && A.S.settings.payHours === 0 && A.usualTakeHome() === null, 'bad saved rate, hours or records are ignored, not trusted');
  w = boot(JSON.stringify({...clone(start), settings:{sound:false, motion:'calm', hideGuide:true}})); await sleep(250); A = w.__envelopes;
  assert(A.S.settings.payRate === 0 && A.S.settings.payHours === 0, 'a 1.12 save opens with no rate set');

  w = boot(JSON.stringify(start)); await sleep(250); A = w.__envelopes; S = A.S;
  await payday(w, '120000', {hours:'80', ot:'2.5', rate:'1850', stub:'155000'});
  await stuff(w);
  assert(S.tx[0].hours.ot === 250 && S.tx[0].hours.gross === 154938, '2.5 overtime hours count at time and a half ($1,549.38)');
  const bk = A.backupData();
  assert(bk.version === '1.10.0-core.1' && !('payRules' in bk.state) && bk.state.tx[0].hours.h === 8000 && bk.state.settings.pin === null, 'backup keeps its label and shape, and carries the hours record');
  const saved = w.localStorage.getItem('envelopes-state');
  const back = JSON.stringify({app:'envelopes', version:bk.version, exportedAt:new Date(NOW).toISOString(), state:bk.state});

  if (mpDir) {
    const Signals = require(path.resolve(mpDir, 'signals.js'));
    const got = Signals.payday(back, NOW + 1000);
    assert(got.status === 'none', 'Morning Prep reads this backup with its existing reader');
  } else console.log('skip - no Morning Prep folder given');
  if (olderDir) {
    const o = boot(saved, olderDir); await sleep(300);
    const OS = o.__envelopes.S;
    assert(o.__envelopes.VERSION !== A.VERSION && OS.tx.length === S.tx.length && OS.cash === S.cash && OS.envelopes.map(e => e.bal).join() === S.envelopes.map(e => e.bal).join(), `older ${o.__envelopes.VERSION} opens 1.13 data with the same balances and history`);
    assert(o.__envelopes.undoTx(OS.tx[0]) && OS.cash === S.cash - S.tx[0].loose, 'the older version can still undo a payday that has an hours record');
  } else console.log('skip - no older folder given');

  w = boot(JSON.stringify(start), dir, {payRules:true}); await sleep(250); A = w.__envelopes;
  await payday(w, '120000', {hours:'80', rate:'1850'});
  await stuff(w);
  assert(A.FEATURES.payRules && A.S.tx[0].hours && A.S.tx[0].hours.gross === 148000, 'with Payday Rules switched on in a test copy, the hours record is kept the same way');

  assert(!errors.length, 'no errors: ' + errors.map(e => e && e.message || e).join('; '));
  console.log(`${pass} checks passed`);
  process.exit(0);
})().catch(e => { console.error(e.message || e); console.error(errors.map(x => x && x.stack || x).join('\n')); process.exit(1); });
