// Envelopes 1.11.0 Payday Rules checks (run on 1.12.0): switched off by default, integer cents, the owner's Dec 19 choices, Movies, Undo, upgrade, backups. Fictional amounts only.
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
const clone = o => JSON.parse(JSON.stringify(o));
const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
const allCents = o => Object.values(o).every(v => Number.isSafeInteger(v) && v >= 0);
const bal = (S, id) => S.envelopes.find(e => e.id === id).bal;

(async () => {
  // 1. Switched off by default: payday is exactly 1.10
  let w = boot(JSON.stringify(start), null); await sleep(250);
  let A = w.__envelopes, S = A.S;
  assert(A.FEATURES.payRules === false, 'Payday Rules are off when nothing switches them on');
  click(w, q(w, '#paydayBtn')); await sleep(30); click(w, q(w, '#pNext')); await sleep(30);
  const chips = qa(w, '#pQuick .chip').map(c => c.dataset.q).join(',');
  assert(chips === 'plan,even,clear', 'off: split screen shows the 1.10 chips (Fill to plan, Split evenly, Clear)');
  assert(!q(w, '#pSum') && !q(w, '#pKeep'), 'off: no rules summary or Keep button');
  const fill = A.fillToPlan(140000);
  assert(qa(w, '#pList .srow').every(r => cents(q(w, '.amtbox', r)) === (fill[r.dataset.id] || 0)), 'off: amounts are Fill to plan, as in 1.10');
  click(w, q(w, '#pGo')); await sleep(600);
  assert(S.payRules === null, 'off: a payday saves no rules');
  assert(S.envelopes.every(e => e.bal === start.envelopes.find(x => x.id === e.id).bal + (fill[e.id] || 0)), 'off: every envelope got its Fill to plan amount');
  click(w, q(w, '[data-view="more"]')); await sleep(50);
  assert(q(w, '[data-a="plan"]') && !q(w, '[data-a="rules"]'), 'off: More opens with no Payday rules row');
  w.__envelopesFeatures = {payRules:true};
  assert(w.__envelopes.FEATURES.payRules === false, 'off: setting the switch after the app starts changes nothing');

  // 2. Upgrade: a 1.10 save loads, keeps every field, survives a reload; saved rules from a test copy are kept while off
  const old = {...clone(start), tx:[{id:'t1', kind:'spend', at:'2026-12-01T18:00:00.000Z', amt:1234, from:'groc', note:'Practice store'}], cash:4321};
  w = boot(JSON.stringify(old), null); await sleep(250); A = w.__envelopes; S = A.S;
  assert(S.payRules === null && S.cash === 4321 && S.tx.length === 1 && S.envelopes.map(e => e.bal).join() === old.envelopes.map(e => e.bal).join(), '1.10 save loads with balances, loose cash and history as they were');
  A.renderAll(); await sleep(300);
  const saved = JSON.parse(w.localStorage.getItem('envelopes-state'));
  w = boot(JSON.stringify(saved), null); await sleep(250);
  assert(w.__envelopes.S.cash === 4321 && w.__envelopes.S.tx[0].amt === 1234 && w.__envelopes.S.envelopes[2].bal === 4000, 'reload keeps the same data');
  const withRules = {...clone(start), payRules:{v:1, by:{kids:{t:'pct', pct:10}}, goal:{id:'move', monthly:50000}, leftover:'loose', savedAt:1}};
  w = boot(JSON.stringify(withRules), null); await sleep(250); A = w.__envelopes;
  assert(A.S.payRules && A.S.payRules.by.kids.pct === 10, 'off: rules saved by a test copy stay in the data');
  assert(JSON.stringify(A.S.payRules.opts) === JSON.stringify(A.CHOICE_DEFAULTS), 'an r2 save without choices gets the placeholder choices');
  const bad = {...clone(start), payRules:{by:{kids:{t:'pct', pct:'x', of:'weird'}, fun:{t:'pct', pct:5, of:'afterBills'}}, goal:{id:'move', monthly:-5}, opts:{fillChip:'drop', pctOf:'afterBills', goalAt:7}}};
  w = boot(JSON.stringify(bad), {payRules:true}); await sleep(250); A = w.__envelopes;
  assert(JSON.stringify(A.S.payRules.opts) === '{"goalAt":"afterBills"}' && A.S.payRules.goal.monthly === 0, 'bad goal order falls back to bills first; old r3 choice fields are dropped');
  assert(A.S.payRules.by.kids.of === 'pay' && A.S.payRules.by.kids.pct === 0 && A.S.payRules.by.fun.of === 'afterBills', 'each percentage rule keeps its own base; a bad one falls back to whole paycheck');

  // 3. Integer cents: shares and leftovers are whole cents and add up exactly
  w = boot(JSON.stringify(start), {payRules:true}); await sleep(250); A = w.__envelopes; S = A.S;
  assert(A.FEATURES.payRules === true, 'the test copy switches Payday Rules on');
  assert(A.pctShare(100000, 33.3) === 33300 && A.pctShare(99999, 33.3) === 33200 && A.pctShare(139999, 10) === 13900 && A.pctShare(5, 100) === 0, 'percentages round down to whole dollars');
  let worst = 0;
  for (let i = 0; i < 4000; i++) {
    const base = Math.floor(Math.random() * 2e8), pct = Math.round(Math.random() * 1000) / 10, got = A.pctShare(base, pct);
    const exact = BigInt(base) * BigInt(Math.round(pct * 10)) / 1000n, want = Number(exact - exact % 100n);
    if (got !== want || !Number.isSafeInteger(got)) worst++;
  }
  assert(worst === 0, 'percentages match exact whole-number math on 4,000 random amounts');
  const R = A.rulesNow();
  R.by.kids = {t:'pct', pct:33.3}; R.by.fun = {t:'pct', pct:12.5};
  for (const pay of [139999, 100001, 99, 1, 0, 6001, 123457]) for (const of of ['pay', 'afterBills']) for (const goalAt of ['afterBills', 'beforeBills']) {
    R.by.kids.of = of; R.by.fun.of = of === 'pay' ? 'afterBills' : 'pay';
    const P = A.proposeSplit(pay, {...R, opts:{goalAt}}, '2026-12-05');
    const pctOf = of;
    if (!(allCents(P.alloc) && Number.isSafeInteger(P.left) && P.left >= 0 && sum(P.alloc) + P.left === pay)) throw new Error(`FAIL: cents broke at ${pay} ${pctOf} ${goalAt}`);
  }
  assert(true, 'odd-cent paychecks split into whole cents that add back to the paycheck, with mixed percentage bases and both goal orders');
  let g = A.goalShare({id:'move', monthly:50001}, '2026-12-05');
  assert(g.want === 25100, 'a $500.01 goal over 2 paychecks asks $251 (rounded up to a whole dollar)');
  NOW = Date.parse('2026-12-19T10:00:00'); S.nextPayday = '2026-12-19';
  g = A.goalShare({id:'move', monthly:50001}, '2026-12-19');
  NOW = Date.parse('2026-12-05T10:00:00'); S.nextPayday = '2026-12-05';
  assert(g.want === 50001 && g.pays === 1, 'the last paycheck of the month asks exactly what is still needed, to the cent');
  click(w, q(w, '#paydayBtn')); await sleep(30);
  for (let i = 0; i < 8; i++) click(w, qa(w, '#sheet .keypad button').find(b => b.dataset.k === '⌫'));
  keys(w, '139999'); click(w, q(w, '#pNext')); await sleep(30);
  click(w, q(w, '#pQuick [data-q="even"]')); await sleep(20);
  const evens = qa(w, '#pList .srow').map(r => cents(q(w, '.amtbox', r)));
  assert(evens.every(v => v === 19900), 'Split evenly on $1,399.99 gives 7 envelopes $199 each');
  assert(cents(q(w, '#pLo b')) === 139999 - 7 * 19900, 'and the $6.99 left over shows as loose cash');

  // 4. the owner's Dec 19 answers: Fill to plan stays its own button, each percentage picks its base, goal order is a setting
  w = boot(JSON.stringify(start), {payRules:true}); await sleep(250); A = w.__envelopes; S = A.S;
  const base = A.rulesNow();
  base.by.kids = {t:'pct', pct:10, of:'pay'}; base.by.fun = {t:'pct', pct:10, of:'afterBills'};
  let P = A.proposeSplit(140000, base, '2026-12-05');
  assert(P.alloc.kids === 14000, 'Kids 10% of the whole paycheck: $140');
  assert(P.alloc.fun === 8900 && /left after bills/.test(P.lines.find(l => l.id === 'fun').why), 'Fun 10% of what is left after bills ($890): $89, in the same paycheck');
  P = A.proposeSplit(60000, {...base, opts:{goalAt:'afterBills'}}, '2026-12-05');
  assert(P.lines[0].id === 'phone' && P.alloc.rent === 45000 && P.alloc.move === 9000, 'bills first: a $600 paycheck pays bills first, moving fund gets $90');
  P = A.proposeSplit(60000, {...base, opts:{goalAt:'beforeBills'}}, '2026-12-05');
  assert(P.lines[0].id === 'move' && P.alloc.move === 25000 && P.alloc.phone === 6000 && P.alloc.rent === 29000 && P.lines.find(l => l.id === 'rent').short === 16000, 'moving fund first: moving fund gets $250 first and rent is $160 short');
  assert(JSON.stringify(A.rulesNow().opts) === '{"goalAt":"afterBills"}', 'with nothing saved, bills come first');
  click(w, q(w, '#paydayBtn')); await sleep(30); click(w, q(w, '#pNext')); await sleep(30);
  assert(qa(w, '#pQuick .chip').map(c => c.dataset.q).join(',') === 'rules,plan,even,clear,edit', 'Fill to plan is its own button next to My rules');
  click(w, q(w, '#pQuick [data-q="plan"]')); await sleep(20);
  const fp = A.fillToPlan(140000);
  assert(qa(w, '#pList .srow').every(r => cents(q(w, '.amtbox', r)) === (fp[r.dataset.id] || 0)), 'Fill to plan button gives the 1.10 amounts');
  const before = clone(S.envelopes.map(e => e.bal)), cashBefore = S.cash;
  click(w, q(w, '#pQuick [data-q="edit"]')); await sleep(30);
  click(w, q(w, '.rrow[data-id="kids"] .seg [data-t="pct"]')); await sleep(10);
  assert(q(w, '.rrow[data-id="kids"] .rof [data-of="pay"]').classList.contains('on'), 'a new percentage rule starts on whole paycheck');
  click(w, q(w, '.rrow[data-id="kids"] .rof [data-of="afterBills"]')); await sleep(10);
  assert(q(w, '.rrow[data-id="kids"] [data-t="pct"]').classList.contains('on') && q(w, '.rrow[data-id="kids"] .rof [data-of="afterBills"]').classList.contains('on'), 'picking after bills keeps it a percentage rule');
  assert(!q(w, '.rch[data-k="fillChip"]') && !q(w, '.rch[data-k="pctOf"]'), 'the editor no longer asks about Fill to plan or a paycheck-wide percentage base');
  click(w, q(w, '.rch[data-k="goalAt"] [data-v="beforeBills"]')); await sleep(10);
  click(w, q(w, '#rSave')); await sleep(100);
  assert(S.payRules.by.kids.t === 'pct' && S.payRules.by.kids.of === 'afterBills' && S.payRules.opts.goalAt === 'beforeBills', 'Kids after-bills percentage and moving fund first are saved');
  assert(S.envelopes.every((e, i) => e.bal === before[i]) && S.cash === cashBefore, 'saving rules moves no money');
  assert(qa(w, '#pQuick .chip').map(c => c.dataset.q).join(',') === 'rules,plan,even,clear,edit', 'Fill to plan stays after saving');
  assert(cents(q(w, '.amtbox', row(w, 'move'))) === 25000 && q(w, '#pList .srow').dataset.id === 'move', 'moving fund first puts it at the top of the split');
  await sleep(300);
  w = boot(w.localStorage.getItem('envelopes-state'), {payRules:true}); await sleep(250);
  assert(w.__envelopes.S.payRules.opts.goalAt === 'beforeBills' && w.__envelopes.S.payRules.by.kids.of === 'afterBills', 'rules are still there after reopening the app');

  // 5. Undo after a goal-first payday puts every cent back
  A = w.__envelopes; S = A.S;
  const snap = clone({bals:S.envelopes.map(e => e.bal), cash:S.cash, last:S.lastPayday, next:S.nextPayday, rules:S.payRules});
  click(w, q(w, '#paydayBtn')); await sleep(30);
  for (let i = 0; i < 8; i++) click(w, qa(w, '#sheet .keypad button').find(b => b.dataset.k === '⌫'));
  keys(w, '60001'); click(w, q(w, '#pNext')); await sleep(30);
  click(w, q(w, '#pGo')); await sleep(600);
  assert(bal(S, 'move') === snap.bals[6] + 25000 && bal(S, 'rent') === snap.bals[0] + 29001 && S.cash === snap.cash, 'a $600.01 payday with goal first: moving fund $250, rent gets the last $290.01 to the cent');
  const moved = S.envelopes.reduce((a, e, i) => a + e.bal - snap.bals[i], 0) + (S.cash - snap.cash);
  assert(moved === 60001, 'every cent of the $600.01 is accounted for');
  click(w, q(w, '#toast .tact')); await sleep(100);
  assert(S.envelopes.every((e, i) => e.bal === snap.bals[i]) && S.cash === snap.cash && S.lastPayday === snap.last && S.nextPayday === snap.next, 'Undo puts every envelope, loose cash and payday dates back exactly');
  assert(JSON.stringify(S.payRules) === JSON.stringify(snap.rules), 'Undo leaves the saved rules and choices as they were');

  // 6. Movies stays out of the moving goal
  const named = (...names) => ({...clone(start), envelopes:names.map((n, i) => E('e' + i, n, '✉️', 2000, 0))});
  for (const [names, want, label] of [[['Movies', 'Moving fund'], 'e1', 'Movies and Moving fund: Moving fund is the goal'], [['🍿 Movies', 'Groceries'], null, '🍿 Movies is not a goal'],
    [['Movie night', 'Fun'], null, 'Movie night is not a goal'], [['Moving fund', 'Movies'], 'e0', 'order does not matter: Moving fund still wins over Movies'], [['MOVING', 'movies'], 'e0', 'capital letters still match whole words only']]) {
    w = boot(JSON.stringify(named(...names)), {payRules:true}); await sleep(200); A = w.__envelopes;
    const gl = A.rulesNow().goal;
    assert((gl ? gl.id : null) === want, label);
  }
  w = boot(JSON.stringify(named('Movies', 'Moving fund')), {payRules:true}); await sleep(200); A = w.__envelopes;
  P = A.proposeSplit(100000, A.rulesNow(), '2026-12-05');
  const mv = P.lines.find(l => l.id === 'e0');
  assert(mv.kind === 'fixed' && mv.amt === 2000 && P.alloc.e1 === 25000, 'Movies gets its own $20 plan and none of the moving goal');
  assert(A.proposeSplit(100000, A.rulesNow(), '2026-12-05').lines.filter(l => l.kind === 'goal').length === 1, 'only one envelope is treated as the moving fund');

  // 7. Backups: while off they stay the 1.10 format and label that live Morning Prep 0.5.0 reads
  w = boot(JSON.stringify(start), null); await sleep(250); A = w.__envelopes;
  let bk = A.backupData();
  assert(A.VERSION === '1.12.0' && bk.version === '1.10.0-core.1', 'off: app is 1.12.0, backups keep the 1.10.0-core.1 label');
  assert(!('payRules' in bk.state) && bk.state.envelopes.length === 7 && bk.state.settings.pin === null, 'off: backup has no rules field and no passcode, same shape as 1.10');
  w = boot(JSON.stringify(withRules), {payRules:true}); await sleep(250); A = w.__envelopes;
  bk = A.backupData();
  assert(bk.version === '1.11.0' && bk.state.payRules && bk.state.payRules.by.kids.of === 'pay', 'on: backups say 1.11.0 (the Morning Prep reader patch accepts it) and carry the rules');
  for (const k of ['usualPay', 'lastPayday', 'nextPayday', 'period', 'envelopes', 'cash', 'tx']) if (!(k in A.S)) throw new Error('FAIL: missing ' + k);
  assert(true, 'saved data still has every 1.10 field; payRules (with opts) is the only addition');

  await sleep(100);
  assert(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.map(String).join(' | ') : ''));
  console.log(`\n${pass} checks passed`);
  process.exit(0);
})().catch(e => { console.error(e); console.error('page errors:', errors.map(String)); process.exit(1); });
