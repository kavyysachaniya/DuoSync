import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { startServer } from './helpers.ts';
import { nextVersion } from '../shared/version.ts';

const readJson = (file: string) => JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', file), 'utf8'));

describe('release version', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  before(async () => {
    srv = await startServer();
  });
  after(async () => srv.close());

  it('steps through patches, then minors', () => {
    assert.equal(nextVersion('3.1.0'), '3.1.1');
    assert.equal(nextVersion('3.1.1'), '3.1.2');
    assert.equal(nextVersion('3.1.9'), '3.2.0');
    let v = '3.1.0';
    let releases = 0;
    while (v !== '3.9.9') {
      v = nextVersion(v);
      releases++;
    }
    assert.equal(releases, 89);
  });

  it('transitions into 4.0.0 and 5.0.0 and rejects anything outside 3.x–5.x series', () => {
    assert.equal(nextVersion('3.9.9'), '4.0.0');
    assert.equal(nextVersion('4.0.0'), '4.0.1');
    assert.equal(nextVersion('4.0.9'), '4.1.0');
    assert.equal(nextVersion('4.9.9'), '5.0.0');
    assert.equal(nextVersion('5.0.0'), '5.0.1');
    for (const bad of ['6.0.0', '3.10.0', '4.10.0', '5.10.0', '3.1', 'v5.0.0', '2.9.9']) {
      assert.throws(() => nextVersion(bad), `${bad} should be rejected`);
    }
  });

  it('is the same in package.json, the lock file and the API', async () => {
    const version = readJson('package.json').version;
    const lock = readJson('package-lock.json');
    assert.equal(lock.version, version);
    assert.equal(lock.packages[''].version, version);
    const res = await (await fetch(`${srv.base}/api`)).json();
    assert.equal(res.version, version);
  });
});
