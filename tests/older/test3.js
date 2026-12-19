const {JSDOM} = require('jsdom');
const fs = require('fs'); const path = require('path');
require('fake-indexeddb/auto');
const dir = process.argv[2];
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace('<script src="app.js"></script>', '');
const js = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
const errors = [];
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

const setFile = async (w, input, name, text) => { const f = new w.File([text], name, {type: ''}); Object.defineProperty(input, 'files', {value: [f], configurable: true}); input.dispatchEvent(new w.Event('change', {bubbles: true})); await sleep(250); };
(async () => {
  let w = boot(); await sleep(200);
  click(w, q(w, '[data-go="1"]')); q(w, '#wName').value = 'Sam';
  click(w, q(w, '#wPay')); await pad(w, '100000');
  click(w, q(w, '[data-go="2"]')); click(w, q(w, '[data-go="3"]')); click(w, q(w, '[data-go="4"]')); click(w, q(w, '#wDone')); await sleep(150);
  let S = w.__envelopes.S;
  assert(S.bank && S.bank.bal === null && S.settings.favAmt === 2000, 'new state has an empty bank and $20 favorites');
  assert(q(w, '#bankBtn').textContent.includes('Add your bank balance'), 'bank chip invites you to add a balance');
  const favs = qa(w, '#favs .fav');
  assert(favs.length === 4 && q(w, '#favs .fv-add').textContent === '+$20', 'favorites strip shows 4 envelopes with +$20');
  // no bank set: favorites add counts as new money
  const fid = favs[0].dataset.id, fe = () => S.envelopes.find(e => e.id === fid);
  const b0 = fe().bal; click(w, favs[0].querySelector('.fv-add')); await sleep(1200);
  assert(fe().bal === b0 + 2000 && S.tx[0].kind === 'income', 'tapping +$20 adds $20');
  click(w, q(w, '#toast .tact')); await sleep(100);
  assert(fe().bal === b0, 'Undo takes the $20 back');
  click(w, q(w, `#favs .fav[data-id="${fid}"] .fv-main`)); await sleep(400);
  assert(q(w, '#qSpend') && q(w, '#qAdd'), 'tapping a favorite name opens its quick sheet');
  click(w, q(w, '#sheetWrap .x') || q(w, '.sheet .x')); await sleep(400);
  // type the bank balance: $1,000; nothing in envelopes yet
  click(w, q(w, '#bankBtn')); await sleep(300);
  click(w, q(w, '#bType')); await pad(w, '100000'); await sleep(300);
  assert(S.bank.bal === 100000 && S.bank.src === 'typed', 'typed a $1,000 bank balance');
  assert(q(w, '#bLock'), 'bank sheet offers a passcode while it is off');
  assert(q(w, '#bankBtn').textContent.includes('Bank $1,000.00') && q(w, '#bankBtn').textContent.includes('$1,000.00 not in envelopes yet'), 'bank chip shows balance and what is not in envelopes');
  click(w, q(w, '.sheet .x')); await sleep(400);
  // payday of $1,200 is more than the bank has
  click(w, q(w, '#paydayBtn')); await sleep(300);
  for (let i = 0; i < 8; i++) click(w, qa(w, '#sheet .keypad button').find(b => b.dataset.k === '⌫'));
  await keys(w, '120000');
  assert(q(w, '#pNext').disabled && q(w, '.bankwarn') && q(w, '.bw-t').textContent.includes('bank says no'), 'payday over the bank balance is stopped with a warning');
  click(w, q(w, '[data-bw="use"]'));
  assert(q(w, '#kAmt').textContent === '$1,000.00' && !q(w, '#pNext').disabled && !q(w, '.bankwarn'), 'Use $1,000 fixes the amount');
  click(w, q(w, '#pNext')); click(w, q(w, '[data-q="plan"]')); click(w, q(w, '#pGo')); await sleep(3500);
  const inApp = () => S.envelopes.reduce((a, e) => a + e.bal, 0) + S.cash;
  assert(inApp() === 100000, 'payday put the full $1,000 in');
  assert(q(w, '#bankBtn').textContent.includes('Every dollar has a job'), 'bank chip says every dollar has a job');
  // quick sheet: new money is capped at 0 now
  const g = S.envelopes[0], gEl = () => q(w, `#envGrid .env[data-id="${g.id}"]`);
  click(w, gEl()); await sleep(400);
  if (q(w, '#qSrc [data-s="new"]')) click(w, q(w, '#qSrc [data-s="new"]'));
  await keys(w, '500');
  assert(q(w, '#qAdd').disabled && q(w, '.bankwarn'), 'quick add of new money is stopped when the bank has nothing extra');
  click(w, q(w, '.sheet .x')); await sleep(400);
  // favorites +$20 with no loose cash and no bank room
  const cash = S.cash; S.cash = 0; S.envelopes[1].bal += cash;
  const fb = S.envelopes.find(e => e.id === qa(w, '#favs .fav')[0].dataset.id).bal;
  click(w, qa(w, '#favs .fv-add')[0]); await sleep(400);
  assert(S.envelopes.find(e => e.id === qa(w, '#favs .fav')[0].dataset.id).bal === fb && q(w, '#toast').textContent.includes('bank says no'), '+$20 says the bank says no');
  // spending lowers the bank estimate, and the cap follows
  S.bank.asOf = new Date(Date.now() - 60000).toISOString();
  w.__envelopes.doSpend(g.id, 3000, 'Test'); await sleep(50);
  click(w, q(w, '#bankBtn')); await sleep(300);
  assert(q(w, '#bAmt').textContent === '$970.00', 'spending $30 here lowers the bank estimate to $970');
  click(w, q(w, '.sheet .x')); await sleep(400);
  // hold to pour: capped right away
  const gb = g.bal;
  ptr(w, gEl(), 'pointerdown'); await sleep(900);
  assert(q(w, '.pour-bubble.capped'), 'pouring with no room shows the bank limit bubble');
  ptr(w, w.document, 'pointerup'); await sleep(700);
  assert(g.bal === gb && S.tx[0].note === 'Test', 'a capped pour records nothing');
  // CSV import (Wells Fargo style, no header)
  click(w, q(w, '#bankBtn')); await sleep(300);
  const csv = '"12/10/2026","-45.12","*","","PURCHASE AUTHORIZED ON 12/09 SAFEWAY #1234 CARD 5678"\n"12/12/2026","1200.00","*","","PAYROLL DEPOSIT ACCT 99887766"\n';
  await setFile(w, q(w, '#bankFile'), 'Checking1.csv', csv); await sleep(300);
  assert(q(w, '#pad').classList.contains('on') && q(w, '#padSub').textContent.includes('2 bank entries'), 'CSV import reads 2 entries and asks for the balance');
  await pad(w, '150000'); await sleep(300);
  assert(S.bank.bal === 150000 && S.bank.tx.length === 2, 'CSV import saved 2 entries and the typed balance');
  const allDesc = S.bank.tx.map(t => t.desc).join(' ');
  assert(!/5678|99887766|1234/.test(allDesc) && allDesc.includes('••••') && allDesc.includes('SAFEWAY'), 'card and account numbers are masked: ' + allDesc);
  assert(S.bank.tx[0].amt === 120000 && S.bank.tx[1].amt === -4512, 'amounts read right and newest first');
  setFile(w, q(w, '#bankFile'), 'Checking1.csv', csv); await sleep(300); await pad(w, '150000'); await sleep(200);
  assert(S.bank.tx.length === 2, 'bringing in the same file again adds no duplicates');
  // QFX import with a balance
  const qfx = `OFXHEADER:100\nDATA:OFXSGML\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>121000248<ACCTID>1234567890<ACCTTYPE>CHECKING</BANKACCTFROM><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261214120000.000<TRNAMT>-20.00<FITID>abc1<NAME>SHELL OIL 5544<MEMO>gas</STMTTRN><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261215120000.000<TRNAMT>-9.99<FITID>abc2<NAME>NETFLIX</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>1300.50<DTASOF>20261215200000.000</LEDGERBAL><AVAILBAL><BALAMT>1250.25<DTASOF>20261215200000.000</AVAILBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  click(w, q(w, '#bankBtn')); await sleep(300);
  setFile(w, q(w, '#bankFile'), 'Checking1.qfx', qfx); await sleep(400);
  assert(S.bank.bal === 125025 && S.bank.src === 'file', 'QFX import used the available balance $1,250.25');
  assert(S.bank.tx.length === 4 && !JSON.stringify(S.bank).includes('1234567890') && !JSON.stringify(S.bank).includes('121000248'), 'QFX added 2 entries and kept no account or routing number');
  assert(q(w, '.banktx') && qa(w, '.btx').length === 4, 'bank sheet lists the activity');
  // bad file
  setFile(w, q(w, '#bankFile'), 'cat.txt', 'hello there'); await sleep(300);
  assert(q(w, '#toast').textContent.includes("doesn't look like a bank"), 'a random file is refused');
  // charges to sort: today's entries
  const today = new Date(); const md = `${String(today.getMonth() + 1).padStart(2, '0')}/${String(today.getDate()).padStart(2, '0')}/${today.getFullYear()}`;
  const csv2 = `"${md}","-12.34","*","","TACO BELL 0099"\n"${md}","-30.00","*","","SAFEWAY STORE"\n"${md}","300.00","*","","ZELLE FROM FRIEND"\n`;
  await setFile(w, q(w, '#bankFile'), 'Checking2.csv', csv2); await sleep(300);
  await pad(w, '500000'); await sleep(400);
  assert(q(w, '#sCard') && q(w, '#sheet .sub').textContent.includes('3 to go'), 'after the import, 3 new bank entries wait to be sorted');
  const Sx = () => w.__envelopes.S;
  const tgt = Sx().envelopes[3];
  for (let i = 0; i < 3; i++) {
    const a = q(w, '#sCard .bca').textContent;
    if (a === '-$12.34') { const b = tgt.bal; click(w, q(w, `#sGrid .pick[data-id="${tgt.id}"]`)); await sleep(300);
      assert(tgt.bal === b - 1234 && Sx().tx[0].bk && Sx().tx[0].kind === 'spend', 'tapping an envelope takes the $12.34 charge out of it'); }
    else if (a === '-$30.00') { assert(q(w, '#sMatch') && q(w, '.bmatch').textContent.includes('Test'), 'the $30 charge is matched to the $30 you logged'); const n = Sx().tx.length; click(w, q(w, '#sMatch')); await sleep(200);
      assert(Sx().tx.length === n, 'matching it up adds no second spend'); }
    else if (a === '+$300.00') { const c = Sx().cash; click(w, q(w, '#sLoose')); await sleep(300);
      assert(Sx().cash === c + 30000, 'the $300 deposit went to loose cash'); }
    else throw new Error('unexpected card ' + a);
  }
  await sleep(300);
  assert(q(w, '#toast').textContent.includes('All sorted') && !q(w, '#bankBtn').classList.contains('todo'), 'all sorted, and the bank chip is back to normal');
  assert(q(w, '#bankBtn').textContent.includes('Bank $5,000.00'), 'sorted bank charges are not counted twice against the bank balance');
  // undo the deposit and the charge: they come back to sort
  const dep = Sx().tx.find(t => t.bk && t.kind === 'income'), chg = Sx().tx.find(t => t.bk && t.kind === 'spend');
  w.__envelopes.undoTx(dep); w.__envelopes.undoTx(chg); w.document.dispatchEvent(new w.Event('visibilitychange')); await sleep(100);
  assert(q(w, '#bankBtn').textContent.includes('2 to sort'), 'undoing them puts 2 back to sort');
  click(w, q(w, '#bankBtn')); await sleep(300);
  for (let i = 0; i < 2; i++) {
    const a = q(w, '#sCard .bca').textContent;
    if (a === '-$12.34') { click(w, q(w, '#sGrid .pick[data-id="loose"]')); await sleep(300); }
    else { click(w, q(w, '#sPay')); await sleep(500);
      assert(q(w, '#kAmt').textContent === '$300.00', 'Payday opens with the $300 from the bank'); click(w, q(w, '#pNext')); click(w, q(w, '#pGo')); await sleep(3500);
      assert(Sx().tx[0].kind === 'payday' && Sx().tx[0].bk && Sx().tx[0].amt === 30000, 'the payday is linked to the bank deposit'); }
  }
  await sleep(800);
  assert(!q(w, '#bankBtn').classList.contains('todo'), 'nothing left to sort');
  click(w, q(w, '#bankBtn')); await sleep(300);
  assert(q(w, '#bType') && qa(w, '.btx.sorted').length === 2 && qa(w, '.btx.skipped').length === 1, 'bank list marks sorted and matched entries');
  // cap off
  click(w, q(w, '#bCap')); await sleep(200);
  assert(S.bank.cap === false, 'bank limit can be turned off');
  click(w, q(w, '#bCap')); await sleep(200);
  click(w, q(w, '.sheet .x')); await sleep(400);
  // More tab settings
  click(w, q(w, '#tabs [data-view="more"]')); await sleep(200);
  click(w, q(w, '[data-a="favamt"]'));
  assert(S.settings.favAmt === 5000, 'favorites amount cycles to $50');
  click(w, q(w, '[data-a="startq"]'));
  assert(S.settings.startQuick === true, 'start on Quick add turned on');
  await sleep(1500);
  // reload: opens Quick add, data kept
  w.close(); w = boot(); await sleep(1200); S = w.__envelopes.S;
  assert(S.bank.bal === 500000 && S.bank.tx.length === 7 && S.bank.tx.filter(t => t.s === 'skip').length === 1 && S.tx.filter(t => t.bk && !t.undone).length === 2 && S.settings.startQuick, 'bank info and settings survive a reload');
  assert(q(w, '#qpGrid'), 'app opens straight to Quick add');
  assert(q(w, '#favs .fv-add').textContent === '+$50', 'favorites show +$50 after reload');
  // quick pick: bank room is 1250.25 - 970 = 280.25
  await keys(w, '2000');
  const p0 = S.envelopes[2], pb0 = p0.bal;
  click(w, q(w, `#qpGrid .pick[data-id="${p0.id}"]`)); await sleep(2500);
  assert(p0.bal === pb0 + 2000, 'Quick add puts $20 into the tapped envelope');
  w.close();
  // ?quick=1 opens quick add even with the setting off
  const keep = w;
  const dom2 = new JSDOM(html, {url: 'http://example.test/envelopes/?quick=1', runScripts: 'outside-only', pretendToBeVisual: true});
  const w2 = dom2.window; Object.assign(w2, {indexedDB, TextEncoder, IDBKeyRange}); Object.defineProperty(w2, 'crypto', {value: require('crypto').webcrypto});
  w2.Element.prototype.animate = function () { return {finished: Promise.resolve(), cancel() {}}; }; w2.Element.prototype.getAnimations = () => []; w2.Element.prototype.scrollIntoView = () => {}; w2.scrollTo = () => {};
  w2.addEventListener('error', e => errors.push(e.error || e.message));
  w2.eval(js); await sleep(1200);
  w2.__envelopes.S.settings.startQuick = false;
  assert(q(w2, '#qpGrid') && w2.location.search === '', 'the ?quick=1 link opens Quick add and tidies the address');
  // forget
  click(w2, q(w2, '.sheet .x')); await sleep(400);
  click(w2, q(w2, '#bankBtn')); await sleep(300);
  click(w2, q(w2, '#bForget')); click(w2, q(w2, '#bForget')); await sleep(200);
  assert(w2.__envelopes.S.bank.bal === null && w2.__envelopes.S.bank.tx.length === 0, 'Forget my bank info clears it');
  const n = w2.__envelopes.normalize({envelopes: [], bank: {bal: '12.7', tx: [{d: '2026-12-01', amt: 5, desc: 'CARD 4444555566667777'}]}});
  assert(n.bank.bal === 13 && n.bank.tx[0].desc === 'CARD ••••', 'normalize cleans bank data from a backup');
  console.log('errors:', errors.filter(e => !String(e && e.message || e).includes('Not implemented')).map(e => String(e && e.stack || e)).join('\n') || 'none');
  process.exit(0);
})().catch(e => { console.log(e); console.log('errors:', errors.map(String).join('\n')); process.exit(1); });
