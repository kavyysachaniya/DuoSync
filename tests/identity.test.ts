import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, PASSWORD, pairedCouple, signUp, startServer } from './helpers.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  srv = await startServer();
});
after(async () => srv.close());

describe('identity & pairing', () => {
  it('male creates, female joins: each sees their own profile first and the partner as the other', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'him@example.com', name: 'Kavy', gender: 'male' },
      { email: 'her@example.com', name: 'Sneha', gender: 'female' }
    );
    const meA = (await a.get('/api/auth/me')).body.me;
    const meB = (await b.get('/api/auth/me')).body.me;
    assert.equal(meA.profile.gender, 'male');
    assert.equal(meA.partner.gender, 'female');
    assert.equal(meA.partner.displayName, 'Sneha');
    assert.equal(meB.profile.gender, 'female');
    assert.equal(meB.partner.gender, 'male');
    assert.equal(meB.partner.displayName, 'Kavy');
    assert.equal(meA.workspace.id, meB.workspace.id);
  });

  it('registration order does not matter: a female creator and a male joiner resolve the same way', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'f.creator@example.com', name: 'Asha', gender: 'female' },
      { email: 'm.joiner@example.com', name: 'Ravi', gender: 'male' }
    );
    const meA = (await a.get('/api/auth/me')).body.me;
    const meB = (await b.get('/api/auth/me')).body.me;
    assert.equal(meA.profile.gender, 'female');
    assert.equal(meA.partner.displayName, 'Ravi');
    assert.equal(meB.profile.gender, 'male');
    assert.equal(meB.partner.displayName, 'Asha');
  });

  it('missing gender is reported, never guessed', async () => {
    const c = await signUp(srv.base, 'nogender@example.com', 'Alex', null);
    const me = (await c.get('/api/auth/me')).body.me;
    assert.equal(me.profile.gender, null);
    assert.equal(me.needsGender, true);
    const create = await c.post('/api/workspace/create');
    assert.equal(create.status, 409);
    assert.equal(create.body.code, 'profile_incomplete');
  });

  it('rejects an invalid gender value', async () => {
    const c = await signUp(srv.base, 'badgender@example.com', 'Sam', null);
    const r = await c.put('/api/workspace/profile', { displayName: 'Sam', gender: 'other' });
    assert.equal(r.status, 400);
  });

  it('cross-account mutations are rejected and personal data stays with its owner', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'own.a@example.com', name: 'Owner A', gender: 'male' },
      { email: 'own.b@example.com', name: 'Owner B', gender: 'female' }
    );
    // Each account logs health data for the same day; the body cannot name another owner.
    await a.put('/api/data/health-log', { date: '2026-05-01', weight: 70, steps: 1000, userId: 'ignored' });
    await b.put('/api/data/health-log', { date: '2026-05-01', weight: 55, steps: 2000 });
    const syncA = (await a.get('/api/sync/all')).body;
    const mineA = syncA.healthLogs.find((l: any) => l.profileSlot === 'self');
    const partnerA = syncA.healthLogs.find((l: any) => l.profileSlot === 'partner');
    assert.equal(mineA.weight, 70);
    assert.equal(partnerA.weight, 55);

    // A's product: B can see it in the partner view but cannot modify, archive, delete, or add units to it.
    const created = await a.post('/api/data/care-products', { segment: 'skincare', name: 'A Serum' });
    const id = created.body.product.id;
    for (const r of [
      await b.put(`/api/data/care-products/${id}`, { name: 'hijacked' }),
      await b.del(`/api/data/care-products/${id}`),
      await b.post(`/api/data/care-products/${id}/archive`),
      await b.post(`/api/data/care-products/${id}/units`, { quantity: 1 }),
      await b.put('/api/data/routine-completion', { productId: id, date: '2026-05-01', completed: true }),
    ]) {
      assert.equal(r.status, 403, JSON.stringify(r.body));
      assert.equal(r.body.code, 'read_only');
    }
    const syncB = (await b.get('/api/sync/all')).body;
    const seen = syncB.careProducts.find((p: any) => p.id === id);
    assert.equal(seen.profileSlot, 'partner');
    assert.equal(seen.name, 'A Serum');
  });

  it('a stranger outside the workspace sees nothing of the couple and cannot touch it', async () => {
    const { a } = await pairedCouple(
      srv.base,
      { email: 'cpl.a@example.com', name: 'CA', gender: 'male' },
      { email: 'cpl.b@example.com', name: 'CB', gender: 'female' }
    );
    const created = await a.post('/api/data/care-products', { segment: 'skincare', name: 'Private' });
    const stranger = await signUp(srv.base, 'stranger@example.com', 'Eve', 'female');
    const attempt = await stranger.put(`/api/data/care-products/${created.body.product.id}`, { name: 'x' });
    assert.equal(attempt.status, 404);
    const sync = (await stranger.get('/api/sync/all')).body;
    assert.equal(sync.careProducts.length, 0);
    assert.equal(sync.healthLogs.length, 0);
  });

  describe('invitations', () => {
    it('rejects invalid, self, reused and over-capacity attempts; code is single-use', async () => {
      const owner = await signUp(srv.base, 'inv.owner@example.com', 'Owner', 'male');
      await owner.post('/api/workspace/create');
      const inv = await owner.post('/api/workspace/invitations');
      assert.match(inv.body.code, /^[2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}$/);

      // self-pairing
      const self = await owner.post('/api/workspace/join', { code: inv.body.code });
      assert.ok([400, 409].includes(self.status));

      // invalid
      const joiner = await signUp(srv.base, 'inv.joiner@example.com', 'Joiner', 'female');
      const bad = await joiner.post('/api/workspace/join', { code: 'AAAAA-AAAAA' });
      assert.equal(bad.status, 404);

      // preview shows the inviter, then explicit acceptance joins
      const preview = await joiner.post('/api/workspace/invitations/preview', { code: inv.body.code });
      assert.equal(preview.status, 200);
      assert.equal(preview.body.inviter.displayName, 'Owner');
      assert.match(preview.body.inviter.email, /•/);
      const ok = await joiner.post('/api/workspace/join', { code: inv.body.code });
      assert.equal(ok.status, 200);

      // reused by someone else
      const third = await signUp(srv.base, 'inv.third@example.com', 'Third', 'female');
      const reuse = await third.post('/api/workspace/join', { code: inv.body.code });
      assert.equal(reuse.status, 404);

      // workspace already has two members: cannot create another invitation
      const full = await owner.post('/api/workspace/invitations');
      assert.equal(full.status, 409);
    });

    it('only the hash is stored, and expired invitations are rejected', async () => {
      const owner = await signUp(srv.base, 'exp.owner@example.com', 'Owner', 'female');
      await owner.post('/api/workspace/create');
      const inv = await owner.post('/api/workspace/invitations');
      const rows = (await srv.pg.query('SELECT code_hash FROM workspace_invitations')).rows as any[];
      assert.ok(rows.every((r) => !String(r.code_hash).includes(inv.body.code.replace('-', ''))));
      await srv.pg.query("UPDATE workspace_invitations SET expires_at = now() - interval '1 minute'");
      const joiner = await signUp(srv.base, 'exp.joiner@example.com', 'Joiner', 'male');
      const r = await joiner.post('/api/workspace/join', { code: inv.body.code });
      assert.equal(r.status, 404);
    });

    it('concurrent joins: exactly one succeeds', async () => {
      const owner = await signUp(srv.base, 'race.owner@example.com', 'Owner', 'male');
      await owner.post('/api/workspace/create');
      const inv = await owner.post('/api/workspace/invitations');
      const j1 = await signUp(srv.base, 'race.j1@example.com', 'J1', 'female');
      const j2 = await signUp(srv.base, 'race.j2@example.com', 'J2', 'female');
      const [r1, r2] = await Promise.all([
        j1.post('/api/workspace/join', { code: inv.body.code }),
        j2.post('/api/workspace/join', { code: inv.body.code }),
      ]);
      const statuses = [r1.status, r2.status];
      assert.equal(statuses.filter((s) => s === 200).length, 1, `expected exactly one success, got ${statuses}`);
      assert.ok(statuses.every((s) => [200, 404, 409].includes(s)));
      const total = (await srv.pg.query(
        `SELECT max(c)::int AS m FROM (SELECT count(*) c FROM workspace_members GROUP BY workspace_id) t`
      )).rows[0] as any;
      assert.ok(total.m <= 2, 'a workspace can never exceed two members');
    });

    it('a solo member keeps their space when joining fails, and swaps it when joining succeeds', async () => {
      await srv.pg.query("DELETE FROM rate_limits WHERE key LIKE 'invite:%'");
      const host = await signUp(srv.base, 'swap.host@example.com', 'Host', 'male');
      await host.post('/api/workspace/create');
      const guest = await signUp(srv.base, 'swap.guest@example.com', 'Guest', 'female');
      await guest.post('/api/workspace/create');
      await guest.post('/api/data/care-products', { segment: 'skincare', name: 'Guest Serum', shared: true });
      const space = async () => (await guest.get('/api/auth/me')).body.me.workspace?.id;
      const solo = await space();
      const own = await guest.post('/api/workspace/invitations');

      for (const [code, status] of [['AAAAA-AAAAA', 404], [own.body.code, 400]] as const) {
        const failed = await guest.post('/api/workspace/join', { code });
        assert.equal(failed.status, status, JSON.stringify(failed.body));
        assert.equal(await space(), solo, 'a failed join leaves the solo space alone');
      }

      const inv = await host.post('/api/workspace/invitations');
      const joined = await guest.post('/api/workspace/join', { code: inv.body.code });
      assert.equal(joined.status, 200, JSON.stringify(joined.body));
      assert.equal(joined.body.me.partner.displayName, 'Host');
      assert.notEqual(joined.body.me.workspace.id, solo);
      assert.equal((await srv.pg.query('SELECT 1 FROM workspaces WHERE id = $1', [solo])).rows.length, 0);
      const products = (await guest.get('/api/sync/all')).body.careProducts;
      assert.deepEqual(products.map((p: any) => p.name), ['Guest Serum']);

      // Already paired: a third person's invitation is still refused and the couple is untouched.
      const other = await signUp(srv.base, 'swap.other@example.com', 'Other', 'male');
      await other.post('/api/workspace/create');
      const third = await other.post('/api/workspace/invitations');
      const refused = await guest.post('/api/workspace/join', { code: third.body.code });
      assert.equal(refused.body.code, 'already_member');
      assert.equal(await space(), joined.body.me.workspace.id);
    });

    it('unlinking keeps both accounts and their personal data', async () => {
      const { a, b } = await pairedCouple(
        srv.base,
        { email: 'unlink.a@example.com', name: 'UA', gender: 'male' },
        { email: 'unlink.b@example.com', name: 'UB', gender: 'female' }
      );
      await a.put('/api/data/health-log', { date: '2026-06-01', weight: 80 });
      await b.put('/api/data/health-log', { date: '2026-06-01', weight: 60 });
      const left = await b.post('/api/workspace/leave', { confirm: true });
      assert.equal(left.status, 200);
      assert.equal(left.body.me.workspace, null);
      const syncA = (await a.get('/api/sync/all')).body;
      assert.equal(syncA.me.partner, null);
      assert.equal(syncA.healthLogs.length, 1);
      const syncB = (await b.get('/api/sync/all')).body;
      assert.equal(syncB.healthLogs.find((l: any) => l.profileSlot === 'self').weight, 60);
      assert.equal(syncB.healthLogs.some((l: any) => l.profileSlot === 'partner'), false);
    });
  });

  it('account deletion needs recent re-authentication and explicit confirmation, and spares the partner', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'del.a@example.com', name: 'DA', gender: 'male' },
      { email: 'del.b@example.com', name: 'DB', gender: 'female' }
    );
    await b.put('/api/data/health-log', { date: '2026-06-02', weight: 61 });
    const noConfirm = await a.del('/api/auth/account', {});
    assert.equal(noConfirm.status, 400);
    // make the session's re-auth stale
    await srv.pg.query("UPDATE sessions SET reauth_at = now() - interval '1 hour'");
    const stale = await a.del('/api/auth/account', { confirm: 'DELETE MY ACCOUNT', confirmName: 'DA' });
    assert.equal(stale.status, 403);
    assert.equal(stale.body.code, 'reauth_required');
    const wrong = await a.post('/api/auth/reauth', { password: 'wrong wrong wrong' });
    assert.equal(wrong.status, 401);
    assert.equal((await a.post('/api/auth/reauth', { password: PASSWORD })).status, 200);
    const wrongName = await a.del('/api/auth/account', { confirm: 'DELETE MY ACCOUNT', confirmName: 'Wrong Name' });
    assert.equal(wrongName.status, 400);
    assert.equal(wrongName.body.code, 'name_mismatch');
    assert.equal((await a.del('/api/auth/account', { confirm: 'DELETE MY ACCOUNT', confirmName: 'DA' })).status, 200);
    const meB = (await b.get('/api/auth/me')).body.me;
    assert.equal(meB.partner, null);
    assert.ok(meB.workspace, 'partner keeps the workspace');
    const syncB = (await b.get('/api/sync/all')).body;
    assert.equal(syncB.healthLogs.find((l: any) => l.profileSlot === 'self').weight, 61);
    assert.equal(new Client(srv.base) instanceof Client, true);
  });
});
