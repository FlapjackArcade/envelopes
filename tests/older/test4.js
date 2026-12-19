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
(async () => {
  let w = boot(); await sleep(200);
  click(w, q(w, '[data-go="1"]')); q(w, '#wName').value = 'Sam';
  click(w, q(w, '#wPay')); await pad(w, '100000');
  click(w, q(w, '[data-go="2"]')); click(w, q(w, '[data-go="3"]')); click(w, q(w, '[data-go="4"]')); click(w, q(w, '#wDone')); await sleep(150);
  const S = w.__envelopes.S;
  assert(w.__envelopes.VERSION === (process.env.VER || '1.9.0'), 'version ' + (process.env.VER || '1.9.0'));
  click(w, q(w, '#bankBtn')); await sleep(300);
  assert(q(w, '#bLive') && q(w, '#bLive').textContent.includes('Set up'), 'bank sheet offers Live from your bank');
  click(w, q(w, '#bLive')); await sleep(300);
  assert(q(w, '#lvDemo') && q(w, '#lvTok') && q(w, '#lvGo'), 'live sheet has demo, token box and Connect');
  // demo blocked (CORS-style failure)
  click(w, q(w, '#lvDemo')); await sleep(400);
  assert(q(w, '.livebox.bad') && q(w, '.livebox.bad').textContent.includes("couldn't read SimpleFIN"), 'blocked demo explains what happened');
  assert(S.bank.bal === null && !w.localStorage.getItem('envelopes-simplefin'), 'blocked demo saves nothing');
  // demo works
  mockOK(); calls.length = 0;
  click(w, q(w, '#lvDemo')); await sleep(400);
  assert(q(w, '.livebox.ok') && q(w, '.livebox.ok').textContent.includes('It works on your phone'), 'working demo says it works');
  assert(calls[0].url === DEMO_URL && calls[0].opt.method === 'POST', 'demo claims the public demo token');
  const acc = calls[1];
  assert(!acc.url.includes('@') && acc.opt.headers.Authorization === 'Basic ' + Buffer.from('user@x:p:ss').toString('base64'), 'credentials go in the Authorization header, not the address');
  assert(acc.url.includes('version=2') && acc.url.includes('start-date='), 'accounts call asks for version 2 and a start date');
  assert(S.bank.bal === null && !w.localStorage.getItem('envelopes-simplefin'), 'demo saves nothing');
  // a token that is not simplefin is refused before any call
  calls.length = 0;
  q(w, '#lvTok').value = Buffer.from('https://evil.example/claim/x').toString('base64');
  click(w, q(w, '#lvGo')); await sleep(300);
  assert(calls.length === 0 && q(w, '.livebox.bad').textContent.includes("doesn't look like a SimpleFIN setup token"), 'non-SimpleFIN token is refused without calling it');
  // real connect
  q(w, '#lvTok').value = Buffer.from('https://bridge.simplefin.org/simplefin/claim/REALTOKEN').toString('base64');
  click(w, q(w, '#lvGo')); await sleep(600);
  const st = JSON.parse(w.localStorage.getItem('envelopes-simplefin'));
  assert(st && st.url && st.acct === 'chk1', 'connect keeps the access key on the phone and picks checking');
  assert(S.bank.bal === 123456 && S.bank.src === 'live', 'available balance $1,234.56 becomes the bank balance');
  assert(S.bank.tx.length === 2 && !S.bank.tx.some(t => t.desc.includes('PENDING')), 'posted charges come in, pending ones wait');
  assert(S.bank.tx.every(t => !/\d{4}/.test(t.desc)), 'card and account numbers are masked');
  assert(!st.accts.some(a => /\d{4}/.test(a.name)), 'account names keep no account numbers');
  // sort pile opened for new entries (today's setup day covers them? sortFrom is setup day, entries are older)
  const todo = S.bank.tx.filter(t => t.d >= S.bank.sortFrom).length;
  console.log('  (entries on or after setup day:', todo, ')');
  if (q(w, '.sheet .x')) { click(w, q(w, '.sheet .x')); await sleep(400); }
  assert(q(w, '#bankBtn').textContent.includes('$1,234.56'), 'bank chip shows the live balance');
  // the access key is never in the app state or backup
  assert(!JSON.stringify(S).includes('bridge.simplefin.org'), 'access key is not in the app state (so not in backups)');
  // refresh: no duplicates, rate limit
  click(w, q(w, '#bankBtn')); await sleep(300);
  assert(q(w, '#bLive').textContent.includes('Connected'), 'bank sheet shows Connected');
  assert(q(w, '.sub').textContent.includes('SimpleFIN'), 'balance says it came through SimpleFIN');
  click(w, q(w, '#bLive')); await sleep(300);
  assert(qa(w, '.acct').length === 2 && q(w, '.acct.on').dataset.acct === 'chk1', 'two accounts listed, checking picked');
  click(w, q(w, '#lvNow')); await sleep(500);
  assert(S.bank.tx.length === 2, 'updating again adds no duplicates');
  // switch account to savings
  click(w, q(w, '[data-acct="sav1"]')); await sleep(500);
  assert(S.bank.bal === 500000 && JSON.parse(w.localStorage.getItem('envelopes-simplefin')).acct === 'sav1', 'picking savings switches the balance');
  assert(S.bank.tx.length === 0, 'unsorted checking entries leave the pile when switching');
  click(w, q(w, '[data-acct="chk1"]')); await sleep(500);
  // limit
  const o = JSON.parse(w.localStorage.getItem('envelopes-simplefin')); o.calls = Array.from({length:20}, () => Date.now()); w.localStorage.setItem('envelopes-simplefin', JSON.stringify(o));
  calls.length = 0; click(w, q(w, '#lvNow')); await sleep(400);
  assert(calls.length === 0, 'stops after 20 updates a day');
  // denied
  const o2 = JSON.parse(w.localStorage.getItem('envelopes-simplefin')); o2.calls = []; w.localStorage.setItem('envelopes-simplefin', JSON.stringify(o2));
  fetchMock = async () => ({ok:false, status:403});
  click(w, q(w, '#lvNow')); await sleep(400);
  assert(q(w, '.livebox.bad') && q(w, '.livebox.bad').textContent.includes('turned the connection down'), 'turned-down connection is explained');
  mockOK();
  // auto refresh on resume after 4 hours
  const o3 = JSON.parse(w.localStorage.getItem('envelopes-simplefin')); o3.tried = Date.now() - 5 * 3600e3; w.localStorage.setItem('envelopes-simplefin', JSON.stringify(o3));
  calls.length = 0;
  Object.defineProperty(w.document, 'hidden', {configurable:true, get:() => false});
  w.document.dispatchEvent(new w.Event('visibilitychange')); await sleep(400);
  assert(calls.length === 1, 'opening the app after 4 hours updates once');
  w.document.dispatchEvent(new w.Event('visibilitychange')); await sleep(300);
  assert(calls.length === 1, 'opening again right away does not update');
  // a new charge today lands in the sort pile
  accountsJSON.accounts[1].transactions.push({id:'t4', posted:now, amount:'-15.00', description:'SHELL OIL'});
  const o4 = JSON.parse(w.localStorage.getItem('envelopes-simplefin')); o4.calls = []; w.localStorage.setItem('envelopes-simplefin', JSON.stringify(o4));
  click(w, q(w, '#lvNow')); await sleep(500);
  assert(S.bank.tx.length === 3 && q(w, '#bankBtn').textContent.includes('1 to sort'), "today's new charge waits in the sort pile");
  // disconnect
  click(w, q(w, '#lvOff')); click(w, q(w, '#lvOff')); await sleep(400);
  assert(!w.localStorage.getItem('envelopes-simplefin') && S.bank.src !== 'live', 'Disconnect removes the access key');
  console.log('errors:', errors.filter(e => !String(e && e.message || e).includes('Not implemented')).map(e => String(e && e.stack || e)).join('\n') || 'none');
  process.exit(0);
})().catch(e => { console.log(e); console.log('errors:', errors.map(String).join('\n')); process.exit(1); });
