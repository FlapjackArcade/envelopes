const fs = require('fs'); const src = fs.readFileSync(process.argv[2], 'utf8');
const L = {}; const stores = {};
const mkCache = n => (stores[n] = stores[n] || new Map(), {put: async (k, v) => stores[n].set(String(k), v), match: async k => stores[n].get(typeof k === 'string' ? k : k.key)});
const self = {location: new URL('https://flapjackarcade.github.io/envelopes/sw.js'), addEventListener: (t, f) => L[t] = f, skipWaiting: async () => { self.skipped = true; }, clients: {claim: async () => { self.claimed = true; }}};
const caches = {open: async n => mkCache(n), keys: async () => Object.keys(stores), delete: async n => delete stores[n]};
const fetched = [];
const fetch = async r => { fetched.push(r.url || r); return {ok: true, url: r.url}; };
class Request { constructor(u, o) { this.url = u; this.o = o; this.key = u; } }
stores['envelopes-0.9'] = new Map(); stores['other-site'] = new Map();
new Function('self', 'caches', 'fetch', 'Request', 'URL', src)(self, caches, fetch, Request, URL);
(async () => {
  let p; L.install({waitUntil: x => p = x}); await p;
  console.log('cached', stores['envelopes-' + (process.env.VER || '1.9.0')].size, 'skipWaiting', !!self.skipped);
  L.activate({waitUntil: x => p = x}); await p;
  console.log('caches now', Object.keys(stores), 'claimed', !!self.claimed);
  let r; L.fetch({request: {method: 'GET', url: 'https://flapjackarcade.github.io/envelopes/', mode: 'navigate'}, respondWith: x => r = x}); console.log('navigate served', !!(await r));
  r = null; L.fetch({request: {method: 'GET', url: 'https://flapjackarcade.github.io/other/x.js', mode: 'no-cors'}, respondWith: x => r = x}); console.log('other path ignored', r === null);
})();
