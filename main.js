// depth3d Bilibili plugin v2.2 (protocol v1 + full-stack 3D cinema, search, 6 PGC & 15 curated UGC partitions)
//
// Features:
// - Public browsing, full search, live rooms, and playback work without an account; QR login unlocks
//   watch history, dynamic video feed, watch later, follow bangumi/cinema, all created + collected
//   favorite folders, progress sync, CC/AI subtitles, and 4K/HDR/Dolby Vision/Hi-Res/Dolby Atmos streams.
// - Anti-412 risk control: fetches & caches buvid3/buvid4 (/x/frontend/finger/spi) AND bili_ticket
//   (HMAC-SHA256 GenWebTicket cached in ctx.storage for 3 days) alongside WBI signing (w_rid/wts).
// - Full search: wbi/search/all/v2 comprehensive top-matching (media_bangumi + media_ft + video),
//   dedicated movie (media_ft), series (media_bangumi + media_ft), live_room, bili_user, and direct
//   BV/av/ss/ep/live/b23.tv resolution with sort/duration/partition filters and inline browse query.
// - All 6 licensed PGC channels (bangumi/guochuang/movie/tv/doc/variety) with multi-page index + dynamic
//   filters + 3-day rank, plus 15 curated UGC partitions (ranking/v2 + region/feed/rcmd + sub-partition
//   newlist_rank), weekly must-watch, and all-time precious classics — zero unfiltered parent newlist spam.
// - 60s lazy-window seg.so Protobuf danmaku + live HLS + native WS live danmaku + CC/AI subtitles + SponsorBlock.
// - Strict privacy: login cookies never leak into logs, titles, or CDN stream/subtitle headers.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const REFERER = 'https://www.bilibili.com/';
const LIVE_REFERER = 'https://live.bilibili.com/';
const SEARCH_REFERER = 'https://search.bilibili.com/';
const SEARCH_ORIGIN = 'https://search.bilibili.com';
const API = 'https://api.bilibili.com';
const LIVE_API = 'https://api.live.bilibili.com';
const COMMENT_API = 'https://comment.bilibili.com';
const PASSPORT = 'https://passport.bilibili.com';
const SUGGEST_API = 'https://s.search.bilibili.com';
const SPONSOR_API = 'https://bsbsb.top';

const BILI_TICKET_KEY = 'XgwSnGZ1p';
const BILI_TICKET_REFRESH_MARGIN_MS = 60 * 60 * 1000;
const BILI_TICKET_FALLBACK_TTL_MS = 259200 * 1000;

const PAGE_SIZE = 20;
const MAX_SEARCH_PAGE = 50;
const CACHE_MAX = 96;
const DM_SEG_CACHE_MAX = 12;
const DM_SEG_DURATION_MS = 360_000; // Bilibili seg.so = 6 min per segment
const META_TTL_MS = 30 * 60 * 1000;
const FAV_TTL_MS = 10 * 60 * 1000;
const BUVID_TTL_MS = 6 * 60 * 60 * 1000;
const PLAY_URL_TTL_MS = 90 * 60 * 1000;

const QN_BY_CONFIG = {
  auto: 127,
  '127': 127,
  '126': 126,
  '125': 125,
  '120': 120,
  '116': 116,
  '112': 112,
  '1080': 80,
  '80': 80,
  '720': 64,
  '64': 64,
  '480': 32,
  '32': 32,
  '360': 16,
  '16': 16,
};
const QUALITY_LABELS = {
  6: '240P',
  16: '360P',
  32: '480P',
  64: '720P',
  74: '720P60',
  80: '1080P',
  112: '1080P+',
  116: '1080P60',
  120: '4K',
  125: 'HDR',
  126: '杜比视界',
  127: '8K',
};
const AUDIO_LABELS = {
  30216: '64K',
  30232: '132K',
  30280: '192K',
  30250: '杜比全景声',
  30251: 'Hi-Res 无损',
};
const LIVE_QN_LABELS = {
  30000: '杜比',
  20000: '4K',
  10000: '原画',
  400: '蓝光',
  250: '超清',
  150: '高清',
  80: '流畅',
};

// Bilibili's stable WBI mixin-key permutation table (see bilibili-API-collect).
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
  26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
];

// Curated UGC partitions backed by ranking/v2 (rankRid), region/feed/rcmd (feedRid),
// and verified leaf sub-partitions via newlist_rank (cate_id).
const UGC_REGIONS = [
  {
    rid: 181, feedRid: 1001, rankRid: 1001, title: '影视',
    subRegions: [
      { rid: 182, title: '影视杂谈' },
      { rid: 183, title: '影视剪辑' },
      { rid: 85, title: '小剧场' },
      { rid: 184, title: '预告·资讯' },
    ],
  },
  {
    rid: 1, feedRid: 1005, rankRid: 1005, title: '动画',
    subRegions: [
      { rid: 24, title: 'MAD·AMV' },
      { rid: 25, title: 'MMD·3D' },
      { rid: 47, title: '短片·手书' },
      { rid: 27, title: '综合' },
    ],
  },
  {
    rid: 4, feedRid: 1008, rankRid: 1008, title: '游戏',
    subRegions: [
      { rid: 17, title: '单机游戏' },
      { rid: 171, title: '电子竞技' },
      { rid: 65, title: '网络游戏' },
      { rid: 172, title: '手机游戏' },
      { rid: 136, title: '音游' },
    ],
  },
  {
    rid: 3, feedRid: 1003, rankRid: 1003, title: '音乐',
    subRegions: [
      { rid: 28, title: '原创音乐' },
      { rid: 31, title: '翻唱' },
      { rid: 30, title: 'VOCALOID' },
      { rid: 193, title: 'MV' },
      { rid: 59, title: '演奏' },
    ],
  },
  {
    rid: 129, feedRid: 1004, rankRid: 1004, title: '舞蹈',
    subRegions: [
      { rid: 20, title: '宅舞' },
      { rid: 198, title: '街舞' },
      { rid: 154, title: '舞蹈综合' },
    ],
  },
  {
    rid: 36, feedRid: 1010, rankRid: 1010, title: '知识',
    subRegions: [
      { rid: 201, title: '科学科普' },
      { rid: 124, title: '社科·法律·心理' },
      { rid: 228, title: '人文历史' },
      { rid: 207, title: '财经商业' },
    ],
  },
  {
    rid: 188, feedRid: 1012, rankRid: 1012, title: '科技',
    subRegions: [
      { rid: 95, title: '数码' },
      { rid: 230, title: '软件应用' },
      { rid: 231, title: '计算机技术' },
      { rid: 232, title: '科工机械' },
      { rid: 233, title: '极客DIY' },
    ],
  },
  {
    rid: 211, feedRid: 1020, rankRid: 1020, title: '美食',
    subRegions: [
      { rid: 76, title: '美食制作' },
      { rid: 212, title: '美食侦探' },
      { rid: 213, title: '美食测评' },
    ],
  },
  {
    rid: 223, feedRid: 1013, rankRid: 1013, title: '汽车',
    subRegions: [
      { rid: 227, title: '购车攻略' },
      { rid: 240, title: '摩托车' },
      { rid: 245, title: '赛车' },
    ],
  },
  {
    rid: 234, feedRid: 1018, rankRid: 1018, title: '运动',
    subRegions: [
      { rid: 235, title: '篮球' },
      { rid: 249, title: '足球' },
      { rid: 164, title: '健身' },
    ],
  },
  {
    rid: 160, feedRid: 1021, rankRid: 160, title: '生活',
    subRegions: [
      { rid: 138, title: '搞笑' },
      { rid: 250, title: '出行' },
      { rid: 251, title: '三农' },
      { rid: 161, title: '手工' },
      { rid: 21, title: '日常' },
    ],
  },
  {
    rid: 217, feedRid: 1024, rankRid: 1024, title: '动物圈',
    subRegions: [
      { rid: 218, title: '喵星人' },
      { rid: 219, title: '汪星人' },
      { rid: 220, title: '大熊猫' },
    ],
  },
  {
    rid: 155, feedRid: 1014, rankRid: 1014, title: '时尚',
    subRegions: [
      { rid: 157, title: '美妆护肤' },
      { rid: 158, title: '穿搭' },
      { rid: 159, title: '时尚潮流' },
    ],
  },
  {
    rid: 5, feedRid: 1002, rankRid: 1002, title: '娱乐',
    subRegions: [
      { rid: 241, title: '娱乐杂谈' },
      { rid: 242, title: '粉丝创作' },
      { rid: 137, title: '明星综合' },
    ],
  },
  {
    rid: 119, feedRid: 1007, rankRid: 1007, title: '鬼畜',
    subRegions: [
      { rid: 22, title: '鬼畜调教' },
      { rid: 26, title: '音MAD' },
      { rid: 126, title: '人力VOCALOID' },
      { rid: 216, title: '鬼畜剧场' },
    ],
  },
];

// Legacy deprecated UGC partition IDs migrated by Bilibili into licensed PGC channels.
const LEGACY_REGION_TO_PGC = {
  23: 2,  // 电影
  11: 5,  // 电视剧
  177: 3, // 纪录片
  71: 7,  // 综艺
};

const LIVE_AREAS = [
  { id: 0, title: '全部热门直播' },
  { id: 2, title: '网游直播' },
  { id: 3, title: '手游直播' },
  { id: 6, title: '单机游戏' },
  { id: 9, title: '虚拟主播' },
  { id: 1, title: '娱乐直播' },
  { id: 11, title: '知识直播' },
  { id: 13, title: '赛事直播' },
];

const PGC_CATEGORY_SEASON_TYPE = {
  bangumi: 1,
  movie: 2,
  doc: 3,
  guochuang: 4,
  tv: 5,
  variety: 7,
};

const VALID_SEARCH_ORDERS = new Set(['totalrank', 'click', 'pubdate', 'dm', 'stow', 'scores']);
const VALID_SEARCH_DURATIONS = new Set(['0', '1', '2', '3', '4']);
const VALID_NEWLIST_RANK_ORDERS = new Set(['click', 'stow', 'dm', 'scores']);

const SEARCH_TIDS_OPTIONS = [
  { value: '0', label: '全部分区' },
  ...UGC_REGIONS.map((r) => ({ value: String(r.rid), label: r.title })),
  { value: '13', label: '番剧' },
  { value: '167', label: '国创' },
  { value: '23', label: '电影' },
  { value: '11', label: '电视剧' },
  { value: '177', label: '纪录片' },
];

const PGC_DEFAULT_SORTS = [
  { value: '3', label: '追番人数' },
  { value: '4', label: '最高评分' },
  { value: '2', label: '播放数量' },
  { value: '0', label: '更新时间' },
  { value: '6', label: '开播时间' },
  { value: '1', label: '弹幕数量' },
];

const PGC_FALLBACK_FILTERS = [
  {
    key: 'style_id',
    label: '风格',
    kind: 'select',
    options: [
      { value: '-1', label: '全部风格' },
      { value: '10010', label: '原创' },
      { value: '10011', label: '漫画改' },
      { value: '10012', label: '小说改' },
      { value: '10016', label: '奇幻' },
      { value: '10023', label: '科幻' },
      { value: '10022', label: '日常' },
      { value: '10020', label: '治愈' },
      { value: '10021', label: '搞笑' },
      { value: '10024', label: '热血' },
      { value: '10040', label: '悬疑' },
    ],
  },
  {
    key: 'area',
    label: '地区',
    kind: 'select',
    options: [
      { value: '-1', label: '全部地区' },
      { value: '2', label: '日本' },
      { value: '1', label: '中国大陆' },
      { value: '3', label: '美国' },
      { value: '6,7,8,9,10', label: '其他' },
    ],
  },
  {
    key: 'is_finish',
    label: '连载状态',
    kind: 'select',
    options: [
      { value: '-1', label: '全部状态' },
      { value: '1', label: '已完结' },
      { value: '0', label: '连载中' },
    ],
  },
  {
    key: 'season_status',
    label: '付费',
    kind: 'select',
    options: [
      { value: '-1', label: '全部' },
      { value: '1', label: '免费' },
      { value: '2,6', label: '付费' },
      { value: '4,6', label: '大会员' },
    ],
  },
  {
    key: 'year',
    label: '年份',
    kind: 'select',
    options: [
      { value: '-1', label: '全部年份' },
      { value: '[2026,2027)', label: '2026' },
      { value: '[2025,2026)', label: '2025' },
      { value: '[2024,2025)', label: '2024' },
      { value: '[2023,2024)', label: '2023' },
      { value: '[2022,2023)', label: '2022' },
      { value: '[2020,2022)', label: '2020-2021' },
      { value: '[2015,2020)', label: '2015-2019' },
      { value: '[,2015)', label: '更早' },
    ],
  },
];

const pgcConditionCache = new Map();

const cache = new Map();
const dmSegCache = new Map();
let wbiKey = null;
let buvidState = null;
let biliTicketState = null;
let biliTicketNeedsRefresh = false;

/* ------------------------------------------------------------------ */
/* small utilities                                                     */
/* ------------------------------------------------------------------ */

function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > entry.ttl) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet(key, value, ttl = META_TTL_MS) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { at: Date.now(), ttl, value });
  while (cache.size > CACHE_MAX) {
    cache.delete(cache.keys().next().value);
  }
}

function dmCacheGet(key) {
  const entry = dmSegCache.get(key);
  if (!entry) return null;
  // Touch LRU
  dmSegCache.delete(key);
  dmSegCache.set(key, entry);
  return entry;
}

function dmCacheSet(key, value) {
  if (dmSegCache.has(key)) dmSegCache.delete(key);
  dmSegCache.set(key, value);
  while (dmSegCache.size > DM_SEG_CACHE_MAX) {
    dmSegCache.delete(dmSegCache.keys().next().value);
  }
}

function pathOf(url) {
  const s = String(url || '');
  const idx = s.indexOf('?');
  return idx >= 0 ? s.slice(0, idx) : s;
}

function cleanText(value) {
  return String(value == null ? '' : value)
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function httpsUrl(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  if (/^http:\/\//i.test(s)) return s.replace(/^http:/i, 'https:');
  if (/^https:\/\//i.test(s)) return s;
  return '';
}

function image(value, referer = REFERER) {
  const url = httpsUrl(value);
  if (!url) return undefined;
  return { url, headers: { Referer: referer } };
}

function uniqueById(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function formatCount(value) {
  const n = Number(value) || 0;
  if (n >= 100000000) return `${(n / 100000000).toFixed(1).replace(/\.0$/, '')}亿`;
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`;
  return String(n);
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 && m < 10 ? `0${m}` : String(m);
  const ss = s < 10 ? `0${s}` : String(s);
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function parseDurationText(value) {
  const s = String(value || '').trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Number(s) * 1000;
  const parts = s.split(':').map((p) => Number(p) || 0);
  if (parts.length === 2) return Math.round((parts[0] * 60 + parts[1]) * 1000);
  if (parts.length === 3) return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
  return 0;
}

function yearOf(timestamp) {
  if (typeof timestamp === 'string') {
    const m = /^(\d{4})/.exec(timestamp.trim());
    if (m) {
      const y = Number(m[1]);
      if (y >= 1990 && y <= 3000) return y;
    }
  }
  const n = Number(timestamp) || 0;
  if (n <= 0) return undefined;
  const year = new Date(n * 1000).getFullYear();
  return year >= 1990 && year <= 3000 ? year : undefined;
}

function formatYmd(date) {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  return `${y}${m < 10 ? '0' : ''}${m}${d < 10 ? '0' : ''}${d}`;
}

function dateOf(timestamp) {
  const n = Number(timestamp) || 0;
  if (n <= 0) return '';
  const d = new Date(n * 1000);
  const month = d.getMonth() + 1;
  const day = d.getDate();
  return `${d.getFullYear()}-${month < 10 ? '0' : ''}${month}-${day < 10 ? '0' : ''}${day}`;
}

function bvidFromUri(value) {
  const m = /BV[0-9A-Za-z]{10}/.exec(String(value || ''));
  return m ? m[0] : '';
}

function parseVideoId(itemId) {
  const parts = String(itemId || '').split(':');
  const bvid = bvidFromUri(parts[1] || '');
  if (parts.length <= 2) {
    return { bvid, page: 1, explicitPage: false, invalidPage: false };
  }
  if (parts.length > 3 || !/^[1-9]\d*$/.test(parts[2])) {
    return { bvid, page: NaN, explicitPage: true, invalidPage: true };
  }
  return { bvid, page: Number(parts[2]), explicitPage: true, invalidPage: false };
}

function deviceCodecs(ctx) {
  const raw = Array.isArray(ctx.device && ctx.device.codecs) ? ctx.device.codecs : [];
  const set = new Set(raw.map((c) => String(c).toLowerCase()));
  const out = [];
  if (set.has('avc') || set.has('h264')) out.push('avc');
  if (set.has('hevc') || set.has('h265')) out.push('hevc');
  if (set.has('av1')) out.push('av1');
  return out.length > 0 ? out : ['avc'];
}

function codecNameOf(track) {
  const id = Number(track && track.codecid);
  if (id === 12) return 'hevc';
  if (id === 13) return 'av1';
  if (id === 7) return 'avc';
  const codecs = String((track && track.codecs) || '').toLowerCase();
  if (codecs.indexOf('hev') === 0 || codecs.indexOf('hvc') === 0) return 'hevc';
  if (codecs.indexOf('av01') === 0) return 'av1';
  return 'avc';
}

/* ------------------------------------------------------------------ */
/* Protobuf DmSegMobileReply compact wire parser (fallback)            */
/* ------------------------------------------------------------------ */

function readVarint(u8, pos, end) {
  let val = 0;
  let mult = 1;
  let i = pos;
  while (i < end) {
    const b = u8[i++];
    val += (b & 0x7f) * mult;
    if ((b & 0x80) === 0) return { val, pos: i };
    mult *= 128;
    if (i - pos > 10) return { val, pos: end };
  }
  return { val, pos: end };
}

function skipWireField(u8, wireType, pos, end) {
  if (wireType === 0) return readVarint(u8, pos, end).pos;
  if (wireType === 1) return Math.min(end, pos + 8);
  if (wireType === 2) {
    const { val: len, pos: next } = readVarint(u8, pos, end);
    return Math.min(end, next + Math.max(0, len));
  }
  if (wireType === 5) return Math.min(end, pos + 4);
  return end;
}

function decodeDanmakuElemWire(u8, start, end, decoder) {
  let pos = start;
  let timeMs = 0;
  let mode = 1;
  let fontSize = 25;
  let color = 0xffffff;
  let text = '';
  while (pos < end) {
    const tagRes = readVarint(u8, pos, end);
    pos = tagRes.pos;
    const field = Math.floor(tagRes.val / 8);
    const wire = tagRes.val & 7;
    if (field === 2 && wire === 0) {
      const r = readVarint(u8, pos, end);
      timeMs = r.val;
      pos = r.pos;
    } else if (field === 3 && wire === 0) {
      const r = readVarint(u8, pos, end);
      mode = r.val;
      pos = r.pos;
    } else if (field === 4 && wire === 0) {
      const r = readVarint(u8, pos, end);
      fontSize = r.val;
      pos = r.pos;
    } else if (field === 5 && wire === 0) {
      const r = readVarint(u8, pos, end);
      color = r.val >>> 0;
      pos = r.pos;
    } else if (field === 7 && wire === 2) {
      const r = readVarint(u8, pos, end);
      const strEnd = Math.min(end, r.pos + Math.max(0, r.val));
      text = decoder.decode(u8.subarray(r.pos, strEnd));
      pos = strEnd;
    } else {
      pos = skipWireField(u8, wire, pos, end);
    }
  }
  return { timeMs, mode, fontSize, color, text };
}

function decodeBiliDmSegWire(bytes) {
  const u8 = bytes instanceof Uint8Array
    ? bytes
    : (bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(0));
  const decoder = new TextDecoder();
  const out = [];
  let pos = 0;
  const end = u8.length;
  while (pos < end) {
    const tagRes = readVarint(u8, pos, end);
    pos = tagRes.pos;
    const field = Math.floor(tagRes.val / 8);
    const wire = tagRes.val & 7;
    if (field === 1 && wire === 2) {
      const lenRes = readVarint(u8, pos, end);
      const elemEnd = Math.min(end, lenRes.pos + Math.max(0, lenRes.val));
      const elem = decodeDanmakuElemWire(u8, lenRes.pos, elemEnd, decoder);
      if (elem.text) out.push(elem);
      pos = elemEnd;
    } else {
      pos = skipWireField(u8, wire, pos, end);
    }
  }
  return out;
}

function mapDanmakuMode(rawMode) {
  if (typeof rawMode === 'string') {
    const s = rawMode.toLowerCase();
    if (s === 'top' || s === 'bottom' || s === 'scroll') return s;
  }
  const n = Number(rawMode);
  if (n === 4) return 'bottom';
  if (n === 5) return 'top';
  if (n === 7 || n === 8) return null; // Skip scripted/code special danmaku
  return 'scroll';
}

function formatHexColor(rawColor) {
  if (typeof rawColor === 'string' && /^#[0-9a-f]{6}$/i.test(rawColor)) {
    return rawColor.toUpperCase();
  }
  const n = (Number(rawColor) || 0xffffff) & 0xffffff;
  return `#${n.toString(16).padStart(6, '0').toUpperCase()}`;
}

function normalizeDanmakuElems(rawElems) {
  const out = [];
  for (const e of rawElems || []) {
    if (!e) continue;
    const text = cleanText(e.text ?? e.content ?? '');
    if (!text) continue;
    const mode = mapDanmakuMode(e.mode);
    if (!mode) continue;
    const timeMs = Math.max(0, Math.round(Number(e.timeMs ?? e.progress ?? 0)));
    out.push({
      timeMs,
      text,
      color: formatHexColor(e.color),
      mode,
    });
  }
  out.sort((a, b) => a.timeMs - b.timeMs);
  return out;
}

function parseListSoXml(xmlText) {
  const out = [];
  const re = /<d\s+p="([^"]+)"[^>]*>([\s\S]*?)<\/d>/gi;
  let m;
  while ((m = re.exec(String(xmlText || ''))) !== null) {
    const attrs = m[1].split(',');
    const timeSec = parseFloat(attrs[0] || '0');
    const rawMode = parseInt(attrs[1] || '1', 10);
    const rawColor = parseInt(attrs[3] || '16777215', 10);
    const mode = mapDanmakuMode(rawMode);
    const text = cleanText(m[2]);
    if (!mode || !text || !Number.isFinite(timeSec)) continue;
    out.push({
      timeMs: Math.max(0, Math.round(timeSec * 1000)),
      text,
      color: formatHexColor(rawColor),
      mode,
    });
  }
  out.sort((a, b) => a.timeMs - b.timeMs);
  return out;
}

/* ------------------------------------------------------------------ */
/* errors                                                              */
/* ------------------------------------------------------------------ */

function mapApiCode(ctx, code, message, opts = {}) {
  if (code === 0) return;
  const detail = String(message || '');
  if (code === -101) {
    if (opts.anonymousOk) return;
    throw new ctx.Error('NeedsAuth', ctx.t('err_needs_auth'));
  }
  if (code === -404 || code === 62002 || code === 62004) {
    throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  }
  if (code === -403) throw new ctx.Error('Forbidden', ctx.t('err_forbidden'));
  if (code === -10403) throw new ctx.Error('Forbidden', ctx.t('err_vip'));
  if (code === 87007 || code === 87008) throw new ctx.Error('Forbidden', ctx.t('err_charge'));
  if (code === -352 || code === -412) {
    buvidState = null;
    biliTicketState = null;
    biliTicketNeedsRefresh = true;
    wbiKey = null;
    throw new ctx.Error('RateLimited', ctx.t('err_risk_control'), { retryAfterSec: 30 });
  }
  throw new ctx.Error(
    'Internal',
    `${ctx.t('err_unexpected')}（${code}${detail ? ` ${detail}` : ''}）`,
  );
}

/* ------------------------------------------------------------------ */
/* session + buvid3/4 anti-412 + network                               */
/* ------------------------------------------------------------------ */

async function getSession(ctx) {
  const session = await ctx.storage.get('session');
  if (!session || !session.sessdata) return null;
  return session;
}

async function requireSession(ctx) {
  const session = await getSession(ctx);
  if (!session) throw new ctx.Error('NeedsAuth', ctx.t('err_needs_auth'));
  return session;
}

function sessionCookie(session, buvid, ticket) {
  const parts = [];
  if (session && session.sessdata) {
    parts.push(`SESSDATA=${session.sessdata}`);
    if (session.biliJct) parts.push(`bili_jct=${session.biliJct}`);
    if (session.mid) parts.push(`DedeUserID=${session.mid}`);
  }
  if (buvid && buvid.buvid3) parts.push(`buvid3=${buvid.buvid3}`);
  if (buvid && buvid.buvid4) parts.push(`buvid4=${buvid.buvid4}`);
  if (ticket) parts.push(`bili_ticket=${ticket}`);
  return parts.join('; ');
}

function seedWbiKeyFromUrls(imgUrl, subUrl) {
  const orig = fileNameKey(imgUrl) + fileNameKey(subUrl);
  if (orig.length < 64) return false;
  const mixin = MIXIN_KEY_ENC_TAB.map((i) => orig.charAt(i)).join('').slice(0, 32);
  wbiKey = { mixin, at: Date.now() };
  return true;
}

async function ensureBiliTicket(ctx, session) {
  const now = Date.now();
  if (!biliTicketNeedsRefresh && biliTicketState && now < biliTicketState.expiresAt - BILI_TICKET_REFRESH_MARGIN_MS) {
    return biliTicketState.ticket;
  }
  if (biliTicketNeedsRefresh) {
    biliTicketNeedsRefresh = false;
    biliTicketState = null;
    try {
      await ctx.storage.remove('bili_ticket');
    } catch {
      // Ignore storage removal errors; proceed to mint a fresh ticket
    }
  } else if (!biliTicketState) {
    try {
      const saved = await ctx.storage.get('bili_ticket');
      if (
        saved &&
        typeof saved.ticket === 'string' &&
        saved.ticket &&
        Number(saved.expiresAt) > now + BILI_TICKET_REFRESH_MARGIN_MS
      ) {
        biliTicketState = { ticket: saved.ticket, expiresAt: Number(saved.expiresAt) };
        return biliTicketState.ticket;
      }
    } catch {
      // Fall through to mint fresh ticket
    }
  }
  if (!ctx.crypto || typeof ctx.crypto.hmac !== 'function') {
    biliTicketState = { ticket: '', expiresAt: now + 5 * 60 * 1000 };
    return '';
  }
  try {
    const ts = Math.floor(now / 1000);
    const hexsign = ctx.crypto.hmac('sha256', BILI_TICKET_KEY, `ts${ts}`);
    const csrf = (session && session.biliJct) || '';
    const qs = new URLSearchParams({
      key_id: 'ec02',
      hexsign,
      'context[ts]': String(ts),
      csrf,
    });
    const resp = await ctx.fetch(
      `${API}/bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket?${qs.toString()}`,
      {
        method: 'POST',
        headers: {
          'User-Agent': UA,
          Referer: REFERER,
          Accept: 'application/json',
        },
      },
    );
    if (resp.status >= 200 && resp.status < 300) {
      const text = resp.text();
      const j = text ? JSON.parse(text) : {};
      const ticket = j && j.code === 0 && j.data && j.data.ticket ? String(j.data.ticket) : '';
      if (ticket) {
        const ttlMs = (Number(j.data.ttl) > 0 ? Number(j.data.ttl) * 1000 : BILI_TICKET_FALLBACK_TTL_MS);
        biliTicketState = { ticket, expiresAt: now + ttlMs };
        try {
          await ctx.storage.set('bili_ticket', biliTicketState);
        } catch (err) {
          ctx.log.debug(`bilibili ticket persist skipped: ${err.message || err}`);
        }
        if (!wbiKey && j.data.nav && j.data.nav.img && j.data.nav.sub) {
          seedWbiKeyFromUrls(j.data.nav.img, j.data.nav.sub);
        }
        return ticket;
      }
    }
  } catch (err) {
    ctx.log.debug(`bilibili bili_ticket skipped: ${err.message || err}`);
  }
  biliTicketState = { ticket: '', expiresAt: now + 5 * 60 * 1000 };
  return '';
}

async function ensureBuvid(ctx) {
  if (buvidState && Date.now() - buvidState.at < BUVID_TTL_MS) {
    return buvidState;
  }
  try {
    const resp = await ctx.fetch(`${API}/x/frontend/finger/spi`, {
      method: 'GET',
      headers: {
        'User-Agent': UA,
        Referer: REFERER,
        Accept: 'application/json',
      },
    });
    if (resp.status >= 200 && resp.status < 300) {
      const text = resp.text();
      const j = text ? JSON.parse(text) : {};
      const b3 = j && j.data && j.data.b_3 ? String(j.data.b_3) : '';
      const b4 = j && j.data && j.data.b_4 ? String(j.data.b_4) : '';
      if (b3 || b4) {
        buvidState = { buvid3: b3, buvid4: b4, at: Date.now() };
        return buvidState;
      }
    }
  } catch (err) {
    ctx.log.debug(`bilibili spi buvid skipped: ${err.message || err}`);
  }
  buvidState = { buvid3: '', buvid4: '', at: Date.now() };
  return buvidState;
}

async function requestRaw(ctx, url, opts = {}) {
  const headers = {
    'User-Agent': UA,
    Referer: opts.referer || REFERER,
    Accept: opts.accept || 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  };
  if (opts.origin) headers.Origin = opts.origin;
  if (opts.contentType) headers['Content-Type'] = opts.contentType;
  if (opts.headers) {
    for (const key of Object.keys(opts.headers)) headers[key] = opts.headers[key];
  }
  let session = null;
  if (opts.auth) {
    session = opts.requireAuth ? await requireSession(ctx) : await getSession(ctx);
  }
  const buvid = opts.skipBuvid || opts.noCookie ? null : await ensureBuvid(ctx);
  const ticket = opts.skipBuvid || opts.noCookie || opts.skipTicket ? '' : await ensureBiliTicket(ctx, session);
  const cookie = sessionCookie(session, opts.noCookie ? null : buvid, opts.noCookie ? '' : ticket);
  if (cookie && !opts.noCookie) {
    headers.Cookie = cookie;
  }

  let resp;
  try {
    resp = await ctx.fetch(url, {
      method: opts.method || 'GET',
      headers,
      body: opts.body,
      timeoutMs: opts.timeoutMs,
    });
  } catch (err) {
    ctx.log.warn(
      `bilibili request failed (${opts.method || 'GET'} ${pathOf(url)}): ${err.message || err}`,
    );
    throw new ctx.Error('Unavailable', ctx.t('err_network'));
  }

  if (resp.status === 412) {
    // Clear cached + persisted anti-412 credentials so the next request mints a fresh ticket
    buvidState = null;
    biliTicketState = null;
    biliTicketNeedsRefresh = true;
    wbiKey = null;
    try {
      await ctx.storage.remove('bili_ticket');
    } catch {
      // Best-effort purge; biliTicketNeedsRefresh also bypasses persisted storage
    }
    throw new ctx.Error('RateLimited', ctx.t('err_risk_control'), { retryAfterSec: 60 });
  }
  if (resp.status === 429) {
    const retry = parseInt(resp.headers['retry-after'] || '30', 10);
    throw new ctx.Error('RateLimited', ctx.t('err_rate_limited'), {
      retryAfterSec: Number.isFinite(retry) ? retry : 30,
    });
  }
  if (resp.status === 401 || resp.status === 403) {
    throw new ctx.Error('Forbidden', ctx.t('err_forbidden'));
  }
  if (resp.status === 404) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  if (resp.status >= 500) throw new ctx.Error('Unavailable', ctx.t('err_network'));
  if (resp.status < 200 || resp.status >= 300) {
    throw new ctx.Error('Internal', `${ctx.t('err_unexpected')}（HTTP ${resp.status}）`);
  }
  return resp;
}

async function requestJson(ctx, url, opts = {}) {
  const resp = await requestRaw(ctx, url, opts);
  const text = resp.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ctx.Error('Unavailable', ctx.t('err_unexpected'));
  }
}

/* ------------------------------------------------------------------ */
/* WBI signing                                                         */
/* ------------------------------------------------------------------ */

function fileNameKey(url) {
  const s = String(url || '');
  const name = s.slice(s.lastIndexOf('/') + 1);
  const dot = name.indexOf('.');
  return dot >= 0 ? name.slice(0, dot) : name;
}

async function getWbiMixin(ctx) {
  if (wbiKey && Date.now() - wbiKey.at < 30 * 60 * 1000) return wbiKey.mixin;
  const j = await requestJson(ctx, `${API}/x/web-interface/nav`, { auth: true });
  const img = j && j.data && j.data.wbi_img ? j.data.wbi_img.img_url : '';
  const sub = j && j.data && j.data.wbi_img ? j.data.wbi_img.sub_url : '';
  const orig = fileNameKey(img) + fileNameKey(sub);
  if (orig.length < 64) throw new ctx.Error('Unavailable', ctx.t('err_unexpected'));
  const mixin = MIXIN_KEY_ENC_TAB.map((i) => orig.charAt(i)).join('').slice(0, 32);
  wbiKey = { mixin, at: Date.now() };
  return mixin;
}

function signedUrl(ctx, mixin, path, params) {
  const all = {};
  for (const key of Object.keys(params || {})) {
    if (params[key] !== undefined && params[key] !== null) all[key] = params[key];
  }
  all.wts = Math.floor(Date.now() / 1000);
  const query = Object.keys(all)
    .sort()
    .map((key) => {
      const value = String(all[key] == null ? '' : all[key]).replace(/[!'()*]/g, '');
      return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
    })
    .join('&');
  const wRid = ctx.crypto.md5(`${query}${mixin}`);
  return `${path}?${query}&w_rid=${wRid}`;
}

/* ------------------------------------------------------------------ */
/* item mapping                                                        */
/* ------------------------------------------------------------------ */

function mapArchiveItem(ctx, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const bvid =
    String(raw.bvid || '') ||
    bvidFromUri(raw.uri) ||
    bvidFromUri(raw.short_link_v2) ||
    bvidFromUri(raw.arcurl);
  if (!bvid) return null;

  const item = {
    id: `v:${bvid}`,
    kind: 'video',
    title: cleanText(raw.title || raw.name || bvid) || bvid,
  };

  const owner =
    (raw.owner && raw.owner.name) ||
    (raw.author && typeof raw.author === 'object' ? raw.author.name : raw.author) ||
    (raw.upper && raw.upper.name) ||
    '';
  const tname = raw.tname || raw.typename || '';
  const seconds = typeof raw.duration === 'number' ? raw.duration : 0;
  const sub = [];
  if (owner) sub.push(cleanText(owner));
  if (tname) sub.push(cleanText(tname));
  if (sub.length === 0 && typeof raw.duration === 'string') sub.push(cleanText(raw.duration));
  if (sub.length > 0) item.subtitle = sub.join(' · ');

  const pic = raw.pic || raw.cover || raw.first_frame || '';
  if (pic) {
    item.thumb = image(pic);
    item.backdrop = image(pic);
    item.poster = image(pic);
  }
  const overview = raw.desc || raw.description || '';
  if (overview) item.overview = cleanText(overview).slice(0, 800);
  const published = raw.pubdate || raw.pubtime || raw.senddate || raw.ctime;
  const year = yearOf(published) || yearOf(raw.senddate);
  if (year) item.year = year;

  const durationMs =
    seconds > 0 ? Math.round(seconds * 1000) : parseDurationText(raw.duration);
  if (durationMs > 0) item.durationMs = durationMs;
  if (typeof raw.progress === 'number' && raw.progress > 0) {
    item.progressMs = Math.round(raw.progress * 1000);
  }

  const badges = [];
  if (Number(raw.videos) > 1) badges.push('分P');
  if (raw.is_pay || raw.badgepay || (raw.rights && raw.rights.pay)) badges.push('会员');
  if (badges.length > 0) item.badges = badges;
  return item;
}

function mapLiveRoomItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const roomId = Number(raw.roomid || raw.room_id || raw.id || 0);
  if (!Number.isFinite(roomId) || roomId <= 0) return null;
  const title = cleanText(raw.title || raw.roomname || `直播间 ${roomId}`) || `直播间 ${roomId}`;
  const uname = cleanText(raw.uname || raw.author || raw.name || '');
  const area = cleanText(raw.area_name || raw.area_v2_name || raw.cate_name || '');
  const online = Number(raw.online || raw.watched_show?.num || 0);
  const sub = [];
  if (uname) sub.push(uname);
  if (area) sub.push(area);
  if (online > 0) sub.push(`${formatCount(online)}人气`);

  const item = {
    id: `live:${roomId}`,
    kind: 'live',
    title,
  };
  if (sub.length > 0) item.subtitle = sub.join(' · ');
  const cover = raw.cover || raw.user_cover || raw.system_cover || raw.keyframe || raw.pic || raw.face || '';
  if (cover) {
    const img = image(cover, LIVE_REFERER);
    item.thumb = img;
    item.backdrop = img;
    item.poster = img;
  }
  const isLive = raw.live_status === undefined ? true : Number(raw.live_status) === 1;
  item.badges = [isLive ? '直播中' : '未开播'];
  if (area) item.badges.push(area);
  return item;
}

function mapVideoDetail(ctx, view) {
  const item = {
    id: `v:${view.bvid}`,
    kind: 'video',
    title: view.title,
  };
  const sub = [view.owner, view.tname].filter(Boolean);
  if (sub.length > 0) item.subtitle = sub.join(' · ');
  if (view.pic) {
    item.thumb = image(view.pic);
    item.backdrop = image(view.pic);
    item.poster = image(view.pic);
  }
  if (view.desc) item.overview = view.desc;
  const year = yearOf(view.pubdate);
  if (year) item.year = year;
  const firstPage = view.pages.length > 0 ? view.pages[0] : null;
  item.durationMs = firstPage && firstPage.durationMs > 0 ? firstPage.durationMs : view.durationMs;

  const badges = [];
  if (view.pages.length > 1) badges.push('分P');
  if (view.seasonEpisodes.length > 0) badges.push('合集');
  if (badges.length > 0) item.badges = badges;

  if (view.pages.length > 1) {
    item.childCount = view.pages.length;
    item.episodes = uniqueById(view.pages.map((p) => ({
      id: `v:${view.bvid}:${p.page}`,
      kind: 'episode',
      title: p.part ? `P${p.page} · ${p.part}` : `P${p.page}`,
      subtitle: formatDuration(p.durationMs / 1000),
      thumb: image(view.pic),
      durationMs: p.durationMs || undefined,
      parentId: `v:${view.bvid}`,
      index: p.page,
    })));
  } else if (view.seasonEpisodes.length > 0) {
    item.childCount = view.seasonEpisodes.length;
    item.episodes = uniqueById(view.seasonEpisodes.map((e, i) => ({
      id: e.id,
      kind: 'episode',
      title: e.title,
      subtitle: formatDuration(e.durationMs / 1000),
      thumb: image(e.pic || view.pic),
      durationMs: e.durationMs || undefined,
      parentId: `v:${view.bvid}`,
      index: i + 1,
    })));
  }

  if (view.owner) {
    const person = {
      name: view.owner,
      role: 'UP主',
      action: {
        kind: 'search',
        query: view.owner,
        title: view.owner,
      },
    };
    if (view.ownerFace) person.image = image(view.ownerFace);
    item.people = [person];
  }
  if (view.tname) {
    item.genres = [view.tname];
    const matchedRegion = findRegionByTitleOrTid(view.tname, view.tid);
    const regionAction = matchedRegion
      ? { kind: 'browse', categoryId: `region:${matchedRegion.rid}`, title: matchedRegion.title }
      : { kind: 'search', query: view.tname, title: view.tname };
    item.tags = [
      {
        label: view.tname,
        value: matchedRegion ? String(matchedRegion.rid) : view.tname,
        action: regionAction,
      },
    ];
  }
  const extra = [
    { label: '播放', value: formatCount(view.stat.view) },
    { label: '弹幕', value: formatCount(view.stat.danmaku) },
  ];
  if (view.tname) {
    const matchedRegion = findRegionByTitleOrTid(view.tname, view.tid);
    extra.push({
      label: '分区',
      value: view.tname,
      action: matchedRegion
        ? { kind: 'browse', categoryId: `region:${matchedRegion.rid}`, title: matchedRegion.title }
        : { kind: 'search', query: view.tname, title: view.tname },
    });
  }
  if (view.pubdate) extra.push({ label: '发布', value: dateOf(view.pubdate) });
  item.extra = extra;
  return item;
}

function findRegionByRid(rid) {
  const n = Number(rid);
  if (!Number.isFinite(n) || n <= 0) return null;
  for (const r of UGC_REGIONS) {
    if (r.rid === n || r.feedRid === n || r.rankRid === n) return r;
  }
  return null;
}

function findSubRegionByRid(rid) {
  const n = Number(rid);
  if (!Number.isFinite(n) || n <= 0) return null;
  for (const r of UGC_REGIONS) {
    for (const sub of r.subRegions) {
      if (sub.rid === n) return { region: r, sub };
    }
  }
  return null;
}

function findRegionByTitleOrTid(title, tid) {
  const byRid = findRegionByRid(tid);
  if (byRid) return byRid;
  const bySub = findSubRegionByRid(tid);
  if (bySub) return bySub.region;
  const t = cleanText(title || '');
  if (!t) return null;
  for (const r of UGC_REGIONS) {
    if (r.title === t) return r;
    if (r.subRegions.some((s) => s.title === t)) return r;
  }
  return null;
}

function mapSearchPgcItem(raw, forcedKind = null) {
  if (!raw || typeof raw !== 'object') return null;
  const seasonId = Number(raw.season_id || raw.pgc_season_id || 0);
  if (!seasonId) return null;
  const seasonType = Number(raw.season_type || 0);
  const kind = forcedKind || (seasonType === 2 ? 'movie' : 'series');
  const item = {
    id: `ss:${seasonId}`,
    kind,
    title: cleanText(raw.title) || `剧集 ${seasonId}`,
  };
  const sub = [];
  if (raw.season_type_name) sub.push(cleanText(raw.season_type_name));
  if (raw.areas) sub.push(cleanText(raw.areas));
  if (raw.index_show) sub.push(cleanText(raw.index_show));
  if (sub.length > 0) item.subtitle = sub.join(' · ');
  if (raw.cover) {
    item.poster = image(raw.cover);
    item.backdrop = image(raw.cover);
  }
  if (raw.desc) item.overview = cleanText(raw.desc).slice(0, 600);
  const year = yearOf(raw.pubtime);
  if (year) item.year = year;
  const score = Number(raw.media_score && raw.media_score.score);
  if (Number.isFinite(score) && score > 0) item.rating = Math.min(10, Math.round(score * 10) / 10);
  const badges = [];
  if (Array.isArray(raw.badges) && raw.badges.length > 0) {
    for (const b of raw.badges) {
      const txt = cleanText(b && (b.text || b));
      if (txt && !badges.includes(txt)) badges.push(txt);
    }
  }
  if (badges.length === 0 && raw.season_type_name) {
    badges.push(cleanText(raw.season_type_name));
  }
  if (badges.length > 0) item.badges = badges;
  return item;
}

function mapPgcSeasonCard(season) {
  const kind = season.seasonType === 2 ? 'movie' : 'series';
  const item = {
    id: `ss:${season.seasonId}`,
    kind,
    title: season.title,
  };
  const sub = [];
  if (season.areas.length > 0) sub.push(season.areas.slice(0, 2).join('/'));
  if (season.newEp) sub.push(season.newEp);
  if (sub.length > 0) item.subtitle = sub.join(' · ');
  if (season.cover) item.poster = image(season.cover);
  if (season.bkgCover || season.cover) item.backdrop = image(season.bkgCover || season.cover);
  if (season.evaluate) item.overview = season.evaluate.slice(0, 600);
  if (season.rating > 0) item.rating = Math.min(10, Math.round(season.rating * 10) / 10);
  if (season.year) item.year = season.year;
  return item;
}

function mapPgcSeasonSummary(s) {
  const item = {
    id: `sg:${s.seasonId}`,
    kind: 'season',
    title: s.title || `季 ${s.seasonId}`,
  };
  if (s.indexShow) item.subtitle = s.indexShow;
  if (s.cover) item.poster = image(s.cover);
  if (s.badge) item.badges = [s.badge];
  return item;
}

function episodeTitle(ep) {
  const rawTitle = cleanText(ep.title || '');
  const label = /^\d+(\.\d+)?$/.test(rawTitle)
    ? `第 ${rawTitle} 话`
    : rawTitle || `第 ${ep.index} 话`;
  return ep.longTitle ? `${label} · ${ep.longTitle}` : label;
}

function mapPgcEpisode(season, ep) {
  const label = episodeTitle(ep);
  const item = {
    id: ep.id,
    kind: 'episode',
    title: label,
    thumb: image(ep.cover || season.cover),
    durationMs: ep.durationMs > 0 ? ep.durationMs : undefined,
    parentId: `sg:${season.seasonId}`,
    index: ep.index,
  };
  const subtitle = ep.durationMs > 0 ? formatDuration(ep.durationMs / 1000) : '';
  if (subtitle) item.subtitle = subtitle;
  if (ep.badge) item.badges = [ep.badge];
  return item;
}

function mapPgcDetail(season, kind, requestedId) {
  const effectiveKind =
    kind === 'series' &&
    season.seasonType === 2 &&
    season.seasons.length <= 1 &&
    season.episodes.length <= 1
      ? 'movie'
      : kind;
  const item = {
    id: kind === 'season' ? `sg:${requestedId}` : `ss:${requestedId}`,
    kind: effectiveKind,
    title: season.title,
  };
  if (season.seasonTitle && season.seasonTitle !== season.title) {
    item.subtitle = season.seasonTitle;
  }
  if (season.cover) item.poster = image(season.cover);
  if (season.bkgCover || season.cover) item.backdrop = image(season.bkgCover || season.cover);
  if (season.evaluate) item.overview = season.evaluate;
  if (season.rating > 0) item.rating = Math.min(10, Math.round(season.rating * 10) / 10);
  if (season.year) item.year = season.year;
  if (season.styles.length > 0) {
    const styles = season.styles.slice(0, 8);
    item.genres = styles;
    item.tags = styles.map((s) => ({
      label: s,
      value: s,
      action: {
        kind: 'search',
        query: s,
        title: s,
      },
    }));
  }

  if (effectiveKind === 'movie') {
    const ep0 = season.episodes[0];
    if (ep0 && ep0.durationMs > 0) item.durationMs = ep0.durationMs;
  } else if (effectiveKind === 'series') {
    item.childCount = season.seasons.length > 0 ? season.seasons.length : 1;
    item.seasons =
      season.seasons.length > 0
        ? uniqueById(season.seasons.map((s) => mapPgcSeasonSummary(s)))
        : [
            {
              id: `sg:${season.seasonId}`,
              kind: 'season',
              title: season.seasonTitle || season.title,
              poster: image(season.cover),
            },
          ];
  } else {
    item.childCount = season.episodes.length;
    item.episodes = uniqueById(season.episodes.map((ep) => mapPgcEpisode(season, ep)));
  }

  const extra = [];
  if (season.areas.length > 0) extra.push({ label: '地区', value: season.areas.slice(0, 3).join(' / ') });
  if (season.isFinish !== null) extra.push({ label: '状态', value: season.isFinish ? '已完结' : '连载中' });
  if (season.newEp) extra.push({ label: '更新', value: season.newEp });
  if (season.followText) extra.push({ label: '追番', value: season.followText });
  else if (season.favorites > 0) extra.push({ label: '追番', value: formatCount(season.favorites) });
  if (extra.length > 0) item.extra = extra;
  return item;
}

/* ------------------------------------------------------------------ */
/* API readers                                                         */
/* ------------------------------------------------------------------ */

async function fetchView(ctx, bvid) {
  const key = `view:${bvid}`;
  const hit = cacheGet(key);
  if (hit) return hit;

  const j = await requestJson(
    ctx,
    `${API}/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
    { auth: true },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const d = j.data || {};

  const pages = (Array.isArray(d.pages) ? d.pages : []).map((p) => ({
    page: Number(p.page) || 1,
    cid: Number(p.cid),
    durationMs: Math.round(Number(p.duration || 0) * 1000),
    part: cleanText(p.part || ''),
  }));

  const rawSeasonEpisodes = [];
  const bvidCounts = new Map();
  const viewBvid = String(d.bvid || bvid);
  const pageByCid = new Map(pages.map((p) => [p.cid, p.page]));
  const season = d.ugc_season;
  if (season && Array.isArray(season.sections)) {
    for (const section of season.sections) {
      for (const ep of section.episodes || []) {
        const arc = ep.arc || {};
        const epBvid = String(ep.bvid || arc.bvid || '');
        const cid = Number(ep.cid || (ep.page && ep.page.cid));
        if (!epBvid || !cid) continue;
        const rawPage = Number(ep.page && ep.page.page);
        const epPage =
          Number.isInteger(rawPage) && rawPage >= 1
            ? rawPage
            : epBvid === viewBvid
              ? pageByCid.get(cid) || null
              : null;
        bvidCounts.set(epBvid, (bvidCounts.get(epBvid) || 0) + 1);
        rawSeasonEpisodes.push({
          bvid: epBvid,
          cid,
          epPage,
          pic: arc.pic || '',
          title: cleanText(ep.title || arc.title || (ep.page && ep.page.part) || epBvid),
          durationMs: Math.round(
            Number(arc.duration || (ep.page && ep.page.duration) || 0) * 1000,
          ),
        });
      }
    }
  }

  const seasonEpisodes = rawSeasonEpisodes.map((ep) => ({
    id: (bvidCounts.get(ep.bvid) || 0) > 1 && ep.epPage ? `v:${ep.bvid}:${ep.epPage}` : `v:${ep.bvid}`,
    bvid: ep.bvid,
    cid: ep.cid,
    pic: ep.pic,
    title: ep.title,
    durationMs: ep.durationMs,
  }));

  const view = {
    aid: Number(d.aid),
    bvid: String(d.bvid || bvid),
    cid: Number(d.cid),
    tid: Number(d.tid || 0),
    title: cleanText(d.title || bvid) || bvid,
    durationMs: Math.round(Number(d.duration || 0) * 1000),
    owner: cleanText((d.owner && d.owner.name) || ''),
    ownerFace: (d.owner && d.owner.face) || '',
    tname: cleanText(d.tname || ''),
    pubdate: Number(d.pubdate || 0),
    desc: cleanText(d.desc || ''),
    pic: d.pic || '',
    stat: {
      view: Number((d.stat && d.stat.view) || 0),
      danmaku: Number((d.stat && d.stat.danmaku) || 0),
      like: Number((d.stat && d.stat.like) || 0),
    },
    pages,
    seasonEpisodes,
  };
  cacheSet(key, view);
  return view;
}

async function fetchViewByAid(ctx, aid) {
  const numAid = Number(aid);
  if (!Number.isFinite(numAid) || numAid <= 0) {
    throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  }
  const j = await requestJson(
    ctx,
    `${API}/x/web-interface/view?aid=${encodeURIComponent(numAid)}`,
    { auth: true },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const d = j.data || {};
  const bvid = String(d.bvid || '');
  if (!bvid) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  return fetchView(ctx, bvid);
}

function compactSeason(result) {
  const seasons = (Array.isArray(result.seasons) ? result.seasons : []).map((s) => ({
    seasonId: Number(s.season_id),
    title: cleanText(s.season_title || s.title || `季 ${s.season_id}`),
    cover: s.cover || s.horizontal_cover_169 || '',
    badge: cleanText(s.badge || ''),
    indexShow: cleanText((s.new_ep && s.new_ep.index_show) || ''),
  }));

  const episodes = (Array.isArray(result.episodes) ? result.episodes : []).map((e, i) => ({
    id: `ep:${Number(e.ep_id || e.id)}`,
    epId: Number(e.ep_id || e.id),
    aid: Number(e.aid),
    bvid: String(e.bvid || ''),
    cid: Number(e.cid),
    title: cleanText(e.title || ''),
    longTitle: cleanText(e.long_title || ''),
    cover: e.cover || result.cover || '',
    durationMs: Math.round(Number(e.duration || 0)),
    badge: cleanText(e.badge || ''),
    index: i + 1,
  }));

  const publish = result.publish || {};
  const pubTime = String(publish.pub_time || '');
  let year;
  if (/^\d{4}/.test(pubTime)) year = Number(pubTime.slice(0, 4));
  if (year && (year < 1990 || year > 3000)) year = undefined;

  const areas = (Array.isArray(result.areas) ? result.areas : [])
    .map((a) => cleanText(a.name || ''))
    .filter(Boolean);
  const styles = (Array.isArray(result.styles) ? result.styles : [])
    .map((s) => cleanText(s))
    .filter(Boolean);

  return {
    seasonId: Number(result.season_id),
    seasonType: Number(result.type || 0),
    title: cleanText(result.title || result.season_title || '') || '未命名番剧',
    seasonTitle: cleanText(result.season_title || ''),
    cover: result.cover || '',
    bkgCover: result.bkg_cover || '',
    evaluate: cleanText(result.evaluate || ''),
    rating: Number((result.rating && result.rating.score) || 0),
    styles,
    areas,
    year,
    isFinish: publish.is_finish === undefined ? null : Number(publish.is_finish) === 1,
    newEp: cleanText((result.new_ep && result.new_ep.index_show) || ''),
    followText: cleanText((result.stat && result.stat.follow_text) || ''),
    favorites: Number((result.stat && result.stat.favorites) || 0),
    seasons,
    episodes,
  };
}

async function fetchSeasonById(ctx, seasonId) {
  const key = `season:${seasonId}`;
  const hit = cacheGet(key);
  if (hit) return hit;
  const j = await requestJson(
    ctx,
    `${API}/pgc/view/web/season?season_id=${encodeURIComponent(seasonId)}`,
    { auth: true, referer: `https://www.bilibili.com/bangumi/play/ss${seasonId}` },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  if (!j.result) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  const season = compactSeason(j.result);
  cacheSet(key, season);
  cacheSet(`season:by:${season.seasonId}`, season);
  return season;
}

async function fetchSeasonByEp(ctx, epId) {
  const key = `season:ep:${epId}`;
  const hit = cacheGet(key);
  if (hit) return hit;
  const j = await requestJson(
    ctx,
    `${API}/pgc/view/web/season?ep_id=${encodeURIComponent(epId)}`,
    { auth: true, referer: `https://www.bilibili.com/bangumi/play/ep${epId}` },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  if (!j.result) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  const season = compactSeason(j.result);
  cacheSet(key, season);
  cacheSet(`season:${season.seasonId}`, season);
  return season;
}

/* ------------------------------------------------------------------ */
/* playback metadata                                                   */
/* ------------------------------------------------------------------ */

function nextVideoId(view, page, cid) {
  const index = view.pages.findIndex((p) => p.page === page);
  if (index >= 0 && index + 1 < view.pages.length) {
    return `v:${view.bvid}:${view.pages[index + 1].page}`;
  }
  let sIndex = cid
    ? view.seasonEpisodes.findIndex((e) => e.bvid === view.bvid && e.cid === cid)
    : -1;
  if (sIndex < 0) {
    sIndex = view.seasonEpisodes.findIndex((e) => e.bvid === view.bvid);
  }
  if (sIndex >= 0 && sIndex + 1 < view.seasonEpisodes.length) {
    return view.seasonEpisodes[sIndex + 1].id;
  }
  return undefined;
}

async function metaForVideo(ctx, itemId) {
  const { bvid, page, explicitPage, invalidPage } = parseVideoId(itemId);
  if (!bvid || invalidPage) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  const view = await fetchView(ctx, bvid);
  const pages =
    view.pages.length > 0
      ? view.pages
      : [{ page: 1, cid: view.cid, durationMs: view.durationMs, part: '' }];
  const selected = explicitPage
    ? pages.find((p) => p.page === page)
    : pages.find((p) => p.page === 1) || pages[0];
  if (!selected || !selected.cid) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  return {
    kind: 'ugc',
    aid: view.aid,
    bvid,
    cid: selected.cid,
    page: selected.page,
    durationMs: selected.durationMs || view.durationMs,
    title: selected.page > 1 ? `${view.title} · P${selected.page}` : view.title,
    next: nextVideoId(view, selected.page, selected.cid),
    session: `v-${bvid}-${selected.cid}`,
  };
}

function metaForEpisodeInSeason(season, index) {
  const ep = season.episodes[index];
  if (!ep || !ep.cid) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  return {
    kind: 'pgc',
    aid: ep.aid,
    bvid: ep.bvid,
    cid: ep.cid,
    epId: ep.epId,
    seasonId: season.seasonId,
    durationMs: ep.durationMs,
    title: episodeTitle(ep),
    next:
      index + 1 < season.episodes.length ? season.episodes[index + 1].id : undefined,
    session: `ep-${ep.epId}-${ep.cid}`,
  };
}

async function metaForEpisode(ctx, itemId) {
  const epId = Number(String(itemId).slice(3));
  if (!Number.isFinite(epId) || epId <= 0) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  const season = await fetchSeasonByEp(ctx, epId);
  const index = season.episodes.findIndex((e) => e.epId === epId);
  if (index < 0) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  return metaForEpisodeInSeason(season, index);
}

async function metaForSeason(ctx, itemId) {
  const seasonId = Number(String(itemId).slice(3));
  if (!Number.isFinite(seasonId) || seasonId <= 0) {
    throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  }
  const season = await fetchSeasonById(ctx, seasonId);
  if (season.episodes.length === 0) {
    throw new ctx.Error('Unsupported', ctx.t('err_no_stream'));
  }
  return metaForEpisodeInSeason(season, 0);
}

async function playbackMeta(ctx, itemId) {
  const key = `meta:${itemId}`;
  const hit = cacheGet(key);
  if (hit) return hit;
  let meta;
  if (String(itemId).startsWith('v:')) meta = await metaForVideo(ctx, itemId);
  else if (String(itemId).startsWith('ep:')) meta = await metaForEpisode(ctx, itemId);
  else if (String(itemId).startsWith('sg:') || String(itemId).startsWith('ss:')) {
    meta = await metaForSeason(ctx, itemId);
  }
  if (!meta) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  cacheSet(key, meta);
  return meta;
}

/* ------------------------------------------------------------------ */
/* shelves / pages (UGC, PGC, Account, Live)                           */
/* ------------------------------------------------------------------ */

function regionItems() {
  return UGC_REGIONS.map((r) => ({
    id: `region:${r.rid}`,
    kind: 'folder',
    title: r.title,
    subtitle: '精选分区',
  }));
}

async function historyShelf(ctx) {
  const j = await requestJson(
    ctx,
    `${API}/x/web-interface/history/cursor?max=0&view_at=0&ps=${PAGE_SIZE}&business=archive`,
    { auth: true, requireAuth: true },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const list = Array.isArray(j.data && j.data.list) ? j.data.list : [];
  const items = [];
  for (const raw of list) {
    const item = mapHistoryItem(raw);
    if (item) items.push(item);
  }
  return items;
}

function mapHistoryItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw.history || {};

  if (h.business === 'pgc' || h.business === 'pgv') {
    const epId = Number(h.epid || 0);
    if (!epId) return null;
    const item = {
      id: `ep:${epId}`,
      kind: 'episode',
      title: cleanText(raw.title || raw.long_title || `剧集 ${epId}`),
    };
    if (raw.long_title && raw.long_title !== raw.title) {
      item.subtitle = cleanText(raw.long_title);
    }
    const cover = raw.cover || (Array.isArray(raw.covers) ? raw.covers[0] : '');
    if (cover) {
      item.thumb = image(cover);
      item.backdrop = image(cover);
      item.poster = image(cover);
    }
    const durationMs = Math.round(Number(raw.duration || 0) * 1000);
    const progressMs = Math.round(Number(raw.progress || 0) * 1000);
    if (durationMs > 0) item.durationMs = durationMs;
    if (progressMs > 0) item.progressMs = progressMs;
    if (durationMs > 0 && progressMs >= durationMs - 5000) item.played = true;
    return item;
  }

  if (h.business && h.business !== 'archive') return null;
  const bvid = String(h.bvid || raw.bvid || '');
  if (!bvid) return null;
  const page = Number(h.page) || 1;
  const item = {
    id: page > 1 ? `v:${bvid}:${page}` : `v:${bvid}`,
    kind: 'video',
    title: cleanText(raw.title || raw.long_title || bvid) || bvid,
  };
  const sub = [];
  if (raw.author_name) sub.push(cleanText(raw.author_name));
  if (page > 1) sub.push(`P${page}`);
  if (sub.length > 0) item.subtitle = sub.join(' · ');
  const cover = raw.cover || (Array.isArray(raw.covers) ? raw.covers[0] : '');
  if (cover) {
    item.thumb = image(cover);
    item.backdrop = image(cover);
    item.poster = image(cover);
  }
  const durationMs = Math.round(Number(raw.duration || 0) * 1000);
  const progressMs = Math.round(Number(raw.progress || 0) * 1000);
  if (durationMs > 0) item.durationMs = durationMs;
  if (progressMs > 0) item.progressMs = progressMs;
  if (durationMs > 0 && progressMs >= durationMs - 5000) item.played = true;
  return item;
}

function slicePage(items, cursor) {
  const offset = cursor ? Math.max(0, parseInt(cursor, 10) || 0) : 0;
  const slice = items.slice(offset, offset + PAGE_SIZE);
  const nextOffset = offset + slice.length;
  return { slice, next: nextOffset < items.length ? String(nextOffset) : null };
}

async function recommendPage(ctx, cursor) {
  const freshIdx = cursor ? Math.max(1, parseInt(cursor, 10) || 1) : 1;
  let j = null;
  try {
    const mixin = await getWbiMixin(ctx);
    const url = signedUrl(ctx, mixin, `${API}/x/web-interface/wbi/index/top/feed/rcmd`, {
      ps: PAGE_SIZE,
      fresh_idx: freshIdx,
      brush: freshIdx,
      fresh_type: 4,
      version: 1,
      feed_version: 'V8',
      homepage_ver: 1,
    });
    const res = await requestJson(ctx, url, { auth: true });
    if (res && res.code === 0 && Array.isArray(res.data && res.data.item) && res.data.item.length > 0) {
      j = res;
    }
  } catch {
    // Fallback to legacy rcmd endpoint (also used by offline recorded fixtures)
  }
  if (!j) {
    j = await requestJson(
      ctx,
      `${API}/x/web-interface/index/top/feed/rcmd?ps=${PAGE_SIZE}&fresh_idx=${freshIdx}&fresh_type=3`,
      { auth: true },
    );
  }
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const list = Array.isArray(j.data && j.data.item) ? j.data.item : [];
  const items = [];
  for (const raw of list) {
    if (raw && raw.goto && raw.goto !== 'av') continue;
    const item = mapArchiveItem(ctx, raw);
    if (item) items.push(item);
  }
  const hasNext = items.length > 0 && freshIdx < 50 && list.length >= PAGE_SIZE;
  return { items: uniqueById(items), next: hasNext ? String(freshIdx + 1) : null };
}

async function popularPage(ctx, cursor) {
  const pn = cursor ? Math.max(1, parseInt(cursor, 10) || 1) : 1;
  const j = await requestJson(
    ctx,
    `${API}/x/web-interface/popular?ps=${PAGE_SIZE}&pn=${pn}`,
    { auth: true },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const list = Array.isArray(j.data && j.data.list) ? j.data.list : [];
  const items = [];
  for (const raw of list) {
    const item = mapArchiveItem(ctx, raw);
    if (item) items.push(item);
  }
  const noMore = Boolean(j.data && j.data.no_more);
  return {
    items: uniqueById(items),
    next: noMore || list.length < PAGE_SIZE ? null : String(pn + 1),
  };
}

async function fetchWeeklySeriesList(ctx) {
  const key = 'popular:weekly:list';
  const hit = cacheGet(key);
  if (hit) return hit;
  const mixin = await getWbiMixin(ctx);
  const url = signedUrl(ctx, mixin, `${API}/x/web-interface/popular/series/list`, {
    web_location: '333.934',
  });
  const j = await requestJson(ctx, url, {
    auth: true,
    referer: 'https://www.bilibili.com/v/popular/weekly',
  });
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const list = (Array.isArray(j.data && j.data.list) ? j.data.list : [])
    .filter((x) => x && Number(x.number) > 0)
    .map((x) => ({
      number: Number(x.number),
      subject: cleanText(x.subject || ''),
      name: cleanText(x.name || `第${x.number}期`),
    }));
  cacheSet(key, list, FAV_TTL_MS);
  return list;
}

async function weeklyPage(ctx, cursor, filters = null) {
  const f = filters && typeof filters === 'object' ? filters : {};
  let num = Number(f.number || 0);
  if (!Number.isFinite(num) || num <= 0) {
    const seriesList = await fetchWeeklySeriesList(ctx);
    if (seriesList.length === 0) return { items: [], next: null };
    num = seriesList[0].number;
  }
  const key = `popular:weekly:one:${num}`;
  let list = cacheGet(key);
  if (!list) {
    const mixin = await getWbiMixin(ctx);
    const url = signedUrl(ctx, mixin, `${API}/x/web-interface/popular/series/one`, {
      number: num,
      web_location: '333.934',
    });
    const j = await requestJson(ctx, url, {
      auth: true,
      referer: `https://www.bilibili.com/v/popular/weekly?num=${num}`,
    });
    if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
    list = Array.isArray(j.data && j.data.list) ? j.data.list : [];
    cacheSet(key, list, FAV_TTL_MS);
  }
  const { slice, next } = slicePage(list, cursor);
  const items = [];
  for (const raw of slice) {
    const item = mapArchiveItem(ctx, raw);
    if (item) items.push(item);
  }
  return { items: uniqueById(items), next };
}

async function preciousPage(ctx, cursor) {
  const key = 'popular:precious';
  let list = cacheGet(key);
  if (!list) {
    const mixin = await getWbiMixin(ctx);
    const url = signedUrl(ctx, mixin, `${API}/x/web-interface/popular/precious`, {
      page_size: 100,
      page: 1,
      web_location: '333.934',
    });
    const j = await requestJson(ctx, url, {
      auth: true,
      referer: 'https://www.bilibili.com/v/popular/history',
    });
    if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
    list = Array.isArray(j.data && j.data.list) ? j.data.list : [];
    cacheSet(key, list, FAV_TTL_MS);
  }
  const { slice, next } = slicePage(list, cursor);
  const items = [];
  for (const raw of slice) {
    const item = mapArchiveItem(ctx, raw);
    if (item) items.push(item);
  }
  return { items: uniqueById(items), next };
}

async function followPgcPage(ctx, followType, cursor) {
  const session = await requireSession(ctx);
  if (!session.mid) throw new ctx.Error('NeedsAuth', ctx.t('err_needs_auth'));
  const pn = cursor ? Math.max(1, parseInt(cursor, 10) || 1) : 1;
  const qs = new URLSearchParams({
    vmid: String(session.mid),
    type: String(followType),
    pn: String(pn),
    ps: String(PAGE_SIZE),
  });
  const j = await requestJson(
    ctx,
    `${API}/x/space/bangumi/follow/list?${qs.toString()}`,
    { auth: true, requireAuth: true },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const data = j.data || {};
  const list = Array.isArray(data.list) ? data.list : [];
  const items = [];
  for (const raw of list) {
    const seasonId = Number(raw && raw.season_id);
    if (!seasonId) continue;
    const st = Number(raw.season_type || 0);
    const item = {
      id: `ss:${seasonId}`,
      kind: st === 2 ? 'movie' : 'series',
      title: cleanText(raw.title) || `剧集 ${seasonId}`,
    };
    const sub = [];
    if (raw.progress) sub.push(cleanText(raw.progress));
    if (raw.new_ep && raw.new_ep.index_show) sub.push(cleanText(raw.new_ep.index_show));
    if (sub.length > 0) item.subtitle = sub.join(' · ');
    if (raw.cover) item.poster = image(raw.cover);
    if (raw.badge) item.badges = [cleanText(raw.badge)];
    items.push(item);
  }
  const total = Number(data.total || 0);
  const hasNext = list.length > 0 && (total > pn * PAGE_SIZE || list.length >= PAGE_SIZE);
  return {
    items: uniqueById(items),
    next: hasNext ? String(pn + 1) : null,
  };
}

async function rankingList(ctx, rid = 0) {
  const key = `ranking:${rid}`;
  const hit = cacheGet(key);
  if (hit) return hit;
  let url = `${API}/x/web-interface/ranking/v2?rid=${encodeURIComponent(rid)}&type=all`;
  try {
    const mixin = await getWbiMixin(ctx);
    url = signedUrl(ctx, mixin, `${API}/x/web-interface/ranking/v2`, { rid, type: 'all' });
  } catch {
    // Allow unsigned fallback if WBI nav unavailable in synthetic tests
  }
  const j = await requestJson(ctx, url);
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const list = Array.isArray(j.data && j.data.list) ? j.data.list : [];
  cacheSet(key, list, FAV_TTL_MS);
  return list;
}

async function rankingPage(ctx, cursor) {
  const list = await rankingList(ctx, 0);
  const { slice, next } = slicePage(list, cursor);
  const items = [];
  for (const raw of slice) {
    const item = mapArchiveItem(ctx, raw);
    if (item) items.push(item);
  }
  return { items: uniqueById(items), next };
}

async function pgcRankList(ctx, seasonType) {
  const key = `pgcrank:${seasonType}`;
  const hit = cacheGet(key);
  if (hit) return hit;
  let list = [];
  try {
    let url = `${API}/pgc/season/rank/web/list?day=3&season_type=${encodeURIComponent(seasonType)}`;
    try {
      const mixin = await getWbiMixin(ctx);
      url = signedUrl(ctx, mixin, `${API}/pgc/season/rank/web/list`, {
        day: 3,
        season_type: seasonType,
      });
    } catch {
      // Fallback unsigned
    }
    const j = await requestJson(ctx, url);
    if (j && j.code === 0 && Array.isArray(j.data && j.data.list) && j.data.list.length > 0) {
      list = j.data.list;
    }
  } catch {
    // Fallback to legacy pgc/web/rank/list
  }
  if (list.length === 0) {
    const j = await requestJson(
      ctx,
      `${API}/pgc/web/rank/list?day=3&season_type=${encodeURIComponent(seasonType)}`,
    );
    if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
    list = Array.isArray(j.result && j.result.list) ? j.result.list : [];
  }
  cacheSet(key, list, FAV_TTL_MS);
  return list;
}

async function fetchPgcIndexConditions(ctx, seasonType) {
  const key = String(seasonType);
  if (pgcConditionCache.has(key)) return pgcConditionCache.get(key);
  const withRankOption = (orders) => {
    const base = orders.length > 0 ? [...orders] : [...PGC_DEFAULT_SORTS];
    if (!base.some((o) => o.value === 'rank')) {
      base.push({ value: 'rank', label: '3日热播榜' });
    }
    return base;
  };
  try {
    const j = await requestJson(
      ctx,
      `${API}/pgc/season/index/condition?season_type=${encodeURIComponent(seasonType)}&type=1`,
    );
    if (j && j.code === 0 && j.data) {
      const orders = Array.isArray(j.data.order)
        ? j.data.order
            .filter((o) => o && o.field !== undefined && o.name)
            .map((o) => ({ value: String(o.field), label: String(o.name) }))
        : [];
      const rawFilters = Array.isArray(j.data.filter) ? j.data.filter : [];
      const filterGroups = [];
      for (const fg of rawFilters) {
        if (!fg || !fg.field || !fg.name || !Array.isArray(fg.values) || fg.values.length === 0) continue;
        const options = fg.values
          .filter((v) => v && v.keyword !== undefined && v.name)
          .map((v) => ({ value: String(v.keyword), label: String(v.name) }));
        if (options.length > 0) {
          filterGroups.push({
            key: String(fg.field),
            label: String(fg.name),
            kind: 'select',
            ...(options.length >= 20 ? { searchable: true } : {}),
            options,
          });
        }
      }
      if (orders.length > 0 || filterGroups.length > 0) {
        const spec = {
          sorts: withRankOption(orders),
          filters: filterGroups.length > 0 ? filterGroups : PGC_FALLBACK_FILTERS,
        };
        pgcConditionCache.set(key, spec);
        return spec;
      }
    }
  } catch (err) {
    ctx.log.debug(`bilibili pgc index condition fallback: ${err.message || err}`);
  }
  const fallback = { sorts: withRankOption(PGC_DEFAULT_SORTS), filters: PGC_FALLBACK_FILTERS };
  pgcConditionCache.set(key, fallback);
  return fallback;
}

function normalizePgcYearFilter(raw) {
  const s = String(raw || '').trim();
  if (!s || s === '-1') return '-1';
  const y = /^(\d{4})$/.exec(s);
  if (y) {
    const num = parseInt(y[1], 10);
    return `[${num},${num + 1})`;
  }
  return s;
}

async function pgcIndexPage(ctx, seasonType, cursor, sort, filters) {
  const f = filters && typeof filters === 'object' ? filters : {};
  const activeFilterKeys = Object.keys(f).filter((k) => {
    const v = f[k];
    return v !== undefined && v !== null && String(v).trim() !== '' && String(v).trim() !== '-1';
  });
  if (String(sort || '').trim() === 'rank' && activeFilterKeys.length === 0) {
    return pgcRankPage(ctx, seasonType, cursor);
  }
  const page = cursor ? Math.max(1, parseInt(String(cursor), 10) || 1) : 1;
  const rawOrder = String(sort || '3').trim();
  const order = rawOrder && rawOrder !== 'rank' ? rawOrder : '3';
  const params = new URLSearchParams({
    st: String(seasonType),
    season_type: String(seasonType),
    type: '1',
    order,
    sort: '0',
    page: String(page),
    pagesize: String(PAGE_SIZE),
    style_id: '-1',
    area: '-1',
    is_finish: '-1',
    season_status: '-1',
    year: '-1',
  });
  for (const key of Object.keys(f)) {
    const rawVal = f[key];
    if (rawVal === undefined || rawVal === null) continue;
    const val = Array.isArray(rawVal) ? String(rawVal[0] || '').trim() : String(rawVal).trim();
    if (!val) continue;
    if (key === 'year' || key === 'release_date') {
      params.set(key, normalizePgcYearFilter(val));
    } else {
      params.set(key, val);
    }
  }

  const j = await requestJson(ctx, `${API}/pgc/season/index/result?${params.toString()}`);
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const data = j.data || {};
  const list = Array.isArray(data.list) ? data.list : [];
  const items = [];
  for (const raw of list) {
    const seasonId = Number(raw && raw.season_id);
    if (!seasonId) continue;
    const item = {
      id: `ss:${seasonId}`,
      kind: seasonType === 2 ? 'movie' : 'series',
      title: cleanText(raw.title) || `剧集 ${seasonId}`,
    };
    const sub = [];
    if (raw.order) sub.push(cleanText(raw.order));
    if (raw.index_show) sub.push(cleanText(raw.index_show));
    if (sub.length > 0) item.subtitle = sub.join(' · ');
    if (raw.cover) item.poster = image(raw.cover);
    const score = parseFloat(String(raw.score || '').replace(/[^\d.]/g, ''));
    if (Number.isFinite(score) && score > 0) item.rating = Math.min(10, Math.round(score * 10) / 10);
    if (raw.badge) item.badges = [cleanText(raw.badge)];
    items.push(item);
  }
  const hasNext = Number(data.has_next) === 1 && list.length > 0;
  return {
    items: uniqueById(items),
    next: hasNext ? String(page + 1) : null,
  };
}

async function pgcRankPage(ctx, seasonType, cursor) {
  const list = await pgcRankList(ctx, seasonType);
  const { slice, next } = slicePage(list, cursor);
  const items = [];
  for (const raw of slice) {
    const seasonId = Number(raw && raw.season_id);
    if (!seasonId) continue;
    const item = {
      id: `ss:${seasonId}`,
      kind: seasonType === 2 ? 'movie' : 'series',
      title: cleanText(raw.title) || `剧集 ${seasonId}`,
    };
    const sub = [];
    if (raw.badge) sub.push(cleanText(raw.badge));
    if (raw.new_ep && raw.new_ep.index_show) sub.push(cleanText(raw.new_ep.index_show));
    if (sub.length > 0) item.subtitle = sub.join(' · ');
    if (raw.cover) item.poster = image(raw.cover);
    const score = parseFloat(String(raw.rating || '').replace(/[^\d.]/g, ''));
    if (Number.isFinite(score) && score > 0) item.rating = Math.min(10, Math.round(score * 10) / 10);
    if (raw.badge) item.badges = [cleanText(raw.badge)];
    items.push(item);
  }
  return { items: uniqueById(items), next };
}

async function regionFeedRcmdPage(ctx, feedRid, displayId) {
  const page = Math.max(1, Number(displayId) || 1);
  const qs = new URLSearchParams({
    display_id: String(page),
    request_cnt: String(PAGE_SIZE),
    from_region: String(feedRid),
  });
  const j = await requestJson(ctx, `${API}/x/web-interface/region/feed/rcmd?${qs.toString()}`, {
    auth: true,
  });
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const list = Array.isArray(j.data && j.data.archives) ? j.data.archives : [];
  const items = [];
  for (const raw of list) {
    if (raw && raw.goto && raw.goto !== 'av') continue;
    const item = mapArchiveItem(ctx, raw);
    if (item) items.push(item);
  }
  const hasNext = items.length > 0 && page < MAX_SEARCH_PAGE;
  return { items: uniqueById(items), next: hasNext ? String(page + 1) : null };
}

async function newlistRankPage(ctx, cateId, cursor, order = 'click') {
  const pn = cursor ? Math.max(1, parseInt(String(cursor), 10) || 1) : 1;
  const effOrder = VALID_NEWLIST_RANK_ORDERS.has(order) ? order : 'click';
  const now = new Date();
  const timeTo = formatYmd(now);
  const timeFrom = formatYmd(new Date(now.getTime() - 30 * 86400 * 1000));
  const qs = new URLSearchParams({
    search_type: 'video',
    view_type: 'hot_rank',
    order: effOrder,
    cate_id: String(cateId),
    page: String(pn),
    pagesize: String(PAGE_SIZE),
    time_from: timeFrom,
    time_to: timeTo,
  });
  const j = await requestJson(ctx, `${API}/x/web-interface/newlist_rank?${qs.toString()}`);
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const data = j.data || {};
  const list = Array.isArray(data.result) ? data.result : [];
  const items = [];
  for (const raw of list) {
    const item = mapArchiveItem(ctx, raw);
    if (item) items.push(item);
  }
  const numPages = Number(data.numPages) || 0;
  const hasNext = list.length > 0 && (numPages > pn || list.length >= PAGE_SIZE) && pn < MAX_SEARCH_PAGE;
  return {
    items: uniqueById(items),
    next: hasNext ? String(pn + 1) : null,
  };
}

async function regionPage(ctx, ridText, cursor, sort = null, filters = null) {
  const rid = parseInt(ridText, 10);
  if (!Number.isFinite(rid) || rid <= 0) throw new ctx.Error('NotFound', ctx.t('err_not_found'));

  // Deprecated UGC partition IDs migrated to licensed PGC channels (e.g. 71 综艺 -> PGC variety)
  if (LEGACY_REGION_TO_PGC[rid]) {
    return pgcIndexPage(ctx, LEGACY_REGION_TO_PGC[rid], cursor, sort, filters);
  }

  const f = filters && typeof filters === 'object' ? filters : {};
  const subRidRaw = String(f.sub_rid || '').trim();
  const effSort = String(sort || 'rank').trim() || 'rank';

  // Direct leaf sub-partition ID (e.g. region:182 影视杂谈)
  const leafMatch = findSubRegionByRid(rid);
  if (leafMatch) {
    const order = VALID_NEWLIST_RANK_ORDERS.has(effSort) ? effSort : 'click';
    return newlistRankPage(ctx, leafMatch.sub.rid, cursor, order);
  }

  const region = findRegionByRid(rid);
  if (!region) {
    // Unknown leaf rid: use curated newlist_rank instead of spammy raw newlist
    const order = VALID_NEWLIST_RANK_ORDERS.has(effSort) ? effSort : 'click';
    return newlistRankPage(ctx, rid, cursor, order);
  }

  // User picked a specific sub-partition or a newlist_rank sort (click/stow/dm/scores)
  if (subRidRaw && subRidRaw !== '0' && /^\d+$/.test(subRidRaw)) {
    const order = VALID_NEWLIST_RANK_ORDERS.has(effSort) ? effSort : 'click';
    return newlistRankPage(ctx, Number(subRidRaw), cursor, order);
  }
  if (VALID_NEWLIST_RANK_ORDERS.has(effSort) && region.subRegions.length > 0) {
    return newlistRankPage(ctx, region.subRegions[0].rid, cursor, effSort);
  }

  // Explicit curated recommendation feed mode
  if (effSort === 'rcmd') {
    const pn = cursor ? Math.max(1, parseInt(String(cursor), 10) || 1) : 1;
    return regionFeedRcmdPage(ctx, region.feedRid, pn);
  }

  // Default: curated partition ranking/v2 (pages 1..5), seamlessly continuing into region/feed/rcmd
  const curStr = cursor ? String(cursor) : '';
  if (curStr.startsWith('rcmd:')) {
    const pn = Math.max(1, parseInt(curStr.slice(5), 10) || 1);
    const rcmdRes = await regionFeedRcmdPage(ctx, region.feedRid, pn);
    return {
      items: rcmdRes.items,
      next: rcmdRes.next ? `rcmd:${rcmdRes.next}` : null,
    };
  }

  const offset = curStr.startsWith('rank:')
    ? Math.max(0, parseInt(curStr.slice(5), 10) || 0)
    : (curStr ? Math.max(0, parseInt(curStr, 10) || 0) : 0);

  let rankItems = [];
  try {
    rankItems = await rankingList(ctx, region.rankRid);
  } catch (err) {
    ctx.log.debug(`bilibili ranking/v2 rid=${region.rankRid} fallback to rcmd: ${err.message || err}`);
  }
  if (rankItems.length === 0) {
    const rcmdRes = await regionFeedRcmdPage(ctx, region.feedRid, 1);
    return {
      items: rcmdRes.items,
      next: rcmdRes.next ? `rcmd:${rcmdRes.next}` : null,
    };
  }
  const { slice, next: rankNext } = slicePage(rankItems, String(offset));
  const items = [];
  for (const raw of slice) {
    const item = mapArchiveItem(ctx, raw);
    if (item) items.push(item);
  }
  if (items.length === 0) {
    const rcmdRes = await regionFeedRcmdPage(ctx, region.feedRid, 1);
    return {
      items: rcmdRes.items,
      next: rcmdRes.next ? `rcmd:${rcmdRes.next}` : null,
    };
  }
  return {
    items: uniqueById(items),
    next: rankNext ? `rank:${rankNext}` : 'rcmd:1',
  };
}

async function dynamicPage(ctx, cursor) {
  const qs = new URLSearchParams({ type: 'video' });
  if (cursor) qs.set('offset', String(cursor));
  const j = await requestJson(
    ctx,
    `${API}/x/polymer/web-dynamic/v1/feed/all?${qs.toString()}`,
    { auth: true, requireAuth: true },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const rawItems = Array.isArray(j.data && j.data.items) ? j.data.items : [];
  const items = [];
  for (const entry of rawItems) {
    const mod = entry && entry.modules;
    const author = mod && mod.module_author;
    const arc = mod && mod.module_dynamic && mod.module_dynamic.major && mod.module_dynamic.major.archive;
    if (!arc || !arc.bvid) continue;
    const mapped = mapArchiveItem(ctx, {
      bvid: arc.bvid,
      title: arc.title,
      desc: arc.desc,
      pic: arc.cover,
      duration: arc.duration_text || arc.duration,
      pubdate: author && author.pub_ts,
      owner: { name: (author && author.name) || '' },
    });
    if (mapped) items.push(mapped);
  }
  const hasMore = Boolean(j.data && j.data.has_more);
  const nextOffset = j.data && j.data.offset ? String(j.data.offset) : null;
  return {
    items: uniqueById(items),
    next: hasMore && nextOffset && nextOffset !== cursor ? nextOffset : null,
  };
}

async function watchLaterList(ctx) {
  const key = 'watchlater:all';
  const hit = cacheGet(key);
  if (hit) return hit;
  const j = await requestJson(
    ctx,
    `${API}/x/v2/history/toview/web`,
    { auth: true, requireAuth: true },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const list = Array.isArray(j.data && j.data.list) ? j.data.list : [];
  const mapped = [];
  for (const raw of list) {
    const item = mapArchiveItem(ctx, raw);
    if (item) mapped.push(item);
  }
  const deduped = uniqueById(mapped);
  cacheSet(key, deduped, FAV_TTL_MS);
  return deduped;
}

async function watchLaterPage(ctx, cursor) {
  const list = await watchLaterList(ctx);
  const { slice, next } = slicePage(list, cursor);
  return { items: slice, next };
}

const BILI_APP_KEY = '1d8b6e7d45233436';
const BILI_APP_SEC = '560c52ccd288fed045859ed18bffd973';
const BILI_APP_UA =
  'Mozilla/5.0 BiliDroid/8.43.0 (bbcallen@gmail.com) os/android model/Quest 3S mobi_app/android build/8430300 channel/master innerVer/8430310 osVer/14 network/2';

function appSignedQuery(ctx, params) {
  const all = {
    ...params,
    appkey: BILI_APP_KEY,
    ts: String(Math.floor(Date.now() / 1000)),
  };
  const query = Object.keys(all)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(all[k]))}`)
    .join('&');
  const sign = ctx.crypto.md5(`${query}${BILI_APP_SEC}`);
  return `${query}&sign=${sign}`;
}

let appBuvidCache = '';
function getAppBuvid(ctx) {
  if (appBuvidCache) return appBuvidCache;
  const h = ctx.crypto.md5(`dreama-bili-${ctx.instanceId || 'default'}`).toUpperCase();
  appBuvidCache = `XY${h.charAt(2)}${h.charAt(12)}${h.charAt(22)}${h}`;
  return appBuvidCache;
}

async function liveAreaPage(ctx, areaId, cursor) {
  const pn = cursor ? Math.max(1, parseInt(cursor, 10) || 1) : 1;
  let j = null;
  try {
    const qs = appSignedQuery(ctx, {
      actionKey: 'appkey',
      area_id: 0,
      parent_area_id: areaId,
      build: 8430300,
      channel: 'master',
      device: 'android',
      mobi_app: 'android',
      platform: 'android',
      page: pn,
      page_size: PAGE_SIZE,
      qn: 0,
      sort_type: 'online',
      tag_version: 1,
      version: '8.43.0',
    });
    const res = await requestJson(
      ctx,
      `${LIVE_API}/xlive/app-interface/v2/second/getList?${qs}`,
      {
        skipBuvid: true,
        noCookie: true,
        headers: {
          'User-Agent': BILI_APP_UA,
          buvid: getAppBuvid(ctx),
        },
        referer: LIVE_REFERER,
      },
    );
    if (res && res.code === 0 && Array.isArray(res.data && res.data.list) && res.data.list.length > 0) {
      j = res;
    }
  } catch {
    // Fallback to web endpoint (also used by offline recorded tests)
  }
  if (!j) {
    j = await requestJson(
      ctx,
      `${LIVE_API}/xlive/web-interface/v1/second/getList?platform=web&parent_area_id=${encodeURIComponent(areaId)}&page=${pn}&page_size=${PAGE_SIZE}`,
      { auth: true, referer: LIVE_REFERER },
    );
  }
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const data = j.data || {};
  const list = Array.isArray(data.list) ? data.list : [];
  const items = [];
  for (const raw of list) {
    const item = mapLiveRoomItem(raw);
    if (item) items.push(item);
  }
  const totalCount = Number(data.count || 0);
  const hasMore =
    data.has_more !== undefined
      ? Number(data.has_more) === 1 || data.has_more === true
      : totalCount > 0
        ? pn * PAGE_SIZE < totalCount
        : list.length >= 10;
  return {
    items: uniqueById(items),
    next: hasMore && list.length > 0 && pn < MAX_SEARCH_PAGE ? String(pn + 1) : null,
  };
}

async function liveFollowingPage(ctx, cursor) {
  const pn = cursor ? Math.max(1, parseInt(cursor, 10) || 1) : 1;
  const j = await requestJson(
    ctx,
    `${LIVE_API}/xlive/web-ucenter/user/following?page=${pn}&page_size=${PAGE_SIZE}`,
    { auth: true, requireAuth: true, referer: LIVE_REFERER },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const list = Array.isArray(j.data && j.data.list) ? j.data.list : [];
  const items = [];
  for (const raw of list) {
    if (raw.live_status !== undefined && Number(raw.live_status) !== 1) continue;
    const item = mapLiveRoomItem(raw);
    if (item) items.push(item);
  }
  const totalPage = Number((j.data && j.data.totalPage) || 1);
  return {
    items: uniqueById(items),
    next: pn < totalPage && list.length > 0 ? String(pn + 1) : null,
  };
}

async function historyPage(ctx, cursor) {
  let max = 0;
  let viewAt = 0;
  if (cursor) {
    const parts = String(cursor).split(':');
    max = Number(parts[0]) || 0;
    viewAt = Number(parts[1]) || 0;
  }
  const j = await requestJson(
    ctx,
    `${API}/x/web-interface/history/cursor?max=${max}&view_at=${viewAt}&ps=${PAGE_SIZE}&business=archive`,
    { auth: true, requireAuth: true },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const list = Array.isArray(j.data && j.data.list) ? j.data.list : [];
  const items = [];
  for (const raw of list) {
    const item = mapHistoryItem(raw);
    if (item) items.push(item);
  }
  let next = null;
  if (list.length > 0 && j.data && j.data.cursor) {
    const candidate = `${j.data.cursor.max}:${j.data.cursor.view_at}`;
    if (candidate !== cursor) next = candidate;
  }
  return { items: uniqueById(items), next };
}

async function favFolderList(ctx) {
  const key = 'fav:folders';
  const hit = cacheGet(key);
  if (hit) return hit;
  const session = await requireSession(ctx);
  if (!session.mid) throw new ctx.Error('NeedsAuth', ctx.t('err_needs_auth'));
  const j = await requestJson(
    ctx,
    `${API}/x/v3/fav/folder/created/list-all?up_mid=${encodeURIComponent(session.mid)}`,
    { auth: true, requireAuth: true },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const folders = (Array.isArray(j.data && j.data.list) ? j.data.list : []).map((f) => ({
    id: String(f.id),
    title: cleanText(f.title || f.name || '收藏夹'),
    count: Number(f.media_count) || 0,
    collected: false,
  }));

  // Also include collected/subscribed folders (fault-tolerant)
  try {
    const cj = await requestJson(
      ctx,
      `${API}/x/v3/fav/folder/collected/list?up_mid=${encodeURIComponent(session.mid)}&pn=1&ps=20&platform=web`,
      { auth: true, requireAuth: true },
    );
    if (cj.code === 0 && Array.isArray(cj.data && cj.data.list)) {
      const seen = new Set(folders.map((f) => f.id));
      for (const f of cj.data.list) {
        const fid = String(f.id || '');
        if (!fid || seen.has(fid)) continue;
        seen.add(fid);
        folders.push({
          id: fid,
          title: cleanText(f.title || f.name || '订阅收藏夹'),
          count: Number(f.media_count) || 0,
          collected: true,
        });
      }
    }
  } catch {
    // Optional collected folders
  }

  cacheSet(key, folders, FAV_TTL_MS);
  return folders;
}

async function favFoldersPage(ctx, cursor) {
  const folders = await favFolderList(ctx);
  const mapped = folders.map((f) => ({
    id: `fav:${f.id}`,
    kind: 'folder',
    title: f.title,
    subtitle: `${f.count} 个视频${f.collected ? ' · 订阅' : ''}`,
    childCount: f.count,
  }));
  const { slice, next } = slicePage(mapped, cursor);
  return { items: uniqueById(slice), next };
}

function mapFavMedia(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const bvid = String(raw.bvid || '');
  if (!bvid) return null;
  const item = {
    id: `v:${bvid}`,
    kind: 'video',
    title: cleanText(raw.title || bvid) || bvid,
  };
  const sub = [];
  if (raw.upper && raw.upper.name) sub.push(cleanText(raw.upper.name));
  if (raw.duration) sub.push(formatDuration(raw.duration));
  if (sub.length > 0) item.subtitle = sub.join(' · ');
  if (raw.cover) {
    item.thumb = image(raw.cover);
    item.backdrop = image(raw.cover);
    item.poster = image(raw.cover);
  }
  if (raw.intro) item.overview = cleanText(raw.intro).slice(0, 600);
  if (raw.duration) item.durationMs = Math.round(Number(raw.duration) * 1000);
  const year = yearOf(raw.pubtime);
  if (year) item.year = year;
  if (Number(raw.page) > 1) item.badges = ['分P'];
  return item;
}

async function favItemsPage(ctx, mediaId, cursor) {
  const pn = cursor ? Math.max(1, parseInt(cursor, 10) || 1) : 1;
  const j = await requestJson(
    ctx,
    `${API}/x/v3/fav/resource/list?media_id=${encodeURIComponent(mediaId)}&pn=${pn}&ps=${PAGE_SIZE}&platform=web`,
    { auth: true, requireAuth: true },
  );
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const medias = Array.isArray(j.data && j.data.medias) ? j.data.medias : [];
  const items = [];
  for (const raw of medias) {
    const item = mapFavMedia(raw);
    if (item) items.push(item);
  }
  return {
    items: uniqueById(items),
    next: j.data && j.data.has_more ? String(pn + 1) : null,
  };
}

/* ------------------------------------------------------------------ */
/* playback payloads (UGC / PGC / Live / Chapters / Subtitles)         */
/* ------------------------------------------------------------------ */

function pickQn(ctx, quality) {
  const raw = quality !== null && quality !== undefined && String(quality).trim() !== ''
    ? String(quality).trim()
    : String(ctx.config.quality || 'auto');
  if (raw === 'auto') {
    return ctx.device && ctx.device.hdr === false ? 120 : 127;
  }
  if (/^\d+$/.test(raw) && !QN_BY_CONFIG[raw]) return Number(raw);
  return QN_BY_CONFIG[raw] || 120;
}

function buildDmImgParams(ctx) {
  // Compact randomized WebGL/canvas fingerprint params matching PiliPlus (lib/http/video.dart:207-244)
  const dmImgStr = ctx.crypto.base64.encode('WebGL 1.0 (OpenGL ES 2.0 Chromium)').slice(0, -2);
  const dmCoverImgStr = ctx.crypto.base64.encode('ANGLE (Qualcomm, Adreno (TM) 740)OpenGL ES 3.2').slice(0, -2);
  return {
    dm_img_list: '[]',
    dm_img_str: dmImgStr,
    dm_cover_img_str: dmCoverImgStr,
    dm_img_inter: '{"ds":[],"wh":[3840,2160,90],"of":[0,0,0]}',
  };
}

async function fetchUgcPlayurl(ctx, meta, quality) {
  const mixin = await getWbiMixin(ctx);
  const session = await getSession(ctx);
  const dmParams = buildDmImgParams(ctx);
  const params = {
    bvid: meta.bvid,
    cid: meta.cid,
    fnval: 4048,
    fnver: 0,
    fourk: 1,
    qn: pickQn(ctx, quality),
    web_location: '1315873',
    ...dmParams,
  };
  if (!session) params.try_look = 1;
  const url = signedUrl(ctx, mixin, `${API}/x/player/wbi/playurl`, params);
  const j = await requestJson(ctx, url, { auth: true });
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  return j.data || {};
}

async function fetchPgcPlayurl(ctx, meta, quality) {
  const url =
    `${API}/pgc/player/web/playurl?ep_id=${encodeURIComponent(meta.epId)}` +
    `&cid=${encodeURIComponent(meta.cid)}&avid=${encodeURIComponent(meta.aid)}` +
    `&module=bangumi&fnval=4048&fnver=0&fourk=1` +
    `&qn=${pickQn(ctx, quality)}`;
  const j = await requestJson(ctx, url, {
    auth: true,
    referer: `https://www.bilibili.com/bangumi/play/ep${meta.epId}`,
  });
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  return j.result || j.data || {};
}

async function fetchLivePlayback(ctx, roomId, quality) {
  const qn = quality && /^\d+$/.test(String(quality)) ? Number(quality) : 10000;
  const playUrl =
    `${LIVE_API}/xlive/web-room/v2/index/getRoomPlayInfo?room_id=${encodeURIComponent(roomId)}` +
    `&protocol=0,1&format=0,1,2&codec=0,1,2&qn=${qn}&ptype=8&platform=web&dolby=5&panorama=1`;
  const j = await requestJson(ctx, playUrl, { auth: true, referer: LIVE_REFERER });
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  const d = j.data || {};
  if (Number(d.live_status) !== 1) {
    throw new ctx.Error('Unavailable', ctx.t('err_live_offline'));
  }

  const realRoomId = Number(d.room_id || roomId);
  const streams = (d.playurl_info && d.playurl_info.playurl && d.playurl_info.playurl.stream) || [];
  const qnDescs = (d.playurl_info && d.playurl_info.playurl && d.playurl_info.playurl.g_qn_desc) || [];
  const qnLabelMap = {};
  for (const item of qnDescs) {
    if (item && item.qn) qnLabelMap[String(item.qn)] = cleanText(item.desc || LIVE_QN_LABELS[item.qn] || `${item.qn}`);
  }

  // Prefer http_hls (fmp4 / ts) over http_stream (flv), matching codecs supported by device
  const supportedCodecs = deviceCodecs(ctx);
  const candidates = [];
  for (const st of streams) {
    const proto = String(st.protocol_name || '');
    for (const fmt of st.format || []) {
      const fmtName = String(fmt.format_name || '');
      for (const cod of fmt.codec || []) {
        const cname = String(cod.codec_name || 'avc').toLowerCase();
        if (cname === 'hevc' && !supportedCodecs.includes('hevc')) continue;
        if (cname === 'av1' && !supportedCodecs.includes('av1')) continue;
        const baseUrl = String(cod.base_url || '');
        const info = Array.isArray(cod.url_info) ? cod.url_info[0] : null;
        if (!baseUrl || !info || !info.host) continue;
        const fullUrl = httpsUrl(`${info.host}${baseUrl}${info.extra || ''}`);
        if (!fullUrl) continue;
        const score = (proto === 'http_hls' ? 100 : 50) +
          (fmtName === 'fmp4' ? 20 : (fmtName === 'ts' ? 15 : 5)) +
          (cname === 'hevc' ? 4 : 2);
        candidates.push({
          score,
          url: fullUrl,
          mime: proto === 'http_hls' ? 'application/x-mpegURL' : 'video/x-flv',
          currentQn: Number(cod.current_qn || qn),
          acceptQn: Array.isArray(cod.accept_qn) ? cod.accept_qn : [],
        });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best) throw new ctx.Error('Unsupported', ctx.t('err_no_stream'));

  const qualities = best.acceptQn.map((q) => ({
    id: String(q),
    label: qnLabelMap[String(q)] || LIVE_QN_LABELS[q] || `画质 ${q}`,
    selected: Number(q) === best.currentQn,
  }));
  if (qualities.length === 0) {
    qualities.push({ id: String(best.currentQn), label: LIVE_QN_LABELS[best.currentQn] || '原画', selected: true });
  }

  // Fetch live danmaku WS handshake metadata (token + host_list) for host native WS daemon
  let liveDanmaku = null;
  try {
    const session = await getSession(ctx);
    const buvid = await ensureBuvid(ctx);
    const dmRes = await requestJson(
      ctx,
      `${LIVE_API}/xlive/web-room/v1/index/getDanmuInfo?id=${encodeURIComponent(realRoomId)}&type=0`,
      { auth: true, referer: LIVE_REFERER },
    );
    if (dmRes.code === 0 && dmRes.data) {
      const hosts = Array.isArray(dmRes.data.host_list) ? dmRes.data.host_list : [];
      liveDanmaku = {
        provider: 'bilibili',
        roomId: realRoomId,
        token: String(dmRes.data.token || ''),
        hostList: hosts
          .filter((h) => h && h.host)
          .map((h) => ({
            host: String(h.host),
            port: Number(h.port) || 2243,
            wssPort: Number(h.wss_port) || 443,
            wsPort: Number(h.ws_port) || 2244,
          })),
        uid: session && session.mid ? Number(session.mid) : 0,
        ...(buvid && buvid.buvid3 ? { buvid: buvid.buvid3 } : {}),
      };
    }
  } catch (err) {
    ctx.log.debug(`bilibili live danmu info skipped: ${err.message || err}`);
  }

  const result = {
    title: `直播间 ${realRoomId}`,
    url: best.url,
    mime: best.mime,
    live: true,
    headers: { Referer: LIVE_REFERER, 'User-Agent': UA },
    qualities,
    session: `live-${realRoomId}`,
  };
  if (liveDanmaku) result.liveDanmaku = liveDanmaku;
  return result;
}

function buildQualities(ctx, data, meta) {
  const dashVideos = Array.isArray(data.dash && data.dash.video) ? data.dash.video : [];
  const available = new Set(dashVideos.map((v) => String(v.id)));
  const formats = Array.isArray(data.support_formats) ? data.support_formats : [];
  let selected = data.quality === undefined || data.quality === null ? '' : String(data.quality);
  if (available.size > 0 && !available.has(selected)) {
    selected = '';
    const ranked = Array.from(available).sort((a, b) => Number(b) - Number(a));
    if (ranked.length > 0) selected = ranked[0];
  }
  const list = [];
  for (const f of formats) {
    const id = String(f.quality);
    if (!id || id === 'undefined' || id === 'null') continue;
    const option = {
      id,
      label: cleanText(f.new_description || f.display_desc || QUALITY_LABELS[id] || `清晰度 ${id}`),
    };
    if (id === selected) option.selected = true;
    if (available.size > 0 && !available.has(id)) {
      option.locked = f.need_vip ? ctx.t('lock_vip') : ctx.t('lock_login');
    }
    list.push(option);
  }
  if (list.length === 0) {
    for (const id of available) {
      list.push({
        id,
        label: QUALITY_LABELS[id] || id,
        selected: id === selected,
      });
    }
  }
  if (list.length === 0 && meta) {
    list.push({ id: 'auto', label: '自动', selected: true });
  }
  return list;
}

async function fetchPlayerV2Info(ctx, meta) {
  const out = { subtitles: [], chapters: [] };
  if (!meta.aid || !meta.cid) return out;
  try {
    const mixin = await getWbiMixin(ctx);
    const url = signedUrl(ctx, mixin, `${API}/x/player/wbi/v2`, {
      aid: meta.aid,
      cid: meta.cid,
    });
    const j = await requestJson(ctx, url, { auth: true });
    if (j.code !== 0 || !j.data) return out;

    const subList =
      j.data.subtitle && Array.isArray(j.data.subtitle.subtitles)
        ? j.data.subtitle.subtitles
        : [];
    for (let i = 0; i < subList.length; i++) {
      const s = subList[i] || {};
      const raw = s.subtitle_url || s.subtitle_url_v2 || '';
      const url2 = httpsUrl(raw);
      if (!url2) continue;
      // Strip login cookies from aisubtitle.hdslb.com CDN requests (only Referer + UA)
      const entry = {
        id: String(s.id || s.id_str || `sub-${i}`),
        label: cleanText(s.lan_doc || s.lan || '字幕') || '字幕',
        url: url2,
        format: 'json',
        headers: { Referer: REFERER, 'User-Agent': UA },
      };
      if (s.lan) entry.lang = String(s.lan);
      if (i === 0) entry.default = true;
      out.subtitles.push(entry);
    }

    const viewPoints = Array.isArray(j.data.view_points) ? j.data.view_points : [];
    for (const vp of viewPoints) {
      if (!vp || vp.from === undefined) continue;
      const startMs = Math.max(0, Math.round(Number(vp.from) * 1000));
      const endMs = vp.to !== undefined ? Math.max(startMs, Math.round(Number(vp.to) * 1000)) : undefined;
      const title = cleanText(vp.content || '章节') || '章节';
      const ch = { title, startMs, kind: 'chapter' };
      if (endMs && endMs > startMs) ch.endMs = endMs;
      out.chapters.push(ch);
    }
  } catch (err) {
    ctx.log.debug(`bilibili player/v2 info unavailable: ${err.message || err}`);
  }

  // Optional SponsorBlock (bsbsb.top) skip segments
  if (ctx.config.sponsorBlock === true && meta.bvid) {
    try {
      const sbUrl = `${SPONSOR_API}/api/skipSegments?videoID=${encodeURIComponent(meta.bvid)}&cid=${encodeURIComponent(meta.cid)}`;
      const segs = await requestJson(ctx, sbUrl, { skipBuvid: true, noCookie: true, referer: REFERER });
      if (Array.isArray(segs)) {
        const kindMap = {
          sponsor: 'commercial',
          selfpromo: 'commercial',
          intro: 'intro',
          outro: 'credits',
          preview: 'preview',
          filler: 'recap',
        };
        const titleMap = {
          sponsor: '恰饭广告',
          selfpromo: '推广片段',
          intro: '片头',
          outro: '片尾',
          preview: '预告',
          filler: '注水片段',
        };
        for (const s of segs) {
          if (!s || !Array.isArray(s.segment) || s.segment.length < 2) continue;
          const startMs = Math.max(0, Math.round(Number(s.segment[0]) * 1000));
          const endMs = Math.max(startMs, Math.round(Number(s.segment[1]) * 1000));
          if (endMs <= startMs) continue;
          const cat = String(s.category || '').toLowerCase();
          out.chapters.push({
            title: titleMap[cat] || `空降 · ${cat}`,
            startMs,
            endMs,
            kind: kindMap[cat] || 'chapter',
          });
        }
      }
    } catch {
      // SponsorBlock 404 (no segments) or offline is normal
    }
  }

  out.chapters.sort((a, b) => a.startMs - b.startMs);
  return out;
}

function collectDashAudioTracks(dash) {
  const rawList = [];
  if (dash.flac && dash.flac.audio && (dash.flac.audio.baseUrl || dash.flac.audio.base_url)) {
    rawList.push(dash.flac.audio);
  }
  if (dash.dolby && Array.isArray(dash.dolby.audio)) {
    for (const a of dash.dolby.audio) rawList.push(a);
  }
  for (const a of dash.audio || []) rawList.push(a);

  const seen = new Set();
  const audios = [];
  for (const a of rawList) {
    if (!a) continue;
    const url = httpsUrl(a.baseUrl || a.base_url);
    if (!url) continue;
    const id = String(a.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const seg = a.SegmentBase || a.segment_base || {};
    const track = {
      id,
      url,
      mime: a.mimeType || a.mime_type || 'audio/mp4',
      codecs: String(a.codecs || ''),
      bandwidth: Number(a.bandwidth) || 0,
    };
    const backups = (a.backupUrl || a.backup_url || []).map(httpsUrl).filter(Boolean);
    if (backups.length > 0) track.backupUrls = backups;
    if (seg.Initialization || seg.initialization) {
      track.initRange = String(seg.Initialization || seg.initialization);
    }
    if (seg.indexRange) track.indexRange = String(seg.indexRange);
    audios.push(track);
  }
  return audios;
}

function buildPlayback(ctx, data, meta, quality, audio) {
  if (!data || typeof data !== 'object') {
    throw new ctx.Error('Unavailable', ctx.t('err_no_stream'));
  }
  if (data.is_drm === true || data.is_drm === 1) {
    throw new ctx.Error('Unsupported', ctx.t('err_drm'));
  }
  if (data.is_preview === true || data.is_preview === 1) {
    throw new ctx.Error('Forbidden', ctx.t('err_preview'));
  }

  const streamHeaders = { Referer: REFERER, 'User-Agent': UA };
  const dash = data.dash;
  const dashDurationMs = dash ? Math.round(Number(dash.duration || 0) * 1000) : 0;
  const durationMs = Number(data.timelength) || dashDurationMs || meta.durationMs || 0;

  if (dash && Array.isArray(dash.video) && dash.video.length > 0) {
    const codecs = deviceCodecs(ctx);
    const videos = [];
    for (const v of dash.video) {
      const codec = codecNameOf(v);
      if (codecs.indexOf(codec) < 0) continue;
      const url = httpsUrl(v.baseUrl || v.base_url);
      if (!url) continue;
      const seg = v.SegmentBase || v.segment_base || {};
      const track = {
        id: `v-${v.id}-${codec}`,
        url,
        mime: v.mimeType || v.mime_type || 'video/mp4',
        codecs: String(v.codecs || ''),
        bandwidth: Number(v.bandwidth) || 0,
        quality: String(v.id),
      };
      const backups = (v.backupUrl || v.backup_url || []).map(httpsUrl).filter(Boolean);
      if (backups.length > 0) track.backupUrls = backups;
      if (Number(v.width) > 0) track.width = Math.round(Number(v.width));
      if (Number(v.height) > 0) track.height = Math.round(Number(v.height));
      const frameRate = Number(v.frameRate);
      if (frameRate > 0) track.frameRate = Math.round(frameRate * 1000) / 1000;
      if (seg.Initialization || seg.initialization) {
        track.initRange = String(seg.Initialization || seg.initialization);
      }
      if (seg.indexRange) track.indexRange = String(seg.indexRange);
      videos.push(track);
    }
    if (videos.length === 0) throw new ctx.Error('Unsupported', ctx.t('err_codec'));

    let audios = collectDashAudioTracks(dash);
    if (audio && audios.length > 1) {
      const idx = audios.findIndex((a) => a.id === String(audio));
      if (idx > 0) {
        const picked = audios.splice(idx, 1)[0];
        audios = [picked, ...audios];
      }
    }

    return {
      title: meta.title,
      durationMs: durationMs > 0 ? durationMs : 1,
      dash: { video: videos, audio: audios },
      headers: streamHeaders,
      qualities: buildQualities(ctx, data, meta),
      audios: audios.map((a) => ({
        id: a.id,
        label: AUDIO_LABELS[a.id] || `音轨 ${a.id}`,
        lang: 'zh',
      })),
      expiresAt: Date.now() + PLAY_URL_TTL_MS,
      next: meta.next,
      session: meta.session,
    };
  }

  const durl = Array.isArray(data.durl) ? data.durl : [];
  if (durl.length === 1) {
    const url = httpsUrl(durl[0].url);
    if (url) {
      return {
        title: meta.title,
        url,
        headers: streamHeaders,
        qualities: buildQualities(ctx, data, meta),
        expiresAt: Date.now() + PLAY_URL_TTL_MS,
        next: meta.next,
        session: meta.session,
      };
    }
  }
  throw new ctx.Error('Unsupported', ctx.t('err_no_stream'));
}

/* ------------------------------------------------------------------ */
/* danmaku seg.so loader + list.so fallback                            */
/* ------------------------------------------------------------------ */

async function fetchDanmakuSegment(ctx, cid, segIdx) {
  const key = `dm:${cid}:${segIdx}`;
  const hit = dmCacheGet(key);
  if (hit) return hit;

  try {
    const url = `${API}/x/v2/dm/web/seg.so?type=1&oid=${encodeURIComponent(cid)}&segment_index=${segIdx}`;
    const resp = await requestRaw(ctx, url, {
      auth: true,
      accept: 'application/octet-stream, */*',
    });
    const ab = resp.bytes();
    const u8 = new Uint8Array(ab);
    const decoded = ctx.protobuf && typeof ctx.protobuf.decodeBiliDmSeg === 'function'
      ? await ctx.protobuf.decodeBiliDmSeg(u8)
      : decodeBiliDmSegWire(u8);
    const normalized = normalizeDanmakuElems(decoded);
    dmCacheSet(key, normalized);
    return normalized;
  } catch (err) {
    ctx.log.debug(`bilibili seg.so (${cid}#${segIdx}) failed: ${err.message || err}`);
  }

  // Fallback to legacy list.so deflate XML only when host exposes ctx.crypto.inflateRaw
  if (ctx.crypto && typeof ctx.crypto.inflateRaw === 'function') {
    const fullKey = `dmxml:${cid}`;
    const cachedXml = dmCacheGet(fullKey);
    if (cachedXml) return cachedXml;
    try {
      const resp = await requestRaw(ctx, `${COMMENT_API}/${encodeURIComponent(cid)}.xml`, {
        skipBuvid: true,
        noCookie: true,
        accept: 'application/xml, text/xml, */*',
      });
      const rawBytes = new Uint8Array(resp.bytes());
      let xmlText;
      // If server/mock returned raw deflate bytes, inflate them; if plain XML ('<'), decode directly
      if (rawBytes.length > 0 && rawBytes[0] === 0x3c) {
        xmlText = new TextDecoder().decode(rawBytes);
      } else {
        const inflated = await ctx.crypto.inflateRaw(rawBytes);
        xmlText = new TextDecoder().decode(inflated instanceof Uint8Array ? inflated : new Uint8Array(inflated));
      }
      const parsed = parseListSoXml(xmlText);
      dmCacheSet(fullKey, parsed);
      return parsed;
    } catch (err) {
      ctx.log.debug(`bilibili list.so XML fallback failed: ${err.message || err}`);
    }
  }

  return [];
}

/* ------------------------------------------------------------------ */
/* login helpers                                                       */
/* ------------------------------------------------------------------ */

const QR_MAX_BYTES = 134;
const QR_BASE = 'https://account.bilibili.com/h5/account-h5/auth/scan-web';

function utf8ByteLength(text) {
  const s = String(text || '');
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function fitQrPayload(ctx, url, qrcodeKey) {
  const full = String(url || '');
  const candidates = [
    full,
    full.replace(/&from=[^&]*/i, ''),
    full.replace(/&from=[^&]*/i, '').replace(/&callback=[^&]*/i, ''),
    full
      .replace(/&from=[^&]*/i, '')
      .replace(/&callback=[^&]*/i, '')
      .replace(/&navhide=[^&]*/i, ''),
    `${QR_BASE}?qrcode_key=${encodeURIComponent(qrcodeKey)}`,
  ];
  for (const candidate of candidates) {
    if (candidate && utf8ByteLength(candidate) <= QR_MAX_BYTES) return candidate;
  }
  throw new ctx.Error('Unavailable', ctx.t('err_qr_too_long'));
}

function parseUrlParams(url) {
  const out = {};
  const s = String(url || '');
  const q = s.indexOf('?');
  if (q < 0) return out;
  const query = s.slice(q + 1).split('#')[0];
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = eq >= 0 ? pair.slice(0, eq) : pair;
    const value = eq >= 0 ? pair.slice(eq + 1) : '';
    if (key && !(key in out)) out[key] = value;
  }
  return out;
}

function parseCookieHeader(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const piece = part.trim();
    if (!piece) continue;
    const eq = piece.indexOf('=');
    if (eq <= 0) continue;
    out[piece.slice(0, eq)] = piece.slice(eq + 1);
  }
  return out;
}

async function fetchProfile(ctx, session) {
  let j;
  try {
    j = await requestJson(ctx, `${API}/x/web-interface/nav`, { auth: true });
  } catch (err) {
    ctx.log.warn(`bilibili profile fetch failed: ${err.message || err}`);
    return { name: '哔哩哔哩用户' };
  }
  const data = (j && j.data) || {};
  if (!data.isLogin) throw new ctx.Error('AuthFailed', ctx.t('err_auth_failed'));
  const name = cleanText(data.uname || '哔哩哔哩用户') || '哔哩哔哩用户';
  const user = { name };
  if (data.face) user.avatar = image(data.face);
  const mid = Number(data.mid);
  if (Number.isFinite(mid) && mid > 0) session.mid = String(mid);
  return user;
}

/* ------------------------------------------------------------------ */
/* search helpers (direct ID/link jump, search/all/v2, search/type)    */
/* ------------------------------------------------------------------ */

function searchHeaders(searchType, keyword) {
  return {
    origin: SEARCH_ORIGIN,
    referer: `https://search.bilibili.com/${encodeURIComponent(searchType)}?keyword=${encodeURIComponent(keyword)}`,
  };
}

async function expandB23ShortLink(ctx, text) {
  const m = /https?:\/\/b23\.tv\/[0-9A-Za-z_-]+/i.exec(text);
  if (!m) return text;
  const shortUrl = m[0].replace(/^http:/i, 'https:');
  try {
    const resp = await ctx.fetch(shortUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': UA, Referer: REFERER },
    });
    const loc = (resp.headers && (resp.headers.location || resp.headers.Location)) || '';
    if (loc) return String(loc);
  } catch (err) {
    ctx.log.debug(`bilibili b23.tv resolve skipped: ${err.message || err}`);
  }
  return text;
}

async function resolveDirectSearchTarget(ctx, keyword, kind) {
  const target = await expandB23ShortLink(ctx, keyword);

  const roomMatch =
    /^(?:live:|房间号?\s*|https?:\/\/live\.bilibili\.com\/)(\d{2,10})(?:[/?#].*)?$/i.exec(target) ||
    (kind === 'live' && /^(\d{2,10})$/.exec(target));
  if (roomMatch) {
    try {
      const j = await requestJson(
        ctx,
        `${LIVE_API}/room/v1/Room/get_info?room_id=${encodeURIComponent(roomMatch[1])}`,
        { auth: true, referer: LIVE_REFERER },
      );
      if (j.code === 0 && j.data && j.data.room_id) {
        const roomItem = mapLiveRoomItem({
          room_id: j.data.room_id,
          title: j.data.title,
          area_name: j.data.area_name,
          online: j.data.online,
          cover: j.data.user_cover || j.data.keyframe,
          live_status: j.data.live_status,
        });
        if (roomItem) return { items: [roomItem], next: null };
      }
    } catch {
      // Fall through to standard search
    }
  }

  const bvMatch = /(?:^|\/|\s)(BV1[0-9A-Za-z]{9})(?:$|[/?#\s])/i.exec(target);
  if (bvMatch) {
    const bvid = `BV1${bvMatch[1].slice(3)}`;
    try {
      const view = await fetchView(ctx, bvid);
      return { items: [mapVideoDetail(ctx, view)], next: null };
    } catch {
      // Fall through to standard search
    }
  }

  const avMatch = /^(?:https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/)?av(\d{1,12})(?:[/?#].*)?$/i.exec(target);
  if (avMatch) {
    try {
      const view = await fetchViewByAid(ctx, avMatch[1]);
      return { items: [mapVideoDetail(ctx, view)], next: null };
    } catch {
      // Fall through to standard search
    }
  }

  const ssMatch = /^(?:https?:\/\/(?:www\.|m\.)?bilibili\.com\/bangumi\/play\/)?ss(\d{1,10})(?:[/?#].*)?$/i.exec(target);
  if (ssMatch) {
    try {
      const season = await fetchSeasonById(ctx, Number(ssMatch[1]));
      return { items: [mapPgcSeasonCard(season)], next: null };
    } catch {
      // Fall through to standard search
    }
  }

  const epMatch = /^(?:https?:\/\/(?:www\.|m\.)?bilibili\.com\/bangumi\/play\/)?ep(\d{1,10})(?:[/?#].*)?$/i.exec(target);
  if (epMatch) {
    try {
      const epId = Number(epMatch[1]);
      const season = await fetchSeasonByEp(ctx, epId);
      const ep = season.episodes.find((e) => e.epId === epId);
      if (ep) return { items: [mapPgcEpisode(season, ep)], next: null };
    } catch {
      // Fall through to standard search
    }
  }

  return null;
}

async function fetchSearchType(ctx, mixin, searchType, keyword, page, extraParams = {}) {
  const params = {
    search_type: searchType,
    keyword,
    page,
    page_size: PAGE_SIZE,
    platform: 'pc',
    web_location: '1430654',
    ...extraParams,
  };
  const url = signedUrl(ctx, mixin, `${API}/x/web-interface/wbi/search/type`, params);
  const j = await requestJson(ctx, url, { auth: true, ...searchHeaders(searchType, keyword) });
  if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  return j.data || {};
}

async function searchUsersAsItems(ctx, mixin, keyword, page) {
  const data = await fetchSearchType(ctx, mixin, 'bili_user', keyword, page);
  const list = Array.isArray(data.result) ? data.result : [];
  const items = [];
  for (const user of list) {
    if (!user || typeof user !== 'object') continue;
    const uname = cleanText(user.uname || '');
    const fansText = Number(user.fans) > 0 ? `${formatCount(user.fans)}粉丝` : '';
    const resList = Array.isArray(user.res) ? user.res : [];
    for (const v of resList) {
      const mapped = mapArchiveItem(ctx, {
        ...v,
        author: uname || v.author,
      });
      if (!mapped) continue;
      if (uname && fansText) {
        mapped.subtitle = `${uname} · ${fansText}`;
      }
      items.push(mapped);
    }
  }
  const numPages = Number(data.numPages) || 0;
  const hasNext = numPages > page && page < MAX_SEARCH_PAGE;
  return { items: uniqueById(items), next: hasNext ? String(page + 1) : null };
}

/* ------------------------------------------------------------------ */
/* plugin entry                                                        */
/* ------------------------------------------------------------------ */

export default {
  async home(ctx) {
    const session = await getSession(ctx);
    const tasks = [];
    if (session) {
      tasks.push({
        id: 'bili-history',
        title: ctx.t('shelf_history'),
        style: 'continue',
        load: () => historyShelf(ctx),
      });
      tasks.push({
        id: 'bili-dynamic',
        title: ctx.t('shelf_dynamic'),
        style: 'thumb',
        more: 'dynamic',
        load: () => dynamicPage(ctx, null).then((p) => p.items),
      });
      tasks.push({
        id: 'bili-watchlater',
        title: ctx.t('shelf_watchlater'),
        style: 'thumb',
        more: 'watchlater',
        load: () => watchLaterPage(ctx, null).then((p) => p.items),
      });
      tasks.push({
        id: 'bili-follow-bangumi',
        title: ctx.t('shelf_follow_bangumi'),
        style: 'poster',
        more: 'follow_bangumi',
        load: () => followPgcPage(ctx, 1, null).then((p) => p.items),
      });
      tasks.push({
        id: 'bili-live-follow',
        title: ctx.t('shelf_live_follow'),
        style: 'thumb',
        more: 'live_follow',
        load: () => liveFollowingPage(ctx, null).then((p) => p.items),
      });
    }
    tasks.push({
      id: 'bili-recommend',
      title: ctx.t('shelf_recommend'),
      style: 'thumb',
      more: 'recommend',
      load: () => recommendPage(ctx, null).then((page) => page.items),
    });
    tasks.push({
      id: 'bili-popular',
      title: ctx.t('shelf_popular'),
      style: 'thumb',
      more: 'popular',
      load: () => popularPage(ctx, null).then((page) => page.items),
    });
    tasks.push({
      id: 'bili-weekly',
      title: ctx.t('shelf_weekly'),
      style: 'thumb',
      more: 'weekly',
      load: () => weeklyPage(ctx, null, null).then((page) => page.items),
    });
    tasks.push({
      id: 'bili-ranking',
      title: ctx.t('shelf_ranking'),
      style: 'poster',
      more: 'ranking',
      load: () => rankingPage(ctx, null).then((page) => page.items),
    });
    tasks.push({
      id: 'bili-bangumi',
      title: ctx.t('shelf_bangumi'),
      style: 'poster',
      more: 'bangumi',
      load: () => pgcRankPage(ctx, 1, null).then((page) => page.items),
    });
    tasks.push({
      id: 'bili-movie',
      title: ctx.t('shelf_movie'),
      style: 'poster',
      more: 'movie',
      load: () => pgcRankPage(ctx, 2, null).then((page) => page.items),
    });
    tasks.push({
      id: 'bili-variety',
      title: ctx.t('shelf_variety'),
      style: 'poster',
      more: 'variety',
      load: () => pgcRankPage(ctx, 7, null).then((page) => page.items),
    });
    tasks.push({
      id: 'bili-live',
      title: ctx.t('shelf_live'),
      style: 'thumb',
      more: 'live',
      load: () => liveAreaPage(ctx, 0, null).then((page) => page.items),
    });

    const settled = await Promise.allSettled(tasks.map((t) => t.load()));
    const shelves = [];
    let contentCount = 0;
    let firstError = null;
    for (let i = 0; i < settled.length; i++) {
      const result = settled[i];
      const task = tasks[i];
      if (result.status === 'fulfilled') {
        if (Array.isArray(result.value) && result.value.length > 0) {
          const shelf = { id: task.id, title: task.title, items: uniqueById(result.value) };
          if (task.style) shelf.style = task.style;
          if (task.more) shelf.more = task.more;
          shelves.push(shelf);
          contentCount++;
        }
      } else {
        if (result.reason && result.reason.code === 'NeedsAuth') throw result.reason;
        if (!firstError) firstError = result.reason;
        ctx.log.warn(
          `bilibili home shelf ${task.id} failed: ${(result.reason && result.reason.message) || result.reason}`,
        );
      }
    }

    shelves.push({
      id: 'bili-regions',
      title: ctx.t('shelf_regions'),
      style: 'category',
      items: uniqueById(regionItems()),
    });

    if (contentCount === 0 && firstError) throw firstError;
    return shelves;
  },

  async categories(ctx) {
    const session = await getSession(ctx);
    const list = [
      { id: 'recommend', title: ctx.t('shelf_recommend'), icon: 'collection' },
      { id: 'popular', title: ctx.t('cat_popular'), icon: 'video' },
      { id: 'weekly', title: ctx.t('cat_weekly'), icon: 'collection' },
      { id: 'precious', title: ctx.t('cat_precious'), icon: 'collection' },
      { id: 'ranking', title: ctx.t('cat_ranking'), icon: 'collection' },
      { id: 'bangumi', title: ctx.t('cat_bangumi'), icon: 'tv' },
      { id: 'guochuang', title: ctx.t('cat_guochuang'), icon: 'tv' },
      { id: 'movie', title: ctx.t('cat_movie'), icon: 'movie' },
      { id: 'tv', title: ctx.t('cat_tv'), icon: 'tv' },
      { id: 'doc', title: ctx.t('cat_doc'), icon: 'movie' },
      { id: 'variety', title: ctx.t('cat_variety'), icon: 'tv' },
      { id: 'live', title: ctx.t('cat_live'), icon: 'live' },
    ];
    if (session) {
      list.push({ id: 'dynamic', title: ctx.t('cat_dynamic'), icon: 'video' });
      list.push({ id: 'watchlater', title: ctx.t('cat_watchlater'), icon: 'collection' });
      list.push({ id: 'follow_bangumi', title: ctx.t('cat_follow_bangumi'), icon: 'tv' });
      list.push({ id: 'follow_cinema', title: ctx.t('cat_follow_cinema'), icon: 'movie' });
      list.push({ id: 'live_follow', title: ctx.t('cat_live_follow'), icon: 'live' });
      list.push({ id: 'history', title: ctx.t('cat_history'), icon: 'collection' });
      list.push({ id: 'favs', title: ctx.t('cat_favs'), icon: 'folder' });
    }
    for (const region of UGC_REGIONS) {
      list.push({ id: `region:${region.rid}`, title: region.title, icon: 'folder' });
    }
    for (const area of LIVE_AREAS.slice(1)) {
      list.push({ id: `live_area:${area.id}`, title: area.title, icon: 'live' });
    }
    return list;
  },

  async filters(ctx, { categoryId = '' } = {}) {
    const id = String(categoryId || '').trim();
    if (id === 'live' || id === 'live_follow' || id.indexOf('live_area:') === 0) {
      return {
        sorts: [],
        filters: [],
        supportsSearchWithFilters: false,
        supportsBrowseQuery: true,
        supportsHideWatched: false,
      };
    }

    const pgcSeasonType =
      PGC_CATEGORY_SEASON_TYPE[id] ||
      (id.indexOf('region:') === 0 ? LEGACY_REGION_TO_PGC[parseInt(id.slice(7), 10)] : null);
    if (pgcSeasonType) {
      const spec = await fetchPgcIndexConditions(ctx, pgcSeasonType);
      return {
        sorts: spec.sorts,
        filters: spec.filters,
        defaultSort: spec.sorts[0]?.value || '3',
        supportsSearchWithFilters: false,
        supportsBrowseQuery: true,
        supportsHideWatched: true,
      };
    }

    if (id === 'weekly') {
      let issueOptions = [];
      try {
        const seriesList = await fetchWeeklySeriesList(ctx);
        issueOptions = seriesList.slice(0, 20).map((s) => ({
          value: String(s.number),
          label: s.subject ? `${s.name} · ${s.subject}` : s.name,
        }));
      } catch {
        // Fallback without issue list
      }
      return {
        sorts: [],
        filters: issueOptions.length > 0
          ? [{ key: 'number', label: '期数', kind: 'select', options: issueOptions }]
          : [],
        supportsSearchWithFilters: false,
        supportsBrowseQuery: true,
        supportsHideWatched: true,
      };
    }

    if (id.indexOf('region:') === 0) {
      const rid = parseInt(id.slice(7), 10);
      const region = findRegionByRid(rid);
      const leaf = !region ? findSubRegionByRid(rid) : null;
      if (region) {
        const subOptions = [
          { value: '0', label: `全部${region.title}` },
          ...region.subRegions.map((s) => ({ value: String(s.rid), label: s.title })),
        ];
        return {
          sorts: [
            { value: 'rank', label: '分区热门榜' },
            { value: 'rcmd', label: '精选推荐' },
            { value: 'click', label: '最多播放' },
            { value: 'stow', label: '最多收藏' },
            { value: 'dm', label: '最多弹幕' },
          ],
          filters: [
            {
              key: 'sub_rid',
              label: '子分区',
              kind: 'select',
              options: subOptions,
            },
          ],
          defaultSort: 'rank',
          supportsSearchWithFilters: false,
          supportsBrowseQuery: true,
          supportsHideWatched: true,
        };
      }
      if (leaf) {
        return {
          sorts: [
            { value: 'click', label: '最多播放' },
            { value: 'stow', label: '最多收藏' },
            { value: 'dm', label: '最多弹幕' },
            { value: 'scores', label: '最多评论' },
          ],
          filters: [],
          defaultSort: 'click',
          supportsSearchWithFilters: false,
          supportsBrowseQuery: true,
          supportsHideWatched: true,
        };
      }
    }

    if (!id) {
      return {
        sorts: [
          { value: 'totalrank', label: '综合排序' },
          { value: 'click', label: '最多播放' },
          { value: 'pubdate', label: '最新发布' },
          { value: 'dm', label: '最多弹幕' },
          { value: 'stow', label: '最多收藏' },
        ],
        filters: [
          {
            key: 'search_type',
            label: '内容类型',
            kind: 'select',
            options: [
              { value: 'all', label: '综合' },
              { value: 'video', label: '视频' },
              { value: 'media_ft', label: '影视（电影/剧集/纪录片/综艺）' },
              { value: 'media_bangumi', label: '番剧/国创' },
              { value: 'live_room', label: '直播间' },
              { value: 'bili_user', label: 'UP主' },
            ],
          },
          {
            key: 'duration',
            label: '时长',
            kind: 'select',
            options: [
              { value: '0', label: '全部时长' },
              { value: '1', label: '10分钟以下' },
              { value: '2', label: '10-30分钟' },
              { value: '3', label: '30-60分钟' },
              { value: '4', label: '60分钟以上' },
            ],
          },
          {
            key: 'tids',
            label: '分区',
            kind: 'select',
            options: SEARCH_TIDS_OPTIONS,
          },
        ],
        defaultSort: 'totalrank',
        supportsSearchWithFilters: true,
        supportsBrowseQuery: true,
        supportsHideWatched: true,
      };
    }

    return {
      sorts: [],
      filters: [],
      supportsSearchWithFilters: false,
      supportsBrowseQuery: true,
      supportsHideWatched: id !== 'favs',
    };
  },

  async browse(ctx, { categoryId = '', cursor = null, sort = null, filters = null, query = null } = {}) {
    const id = String(categoryId || '');
    const cleanQuery = query ? String(query).trim() : '';

    if (!id) {
      if (cleanQuery) {
        return this.search(ctx, { query: cleanQuery, cursor, sort, filters });
      }
      return {
        items: uniqueById([
          { id: 'recommend', kind: 'folder', title: ctx.t('shelf_recommend') },
          { id: 'popular', kind: 'folder', title: ctx.t('cat_popular') },
          { id: 'weekly', kind: 'folder', title: ctx.t('cat_weekly') },
          { id: 'precious', kind: 'folder', title: ctx.t('cat_precious') },
          { id: 'ranking', kind: 'folder', title: ctx.t('cat_ranking') },
          { id: 'bangumi', kind: 'folder', title: ctx.t('cat_bangumi') },
          { id: 'guochuang', kind: 'folder', title: ctx.t('cat_guochuang') },
          { id: 'movie', kind: 'folder', title: ctx.t('cat_movie') },
          { id: 'tv', kind: 'folder', title: ctx.t('cat_tv') },
          { id: 'doc', kind: 'folder', title: ctx.t('cat_doc') },
          { id: 'variety', kind: 'folder', title: ctx.t('cat_variety') },
          { id: 'live', kind: 'folder', title: ctx.t('cat_live') },
          ...regionItems(),
        ]),
        next: null,
      };
    }

    // Inline browse search forwarding for all categories with supportsBrowseQuery=true
    if (cleanQuery) {
      if (id === 'live' || id === 'live_follow' || id.indexOf('live_area:') === 0) {
        return this.search(ctx, { query: cleanQuery, cursor, kind: 'live' });
      }
      const pgcSt =
        PGC_CATEGORY_SEASON_TYPE[id] ||
        (id.indexOf('region:') === 0 ? LEGACY_REGION_TO_PGC[parseInt(id.slice(7), 10)] : null);
      if (pgcSt) {
        return this.search(ctx, {
          query: cleanQuery,
          cursor,
          kind: pgcSt === 2 ? 'movie' : 'series',
        });
      }
      if (id.indexOf('region:') === 0) {
        const rid = parseInt(id.slice(7), 10);
        const region = findRegionByRid(rid);
        const subRid = filters && filters.sub_rid ? String(filters.sub_rid).trim() : '';
        const tids = subRid && subRid !== '0' ? subRid : (region ? String(region.rid) : String(rid));
        return this.search(ctx, {
          query: cleanQuery,
          cursor,
          sort: VALID_SEARCH_ORDERS.has(String(sort || '')) ? sort : null,
          filters: { ...(filters || {}), tids },
        });
      }
      return this.search(ctx, { query: cleanQuery, cursor, sort, filters });
    }

    if (id === 'recommend') return recommendPage(ctx, cursor);
    if (id === 'popular') return popularPage(ctx, cursor);
    if (id === 'weekly') return weeklyPage(ctx, cursor, filters);
    if (id === 'precious') return preciousPage(ctx, cursor);
    if (id === 'ranking') return rankingPage(ctx, cursor);

    const pgcSeasonType = PGC_CATEGORY_SEASON_TYPE[id];
    if (pgcSeasonType) {
      return pgcIndexPage(ctx, pgcSeasonType, cursor, sort, filters);
    }
    if (id === 'live') return liveAreaPage(ctx, 0, cursor);
    if (id === 'live_follow') return liveFollowingPage(ctx, cursor);
    if (id.indexOf('live_area:') === 0) {
      const areaId = parseInt(id.slice('live_area:'.length), 10);
      if (!Number.isFinite(areaId) || areaId < 0) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
      return liveAreaPage(ctx, areaId, cursor);
    }
    if (id === 'dynamic') return dynamicPage(ctx, cursor);
    if (id === 'watchlater') return watchLaterPage(ctx, cursor);
    if (id === 'follow_bangumi') return followPgcPage(ctx, 1, cursor);
    if (id === 'follow_cinema') return followPgcPage(ctx, 2, cursor);
    if (id === 'history') return historyPage(ctx, cursor);
    if (id === 'favs') return favFoldersPage(ctx, cursor);
    if (id.indexOf('fav:') === 0) return favItemsPage(ctx, id.slice(4), cursor);
    if (id.indexOf('region:') === 0) return regionPage(ctx, id.slice(7), cursor, sort, filters);
    throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  },

  async detail(ctx, { itemId }) {
    const id = String(itemId || '');

    if (id.indexOf('live:') === 0) {
      const roomId = Number(id.slice(5));
      if (!Number.isFinite(roomId) || roomId <= 0) {
        throw new ctx.Error('NotFound', ctx.t('err_not_found'));
      }
      const j = await requestJson(
        ctx,
        `${LIVE_API}/room/v1/Room/get_info?room_id=${encodeURIComponent(roomId)}`,
        { auth: true, referer: LIVE_REFERER },
      );
      if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
      const d = j.data || {};
      const item = mapLiveRoomItem({
        room_id: d.room_id || roomId,
        title: d.title,
        area_name: d.area_name,
        online: d.online,
        cover: d.user_cover || d.keyframe,
        live_status: d.live_status,
      });
      if (!item) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
      if (d.description) item.overview = cleanText(d.description).slice(0, 800);
      item.extra = [
        { label: '房间号', value: String(d.room_id || roomId) },
        { label: '状态', value: Number(d.live_status) === 1 ? '直播中' : '未开播' },
      ];
      if (d.parent_area_name || d.area_name) {
        item.extra.push({
          label: '分区',
          value: [d.parent_area_name, d.area_name].filter(Boolean).join(' · '),
        });
      }
      if (d.online) item.extra.push({ label: '人气', value: formatCount(d.online) });
      return item;
    }

    if (id.indexOf('v:') === 0) {
      const { bvid, page, explicitPage, invalidPage } = parseVideoId(id);
      if (!bvid || invalidPage) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
      const view = await fetchView(ctx, bvid);
      if (explicitPage) {
        const pages =
          view.pages.length > 0
            ? view.pages
            : [{ page: 1, cid: view.cid, durationMs: view.durationMs, part: '' }];
        const p = pages.find((x) => x.page === page);
        if (!p) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
        if (page > 1) {
          const item = {
            id: `v:${bvid}:${p.page}`,
            kind: 'episode',
            title: p.part ? `${view.title} · P${p.page} ${p.part}` : `${view.title} · P${p.page}`,
            subtitle: formatDuration(p.durationMs / 1000),
            thumb: image(view.pic),
            durationMs: p.durationMs || undefined,
            parentId: `v:${bvid}`,
            index: p.page,
          };
          if (view.owner) {
            item.people = [
              {
                name: view.owner,
                role: 'UP主',
                action: { kind: 'search', query: view.owner, title: view.owner },
              },
            ];
          }
          return item;
        }
      }

      const item = mapVideoDetail(ctx, view);
      try {
        const j = await requestJson(
          ctx,
          `${API}/x/web-interface/archive/related?bvid=${encodeURIComponent(bvid)}`,
        );
        if (j.code === 0 && Array.isArray(j.data)) {
          const related = [];
          for (const raw of j.data) {
            const r = mapArchiveItem(ctx, raw);
            if (r) related.push(r);
            if (related.length >= 8) break;
          }
          if (related.length > 0) item.related = uniqueById(related);
        }
      } catch (err) {
        ctx.log.debug(`bilibili related videos unavailable: ${err.message || err}`);
      }
      return item;
    }

    if (id.indexOf('ss:') === 0) {
      const seasonId = Number(id.slice(3));
      if (!Number.isFinite(seasonId) || seasonId <= 0) {
        throw new ctx.Error('NotFound', ctx.t('err_not_found'));
      }
      const season = await fetchSeasonById(ctx, seasonId);
      return mapPgcDetail(season, 'series', seasonId);
    }

    if (id.indexOf('sg:') === 0) {
      const seasonId = Number(id.slice(3));
      if (!Number.isFinite(seasonId) || seasonId <= 0) {
        throw new ctx.Error('NotFound', ctx.t('err_not_found'));
      }
      const season = await fetchSeasonById(ctx, seasonId);
      return mapPgcDetail(season, 'season', seasonId);
    }

    if (id.indexOf('ep:') === 0) {
      const epId = Number(id.slice(3));
      if (!Number.isFinite(epId) || epId <= 0) {
        throw new ctx.Error('NotFound', ctx.t('err_not_found'));
      }
      const season = await fetchSeasonByEp(ctx, epId);
      const ep = season.episodes.find((e) => e.epId === epId);
      if (!ep) throw new ctx.Error('NotFound', ctx.t('err_not_found'));
      return mapPgcEpisode(season, ep);
    }

    throw new ctx.Error('NotFound', ctx.t('err_not_found'));
  },

  async playback(ctx, { itemId, quality = null, audio = null }) {
    if (String(itemId || '').indexOf('live:') === 0) {
      const roomId = Number(String(itemId).slice(5));
      if (!Number.isFinite(roomId) || roomId <= 0) {
        throw new ctx.Error('NotFound', ctx.t('err_not_found'));
      }
      return fetchLivePlayback(ctx, roomId, quality);
    }

    const meta = await playbackMeta(ctx, itemId);
    const data =
      meta.kind === 'ugc'
        ? await fetchUgcPlayurl(ctx, meta, quality)
        : await fetchPgcPlayurl(ctx, meta, quality);
    const result = buildPlayback(ctx, data, meta, quality, audio);
    const v2 = await fetchPlayerV2Info(ctx, meta);
    if (v2.subtitles.length > 0) result.subtitles = v2.subtitles;
    if (v2.chapters.length > 0) result.chapters = v2.chapters;
    return result;
  },

  async danmaku(ctx, { itemId, fromMs = null, toMs = null, segmentIndex = null, startMs = null, endMs = null } = {}) {
    const id = String(itemId || '');
    if (!id || id.indexOf('live:') === 0) return [];
    const meta = await playbackMeta(ctx, id);
    if (!meta || !meta.cid) return [];

    let winStart;
    let winEnd;
    if (segmentIndex !== null && segmentIndex !== undefined && fromMs === null && startMs === null) {
      const idx = Math.max(1, parseInt(String(segmentIndex), 10) || 1);
      winStart = (idx - 1) * DM_SEG_DURATION_MS;
      winEnd = idx * DM_SEG_DURATION_MS;
    } else {
      winStart = Math.max(0, Number(fromMs ?? startMs ?? 0) || 0);
      const rawEnd = Number(toMs ?? endMs ?? (winStart + 60_000));
      winEnd = Number.isFinite(rawEnd) && rawEnd > winStart ? rawEnd : winStart + 60_000;
    }

    const firstSeg = Math.floor(winStart / DM_SEG_DURATION_MS) + 1;
    const lastSeg = Math.floor(Math.max(winStart, winEnd - 1) / DM_SEG_DURATION_MS) + 1;
    const merged = [];
    for (let segIdx = firstSeg; segIdx <= Math.min(lastSeg, firstSeg + 2); segIdx++) {
      const list = await fetchDanmakuSegment(ctx, meta.cid, segIdx);
      for (const item of list) {
        if (item.timeMs >= winStart && item.timeMs < winEnd) {
          merged.push(item);
        }
      }
    }
    merged.sort((a, b) => a.timeMs - b.timeMs);
    return merged.slice(0, 1500);
  },

  async search(ctx, { query = '', cursor = null, kind = null, sort = null, filters = null } = {}) {
    const keyword = String(query || '').trim();
    if (!keyword) return { items: [], next: null };
    const page = cursor ? Math.max(1, parseInt(cursor, 10) || 1) : 1;

    if (page === 1) {
      const direct = await resolveDirectSearchTarget(ctx, keyword, kind);
      if (direct) return direct;
    }

    const f = filters && typeof filters === 'object' ? filters : {};
    const filterSearchType = String(f.search_type || '').trim();
    const order = String(sort || f.order || '').trim();
    const dur = String(f.duration || '').trim();
    const tids = String(f.tids || '').trim();
    const hasVideoFilters = Boolean(
      (order && order !== 'totalrank' && VALID_SEARCH_ORDERS.has(order)) ||
      (dur && dur !== '0' && VALID_SEARCH_DURATIONS.has(dur)) ||
      (tids && tids !== '0' && /^\d+$/.test(tids)),
    );

    const mixin = await getWbiMixin(ctx);

    if (kind === 'live' || (!kind && filterSearchType === 'live_room')) {
      const data = await fetchSearchType(ctx, mixin, 'live_room', keyword, page);
      const list = Array.isArray(data.result) ? data.result : [];
      const items = [];
      for (const raw of list) {
        const item = mapLiveRoomItem(raw);
        if (item) items.push(item);
      }
      const numPages = Number(data.numPages) || 0;
      const hasNext = numPages > page && page < MAX_SEARCH_PAGE;
      return { items: uniqueById(items), next: hasNext ? String(page + 1) : null };
    }

    if (!kind && filterSearchType === 'bili_user') {
      return searchUsersAsItems(ctx, mixin, keyword, page);
    }

    if (kind === 'movie' || (!kind && filterSearchType === 'media_ft')) {
      const data = await fetchSearchType(ctx, mixin, 'media_ft', keyword, page);
      const list = Array.isArray(data.result) ? data.result : [];
      const items = [];
      for (const raw of list) {
        if (kind === 'movie' && Number(raw.season_type || 0) !== 2) continue;
        const item = mapSearchPgcItem(raw, kind === 'movie' ? 'movie' : null);
        if (item) items.push(item);
      }
      const numPages = Number(data.numPages) || 0;
      const hasNext = numPages > page && page < MAX_SEARCH_PAGE;
      return { items: uniqueById(items), next: hasNext ? String(page + 1) : null };
    }

    if (!kind && filterSearchType === 'media_bangumi') {
      const data = await fetchSearchType(ctx, mixin, 'media_bangumi', keyword, page);
      const list = Array.isArray(data.result) ? data.result : [];
      const items = [];
      for (const raw of list) {
        const item = mapSearchPgcItem(raw, 'series');
        if (item) items.push(item);
      }
      const numPages = Number(data.numPages) || 0;
      const hasNext = numPages > page && page < MAX_SEARCH_PAGE;
      return { items: uniqueById(items), next: hasNext ? String(page + 1) : null };
    }

    if (kind === 'series') {
      const [bgRes, ftRes] = await Promise.allSettled([
        fetchSearchType(ctx, mixin, 'media_bangumi', keyword, page),
        fetchSearchType(ctx, mixin, 'media_ft', keyword, page),
      ]);
      const items = [];
      let hasNext = false;
      if (bgRes.status === 'fulfilled') {
        const bgData = bgRes.value;
        for (const raw of Array.isArray(bgData.result) ? bgData.result : []) {
          const item = mapSearchPgcItem(raw, 'series');
          if (item) items.push(item);
        }
        if (Number(bgData.numPages) > page && page < MAX_SEARCH_PAGE) hasNext = true;
      }
      if (ftRes.status === 'fulfilled') {
        const ftData = ftRes.value;
        for (const raw of Array.isArray(ftData.result) ? ftData.result : []) {
          if (Number(raw.season_type || 0) === 2) continue;
          const item = mapSearchPgcItem(raw, 'series');
          if (item) items.push(item);
        }
        if (Number(ftData.numPages) > page && page < MAX_SEARCH_PAGE) hasNext = true;
      }
      if (bgRes.status === 'rejected' && ftRes.status === 'rejected') {
        throw bgRes.reason;
      }
      return { items: uniqueById(items), next: hasNext ? String(page + 1) : null };
    }

    // Comprehensive search on page 1 when no video-only kind/filters restrict to UGC video:
    // surfaces licensed bangumi + movies/dramas/documentaries/variety (media_ft) ahead of videos.
    const useComprehensive =
      (!kind || kind === 'all') &&
      (!filterSearchType || filterSearchType === 'all') &&
      !hasVideoFilters &&
      page === 1;
    if (useComprehensive) {
      try {
        const allUrl = signedUrl(ctx, mixin, `${API}/x/web-interface/wbi/search/all/v2`, {
          keyword,
          page: 1,
          page_size: PAGE_SIZE,
          platform: 'pc',
          web_location: '1430654',
        });
        const j = await requestJson(ctx, allUrl, { auth: true, ...searchHeaders('all', keyword) });
        if (j && j.code !== 0) mapApiCode(ctx, j.code, j.message);
        if (j && j.code === 0 && j.data && Array.isArray(j.data.result)) {
          const pgcItems = [];
          const videoItems = [];
          for (const group of j.data.result) {
            if (!group || !Array.isArray(group.data)) continue;
            if (group.result_type === 'media_bangumi' || group.result_type === 'media_ft') {
              for (const raw of group.data) {
                const item = mapSearchPgcItem(raw);
                if (item) pgcItems.push(item);
              }
            } else if (group.result_type === 'video') {
              for (const raw of group.data) {
                const item = mapArchiveItem(ctx, raw);
                if (item) videoItems.push(item);
              }
            }
          }
          const combined = uniqueById([...pgcItems, ...videoItems]);
          if (combined.length > 0) {
            const numPages = Number(j.data.numPages) || 0;
            const hasNext = numPages > 1 || videoItems.length >= PAGE_SIZE;
            return { items: combined, next: hasNext ? '2' : null };
          }
        }
      } catch (err) {
        if (err && err.code === 'RateLimited') throw err;
        ctx.log.debug(`bilibili search/all/v2 fallback to video search: ${err.message || err}`);
      }
    }

    const extraParams = {};
    if (order && VALID_SEARCH_ORDERS.has(order)) extraParams.order = order;
    if (dur && dur !== '0' && VALID_SEARCH_DURATIONS.has(dur)) extraParams.duration = dur;
    if (tids && tids !== '0' && /^\d+$/.test(tids)) extraParams.tids = tids;
    const data = await fetchSearchType(ctx, mixin, 'video', keyword, page, extraParams);
    const list = Array.isArray(data.result) ? data.result : [];
    const items = [];
    for (const raw of list) {
      const item = mapArchiveItem(ctx, raw);
      if (item) items.push(item);
    }
    const numPages = Number(data.numPages) || 0;
    const hasNext = numPages > page && page < MAX_SEARCH_PAGE;
    return { items: uniqueById(items), next: hasNext ? String(page + 1) : null };
  },

  async suggest(ctx, { query = '' } = {}) {
    const term = String(query || '').trim();
    if (!term) return [];
    let j;
    try {
      j = await requestJson(
        ctx,
        `${SUGGEST_API}/main/suggest?term=${encodeURIComponent(term)}&main_ver=v1`,
        { skipBuvid: true, noCookie: true, referer: SEARCH_REFERER },
      );
    } catch (err) {
      ctx.log.debug(`bilibili suggest failed: ${err.message || err}`);
      return [];
    }
    const tags = j && j.result && Array.isArray(j.result.tag) ? j.result.tag : [];
    const out = [];
    for (const tag of tags) {
      const value = cleanText(tag && (tag.value || tag.term || tag.name));
      if (value && out.indexOf(value) < 0) out.push(value);
      if (out.length >= 8) break;
    }
    return out;
  },

  async reportProgress(ctx, { itemId, positionMs = 0 }) {
    if (String(itemId || '').indexOf('live:') === 0) return;
    const current = await getSession(ctx);
    if (!current || !current.biliJct) return;

    const meta = await playbackMeta(ctx, itemId);
    const progress = Math.max(0, Math.round(Number(positionMs) / 1000));
    const csrf = encodeURIComponent(current.biliJct);
    const parts = [];
    if (meta.kind === 'pgc') {
      parts.push(`epid=${encodeURIComponent(meta.epId)}`);
      if (meta.seasonId) parts.push(`sid=${encodeURIComponent(meta.seasonId)}`);
    } else {
      parts.push(`aid=${encodeURIComponent(meta.aid)}`);
    }
    parts.push(`cid=${encodeURIComponent(meta.cid)}`);
    parts.push(`progress=${progress}`);
    parts.push(`csrf=${csrf}`);

    const j = await requestJson(ctx, `${API}/x/v2/history/report`, {
      method: 'POST',
      auth: true,
      requireAuth: true,
      contentType: 'application/x-www-form-urlencoded',
      body: parts.join('&'),
      referer: REFERER,
    });
    if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  },

  async setFavorite(ctx, { itemId, favorite }) {
    const session = await requireSession(ctx);
    const id = String(itemId || '');
    if (id.indexOf('v:') !== 0) {
      throw new ctx.Error('Unsupported', ctx.t('err_fav_unsupported'));
    }
    if (!session.biliJct) throw new ctx.Error('NeedsAuth', ctx.t('err_needs_auth'));

    const meta = await playbackMeta(ctx, id);
    const folders = await favFolderList(ctx);
    const createdFolders = folders.filter((f) => !f.collected);
    if (createdFolders.length === 0) {
      throw new ctx.Error('Unavailable', ctx.t('err_unexpected'));
    }
    const folderId = createdFolders[0].id;

    const parts = [
      `rid=${encodeURIComponent(meta.aid)}`,
      'type=2',
      'platform=web',
      favorite
        ? `add_media_ids=${encodeURIComponent(folderId)}`
        : `del_media_ids=${encodeURIComponent(folderId)}`,
      `csrf=${encodeURIComponent(session.biliJct)}`,
    ];
    const j = await requestJson(ctx, `${API}/x/v3/fav/resource/deal`, {
      method: 'POST',
      auth: true,
      requireAuth: true,
      contentType: 'application/x-www-form-urlencoded',
      body: parts.join('&'),
      referer: REFERER,
    });
    if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
  },

  async loginStart(ctx) {
    const j = await requestJson(
      ctx,
      `${PASSPORT}/x/passport-login/web/qrcode/generate?source=main-fe-header`,
      { auth: true, referer: REFERER },
    );
    if (j.code !== 0) mapApiCode(ctx, j.code, j.message);
    const data = j.data || {};
    if (!data.url || !data.qrcode_key) {
      throw new ctx.Error('Unavailable', ctx.t('err_unexpected'));
    }
    return {
      qr: fitQrPayload(ctx, data.url, data.qrcode_key),
      hint: ctx.t('qr_hint'),
      expiresInSec: 180,
      state: String(data.qrcode_key),
    };
  },

  async loginPoll(ctx, { state } = {}) {
    const key = String(state || '').trim();
    if (!key) throw new ctx.Error('AuthFailed', ctx.t('err_auth_failed'));

    const j = await requestJson(
      ctx,
      `${PASSPORT}/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}&source=main-fe-header`,
      { auth: true, referer: REFERER },
    );
    if (j.code !== 0) {
      if (j.code === -400 || j.code === -101) {
        throw new ctx.Error('AuthFailed', ctx.t('err_auth_failed'));
      }
      mapApiCode(ctx, j.code, j.message);
    }

    const data = j.data || {};
    const code = Number(data.code);
    if (code === 86101) return { status: 'pending' };
    if (code === 86090) return { status: 'scanned' };
    if (code === 86038) return { status: 'expired' };
    if (code !== 0) return { status: 'pending' };

    const params = parseUrlParams(data.url);
    let sessdata = params.SESSDATA || '';
    let biliJct = params.bili_jct || '';
    let mid = params.DedeUserID || '';

    if (!sessdata) {
      const jar = await ctx.cookies.get(`${API}/`);
      const cookies = parseCookieHeader(jar);
      sessdata = cookies.SESSDATA || '';
      biliJct = cookies.bili_jct || '';
      mid = cookies.DedeUserID || '';
    }
    if (!sessdata) throw new ctx.Error('AuthFailed', ctx.t('err_auth_failed'));

    const session = {
      sessdata,
      biliJct,
      mid,
      savedAt: Date.now(),
    };
    await ctx.storage.set('session', session);
    let user;
    try {
      user = await fetchProfile(ctx, session);
    } catch (err) {
      await ctx.storage.remove('session');
      throw err;
    }
    cache.clear();
    await ctx.storage.set('session', session);

    const cookieParts = [`SESSDATA=${session.sessdata}`];
    if (session.biliJct) cookieParts.push(`bili_jct=${session.biliJct}`);
    if (session.mid) cookieParts.push(`DedeUserID=${session.mid}`);
    try {
      await ctx.cookies.set(
        `${API}/`,
        `${cookieParts.join('; ')}; Path=/; Domain=.bilibili.com; Secure`,
      );
    } catch (err) {
      ctx.log.debug(`bilibili cookie jar update skipped: ${err.message || err}`);
    }

    return { status: 'done', user };
  },

  async logout(ctx) {
    cache.clear();
    biliTicketState = null;
    biliTicketNeedsRefresh = false;
    await ctx.storage.remove('session');
    await ctx.storage.remove('bili_ticket');
    await ctx.cookies.clear();
  },
};
