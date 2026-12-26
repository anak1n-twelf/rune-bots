// One-time copy of call data (provider keys, call settings, projects, jobs) kept inside the old plugin folder by
// earlier versions. Only fills files that do not exist yet in the data folder, through a temp file and an atomic
// rename, so a failed copy never leaves a truncated destination. Logs the file name and error code only, never file
// contents.
import {
  existsSync as realExists,
  copyFileSync as realCopy,
  renameSync as realRename,
  unlinkSync as realUnlink,
} from 'node:fs';
import path from 'node:path';

export const CALL_DATA_FILES = ['.env', 'callsettings.json', 'projects.json', 'jobs.json'];

export function migrateCallData({ dataDir, legacyDirs = [], log = () => {}, fs = {} } = {}) {
  if (!dataDir) return;
  const existsSync = fs.existsSync || realExists;
  const copyFileSync = fs.copyFileSync || realCopy;
  const renameSync = fs.renameSync || realRename;
  const unlinkSync = fs.unlinkSync || realUnlink;
  for (const name of CALL_DATA_FILES) {
    const dest = path.join(dataDir, name);
    if (existsSync(dest)) continue;
    const old = legacyDirs.find((d) => d && existsSync(path.join(d, name)));
    if (!old) continue;
    const src = path.join(old, name);
    if (path.resolve(src) === path.resolve(dest)) continue;
    const temp = dest + '.' + process.pid + '.migrate.tmp';
    try {
      copyFileSync(src, temp);
      if (existsSync(dest)) {
        try { unlinkSync(temp); } catch {}
        continue;
      }
      renameSync(temp, dest);
    } catch (e) {
      try { unlinkSync(temp); } catch {}
      log('call data: ' + name + ' not migrated (' + ((e && e.code) || 'error') + ')');
    }
  }
}
