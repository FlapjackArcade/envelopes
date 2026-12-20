/* Flapjack Handoff 1, round 2 reader and writer for two kinds only: basket.receipt and homebase.supplies.
   Rules: /mnt/project-files/round2/contracts.md. No storage, network or dependencies. Keep every copy identical.
   Browser: window.FlapjackHandoffLite. Node: module.exports. */
(function (root) {
  'use strict';
  const TOP = ['format', 'formatVersion', 'kind', 'kindVersion', 'source', 'createdAt', 'id', 'data'];
  const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const LIMITS = {'basket.receipt': 4096, 'homebase.supplies': 65536};
  const UNITS = ['lb', 'oz', 'kg', 'g', 'gal', 'dozen', 'qt', 'pt', 'L', 'ml'];
  const MSG = {
    newer: 'This file was made by a newer app. Update this app before opening it.',
    bad: "That isn't a Flapjack file this app can read.",
    big: 'That file is too large for this app.',
    clock: 'Check the time on both devices and make a new file.',
  };
  const fail = m => { throw new Error(m); };
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const int = (x, a, b) => Number.isSafeInteger(x) && x >= a && x <= b;
  const okId = (s, min = 1, max = 128) => typeof s === 'string' && s.length >= min && s.length <= max && /^[A-Za-z0-9_-]+$/.test(s);
  const localDay = (ts, plus = 0) => { const d = new Date(ts); d.setDate(d.getDate() + plus); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
  const okDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T12:00:00')) &&
    localDay(Date.parse(s + 'T12:00:00')) === s;
  function scan(x, depth) {
    if (depth > 40) fail(MSG.bad);
    if (Array.isArray(x)) { x.forEach(v => scan(v, depth + 1)); return; }
    if (x && typeof x === 'object') for (const k of Object.keys(x)) { if (BAD_KEYS.has(k)) fail(MSG.bad); scan(x[k], depth + 1); }
  }
  function validReceipt(d, createdMs, now) {
    if (!isObj(d)) return false;
    if (!okId(d.receiptId, 6, 64) || d.currency !== 'USD' || !int(d.paidCents, 1, 100000000)) return false;
    if (!okDay(d.paidOn) || d.paidOn > localDay(now) || d.paidOn < localDay(createdMs, -31)) return false;
    if (d.planId === null) { if (d.estimateRevision !== null) return false; }
    else if (!okId(d.planId, 6, 64) || !int(d.estimateRevision, 1, Number.MAX_SAFE_INTEGER)) return false;
    if (!int(d.lines, 1, 10000) || !int(d.missing, 0, d.lines) || !int(d.estimatedCents, 0, 100000000000)) return false;
    return true;
  }
  /* supplies: returns {items, skipped}; bad items are skipped, not fatal */
  function cleanSupplies(d) {
    if (!isObj(d) || !okDay(d.asOf) || !Array.isArray(d.items) || d.items.length < 1 || d.items.length > 100) return null;
    const items = [], seen = new Set(); let skipped = 0;
    for (const it of d.items) {
      const ok = isObj(it) && typeof it.key === 'string' && /^[a-z0-9_-]{1,64}$/.test(it.key) && !seen.has(it.key) &&
        typeof it.name === 'string' && it.name.trim().length >= 1 && it.name.length <= 80 && int(it.need, 1, 99);
      if (!ok) { skipped++; continue; }
      seen.add(it.key);
      const amt = typeof it.amount === 'string' && new RegExp(`^\\d+(?:\\.\\d+)?(?:\\/\\d+)? (${UNITS.join('|')})$`).test(it.amount.trim()) ? it.amount.trim() : '';
      items.push({key:it.key, name:it.name.trim().replace(/\s+/g, ' '), need:it.need, amount:amt,
        level:it.level === 'out' ? 'out' : 'low', estCents:int(it.estCents, 0, 10000000) ? it.estCents : 0,
        note:typeof it.note === 'string' ? it.note.trim().slice(0, 60) : ''});
    }
    return items.length ? {asOf:d.asOf, items, skipped} : null;
  }
  /* text or object -> {kind, id, createdAt, source, data}; `want` names the kind the caller asked for */
  function read(input, want, now = Date.now()) {
    let x = input;
    if (typeof input === 'string') {
      const lim = LIMITS[want] || 65536;
      if (input.length > lim) fail(MSG.big);
      try { x = JSON.parse(input.replace(/^\ufeff/, '').trim()); } catch (e) { fail(MSG.bad); }
    }
    if (!isObj(x) || x.format !== 'flapjack-handoff') fail(MSG.bad);
    scan(x, 0);
    if (!Number.isSafeInteger(x.formatVersion) || x.formatVersion < 1) fail(MSG.bad);
    if (x.formatVersion > 1) fail(MSG.newer);
    if (x.kind !== want) fail(want === 'homebase.supplies' ? 'That file is not a Home Base supplies list.' : want === 'basket.receipt' ? 'That file is not a Basket receipt.' : MSG.bad);
    if (!Number.isSafeInteger(x.kindVersion) || x.kindVersion < 1) fail(MSG.bad);
    if (x.kindVersion > 1) fail(MSG.newer);
    if (!isObj(x.source) || typeof x.source.app !== 'string' || !/^[a-z0-9-]{1,40}$/.test(x.source.app) ||
      typeof x.source.version !== 'string' || x.source.version.length < 1 || x.source.version.length > 40) fail(MSG.bad);
    const ms = typeof x.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(x.createdAt) ? Date.parse(x.createdAt) : NaN;
    if (!isFinite(ms)) fail(MSG.bad);
    if (ms > now + 15 * 60000) fail(MSG.clock);
    if (!okId(x.id)) fail(MSG.bad);
    let data;
    if (want === 'basket.receipt') {
      if (!validReceipt(x.data, ms, now) || x.data.receiptId !== x.id) fail('That receipt looks incomplete. Make it again in Basket.');
      data = Object.fromEntries(['receiptId', 'currency', 'paidCents', 'paidOn', 'planId', 'estimateRevision', 'estimatedCents', 'lines', 'missing'].map(k => [k, x.data[k]]));
    } else if (want === 'homebase.supplies') {
      data = cleanSupplies(x.data);
      if (!data) fail('That supplies list is empty or incomplete. Make it again in Home Base.');
    } else fail(MSG.bad);
    return {kind:x.kind, id:x.id, createdAt:x.createdAt, source:{app:x.source.app, version:x.source.version}, data};
  }
  function wrap({kind, app, appVersion, id, data, createdAt = new Date().toISOString()}) {
    const env = {format:'flapjack-handoff', formatVersion:1, kind, kindVersion:1, source:{app, version:String(appVersion)}, createdAt, id, data};
    read(JSON.parse(JSON.stringify(env)), kind, Date.parse(createdAt)); // a writer never makes a file its own reader refuses
    return env;
  }
  const stringify = env => JSON.stringify(Object.fromEntries(TOP.map(k => [k, env[k]])));
  const api = Object.freeze({version:'round2.1', read, wrap, stringify, localDay, UNITS});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlapjackHandoffLite = api;
})(typeof window !== 'undefined' ? window : globalThis);
