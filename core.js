/* Flapjack Core 0.1.0 • self-contained USD estimate contract. Keep both copies identical.
   No storage, network, account or financial writes. Dates are local calendar days. */
(function (root) {
  'use strict';
  const MAX = 1_000_000_000_000;
  const FIELDS = ['kind','version','planId','revision','createdAt','through','currency','amountCents','missing','lines'];
  const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{5,63}$/.test(id) &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, id);
  const int = (x, min = 0, max = MAX) => Number.isSafeInteger(x) && x >= min && x <= max;
  const check = (ok, error) => { if (!ok) throw new Error(error); };
  const date = (ts, plus = 0) => {
    const d = new Date(ts);
    d.setDate(d.getDate() + plus);
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  };
  const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    date(Date.parse(s + 'T12:00:00')) === s;
  const expired = (x, now) => x.through < date(now) || x.createdAt > now + 300000;
  function parseEstimate(input, now = Date.now()) {
    let x = input;
    if (typeof input === 'string') {
      check(input.length <= 2048, 'That file is too large. Use the small Basket budget estimate.');
      try { x = JSON.parse(input.trim()); }
      catch (_) { throw new Error('Copy a budget estimate from Basket, then paste it here.'); }
    }
    check(x && typeof x === 'object' && !Array.isArray(x) && x.kind === 'flapjack.basket' &&
      x.version === 1 && x.currency === 'USD' && FIELDS.every(k=>Object.prototype.hasOwnProperty.call(x,k)) &&
      Object.keys(x).length === FIELDS.length, 'Choose a Core 0.1 Basket estimate in USD.');
    check(validId(x.planId) && int(x.revision,1,Number.MAX_SAFE_INTEGER), 'Invalid trip or revision. Copy a new estimate.');
    check(int(x.createdAt,1,8.64e15) && x.createdAt <= now + 300000, 'Check the time on both devices and copy a new estimate.');
    check(validDate(x.through) && x.through >= date(x.createdAt) && x.through <= date(x.createdAt,31),
      'Invalid trip date. Choose a date within 31 days in Basket.');
    check(int(x.amountCents) && int(x.lines,1,10000) && int(x.missing,0,x.lines) &&
      (x.lines === x.missing ? x.amountCents === 0 : x.amountCents >= x.lines-x.missing),
      'Those prices or quantities look incomplete. Refresh the estimate in Basket.');
    return Object.fromEntries(FIELDS.map(k=>[k,x[k]]));
  }
  function makeEstimate({planId,revision,through,items}, now = Date.now()) {
    check(Array.isArray(items) && items.length && items.length <= 10000,'Select between 1 and 10,000 open items.');
    let amountCents=0, missing=0;
    for (const row of items) {
      check(row && int(row.qty,1,99) && int(row.est), 'Review the quantities and estimated prices in Basket.');
      if (!row.est) missing++;
      amountCents += row.est * row.qty;
      check(int(amountCents), 'The total is too large for a budget estimate.');
    }
    return parseEstimate({kind:'flapjack.basket',version:1,planId,revision,createdAt:now,
      through,currency:'USD',amountCents,missing,lines:items.length},now);
  }
  function normalizeState(value, now = Date.now()) {
    const seen={};
    if (value && value.seen && typeof value.seen==='object' && !Array.isArray(value.seen)) {
      for (const [id,rev] of Object.entries(value.seen)) {
        if (validId(id) && int(rev,1,Number.MAX_SAFE_INTEGER)) seen[id]=rev;
      }
    }
    let active=null;
    if (value && value.active) {
      try {
        const x=parseEstimate(value.active,now);
        if ((seen[x.planId]||0)<=x.revision) {
          active=x;
          seen[x.planId]=x.revision;
        }
      } catch (_) { /* Corrupt imports must not stop the budget from opening. */ }
    }
    return {active,seen};
  }
  function receive(state, input, now = Date.now()) {
    const x=parseEstimate(input,now);
    const {active,seen}=normalizeState(state,now);
    check(!expired(x,now), 'This trip has expired. Create a fresh estimate in Basket.');
    const last=seen[x.planId]||0;
    if (active && x.planId===active.planId && x.revision===active.revision) {
      check(FIELDS.every(k=>x[k]===active[k]),'This revision has conflicting totals. Copy a fresh estimate.');
      return state;
    }
    check(x.revision>last, 'This estimate was already replaced or closed. Copy a newer one.');
    check(!active || x.createdAt>=active.createdAt, 'An older estimate cannot replace the current one.');
    seen[x.planId]=x.revision;
    return {active:x,seen};
  }
  function close(state) {
    return {active:null,seen:normalizeState(state).seen};
  }
  function review({estimate,loose,reserved,cushion,price,confirmed}, now = Date.now()) {
    check(int(loose,-MAX) && int(reserved) && int(cushion) && int(price), 'Check the amounts and enter dollars and cents only.');
    if (!estimate) return {extra:null,flexible:null,after:null,fits:false,reason:'no-plan'};
    const x=parseEstimate(estimate,now);
    const extra=Math.max(0,x.amountCents-reserved);
    const flexible=loose-cushion-extra;
    const after=flexible-price;
    const reason=expired(x,now)?'expired':x.missing?'missing':confirmed!==true?'unconfirmed':after<0?'short':'fits';
    return {extra,flexible,after,fits:reason==='fits',reason};
  }
  const api=Object.freeze({version:'0.1.0',makeEstimate,parseEstimate,normalizeState,receive,close,review});
  if (typeof module==='object' && module.exports) module.exports=api;
  else root.FlapjackCore=api;
})(typeof window!=='undefined'?window:globalThis);
