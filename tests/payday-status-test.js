// Envelopes 1.12.0: Payday status for Morning Prep (envelopes.payday-status v1).
// Checks the file against Morning Prep's own reader (dist/signals.js) and its contract sample, and that the
// backup is unchanged. Fictional amounts and names only.
// Usage: node tests/payday-status-test.js <envelopes folder> <morning-prep folder>
const {JSDOM} = require('jsdom');
const fs = require('fs'), path = require('path');
const dir = process.argv[2], mp = process.argv[3] || process.env.MORNING_PREP;
if (!mp || !fs.existsSync(path.join(mp, 'dist', 'signals.js'))) { console.error('Give the Morning Prep folder: node tests/payday-status-test.js . ../morning-prep'); process.exit(2); }
const Signals = require(path.resolve(mp, 'dist', 'signals.js'));
const contractSample = JSON.parse(fs.readFileSync(path.join(mp, 'contracts', 'samples', 'envelopes.payday-status.v1.json'), 'utf8'));
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace('<script src="core.js"></script>', '').replace('<script src="app.js"></script>', '');
const core = fs.readFileSync(path.join(dir, 'core.js'), 'utf8');
const js = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
let pass = 0; const errors = [];
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); pass++; console.log('ok -', m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let NOW = Date.parse('2026-12-19T10:00:00');
function boot(state, {clipboard = 'ok'} = {}) {
  const dom = new JSDOM(html, {url:'http://example.test/envelopes/', runScripts:'outside-only', pretendToBeVisual:true});
  const w = dom.window, copies = [], downloads = [];
  w.__now = () => NOW;
  w.eval(`(() => { const D = Date; class F extends D { constructor(...a) { if (a.length) super(...a); else super(window.__now()); } static now() { return window.__now(); } } F.parse = D.parse; F.UTC = D.UTC; window.Date = F; })();`);
  w.Element.prototype.animate = function () { return {finished:Promise.resolve(), cancel() {}}; };
  w.Element.prototype.getAnimations = function () { return []; };
  w.Element.prototype.scrollIntoView = function () {};
  w.scrollTo = () => {}; w.scrollBy = () => {};
  w.addEventListener('error', e => errors.push(e.error || e.message));
  w.addEventListener('unhandledrejection', e => errors.push(e.reason));
  w.fetch = async () => { throw new TypeError('no network in tests'); };
  w.URL.createObjectURL = b => { downloads.push(b); return 'blob:test'; };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
  Object.defineProperty(w.navigator, 'clipboard', {value:clipboard === 'none' ? undefined : {writeText:async s => { if (clipboard === 'fail') throw new Error('denied'); copies.push(s); }}, configurable:true});
  if (state) w.localStorage.setItem('envelopes-state', JSON.stringify(state));
  w.eval(core); w.eval(js);
  return {w, copies, downloads};
}
const q = (w, s, r) => (r || w.document).querySelector(s);
const click = (w, el) => { if (!el) throw new Error('missing element'); el.dispatchEvent(new w.MouseEvent('click', {bubbles:true})); };
const blobText = (w, b) => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(r.result); r.readAsText(b); });

const E = (id, name, plan, bal) => ({id, name, emoji:'🛒', color:'#ffd166', plan, bal, createdAt:1, updatedAt:1});
const at = s => new Date(s).toISOString();
const WAIT_AT = Date.parse('2026-12-10T12:00:00');
const base = {v:1, setupDone:true, name:'PRIVATE_NAME', period:'biweekly', usualPay:140000, cash:45555, nextPayday:'2026-12-26',
  lastPayday:at('2026-12-05T17:00:00'), envelopes:[E('groc', 'PRIVATE_GROCERIES', 15000, 4321), E('rent', 'Rent', 0, 98765)],
  tx:[{id:'p1', kind:'payday', at:at('2026-12-05T17:00:00'), amt:140000, alloc:[], loose:140000, note:'Payday', names:{}}],
  settings:{sound:false, motion:'calm', pin:'1234', hideGuide:true}, bank:{bal:null}, createdAt:1, updatedAt:1};
const wait = {trip:null, envelopeId:null, reserved:null, cushion:0, wait:{price:12345, label:'PRIVATE_LABEL', at:WAIT_AT, after:null}};
const later = {id:'p2', kind:'payday', at:at('2026-12-19T09:00:00'), amt:140000, alloc:[], loose:140000, note:'Payday', names:{}};
const states = {
  none:{...base, core:null},
  waiting:{...base, core:wait},
  ready:{...base, core:wait, lastPayday:later.at, tx:[...base.tx, later]},
  // Undo can leave lastPayday in place. The undone payday doesn't count.
  undone:{...base, core:wait, lastPayday:later.at, tx:[...base.tx, {...later, undone:true}]}
};
const want = {none:'none', waiting:'waiting', ready:'ready', undone:'waiting'};

(async () => {
  for (const [name, st] of Object.entries(states)) {
    const {w} = boot(st); await sleep(200);
    const A = w.__envelopes;
    // Skip the lock screen the passcode raises; the status itself never depends on it.
    const file = A.paydayStatusFile(), text = JSON.stringify(file, null, 1);
    assert(A.paydayStatus() === want[name], name + ': status is ' + want[name]);
    assert(JSON.stringify(Object.keys(file)) === JSON.stringify(Object.keys(contractSample)), name + ': exactly the Handoff 1 wrapper keys, in the sample\'s order');
    assert(JSON.stringify(Object.keys(file.data)) === '["status"]' && JSON.stringify(Object.keys(file.source)) === '["app","version"]', name + ': data holds status only; source holds app and version only');
    assert(file.source.app === 'envelopes' && file.source.version === A.VERSION && file.createdAt === new Date(NOW).toISOString(), name + ': source and createdAt');
    assert(text.length <= 1024, name + ': under the 1 KB limit (' + text.length + ' characters)');
    assert(!/PRIVATE|1234|12345|4321|98765|45555|140000|Rent|pin/.test(text), name + ': no names, amounts, label or passcode');
    // Morning Prep's own reader, the way it reads a paste or a file.
    const read = Signals.payday(text, NOW);
    assert(JSON.stringify(read) === JSON.stringify({exportedAt:file.createdAt, status:want[name]}), name + ': Morning Prep reads ' + want[name]);
    // The full backup still says the same thing to Morning Prep.
    const backup = A.backupData();
    assert(backup.version === '1.10.0-core.1' && backup.state.settings.pin === null && !('payRules' in backup.state), name + ': backup unchanged: 1.10 label, no passcode, no rules');
    assert(Signals.payday(JSON.stringify(backup), NOW).status === want[name], name + ': Morning Prep reads the same status from the full backup');
  }

  // Morning Prep's refusals still hold for anything this writer could be tricked into adding.
  const {w: w0} = boot(states.waiting); await sleep(200);
  const good = w0.__envelopes.paydayStatusFile();
  for (const bad of [{...good, data:{...good.data, balance:1}}, {...good, data:{status:'maybe'}}, {...good, kindVersion:2}]) {
    let refused = false; try { Signals.payday(JSON.stringify(bad), NOW); } catch (e) { refused = true; }
    assert(refused, 'Morning Prep refuses ' + JSON.stringify(bad.data) + ' kindVersion ' + bad.kindVersion);
  }

  // On screen: More → Morning Prep status → Copy and Save.
  const states2 = {...states.ready, settings:{...base.settings, pin:null}};
  let {w, copies, downloads} = boot(states2); await sleep(250);
  click(w, q(w, '[data-view="more"]')); await sleep(60);
  const row = q(w, '[data-a="mpstatus"]');
  assert(row && /Morning Prep status/.test(row.textContent) && /Ready/.test(row.textContent), 'More has the Morning Prep status row, showing Ready');
  assert(q(w, '[data-a="backup"]') && q(w, '[data-a="restore"]'), 'Save a backup file and Restore are still there');
  click(w, row); await sleep(60);
  assert(/Payday is logged/.test(q(w, '#sheet').textContent) && /No balances, amounts, envelope names, notes or passcode/.test(q(w, '#sheet').textContent), 'the sheet says what is shared and what is not');
  click(w, q(w, '#psCopy')); await sleep(30);
  assert(copies.length === 1 && Signals.payday(copies[0], NOW).status === 'ready', 'Copy puts a status on the clipboard that Morning Prep reads');
  click(w, q(w, '#psSave')); await sleep(30);
  const blob = downloads.find(d => typeof d !== 'string'), name = downloads.find(d => typeof d === 'string');
  assert(/^envelopes-payday-status-2026-12-\d\d\.json$/.test(name || ''), 'Save names the file envelopes-payday-status-<date>.json');
  const saved = await blobText(w, blob);
  assert(Signals.payday(saved, NOW).status === 'ready', 'the saved file reads in Morning Prep too');
  // The backup button still saves the 1.10 backup.
  downloads.length = 0;
  click(w, q(w, '#sheet [data-close], #sheet .x') || w.document.body); await sleep(30);
  click(w, q(w, '[data-a="backup"]')); await sleep(30);
  const bk = downloads.find(d => typeof d !== 'string');
  const bkText = bk && await blobText(w, bk);
  assert(bkText && JSON.parse(bkText).version === '1.10.0-core.1' && JSON.parse(bkText).app === 'envelopes', 'Save a backup file still saves the 1.10-format backup');

  // When copying is refused, the text is shown to copy by hand.
  ({w, copies} = boot(states2, {clipboard:'fail'})); await sleep(250);
  click(w, q(w, '[data-view="more"]')); await sleep(60); click(w, q(w, '[data-a="mpstatus"]')); await sleep(60);
  click(w, q(w, '#psCopy')); await sleep(30);
  const box = q(w, '#psText');
  assert(box && !box.classList.contains('hidden') && Signals.payday(box.value, NOW).status === 'ready', 'refused copy shows the text to copy by hand');

  // The contract's own sample matches what this build writes, apart from version and time.
  const mine = {...good, source:{...good.source, version:contractSample.source.version}, createdAt:contractSample.createdAt};
  assert(JSON.stringify(mine) === JSON.stringify(contractSample), 'same shape as Morning Prep\'s envelopes.payday-status sample');

  assert(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.map(String).join('; ') : ''));
  console.log('\n' + pass + ' checks passed');
})().catch(e => { console.error(e.message); console.error(errors.map(String).join('\n')); process.exit(1); });
