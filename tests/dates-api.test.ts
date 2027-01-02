import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { memoryBucket, pairedCouple, PASSWORD, signUp, startServer } from './helpers.ts';
import { solidPng } from './png.ts';

const { setTestDriveDriver } = await import('../server/googleDrive.js');
const { sendDueUpcomingDateReminders } = await import('../server/dateReminders.js');
const { setTestPushTransport } = await import('../server/pushDelivery.js');
const { setTestEmailTransport } = await import('../server/email.js');
const { buildDateIcsContent, computeRelationshipMilestones, googleMapsSearchUrl } = await import('../shared/dates.js');

describe('Dates section API (v4.0.0)', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;

  // Offline in-memory mock standing in for Google Drive v3 API (isolated per Google account token)
  const accountForToken = (at: string) =>
    at.includes('cleanup') ? 'cleanup' : at.includes('at-new') || at.includes('rt-new') ? 'new' : 'old';
  const driveFolders = new Map<string, { id: string; account: string; name: string; parentId: string | null; trashed: boolean }>();
  const driveFiles = new Map<string, { id: string; account: string; name: string; mimeType: string; parents: string[]; trashed: boolean; body: Buffer }>();
  const driveCalls: string[] = [];

  before(async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
    srv = await startServer();

    setTestDriveDriver({
      async exchangeCode(code) {
        driveCalls.push(`exchange:${code}`);
        if (code.includes('new')) {
          return {
            refreshToken: 'rt-new-secret',
            accessToken: 'at-new',
            email: 'newcouple@gmail.com',
          };
        }
        return {
          refreshToken: `rt-${code}-secret`,
          accessToken: `at-${code}`,
          email: 'couplememories@gmail.com',
        };
      },
      async refreshAccessToken(refreshToken) {
        return { accessToken: `at-from-${refreshToken}`, expiresIn: 3600 };
      },
      async ensureFolder(at, name, parentId) {
        const account = accountForToken(at);
        for (const f of driveFolders.values()) {
          if (!f.trashed && f.account === account && f.name === name && f.parentId === parentId) return f.id;
        }
        const id = `fld-${driveFolders.size + 1}`;
        driveFolders.set(id, { id, account, name, parentId, trashed: false });
        driveCalls.push(`ensureFolder:${name}`);
        return id;
      },
      async renameOrMoveFolder(_at, folderId, opts) {
        const f = driveFolders.get(folderId);
        if (f) {
          if (opts.name) f.name = opts.name;
          if (opts.removeParentId && opts.addParentId) {
            f.parentId = opts.addParentId;
          } else if (opts.addParentId !== undefined) {
            f.parentId = opts.addParentId;
          }
        }
        const file = driveFiles.get(folderId);
        if (file) {
          if (opts.removeParentId) file.parents = file.parents.filter((p) => p !== opts.removeParentId);
          if (opts.addParentId && !file.parents.includes(opts.addParentId)) file.parents.push(opts.addParentId);
        }
        driveCalls.push(`renameFolder:${folderId}:${opts.name ?? ''}`);
      },
      async trashItem(_at, fileOrFolderId) {
        const f = driveFolders.get(fileOrFolderId);
        if (f) f.trashed = true;
        const file = driveFiles.get(fileOrFolderId);
        if (file) file.trashed = true;
        driveCalls.push(`trash:${fileOrFolderId}`);
      },
      async deleteItemPermanently(_at, fileOrFolderId) {
        driveFolders.delete(fileOrFolderId);
        driveFiles.delete(fileOrFolderId);
        driveCalls.push(`deletePermanent:${fileOrFolderId}`);
      },
      async listChildren(at, parentId, opts) {
        const account = accountForToken(at);
        const out: Array<{
          id: string;
          name: string;
          mimeType: string;
          size: number;
          md5Checksum?: string;
          parents: string[];
          trashed: boolean;
        }> = [];
        const folderMime = 'application/vnd.google-apps.folder';
        if (!opts?.mimeType || opts.mimeType === folderMime) {
          for (const f of driveFolders.values()) {
            if (!f.trashed && f.account === account && f.parentId === parentId) {
              out.push({
                id: f.id,
                name: f.name,
                mimeType: folderMime,
                size: 0,
                parents: f.parentId ? [f.parentId] : [],
                trashed: false,
              });
            }
          }
        }
        if (!opts?.mimeType || opts.mimeType !== folderMime) {
          for (const file of driveFiles.values()) {
            const matchParent = parentId ? file.parents.includes(parentId) : file.parents.length === 0;
            if (!file.trashed && file.account === account && matchParent) {
              if (!opts?.mimeType || file.mimeType === opts.mimeType) {
                out.push({
                  id: file.id,
                  name: file.name,
                  mimeType: file.mimeType,
                  size: file.body.length,
                  md5Checksum: crypto.createHash('md5').update(file.body).digest('hex'),
                  parents: file.parents,
                  trashed: false,
                });
              }
            }
          }
        }
        return out;
      },
      async initResumableUpload(_at, opts) {
        return `https://mock-drive.local/upload/${encodeURIComponent(opts.folderId)}/${encodeURIComponent(opts.fileName)}`;
      },
      async initResumableReplace(_at, opts) {
        driveCalls.push(`replace-init:${opts.fileId}`);
        return `https://mock-drive.local/replace/${encodeURIComponent(opts.fileId)}`;
      },
      async uploadBuffer(at, opts) {
        const account = accountForToken(at);
        const id = `drv-${account}-${driveFiles.size + 1}`;
        driveFiles.set(id, {
          id,
          account,
          name: opts.fileName,
          mimeType: opts.mimeType,
          parents: [opts.folderId],
          trashed: false,
          body: Buffer.from(opts.body),
        });
        driveCalls.push(`uploadBuffer:${account}:${opts.fileName}`);
        return { id, size: opts.body.length, mimeType: opts.mimeType };
      },
      async getFileMeta(at, fileId) {
        const account = accountForToken(at);
        const f = driveFiles.get(fileId);
        if (!f || f.account !== account) return null;
        return {
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          size: f.body.length,
          md5Checksum: crypto.createHash('md5').update(f.body).digest('hex'),
          parents: f.parents,
          trashed: f.trashed,
        };
      },
      async streamFileMedia(at, fileId) {
        const account = accountForToken(at);
        const f = driveFiles.get(fileId);
        if (!f || f.account !== account) throw Object.assign(new Error('not found'), { status: 404 });
        return { status: 200, contentType: f.mimeType, contentLength: String(f.body.length), body: f.body };
      },
    });
  });

  after(async () => {
    setTestDriveDriver(null);
    setTestPushTransport(null);
    setTestEmailTransport(null);
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    await srv.close();
  });

  it('connects couple Google Drive cleanly with encrypted refresh token, blocks outsiders, and handles memories & Drive Trash', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'her.dates@example.com', name: 'Sneha', gender: 'female' },
      { email: 'him.dates@example.com', name: 'Kavya', gender: 'male' }
    );
    const outsider = await signUp(srv.base, 'stranger.dates@example.com', 'Stranger', 'male');
    await outsider.post('/api/workspace/create');

    // Connect Google Drive via authenticated /drive/connect + signed state + nonce cookie callback
    const connRes = await a.get('/api/dates/drive/connect');
    assert.equal(connRes.status, 200);
    const authUrl = new URL(connRes.body.authUrl);
    const state = authUrl.searchParams.get('state')!;
    assert.ok(state);
    const nonceCookie = (connRes.cookies || []).find((c) => c.startsWith('duosync_drive_nonce='));
    assert.ok(nonceCookie, 'Expected HttpOnly OAuth nonce cookie to be minted');

    // Missing nonce cookie must be rejected cleanly with 403 (CSRF protection)
    const blockedCbRes = await fetch(`${srv.base}/api/dates/drive/callback?code=sample-auth-code&state=${encodeURIComponent(state)}`, {
      redirect: 'manual',
    });
    assert.equal(blockedCbRes.status, 403);

    const cbRes = await fetch(`${srv.base}/api/dates/drive/callback?code=sample-auth-code&state=${encodeURIComponent(state)}`, {
      redirect: 'manual',
      headers: { Cookie: nonceCookie },
    });
    assert.equal(cbRes.status, 302);
    assert.match(cbRes.headers.get('location') || '', /open=dates&drive=connected/);

    // Verify encrypted_refresh_token in DB is never stored in plain text & bundle hides it
    const dbDrive = await srv.pg.query('SELECT google_email, encrypted_refresh_token, status FROM workspace_google_drive');
    assert.equal(dbDrive.rows.length, 1);
    const driveRow = dbDrive.rows[0] as { google_email: string; encrypted_refresh_token: string; status: string };
    assert.equal(driveRow.google_email, 'couplememories@gmail.com');
    assert.ok(!driveRow.encrypted_refresh_token.includes('sample-auth-code'));
    assert.ok(driveRow.encrypted_refresh_token.startsWith('v1:'));

    // Both partners see connected Drive; outsider sees disconnected
    const bundleB = await b.get('/api/dates/bundle');
    assert.equal(bundleB.status, 200);
    assert.equal(bundleB.body.drive.status, 'connected');
    assert.equal(bundleB.body.drive.googleEmail, 'couplememories@gmail.com');

    // Create memory by Partner A -> readable/editable by Partner B
    const memRes = await a.post('/api/dates/memories', {
      title: 'Marine Drive Sunset',
      memoryDate: '2026-08-14',
      venue: 'Marine Drive',
      moments: 'Best iced latte',
    });
    assert.equal(memRes.status, 201);
    const memoryId = memRes.body.id as string;
    const mem = memRes.body.bundle.memories.find((m: any) => m.id === memoryId);
    assert.ok(mem.driveFolderId);

    // Resumable upload init + complete
    const initRes = await b.post('/api/dates/photos/upload-init', {
      targetType: 'memory',
      targetId: memoryId,
      fileName: 'sunset.png',
      mimeType: 'image/png',
    });
    assert.equal(initRes.status, 200);
    assert.ok(initRes.body.uploadUrl.includes(initRes.body.folderId));

    const pngBuf = solidPng(8, 8, [244, 160, 193]);
    driveFiles.set('drive-file-1', {
      id: 'drive-file-1',
      account: 'old',
      name: 'sunset.png',
      mimeType: 'image/png',
      parents: [initRes.body.folderId],
      trashed: false,
      body: pngBuf,
    });
    // Foreign file ID check
    driveFiles.set('foreign-file', {
      id: 'foreign-file',
      account: 'old',
      name: 'wrong.png',
      mimeType: 'image/png',
      parents: ['some-other-folder'],
      trashed: false,
      body: pngBuf,
    });
    const badComplete = await b.post('/api/dates/photos/upload-complete', {
      targetType: 'memory',
      targetId: memoryId,
      driveFileId: 'foreign-file',
      fileName: 'wrong.png',
      mimeType: 'image/png',
      byteSize: pngBuf.length,
    });
    assert.equal(badComplete.status, 403);

    const completeRes = await b.post('/api/dates/photos/upload-complete', {
      targetType: 'memory',
      targetId: memoryId,
      driveFileId: 'drive-file-1',
      fileName: 'sunset.png',
      mimeType: 'image/png',
      byteSize: pngBuf.length,
      width: 8,
      height: 8,
      thumbnailData: `data:image/png;base64,${pngBuf.toString('base64')}`,
    });
    assert.equal(completeRes.status, 201);
    const updatedMem = completeRes.body.bundle.memories.find((m: any) => m.id === memoryId);
    assert.equal(updatedMem.photos.length, 1);
    const photoId = updatedMem.photos[0].id as string;
    assert.equal(updatedMem.coverPhotoId, photoId);
    assert.ok(updatedMem.photos[0].thumbnailUrl);

    // Outsider cannot read original photo stream; partner can
    const outsiderStream = await outsider.get(`/api/dates/photos/${photoId}/original`);
    assert.equal(outsiderStream.status, 404);
    const rawResp = await fetch(`${srv.base}/api/dates/photos/${photoId}/original`, {
      headers: { Authorization: `Bearer ${a.accessToken}` },
    });
    assert.equal(rawResp.status, 200);
    assert.equal(Buffer.from(await rawResp.arrayBuffer()).length, pngBuf.length);

    // Rename & year change syncs Drive folder
    const patchRes = await a.patch(`/api/dates/memories/${memoryId}`, {
      title: 'Bandra Sunset Walk',
      memoryDate: '2027-01-05',
    });
    assert.equal(patchRes.status, 200);
    assert.ok(driveCalls.some((c) => c.startsWith(`renameFolder:${mem.driveFolderId}:Bandra Sunset Walk`)));

    // Delete memory trashes Drive folder & purges S3 thumbnail
    const thumbCountBefore = memoryBucket.size;
    const delRes = await a.del(`/api/dates/memories/${memoryId}`);
    assert.equal(delRes.status, 200);
    assert.equal(delRes.body.bundle.memories.length, 0);
    assert.equal(driveFolders.get(mem.driveFolderId)?.trashed, true);
    assert.ok(memoryBucket.size < thumbCountBefore);
  });

  it('supports Idea -> Invite -> Counter-proposal -> Accept -> Upcoming -> Completed -> Memory + Reminders', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'her.flow@example.com', name: 'Riya', gender: 'female' },
      { email: 'him.flow@example.com', name: 'Aarav', gender: 'male' }
    );

    const pushes: { userId: string; title: string }[] = [];
    // Register fake push subscription for both users (using allowlisted FCM endpoint format)
    const { default: webpush } = await import('web-push');
    const vapid = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:test@duosync.test';
    setTestPushTransport(async (target, payload) => {
      const p = JSON.parse(payload);
      pushes.push({ userId: target.endpoint, title: p.title });
    });

    const pushKeys = {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    };
    const subA = await a.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/riya-date-test',
      keys: pushKeys,
      device: 'test',
    });
    assert.ok(subA.status === 200 || subA.status === 201);
    const subB = await b.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/aarav-date-test',
      keys: pushKeys,
      device: 'test',
    });
    assert.ok(subB.status === 200 || subB.status === 201);

    // Partner A saves a Date Idea & sends Invite
    const ideaRes = await a.post('/api/dates/ideas', {
      title: 'Rooftop Pottery',
      description: 'Clay + matcha date',
      estimatedBudget: '₹1,800',
      vibeTags: ['Creative', 'Cozy'],
    });
    assert.equal(ideaRes.status, 201);
    const ideaId = ideaRes.body.id as string;

    const reqRes = await a.post(`/api/dates/ideas/${ideaId}/request`, {
      proposedDate: '2026-12-20',
      proposedTime: '17:30',
      message: 'Let us make mugs together ❤️',
    });
    assert.equal(reqRes.status, 201);
    const requestId = reqRes.body.bundle.requests[0].id as string;
    assert.equal(reqRes.body.bundle.ideas[0].status, 'requested');

    // A cannot respond when waiting on B
    const earlyAccept = await a.post(`/api/dates/requests/${requestId}/respond`, { action: 'accept' });
    assert.equal(earlyAccept.status, 409);

    // B counters with another date
    const counterRes = await b.post(`/api/dates/requests/${requestId}/respond`, {
      action: 'counter',
      proposedDate: '2026-12-22',
      proposedTime: '18:00',
      note: 'Free on Tuesday evening!',
    });
    assert.equal(counterRes.status, 200);
    assert.equal(counterRes.body.bundle.requests[0].status, 'countered');

    // Now A accepts -> creates Confirmed Upcoming Date & sets Idea to 'scheduled'
    const acceptRes = await a.post(`/api/dates/requests/${requestId}/respond`, { action: 'accept' });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.bundle.requests[0].status, 'accepted');
    assert.equal(acceptRes.body.bundle.ideas[0].status, 'scheduled');
    assert.equal(acceptRes.body.bundle.upcoming.length, 1);
    const upcoming = acceptRes.body.bundle.upcoming[0];
    assert.equal(upcoming.status, 'confirmed');
    assert.equal(upcoming.plannedDate, '2026-12-22');

    // Open contextual Chat thread about this Date Request
    const chatRes = await a.post(`/api/dates/requests/${requestId}/chat`, {});
    assert.equal(chatRes.status, 200);
    assert.ok(chatRes.body.threadId);
    const chatResAgain = await b.post(`/api/dates/requests/${requestId}/chat`, {});
    assert.equal(chatResAgain.body.threadId, chatRes.body.threadId);

    // Scheduled reminder 2 days before at 21:30 IST (2026-12-20T16:00:00Z)
    const remTwoDays = await sendDueUpcomingDateReminders(new Date('2026-12-20T16:00:00Z'));
    assert.equal(remTwoDays.twoDaysSent, 1);
    // Scheduled reminder 1 day before at 21:30 IST (2026-12-21T16:00:00Z)
    const remFirst = await sendDueUpcomingDateReminders(new Date('2026-12-21T16:00:00Z'));
    assert.equal(remFirst.due, 1);
    assert.equal(remFirst.oneDaySent, 1);
    // Running cron again immediately does not duplicate
    const remSecond = await sendDueUpcomingDateReminders(new Date('2026-12-21T16:15:00Z'));
    assert.equal(remSecond.due, 0);

    // 1-tap Upcoming -> Journal Memory conversion
    const memConv = await b.post(`/api/dates/upcoming/${upcoming.id}/to-memory`, {});
    assert.equal(memConv.status, 201);
    assert.equal(memConv.body.bundle.memories.length, 1);
    assert.equal(memConv.body.bundle.memories[0].title, 'Rooftop Pottery');
    assert.equal(memConv.body.bundle.upcoming[0].status, 'completed');
    assert.ok(memConv.body.bundle.upcoming[0].completedAt);
    assert.equal(memConv.body.bundle.upcoming[0].linkedMemoryId, memConv.body.memoryId);

    // Subsequent edits / chat creation on a completed date must NOT overwrite completedAt
    const firstCompletedAt = memConv.body.bundle.upcoming[0].completedAt as string;
    await new Promise((r) => setTimeout(r, 25));
    const afterChat = await a.post(`/api/dates/chat/upcoming/${upcoming.id}`, {});
    assert.equal(afterChat.status, 200);
    const afterEdit = await b.patch(`/api/dates/upcoming/${upcoming.id}`, { venue: 'Potter Studio Rooftop' });
    assert.equal(afterEdit.status, 200);
    assert.equal(afterEdit.body.bundle.upcoming[0].completedAt, firstCompletedAt);

    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
  });

  it('persists custom coupleName across both partners and preserves customFields on memories, ideas, and upcoming dates', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'her.polish@example.com', name: 'Sneha', gender: 'female' },
      { email: 'him.polish@example.com', name: 'Kavy', gender: 'male' }
    );

    const patchRes = await a.patch('/api/workspace/settings', { coupleName: 'Moon & Sun' });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.me.workspace.coupleName, 'Moon & Sun');

    const bMe = await b.get('/api/auth/me');
    assert.equal(bMe.status, 200);
    assert.equal(bMe.body.me.workspace.coupleName, 'Moon & Sun');

    const memRes = await a.post('/api/dates/memories', {
      title: 'Late Night Walk',
      memoryDate: '2026-12-10',
      customFields: [
        { label: 'Song', value: 'Golden Hour' },
        { label: 'Outfit', value: 'Black hoodie' },
      ],
    });
    assert.equal(memRes.status, 201);
    assert.deepEqual(memRes.body.bundle.memories[0].customFields, [
      { label: 'Song', value: 'Golden Hour' },
      { label: 'Outfit', value: 'Black hoodie' },
    ]);

    const upRes = await b.post('/api/dates/upcoming', {
      title: 'Beach Sunset',
      plannedDate: '2026-12-28',
      customFields: [{ label: 'Playlist', value: 'Acoustic' }],
    });
    assert.equal(upRes.status, 201);
    const upId = upRes.body.bundle.upcoming[0].id as string;
    assert.deepEqual(upRes.body.bundle.upcoming[0].customFields, [{ label: 'Playlist', value: 'Acoustic' }]);

    const convRes = await a.post(`/api/dates/upcoming/${upId}/to-memory`, {});
    assert.equal(convRes.status, 201);
    const converted = convRes.body.bundle.memories.find((m: { id: string }) => m.id === convRes.body.memoryId);
    assert.deepEqual(converted.customFields, [{ label: 'Playlist', value: 'Acoustic' }]);
  });

  it('supports Surprise Mode masking, shared checklist, Fits styling link, context chats, Maps/.ics helpers, and opt-in Date emails', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'her.int@example.com', name: 'Sneha', gender: 'female' },
      { email: 'him.int@example.com', name: 'Kavy', gender: 'male' }
    );
    const aMe = await a.get('/api/auth/me');
    const aId = aMe.body.me.user.id as string;

    const sentEmails: Array<{ to: string; subject: string }> = [];
    setTestEmailTransport(async (msg) => {
      sentEmails.push({ to: msg.to, subject: msg.subject });
      return { delivered: true, provider: 'memory' };
    });

    // Partner opts into Date Email Alerts (off by default)
    const prefDefault = await b.get('/api/push/preferences');
    assert.equal(prefDefault.body.emailReminders.dateEmailsEnabled, false);
    const prefOpt = await b.put('/api/push/preferences', { dateEmailsEnabled: true, timezone: 'Asia/Kolkata' });
    assert.equal(prefOpt.body.emailReminders.dateEmailsEnabled, true);

    // A creates a Surprise Upcoming Date for 2099 with a prep checklist
    const upRes = await a.post('/api/dates/upcoming', {
      title: 'Sabarmati Secret Boat Ride',
      plannedDate: '2099-01-10',
      plannedTime: '19:30',
      venue: 'Sabarmati Riverfront, Ahmedabad',
      description: 'Bring Polaroid camera',
      isSurprise: true,
      checklist: [{ id: 'c1', text: 'Book sunset boat', done: false }],
    });
    assert.equal(upRes.status, 201);
    assert.equal(upRes.body.bundle.upcoming[0].title, 'Sabarmati Secret Boat Ride');
    assert.equal(upRes.body.bundle.upcoming[0].surpriseHiddenForViewer, false);
    const upId = upRes.body.bundle.upcoming[0].id as string;

    // Partner B fetches bundle -> Surprise Date hides title, venue, description, and checklist
    const bBundle = await b.get('/api/dates/bundle');
    assert.equal(bBundle.status, 200);
    const bUp = bBundle.body.upcoming.find((u: { id: string }) => u.id === upId);
    assert.equal(bUp.surpriseHiddenForViewer, true);
    assert.equal(bUp.title, 'Mystery Surprise Date');
    assert.equal(bUp.venue, '');
    assert.deepEqual(bUp.checklist, []);

    // A requests an outfit from B -> sends notification + opt-in email
    const fitReqRes = await a.post(`/api/dates/upcoming/${upId}/request-fit`, {
      note: 'Warm cozy beige tones',
    });
    assert.equal(fitReqRes.status, 200);
    assert.equal(fitReqRes.body.bundle.upcoming[0].fitRequest.note, 'Warm cozy beige tones');
    assert.ok(sentEmails.some((e) => e.to === 'him.int@example.com' && e.subject.includes('Pick a fit')));

    // Partner B creates a wardrobe item for A & sends a partner fit linked straight to upId
    const itemRes = await a.post('/api/data/wardrobe-items', {
      name: 'Cream Linen Kurta',
      category: 'Shirts',
      brand: 'Fabindia',
      color: 'Cream',
      size: 'M',
      season: 'All Season',
      occasion: 'Date Night',
      notes: '',
      shared: false,
    });
    assert.equal(itemRes.status, 201);
    const itemId = itemRes.body.item.id as string;

    const pFitRes = await b.post('/api/notifications/partner-fit-suggestions', {
      name: 'Riverfront Glow Fit',
      occasion: 'Date Night',
      itemIds: [itemId],
      notes: 'Pairs well with jhumkas',
      message: 'Picked this for our surprise evening!',
      dateUpcomingId: upId,
    });
    assert.equal(pFitRes.status, 201);

    // Now A's bundle shows plannedOutfits[aId] populated and fitRequest cleared
    const aAfter = await a.get('/api/dates/bundle');
    const aUp = aAfter.body.upcoming.find((u: { id: string }) => u.id === upId);
    assert.equal(aUp.fitRequest, null);
    assert.equal(aUp.plannedOutfits[aId].outfitName, 'Riverfront Glow Fit');

    // A checks off checklist item and opens contextual Chat thread
    const chkRes = await a.patch(`/api/dates/upcoming/${upId}`, {
      checklist: [{ id: 'c1', text: 'Book sunset boat', done: true }],
    });
    assert.equal(chkRes.body.bundle.upcoming[0].checklist[0].done, true);

    const chatRes = await a.post(`/api/dates/chat/upcoming/${upId}`, {});
    assert.equal(chatRes.status, 200);
    assert.ok(chatRes.body.threadId);
    const chatAgain = await b.post(`/api/dates/chat/upcoming/${upId}`, {});
    assert.equal(chatAgain.body.threadId, chatRes.body.threadId);

    // Shared helpers: Google Maps URL + .ics export
    assert.ok(googleMapsSearchUrl('Sabarmati Riverfront, Ahmedabad').includes('Sabarmati%20Riverfront'));
    const ics = buildDateIcsContent({
      id: upId,
      title: 'Sabarmati Boat',
      plannedDate: '2099-01-10',
      plannedTime: '19:30',
      venue: 'Sabarmati Riverfront, Ahmedabad',
    });
    assert.ok(ics.includes('BEGIN:VCALENDAR'));
    assert.ok(ics.includes('DTSTART:20990110T193000'));
    assert.ok(ics.includes('LOCATION:Sabarmati Riverfront\\, Ahmedabad'));

    setTestEmailTransport(null);
  });

  it('persists workspace anniversaryDate across both partners and computes relationship milestones', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'her.anniv@example.com', name: 'Sneha', gender: 'female' },
      { email: 'him.anniv@example.com', name: 'Kavy', gender: 'male' }
    );

    const setRes = await a.patch('/api/workspace/settings', { anniversaryDate: '2025-08-18' });
    assert.equal(setRes.status, 200);
    assert.equal(setRes.body.me.workspace.anniversaryDate, '2025-08-18');

    const bMe = await b.get('/api/auth/me');
    assert.equal(bMe.status, 200);
    assert.equal(bMe.body.me.workspace.anniversaryDate, '2025-08-18');

    const clrRes = await b.patch('/api/workspace/settings', { anniversaryDate: null });
    assert.equal(clrRes.status, 200);
    assert.equal(clrRes.body.me.workspace.anniversaryDate, null);

    const stats = computeRelationshipMilestones('2025-08-18', '2026-12-18');
    assert.ok(stats);
    assert.equal(stats.years, 1);
    assert.equal(stats.months, 4);
    assert.equal(stats.label, '1y 4m');
    assert.ok(stats.totalDays >= 485);
    assert.equal(stats.nextMilestoneLabel, '500 Days');
  });

  it('preserves venue, description, status, surprise, and customFields on partial PATCH updates across upcoming, memories, and ideas', async () => {
    const { a } = await pairedCouple(
      srv.base,
      { email: 'her.partial@example.com', name: 'Sneha', gender: 'female' },
      { email: 'him.partial@example.com', name: 'Kavy', gender: 'male' }
    );

    const upCreate = await a.post('/api/dates/upcoming', {
      title: 'Sunset Terrace Dinner',
      plannedDate: '2099-02-14',
      plannedTime: '19:30',
      venue: 'Agashiye Terrace',
      description: 'Heritage thali under warm lanterns',
      status: 'confirmed',
      remindDayBefore: false,
      remindSameDay: true,
      isSurprise: true,
      checklist: [{ id: 'c1', text: 'Reserve table', done: false }],
      customFields: [{ label: 'Parking spot', value: 'Valet gate' }],
    });
    assert.equal(upCreate.status, 201);
    const upId = upCreate.body.bundle.upcoming[0].id as string;

    // 1) Toggle checklist item on a confirmed date: MUST stay confirmed and keep venue/description/surprise/customFields
    const chkPatch = await a.patch(`/api/dates/upcoming/${upId}`, {
      checklist: [{ id: 'c1', text: 'Reserve table', done: true }],
    });
    assert.equal(chkPatch.status, 200);
    let up = chkPatch.body.bundle.upcoming[0];
    assert.equal(up.status, 'confirmed');
    assert.equal(up.venue, 'Agashiye Terrace');
    assert.equal(up.description, 'Heritage thali under warm lanterns');
    assert.equal(up.isSurprise, true);
    assert.equal(up.remindDayBefore, false);
    assert.deepEqual(up.customFields, [{ label: 'Parking spot', value: 'Valet gate' }]);
    assert.equal(up.checklist[0].done, true);

    // 2) Switch status confirmed -> planned -> confirmed: MUST preserve venue, description, customFields
    const stPatch = await a.patch(`/api/dates/upcoming/${upId}`, { status: 'planned' });
    assert.equal(stPatch.status, 200);
    up = stPatch.body.bundle.upcoming[0];
    assert.equal(up.status, 'planned');
    assert.equal(up.venue, 'Agashiye Terrace');
    assert.equal(up.description, 'Heritage thali under warm lanterns');
    assert.equal(up.isSurprise, true);
    assert.deepEqual(up.customFields, [{ label: 'Parking spot', value: 'Valet gate' }]);

    // Verify persistence after fresh GET /api/dates/bundle
    const freshBundle = await a.get('/api/dates/bundle');
    assert.equal(freshBundle.status, 200);
    const reloaded = freshBundle.body.upcoming[0];
    assert.equal(reloaded.venue, 'Agashiye Terrace');
    assert.equal(reloaded.description, 'Heritage thali under warm lanterns');
    assert.deepEqual(reloaded.customFields, [{ label: 'Parking spot', value: 'Valet gate' }]);

    // 3) Partial PATCH on memory & idea preserves omitted fields
    const memCreate = await a.post('/api/dates/memories', {
      title: 'Original Title',
      memoryDate: '2026-08-01',
      venue: 'Manek Chowk',
      description: 'Kulfi night',
      moments: 'Laughing in the lane',
    });
    const memId = memCreate.body.id as string;
    const memPatch = await a.patch(`/api/dates/memories/${memId}`, { title: 'Renamed Title' });
    assert.equal(memPatch.status, 200);
    assert.equal(memPatch.body.bundle.memories[0].venue, 'Manek Chowk');
    assert.equal(memPatch.body.bundle.memories[0].description, 'Kulfi night');
    assert.equal(memPatch.body.bundle.memories[0].moments, 'Laughing in the lane');

    const ideaCreate = await a.post('/api/dates/ideas', {
      title: 'Polo Forest',
      description: 'Cabin weekend',
      estimatedBudget: '₹6,000',
      notes: 'Go in winter',
      vibeTags: ['Cozy', 'Road Trip'],
    });
    const ideaId = ideaCreate.body.id as string;
    const ideaPatch = await a.patch(`/api/dates/ideas/${ideaId}`, { title: 'Polo Forest Roadtrip' });
    assert.equal(ideaPatch.status, 200);
    assert.equal(ideaPatch.body.bundle.ideas[0].description, 'Cabin weekend');
    assert.equal(ideaPatch.body.bundle.ideas[0].estimatedBudget, '₹6,000');
    assert.deepEqual(ideaPatch.body.bundle.ideas[0].vibeTags, ['Cozy', 'Road Trip']);
  });

  it('returns all 4 ordered pieces on plannedOutfits including temporary partner-created fits', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'her.pieces@example.com', name: 'Sneha', gender: 'female' },
      { email: 'him.pieces@example.com', name: 'Kavy', gender: 'male' }
    );
    const aMe = await a.get('/api/auth/me');
    const aId = aMe.body.me.user.id as string;

    const itemIds: string[] = [];
    for (const [name, cat] of [
      ['Ivory Kurta', 'Tops'],
      ['Beige Palazzo', 'Bottoms'],
      ['Gold Juttis', 'Footwear'],
      ['Pearl Earrings', 'Accessories'],
    ]) {
      const r = await a.post('/api/data/wardrobe-items', {
        name,
        category: cat,
        brand: '',
        color: 'Ivory',
        size: 'M',
        occasion: 'Date Night',
        season: 'All',
        notes: '',
        shared: false,
      });
      assert.equal(r.status, 201);
      itemIds.push(r.body.item.id as string);
    }

    const upRes = await a.post('/api/dates/upcoming', {
      title: 'Heritage Dinner',
      plannedDate: '2099-03-01',
    });
    const upId = upRes.body.bundle.upcoming[0].id as string;

    // Partner B creates a 4-item temporary fit specifically for A's date
    const tempRes = await b.post('/api/notifications/partner-fit-suggestions', {
      name: 'Heritage Elegance',
      occasion: 'Date Night',
      itemIds,
      dateUpcomingId: upId,
    });
    assert.equal(tempRes.status, 201);

    const bundleRes = await a.get('/api/dates/bundle');
    assert.equal(bundleRes.status, 200);
    const plannedFit = bundleRes.body.upcoming[0].plannedOutfits[aId];
    assert.ok(plannedFit);
    assert.equal(plannedFit.isTemporary, true);
    assert.equal(plannedFit.pieceCount, 4);
    assert.deepEqual(
      plannedFit.pieces.map((p: { name: string }) => p.name),
      ['Ivory Kurta', 'Beige Palazzo', 'Gold Juttis', 'Pearl Earrings']
    );
  });

  it('guards Surprise Mode mutations from partner, enforces safe raster MIMEs, and isolates same-title Drive folders', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'surp.her@example.com', name: 'Sneha', gender: 'female' },
      { email: 'surp.him@example.com', name: 'Kavy', gender: 'male' }
    );

    const connRes = await a.get('/api/dates/drive/connect');
    const state = new URL(connRes.body.authUrl).searchParams.get('state')!;
    const nonceCookie = (connRes.cookies || []).find((c) => c.startsWith('duosync_drive_nonce='));
    await fetch(`${srv.base}/api/dates/drive/callback?code=sample-auth-code&state=${encodeURIComponent(state)}`, {
      redirect: 'manual',
      headers: nonceCookie ? { Cookie: nonceCookie } : undefined,
    });

    // Creator A creates an active surprise upcoming date
    const upRes = await a.post('/api/dates/upcoming', {
      title: 'Secret Sunset Rooftop',
      plannedDate: '2099-04-12',
      isSurprise: true,
      checklist: [{ id: 'c1', text: 'Book corner table', done: false }],
    });
    assert.equal(upRes.status, 201);
    const upId = upRes.body.bundle.upcoming[0].id as string;

    // Non-creator partner B must be blocked from mutating, deleting, reminding, or converting active surprise dates
    const patchB = await b.patch(`/api/dates/upcoming/${upId}`, { venue: 'Leaked!' });
    assert.equal(patchB.status, 403);
    const delB = await b.del(`/api/dates/upcoming/${upId}`);
    assert.equal(delB.status, 403);
    const remB = await b.put(`/api/dates/upcoming/${upId}/checklist/c1/reminder`, {
      remindAt: '2099-04-11T12:00:00.000Z',
      timezone: 'Asia/Kolkata',
      notifyScope: 'self',
    });
    assert.equal(remB.status, 403);
    const convB = await b.post(`/api/dates/upcoming/${upId}/to-memory`, {});
    assert.equal(convB.status, 403);

    // Same-title memories allocate distinct [8hex] Drive folder names
    const m1 = await a.post('/api/dates/memories', { title: 'Coffee Date', memoryDate: '2026-10-05' });
    const m2 = await a.post('/api/dates/memories', { title: 'Coffee Date', memoryDate: '2026-10-12' });
    assert.equal(m1.status, 201);
    assert.equal(m2.status, 201);
    const m1Id = m1.body.id as string;
    const m2Id = m2.body.id as string;

    const svgReject = await a.post('/api/dates/photos/upload-init', {
      targetType: 'memory',
      targetId: m1Id,
      fileName: 'xss.svg',
      mimeType: 'image/svg+xml',
    });
    assert.equal(svgReject.status, 400);

    const okInit1 = await a.post('/api/dates/photos/upload-init', {
      targetType: 'memory',
      targetId: m1Id,
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
    });
    const okInit2 = await a.post('/api/dates/photos/upload-init', {
      targetType: 'memory',
      targetId: m2Id,
      fileName: 'b.jpg',
      mimeType: 'image/jpeg',
    });
    assert.equal(okInit1.status, 200);
    assert.equal(okInit2.status, 200);
    assert.notEqual(okInit1.body.folderId, okInit2.body.folderId);
    assert.ok(driveCalls.includes(`ensureFolder:Coffee Date [${m1Id.slice(0, 8)}]`));
    assert.ok(driveCalls.includes(`ensureFolder:Coffee Date [${m2Id.slice(0, 8)}]`));
  });

  it('supports multiple outfits per partner on memories, keeps coverUrl clean for 2x2 grid, and preserves outfits on conversion', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'memfit.her@example.com', name: 'Sneha', gender: 'female' },
      { email: 'memfit.him@example.com', name: 'Kavy', gender: 'male' }
    );
    const aId = (await a.get('/api/auth/me')).body.me.user.id as string;
    const bId = (await b.get('/api/auth/me')).body.me.user.id as string;

    const itemRes = await a.post('/api/data/wardrobe-items', {
      name: 'Silk Dress',
      category: 'Dresses',
      brand: '',
      color: 'Rose',
      size: 'S',
      occasion: 'Date Night',
      season: 'All',
      notes: '',
      shared: true,
    });
    const pngB64 = (w: number, h: number, rgb: [number, number, number]) =>
      `data:image/png;base64,${solidPng(w, h, rgb).toString('base64')}`;
    const mediaRes = await a.post('/api/media', { kind: 'wardrobe', data: pngB64(12, 16, [210, 120, 140]) });
    assert.equal(mediaRes.status, 201);
    await a.put(`/api/data/wardrobe-items/${itemRes.body.item.id}`, {
      imageMediaIds: [mediaRes.body.media.id],
    });

    const fitA1 = await a.post('/api/data/outfits', {
      name: 'Evening Rose',
      occasion: 'Date Night',
      itemIds: [itemRes.body.item.id],
      shared: true,
    });
    const fitA2 = await a.post('/api/data/outfits', {
      name: 'Afterparty Chic',
      occasion: 'Lounge',
      itemIds: [itemRes.body.item.id],
      shared: true,
    });
    const fitB1 = await b.post('/api/data/outfits', {
      name: 'Black Linen Set',
      occasion: 'Date Night',
      itemIds: [itemRes.body.item.id],
      shared: true,
    });
    assert.equal(fitA1.status, 201);
    assert.equal(fitA2.status, 201);
    assert.equal(fitB1.status, 201);

    // Upcoming date -> memory conversion preserves linked outfit
    const upRes = await a.post('/api/dates/upcoming', { title: 'Rooftop Jazz', plannedDate: '2099-05-01' });
    const upId = upRes.body.bundle.upcoming[0].id as string;
    await a.put(`/api/dates/upcoming/${upId}/outfit`, { outfitId: fitA1.body.outfit.id, forUserId: aId });
    const convRes = await a.post(`/api/dates/upcoming/${upId}/to-memory`, {});
    assert.equal(convRes.status, 201);
    const memId = convRes.body.memoryId as string;

    // coverUrl must stay null when outfit has no explicit cover_media_id (so 2x2 grid renders)
    assert.equal(convRes.body.bundle.memories[0].plannedOutfits[aId].coverUrl, null);
    assert.equal(convRes.body.bundle.memories[0].memoryOutfits[aId].length, 1);

    // Add a second outfit for A and one outfit for B directly on the memory
    const addA2 = await a.patch(`/api/dates/memories/${memId}/outfit`, {
      outfitId: fitA2.body.outfit.id,
      forUserId: aId,
      mode: 'add',
    });
    assert.equal(addA2.status, 200);
    assert.equal(addA2.body.bundle.memories[0].memoryOutfits[aId].length, 2);

    const setB = await a.patch(`/api/dates/memories/${memId}/outfit`, {
      outfitId: fitB1.body.outfit.id,
      forUserId: bId,
      mode: 'replace',
    });
    assert.equal(setB.status, 200);
    assert.equal(setB.body.bundle.memories[0].memoryOutfits[bId].length, 1);

    // Remove only A's first outfit while preserving A's second and B's outfit
    const remOne = await a.patch(`/api/dates/memories/${memId}/outfit`, {
      outfitId: null,
      forUserId: aId,
      mode: 'remove',
      replaceOutfitId: fitA1.body.outfit.id,
    });
    assert.equal(remOne.status, 200);
    assert.equal(remOne.body.bundle.memories[0].memoryOutfits[aId].length, 1);
    assert.equal(remOne.body.bundle.memories[0].memoryOutfits[aId][0].outfitId, fitA2.body.outfit.id);
    assert.equal(remOne.body.bundle.memories[0].memoryOutfits[bId].length, 1);
  });

  it('organizes Skincare & Fits images into Drive folders, deduplicates SHA-256, and migrates across Google accounts safely', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'mig.her@example.com', name: 'Sneha', gender: 'female' },
      { email: 'mig.him@example.com', name: 'Kavy', gender: 'male' }
    );

    // 1. Connect Account A (couplememories@gmail.com)
    const connA = await a.get('/api/dates/drive/connect');
    const stateA = new URL(connA.body.authUrl).searchParams.get('state')!;
    const cookieA = (connA.cookies || []).find((c) => c.startsWith('duosync_drive_nonce='));
    await fetch(`${srv.base}/api/dates/drive/callback?code=sample-auth-code&state=${encodeURIComponent(stateA)}`, {
      redirect: 'manual',
      headers: cookieA ? { Cookie: cookieA } : undefined,
    });

    // 2. Upload Skincare (skincare + haircare) and Fits images (plus a duplicate-bytes upload)
    const pngUrl = (w: number, h: number, rgb: [number, number, number]) =>
      `data:image/png;base64,${solidPng(w, h, rgb).toString('base64')}`;
    const skinMedia = await a.post('/api/media', { kind: 'skincare', data: pngUrl(20, 20, [90, 140, 220]) });
    const hairMedia = await a.post('/api/media', { kind: 'skincare', data: pngUrl(22, 22, [200, 180, 90]) });
    const skinDupMedia = await a.post('/api/media', { kind: 'skincare', data: pngUrl(20, 20, [90, 140, 220]) });
    const fitMedia = await b.post('/api/media', { kind: 'wardrobe', data: pngUrl(24, 24, [40, 40, 45]) });

    await a.post('/api/data/care-products', {
      segment: 'skincare',
      subCategory: 'Cleanser',
      name: 'Gentle Gel',
      brand: 'CeraVe',
      productType: 'Cleanser',
      size: '150ml',
      imageMediaId: skinMedia.body.media.id,
      shared: false,
      notes: '',
      routineTime: 'am',
      scheduleType: 'daily',
      scheduledDays: [],
      units: [],
    });
    await a.post('/api/data/care-products', {
      segment: 'skincare',
      subCategory: 'Cleanser',
      name: 'Duplicate Gel',
      brand: 'CeraVe',
      productType: 'Cleanser',
      size: '150ml',
      imageMediaId: skinDupMedia.body.media.id,
      shared: false,
      notes: '',
      routineTime: 'pm',
      scheduleType: 'daily',
      scheduledDays: [],
      units: [],
    });
    await a.post('/api/data/care-products', {
      segment: 'haircare',
      subCategory: 'Serum',
      name: 'Argan Drops',
      brand: 'Moroccanoil',
      productType: 'Serum',
      size: '50ml',
      imageMediaId: hairMedia.body.media.id,
      shared: false,
      notes: '',
      routineTime: 'am',
      scheduleType: 'daily',
      scheduledDays: [],
      units: [],
    });
    await b.post('/api/data/wardrobe-items', {
      name: 'Midnight Blazer',
      category: 'Jackets',
      brand: 'Zara',
      color: 'Black',
      size: 'L',
      occasion: 'Dinner',
      season: 'Winter',
      notes: '',
      imageMediaId: fitMedia.body.media.id,
      shared: true,
    });

    const syncRes = await a.post('/api/dates/drive/organize-sync', {});
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.body.total, 4);
    assert.ok(syncRes.body.deduplicated >= 1, 'Expected identical SHA-256 bytes to deduplicate within same folder');

    const folderNames = [...driveFolders.values()].filter((f) => f.account === 'old').map((f) => f.name);
    assert.ok(folderNames.includes('Skincare'));
    assert.ok(folderNames.includes('Haircare'));
    assert.ok(folderNames.includes('Fits'));
    assert.ok(folderNames.includes('Clothing & Accessories'));
    assert.ok(folderNames.includes('Sneha'));
    assert.ok(folderNames.includes('Kavy'));

    // Also create a memory with an uploaded Drive photo on Account A
    const memRes = await a.post('/api/dates/memories', { title: 'Sabarmati Evening', memoryDate: '2026-11-18' });
    const memId = memRes.body.id as string;
    const oldMemFolderId = memRes.body.bundle.memories[0].driveFolderId as string;
    const oldPhotoFileId = 'drv-old-memory-photo-1';
    driveFiles.set(oldPhotoFileId, {
      id: oldPhotoFileId,
      account: 'old',
      name: 'sunset.jpg',
      mimeType: 'image/jpeg',
      parents: [oldMemFolderId],
      trashed: false,
      body: solidPng(30, 30, [255, 160, 120]),
    });
    const compRes = await a.post('/api/dates/photos/upload-complete', {
      targetType: 'memory',
      targetId: memId,
      driveFileId: oldPhotoFileId,
      fileName: 'sunset.jpg',
      mimeType: 'image/jpeg',
      byteSize: 120,
      width: 30,
      height: 30,
    });
    assert.equal(compRes.status, 201);

    // 3. Initiate Migration to Account B (newcouple@gmail.com) -> stages pending_migration WITHOUT cutting over yet
    const connMig = await a.get('/api/dates/drive/connect?intent=migrate');
    assert.equal(connMig.status, 200);
    const stateMig = new URL(connMig.body.authUrl).searchParams.get('state')!;
    const cookieMig = (connMig.cookies || []).find((c) => c.startsWith('duosync_drive_nonce='));
    const cbMig = await fetch(
      `${srv.base}/api/dates/drive/callback?code=new-account-code&state=${encodeURIComponent(stateMig)}`,
      { redirect: 'manual', headers: cookieMig ? { Cookie: cookieMig } : undefined }
    );
    assert.equal(cbMig.status, 302);
    assert.match(cbMig.headers.get('location') || '', /drive=migration_ready/);

    const preBundle = await a.get('/api/dates/bundle');
    assert.equal(preBundle.body.drive.googleEmail, 'couplememories@gmail.com');
    assert.equal(preBundle.body.drive.pendingMigration.targetEmail, 'newcouple@gmail.com');
    assert.equal(preBundle.body.drive.pendingMigration.status, 'authorized');

    // Test cancel safety: cancelling leaves Account A active and untouched
    const cancelRes = await a.post('/api/dates/drive/migrate/cancel', {});
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.bundle.drive.googleEmail, 'couplememories@gmail.com');
    assert.equal(cancelRes.body.bundle.drive.pendingMigration, null);

    // Re-authorize Account B and run full verified migration
    const connMig2 = await a.get('/api/dates/drive/connect?intent=migrate');
    const stateMig2 = new URL(connMig2.body.authUrl).searchParams.get('state')!;
    const cookieMig2 = (connMig2.cookies || []).find((c) => c.startsWith('duosync_drive_nonce='));
    await fetch(`${srv.base}/api/dates/drive/callback?code=new-account-code&state=${encodeURIComponent(stateMig2)}`, {
      redirect: 'manual',
      headers: cookieMig2 ? { Cookie: cookieMig2 } : undefined,
    });

    const runRes = await a.post('/api/dates/drive/migrate/run', { batchSize: 20 });
    assert.equal(runRes.status, 200);
    assert.equal(runRes.body.completed, true);
    assert.equal(runRes.body.migration.status, 'completed');
    assert.equal(runRes.body.migration.verifiedCount, runRes.body.migration.totalCount);
    assert.ok(runRes.body.migration.totalCount >= 4);

    // Switched over to new account, DB file & folder IDs remapped, old Account A files still intact
    assert.equal(runRes.body.bundle.drive.googleEmail, 'newcouple@gmail.com');
    assert.equal(runRes.body.bundle.drive.pendingMigration.status, 'completed');
    const migratedPhoto = runRes.body.bundle.memories[0].photos[0];
    assert.notEqual(migratedPhoto.driveFileId, oldPhotoFileId);
    assert.equal(driveFiles.get(migratedPhoto.driveFileId)?.account, 'new');
    assert.equal(driveFiles.get(oldPhotoFileId)?.trashed, false);

    // 4. Photo reordering persists sort_order cleanly across memory photos
    const p2Id = 'drv-new-photo-2';
    const p3Id = 'drv-new-photo-3';
    const newMemFolder = runRes.body.bundle.memories[0].driveFolderId as string;
    for (const fid of [p2Id, p3Id]) {
      driveFiles.set(fid, {
        id: fid,
        account: 'new',
        name: `${fid}.jpg`,
        mimeType: 'image/jpeg',
        parents: [newMemFolder],
        trashed: false,
        body: solidPng(20, 30, [180, 200, 210]),
      });
      await a.post('/api/dates/photos/upload-complete', {
        targetType: 'memory',
        targetId: memId,
        driveFileId: fid,
        fileName: `${fid}.jpg`,
        mimeType: 'image/jpeg',
        byteSize: 90,
        width: 20,
        height: 30,
      });
    }
    const beforeReorder = await a.get('/api/dates/bundle');
    const photoIds = beforeReorder.body.memories[0].photos.map((p: { id: string }) => p.id);
    assert.equal(photoIds.length, 3);
    const reversedIds = [...photoIds].reverse();
    const reorderedRes = await a.patch(`/api/dates/memories/${memId}/photos/reorder`, {
      orderedIds: reversedIds,
    });
    assert.equal(reorderedRes.status, 200);
    assert.deepEqual(
      reorderedRes.body.bundle.memories[0].photos.map((p: { id: string }) => p.id),
      reversedIds
    );
  });

  it('cleans up Drive duplicates & orphans across sections, cleans up purged media, and supports permanent delete in Dates', async () => {
    const { a } = await pairedCouple(
      srv.base,
      { email: 'clean.her@example.com', name: 'Sneha', gender: 'female' },
      { email: 'clean.him@example.com', name: 'Kavya', gender: 'male' }
    );

    const connRes = await a.get('/api/dates/drive/connect');
    const authUrl = new URL(connRes.body.authUrl);
    const state = authUrl.searchParams.get('state')!;
    const nonceCookie = (connRes.cookies || []).find((c) => c.startsWith('duosync_drive_nonce='));
    await fetch(`${srv.base}/api/dates/drive/callback?code=cleanup-code&state=${encodeURIComponent(state)}`, {
      redirect: 'manual',
      headers: nonceCookie ? { Cookie: nonceCookie } : undefined,
    });

    // 1. Create a skincare product with image -> sync to Drive -> delete product -> verify purgeMedia trashes Drive file
    const mediaBuf = solidPng(16, 16, [120, 140, 220]);
    const uploadProdImg = await a.post('/api/media', {
      kind: 'skincare',
      data: `data:image/png;base64,${mediaBuf.toString('base64')}`,
    });
    assert.equal(uploadProdImg.status, 201);
    const prodImgId = uploadProdImg.body.media.id as string;

    const prodRes = await a.post('/api/data/care-products', {
      segment: 'skincare',
      subCategory: 'Cleanser',
      name: 'Cleanser Cleanup Test',
      brand: 'DuoLab',
      productType: 'Cleanser',
      size: '150ml',
      imageMediaId: prodImgId,
      shared: false,
      notes: '',
      routineTime: 'am',
      scheduleType: 'daily',
      scheduledDays: [],
      units: [],
    });
    assert.equal(prodRes.status, 201);

    const syncRes = await a.post('/api/dates/drive/organize-sync', {});
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.body.synced, 1);

    const [syncedMo] = (
      await srv.pg.query('SELECT drive_file_id, drive_folder_id FROM media_objects WHERE id = $1', [prodImgId])
    ).rows as Array<{ drive_file_id: string | null; drive_folder_id: string | null }>;
    assert.ok(syncedMo.drive_file_id);
    const prodDriveFileId = syncedMo.drive_file_id!;
    const prodDriveFolderId = syncedMo.drive_folder_id!;

    // Simulate duplicate copies & an app-created orphan + manual non-app file + duplicate sibling folder in Google Drive
    const dupCopyId = 'drv-cleanup-dup-copy';
    const orphanFileId = 'drv-cleanup-orphan-copy';
    const manualFileId = 'drv-cleanup-manual-note';
    const dupFolderId = 'fld-dup-skincare';
    driveFolders.set(dupFolderId, {
      id: dupFolderId,
      account: 'cleanup',
      name: 'Skincare',
      parentId: null,
      trashed: false,
    });
    driveFiles.set(dupCopyId, {
      id: dupCopyId,
      account: 'cleanup',
      name: 'Cleanser-dup.png',
      mimeType: 'image/png',
      parents: [prodDriveFolderId],
      trashed: false,
      body: Buffer.from(mediaBuf),
    });
    driveFiles.set(orphanFileId, {
      id: orphanFileId,
      account: 'cleanup',
      name: 'old-deleted-serum-deadbeef.png',
      mimeType: 'image/png',
      parents: [prodDriveFolderId],
      trashed: false,
      body: solidPng(12, 12, [10, 20, 30]),
    });
    driveFiles.set(manualFileId, {
      id: manualFileId,
      account: 'cleanup',
      name: 'manual-personal-note.png',
      mimeType: 'image/png',
      parents: [prodDriveFolderId],
      trashed: false,
      body: solidPng(15, 15, [200, 120, 60]),
    });

    const cleanupRes = await a.post('/api/dates/drive/cleanup', { permanent: true });
    assert.equal(cleanupRes.status, 200);
    assert.equal(cleanupRes.body.mergedFolders, 1);
    assert.equal(cleanupRes.body.removedDuplicates, 1);
    assert.equal(cleanupRes.body.removedOrphans, 1);
    assert.ok(driveFiles.has(prodDriveFileId), 'live product file should remain intact');
    assert.ok(driveFiles.has(manualFileId), 'non-app manual file should stay untouched');
    assert.ok(!driveFiles.has(dupCopyId), 'duplicate MD5 file should be removed permanently');
    assert.ok(!driveFiles.has(orphanFileId), 'unreferenced app-created orphan file should be removed permanently');
    assert.ok(!driveFolders.has(dupFolderId), 'duplicate folder should be removed permanently');

    // Deleting the skincare product should trigger purgeMedia -> trashes its Drive file too
    const delProdRes = await a.del(`/api/data/care-products/${prodRes.body.product.id}`);
    assert.equal(delProdRes.status, 200);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(driveFiles.get(prodDriveFileId)?.trashed, true);

    // 2. Permanent delete in Dates: Photo, Idea, and Memory
    const memRes = await a.post('/api/dates/memories', {
      title: 'Permanent Delete Check',
      memoryDate: '2026-12-20',
    });
    const memId = memRes.body.id as string;
    const memFolderId = memRes.body.bundle.memories.find((m: { id: string }) => m.id === memId).driveFolderId as string;

    const p1DriveId = 'drv-cleanup-perm-p1';
    const p2DriveId = 'drv-cleanup-perm-p2';
    for (const fid of [p1DriveId, p2DriveId]) {
      driveFiles.set(fid, {
        id: fid,
        account: 'cleanup',
        name: `${fid}.png`,
        mimeType: 'image/png',
        parents: [memFolderId],
        trashed: false,
        body: solidPng(14, 14, [90, 90, 90]),
      });
    }
    const c1 = await a.post('/api/dates/photos/upload-complete', {
      targetType: 'memory',
      targetId: memId,
      driveFileId: p1DriveId,
      fileName: 'p1.png',
      mimeType: 'image/png',
      byteSize: 80,
    });
    const photo1Id = c1.body.uploadedPhotoId as string;
    await a.post('/api/dates/photos/upload-complete', {
      targetType: 'memory',
      targetId: memId,
      driveFileId: p2DriveId,
      fileName: 'p2.png',
      mimeType: 'image/png',
      byteSize: 80,
    });

    // Permanent delete single photo
    const delPhotoPerm = await a.del(`/api/dates/photos/${photo1Id}?permanent=true`);
    assert.equal(delPhotoPerm.status, 200);
    assert.ok(!driveFiles.has(p1DriveId));
    assert.ok(driveCalls.includes(`deletePermanent:${p1DriveId}`));

    // Permanent delete entire memory (folder permanently deleted)
    const delMemPerm = await a.del(`/api/dates/memories/${memId}?permanent=true`);
    assert.equal(delMemPerm.status, 200);
    assert.ok(!driveFolders.has(memFolderId));
    assert.ok(driveCalls.includes(`deletePermanent:${memFolderId}`));

    // Idea permanent delete
    const ideaRes = await a.post('/api/dates/ideas', { title: 'Permanent Idea Test' });
    const ideaId = ideaRes.body.id as string;
    const initIdea = await a.post('/api/dates/photos/upload-init', {
      targetType: 'idea',
      targetId: ideaId,
      fileName: 'idea.png',
      mimeType: 'image/png',
    });
    const ideaFolder = initIdea.body.folderId as string;
    const ideaDriveFile = 'drv-cleanup-idea-perm';
    driveFiles.set(ideaDriveFile, {
      id: ideaDriveFile,
      account: 'cleanup',
      name: 'idea.png',
      mimeType: 'image/png',
      parents: [ideaFolder],
      trashed: false,
      body: solidPng(12, 12, [40, 40, 40]),
    });
    await a.post('/api/dates/photos/upload-complete', {
      targetType: 'idea',
      targetId: ideaId,
      driveFileId: ideaDriveFile,
      fileName: 'idea.png',
      mimeType: 'image/png',
      byteSize: 70,
    });
    const delIdeaPerm = await a.del(`/api/dates/ideas/${ideaId}?permanent=true`);
    assert.equal(delIdeaPerm.status, 200);
    assert.ok(!driveFiles.has(ideaDriveFile));
    assert.ok(driveCalls.includes(`deletePermanent:${ideaDriveFile}`));
  });

  it('dispatches same-day / 2-hour-before date reminders, supports photo captions & attribution, enforces category push prefs, and cleans up on account deletion', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'nu.her@example.com', name: 'Sneha', gender: 'female' },
      { email: 'nu.him@example.com', name: 'Kavya', gender: 'male' }
    );

    const pushes: Array<{ endpoint: string; title: string }> = [];
    const { default: webpush } = await import('web-push');
    const vapid = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:test@duosync.test';
    setTestPushTransport(async (target, payload) => {
      const p = JSON.parse(payload);
      pushes.push({ endpoint: target.endpoint, title: p.title });
    });
    const pushKeys = {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    };
    await a.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/nu-sneha',
      keys: pushKeys,
      device: 'test',
    });
    await b.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/nu-kavya',
      keys: pushKeys,
      device: 'test',
    });

    // 1. Category notification personalization: disable Dates push for B, keep enabled for A
    const prefUpdate = await b.put('/api/push/preferences', {
      datePushAlerts: false,
      fitPushAlerts: false,
      skinPushAlerts: true,
    });
    assert.equal(prefUpdate.status, 200);
    assert.equal(prefUpdate.body.categoryPreferences.datePushAlerts, false);
    assert.equal(prefUpdate.body.categoryPreferences.fitPushAlerts, false);
    assert.equal(prefUpdate.body.categoryPreferences.skinPushAlerts, true);

    // 2. Same-day 2-hour-before reminder (2099-06-15 19:00 IST = 13:30 UTC -> 2h before = 11:30 UTC)
    const upRes = await a.post('/api/dates/upcoming', {
      title: 'Kankaria Lake Walk',
      plannedDate: '2099-06-15',
      plannedTime: '19:00',
      venue: 'Kankaria Lakefront',
      status: 'confirmed',
      remindDayBefore: false,
      remindSameDay: true,
    });
    assert.equal(upRes.status, 201);

    const beforeWindow = await sendDueUpcomingDateReminders(new Date('2099-06-15T10:30:00Z'));
    assert.equal(beforeWindow.sameDaySent, 0);

    pushes.length = 0;
    const atTwoHours = await sendDueUpcomingDateReminders(new Date('2099-06-15T11:35:00Z'));
    assert.equal(atTwoHours.sameDaySent, 1);
    // Only A gets Dates push since B opted out of datePushAlerts
    assert.equal(pushes.filter((p) => p.endpoint.endsWith('nu-sneha')).length, 1);
    assert.equal(pushes.filter((p) => p.endpoint.endsWith('nu-kavya')).length, 0);

    // Re-running doesn't duplicate same-day alert
    const atTwoHoursAgain = await sendDueUpcomingDateReminders(new Date('2099-06-15T12:00:00Z'));
    assert.equal(atTwoHoursAgain.sameDaySent, 0);

    // Re-enable datePushAlerts for B
    await b.put('/api/push/preferences', { datePushAlerts: true });

    // 3. Photo captions & attribution
    const connRes = await a.get('/api/dates/drive/connect');
    const state = new URL(connRes.body.authUrl).searchParams.get('state')!;
    const nonceCookie = (connRes.cookies || []).find((c) => c.startsWith('duosync_drive_nonce='));
    await fetch(`${srv.base}/api/dates/drive/callback?code=nu-code&state=${encodeURIComponent(state)}`, {
      redirect: 'manual',
      headers: nonceCookie ? { Cookie: nonceCookie } : undefined,
    });

    const memRes = await a.post('/api/dates/memories', {
      title: 'Law Garden Kulfi',
      memoryDate: '2026-12-22',
    });
    const memId = memRes.body.id as string;
    const folderId = memRes.body.bundle.memories.find((m: { id: string }) => m.id === memId).driveFolderId as string;
    const capFileId = 'drv-nu-caption-photo';
    driveFiles.set(capFileId, {
      id: capFileId,
      account: 'old',
      name: 'kulfi.png',
      mimeType: 'image/png',
      parents: [folderId],
      trashed: false,
      body: solidPng(10, 10, [255, 220, 190]),
    });
    const comp = await b.post('/api/dates/photos/upload-complete', {
      targetType: 'memory',
      targetId: memId,
      driveFileId: capFileId,
      fileName: 'kulfi.png',
      mimeType: 'image/png',
      byteSize: 90,
      caption: 'First winter kulfi together',
    });
    assert.equal(comp.status, 201);
    const photo = comp.body.bundle.memories.find((m: { id: string }) => m.id === memId).photos[0];
    assert.equal(photo.uploadedByName, 'Kavya');
    assert.equal(photo.caption, 'First winter kulfi together');

    const capPatch = await a.patch(`/api/dates/photos/${photo.id}`, {
      caption: 'Best pistachio kulfi in town',
    });
    assert.equal(capPatch.status, 200);
    assert.equal(
      capPatch.body.bundle.memories.find((m: { id: string }) => m.id === memId).photos[0].caption,
      'Best pistachio kulfi in town'
    );

    // 4. Surviving-partner cleanup on account deletion:
    // Create a surprise date by B + personal skincare image synced to Drive by B, then delete B's account
    const surpByB = await b.post('/api/dates/upcoming', {
      title: 'Secret Proposal Picnic',
      plannedDate: '2099-07-10',
      isSurprise: true,
    });
    assert.equal(surpByB.status, 201);
    const surpId = surpByB.body.bundle.upcoming.find((u: { title: string }) => u.title === 'Secret Proposal Picnic')
      .id as string;

    const bSkinMedia = await b.post('/api/media', {
      kind: 'skincare',
      data: `data:image/png;base64,${solidPng(12, 12, [90, 200, 150]).toString('base64')}`,
    });
    await b.post('/api/data/care-products', {
      segment: 'skincare',
      name: 'B Sunscreen',
      imageMediaId: bSkinMedia.body.media.id,
      shared: false,
    });
    await b.post('/api/dates/drive/organize-sync', {});
    const [bSkinRow] = (
      await srv.pg.query('SELECT drive_file_id FROM media_objects WHERE id = $1', [bSkinMedia.body.media.id])
    ).rows as Array<{ drive_file_id: string | null }>;
    assert.ok(bSkinRow.drive_file_id);

    await b.post('/api/auth/reauth', { password: 'Password123!' });
    const delB = await b.del('/api/auth/account', { confirm: 'DELETE MY ACCOUNT', confirmName: 'Kavya' });
    assert.equal(delB.status, 200);

    // B's orphaned Drive file was trashed, while A's surprise is now unlocked for A
    assert.equal(driveFiles.get(bSkinRow.drive_file_id!)?.trashed, true);
    const aAfterBundle = await a.get('/api/dates/bundle');
    const unlockedSurp = aAfterBundle.body.upcoming.find((u: { id: string }) => u.id === surpId);
    assert.equal(unlockedSurp.isSurprise, false);
    assert.equal(unlockedSurp.surpriseHiddenForViewer, false);
    assert.equal(unlockedSurp.title, 'Secret Proposal Picnic');

    // Now delete A (last workspace member) -> workspace & workspace_google_drive removed cleanly
    const aWsId = (await a.get('/api/auth/me')).body.me.workspace.id as string;
    await a.post('/api/auth/reauth', { password: 'Password123!' });
    const delA = await a.del('/api/auth/account', { confirm: 'DELETE MY ACCOUNT', confirmName: 'Sneha' });
    assert.equal(delA.status, 200);
    const remDrive = await srv.pg.query('SELECT count(*)::int AS c FROM workspace_google_drive WHERE workspace_id = $1', [
      aWsId,
    ]);
    assert.equal((remDrive.rows[0] as { c: number }).c, 0);
  });

  it('supports couple Secret Safe Album: setup, lock/unlock, Drive Safe subfolder move, and Settings reset', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'safe.a@example.com', name: 'Aarav', gender: 'male' },
      { email: 'safe.b@example.com', name: 'Meera', gender: 'female' }
    );

    // Connect shared Drive for couple
    const connRes = await a.get('/api/dates/drive/connect');
    const state = new URL(connRes.body.authUrl).searchParams.get('state')!;
    const nonceCookie = (connRes.cookies || []).find((c) => c.startsWith('duosync_drive_nonce='));
    await fetch(`${srv.base}/api/dates/drive/callback?code=safe-code&state=${encodeURIComponent(state)}`, {
      redirect: 'manual',
      headers: nonceCookie ? { Cookie: nonceCookie } : undefined,
    });

    // Initially unconfigured
    const st0 = await a.get('/api/dates/safe/status');
    assert.equal(st0.status, 200);
    assert.equal(st0.body.configured, false);

    // Create memory & upload two photos
    const memRes = await a.post('/api/dates/memories', {
      title: 'Private Trip',
      memoryDate: '2026-12-28',
    });
    const memId = memRes.body.id as string;
    const folderId = memRes.body.bundle.memories.find((m: { id: string }) => m.id === memId).driveFolderId as string;

    const f1 = 'drv-safe-1';
    const f2 = 'drv-safe-2';
    driveFiles.set(f1, {
      id: f1,
      account: 'old',
      name: 'first.png',
      mimeType: 'image/png',
      parents: [folderId],
      trashed: false,
      body: solidPng(10, 10, [10, 20, 30]),
    });
    driveFiles.set(f2, {
      id: f2,
      account: 'old',
      name: 'second.png',
      mimeType: 'image/png',
      parents: [folderId],
      trashed: false,
      body: solidPng(10, 10, [40, 50, 60]),
    });

    const up1 = await a.post('/api/dates/photos/upload-complete', {
      targetType: 'memory',
      targetId: memId,
      driveFileId: f1,
      fileName: 'first.png',
      mimeType: 'image/png',
      byteSize: 100,
    });
    const up2 = await a.post('/api/dates/photos/upload-complete', {
      targetType: 'memory',
      targetId: memId,
      driveFileId: f2,
      fileName: 'second.png',
      mimeType: 'image/png',
      byteSize: 100,
    });
    const p1Id = up1.body.uploadedPhotoId as string;
    const p2Id = up2.body.uploadedPhotoId as string;

    // Reject non-4-digit or non-numeric passcodes; set 4-digit PIN on first long-press; duplicate setup rejected
    const badShort = await a.post('/api/dates/safe/setup', { password: '123' });
    assert.equal(badShort.status, 400);
    const badAlpha = await a.post('/api/dates/safe/setup', { password: 'ab12' });
    assert.equal(badAlpha.status, 400);

    const setupRes = await a.post('/api/dates/safe/setup', { password: '4829' });
    assert.equal(setupRes.status, 201);
    assert.ok(setupRes.body.safeToken);
    const dupSetup = await b.post('/api/dates/safe/setup', { password: '9012' });
    assert.equal(dupSetup.status, 409);

    // Move photo 1 (cover) into Safe
    const mvIn = await a.post(`/api/dates/photos/${p1Id}/safe`, { inSafe: true });
    assert.equal(mvIn.status, 200);
    const memAfterMove = mvIn.body.bundle.memories.find((m: { id: string }) => m.id === memId);
    // Photo 1 is completely absent from main album bundle & cover promotes to p2Id
    assert.equal(memAfterMove.photos.length, 1);
    assert.equal(memAfterMove.photos[0].id, p2Id);
    assert.equal(memAfterMove.coverPhotoId, p2Id);

    // Verify Google Drive moved f1 into a 'Safe' subfolder inside memory folder
    const safeFolders = [...driveFolders.values()].filter((f) => !f.trashed && f.name === 'Safe' && f.parentId === folderId);
    assert.equal(safeFolders.length, 1);
    assert.deepEqual(driveFiles.get(f1)?.parents, [safeFolders[0].id]);

    // While locked: safe list, moving back out, and original streaming are blocked with 403 safe_locked
    assert.equal((await b.get('/api/dates/safe/photos')).status, 403);
    assert.equal((await b.get(`/api/dates/photos/${p1Id}/original`)).status, 403);
    assert.equal((await b.post(`/api/dates/photos/${p1Id}/safe`, { inSafe: false })).status, 403);

    // Wrong 4-digit passcode rejected with invalid_credentials
    const wrongUnlock = await b.post('/api/dates/safe/unlock', { password: '0000' });
    assert.equal(wrongUnlock.status, 401);
    assert.equal(wrongUnlock.body.code, 'invalid_credentials');

    // Partner unlocks with shared 4-digit passcode and sees photo 1 grouped under its Date Memory + can stream original with Safe token
    const unlock = await b.post('/api/dates/safe/unlock', { password: '4829' });
    assert.equal(unlock.status, 200);
    assert.equal(unlock.body.photos.length, 1);
    assert.equal(unlock.body.photos[0].id, p1Id);
    assert.equal(unlock.body.photos[0].memoryTitle, 'Private Trip');
    assert.equal(unlock.body.memories.length, 1);
    assert.equal(unlock.body.memories[0].id, memId);
    assert.equal(unlock.body.memories[0].photos.length, 1);
    assert.equal(unlock.body.memories[0].photos[0].id, p1Id);
    const safeTok = unlock.body.safeToken as string;

    const origWithTok = await fetch(`${srv.base}/api/dates/photos/${p1Id}/original`, {
      headers: { Authorization: `Bearer ${b.accessToken}`, 'X-Safe-Token': safeTok },
    });
    assert.equal(origWithTok.status, 200);
    assert.equal(origWithTok.headers.get('cache-control'), 'private, no-store');

    // Move photo 1 back to normal Album with Safe token -> restores to Memory folder in Drive & bundle
    const mvOut = await b.call('POST', `/api/dates/photos/${p1Id}/safe`, { inSafe: false }, { headers: { 'X-Safe-Token': safeTok } });
    assert.equal(mvOut.status, 200);
    assert.equal(mvOut.body.bundle.memories.find((m: { id: string }) => m.id === memId).photos.length, 2);
    assert.equal(mvOut.body.safePhotos.length, 0);
    assert.equal(mvOut.body.safeMemories.length, 0);
    assert.deepEqual(driveFiles.get(f1)?.parents, [folderId]);

    // Change shared Safe passcode in Settings using account login password (4-digit number only)
    const badReset = await a.post('/api/dates/safe/change-password', {
      loginPassword: 'not-my-login-password',
      newSafePassword: '9012',
    });
    assert.equal(badReset.status, 401);

    const badResetNonNum = await a.post('/api/dates/safe/change-password', {
      loginPassword: PASSWORD,
      newSafePassword: 'abcd',
    });
    assert.equal(badResetNonNum.status, 400);

    const okReset = await a.post('/api/dates/safe/change-password', {
      loginPassword: PASSWORD,
      newSafePassword: '9012',
    });
    assert.equal(okReset.status, 200);

    assert.equal((await b.post('/api/dates/safe/unlock', { password: '4829' })).status, 401);
    const unlock2 = await b.post('/api/dates/safe/unlock', { password: '9012' });
    assert.equal(unlock2.status, 200);
    const safeTok2 = unlock2.body.safeToken as string;

    // Direct upload straight into Safe goes into Drive Safe/ subfolder & updates safeMemories without leaking to main bundle
    const safeInit = await b.call(
      'POST',
      '/api/dates/photos/upload-init',
      { targetType: 'memory', targetId: memId, fileName: 'secret-direct.png', mimeType: 'image/png', inSafe: true },
      { headers: { 'X-Safe-Token': safeTok2 } }
    );
    assert.equal(safeInit.status, 200);
    const safeFolderId = safeInit.body.folderId as string;
    const fDirect = 'drv-safe-direct';
    driveFiles.set(fDirect, {
      id: fDirect,
      account: 'old',
      name: 'secret-direct.png',
      mimeType: 'image/png',
      parents: [safeFolderId],
      trashed: false,
      body: solidPng(10, 10, [99, 10, 200]),
    });
    const safeComp = await b.call(
      'POST',
      '/api/dates/photos/upload-complete',
      {
        targetType: 'memory',
        targetId: memId,
        driveFileId: fDirect,
        fileName: 'secret-direct.png',
        mimeType: 'image/png',
        byteSize: 100,
        inSafe: true,
      },
      { headers: { 'X-Safe-Token': safeTok2 } }
    );
    assert.equal(safeComp.status, 201);
    const safeDirectId = safeComp.body.uploadedPhotoId as string;
    assert.equal(safeComp.body.bundle.memories.find((m: { id: string }) => m.id === memId).photos.length, 2);
    assert.equal(safeComp.body.safeMemories[0].photos.some((p: { id: string }) => p.id === safeDirectId), true);

    // Edit Safe photo caption & Safe cover & Memory title cleanly with X-Safe-Token
    const capRes = await b.call(
      'PATCH',
      `/api/dates/photos/${safeDirectId}`,
      { caption: 'Just between us' },
      { headers: { 'X-Safe-Token': safeTok2 } }
    );
    assert.equal(capRes.status, 200);
    assert.equal(capRes.body.safeMemories[0].photos[0].caption, 'Just between us');

    const covRes = await b.call(
      'PATCH',
      `/api/dates/memories/${memId}/cover`,
      { photoId: safeDirectId },
      { headers: { 'X-Safe-Token': safeTok2 } }
    );
    assert.equal(covRes.status, 200);
    assert.equal(covRes.body.safeMemories[0].coverPhotoId, safeDirectId);
    // Public coverPhotoId remains public photo p1Id
    assert.notEqual(covRes.body.bundle.memories.find((m: { id: string }) => m.id === memId).coverPhotoId, safeDirectId);

    // Deleting a memory from inside Safe (?inSafe=true) removes only Safe photos & Safe folder when public photos still exist
    const delSafeOnly = await b.call(
      'DELETE',
      `/api/dates/memories/${memId}?inSafe=true`,
      undefined,
      { headers: { 'X-Safe-Token': safeTok2 } }
    );
    assert.equal(delSafeOnly.status, 200);
    assert.equal(delSafeOnly.body.safeMemories.length, 0);
    assert.equal(delSafeOnly.body.bundle.memories.find((m: { id: string }) => m.id === memId).photos.length, 2);
    assert.equal(driveFolders.get(safeFolderId)?.trashed, true);
    assert.equal(driveFolders.get(folderId)?.trashed, false);

    // Zero-photo Private Safe Note: requires X-Safe-Token, stays hidden from main bundle, supports PATCH & DELETE in Safe
    const noteWithoutTok = await a.post('/api/dates/memories', {
      title: 'Private Letter',
      memoryDate: '2026-12-25',
      description: 'Never meant for public feed',
      isSafe: true,
    });
    assert.equal(noteWithoutTok.status, 403);

    const noteRes = await b.call(
      'POST',
      '/api/dates/memories',
      {
        title: 'Private Letter',
        memoryDate: '2026-12-25',
        description: 'Only in Safe',
        isSafe: true,
      },
      { headers: { 'X-Safe-Token': safeTok2 } }
    );
    assert.equal(noteRes.status, 201);
    const noteId = noteRes.body.id as string;
    assert.equal(noteRes.body.bundle.memories.some((m: { id: string }) => m.id === noteId), false);
    assert.equal(noteRes.body.safeMemories.some((m: { id: string; isSafe?: boolean }) => m.id === noteId && m.isSafe === true), true);

    assert.equal((await b.patch(`/api/dates/memories/${noteId}`, { title: 'Tamper' })).status, 403);
    assert.equal((await b.del(`/api/dates/memories/${noteId}`)).status, 403);

    const noteDel = await b.call(
      'DELETE',
      `/api/dates/memories/${noteId}?inSafe=true`,
      undefined,
      { headers: { 'X-Safe-Token': safeTok2 } }
    );
    assert.equal(noteDel.status, 200);
    assert.equal(noteDel.body.safeMemories.some((m: { id: string }) => m.id === noteId), false);
  });
});
