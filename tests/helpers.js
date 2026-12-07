// In-memory fakes for the native modules used by the core.
export function makeFS({mounts = [], usage = {}} = {}) {
  const files = new Map();
  const dirs = new Set(['/']);
  return {
    files,
    exists: p => files.has(p) || dirs.has(p),
    readFile: p => { if (!files.has(p)) throw new Error('ENOENT ' + p); return files.get(p); },
    writeFile: (p, d) => { files.set(p, String(d)); },
    remove: p => { if (!files.delete(p)) throw new Error('ENOENT ' + p); },
    rename: (a, b) => { if (!files.has(a)) throw new Error('ENOENT ' + a); files.set(b, files.get(a)); files.delete(a); },
    mkdir: p => { dirs.add(p); },
    mounts: () => mounts,
    diskUsage: p => { if (!usage[p]) throw new Error('no usage'); return usage[p]; },
  };
}

export function makeHttp(routes) {
  return {
    request: async url => {
      const r = routes[url];
      if (!r) throw new Error('network down');
      if (r instanceof Error) throw r;
      return {ok: r.status === undefined || r.status < 400, status: r.status || 200, json: () => { if (typeof r.body === 'string') return JSON.parse(r.body); return r.body; }};
    },
  };
}

// Fake Downloads: each enqueue returns a controllable task.
export function makeDownloads(fs) {
  const log = [];
  const api = {
    log,
    last: null,
    enqueue(opts) {
      let resolve, reject;
      const done = new Promise((res, rej) => { resolve = res; reject = rej; });
      done.catch(() => {});
      const subs = new Set();
      let snap = {state: 'running', received: 0, written: 0, total: opts.expectedBytes || 1000, bytesPerSecond: 0, connections: opts.connections, status: 'downloading'};
      const task = {
        id: 't' + log.length,
        done,
        get snapshot() { return snap; },
        subscribe(fn) { subs.add(fn); fn(snap); return () => subs.delete(fn); },
        cancel() { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); },
        // test controls
        progress(received, bps = 1000) { snap = {...snap, received, written: received, bytesPerSecond: bps}; subs.forEach(f => f(snap)); },
        finish() { fs.files.set(opts.destination, 'x'); resolve(); },
        fail(msg) { reject(new Error(msg)); },
      };
      log.push(opts);
      api.last = task;
      return task;
    },
  };
  return api;
}

export const tick = (n = 5) => new Promise(r => { let i = 0; const f = () => (++i >= n ? r() : setImmediate(f)); setImmediate(f); });
