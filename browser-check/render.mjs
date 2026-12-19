// Build a portable report with this checkout's scheduler and a closed, fake transport.
// No .env, credentials, database, account identifiers, or external scripts are used.
import { readFileSync } from 'node:fs';
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const scheduler = read('../bump.js').replace(/^export /gm, '');
if (/^import\s|<\/script/i.test(scheduler)) throw new Error('Review the browser bundle before running it');
process.stdout.write(read('./report.html').replace('/* scheduler */', () => scheduler)
  .replace('/* runner */', () => read('./runner.js')));
