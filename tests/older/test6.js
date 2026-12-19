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
let id = 0; const tx = (n, amt, desc) => ({id:'x' + (id++), posted:T(n), amount:amt, description:desc});
accountsJSON.accounts[1].transactions = [
  // ChatGPT four times a month apart, amounts close together (tax changes) -> one suggestion
  tx(5, '-100.00', 'PURCHASE AUTHORIZED ON 12/11 OPENAI *CHATGPT SUBSCR HTTPSOPENAI.C CA S386347201234567 CARD 4321'),
  tx(35, '-100.00', 'PURCHASE AUTHORIZED ON 11/11 OPENAI *CHATGPT SUBSCR HTTPSOPENAI.C CA S386347209876543 CARD 4321'),
  tx(65, '-98.50', 'PURCHASE AUTHORIZED ON 10/12 OPENAI *CHATGPT SUBSCR HTTPSOPENAI.C CA S386347201111111 CARD 4321'),
  tx(66, '-20.00', 'PURCHASE AUTHORIZED ON 10/11 OPENAI *CHATGPT PLUS HTTPSOPENAI.C CA S386347202222222 CARD 4321'),
  // Verizon monthly, different reference numbers each time
  tx(9, '-85.33', 'VERIZON WIRELESS PAYMENTS 121524 1234567890 SAMPLE NAME'),
  tx(40, '-85.33', 'VERIZON WIRELESS PAYMENTS 111524 2234567890 SAMPLE NAME'),
  // APS varies with the weather
  tx(12, '-142.18', 'APS ELECTRIC PMT 120424 123456789 SAMPLE NAME'),
  tx(43, '-98.77', 'APS ELECTRIC PMT 110324 123456789 SAMPLE NAME'),
  // gas station roughly monthly: not a bill
  tx(3, '-45.00', 'PURCHASE AUTHORIZED ON 12/13 SHELL OIL 57444212 ANYTOWN US S304336789123 CARD 4321'),
  tx(33, '-44.00', 'PURCHASE AUTHORIZED ON 11/13 SHELL OIL 57444212 ANYTOWN US S304336789444 CARD 4321'),
  // one-off
  tx(14, '-310.00', 'PURCHASE AUTHORIZED ON 12/02 BEST BUY 00123 TEMPE AZ S12345678 CARD 4321'),
  // a mystery monthly charge with an unclear name
  tx(8, '-12.99', 'PURCHASE AUTHORIZED ON 12/08 DLR*ACME SVCS 800-555-0100 DE S12345678 CARD 4321'),
  tx(38, '-12.99', 'PURCHASE AUTHORIZED ON 11/08 DLR*ACME SVCS 800-555-0100 DE S12345679 CARD 4321')];
accountsJSON.accounts[1]['available-balance'] = '400.00';
(async () => {
  let w = boot(); await sleep(200);
  click(w, q(w, '[data-go="1"]')); q(w, '#wName').value = 'Sam';
  click(w, q(w, '#wPay')); await pad(w, '100000');
  click(w, q(w, '[data-go="2"]')); click(w, q(w, '[data-go="3"]')); click(w, q(w, '[data-go="4"]')); click(w, q(w, '#wDone')); await sleep(150);
  const E = w.__envelopes, S = E.S;
  mockOK();
  click(w, q(w, '#bankBtn')); await sleep(300); click(w, q(w, '#bLive')); await sleep(300);
  q(w, '#lvTok').value = Buffer.from('https://bridge.simplefin.org/simplefin/claim/REALTOKEN').toString('base64');
  click(w, q(w, '#lvGo')); await sleep(700);
  if (q(w, '.sheet .x')) { click(w, q(w, '.sheet .x')); await sleep(400); }
  click(w, q(w, '[data-g="bills"]')); await sleep(900);
  assert(qa(w, '.common .cb').length === 15, 'bill screen starts with 14 common bills plus Something else');
  const rows = qa(w, '.bp'), names = rows.map(r => q(w, '.bp-n') && r.querySelector('.bp-n').value);
  console.log('  spotted:', names.join(' | '));
  assert(names.filter(n => /ChatGPT/.test(n)).length === 1, 'four close ChatGPT charges become one suggestion');
  assert(names.includes('Verizon') && names.includes('APS electric'), 'clean names: Verizon, APS electric');
  assert(!names.some(n => /Shell|Best Buy/i.test(n)), 'gas and one-off purchases are left out');
  const gptRow = rows.find(r => r.querySelector('.bp-n').value === 'ChatGPT');
  assert(gptRow.querySelector('small').textContent.includes('$100.00') && gptRow.querySelector('small').textContent.includes('every month'), 'ChatGPT shows $100 every month');
  assert(/OPENAI/.test(gptRow.querySelector('.bp-raw').textContent) && !/\d{4}/.test(gptRow.querySelector('.bp-raw').textContent), 'bank text shows small underneath, with numbers hidden');
  const apsRow = rows.find(r => r.querySelector('.bp-n').value === 'APS electric');
  assert(apsRow.textContent.includes('varies'), 'APS shows that it varies');
  // mystery: rename it, then hide another
  const acme = rows.find(r => /Acme/i.test(r.querySelector('.bp-n').value));
  assert(acme, 'mystery monthly charge is offered: ' + (acme && acme.querySelector('.bp-n').value));
  const inp = acme.querySelector('.bp-n'); inp.value = 'Kids game pass'; inp.dispatchEvent(new w.Event('change', {bubbles:true}));
  click(w, apsRow.querySelector('.bp-x')); await sleep(300);
  assert(S.billIgnore.length === 1, 'Not a bill is remembered');
  // pick ChatGPT and the renamed one
  click(w, gptRow.querySelector('.bp-c')); click(w, acme.querySelector('.bp-c'));
  click(w, q(w, '#bpGo')); await sleep(600);
  assert(S.envelopes.find(e => e.name === 'Kids game pass' && e.bill && e.bill.amt === 1299), 'renamed bill is made with its new name');
  assert(S.envelopes.find(e => e.name === 'ChatGPT' && e.bill.amt === 10000), 'ChatGPT bill made at $100');
  // reopen: APS hidden, made ones gone, rename kept for next time
  click(w, q(w, '[data-view="more"]')); await sleep(200); click(w, q(w, '[data-a="findbills"]')); await sleep(600);
  const names2 = qa(w, '.bp .bp-n').map(i => i.value);
  assert(!names2.includes('APS electric') && !names2.includes('ChatGPT') && !names2.includes('Kids game pass') && names2.includes('Verizon'), 'hidden and made bills stay away; Verizon still offered');
  // quick path: tap Rent (there's already a Rent envelope from setup), type amount, pick day
  const rentBtn = qa(w, '.common .cb').find(b => b.dataset.n === 'Rent');
  click(w, rentBtn); await sleep(500);
  await pad(w, '140000'); await sleep(400);
  assert(q(w, '.daygrid') && qa(w, '.daygrid button').length === 31, 'then a day picker with 31 days');
  click(w, qa(w, '.daygrid button')[0]); await sleep(600);
  const rents = S.envelopes.filter(e => e.name === 'Rent');
  assert(rents.length === 1 && rents[0].bill.amt === 140000 && rents[0].bill.due === 1 && rents[0].plan === 0, 'the existing Rent envelope becomes a $1,400 bill due the 1st');
  assert(q(w, '.common .cb[data-n="Rent"]').classList.contains('done'), 'back on the bill screen, Rent shows a check');
  // phone, new envelope
  click(w, q(w, '.common .cb[data-n="Car insurance"]')); await sleep(500); await pad(w, '9500'); await sleep(400); click(w, qa(w, '.daygrid button')[19]); await sleep(600);
  assert(S.envelopes.find(e => e.name === 'Car insurance' && e.bill.due === 20 && e.emoji === '🚗'), 'Car insurance made in three taps');
  // cancel on the amount goes back to the bill screen
  click(w, q(w, '.common .cb[data-n="Gym"]')); await sleep(500); click(w, q(w, '#pad [data-p="cancel"]') || q(w, '#pad .x') || q(w, '#padBg')); await sleep(500);
  assert(!S.envelopes.find(e => e.name === 'Gym'), 'cancelling makes nothing');
  // survives save and load
  const n = E.normalize(JSON.parse(JSON.stringify(S)));
  assert(n.billIgnore.length === 1 && Object.values(n.billNames).includes('Kids game pass'), 'hidden bills and renames survive a save and load');
  console.log('errors:', errors.filter(e => !String(e && e.message || e).includes('Not implemented')).map(e => String(e && e.stack || e)).join('\n') || 'none');
  process.exit(0);
})().catch(e => { console.log(e); console.log('errors:', errors.map(String).join('\n')); process.exit(1); });
