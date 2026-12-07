// Glue between native modules and the core. The only file that imports @ps5-react/core.
import {Downloads, FileSystem, Http} from '@ps5-react/core';
import {createCatalog} from './catalog/catalog.js';
import {createSettings} from './settings/settings.js';
import {createStorage} from './storage/storage.js';
import {createDownloadManager} from './downloads/manager.js';
import {DEFAULT_SOURCES, ALLOW_HTTP} from '../config.js';

export function createRuntime() {
  const dir = `${FileSystem.dataDir}/nexus`;
  FileSystem.mkdir(dir, {recursive: true});

  const settings = createSettings({FileSystem, dir});
  settings.load();
  const storage = createStorage({FileSystem});
  const catalog = createCatalog({FileSystem, Http, dir: `${dir}/catalog`, allowHttp: ALLOW_HTTP});
  catalog.init();
  for (const s of DEFAULT_SOURCES) {
    try { catalog.addSource(s); } catch (e) { /* already added or rejected by validation */ }
  }
  const downloads = createDownloadManager({
    FileSystem, Downloads, dir: `${dir}/queue`, getSettings: settings.get, allowHttp: ALLOW_HTTP,
  });
  downloads.init();

  function applyRateLimit() {
    const mb = settings.get().rateLimitMBs;
    // Only a positive limit is set: how to clear a limit is not documented, so "unlimited" applies after an app restart.
    if (mb > 0) {
      try { Downloads.setRateLimit(Math.round(mb * 1024 * 1024)); } catch (e) { /* ignore */ }
    }
  }
  applyRateLimit();

  // Adds a catalog entry to the queue. Throws a readable Error when it cannot be started.
  function enqueueEntry(entry) {
    const s = settings.get();
    if (!s.downloadRoot) throw new Error('Choose a drive in the Storage tab first');
    const w = storage.verifyWritable(s.downloadRoot);
    if (!w.ok) throw new Error(`Cannot write to ${s.downloadRoot}: ${w.error}`);
    const space = storage.hasSpace(s.downloadRoot, entry.size);
    if (!space.ok) throw new Error('Not enough free space on the selected drive');
    return downloads.add(entry, storage.downloadDir(s.downloadRoot));
  }

  return {settings, storage, catalog, downloads, enqueueEntry, applyRateLimit};
}
