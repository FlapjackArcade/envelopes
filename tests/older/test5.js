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

const DEMO_URL = 'https://bridge.simplefin.org/simplefin/claim/demo';
const now = Math.floor(Date.now() / 1000), day = 86400;
const accountsJSON = {errlist:[], connections:[{conn_id:'c1', name:'Wells Fargo', org_id:'wf', sfin_url:'https://x'}], accounts:[
  {id:'sav1', name:'Way2Save Savings 1234567890', conn_id:'c1', currency:'USD', balance:'5000.00', 'balance-date':now, transactions:[]},
  {id:'chk1', name:'Everyday Checking 9876543210', conn_id:'c1', currency:'USD', balance:'1500.00', 'available-balance':'1234.56', 'balance-date':now - 3600, transactions:[
    {id:'t1', posted:now - day, amount:'-42.10', description:'SAFEWAY #1234 CARD 4444333322221111'},
    {id:'t2', posted:now - 2 * day, amount:'800.00', description:'PAYROLL ACME'},
    {id:'t3', posted:0, pending:true, amount:'-9.99', description:'PENDING THING'}]}]};
function mockOK() {
  fetchMock = async (url, opt = {}) => {
    calls.push({url, opt});
    if (url === DEMO_URL || url === 'https://bridge.simplefin.org/simplefin/claim/REALTOKEN') return {ok:true, status:200, text:async () => 'https://user%40x:p%3Ass@bridge.simplefin.org/simplefin'};
    if (url.startsWith('https://bridge.simplefin.org/simplefin/accounts?')) return {ok:true, status:200, json:async () => JSON.parse(JSON.stringify(accountsJSON))};
    return {ok:false, status:404, text:async () => ''};
  };
}

const dayS = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const T = n => Math.floor((Date.now() - n * day * 1000) / 1000);
accountsJSON.accounts[1].transactions = [
  {id:'a1', posted:T(3), amount:'-100.00', description:'PURCHASE AUTHORIZED ON 12/13 OPENAI *CHATGPT SUBSCR HTTPSOPENAI.C CA S1234567890 CARD 4321'},
  {id:'a2', posted:T(33), amount:'-100.00', description:'PURCHASE AUTHORIZED ON 11/13 OPENAI *CHATGPT SUBSCR HTTPSOPENAI.C CA S9876543210 CARD 4321'},
  {id:'a3', posted:T(10), amount:'-15.49', description:'RECURRING PAYMENT AUTHORIZED ON 12/06 NETFLIX.COM CA S5555555555 CARD 4321'},
  {id:'a4', posted:T(5), amount:'-62.17', description:'PURCHASE AUTHORIZED ON 12/11 SAFEWAY #1234 ANYTOWN US'},
  {id:'a5', posted:T(20), amount:'-40.00', description:'PURCHASE AUTHORIZED ON 11/26 SHELL OIL 5744 ANYTOWN US'},
  {id:'a6', posted:T(2), amount:'900.00', description:'ACME PAYROLL'}];
accountsJSON.accounts[1]['available-balance'] = '400.00';
accountsJSON.accounts[1]['balance-date'] = Math.floor(Date.now() / 1000) + 60;
(async () => {
  let w = boot(); await sleep(200);
  click(w, q(w, '[data-go="1"]')); q(w, '#wName').value = 'Sam';
  click(w, q(w, '#wPay')); await pad(w, '100000');
  click(w, q(w, '[data-go="2"]')); click(w, q(w, '[data-go="3"]')); click(w, q(w, '[data-go="4"]')); click(w, q(w, '#wDone')); await sleep(150);
  const E = w.__envelopes, S = E.S;
  assert(E.VERSION === (process.env.VER || '1.9.0'), 'version ' + (process.env.VER || '1.9.0'));
  assert(q(w, '.guide') && qa(w, '.gd-s').length === 4, 'main screen shows the 4-step setup guide');
  // messy start: some money in envelopes, then connect live bank
  E.doPayday(70000, {[S.envelopes[0].id]:30000, [S.envelopes[1].id]:20000}, 'Paycheck'); E.doSpend(S.envelopes[0].id, 5000, 'x');
  mockOK();
  click(w, q(w, '#bankBtn')); await sleep(300); click(w, q(w, '#bLive')); await sleep(300);
  q(w, '#lvTok').value = Buffer.from('https://bridge.simplefin.org/simplefin/claim/REALTOKEN').toString('base64');
  click(w, q(w, '#lvGo')); await sleep(700);
  assert(S.bank.bal === 40000 && S.bank.src === 'live', 'live balance is $400');
  if (q(w, '.sheet .x')) { click(w, q(w, '.sheet .x')); await sleep(400); }
  // fresh start from the guide
  click(w, q(w, '[data-g="fresh"]')); await sleep(300);
  assert(q(w, '#fsGo') && q(w, '.fs-list').textContent.includes('$400.00'), 'fresh start says loose cash becomes $400');
  click(w, q(w, '#fsGo')); await sleep(50);
  assert(S.envelopes.some(e => e.bal > 0), 'first tap only asks to confirm');
  click(w, q(w, '#fsGo')); await sleep(700);
  assert(S.envelopes.every(e => e.bal === 0) && S.cash === 40000 && S.tx.length === 0, 'fresh start: envelopes $0, loose cash $400, history cleared');
  assert(S.envelopes.length >= 4 && S.freshAt, 'envelopes themselves stay');
  assert(S.bank.tx.every(t => t.s === 'skip'), 'old bank charges count as done');
  assert(!q(w, '#bankBtn').textContent.includes('to sort'), 'nothing waits to be sorted after a fresh start');
  assert(q(w, '[data-g="fresh"]').classList.contains('done'), 'guide ticks Fresh start');
  // find bills (90-day fetch)
  calls.length = 0;
  click(w, q(w, '[data-g="bills"]')); await sleep(800);
  assert(calls.some(c => c.url.includes('accounts?')), 'finding bills reads 90 days from SimpleFIN');
  const start = +new URL(calls.find(c => c.url.includes('accounts?')).url).searchParams.get('start-date');
  assert(Date.now() / 1000 - start > 89 * day, 'it asks for 90 days');
  const names = qa(w, '.bp .bp-n').map(b => b.value);
  console.log('  spotted:', names.join(', '));
  assert(names.includes('ChatGPT') && names.includes('Netflix'), 'spots ChatGPT (twice) and Netflix (marked recurring)');
  assert(!names.some(n => /Safeway|Shell|Acme/.test(n)), 'one-off charges and deposits are left out');
  qa(w, '.bp .bp-c').forEach(b => click(w, b));
  assert(q(w, '#bpGo').textContent.includes('Make 2 bill envelopes'), 'button counts the picks');
  click(w, q(w, '#bpGo')); await sleep(600);
  const gpt = S.envelopes.find(e => e.name === 'ChatGPT');
  assert(gpt && gpt.bill.amt === 10000 && gpt.emoji === '🤖' && S.envelopes[0].bill, 'ChatGPT becomes a $100 bill envelope at the top');
  assert(gpt.bill.due === new Date(T(3) * 1000).getDate(), 'due day comes from the last charge');
  // rent by hand
  click(w, q(w, '[data-g="bills"]')); await sleep(400);
  const rentChip = qa(w, '#bpMine .chip').find(b => b.textContent.includes('Rent'));
  assert(rentChip, 'bill finder offers to turn the Rent envelope into a bill');
  const rentId = rentChip.dataset.id;
  click(w, rentChip); await sleep(500);
  assert(q(w, '#eName').value === 'Rent', 'it opens the Rent envelope');
  assert(q(w, '#eKind [data-k="bill"]').classList.contains('on') && !q(w, '#eBillF').classList.contains('hidden'), 'Add a bill opens the envelope form set to Monthly bill');
  click(w, q(w, '#eBillAmt')); await pad(w, '120000');
  q(w, '#eDue').value = '1';
  click(w, q(w, '#eSave')); await sleep(500);
  const rent = S.envelopes.find(e => e.id === rentId);
  assert(rent && rent.bill.amt === 120000 && rent.bill.due === 1 && rent.plan === 0, 'rent is a $1,200 bill due the 1st');
  // next payday in 7 days
  click(w, q(w, '[data-g="payday"]')); await sleep(300);
  const np = dayS(Date.now() + 7 * 864e5);
  q(w, '#npd').value = np; click(w, q(w, '#pGo2')); await sleep(400);
  assert(S.nextPayday === np, 'next payday saved');
  // plan sheet
  click(w, q(w, '[data-g="plan"]')); await sleep(300);
  assert(q(w, '.planhead').textContent.includes('in 7 days'), 'plan shows payday in 7 days');
  const rows = qa(w, '.pl');
  assert(rows.length === 3, 'plan lists 3 bills');
  const html = q(w, '.planlist').textContent; console.log('  plan:', html.replace(/\s+/g, ' ').slice(0, 300));
  // which bills are due before payday depends on today's date; cover them
  const cover = q(w, '#plCover');
  const cash0 = S.cash;
  if (cover) { click(w, cover); await sleep(1500); assert(S.cash < cash0 && S.tx.every(t => t.kind === 'move' && t.from === 'loose'), 'cover moves loose cash into bills due before payday'); }
  else console.log('  (no bills due before payday today)');
  // the bill envelope shows its due line
  assert(qa(w, '#envGrid .due-l').length === 3, 'bill envelopes show amount and due date');
  // payday fills bills first
  click(w, q(w, '#paydayBtn')); await sleep(300);
  for (let i = 0; i < 8; i++) click(w, qa(w, '#sheet .keypad button').find(b => b.dataset.k === '⌫'));
  await keys(w, '150000'); click(w, q(w, '#pNext')); await sleep(400);
  const rowsP = qa(w, '#pList .srow'), amtOfRow = id => +q(w, `#pList .srow[data-id="${id}"] .amtbox`).dataset.c;
  const rentAlloc = amtOfRow(rent.id);
  console.log('  payday rent share:', rentAlloc / 100);
  assert(rentAlloc > 0 && rentAlloc <= 120000, 'payday gives rent a share');
  const nonBill = S.envelopes.filter(e => !e.bill);
  assert(q(w, '#pList').previousElementSibling.textContent.includes('bills first'), 'payday explains bills come first');
  click(w, q(w, '#pGo')); await sleep(3000);
  assert(S.nextPayday === np, 'an early paycheck keeps the next payday');
  S.nextPayday = dayS(Date.now()); E.doPayday(1000, {}, 'Paycheck');
  assert(S.nextPayday === dayS(Date.now() + 14 * 864e5), 'a paycheck on payday moves the next one two weeks out');
  // backup keeps bills; normalize keeps them
  const n = E.normalize(JSON.parse(JSON.stringify(S)));
  assert(n.envelopes.find(e => e.name === 'Rent').bill.amt === 120000 && n.nextPayday === S.nextPayday, 'bills and next payday survive a save and load');
  // More has the new entries
  click(w, q(w, '[data-view="more"]')); await sleep(300);
  assert(q(w, '[data-a="plan"]') && q(w, '[data-a="findbills"]') && q(w, '[data-a="fresh"]'), 'More has Bills and payday plan, Find bills, Fresh start');
  click(w, q(w, '[data-a="plan"]')); await sleep(300);
  assert(qa(w, '.pl').length === 3, 'plan opens from More');
  // turning Netflix back into spending money removes the bill
  click(w, qa(w, '.pl').find(b => b.textContent.includes('Netflix'))); await sleep(500);
  click(w, q(w, '#eKind [data-k="env"]')); click(w, q(w, '#eSave')); await sleep(500);
  assert(!S.envelopes.find(e => e.name === 'Netflix').bill, 'a bill can go back to spending money');
  // a bill due before payday can be covered from loose cash
  const tmr = new Date(Date.now() + 864e5).getDate();
  const ph = S.envelopes.find(e => !e.bill); ph.bill = {amt:4500, due:tmr}; ph.bal = 1000; S.cash = 10000; S.nextPayday = dayS(Date.now() + 5 * 864e5);
  click(w, q(w, '[data-view="more"]')); await sleep(200); click(w, q(w, '[data-a="plan"]')); await sleep(300);
  assert(q(w, '.planhead').textContent.includes('$35.00'), 'plan shows $35 due before payday');
  click(w, q(w, '#plCover')); await sleep(1500);
  assert(ph.bal === 4500 && S.cash === 6500, 'Cover moves $35 from loose cash into the bill');
  // hide the guide
  click(w, q(w, '[data-view="env"]')); await sleep(300);
  if (q(w, '[data-g="hide"]')) { click(w, q(w, '[data-g="hide"]')); await sleep(200); }
  assert(!q(w, '.guide'), 'the setup guide can be hidden');
  console.log('errors:', errors.filter(e => !String(e && e.message || e).includes('Not implemented')).map(e => String(e && e.stack || e)).join('\n') || 'none');
  process.exit(0);
})().catch(e => { console.log(e); console.log('errors:', errors.map(String).join('\n')); process.exit(1); });
