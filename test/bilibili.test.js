// Offline test: the plugin against recorded (synthetic) Bilibili responses,
// run in Dreama's QuickJS plugin host from tools/plugin-kit.
// PLUGIN_KIT_DIR points at a Dreama checkout's tools/plugin-kit (default: ../dreama/tools/plugin-kit).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BILI_PLUGIN_DIR = path.resolve(__dirname, '..');
const KIT_DIR = path.resolve(process.env.PLUGIN_KIT_DIR ?? path.join(BILI_PLUGIN_DIR, '../dreama/tools/plugin-kit'));
const kit = (m) => import(pathToFileURL(path.join(KIT_DIR, 'src', m)).href);
const { checkPlugin, loadPluginSource } = await kit('check.js');
const { PluginCallError, QuickJsPluginHost } = await kit('runtime.js');
const { PluginStorage } = await kit('storage.js');
const { validateProtocolType } = await kit('schema.js');
const BILI_FIXTURES = JSON.parse(
  fs.readFileSync(path.join(BILI_PLUGIN_DIR, 'fixtures/recorded-responses.json'), 'utf8'),
);

test('bilibili plugin passes static check and recorded anonymous + QR login flow (WBI, DASH, token privacy)', async () => {
  const ids = BILI_FIXTURES._meta.ids;
  // Feed/list fixtures carry synthetic bvids that have no hand-written view fixture;
  // synthesize one so detail()/playback() can be exercised for any of them.
  const archiveByBvid = new Map();
  for (const bucket of ['recommend', 'recommendMore', 'popular', 'ranking', 'newlist']) {
    for (const raw of BILI_FIXTURES[bucket].data.item || BILI_FIXTURES[bucket].data.list ||
      BILI_FIXTURES[bucket].data.archives || []) {
      if (raw && raw.bvid) archiveByBvid.set(raw.bvid, raw);
    }
  }
  const synthesizedView = (bvid) => {
    const raw = archiveByBvid.get(bvid);
    if (!raw) return null;
    const cid = Number(raw.cid) || 770500;
    return {
      code: 0,
      message: '0',
      ttl: 1,
      data: {
        aid: Number(raw.aid) || 889000,
        bvid,
        cid,
        videos: 1,
        tid: Number(raw.tid) || 188,
        tname: raw.tname || '科技',
        pic: raw.pic || '',
        title: raw.title || bvid,
        pubdate: Number(raw.pubdate) || 1700000000,
        desc: raw.desc || '',
        duration: Number(raw.duration) || 600,
        owner: raw.owner || { mid: 42, name: '测试UP主' },
        stat: raw.stat || { view: 1, danmaku: 0, like: 0 },
        pages: [{ cid, page: 1, from: 'vupload', part: '正片', duration: Number(raw.duration) || 600 }],
      },
    };
  };
  const tokenPattern = /SESSDATA|fakecsrf|fake%2Csession/;
  const calls = [];
  const logs = [];
  const state = { qrStep: 0, forceExpired: false, bodies: [] };

  const makeTransport = (sink) => async ({ url, method, headers, body }) => {
    const p = url.pathname;
    const qs = url.searchParams;
    const cookie = String(headers.Cookie || '');
    if (sink) {
      sink.push({ method, path: p, query: Object.fromEntries(qs.entries()), cookie });
    }
    const json = (data, status = 200) => ({
      status,
      headers: { 'content-type': 'application/json' },
      setCookies: [],
      body: Buffer.from(JSON.stringify(data), 'utf8'),
    });
    const authed =
      /SESSDATA=fake%2Csession%2Cdata\*11/.test(cookie) && !state.forceExpired;

    if (p === '/x/web-interface/nav') {
      return json(authed ? BILI_FIXTURES.navLoggedIn : BILI_FIXTURES.navAnonymous);
    }
    if (p === '/x/web-interface/index/top/feed/rcmd') {
      return json(qs.get('fresh_idx') === '1' ? BILI_FIXTURES.recommend : BILI_FIXTURES.recommendMore);
    }
    if (p === '/x/web-interface/popular') return json(BILI_FIXTURES.popular);
    if (p === '/x/web-interface/ranking/v2') return json(BILI_FIXTURES.ranking);
    if (p === '/x/web-interface/newlist') return json(BILI_FIXTURES.newlist);
    if (p === '/x/web-interface/view') {
      const bvid = qs.get('bvid');
      const view = BILI_FIXTURES.views[bvid] || synthesizedView(bvid);
      return json(view || BILI_FIXTURES.notFound);
    }
    if (p === '/x/web-interface/archive/related') return json(BILI_FIXTURES.related);
    if (p === '/x/player/wbi/playurl') {
      if (!qs.get('w_rid') || !qs.get('wts')) return json({ code: -400, message: 'missing wbi' });
      return json(qs.get('qn') === '16' ? BILI_FIXTURES.ugcPlayurl360 : BILI_FIXTURES.ugcPlayurl);
    }
    if (p === '/x/player/wbi/v2') {
      return json({ code: 0, data: { subtitle: { subtitles: [] } } });
    }
    if (p === '/pgc/web/rank/list') {
      return json(qs.get('season_type') === '2' ? BILI_FIXTURES.pgcRankMovie : BILI_FIXTURES.pgcRank);
    }
    if (p === '/pgc/season/index/result') {
      const st = Number(qs.get('season_type') || 1);
      const pg = Number(qs.get('page') || 1);
      const src = (st === 2 ? BILI_FIXTURES.pgcRankMovie : BILI_FIXTURES.pgcRank).result.list;
      const slice = src.slice((pg - 1) * 20, pg * 20);
      return json({
        code: 0,
        data: {
          has_next: pg * 20 < src.length ? 1 : 0,
          list: slice.map((r) => ({
            season_id: r.season_id,
            title: r.title,
            cover: r.cover,
            score: r.rating,
            index_show: r.new_ep?.index_show || '',
            badge: r.badge || '',
          })),
        },
      });
    }
    if (p === '/pgc/view/web/season') {
      if (qs.get('ep_id') && Number(qs.get('ep_id')) === ids.missingEpId) {
        return json(BILI_FIXTURES.notFound);
      }
      return json(BILI_FIXTURES.season);
    }
    if (p === '/pgc/player/web/playurl') {
      const epId = Number(qs.get('ep_id'));
      if (epId === ids.previewEpId) return json(BILI_FIXTURES.pgcPlayurlPreview);
      if (epId === ids.drmEpId) return json(BILI_FIXTURES.pgcPlayurlDrm);
      if (epId === ids.missingEpId) return json(BILI_FIXTURES.notFound);
      return json(BILI_FIXTURES.pgcPlayurl);
    }
    if (p === '/x/web-interface/wbi/search/type') {
      if (!qs.get('w_rid') || !qs.get('wts')) return json({ code: -400, message: 'missing wbi' });
      return json(
        qs.get('search_type') === 'media_bangumi'
          ? BILI_FIXTURES.bangumiSearch
          : qs.get('page') === '2'
            ? BILI_FIXTURES.searchPage2
            : BILI_FIXTURES.search,
      );
    }
    if (p === '/main/suggest') return json(BILI_FIXTURES.suggest);
    if (p === '/x/passport-login/web/qrcode/generate') return json(BILI_FIXTURES.qrGenerate);
    if (p === '/x/passport-login/web/qrcode/poll') {
      const step = state.qrStep;
      state.qrStep += 1;
      if (step === 0) return json(BILI_FIXTURES.qrPollPending);
      if (step === 1) return json(BILI_FIXTURES.qrPollScanned);
      return json(BILI_FIXTURES.qrPollSuccess);
    }
    if (p === '/x/web-interface/history/cursor') {
      return authed ? json(BILI_FIXTURES.history) : json({ code: -101, message: '账号未登录' });
    }
    if (p === '/x/v3/fav/folder/created/list-all') {
      return authed ? json(BILI_FIXTURES.favFolders) : json({ code: -101, message: '账号未登录' });
    }
    if (p === '/x/v3/fav/resource/list') {
      return authed ? json(BILI_FIXTURES.favList) : json({ code: -101, message: '账号未登录' });
    }
    if (p === '/x/v3/fav/resource/deal') {
      state.bodies.push({ path: p, body: String(body || '') });
      return authed ? json(BILI_FIXTURES.favDeal) : json({ code: -101, message: '账号未登录' });
    }
    if (p === '/x/v2/history/report') {
      state.bodies.push({ path: p, body: String(body || '') });
      return authed ? json(BILI_FIXTURES.historyReport) : json({ code: -101, message: '账号未登录' });
    }
    return json({ code: -404, message: `unhandled mock path: ${p}` });
  };

  const staticCheck = await checkPlugin(BILI_PLUGIN_DIR, {
    config: { quality: 'auto' },
    dnsResolver: async () => ['104.16.0.1'],
    transportOverride: makeTransport(null),
  });
  assert.equal(staticCheck.ok, true, `bilibili check failed: ${staticCheck.errors.join('; ')}`);

  state.qrStep = 0;
  state.bodies.length = 0;

  const loaded = await loadPluginSource(BILI_PLUGIN_DIR);
  const storage = new PluginStorage();
  const host = new QuickJsPluginHost({
    manifest: loaded.manifest,
    mainJs: loaded.mainJs,
    locale: loaded.locale,
    storage,
    config: { quality: 'auto' },
    device: {
      appVersion: '1.0.0',
      locale: 'zh-CN',
      model: 'depth3d-kit',
      maxWidth: 3840,
      maxHeight: 2160,
      codecs: ['avc', 'hevc'],
      hdr: true,
    },
    dnsResolver: async () => ['104.16.0.1'],
    transportOverride: makeTransport(calls),
    logSink: (line) => logs.push(line),
  });

  try {
    // ---- anonymous browsing ------------------------------------------------
    const home = await host.invoke('home');
    assert.equal(validateProtocolType('HomeResult', home).valid, true);
    assert.deepEqual(
      home.map((shelf) => shelf.id),
      ['bili-recommend', 'bili-popular', 'bili-ranking', 'bili-bangumi', 'bili-movie', 'bili-variety', 'bili-regions'],
    );
    assert.equal(home[0].items.length, 20, 'live recommendation must be filtered out');
    assert.equal(home[2].items.length, 20, 'ranking rail shows the first page only');
    assert.equal(home[3].items.length, 20, 'bangumi rail shows the first page only');
    assert.ok(home[4].items.every((it) => it.kind === 'movie'), 'movie rail items must have kind=movie');
    assert.equal(home[0].items[0].id, 'v:BV1d3Rec0000');
    assert.equal(tokenPattern.test(JSON.stringify(home)), false);
    // The wall keys rows by `${source.id}/${shelf.category.id}` (HomeScreen.kt),
    // so two shelves sharing `more` crash the list.
    const moreIds = home.filter((s) => s.more).map((s) => s.more);
    assert.equal(new Set(moreIds).size, moreIds.length, 'shelf `more` must be unique');
    for (const shelf of home) {
      const shelfItemIds = shelf.items.map((it) => it.id);
      assert.equal(new Set(shelfItemIds).size, shelfItemIds.length, `duplicate item id in ${shelf.id}`);
    }

    const root = await host.invoke('browse', { categoryId: '' });
    assert.equal(validateProtocolType('ItemPage', root).valid, true);
    assert.equal(root.items.length, 27);
    assert.ok(root.items.some((i) => i.id === 'guochuang'));
    assert.ok(root.items.some((i) => i.id === 'doc'));
    assert.ok(root.items.some((i) => i.id === 'tv'));
    assert.ok(root.items.some((i) => i.id === 'variety'));
    assert.ok(root.items.some((i) => i.id === 'weekly'));
    assert.ok(root.items.some((i) => i.id === 'precious'));

    const recommendPage = await host.invoke('browse', { categoryId: 'recommend' });
    assert.equal(recommendPage.items.length, 20);
    assert.equal(recommendPage.next, '2', 'a full recommendation batch must continue the feed');
    const recommendMore = await host.invoke('browse', { categoryId: 'recommend', cursor: '2' });
    assert.equal(recommendMore.items.length, 5);
    assert.equal(recommendMore.next, null);
    assert.equal(
      new Set([...recommendPage.items, ...recommendMore.items].map((it) => it.id)).size,
      25,
      'recommendation pages must not repeat items',
    );
    assert.ok(
      calls.some((c) => c.path === '/x/web-interface/index/top/feed/rcmd' && c.query.fresh_idx === '1'),
      'recommendation feed must be requested with fresh_idx',
    );

    const popular = await host.invoke('browse', { categoryId: 'popular' });
    assert.equal(popular.items.length, 2);
    assert.equal(popular.next, null);

    const region = await host.invoke('browse', { categoryId: 'region:1' });
    assert.equal(region.items.length, 20);
    assert.equal(region.next, 'rank:20');
    assert.equal(
      calls.some((c) => c.path === '/x/web-interface/newlist'),
      false,
      'curated UGC partition must never hit raw parent /x/web-interface/newlist',
    );

    // Endless scroll: every category must hand back a cursor until it is exhausted
    // (LibraryScreen keeps calling browse(categoryId, page) while nextPage != null).
    const bangumi = await host.invoke('browse', { categoryId: 'bangumi' });
    assert.equal(bangumi.items.length, 20);
    assert.equal(bangumi.next, '2');
    assert.ok(bangumi.items.every((it) => it.kind === 'series' && it.id.startsWith('ss:')));
    const bangumiLast = await host.invoke('browse', { categoryId: 'bangumi', cursor: '2' });
    assert.equal(bangumiLast.items.length, 5);
    assert.equal(bangumiLast.next, null);
    assert.equal(
      new Set([...bangumi.items, ...bangumiLast.items].map((it) => it.id)).size,
      25,
      'paged slices must not overlap',
    );

    const rankingFirst = await host.invoke('browse', { categoryId: 'ranking' });
    assert.equal(rankingFirst.items.length, 20);
    assert.equal(rankingFirst.next, '20');
    const rankingLast = await host.invoke('browse', { categoryId: 'ranking', cursor: '20' });
    assert.equal(rankingLast.items.length, 5);
    assert.equal(rankingLast.next, null);

    const movies = await host.invoke('browse', { categoryId: 'movie' });
    assert.equal(movies.items.length, 2);
    assert.ok(movies.items.every((it) => it.kind === 'movie'), 'movie index items must have kind=movie');
    assert.equal(movies.next, null, 'a chart shorter than one page ends immediately');

    // ---- details ----------------------------------------------------------
    const multi = await host.invoke('detail', { itemId: `v:${ids.multiBvid}` });
    assert.equal(validateProtocolType('Item', multi).valid, true);
    assert.deepEqual(
      multi.episodes.map((e) => e.id),
      [`v:${ids.multiBvid}:1`, `v:${ids.multiBvid}:2`],
    );
    const page2 = await host.invoke('detail', { itemId: `v:${ids.multiBvid}:2` });
    assert.equal(page2.kind, 'episode');
    assert.equal(page2.parentId, `v:${ids.multiBvid}`);
    assert.equal(page2.durationMs, 600000);
    const ugc = await host.invoke('detail', { itemId: `v:${ids.seasonBvid}` });
    assert.equal(ugc.episodes.length, 2);
    assert.ok(ugc.badges.includes('合集'));

    const series = await host.invoke('detail', { itemId: `ss:${ids.seasonId}` });
    assert.equal(series.kind, 'series');
    assert.equal(series.seasons.length, 2);
    assert.equal(series.seasons[0].id, `sg:${ids.seasonId}`);
    const season = await host.invoke('detail', { itemId: `sg:${ids.seasonId}` });
    assert.equal(season.kind, 'season');
    assert.deepEqual(
      season.episodes.map((e) => e.id),
      [ids.epId, ids.epId2, ids.previewEpId, ids.drmEpId].map((n) => `ep:${n}`),
    );
    assert.equal(season.episodes[0].title, '第 1 话 · 启程');
    const episode = await host.invoke('detail', { itemId: `ep:${ids.epId}` });
    assert.equal(episode.kind, 'episode');
    assert.equal(episode.parentId, `sg:${ids.seasonId}`);

    // ---- playback: separated DASH, codec filtering, quality lock ----------
    const pb = await host.invoke('playback', { itemId: `v:${ids.singleBvid}` });
    assert.equal(validateProtocolType('PlaybackInfo', pb).valid, true);
    assert.equal(pb.durationMs, 600000);
    assert.equal(pb.dash.video.length, 3, 'av1 must be filtered out for avc+hevc device');
    assert.equal(
      pb.dash.video.some((v) => v.codecs.startsWith('av01')),
      false,
    );
    assert.equal(pb.dash.audio.length, 2);
    assert.equal(pb.qualities.find((q) => q.selected).id, '32');
    assert.equal(pb.qualities.find((q) => q.id === '80').locked, '登录后可看');
    assert.equal(pb.headers.Referer, 'https://www.bilibili.com/');
    assert.equal('Cookie' in pb.headers, false, 'stream headers must not carry the login cookie');
    assert.equal(tokenPattern.test(JSON.stringify(pb)), false);
    const v32 = pb.dash.video.find((v) => v.quality === '32' && v.id.endsWith('avc'));
    assert.equal(v32.initRange, '0-935');
    assert.equal(v32.indexRange, '936-1251');
    assert.deepEqual(v32.backupUrls, ['https://upos-fake2.bilivideo.com/ugc/v32-avc.m4s']);

    const pb360 = await host.invoke('playback', { itemId: `v:${ids.singleBvid}`, quality: '16' });
    assert.equal(pb360.qualities.find((q) => q.selected).id, '16');
    assert.equal(pb360.qualities.find((q) => q.id === '32').locked, '登录后可看');
    assert.equal(pb360.dash.video.length, 1);

    const pgc = await host.invoke('playback', { itemId: `ep:${ids.epId}` });
    assert.equal(pgc.durationMs, 1440000);
    assert.equal(pgc.next, `ep:${ids.epId2}`);
    assert.equal(pgc.dash.video.length, 1);

    await assert.rejects(
      () => host.invoke('playback', { itemId: `ep:${ids.previewEpId}` }),
      (e) => e instanceof PluginCallError && e.code === 'Forbidden',
    );
    await assert.rejects(
      () => host.invoke('playback', { itemId: `ep:${ids.drmEpId}` }),
      (e) => e instanceof PluginCallError && e.code === 'Unsupported',
    );
    await assert.rejects(
      () => host.invoke('playback', { itemId: `ep:${ids.missingEpId}` }),
      (e) => e instanceof PluginCallError && e.code === 'NotFound',
    );

    // ---- search / suggest -------------------------------------------------
    const search = await host.invoke('search', { query: '深度' });
    assert.equal(search.items.length, 1, 'duplicate ids must be collapsed before reaching the wall');
    assert.equal(search.items[0].title.includes('<em'), false, 'search titles must be cleaned');
    assert.equal(search.next, '2');
    const seriesSearch = await host.invoke('search', { query: '深度', kind: 'series' });
    assert.equal(seriesSearch.items[0].id, `ss:${ids.seasonId}`);
    assert.deepEqual(await host.invoke('suggest', { query: '深' }), ['深度测试', '深度估计']);

    // ---- WBI signature was actually applied -------------------------------
    const wbiCalls = calls.filter(
      (c) =>
        c.path === '/x/player/wbi/playurl' ||
        c.path === '/x/web-interface/wbi/search/type',
    );
    assert.ok(wbiCalls.length >= 4);
    for (const c of wbiCalls) {
      assert.ok(c.query.w_rid && c.query.wts, `${c.path} must be WBI-signed`);
    }

    // ---- QR login ---------------------------------------------------------
    const qr = await host.invoke('loginStart');
    assert.equal(validateProtocolType('QrLoginStartResult', qr).valid, true);
    assert.equal(qr.state, 'FAKEQRKEY0123456789abcdef0123456');
    assert.equal(qr.qr.includes('FAKEQRKEY0123456789abcdef0123456'), true);
    // Host QR encoder (QrCodeMatrix.kt) only handles versions 1..6 = 134 bytes
    // and throws `IllegalArgumentException` (crashing the App) above that.
    assert.ok(
      Buffer.byteLength(qr.qr, 'utf8') <= 134,
      `QR payload must fit the host encoder, got ${Buffer.byteLength(qr.qr, 'utf8')} bytes`,
    );
    assert.equal(qr.qr.includes('from=main-fe-header'), false, 'analytics param must be trimmed');
    assert.equal((await host.invoke('loginPoll', { state: qr.state })).status, 'pending');
    assert.equal((await host.invoke('loginPoll', { state: qr.state })).status, 'scanned');
    const done = await host.invoke('loginPoll', { state: qr.state });
    assert.equal(validateProtocolType('LoginPollResult', done).valid, true);
    assert.equal(done.status, 'done');
    assert.equal(done.user.name, '深度测试员');
    assert.deepEqual(storage.keys(), ['session']);
    const session = storage.get('session');
    assert.equal(session.sessdata, 'fake%2Csession%2Cdata*11');
    assert.equal(session.biliJct, 'fakecsrf');
    assert.equal(session.mid, '123456789');

    // ---- authenticated shelves -------------------------------------------
    const home2 = await host.invoke('home');
    assert.equal(home2[0].id, 'bili-history');
    assert.equal(home2[0].style, 'continue');
    assert.equal(home2[0].items[0].progressMs, 120000);
    assert.equal(tokenPattern.test(JSON.stringify(home2)), false);
    const history = await host.invoke('browse', { categoryId: 'history' });
    assert.equal(history.items.length, 1);
    const favs = await host.invoke('browse', { categoryId: 'favs' });
    assert.equal(favs.items.length, 1);
    assert.equal(favs.items[0].id, `fav:${ids.favFolderId}`);
    const favItems = await host.invoke('browse', { categoryId: `fav:${ids.favFolderId}` });
    assert.equal(favItems.items.length, 1);
    assert.equal(favItems.items[0].id, `v:${ids.singleBvid}`);

    // ---- progress + favorites --------------------------------------------
    await host.invoke('reportProgress', {
      itemId: `v:${ids.multiBvid}`,
      positionMs: 60000,
      durationMs: 600000,
      event: 'progress',
    });
    const report = state.bodies.find((b) => b.path === '/x/v2/history/report');
    assert.ok(report, 'history report must be sent for a logged-in user');
    assert.ok(report.body.includes('aid=880002'));
    assert.ok(report.body.includes('cid=770002'));
    assert.ok(report.body.includes('progress=60'));
    assert.ok(report.body.includes('csrf=fakecsrf'));

    await host.invoke('setFavorite', { itemId: `v:${ids.singleBvid}`, favorite: true });
    await host.invoke('setFavorite', { itemId: `v:${ids.singleBvid}`, favorite: false });
    const deals = state.bodies.filter((b) => b.path === '/x/v3/fav/resource/deal');
    assert.equal(deals.length, 2);
    assert.ok(deals[0].body.includes('rid=880001'));
    assert.ok(deals[0].body.includes('add_media_ids=555001'));
    assert.ok(deals[0].body.includes('csrf=fakecsrf'));
    assert.ok(deals[1].body.includes('del_media_ids=555001'));
    await assert.rejects(
      () => host.invoke('setFavorite', { itemId: `ep:${ids.epId}`, favorite: true }),
      (e) => e instanceof PluginCallError && e.code === 'Unsupported',
    );

    // ---- expired session --------------------------------------------------
    state.forceExpired = true;
    await assert.rejects(
      () => host.invoke('browse', { categoryId: 'history' }),
      (e) => e instanceof PluginCallError && e.code === 'NeedsAuth',
    );
    await assert.rejects(
      () => host.invoke('home'),
      (e) => e instanceof PluginCallError && e.code === 'NeedsAuth',
    );
    state.forceExpired = false;

    // ---- logout keeps anonymous browsing working -------------------------
    await host.invoke('logout');
    assert.equal(storage.get('session'), null);
    const home3 = await host.invoke('home');
    assert.equal(home3[0].id, 'bili-recommend');

    // ---- no token may ever reach a title/description/log -----------------
    for (const line of logs) {
      const text = typeof line === 'string' ? line : JSON.stringify(line);
      assert.equal(tokenPattern.test(text), false, `log leaked a token: ${text}`);
    }
  } finally {
    await host.dispose();
  }
});

function encodeVarint(value) {
  const bytes = [];
  let v = BigInt(value);
  while (v >= 0x80n) {
    bytes.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  bytes.push(Number(v));
  return bytes;
}

function encodeDmSegReply(elems) {
  const chunks = [];
  for (const el of elems) {
    const inner = [];
    if (el.id) inner.push(0x08, ...encodeVarint(el.id));
    inner.push(0x10, ...encodeVarint(el.progress));
    inner.push(0x18, ...encodeVarint(el.mode));
    inner.push(0x20, ...encodeVarint(el.fontsize || 25));
    inner.push(0x28, ...encodeVarint(el.color ?? 0xffffff));
    const textBytes = Buffer.from(el.content, 'utf8');
    inner.push(0x3a, ...encodeVarint(textBytes.length), ...textBytes);
    chunks.push(0x0a, ...encodeVarint(inner.length), ...inner);
  }
  return Buffer.from(chunks);
}

test('bilibili v2: seg.so protobuf danmaku, Live rooms + getDanmuInfo, buvid3/4, dynamic/watchlater/favs, Hi-Res/Dolby, chapters & SponsorBlock', async () => {
  const ids = BILI_FIXTURES._meta.ids;
  const loaded = await loadPluginSource(BILI_PLUGIN_DIR);
  const segFetches = [];
  const seenCookies = [];
  const playurlQueries = [];

  const dmSeg1Bytes = encodeDmSegReply([
    { id: 1001, progress: 5000, mode: 1, fontsize: 25, color: 0xffffff, content: '3D 景深太顶了' },
    { id: 1002, progress: 25000, mode: 5, fontsize: 25, color: 0xff6699, content: '前方高能' },
    { id: 1003, progress: 45000, mode: 4, fontsize: 25, color: 0x00e5ff, content: '底部字幕注意' },
    { id: 1004, progress: 50000, mode: 7, fontsize: 25, color: 0xffffff, content: '[0,0,"skip special"]' },
    { id: 1005, progress: 75000, mode: 1, fontsize: 25, color: 0xffd700, content: '第二分钟弹幕' },
  ]);

  const storage = new PluginStorage();
  storage.set('session', {
    sessdata: 'fake%2Csession%2Cdata*11',
    biliJct: 'fakecsrf',
    mid: '123456789',
    savedAt: Date.now(),
  });

  const transport = async ({ url, headers }) => {
    const p = url.pathname;
    const qs = url.searchParams;
    if (headers.Cookie) seenCookies.push({ host: url.hostname, path: p, cookie: headers.Cookie });
    const json = (data, status = 200) => ({
      status,
      headers: { 'content-type': 'application/json' },
      setCookies: [],
      body: Buffer.from(JSON.stringify(data), 'utf8'),
    });

    if (p === '/x/frontend/finger/spi') {
      return json({ code: 0, data: { b_3: 'BUVID3-TEST-ABC', b_4: 'BUVID4-TEST-XYZ' } });
    }
    if (p === '/x/web-interface/nav') return json(BILI_FIXTURES.navLoggedIn);
    if (p === '/x/web-interface/view') return json(BILI_FIXTURES.views[ids.singleBvid]);
    if (p === '/x/v2/dm/web/seg.so') {
      segFetches.push({ oid: qs.get('oid'), seg: qs.get('segment_index') });
      return {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
        setCookies: [],
        body: dmSeg1Bytes,
      };
    }
    if (p === '/x/player/wbi/playurl') {
      playurlQueries.push(Object.fromEntries(qs.entries()));
      const basePlay = JSON.parse(JSON.stringify(BILI_FIXTURES.ugcPlayurl));
      basePlay.data.dash.flac = {
        display: true,
        audio: {
          id: 30251,
          baseUrl: 'https://upos-fake.bilivideo.com/ugc/a-hires.m4s',
          mimeType: 'audio/mp4',
          codecs: 'fLaC',
          bandwidth: 1_800_000,
          SegmentBase: { Initialization: '0-500', indexRange: '501-900' },
        },
      };
      basePlay.data.dash.dolby = {
        type: 2,
        audio: [{
          id: 30250,
          baseUrl: 'https://upos-fake.bilivideo.com/ugc/a-dolby.m4s',
          mimeType: 'audio/mp4',
          codecs: 'ec-3',
          bandwidth: 768_000,
          SegmentBase: { Initialization: '0-500', indexRange: '501-900' },
        }],
      };
      return json(basePlay);
    }
    if (p === '/x/player/wbi/v2') {
      return json({
        code: 0,
        data: {
          subtitle: {
            subtitles: [{
              id_str: 'sub-ai-1',
              lan: 'ai-zh',
              lan_doc: '中文（自动生成）',
              subtitle_url: '//aisubtitle.hdslb.com/bfs/ai_subtitle/demo.json',
            }],
          },
          view_points: [
            { content: '开箱与光学参数', from: 0, to: 120 },
            { content: '3D 影院实测', from: 120, to: 420 },
          ],
        },
      });
    }
    if (url.hostname === 'bsbsb.top' && p === '/api/skipSegments') {
      return json([
        { category: 'sponsor', segment: [180.5, 225.0] },
        { category: 'outro', segment: [560, 600] },
      ]);
    }
    if (p === '/x/polymer/web-dynamic/v1/feed/all') {
      return json({
        code: 0,
        data: {
          has_more: true,
          offset: 'dyn-off-2',
          items: [{
            modules: {
              module_author: { name: '影视飓风', pub_ts: 1730000000 },
              module_dynamic: {
                major: {
                  archive: {
                    bvid: ids.singleBvid,
                    title: '动态测试视频',
                    cover: 'https://i0.hdslb.com/bfs/archive/dyn.jpg',
                    duration_text: '10:00',
                  },
                },
              },
            },
          }],
        },
      });
    }
    if (p === '/x/v2/history/toview/web') {
      return json({
        code: 0,
        data: {
          list: [{
            bvid: ids.multiBvid,
            title: '稍后再看测试视频',
            pic: 'https://i0.hdslb.com/bfs/archive/wl.jpg',
            duration: 900,
            progress: 180,
            owner: { name: 'UP主WL' },
          }],
        },
      });
    }
    if (p === '/x/v3/fav/folder/created/list-all') return json(BILI_FIXTURES.favFolders);
    if (p === '/x/v3/fav/folder/collected/list') {
      return json({
        code: 0,
        data: { list: [{ id: 888002, title: '订阅4K精选', media_count: 15 }] },
      });
    }
    if (p === '/xlive/web-interface/v1/second/getList') {
      return json({
        code: 0,
        data: {
          has_more: 1,
          list: [{
            roomid: 22637261,
            title: 'Quest 3S 沉浸影院实测直播',
            uname: 'VR极客主播',
            area_name: '科技',
            online: 128000,
            cover: 'https://i0.hdslb.com/bfs/live/room.jpg',
            live_status: 1,
          }],
        },
      });
    }
    if (p === '/xlive/web-ucenter/user/following') {
      return json({
        code: 0,
        data: {
          totalPage: 1,
          list: [
            { roomid: 22637261, title: '关注主播开播中', uname: 'VR极客主播', live_status: 1 },
            { roomid: 999999, title: '未开播应过滤', uname: '下播主播', live_status: 0 },
          ],
        },
      });
    }
    if (p === '/room/v1/Room/get_info') {
      const rid = Number(qs.get('room_id'));
      return json({
        code: 0,
        data: {
          room_id: rid,
          title: rid === 11111 ? '已下播房间' : 'Quest 3S 沉浸影院实测直播',
          area_name: '科技',
          parent_area_name: '知识',
          online: 128000,
          live_status: rid === 11111 ? 0 : 1,
          user_cover: 'https://i0.hdslb.com/bfs/live/room.jpg',
        },
      });
    }
    if (p === '/xlive/web-room/v2/index/getRoomPlayInfo') {
      const rid = Number(qs.get('room_id'));
      if (rid === 11111) return json({ code: 0, data: { room_id: 11111, live_status: 0 } });
      return json({
        code: 0,
        data: {
          room_id: 22637261,
          live_status: 1,
          playurl_info: {
            playurl: {
              g_qn_desc: [
                { qn: 10000, desc: '原画' },
                { qn: 400, desc: '蓝光' },
              ],
              stream: [{
                protocol_name: 'http_hls',
                format: [{
                  format_name: 'fmp4',
                  codec: [{
                    codec_name: 'hevc',
                    current_qn: 10000,
                    accept_qn: [10000, 400],
                    base_url: '/live-bvc/22637261/index.m3u8',
                    url_info: [{ host: 'https://d1--cn-gotcha04.bilivideo.com', extra: '?expires=999999' }],
                  }],
                }],
              }],
            },
          },
        },
      });
    }
    if (p === '/xlive/web-room/v1/index/getDanmuInfo') {
      return json({
        code: 0,
        data: {
          token: 'live-dm-token-abc',
          host_list: [{ host: 'broadcastlv.chat.bilibili.com', port: 2243, wss_port: 443, ws_port: 2244 }],
        },
      });
    }
    if (p === '/x/web-interface/history/cursor') return json(BILI_FIXTURES.history);
    if (p === '/x/web-interface/index/top/feed/rcmd') return json(BILI_FIXTURES.recommend);
    if (p === '/x/web-interface/popular') return json(BILI_FIXTURES.popular);
    if (p === '/x/web-interface/ranking/v2') return json(BILI_FIXTURES.ranking);
    if (p === '/pgc/web/rank/list') return json(BILI_FIXTURES.pgcRank);
    return json({ code: -404, message: `unhandled ${p}` });
  };

  const host = new QuickJsPluginHost({
    manifest: loaded.manifest,
    mainJs: loaded.mainJs,
    locale: loaded.locale,
    storage,
    config: { quality: 'auto', sponsorBlock: true },
    device: {
      appVersion: '2.0.0',
      locale: 'zh-CN',
      model: 'Quest 3S',
      maxWidth: 3840,
      maxHeight: 2160,
      codecs: ['avc', 'hevc', 'av1'],
      hdr: true,
    },
    dnsResolver: async () => ['104.16.0.1'],
    transportOverride: transport,
    logSink: () => {},
  });

  try {
    // 1. 60s lazy-window seg.so Protobuf danmaku + LRU cache
    const dmWin1 = await host.invoke('danmaku', { itemId: `v:${ids.singleBvid}`, fromMs: 0, toMs: 60_000 });
    assert.equal(validateProtocolType('DanmakuResult', dmWin1).valid, true);
    assert.equal(dmWin1.length, 3, 'mode 7 special danmaku and >60s danmaku must be excluded');
    assert.deepEqual(dmWin1[0], { timeMs: 5000, text: '3D 景深太顶了', color: '#FFFFFF', mode: 'scroll' });
    assert.deepEqual(dmWin1[1], { timeMs: 25000, text: '前方高能', color: '#FF6699', mode: 'top' });
    assert.deepEqual(dmWin1[2], { timeMs: 45000, text: '底部字幕注意', color: '#00E5FF', mode: 'bottom' });

    // Second 60s window hits same 6-min seg.so cache (0 extra HTTP calls)
    const dmWin2 = await host.invoke('danmaku', { itemId: `v:${ids.singleBvid}`, fromMs: 60_000, toMs: 120_000 });
    assert.equal(dmWin2.length, 1);
    assert.equal(dmWin2[0].text, '第二分钟弹幕');
    assert.equal(segFetches.length, 1, 'seg.so segment 1 must be served from LRU cache');

    // 2. Playback: auto requests qn=127 (HDR device), Hi-Res & Dolby audio, AI subs, view_points + SponsorBlock chapters
    const pb = await host.invoke('playback', { itemId: `v:${ids.singleBvid}`, audio: '30250' });
    assert.equal(validateProtocolType('PlaybackInfo', pb).valid, true);
    assert.equal(playurlQueries[0].qn, '127');
    assert.ok(playurlQueries[0].dm_img_str && playurlQueries[0].dm_cover_img_str && playurlQueries[0].dm_img_inter, 'Anti-412 dm_img_* fingerprint params must be signed into playurl');
    assert.equal(pb.dash.audio[0].id, '30250', 'Requested Dolby Atmos audio track must be prioritized first');
    assert.ok(pb.audios.some((a) => a.id === '30251' && a.label.includes('Hi-Res')));
    assert.ok(pb.audios.some((a) => a.id === '30250' && a.label.includes('杜比全景声')));
    assert.equal(pb.subtitles.length, 1);
    assert.equal(pb.subtitles[0].url, 'https://aisubtitle.hdslb.com/bfs/ai_subtitle/demo.json');
    assert.equal('Cookie' in pb.subtitles[0].headers, false, 'AI subtitle CDN must not receive Cookie');
    assert.equal(pb.chapters.length, 4, '2 view_points + 2 SponsorBlock segments');
    assert.ok(pb.chapters.some((c) => c.kind === 'commercial' && c.startMs === 180500));
    assert.ok(pb.chapters.some((c) => c.kind === 'credits' && c.startMs === 560000));

    // 3. buvid3/buvid4 attached to API Cookie, NEVER sent to SponsorBlock or CDN stream headers
    assert.ok(seenCookies.some((c) => c.host === 'api.bilibili.com' && c.cookie.includes('buvid3=BUVID3-TEST-ABC')));
    assert.equal(seenCookies.some((c) => c.host === 'bsbsb.top'), false);

    // 4. Account shelves & pages: dynamic, watchlater, created + collected fav folders
    const home = await host.invoke('home');
    assert.ok(home.some((s) => s.id === 'bili-dynamic'));
    assert.ok(home.some((s) => s.id === 'bili-watchlater'));
    assert.ok(home.some((s) => s.id === 'bili-live-follow'));
    assert.ok(home.some((s) => s.id === 'bili-live'));

    const dyn = await host.invoke('browse', { categoryId: 'dynamic' });
    assert.equal(dyn.items.length, 1);
    assert.equal(dyn.next, 'dyn-off-2');

    const wl = await host.invoke('browse', { categoryId: 'watchlater' });
    assert.equal(wl.items.length, 1);
    assert.equal(wl.items[0].progressMs, 180_000);

    const favs = await host.invoke('browse', { categoryId: 'favs' });
    assert.equal(favs.items.length, 2, 'Must include both created and collected favorite folders');

    // 5. Live rooms: browse, following filter, direct room search, detail, HLS playback + liveDanmaku WS info, offline error
    const liveFollow = await host.invoke('browse', { categoryId: 'live_follow' });
    assert.equal(liveFollow.items.length, 1, 'Offline followed streamer must be filtered out');
    const roomSearch = await host.invoke('search', { query: 'live:22637261' });
    assert.equal(roomSearch.items[0].id, 'live:22637261');
    const liveDet = await host.invoke('detail', { itemId: 'live:22637261' });
    assert.equal(liveDet.kind, 'live');
    const livePb = await host.invoke('playback', { itemId: 'live:22637261' });
    assert.equal(validateProtocolType('PlaybackInfo', livePb).valid, true);
    assert.equal(livePb.live, true);
    assert.equal(livePb.mime, 'application/x-mpegURL');
    assert.equal(livePb.liveDanmaku.provider, 'bilibili');
    assert.equal(livePb.liveDanmaku.roomId, 22637261);
    assert.equal(livePb.liveDanmaku.token, 'live-dm-token-abc');
    assert.equal(livePb.liveDanmaku.hostList[0].host, 'broadcastlv.chat.bilibili.com');
    assert.equal(livePb.liveDanmaku.buvid, 'BUVID3-TEST-ABC');
    await assert.rejects(
      () => host.invoke('playback', { itemId: 'live:11111' }),
      (e) => e instanceof PluginCallError && e.code === 'Unavailable',
    );
  } finally {
    await host.dispose();
  }
});

test('bilibili v2.1: PGC index filters/pagination, search order/duration/tids, and detail action chips', async () => {
  const loaded = await loadPluginSource(BILI_PLUGIN_DIR);
  const ids = BILI_FIXTURES._meta.ids;
  const recorded = [];

  const json = (data, status = 200) => ({
    status,
    headers: { 'content-type': 'application/json' },
    setCookies: [],
    body: Buffer.from(JSON.stringify(data), 'utf8'),
  });

  const transport = async ({ url }) => {
    const p = url.pathname;
    const qs = Object.fromEntries(url.searchParams.entries());
    recorded.push({ path: p, query: qs });

    if (p === '/x/web-interface/nav') return json(BILI_FIXTURES.navAnonymous);
    if (p === '/x/frontend/finger/spi') {
      return json({ code: 0, data: { b_3: 'BUVID3-FILTER-TEST', b_4: 'BUVID4-FILTER-TEST' } });
    }
    if (p === '/pgc/season/index/condition') {
      return json({
        code: 0,
        data: {
          order: [
            { field: 3, name: '追番人数' },
            { field: 4, name: '最高评分' },
            { field: 2, name: '播放数量' },
            { field: 0, name: '更新时间' },
          ],
          filter: [
            {
              field: 'style_id',
              name: '风格',
              values: [
                { keyword: '-1', name: '全部' },
                { keyword: '10023', name: '科幻' },
                { keyword: '10016', name: '奇幻' },
              ],
            },
            {
              field: 'area',
              name: '地区',
              values: [
                { keyword: '-1', name: '全部' },
                { keyword: '2', name: '日本' },
                { keyword: '1', name: '中国大陆' },
              ],
            },
            {
              field: 'is_finish',
              name: '状态',
              values: [
                { keyword: '-1', name: '全部' },
                { keyword: '1', name: '已完结' },
                { keyword: '0', name: '连载中' },
              ],
            },
            {
              field: 'season_status',
              name: '付费',
              values: [
                { keyword: '-1', name: '全部' },
                { keyword: '1', name: '免费' },
              ],
            },
            {
              field: 'year',
              name: '年份',
              values: [
                { keyword: '-1', name: '全部' },
                { keyword: '[2025,2026)', name: '2025' },
              ],
            },
          ],
        },
      });
    }
    if (p === '/pgc/season/index/result') {
      const page = Number(qs.page || 1);
      const isSciFi = qs.style_id === '10023';
      if (isSciFi && page === 1) {
        return json({
          code: 0,
          data: {
            has_next: 1,
            list: [
              {
                season_id: 50001,
                title: '星际动画第1季',
                cover: 'https://i0.hdslb.com/bfs/bangumi/50001.jpg',
                score: '9.8分',
                order: '9.8分',
                index_show: '全12话',
                badge: '独家',
              },
            ],
          },
        });
      }
      if (isSciFi && page === 2) {
        return json({
          code: 0,
          data: {
            has_next: 0,
            list: [
              {
                season_id: 50002,
                title: '星际动画第2季',
                cover: 'https://i0.hdslb.com/bfs/bangumi/50002.jpg',
                score: '9.6分',
                index_show: '全12话',
              },
            ],
          },
        });
      }
      return json({
        code: 0,
        data: {
          has_next: 0,
          list: [
            {
              season_id: 50099,
              title: '奇幻动画番外',
              cover: 'https://i0.hdslb.com/bfs/bangumi/50099.jpg',
              score: '8.9分',
              index_show: '全6话',
            },
          ],
        },
      });
    }
    if (p === '/x/web-interface/wbi/search/type') {
      assert.ok(qs.w_rid && qs.wts, 'WBI signature required');
      const isLongTech = qs.order === 'click' && qs.duration === '2' && qs.tids === '188';
      return json({
        code: 0,
        data: {
          numPages: isLongTech ? 2 : 1,
          result: [
            {
              bvid: isLongTech ? (qs.page === '2' ? 'BV1TechP200001' : 'BV1TechP100001') : 'BV1General0001',
              title: isLongTech ? `科技长视频 P${qs.page}` : '综合视频',
              author: '科学频道',
              duration: '18:20',
              pic: 'https://i0.hdslb.com/bfs/archive/tech.jpg',
            },
          ],
        },
      });
    }
    if (p === '/x/web-interface/view') {
      const bvid = qs.bvid;
      const hit = BILI_FIXTURES.views[bvid];
      if (hit) return json(hit);
      return json({
        code: 0,
        data: {
          aid: 990001,
          bvid: bvid || ids.singleBvid,
          cid: 770501,
          videos: 1,
          tid: 188,
          tname: '科技',
          pic: 'https://i0.hdslb.com/bfs/archive/rec.jpg',
          title: `示例视频 ${bvid}`,
          pubdate: 1700000000,
          desc: '离线测试视频',
          duration: 600,
          owner: { mid: 42, name: '科学频道' },
          stat: { view: 12000, danmaku: 150, like: 800 },
          pages: [{ cid: 770501, page: 1, part: '正片', duration: 600 }],
        },
      });
    }
    if (p === '/x/player/wbi/playurl') return json(BILI_FIXTURES.ugcPlayurl);
    if (p === '/x/player/wbi/v2') return json({ code: 0, data: { subtitle: { subtitles: [] } } });
    if (p === '/x/v2/dm/web/seg.so') {
      return { status: 200, headers: { 'content-type': 'application/octet-stream' }, setCookies: [], body: Buffer.alloc(0) };
    }
    if (p === '/xlive/web-interface/v1/second/getList') return json({ code: 0, data: { list: [], has_more: 0 } });
    if (p === '/x/web-interface/archive/related') return json(BILI_FIXTURES.related);
    if (p === '/pgc/view/web/season') return json(BILI_FIXTURES.season);
    if (p === '/x/web-interface/index/top/feed/rcmd') return json(BILI_FIXTURES.recommend);
    if (p === '/x/web-interface/popular') return json(BILI_FIXTURES.popular);
    if (p === '/x/web-interface/ranking/v2') return json(BILI_FIXTURES.ranking);
    if (p === '/pgc/web/rank/list') return json(BILI_FIXTURES.pgcRank);
    if (p === '/x/passport-login/web/qrcode/generate') {
      return json({ code: 0, data: { url: 'https://passport.bilibili.com/h5-app/passport/login/scan?navhide=1&qrcode_key=testkey', qrcode_key: 'testkey' } });
    }
    if (p === '/x/passport-login/web/qrcode/poll') {
      return json({ code: 0, data: { code: 86101, message: '未扫码' } });
    }
    if (p === '/main/suggest') return json({ result: { tag: [{ value: '科幻电影' }] } });
    return json({ code: -404, message: `unhandled ${p}` });
  };

  const chk = await checkPlugin(BILI_PLUGIN_DIR, {
    offline: true,
    filterCategoryId: 'bangumi',
    probeQuery: '科幻',
    dnsResolver: async () => ['104.16.0.1'],
    transportOverride: transport,
  });
  assert.equal(chk.ok, true, `bilibili offline v1.1 checkPlugin failed: ${chk.errors.join('; ')}`);

  const host = new QuickJsPluginHost({
    manifest: loaded.manifest,
    mainJs: loaded.mainJs,
    locale: loaded.locale,
    storage: new PluginStorage(),
    dnsResolver: async () => ['104.16.0.1'],
    transportOverride: transport,
    logSink: () => {},
  });

  try {
    // 1. PGC dynamic condition + index browse (page 1 -> page 2) + filter changes IDs
    const pgcFl = await host.invoke('filters', { categoryId: 'bangumi' });
    assert.equal(validateProtocolType('FiltersResult', pgcFl).valid, true);
    assert.ok(pgcFl.sorts.some((s) => s.value === '4'));
    assert.ok(pgcFl.filters.some((g) => g.key === 'style_id'));

    const p1 = await host.invoke('browse', {
      categoryId: 'bangumi',
      sort: '4',
      filters: { style_id: '10023', area: '2', is_finish: '1', season_status: '1', year: '2025' },
    });
    assert.deepEqual(p1.items.map((i) => i.id), ['ss:50001']);
    assert.equal(p1.next, '2');

    const p2 = await host.invoke('browse', {
      categoryId: 'bangumi',
      cursor: p1.next,
      sort: '4',
      filters: { style_id: '10023', area: '2', is_finish: '1', season_status: '1', year: '2025' },
    });
    assert.deepEqual(p2.items.map((i) => i.id), ['ss:50002']);
    assert.equal(p2.next, null);

    const alt = await host.invoke('browse', {
      categoryId: 'bangumi',
      sort: '3',
      filters: { style_id: '10016' },
    });
    assert.deepEqual(alt.items.map((i) => i.id), ['ss:50099']);

    const pgcReq = recorded.find((r) => r.path === '/pgc/season/index/result' && r.query.style_id === '10023');
    assert.equal(pgcReq.query.order, '4');
    assert.equal(pgcReq.query.area, '2');
    assert.equal(pgcReq.query.is_finish, '1');
    assert.equal(pgcReq.query.season_status, '1');
    assert.equal(pgcReq.query.year, '[2025,2026)');

    // 2. Global search filters (order + duration + tids) + page 2 progression
    const rootFl = await host.invoke('filters', { categoryId: '' });
    assert.equal(rootFl.supportsSearchWithFilters, true);
    assert.ok(rootFl.sorts.some((s) => s.value === 'click'));
    assert.ok(rootFl.filters.some((g) => g.key === 'duration'));

    const sr1 = await host.invoke('search', {
      query: '科幻',
      sort: 'click',
      filters: { duration: '2', tids: '188' },
    });
    assert.deepEqual(sr1.items.map((i) => i.id), ['v:BV1TechP100001']);
    assert.equal(sr1.next, '2');
    const sr2 = await host.invoke('search', {
      query: '科幻',
      cursor: sr1.next,
      sort: 'click',
      filters: { duration: '2', tids: '188' },
    });
    assert.deepEqual(sr2.items.map((i) => i.id), ['v:BV1TechP200001']);

    const srDefault = await host.invoke('search', { query: '科幻' });
    assert.deepEqual(srDefault.items.map((i) => i.id), ['v:BV1General0001']);

    // 3. Detail action chips for UP + region + PGC styles
    const ugcDet = await host.invoke('detail', { itemId: `v:${ids.singleBvid}` });
    assert.equal(validateProtocolType('Item', ugcDet).valid, true);
    assert.equal(ugcDet.people[0].action.kind, 'search');
    assert.equal(ugcDet.people[0].action.query, ugcDet.people[0].name);
    assert.ok(Array.isArray(ugcDet.tags) && ugcDet.tags.length > 0);
    assert.ok(ugcDet.tags[0].action && (ugcDet.tags[0].action.kind === 'browse' || ugcDet.tags[0].action.kind === 'search'));

    const pgcDet = await host.invoke('detail', { itemId: `ss:${ids.seasonId}` });
    assert.equal(validateProtocolType('Item', pgcDet).valid, true);
    if (pgcDet.genres && pgcDet.genres.length > 0) {
      assert.equal(pgcDet.tags.length, pgcDet.genres.length);
      assert.equal(pgcDet.tags[0].action.kind, 'search');
    }
  } finally {
    await host.dispose();
  }
});

test('V5 regression: invalid/missing explicit video page throws NotFound and same-BV UGC season uses real page IDs', async () => {
  const loaded = await loadPluginSource(BILI_PLUGIN_DIR);
  const bvidMulti = 'BV1SintelP1234';
  const bvidNext = 'BV1TearsP56789';
  const transport = async ({ url }) => {
    const p = url.pathname;
    const json = (obj) => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      setCookies: [],
      body: Buffer.from(JSON.stringify(obj), 'utf8'),
    });
    if (p === '/x/web-interface/nav') {
      return json({
        code: 0,
        data: {
          isLogin: false,
          wbi_img: {
            img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
            sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png',
          },
        },
      });
    }
    if (p === '/x/web-interface/view') {
      return json({
        code: 0,
        data: {
          aid: 1001,
          bvid: bvidMulti,
          cid: 2001,
          title: 'Sintel Open Movie Anthology',
          duration: 900,
          owner: { name: 'Blender Studio', face: '' },
          tname: '短片',
          pubdate: 1700000000,
          desc: 'Open movie multi-part test fixture',
          pic: 'https://i0.hdslb.com/bfs/archive/sintel.jpg',
          stat: { view: 12000, danmaku: 100, like: 500 },
          pages: [
            { page: 1, cid: 2001, duration: 450, part: 'Part 1 Opening' },
            { page: 2, cid: 2002, duration: 450, part: 'Part 2 Finale' },
          ],
          ugc_season: {
            sections: [
              {
                episodes: [
                  { bvid: bvidMulti, cid: 2001, title: 'Sintel Part 1', page: { page: 1, cid: 2001, duration: 450 } },
                  { bvid: bvidMulti, cid: 2002, title: 'Sintel Part 2', page: { page: 2, cid: 2002, duration: 450 } },
                  { bvid: bvidNext, cid: 3001, title: 'Tears of Steel', arc: { bvid: bvidNext, duration: 734 } },
                ],
              },
            ],
          },
        },
      });
    }
    if (p === '/x/player/wbi/playurl' || p === '/x/player/playurl') {
      const cid = Number(url.searchParams.get('cid'));
      return json({
        code: 0,
        data: {
          quality: 80,
          timelength: 450000,
          accept_quality: [80],
          accept_description: ['1080P 高清'],
          durl: [{ url: `https://cdn.example.invalid/stream-${cid}.mp4`, size: 123456 }],
        },
      });
    }
    if (p === '/x/web-interface/archive/related') return json({ code: 0, data: [] });
    return json({ code: -404, message: `unhandled ${p}` });
  };

  const host = new QuickJsPluginHost({
    manifest: loaded.manifest,
    mainJs: loaded.mainJs,
    locale: loaded.locale,
    storage: new PluginStorage(),
    dnsResolver: async () => ['104.16.0.1'],
    transportOverride: transport,
    logSink: () => {},
  });

  try {
    // Valid explicit pages resolve to exact CIDs
    const playP2 = await host.invoke('playback', { itemId: `v:${bvidMulti}:2` });
    assert.ok(String(playP2.url || '').includes('stream-2002.mp4'), 'explicit P2 must play cid 2002');
    assert.equal(playP2.next, `v:${bvidNext}`, 'next after P2 in same-BV UGC season advances to next BV');

    // Detail on bare BV lists distinct season episodes with real page IDs for repeated BV
    const det = await host.invoke('detail', { itemId: `v:${bvidMulti}` });
    assert.deepEqual(
      det.episodes.map((e) => e.id),
      [`v:${bvidMulti}:1`, `v:${bvidMulti}:2`],
      'multi-part pages keep real page IDs',
    );

    // Invalid / missing explicit page numbers MUST throw NotFound (never fall back to pages[0])
    for (const badId of [`v:${bvidMulti}:99`, `v:${bvidMulti}:0`, `v:${bvidMulti}:abc`]) {
      await assert.rejects(
        () => host.invoke('playback', { itemId: badId }),
        (err) => err && (err.code === 'NotFound' || /NotFound|找不到/.test(String(err.message))),
        `playback(${badId}) must reject with NotFound instead of falling back to P1`,
      );
      await assert.rejects(
        () => host.invoke('detail', { itemId: badId }),
        (err) => err && (err.code === 'NotFound' || /NotFound|找不到/.test(String(err.message))),
        `detail(${badId}) must reject with NotFound instead of falling back to P1`,
      );
    }
  } finally {
    await host.dispose();
  }
});

test('bilibili v2.2: bili_ticket HMAC-SHA256, search/all/v2 + media_ft + direct jumps, 6 PGC incl. variety, curated UGC & weekly/precious/follow', async () => {
  const loaded = await loadPluginSource(BILI_PLUGIN_DIR);
  const calls = [];
  let ticketCalls = 0;
  let force412Once = false;
  let forceCode352Once = false;

  const json = (data, status = 200) => ({
    status,
    headers: { 'content-type': 'application/json' },
    setCookies: [],
    body: Buffer.from(JSON.stringify(data), 'utf8'),
  });

  const storage = new PluginStorage();
  storage.set('session', {
    sessdata: 'fake%2Csession%2Cdata*11',
    biliJct: 'fakecsrf',
    mid: '123456789',
    savedAt: Date.now(),
  });

  const transport = async ({ url, method, headers }) => {
    const p = url.pathname;
    const qs = Object.fromEntries(url.searchParams.entries());
    calls.push({ host: url.hostname, method, path: p, query: qs, headers });

    if (url.hostname === 'b23.tv') {
      assert.equal(url.protocol, 'https:', 'b23.tv short link must be upgraded to https:// before ctx.fetch');
      return {
        status: 302,
        headers: { location: 'https://www.bilibili.com/video/BV1DrctShrt1' },
        setCookies: [],
        body: Buffer.alloc(0),
      };
    }
    if (p === '/x/frontend/finger/spi') {
      return json({ code: 0, data: { b_3: 'B3-V22', b_4: 'B4-V22' } });
    }
    if (p === '/bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket') {
      ticketCalls += 1;
      assert.equal(method, 'POST');
      assert.equal(qs.key_id, 'ec02');
      const ts = qs['context[ts]'];
      const expectedHex = crypto.createHmac('sha256', 'XgwSnGZ1p').update(`ts${ts}`).digest('hex');
      assert.equal(qs.hexsign, expectedHex, 'GenWebTicket hexsign must match HMAC-SHA256(XgwSnGZ1p, ts+timestamp)');
      return json({
        code: 0,
        data: {
          ticket: `TICKET-V22-VALID-${ticketCalls}`,
          ttl: 259200,
          nav: {
            img: 'https://i0.hdslb.com/bfs/wbi/0123456789abcdef0123456789abcdef.png',
            sub: 'https://i0.hdslb.com/bfs/wbi/fedcba9876543210fedcba9876543210.png',
          },
        },
      });
    }
    if (p === '/x/web-interface/nav') return json(BILI_FIXTURES.navLoggedIn);
    if (p === '/x/web-interface/wbi/search/all/v2') {
      if (force412Once) {
        force412Once = false;
        return json({ code: -412, message: 'risk control' }, 412);
      }
      if (forceCode352Once) {
        forceCode352Once = false;
        return json({ code: -352, message: 'risk control 352' }, 200);
      }
      assert.ok(qs.w_rid && qs.wts, 'search/all/v2 must be WBI signed');
      assert.equal(headers.Origin, 'https://search.bilibili.com');
      assert.ok(String(headers.Referer || '').startsWith('https://search.bilibili.com/'));
      assert.ok(String(headers.Cookie || '').includes(`bili_ticket=TICKET-V22-VALID-${ticketCalls}`));
      return json({
        code: 0,
        data: {
          numPages: 2,
          result: [
            {
              result_type: 'media_ft',
              data: [{
                season_id: 44847,
                season_type: 2,
                season_type_name: '电影',
                title: '<em class="keyword">流浪地球</em>2',
                areas: '中国大陆',
                index_show: '正片',
                cover: 'https://i0.hdslb.com/bfs/bangumi/44847.jpg',
                media_score: { score: 9.8 },
              }],
            },
            {
              result_type: 'video',
              data: [{
                bvid: 'BV1RecapClip01',
                title: '10分钟看完<em class="keyword">流浪地球</em>2',
                author: '电影解说',
                duration: '10:00',
                pic: 'https://i0.hdslb.com/bfs/archive/recap.jpg',
              }],
            },
          ],
        },
      });
    }
    if (p === '/x/web-interface/wbi/search/type') {
      assert.ok(qs.w_rid && qs.wts);
      assert.equal(headers.Origin, 'https://search.bilibili.com');
      if (qs.search_type === 'media_ft') {
        return json({
          code: 0,
          data: {
            numPages: 1,
            result: [
              {
                season_id: 28585,
                season_type: 2,
                season_type_name: '电影',
                title: '<em class="keyword">星际穿越</em>',
                cover: 'https://i0.hdslb.com/bfs/bangumi/28585.jpg',
                media_score: { score: 9.9 },
              },
              {
                season_id: 24053,
                season_type: 5,
                season_type_name: '电视剧',
                title: '非自然死亡',
                cover: 'https://i0.hdslb.com/bfs/bangumi/24053.jpg',
                media_score: { score: 9.8 },
              },
            ],
          },
        });
      }
      if (qs.search_type === 'media_bangumi') {
        return json({
          code: 0,
          data: {
            numPages: 1,
            result: [{
              season_id: 28747,
              season_type: 4,
              season_type_name: '国创',
              title: '凡人修仙传',
              cover: 'https://i0.hdslb.com/bfs/bangumi/28747.jpg',
              media_score: { score: 9.7 },
            }],
          },
        });
      }
      if (qs.search_type === 'bili_user') {
        return json({
          code: 0,
          data: {
            numPages: 1,
            result: [{
              mid: 946974,
              uname: '影视飓风',
              fans: 12000000,
              res: [{
                bvid: 'BV1Storm4K0001',
                title: '我们拍到了4K HDR极光',
                duration: '12:30',
                pic: 'https://i0.hdslb.com/bfs/archive/storm.jpg',
              }],
            }],
          },
        });
      }
      return json({
        code: 0,
        data: {
          numPages: 1,
          result: [{
            bvid: 'BV1VidFilter01',
            title: `视频搜索 tid=${qs.tids || '0'}`,
            author: '科技频道',
            duration: '08:15',
            pic: 'https://i0.hdslb.com/bfs/archive/v.jpg',
          }],
        },
      });
    }
    if (p === '/x/web-interface/view') {
      const bvid = qs.bvid || (qs.aid === '170001' ? 'BV17x411w7KC' : 'BV1DrctShrt1');
      return json({
        code: 0,
        data: {
          aid: Number(qs.aid || 170001),
          bvid,
          cid: 279786,
          tid: 181,
          tname: '影视',
          title: `直达视频 ${bvid}`,
          duration: 320,
          owner: { mid: 1, name: '直达UP主' },
          stat: { view: 99999, danmaku: 500, like: 3000 },
          pic: 'https://i0.hdslb.com/bfs/archive/direct.jpg',
          pages: [{ page: 1, cid: 279786, duration: 320, part: '正片' }],
        },
      });
    }
    if (p === '/pgc/view/web/season') {
      const sid = Number(qs.season_id || 44847);
      return json({
        code: 0,
        result: {
          season_id: sid,
          type: sid === 44847 ? 2 : 1,
          title: sid === 44847 ? '流浪地球2' : '番剧直达',
          cover: 'https://i0.hdslb.com/bfs/bangumi/movie.jpg',
          evaluate: '正版4K电影',
          rating: { score: 9.8 },
          styles: ['科幻'],
          areas: [{ name: '中国大陆' }],
          publish: { pub_time: '2023-01-22 00:00:00', is_finish: 1 },
          seasons: [{ season_id: sid, season_title: '正片' }],
          episodes: [{ ep_id: 744327, aid: 100, bvid: 'BV1Movie00001', cid: 200, title: '正片', duration: 10380000 }],
        },
      });
    }
    if (p === '/pgc/season/index/condition') {
      return json({
        code: 0,
        data: {
          order: [{ field: 3, name: '追剧人数' }, { field: 4, name: '最高评分' }],
          filter: [{ field: 'area', name: '地区', values: [{ keyword: '-1', name: '全部' }, { keyword: '1', name: '中国大陆' }] }],
        },
      });
    }
    if (p === '/pgc/season/index/result') {
      const st = Number(qs.season_type || 7);
      return json({
        code: 0,
        data: {
          has_next: 1,
          list: [{
            season_id: 70000 + st,
            title: st === 7 ? '2026最美的夜跨年晚会' : `PGC类型${st}剧集`,
            cover: 'https://i0.hdslb.com/bfs/bangumi/var.jpg',
            score: '9.5分',
            index_show: '全12期',
          }],
        },
      });
    }
    if (p === '/pgc/season/rank/web/list') {
      const st = Number(qs.season_type || 7);
      return json({
        code: 0,
        data: {
          list: [{
            season_id: 80000 + st,
            title: `热播榜 st=${st}`,
            cover: 'https://i0.hdslb.com/bfs/bangumi/rk.jpg',
            rating: '9.6分',
            badge: '会员专享',
          }],
        },
      });
    }
    if (p === '/x/web-interface/ranking/v2') {
      return json({
        code: 0,
        data: {
          list: [{
            bvid: `BV1RankRid${String(qs.rid || '0').padStart(4, '0')}`,
            title: `精选分区榜 rid=${qs.rid}`,
            author: '热榜UP',
            duration: 600,
            pic: 'https://i0.hdslb.com/bfs/archive/rk.jpg',
          }],
        },
      });
    }
    if (p === '/x/web-interface/region/feed/rcmd') {
      return json({
        code: 0,
        data: {
          archives: [{
            bvid: `BV1Rcmd${qs.from_region}P${qs.display_id}`,
            title: `分区推荐 from=${qs.from_region}`,
            author: { mid: 42, name: '对象作者名' },
            duration: 555,
            cover: 'https://i0.hdslb.com/bfs/archive/rcmd.jpg',
            goto: 'av',
          }],
        },
      });
    }
    if (p === '/x/web-interface/newlist_rank') {
      return json({
        code: 0,
        data: {
          numPages: 5,
          result: [{
            bvid: `BV1Leaf${qs.cate_id}P${qs.page}`,
            title: `子分区热榜 cate=${qs.cate_id} order=${qs.order}`,
            author: '影评UP',
            duration: 720,
            pubdate: '2026-11-15 12:00:00',
            senddate: 1794744000,
            pic: '//i0.hdslb.com/bfs/archive/leaf.jpg',
          }],
        },
      });
    }
    if (p === '/x/web-interface/popular/series/list') {
      return json({ code: 0, data: { list: [{ number: 401, name: '第401期', subject: '本周精选' }] } });
    }
    if (p === '/x/web-interface/popular/series/one') {
      return json({
        code: 0,
        data: { list: [{ bvid: 'BV1Weekly401A', title: '每周必看第401期第1名', owner: { name: '每周UP' }, duration: 480, pic: 'https://i0.hdslb.com/bfs/archive/w.jpg' }] },
      });
    }
    if (p === '/x/web-interface/popular/precious') {
      return json({
        code: 0,
        data: { list: [{ bvid: 'BV1Precious01', title: '入站必刷镇站之宝', owner: { name: '经典UP' }, duration: 900, pic: 'https://i0.hdslb.com/bfs/archive/p.jpg' }] },
      });
    }
    if (p === '/x/space/bangumi/follow/list') {
      return json({
        code: 0,
        data: {
          total: 1,
          list: [{ season_id: 33300 + Number(qs.type), season_type: Number(qs.type) === 2 ? 2 : 1, title: `我的追番追剧 type=${qs.type}`, cover: 'https://i0.hdslb.com/bfs/bangumi/f.jpg', progress: '看到第3话' }],
        },
      });
    }
    if (p === '/x/web-interface/newlist') {
      throw new Error('Raw parent /x/web-interface/newlist must NEVER be called!');
    }
    return json({ code: -404, message: `unhandled ${p}` });
  };

  const host = new QuickJsPluginHost({
    manifest: loaded.manifest,
    mainJs: loaded.mainJs,
    locale: loaded.locale,
    storage,
    dnsResolver: async () => ['104.16.0.1'],
    transportOverride: transport,
    logSink: () => {},
  });

  try {
    // 1. Comprehensive search puts licensed media_ft movie at #1, injects HMAC-SHA256 bili_ticket & caches it in storage
    const allRes = await host.invoke('search', { query: '流浪地球' });
    assert.equal(validateProtocolType('ItemPage', allRes).valid, true);
    assert.equal(allRes.items[0].id, 'ss:44847');
    assert.equal(allRes.items[0].kind, 'movie');
    assert.equal(allRes.items[1].id, 'v:BV1RecapClip01');
    assert.equal(ticketCalls, 1, 'GenWebTicket must be called once and cached');
    assert.equal(storage.get('bili_ticket')?.ticket, 'TICKET-V22-VALID-1');

    // 2. kind=movie filters strictly to media_ft movies (season_type=2); kind=series merges media_bangumi + non-movie media_ft
    const movieRes = await host.invoke('search', { query: '星际穿越', kind: 'movie' });
    assert.deepEqual(movieRes.items.map((i) => [i.id, i.kind]), [['ss:28585', 'movie']]);
    const seriesRes = await host.invoke('search', { query: '凡人', kind: 'series' });
    assert.deepEqual(seriesRes.items.map((i) => i.id), ['ss:28747', 'ss:24053']);
    const userRes = await host.invoke('search', { query: '影视飓风', filters: { search_type: 'bili_user' } });
    assert.equal(userRes.items[0].id, 'v:BV1Storm4K0001');
    assert.ok(userRes.items[0].subtitle.includes('影视飓风'));

    // 3. Direct BV / av / ss / ep / b23.tv jump
    const bvRes = await host.invoke('search', { query: 'BV1DrctShrt1' });
    assert.equal(bvRes.items[0].id, 'v:BV1DrctShrt1');
    const avRes = await host.invoke('search', { query: 'av170001' });
    assert.equal(avRes.items[0].id, 'v:BV17x411w7KC');
    const ssRes = await host.invoke('search', { query: 'ss44847' });
    assert.equal(ssRes.items[0].id, 'ss:44847');
    assert.equal(ssRes.items[0].kind, 'movie');
    const epRes = await host.invoke('search', { query: 'ep744327' });
    assert.equal(epRes.items[0].id, 'ep:744327');
    const b23Res = await host.invoke('search', { query: 'http://b23.tv/abc123' });
    assert.equal(b23Res.items[0].id, 'v:BV1DrctShrt1');

    // Single-film PGC movie detail resolves to kind='movie' directly
    const movieDet = await host.invoke('detail', { itemId: 'ss:44847' });
    assert.equal(validateProtocolType('Item', movieDet).valid, true);
    assert.equal(movieDet.kind, 'movie');
    assert.equal(movieDet.durationMs, 10380000);

    // 4. All 6 PGC channels including variety (7), plus legacy region:71 -> PGC variety redirect
    const cats = await host.invoke('categories');
    assert.equal(validateProtocolType('CategoriesResult', cats).valid, true);
    for (const id of ['bangumi', 'guochuang', 'movie', 'tv', 'doc', 'variety', 'weekly', 'precious', 'follow_bangumi', 'follow_cinema', 'region:181', 'region:211']) {
      assert.ok(cats.some((c) => c.id === id), `categories must include ${id}`);
    }
    const varietyPage = await host.invoke('browse', { categoryId: 'variety' });
    assert.equal(varietyPage.items[0].id, 'ss:70007');
    const legacy71 = await host.invoke('browse', { categoryId: 'region:71' });
    assert.equal(legacy71.items[0].id, 'ss:70007', 'legacy region:71 must redirect cleanly to PGC variety');

    // 5. Curated UGC partition (region:181 影视): ranking/v2 -> region/feed/rcmd (handles object author!), sub_rid -> newlist_rank
    const cineFl = await host.invoke('filters', { categoryId: 'region:181' });
    assert.equal(validateProtocolType('FiltersResult', cineFl).valid, true);
    assert.equal(cineFl.supportsBrowseQuery, true);
    assert.ok(cineFl.filters.some((g) => g.key === 'sub_rid' && g.options.some((o) => o.value === '182')));

    const cineRank = await host.invoke('browse', { categoryId: 'region:181' });
    assert.equal(cineRank.items[0].id, 'v:BV1RankRid1001');
    assert.equal(cineRank.next, 'rcmd:1');
    const cineRcmd = await host.invoke('browse', { categoryId: 'region:181', cursor: 'rcmd:1' });
    assert.equal(cineRcmd.items[0].id, 'v:BV1Rcmd1001P1');
    assert.equal(cineRcmd.items[0].subtitle, '对象作者名', 'object author from region/feed/rcmd must map cleanly without [object Object]');
    const cineLeaf = await host.invoke('browse', { categoryId: 'region:181', sort: 'click', filters: { sub_rid: '182' } });
    assert.equal(cineLeaf.items[0].id, 'v:BV1Leaf182P1');
    assert.equal(cineLeaf.items[0].year, 2026);
    const cineInlineSearch = await host.invoke('browse', { categoryId: 'region:181', query: '解说' });
    assert.equal(cineInlineSearch.items[0].title, '视频搜索 tid=181');
    const cineSubInlineSearch = await host.invoke('browse', {
      categoryId: 'region:181',
      query: '解说',
      filters: { sub_rid: '182' },
    });
    assert.equal(cineSubInlineSearch.items[0].title, '视频搜索 tid=182');

    // 5b. Non-filterable browse categories must NOT expose fake global search sorts/filters (F2 regression)
    const rootSearchFl = await host.invoke('filters', { categoryId: '' });
    assert.equal(rootSearchFl.supportsSearchWithFilters, true);
    assert.ok(rootSearchFl.sorts.length >= 5 && rootSearchFl.filters.length >= 3);
    for (const catId of ['popular', 'recommend', 'precious', 'ranking', 'history', 'dynamic', 'watchlater', 'follow_bangumi', 'follow_cinema', 'favs']) {
      const fl = await host.invoke('filters', { categoryId: catId });
      assert.equal(validateProtocolType('FiltersResult', fl).valid, true);
      assert.deepEqual(fl.sorts, [], `${catId} must not render dead sort controls`);
      assert.deepEqual(fl.filters, [], `${catId} must not render dead filter controls`);
      assert.equal(fl.supportsSearchWithFilters, false);
      assert.equal(fl.supportsBrowseQuery, true);
      assert.equal(fl.supportsHideWatched, catId !== 'favs');
    }

    // 6. Weekly, precious, follow_bangumi, follow_cinema
    const wk = await host.invoke('browse', { categoryId: 'weekly' });
    assert.equal(wk.items[0].id, 'v:BV1Weekly401A');
    const pr = await host.invoke('browse', { categoryId: 'precious' });
    assert.equal(pr.items[0].id, 'v:BV1Precious01');
    const fb = await host.invoke('browse', { categoryId: 'follow_bangumi' });
    assert.equal(fb.items[0].id, 'ss:33301');
    const fc = await host.invoke('browse', { categoryId: 'follow_cinema' });
    assert.equal(fc.items[0].id, 'ss:33302');
    assert.equal(fc.items[0].kind, 'movie');

    // bili_ticket reused across all normal calls without refetching
    assert.equal(ticketCalls, 1);

    // 7. Risk-control 412 and -352 MUST purge/bypass persisted bili_ticket and mint a fresh one (F3 regression)
    force412Once = true;
    await assert.rejects(
      () => host.invoke('search', { query: '流浪地球' }),
      (err) => err && (err.code === 'RateLimited' || /RateLimited|风控/.test(String(err.message))),
    );
    assert.equal(storage.get('bili_ticket'), null, 'HTTP 412 must purge persisted bili_ticket');
    const after412 = await host.invoke('search', { query: '流浪地球' });
    assert.equal(after412.items[0].id, 'ss:44847');
    assert.equal(ticketCalls, 2, 'request after HTTP 412 must re-mint bili_ticket');
    assert.equal(storage.get('bili_ticket')?.ticket, 'TICKET-V22-VALID-2');

    forceCode352Once = true;
    await assert.rejects(
      () => host.invoke('search', { query: '流浪地球' }),
      (err) => err && (err.code === 'RateLimited' || /RateLimited|风控/.test(String(err.message))),
    );
    const after352 = await host.invoke('search', { query: '流浪地球' });
    assert.equal(after352.items[0].id, 'ss:44847');
    assert.equal(ticketCalls, 3, 'request after code -352 must bypass persisted bili_ticket and re-mint');
    assert.equal(storage.get('bili_ticket')?.ticket, 'TICKET-V22-VALID-3');
  } finally {
    await host.dispose();
  }
});


