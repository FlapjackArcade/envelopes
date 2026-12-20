// Envelopes 1.11.0 payday rules test (rules switched on in the test copy). Fictional amounts only.
const {JSDOM} = require('jsdom');
const fs = require('fs'), path = require('path');
const dir = process.argv[2];
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace('<script src="core.js"></script>', '').replace('<script src="app.js"></script>', '');
const core = fs.readFileSync(path.join(dir, 'core.js'), 'utf8');
const js = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
let pass = 0; const errors = [];
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); pass++; console.log('ok -', m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let NOW = Date.parse('2026-12-05T10:00:00');
function boot(stateJSON, features = {payRules:true}) {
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
  if (features) w.__envelopesFeatures = features; // Payday Rules ship switched off; this test turns them on in its own copy
  w.eval(core); w.eval(js);
  return w;
}
const q = (w, s, r) => (r || w.document).querySelector(s);
const qa = (w, s) => Array.from(w.document.querySelectorAll(s));
const click = (w, el) => { if (!el) throw new Error('missing element'); el.dispatchEvent(new w.MouseEvent('click', {bubbles:true})); };
const keys = (w, str) => { for (const ch of str) click(w, qa(w, '#sheet .keypad button').find(b => b.dataset.k === ch)); };
const pad = async (w, str) => { await sleep(20); for (let i = 0; i < 10; i++) click(w, qa(w, '#pad .keypad button').find(b => b.dataset.k === '⌫')); for (const ch of str) click(w, qa(w, '#pad .keypad button').find(b => b.dataset.k === ch)); click(w, q(w, '#pad [data-p="done"]')); await sleep(20); };
const cents = el => Math.round(parseFloat(el.textContent.replace(/[^0-9.-]/g, '')) * 100);
const row = (w, id) => q(w, `#pList .srow[data-id="${id}"]`);

// fictional starting state
const E = (id, name, emoji, plan, bal, bill) => ({id, name, emoji, color:'#ffd166', plan, bal, createdAt:1, updatedAt:1, ...(bill ? {bill} : {})});
const start = {v:1, setupDone:true, name:'Test', period:'biweekly', usualPay:140000, cash:2000, nextPayday:'2026-12-05', lastPayday:'2026-11-21T17:00:00.000Z',
  envelopes:[E('rent', 'Rent', '🏠', 0, 30000, {amt:120000, due:1}), E('phone', 'Phone', '📱', 0, 0, {amt:6000, due:10}),
    E('groc', 'Groceries', '🛒', 15000, 4000), E('gas', 'Gas', '⛽', 6000, 1000), E('fun', 'Fun', '🎉', 3000, 0),
    E('kids', 'Kids', '🧸', 5000, 0), E('move', 'Moving fund', '🏡', 25000, 0)],
  tx:[], settings:{sound:false, motion:'calm', pin:null, hideGuide:true}, bank:{bal:null}, createdAt:1, updatedAt:1};

(async () => {
  let w = boot(JSON.stringify(start)); await sleep(250);
  let A = w.__envelopes, S = A.S;
  assert(A.VERSION === '1.14.0', 'version is 1.14.0');
  assert(S.envelopes.length === 7 && S.payRules === null, 'fictional state loaded, no rules saved yet');

  // 1. default rules: each envelope's own plan, bills as bills, Moving fund found as the $500 goal
  const R = A.rulesNow();
  assert(R.goal && R.goal.id === 'move' && R.goal.monthly === 50000, 'Moving fund is picked up as a $500 a month goal by default');
  assert(R.by.groc.t === 'fixed' && R.by.groc.amt === 15000 && R.by.rent.t === 'bill', 'defaults follow each envelope\'s plan and bills');

  // 2. proposal for a $1,400 paycheck on Dec 5 (next paycheck Dec 19, so 2 left in December)
  const g = A.goalShare(R.goal, '2026-12-05');
  assert(g.pays === 2 && g.want === 25000, 'goal is spread over the 2 paychecks left in December: $250 now');
  let P = A.proposeSplit(140000, R, '2026-12-05');
  const line = id => P.lines.find(l => l.id === id);
  // rent: needs 120000-30000=90000, due Jan 1, paydays Dec 5 & Dec 19 -> 45000 now
  assert(line('rent').amt === 45000, 'rent due Jan 1 gets half of the $900 still needed ($450)');
  // phone due Dec 10, before next payday -> all $60
  assert(line('phone').amt === 6000 && /all of it now/.test(line('phone').why), 'phone due Dec 10, before next payday, gets all $60');
  assert(P.lines[0].id === 'phone' && P.lines[1].id === 'rent' && P.lines[2].id === 'move', 'order: bills soonest first, then moving fund');
  assert(line('groc').amt === 15000 && line('gas').amt === 6000 && line('fun').amt === 3000 && line('kids').amt === 5000, 'fixed amounts from plans');
  const used = Object.values(P.alloc).reduce((a, b) => a + b, 0);
  assert(used + P.left === 140000 && P.left === 140000 - 6000 - 45000 - 25000 - 29000 && P.short === 0, `remainder $${P.left / 100} goes to loose cash, nothing short`);

  // 3. short paycheck: priority order, never negative
  P = A.proposeSplit(60000, R, '2026-12-05');
  assert(P.left === 0 && P.alloc.phone === 6000 && P.alloc.rent === 45000 && P.alloc.move === 9000 && P.alloc.groc === 0, 'a $600 paycheck covers bills first, then the moving fund gets the last $90');
  assert(P.short === 25000 - 9000 + 29000 && P.lines.every(l => l.amt >= 0), 'short amount is reported and no envelope goes negative');

  // 4. opening the payday screen changes nothing
  const before = JSON.stringify(S);
  click(w, q(w, '#paydayBtn')); await sleep(30);
  assert(q(w, '#kAmt').textContent === '$1,400.00', 'payday opens with the usual paycheck filled in');
  click(w, q(w, '#pNext')); await sleep(30);
  assert(q(w, '#sheet h2').textContent === 'Split $1,400.00', 'split screen opens');
  assert(cents(q(w, '.amtbox', row(w, 'move'))) === 25000, 'split screen shows $250 for the moving fund');
  assert(/Goal \$500\.00 a month · \$0\.00 in so far · 2 paychecks left/.test(row(w, 'move').querySelector('small').textContent), 'moving fund row says why');
  assert(qa(w, '#pSum div').length === 3 && cents(qa(w, '#pSum b')[1]) === 25000, 'summary shows bills, moving fund and everything else');
  assert(cents(q(w, '#pLo b')) === 35000, 'leftover line shows the $350 going to loose cash');
  // change kids by hand, then Clear, then back to rules
  click(w, q(w, '.amtbox', row(w, 'kids'))); await pad(w, '8000');
  assert(cents(q(w, '.amtbox', row(w, 'kids'))) === 8000 && /You set this · rule says \$50\.00/.test(row(w, 'kids').querySelector('small').textContent), 'a hand change is marked and shows the rule amount');
  assert(!q(w, '#pKeep').classList.contains('hidden'), 'Keep my changes as rules appears after a change');
  click(w, q(w, '[data-q="clear"]')); await sleep(10);
  assert(qa(w, '#pList .amtbox').every(b => cents(b) === 0 || b.textContent === '$0'), 'Clear empties the proposal');
  click(w, q(w, '[data-q="rules"]')); await sleep(10);
  assert(cents(q(w, '.amtbox', row(w, 'kids'))) === 5000, 'My rules brings the proposal back');
  // rules editor, then back without saving
  click(w, q(w, '[data-q="edit"]')); await sleep(30);
  assert(q(w, '#sheet h2').textContent === '📋 Payday rules', 'Rules opens from the split screen');
  click(w, q(w, '#rBack')); await sleep(30);
  assert(q(w, '#sheet h2').textContent === 'Split $1,400.00', 'Back without saving returns to the split');
  await sleep(200);
  assert(JSON.stringify(S) === before, 'nothing in saved data changed while looking, editing and going back');

  // 5. edit rules: Kids 10% of pay, goal $600, leftover to Fun, save
  click(w, q(w, '[data-q="edit"]')); await sleep(30);
  click(w, q(w, '.rrow[data-id="kids"] [data-t="pct"]')); await sleep(10);
  const pi = q(w, '.rrow[data-id="kids"] .rPct'); pi.value = '10'; pi.dispatchEvent(new w.Event('input', {bubbles:true}));
  click(w, q(w, '#rGoalAmt')); await pad(w, '60000');
  const sel = q(w, '#rLeft'); sel.value = 'fun'; sel.dispatchEvent(new w.Event('change', {bubbles:true}));
  assert(/moving fund \$300\.00/.test(q(w, '#rPrev').textContent), 'rules preview updates: $600 goal means $300 this paycheck');
  const balsBefore = JSON.stringify(S.envelopes.map(e => e.bal)) + S.cash;
  click(w, q(w, '#rSave')); await sleep(50);
  assert(S.payRules && S.payRules.by.kids.t === 'pct' && S.payRules.by.kids.pct === 10 && S.payRules.goal.monthly === 60000 && S.payRules.leftover === 'fun', 'rules are saved');
  assert(JSON.stringify(S.envelopes.map(e => e.bal)) + S.cash === balsBefore, 'saving rules moves no money');
  assert(q(w, '#sheet h2').textContent === 'Split $1,400.00' && cents(q(w, '.amtbox', row(w, 'kids'))) === 14000, 'split reopens with Kids at 10% ($140)');
  P = A.proposeSplit(140000);
  const expectFun = 3000 + P.lines.find(l => l.id === 'fun').amt - 3000;
  assert(P.left === 0 && /left over/.test(P.lines.find(l => l.id === 'fun').why), 'leftover goes to Fun instead of loose cash');

  // 6. confirm the payday
  const pre = {cash:S.cash, bals:Object.fromEntries(S.envelopes.map(e => [e.id, e.bal])), next:S.nextPayday, last:S.lastPayday, usual:S.usualPay, rules:JSON.stringify(S.payRules)};
  const alloc = {...P.alloc};
  click(w, q(w, '#pGo')); await sleep(600);
  assert(S.envelopes.every(e => e.bal === pre.bals[e.id] + (alloc[e.id] || 0)), 'every envelope got exactly the proposed amount');
  assert(S.cash === pre.cash, 'loose cash unchanged because leftover went to Fun');
  assert(S.tx[0].kind === 'payday' && S.tx[0].amt === 140000 && S.nextPayday === '2026-12-19', 'payday logged and next payday moved to Dec 19');
  const toastBtn = q(w, '#toast .tact');
  assert(toastBtn && toastBtn.textContent === 'Undo' && q(w, '#toast').classList.contains('on'), 'Undo shows right after payday');

  // 7. Undo puts everything back
  click(w, toastBtn); await sleep(100);
  assert(S.envelopes.every(e => e.bal === pre.bals[e.id]) && S.cash === pre.cash, 'Undo puts every envelope and loose cash back');
  assert(S.nextPayday === pre.next && S.lastPayday === pre.last && S.usualPay === pre.usual, 'Undo restores next payday, last payday and usual paycheck');
  assert(JSON.stringify(S.payRules) === pre.rules && S.tx[0].undone === true, 'saved rules stay and the payday shows as undone in history');
  assert(A.goalShare(S.payRules.goal, '2026-12-05').put === 0, 'an undone payday doesn\'t count toward the goal');

  // 8. confirm again, then the next payday counts what's in already
  click(w, q(w, '#paydayBtn')); await sleep(30); click(w, q(w, '#pNext')); await sleep(30); click(w, q(w, '#pGo')); await sleep(600);
  assert(S.envelopes.find(e => e.id === 'move').bal === 30000 && S.nextPayday === '2026-12-19', 'second confirm puts $300 in the moving fund');
  NOW = Date.parse('2026-12-19T10:00:00');
  const g2 = A.goalShare(S.payRules.goal, '2026-12-19');
  assert(g2.put === 30000 && g2.pays === 1 && g2.want === 30000, 'on Dec 19 the last December paycheck gets the remaining $300');
  NOW = Date.parse('2027-01-02T10:00:00');
  const g3 = A.goalShare(S.payRules.goal, '2027-01-02');
  assert(g3.put === 0 && g3.pays === 3 && g3.want === 20000, 'January has 3 paychecks (Jan 2, 16, 30), so $200 each');
  NOW = Date.parse('2026-12-05T10:00:00');

  // 9. rules survive a reload and a backup round trip
  await sleep(300);
  const saved = w.localStorage.getItem('envelopes-state');
  w = boot(saved); await sleep(250); A = w.__envelopes; S = A.S;
  assert(S.payRules && S.payRules.goal.monthly === 60000 && S.payRules.by.kids.pct === 10, 'rules are still there after reopening the app');
  const old = JSON.parse(saved); delete old.payRules;
  assert(A.normalize(old).payRules === null, 'an older backup without rules still loads');
  assert(A.cleanPayRules({by:{x:{t:'weird'}, y:{t:'pct', pct:400}}, goal:{id:'move', monthly:-5}}).by.y.pct === 100, 'bad rule data is cleaned up');

  // 10. no goal envelope yet: rules can make one, only on Save
  const st2 = JSON.parse(JSON.stringify(start)); st2.envelopes = st2.envelopes.filter(e => e.id !== 'move');
  w = boot(JSON.stringify(st2)); await sleep(250); A = w.__envelopes; S = A.S;
  assert(A.rulesNow().goal === null, 'with no Moving envelope there is no goal by default');
  click(w, q(w, '[data-view="more"]')); await sleep(30);
  click(w, q(w, '#moreBody [data-a="rules"]')); await sleep(30);
  const gs = q(w, '#rGoalEnv'); gs.value = 'new'; gs.dispatchEvent(new w.Event('change', {bubbles:true})); await sleep(10);
  assert(S.envelopes.length === 6, 'picking a new Moving fund makes nothing until Save');
  click(w, q(w, '#rSave')); await sleep(400);
  const mv = S.envelopes.find(e => e.name === 'Moving fund');
  assert(mv && mv.bal === 0 && S.payRules.goal.id === mv.id && S.payRules.goal.monthly === 50000, 'Save makes the Moving fund envelope with a $500 goal');

  // 11. Keep my changes as rules
  click(w, q(w, '[data-view="env"]')); await sleep(30);
  click(w, q(w, '#paydayBtn')); await sleep(30); click(w, q(w, '#pNext')); await sleep(30);
  click(w, q(w, '.amtbox', row(w, 'gas'))); await pad(w, '7500');
  click(w, q(w, '#pKeep')); await sleep(10);
  click(w, q(w, '#pGo')); await sleep(600);
  assert(S.payRules.by.gas.t === 'fixed' && S.payRules.by.gas.amt === 7500 && S.envelopes.find(e => e.id === 'gas').bal === 1000 + 7500, 'a kept change becomes the Gas rule ($75) and went in');
  assert(S.envelopes.find(e => e.id === 'gas').plan === 6000, 'the envelope\'s own plan is left as it was');

  // 12. first payday with default rules saves them; Undo takes that back too
  w = boot(JSON.stringify(start)); await sleep(250); A = w.__envelopes; S = A.S;
  click(w, q(w, '#paydayBtn')); await sleep(30); click(w, q(w, '#pNext')); await sleep(30); click(w, q(w, '#pGo')); await sleep(600);
  assert(S.payRules && S.payRules.goal.id === 'move' && S.payRules.goal.monthly === 50000, 'the first payday remembers the rules it used');
  click(w, q(w, '#toast .tact')); await sleep(100);
  assert(S.payRules === null && S.envelopes.every((e, i) => e.bal === start.envelopes[i].bal) && S.cash === start.cash, 'Undo of that first payday leaves no trace');
  // 13. logging a paycheck two days early counts as that payday
  NOW = Date.parse('2026-12-03T10:00:00');
  assert(A.goalShare(A.rulesNow().goal, '2026-12-03').pays === 2, 'a paycheck logged Dec 3 for Dec 5 still counts 2 December paychecks');
  NOW = Date.parse('2026-12-05T10:00:00');

  // 14. review fix: only whole words pick the moving goal, so "Movies" is never taken for it
  const named = (...names) => ({...start, envelopes:names.map((n, i) => E('e' + i, n, '✉️', 1000, 0))});
  w = boot(JSON.stringify(named('Movies', 'Groceries'))); await sleep(250); A = w.__envelopes;
  assert(A.rulesNow().goal === null, 'an envelope called Movies gets no moving goal');
  w = boot(JSON.stringify(named('Movies', 'Move-out fund'))); await sleep(250); A = w.__envelopes;
  assert(A.rulesNow().goal && A.rulesNow().goal.id === 'e1', 'Move-out fund is found, Movies is skipped');
  w = boot(JSON.stringify(named('Removals', 'Moving'))); await sleep(250); A = w.__envelopes;
  assert(A.rulesNow().goal && A.rulesNow().goal.id === 'e1', 'Moving is found, Removals is skipped');

  await sleep(100);
  assert(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.map(String).join(' | ') : ''));
  console.log(`\n${pass} checks passed`);
  process.exit(0);
})().catch(e => { console.error(e); console.error('page errors:', errors.map(String)); process.exit(1); });
