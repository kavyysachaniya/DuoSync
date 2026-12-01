/**
 * Moves the app to its next release number. Run once per real release, never as part of a build.
 *   npm run release              next version
 *   npm run release -- --dry-run show it without writing
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { nextVersion } from '../shared/version.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const write = (file: string, data: unknown) => fs.writeFileSync(path.join(root, file), `${JSON.stringify(data, null, 2)}\n`);

const pkg = read('package.json');
const next = nextVersion(pkg.version);
console.log(`${pkg.version} -> ${next}`);

if (!process.argv.includes('--dry-run')) {
  // package.json is the source; the lock file repeats it in two places.
  const lock = read('package-lock.json');
  pkg.version = next;
  lock.version = next;
  lock.packages[''].version = next;
  write('package.json', pkg);
  write('package-lock.json', lock);
  console.log('Updated package.json and package-lock.json. Commit them with the release.');
}
