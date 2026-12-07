// Persistent user settings with validation. Native APIs injected.

export const DEFAULTS = {
  connections: 8,          // 1-64, matches Downloads.enqueue limits
  adaptive: true,
  downloadRoot: null,      // chosen drive path, e.g. '/data'; null until the user picks one
  rateLimitMBs: 0,         // 0 = unlimited
  autoSyncCatalog: true,
  syncIntervalHours: 6,
};

const RULES = {
  connections: v => Number.isInteger(v) && v >= 1 && v <= 64,
  adaptive: v => typeof v === 'boolean',
  downloadRoot: v => v === null || (typeof v === 'string' && /^\/[A-Za-z0-9_\-./]*$/.test(v) && !v.includes('..')),
  rateLimitMBs: v => Number.isFinite(v) && v >= 0 && v <= 1000,
  autoSyncCatalog: v => typeof v === 'boolean',
  syncIntervalHours: v => Number.isInteger(v) && v >= 1 && v <= 168,
};

export function createSettings({FileSystem, dir}) {
  const path = `${dir}/settings.json`;
  let values = {...DEFAULTS};

  function persist() {
    const tmp = `${path}.tmp`;
    FileSystem.writeFile(tmp, JSON.stringify(values), {sync: true});
    if (FileSystem.exists(path)) FileSystem.remove(path);
    FileSystem.rename(tmp, path);
  }

  function load() {
    FileSystem.mkdir(dir, {recursive: true});
    values = {...DEFAULTS};
    try {
      if (FileSystem.exists(path)) {
        const saved = JSON.parse(FileSystem.readFile(path));
        for (const k of Object.keys(DEFAULTS)) {
          if (saved && k in saved && RULES[k](saved[k])) values[k] = saved[k];
        }
      }
    } catch (e) { /* corrupt file: keep defaults */ }
    return {...values};
  }

  function set(key, value) {
    if (!(key in DEFAULTS)) throw new Error(`unknown setting: ${key}`);
    if (!RULES[key](value)) throw new Error(`invalid value for ${key}`);
    values[key] = value;
    persist();
    return {...values};
  }

  return {load, set, get: () => ({...values})};
}
