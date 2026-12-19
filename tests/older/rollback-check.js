// rollback check: live 1.10 opens data saved by r3 (with payRules and choices) without errors and keeps balances
const {JSDOM} = require('jsdom'); const fs = require('fs'), path = require('path');
const dir = process.argv[2];
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace('<script src="core.js"></script>', '').replace('<script src="app.js"></script>', '');
const errors = [];
const st = {v:1, setupDone:true, name:'Test', period:'biweekly', usualPay:140000, cash:2000, nextPayday:'2026-12-05', envelopes:[{id:'move', name:'Moving fund', emoji:'🏡', color:'#ffd166', plan:0, bal:25000}],
  tx:[], settings:{sound:false, motion:'calm', hideGuide:true}, bank:{bal:null}, payRules:{v:1, by:{}, goal:{id:'move', monthly:50000}, leftover:'loose', opts:{fillChip:'drop', pctOf:'afterBills', goalAt:'beforeBills'}, savedAt:1}};
const dom = new JSDOM(html, {url:'http://example.test/envelopes/', runScripts:'outside-only', pretendToBeVisual:true}); const w = dom.window;
w.Element.prototype.animate = function () { return {finished:Promise.resolve(), cancel() {}}; }; w.Element.prototype.getAnimations = () => []; w.scrollTo = () => {};
w.addEventListener('error', e => errors.push(e.error || e.message));
w.localStorage.setItem('envelopes-state', JSON.stringify(st));
w.eval(fs.readFileSync(path.join(dir, 'core.js'), 'utf8')); w.eval(fs.readFileSync(path.join(dir, 'app.js'), 'utf8'));
setTimeout(() => { const S = w.__envelopes.S; console.log(S.envelopes[0].bal === 25000 && S.cash === 2000 && !errors.length ? 'ok - live ' + w.__envelopes.VERSION + ' opens r3 data, balances kept, payRules ignored (' + (S.payRules === undefined ? 'dropped' : 'kept') + ')' : 'FAIL ' + errors); process.exit(0); }, 300);
