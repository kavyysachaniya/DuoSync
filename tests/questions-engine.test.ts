import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { memoryBucket, pairedCouple, startServer } from './helpers.ts';
import { solidPng } from './png.ts';

const { setTestDriveDriver } = await import('../server/googleDrive.js');
const { istYmd, addIstDays } = await import('../shared/questions.js');

describe('Questions & Connection v5.0.0 Engine', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  const driveFolders = new Map<string, { id: string; name: string; parentId: string | null; trashed: boolean }>();
  const driveFiles = new Map<string, { id: string; name: string; mimeType: string; parents: string[]; trashed: boolean; body: Buffer }>();

  before(async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
    srv = await startServer();

    setTestDriveDriver({
      async exchangeCode(code) {
        return { refreshToken: `rt-${code}`, accessToken: `at-${code}`, email: 'couple@gmail.com' };
      },
      async refreshAccessToken(rt) {
        return { accessToken: `at-${rt}`, expiresIn: 3600 };
      },
      async ensureFolder(_at, name, parentId) {
        for (const f of driveFolders.values()) {
          if (!f.trashed && f.name === name && f.parentId === parentId) return f.id;
        }
        const id = `qfld-${driveFolders.size + 1}`;
        driveFolders.set(id, { id, name, parentId, trashed: false });
        return id;
      },
      async renameOrMoveFolder() {},
      async trashItem(_at, id) {
        const f = driveFolders.get(id);
        if (f) f.trashed = true;
        const file = driveFiles.get(id);
        if (file) file.trashed = true;
      },
      async initResumableUpload(_at, opts) {
        return `https://mock-drive.local/q/${encodeURIComponent(opts.folderId)}/${encodeURIComponent(opts.fileName)}`;
      },
      async initResumableReplace(_at, opts) {
        return `https://mock-drive.local/q-replace/${encodeURIComponent(opts.fileId)}`;
      },
      async uploadBuffer(_at, opts) {
        const id = `qdrv-${driveFiles.size + 1}`;
        driveFiles.set(id, {
          id,
          name: opts.fileName,
          mimeType: opts.mimeType,
          parents: [opts.folderId],
          trashed: false,
          body: Buffer.from(opts.body),
        });
        return { id, size: opts.body.length, mimeType: opts.mimeType };
      },
      async getFileMeta(_at, fileId) {
        const f = driveFiles.get(fileId);
        if (!f) return null;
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
      async streamFileMedia(_at, fileId) {
        const f = driveFiles.get(fileId);
        if (!f) throw Object.assign(new Error('not found'), { status: 404 });
        return { status: 200, contentType: f.mimeType, contentLength: String(f.body.length), body: f.body };
      },
    });
  });

  after(async () => {
    setTestDriveDriver(null);
    await srv.close();
  });

  it('serves all 7 collections, 64 subcategories, 450+ unique questions, and 4 immediate Intimacy levels', async () => {
    const { a } = await pairedCouple(
      srv.base,
      { email: 'qbank-a@example.com', name: 'Kavy', gender: 'male' },
      { email: 'qbank-b@example.com', name: 'Sneha', gender: 'female' }
    );

    const cols = await a.get('/api/questions/collections');
    assert.equal(cols.status, 200);
    assert.equal(cols.body.collections.length, 7);
    assert.equal(cols.body.intimacyLevels.length, 4);

    const total = cols.body.collections.reduce((acc: number, c: any) => acc + c.totalQuestions, 0);
    assert.ok(total >= 450, `Expected >=450 seeded questions, got ${total}`);

    for (const lvl of ['soft', 'romantic', 'spicy', 'deep_intimacy']) {
      const ex = await a.get(`/api/questions/explore?collection=intimacy-desire&intimacyLevel=${lvl}`);
      assert.equal(ex.status, 200);
      assert.ok(ex.body.questions.length > 0, `Level ${lvl} must be immediately populated`);
    }
  });

  it('provides a multi-question Daily Challenge pool with race-free start and reveals answers asynchronously with edit locks', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'qdaily-a@example.com', name: 'Kavy', gender: 'male' },
      { email: 'qdaily-b@example.com', name: 'Sneha', gender: 'female' }
    );

    // Concurrent Daily Challenge overview loads & race-free challenge start
    const [o1, o2] = await Promise.all([a.get('/api/questions/overview'), b.get('/api/questions/overview')]);
    assert.equal(o1.status, 200);
    assert.equal(o2.status, 200);
    assert.ok(o1.body.overview.challengePool.length >= 15, 'Should return many balanced prompts for Daily Challenge');
    assert.deepEqual(
      o1.body.overview.challengePool.map((q: any) => q.id),
      o2.body.overview.challengePool.map((q: any) => q.id)
    );
    assert.equal(o1.body.overview.dailyQuota.remaining, 3);

    const firstQId = o1.body.overview.challengePool[0].id;
    const [startA, startB] = await Promise.all([
      a.post('/api/questions/challenge/start', { questionId: firstQId }),
      b.post('/api/questions/challenge/start', { questionId: firstQId }),
    ]);
    assert.equal(startA.status, 200);
    assert.equal(startB.status, 200);
    assert.equal(startA.body.session.id, startB.body.session.id);

    // Pick a text question to exercise reveal + edit lock + completion
    const exploreText = await a.get('/api/questions/explore?questionType=text&collection=love-romance');
    const sessionRes = await a.post('/api/questions/explore/start', { questionId: exploreText.body.questions[0].id });
    assert.equal(sessionRes.status, 200);
    const sid = sessionRes.body.session.id;

    // Partner A submits first
    const subA = await a.post(`/api/questions/sessions/${sid}/answer`, { answerText: 'First look at your smile' });
    assert.equal(subA.status, 200);
    assert.equal(subA.body.session.status, 'partial');
    assert.equal(subA.body.session.canEditMine, true);

    // Overview for Partner B shows pending item WITHOUT revealing Partner A's answer text prematurely
    const bOver = await b.get('/api/questions/overview');
    const pendingCard = bOver.body.overview.pendingFromPartner.find((x: any) => x.id === sid);
    assert.ok(pendingCard, 'Pending card should appear for partner B');
    assert.equal(pendingCard.partnerAnswered, true);
    assert.equal(pendingCard.partnerAnswer, null, 'Overview list must not spoil partner answer before opening');

    // Partner A edits before Partner B answers
    const editA = await a.patch(`/api/questions/sessions/${sid}/answer`, { answerText: 'Edited: First rainy walk together' });
    assert.equal(editA.status, 200);
    assert.equal(editA.body.session.myAnswer.answerText, 'Edited: First rainy walk together');

    // Partner B opens question card -> Partner A's edited answer IS revealed before Partner B submits!
    const bOpen = await b.get(`/api/questions/sessions/${sid}`);
    assert.equal(bOpen.status, 200);
    assert.equal(bOpen.body.session.partnerAnswer.answerText, 'Edited: First rainy walk together');

    // Partner B answers -> completes session & creates 1 Chat thread
    const subB = await b.post(`/api/questions/sessions/${sid}/answer`, { answerText: 'Holding my umbrella crookedly ❤️' });
    assert.equal(subB.status, 200);
    assert.equal(subB.body.session.status, 'completed');
    assert.equal(subB.body.session.canEditMine, false);
    assert.ok(subB.body.session.chatThreadId, 'Should create a Chat thread on completion');

    // Completed answers are immutable
    const lockedEdit = await a.patch(`/api/questions/sessions/${sid}/answer`, { answerText: 'Attempt edit after lock' });
    assert.equal(lockedEdit.status, 409);

    // Paginated History search matches completed prompt & answers
    const hist = await a.get('/api/questions/history?search=crookedly');
    assert.equal(hist.status, 200);
    assert.equal(hist.body.total, 1);
    assert.equal(hist.body.sessions[0].id, sid);
  });

  it('enforces 3/day Daily Challenge quota independently across many questions while keeping Explore and carryovers quota-free', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'quota-a@example.com', name: 'Aarav', gender: 'male' },
      { email: 'quota-b@example.com', name: 'Mira', gender: 'female' }
    );

    const overA = await a.get('/api/questions/overview');
    const pool = overA.body.overview.challengePool;
    assert.ok(pool.length >= 15);

    const meA = await a.get('/api/auth/me');
    const partnerAUserId = meA.body.me.user.id as string;

    const fakeId = 'qdrv-seed-photo';
    driveFiles.set(fakeId, {
      id: fakeId,
      name: 'daily.png',
      mimeType: 'image/png',
      parents: [],
      trashed: false,
      body: solidPng(1, 1, [244, 160, 193]),
    });
    const wsRow = await srv.pg.query<{ workspace_id: string }>(
      `SELECT workspace_id FROM workspace_members WHERE user_id = $1`,
      [partnerAUserId]
    );
    const wsId = wsRow.rows[0].workspace_id as string;
    await srv.pg.query(
      `INSERT INTO workspace_google_drive (workspace_id, google_email, encrypted_refresh_token, root_folder_id, status)
       VALUES ($1, 'couple@gmail.com', 'enc:test', 'qfld-root', 'connected')
       ON CONFLICT (workspace_id) DO NOTHING`,
      [wsId]
    );
    const { encryptRefreshToken } = await import('../server/googleDrive.js');
    await srv.pg.query(
      `UPDATE workspace_google_drive SET encrypted_refresh_token = $1 WHERE workspace_id = $2`,
      [encryptRefreshToken('rt-quota'), wsId]
    );

    // Pick 3 chosen prompts from the larger pool and answer them inside Daily Challenge
    const pickedThree = pool.slice(0, 3);
    for (const qItem of pickedThree) {
      const started = await a.post('/api/questions/challenge/start', { questionId: qItem.id });
      assert.equal(started.status, 200);
      const s = started.body.session;
      const payload =
        s.questionType === 'wml'
          ? { selectedPartnerId: partnerAUserId, answerText: 'Definitely me' }
          : s.questionType === 'photo'
            ? { driveFileId: fakeId, fileName: 'daily.png', mimeType: 'image/png', byteSize: 67, answerText: 'Snap' }
            : { answerText: `Daily answer for ${s.id}` };
      const r = await a.post(`/api/questions/sessions/${s.id}/answer`, payload);
      assert.equal(r.status, 200);
    }

    // 4th Daily Challenge answer hits 429 limit
    const fourthStart = await a.post('/api/questions/challenge/start', { questionId: pool[3].id });
    assert.equal(fourthStart.status, 200);
    const s4 = fourthStart.body.session;
    const fourthRes = await a.post(`/api/questions/sessions/${s4.id}/answer`, {
      ...(s4.questionType === 'wml'
        ? { selectedPartnerId: partnerAUserId }
        : s4.questionType === 'photo'
          ? { driveFileId: fakeId, fileName: 'daily.png', mimeType: 'image/png', byteSize: 67 }
          : { answerText: 'Fourth attempt' }),
    });
    assert.equal(fourthRes.status, 429);

    const afterA = await a.get('/api/questions/overview');
    assert.equal(afterA.body.overview.dailyQuota.used, 3);
    assert.equal(afterA.body.overview.dailyQuota.remaining, 0);

    // Partner B still has full 3/3 quota for today AND completed Daily 3 slot will vanish once Partner B submits!
    const overB = await b.get('/api/questions/overview');
    assert.equal(overB.body.overview.dailyQuota.remaining, 3);

    // Partner A still can start & answer an Explore question even with 0 Daily quota left!
    const explore = await a.get('/api/questions/explore?collection=fun-playful&questionType=wml');
    const exStart = await a.post('/api/questions/explore/start', { questionId: explore.body.questions[0].id });
    assert.equal(exStart.status, 200);
    const exAns = await a.post(`/api/questions/sessions/${exStart.body.session.id}/answer`, {
      selectedPartnerId: partnerAUserId,
    });
    assert.equal(exAns.status, 200);

    // Prior-day Daily 3 carryover does NOT consume today's remaining quota for Partner A or B
    const yesterdayIst = addIstDays(istYmd(new Date()), -1);
    const anotherQ = await b.get('/api/questions/explore?collection=everyday-us&questionType=text');
    const oldDailyId = crypto.randomUUID();
    await srv.pg.query(
      `INSERT INTO couple_question_sessions (id, workspace_id, question_id, source, allocated_date_ist, slot_number, status)
       VALUES ($1, $2, $3, 'daily', $4::date, 1, 'available')`,
      [oldDailyId, wsId, anotherQ.body.questions[0].id, yesterdayIst]
    );
    const carryoverSub = await a.post(`/api/questions/sessions/${oldDailyId}/answer`, {
      answerText: 'Answering yesterday carryover today with 0 today quota remaining!',
    });
    assert.equal(carryoverSub.status, 200, 'Carryover pending question must never be blocked by today’s quota');
  });

  it('tracks IST streaks and applies the 1/month recovery token automatically across a single missed IST day', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'streak-a@example.com', name: 'Dev', gender: 'male' },
      { email: 'streak-b@example.com', name: 'Riya', gender: 'female' }
    );
    const meA = await a.get('/api/auth/me');
    const wsRow = await srv.pg.query<{ workspace_id: string }>(
      `SELECT workspace_id FROM workspace_members WHERE user_id = $1`,
      [meA.body.me.user.id]
    );
    const wsId = wsRow.rows[0].workspace_id as string;

    const today = istYmd(new Date());
    const twoDaysAgo = addIstDays(today, -2);
    // Simulate a 4-day streak ending 2 days ago (yesterday missed -> eligible for 1/month recovery token)
    await srv.pg.query(
      `INSERT INTO couple_question_streaks (workspace_id, current_streak, longest_streak, last_completed_date_ist)
       VALUES ($1, 4, 4, $2::date)`,
      [wsId, twoDaysAgo]
    );

    // Streak overview preserves 4 days while in the 24h recovery window
    const preStreak = await a.get('/api/questions/streak');
    assert.equal(preStreak.body.streak.currentStreak, 4);
    assert.equal(preStreak.body.streak.recoveredUsedThisMonth, false);

    // Complete a question today -> automatically recovers yesterday and extends streak to 5!
    const textQs = await a.get('/api/questions/explore?collection=deep-talks&questionType=text');
    const stRes = await a.post('/api/questions/explore/start', { questionId: textQs.body.questions[0].id });
    const sid = stRes.body.session.id;
    await a.post(`/api/questions/sessions/${sid}/answer`, { answerText: 'Opening up calmly' });
    await b.post(`/api/questions/sessions/${sid}/answer`, { answerText: 'Always listening' });

    const postStreak = await a.get('/api/questions/streak');
    assert.equal(postStreak.body.streak.currentStreak, 5);
    assert.equal(postStreak.body.streak.longestStreak, 5);
    assert.equal(postStreak.body.streak.recoveredUsedThisMonth, true);
    assert.ok(postStreak.body.streak.activeRecoveryDateIst);
  });

  it('requires Drive for photo uploads, verifies Drive folders, and streams question photo originals with thumbnails', async () => {
    const { a, b } = await pairedCouple(
      srv.base,
      { email: 'qphoto-a@example.com', name: 'Kabir', gender: 'male' },
      { email: 'qphoto-b@example.com', name: 'Naina', gender: 'female' }
    );

    const photoQs = await a.get('/api/questions/explore?questionType=photo');
    assert.ok(photoQs.body.questions.length > 0);
    const startRes = await a.post('/api/questions/explore/start', { questionId: photoQs.body.questions[0].id });
    const sid = startRes.body.session.id;

    // Without Drive connected -> clean 409 error
    const noDrive = await a.post('/api/questions/photos/upload-init', {
      sessionId: sid,
      fileName: 'snap.png',
      mimeType: 'image/png',
    });
    assert.equal(noDrive.status, 409);
    assert.equal(noDrive.body.code, 'drive_not_connected');

    // Connect Drive & initialize upload -> verify Questions/{Daily,Explore,Question-Sessions/<id>} folder tree
    const meA = await a.get('/api/auth/me');
    const wsRow = await srv.pg.query<{ workspace_id: string }>(
      `SELECT workspace_id FROM workspace_members WHERE user_id = $1`,
      [meA.body.me.user.id]
    );
    const wsId = wsRow.rows[0].workspace_id as string;
    const { encryptRefreshToken } = await import('../server/googleDrive.js');
    await srv.pg.query(
      `INSERT INTO workspace_google_drive (workspace_id, google_email, encrypted_refresh_token, root_folder_id, status)
       VALUES ($1, 'couple@gmail.com', $2, 'qfld-root-mem', 'connected')`,
      [wsId, encryptRefreshToken('rt-photo-test')]
    );
    driveFolders.set('qfld-root-mem', { id: 'qfld-root-mem', name: 'DuoSync Memories', parentId: null, trashed: false });

    const init = await a.post('/api/questions/photos/upload-init', {
      sessionId: sid,
      fileName: 'selfie.png',
      mimeType: 'image/png',
    });
    assert.equal(init.status, 200);
    assert.ok(init.body.folderId);

    const png = solidPng(1, 1, [140, 210, 240]);
    const drvFileId = 'qdrv-uploaded-1';
    driveFiles.set(drvFileId, {
      id: drvFileId,
      name: 'selfie.png',
      mimeType: 'image/png',
      parents: [init.body.folderId],
      trashed: false,
      body: png,
    });

    const thumbB64 = `data:image/png;base64,${png.toString('base64')}`;
    const complete = await a.post('/api/questions/photos/upload-complete', {
      sessionId: sid,
      driveFileId: drvFileId,
      fileName: 'selfie.png',
      mimeType: 'image/png',
      byteSize: png.length,
      width: 1,
      height: 1,
      thumbnailData: thumbB64,
    });
    assert.equal(complete.status, 200);

    const ans = await a.post(`/api/questions/sessions/${sid}/answer`, {
      ...complete.body.photo,
      answerText: 'Us today',
    });
    assert.equal(ans.status, 200);
    const ansId = ans.body.session.myAnswer.id;
    assert.ok(ans.body.session.myAnswer.thumbnailUrl, 'Thumbnail signed S3 URL should be returned');
    assert.ok(memoryBucket.size > 0);

    // Partner can stream the original Drive photo through our authenticated endpoint
    const streamRes = await fetch(`${srv.base}/api/questions/photos/${ansId}/original`, {
      headers: { Authorization: `Bearer ${b.accessToken}` },
    });
    assert.equal(streamRes.status, 200);
    const streamBuf = Buffer.from(await streamRes.arrayBuffer());
    assert.equal(streamBuf.length, png.length);
  });
});
