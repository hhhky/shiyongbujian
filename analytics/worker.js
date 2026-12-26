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

// 自习室：房间码不含容易混淆的 0/O/1/I，心跳超过 45 秒视为离线
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const ROOM_MEMBER_TTL = 45 * 1000;
const ROOM_SYNC_MIN_INTERVAL = 2500;
const ROOM_MAX_MEMBERS = 30;
const ROOM_CREATE_DAILY = 8;
const ROOM_STALE_CLEANUP = 10 * 60 * 1000;
const ROOM_IDLE_TTL = 24 * 3600 * 1000;

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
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
  @media (min-width: 640px) { .cards { grid-template-columns: repeat(4, 1fr); } .grid2 { grid-template-columns: 1fr 1fr; } }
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
  let s = typeof v === 'string' ? v : '';
  s = s.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);
  if (!s) s = '同学' + device.slice(-2);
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
    'SELECT nickname, status, focus_sec, joined_at, device FROM room_members ' +
    'WHERE room = ? AND last_seen >= ? ORDER BY joined_at ASC, nickname ASC'
  ).bind(code, now - ROOM_MEMBER_TTL).all();
  const members = (res.results || []).map((r) => ({
    nickname: r.nickname,
    status: r.status === 'focus' ? 'focus' : 'idle',
    focusSec: r.focus_sec || 0,
    self: r.device === device
  }));
  return members;
}

async function handleRoomCreate(request, env) {
  const body = await parseBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const input = roomMemberInput(body);
  if (input.error) return input.error;
  const { device, nickname, status, focusSec } = input;
  const now = Date.now();

  try {
    const today = cstDate();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM room_members WHERE last_seen < ?').bind(now - ROOM_STALE_CLEANUP),
      env.DB.prepare(
        'DELETE FROM rooms WHERE last_active < ? AND NOT EXISTS (SELECT 1 FROM room_members m WHERE m.room = rooms.code)'
      ).bind(now - ROOM_IDLE_TTL),
      env.DB.prepare('DELETE FROM room_create_daily WHERE date < ?').bind(cstDate(7))
    ]);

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
      'INSERT INTO room_members (room, device, nickname, status, focus_sec, joined_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(code, device, nickname, status, focusSec, now, now));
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
  const { device, nickname, status, focusSec } = input;
  const code = cleanRoomCode(body.room);
  if (!code) return json({ ok: false, error: 'bad_room' }, 400);
  const now = Date.now();

  try {
    const roomRow = await env.DB.prepare('SELECT code FROM rooms WHERE code = ?').bind(code).first();
    if (!roomRow) return json({ ok: false, error: 'room_not_found' }, 404);

    const active = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM room_members WHERE room = ? AND last_seen >= ?'
    ).bind(code, now - ROOM_MEMBER_TTL).first();
    const existing = await env.DB.prepare(
      'SELECT 1 AS x FROM room_members WHERE room = ? AND device = ?'
    ).bind(code, device).first();
    if (!existing && active && active.n >= ROOM_MAX_MEMBERS) {
      return json({ ok: false, error: 'room_full' }, 409);
    }

    const oldRooms = await env.DB.prepare(
      'SELECT room FROM room_members WHERE device = ? AND room <> ?'
    ).bind(device, code).all();
    const stmts = [
      env.DB.prepare('DELETE FROM room_members WHERE room = ? AND last_seen < ?').bind(code, now - ROOM_MEMBER_TTL)
    ];
    (oldRooms.results || []).forEach((r) => {
      stmts.push(env.DB.prepare('DELETE FROM room_members WHERE room = ? AND device = ?').bind(r.room, device));
      stmts.push(env.DB.prepare(
        'DELETE FROM rooms WHERE code = ? AND NOT EXISTS (SELECT 1 FROM room_members m WHERE m.room = rooms.code)'
      ).bind(r.room));
    });
    stmts.push(env.DB.prepare(
      'INSERT INTO room_members (room, device, nickname, status, focus_sec, joined_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT(room, device) DO UPDATE SET nickname = excluded.nickname, status = excluded.status, ' +
      'focus_sec = excluded.focus_sec, last_seen = excluded.last_seen'
    ).bind(code, device, nickname, status, focusSec, now, now));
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
  const { device, nickname, status, focusSec } = input;
  const code = cleanRoomCode(body.room);
  if (!code) return json({ ok: false, error: 'bad_room' }, 400);
  const now = Date.now();

  try {
    const [roomRes, memberRes] = await env.DB.batch([
      env.DB.prepare('SELECT code FROM rooms WHERE code = ?').bind(code),
      env.DB.prepare(
        'SELECT nickname, status, focus_sec, last_seen FROM room_members WHERE room = ? AND device = ?'
      ).bind(code, device)
    ]);
    const room = roomRes.results && roomRes.results[0];
    if (!room) return json({ ok: false, error: 'room_closed' }, 404);
    const m = memberRes.results && memberRes.results[0];
    if (!m) return json({ ok: false, error: 'not_member' }, 404);

    const changed = m.nickname !== nickname || m.status !== status || m.focus_sec !== focusSec;
    const stale = (now - m.last_seen) >= ROOM_MEMBER_TTL;
    if (changed || stale || (now - m.last_seen) >= ROOM_SYNC_MIN_INTERVAL) {
      await env.DB.batch([
        env.DB.prepare(
          'UPDATE room_members SET nickname = ?, status = ?, focus_sec = ?, last_seen = ? WHERE room = ? AND device = ?'
        ).bind(nickname, status, focusSec, now, code, device),
        env.DB.prepare(
          'DELETE FROM room_members WHERE room = ? AND device <> ? AND last_seen < ?'
        ).bind(code, device, now - ROOM_MEMBER_TTL),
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
      env.DB.prepare('DELETE FROM room_members WHERE room = ? AND last_seen < ?').bind(code, now - ROOM_MEMBER_TTL),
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
