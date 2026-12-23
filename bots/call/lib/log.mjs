// The call server's diagnostic log. It never grows without bound: once the file passes `max` bytes the next line starts it
// over, so a long-running server cannot fill the disk with old boots and errors.
import { appendFileSync, statSync, writeFileSync } from 'node:fs';

export function createLogger(file, max = 1e6) {
  return (message) => {
    try {
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > max) writeFileSync(file, '');
      appendFileSync(file, new Date().toISOString() + ' ' + message + '\n');
    } catch { /* logging must never take the server down */ }
  };
}
