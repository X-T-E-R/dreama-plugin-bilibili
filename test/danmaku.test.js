// Offline QuickJS tests for segmented protobuf danmaku (/x/v2/dm/web/seg.so).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BILI_PLUGIN_DIR = path.resolve(__dirname, '..');
const KIT_DIR = path.resolve(process.env.PLUGIN_KIT_DIR ?? path.join(BILI_PLUGIN_DIR, '../dreama/tools/plugin-kit'));
const kit = (m) => import(pathToFileURL(path.join(KIT_DIR, 'src', m)).href);
const { loadPluginSource } = await kit('check.js');
const { PluginCallError, QuickJsPluginHost } = await kit('runtime.js');
const { PluginStorage } = await kit('storage.js');
const { validateProtocolType } = await kit('schema.js');
const BILI_FIXTURES = JSON.parse(
  fs.readFileSync(path.join(BILI_PLUGIN_DIR, 'fixtures/recorded-responses.json'), 'utf8'),
);

function encodeVarint(value) {
  let v = BigInt(value);
  const bytes = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    bytes.push(b);
  } while (v > 0n);
  return Buffer.from(bytes);
}

function fieldVarint(fieldNum, value) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 0), encodeVarint(value)]);
}

function fieldBytes(fieldNum, buf) {
  const payload = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8');
  return Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(payload.length), payload]);
}

function encodeDanmakuElem({ id = null, progress = 0, mode = 1, color = undefined, content = '', extra = [] }) {
  const parts = [];
  if (id !== null) parts.push(fieldVarint(1, id));
  parts.push(fieldVarint(2, progress));
  parts.push(fieldVarint(3, mode));
  if (color !== undefined) parts.push(fieldVarint(5, color));
  if (content !== undefined) parts.push(fieldBytes(7, content));
  for (const raw of extra) parts.push(raw);
  return Buffer.concat(parts);
}

function encodeDmSegReply(elems, extraTop = []) {
  const parts = elems.map((e) => fieldBytes(1, encodeDanmakuElem(e)));
  for (const raw of extraTop) parts.push(raw);
  return Buffer.concat(parts);
}

async function createHost(segHandler) {
  const loaded = await loadPluginSource(BILI_PLUGIN_DIR);
  const segCalls = [];
  const host = new QuickJsPluginHost({
    manifest: loaded.manifest,
    mainJs: loaded.mainJs,
    locale: loaded.locale,
    storage: new PluginStorage(),
    config: { quality: 'auto' },
    device: {
      appVersion: '1.0.0',
      locale: 'zh-CN',
      model: 'depth3d-kit',
      maxWidth: 3840,
      maxHeight: 2160,
      codecs: ['avc'],
      hdr: false,
    },
    dnsResolver: async () => ['104.16.0.1'],
    transportOverride: async ({ url }) => {
      const p = url.pathname;
      const qs = url.searchParams;
      const json = (data, status = 200) => ({
        status,
        headers: { 'content-type': 'application/json' },
        setCookies: [],
        body: Buffer.from(JSON.stringify(data), 'utf8'),
      });
      if (p === '/x/web-interface/view') {
        const bvid = qs.get('bvid');
        return json(BILI_FIXTURES.views[bvid] || BILI_FIXTURES.notFound);
      }
      if (p === '/x/v2/dm/web/seg.so') {
        const oid = Number(qs.get('oid'));
        const segIdx = Number(qs.get('segment_index'));
        segCalls.push({ oid, segIdx, type: qs.get('type') });
        return segHandler({ oid, segIdx });
      }
      return json({ code: -404, message: `unexpected ${p}` });
    },
    logSink: () => {},
  });
  return { host, segCalls };
}

test('seg.so danmaku decodes CJK/ASCII, preserves black #000000, skips unknown fields & unsupported modes, spans boundaries, and caches segments', async () => {
  const unknownFixed64 = Buffer.concat([encodeVarint((14 << 3) | 1), Buffer.alloc(8, 0xaa)]);
  const unknownFixed32 = Buffer.concat([encodeVarint((15 << 3) | 5), Buffer.alloc(4, 0x55)]);
  const unknownBytes = fieldBytes(16, 'ignored-unknown-field');

  const seg1 = encodeDmSegReply(
    [
      {
        id: 1500000000000000001n,
        progress: 12000,
        mode: 1,
        color: 0,
        content: '黑色弹幕 Black',
        extra: [unknownFixed64, unknownFixed32, unknownBytes],
      },
      { progress: 5000, mode: 5, color: 0x33aaff, content: '顶部字幕 Top' },
      { progress: 30000, mode: 4, content: '底部默认白 Bottom' },
      { progress: 15000, mode: 7, color: 0xff0000, content: '高级代码弹幕应忽略' },
      { progress: 16000, mode: 8, color: 0x00ff00, content: '脚本弹幕应忽略' },
      { progress: 60000, mode: 1, color: 0x112233, content: '下一60s窗首条' },
      { progress: 359500, mode: 1, color: 0xabcdef, content: '跨段前 359.5s' },
    ],
    [fieldVarint(2, 0), fieldBytes(9, 'top-level-unknown')],
  );
  const seg2 = encodeDmSegReply([
    { progress: 360200, mode: 5, color: 0, content: '跨段后 360.2s' },
    { progress: 361000, mode: 1, color: 0xffffff, content: '窗口右开边界应排除' },
  ]);

  const { host, segCalls } = await createHost(({ segIdx }) => {
    const body = segIdx === 1 ? seg1 : segIdx === 2 ? seg2 : Buffer.alloc(0);
    return {
      status: 200,
      headers: { 'content-type': 'application/octet-stream' },
      setCookies: [],
      body,
    };
  });

  const itemId = `v:${BILI_FIXTURES._meta.ids.singleBvid}`;
  try {
    // Window [0, 60_000): sorted by timeMs, black color preserved, unsupported modes skipped, right-exclusive
    const w0 = await host.invoke('danmaku', { itemId, fromMs: 0, toMs: 60000 });
    assert.equal(validateProtocolType('DanmakuResult', w0).valid, true);
    assert.deepEqual(w0, [
      { timeMs: 5000, text: '顶部字幕 Top', color: '#33AAFF', mode: 'top' },
      { timeMs: 12000, text: '黑色弹幕 Black', color: '#000000', mode: 'scroll' },
      { timeMs: 30000, text: '底部默认白 Bottom', color: '#FFFFFF', mode: 'bottom' },
    ]);

    // Adjacent 60s window [60_000, 120_000): must hit segment 1 cache (only 1 total fetch!)
    const w1 = await host.invoke('danmaku', { itemId, fromMs: 60000, toMs: 120000 });
    assert.equal(validateProtocolType('DanmakuResult', w1).valid, true);
    assert.deepEqual(w1, [
      { timeMs: 60000, text: '下一60s窗首条', color: '#112233', mode: 'scroll' },
    ]);
    assert.equal(segCalls.length, 1, 'adjacent 60s windows in the same 360s segment must reuse cache');
    assert.equal(segCalls[0].type, '1');
    assert.equal(segCalls[0].oid, BILI_FIXTURES._meta.ids.cid);

    // Cross-segment boundary [359_000, 361_000): merges seg 1 (cached) + seg 2 (fetched), right-exclusive
    const cross = await host.invoke('danmaku', { itemId, fromMs: 359000, toMs: 361000 });
    assert.deepEqual(cross, [
      { timeMs: 359500, text: '跨段前 359.5s', color: '#ABCDEF', mode: 'scroll' },
      { timeMs: 360200, text: '跨段后 360.2s', color: '#000000', mode: 'top' },
    ]);
    assert.equal(segCalls.length, 2);

    // Empty 200 segment returns [] cleanly
    const emptySeg = await host.invoke('danmaku', { itemId, fromMs: 720000, toMs: 780000 });
    assert.deepEqual(emptySeg, []);

    // 4-segment LRU eviction: cache currently holds [1, 2, 3]; load 4, touch 1, load 5 -> evicts 2
    await host.invoke('danmaku', { itemId, fromMs: 1080000, toMs: 1140000 }); // seg 4
    await host.invoke('danmaku', { itemId, fromMs: 0, toMs: 10000 }); // touch seg 1 (cache hit)
    await host.invoke('danmaku', { itemId, fromMs: 1440000, toMs: 1500000 }); // seg 5 -> evicts seg 2
    const callsBefore = segCalls.length;
    await host.invoke('danmaku', { itemId, fromMs: 0, toMs: 10000 }); // seg 1 still cached
    assert.equal(segCalls.length, callsBefore, 'recently touched seg 1 must stay in 4-segment LRU');
    await host.invoke('danmaku', { itemId, fromMs: 360000, toMs: 361000 }); // seg 2 evicted -> re-fetch
    assert.equal(segCalls.length, callsBefore + 1, 'least recently used seg 2 must be evicted');
  } finally {
    await host.dispose();
  }
});

test('seg.so danmaku throws on fetch, API, oversize, and truncated wire errors and enforces item caps', async () => {
  const itemId = `v:${BILI_FIXTURES._meta.ids.singleBvid}`;
  const bigSegElems = [];
  for (let i = 0; i < 3200; i++) {
    bigSegElems.push({ progress: i * 10, mode: 1, color: 0xffffff, content: `dm-${i}` });
  }
  const bigSegBuf = encodeDmSegReply(bigSegElems);

  const scenarios = new Map([
    [1, () => ({ status: 500, headers: { 'content-type': 'text/plain' }, setCookies: [], body: Buffer.from('err') })],
    [2, () => ({ status: 412, headers: { 'content-type': 'text/plain' }, setCookies: [], body: Buffer.from('risk') })],
    [3, () => ({ status: 200, headers: { 'content-type': 'application/json' }, setCookies: [], body: Buffer.from(JSON.stringify({ code: -352, message: 'risk' })) })],
    [4, () => ({ status: 200, headers: { 'content-type': 'application/octet-stream' }, setCookies: [], body: Buffer.alloc(2 * 1024 * 1024 + 1) })],
    // Truncated varint (high bit set at EOF)
    [5, () => ({ status: 200, headers: { 'content-type': 'application/octet-stream' }, setCookies: [], body: Buffer.from([0x0a, 0x80]) })],
    // Truncated length-delimited field (claims 20 bytes, only 2 follow)
    [6, () => ({ status: 200, headers: { 'content-type': 'application/octet-stream' }, setCookies: [], body: Buffer.from([0x0a, 20, 0x10, 0x01]) })],
    // Invalid wire type 6
    [7, () => ({ status: 200, headers: { 'content-type': 'application/octet-stream' }, setCookies: [], body: Buffer.from([0x0e, 0x00]) })],
    // Transport rejection
    [8, () => { throw new Error('ECONNRESET'); }],
  ]);

  const { host } = await createHost(({ segIdx }) => scenarios.get(segIdx)());
  try {
    await assert.rejects(
      () => host.invoke('danmaku', { itemId, fromMs: 0, toMs: 60000 }),
      (e) => e instanceof PluginCallError && e.code === 'Unavailable',
    );
    await assert.rejects(
      () => host.invoke('danmaku', { itemId, fromMs: 360000, toMs: 420000 }),
      (e) => e instanceof PluginCallError && e.code === 'RateLimited',
    );
    await assert.rejects(
      () => host.invoke('danmaku', { itemId, fromMs: 720000, toMs: 780000 }),
      (e) => e instanceof PluginCallError && e.code === 'RateLimited',
    );
    for (const seg of [4, 5, 6, 7, 8]) {
      const fromMs = (seg - 1) * 360000;
      await assert.rejects(
        () => host.invoke('danmaku', { itemId, fromMs, toMs: fromMs + 60000 }),
        (e) => e instanceof PluginCallError && e.code === 'Unavailable',
        `segment ${seg} malformed/oversize/network failure must throw instead of returning []`,
      );
    }
  } finally {
    await host.dispose();
  }

  // Verify exact <=3,000 per-segment and <=2,000 per-window caps
  const { host: capHost } = await createHost(() => ({
    status: 200,
    headers: { 'content-type': 'application/octet-stream' },
    setCookies: [],
    body: bigSegBuf,
  }));
  try {
    const winAll = await capHost.invoke('danmaku', { itemId, fromMs: 0, toMs: 60000 });
    assert.equal(winAll.length, 2000, 'per-window return must be capped at 2000 items');
    // Segment retention cap <=3000 means items 3000..3199 (timeMs 30000..31990) were never retained
    const tail = await capHost.invoke('danmaku', { itemId, fromMs: 25000, toMs: 60000 });
    assert.equal(tail.length, 500, 'segment must retain at most 3000 items (timeMs 25000..29990)');
    assert.equal(tail.at(-1).timeMs, 29990);
  } finally {
    await capHost.dispose();
  }

  // Verify wire validation continues AFTER the 3,000-item retention cap (malformed 3001st element must throw and never cache)
  const capPrefix = encodeDmSegReply(bigSegElems.slice(0, 3000));
  const malformedElems = [
    // Truncated inner varint (field 2 varint with high bit set at element end)
    fieldBytes(1, Buffer.from([0x10, 0x80])),
    // Truncated inner length-delimited field (field 7 claims 10 bytes, 1 byte follows)
    fieldBytes(1, Buffer.from([0x3a, 10, 0x41])),
    // Invalid inner wire type 6
    fieldBytes(1, Buffer.from([0x0e, 0x00])),
  ];
  const { host: postCapHost, segCalls: postCapCalls } = await createHost(({ segIdx }) => ({
    status: 200,
    headers: { 'content-type': 'application/octet-stream' },
    setCookies: [],
    body: Buffer.concat([capPrefix, malformedElems[segIdx - 1]]),
  }));
  try {
    for (let seg = 1; seg <= malformedElems.length; seg++) {
      const fromMs = (seg - 1) * 360000;
      await assert.rejects(
        () => postCapHost.invoke('danmaku', { itemId, fromMs, toMs: fromMs + 60000 }),
        (e) => e instanceof PluginCallError && e.code === 'Unavailable',
        `post-cap malformed element #${seg} must throw Unavailable instead of returning []`,
      );
    }
    // Retry seg 1 must re-fetch (confirming malformed segment was NOT cached)
    const callsBeforeRetry = postCapCalls.length;
    await assert.rejects(
      () => postCapHost.invoke('danmaku', { itemId, fromMs: 0, toMs: 60000 }),
      (e) => e instanceof PluginCallError && e.code === 'Unavailable',
    );
    assert.equal(postCapCalls.length, callsBeforeRetry + 1, 'failed post-cap decode must not populate segment cache');
  } finally {
    await postCapHost.dispose();
  }
});
