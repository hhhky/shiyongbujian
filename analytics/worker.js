/**
 * 使用统计 Worker（Cloudflare Workers + D1）
 *
 * POST /api/usage   接收 App 的匿名会话上报
 * GET  /api/stats   返回统计数据（需要 token）
 * GET  /admin       看板页面（需要 token）
 *
 * 环境变量：ADMIN_TOKEN（必填）
 * D1 绑定：DB
 *
 * 只记录：匿名设备 ID、会话 ID、版本号、各部件使用次数。
 * 不记录任何内容、账号、位置信息。
 */

const WIDGET_ALLOW = ['focus', 'schedule', 'shua', 'review', 'memo', 'mindmap', 'studyroom'];
const MAX_WIDGET_COUNT = 500;

const WIDGET_NAMES = {
  focus: '专注',
  schedule: '课表',
  shua: '刷题',
  review: '资料',
  memo: '备忘',
  mindmap: '导图',
  studyroom: '自习室'
};

// 自习室：房间码不含容易混淆的 0/O/1/I；客户端 5 分钟同步一次，超过 6 分钟无同步算离线
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const ROOM_ONLINE_TTL = 6 * 60 * 1000;
const ROOM_SYNC_MIN_INTERVAL = 30 * 1000;
const ROOM_MAX_MEMBERS = 30;
const ROOM_CREATE_DAILY = 8;
// 离线成员保留在房间里，连续 30 天未上线自动退出房间；仅清理 30 天以上完全无活动的数据
const ROOM_ABANDON_AFTER = 30 * 24 * 3600 * 1000;

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400'
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, corsHeaders())
  });
}

// 统计按东八区切日
function cstDate(offsetDays = 0) {
  const ms = Date.now() + 8 * 3600 * 1000 - offsetDays * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

// 东八区今天 00:00 对应的毫秒时间戳
function cstDayStart() {
  const cst = Date.now() + 8 * 3600 * 1000;
  return Math.floor(cst / 86400000) * 86400000 - 8 * 3600 * 1000;
}

function cleanId(v, max) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v.slice(0, max) : '';
}

function pct(part, whole) {
  if (!whole) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

async function handleUsage(request, env) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ ok: false, error: 'bad_json' }, 400);
  }
  if (!body || typeof body !== 'object') return json({ ok: false, error: 'bad_payload' }, 400);

  const device = cleanId(body.device, 64);
  if (!device) return json({ ok: false, error: 'bad_device' }, 400);

  const version = typeof body.version === 'string' ? body.version.slice(0, 16) : '';
  const session = cleanId(body.session, 64) || device;
  const date = cstDate();
  const now = Date.now();

  const widgets = {};
  if (body.widgets && typeof body.widgets === 'object') {
    Object.keys(body.widgets).forEach((key) => {
      if (WIDGET_ALLOW.indexOf(key) < 0) return;
      const n = Number(body.widgets[key]);
      if (!isFinite(n) || n <= 0) return;
      widgets[key] = Math.min(MAX_WIDGET_COUNT, Math.round(n));
    });
  }

  const stmts = [];
  // 同一设备同一天只算一次活跃
  stmts.push(env.DB.prepare(
    'INSERT OR IGNORE INTO dau (date, device, first_seen, version) VALUES (?, ?, ?, ?)'
  ).bind(date, device, now, version));

  // 设备首次出现只记一次，last_date 每次更新
  stmts.push(env.DB.prepare(
    'INSERT INTO devices (device, first_date, first_version, last_date) VALUES (?, ?, ?, ?) ' +
    'ON CONFLICT(device) DO UPDATE SET last_date = excluded.last_date'
  ).bind(device, date, version, date));

  stmts.push(env.DB.prepare(
    'INSERT OR IGNORE INTO session_seen (date, session, device) VALUES (?, ?, ?)'
  ).bind(date, session, device));

  Object.keys(widgets).forEach((key) => {
    stmts.push(env.DB.prepare(
      'INSERT INTO widget_daily (date, widget, count) VALUES (?, ?, ?) ' +
      'ON CONFLICT(date, widget) DO UPDATE SET count = count + excluded.count'
    ).bind(date, key, widgets[key]));
    stmts.push(env.DB.prepare(
      'INSERT OR IGNORE INTO widget_devices (date, widget, device) VALUES (?, ?, ?)'
    ).bind(date, key, device));
  });

  try {
    await env.DB.batch(stmts);
  } catch (e) {
    return json({ ok: false, error: 'db_error' }, 500);
  }
  return json({ ok: true });
}

async function handleStats(env, url) {
  const token = url.searchParams.get('token') || '';
  if (!env.ADMIN_TOKEN || token !== env.ADMIN_TOKEN) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }

  const today = cstDate();
  const yesterday = cstDate(1);
  const start7 = cstDate(6);
  const start30 = cstDate(29);

  const stmts = [
    env.DB.prepare('SELECT COUNT(*) AS n FROM dau WHERE date = ?').bind(today),
    env.DB.prepare('SELECT COUNT(*) AS n FROM dau WHERE date = ?').bind(yesterday),
    env.DB.prepare('SELECT date, COUNT(*) AS n FROM dau WHERE date >= ? GROUP BY date ORDER BY date').bind(start7),
    env.DB.prepare('SELECT COUNT(*) AS n FROM devices').bind(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM devices WHERE first_date = ?').bind(today),
    env.DB.prepare('SELECT date, COUNT(*) AS n FROM dau WHERE date >= ? GROUP BY date ORDER BY date').bind(start30),
    env.DB.prepare('SELECT widget, SUM(count) AS n FROM widget_daily WHERE date = ? GROUP BY widget ORDER BY n DESC').bind(today),
    env.DB.prepare('SELECT widget, SUM(count) AS n FROM widget_daily WHERE date >= ? GROUP BY widget ORDER BY n DESC').bind(start7),
    env.DB.prepare('SELECT widget, SUM(count) AS n FROM widget_daily GROUP BY widget ORDER BY n DESC').bind(),
    env.DB.prepare('SELECT widget, COUNT(*) AS n FROM widget_devices WHERE date = ? GROUP BY widget ORDER BY n DESC').bind(today),
    env.DB.prepare('SELECT widget, COUNT(DISTINCT device) AS n FROM widget_devices WHERE date >= ? GROUP BY widget ORDER BY n DESC').bind(start7),
    env.DB.prepare('SELECT COUNT(*) AS n FROM session_seen WHERE date = ?').bind(today),
    env.DB.prepare('SELECT version, COUNT(*) AS n FROM dau WHERE date = ? GROUP BY version ORDER BY n DESC').bind(today),
    env.DB.prepare('SELECT version, COUNT(DISTINCT device) AS n FROM dau WHERE date >= ? GROUP BY version ORDER BY n DESC').bind(start30)
  ];

  // 留存：N 天前的活跃设备里，今天还在用的比例（N=1..7）
  for (let off = 1; off <= 7; off++) {
    stmts.push(env.DB.prepare(
      'SELECT (SELECT COUNT(*) FROM dau WHERE date = ?1) AS base, ' +
      '(SELECT COUNT(*) FROM dau a JOIN dau b ON a.device = b.device WHERE a.date = ?1 AND b.date = ?2) AS kept'
    ).bind(cstDate(off), today));
  }
  // 注册人数：累计与今日新增
  stmts.push(env.DB.prepare('SELECT COUNT(*) AS n FROM users').bind());
  stmts.push(env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE created_at >= ?').bind(cstDayStart()));

  let res;
  try {
    res = await env.DB.batch(stmts);
  } catch (e) {
    return json({ ok: false, error: 'db_error' }, 500);
  }

  const pick = (i) => (res[i] && res[i].results) || [];
  const one = (i) => pick(i)[0] || {};

  const weekDays = pick(2).reduce((n, r) => n + r.n, 0);
  const todayDevices = one(0).n || 0;
  const widgetsToday = pick(6);
  const devicesToday = pick(9);

  // 部件渗透率 = 用过该部件的设备数 / 当日活跃设备
  const penetration = devicesToday.map((r) => ({ widget: r.widget, devices: r.n, rate: pct(r.n, todayDevices) }));

  const retention = [];
  for (let off = 1; off <= 7; off++) {
    const row = one(14 + off - 1) || {};
    retention.push({ offset: off, base: row.base || 0, kept: row.kept || 0, rate: pct(row.kept || 0, row.base || 0) });
  }

  return json({
    ok: true,
    date: today,
    today: todayDevices,
    yesterday: one(1).n || 0,
    avg7: Math.round((weekDays / 7) * 10) / 10,
    total: one(3).n || 0,
    newToday: one(4).n || 0,
    sessionsToday: one(11).n || 0,
    registered: one(21).n || 0,
    registeredToday: one(22).n || 0,
    days: pick(5),
    widgetsToday,
    widgets7d: pick(7),
    widgetsAll: pick(8),
    penetration,
    versionsToday: pick(12),
    versions30d: pick(13),
    retention
  });
}

function adminPage() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>卷王课桌 · 使用统计</title>
<style>
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans SC', Roboto, sans-serif; background: #eef1f6; color: #1d1d1f; padding: 20px 16px 40px; }
  .wrap { max-width: 760px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .sub { font-size: 12px; color: #8a8a95; margin-bottom: 18px; }
  .cards { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; margin-bottom: 16px; }
  .card { background: #fff; border-radius: 16px; padding: 14px 16px; box-shadow: 0 1px 2px rgba(24,26,60,.04), 0 10px 24px -16px rgba(46,50,94,.24); }
  .label { font-size: 12px; color: #8a8a95; }
  .value { font-size: 24px; font-weight: 700; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .hint { font-size: 11px; color: #a0a0a8; margin-top: 2px; }
  .panel { background: #fff; border-radius: 16px; padding: 16px; margin-bottom: 16px; box-shadow: 0 1px 2px rgba(24,26,60,.04), 0 10px 24px -16px rgba(46,50,94,.24); }
  .panel h2 { font-size: 14px; margin: 0 0 12px; }
  .chart { display: flex; align-items: flex-end; gap: 3px; height: 120px; }
  .bar { flex: 1; background: #c7d2fe; border-radius: 4px 4px 2px 2px; min-height: 2px; position: relative; }
  .bar span { position: absolute; bottom: -18px; left: 50%; transform: translateX(-50%); font-size: 9px; color: #a0a0a8; white-space: nowrap; }
  .bar:hover { background: #818cf8; }
  .axis { display: flex; justify-content: space-between; font-size: 10px; color: #a0a0a8; margin-top: 20px; }
  .row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; font-size: 13px; }
  .row .name { width: 44px; flex-shrink: 0; color: #5f5f6b; }
  .track { flex: 1; height: 8px; background: #eef1f6; border-radius: 999px; overflow: hidden; }
  .fill { height: 100%; background: linear-gradient(135deg,#a78bfa,#7c3aed); border-radius: 999px; }
  .num { width: 92px; text-align: right; color: #5f5f6b; font-variant-numeric: tabular-nums; }
  .num small { color: #a0a0a8; margin-left: 4px; }
  .grid2 { display: grid; grid-template-columns: 1fr; gap: 16px; }
  .ret { display: flex; align-items: flex-end; gap: 6px; height: 90px; }
  .ret .b { flex: 1; background: #a7f3d0; border-radius: 4px 4px 2px 2px; min-height: 2px; position: relative; }
  .ret .b span { position: absolute; bottom: -16px; left: 50%; transform: translateX(-50%); font-size: 9px; color: #a0a0a8; }
  .ret .b em { position: absolute; top: -15px; left: 50%; transform: translateX(-50%); font-size: 9px; color: #5f5f6b; font-style: normal; }
  .empty { color: #a0a0a8; font-size: 13px; padding: 12px 0; text-align: center; }
  .foot { font-size: 11px; color: #a0a0a8; text-align: center; margin-top: 8px; }
  @media (min-width: 640px) { .cards { grid-template-columns: repeat(3, 1fr); } .grid2 { grid-template-columns: 1fr 1fr; } }
</style>
</head>
<body>
<div class="wrap">
  <h1>使用统计</h1>
  <p class="sub" id="sub">加载中…</p>

  <div class="cards">
    <div class="card"><div class="label">今日活跃</div><div class="value" id="today">-</div><div class="hint" id="newHint"></div></div>
    <div class="card"><div class="label">昨日活跃</div><div class="value" id="yesterday">-</div></div>
    <div class="card"><div class="label">近 7 天日均</div><div class="value" id="avg7">-</div></div>
    <div class="card"><div class="label">累计设备</div><div class="value" id="total">-</div></div>
  </div>

  <div class="cards">
    <div class="card"><div class="label">注册人数</div><div class="value" id="registered">-</div><div class="hint" id="registeredHint"></div></div>
    <div class="card"><div class="label">次日留存</div><div class="value" id="ret1">-</div></div>
    <div class="card"><div class="label">7 日留存</div><div class="value" id="ret7">-</div></div>
    <div class="card"><div class="label">今日会话</div><div class="value" id="sessions">-</div></div>
    <div class="card"><div class="label">新增设备</div><div class="value" id="newToday">-</div></div>
  </div>

  <div class="panel">
    <h2>近 30 天活跃设备</h2>
    <div class="chart" id="chart"></div>
    <div class="axis"><span id="axisStart"></span><span id="axisEnd"></span></div>
  </div>

  <div class="panel">
    <h2>留存曲线 · 近 7 天前用户今天还在用的比例</h2>
    <div class="ret" id="retChart"></div>
  </div>

  <div class="grid2">
    <div class="panel">
      <h2>部件使用 · 今日</h2>
      <div id="wToday"><div class="empty">暂无数据</div></div>
    </div>
    <div class="panel">
      <h2>部件渗透率 · 今日</h2>
      <div id="pToday"><div class="empty">暂无数据</div></div>
    </div>
    <div class="panel">
      <h2>部件使用 · 近 7 天</h2>
      <div id="w7d"><div class="empty">暂无数据</div></div>
    </div>
    <div class="panel">
      <h2>版本分布 · 近 30 天</h2>
      <div id="ver"><div class="empty">暂无数据</div></div>
    </div>
  </div>

  <p class="foot">仅统计匿名设备数与部件点击次数，不收集内容与账号</p>
</div>
<script>
  var TOKEN = new URLSearchParams(location.search).get('token') || '';
  var NAMES = ${JSON.stringify(WIDGET_NAMES)};

  function name(k) { return NAMES[k] || k; }

  function renderRank(box, rows, extra) {
    if (!rows || !rows.length) { box.innerHTML = '<div class="empty">暂无数据</div>'; return; }
    var max = Math.max.apply(null, rows.map(function (r) { return r.n; })) || 1;
    box.innerHTML = rows.map(function (r) {
      var p = Math.max(2, Math.round(r.n / max * 100));
      var tail = extra ? extra(r) : '';
      return '<div class="row"><span class="name">' + name(r.widget || r.version) + '</span>'
        + '<span class="track"><span class="fill" style="width:' + p + '%"></span></span>'
        + '<span class="num">' + r.n + tail + '</span></div>';
    }).join('');
  }

  fetch('/api/stats?token=' + encodeURIComponent(TOKEN))
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (!d.ok) throw new Error(d.error || '加载失败');
      document.getElementById('sub').textContent = '统计日期 ' + d.date + '（东八区）';
      document.getElementById('today').textContent = d.today;
      document.getElementById('yesterday').textContent = d.yesterday;
      document.getElementById('avg7').textContent = d.avg7;
      document.getElementById('total').textContent = d.total;
      document.getElementById('newToday').textContent = d.newToday;
      document.getElementById('sessions').textContent = d.sessionsToday;
      document.getElementById('registered').textContent = d.registered;
      document.getElementById('registeredHint').textContent = '今日新增 ' + d.registeredToday;
      document.getElementById('newHint').textContent = '新增 ' + d.newToday;

      var r1 = (d.retention || [])[0], r7 = (d.retention || [])[6];
      document.getElementById('ret1').textContent = (r1 ? r1.rate : 0) + '%';
      document.getElementById('ret7').textContent = (r7 ? r7.rate : 0) + '%';

      var days = d.days || [];
      var max = Math.max.apply(null, days.map(function (x) { return x.n; }).concat([1]));
      document.getElementById('chart').innerHTML = days.map(function (x) {
        var h = Math.max(2, Math.round(x.n / max * 100));
        return '<div class="bar" style="height:' + h + '%" title="' + x.date + '：' + x.n + '"><span>' + x.date.slice(5) + '</span></div>';
      }).join('') || '<div class="empty">暂无数据</div>';
      if (days.length) {
        document.getElementById('axisStart').textContent = days[0].date;
        document.getElementById('axisEnd').textContent = days[days.length - 1].date;
      }

      var ret = d.retention || [];
      var maxRate = Math.max.apply(null, ret.map(function (x) { return x.rate; }).concat([1]));
      document.getElementById('retChart').innerHTML = ret.length ? ret.map(function (x) {
        var h = Math.max(2, Math.round(x.rate / maxRate * 100));
        return '<div class="b" style="height:' + h + '%" title="' + x.offset + ' 天前设备 ' + x.base + ' 台，今天回来 ' + x.kept + ' 台">'
          + '<em>' + x.rate + '%</em><span>' + x.offset + 'd</span></div>';
      }).join('') : '<div class="empty">暂无数据</div>';

      renderRank(document.getElementById('wToday'), d.widgetsToday);
      renderRank(document.getElementById('w7d'), d.widgets7d);
      renderRank(document.getElementById('pToday'), d.penetration, function (r) {
        return '<small>' + r.rate + '%</small>';
      });
      renderRank(document.getElementById('ver'), d.versions30d);
    })
    .catch(function (e) {
      document.getElementById('sub').textContent = '加载失败：' + e.message + '（检查 token）';
    });
</script>
</body>
</html>`;
}

// ── 账号（邮箱 + 密码）────────────────────────

const AUTH_SESSION_TTL = 90 * 24 * 3600 * 1000;
const AUTH_PBKDF2_ITER = 100000;
const AUTH_PASSWORD_MIN = 8;
const AUTH_PASSWORD_MAX = 72;
const AUTH_LOGIN_WINDOW = 15 * 60 * 1000;
const AUTH_LOGIN_MAX_FAILS = 10;
const PROFILE_NICKNAME_MAX = 12;
const PROFILE_SIGNATURE_MAX = 30;
const PROFILE_GOAL_MAX = 30;
const AVATARS = ['🐼', '🐱', '🐶', '🦊', '🐨', '🐯', '🦁', '🐸', '🐵', '🐰', '🐻', '🐷', '🐧', '🐤', '🦉', '🐙'];

// ── 敏感词过滤：昵称、个人签名、学习目标等会向他人展示的内容 ──
const SENSITIVE_WORDS = [
  '傻逼', '傻b', '煞笔', '沙比', '操你', '草泥马', '草你妈', '你妈死', '去死', '智障', '脑残', '贱人', '婊子', '狗东西', '畜生', '混蛋', '王八蛋', '滚蛋',
  '约炮', '一夜情', '卖淫', '嫖娼', '色情', '黄片', '裸聊', '做爱', '性交', '性服务', '成人视频', '招嫖', '援交', '包养',
  '赌博', '博彩', '六合彩', '赌球', '网赌', '冰毒', '海洛因', '大麻', '毒品', '摇头丸', 'k粉', '吸毒', '贩毒',
  '刷单', '兼职日结', '日结兼职', '代写', '代考', '代课', '替考', '买答案', '卖答案', '出售答案', '办证', '裸贷', '高利贷', '套现', '洗钱',
  '枪支', '卖枪', '买枪', '炸药', '炸弹', '迷药', '窃听器', '办假证',
  '法轮功', '台独', '港独', '疆独', '藏独', '分裂国家', '颠覆国家'
];
const SENSITIVE_EN_RE = /\b(fuck\w*|shit\w*|bitch\w*|asshole|dick|cunt|porn\w*|nigger|whore|slut|sexy?)\b/i;
const SENSITIVE_EN_COMPACT = ['fuck', 'shit', 'bitch', 'asshole', 'porn', 'nigger', 'whore'];
const SENSITIVE_CONTACT_RES = [
  /https?:\/\/|www\./i,
  /(加|＋|\+)\s*(v|vx|wx|v信|微信|qq|q群)/i,
  /(微信|vx|wx|qq|q群|群号)\s*[:：号]?\s*[a-z0-9_-]{5,}/i,
  /1[3-9]\d{9}/,
  /\b\d{6,}\b/
];

// 去掉空格、标点、符号与零宽字符后再匹配，防止用「傻 逼」「傻*逼」等方式绕过
function compactForFilter(text) {
  try {
    return text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}\p{Cf}]/gu, '');
  } catch (e) {
    return text.toLowerCase().replace(/[\s\p{P}\p{S}\u200b-\u200f\u202a-\u202e\ufeff]/g, '');
  }
}

function hasSensitiveWord(text) {
  if (typeof text !== 'string' || !text) return false;
  let t;
  try { t = text.normalize('NFKC'); } catch (e) { t = text; }
  t = t.toLowerCase();
  if (SENSITIVE_EN_RE.test(t)) return true;
  for (let i = 0; i < SENSITIVE_CONTACT_RES.length; i++) {
    if (SENSITIVE_CONTACT_RES[i].test(t)) return true;
  }
  const compact = compactForFilter(t);
  for (let j = 0; j < SENSITIVE_WORDS.length; j++) {
    if (compact.indexOf(SENSITIVE_WORDS[j]) >= 0) return true;
  }
  for (let k = 0; k < SENSITIVE_EN_COMPACT.length; k++) {
    if (compact.indexOf(SENSITIVE_EN_COMPACT[k]) >= 0) return true;
  }
  return false;
}

function authSecret(env) {
  return (env && env.AUTH_SECRET) ? String(env.AUTH_SECRET) : '';
}

function toHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return toHex(new Uint8Array(buf));
}

async function hmacHex(secret, text) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(text));
  return toHex(new Uint8Array(sig));
}

function normalizeEmail(v) {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (!s || s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return '';
  return s;
}

function maskEmail(email) {
  const i = email.indexOf('@');
  const local = email.slice(0, i);
  const domain = email.slice(i + 1);
  return local.slice(0, Math.min(2, local.length)) + '***@' + domain;
}

function defaultNickname(email) {
  const local = email.split('@')[0].replace(/[^\w\u4e00-\u9fa5]/g, '').slice(0, PROFILE_NICKNAME_MAX);
  if (!local || hasSensitiveWord(local)) return '同学';
  return local;
}

function cleanProfileText(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanProfileNickname(v) {
  return cleanProfileText(v, PROFILE_NICKNAME_MAX);
}

function publicUser(row) {
  return {
    id: row.id,
    nickname: row.nickname,
    avatar: row.avatar || AVATARS[0],
    signature: row.signature || '',
    goal: row.goal || '',
    emailMask: row.email_mask || ''
  };
}

async function sessionUser(request, env) {
  const h = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,128})$/.exec(h);
  if (!m) return null;
  const tokenHash = await sha256Hex(m[1]);
  const now = Date.now();
  try {
    const row = await env.DB.prepare(
      'SELECT u.id, u.nickname, u.avatar, u.signature, u.goal, u.email_mask FROM auth_sessions s JOIN users u ON u.id = s.user_id ' +
      'WHERE s.token_hash = ? AND s.expires_at > ?'
    ).bind(tokenHash, now).first();
    return row || null;
  } catch (e) {
    return null;
  }
}

// 带 Authorization 就校验；不带则按旧版匿名流程处理（自习室兼容）
async function readAuth(request, env) {
  const h = request.headers.get('Authorization') || '';
  if (!h) return { present: false, user: null };
  return { present: true, user: await sessionUser(request, env) };
}

async function issueSession(env, userId, now) {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = toHex(bytes);
  const tokenHash = await sha256Hex(token);
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
    ).bind(tokenHash, userId, now, now + AUTH_SESSION_TTL),
    env.DB.prepare('DELETE FROM auth_sessions WHERE user_id = ? AND expires_at <= ?').bind(userId, now)
  ]);
  return token;
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt, iterations: AUTH_PBKDF2_ITER, hash: 'SHA-256' }, key, 256
  );
  return 'pbkdf2_sha256$' + AUTH_PBKDF2_ITER + '$' + toHex(salt) + '$' + toHex(new Uint8Array(bits));
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = parseInt(parts[1], 10) || 0;
  if (iterations < 1000 || iterations > 1000000) return false;
  if (!/^[0-9a-f]+$/i.test(parts[2]) || !/^[0-9a-f]+$/i.test(parts[3])) return false;
  let derived;
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: fromHex(parts[2]), iterations: iterations, hash: 'SHA-256' }, key, 256
    );
    derived = toHex(new Uint8Array(bits));
  } catch (e) {
    return false;
  }
  const expect = parts[3].toLowerCase();
  if (derived.length !== expect.length) return false;
  let diff = 0;
  for (let i = 0; i < derived.length; i++) diff |= derived.charCodeAt(i) ^ expect.charCodeAt(i);
  return diff === 0;
}

async function handleAuthRegister(request, env) {
  const body = await parseBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const secret = authSecret(env);
  if (!secret) return json({ ok: false, error: 'auth_not_configured' }, 503);
  const email = normalizeEmail(body.email);
  if (!email) return json({ ok: false, error: 'bad_email' }, 400);
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < AUTH_PASSWORD_MIN) return json({ ok: false, error: 'weak_password' }, 400);
  if (password.length > AUTH_PASSWORD_MAX) return json({ ok: false, error: 'password_too_long' }, 400);
  const now = Date.now();
  const emailHash = await hmacHex(secret, 'email:' + email);

  try {
    const existing = await env.DB.prepare('SELECT id FROM users WHERE email_hash = ?').bind(emailHash).first();
    if (existing) return json({ ok: false, error: 'email_taken' }, 409);
    const passwordHash = await hashPassword(password);
    try {
      await env.DB.prepare(
        'INSERT INTO users (email_hash, email_mask, nickname, avatar, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(emailHash, maskEmail(email), defaultNickname(email), AVATARS[0], passwordHash, now, now).run();
    } catch (e) {
      return json({ ok: false, error: 'email_taken' }, 409);
    }
    const user = await env.DB.prepare(
      'SELECT id, nickname, avatar, email_mask FROM users WHERE email_hash = ?'
    ).bind(emailHash).first();
    if (!user) return json({ ok: false, error: 'db_error' }, 500);
    const token = await issueSession(env, user.id, now);
    return json({ ok: true, token: token, user: publicUser(user) });
  } catch (e) {
    return json({ ok: false, error: 'db_error' }, 500);
  }
}

async function handleAuthLogin(request, env) {
  const body = await parseBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const secret = authSecret(env);
  if (!secret) return json({ ok: false, error: 'auth_not_configured' }, 503);
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email) return json({ ok: false, error: 'bad_email' }, 400);
  if (!password) return json({ ok: false, error: 'bad_credentials' }, 400);
  const now = Date.now();
  const emailHash = await hmacHex(secret, 'email:' + email);

  try {
    const fail = await env.DB.prepare(
      'SELECT window_start, count FROM auth_login_fail WHERE email_hash = ?'
    ).bind(emailHash).first();
    if (fail && now - fail.window_start < AUTH_LOGIN_WINDOW && fail.count >= AUTH_LOGIN_MAX_FAILS) {
      return json({
        ok: false,
        error: 'too_many_attempts',
        retryAfter: Math.ceil((AUTH_LOGIN_WINDOW - (now - fail.window_start)) / 1000)
      }, 429);
    }
    const user = await env.DB.prepare(
      'SELECT id, nickname, avatar, email_mask, password_hash FROM users WHERE email_hash = ?'
    ).bind(emailHash).first();
    const ok = user ? await verifyPassword(password, user.password_hash) : false;
    if (!ok) {
      if (fail && now - fail.window_start < AUTH_LOGIN_WINDOW) {
        await env.DB.prepare('UPDATE auth_login_fail SET count = count + 1 WHERE email_hash = ?').bind(emailHash).run();
      } else {
        await env.DB.prepare(
          'INSERT INTO auth_login_fail (email_hash, window_start, count) VALUES (?, ?, 1) ' +
          'ON CONFLICT(email_hash) DO UPDATE SET window_start = excluded.window_start, count = 1'
        ).bind(emailHash, now).run();
      }
      return json({ ok: false, error: 'bad_credentials' }, 400);
    }
    await env.DB.prepare('DELETE FROM auth_login_fail WHERE email_hash = ?').bind(emailHash).run();
    const token = await issueSession(env, user.id, now);
    return json({ ok: true, token: token, user: publicUser(user) });
  } catch (e) {
    return json({ ok: false, error: 'db_error' }, 500);
  }
}

async function handleAuthMe(request, env) {
  const user = await sessionUser(request, env);
  if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
  return json({ ok: true, user: publicUser(user) });
}

async function handleAuthProfile(request, env) {
  const user = await sessionUser(request, env);
  if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
  const body = await parseBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const nickname = cleanProfileNickname(body.nickname);
  if (!nickname) return json({ ok: false, error: 'bad_nickname' }, 400);
  if (hasSensitiveWord(nickname)) return json({ ok: false, error: 'sensitive_word', field: 'nickname' }, 400);
  const avatar = typeof body.avatar === 'string' ? body.avatar : '';
  if (AVATARS.indexOf(avatar) < 0) return json({ ok: false, error: 'bad_avatar' }, 400);
  // 旧版本客户端只提交昵称和头像，未提交的字段保持原值
  let signature = user.signature || '';
  if (body.signature !== undefined) {
    signature = cleanProfileText(body.signature, PROFILE_SIGNATURE_MAX);
    if (hasSensitiveWord(signature)) return json({ ok: false, error: 'sensitive_word', field: 'signature' }, 400);
  }
  let goal = user.goal || '';
  if (body.goal !== undefined) {
    goal = cleanProfileText(body.goal, PROFILE_GOAL_MAX);
    if (hasSensitiveWord(goal)) return json({ ok: false, error: 'sensitive_word', field: 'goal' }, 400);
  }
  try {
    await env.DB.prepare(
      'UPDATE users SET nickname = ?, avatar = ?, signature = ?, goal = ?, updated_at = ? WHERE id = ?'
    ).bind(nickname, avatar, signature, goal, Date.now(), user.id).run();
    return json({
      ok: true,
      user: { id: user.id, nickname, avatar, signature, goal, emailMask: user.email_mask || '' }
    });
  } catch (e) {
    return json({ ok: false, error: 'db_error' }, 500);
  }
}

async function handleAuthLogout(request, env) {
  const h = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,128})$/.exec(h);
  if (m) {
    const tokenHash = await sha256Hex(m[1]);
    try {
      await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(tokenHash).run();
    } catch (e) { /* ignore */ }
  }
  return json({ ok: true });
}

// ── 自习室 ────────────────────────────────────

async function parseBody(request) {
  try {
    const body = await request.json();
    return (body && typeof body === 'object') ? body : null;
  } catch (e) {
    return null;
  }
}

function cleanNickname(v, device) {
  let s = cleanProfileNickname(v);
  if (!s || hasSensitiveWord(s)) s = '同学' + device.slice(-2);
  return s;
}

function cleanRoomCode(v) {
  if (typeof v !== 'string') return '';
  const c = v.trim().toUpperCase();
  return ROOM_CODE_RE.test(c) ? c : '';
}

function cleanStatus(v) {
  return v === 'focus' ? 'focus' : 'idle';
}

function cleanFocusSec(v) {
  const n = Number(v);
  if (!isFinite(n) || n < 0) return 0;
  return Math.min(86400 * 3, Math.round(n));
}

function randomRoomCode() {
  const buf = new Uint8Array(6);
  crypto.getRandomValues(buf);
  let s = '';
  for (let i = 0; i < 6; i++) s += ROOM_ALPHABET[buf[i] % ROOM_ALPHABET.length];
  return s;
}

function roomMemberInput(body) {
  const device = cleanId(body.device, 64);
  if (!device) return { error: json({ ok: false, error: 'bad_device' }, 400) };
  return {
    device,
    nickname: cleanNickname(body.nickname, device),
    status: cleanStatus(body.status),
    focusSec: cleanFocusSec(body.focusSec)
  };
}

async function roomSnapshot(env, code, device, now) {
  const res = await env.DB.prepare(
    'SELECT nickname, avatar, signature, goal, status, focus_sec, joined_at, last_seen, device FROM room_members ' +
    'WHERE room = ? ORDER BY joined_at ASC, nickname ASC'
  ).bind(code).all();
  const members = (res.results || []).map((r) => ({
    nickname: r.nickname,
    avatar: r.avatar || '',
    signature: r.signature || '',
    goal: r.goal || '',
    status: r.status === 'focus' ? 'focus' : 'idle',
    focusSec: r.focus_sec || 0,
    online: (now - (r.last_seen || 0)) <= ROOM_ONLINE_TTL,
    self: r.device === device
  }));
  return members;
}

async function roomIdentity(request, env, input) {
  const auth = await readAuth(request, env);
  if (auth.present && !auth.user) return { error: json({ ok: false, error: 'unauthorized' }, 401) };
  let nickname = input.nickname;
  let avatar = '';
  let signature = '';
  let goal = '';
  if (auth.user) {
    nickname = cleanProfileNickname(auth.user.nickname) || nickname;
    if (hasSensitiveWord(nickname)) nickname = '同学';
    avatar = AVATARS.indexOf(auth.user.avatar) >= 0 ? auth.user.avatar : AVATARS[0];
    signature = cleanProfileText(auth.user.signature, PROFILE_SIGNATURE_MAX);
    if (hasSensitiveWord(signature)) signature = '';
    goal = cleanProfileText(auth.user.goal, PROFILE_GOAL_MAX);
    if (hasSensitiveWord(goal)) goal = '';
  }
  return { nickname, avatar, signature, goal };
}

// 连续 30 天未上线的成员自动退出房间；清理空房间
async function pruneAbandonedRooms(env, now) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM room_members WHERE last_seen < ?').bind(now - ROOM_ABANDON_AFTER),
    env.DB.prepare(
      'DELETE FROM rooms WHERE last_active < ? AND NOT EXISTS (SELECT 1 FROM room_members m WHERE m.room = rooms.code)'
    ).bind(now - ROOM_ABANDON_AFTER)
  ]);
}

async function handleRoomCreate(request, env) {
  const body = await parseBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const input = roomMemberInput(body);
  if (input.error) return input.error;
  const ident = await roomIdentity(request, env, input);
  if (ident.error) return ident.error;
  const { device, status, focusSec } = input;
  const { nickname, avatar, signature, goal } = ident;
  const now = Date.now();

  try {
    const today = cstDate();
    await pruneAbandonedRooms(env, now);
    await env.DB.prepare('DELETE FROM room_create_daily WHERE date < ?').bind(cstDate(7)).run();

    const created = await env.DB.prepare(
      'SELECT count FROM room_create_daily WHERE device = ? AND date = ?'
    ).bind(device, today).first();
    if (created && created.count >= ROOM_CREATE_DAILY) {
      return json({ ok: false, error: 'too_many_rooms' }, 429);
    }

    let code = '';
    for (let i = 0; i < 6; i++) {
      const candidate = randomRoomCode();
      const exists = await env.DB.prepare('SELECT 1 AS x FROM rooms WHERE code = ?').bind(candidate).first();
      if (!exists) { code = candidate; break; }
    }
    if (!code) return json({ ok: false, error: 'server_busy' }, 503);

    const oldRooms = await env.DB.prepare('SELECT room FROM room_members WHERE device = ?').bind(device).all();
    const stmts = [];
    (oldRooms.results || []).forEach((r) => {
      stmts.push(env.DB.prepare('DELETE FROM room_members WHERE room = ? AND device = ?').bind(r.room, device));
      stmts.push(env.DB.prepare(
        'DELETE FROM rooms WHERE code = ? AND NOT EXISTS (SELECT 1 FROM room_members m WHERE m.room = rooms.code)'
      ).bind(r.room));
    });
    stmts.push(env.DB.prepare(
      'INSERT INTO room_create_daily (device, date, count) VALUES (?, ?, 1) ' +
      'ON CONFLICT(device, date) DO UPDATE SET count = count + 1'
    ).bind(device, today));
    stmts.push(env.DB.prepare(
      'INSERT INTO rooms (code, owner, created_at, last_active) VALUES (?, ?, ?, ?)'
    ).bind(code, device, now, now));
    stmts.push(env.DB.prepare(
      'INSERT INTO room_members (room, device, nickname, avatar, signature, goal, status, focus_sec, joined_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(code, device, nickname, avatar, signature, goal, status, focusSec, now, now));
    await env.DB.batch(stmts);

    const members = await roomSnapshot(env, code, device, now);
    return json({ ok: true, room: code, members, now });
  } catch (e) {
    return json({ ok: false, error: 'db_error' }, 500);
  }
}

async function handleRoomJoin(request, env) {
  const body = await parseBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const input = roomMemberInput(body);
  if (input.error) return input.error;
  const ident = await roomIdentity(request, env, input);
  if (ident.error) return ident.error;
  const { device, status, focusSec } = input;
  const { nickname, avatar, signature, goal } = ident;
  const code = cleanRoomCode(body.room);
  if (!code) return json({ ok: false, error: 'bad_room' }, 400);
  const now = Date.now();

  try {
    await pruneAbandonedRooms(env, now);
    const roomRow = await env.DB.prepare('SELECT code FROM rooms WHERE code = ?').bind(code).first();
    if (!roomRow) return json({ ok: false, error: 'room_not_found' }, 404);

    const active = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM room_members WHERE room = ?'
    ).bind(code).first();
    const existing = await env.DB.prepare(
      'SELECT 1 AS x FROM room_members WHERE room = ? AND device = ?'
    ).bind(code, device).first();
    if (!existing && active && active.n >= ROOM_MAX_MEMBERS) {
      return json({ ok: false, error: 'room_full' }, 409);
    }

    const oldRooms = await env.DB.prepare(
      'SELECT room FROM room_members WHERE device = ? AND room <> ?'
    ).bind(device, code).all();
    const stmts = [];
    (oldRooms.results || []).forEach((r) => {
      stmts.push(env.DB.prepare('DELETE FROM room_members WHERE room = ? AND device = ?').bind(r.room, device));
      stmts.push(env.DB.prepare(
        'DELETE FROM rooms WHERE code = ? AND NOT EXISTS (SELECT 1 FROM room_members m WHERE m.room = rooms.code)'
      ).bind(r.room));
    });
    stmts.push(env.DB.prepare(
      'INSERT INTO room_members (room, device, nickname, avatar, signature, goal, status, focus_sec, joined_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT(room, device) DO UPDATE SET nickname = excluded.nickname, avatar = excluded.avatar, ' +
      'signature = excluded.signature, goal = excluded.goal, status = excluded.status, ' +
      'focus_sec = excluded.focus_sec, last_seen = excluded.last_seen'
    ).bind(code, device, nickname, avatar, signature, goal, status, focusSec, now, now));
    stmts.push(env.DB.prepare('UPDATE rooms SET last_active = ? WHERE code = ?').bind(now, code));
    await env.DB.batch(stmts);

    const members = await roomSnapshot(env, code, device, now);
    return json({ ok: true, room: code, members, now });
  } catch (e) {
    return json({ ok: false, error: 'db_error' }, 500);
  }
}

async function handleRoomSync(request, env) {
  const body = await parseBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const input = roomMemberInput(body);
  if (input.error) return input.error;
  const ident = await roomIdentity(request, env, input);
  if (ident.error) return ident.error;
  const { device, status, focusSec } = input;
  const { nickname, avatar, signature, goal } = ident;
  const code = cleanRoomCode(body.room);
  if (!code) return json({ ok: false, error: 'bad_room' }, 400);
  const now = Date.now();

  try {
    await pruneAbandonedRooms(env, now);
    const [roomRes, memberRes] = await env.DB.batch([
      env.DB.prepare('SELECT code FROM rooms WHERE code = ?').bind(code),
      env.DB.prepare(
        'SELECT nickname, avatar, signature, goal, status, focus_sec, last_seen FROM room_members WHERE room = ? AND device = ?'
      ).bind(code, device)
    ]);
    const room = roomRes.results && roomRes.results[0];
    if (!room) return json({ ok: false, error: 'room_closed' }, 404);
    const m = memberRes.results && memberRes.results[0];
    if (!m) return json({ ok: false, error: 'not_member' }, 404);

    const changed = m.nickname !== nickname || (m.avatar || '') !== avatar
      || (m.signature || '') !== signature || (m.goal || '') !== goal
      || m.status !== status || m.focus_sec !== focusSec;
    if (changed || (now - m.last_seen) >= ROOM_SYNC_MIN_INTERVAL) {
      await env.DB.batch([
        env.DB.prepare(
          'UPDATE room_members SET nickname = ?, avatar = ?, signature = ?, goal = ?, status = ?, focus_sec = ?, last_seen = ? ' +
          'WHERE room = ? AND device = ?'
        ).bind(nickname, avatar, signature, goal, status, focusSec, now, code, device),
        env.DB.prepare('UPDATE rooms SET last_active = ? WHERE code = ?').bind(now, code)
      ]);
    }

    const members = await roomSnapshot(env, code, device, now);
    return json({ ok: true, room: code, members, now });
  } catch (e) {
    return json({ ok: false, error: 'db_error' }, 500);
  }
}

async function handleRoomLeave(request, env) {
  const body = await parseBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const device = cleanId(body.device, 64);
  if (!device) return json({ ok: false, error: 'bad_device' }, 400);
  const code = cleanRoomCode(body.room);
  if (!code) return json({ ok: false, error: 'bad_room' }, 400);
  const now = Date.now();

  try {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM room_members WHERE room = ? AND device = ?').bind(code, device),
      env.DB.prepare(
        'DELETE FROM rooms WHERE code = ? AND NOT EXISTS (SELECT 1 FROM room_members m WHERE m.room = rooms.code)'
      ).bind(code)
    ]);
    return json({ ok: true });
  } catch (e) {
    return json({ ok: false, error: 'db_error' }, 500);
  }
}

async function handleAdminResetPassword(request, env, url) {
  const token = request.headers.get('X-Admin-Token') || url.searchParams.get('token') || '';
  if (!env.ADMIN_TOKEN || token !== env.ADMIN_TOKEN) return json({ ok: false, error: 'unauthorized' }, 401);
  const body = await parseBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const secret = authSecret(env);
  if (!secret) return json({ ok: false, error: 'auth_not_configured' }, 503);
  const email = normalizeEmail(body.email);
  if (!email) return json({ ok: false, error: 'bad_email' }, 400);
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < AUTH_PASSWORD_MIN) return json({ ok: false, error: 'weak_password' }, 400);
  if (password.length > AUTH_PASSWORD_MAX) return json({ ok: false, error: 'password_too_long' }, 400);
  const emailHash = await hmacHex(secret, 'email:' + email);
  try {
    const user = await env.DB.prepare(
      'SELECT id, nickname, avatar, signature, goal, email_mask FROM users WHERE email_hash = ?'
    ).bind(emailHash).first();
    if (!user) return json({ ok: false, error: 'user_not_found' }, 404);
    const passwordHash = await hashPassword(password);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(passwordHash, Date.now(), user.id),
      env.DB.prepare('DELETE FROM auth_login_fail WHERE email_hash = ?').bind(emailHash),
      env.DB.prepare('DELETE FROM auth_sessions WHERE user_id = ?').bind(user.id)
    ]);
    return json({ ok: true, user: publicUser(user) });
  } catch (e) {
    return json({ ok: false, error: 'db_error' }, 500);
  }
}

async function handleAdmin(env, url) {
  const token = url.searchParams.get('token') || '';
  if (!env.ADMIN_TOKEN || token !== env.ADMIN_TOKEN) {
    return new Response('Not found', { status: 404 });
  }
  return new Response(adminPage(), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (url.pathname === '/api/usage' && request.method === 'POST') return handleUsage(request, env);
    if (url.pathname === '/api/auth/register' && request.method === 'POST') return handleAuthRegister(request, env);
    if (url.pathname === '/api/auth/login' && request.method === 'POST') return handleAuthLogin(request, env);
    if (url.pathname === '/api/auth/me' && request.method === 'GET') return handleAuthMe(request, env);
    if (url.pathname === '/api/auth/profile' && request.method === 'POST') return handleAuthProfile(request, env);
    if (url.pathname === '/api/auth/logout' && request.method === 'POST') return handleAuthLogout(request, env);
    if (url.pathname === '/api/admin/reset-password' && request.method === 'POST') return handleAdminResetPassword(request, env, url);
    if (url.pathname === '/api/room/create' && request.method === 'POST') return handleRoomCreate(request, env);
    if (url.pathname === '/api/room/join' && request.method === 'POST') return handleRoomJoin(request, env);
    if (url.pathname === '/api/room/sync' && request.method === 'POST') return handleRoomSync(request, env);
    if (url.pathname === '/api/room/leave' && request.method === 'POST') return handleRoomLeave(request, env);
    if (url.pathname === '/api/stats' && request.method === 'GET') return handleStats(env, url);
    if (url.pathname === '/admin' && request.method === 'GET') return handleAdmin(env, url);
    if (url.pathname === '/') {
      return new Response('usage endpoint ok', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    return new Response('Not found', { status: 404 });
  }
};
