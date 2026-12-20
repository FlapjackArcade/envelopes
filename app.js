/* Envelopes: a cash envelope budget that lives only on this phone.
   Nothing here talks to a server. All numbers are saved in this browser's own storage. */
(() => {
'use strict';
const VERSION = '1.14.0';
const Core = window.FlapjackCore;
/* Payday Rules (1.11) are built but switched OFF. Turn payRules on only in a test copy, or once the owner
   approves it. While off, payday works exactly as in 1.10 (Fill to plan, Split evenly, Clear). */
const FEATURES = Object.freeze({payRules:window.__envelopesFeatures?.payRules === true});
/* While Payday Rules are off, backups are exactly the 1.10 format (no rules are ever written), so they keep the
   1.10 label. Morning Prep 0.5.0 reads only '1.10.0-core.1'. Switch the rules on only after Morning Prep's
   1.11 reader is live (it accepts '1.11.0'). 1.12 only adds the payday status export and leaves the backup
   format as it was, so a rules-on backup keeps the '1.11.0' label that Morning Prep reads. */
const BACKUP_VERSION = FEATURES.payRules ? '1.11.0' : '1.10.0-core.1';
const STORE_KEY = 'envelopes-state';
const DB_NAME = 'envelopes-app';

/* ---------------- helpers ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const wait = ms => new Promise(r => setTimeout(r, ms));
const fmt = c => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const parseMoney = s => { const n = parseFloat(String(s ?? '').replace(/[^0-9.]/g, '')); return isFinite(n) ? Math.round(n * 100) : 0; };
const plain = c => (c / 100).toFixed(2).replace(/\.00$/, '');

const COLORS = ['#ffd166','#ffa98a','#9be7c4','#8ecdf7','#c9b2ff','#ffb3d9','#f3e2b8','#b6e86f','#7fe0e0','#ffc078'];
const EMOJIS = ['🛒','🏠','🚗','⛽','💡','📱','🍔','🎉','🧸','🏡','🚨','🎁','💊','👕','✂️','🐶','📚','🎮','🍼','✈️','💳','🏋️','☕','🧾','🔧','🧼','🎬','🍕','💈','🎓','⚽','🛞','💰','🐷','🎂','🌮','🎄','🏖️','🧽','🎸'];
const STARTERS = [
  {name:'Groceries', emoji:'🛒', plan:15000, on:true},
  {name:'Rent', emoji:'🏠', plan:60000, on:true},
  {name:'Car payment', emoji:'🚗', plan:15000, on:true},
  {name:'Gas', emoji:'⛽', plan:6000, on:true},
  {name:'Bills', emoji:'💡', plan:8000},
  {name:'Phone', emoji:'📱', plan:4000},
  {name:'Eating out', emoji:'🍔', plan:4000},
  {name:'Fun', emoji:'🎉', plan:3000, on:true},
  {name:'Kids', emoji:'🧸', plan:5000},
  {name:'Moving fund', emoji:'🏡', plan:25000},
  {name:'Emergency', emoji:'🚨', plan:5000},
  {name:'Gifts', emoji:'🎁', plan:2000},
];
const PERIODS = {weekly:'Every week', biweekly:'Every 2 weeks', semimonthly:'Twice a month', monthly:'Every month'};
const SOURCES = ['Paycheck','Side job','Tips','Gift','Other'];

/* ---------------- state ---------------- */
function blank() {
  return {v:1, setupDone:false, name:'', period:'biweekly', usualPay:0, cash:0, envelopes:[], tx:[], lastPayday:null, nextPayday:null, freshAt:null, billIgnore:[], billNames:{}, core:null, payRules:null, loop:{v:1, done:[]},
    bank:{bal:null, asOf:null, src:'', cap:true, tx:[], importedAt:null, sortFrom:null},
    settings:{sound:true, motion:'full', theme:'classic', mode:'auto', simple:false, pin:null, lockAfter:60, hideTip:false, hidePinTip:false, hideGuide:false, favAmt:2000, startQuick:false, layout:'cards', payRate:0, payHours:0}, createdAt:Date.now(), updatedAt:0};
}
function normalize(o) {
  const b = blank();
  if (!o || typeof o !== 'object') return b;
  const s = Object.assign(b, o);
  s.settings = Object.assign(blank().settings, o.settings || {});
  s.envelopes = (Array.isArray(s.envelopes) ? s.envelopes : []).filter(e => e && e.id).map((e, i) => ({
    id:String(e.id), name:String(e.name || 'Envelope').slice(0, 40), emoji:e.emoji || '✉️', color:e.color || COLORS[i % COLORS.length],
    plan:Math.round(+e.plan || 0), bal:Math.round(+e.bal || 0), createdAt:e.createdAt || Date.now(), updatedAt:e.updatedAt || Date.now(),
    ...(e.bill && +e.bill.amt > 0 ? {bill:{amt:Math.round(+e.bill.amt), due:clamp(Math.round(+e.bill.due) || 1, 1, 31)}} : {})}));
  s.nextPayday = /^\d{4}-\d{2}-\d{2}$/.test(s.nextPayday || '') ? s.nextPayday : null;
  s.billIgnore = (Array.isArray(s.billIgnore) ? s.billIgnore : []).map(String).slice(-200);
  s.billNames = s.billNames && typeof s.billNames === 'object' && !Array.isArray(s.billNames) ? Object.fromEntries(Object.entries(s.billNames).slice(-200).map(([k, v]) => [String(k), String(v).slice(0, 40)])) : {};
  s.tx = (Array.isArray(s.tx) ? s.tx : []).filter(t => t && t.id && t.kind);
  s.cash = Math.round(+s.cash || 0);
  const bk = Object.assign(blank().bank, o.bank && typeof o.bank === 'object' ? o.bank : {});
  bk.bal = bk.bal == null || !isFinite(+bk.bal) ? null : Math.round(+bk.bal);
  bk.cap = bk.cap !== false;
  bk.tx = (Array.isArray(bk.tx) ? bk.tx : []).filter(t => t && t.d && isFinite(+t.amt)).slice(0, 300)
    .map(t => ({k:String(t.k || ''), d:String(t.d).slice(0, 10), amt:Math.round(+t.amt), desc:maskDigits(String(t.desc || '')).slice(0, 80), s:t.s === 'skip' ? 'skip' : '', m:t.m ? String(t.m) : ''}));
  bk.sortFrom = /^\d{4}-\d{2}-\d{2}$/.test(bk.sortFrom || '') ? bk.sortFrom : null;
  s.bank = bk;
  if (Core) s.core = cleanPurchasePlan(o.core);
  s.payRules = cleanPayRules(o.payRules);
  s.loop = cleanLoop(o.loop);
  if (![500, 1000, 2000, 5000].includes(s.settings.favAmt)) s.settings.favAmt = 2000;
  if (!(Number.isSafeInteger(s.settings.payRate) && s.settings.payRate >= 0 && s.settings.payRate <= 1e6)) s.settings.payRate = 0;
  if (!(Number.isSafeInteger(s.settings.payHours) && s.settings.payHours >= 0 && s.settings.payHours <= HOURS_MAX)) s.settings.payHours = 0;
  if (!THEMES.some(t => t[0] === s.settings.theme)) s.settings.theme = 'classic';
  if (!['auto', 'day', 'night'].includes(s.settings.mode)) s.settings.mode = 'auto';
  s.settings.simple = !!s.settings.simple;
  if (!['cards', 'box'].includes(s.settings.layout)) s.settings.layout = 'cards';
  return s;
}
let S = blank();
const env = id => S.envelopes.find(e => e.id === id);
const bal = id => id === 'loose' ? S.cash : (env(id)?.bal ?? 0);
const addTo = (id, c) => { if (id === 'loose') S.cash += c; else { const e = env(id); if (e) { e.bal += c; e.updatedAt = Date.now(); } } };
const nameOf = (id, t) => id === 'loose' ? 'Loose cash' : (env(id)?.name || t?.names?.[id]?.[0] || 'Old envelope');
const emojiOf = (id, t) => id === 'loose' ? '💵' : (env(id)?.emoji || t?.names?.[id]?.[1] || '✉️');
const snap = ids => Object.fromEntries(ids.filter(i => i && i !== 'loose').map(i => [i, [nameOf(i), emojiOf(i)]]));
const totalInEnv = () => S.envelopes.reduce((a, e) => a + e.bal, 0);

/* ---------------- bank balance (typed in or read from a bank file, never sent anywhere) ---------------- */
const maskDigits = s => s.replace(/\d[\d\s-]{2,}\d/g, m => (m.replace(/\D/g, '').length >= 4 ? '••••' : m));
const bankSet = () => S.bank.bal != null;
const looseAvail = () => Math.max(0, S.cash);
const spentSinceBank = () => { const t0 = S.bank.asOf ? Date.parse(S.bank.asOf) : 0; return S.tx.filter(t => !t.undone && !t.bk && t.kind === 'spend' && Date.parse(t.at) > t0).reduce((a, t) => a + t.amt, 0); };
const bankNow = () => bankSet() ? S.bank.bal - spentSinceBank() : null;
const inApp = () => totalInEnv() + S.cash;
const bankCapOn = () => bankSet() && S.bank.cap;
const bankFree = () => bankCapOn() ? Math.max(0, bankNow() - inApp()) : Infinity;
/* split an add into loose cash first, then new money, and say how much the bank allows */
function planAdd(amt, useLoose) {
  const fromLoose = useLoose ? Math.min(looseAvail(), amt) : 0, free = bankFree();
  return {fromLoose, extra:amt - fromLoose, max:(useLoose ? looseAvail() : 0) + free, over:amt - fromLoose > free, free};
}
function bankWarnHTML(free, max) {
  return `<div class="bankwarn"><div class="bw-ico">🏦</div><div class="bw-t">Whoa, the bank says no!</div>
    <div class="bw-s">${free > 0 ? `Your bank only has ${fmt(free)} that isn't in an envelope yet.` : `Every dollar in your bank is already in an envelope.`}</div>
    <div class="bw-b">${max > 0 ? `<button type="button" data-bw="use">Use ${fmt(max)}</button>` : ''}<button type="button" data-bw="bank">Update my bank balance</button></div></div>`;
}
function bindBankWarn(slot, onUse) {
  slot.onclick = ev => { const b = ev.target.closest('[data-bw]'); if (!b) return; sfx('tap'); if (b.dataset.bw === 'use') onUse(); else closeSheet().then(bankSheet); };
}
function showBankWarn(slot, free, max, onUse) {
  const had = !!slot.firstElementChild; slot.innerHTML = bankWarnHTML(free, max); bindBankWarn(slot, onUse);
  if (!had) { sfx('error'); if (!calm()) cls(slot.firstElementChild, 'shake', 500); }
}

/* ---------------- storage (IndexedDB, with a localStorage copy) ---------------- */
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej(new Error('no idb'));
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }).catch(e => { dbp = null; throw e; });
  return dbp;
}
async function load() {
  try {
    const d = await db();
    const v = await new Promise((res, rej) => { const q = d.transaction('kv').objectStore('kv').get('state'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    if (v) return v;
  } catch (e) {}
  try { const l = localStorage.getItem(STORE_KEY); if (l) return JSON.parse(l); } catch (e) {}
  return null;
}
let saveTimer = null;
function save() { S.updatedAt = Date.now(); clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 120); }
async function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  const copy = JSON.parse(JSON.stringify(S));
  try { localStorage.setItem(STORE_KEY, JSON.stringify(copy)); } catch (e) {}
  try {
    const d = await db();
    await new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(copy, 'state'); t.oncomplete = res; t.onerror = () => rej(t.error); });
  } catch (e) {}
}

/* ---------------- money moves ---------------- */
function record(t) { t.id = uid(); t.at = new Date().toISOString(); S.tx.unshift(t); if (S.tx.length > 2000) S.tx.length = 2000; save(); return t; }
function doPayday(total, alloc, note, bk, hours) {
  const list = Object.entries(alloc).filter(([, a]) => a > 0).map(([id, a]) => ({id, amt:a}));
  const used = list.reduce((a, x) => a + x.amt, 0);
  list.forEach(x => addTo(x.id, x.amt));
  const loose = total - used; S.cash += loose;
  S.lastPayday = new Date().toISOString();
  if (S.nextPayday && (note || 'Payday') === 'Paycheck') S.nextPayday = payDays(dayStr(Date.now() + 864e5), 1)[0] || null;
  const hc = validHours(hours) ? {h:hours.h, ot:hours.ot, rate:hours.rate, gross:hours.gross, stub:hours.stub, th:hours.th} : null;
  if (hc) { S.settings.payRate = hc.rate; S.settings.payHours = hc.h; }
  return record({kind:'payday', amt:total, alloc:list, loose, note:note || 'Payday', names:snap(list.map(x => x.id)), ...(bk ? {bk} : {}), ...(hc ? {hours:hc} : {})});
}
function doSpend(from, amt, note) { addTo(from, -amt); return record({kind:'spend', amt, from, note, names:snap([from])}); }
function doMove(from, to, amt, note) { addTo(from, -amt); addTo(to, amt); return record({kind:'move', amt, from, to, note, names:snap([from, to])}); }
function doIncome(to, amt, note) { addTo(to, amt); return record({kind:'income', amt, to, note, names:snap([to])}); }
function txIds(t) { return t.kind === 'payday' ? t.alloc.map(a => a.id) : [t.from, t.to].filter(Boolean); }
function canUndo(t) { return !t.undone && txIds(t).every(id => id === 'loose' || env(id)); }
function undoTx(t) {
  if (!canUndo(t)) return false;
  if (t.kind === 'payday') { t.alloc.forEach(a => addTo(a.id, -a.amt)); S.cash -= t.loose; }
  else if (t.kind === 'income') addTo(t.to, -t.amt);
  else if (t.kind === 'spend') addTo(t.from, t.amt);
  else if (t.kind === 'move') { addTo(t.from, t.amt); addTo(t.to, -t.amt); }
  t.undone = true; save(); return true;
}
function sinceDate() { return S.lastPayday ? new Date(S.lastPayday) : null; }
function spentSince(id) {
  const d = sinceDate();
  return S.tx.filter(t => !t.undone && t.kind === 'spend' && t.from === id && (!d || new Date(t.at) >= d)).reduce((a, t) => a + t.amt, 0);
}

/* ---------------- sound (made on the fly, no files) ---------------- */
let AC = null;
function ac() {
  if (!AC) {
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return null;
    try {
      AC = new C();
      /* everything goes through a soft low-pass so nothing sounds bright or tinny */
      const lp = AC.createBiquadFilter(), g = AC.createGain();
      lp.type = 'lowpass'; lp.frequency.value = 2200; lp.Q.value = .5; g.gain.value = .9;
      lp.connect(g).connect(AC.destination); AC.out = lp;
    } catch (e) { return null; }
  }
  if (AC.state === 'suspended') AC.resume().catch(() => {});
  return AC;
}
['touchstart','pointerdown','keydown'].forEach(ev => document.addEventListener(ev, () => ac(), {passive:true}));
function tone(f, dur, type = 'sine', vol = .15, when = 0, slide) {
  const a = ac(); if (!a) return;
  const t = a.currentTime + when, o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + .012); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g).connect(a.out || a.destination); o.start(t); o.stop(t + dur + .02);
}
function noise(dur, vol = .12, when = 0, f1 = 800, f2 = 3000) {
  const a = ac(); if (!a) return;
  const t = a.currentTime + when, n = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
  s.buffer = buf; f.type = 'bandpass'; f.frequency.setValueAtTime(f1, t); f.frequency.exponentialRampToValueAtTime(f2, t + dur); g.gain.value = vol;
  s.connect(f).connect(g).connect(a.out || a.destination); s.start(t);
}
/* warm and low: soft sine tones, round woody taps, nothing twangy */
const SFX = {
  tap() { tone(300, .06, 'sine', .07, 0, 240); },
  pop() { tone(240, .1, 'sine', .09, 0, 380); },
  flap() { noise(.09, .06, 0, 260, 700); },
  swish() { noise(.2, .06, 0, 350, 1300); },
  coin() { tone(660, .08, 'sine', .045); tone(990, .22, 'sine', .03, .05); },
  chaching() { noise(.1, .04, 0, 500, 1400); tone(392, .5, 'sine', .07, .05); tone(523, .6, 'sine', .06, .1); tone(659, .7, 'sine', .05, .16); },
  error() { tone(196, .16, 'sine', .08, 0, 165); tone(147, .24, 'sine', .07, .14); },
  unlock() { tone(392, .1, 'sine', .08); tone(587, .2, 'sine', .07, .09); },
  stamp() { tone(90, .12, 'sine', .2, 0, 55); noise(.06, .08, 0, 250, 180); },
};
SFX.clink = () => { tone(784, .07, 'sine', .045); tone(1175, .26, 'sine', .028, .05); };
SFX.sparkle = () => { [523, 659, 784, 1046].forEach((f, i) => tone(f, .35, 'sine', .04, i * .07)); };
function sfx(n) { if (S.settings.sound === false) return; try { SFX[n](); } catch (e) {} }

/* ---------------- motion helpers ---------------- */
const calm = () => S.settings.motion === 'calm';
const fx = () => $('#fx');
function center(el) { const r = el.getBoundingClientRect(); return {x:r.left + r.width / 2, y:r.top + r.height / 2}; }
function fly(from, to, {delay = 0, dur = 750, coin = false, text = '$'} = {}) {
  if (calm()) return wait(delay);
  const n = document.createElement('div'); n.className = coin ? 'fcoin' : 'fbill'; n.textContent = text;
  fx().appendChild(n);
  const mx = (from.x + to.x) / 2 + (Math.random() - .5) * 120, my = Math.min(from.y, to.y) - 90 - Math.random() * 80;
  const r = (Math.random() - .5) * 70;
  const a = n.animate([
    {transform:`translate(${from.x}px,${from.y}px) rotate(0deg) scale(.4)`, opacity:0, easing:'ease-out'},
    {transform:`translate(${from.x}px,${from.y - 10}px) rotate(${r / 3}deg) scale(1.1)`, opacity:1, offset:.12, easing:'ease-out'},
    {transform:`translate(${mx}px,${my}px) rotate(${r}deg) scale(1.15)`, offset:.5, easing:'ease-in'},
    {transform:`translate(${to.x}px,${to.y}px) rotate(${r * 2}deg) scale(.45)`, opacity:.85}
  ], {duration:dur, delay, fill:'both'});
  return a.finished.then(() => n.remove(), () => n.remove());
}
function dropCoins(from, count = 6) {
  if (calm()) return wait(0);
  const H = window.innerHeight; const ps = [];
  for (let i = 0; i < count; i++) {
    const coin = i % 3 !== 1;
    const n = document.createElement('div'); n.className = coin ? 'fcoin' : 'fbill'; n.textContent = coin ? '¢' : '$';
    fx().appendChild(n);
    const dx = (Math.random() - .5) * 220, up = 40 + Math.random() * 70, rot = (Math.random() - .5) * 720;
    const a = n.animate([
      {transform:`translate(${from.x}px,${from.y}px) rotate(0) scale(.5)`, opacity:0, easing:'ease-out'},
      {transform:`translate(${from.x + dx * .3}px,${from.y - up}px) rotate(${rot * .2}deg) scale(1)`, opacity:1, offset:.25, easing:'cubic-bezier(.5,0,1,.6)'},
      {transform:`translate(${from.x + dx}px,${H + 60}px) rotate(${rot}deg) scale(1)`, opacity:1}
    ], {duration:1000 + Math.random() * 500, delay:i * 70, fill:'both'});
    ps.push(a.finished.then(() => n.remove(), () => n.remove()));
    if (i < 4) setTimeout(() => sfx('coin'), i * 110);
  }
  return Promise.all(ps);
}
function popText(pt, text, cls = '') {
  if (calm()) return;
  const n = document.createElement('div'); n.className = 'fpop ' + cls; n.textContent = text; fx().appendChild(n);
  n.animate([
    {transform:`translate(${pt.x}px,${pt.y}px) translate(-50%,-50%) scale(.6)`, opacity:0},
    {transform:`translate(${pt.x}px,${pt.y - 30}px) translate(-50%,-50%) scale(1.2)`, opacity:1, offset:.25},
    {transform:`translate(${pt.x}px,${pt.y - 90}px) translate(-50%,-50%) scale(1)`, opacity:0}
  ], {duration:1300, easing:'ease-out', fill:'both'}).finished.then(() => n.remove(), () => n.remove());
}
/* little gold stars that burst out of whatever just got money */
function sparkle(el, n = 10) {
  if (calm() || !el) return;
  const c = center(el), cols = ['#ffd23f', '#fff3b0', '#ffffff', '#ffb000'];
  for (let i = 0; i < n; i++) {
    const s = document.createElement('div'); s.className = 'fspark'; s.textContent = i % 3 ? '✦' : '✧';
    s.style.color = cols[i % cols.length]; s.style.fontSize = (12 + Math.random() * 14) + 'px'; fx().appendChild(s);
    const a = (i / n) * Math.PI * 2 + Math.random() * .5, d = 40 + Math.random() * 50, x = c.x + Math.cos(a) * d, y = c.y + Math.sin(a) * d * .75;
    s.animate([
      {transform:`translate(${c.x}px,${c.y}px) translate(-50%,-50%) scale(.2) rotate(0deg)`, opacity:0},
      {transform:`translate(${(c.x + x) / 2}px,${(c.y + y) / 2}px) translate(-50%,-50%) scale(1.3) rotate(90deg)`, opacity:1, offset:.35},
      {transform:`translate(${x}px,${y - 14}px) translate(-50%,-50%) scale(.4) rotate(200deg)`, opacity:0}
    ], {duration:650 + Math.random() * 300, delay:Math.random() * 90, easing:'cubic-bezier(.2,.8,.3,1)', fill:'both'}).finished.then(() => s.remove(), () => s.remove());
  }
}
function reward(el, big = false) { sparkle(el, big ? 18 : 10); sfx(big ? 'sparkle' : 'clink'); }
const shown = new WeakMap();
function countTo(el, to, dur = 700) {
  if (!el) return;
  const from = shown.has(el) ? shown.get(el) : (el.dataset.v != null ? +el.dataset.v : to); shown.set(el, to); el.dataset.v = to;
  if (from === to || calm()) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = now => {
    if (shown.get(el) !== to) return;
    const p = clamp((now - t0) / dur, 0, 1), e = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(Math.round(from + (to - from) * e));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function cls(el, c, ms = 600) { if (!el) return; el.classList.remove(c); void el.offsetWidth; el.classList.add(c); setTimeout(() => el.classList.remove(c), ms); }

/* confetti */
function confetti(n = 120) {
  if (calm()) return;
  const cv = $('#confetti'), dpr = window.devicePixelRatio || 1;
  cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
  const g = cv.getContext && cv.getContext('2d'); if (!g) return; g.scale(dpr, dpr);
  const cols = ['#ffcf4a','#8fd694','#ff8fab','#8ecdf7','#c9b2ff','#fff'];
  const P = Array.from({length:n}, () => ({x:innerWidth / 2 + (Math.random() - .5) * 80, y:innerHeight * .4, vx:(Math.random() - .5) * 16, vy:-Math.random() * 16 - 6,
    r:Math.random() * 6.28, vr:(Math.random() - .5) * .4, w:6 + Math.random() * 8, h:4 + Math.random() * 6, c:cols[Math.floor(Math.random() * cols.length)], s:Math.random() < .18}));
  const t0 = performance.now();
  const step = now => {
    g.clearRect(0, 0, innerWidth, innerHeight);
    const age = now - t0;
    P.forEach(p => {
      p.vy += .45; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.globalAlpha = clamp(1 - (age - 2000) / 800, 0, 1);
      if (p.s) { g.fillStyle = '#2f8a4c'; g.font = '900 18px system-ui'; g.fillText('$', -5, 6); }
      else { g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); }
      g.restore();
    });
    if (age < 2800) requestAnimationFrame(step); else g.clearRect(0, 0, innerWidth, innerHeight);
  };
  requestAnimationFrame(step);
}
let toastT = null;
function toast(msg, ms = 2600, act) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>` + (act ? `<button type="button" class="tact">${esc(act.label)}</button>` : '');
  t.classList.toggle('has-act', !!act);
  t.onclick = act ? ev => { if (ev.target.closest('.tact')) { t.classList.remove('on'); clearTimeout(toastT); t.onclick = null; act.fn(); } } : null;
  t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
}
function sfxTick(i) { if (S.settings.sound === false) return; try { tone(260 + Math.min(i, 40) * 7, .06, 'sine', .05); } catch (e) {} }

/* ---------------- envelope card ---------------- */
function envState(e) {
  const goal = e.bill ? e.bill.amt : e.plan;
  const pct = goal > 0 ? clamp(e.bal / goal, 0, 1) : (e.bal > 0 ? 1 : 0);
  const bp = e.bill ? billPlan(e) : null, dueSoon = bp && bp.need > 0 && bp.days <= 7;
  return {pct, barCls:e.bal <= 0 ? 'zero' : (pct < .25 ? 'low' : ''), bills:e.bal > 0 ? Math.min(3, 1 + Math.floor(pct * 2.99)) : 0,
    badge:dueSoon ? 'due' : e.bal <= 0 && (goal > 0 || e.bal < 0) ? 'empty' : (goal > 0 && e.bal >= goal ? 'full' : ''), bp};
}
function cashHTML(n) { let h = ''; for (let i = 0; i < n; i++) h += `<div class="b" style="transform:translate(${(i - 1) * 4}px,${i * -3}px) rotate(${(i - 1) * 4}deg)"></div>`; return h; }
function envHTML(e, i = 0, enter = false) {
  const s = envState(e);
  return `<button class="env${enter ? ' enter' : ''}" data-id="${e.id}" style="--c:${e.color};--i:${i};--t:${i % 3}" aria-label="${esc(e.name)} ${fmt(e.bal)}">
    <div class="cash">${cashHTML(s.bills)}</div><div class="pocket"></div><div class="flap"></div>
    <div class="stamp">${e.emoji}</div>
    <div class="badge ${s.badge}">${s.badge === 'full' ? 'FULL' : s.badge === 'empty' ? 'EMPTY' : s.badge === 'due' ? (s.bp.days ? `DUE IN ${s.bp.days}D` : 'DUE TODAY') : ''}</div>
    <div class="label"><div class="nm">${esc(e.name)}</div>${s.bp ? `<div class="due-l">${fmt(e.bill.amt).replace('.00', '')} due ${esc(fmtDay(s.bp.due))}</div>` : ''}<div class="amt${e.bal < 0 ? ' neg' : ''}" data-v="${e.bal}">${fmt(e.bal)}</div>
    <div class="bar"><i class="${s.barCls}" style="width:${s.pct * 100}%"></i></div></div></button>`;
}
function envEl(id) { return id === 'loose' ? $('#looseBtn') : $$('#envGrid .env').find(el => el.dataset.id === id); }
function refreshEnv(id, {stamp = true} = {}) {
  const e = env(id), el = envEl(id); if (!e || !el || id === 'loose') return;
  const s = envState(e);
  countTo($('.amt', el), e.bal); $('.amt', el).classList.toggle('neg', e.bal < 0);
  const bar = $('.bar i', el); bar.style.width = s.pct * 100 + '%'; bar.className = s.barCls;
  $('.cash', el).innerHTML = cashHTML(s.bills);
  const b = $('.badge', el), was = b.classList.contains('full') ? 'full' : b.classList.contains('empty') ? 'empty' : '';
  b.className = 'badge ' + s.badge; b.textContent = s.badge === 'full' ? 'FULL' : s.badge === 'empty' ? 'EMPTY' : '';
  if (s.badge && s.badge !== was && stamp) {
    cls(b, 'slam', 520); sfx('stamp');
    if (s.badge === 'full') { cls(el, 'glow', 1200); setTimeout(() => { reward(el, true); if (e.bill) popText({x:center(el).x, y:center(el).y - 20}, 'Covered ✓', 'in'); }, 250); }
  }
}

/* ---------------- render ---------------- */
let firstRender = true;
function greet() {
  const h = new Date().getHours(), n = S.name ? `, ${S.name}` : '';
  return h < 5 ? `Up late${n}? 🌙` : h < 12 ? `Good morning${n} ☀️` : h < 17 ? `Good afternoon${n} 🌤️` : `Good evening${n} 🌙`;
}
function renderHeader() {
  renderPurchaseButton();
  $('#hello').textContent = greet();
  countTo($('#totalInEnv'), totalInEnv());
  countTo($('#looseVal'), S.cash);
  const n = S.cash > 0 ? clamp(Math.ceil(S.cash / 5000), 1, 5) : 0;
  $('#looseStack').innerHTML = Array.from({length:n}, (_, i) => `<div class="mini" style="top:${10 - i * 3}px;left:${i * 2}px;transform:rotate(${(i % 2 ? 1 : -1) * (2 + i)}deg)"></div>`).join('');
  const bb = $('#bankBtn');
  if (bb) {
    if (!bankSet()) { bb.className = 'bankchip add'; bb.innerHTML = `<span>🏦</span><b>Add your bank balance</b><i>so envelopes can't go over it ›</i>`; }
    else {
      const left = bankNow() - inApp();
      bb.className = 'bankchip' + (left < 0 ? ' neg' : '');
      const todo = bankTodo().length;
      bb.classList.toggle('todo', !!todo);
      bb.innerHTML = `<span>🏦</span><b>Bank ${fmt(bankNow())}</b><i>${todo ? `🧾 ${todo} to sort ›` : left < 0 ? `Envelopes are ${fmt(-left)} over ⚠️` : left ? `${fmt(left)} not in envelopes yet` : 'Every dollar has a job 🙌'}</i>`;
    }
  }
  renderFavs();
}
/* favorites strip: the envelopes you use most, each with a one-tap + button */
function favIds() {
  const since = Date.now() - 45 * 864e5, n = {};
  S.tx.forEach(t => { if (t.undone || t.kind === 'payday' || Date.parse(t.at) < since) return; [t.from, t.to].forEach(id => { if (id && id !== 'loose' && env(id)) n[id] = (n[id] || 0) + 1; }); });
  let ids = Object.keys(n).sort((a, b) => n[b] - n[a]);
  ids = ids.concat(S.envelopes.filter(e => !ids.includes(e.id)).sort((a, b) => b.plan - a.plan).map(e => e.id));
  return ids.slice(0, 4);
}
function renderFavs() {
  const f = $('#favs'); if (!f) return;
  if (S.envelopes.length < 2) { f.innerHTML = ''; return; }
  const add = '+' + fmt(S.settings.favAmt).replace('.00', '');
  f.innerHTML = `<div class="favs-h">Favorites <span>tap ${add} to drop money in</span></div><div class="favs-row">${favIds().map(id => { const e = env(id);
    return `<div class="fav" data-id="${id}" style="--c:${e.color}"><button type="button" class="fv-main" data-fav="open"><span class="fe">${e.emoji}</span><span class="fn">${esc(e.name)}</span><span class="fb${e.bal < 0 ? ' neg' : ''}">${fmt(e.bal)}</span></button><button type="button" class="fv-add" data-fav="add" aria-label="Add ${fmt(S.settings.favAmt)} to ${esc(e.name)}">${add}</button></div>`; }).join('')}</div>`;
}
const favEl = id => $$('#favs .fav').find(el => el.dataset.id === id);
function favAdd(id) {
  if (busy || !env(id)) return;
  const p = planAdd(S.settings.favAmt, true), amt = Math.min(S.settings.favAmt, p.max);
  if (amt <= 0) { sfx('error'); cls(favEl(id), 'shake', 500); toast('🏦 The bank says no! Every dollar there is already in an envelope.', 3500); return; }
  const fromLoose = Math.min(looseAvail(), amt), extra = amt - fromLoose;
  run(async () => {
    const txs = [], el = favEl(id), to = el ? center(el) : {x:innerWidth / 2, y:200};
    if (fromLoose > 0) txs.push(doMove('loose', id, fromLoose, 'Quick add'));
    if (extra > 0) txs.push(doIncome(id, extra, 'Quick add'));
    sfx('swish');
    await Promise.all([0, 1, 2].map(k => fly(fromLoose > 0 ? center($('#looseBtn')) : {x:to.x, y:innerHeight + 20}, to, {delay:k * 90, dur:520})));
    sfx('clink'); popText(to, '+' + fmt(amt), 'in'); sparkle(favEl(id), 8);
    renderHeader(); refreshEnv(id); cls(favEl(id), 'bump', 500);
    toast(amt < S.settings.favAmt ? `Added ${fmt(amt)} to ${nameOf(id)}, all the bank had left` : `Added ${fmt(amt)} to ${nameOf(id)}`, 4500, {label:'Undo', fn:() => {
      if (busy) return; txs.slice().reverse().forEach(t => undoTx(t)); renderHeader(); refreshEnv(id); sfx('swish'); toast('Took it back ↩️');
    }});
  });
}
function renderGrid(enterAll = false) {
  const g = $('#envGrid');
  const tip = (!standalone() && !S.settings.hideTip) ? `<div class="install-tip" style="grid-column:1/-1"><b>Tip:</b> add me to your Home Screen (Share, then Add to Home Screen) and use that icon. Safari and the Home Screen app keep separate envelopes. <button class="link" data-a="hidetip" style="color:var(--gold);padding:6px 0 0;text-align:left">Got it</button></div>` : '';
  const lockTip = (S.setupDone && !S.settings.pin && !S.settings.hidePinTip) ? `<div class="lock-tip" style="grid-column:1/-1"><div class="lt-ico">🔒</div><div class="lt-body"><b>Lock your envelopes</b><span>${bankSet() ? 'Your bank balance and spending are in here.' : 'Your budget is in here.'} A 4-digit passcode keeps it private when someone picks up your phone.</span>
    <div class="lt-b"><button type="button" class="lt-on" data-a="pinon">Turn on a passcode</button><button type="button" class="lt-no" data-a="hidepintip">Not now</button></div></div></div>` : '';
  const guide = guideHTML();
  if (!S.envelopes.length) { g.classList.remove('box'); g.innerHTML = tip + `<div class="empty-state">No envelopes yet.<br>Tap New envelope to make one.</div>`; return; }
  const box = S.settings.layout === 'box', items = S.envelopes.map((e, i) => envHTML(e, i, enterAll || firstRender)).join('');
  g.classList.toggle('box', box);
  g.innerHTML = tip + guide + lockTip + (box
    ? `<div class="fbox"><div class="fbox-in">${items}</div><div class="fbox-lip"><span>Tap one to pull it up · swipe right to add, left to spend</span></div></div>`
    : items + `<div class="grid-hint">Tap an envelope, or swipe it: right to add, left to spend. Hold one to pour money in, or drag your loose cash onto it. 💸</div>`);
  $$('.env.enter', g).forEach(el => el.addEventListener('animationend', () => el.classList.remove('enter'), {once:true}));
  firstRender = false;
}
function renderAll(enter = false) { renderHeader(); renderGrid(enter); if (view === 'hist') renderHist(); if (view === 'more') renderMore(); }

/* ---------------- tabs ---------------- */
let view = 'env';
function setView(v) {
  if (v === view) { window.scrollTo({top:0, behavior:'smooth'}); return; }
  view = v; sfx('tap');
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
  $('#paydayBtn').classList.toggle('gone', v !== 'env');
  if (v === 'hist') { ledgerPage = 0; renderHist(); }
  if (v === 'more') renderMore();
  if (v === 'env') renderGrid(true);
  window.scrollTo(0, 0);
}

/* ---------------- sheets ---------------- */
let sheetOpen = false, sheetClose = null;
function openSheet(html, {onClose} = {}) {
  const w = $('#sheetWrap'), sh = $('#sheet');
  sh.innerHTML = `<div class="grab"></div><button class="x" data-a="close" aria-label="Close">✕</button>` + html;
  sh.scrollTop = 0; w.classList.add('on'); w.setAttribute('aria-hidden', 'false'); sheetOpen = true; sheetClose = onClose || null;
  sfx('pop');
  return sh;
}
function closeSheet() {
  if (!sheetOpen) return Promise.resolve();
  const w = $('#sheetWrap'); w.classList.remove('on'); w.setAttribute('aria-hidden', 'true'); sheetOpen = false;
  const f = sheetClose; sheetClose = null; if (f) f();
  maybeReload();
  return wait(calm() ? 60 : 260);
}
$('#sheetBg').addEventListener('click', () => closeSheet());
$('#sheet').addEventListener('click', e => { if (e.target.closest('[data-a="close"]')) closeSheet(); });
let tStart = null;
$('#sheet').addEventListener('touchstart', e => { const sh = $('#sheet'); tStart = sh.scrollTop <= 0 && !e.target.closest('input,textarea,select,.keypad,.split,.amtfield,.quick,.rcpt') ? e.touches[0].clientY : null; }, {passive:true});
$('#sheet').addEventListener('touchend', e => { if (tStart != null && e.changedTouches[0].clientY - tStart > 110) closeSheet(); tStart = null; }, {passive:true});

/* keypad */
function keypadHTML() { return `<div class="keypad">${[1,2,3,4,5,6,7,8,9,'00',0,'⌫'].map(k => `<button type="button" data-k="${k}">${k}</button>`).join('')}</div>`; }
function bindKeypad(root, onChange, init = 0) {
  let digits = init > 0 ? String(init) : '';
  const val = () => parseInt(digits || '0', 10);
  $('.keypad', root).addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    const k = b.dataset.k;
    if (k === '⌫') digits = digits.slice(0, -1); else if (digits.length < 8) digits = (digits + k).replace(/^0+/, '');
    sfx('tap'); onChange(val(), true);
  });
  $$('.quick button', root).forEach(b => b.addEventListener('click', () => { digits = String(val() + (+b.dataset.add)); sfx('tap'); onChange(val(), true); }));
  onChange(val(), false);
  return {get:val, set(c) { digits = c > 0 ? String(c) : ''; onChange(val(), true); }};
}
const quickHTML = (adds = [500, 1000, 2000, 5000]) => `<div class="quick">${adds.map(a => `<button type="button" data-add="${a}">+${fmt(a).replace('.00', '')}</button>`).join('')}</div>`;
function setBig(el, c, pop) { el.textContent = fmt(c); if (pop && !calm()) cls(el, 'pop', 200); }

/* amount pad: a keypad that pops over anything, so nobody has to fight a text box */
let padOpen = false;
function amountPad({title = 'How much?', value = 0, hint = '', presets = [], max = null} = {}) {
  return new Promise(resolve => {
    const P = $('#pad');
    let c = Math.max(0, Math.round(value) || 0), fresh = c > 0;
    P.innerHTML = `<div class="pad-bg" data-p="cancel"></div><div class="pad-card" role="dialog" aria-modal="true">
      <div class="grab"></div><button type="button" class="x" data-p="cancel" aria-label="Close">✕</button>
      <h2>${esc(title)}</h2>
      <div class="bigamt" id="padAmt">$0.00</div><div class="sub" id="padSub"></div>
      ${presets.length ? `<div class="chips presets">${presets.map(p => `<button type="button" class="chip" data-set="${p.value}">${esc(p.label)}</button>`).join('')}</div>` : ''}
      ${keypadHTML()}
      <div class="quick">${[500, 1000, 5000, 10000].map(a => `<button type="button" data-add="${a}">+${fmt(a).replace('.00', '')}</button>`).join('')}<button type="button" data-p="clear" class="clr">Clear</button></div>
      <button type="button" class="btn" data-p="done">Done</button></div>`;
    const big = $('#padAmt', P), sub = $('#padSub', P);
    const paint = pop => {
      const over = max != null && c > max;
      setBig(big, c, pop); big.classList.toggle('fresh', fresh && !over); big.classList.toggle('over', over);
      sub.textContent = over ? `That's more than the ${fmt(max)} there is` : fresh ? (hint ? hint + ' Type to replace it.' : 'Type to replace it, or ⌫ to change it') : hint;
      $('[data-p="done"]', P).disabled = over;
    };
    paint(false);
    P.classList.remove('hidden'); void P.offsetWidth; P.classList.add('on'); padOpen = true; sfx('pop');
    const end = v => {
      P.classList.remove('on'); P.onclick = null; padOpen = false;
      setTimeout(() => { if (!padOpen) { P.classList.add('hidden'); P.innerHTML = ''; } }, calm() ? 0 : 260);
      resolve(v);
    };
    P.onclick = ev => {
      const k = ev.target.closest('[data-k]'), add = ev.target.closest('[data-add]'), p = ev.target.closest('[data-p]'), set = ev.target.closest('[data-set]');
      if (set) { c = +set.dataset.set; fresh = false; sfx('pop'); paint(true); return; }
      if (k) {
        let s = k.dataset.k === '⌫' ? String(c || '').slice(0, -1) : ((fresh ? '' : String(c || '')) + k.dataset.k).replace(/^0+/, '').slice(0, 8);
        fresh = false; c = parseInt(s || '0', 10); sfx('tap'); paint(true);
      } else if (add) { c += +add.dataset.add; fresh = false; sfx('tap'); paint(true); }
      else if (p) {
        if (p.dataset.p === 'clear') { c = 0; fresh = false; sfx('tap'); paint(true); }
        else if (p.dataset.p === 'done') { sfx('pop'); end(c); }
        else end(null);
      }
    };
  });
}
/* a tappable amount that opens the amount pad */
function amtField(c, id = '', ph = '$0', cls = 'amtfield') { return `<button type="button" class="${cls}${c ? '' : ' empty'}"${id ? ` id="${id}"` : ''} data-c="${c || 0}" data-ph="${esc(ph)}">${c ? fmt(c) : esc(ph)}</button>`; }
function setAmt(b, c) { if (!b) return; b.dataset.c = c || 0; b.textContent = c ? fmt(c) : b.dataset.ph; b.classList.toggle('empty', !c); }
const amtOf = b => (b && +b.dataset.c) || 0;
function pickAmt(b, title, hint) { return amountPad({title, value:amtOf(b), hint}).then(v => { if (v != null) { setAmt(b, v); if (!calm()) cls(b, 'wiggle', 500); } return v; }); }

/* plus/minus buttons: tap for one step, hold to keep going faster */
let holdStop = null;
['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => { if (holdStop) holdStop(); }));
function holdRepeat(root, onStep) {
  let timer = null, n = 0, lastDown = 0;
  const stop = () => { clearTimeout(timer); timer = null; holdStop = null; };
  const tick = b => { if (!b.isConnected || n > 300) return stop(); n++; onStep(b, +b.dataset.d * (n > 24 ? 5 : n > 10 ? 2 : 1)); timer = setTimeout(() => tick(b), n > 10 ? 70 : 115); };
  root.addEventListener('pointerdown', ev => {
    const b = ev.target.closest('[data-d]'); if (!b || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    ev.preventDefault(); stop(); lastDown = Date.now(); n = 0; holdStop = stop;
    onStep(b, +b.dataset.d); timer = setTimeout(() => tick(b), 420);
  });
  root.addEventListener('click', ev => { const b = ev.target.closest('[data-d]'); if (!b || Date.now() - lastDown < 1500) return; onStep(b, +b.dataset.d); });
  root.addEventListener('contextmenu', ev => { if (ev.target.closest('[data-d]')) ev.preventDefault(); });
}
function stepperHTML(c, ph = '$0') { return `<div class="stepper"><button type="button" data-d="-500" aria-label="Less">−</button>${amtField(c, '', ph, 'amtbox')}<button type="button" data-d="500" aria-label="More">+</button></div>`; }

/* ---------------- busy guard for animations ---------------- */
let busy = false;
async function run(fn) { if (busy) return; busy = true; try { await fn(); } finally { busy = false; maybeReload(); } }
async function openFlap(id, on) {
  const el = envEl(id); if (!el || id === 'loose') return;
  el.classList.toggle('open', on); if (on) sfx('flap');
}
function scrollIntoViewIfNeeded(el) {
  if (!el) return Promise.resolve();
  const r = el.getBoundingClientRect(), top = 80, bottom = innerHeight - 160;
  if (r.top >= top && r.bottom <= bottom) return Promise.resolve();
  window.scrollBy({top:r.top - (innerHeight / 2 - r.height / 2), behavior:calm() ? 'auto' : 'smooth'});
  return wait(calm() ? 0 : 380);
}

/* animate money going from one account to another */
async function animateMove(from, to, amt) {
  const a = envEl(from), b = envEl(to);
  if (to !== 'loose') await scrollIntoViewIfNeeded(b);
  openFlap(from, true); openFlap(to, true);
  await wait(calm() ? 0 : 250);
  sfx('swish');
  const n = clamp(Math.ceil(amt / 2500), 2, 5), P = [];
  for (let i = 0; i < n; i++) P.push(fly(center(a || b), center(b || a), {delay:i * 110}));
  await Promise.all(P);
  renderHeader(); refreshEnv(from); refreshEnv(to);
  if (b) cls(b, to === 'loose' ? 'bump' : 'wiggle', 600);
  if (b && to !== 'loose') reward(b); else sfx('coin');
  await wait(calm() ? 0 : 350);
  openFlap(from, false); openFlap(to, false);
}
async function animateSpend(from, amt) {
  const el = envEl(from);
  await scrollIntoViewIfNeeded(el);
  openFlap(from, true);
  await wait(calm() ? 0 : 280);
  const c = center(el || $('#totalCard'));
  popText({x:c.x, y:c.y - 30}, '-' + fmt(amt), 'out');
  const coins = dropCoins(c, clamp(Math.ceil(amt / 1500) + 3, 4, 10));
  await wait(calm() ? 0 : 300);
  renderHeader(); refreshEnv(from);
  if (from === 'loose' && el) cls(el, 'bump', 500);
  await wait(calm() ? 0 : 500);
  openFlap(from, false);
  await coins;
}
async function animateIncome(to, amt) {
  const b = envEl(to);
  if (to !== 'loose') await scrollIntoViewIfNeeded(b);
  openFlap(to, true);
  const start = {x:innerWidth / 2, y:innerHeight + 30};
  sfx('swish');
  const n = clamp(Math.ceil(amt / 2500), 2, 5), P = [];
  for (let i = 0; i < n; i++) P.push(fly(start, center(b), {delay:i * 120}));
  await Promise.all(P);
  sfx('chaching'); popText(center(b), '+' + fmt(amt), 'in'); if (to !== 'loose') sparkle(b);
  renderHeader(); refreshEnv(to); cls(b, to === 'loose' ? 'bump' : 'wiggle', 600);
  await wait(calm() ? 0 : 400);
  openFlap(to, false);
}

/* ---------------- envelope detail ---------------- */
function activityFor(id, max = 20) {
  return S.tx.filter(t => (t.kind === 'payday' ? t.alloc.some(a => a.id === id) || (id === 'loose' && t.loose) : txIds(t).includes(id))).slice(0, max);
}
function openAccount(id) {
  if (busy) return;
  const isLoose = id === 'loose', e = env(id);
  if (!isLoose && !e) return;
  const b = bal(id), spent = spentSince(id);
  const sh = openSheet(`
    ${isLoose ? `<div class="big-env" style="width:150px;margin-top:10px"><div style="font-size:90px;text-align:center;line-height:1.4">💵</div></div>`
      : `<div class="big-env"><div class="env" style="--c:${e.color}"><div class="cash">${cashHTML(envState(e).bills)}</div><div class="pocket"></div><div class="flap"></div><div class="stamp">${e.emoji}</div></div></div>`}
    <div class="detail-name">${isLoose ? 'Loose cash' : esc(e.name)}</div>
    <div class="detail-amt${b < 0 ? ' neg' : ''}" id="dAmt">${fmt(b)}</div>
    <div class="detail-sub">${isLoose ? 'Money that isn\'t in an envelope yet' : (e.plan ? `Gets ${fmt(e.plan)} each payday` : 'No payday amount set') + (spent ? ` · ${fmt(spent)} spent since payday` : '')}</div>
    <div class="acts">
      <button class="act" data-a="spend"><span class="ai">🛍️</span>Spend</button>
      <button class="act" data-a="add"><span class="ai">💵</span>${isLoose ? 'Add money' : 'Add'}</button>
      <button class="act" data-a="move"><span class="ai">🔀</span>Move</button>
      ${isLoose ? `<button class="act" data-a="payday"><span class="ai">🎉</span>Payday</button>` : `<button class="act" data-a="edit"><span class="ai">✏️</span>Edit</button>`}
    </div>
    <h3>Recent</h3>
    <div>${txListHTML(activityFor(id))}</div>`);
  if (!isLoose) setTimeout(() => { const big = $('.big-env .env', sh); if (big) { big.classList.add('open'); sfx('flap'); } }, 220);
  $('.acts', sh).addEventListener('click', ev => {
    const a = ev.target.closest('[data-a]')?.dataset.a;
    if (a === 'spend') spendFlow(id); else if (a === 'add') addFlow(id); else if (a === 'move') moveFlow(id);
    else if (a === 'edit') editEnv(id); else if (a === 'payday') closeSheet().then(paydayFlow);
  });
}

/* ---------------- spend ---------------- */
function spendFlow(id) {
  const name = nameOf(id);
  const sh = openSheet(`<h2>Spend from ${esc(name)} ${emojiOf(id)}</h2>
    <div class="bigamt" id="kAmt">$0.00</div><div class="sub" id="kSub"></div>
    ${keypadHTML()}${quickHTML([500, 1000, 2000, 5000])}
    <label class="field"><span>What for? (optional)</span><input id="kNote" maxlength="60" placeholder="Walmart, gas station, pizza…" autocomplete="off"></label>
    <div id="kCover"></div>
    <button class="btn red" id="kGo" disabled>Spend it</button>`);
  let amt = 0;
  const k = bindKeypad(sh, (c, pop) => {
    amt = c; const left = bal(id) - c;
    setBig($('#kAmt', sh), c, pop);
    $('#kAmt', sh).classList.toggle('over', left < 0);
    $('#kSub', sh).textContent = c ? (left >= 0 ? `${fmt(left)} left in ${name}` : `That's ${fmt(-left)} more than ${name} has`) : `${name} has ${fmt(bal(id))}`;
    $('#kGo', sh).disabled = !c; $('#kCover', sh).innerHTML = '';
  });
  $('#kGo', sh).addEventListener('click', () => trySpend(sh, id, amt, $('#kNote', sh).value.trim()));
  return k;
}
/* spend, or if the envelope is short, offer to grab the gap from another one (like the cash envelopes) */
function trySpend(sh, id, amt, note) {
  const name = nameOf(id), have = bal(id);
  if (amt <= have) { closeSheet().then(() => run(async () => { doSpend(id, amt, note); await animateSpend(id, amt); })); return; }
  sfx('error'); cls($('#kAmt', sh), 'shake', 500);
  const gap = amt - Math.max(have, 0);
  const opts = [...(id !== 'loose' && S.cash >= gap ? [{id:'loose', b:S.cash}] : []), ...S.envelopes.filter(e => e.id !== id && e.bal >= gap).map(e => ({id:e.id, b:e.bal}))];
  $('#kCover', sh).innerHTML = `<div class="warn">${esc(name)} only has ${fmt(have)}. Grab the other ${fmt(gap)} from:</div>
    <div class="cover">${opts.map(o => `<button class="opt" data-from="${o.id}">${emojiOf(o.id)} ${esc(nameOf(o.id))}<span>${fmt(o.b)}</span></button>`).join('') || '<div class="note">No envelope has enough to cover it.</div>'}</div>
    <button class="link red" data-force="1">Spend anyway (${esc(name)} goes below zero)</button>`;
  $('#kCover', sh).scrollIntoView({behavior:'smooth', block:'center'});
  $('#kCover', sh).onclick = ev => {
    const o = ev.target.closest('[data-from]'), f = ev.target.closest('[data-force]');
    if (o) { const src = o.dataset.from; closeSheet().then(() => run(async () => { doMove(src, id, gap, 'Covered a purchase'); await animateMove(src, id, gap); doSpend(id, amt, note); await animateSpend(id, amt); })); }
    else if (f) closeSheet().then(() => run(async () => { doSpend(id, amt, note); await animateSpend(id, amt); }));
  };
}

/* ---------------- quick sheet: one tap on an envelope ---------------- */
function quickFlow(id) {
  if (busy) return;
  const e = env(id); if (!e) return;
  let amt = 0, src = S.cash > 0 ? 'loose' : 'new';
  const sh = openSheet(`<h2>${e.emoji} ${esc(e.name)}</h2>
    <div class="bigamt" id="kAmt">$0.00</div><div class="sub" id="kSub"></div>
    ${keypadHTML()}${quickHTML([500, 1000, 2000, 5000])}
    <div class="qgo"><button class="btn red" id="qSpend" disabled>🛍️ Spend</button><button class="btn" id="qAdd" disabled>💵 Add</button></div>
    ${S.cash > 0 ? `<div class="qsrc"><span>Add from</span><div class="seg" id="qSrc"><button data-s="loose">Loose cash</button><button data-s="new">New money</button></div></div>` : ''}
    <div class="sub qnote" id="qSrcNote"></div>
    <div id="bwSlot"></div>
    <label class="field"><span>Note (optional)</span><input id="kNote" maxlength="60" placeholder="Walmart, gas station, tips…" autocomplete="off"></label>
    <div id="kCover"></div>
    <button class="link" id="qMore">Move, edit or see history for ${esc(e.name)} ›</button>`);
  const upd = () => {
    const b = bal(id);
    $$('#qSrc button', sh).forEach(x => x.classList.toggle('on', x.dataset.s === src));
    $('#kAmt', sh).classList.remove('over');
    $('#kSub', sh).textContent = !amt ? `${e.name} has ${fmt(b)}` : (b - amt >= 0 ? `Spend leaves ${fmt(b - amt)} · Add makes ${fmt(b + amt)}` : `Add makes ${fmt(b + amt)} · Spend is ${fmt(amt - b)} more than it has`);
    const fromLoose = src === 'loose' ? Math.min(looseAvail(), amt) : 0;
    $('#qSrcNote', sh).textContent = !amt ? '' : src === 'new' ? 'Add counts as new money coming in' : fromLoose < amt ? `Add uses all ${fmt(S.cash)} of loose cash, and ${fmt(amt - fromLoose)} counts as new money` : `Add takes it from loose cash (${fmt(S.cash)} there)`;
    $('#qSpend', sh).disabled = $('#qAdd', sh).disabled = !amt;
    $('#kCover', sh).innerHTML = '';
    const p = planAdd(amt, src === 'loose');
    $('#qAdd', sh).disabled = !amt || p.over;
    if (amt && p.over) showBankWarn($('#bwSlot', sh), p.free, p.max, () => kq.set(p.max)); else $('#bwSlot', sh).innerHTML = '';
  };
  $('#qSrc', sh)?.addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { src = b.dataset.s; sfx('tap'); upd(); } });
  const kq = bindKeypad(sh, (c, pop) => { amt = c; setBig($('#kAmt', sh), c, pop); upd(); });
  $('#qSpend', sh).addEventListener('click', () => trySpend(sh, id, amt, $('#kNote', sh).value.trim()));
  $('#qAdd', sh).addEventListener('click', () => {
    const note = $('#kNote', sh).value.trim(), fromLoose = src === 'loose' ? Math.min(looseAvail(), amt) : 0, extra = amt - fromLoose;
    closeSheet().then(() => run(async () => {
      if (fromLoose > 0) { doMove('loose', id, fromLoose, note); await animateMove('loose', id, fromLoose); }
      if (extra > 0) { doIncome(id, extra, note); await animateIncome(id, extra); }
    }));
  });
  $('#qMore', sh).addEventListener('click', () => openAccount(id));
}

/* ---------------- add ---------------- */
function addFlow(id) {
  const isLoose = id === 'loose', name = nameOf(id);
  let src = !isLoose && S.cash > 0 ? 'loose' : 'new';
  const sh = openSheet(`<h2>Add to ${esc(name)} ${emojiOf(id)}</h2>
    ${isLoose ? '' : `<div class="seg" id="aSrc"><button data-s="loose">From loose cash</button><button data-s="new">New money</button></div>`}
    <div class="bigamt" id="kAmt">$0.00</div><div class="sub" id="kSub"></div>
    ${keypadHTML()}${quickHTML([500, 1000, 2000, 5000])}
    <div id="aNoteWrap"><label class="field"><span>Where's it from? (optional)</span><input id="kNote" maxlength="60" placeholder="Tips, side job, birthday money…" autocomplete="off"></label></div>
    <div id="bwSlot"></div>
    <button class="btn" id="kGo" disabled>Put it in</button>`);
  let amt = 0, ka = null;
  const upd = () => {
    $$('#aSrc button', sh).forEach(b => b.classList.toggle('on', b.dataset.s === src));
    $('#aNoteWrap', sh).classList.toggle('hidden', src === 'loose');
    const over = src === 'loose' && amt > S.cash;
    $('#kAmt', sh).classList.toggle('over', over);
    $('#kSub', sh).textContent = src === 'loose' ? (over ? `Loose cash only has ${fmt(S.cash)}` : `Loose cash has ${fmt(S.cash)}`) : 'Extra money coming in';
    const p = planAdd(amt, false), capped = src === 'new' && amt && p.over;
    $('#kGo', sh).disabled = !amt || over || capped;
    if (capped) showBankWarn($('#bwSlot', sh), p.free, p.free, () => ka.set(p.free)); else $('#bwSlot', sh).innerHTML = '';
  };
  $('#aSrc', sh)?.addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { src = b.dataset.s; sfx('tap'); upd(); } });
  ka = bindKeypad(sh, (c, pop) => { amt = c; setBig($('#kAmt', sh), c, pop); upd(); });
  $('#kGo', sh).addEventListener('click', () => {
    const note = $('#kNote', sh).value.trim();
    closeSheet().then(() => run(async () => {
      if (src === 'loose') { doMove('loose', id, amt, ''); await animateMove('loose', id, amt); }
      else { doIncome(id, amt, note); await animateIncome(id, amt); }
    }));
  });
}

/* ---------------- move ---------------- */
function moveFlow(id) {
  const name = nameOf(id);
  const targets = [...(id !== 'loose' ? ['loose'] : []), ...S.envelopes.filter(e => e.id !== id).map(e => e.id)];
  if (!targets.length) { toast('Make another envelope first'); return; }
  let to = null, amt = 0;
  const sh = openSheet(`<h2>Move from ${esc(name)} ${emojiOf(id)}</h2>
    <div class="sub" style="text-align:left;margin-bottom:8px">Move it to:</div>
    <div class="chips" id="mTo">${targets.map(t => `<button class="chip" data-to="${t}">${emojiOf(t)} ${esc(nameOf(t))}</button>`).join('')}</div>
    <div class="bigamt" id="kAmt" style="margin-top:12px">$0.00</div><div class="sub" id="kSub"></div>
    ${keypadHTML()}
    <div class="quick"><button type="button" data-all="1">All of it</button></div>
    <button class="btn" id="kGo" disabled>Move it</button>`);
  const upd = () => {
    const over = amt > bal(id);
    $('#kAmt', sh).classList.toggle('over', over);
    $('#kSub', sh).textContent = over ? `${name} only has ${fmt(bal(id))}` : `${name} has ${fmt(bal(id))}`;
    $('#kGo', sh).disabled = !amt || !to || over;
    $('#kGo', sh).textContent = to ? `Move it to ${nameOf(to)}` : 'Pick where it goes';
  };
  $('#mTo', sh).addEventListener('click', ev => { const b = ev.target.closest('[data-to]'); if (!b) return; to = b.dataset.to; sfx('tap'); $$('#mTo .chip', sh).forEach(c => c.classList.toggle('on', c === b)); upd(); });
  const k = bindKeypad(sh, (c, pop) => { amt = c; setBig($('#kAmt', sh), c, pop); upd(); });
  $('[data-all]', sh).addEventListener('click', () => k.set(Math.max(bal(id), 0)));
  $('#kGo', sh).addEventListener('click', () => closeSheet().then(() => run(async () => { doMove(id, to, amt, ''); await animateMove(id, to, amt); })));
}

/* ---------------- edit / new envelope ---------------- */
function editEnv(id) {
  const e = id ? env(id) : null;
  const d = e ? {...e} : {name:'', emoji:EMOJIS[S.envelopes.length % EMOJIS.length], color:COLORS[S.envelopes.length % COLORS.length], plan:0};
  const sh = openSheet(`<h2>${e ? 'Edit envelope' : 'New envelope'}</h2>
    <div class="big-env" style="width:170px;margin-top:70px"><div class="env" id="pv" style="--c:${d.color}"><div class="cash">${cashHTML(1)}</div><div class="pocket"></div><div class="flap"></div><div class="stamp">${d.emoji}</div></div></div>
    <label class="field"><span>Name</span><input id="eName" maxlength="40" value="${esc(d.name)}" placeholder="Groceries" autocomplete="off"></label>
    <div class="seg" id="eKind"><button type="button" data-k="env" class="${d.bill ? '' : 'on'}">Spending money</button><button type="button" data-k="bill" class="${d.bill ? 'on' : ''}">Monthly bill</button></div>
    <div id="ePlanF" class="field${d.bill ? ' hidden' : ''}"><span>Goes in each payday</span>${amtField(d.plan, 'ePlan', 'Tap to set an amount')}</div>
    <div id="eBillF" class="${d.bill ? '' : 'hidden'}"><div class="field"><span>Bill amount each month</span>${amtField(d.bill?.amt || 0, 'eBillAmt', 'Tap to set an amount')}</div>
      <label class="field"><span>Due on day</span><select id="eDue">${Array.from({length:31}, (_, i) => `<option value="${i + 1}" ${(d.bill?.due || 1) === i + 1 ? 'selected' : ''}>${ordinal(i + 1)} of the month</option>`).join('')}</select></label>
      <p class="note sm">Payday splits the bill across your paychecks before it's due.</p></div>
    <h3>Sticker</h3><div class="emojis" id="eEmo">${EMOJIS.map(x => `<button type="button" class="${x === d.emoji ? 'on' : ''}">${x}</button>`).join('')}</div>
    <h3>Color</h3><div class="colors" id="eCol">${COLORS.map(c => `<button type="button" style="--c:${c}" data-c="${c}" class="${c === d.color ? 'on' : ''}"></button>`).join('')}</div>
    <button class="btn" id="eSave">${e ? 'Save' : 'Make envelope'}</button>
    ${e ? `<button class="link red" id="eDel">Delete this envelope</button>` : ''}`);
  const pv = $('#pv', sh);
  setTimeout(() => { pv.classList.add('open'); sfx('flap'); }, 250);
  let isBill = !!d.bill;
  $('#eKind', sh).addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; isBill = b.dataset.k === 'bill'; $$('#eKind button', sh).forEach(x => x.classList.toggle('on', x === b)); $('#ePlanF', sh).classList.toggle('hidden', isBill); $('#eBillF', sh).classList.toggle('hidden', !isBill); sfx('tap'); });
  $('#eBillAmt', sh).addEventListener('click', () => pickAmt($('#eBillAmt', sh), 'Bill amount each month'));
  $('#ePlan', sh).addEventListener('click', () => pickAmt($('#ePlan', sh), 'Goes in each payday', `Every ${S.period === 'monthly' ? 'month' : 'payday'}, this much goes in`));
  $('#eEmo', sh).addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; d.emoji = b.textContent; $$('#eEmo button', sh).forEach(x => x.classList.toggle('on', x === b)); $('.stamp', pv).textContent = d.emoji; cls(pv, 'wiggle'); sfx('pop'); });
  $('#eCol', sh).addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; d.color = b.dataset.c; $$('#eCol button', sh).forEach(x => x.classList.toggle('on', x === b)); pv.style.setProperty('--c', d.color); cls(pv, 'wiggle'); sfx('pop'); });
  $('#eSave', sh).addEventListener('click', () => {
    const name = $('#eName', sh).value.trim();
    if (!name) { cls($('#eName', sh), 'shake', 500); sfx('error'); $('#eName', sh).focus(); return; }
    const plan = isBill ? 0 : amtOf($('#ePlan', sh)), billAmt = amtOf($('#eBillAmt', sh));
    if (isBill && !billAmt) { cls($('#eBillAmt', sh), 'shake', 500); sfx('error'); toast('Set the bill amount'); return; }
    const bill = isBill ? {amt:billAmt, due:+$('#eDue', sh).value} : null;
    if (e) { Object.assign(e, {name, emoji:d.emoji, color:d.color, plan, updatedAt:Date.now()}); if (bill) e.bill = bill; else delete e.bill; save(); closeSheet().then(() => { renderAll(); const el = envEl(e.id); cls(el, 'wiggle'); }); }
    else {
      const n = {id:uid(), name, emoji:d.emoji, color:d.color, plan, bal:0, createdAt:Date.now(), updatedAt:Date.now(), ...(bill ? {bill} : {})};
      S.envelopes.push(n); save();
      closeSheet().then(() => { renderHeader(); renderGrid(); const el = envEl(n.id); if (el) { el.classList.add('enter'); el.addEventListener('animationend', () => el.classList.remove('enter'), {once:true}); scrollIntoViewIfNeeded(el); } sfx('chaching'); toast(`${name} is ready ✉️`); });
    }
  });
  $('#eDel', sh)?.addEventListener('click', () => {
    const b = $('#eDel', sh);
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = e.bal ? `Yes, delete it (its ${fmt(e.bal)} goes to loose cash)` : 'Yes, delete it'; sfx('error'); return; }
    closeSheet().then(() => run(async () => {
      if (view !== 'env') { setView('env'); await wait(100); }
      if (e.bal) { const amt = e.bal; doMove(e.id, 'loose', amt, 'Closed ' + e.name); await animateMove(e.id, 'loose', amt); }
      const el = envEl(e.id);
      if (el && !calm()) await el.animate([{transform:'scale(1)', opacity:1}, {transform:'scale(.2) rotate(20deg)', opacity:0}], {duration:350, easing:'ease-in', fill:'both'}).finished;
      S.envelopes = S.envelopes.filter(x => x.id !== e.id); save(); renderAll(); toast(`${e.name} is gone`);
    }));
  });
}

/* ---------------- paycheck hours check (1.12) ----------------
   Optional, before the split: hours on this check times the hourly rate, compared with what came in.
   It never blocks payday and never moves money. Hours are kept as whole hundredths, money as whole cents. */
const HOURS_MAX = 99999; // 999.99 hours
function parseHours(s) {
  const v = String(s ?? '').trim().replace(/,/g, '.');
  if (v === '') return 0;
  if (!/^\d{1,3}(?:\.\d{0,2})?$|^\.\d{1,2}$/.test(v)) return null;
  const [a, b = ''] = v.split('.');
  return (+a || 0) * 100 + +(b + '00').slice(0, 2);
}
const fmtHours = h => { const w = intDiv(h, 100), f = h % 100; return f ? `${w}.${String(f).padStart(2, '0').replace(/0$/, '')}` : String(w); };
/* expected pay before taxes: regular hours at the rate, overtime hours at time and a half, each rounded to the cent */
const hoursGross = (h, ot, rate) => intDiv(h * rate + 50, 100) + intDiv(ot * rate * 3 + 100, 200);
/* take-home share of a check in tenths of a percent (812 = 81.2%) */
const perMille = (net, base) => base > 0 ? intDiv(net * 1000 + intDiv(base, 2), base) : null;
const validHours = x => !!x && typeof x === 'object' && [x.h, x.ot, x.rate, x.gross, x.stub].every(n => Number.isSafeInteger(n) && n >= 0) &&
  x.h <= HOURS_MAX && x.ot <= HOURS_MAX && (x.h + x.ot) > 0 && x.rate > 0 && (x.th === null || Number.isSafeInteger(x.th));
/* the usual take-home share, from up to the last 6 checks that had an hours check (the middle value, so one odd check doesn't move it) */
function usualTakeHome(exceptId) {
  const vals = S.tx.filter(t => t.kind === 'payday' && !t.undone && t.id !== exceptId && validHours(t.hours) && Number.isSafeInteger(t.hours.th) && t.hours.th > 0 && t.hours.th <= 1000)
    .slice(0, 6).map(t => t.hours.th).sort((a, b) => a - b);
  if (vals.length < 2) return null;
  const m = vals.length >> 1;
  return vals.length % 2 ? vals[m] : intDiv(vals[m - 1] + vals[m] + 1, 2);
}
const pctText = pm => `${intDiv(pm, 10)}${pm % 10 ? '.' + (pm % 10) : ''}%`;
/* one check: {ok:false, why} while something is missing, else the comparison and plain notes */
function checkHours({h, ot, rate, stub, net}) {
  if (h === null || ot === null) return {ok:false, why:'Type hours like 80 or 37.5.'};
  if (h + ot <= 0) return {ok:false, why:'Type the hours on this check.'};
  if (h > HOURS_MAX || ot > HOURS_MAX) return {ok:false, why:'That is more hours than one check can have.'};
  if (!(rate > 0)) return {ok:false, why:'Set your hourly rate.'};
  const gross = hoursGross(h, ot, rate), base = stub || gross, notes = [];
  let kind = 'ok';
  const diff = stub ? stub - gross : 0;
  if (stub && Math.abs(diff) > 100) { kind = 'warn'; notes.push(diff < 0 ? `The stub shows ${fmt(-diff)} less than hours × rate. Worth checking the hours or the rate on the stub.` : `The stub shows ${fmt(diff)} more than hours × rate. That can be a bonus, tips or a rate change.`); }
  else if (stub) notes.push(diff ? `The stub matches hours × rate, off by ${fmt(Math.abs(diff))} of rounding.` : 'The stub matches hours × rate exactly.');
  const th = net > 0 && net <= base ? perMille(net, base) : null; // only a real take-home share (never over 100%) is kept
  if (net > base) { kind = 'warn'; notes.push(`More came in than ${stub ? 'the stub' : 'hours × rate'} before taxes. Check the amount, the hours or the rate.`); }
  const usual = usualTakeHome();
  if (th !== null && net <= base && usual !== null && usual - th >= 30) { kind = 'warn'; notes.push(`You usually keep about ${pctText(usual)} after taxes and deductions. This check is ${pctText(th)}, so it's worth a look at the stub.`); }
  return {ok:true, kind, gross, base, stub, th, usual, notes, rec:{h, ot, rate, gross, stub, th}};
}

/* ---------------- payday ---------------- */
function paydayFlow({amount = null, bk = null} = {}) {
  if (busy) return;
  if (!S.envelopes.length) { toast('Make an envelope first'); editEnv(null); return; }
  let total = 0, note = 'Paycheck';
  const sh = openSheet(`<h2>Payday! 🎉</h2>
    <div class="chips" id="pSrc">${SOURCES.map(s => `<button class="chip${s === note ? ' on' : ''}">${s}</button>`).join('')}</div>
    <div class="bigamt" id="kAmt" style="margin-top:12px">$0.00</div><div class="sub" id="kSub">How much came in?</div>
    ${keypadHTML()}
    <button type="button" class="hc-open" id="hcOpen" aria-expanded="false">🕒 Check the hours on this check <small>optional</small></button>
    <div class="hc hidden" id="hc">
      <div class="hc-f">
        <label class="field"><span>Hours</span><input id="hcH" inputmode="decimal" autocomplete="off" placeholder="80" value="${S.settings.payHours ? fmtHours(S.settings.payHours) : ''}"></label>
        <label class="field"><span>Overtime hours</span><input id="hcOt" inputmode="decimal" autocomplete="off" placeholder="0"></label>
      </div>
      <div class="hc-f">
        <div class="field"><span>Hourly rate</span>${amtField(S.settings.payRate || 0, 'hcRate', 'Tap to set')}</div>
        <div class="field"><span>Before taxes on the stub</span>${amtField(0, 'hcStub', 'Optional')}</div>
      </div>
      <div id="hcOut" role="status" aria-live="polite"></div>
      <p class="note sm">Only a check. Overtime counts at time and a half. Payday works the same whether you use this or not.</p>
    </div>
    <div id="bwSlot"></div>
    <button class="btn gold" id="pNext" disabled>Split it up 👉</button>`);
  const hcBox = $('#hc', sh), hcBtn = $('#hcOpen', sh), hcOut = $('#hcOut', sh);
  let hcRes = null;
  const hcPaint = () => {
    hcRes = null; hcOut.innerHTML = ''; hcOut.removeAttribute('data-kind');
    if (hcBox.classList.contains('hidden') || note !== 'Paycheck') return;
    const r = checkHours({h:parseHours($('#hcH', sh).value), ot:parseHours($('#hcOt', sh).value), rate:amtOf($('#hcRate', sh)), stub:amtOf($('#hcStub', sh)), net:total});
    if (!r.ok) { hcOut.innerHTML = `<small>${esc(r.why)}</small>`; return; }
    hcRes = r;
    hcOut.dataset.kind = r.kind;
    hcOut.innerHTML = `<div class="hc-row"><span>Hours × rate, before taxes</span><b>${fmt(r.gross)}</b></div>
      ${r.stub ? `<div class="hc-row"><span>Stub, before taxes</span><b>${fmt(r.stub)}</b></div>` : ''}
      <div class="hc-row"><span>Came in</span><b>${fmt(total)}</b></div>
      ${r.th !== null ? `<div class="hc-row"><span>You kept</span><b>${pctText(r.th)}</b></div>` : ''}
      ${r.notes.map(n => `<p>${esc(n)}</p>`).join('') || `<p>${r.kind === 'ok' ? 'Looks right for the hours you worked.' : ''}</p>`}`;
  };
  hcBtn.addEventListener('click', () => { const open = hcBox.classList.toggle('hidden') === false; hcBtn.setAttribute('aria-expanded', String(open)); sfx('tap'); hcPaint(); if (open && !$('#hcH', sh).value) $('#hcH', sh).focus(); });
  $$('#hcH,#hcOt', sh).forEach(i => i.addEventListener('input', hcPaint));
  $('#hcRate', sh).addEventListener('click', () => pickAmt($('#hcRate', sh), 'Hourly rate').then(hcPaint));
  $('#hcStub', sh).addEventListener('click', () => pickAmt($('#hcStub', sh), 'Pay before taxes on the stub', 'The gross pay line. Leave it at $0 to skip.').then(hcPaint));
  const hcShow = () => { const on = note === 'Paycheck'; hcBtn.classList.toggle('hidden', !on); if (!on) { hcBox.classList.add('hidden'); hcBtn.setAttribute('aria-expanded', 'false'); } hcPaint(); };
  $('#pSrc', sh).addEventListener('click', ev => { const b = ev.target.closest('.chip'); if (!b) return; note = b.textContent; sfx('tap'); $$('#pSrc .chip', sh).forEach(c => c.classList.toggle('on', c === b)); hcShow(); });
  const slot = $('#bwSlot', sh);
  const kp = bindKeypad(sh, (c, pop) => {
    total = c; setBig($('#kAmt', sh), c, pop);
    const free = bankFree(), over = c > free;
    $('#kAmt', sh).classList.toggle('over', over); $('#pNext', sh).disabled = !c || over;
    if (over) showBankWarn(slot, free, free, () => kp.set(free)); else slot.innerHTML = '';
    hcPaint();
  }, amount != null ? amount : S.usualPay || 0);
  if (bk) $('#kSub', sh).textContent = 'From your bank file';
  $('#pNext', sh).addEventListener('click', () => splitStep(total, note, bk && total === amount ? bk : null, note === 'Paycheck' && hcRes ? hcRes.rec : null));
}
function fillToPlan(total) {
  const a = {}; let left = total;
  const bills = S.envelopes.filter(e => e.bill).map(e => ({e, bp:billPlan(e)})).sort((x, y) => x.bp.due.localeCompare(y.bp.due));
  bills.forEach(({e, bp}) => { const g = Math.min(bp.perPay, left); a[e.id] = Math.max(g, 0); left -= a[e.id]; });
  S.envelopes.filter(e => !e.bill).forEach(e => { const g = Math.min(e.plan, left); a[e.id] = Math.max(g, 0); left -= a[e.id]; });
  return a;
}
/* ---------------- payday rules (1.11 prototype) ----------------
   Saved rules propose each paycheck's split: bills first (soonest due), then the moving fund's monthly goal,
   then fixed amounts, then percentages of the paycheck. Nothing moves until Stuff the envelopes. */
const GOAL_DEFAULT = 50000;
const PER_YEAR = {weekly:52, biweekly:26, semimonthly:24, monthly:12};
const monthOf = d => String(d).slice(0, 7);
/* whole-number math only: every amount is integer cents */
const intDiv = (a, b) => (a - a % b) / b;            // a >= 0, b > 0
const ceilDiv = (a, b) => intDiv(a + b - 1, b);
const toDollar = c => c - c % 100;                   // round cents down to a whole dollar
/* Owner's choices, Dec 19: keep Fill to plan as its own button; each percentage rule picks whole paycheck or after bills.
   Moving fund before or after bills stays a setting, after bills by default (bills are covered first). */
const CHOICES = {goalAt:['afterBills', 'beforeBills']};
const CHOICE_DEFAULTS = Object.freeze({goalAt:'afterBills'});
const PCT_OF = ['pay', 'afterBills'];
function cleanOpts(o) {
  const r = {};
  for (const [k, vals] of Object.entries(CHOICES)) r[k] = o && typeof o === 'object' && vals.includes(o[k]) ? o[k] : CHOICE_DEFAULTS[k];
  return r;
}
const pctShare = (base, pct) => toDollar(intDiv(Math.max(0, base) * Math.round(pct * 10), 1000));
function cleanPayRules(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const by = {};
  if (o.by && typeof o.by === 'object' && !Array.isArray(o.by)) for (const [id, r] of Object.entries(o.by).slice(0, 200)) {
    if (!r || typeof r !== 'object') continue;
    if (r.t === 'fixed') by[String(id)] = {t:'fixed', amt:clamp(Math.round(+r.amt || 0), 0, 1e9)};
    else if (r.t === 'pct') by[String(id)] = {t:'pct', pct:clamp(Math.round((+r.pct || 0) * 10) / 10, 0, 100), of:PCT_OF.includes(r.of) ? r.of : 'pay'};
    else if (r.t === 'bill' || r.t === 'skip') by[String(id)] = {t:r.t};
  }
  const g = o.goal && typeof o.goal === 'object' && o.goal.id ? {id:String(o.goal.id), monthly:clamp(Math.round(+o.goal.monthly || 0), 0, 1e9)} : null;
  return {v:1, by, goal:g, leftover:typeof o.leftover === 'string' && o.leftover ? o.leftover.slice(0, 40) : 'loose', opts:cleanOpts(o.opts), savedAt:+o.savedAt || null};
}
const defaultRule = e => e.bill ? {t:'bill'} : {t:'fixed', amt:e.plan};
/* whole words only, so "Movies" or "Removals" is never taken for the moving goal (Dec 19 review fix) */
const MOVING_NAME = /(^|[^\p{L}])(move|moving|move[- ]?out)([^\p{L}]|$)/iu;
const findMoving = () => S.envelopes.find(e => !e.bill && MOVING_NAME.test(e.name)) || null;
/* the rules in force: saved ones, with defaults for envelopes made since (each envelope's own plan, bills as bills) */
function rulesNow() {
  const sv = S.payRules, by = {};
  S.envelopes.forEach(e => { const r = sv?.by?.[e.id]; by[e.id] = r && !(r.t === 'bill' && !e.bill) ? {...r} : defaultRule(e); });
  let goal = sv ? (sv.goal ? {...sv.goal} : null) : (findMoving() ? {id:findMoving().id, monthly:GOAL_DEFAULT} : null);
  if (goal && !env(goal.id)) goal = null;
  const leftover = sv && env(sv.leftover) ? sv.leftover : 'loose';
  return {v:1, by, goal, leftover, opts:cleanOpts(sv?.opts), saved:!!sv};
}
/* what went into the goal envelope this calendar month (paydays, extra money and moves in, minus moves out) */
function goalPut(id, today) {
  const m = monthOf(today);
  return S.tx.filter(t => !t.undone && monthOf(dayStr(Date.parse(t.at))) === m).reduce((a, t) => a +
    (t.kind === 'payday' ? (t.alloc.find(x => x.id === id)?.amt || 0) : (t.kind === 'income' || t.kind === 'move') && t.to === id ? t.amt : t.kind === 'move' && t.from === id ? -t.amt : 0), 0);
}
/* this paycheck's share of the monthly goal: what's still needed, spread over the paychecks left this month */
function goalShare(goal, today) {
  const put = Math.max(0, goalPut(goal.id, today)), need = Math.max(0, goal.monthly - put);
  let pays = null;
  if (S.nextPayday) {
    const np = nextPayday(), cur = np && daysBetween(today, np) <= 3 ? np : today; // logging a paycheck a day or two early counts as that payday
    pays = 1 + payDays(addDays(cur, 1), 8).filter(p => monthOf(p) === monthOf(today)).length;
  }
  const per = pays ? ceilDiv(need, pays * 100) * 100 : ceilDiv(goal.monthly * 12, (PER_YEAR[S.period] || 26) * 100) * 100;
  return {put, need, pays, want:Math.min(need, per)};
}
function proposeSplit(total, R = rulesNow(), today = dayStr(Date.now())) {
  const lines = [], opts = cleanOpts(R.opts); let left = total;
  const give = (id, want, why, kind) => { const amt = Math.max(0, Math.min(want, left)); left -= amt; lines.push({id, amt, want, why, kind, short:Math.max(0, want - amt)}); };
  const isGoal = id => R.goal && R.goal.id === id;
  const billStep = () => S.envelopes.filter(e => e.bill && R.by[e.id]?.t === 'bill' && !isGoal(e.id)).map(e => ({e, bp:billPlan(e, today)}))
    .sort((x, y) => x.bp.due.localeCompare(y.bp.due)).forEach(({e, bp}) => give(e.id, bp.perPay,
      !bp.need ? `Covered for ${fmtDay(bp.due)} ✓` : bp.perPay >= bp.need ? `Due ${fmtDay(bp.due)}: all of it now` : `Due ${fmtDay(bp.due)}: this paycheck's share`, 'bill'));
  const goalStep = () => {
    if (!R.goal) return;
    const g = goalShare(R.goal, today);
    give(R.goal.id, g.want, g.need ? `Goal ${fmt(R.goal.monthly)} a month · ${fmt(g.put)} in so far${g.pays ? ` · ${g.pays} ${g.pays === 1 ? 'paycheck' : 'paychecks'} left` : ''}` : `${fmt(R.goal.monthly)} goal met this month ✓`, 'goal');
  };
  if (opts.goalAt === 'beforeBills') { goalStep(); billStep(); } else { billStep(); goalStep(); }
  const rest = S.envelopes.filter(e => !isGoal(e.id) && !(e.bill && R.by[e.id]?.t === 'bill'));
  rest.forEach(e => { const r = R.by[e.id]; if (r?.t === 'fixed') give(e.id, r.amt, r.amt ? `${fmt(r.amt)} each payday` : 'No amount set', 'fixed'); });
  const billsGot = lines.filter(l => l.kind === 'bill').reduce((a, l) => a + l.amt, 0);
  const afterBills = Math.max(0, total - billsGot);
  rest.forEach(e => { const r = R.by[e.id]; if (r?.t === 'pct') { const ab = r.of === 'afterBills'; give(e.id, pctShare(ab ? afterBills : total, r.pct), `${r.pct}% of ${ab ? "what's left after bills" : 'the paycheck'}`, 'pct'); } });
  rest.forEach(e => { const r = R.by[e.id]; if (!r || r.t === 'skip' || r.t === 'bill') lines.push({id:e.id, amt:0, want:0, why:'Skipped on payday', kind:'skip', short:0}); });
  if (left > 0 && R.leftover !== 'loose') { const l = lines.find(x => x.id === R.leftover); if (l) { l.amt += left; l.why += ` + ${fmt(left)} left over`; left = 0; } }
  return {alloc:Object.fromEntries(lines.map(l => [l.id, l.amt])), lines, left, short:lines.reduce((a, l) => a + l.short, 0), opts};
}
const KIND_LABEL = {bill:'Bills', goal:'Moving fund', other:'Everything else'};
function sumByKind(lines, alloc) {
  const o = {bill:0, goal:0, other:0};
  lines.forEach(l => { o[l.kind === 'bill' ? 'bill' : l.kind === 'goal' ? 'goal' : 'other'] += alloc[l.id] || 0; });
  return o;
}
/* 1.10 payday split, unchanged. Used while Payday Rules are switched off. */
function legacySplitStep(total, note, bk, hours = null) {
  let alloc = fillToPlan(total);
  const sh = openSheet(`<h2>Split ${fmt(total)}</h2>
    <div class="chips" id="pQuick"><button class="chip" data-q="plan">✨ Fill to plan</button><button class="chip" data-q="even">⚖️ Split evenly</button><button class="chip" data-q="clear">🧹 Clear</button></div>
    ${S.envelopes.some(e => e.bill) ? `<p class="note sm">Fill to plan covers bills first, soonest due first. A bill gets its share for this payday, so rent fills across your paychecks.</p>` : ''}
    <div class="split" id="pList">${S.envelopes.map(e => `<div class="srow" data-id="${e.id}"><div class="se" style="--c:${e.color}">${e.emoji}</div>
      <div class="sn">${esc(e.name)}<small>${e.bill ? `${fmt(e.bill.amt)} due ${fmtDay(billPlan(e).due)}` : e.plan ? 'Plan ' + fmt(e.plan) : 'No plan'} · has ${fmt(e.bal)}</small></div>
      ${stepperHTML(0)}</div>`).join('')}</div>
    <div class="leftover"><div class="lo" id="pLo"><span>Goes to loose cash</span><b>$0.00</b></div>
    <button class="btn gold" id="pGo">Stuff the envelopes! ✉️</button></div>`);
  const used = () => Object.values(alloc).reduce((a, b) => a + b, 0);
  const paint = (skipId) => {
    $$('#pList .srow', sh).forEach(r => setAmt($('.amtbox', r), alloc[r.dataset.id] || 0));
    const left = total - used(), lo = $('#pLo', sh);
    lo.classList.toggle('neg', left < 0);
    lo.innerHTML = left < 0 ? `<span>That's more than you got</span><b>${fmt(left)}</b>` : `<span>${left ? 'Goes to loose cash' : 'Every dollar has a job 🙌'}</span><b>${fmt(left)}</b>`;
    $('#pGo', sh).disabled = left < 0;
  };
  $('#pQuick', sh).addEventListener('click', ev => {
    const q = ev.target.closest('[data-q]')?.dataset.q; if (!q) return; sfx('pop');
    if (q === 'plan') alloc = fillToPlan(total);
    else if (q === 'clear') alloc = Object.fromEntries(S.envelopes.map(e => [e.id, 0]));
    else { const n = S.envelopes.length, each = Math.floor(total / n / 100) * 100; alloc = Object.fromEntries(S.envelopes.map(e => [e.id, each])); }
    paint();
    if (!calm()) $$('#pList .srow', sh).forEach((r, i) => r.animate([{transform:'translateX(0)'}, {transform:'translateX(8px)'}, {transform:'translateX(0)'}], {duration:250, delay:i * 40}));
  });
  holdRepeat($('#pList', sh), (b, d) => { const id = b.closest('.srow').dataset.id; alloc[id] = Math.max(0, (alloc[id] || 0) + d); sfx('tap'); paint(); });
  $('#pList', sh).addEventListener('click', ev => {
    const b = ev.target.closest('.amtbox'); if (!b) return;
    const id = b.closest('.srow').dataset.id, others = used() - (alloc[id] || 0);
    amountPad({title:`${emojiOf(id)} ${nameOf(id)}`, value:alloc[id] || 0, hint:`${fmt(Math.max(0, total - others))} is still free`}).then(v => { if (v == null) return; alloc[id] = v; paint(); if (!calm()) cls(b, 'wiggle', 500); });
  });
  paint();
  $('#pGo', sh).addEventListener('click', () => {
    if (total - used() < 0) return;
    if (note === 'Paycheck') S.usualPay = total;
    const a = {...alloc};
    closeSheet().then(() => run(async () => { doPayday(total, a, note, bk, hours); await animatePayday(total, a); if (bk && bankTodo().length) setTimeout(sortSheet, 600); }));
  });
}
function splitStep(total, note, bk, hours = null) {
  if (!FEATURES.payRules) return legacySplitStep(total, note, bk, hours);
  const P = proposeSplit(total), R = rulesNow(), why = Object.fromEntries(P.lines.map(l => [l.id, l]));
  let alloc = {...P.alloc}, mode = 'rules', keep = false;
  const changed = new Set();
  const order = [...P.lines.map(l => l.id), ...S.envelopes.map(e => e.id).filter(id => !why[id])];
  const sh = openSheet(`<h2>Split ${fmt(total)}</h2>
    <div class="chips" id="pQuick"><button class="chip on" data-q="rules">📋 My rules</button><button class="chip" data-q="plan">✨ Fill to plan</button><button class="chip" data-q="even">⚖️ Split evenly</button><button class="chip" data-q="clear">🧹 Clear</button><button class="chip" data-q="edit">⚙️ Rules</button></div>
    <div class="pr-sum" id="pSum"></div>
    <p class="note sm short${P.short ? '' : ' hidden'}" id="pShort">This paycheck is ${fmt(P.short)} short of everything the rules ask for. The top of the list got paid first.</p>
    <div class="split" id="pList">${order.map(id => { const e = env(id); return `<div class="srow" data-id="${id}"><div class="se" style="--c:${e.color}">${e.emoji}</div>
      <div class="sn">${esc(e.name)}<small class="why"></small></div>
      ${stepperHTML(0)}</div>`; }).join('')}</div>
    <button type="button" class="chip pr-keep hidden" id="pKeep">💾 Keep my changes as rules</button>
    <div class="leftover"><div class="lo" id="pLo"><span>Goes to loose cash</span><b>$0.00</b></div>
    <button class="btn gold" id="pGo">Stuff the envelopes! ✉️</button></div>`);
  const used = () => Object.values(alloc).reduce((a, b) => a + b, 0);
  const sub = id => { const e = env(id), l = why[id];
    if (changed.has(id)) return {t:`You set this${l && l.want !== alloc[id] && mode === 'rules' ? ` · rule says ${fmt(l.want)}` : ''}`, c:''};
    if (mode === 'rules' && l) return {t:l.why + (l.short ? ` · short ${fmt(l.short)}` : ''), c:l.short ? 'short' : ''};
    return {t:`${e.bill ? `${fmt(e.bill.amt)} due ${fmtDay(billPlan(e).due)}` : e.plan ? 'Plan ' + fmt(e.plan) : 'No plan'} · has ${fmt(e.bal)}`, c:''}; };
  const paint = () => {
    $$('#pList .srow', sh).forEach(r => { const id = r.dataset.id, s = sub(id), sm = $('small', r); setAmt($('.amtbox', r), alloc[id] || 0); sm.textContent = s.t; sm.className = 'why' + (s.c ? ' ' + s.c : ''); });
    const left = total - used(), lo = $('#pLo', sh), k = sumByKind(P.lines, alloc);
    $('#pSum', sh).innerHTML = Object.entries(KIND_LABEL).filter(([kk]) => kk !== 'goal' || R.goal).map(([kk, v]) => `<div><b>${fmt(k[kk])}</b><span>${kk === 'goal' && R.goal ? esc(env(R.goal.id).name) : v}</span></div>`).join('');
    lo.classList.toggle('neg', left < 0);
    lo.innerHTML = left < 0 ? `<span>That's more than you got</span><b>${fmt(left)}</b>` : `<span>${left ? 'Goes to loose cash' : 'Every dollar has a job 🙌'}</span><b>${fmt(left)}</b>`;
    $('#pGo', sh).disabled = left < 0;
    $('#pShort', sh).classList.toggle('hidden', !(mode === 'rules' && P.short));
    $('#pKeep', sh).classList.toggle('hidden', !changed.size || mode !== 'rules'); $('#pKeep', sh).classList.toggle('on', keep);
  };
  const touch = id => { changed.add(id); };
  $('#pQuick', sh).addEventListener('click', ev => {
    const q = ev.target.closest('[data-q]')?.dataset.q; if (!q) return; sfx('pop');
    if (q === 'edit') { rulesSheet({total, back:() => splitStep(total, note, bk, hours)}); return; }
    mode = q; changed.clear(); keep = false;
    $$('#pQuick .chip', sh).forEach(c => c.classList.toggle('on', c.dataset.q === q));
    if (q === 'rules') alloc = {...P.alloc};
    else if (q === 'plan') alloc = fillToPlan(total);
    else if (q === 'clear') alloc = Object.fromEntries(S.envelopes.map(e => [e.id, 0]));
    else { const n = S.envelopes.length, each = intDiv(total, n * 100) * 100; alloc = Object.fromEntries(S.envelopes.map(e => [e.id, each])); }
    paint();
    if (!calm()) $$('#pList .srow', sh).forEach((r, i) => r.animate([{transform:'translateX(0)'}, {transform:'translateX(8px)'}, {transform:'translateX(0)'}], {duration:250, delay:i * 40}));
  });
  holdRepeat($('#pList', sh), (b, d) => { const id = b.closest('.srow').dataset.id; alloc[id] = Math.max(0, (alloc[id] || 0) + d); touch(id); sfx('tap'); paint(); });
  $('#pList', sh).addEventListener('click', ev => {
    const b = ev.target.closest('.amtbox'); if (!b) return;
    const id = b.closest('.srow').dataset.id, others = used() - (alloc[id] || 0);
    amountPad({title:`${emojiOf(id)} ${nameOf(id)}`, value:alloc[id] || 0, hint:`${fmt(Math.max(0, total - others))} is still free`}).then(v => { if (v == null) return; alloc[id] = v; touch(id); paint(); if (!calm()) cls(b, 'wiggle', 500); });
  });
  $('#pKeep', sh).addEventListener('click', () => { keep = !keep; sfx('tap'); paint(); });
  paint();
  $('#pGo', sh).addEventListener('click', () => {
    if (total - used() < 0) return;
    if (!Object.values(alloc).every(v => Number.isSafeInteger(v) && v >= 0)) { sfx('error'); toast('Something in that split isn\'t a whole number of cents. Nothing moved.'); return; }
    const prev = {lastPayday:S.lastPayday, nextPayday:S.nextPayday, usualPay:S.usualPay, payRules:S.payRules ? JSON.parse(JSON.stringify(S.payRules)) : null};
    if (note === 'Paycheck') S.usualPay = total;
    if (mode === 'rules' && (!S.payRules || (keep && changed.size))) {
      const nr = cleanPayRules({...rulesNow(), savedAt:Date.now()});
      if (keep) changed.forEach(id => { if (!(nr.goal && nr.goal.id === id)) nr.by[id] = {t:'fixed', amt:alloc[id] || 0}; });
      S.payRules = nr;
    }
    const a = {...alloc};
    closeSheet().then(() => run(async () => {
      const t = doPayday(total, a, note, bk, hours);
      await animatePayday(total, a, {label:'Undo', fn:() => undoPayday(t, prev)});
      if (bk && bankTodo().length) setTimeout(sortSheet, 600);
    }));
  });
}
/* one Undo right after payday: every envelope, loose cash and the payday dates go back to how they were */
function undoPayday(t, prev) {
  run(async () => {
    if (!undoTx(t)) { sfx('error'); toast("Can't undo: an envelope from that payday is gone"); return; }
    const newer = S.tx.some(x => x !== t && !x.undone && x.kind === 'payday' && Date.parse(x.at) >= Date.parse(t.at));
    if (!newer) { S.lastPayday = prev.lastPayday; S.nextPayday = prev.nextPayday; S.usualPay = prev.usualPay; }
    S.payRules = prev.payRules; save(); renderAll(); sfx('swish');
    toast('Payday undone. Every envelope is back where it was.', 3200);
  });
}
function rulesSheet({total = 0, back = null} = {}) {
  const R0 = rulesNow(), by = JSON.parse(JSON.stringify(R0.by));
  let goal = R0.goal ? {...R0.goal} : null, leftover = R0.leftover;
  const pay = total || S.usualPay || 0;
  const opts = cleanOpts(R0.opts);
  const tempR = () => ({v:1, by, goal:goal && goal.id === 'new' ? null : goal, leftover, opts});
  const CH_UI = [['goalAt', 'When money is tight, fill first', [['afterBills', 'Bills'], ['beforeBills', 'Moving fund']]]];
  const sh = openSheet(`<h2>📋 Payday rules</h2>
    <p class="note">These make the first split each payday. You can still change any amount before money moves.</p>
    <div id="rBody"></div>
    <button class="btn" id="rSave">Save rules</button>
    <button class="link" id="rBack">${back ? 'Back without saving' : 'Close without saving'}</button>`);
  const body = $('#rBody', sh);
  const nonBill = S.envelopes.filter(e => !e.bill);
  const preview = () => {
    const el = $('#rPrev', sh); if (!el) return;
    if (!pay) { el.textContent = 'Set a usual paycheck in Paydays to see a preview.'; return; }
    const P = proposeSplit(pay, tempR()), k = sumByKind(P.lines, P.alloc), gNew = goal && goal.id === 'new' ? goalShare({id:'new', monthly:goal.monthly}, dayStr(Date.now())).want : 0;
    el.innerHTML = `With ${fmt(pay)}: bills ${fmt(k.bill)}${goal ? `, moving fund ${fmt(k.goal + Math.min(gNew, P.left))}` : ''}, everything else ${fmt(k.other)}, loose cash ${fmt(Math.max(0, P.left - Math.min(gNew, P.left)))}${P.short ? `. ${fmt(P.short)} short.` : '.'}`;
  };
  const draw = () => {
    body.innerHTML = `<div class="rgoal"><h3>🏡 Moving fund goal</h3>
      <label class="field"><span>Goes to</span><select id="rGoalEnv"><option value="">No goal</option>${nonBill.map(e => `<option value="${e.id}"${goal && goal.id === e.id ? ' selected' : ''}>${e.emoji} ${esc(e.name)}</option>`).join('')}${findMoving() ? '' : `<option value="new"${goal && goal.id === 'new' ? ' selected' : ''}>🏡 New envelope: Moving fund</option>`}</select></label>
      ${goal ? `<div class="field"><span>Each month</span>${amtField(goal.monthly, 'rGoalAmt', 'Tap to set an amount')}</div><p class="note sm">Each payday gets what's still needed this month, spread over the paychecks left in the month. Bills come first.</p>` : ''}</div>
      <h3>Each envelope</h3>
      <div id="rList">${S.envelopes.filter(e => !(goal && goal.id === e.id)).map(e => { const r = by[e.id]; return `<div class="rrow" data-id="${e.id}"><div class="rtop"><div class="se" style="--c:${e.color}">${e.emoji}</div><span>${esc(e.name)}</span></div>
        <div class="seg">${[['fixed', 'Amount'], ['pct', '% of pay'], ...(e.bill ? [['bill', 'Bill']] : []), ['skip', 'Skip']].map(([t, l]) => `<button type="button" data-t="${t}" class="${r.t === t ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="rval">${r.t === 'fixed' ? amtField(r.amt, '', 'Tap to set', 'amtfield rAmt') : r.t === 'pct' ? `<input type="number" class="rPct" inputmode="decimal" min="0" max="100" step="1" value="${r.pct}"><span>% of</span><div class="seg rof">${[['pay', 'Whole paycheck'], ['afterBills', 'After bills']].map(([v, l]) => `<button type="button" data-of="${v}" class="${(r.of || 'pay') === v ? 'on' : ''}">${l}</button>`).join('')}</div>` : r.t === 'bill' ? `<span class="note sm">${fmt(e.bill.amt)} due the ${ordinal(e.bill.due)}. Gets its share before it's due.</span>` : `<span class="note sm">Nothing goes in on payday</span>`}</div></div>`; }).join('')}</div>
      <label class="field"><span>Anything left over goes to</span><select id="rLeft"><option value="loose">💵 Loose cash</option>${S.envelopes.filter(e => !(goal && goal.id === e.id)).map(e => `<option value="${e.id}"${leftover === e.id ? ' selected' : ''}>${e.emoji} ${esc(e.name)}</option>`).join('')}</select></label>
      <p class="note sm" id="rPrev"></p>
      <div class="rchoices"><h3>🏡 Moving fund or bills first?</h3><p class="note sm">Only matters on a small paycheck. Bills first keeps every bill covered. Moving fund first saves toward the move even if a bill comes up short.</p>
      ${CH_UI.map(([k, label, vals]) => `<div class="rch" data-k="${k}"><span>${label}</span><div class="seg">${vals.map(([v, l]) => `<button type="button" data-v="${v}" class="${opts[k] === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`).join('')}</div>`;
    preview();
  };
  body.addEventListener('click', ev => {
    const cb = ev.target.closest('.rch .seg button');
    if (cb) { opts[cb.closest('.rch').dataset.k] = cb.dataset.v; sfx('tap'); draw(); return; }
    const ob = ev.target.closest('.rof button');
    if (ob) { const id = ob.closest('.rrow').dataset.id; by[id] = {...by[id], of:ob.dataset.of}; sfx('tap'); draw(); return; }
    const sb = ev.target.closest('.rrow .seg button');
    if (sb) { const id = sb.closest('.rrow').dataset.id, t = sb.dataset.t, e = env(id); by[id] = t === 'fixed' ? {t, amt:by[id].amt ?? e.plan} : t === 'pct' ? {t, pct:by[id].pct ?? 10, of:by[id].of || 'pay'} : {t}; sfx('tap'); draw(); return; }
    const ab = ev.target.closest('.rAmt');
    if (ab) { const id = ab.closest('.rrow').dataset.id; pickAmt(ab, `${emojiOf(id)} ${nameOf(id)}`, 'Goes in each payday').then(v => { if (v != null) { by[id] = {t:'fixed', amt:v}; preview(); } }); return; }
    if (ev.target.closest('#rGoalAmt')) pickAmt($('#rGoalAmt', sh), 'Moving fund each month', 'Split across the paychecks in each month').then(v => { if (v != null) { goal.monthly = v; preview(); } });
  });
  body.addEventListener('input', ev => { const pi = ev.target.closest('.rPct'); if (!pi) return; const id = pi.closest('.rrow').dataset.id; by[id] = {t:'pct', pct:clamp(Math.round((parseFloat(pi.value) || 0) * 10) / 10, 0, 100), of:by[id].of || 'pay'}; preview(); });
  body.addEventListener('change', ev => {
    if (ev.target.id === 'rGoalEnv') { const v = ev.target.value; goal = v ? {id:v, monthly:goal ? goal.monthly : GOAL_DEFAULT} : null; if (goal && leftover === v) leftover = 'loose'; sfx('tap'); draw(); }
    else if (ev.target.id === 'rLeft') { leftover = ev.target.value; preview(); }
  });
  draw();
  $('#rBack', sh).addEventListener('click', () => { if (back) back(); else closeSheet(); });
  $('#rSave', sh).addEventListener('click', () => {
    let made = null;
    if (goal && goal.id === 'new') {
      made = {id:uid(), name:'Moving fund', emoji:'🏡', color:COLORS[S.envelopes.length % COLORS.length], plan:0, bal:0, createdAt:Date.now(), updatedAt:Date.now()};
      S.envelopes.push(made); goal.id = made.id;
    }
    S.payRules = cleanPayRules({by, goal, leftover, opts, savedAt:Date.now()}); save(); sfx('chaching');
    const done = () => { toast(made ? 'Rules saved, and your Moving fund envelope is ready 🏡' : 'Payday rules saved 📋'); };
    if (back) { if (made) renderAll(); back(); done(); } else closeSheet().then(() => { renderAll(); done(); });
  });
}
async function animatePayday(total, alloc, act) {
  if (view !== 'env') setView('env');
  window.scrollTo({top:0, behavior:calm() ? 'auto' : 'smooth'});
  const wad = document.createElement('div'); wad.className = 'fwad'; wad.textContent = '💰';
  if (!calm()) {
    fx().appendChild(wad);
    sfx('chaching');
    await wad.animate([{transform:'translate(-50%,-50%) scale(0) rotate(-30deg)'}, {transform:'translate(-50%,-50%) scale(1.3) rotate(10deg)'}, {transform:'translate(-50%,-50%) scale(1) rotate(0)'}], {duration:600, easing:'cubic-bezier(.2,1.5,.4,1)', fill:'both'}).finished;
    popText({x:innerWidth / 2, y:innerHeight * .45 - 70}, '+' + fmt(total), 'in');
  }
  const from = {x:innerWidth / 2, y:innerHeight * .45};
  const ids = S.envelopes.map(e => e.id).filter(id => alloc[id] > 0);
  // fill envelopes one after another, overlapping a little
  const jobs = ids.map((id, i) => (async () => {
    await wait(i * (calm() ? 0 : 260));
    const el = envEl(id); if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top > innerHeight - 120 && !calm()) window.scrollBy({top:r.top - innerHeight / 2, behavior:'smooth'});
    openFlap(id, true);
    sfx('swish');
    await Promise.all([0, 1, 2].map(k => fly(from, center(el), {delay:k * 90, dur:650})));
    refreshEnv(id); cls(el, 'wiggle', 600); reward(el);
    await wait(calm() ? 0 : 300);
    openFlap(id, false);
  })());
  await Promise.all(jobs);
  const left = total - ids.reduce((a, id) => a + alloc[id], 0);
  if (left > 0) {
    window.scrollTo({top:0, behavior:calm() ? 'auto' : 'smooth'});
    await Promise.all([0, 1].map(k => fly(from, center($('#looseBtn')), {delay:k * 100})));
    cls($('#looseBtn'), 'bump', 500);
  }
  renderHeader();
  if (!calm()) await wad.animate([{transform:'translate(-50%,-50%) scale(1)', opacity:1}, {transform:'translate(-50%,-50%) scale(0)', opacity:0}], {duration:300, fill:'both'}).finished.catch(() => {});
  wad.remove();
  confetti(); sfx('chaching');
  toast(left > 0 ? `Payday done! ${fmt(left)} is in loose cash` : 'Payday done! Every dollar has a job 🙌', act ? 9000 : 3200, act);
  window.scrollTo({top:0, behavior:calm() ? 'auto' : 'smooth'});
}

/* ---------------- history ---------------- */
function dayLabel(d) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const x = new Date(d); x.setHours(0, 0, 0, 0);
  const diff = Math.round((t - x) / 864e5);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : x.toLocaleDateString('en-US', {weekday:'short', month:'short', day:'numeric'});
}
function txRow(t, i = 0) {
  let ic, title, sub, amt, c;
  if (t.kind === 'payday') { ic = '💵'; title = t.note || 'Payday'; sub = `Split into ${t.alloc.length} envelope${t.alloc.length === 1 ? '' : 's'}`; amt = '+' + fmt(t.amt); c = 'in'; }
  else if (t.kind === 'income') { ic = '💰'; title = t.note || 'Extra money'; sub = 'Into ' + nameOf(t.to, t); amt = '+' + fmt(t.amt); c = 'in'; }
  else if (t.kind === 'spend') { ic = emojiOf(t.from, t); title = t.note || 'Spent'; sub = 'From ' + nameOf(t.from, t); amt = '-' + fmt(t.amt); c = 'out'; }
  else { ic = '🔀'; title = t.note || 'Moved'; sub = `${nameOf(t.from, t)} → ${nameOf(t.to, t)}`; amt = fmt(t.amt); c = 'mv'; }
  const time = new Date(t.at).toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit'});
  return `<button class="tx${t.undone ? ' undone' : ''}" data-tx="${t.id}" style="--i:${i}"><div class="ic">${ic}</div><div class="tt"><b>${esc(title)}</b><span>${esc(sub)} · ${time}${t.undone ? ' · undone' : ''}</span></div><div class="tv2 ${c}">${amt}</div></button>`;
}
function txListHTML(list) {
  if (!list.length) return `<div class="none">Nothing here yet.</div>`;
  let h = '', last = '';
  list.forEach((t, i) => { const d = dayLabel(t.at); if (d !== last) { h += `<div class="day">${d}</div>`; last = d; } h += txRow(t, Math.min(i, 15)); });
  return h;
}
$('#sheet').addEventListener('click', ev => { const b = ev.target.closest('[data-tx]'); if (b) openTx(b.dataset.tx); });
/* history as a ledger: one lined page per pay period, newest page first */
let ledgerPage = 0;
function ledgerPages() {
  const pages = []; let cur = [];
  for (const t of S.tx) { cur.push(t); if (t.kind === 'payday' && !t.undone) { pages.push(cur); cur = []; } }
  if (cur.length || !pages.length) pages.push(cur);
  return pages;
}
const mdy = at => { const d = new Date(at); return `${d.getMonth() + 1}/${d.getDate()}`; };
const monDay = at => new Date(at).toLocaleDateString('en-US', {month:'short', day:'numeric'});
function ledgerRow(t, i) {
  let title, sub, inn = '', out = '', mv = '';
  if (t.kind === 'payday') { title = t.note || 'Payday'; sub = `split into ${t.alloc.length}`; inn = fmt(t.amt); }
  else if (t.kind === 'income') { title = t.note || 'Extra money'; sub = nameOf(t.to, t); inn = fmt(t.amt); }
  else if (t.kind === 'spend') { title = t.note || 'Spent'; sub = nameOf(t.from, t); out = fmt(t.amt); }
  else { title = t.note || 'Moved'; sub = `${nameOf(t.from, t)} → ${nameOf(t.to, t)}`; mv = fmt(t.amt); }
  return `<button class="tx lg-row${t.undone ? ' undone' : ''}" data-tx="${t.id}" style="--i:${i}"><span class="lg-d">${mdy(t.at)}</span><span class="lg-w"><b>${esc(title)}</b><small>${esc(sub)}</small></span><span class="lg-in">${inn}</span><span class="lg-out${mv ? ' mv' : ''}">${mv ? '↔ ' + mv : out}</span></button>`;
}
function renderHist() {
  $('#periodCard').innerHTML = '';
  const pages = ledgerPages(); ledgerPage = clamp(ledgerPage, 0, pages.length - 1);
  const list = pages[ledgerPage], lastT = list[list.length - 1];
  const pd = lastT && lastT.kind === 'payday' && !lastT.undone ? lastT : null;
  const next = ledgerPage ? pages[ledgerPage - 1][pages[ledgerPage - 1].length - 1] : null;
  const live = list.filter(t => !t.undone);
  const inn = live.filter(t => t.kind === 'payday' || t.kind === 'income').reduce((a, t) => a + t.amt, 0);
  const out = live.filter(t => t.kind === 'spend').reduce((a, t) => a + t.amt, 0);
  const spentBy = {};
  live.forEach(t => { if (t.kind === 'spend') spentBy[t.from] = (spentBy[t.from] || 0) + t.amt; });
  const where = Object.entries(spentBy).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, s]) => {
    const e = env(id), t0 = live.find(t => t.from === id), w = e && e.plan ? clamp(s / e.plan, 0, 1) * 100 : 100;
    return `<div class="lg-wh"><span class="lg-wn">${emojiOf(id, t0)} ${esc(nameOf(id, t0))}</span><i class="lg-dots"></i><b>${fmt(s)}</b><span class="lg-wb"><i style="width:${w}%"></i></span></div>`;
  }).join('');
  const title = pd ? `Pay period from ${monDay(pd.at)}${next ? ' to ' + monDay(next.at) : ''}` : pages.length > 1 && ledgerPage === pages.length - 1 ? 'Before your first payday' : 'So far';
  const rows = list.filter(t => t !== pd).reverse().map((t, i) => ledgerRow(t, Math.min(i, 20))).join('');
  const last = ledgerPage === pages.length - 1;
  $('#histList').innerHTML = `<div class="ledger">
    <div class="lg-page" id="lgPage">
      <div class="lg-head"><div class="lg-title">${title}</div><div class="lg-pg">Page ${pages.length - ledgerPage} of ${pages.length}</div></div>
      ${pd ? `<button type="button" class="lg-stamp" data-tx="${pd.id}"><b>Payday</b><span>${monDay(pd.at)}</span><i>+${fmt(pd.amt)}</i></button>` : ''}
      <div class="lg-cols"><span>Date</span><span>What</span><span>In</span><span>Out</span></div>
      <div class="lg-lines">${rows || '<div class="lg-none">Nothing written on this page yet.</div>'}</div>
      <div class="lg-tot"><span>Came in</span><b id="hIn">${fmt(inn)}</b><span>Spent</span><b id="hOut">${fmt(out)}</b></div>
      ${where ? `<div class="lg-where"><div class="lg-sub">Where it went</div>${where}</div>` : ''}
    </div>
    <div class="lg-nav"><button type="button" data-pg="1"${last ? ' disabled' : ''}>‹ Older page</button><button type="button" data-pg="-1"${ledgerPage ? '' : ' disabled'}>Newer page ›</button></div>
  </div>`;
}
function turnPage(d) {
  const n = clamp(ledgerPage + d, 0, ledgerPages().length - 1); if (n === ledgerPage) return;
  const pg = $('#lgPage'); sfx('swish');
  if (calm() || !pg || !pg.animate) { ledgerPage = n; renderHist(); return; }
  pg.animate([{transform:'perspective(1400px) rotateY(0)', opacity:1}, {transform:`perspective(1400px) rotateY(${d > 0 ? -75 : 75}deg)`, opacity:.2}], {duration:210, easing:'ease-in', fill:'forwards'}).finished.catch(() => {}).then(() => {
    ledgerPage = n; renderHist();
    const np = $('#lgPage'); np?.animate([{transform:`perspective(1400px) rotateY(${d > 0 ? 75 : -75}deg)`, opacity:.2}, {transform:'perspective(1400px) rotateY(0)', opacity:1}], {duration:260, easing:'cubic-bezier(.2,1.2,.4,1)'});
  });
}
$('#histList').addEventListener('click', ev => { const b = ev.target.closest('[data-pg]'); if (b && !b.disabled) turnPage(+b.dataset.pg); });
(() => {
  let p0 = null;
  $('#histList').addEventListener('touchstart', ev => { p0 = ev.touches.length === 1 ? {x:ev.touches[0].clientX, y:ev.touches[0].clientY} : null; }, {passive:true});
  $('#histList').addEventListener('touchend', ev => {
    if (!p0) return; const t = ev.changedTouches[0], dx = t.clientX - p0.x, dy = t.clientY - p0.y; p0 = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) turnPage(dx < 0 ? 1 : -1);
  }, {passive:true});
})();
$('#histList').addEventListener('click', ev => { const b = ev.target.closest('[data-tx]'); if (b) openTx(b.dataset.tx); });
function openTx(tid) {
  const t = S.tx.find(x => x.id === tid); if (!t) return;
  const when = new Date(t.at).toLocaleString('en-US', {weekday:'long', month:'short', day:'numeric', hour:'numeric', minute:'2-digit'});
  let body = '';
  if (t.kind === 'payday') body = `<div class="split">${t.alloc.map(a => `<div class="srow"><div class="se" style="--c:${env(a.id)?.color || '#ddd'}">${emojiOf(a.id, t)}</div><div class="sn">${esc(nameOf(a.id, t))}</div><b>${fmt(a.amt)}</b></div>`).join('')}${t.loose ? `<div class="srow"><div class="se" style="--c:#fff1c2">💵</div><div class="sn">Loose cash</div><b>${fmt(t.loose)}</b></div>` : ''}</div>`;
  const sh = openSheet(`<h2>${esc(t.note || {payday:'Payday', income:'Extra money', spend:'Spent', move:'Moved'}[t.kind])}</h2>
    <div class="bigamt">${fmt(t.amt)}</div><div class="sub">${when}</div>
    ${t.kind === 'payday' && validHours(t.hours) ? `<div class="sub">🕒 ${fmtHours(t.hours.h)} h${t.hours.ot ? ` + ${fmtHours(t.hours.ot)} h overtime` : ''} at ${fmt(t.hours.rate)} = ${fmt(t.hours.gross)} before taxes${t.hours.th ? ` · kept ${pctText(t.hours.th)}` : ''}</div>` : ''}
    ${t.kind === 'spend' ? `<div class="sub">From ${esc(nameOf(t.from, t))}</div>` : ''}
    ${t.kind === 'income' ? `<div class="sub">Into ${esc(nameOf(t.to, t))}</div>` : ''}
    ${t.kind === 'move' ? `<div class="sub">${esc(nameOf(t.from, t))} → ${esc(nameOf(t.to, t))}</div>` : ''}
    ${body}
    ${t.undone ? '<div class="tip">This one was undone.</div>' : canUndo(t) ? `<button class="btn ghost" id="tUndo">↩️ Undo this</button><div class="note" style="text-align:center">Undo puts the money back where it came from.</div>` : '<div class="note">This can\'t be undone because an envelope it used was deleted.</div>'}`);
  $('#tUndo', sh)?.addEventListener('click', () => {
    const b = $('#tUndo', sh);
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to undo'; b.classList.add('red'); return; }
    if (undoTx(t)) { closeSheet().then(() => { renderAll(); sfx('swish'); toast('Undone ↩️'); }); }
  });
}

/* ---------------- more ---------------- */
function renderMore() {
  const pin = !!S.settings.pin;
  $('#moreBody').innerHTML = `
    ${standalone() ? '' : `<div class="install-tip"><b>Put me on your Home Screen:</b> tap Share in Safari, then Add to Home Screen. Use that icon from then on, because Safari and the Home Screen app keep separate envelopes.</div>`}
    <div class="grp">Lock</div>
    <button class="set${pin ? '' : ' hl'}" data-a="pin"><span class="si">🔒</span>Passcode<span class="sv">${pin ? 'On' : 'Off · tap to turn on'}</span></button>
    ${pin ? `<button class="set" data-a="lockafter"><span class="si">⏱️</span>Lock after<span class="sv">${S.settings.lockAfter === 0 ? 'Right away' : S.settings.lockAfter === 60 ? '1 minute' : '5 minutes'}</span></button>` : ''}
    <div class="grp">You</div>
    <button class="set" data-a="name"><span class="si">👋</span>Your name<span class="sv">${esc(S.name || 'Add')}</span></button>
    <button class="set" data-a="period"><span class="si">📅</span>Paydays<span class="sv">${PERIODS[S.period]}${S.usualPay ? ' · ' + fmt(S.usualPay) : ''}</span></button>
    <button class="set" data-a="envs"><span class="si">✉️</span>Envelopes<span class="sv">${S.envelopes.length} · ${fmt(S.envelopes.reduce((a, e) => a + e.plan, 0))} a payday</span></button>
    <button class="set" data-a="bank"><span class="si">🏦</span>Bank balance<span class="sv">${bankSet() ? fmt(bankNow()) : 'Not set'}</span></button>
    <div class="grp">Bills</div>
    ${Core ? '<button class="set" data-a="core"><span class="si">🧺</span>Check a purchase<span class="sv">Core 0.1 ›</span></button>' : ''}
    ${FEATURES.payRules ? `<button class="set" data-a="rules"><span class="si">📋</span>Payday rules<span class="sv">${S.payRules ? 'Saved' : 'From your plans'}${rulesNow().goal ? ' · ' + fmt(rulesNow().goal.monthly) + '/mo goal' : ''}</span></button>` : ''}
    <button class="set" data-a="plan"><span class="si">🗓️</span>Bills and payday plan<span class="sv">${S.envelopes.filter(e => e.bill).length || 'None yet'}</span></button>
    <button class="set" data-a="findbills"><span class="si">🔎</span>Find bills in my bank activity</button>
    <button class="set" data-a="fresh"><span class="si">🌱</span>Fresh start<span class="sv">Match the bank</span></button>
    <div class="grp">Quick add</div>
    <button class="set" data-a="favamt"><span class="si">⭐</span>Favorites + button<span class="sv">${fmt(S.settings.favAmt).replace('.00', '')}</span></button>
    <button class="set" data-a="startq"><span class="si">🚀</span>When I open the app<span class="sv">${S.settings.startQuick ? 'Show Quick add' : 'Show envelopes'}</span></button>
    <div class="grp">Fun</div>
    <button class="set" data-a="look"><span class="si">🎨</span>Look<span class="sv">${esc(themeName())} · ${isNight() ? 'Night' : 'Day'}${S.settings.mode === 'auto' ? ' (auto)' : ''}${S.settings.layout === 'box' ? ' · File box' : ''}</span></button>
    <button class="set" data-a="sound"><span class="si">${S.settings.sound ? '🔊' : '🔈'}</span>Sounds<span class="sv">${S.settings.sound ? 'On' : 'Off'}</span></button>
    <button class="set" data-a="motion"><span class="si">✨</span>Animations<span class="sv">${calm() ? 'Calm' : 'Full'}</span></button>
    <button class="set" data-a="party"><span class="si">🎊</span>Throw confetti<span class="sv">Just because</span></button>
    <div class="grp">Your data</div>
    <button class="set" data-a="backup"><span class="si">💾</span>Save a backup file</button>
    <button class="set" data-a="mpstatus"><span class="si">🌅</span>Morning Prep status<span class="sv">${{none:'Nothing waiting', waiting:'Waiting', ready:'Ready'}[paydayStatus()]} ›</span></button>
    <button class="set" data-a="restore"><span class="si">📂</span>Restore from a backup</button>
    <div class="note">Your envelopes are saved only on this phone. Nothing is sent anywhere. A backup file is how you move them to a new phone or keep them safe.</div>
    <div class="grp">App</div>
    <button class="set" data-a="update"><span class="si">🔄</span>Check for updates<span class="sv">Version ${VERSION}</span></button>
    <button class="set danger" data-a="erase"><span class="si">🗑️</span>Erase everything</button>
    <input type="file" id="restoreFile" accept=".json,application/json,text/plain" class="hidden">`;
}
$('#moreBody').addEventListener('click', ev => {
  const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
  sfx('tap');
  if (a === 'name') nameSheet();
  else if (a === 'period') periodSheet();
  else if (a === 'envs') manageEnvs();
  else if (a === 'pin') pinSheet();
  else if (a === 'lockafter') { const o = [0, 60, 300]; S.settings.lockAfter = o[(o.indexOf(S.settings.lockAfter) + 1) % 3]; save(); renderMore(); }
  else if (a === 'look') openShelf();
  else if (a === 'sound') { S.settings.sound = !S.settings.sound; save(); renderMore(); if (S.settings.sound) sfx('chaching'); }
  else if (a === 'motion') { S.settings.motion = calm() ? 'full' : 'calm'; document.body.classList.toggle('calm', calm()); save(); renderMore(); if (!calm()) confetti(60); }
  else if (a === 'party') { confetti(); sfx('chaching'); }
  else if (a === 'backup') exportBackup();
  else if (a === 'mpstatus') paydayStatusSheet();
  else if (a === 'restore') $('#restoreFile').click();
  else if (a === 'update') checkUpdate();
  else if (a === 'erase') eraseSheet();
  else if (a === 'bank') bankSheet();
  else if (a === 'plan') planSheet();
  else if (a === 'rules' && FEATURES.payRules) rulesSheet();
  else if (a === 'core') purchaseSheet();
  else if (a === 'findbills') findBillsSheet();
  else if (a === 'fresh') freshSheet();
  else if (a === 'favamt') { const o = [500, 1000, 2000, 5000]; S.settings.favAmt = o[(o.indexOf(S.settings.favAmt) + 1) % o.length]; save(); renderMore(); renderFavs(); }
  else if (a === 'startq') { S.settings.startQuick = !S.settings.startQuick; save(); renderMore(); if (S.settings.startQuick) toast('Next time you open the app, Quick add pops up 🚀', 3200); }
});
$('#moreBody').addEventListener('change', ev => { if (ev.target.id === 'restoreFile' && ev.target.files[0]) readBackup(ev.target.files[0]).finally(() => { ev.target.value = ''; }); });

function nameSheet() {
  const sh = openSheet(`<h2>What should I call you?</h2><label class="field"><span>Your name</span><input id="nIn" maxlength="30" value="${esc(S.name)}" autocomplete="off"></label><button class="btn" id="nGo">Save</button>`);
  $('#nGo', sh).addEventListener('click', () => { S.name = $('#nIn', sh).value.trim(); save(); closeSheet().then(() => { renderAll(); cls($('#hello'), 'wiggle'); }); });
}
function periodSheet() {
  let p = S.period;
  const sh = openSheet(`<h2>Paydays</h2><div class="seg wrap" id="pp">${Object.entries(PERIODS).map(([k, v]) => `<button data-p="${k}" class="${k === p ? 'on' : ''}">${v}</button>`).join('')}</div>
    <div class="field"><span>Usual paycheck (fills in on Payday)</span>${amtField(S.usualPay, 'up', 'Tap to set an amount')}</div>
    <label class="field"><span>Next payday</span><input type="date" id="npd" value="${esc(S.nextPayday || '')}" min="${dayStr(Date.now())}"></label>
    <div class="note">Each envelope's amount is per payday. The next payday lets bills split across paychecks.</div><button class="btn" id="pGo2">Save</button>`);
  $('#pp', sh).addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; p = b.dataset.p; $$('#pp button', sh).forEach(x => x.classList.toggle('on', x === b)); sfx('tap'); });
  $('#up', sh).addEventListener('click', () => pickAmt($('#up', sh), 'Usual paycheck'));
  $('#pGo2', sh).addEventListener('click', () => { S.period = p; S.usualPay = amtOf($('#up', sh)); const n = $('#npd', sh).value; S.nextPayday = /^\d{4}-\d{2}-\d{2}$/.test(n) ? n : S.nextPayday; save(); closeSheet().then(renderAll); });
}
function manageEnvs() {
  const draw = () => `<h2>Envelopes</h2><div id="mList">${S.envelopes.map((e, i) => `<div class="erow" data-id="${e.id}"><div class="se" style="--c:${e.color}">${e.emoji}</div><div class="en">${esc(e.name)}<div class="note" style="margin:0">${e.bill ? `${fmt(e.bill.amt)} bill, due the ${ordinal(e.bill.due)}` : `${fmt(e.plan)} a payday`}</div></div>
      <button data-m="up" ${i === 0 ? 'disabled style="opacity:.3"' : ''}>↑</button><button data-m="down" ${i === S.envelopes.length - 1 ? 'disabled style="opacity:.3"' : ''}>↓</button><button data-m="edit">✏️</button></div>`).join('') || '<div class="none">No envelopes yet.</div>'}</div>
    <button class="btn" id="mAdd">＋ New envelope</button><div class="note">Payday fills envelopes from the top down, so put the must-pays first.</div>`;
  const sh = openSheet(draw());
  const bind = () => {
    $('#mList', sh).onclick = ev => {
      const b = ev.target.closest('[data-m]'); if (!b) return;
      const id = b.closest('.erow').dataset.id, i = S.envelopes.findIndex(e => e.id === id);
      if (b.dataset.m === 'edit') return editEnv(id);
      const j = b.dataset.m === 'up' ? i - 1 : i + 1; if (j < 0 || j >= S.envelopes.length) return;
      [S.envelopes[i], S.envelopes[j]] = [S.envelopes[j], S.envelopes[i]]; save(); sfx('pop');
      sh.innerHTML = `<div class="grab"></div><button class="x" data-a="close">✕</button>` + draw(); bind(); renderGrid();
    };
    $('#mAdd', sh).onclick = () => editEnv(null);
  };
  bind();
}

/* ---------------- passcode ---------------- */
async function hashPin(pin, salt) {
  const data = new TextEncoder().encode(salt + ':' + pin);
  if (crypto?.subtle) { const h = await crypto.subtle.digest('SHA-256', data); return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join(''); }
  let h = 5381; for (const b of data) h = ((h << 5) + h + b) | 0; return 'x' + (h >>> 0).toString(16);
}
function pinPad(root, onDone, title) {
  let code = '';
  root.innerHTML = `<div class="lk-env">✉️</div><div class="lk-t">${title}</div><div class="dots">${'<i></i>'.repeat(4)}</div>
    <div class="keypad">${[1,2,3,4,5,6,7,8,9,'',0,'⌫'].map(k => `<button type="button" class="${k === '' ? 'blank' : ''}" data-k="${k}">${k}</button>`).join('')}</div>`;
  const dots = () => $$('.dots i', root).forEach((d, i) => d.classList.toggle('on', i < code.length));
  $('.keypad', root).addEventListener('click', async ev => {
    const b = ev.target.closest('button'); if (!b || b.classList.contains('blank')) return;
    const k = b.dataset.k; sfx('tap');
    if (k === '⌫') code = code.slice(0, -1); else if (code.length < 4) code += k;
    dots();
    if (code.length === 4) { const c = code; await wait(120); const ok = await onDone(c); if (!ok) { cls($('.dots', root), 'shake', 450); sfx('error'); } code = ''; dots(); }
  });
}
function pinSheet() {
  const has = !!S.settings.pin;
  const sh = openSheet(`<h2>Passcode</h2><div class="note">A 4-digit code keeps other people's eyes off your envelopes when they pick up your phone. If you forget it, the only way back in is to erase the app, so keep a backup file. (Face ID only works for App Store apps, so a web app like this one uses a code.)</div>
    ${has ? `<button class="btn" id="pcChange">Change passcode</button><button class="btn ghost" id="pcOff">Turn passcode off</button>` : `<button class="btn" id="pcOn">Turn passcode on</button>`}`);
  const askNew = async () => {
    const first = await askPin('Pick a 4-digit code');
    if (!first) return;
    const again = await askPin('Type it once more');
    if (again !== first) { toast("Those didn't match. Try again."); sfx('error'); return; }
    const salt = uid(); S.settings.pin = {salt, hash:await hashPin(first, salt)}; save(); renderAll(); sfx('unlock'); toast('Passcode is on 🔒');
  };
  const checkOld = async () => { const c = await askPin('Type your current code'); if (!c) return false; const ok = await hashPin(c, S.settings.pin.salt) === S.settings.pin.hash; if (!ok) { toast('That code is not right'); sfx('error'); } return ok; };
  $('#pcOn', sh)?.addEventListener('click', () => closeSheet().then(askNew));
  $('#pcChange', sh)?.addEventListener('click', () => closeSheet().then(async () => { if (await checkOld()) await askNew(); }));
  $('#pcOff', sh)?.addEventListener('click', () => closeSheet().then(async () => { if (await checkOld()) { S.settings.pin = null; save(); renderAll(); toast('Passcode is off'); } }));
}
function askPin(title) {
  return new Promise(res => {
    const L = $('#lock'); L.classList.remove('hidden');
    pinPad(L, async c => { L.classList.add('hidden'); res(c); return true; }, title);
    const cancel = document.createElement('button'); cancel.className = 'lk-forgot'; cancel.textContent = 'Cancel';
    cancel.onclick = () => { L.classList.add('hidden'); res(null); }; L.appendChild(cancel);
  });
}
let locked = false, wantQuick = false;
function showLock() {
  if (!S.settings.pin || locked) return;
  locked = true; closeSheet();
  const L = $('#lock'); L.classList.remove('hidden');
  pinPad(L, async c => {
    if (await hashPin(c, S.settings.pin.salt) !== S.settings.pin.hash) return false;
    sfx('unlock'); locked = false;
    if (!calm()) await L.animate([{opacity:1, transform:'scale(1)'}, {opacity:0, transform:'scale(1.08)'}], {duration:280, easing:'ease-in', fill:'both'}).finished;
    L.classList.add('hidden'); L.getAnimations().forEach(a => a.cancel());
    renderAll(true); maybeReload(); setTimeout(sfAuto, 800);
    if (wantQuick) { wantQuick = false; setTimeout(quickPick, 350); }
    return true;
  }, S.name ? `Hi ${esc(S.name)}, type your code` : 'Type your code');
  const f = document.createElement('button'); f.className = 'lk-forgot'; f.textContent = 'Forgot your code?';
  f.onclick = () => {
    if (!f.dataset.sure) { f.dataset.sure = 1; f.textContent = 'Tap again to erase everything and start over. A backup file can bring your envelopes back.'; return; }
    S = blank(); saveNow(); locked = false; L.classList.add('hidden'); startWelcome();
  };
  L.appendChild(f);
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); saveNow(); if (S.settings.pin && S.settings.lockAfter === 0 && S.setupDone) showLock(); }
  else {
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    if (S.setupDone && S.settings.startQuick && away >= 5 * 60000) wantQuick = true;
    if (S.settings.pin && S.setupDone && hiddenAt && away >= S.settings.lockAfter * 1000) showLock();
    if (!locked) { renderHeader(); sfAuto(); if (wantQuick) { wantQuick = false; if (!sheetOpen && !busy) setTimeout(quickPick, 300); } }
    swReg?.update().catch(() => {});
  }
});
window.addEventListener('pagehide', () => saveNow());

/* ---------------- backup ---------------- */
function backupData() {
  const data = {app:'envelopes', version:BACKUP_VERSION, exportedAt:new Date().toISOString(), state:{...S, settings:{...S.settings, pin:null}}};
  if (!FEATURES.payRules && data.state.payRules == null) delete data.state.payRules;
  return data;
}
/* envelopes.payday-status v1 (Morning Prep contracts/envelopes.payday-status.md).
   One word for Morning Prep: is a purchase waiting for payday, and has a real payday been logged since?
   The file holds the Handoff 1 wrapper and data.status only: no balances, amounts, names, notes or passcode. */
function paydayStatus() {
  const wait = S.core?.wait;
  return !wait ? 'none' : purchaseReady(wait) ? 'ready' : 'waiting';
}
function paydayStatusFile() {
  return {format:'flapjack-handoff', formatVersion:1, kind:'envelopes.payday-status', kindVersion:1,
    source:{app:'envelopes', version:VERSION}, createdAt:new Date().toISOString(), data:{status:paydayStatus()}};
}
function paydayStatusSheet() {
  const file = paydayStatusFile(), text = JSON.stringify(file, null, 1), status = file.data.status;
  const word = {none:'Nothing is waiting for payday', waiting:'A purchase is waiting for a logged payday', ready:'Payday is logged. The waiting purchase is ready to review'}[status];
  const sh = openSheet(`<h2>Payday status for Morning Prep</h2><p><b>${word}.</b></p>
    <p>Morning Prep only gets this one word (${status}) and the time. No balances, amounts, envelope names, notes or passcode.</p>
    <button class="btn" id="psCopy">📋 Copy for Morning Prep</button><button class="btn ghost" id="psSave">💾 Save a status file</button>
    <p class="note">In Morning Prep, open Sources, then Envelopes, and paste or choose the file. Make a fresh one after a payday.</p>
    <textarea id="psText" class="hidden" readonly rows="6"></textarea>`);
  const box = $('#psText', sh);
  box.value = text;
  const showText = () => { box.classList.remove('hidden'); box.focus(); box.select(); toast('Select the text and copy it'); };
  $('#psCopy', sh).addEventListener('click', () => {
    if (!navigator.clipboard?.writeText) return showText();
    navigator.clipboard.writeText(text).then(() => { if (box.isConnected) { toast('Copied for Morning Prep 📋'); sfx('stamp'); } }).catch(() => { if (box.isConnected) showText(); });
  });
  $('#psSave', sh).addEventListener('click', () => {
    const name = `envelopes-payday-status-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([text], {type:'application/json'});
    const dl = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); toast('Status file saved 💾'); };
    try {
      const f = new File([blob], name, {type:'application/json'});
      if (navigator.canShare && navigator.canShare({files:[f]})) { navigator.share({files:[f], title:'Envelopes payday status'}).then(() => toast('Status file saved 💾')).catch(e => { if (e.name !== 'AbortError') dl(); }); return; }
    } catch (e) {}
    dl();
  });
}
function exportBackup() {
  const data = backupData();
  const name = `envelopes-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([JSON.stringify(data, null, 1)], {type:'application/json'});
  const dl = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); toast('Backup saved 💾'); };
  try {
    const file = new File([blob], name, {type:'application/json'});
    if (navigator.canShare && navigator.canShare({files:[file]})) { navigator.share({files:[file], title:'Envelopes backup'}).then(() => toast('Backup saved 💾')).catch(e => { if (e.name !== 'AbortError') dl(); }); return; }
  } catch (e) {}
  dl();
}
async function readBackup(file) {
  let obj;
  const readText = f => f.text ? f.text() : new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsText(f); });
  try { obj = JSON.parse(await readText(file)); } catch (e) { toast("That file isn't an Envelopes backup"); sfx('error'); return; }
  if (!obj || obj.app !== 'envelopes' || !obj.state || !Array.isArray(obj.state.envelopes)) { toast("That file isn't an Envelopes backup"); sfx('error'); return; }
  const st = normalize(obj.state), when = obj.exportedAt ? new Date(obj.exportedAt).toLocaleDateString('en-US', {month:'short', day:'numeric', year:'numeric'}) : 'an earlier day';
  const sh = openSheet(`<h2>Restore this backup?</h2><p>It's from ${when}, with ${st.envelopes.length} envelopes holding ${fmt(st.envelopes.reduce((a, e) => a + e.bal, 0) + st.cash)}.</p>
    <p>It replaces everything in the app right now. Your passcode stays as it is.</p><button class="btn" id="rGo">Restore it</button>`);
  $('#rGo', sh).addEventListener('click', () => {
    const pin = S.settings.pin; S = st; S.settings.pin = pin; S.setupDone = true; save(); clearInterval(welcomeTimer);
    $('#welcome').classList.add('hidden');
    closeSheet().then(() => { firstRender = true; setView('env'); renderAll(true); confetti(); sfx('chaching'); toast('Welcome back! Restored ✨'); });
  });
}
function eraseSheet() {
  const sh = openSheet(`<h2>Erase everything?</h2><p>All envelopes, history and settings on this phone go away. Save a backup file first if you might want them back.</p>
    <button class="btn ghost" id="erBk">💾 Save a backup first</button><button class="btn red" id="erGo">Erase it all</button>`);
  $('#erBk', sh).addEventListener('click', exportBackup);
  $('#erGo', sh).addEventListener('click', () => {
    const b = $('#erGo', sh); if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to erase'; sfx('error'); return; }
    S = blank(); saveNow(); closeSheet().then(startWelcome);
  });
}

/* ---------------- first run ---------------- */
function standalone() { return navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches); }
let welcomeTimer = null;
function startWelcome() {
  const W = $('#welcome'); W.classList.remove('hidden');
  const picks = STARTERS.map(s => ({...s, on:!!s.on}));
  const d = {name:S.name || '', period:S.period || 'biweekly', usualPay:S.usualPay || 0};
  let step = 0;
  const dots = n => `<div class="steps">${[0, 1, 2, 3].map(i => `<i class="${i === n ? 'on' : ''}"></i>`).join('')}</div>`;
  const hero = `<div class="hero"><div class="env" id="hero" style="--c:#ffd166"><div class="cash">${cashHTML(3)}</div><div class="pocket"></div><div class="flap"></div><div class="stamp">💵</div></div></div>`;
  const draw = () => {
    clearInterval(welcomeTimer);
    if (step === 0) {
      W.innerHTML = `<div class="wstep">${hero}<h1>Your money, in envelopes ✉️</h1>
        <p>Just like cash envelopes: every payday, give each dollar a job. Groceries, rent, gas. Then spend only what's in the envelope.</p>
        <p>Everything stays on this phone. Nothing gets sent anywhere.</p>
        ${standalone() ? '' : `<div class="install-tip"><b>First, put me on your Home Screen:</b> tap Share, then Add to Home Screen, and open me from that icon. Safari and the Home Screen app keep separate envelopes.</div>`}
        <button class="btn gold" data-go="1">Let's go 👉</button>
        <button class="link" data-a="restore">I have a backup file</button><input type="file" id="wFile" accept=".json,application/json,text/plain" class="hidden"></div>`;
      let o = false; welcomeTimer = setInterval(() => { const h = $('#hero'); if (!h) return; o = !o; h.classList.toggle('open', o); if (o) sfx('flap'); }, 1400);
    } else if (step === 1) {
      W.innerHTML = `<div class="wstep">${dots(0)}<h1>Hi! What should I call you?</h1>
        <label class="field"><span>Your name (optional)</span><input id="wName" maxlength="30" value="${esc(d.name)}" autocomplete="off"></label>
        <h1 style="font-size:24px;margin-top:22px">How often do you get paid?</h1>
        <div class="seg wrap" id="wPer">${Object.entries(PERIODS).map(([k, v]) => `<button data-p="${k}" class="${k === d.period ? 'on' : ''}">${v}</button>`).join('')}</div>
        <div class="field" style="margin-top:14px"><span>About how much is a paycheck? (optional, just a guess is fine)</span>${amtField(d.usualPay, 'wPay', 'Tap to set an amount')}</div>
        <button class="btn gold" data-go="2">Next 👉</button></div>`;
    } else if (step === 2) {
      W.innerHTML = `<div class="wstep">${dots(1)}<h1>Pick your envelopes</h1><p>Tap to pick. You can add, rename or delete them any time.</p>
        <div class="chips" id="wPick">${picks.map((p, i) => `<button class="chip${p.on ? ' on' : ''}" data-i="${i}">${p.emoji} ${esc(p.name)}</button>`).join('')}</div>
        <div class="row" style="margin-top:14px"><label class="field" style="flex:1;margin:0"><input id="wNew" maxlength="40" placeholder="Make your own…" autocomplete="off"></label><button class="btn small" style="width:auto;margin:0;padding:13px 16px" id="wAdd">Add</button></div>
        <button class="btn gold" data-go="3">Next 👉</button><button class="link" data-go="1">Back</button></div>`;
    } else if (step === 3) {
      const on = picks.filter(p => p.on);
      W.innerHTML = `<div class="wstep">${dots(2)}<h1>How much goes in each one per payday?</h1><p>Make your best guess. These are just plans, and you can change them later.</p>
        <div class="split" id="wSplit">${on.map(p => `<div class="srow" data-n="${esc(p.name)}"><div class="se" style="--c:${COLORS[picks.indexOf(p) % COLORS.length]}">${p.emoji}</div><div class="sn">${esc(p.name)}</div>
          ${stepperHTML(p.plan)}</div>`).join('')}</div>
        <div class="card" style="margin-top:14px" id="wTot"></div>
        <button class="btn gold" data-go="4">Make my envelopes ✉️</button><button class="link" data-go="2">Back</button></div>`;
      paintTot();
      holdRepeat($('#wSplit'), (b, dd) => { const r = b.closest('.srow'), p = picks.find(x => x.name === r.dataset.n); p.plan = Math.max(0, p.plan + dd); setAmt($('.amtbox', r), p.plan); sfx('tap'); paintTot(); });
    } else {
      W.innerHTML = `<div class="wstep" style="text-align:center">${dots(3)}${hero}<h1>You're all set${d.name ? ', ' + esc(d.name) : ''}! 🎉</h1>
        <p>When money comes in, tap the big gold <b>Payday!</b> button and watch it fly into your envelopes. When you buy something, tap the envelope and spend from it.</p>
        <button class="btn gold" id="wDone">Open my envelopes</button></div>`;
      setTimeout(() => { $('#hero')?.classList.add('open'); sfx('chaching'); confetti(); }, 400);
    }
  };
  const paintTot = () => {
    const on = picks.filter(p => p.on), tot = on.reduce((a, p) => a + p.plan, 0);
    const el = $('#wTot'); if (!el) return;
    el.innerHTML = `<div class="pc-nums"><div><b>${fmt(tot)}</b><span>Planned each payday</span></div>${d.usualPay ? `<div><b style="color:${tot > d.usualPay ? '#ffb4a8' : '#9cf0b9'}">${fmt(d.usualPay - tot)}</b><span>${tot > d.usualPay ? 'Over your paycheck' : 'Left over for loose cash'}</span></div>` : ''}</div>`;
  };
  W.onclick = ev => {
    const go = ev.target.closest('[data-go]');
    if (ev.target.closest('[data-a="restore"]')) { $('#wFile').click(); return; }
    if (step === 1) {
      d.name = $('#wName')?.value.trim() ?? d.name;
      if (ev.target.closest('#wPay')) { pickAmt($('#wPay'), 'About how much is a paycheck?').then(v => { if (v != null) d.usualPay = v; }); return; }
      const p = ev.target.closest('[data-p]'); if (p) { d.period = p.dataset.p; $$('#wPer button').forEach(b => b.classList.toggle('on', b === p)); sfx('tap'); } }
    if (step === 2) {
      const c = ev.target.closest('[data-i]'); if (c) { const p = picks[+c.dataset.i]; p.on = !p.on; c.classList.toggle('on', p.on); sfx(p.on ? 'pop' : 'tap'); if (!calm()) cls(c, 'wiggle', 500); }
      if (ev.target.closest('#wAdd')) { const v = $('#wNew').value.trim(); if (v) { picks.push({name:v, emoji:EMOJIS[(picks.length * 7) % EMOJIS.length], plan:0, on:true}); sfx('pop'); draw(); $('#wNew')?.focus(); } }
      if (go && +go.dataset.go === 3 && !picks.some(p => p.on)) { toast('Pick at least one envelope'); sfx('error'); return; }
    }
    if (step === 3) {
      const b = ev.target.closest('.amtbox');
      if (b) { const r = b.closest('.srow'), p = picks.find(x => x.name === r.dataset.n); amountPad({title:`${p.emoji} ${p.name}`, value:p.plan, hint:'Goes in each payday'}).then(v => { if (v == null) return; p.plan = v; setAmt(b, v); paintTot(); }); return; }
    }
    if (ev.target.closest('#wDone')) { finish(); return; }
    if (go) {
      const n = +go.dataset.go;
      if (step === 3 && n === 4) build();
      sfx('pop'); step = n; draw(); W.scrollTo(0, 0);
    }
  };
  W.onchange = ev => { if (ev.target.id === 'wFile' && ev.target.files[0]) readBackup(ev.target.files[0]).finally(() => { ev.target.value = ''; }); };
  W.onkeydown = ev => { if (ev.key === 'Enter' && ev.target.id === 'wNew') { ev.preventDefault(); $('#wAdd').click(); } };
  const build = () => {
    S.name = d.name; S.period = d.period; S.usualPay = d.usualPay;
    S.envelopes = picks.filter(p => p.on).map(p => ({id:uid(), name:p.name, emoji:p.emoji, color:COLORS[picks.indexOf(p) % COLORS.length], plan:p.plan, bal:0, createdAt:Date.now(), updatedAt:Date.now()}));
    S.setupDone = true; save();
  };
  const finish = () => {
    clearInterval(welcomeTimer);
    const go = () => { W.classList.add('hidden'); W.getAnimations().forEach(a => a.cancel()); firstRender = true; view = ''; setView('env'); renderAll(true); };
    if (calm()) return go();
    W.animate([{opacity:1}, {opacity:0}], {duration:300, fill:'both'}).finished.then(go);
  };
  draw();
}

/* ---------------- main wiring ---------------- */
$('#tabs').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) setView(b.dataset.view); });
$('#paydayBtn').addEventListener('click', () => paydayFlow());
$('#addEnvBtn').addEventListener('click', () => editEnv(null));
$('#looseBtn').addEventListener('click', () => { if (Date.now() < skipClickUntil) return; openAccount('loose'); });
$('#bankBtn').addEventListener('click', () => { if (busy) return; if (bankTodo().length) sortSheet(); else bankSheet(); });
$('#favs').addEventListener('click', ev => {
  const b = ev.target.closest('[data-fav]'); if (!b || busy) return;
  const id = b.closest('.fav').dataset.id;
  if (b.dataset.fav === 'add') favAdd(id); else { sfx('flap'); quickFlow(id); }
});
$('#favs').addEventListener('contextmenu', ev => ev.preventDefault());
$('#envGrid').addEventListener('click', ev => {
  if (ev.target.closest('[data-a="hidetip"]')) { S.settings.hideTip = true; save(); renderGrid(); return; }
  if (ev.target.closest('[data-a="pinon"]')) { sfx('tap'); pinSheet(); return; }
  const gs = ev.target.closest('[data-g]');
  if (gs) { sfx('tap'); const k = gs.dataset.g; if (k === 'fresh') freshSheet(); else if (k === 'bills') findBillsSheet(); else if (k === 'payday') periodSheet(); else if (k === 'plan') planSheet(); else if (k === 'hide') { S.settings.hideGuide = true; save(); renderGrid(); toast('Bills and payday plan stay in More'); } return; }
  if (ev.target.closest('[data-a="hidepintip"]')) { S.settings.hidePinTip = true; save(); renderGrid(); toast('You can turn it on any time in More, at the top'); return; }
  const el = ev.target.closest('.env'); if (!el || busy || Date.now() < skipClickUntil) return;
  el.classList.add('open'); sfx('flap');
  setTimeout(() => { el.classList.remove('open'); quickFlow(el.dataset.id); }, calm() ? 0 : 230);
});

/* press and hold an envelope: money pours in, faster the longer you hold */
let hold = null, skipClickUntil = 0;
const pourStep = n => n < 5 ? 100 : n < 12 ? 500 : n < 20 ? 1000 : n < 30 ? 2500 : 5000;
$('#envGrid').addEventListener('pointerdown', ev => {
  const el = ev.target.closest('.env');
  if (!el || busy || sheetOpen || hold || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  hold = {el, id:el.dataset.id, x:ev.clientX, y:ev.clientY, pid:ev.pointerId, pouring:false, total:0, n:0};
  hold.timer = setTimeout(startPour, 380);
});
document.addEventListener('pointermove', ev => {
  if (swipe) { if (ev.pointerId === swipe.pid) moveSwipe(ev.clientX); return; }
  if (!hold || hold.pouring || ev.pointerId !== hold.pid) return;
  const dx = ev.clientX - hold.x, dy = ev.clientY - hold.y;
  if (Math.hypot(dx, dy) > 10) {
    const h = hold; clearTimeout(h.timer); hold = null;
    if (Math.abs(dx) > Math.abs(dy) * 1.2 && !busy && !sheetOpen && !locked) { startSwipe(h); moveSwipe(ev.clientX); }
  }
});
['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, ev => {
  if (swipe && ev.pointerId === swipe.pid) { endSwipe(t === 'pointercancel'); return; }
  if (!hold || ev.pointerId !== hold.pid) return;
  if (hold.pouring) finishPour(); else { clearTimeout(hold.timer); hold = null; }
}));
document.addEventListener('touchmove', ev => { if ((hold && hold.pouring) || swipe) ev.preventDefault(); }, {passive:false});

/* swipe an envelope: right to add money, left to spend */
let swipe = null;
const SWIPE_GO = 72;
function startSwipe(h) {
  const r = h.el.getBoundingClientRect();
  swipe = {el:h.el, id:h.id, x0:h.x, pid:h.pid, r, dx:0, armed:false, lim:Math.max(r.width * .62, 120)};
  const p = document.createElement('div'); p.className = 'swipe-pill'; fx().appendChild(p); swipe.pill = p;
  h.el.style.transition = 'none'; h.el.classList.add('swiping'); skipClickUntil = Date.now() + 100000;
}
function moveSwipe(x) {
  const s = swipe, dx = clamp(x - s.x0, -s.lim, s.lim), add = dx > 0, w = Math.abs(dx);
  s.dx = dx;
  s.el.style.transform = calm() ? `translateX(${dx}px)` : `translateX(${dx}px) rotate(${dx / 45}deg)`;
  const armed = w >= SWIPE_GO, p = s.pill;
  p.className = 'swipe-pill ' + (add ? 'add' : 'spend') + (armed ? ' go' : '');
  Object.assign(p.style, {top:s.r.top + 'px', height:s.r.height + 'px', width:w + 'px', left:(add ? s.r.left : s.r.right - w) + 'px'});
  p.innerHTML = `<span>${add ? '💵<b>Add</b>' : '🛍️<b>Spend</b>'}</span>`;
  if (armed !== s.armed) { s.armed = armed; if (armed) { sfx('tap'); try { navigator.vibrate && navigator.vibrate(8); } catch (x) {} } }
}
function endSwipe(cancel) {
  const s = swipe; swipe = null; if (!s) return;
  skipClickUntil = Date.now() + 500;
  const go = !cancel && s.armed, add = s.dx > 0, el = s.el, p = s.pill;
  el.style.transition = 'transform .3s cubic-bezier(.3,1.5,.45,1)'; el.style.transform = '';
  setTimeout(() => { el.style.transition = ''; el.classList.remove('swiping'); }, 320);
  p.classList.add('bye'); setTimeout(() => p.remove(), 260);
  if (!go || busy || sheetOpen || !env(s.id)) return;
  if (add) { sfx('flap'); addFlow(s.id); } else { sfx('flap'); spendFlow(s.id); }
}
$('#envGrid').addEventListener('contextmenu', ev => { if (ev.target.closest('.env')) ev.preventDefault(); });
function startPour() {
  const h = hold; if (!h) return;
  const e = env(h.id);
  if (!e || busy || sheetOpen || locked) { hold = null; return; }
  busy = true; h.pouring = true; h.base = e.bal; h.loose = looseAvail(); h.max = looseAvail() + bankFree();
  h.el.classList.add('open', 'pouring'); sfx('flap');
  try { navigator.vibrate && navigator.vibrate(12); } catch (x) {}
  h.bubble = document.createElement('div'); h.bubble.className = 'pour-bubble'; fx().appendChild(h.bubble);
  const r = h.el.getBoundingClientRect();
  h.bubble.style.left = clamp(r.left + r.width / 2, 90, innerWidth - 90) + 'px'; h.bubble.style.top = Math.max(r.top - 34, 70) + 'px';
  pourTick();
}
function pourTick() {
  const h = hold; if (!h || !h.pouring) return;
  const step = Math.min(pourStep(h.n), h.max - h.total), usingLoose = h.total < h.loose;
  if (step <= 0) {
    h.bubble.innerHTML = h.total ? `+${fmt(h.total)}<small>🏦 that's all the bank has</small>` : `🏦 Bank says no!<small>Every dollar is already in an envelope</small>`;
    h.bubble.classList.add('capped'); sfx('error'); cls(h.el, 'shake', 500); try { navigator.vibrate && navigator.vibrate([20, 40, 20]); } catch (x) {}
    return;
  }
  h.total += step; h.n++;
  const fromLoose = Math.min(h.loose, h.total), e = env(h.id);
  $('.amt', h.el).textContent = fmt(h.base + h.total);
  if (e && e.plan > 0) $('.bar i', h.el).style.width = clamp((h.base + h.total) / e.plan, 0, 1) * 100 + '%';
  if (h.loose > 0) $('#looseVal').textContent = fmt(h.loose - fromLoose);
  h.bubble.innerHTML = `+${fmt(h.total)}<small>${fromLoose >= h.total ? 'from loose cash' : fromLoose > 0 ? `${fmt(fromLoose)} loose + ${fmt(h.total - fromLoose)} new` : 'new money'}</small>`;
  if (!calm()) h.bubble.animate([{transform:'translate(-50%,-50%) scale(1.15)'}, {transform:'translate(-50%,-50%) scale(1)'}], {duration:140});
  sfxTick(h.n);
  const to = center(h.el);
  fly(usingLoose ? center($('#looseBtn')) : {x:to.x + (Math.random() - .5) * 60, y:innerHeight + 20}, to, {dur:450});
  if (h.n % 4 === 0 && !calm()) cls(h.el, 'bump', 300);
  if (h.total >= 99999900) return finishPour();
  h.t = setTimeout(pourTick, h.n < 5 ? 180 : h.n < 12 ? 130 : 100);
}
function finishPour() {
  const h = hold; hold = null; if (!h) return;
  clearTimeout(h.t); skipClickUntil = Date.now() + 700;
  if (!h.total) { h.bubble.remove(); h.el.classList.remove('pouring', 'open'); renderHeader(); busy = false; maybeReload(); return; }
  const amt = h.total, fromLoose = Math.min(h.loose, amt, S.cash), extra = amt - fromLoose, txs = [];
  if (fromLoose > 0) txs.push(doMove('loose', h.id, fromLoose, 'Quick add'));
  if (extra > 0) txs.push(doIncome(h.id, extra, 'Quick add'));
  const a = $('.amt', h.el); shown.set(a, bal(h.id)); a.dataset.v = bal(h.id); shown.set($('#looseVal'), S.cash);
  renderHeader(); refreshEnv(h.id);
  h.el.classList.remove('pouring'); sfx('chaching');
  if (!calm()) { popText(center(h.el), '+' + fmt(amt), 'in'); cls(h.el, 'wiggle', 600); sparkle(h.el, 14); }
  const b = h.bubble; if (calm()) b.remove(); else b.animate([{opacity:1, transform:'translate(-50%,-50%)'}, {opacity:0, transform:'translate(-50%,-120%)'}], {duration:500, delay:250, fill:'both'}).finished.then(() => b.remove(), () => b.remove());
  setTimeout(() => { h.el.classList.remove('open'); busy = false; maybeReload(); }, calm() ? 0 : 380);
  toast(`Added ${fmt(amt)} to ${nameOf(h.id)}`, 5000, {label:'Undo', fn:() => {
    if (busy) return;
    txs.slice().reverse().forEach(t => undoTx(t)); renderHeader(); refreshEnv(h.id); sfx('swish'); toast('Took it back ↩️');
  }});
}

/* drag the loose cash pile onto an envelope */
let drag = null;
$('#looseBtn').addEventListener('pointerdown', ev => {
  if (busy || sheetOpen || locked || padOpen || drag || view !== 'env' || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  drag = {x:ev.clientX, y:ev.clientY, cx:ev.clientX, cy:ev.clientY, pid:ev.pointerId, on:false, over:null};
});
$('#looseBtn').addEventListener('contextmenu', ev => ev.preventDefault());
document.addEventListener('pointermove', ev => {
  if (!drag || ev.pointerId !== drag.pid) return;
  drag.cx = ev.clientX; drag.cy = ev.clientY;
  if (!drag.on) { if (Math.hypot(drag.cx - drag.x, drag.cy - drag.y) < 8) return; startDrag(); if (!drag) return; }
  moveDrag();
});
['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, ev => { if (drag && ev.pointerId === drag.pid) endDrag(t === 'pointercancel'); }));
document.addEventListener('touchmove', ev => { if (drag && drag.on) ev.preventDefault(); }, {passive:false});
function startDrag() {
  skipClickUntil = Date.now() + 100000;
  if (S.cash <= 0) { drag = null; skipClickUntil = Date.now() + 700; cls($('#looseBtn'), 'shake', 500); sfx('error'); toast('Loose cash is empty right now'); return; }
  drag.on = true; busy = true;
  const w = document.createElement('div'); w.className = 'drag-wad';
  w.innerHTML = `<div class="wb"></div><div class="wb"></div><div class="wb"></div><span>${fmt(S.cash)}</span>`;
  fx().appendChild(w); drag.wad = w;
  $('#looseBtn').classList.add('lifting'); sfx('swish');
  try { navigator.vibrate && navigator.vibrate(10); } catch (x) {}
  const loop = () => {
    if (!drag || !drag.on) return;
    const edge = 120, bottom = innerHeight - 150;
    let dy = 0;
    if (drag.cy > bottom) dy = Math.min(18, (drag.cy - bottom) / 4);
    else if (drag.cy < edge && window.scrollY > 0) dy = -Math.min(18, (edge - drag.cy) / 4);
    if (dy) { window.scrollBy(0, dy); findTarget(); }
    drag.raf = requestAnimationFrame(loop);
  };
  drag.raf = requestAnimationFrame(loop);
}
function findTarget() {
  const hit = document.elementFromPoint ? document.elementFromPoint(drag.cx, drag.cy) : null;
  const t = hit && hit.closest ? hit.closest('#envGrid .env') : null;
  if (t === drag.over) return;
  if (drag.over) drag.over.classList.remove('drop-target', 'open');
  drag.over = t;
  drag.wad.classList.toggle('over', !!t);
  if (t) { t.classList.add('drop-target', 'open'); sfx('flap'); try { navigator.vibrate && navigator.vibrate(8); } catch (x) {} }
}
function moveDrag() {
  drag.wad.style.transform = `translate(${drag.cx}px,${drag.cy}px)`;
  findTarget();
}
function endDrag(cancelled) {
  const d = drag; drag = null; if (!d) return;
  if (!d.on) return;
  cancelAnimationFrame(d.raf); skipClickUntil = Date.now() + 700;
  $('#looseBtn').classList.remove('lifting');
  const t = cancelled ? null : d.over, w = d.wad;
  if (!t) {
    if (d.over) d.over.classList.remove('drop-target', 'open');
    const home = center($('#looseBtn'));
    (calm() ? Promise.resolve() : w.animate([{transform:`translate(${d.cx}px,${d.cy}px)`}, {transform:`translate(${home.x}px,${home.y}px) scale(.4)`, opacity:.3}], {duration:320, easing:'ease-in', fill:'both'}).finished)
      .then(() => w.remove(), () => w.remove());
    sfx('tap'); busy = false; maybeReload(); return;
  }
  const id = t.dataset.id, e = env(id), c = center(t);
  (calm() ? Promise.resolve() : w.animate([{transform:`translate(${d.cx}px,${d.cy}px)`}, {transform:`translate(${c.x}px,${c.y}px) scale(.3)`, opacity:0}], {duration:260, easing:'ease-in', fill:'both'}).finished)
    .then(() => w.remove(), () => w.remove());
  sfx('coin'); cls(t, 'wiggle', 600);
  const cash = S.cash, need = e && e.plan > e.bal ? Math.min(e.plan - e.bal, cash) : 0;
  const presets = [{label:`All ${fmt(cash)}`, value:cash}, ...(need > 0 && need < cash ? [{label:`Fill to plan ${fmt(need)}`, value:need}] : [])];
  busy = false;
  amountPad({title:`Loose cash into ${e ? e.emoji + ' ' + e.name : 'envelope'}`, value:need || cash, hint:`Loose cash has ${fmt(cash)}`, presets, max:cash}).then(v => {
    t.classList.remove('drop-target', 'open');
    if (!v || !env(id)) { maybeReload(); return; }
    run(async () => {
      const tx = doMove('loose', id, v, '');
      await animateMove('loose', id, v);
      toast(`Moved ${fmt(v)} into ${nameOf(id)}`, 5000, {label:'Undo', fn:() => { if (busy) return; if (undoTx(tx)) { renderHeader(); refreshEnv(id); sfx('swish'); toast('Took it back ↩️'); } }});
    });
  });
}

/* ---------------- Quick add: type an amount, tap an envelope ---------------- */
function quickPick() {
  if (busy || locked || sheetOpen || !S.envelopes.length) return;
  let amt = 0;
  const sh = openSheet(`<h2>Quick add 💸</h2>
    <div class="bigamt" id="kAmt">$0.00</div><div class="sub" id="kSub"></div>
    ${keypadHTML()}${quickHTML([500, 1000, 2000, 5000])}
    <div id="bwSlot"></div>
    <h3>Then tap an envelope</h3>
    <div class="pickgrid" id="qpGrid">${S.envelopes.map(e => `<button type="button" class="pick" data-id="${e.id}" style="--c:${e.color}"><span class="pe">${e.emoji}</span><span class="pn">${esc(e.name)}</span><span class="pb">${fmt(e.bal)}</span></button>`).join('')}</div>`);
  const upd = () => {
    const p = planAdd(amt, true);
    $('#kSub', sh).textContent = !amt ? (S.cash > 0 ? `Comes out of loose cash first (${fmt(S.cash)} there)` : 'Counts as new money coming in') : p.fromLoose >= amt ? 'From loose cash' : p.fromLoose ? `${fmt(p.fromLoose)} from loose cash, ${fmt(p.extra)} new money` : 'New money coming in';
    $('#qpGrid', sh).classList.toggle('ready', !!amt && !p.over);
    if (amt && p.over) showBankWarn($('#bwSlot', sh), p.free, p.max, () => k.set(p.max)); else $('#bwSlot', sh).innerHTML = '';
  };
  const k = bindKeypad(sh, (c, pop) => { amt = c; setBig($('#kAmt', sh), c, pop); upd(); });
  $('#qpGrid', sh).addEventListener('click', ev => {
    const b = ev.target.closest('.pick'); if (!b) return;
    const p = planAdd(amt, true);
    if (!amt) { sfx('error'); cls($('#kAmt', sh), 'shake', 500); $('#kSub', sh).textContent = 'Type an amount first 👆'; return; }
    if (p.over) { sfx('error'); cls($('#bwSlot', sh).firstElementChild, 'shake', 500); return; }
    const id = b.dataset.id, a = amt;
    cls(b, 'bump', 400);
    closeSheet().then(() => run(async () => {
      if (view !== 'env') { setView('env'); await wait(100); }
      if (p.fromLoose > 0) { doMove('loose', id, p.fromLoose, 'Quick add'); await animateMove('loose', id, p.fromLoose); }
      if (p.extra > 0) { doIncome(id, p.extra, 'Quick add'); await animateIncome(id, p.extra); }
      toast(`Added ${fmt(a)} to ${nameOf(id)}`);
    }));
  });
}

/* ---------------- bank sheet ---------------- */
function bankAsOf() {
  if (!S.bank.asOf) return '';
  const d = new Date(S.bank.asOf), when = d.toLocaleDateString('en-US', {month:'short', day:'numeric'}) + ', ' + d.toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit'});
  const sp = spentSinceBank();
  return `${S.bank.src === 'live' ? 'From your bank through SimpleFIN' : S.bank.src === 'file' ? 'From your bank file' : 'You typed it'} on ${when}` + (sp ? `. Minus ${fmt(sp)} you've spent here since then.` : '');
}
function bankTxHTML(list) {
  return `<div class="banktx">${list.map(t => `<div class="btx ${bankState(t)}"><span class="bt">${bankTag(t)}</span><span class="bd">${esc(new Date(t.d + 'T12:00:00').toLocaleDateString('en-US', {month:'short', day:'numeric'}))}</span><span class="bn">${esc(t.desc || (t.amt > 0 ? 'Deposit' : 'Payment'))}</span><b class="${t.amt > 0 ? 'in' : ''}">${t.amt > 0 ? '+' : '-'}${fmt(Math.abs(t.amt))}</b></div>`).join('')}</div>`;
}
function bankSheet() {
  if (busy) return;
  const set = bankSet(), left = set ? bankNow() - inApp() : 0;
  const sh = openSheet(`<h2>🏦 Your bank</h2>
    ${set ? `<div class="bigamt" id="bAmt">${fmt(bankNow())}</div><div class="sub">${esc(bankAsOf())}</div>
      <div class="bankcmp"><div><b>${fmt(inApp())}</b><span>In envelopes and loose cash</span></div><div class="${left < 0 ? 'neg' : ''}"><b>${fmt(left)}</b><span>${left < 0 ? 'More than the bank has ⚠️' : 'In the bank, not in envelopes yet'}</span></div></div>`
    : `<div class="bankhero">🏦</div><p class="note" style="text-align:center">Tell me what's in your checking account, and I'll stop you from putting more into envelopes than the bank really has. It stays on this phone.</p>`}
    ${S.settings.pin ? '' : `<button class="set light hl" id="bLock"><span class="si">🔒</span>Keep this private with a passcode<span class="sv">Turn on ›</span></button>`}
    ${bankTodo().length ? `<button class="btn gold" id="bSort">📥 Sort ${bankTodo().length} bank ${bankTodo().length === 1 ? 'entry' : 'entries'}</button>` : ''}
    <button class="set light${sfOn() ? '' : ' hl'}" id="bLive"><span class="si">⚡</span>Live from your bank<span class="sv">${sfOn() ? 'Connected ›' : 'Set up ›'}</span></button>
    <div class="row"><button class="btn" id="bType" style="flex:1">✏️ Type my balance</button><button class="btn ghost" id="bFile" style="flex:1">📄 Bring in a bank file</button></div>
    <input type="file" id="bankFile" class="hidden">
    ${set ? `<button class="set light" id="bCap"><span class="si">🛑</span>Keep envelopes under my bank balance<span class="sv">${S.bank.cap ? 'On' : 'Off'}</span></button>` : ''}
    <details class="how"><summary>How to get the file from Wells Fargo</summary>
      <ol><li>Sign in at wellsfargo.com in Safari (the download is on the website).</li>
      <li>Open your checking account and pick <b>Download Account Activity</b>.</li>
      <li>Pick the dates, then <b>Quicken (.qfx)</b> to bring in your balance and activity, or <b>Comma delimited (.csv)</b> for just the activity.</li>
      <li>Save it to Files, then tap <b>Bring in a bank file</b> here.</li></ol>
      <p>The file shows posted activity, so it's newer than your monthly PDF statement. Charges still pending won't be in it yet. The file is read on this phone and never sent anywhere, and account numbers are left out.</p></details>
    ${S.bank.tx.length ? `<h3>Bank activity</h3>${bankTxHTML(S.bank.tx.slice(0, 40))}` : ''}
    ${set || S.bank.tx.length ? `<button class="link red" id="bForget">Forget my bank info</button>` : ''}`);
  $('#bType', sh).addEventListener('click', () => amountPad({title:'Checking balance right now', value:S.bank.bal || 0, hint:'Use the available balance from your Wells Fargo app'}).then(v => {
    if (v == null) return;
    Object.assign(S.bank, {bal:v, asOf:new Date().toISOString(), src:'typed'}); save(); renderHeader(); sfx('chaching'); bankSheet();
  }));
  $('#bFile', sh).addEventListener('click', () => $('#bankFile', sh).click());
  $('#bSort', sh)?.addEventListener('click', () => { sfx('tap'); sortSheet(); });
  $('#bLock', sh)?.addEventListener('click', () => { sfx('tap'); pinSheet(); });
  $('#bLive', sh).addEventListener('click', () => { sfx('tap'); liveSheet(); });
  $('#bankFile', sh).addEventListener('change', ev => { const f = ev.target.files[0]; if (f) importBankFile(f).finally(() => { ev.target.value = ''; }); });
  $('#bCap', sh)?.addEventListener('click', () => { S.bank.cap = !S.bank.cap; save(); sfx('tap'); bankSheet(); toast(S.bank.cap ? 'Envelopes stay under your bank balance 🛑' : 'Bank limit is off'); });
  $('#bForget', sh)?.addEventListener('click', ev => {
    const b = ev.target;
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = sfOn() ? 'Yes, forget my bank balance and activity, and disconnect' : 'Yes, forget my bank balance and activity'; sfx('error'); return; }
    S.bank = blank().bank; sfPut(null); save(); renderHeader(); closeSheet(); toast('Bank info forgotten');
  });
}
function readText(file) {
  if (file.text) return file.text();
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(file); });
}
function csvRows(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
function isoDate(s) {
  let m = String(s).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; }
  m = String(s).trim().match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
const toCents = s => { const t = String(s).replace(/[$,\s]/g, ''), neg = /^\(.*\)$/.test(t) || t.startsWith('-'), n = parseFloat(t.replace(/[()\-+]/g, '')); return isFinite(n) ? Math.round(n * 100) * (neg ? -1 : 1) : null; };
function parseBankFile(text) {
  if (/<OFX>|OFXHEADER|<STMTTRN>/i.test(text)) {
    const tag = (blk, t) => { const m = blk.match(new RegExp('<' + t + '>([^<\\r\\n]*)', 'i')); return m ? m[1].trim() : ''; };
    const ofxDate = v => { const m = String(v).match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?/); return m ? {d:`${m[1]}-${m[2]}-${m[3]}`, at:new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0)).toISOString()} : null; };
    const tx = (text.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi) || []).map(b => {
      const d = ofxDate(tag(b, 'DTPOSTED')), amt = toCents(tag(b, 'TRNAMT'));
      const desc = [tag(b, 'NAME'), tag(b, 'MEMO')].filter(Boolean).join(' · ');
      return d && amt != null ? {k:tag(b, 'FITID') || `${d.d}|${amt}|${desc}`, d:d.d, amt, desc} : null;
    }).filter(Boolean);
    const avail = text.match(/<AVAILBAL>[\s\S]*?(?=<\/AVAILBAL>|<\/STMTRS>|$)/i), ledger = text.match(/<LEDGERBAL>[\s\S]*?(?=<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|$)/i);
    const blk = (avail && tag(avail[0], 'BALAMT')) ? avail[0] : ledger ? ledger[0] : '';
    const bal = blk ? toCents(tag(blk, 'BALAMT')) : null, asOf = blk ? ofxDate(tag(blk, 'DTASOF')) : null;
    return {kind:'qfx', tx, bal, asOf:asOf ? asOf.at : null};
  }
  const rows = csvRows(text); if (!rows.length) return null;
  let di = 0, ai = 1, xi = 4, start = 0;
  const h = rows[0].map(x => x.trim().toLowerCase());
  if (!isoDate(rows[0][0] || '')) {
    const f = re => h.findIndex(x => re.test(x));
    di = f(/date/); ai = f(/^amount|amount$/); xi = f(/desc|memo|payee|name/); start = 1;
    if (di < 0 || ai < 0) return null;
  }
  const tx = rows.slice(start).map(r => {
    const d = isoDate(r[di] || ''), amt = toCents(r[ai] || '');
    const desc = (xi >= 0 && r[xi] != null ? r[xi] : r.slice(2).filter(x => x && x !== '*').pop() || '').trim();
    return d && amt != null ? {k:`${d}|${amt}|${desc}`, d, amt, desc} : null;
  }).filter(Boolean);
  return tx.length ? {kind:'csv', tx, bal:null, asOf:null} : null;
}
function mergeBankTx(list) {
  const have = new Set(S.bank.tx.map(t => t.k));
  const fresh = list.filter(t => !have.has(t.k)).map(t => ({...t, desc:maskDigits(t.desc).slice(0, 80), s:'', m:''}));
  S.bank.tx = fresh.concat(S.bank.tx).sort((a, b) => b.d.localeCompare(a.d)).slice(0, 300);
  S.bank.importedAt = new Date().toISOString();
  if (!S.bank.sortFrom) S.bank.sortFrom = dayStr(S.createdAt || Date.now());
  return fresh.length;
}
async function importBankFile(file) {
  let res = null;
  try { if (file.size > 5e6) throw 0; res = parseBankFile(await readText(file)); } catch (e) { res = null; }
  if (!res || (!res.tx.length && res.bal == null)) { sfx('error'); toast("That doesn't look like a bank activity file. Try the .qfx or .csv download.", 4200); return; }
  mergeBankTx(res.tx);
  const dates = res.tx.map(t => t.d).sort(), range = dates.length ? ` from ${fmtDay(dates[0])} to ${fmtDay(dates[dates.length - 1])}` : '';
  if (res.bal != null) { Object.assign(S.bank, {bal:res.bal, asOf:res.asOf || new Date().toISOString(), src:'file'}); save(); renderHeader(); sfx('chaching'); if (!calm()) confetti(50); toast(`Got your balance (${fmt(res.bal)}) and ${res.tx.length} bank entries${range} 🏦`, 4200); afterImport(); return; }
  save(); sfx('pop');
  const v = await amountPad({title:"What's your balance right now?", value:S.bank.bal || 0, hint:`Got ${res.tx.length} bank entries${range}. This file type doesn't include the balance.`});
  if (v != null) { Object.assign(S.bank, {bal:v, asOf:new Date().toISOString(), src:'typed'}); save(); renderHeader(); sfx('chaching'); }
  afterImport();
}

/* Flapjack Core 0.1. A Basket export is an estimate, never a ledger entry. */
function cleanPurchasePlan(p) {
  const money = v => Number.isSafeInteger(v) && v >= 0 && v <= 1e12;
  const w = p?.wait;
  return {
    trip:Core.normalizeState(p?.trip),
    envelopeId:typeof p?.envelopeId === 'string' ? p.envelopeId : null,
    reserved:money(p?.reserved) ? p.reserved : null,
    cushion:money(p?.cushion) ? p.cushion : 0,
    wait:w && money(w.price) && w.price > 0 && Number.isSafeInteger(w.at) && w.at > 0
      ? {price:w.price, label:typeof w.label === 'string' ? w.label.slice(0, 48) : '', at:w.at,
        // Signed difference after protecting the cushion, including a possible deficit.
        after:Number.isSafeInteger(w.after) && w.after >= -4e12 && w.after <= 1e12 ? w.after : null} : null
  };
}
function purchaseReady(wait) {
  // Undo can leave lastPayday set. Require the accompanying live transaction too.
  return !!wait && Date.parse(S.lastPayday) > wait.at &&
    S.tx.some(t => t.kind === 'payday' && t.amt > 0 && !t.undone && Date.parse(t.at) > wait.at);
}
function renderPurchaseButton() {
  if (!Core) return;
  let b = $('#fcCheck');
  if (!b) {
    b = document.createElement('button');
    b.type = 'button'; b.id = 'fcCheck'; b.className = 'set fc-launch';
    b.addEventListener('click', purchaseSheet);
    $('#view-env').prepend(b);
  }
  const w = S.core?.wait, ready = purchaseReady(w);
  b.classList.toggle('hl', ready);
  b.innerHTML = `<span class="si">🧺</span>Check a purchase<span class="sv">${ready ? 'Payday review' : w ? 'Waiting' : 'Basket'} ›</span>`;
  // The bank can refresh while a sheet is open. Any previous confirmation expires.
  if (sheetOpen && $('#fcConfirmed')) $('#fcConfirmed').dispatchEvent(new Event('fc-reset'));
}
function purchaseHold() {
  if (!Number.isSafeInteger(S.cash) || Math.abs(S.cash) > 1e12 || S.envelopes.some(e => !Number.isSafeInteger(e.bal) || e.bal < 0)) return 'Review your balance and cover any negative envelopes first.';
  if (bankSet() && (!Number.isSafeInteger(bankNow()) || bankNow() < 0 || bankNow() < inApp())) return 'Reconcile your bank balance and envelope totals first.';
  if (bankTodo().some(t => t.amt < 0)) return 'Sort the outstanding bank charges before checking your plan.';
  const np = nextPayday();
  for (const e of S.envelopes.filter(e => e.bill)) {
    const bill = billPlan(e);
    if (!bill.need) continue;
    if (!np) return 'Set your next payday in More or fund your remaining bills first.';
    if (bill.due <= np) return `${e.name} needs ${fmt(bill.need)} by ${fmtDay(bill.due)}. Review your bill plan first.`;
  }
  return '';
}
function purchaseSheet() {
  if (!Core || busy || locked || !S.setupDone) return;
  let p = S.core || cleanPurchasePlan(null);
  const active = p.trip.active, w = p.wait;
  const options = S.envelopes.filter(e => !e.bill && e.id && e.bal >= 0);
  const chosen = p.envelopeId === null ? options.find(e => /^grocer(y|ies)$/i.test(e.name.trim())) : options.find(e => e.id === p.envelopeId);
  const initial = chosen ? Math.min(chosen.bal, p.reserved ?? chosen.bal) : 0;
  const stale = active && active.through < dayStr(Date.now());
  const lastCheck = Number.isSafeInteger(w?.after)
    ? `<small>Last check · ${fmt(Math.abs(w.after))} ${w.after < 0 ? 'short' : 'left'}</small>` : '';
  const stateLine = active ? `${active.lines} ${active.lines === 1 ? 'line' : 'lines'} · ${fmtDay(dayStr(active.createdAt))} ${stale ? '· Expired' : 'through'} ${fmtDay(active.through)} · Revision ${active.revision}` : '';
  let expireTimer;
  const sh = openSheet(`<h2>Check a purchase</h2><div class="fc">
    ${Handoff ? '<button class="set fc-receipt" id="fcReceipt"><span class="si">🧾</span>Add a receipt from Basket<span class="sv">After shopping ›</span></button>' : ''}
    ${w ? `<div class="fc-wait"><span><b>${purchaseReady(w) ? 'Payday logged. Review again.' : 'Waiting for a logged payday'}</b><small>${esc(w.label || 'Purchase')} · ${fmt(w.price)}</small>${lastCheck}</span><button class="chip" id="fcDismiss">Dismiss</button></div>` : ''}
    ${active ? `<div class="fc-summary"><div class="fc-row"><b>Basket estimate</b><b>${active.missing ? 'At least ' : ''}${fmt(active.amountCents)}</b></div>
      <small>${esc(stateLine)}</small>
      ${stale ? '<div class="fc-caution">Expired trip. Import a fresh estimate.</div>' : ''}
      ${active.missing ? `<div class="fc-caution">Missing prices on ${active.missing} ${active.missing === 1 ? 'line' : 'lines'}. Price them in Basket and import again.</div>` : ''}
      <div class="fc-row"><button class="chip" id="fcChange">Update</button><button class="chip" id="fcCloseTrip">Close trip</button></div>
      <small>${Handoff ? 'After shopping, add Basket’s receipt below. It replaces this estimate, so the shop counts once.' : 'After shopping, log the purchase as usual and close this trip.'} If partly bought, import only what remains.</small></div>` : ''}
    <div id="fcLoad" ${active ? 'hidden' : ''}>
      <p>In Basket, open Shop and choose Budget estimate. Copy the summary here or choose the saved file.</p>
      <label class="field"><span>Basket summary</span><textarea id="fcPaste" rows="3" placeholder="Paste the summary here" spellcheck="false" autocapitalize="none" autocomplete="off"></textarea></label>
      <div class="fc-row"><button class="btn small" id="fcImport">${active ? 'Replace trip' : 'Use estimate'}</button>
        <button class="btn small ghost" id="fcChoose">Choose file</button></div>
      <input type="file" hidden id="fcFile" accept=".json,application/json,text/plain">
      <div class="fc-caution" id="fcImportError" role="alert"></div>
      <p class="note">One trip at a time. Only its total, counts, dates and anonymous revision details are saved. No balances or purchases change.</p>
    </div>
    ${active && !stale && !active.missing ? `<div id="fcForm">
      <label class="field"><span>Money already set aside</span>
        <span class="fc-select"><b id="fcSelected" aria-hidden="true"></b><select id="fcEnv">
        <option value="">No envelope for this trip</option>
        ${options.map(e => `<option value="${esc(e.id)}" ${e === chosen ? 'selected' : ''}>${esc(e.name)} · ${fmt(e.bal)}</option>`).join('')}
      </select></span></label>
      <label class="field" id="fcReserveRow" ${chosen ? '' : 'hidden'}><span>Only the part for this trip ($)</span><input id="fcReserved" inputmode="decimal" value="${plain(initial)}"></label>
      <div class="fc-fields">
        <label class="field"><span>Purchase ($)</span><input id="fcPrice" inputmode="decimal" placeholder="0.00" value="${w ? plain(w.price) : ''}"></label>
        <label class="field"><span>Keep aside ($)</span><input id="fcCushion" inputmode="decimal" placeholder="0.00" value="${plain(p.cushion)}"></label>
      </div>
      <small>Protect this cushion inside loose cash. Leave out money already in an envelope.</small>
      <label class="field"><span>What’s it for? (optional)</span><input id="fcName" maxlength="48" value="${esc(w?.label || '')}" placeholder="e.g. Detailing tool"></label>
      <label class="fc-confirm"><input id="fcConfirmed" type="checkbox" autocomplete="off"><span>I checked my balances, overdue bills and commitments through payday. This estimate covers only items still to buy.</span></label>
      <button class="btn gold" id="fcReview">Preview my options</button>
      <div id="fcOutcome" role="status" aria-live="polite"></div>
      <button class="btn" id="fcWait" hidden>${w ? 'Replace reminder for next payday' : 'Wait until payday'}</button>
      <small>Preview only. No money moves. A reminder appears here after you log a payday.</small></div>` : ''}
    </div>`, {onClose:() => clearTimeout(expireTimer)});
  const get = id => $('#fc' + id, sh);
  get('Receipt')?.addEventListener('click', () => closeSheet().then(() => receiptSheet()));
  const commit = next => { S.core = next; save(); renderPurchaseButton(); };
  const remember = (next, text, reopen) => {
    commit(next);
    if (reopen) purchaseSheet(); else closeSheet();
    toast(text, 5000, {label:'Undo', fn:() => {
      if (locked || busy || S.core !== next) return;
      commit(p); if (sheetOpen && get('Load')) purchaseSheet();
      toast('Undone');
    }});
  };
  get('Dismiss')?.addEventListener('click', () => remember({...p, wait:null}, 'Reminder dismissed', true));
  get('CloseTrip')?.addEventListener('click', e => {
    if (!e.currentTarget.dataset.sure) { e.currentTarget.dataset.sure = '1'; e.currentTarget.textContent = 'Tap to confirm'; return; }
    remember({...p, trip:Core.close(p.trip), reserved:null}, 'Trip closed. No money moved.', true);
  });
  get('Change')?.addEventListener('click', () => {
    get('Load').hidden = !get('Load').hidden;
    get('Change').textContent = get('Load').hidden ? 'Update' : 'Cancel update';
    if (get('Form')) get('Form').hidden = !get('Load').hidden;
    if (!get('Load').hidden) { get('Confirmed')?.dispatchEvent(new Event('fc-reset')); get('Paste').focus(); }
  });
  const paste = get('Paste'), error = get('ImportError');
  get('Choose').addEventListener('click', () => get('File').click());
  get('File').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    error.textContent = ''; paste.value = ''; e.target.value = '';
    if (f.size > 4096) { error.textContent = 'Choose a small Basket estimate, not a backup.'; return; }
    try { paste.value = await readText(f); paste.focus(); }
    catch (_) { error.textContent = 'Could not read that file. Paste the summary instead.'; }
  });
  get('Import').addEventListener('click', () => {
    try {
      const trip = Core.receive(p.trip, paste.value.trim());
      if (trip !== p.trip && S.loop.done.some(r => r.replaced && r.planId === trip.active.planId)) { error.textContent = 'That shop already has its receipt. Make a fresh estimate in Basket.'; return; }
      if (trip === p.trip) { error.textContent = 'This estimate is already active.'; return; }
      commit({...p, trip, reserved:active?.planId === trip.active.planId ? p.reserved : null});
      purchaseSheet();
    } catch (e) { error.textContent = e.message || 'Check your Basket summary.'; }
  });
  if (!get('Review')) return;
  const confirm = get('Confirmed'), result = get('Outcome'), waitButton = get('Wait');
  const reset = () => { clearTimeout(expireTimer); result.textContent = ''; waitButton.hidden = true; };
  confirm.checked = false;
  confirm.addEventListener('fc-reset', () => { confirm.checked = false; reset(); });
  $$('.fc input,.fc select,.fc textarea', sh).forEach(el => el.addEventListener('input', reset));
  const showSelection = () => { get('Selected').textContent = get('Env').selectedOptions[0].textContent; };
  showSelection();
  get('Env').addEventListener('change', () => {
    showSelection();
    const e = env(get('Env').value);
    get('ReserveRow').hidden = !e;
    get('Reserved').value = plain(e?.bal || 0);
    confirm.checked = false; reset();
  });
  function readMoney(id) {
    const value = get(id).value.trim();
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?$|^\.\d{1,2}$/.test(value)) return null;
    const n = Number(value.replace(/,/g, ''));
    return Number.isFinite(n) && n <= 1e10 ? Math.round(n * 100) : null;
  }
  function preview(defer = false) {
    reset();
    const fail = msg => { result.textContent = msg; result.dataset.kind = 'warn'; return null; };
    const price = readMoney('Price'), cushion = readMoney('Cushion'), envelopeId = get('Env').value, e = env(envelopeId);
    const reserved = envelopeId ? readMoney('Reserved') : 0;
    if (!price) return fail('Enter a purchase price above zero, with up to two decimal places.');
    if (cushion === null) return fail('Enter the cushion to protect, or 0 for none.');
    if (envelopeId && (!e || e.bill || reserved === null || reserved > e.bal)) return fail('Use an amount between zero and this envelope’s current balance.');
    const hold = purchaseHold();
    if (hold) return fail(hold);
    let r;
    try { r = Core.review({estimate:active, loose:S.cash, reserved, cushion, price, confirmed:confirm.checked}); }
    catch (_) { return fail('Check your amounts and import a fresh estimate.'); }
    if (r.reason === 'unconfirmed') return fail('Check your balances, bills and remaining shopping first. Tick the box when they’re current.');
    if (!['fits', 'short'].includes(r.reason)) return fail('This estimate needs an update. Reopen Basket and refresh it.');
    const rows = [['Loose cash', S.cash],['Extra for groceries', -r.extra],['Cushion to keep', -cushion],['Flexible amount', r.flexible],['After purchase', r.after]];
    result.dataset.kind = r.fits ? 'ok' : 'warn';
    result.innerHTML = `<b>${r.fits ? 'Fits with ' + fmt(r.after) + ' left' : 'Wait · ' + fmt(-r.after) + ' short'}</b>
      <small>${r.flexible < 0 ? 'Already ' + fmt(-r.flexible) + ' short before this purchase. ' : ''}Only the grocery gap counts. ${fmt(reserved)} is set aside.</small>
      ${rows.map(([k,n]) => `<div class="fc-row"><span>${k}</span><strong>${fmt(n)}</strong></div>`).join('')}`;
    waitButton.hidden = false;
    const next = {...p, envelopeId, reserved, cushion};
    if (defer) next.wait = {price, label:get('Name').value.trim().slice(0,48), at:Date.now(), after:r.after};
    return next;
  }
  get('Review').addEventListener('click', () => {
    const next = preview();
    if (next) {
      S.core = p = next; save();
      const midnight = new Date(); midnight.setHours(24, 0, 0, 0);
      expireTimer = setTimeout(() => {
        if (sheetOpen && confirm.isConnected) {
          confirm.dispatchEvent(new Event('fc-reset'));
          result.textContent = 'A new day has started. Review your plan again.';
        }
      }, midnight.getTime() - Date.now());
    }
    result.scrollIntoView?.({block:'nearest'});
  });
  waitButton.addEventListener('click', () => {
    const next = preview(true); if (!next) return;
    remember(next, 'Saved for the next payday', false);
  });
}


/* ---------------- Close the Loop: Basket receipts (1.14) ----------------
   Contract A (basket.receipt, Handoff 1) from Basket. The real total replaces Basket's dated estimate, so one shop
   counts once: the estimate's trip is closed and the paid amount is logged as one ordinary spend, with a preview
   first and one Undo. A receipt id is recorded once. Basket's estimate import is unchanged. Whole cents only. */
const Handoff = window.FlapjackHandoffLite;
const LOOP_KEEP = 200;
function cleanLoop(o) {
  const done = (Array.isArray(o?.done) ? o.done : []).filter(r => r && typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(r.id) &&
    Number.isSafeInteger(r.paid) && r.paid > 0).slice(0, LOOP_KEEP).map(r => ({id:r.id, planId:typeof r.planId === 'string' ? r.planId.slice(0, 64) : null,
    paid:r.paid, paidOn:/^\d{4}-\d{2}-\d{2}$/.test(r.paidOn || '') ? r.paidOn : null, est:Number.isSafeInteger(r.est) && r.est >= 0 ? r.est : null,
    replaced:!!r.replaced, logged:r.logged !== false, at:Number.isSafeInteger(r.at) ? r.at : 0, tx:Array.isArray(r.tx) ? r.tx.filter(x => typeof x === 'string').slice(0, 4) : []}));
  return {v:1, done};
}
const loopFind = id => S.loop.done.find(r => r.id === id) || null;
/* read and check one receipt: {rc, plan, warn[]} or throws with a plain message */
function readReceipt(text, now = Date.now()) {
  if (!Handoff) throw new Error('This copy of the app cannot read Basket receipts.');
  const rc = Handoff.read(String(text ?? '').trim(), 'basket.receipt', now).data;
  const today = dayStr(now);
  if (rc.paidOn > today) throw new Error('That receipt is dated in the future. Check the date on both phones.');
  if (rc.paidOn < addDays(today, -31)) throw new Error('That receipt is more than 31 days old. Log it by hand instead.');
  const active = S.core?.trip?.active || null;
  const replaces = !!(rc.planId && active && active.planId === rc.planId);
  const warn = [];
  if (rc.planId && !replaces) {
    const other = S.loop.done.find(r => r.planId === rc.planId);
    if (other) warn.push(`Basket already sent a receipt for this shopping list${other.paidOn ? ' on ' + fmtDay(other.paidOn) : ''}. Record this one only if it was a separate shop.`);
  }
  if (rc.missing) warn.push(`${rc.missing} of ${rc.lines} ${rc.lines === 1 ? 'line' : 'lines'} had no price in Basket, so the estimate was low. The paid amount is what counts.`);
  return {rc, replaces, active, warn};
}
/* where the money comes from: the chosen envelope first, then loose cash (which can go below zero, and says so) */
function receiptPlan(paid, envId) {
  const e = envId ? env(envId) : null, fromEnv = e ? Math.min(paid, Math.max(0, e.bal)) : 0, fromLoose = paid - fromEnv;
  return {e, fromEnv, fromLoose, looseAfter:S.cash - fromLoose, envAfter:e ? e.bal - fromEnv : null};
}
/* apply one receipt; returns an undo function. log=false closes the estimate only (he already logged the shop by hand). */
function applyReceipt(R, envId, log = true) {
  const {rc, replaces} = R, prevCore = S.core ? JSON.parse(JSON.stringify(S.core)) : null, txs = [];
  if (log) {
    const p = receiptPlan(rc.paidCents, envId);
    if (p.e) {
      if (p.fromLoose > 0) txs.push(doMove('loose', p.e.id, p.fromLoose, 'Basket receipt: rest from loose cash'));
      txs.push(doSpend(p.e.id, rc.paidCents, 'Basket receipt'));
    } else txs.push(doSpend('loose', rc.paidCents, 'Basket receipt'));
    txs.forEach(t => { t.rc = rc.receiptId; });
  }
  if (replaces && Core) S.core = cleanPurchasePlan({...S.core, trip:Core.close(S.core.trip), reserved:null});
  const entry = {id:rc.receiptId, planId:rc.planId, paid:rc.paidCents, paidOn:rc.paidOn, est:replaces ? R.active.amountCents : null,
    replaced:replaces, logged:log, at:Date.now(), tx:txs.map(t => t.id)};
  S.loop.done.unshift(entry); if (S.loop.done.length > LOOP_KEEP) S.loop.done.length = LOOP_KEEP;
  save();
  return () => {
    if (!txs.every(t => !t.undone && canUndo(t))) return false;
    [...txs].reverse().forEach(t => undoTx(t));
    S.loop.done = S.loop.done.filter(r => r !== entry);
    if (replaces) S.core = prevCore;
    save(); return true;
  };
}
function receiptSheet(prefill = '') {
  if (busy || locked || !S.setupDone) return;
  if (!Handoff) { toast('Update the app to add Basket receipts'); return; }
  const recent = S.loop.done.slice(0, 3);
  const sh = openSheet(`<h2>🧾 Basket receipt</h2><div class="fc rc">
    <p>After shopping, Basket can copy a small receipt: what you paid, the day and how many lines. It replaces Basket's estimate here, so the shop counts once.</p>
    <label class="field"><span>Basket receipt</span><textarea id="rcPaste" rows="3" placeholder="Paste the receipt here" spellcheck="false" autocapitalize="none" autocomplete="off"></textarea></label>
    <div class="fc-row"><button class="btn small" id="rcRead">Preview</button><button class="btn small ghost" id="rcChoose">Choose file</button></div>
    <input type="file" hidden id="rcFile" accept=".json,application/json,text/plain">
    <div class="fc-caution" id="rcError" role="alert"></div>
    <div id="rcPreview"></div>
    ${recent.length ? `<p class="note sm">Recent: ${recent.map(r => `${fmt(r.paid)}${r.paidOn ? ' on ' + fmtDay(r.paidOn) : ''}`).map(esc).join(' · ')}</p>` : ''}
    <p class="note">Only the amount, day and line counts come over. No store, items or notes.</p></div>`);
  const paste = $('#rcPaste', sh), error = $('#rcError', sh), pv = $('#rcPreview', sh);
  paste.value = prefill;
  $('#rcChoose', sh).addEventListener('click', () => $('#rcFile', sh).click());
  $('#rcFile', sh).addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    error.textContent = ''; e.target.value = '';
    if (f.size > 4096) { error.textContent = 'Choose the small Basket receipt, not a backup.'; return; }
    try { paste.value = await readText(f); preview(); } catch (_) { error.textContent = 'Could not read that file. Paste the receipt instead.'; }
  });
  paste.addEventListener('input', () => { error.textContent = ''; pv.innerHTML = ''; });
  $('#rcRead', sh).addEventListener('click', preview);
  function preview() {
    error.textContent = ''; pv.innerHTML = '';
    let R;
    try { R = readReceipt(paste.value); }
    catch (e) { error.textContent = e.message || 'Check the Basket receipt.'; sfx('error'); return; }
    const rc = R.rc, seen = loopFind(rc.receiptId);
    if (seen) { error.textContent = `This receipt was already recorded${seen.at ? ' on ' + fmtDay(dayStr(seen.at)) : ''}. Nothing changed.`; return; }
    const options = S.envelopes.filter(e => !e.bill);
    const pick = (S.core?.envelopeId && options.find(e => e.id === S.core.envelopeId)) || options.find(e => /^grocer(y|ies)$/i.test(e.name.trim())) || null;
    pv.innerHTML = `<div class="fc-summary" id="rcSum">
      ${R.replaces ? `<div class="fc-row"><span>Basket estimate</span><s>${R.active.missing ? 'At least ' : ''}${fmt(R.active.amountCents)}</s></div>` : ''}
      <div class="fc-row"><b>Paid ${fmtDay(rc.paidOn)}</b><b>${fmt(rc.paidCents)}</b></div>
      <small>${rc.lines} ${rc.lines === 1 ? 'line' : 'lines'}${rc.estimatedCents ? ` · Basket guessed ${fmt(rc.estimatedCents)} for them` : ''}</small>
      <small>${R.replaces ? 'Replaces the estimate you imported, and closes that trip.' : 'No estimate here for this shop, so it is recorded on its own.'}</small>
      ${R.warn.map(t => `<div class="fc-caution">${esc(t)}</div>`).join('')}</div>
      <div class="seg rc-mode" id="rcMode"><button type="button" data-m="log" class="on">Log it as spent</button><button type="button" data-m="have">I already logged it</button></div>
      <label class="field" id="rcEnvRow"><span>Paid from</span><span class="fc-select"><b id="rcSel" aria-hidden="true"></b><select id="rcEnv">
        <option value="">Loose cash</option>
        ${options.map(e => `<option value="${esc(e.id)}" ${e === pick ? 'selected' : ''}>${esc(e.name)} · ${fmt(e.bal)}</option>`).join('')}
      </select></span></label>
      <div id="rcWhere" role="status" aria-live="polite"></div>
      <button class="btn gold" id="rcGo">Record the receipt</button>`;
    let mode = 'log';
    const paint = () => {
      $('#rcSel', sh).textContent = $('#rcEnv', sh).selectedOptions[0].textContent;
      $('#rcEnvRow', sh).hidden = mode !== 'log';
      const box = $('#rcWhere', sh);
      if (mode !== 'log') { box.innerHTML = `<small>No money moves. ${R.replaces ? 'The estimate is closed so it stops counting.' : 'The receipt is only marked as recorded.'}</small>`; return; }
      const p = receiptPlan(rc.paidCents, $('#rcEnv', sh).value);
      box.innerHTML = `${p.e ? `<div class="fc-row"><span>From ${esc(p.e.name)}</span><b>${fmt(p.fromEnv)}</b></div>` : ''}
        ${p.fromLoose ? `<div class="fc-row"><span>From loose cash</span><b>${fmt(p.fromLoose)}</b></div>` : ''}
        ${p.looseAfter < 0 ? `<div class="fc-caution">Loose cash goes ${fmt(-p.looseAfter)} below zero. Cover it from another envelope after.</div>` : ''}
        <small>If your bank shows this charge later, match it to this spend so it counts once.</small>`;
    };
    $('#rcEnv', sh).addEventListener('change', paint);
    $('#rcMode', sh).addEventListener('click', ev => { const b = ev.target.closest('[data-m]'); if (!b) return; mode = b.dataset.m; sfx('tap'); $$('#rcMode button', sh).forEach(x => x.classList.toggle('on', x === b)); paint(); });
    paint();
    $('#rcGo', sh).addEventListener('click', () => {
      let again;
      try { again = readReceipt(paste.value); } catch (e) { error.textContent = e.message; return; }
      if (loopFind(again.rc.receiptId) || again.replaces !== R.replaces) { preview(); return; }
      const undo = applyReceipt(again, $('#rcEnv', sh).value, mode === 'log');
      closeSheet().then(() => {
        renderAll(); renderPurchaseButton(); sfx(mode === 'log' ? 'coin' : 'stamp');
        toast(mode === 'log' ? `Receipt recorded: ${fmt(again.rc.paidCents)} spent` : 'Receipt recorded. No money moved.', 6000, {label:'Undo', fn:() => {
          if (busy || locked) return;
          if (undo()) { renderAll(); renderPurchaseButton(); sfx('swish'); toast('Receipt undone. Everything is back.'); }
          else { sfx('error'); toast("Can't undo: an envelope it used is gone"); }
        }});
      });
    });
  }
  if (prefill) preview();
}

/* ---------------- bills, paydays and a fresh start ---------------- */
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const addDays = (d, n) => dayStr(Date.parse(d + 'T12:00:00') + n * 864e5);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00') - Date.parse(a + 'T12:00:00')) / 864e5);
function addMonths(d, n) {
  const [y, m, dd] = d.split('-').map(Number), t = new Date(y, m - 1 + n, 1), dim = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  return dayStr(new Date(t.getFullYear(), t.getMonth(), Math.min(dd, dim), 12));
}
/* paydays on or after `from`, counted from the next payday he set */
function payDays(from, n = 12) {
  if (!S.nextPayday) return [];
  const step = d => S.period === 'weekly' ? addDays(d, 7) : S.period === 'biweekly' ? addDays(d, 14) : S.period === 'monthly' ? addMonths(d, 1) : addDays(d, 15);
  let d = S.nextPayday, out = [], guard = 0;
  while (d < from && guard++ < 400) d = step(d);
  while (out.length < n && guard++ < 800) { out.push(d); d = step(d); }
  return out;
}
const nextPayday = () => payDays(dayStr(Date.now()), 1)[0] || null;
/* next due date for a bill; a payment from its envelope near the due date counts as this month's */
function billDue(e, today = dayStr(Date.now())) {
  const [y, m] = today.split('-').map(Number);
  const inMonth = (yy, mm) => { const dim = new Date(yy, mm, 0).getDate(); return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(e.bill.due, dim)).padStart(2, '0')}`; };
  let due = inMonth(y, m);
  if (due < today) due = addMonths(inMonth(y, m), 1);
  const paid = S.tx.find(t => !t.undone && t.kind === 'spend' && t.from === e.id && t.amt >= e.bill.amt * .6);
  if (paid && daysBetween(dayStr(Date.parse(paid.at)), due) <= 25 && dayStr(Date.parse(paid.at)) <= due) due = addMonths(due, 1);
  return due;
}
function billPlan(e, today = dayStr(Date.now())) {
  const due = billDue(e, today), need = Math.max(0, e.bill.amt - Math.max(0, e.bal));
  const pays = payDays(today, 12).filter(p => p <= due).length;
  const per = need ? Math.min(need, Math.ceil(need / Math.max(1, pays) / 100) * 100) : 0;
  return {due, need, pays, perPay:per, days:daysBetween(today, due), beforePay:!S.nextPayday || pays === 0};
}
function guideHTML() {
  if (!S.setupDone || S.settings.hideGuide) return '';
  const bills = S.envelopes.some(e => e.bill), steps = [
    {k:'fresh', done:!!S.freshAt, t:'Fresh start', s:bankSet() ? `Empty the envelopes and put your ${fmt(bankNow())} bank balance in loose cash` : 'Empty the envelopes and start from your bank balance'},
    {k:'bills', done:bills, t:'Add your bills', s:'Tap rent, phone, insurance and the rest, type the amount, pick the due day'},
    {k:'payday', done:!!S.nextPayday, t:'Set your next payday', s:'So bills can split across paychecks'},
    {k:'plan', done:false, t:'Cover what\'s due before payday', s:'Move loose cash into the bills that can\'t wait'}];
  if (S.freshAt && bills && S.nextPayday && S.lastPayday && S.lastPayday > S.freshAt) return '';
  return `<div class="guide" style="grid-column:1/-1"><div class="gd-h"><b>🌱 Let's get you set up</b><button type="button" class="gd-x" data-g="hide">Hide</button></div>
    ${steps.map((x, i) => `<button type="button" class="gd-s${x.done ? ' done' : ''}" data-g="${x.k}"><span class="gd-n">${x.done ? '✓' : i + 1}</span><span class="gd-t"><b>${esc(x.t)}</b><small>${esc(x.s)}</small></span><span class="gd-a">›</span></button>`).join('')}</div>`;
}
function freshSheet() {
  if (busy) return;
  const held = inApp(), set = bankSet(), live = S.bank.src === 'live';
  const sh = openSheet(`<h2>🌱 Fresh start</h2>
    <p class="note">Starting a budget mid-month is messy. This lines the app up with your bank so you can start clean.</p>
    <ul class="fs-list"><li>Your envelopes, names, plans and bills stay.</li><li>Every envelope goes to $0, and history is cleared.</li>
      <li>${set ? `Loose cash becomes <b>${fmt(bankNow())}</b>, your ${live ? 'live ' : ''}bank balance.` : 'Loose cash becomes your bank balance, which you type next.'}</li>
      <li>Bank charges already in the app count as done, so only new ones wait to be sorted.</li></ul>
    ${held ? `<p class="note">Right now ${fmt(held)} is in envelopes and loose cash.</p>` : ''}
    <button class="btn ghost" id="fsBk">💾 Save a backup first</button>
    <button class="btn gold" id="fsGo">🌱 Start fresh</button>`);
  $('#fsBk', sh).addEventListener('click', () => { exportBackup(); sh.dataset.bk = 1; });
  $('#fsGo', sh).addEventListener('click', async () => {
    const b = $('#fsGo', sh);
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = sh.dataset.bk ? 'Tap again to start fresh' : 'Tap again to start fresh (no backup saved)'; sfx('error'); return; }
    let amt = set ? bankNow() : await amountPad({title:"What's in checking right now?", value:0, hint:'Use the available balance from your Wells Fargo app'});
    if (amt == null) return;
    S.envelopes.forEach(e => { e.bal = 0; e.updatedAt = Date.now(); });
    S.tx = []; S.cash = amt; S.lastPayday = null; S.freshAt = new Date().toISOString();
    if (Core && S.core) S.core = cleanPurchasePlan({trip:Core.close(S.core.trip)});
    if (!set) Object.assign(S.bank, {bal:amt, asOf:new Date().toISOString(), src:'typed'});
    else Object.assign(S.bank, {bal:amt, asOf:new Date().toISOString()});
    S.bank.tx.forEach(t => { if (!t.s) t.s = 'skip'; t.m = ''; });
    S.bank.sortFrom = dayStr(Date.now());
    save(); await closeSheet(); renderAll(true); sfx('chaching'); if (!calm()) confetti(80);
    toast(`Fresh start! ${fmt(amt)} is in loose cash 🌱`, 3400);
  });
}
/* ---------------- bill finder: tidy bank names, keep only real repeat bills ---------------- */
const US_ST = new Set('al ak az ar ca co ct de fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh nj nm ny nc nd oh ok or pa ri sc sd tn tx ut vt va wa wv wi wy dc'.split(' '));
/* well-known names, matched on the tidied text */
const KNOWN = [[/openai|chatgpt/, 'ChatGPT', '🤖'], [/anthropic|claude ai/, 'Claude', '🤖'], [/netflix/, 'Netflix', '🎬'], [/hulu/, 'Hulu', '🎬'], [/disney ?plus|disneyplus/, 'Disney+', '🎬'],
  [/\bhbo\b|\bmax\.com|hbomax/, 'Max', '🎬'], [/paramount/, 'Paramount+', '🎬'], [/peacock/, 'Peacock', '🎬'], [/youtube/, 'YouTube', '🎬'], [/spotify/, 'Spotify', '🎵'],
  [/\bapple\b|itunes/, 'Apple', '🍎'], [/google ?(one|storage|play|youtube)?/, 'Google', '☁️'], [/amazon prime|prime video|amzn prime/, 'Amazon Prime', '📦'], [/audible/, 'Audible', '🎧'],
  [/xbox|microsoft/, 'Xbox / Microsoft', '🎮'], [/playstation|sony/, 'PlayStation', '🎮'], [/nintendo/, 'Nintendo', '🎮'], [/adobe/, 'Adobe', '☁️'], [/icloud/, 'iCloud', '☁️'],
  [/verizon/, 'Verizon', '📱'], [/t ?mobile/, 'T-Mobile', '📱'], [/\bat ?&? ?t\b|att bill/, 'AT&T', '📱'], [/cricket/, 'Cricket', '📱'], [/mint mobile/, 'Mint Mobile', '📱'], [/visible/, 'Visible', '📱'], [/metro ?pcs|metro by/, 'Metro', '📱'],
  [/\baps\b|arizona public/, 'APS electric', '💡'], [/\bsrp\b|salt river/, 'SRP electric', '💡'], [/southwest gas|swgas/, 'Southwest Gas', '🔥'], [/city of .*water|water/, 'Water', '🚰'],
  [/\bcox\b/, 'Cox internet', '🌐'], [/xfinity|comcast/, 'Xfinity', '🌐'], [/spectrum|charter/, 'Spectrum', '🌐'], [/starlink/, 'Starlink', '🌐'], [/centurylink|lumen|quantum fiber/, 'CenturyLink', '🌐'],
  [/geico/, 'GEICO', '🚗'], [/progressive/, 'Progressive', '🚗'], [/state farm/, 'State Farm', '🚗'], [/allstate/, 'Allstate', '🚗'], [/farmers ins/, 'Farmers', '🚗'], [/root ins/, 'Root', '🚗'],
  [/planet fitness/, 'Planet Fitness', '🏋️'], [/la fitness/, 'LA Fitness', '🏋️'], [/\bgym\b|fitness/, 'Gym', '🏋️'], [/ally|santander|westlake|carmax auto|exeter|capital one auto|gm financial|toyota financial|honda financial/, 'Car payment', '🚙'],
  [/rent|apartment|property mgmt|properties|leasing|landlord/, 'Rent', '🏠'], [/storage/, 'Storage', '📦'], [/patreon/, 'Patreon', '🎨'], [/roblox/, 'Roblox', '🎮'], [/minecraft|mojang/, 'Minecraft', '🎮']];
/* everyday spending that repeats but isn't a bill */
const NOT_BILL = /\b(shell|chevron|circle k|quiktrip|qt \d|exxon|mobil|arco|valero|7 ?eleven|maverik|speedway|76|bp|sinclair|conoco|safeway|fry ?s food|frys|walmart|wal mart|target|costco|sam s club|kroger|albertsons|sprouts|whole foods|trader joe|aldi|bashas|food city|walgreens|cvs|dollar|mcdonald|taco bell|wendy|burger|starbucks|dutch bros|chick fil|sonic drive|in n out|jack in the box|subway|chipotle|panda|pizza|doordash|uber|lyft|grubhub|instacart|atm|cash|transfer|zelle|venmo|cash app|withdrawal|deposit|fee|interest|amazon mktp|amazon com|amzn mktp)\b/;
const titleCase = x => x.replace(/\b([a-z])([a-z]*)/g, (m, f, r) => f.toUpperCase() + r);
/* turn "PURCHASE AUTHORIZED ON 12/13 OPENAI *CHATGPT SUBSCR HTTPSOPENAI.C CA S•••• CARD ••••" into "ChatGPT" */
function tidyDesc(desc) {
  let x = ' ' + String(desc || '').toLowerCase() + ' ';
  x = x.replace(/••••/g, ' ').replace(/\b(recurring payment|purchase|pos purchase|check ?crd purchase|bill pay(ment)?|online pmt|online payment|ach debit|debit card purchase|purchase intl|recurring)( authorized)?( on)?( \d{1,2}\/\d{1,2}(\/\d{2,4})?)?/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ').replace(/\bcard\b.*$/, ' ').replace(/\bs\d*\s*$/, ' ').replace(/\b(ref|conf|id|ppd|web|ccd|trn|ach|pmt|payment|payments|bill|autopay|auto pay|debit|online|epay|recur)\b/g, ' ')
    .replace(/https?\S*|www\.|\.com|\.net|\.org|\.c\b/g, ' ').replace(/\b(paypal|[a-z]{2,4})\s*\*/g, ' ').replace(/[*#]/g, ' ').replace(/[^a-z& ]+/g, ' ').replace(/\s+/g, ' ').trim();
  let w = x.split(' ').filter(Boolean);
  const st = w.findIndex((t, i) => i > 0 && US_ST.has(t));
  if (st > 0) w = w.slice(0, st > 2 ? st - 1 : st);
  w = w.filter((t, i) => t.length > 1 || t === '&').filter((t, i, arr) => arr.indexOf(t) === i);
  const key = w.slice(0, 2).join(' ');
  const known = KNOWN.find(([re]) => re.test(x));
  return {key:known ? known[1].toLowerCase() : key, name:known ? known[1] : titleCase(w.slice(0, 3).join(' ')), emoji:known ? known[2] : '🧾', known:!!known, text:x};
}
const median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
/* group by merchant, then by amount (within 15% or $3), then keep the ones that come back on a schedule */
function findRepeats() {
  const ignore = new Set(S.billIgnore || []), names = S.billNames || {};
  const have = new Set(S.envelopes.filter(e => e.bill).map(e => e.name.toLowerCase()));
  const groups = {};
  S.bank.tx.filter(t => t.amt < 0).forEach(t => { const m = tidyDesc(t.desc); if (!m.key || NOT_BILL.test(m.text) && !m.known) return; (groups[m.key] = groups[m.key] || {m, list:[]}).list.push(t); });
  const out = [];
  Object.values(groups).forEach(({m, list}) => {
    const clusters = [];
    list.sort((a, b) => a.d.localeCompare(b.d)).forEach(t => {
      const amt = -t.amt, c = clusters.find(c => Math.abs(c.ref - amt) <= Math.max(300, c.ref * .15));
      if (c) c.list.push(t); else clusters.push({ref:amt, list:[t]});
    });
    /* how often a group of charges comes back, or null when it doesn't look like a bill */
    const every = list => {
      const uniq = [...new Set(list.map(t => t.d))], g = median(uniq.slice(1).map((d, i) => daysBetween(uniq[i], d)));
      const rec = list.some(t => /recurring/i.test(t.desc));
      return g >= 25 && g <= 35 ? 'month' : g >= 12 && g <= 17 && uniq.length >= 3 ? '2 weeks' : g >= 6 && g <= 8 && uniq.length >= 4 ? 'week' : (rec && uniq.length === 1) ? 'month' : null;
    };
    const good = clusters.filter(c => (c.every = every(c.list)));
    /* bills like electric change every month: pool the leftovers and see if they line up */
    const rest = clusters.filter(c => !c.every).flatMap(c => c.list).sort((a, b) => a.d.localeCompare(b.d));
    if (rest.length > 1 && every(rest)) good.push({ref:median(rest.map(t => -t.amt)), list:rest, every:every(rest), pooled:true});
    good.sort((a, b) => b.list.length - a.list.length || b.ref - a.ref).forEach((c, ci) => {
      const last = c.list[c.list.length - 1], amts = c.list.map(t => -t.amt);
      const key = m.key + (good.length > 1 && ci ? ':' + Math.round(c.ref / 100) : '');
      if (ignore.has(key)) return;
      const name = names[key] || m.name + (ci ? ' ' + fmt(Math.round(c.ref)) : '');
      if (have.has(name.toLowerCase())) return;
      out.push({key, name, emoji:m.emoji, amt:Math.max(...amts.slice(-3)), due:+last.d.slice(8, 10), last:last.d, n:new Set(c.list.map(t => t.d)).size, every:c.every, raw:String(last.desc || '').replace(/\d{4,}/g, '').replace(/\s+/g, ' ').trim().slice(0, 60), varies:Math.max(...amts) - Math.min(...amts) > 100});
    });
  });
  return out.sort((a, b) => b.amt - a.amt).slice(0, 20);
}
const COMMON = [['Rent', '🏠'], ['Phone', '📱'], ['Car insurance', '🚗'], ['Car payment', '🚙'], ['Electric', '💡'], ['Water', '🚰'], ['Gas (home)', '🔥'], ['Internet', '🌐'],
  ['Streaming', '🎬'], ['Subscriptions', '🔁'], ['Gym', '🏋️'], ['Child care', '🧸'], ['Loan or card', '💳'], ['Storage', '📦']];
/* one-tap day of the month */
function dayPicker(title, cur = 1) {
  return new Promise(res => {
    let done = false;
    const sh = openSheet(`<h2>${esc(title)}</h2><div class="sub">Which day of the month is it due?</div>
      <div class="daygrid">${Array.from({length:31}, (_, i) => `<button type="button" data-d="${i + 1}" class="${i + 1 === cur ? 'on' : ''}">${i + 1}</button>`).join('')}</div>
      <p class="note sm">If it's the 29th to 31st, short months use their last day.</p>`, {onClose:() => { if (!done) res(null); }});
    $('.daygrid', sh).addEventListener('click', ev => { const b = ev.target.closest('[data-d]'); if (!b) return; done = true; sfx('tap'); res(+b.dataset.d); });
  });
}
function makeBill(name, emoji, amt, due) {
  const old = S.envelopes.find(e => e.name.toLowerCase() === name.toLowerCase());
  if (old) { old.bill = {amt, due}; old.plan = 0; old.updatedAt = Date.now(); if (!old.emoji || old.emoji === '✉️') old.emoji = emoji; save(); return old; }
  const e = {id:uid(), name:name.slice(0, 40), emoji, color:COLORS[S.envelopes.length % COLORS.length], plan:0, bal:0, bill:{amt, due}, createdAt:Date.now(), updatedAt:Date.now()};
  S.envelopes.unshift(e); save(); return e;
}
async function quickBill(name, emoji) {
  const old = S.envelopes.find(e => e.name.toLowerCase() === name.toLowerCase());
  const amt = await amountPad({title:`${emoji} ${name}`, value:old?.bill?.amt || 0, hint:'How much is it each month?'});
  if (!amt) { findBillsSheet({noFetch:true}); return; }
  const due = await dayPicker(`${emoji} ${name} · ${fmt(amt)}`, old?.bill?.due || 1);
  if (!due) { findBillsSheet({noFetch:true}); return; }
  makeBill(name, emoji, amt, due); renderAll(); sfx('chaching');
  toast(`${name}: ${fmt(amt)} due the ${ordinal(due)} 🧾`, 2600);
  findBillsSheet({noFetch:true});
}
async function findBillsSheet({noFetch = false} = {}) {
  if (busy) return;
  const o = sfGet();
  if (!noFetch && o?.url && (!o.deep || Date.now() - o.deep > 7 * 864e5) && sfCallsToday(o).length < SF_DAY_MAX) {
    openSheet(`<h2>🔎 Looking for bills…</h2><p class="note" style="text-align:center">Reading the last 90 days of your bank activity.</p>`);
    await sfRefresh(true, 90);
  }
  const found = findRepeats(), pick = new Set();
  const billNames = new Set(S.envelopes.filter(e => e.bill).map(e => e.name.toLowerCase()));
  const sh = openSheet(`<h2>🧾 Your bills</h2>
    <p class="note">Tap a bill, type what it costs, pick the day it's due. That's it.</p>
    <div class="common">${COMMON.map(([n, em]) => `<button type="button" class="cb${billNames.has(n.toLowerCase()) ? ' done' : ''}" data-n="${esc(n)}" data-e="${em}"><span>${em}</span><b>${esc(n)}</b>${billNames.has(n.toLowerCase()) ? '<i>✓</i>' : ''}</button>`).join('')}
      <button type="button" class="cb other" data-n="" data-e="🧾"><span>＋</span><b>Something else</b></button></div>
    ${found.length ? `<h3>Spotted in your bank</h3><p class="note sm">These came back on a schedule. Tick the real bills, fix a name by tapping it, or hide what isn't a bill.</p>
      <div class="billpick">${found.map((f, i) => `<div class="bp" data-i="${i}"><button type="button" class="bp-c" aria-label="Pick"></button><span class="bp-e">${f.emoji}</span>
        <span class="bp-t"><input class="bp-n" value="${esc(f.name)}" maxlength="40" aria-label="Name"><small>${fmt(f.amt)}${f.varies ? ' (varies)' : ''} · every ${f.every} · last ${esc(fmtDay(f.last))}</small><small class="bp-raw">${esc(f.raw)}</small></span>
        <button type="button" class="bp-x" aria-label="Not a bill">Not a bill</button></div>`).join('')}</div>
      <button class="btn gold" id="bpGo" disabled>Make bill envelopes</button>`
    : S.bank.tx.length ? `<p class="note sm" style="text-align:center">Nothing in your bank activity repeats like a bill yet, so add them with the buttons above.</p>` : ''}
    ${S.envelopes.some(e => !e.bill) ? `<h3>Or make one of your envelopes a bill</h3><div class="chips" id="bpMine">${S.envelopes.filter(e => !e.bill).map(e => `<button type="button" class="chip" data-id="${e.id}">${e.emoji} ${esc(e.name)}</button>`).join('')}</div>` : ''}`);
  const upd = () => { const g = $('#bpGo', sh); if (!g) return; g.disabled = !pick.size; g.textContent = pick.size ? `Make ${pick.size} bill ${pick.size === 1 ? 'envelope' : 'envelopes'}` : 'Make bill envelopes'; };
  $('.common', sh).addEventListener('click', async ev => {
    const b = ev.target.closest('.cb'); if (!b) return; sfx('tap');
    if (b.classList.contains('other')) { editBill(); return; }
    await closeSheet(); quickBill(b.dataset.n, b.dataset.e);
  });
  sh.querySelectorAll('.bp').forEach(row => {
    const i = +row.dataset.i;
    $('.bp-c', row).addEventListener('click', () => { pick.has(i) ? pick.delete(i) : pick.add(i); row.classList.toggle('on', pick.has(i)); sfx('tap'); upd(); });
    $('.bp-n', row).addEventListener('change', ev => { const v = ev.target.value.trim(); if (!v) return; S.billNames = {...(S.billNames || {}), [found[i].key]:v.slice(0, 40)}; found[i].name = v.slice(0, 40); save(); });
    $('.bp-x', row).addEventListener('click', () => {
      S.billIgnore = [...new Set([...(S.billIgnore || []), found[i].key])].slice(-200); save(); pick.delete(i); upd(); sfx('pop');
      if (calm()) row.remove(); else row.animate([{opacity:1, transform:'none'}, {opacity:0, transform:'translateX(40px)'}], {duration:220, fill:'both'}).finished.then(() => row.remove());
      toast(`Hid ${found[i].name}. It won't come back.`);
    });
  });
  $('#bpMine', sh)?.addEventListener('click', ev => { const b = ev.target.closest('[data-id]'); if (b) editBill(b.dataset.id); });
  $('#bpGo', sh)?.addEventListener('click', () => {
    const made = [...pick].map(i => found[i]).map(f => makeBill(($$('.bp', sh).find(r => +r.dataset.i === found.indexOf(f))?.querySelector('.bp-n').value.trim() || f.name), f.emoji, f.amt, clamp(f.due, 1, 31)));
    closeSheet().then(() => { renderAll(true); sfx('chaching'); if (!calm()) confetti(40); toast(`${made.length} bill ${made.length === 1 ? 'envelope' : 'envelopes'} ready 🧾`); });
  });
}
function editBill(id = null) {
  closeSheet().then(() => { editEnv(id); setTimeout(() => { const b = $('#eKind [data-k="bill"]'); if (b) b.click(); }, 50); });
}
function planSheet() {
  if (busy) return;
  const today = dayStr(Date.now()), np = nextPayday();
  const bills = S.envelopes.filter(e => e.bill).map(e => ({e, bp:billPlan(e, today)})).sort((a, b) => a.bp.due.localeCompare(b.bp.due));
  const before = bills.filter(x => x.bp.need > 0 && (!np || x.bp.due < np)), owed = before.reduce((a, x) => a + x.bp.need, 0);
  const sh = openSheet(`<h2>🗓️ Bills and payday plan</h2>
    <div class="planhead"><div><b>${np ? esc(fmtDay(np)) : 'Not set'}</b><span>Next payday${np ? ` · in ${daysBetween(today, np)} ${daysBetween(today, np) === 1 ? 'day' : 'days'}` : ''}</span></div>
      <div class="${owed > looseAvail() ? 'neg' : ''}"><b>${fmt(owed)}</b><span>Due before then, not covered yet</span></div></div>
    ${!np ? `<button class="set light hl" id="plPay"><span class="si">📅</span>Set your next payday<span class="sv">›</span></button>` : ''}
    ${before.length ? `<button class="btn gold" id="plCover">💵 Cover ${before.length === 1 ? 'it' : 'them'} from loose cash${owed > looseAvail() ? ` (${fmt(looseAvail())} there)` : ''}</button>
      ${owed > looseAvail() ? `<p class="note">Loose cash is ${fmt(owed - looseAvail())} short. The soonest bills get covered first, and the rest waits for payday or a move from another envelope.</p>` : ''}` : bills.length ? `<p class="note" style="text-align:center">Nothing else is due before payday. 🙌</p>` : ''}
    ${bills.length ? `<div class="planlist">${bills.map(({e, bp}) => `<button type="button" class="pl" data-id="${e.id}"><span class="pl-e" style="--c:${e.color}">${e.emoji}</span>
      <span class="pl-t"><b>${esc(e.name)}</b><small>${fmt(e.bill.amt)} due ${esc(fmtDay(bp.due))} · has ${fmt(e.bal)}</small></span>
      <span class="pl-s ${bp.need ? (np && bp.due < np ? 'warn' : '') : 'ok'}">${!bp.need ? 'Covered ✓' : np && bp.due < np ? `Needs ${fmt(bp.need)} now` : np ? `${fmt(bp.perPay)} next payday` : `Needs ${fmt(bp.need)}`}</span></button>`).join('')}</div>`
    : `<p class="note" style="text-align:center">No bills yet.</p>`}
    <div class="row"><button class="btn ghost" id="plFind" style="flex:1">🔎 Find bills</button><button class="btn ghost" id="plAdd" style="flex:1">＋ Add a bill</button></div>
    <p class="note sm">On payday, Fill to plan pays bills first, soonest due first, then your other envelopes. Big bills like rent get a share of each paycheck before they're due.</p>`);
  $('#plPay', sh)?.addEventListener('click', () => periodSheet());
  $('#plFind', sh).addEventListener('click', () => findBillsSheet());
  $('#plAdd', sh).addEventListener('click', () => editBill());
  sh.querySelectorAll('.pl').forEach(b => b.addEventListener('click', () => editEnv(b.dataset.id)));
  $('#plCover', sh)?.addEventListener('click', () => {
    const moves = []; let left = looseAvail();
    before.forEach(({e, bp}) => { const a = Math.min(bp.need, left); if (a > 0) { moves.push([e.id, a]); left -= a; } });
    if (!moves.length) { sfx('error'); toast('Loose cash is empty'); return; }
    closeSheet().then(() => run(async () => {
      if (view !== 'env') { setView('env'); await wait(100); }
      for (const [id, a] of moves) { doMove('loose', id, a, 'Bill before payday'); await animateMove('loose', id, a); }
      toast(`Covered ${moves.length} ${moves.length === 1 ? 'bill' : 'bills'} 🧾`);
    }));
  });
}
/* ---------------- live bank through SimpleFIN: the phone talks to SimpleFIN itself, no server in between ----------------
   The Access URL is a password, so it lives in its own spot on this phone, outside backups, and is never shown. */
const SF_KEY = 'envelopes-simplefin';
const SF_DEMO = 'aHR0cHM6Ly9icmlkZ2Uuc2ltcGxlZmluLm9yZy9zaW1wbGVmaW4vY2xhaW0vZGVtbw==';
const SF_DAY_MAX = 20, SF_AUTO_MS = 4 * 3600e3;
let sfBusy = false;
function sfGet() { try { const o = JSON.parse(localStorage.getItem(SF_KEY) || 'null'); return o && typeof o === 'object' ? o : null; } catch (e) { return null; } }
function sfPut(o) { try { if (o) localStorage.setItem(SF_KEY, JSON.stringify(o)); else localStorage.removeItem(SF_KEY); } catch (e) {} }
const sfOn = () => !!(sfGet()?.url);
function sfCallsToday(o) { const t0 = Date.now() - 864e5; return (o?.calls || []).filter(t => t > t0); }
function sfErr(kind, msg) { const e = new Error(msg || kind); e.kind = kind; return e; }
/* a setup token is a base64 web address on simplefin.org */
function sfClaimUrl(token) {
  let u; try { u = new URL(atob(String(token).trim().replace(/\s+/g, ''))); } catch (e) { throw sfErr('token'); }
  if (u.protocol !== 'https:' || !/(^|\.)simplefin\.org$/i.test(u.hostname)) throw sfErr('token');
  return u.href;
}
async function sfClaim(token) {
  const url = sfClaimUrl(token);
  let r; try { r = await fetch(url, {method:'POST', cache:'no-store', credentials:'omit'}); } catch (e) { throw sfErr('blocked'); }
  if (r.status === 403) throw sfErr('used');
  if (!r.ok) throw sfErr('server', 'SimpleFIN answered ' + r.status);
  const access = (await r.text()).trim();
  let a; try { a = new URL(access); } catch (e) { throw sfErr('server', 'SimpleFIN sent something unexpected'); }
  if (a.protocol !== 'https:' || !a.username) throw sfErr('server', 'SimpleFIN sent something unexpected');
  return access;
}
async function sfFetch(access, days) {
  const a = new URL(access), auth = 'Basic ' + btoa(decodeURIComponent(a.username) + ':' + decodeURIComponent(a.password));
  const base = a.origin + a.pathname.replace(/\/$/, '');
  const start = Math.floor((Date.now() - days * 864e5) / 1000);
  let r; try { r = await fetch(`${base}/accounts?version=2&start-date=${start}`, {headers:{Authorization:auth}, cache:'no-store', credentials:'omit'}); } catch (e) { throw sfErr('blocked'); }
  if (r.status === 403 || r.status === 401) throw sfErr('denied');
  if (!r.ok) throw sfErr('server', 'SimpleFIN answered ' + r.status);
  let j; try { j = await r.json(); } catch (e) { throw sfErr('server', 'SimpleFIN sent something unexpected'); }
  return j;
}
/* turn SimpleFIN accounts into what the app keeps: no account numbers, amounts in cents */
function sfAccounts(j) {
  return (Array.isArray(j?.accounts) ? j.accounts : []).map(x => {
    const conn = (j.connections || []).find(c => c.conn_id === x.conn_id), bank = conn?.name || x.org?.name || '';
    const avail = x['available-balance'] != null && x['available-balance'] !== '' ? x['available-balance'] : x.balance;
    return {id:String(x.id), name:maskDigits(String(x.name || 'Account')).slice(0, 40), bank:maskDigits(String(bank)).slice(0, 30),
      bal:toCents(avail), asOf:x['balance-date'] ? new Date(x['balance-date'] * 1000).toISOString() : new Date().toISOString(),
      tx:(Array.isArray(x.transactions) ? x.transactions : []).filter(t => !t.pending && +t.posted > 0).map(t => {
        const amt = toCents(t.amount); const desc = String(t.description || t.payee || '').trim();
        return amt == null ? null : {k:'sf:' + x.id + ':' + t.id, d:dayStr(+t.posted * 1000), amt, desc};
      }).filter(Boolean)};
  }).filter(a => a.bal != null);
}
function sfProblems(j) {
  const list = Array.isArray(j?.errlist) ? j.errlist.map(e => e && e.msg) : Array.isArray(j?.errors) ? j.errors : [];
  return list.filter(Boolean).map(m => maskDigits(String(m)).slice(0, 160)).slice(0, 3);
}
const sfWhy = e => ({
  token:"That doesn't look like a SimpleFIN setup token. Copy the whole token from SimpleFIN and paste it again.",
  used:'SimpleFIN says that setup token was already used. Make a new one on SimpleFIN and paste that.',
  denied:'SimpleFIN turned the connection down. It may have been switched off there. Connect again with a new setup token.',
  blocked:"Your phone couldn't read SimpleFIN's answer. Either you're offline, or SimpleFIN doesn't let web apps like this one talk to it directly. If you're online, a live connection needs a small go-between server.",
  limit:"You've refreshed a lot today. SimpleFIN asks apps to stay under about 24 a day, so I'll wait until tomorrow."
}[e.kind] || ('Something went wrong: ' + (e.message || 'unknown')));
/* apply one account to the bank card and the sort pile */
function sfApply(acct) {
  const n = mergeBankTx(acct.tx);
  Object.assign(S.bank, {bal:acct.bal, asOf:acct.asOf, src:'live'});
  save(); renderHeader();
  return n;
}
async function sfRefresh(quiet, days) {
  const o = sfGet(); if (!o?.url || sfBusy) return null;
  const calls = sfCallsToday(o);
  if (calls.length >= SF_DAY_MAX) { if (!quiet) toast(sfWhy({kind:'limit'}), 4200); return null; }
  sfBusy = true; o.calls = calls.concat(Date.now()); o.tried = Date.now(); sfPut(o);
  try {
    const j = await sfFetch(o.url, days || (o.last ? 30 : 60)), accts = sfAccounts(j), probs = sfProblems(j);
    const acct = accts.find(a => a.id === o.acct) || accts[0];
    o.accts = accts.map(a => ({id:a.id, name:a.name, bank:a.bank, bal:a.bal})); o.probs = probs; o.err = '';
    if (!acct) { o.err = probs[0] || 'SimpleFIN has no accounts for you yet.'; sfPut(o); if (!quiet) toast(o.err, 4200); return null; }
    o.acct = acct.id; o.last = Date.now(); if (days >= 90) o.deep = Date.now(); sfPut(o);
    const n = sfApply(acct);
    if (!quiet) { sfx('chaching'); toast(`Bank updated: ${fmt(bankNow())}${n ? ` · ${n} new` : ''} 🏦`, 3200); }
    else if (n && bankTodo().length) toast(`📥 ${bankTodo().length} bank ${bankTodo().length === 1 ? 'entry' : 'entries'} to sort`, 3000);
    return {acct, n};
  } catch (e) {
    o.err = sfWhy(e); sfPut(o); if (!quiet) { sfx('error'); toast(o.err, 5200); }
    return null;
  } finally { sfBusy = false; }
}
function sfAuto() {
  const o = sfGet();
  if (!o?.url || locked || !S.setupDone || !navigator.onLine) return;
  if (Date.now() - (o.tried || 0) < SF_AUTO_MS) return;
  sfRefresh(true);
}
function liveSheet(result) {
  if (busy) return;
  const o = sfGet(), on = !!o?.url;
  const when = t => new Date(t).toLocaleDateString('en-US', {month:'short', day:'numeric'}) + ', ' + new Date(t).toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit'});
  const sh = openSheet(`<h2>⚡ Live from your bank</h2>
    ${on ? `
      <div class="livebox ok"><div class="lv-ico">🏦</div><div><b>Connected through SimpleFIN</b><span>${o.last ? `Last update ${esc(when(o.last))}` : 'Not updated yet'}. I check again when you open the app, every few hours.</span></div></div>
      ${o.err ? `<div class="livebox bad"><div class="lv-ico">⚠️</div><div><span>${esc(o.err)}</span></div></div>` : ''}
      ${(o.probs || []).map(m => `<div class="livebox warn"><div class="lv-ico">ℹ️</div><div><span>SimpleFIN says: ${esc(m)}</span></div></div>`).join('')}
      ${(o.accts || []).length > 1 ? `<h3>Which account feeds your envelopes?</h3><div class="acctpick">${o.accts.map(a => `<button class="acct ${a.id === o.acct ? 'on' : ''}" data-acct="${esc(a.id)}"><b>${esc(a.name)}</b><span>${esc(a.bank)}</span><i>${fmt(a.bal)}</i></button>`).join('')}</div>` : ''}
      <button class="btn gold" id="lvNow">🔄 Update now</button>
      <p class="note">SimpleFIN usually gets new numbers from your bank about once a day, so a charge from this morning may show up tomorrow. Pending charges wait until they post.</p>
      <button class="link red" id="lvOff">Disconnect</button>`
    : `
      <p class="note">SimpleFIN is a small paid service that reads your Wells Fargo balance and charges for you. This app asks SimpleFIN for them straight from your phone. No other server sees them, and your Wells Fargo login stays with SimpleFIN, not here.</p>
      ${result ? result : ''}
      <button class="btn" id="lvDemo">🧪 Try the free demo</button>
      <p class="note sm">The demo uses SimpleFIN's pretend bank. It shows you whether your phone can connect before you pay. Nothing from it is saved.</p>
      <h3>Connect for real</h3>
      <ol class="steps"><li>On <b>bridge.simplefin.org</b>, sign up and link Wells Fargo.</li><li>Make a new app connection there and copy the <b>setup token</b>.</li><li>Paste it here.</li></ol>
      <textarea id="lvTok" class="tokbox" rows="3" placeholder="Paste your setup token" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
      <button class="btn gold" id="lvGo">🔗 Connect</button>
      <p class="note sm">The token turns into a private key that stays on this phone. It's left out of backups, and you can disconnect any time.</p>`}`);
  $('#lvNow', sh)?.addEventListener('click', async ev => {
    const b = ev.currentTarget; b.disabled = true; b.textContent = 'Updating…';
    await sfRefresh(false); liveSheet();
  });
  sh.querySelectorAll('[data-acct]').forEach(b => b.addEventListener('click', () => {
    const p = sfGet(); p.acct = b.dataset.acct; p.tried = 0; sfPut(p); sfx('tap');
    S.bank.tx = S.bank.tx.filter(t => !String(t.k).startsWith('sf:') || bankLinked(t.k) || t.s); save();
    sfRefresh(false).then(() => liveSheet());
  }));
  $('#lvOff', sh)?.addEventListener('click', ev => {
    const b = ev.target;
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Yes, disconnect. (Also remove this app on SimpleFIN.)'; sfx('error'); return; }
    sfPut(null); if (S.bank.src === 'live') S.bank.src = 'typed'; save(); renderHeader(); sfx('pop'); toast('Disconnected from SimpleFIN'); bankSheet();
  });
  $('#lvDemo', sh)?.addEventListener('click', async ev => {
    const b = ev.currentTarget; b.disabled = true; b.textContent = 'Trying the demo…';
    let html;
    try {
      const j = await sfFetch(await sfClaim(SF_DEMO), 30), accts = sfAccounts(j);
      const n = accts.reduce((a, x) => a + x.tx.length, 0);
      html = `<div class="livebox ok pop"><div class="lv-ico">🎉</div><div><b>It works on your phone!</b><span>The demo bank sent ${accts.length} ${accts.length === 1 ? 'account' : 'accounts'} and ${n} charges${accts[0] ? `, like ${esc(accts[0].name)} with ${fmt(accts[0].bal)}` : ''}. A real connection would work the same way.</span></div></div>`;
      sfx('chaching'); if (!calm()) confetti(40);
    } catch (e) {
      html = `<div class="livebox bad pop"><div class="lv-ico">🚧</div><div><b>The demo didn't connect</b><span>${esc(sfWhy(e))}</span></div></div>`; sfx('error');
    }
    liveSheet(html);
  });
  $('#lvGo', sh)?.addEventListener('click', async ev => {
    const b = ev.currentTarget, tok = $('#lvTok', sh).value.trim();
    if (!tok) { sfx('error'); toast('Paste your setup token first'); return; }
    b.disabled = true; b.textContent = 'Connecting…';
    try {
      const url = await sfClaim(tok);
      sfPut({url, acct:null, calls:[], last:0, tried:0});
      const j = await sfFetch(url, 60), accts = sfAccounts(j), p = sfGet();
      p.calls = [Date.now()]; p.tried = Date.now(); p.probs = sfProblems(j);
      const acct = accts.find(a => /check/i.test(a.name)) || accts[0];
      p.accts = accts.map(a => ({id:a.id, name:a.name, bank:a.bank, bal:a.bal}));
      if (acct) { p.acct = acct.id; p.last = Date.now(); sfPut(p); sfApply(acct); sfx('chaching'); if (!calm()) confetti(60); toast(`Connected! Bank: ${fmt(bankNow())} 🏦`, 3600); }
      else { p.err = p.probs[0] || 'SimpleFIN has no accounts for you yet. Link Wells Fargo on SimpleFIN, then tap Update now.'; sfPut(p); }
      if (acct && bankTodo().length) { closeSheet().then(afterImport); return; }
      liveSheet();
    } catch (e) {
      sfx('error'); b.disabled = false; b.textContent = '🔗 Connect';
      if (!sfGet()?.last) sfPut(null);
      liveSheet(`<div class="livebox bad pop"><div class="lv-ico">🚧</div><div><b>Couldn't connect</b><span>${esc(sfWhy(e))}</span></div></div>`);
    }
  });
}
/* ---------------- charges to sort: each bank entry goes into the envelope it came from ---------------- */
const dayStr = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const bankLinked = k => S.tx.find(t => !t.undone && t.bk === k);
const bankState = t => bankLinked(t.k) ? 'sorted' : t.s === 'skip' ? 'skipped' : (S.bank.sortFrom && t.d >= S.bank.sortFrom) ? 'todo' : 'old';
const bankTodo = () => S.bank.tx.filter(t => bankState(t) === 'todo').sort((a, b) => a.d.localeCompare(b.d));
function bankTag(t) {
  const st = bankState(t), l = st === 'sorted' ? bankLinked(t.k) : null;
  return st === 'sorted' ? (l.kind === 'payday' ? '💵' : l.kind === 'spend' ? emojiOf(l.from, l) : '💰') : st === 'skipped' ? '✓' : st === 'todo' ? '📥' : '';
}
/* a spend you already logged by hand that looks like this bank charge */
function bankMatch(b) {
  const used = new Set(S.bank.tx.map(t => t.m).filter(Boolean)), d0 = Date.parse(b.d + 'T12:00:00');
  return S.tx.find(t => !t.undone && !t.bk && t.kind === 'spend' && t.amt === -b.amt && !used.has(t.id) && Math.abs(Date.parse(t.at) - d0) <= 4 * 864e5) || null;
}
function afterImport() {
  const n = bankTodo().length;
  if (n) { setTimeout(() => toast(`🧾 ${n} ${n === 1 ? 'receipt' : 'receipts'} to sort`, 2600), 900); sortSheet(); } else bankSheet();
}
function sortSheet() {
  if (busy) return;
  const list = bankTodo(), b = list[0];
  if (!b) {
    const older = S.bank.tx.some(t => bankState(t) === 'old');
    const sh = openSheet(`<h2>🧾 Receipts</h2><div class="bankhero">🎉</div>
      <p class="note" style="text-align:center">Nothing to sort. Every bank charge has an envelope.${older ? ` Entries from before ${fmtDay(S.bank.sortFrom)} count as history, since your envelopes started after them.` : ''}</p>
      ${older ? `<button class="btn ghost" id="sEarlier">Also sort the 7 days before that</button>` : ''}
      <button class="btn" id="sDone">Done</button>`);
    $('#sDone', sh).addEventListener('click', () => closeSheet());
    $('#sEarlier', sh)?.addEventListener('click', () => { S.bank.sortFrom = dayStr(Date.parse(S.bank.sortFrom + 'T12:00:00') - 7 * 864e5); save(); renderHeader(); sortSheet(); });
    return;
  }
  const charge = b.amt < 0, amt = Math.abs(b.amt), m = charge ? bankMatch(b) : null;
  const sh = openSheet(`<h2>🧾 Sort your ${list.length === 1 ? 'receipt' : 'receipts'}</h2><div class="sub">${list.length} to go</div>
    <div class="rcpt-wrap${list.length > 1 ? ' pile' : ''}"><div class="bcard rcpt ${charge ? 'out' : 'in'}" id="sCard">
      <div class="rc-top">${charge ? 'Receipt' : 'Deposit slip'}</div>
      <div class="bcn">${esc(b.desc || (charge ? 'Bank charge' : 'Deposit'))}</div>
      <div class="bcd">${esc(fmtDay(b.d))} · ${charge ? 'Charge' : 'Deposit'}</div>
      <div class="rc-tot"><span>Total</span><b class="bca">${charge ? '-' : '+'}${fmt(amt)}</b></div>
      ${charge ? '<div class="rc-hint">Flick me into an envelope, or tap one</div>' : '<div class="rc-hint">Thanks for banking</div>'}</div></div>
    ${m ? `<div class="bmatch"><span>Looks like you already logged this: ${esc(emojiOf(m.from, m))} ${esc(nameOf(m.from, m))}, ${esc(new Date(m.at).toLocaleDateString('en-US', {month:'short', day:'numeric'}))}${m.note ? ' (' + esc(m.note) + ')' : ''}</span><button type="button" id="sMatch">Yes, that's it</button></div>` : ''}
    ${charge ? `<h3>Which envelope paid for it?</h3>
      <div class="pickgrid ready" id="sGrid">${S.envelopes.map(e => `<button type="button" class="pick" data-id="${e.id}" style="--c:${e.color}"><span class="pe">${e.emoji}</span><span class="pn">${esc(e.name)}</span><span class="pb${e.bal < amt ? ' short' : ''}">${fmt(e.bal)}</span></button>`).join('')}
        <button type="button" class="pick" data-id="loose" style="--c:#fff1c2"><span class="pe">💵</span><span class="pn">Loose cash</span><span class="pb${S.cash < amt ? ' short' : ''}">${fmt(S.cash)}</span></button></div>`
    : `<h3>What was this money?</h3><div class="bdep"><button type="button" class="btn gold" id="sPay">💵 Payday: split it into envelopes</button><button type="button" class="btn ghost" id="sLoose">Put it in loose cash</button></div>`}
    <div class="row"><button class="btn ghost" id="sSkip" style="flex:1">Already counted</button><button class="btn ghost" id="sLater" style="flex:1">Later</button></div>`);
  let picked = false;
  const next = () => { renderAll(); if (bankTodo().length) sortSheet(); else { sfx('chaching'); if (!calm()) confetti(60); closeSheet(); toast('All sorted! Every bank charge has an envelope 🎉', 3200); } };
  const flyCard = async el => {
    const card = $('#sCard', sh); if (calm() || !card || !el) return;
    const a = card.getBoundingClientRect(), z = el.getBoundingClientRect(), cur = card.style.transform || '';
    card.style.transition = '';
    await card.animate([{transform:cur || 'none', opacity:1}, {transform:`translate(${z.left + z.width / 2 - (a.left + a.width / 2)}px,${z.top + z.height / 2 - (a.top + a.height / 2)}px) ${cur} scale(.15) rotate(-12deg)`, opacity:.2}], {duration:380, easing:'cubic-bezier(.5,0,.8,.4)', fill:'forwards'}).finished.catch(() => {});
  };
  $('#sLater', sh).addEventListener('click', () => closeSheet());
  $('#sSkip', sh).addEventListener('click', () => { b.s = 'skip'; save(); sfx('swish'); next(); });
  $('#sMatch', sh)?.addEventListener('click', () => { b.s = 'skip'; b.m = m.id; save(); sfx('pop'); toast('Matched it up ✓'); next(); });
  const choose = async p => {
    if (!p || picked) return;
    picked = true; const id = p.dataset.id;
    cls(p, 'bump', 400); sfx('coin'); await flyCard(p);
    const t = doSpend(id, amt, b.desc ? b.desc.slice(0, 40) : 'Bank charge'); t.bk = b.k; save();
    const short = id === 'loose' ? Math.max(0, -S.cash) : Math.max(0, -(env(id)?.bal || 0));
    next();
    if (short > 0) toast(`${nameOf(id)} is ${fmt(short)} below zero now`, 5000, S.cash > 0 && id !== 'loose' ? {label:'Cover it from loose cash', fn:() => { const c = Math.min(S.cash, short); doMove('loose', id, c, 'Covered a bank charge'); renderHeader(); refreshEnv(id); sfx('swish'); toast(`Covered ${fmt(c)} from loose cash`); }} : null);
  };
  if (charge) {
    $('#sGrid', sh).addEventListener('click', ev => choose(ev.target.closest('.pick')));
    /* pick the receipt up and flick it into an envelope */
    const card = $('#sCard', sh); let dg = null;
    const hotAt = (x, y) => {
      card.style.visibility = 'hidden'; const hit = document.elementFromPoint ? document.elementFromPoint(x, y) : null; card.style.visibility = '';
      const p = hit && hit.closest ? hit.closest('#sGrid .pick') : null;
      if (p !== dg.over) { dg.over?.classList.remove('hot'); dg.over = p; if (p) { p.classList.add('hot'); sfx('tap'); } }
    };
    const aimed = d => {
      /* the envelope closest to the line the receipt was thrown along */
      const sp = Math.hypot(d.vx, d.vy); if (sp < .5) return null;
      const ux = d.vx / sp, uy = d.vy / sp; let best = null, bd = 1e9;
      Array.from(sh.querySelectorAll('#sGrid .pick')).forEach(p => {
        const c = center(p), rx = c.x - d.lx, ry = c.y - d.ly, along = rx * ux + ry * uy, off = Math.abs(rx * uy - ry * ux);
        if (along > 0 && along < 700 && off < 70 && off + along * .05 < bd) { bd = off + along * .05; best = p; }
      });
      return best;
    };
    const home = () => { card.classList.remove('held'); card.style.transition = 'transform .32s cubic-bezier(.3,1.5,.45,1)'; card.style.transform = ''; setTimeout(() => { card.style.transition = ''; }, 340); };
    card.addEventListener('pointerdown', ev => {
      if (picked || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      dg = {x:ev.clientX, y:ev.clientY, lx:ev.clientX, ly:ev.clientY, t:performance.now(), vx:0, vy:0, pid:ev.pointerId, on:false, over:null};
      try { card.setPointerCapture(ev.pointerId); } catch (x) {}
    });
    card.addEventListener('pointermove', ev => {
      if (!dg || ev.pointerId !== dg.pid) return;
      const now = performance.now(), dt = Math.max(8, now - dg.t);
      dg.vx = dg.vx * .4 + (ev.clientX - dg.lx) / dt * .6; dg.vy = dg.vy * .4 + (ev.clientY - dg.ly) / dt * .6; dg.lx = ev.clientX; dg.ly = ev.clientY; dg.t = now;
      const dx = ev.clientX - dg.x, dy = ev.clientY - dg.y;
      if (!dg.on) { if (Math.hypot(dx, dy) < 6) return; dg.on = true; card.classList.add('held'); sfx('flap'); }
      card.style.transform = `translate(${dx}px,${dy}px) rotate(${clamp(dx / 18, -14, 14)}deg) scale(.92)`;
      hotAt(ev.clientX, ev.clientY);
    });
    const up = cancel => ev => {
      if (!dg || ev.pointerId !== dg.pid) return; const d = dg; dg = null;
      if (!d.on) return;
      const p = cancel ? null : d.over || (performance.now() - d.t < 90 ? aimed(d) : null);
      d.over?.classList.remove('hot');
      if (p) { p.classList.add('hot'); setTimeout(() => p.classList.remove('hot'), 400); choose(p); } else { home(); sfx('tap'); }
    };
    card.addEventListener('pointerup', up(false)); card.addEventListener('pointercancel', up(true));
  }
  else {
    $('#sPay', sh).addEventListener('click', () => { sfx('tap'); closeSheet().then(() => paydayFlow({amount:amt, bk:b.k})); });
    $('#sLoose', sh).addEventListener('click', async () => {
      if (picked) return; picked = true; sfx('coin'); await flyCard($('#sLoose', sh));
      const t = doIncome('loose', amt, b.desc ? b.desc.slice(0, 40) : 'Bank deposit'); t.bk = b.k; save(); next();
    });
  }
}
const fmtDay = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', {month:'short', day:'numeric'});

/* ---------------- updates (service worker) ---------------- */
let swReg = null, pendingReload = false, reloading = false;
function maybeReload() { if (pendingReload && !sheetOpen && !busy && !reloading) doReload(); }
async function doReload() { reloading = true; await saveNow(); location.reload(); }
async function checkUpdate() {
  if (!swReg) { toast('Updates work once the app is on its website'); return; }
  toast('Checking…');
  try { await swReg.update(); } catch (e) { toast("Couldn't check right now. Try again with internet."); return; }
  await wait(1200);
  if (swReg.installing || swReg.waiting || pendingReload) toast('Updating… ✨'); else toast(`You're on the newest version (${VERSION})`);
}
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; }
    pendingReload = true; maybeReload();
  });
  navigator.serviceWorker.register('sw.js', {updateViaCache:'none'}).then(r => { swReg = r; }).catch(() => {});
}

/* ---------------- look: themes, day and night, simple mode ---------------- */
const THEMES = [['classic', 'Classic green', '#13664a', '#ffcf4a', 'Classic'], ['kraft', 'Kraft paper', '#c49a68', '#fff3dc', 'Kraft'], ['ledger', 'Night ledger', '#1f3157', '#ffcf4a', 'Ledger'], ['mint', 'Fresh mint', '#7fdcbc', '#ffffff', 'Mint']];
const darkMQ = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
const themeName = () => (THEMES.find(t => t[0] === S.settings.theme) || THEMES[0])[1];
function isNight(st = S.settings) { return st.mode === 'night' || (st.mode !== 'day' && !!darkMQ?.matches); }
function applyLook(st = S.settings) {
  const b = document.body, th = THEMES.some(t => t[0] === st.theme) ? st.theme : 'classic', night = isNight(st);
  THEMES.forEach(t => b.classList.toggle('th-' + t[0], t[0] === th));
  b.classList.toggle('night', night); b.classList.toggle('lt', !night && (th === 'kraft' || th === 'mint')); b.classList.toggle('simple', !!st.simple);
  const m = $('meta[name="theme-color"]'), c = getComputedStyle(b).getPropertyValue('--meta').trim();
  if (m && c) m.setAttribute('content', c);
  const bg = getComputedStyle(b).getPropertyValue('--bg1').trim(); if (bg) document.documentElement.style.background = bg;
  try { localStorage.setItem('envelopes-look', JSON.stringify({theme:th, mode:st.mode, simple:!!st.simple})); } catch (e) {}
}
try { const l = JSON.parse(localStorage.getItem('envelopes-look') || 'null'); if (l) applyLook(Object.assign({}, blank().settings, l)); } catch (e) {}
darkMQ?.addEventListener?.('change', () => { applyLook(); if (shelfOpen) renderShelf(); if (view === 'more') renderMore(); });
function changeLook(fn) {
  const go = () => { fn(); save(); applyLook(); renderShelf(); if (view === 'more') renderMore(); };
  if (!calm() && document.startViewTransition) document.startViewTransition(go); else go();
}
let shelfOpen = false;
function renderShelf() {
  const p = $('#shelfPanel'); if (!p) return;
  const st = S.settings, night = isNight(), t = THEMES.find(x => x[0] === st.theme) || THEMES[0];
  p.innerHTML = `<div class="lookrow">
    <button type="button" class="look mode" data-l="mode"><span class="lk-i"><span class="sun">☀️</span><span class="moon">🌙</span></span><b>${night ? 'Night' : 'Day'}</b><small>${st.mode === 'auto' ? 'Auto' : 'Hold for auto'}</small></button>
    <button type="button" class="look" data-l="theme"><span class="lk-i sw" style="--a:${t[2]};--b:${t[3]}"></span><b>${t[4]}</b><small>${THEMES.map(x => `<i class="${x === t ? 'on' : ''}"></i>`).join('')}</small></button>
    <button type="button" class="look${st.simple ? ' on' : ''}" data-l="simple"><span class="lk-i aa">Aa</span><b>Simple</b><small>${st.simple ? 'On' : 'Off'}</small></button>
    <button type="button" class="look${st.layout === 'box' ? ' on' : ''}" data-l="layout"><span class="lk-i">${st.layout === 'box' ? '🗂️' : '✉️'}</span><b>${st.layout === 'box' ? 'File box' : 'Cards'}</b><small>Layout</small></button>
    <button type="button" class="look${st.sound ? ' on' : ''}" data-l="sound"><span class="lk-i">${st.sound ? '🔊' : '🔈'}</span><b>Sound</b><small>${st.sound ? 'On' : 'Off'}</small></button>
  </div><button type="button" class="shelf-grab" data-l="close" aria-label="Close"><i></i></button>`;
}
function openShelf() {
  if (shelfOpen || locked) return;
  shelfOpen = true; renderShelf(); const sh = $('#shelf'); sh.classList.remove('hidden'); void sh.offsetWidth; sh.classList.add('on'); sh.setAttribute('aria-hidden', 'false'); sfx('flap');
}
function closeShelf() {
  if (!shelfOpen) return; shelfOpen = false; const sh = $('#shelf'); sh.classList.remove('on'); sh.setAttribute('aria-hidden', 'true');
  setTimeout(() => { if (!shelfOpen) sh.classList.add('hidden'); }, calm() ? 0 : 320);
}
(() => {
  const sh = $('#shelf'), tab = $('#shelfTab'); if (!sh || !tab) return;
  tab.addEventListener('click', () => { sfx('tap'); shelfOpen ? closeShelf() : openShelf(); });
  $('#shelfBg').addEventListener('click', closeShelf);
  /* pull the tab (or the greeting) down to open, push the shelf up to close */
  let y0 = null;
  const down = ev => { y0 = ev.touches ? ev.touches[0].clientY : null; };
  const move = ev => { if (y0 == null || !ev.touches) return; const dy = ev.touches[0].clientY - y0; if (!shelfOpen && dy > 36 && window.scrollY <= 2) { y0 = null; openShelf(); } else if (shelfOpen && dy < -36) { y0 = null; closeShelf(); } };
  [tab, $('#hello')].forEach(el => { el.addEventListener('touchstart', down, {passive:true}); el.addEventListener('touchmove', move, {passive:true}); });
  sh.addEventListener('touchstart', down, {passive:true}); sh.addEventListener('touchmove', move, {passive:true});
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeShelf(); });
  let holdT = null, held = false;
  const p = $('#shelfPanel');
  p.addEventListener('pointerdown', ev => {
    if (!ev.target.closest('[data-l="mode"]')) return; held = false;
    holdT = setTimeout(() => { held = true; changeLook(() => { S.settings.mode = 'auto'; }); sfx('unlock'); toast(`Day and night now follow your phone ${isNight() ? '🌙' : '☀️'}`, 2600); }, 650);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(n => p.addEventListener(n, () => clearTimeout(holdT)));
  p.addEventListener('click', ev => {
    const b = ev.target.closest('[data-l]'); if (!b) return;
    const k = b.dataset.l, st = S.settings;
    if (k === 'close') { closeShelf(); return; }
    if (k === 'mode') { if (held) { held = false; return; } const n = !isNight(); changeLook(() => { st.mode = n ? 'night' : 'day'; }); sfx(n ? 'flap' : 'pop'); }
    else if (k === 'theme') { const i = THEMES.findIndex(t => t[0] === st.theme); changeLook(() => { st.theme = THEMES[(i + 1) % THEMES.length][0]; }); sfx('swish'); toast(themeName(), 1400); }
    else if (k === 'simple') { changeLook(() => { st.simple = !st.simple; }); sfx('pop'); }
    else if (k === 'layout') { changeLook(() => { st.layout = st.layout === 'box' ? 'cards' : 'box'; renderGrid(true); }); sfx('swish'); toast(st.layout === 'box' ? '🗂️ File box: tap one to pull it up' : '✉️ Cards', 1800); }
    else if (k === 'sound') { st.sound = !st.sound; save(); renderShelf(); if (view === 'more') renderMore(); if (st.sound) sfx('chaching'); }
    if (!calm()) cls($(`[data-l="${k}"] .lk-i`, p), 'spin', 500);
  });
})();

/* ---------------- start ---------------- */
(async () => {
  const saved = await load();
  S = normalize(saved);
  document.body.classList.toggle('calm', calm());
  applyLook();
  try { navigator.storage?.persist?.(); } catch (e) {}
  const last = localStorage.getItem('envelopes-version');
  if (last && last !== VERSION && S.setupDone) setTimeout(() => toast(`Updated to ${VERSION} ✨`), 900);
  try { localStorage.setItem('envelopes-version', VERSION); } catch (e) {}
  $('#paydayBtn').classList.toggle('gone', false);
  if (!S.setupDone) { renderHeader(); startWelcome(); return; }
  const qs = new URLSearchParams(location.search);
  if (qs.has('quick')) { try { history.replaceState(null, '', location.pathname); } catch (e) {} }
  wantQuick = S.settings.startQuick || qs.has('quick');
  renderAll(true);
  if (S.settings.pin) showLock();
  else { setTimeout(sfAuto, 1500); if (wantQuick) { wantQuick = false; setTimeout(quickPick, 650); } }
})();

// tiny hook for tests
window.__envelopes = {get S() { return S; }, FEATURES, readReceipt, receiptPlan, applyReceipt, receiptSheet, cleanLoop, parseHours, hoursGross, checkHours, usualTakeHome, BACKUP_VERSION, backupData, paydayStatus, paydayStatusFile, CHOICE_DEFAULTS, cleanOpts, pctShare, proposeSplit, rulesNow, goalShare, cleanPayRules, doPayday, doSpend, doMove, doIncome, undoTx, fillToPlan, normalize, VERSION, tidyDesc, findRepeats, applyLook, openShelf, closeShelf, isNight, renderAll};
})();
