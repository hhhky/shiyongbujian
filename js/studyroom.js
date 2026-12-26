// ─────────────────────────────────────────────
// 自习室：创建 / 加入 6 位房间码，同步在线成员与专注状态
//   只上传匿名设备 ID、昵称、是否在专注、今日专注秒数；
//   房间内不提供聊天，成员超时无心跳自动离线
// ─────────────────────────────────────────────
(function () {
  'use strict';

  var HEARTBEAT_MS = 10000;
  var SESSION_KEY = 'jwkz-sr-session';
  var NICK_KEY = 'jwkz-sr-nickname';
  var DEVICE_KEY = 'jwkz-usage-device';
  var ENDPOINT_KEY = 'jwkz-usage-endpoint';
  var ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
  var AVATAR_COLORS = ['#f97316', '#0ea5e9', '#10b981', '#8b5cf6', '#ec4899', '#eab308', '#14b8a6', '#ef4444'];

  var S = {
    room: '',
    nickname: '',
    device: '',
    endpoint: '',
    joined: false,
    members: [],
    conn: 'idle', // idle | connecting | ok | error
    failCount: 0,
    timer: null,
    syncing: false,
    started: false
  };

  function el(id) { return document.getElementById(id); }

  function randomHex(n) {
    var s = '';
    var chars = '0123456789abcdef';
    if (window.crypto && window.crypto.getRandomValues) {
      var buf = new Uint8Array(n);
      window.crypto.getRandomValues(buf);
      for (var i = 0; i < n; i++) s += chars[buf[i] % 16];
      return s;
    }
    for (var j = 0; j < n; j++) s += chars[Math.floor(Math.random() * 16)];
    return s;
  }

  function loadDeviceId() {
    try {
      var v = localStorage.getItem(DEVICE_KEY);
      if (v && /^[A-Za-z0-9_-]{8,64}$/.test(v)) return v;
    } catch (e) { /* ignore */ }
    var id = randomHex(24) + Date.now().toString(36).slice(-8);
    try { localStorage.setItem(DEVICE_KEY, id); } catch (e) { /* ignore */ }
    return id;
  }

  function saveNickname(nick) {
    try { localStorage.setItem(NICK_KEY, nick); } catch (e) { /* ignore */ }
  }

  function loadNickname() {
    try { return localStorage.getItem(NICK_KEY) || ''; } catch (e) { return ''; }
  }

  function saveSession() {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify({ room: S.room, nickname: S.nickname })); } catch (e) { /* ignore */ }
  }

  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
  }

  function loadSession() {
    try {
      var s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
      if (s && typeof s.room === 'string' && ROOM_CODE_RE.test(s.room)) return s;
    } catch (e) { /* ignore */ }
    return null;
  }

  function cachedEndpoint() {
    try {
      var u = localStorage.getItem(ENDPOINT_KEY) || '';
      return /^https:\/\//.test(u) ? u.replace(/\/+$/, '') : '';
    } catch (e) { return ''; }
  }

  function endpointFromAnnounce(data) {
    var items = Array.isArray(data) ? data : (data ? [data] : []);
    for (var i = 0; i < items.length; i++) {
      var u = items[i] && items[i].usageEndpoint;
      if (typeof u === 'string' && /^https:\/\//.test(u)) return u.replace(/\/+$/, '');
    }
    return '';
  }

  async function resolveEndpoint() {
    if (S.endpoint) return S.endpoint;
    var cached = cachedEndpoint();
    var data = (typeof announceFetchShared === 'function') ? await announceFetchShared() : null;
    if (data) {
      var remote = endpointFromAnnounce(data);
      try {
        if (remote) localStorage.setItem(ENDPOINT_KEY, remote);
        else localStorage.removeItem(ENDPOINT_KEY);
      } catch (e) { /* ignore */ }
      S.endpoint = remote;
      return remote;
    }
    S.endpoint = cached;
    return cached;
  }

  function postJson(path, payload) {
    return resolveEndpoint().then(function (ep) {
      if (!ep) throw { code: 'no_endpoint' };
      return fetch(ep + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(function () { throw { code: 'network' }; });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data || !data.ok) {
          throw { code: (data && data.error) || ('http_' + res.status), status: res.status };
        }
        return data;
      });
    });
  }

  // 当前专注状态 + 今日已专注秒数（含正在跑的计时）
  async function buildSelfPayload() {
    var status = 'idle';
    var activeSec = 0;
    try {
      var running = (typeof focusTimer !== 'undefined' && focusTimer && focusTimer.running);
      if (running) {
        status = 'focus';
        activeSec = Math.max(0, Math.round(focusElapsed()));
      }
    } catch (e) { /* ignore */ }

    var todaySec = 0;
    try {
      var sessions = await getFocusSessions();
      var todayStart = startOfDay(Date.now());
      var now = Date.now();
      (sessions || []).forEach(function (s) {
        var ts = focusSessionTs(s);
        if (ts >= todayStart && ts <= now) todaySec += (s.durationSec || 0);
      });
    } catch (e) { /* ignore */ }

    return { status: status, focusSec: Math.round(todaySec + activeSec) };
  }

  function errorText(code) {
    if (code === 'room_not_found' || code === 'room_closed' || code === 'not_member') return '房间不存在或已关闭';
    if (code === 'room_full') return '房间人数已满（最多 30 人）';
    if (code === 'too_many_rooms') return '今天创建的房间有点多，明天再来吧';
    if (code === 'bad_room') return '请输入正确的 6 位房间码';
    if (code === 'no_endpoint' || code === 'network') return '自习室暂不可用，请检查网络后重试';
    return '操作失败，请稍后重试';
  }

  // ── 界面渲染 ──────────────────────────────
  function isPageActive() {
    var p = el('page-studyroom');
    return !!(p && p.classList.contains('active'));
  }

  function renderIfActive() {
    if (isPageActive()) render();
  }

  function render() {
    var entry = el('sr-entry');
    var room = el('sr-room');
    if (!entry || !room) return;
    if (S.joined) {
      entry.classList.add('hidden');
      room.classList.remove('hidden');
      var code = el('sr-room-code'); if (code) code.textContent = S.room;
      renderMembers();
      updateConn();
    } else {
      room.classList.add('hidden');
      entry.classList.remove('hidden');
      var nick = el('sr-nickname');
      if (nick && !nick.value) nick.value = S.nickname || loadNickname();
    }
    srRefreshBadge();
  }

  function avatarColor(name) {
    var sum = 0;
    for (var i = 0; i < name.length; i++) sum += name.charCodeAt(i);
    return AVATAR_COLORS[sum % AVATAR_COLORS.length];
  }

  function renderMembers() {
    var box = el('sr-members');
    if (!box) return;
    var list = S.members.slice().sort(function (a, b) {
      if (a.self) return -1;
      if (b.self) return 1;
      return 0;
    });
    var count = el('sr-member-count');
    if (count) count.textContent = String(list.length);
    if (!list.length) {
      box.innerHTML = '<div class="text-center text-xs py-8" style="color: var(--text-tertiary);">正在同步成员…</div>';
      return;
    }
    box.innerHTML = list.map(function (m) {
      var name = m.nickname || '同学';
      var focusing = m.status === 'focus';
      var escName = (typeof esc === 'function') ? esc(name) : name.replace(/[<>&]/g, '');
      return '<div class="sr-member' + (m.self ? ' is-self' : '') + '">'
        + '<div class="sr-avatar" style="background:' + avatarColor(name) + ';">' + escName.slice(0, 1) + '</div>'
        + '<div class="sr-member-main">'
        + '<div class="sr-member-name">' + escName + (m.self ? '<span class="sr-me-tag">我</span>' : '') + '</div>'
        + '<div class="sr-member-sub">今日专注 ' + formatFocusDuration(m.focusSec || 0) + '</div>'
        + '</div>'
        + '<span class="sr-status' + (focusing ? ' is-focus' : '') + '">' + (focusing ? '专注中' : '在线') + '</span>'
        + '</div>';
    }).join('');
  }

  function updateConn() {
    var node = el('sr-conn');
    if (!node) return;
    node.classList.remove('is-error');
    if (S.conn === 'ok') {
      node.textContent = '已连接' + (S.members.length > 1 ? ' · ' + S.members.length + ' 人在线' : ' · 邀请同学加入吧');
    } else if (S.conn === 'connecting') {
      node.textContent = '正在连接…';
    } else if (S.conn === 'error') {
      node.classList.add('is-error');
      node.textContent = S.failCount >= 3 ? '连接中断，正在重连…' : '网络不稳定，重试中…';
    }
  }

  function setConn(v) {
    S.conn = v;
    if (isPageActive()) updateConn();
  }

  function setBtnBusy(id, busy, text) {
    var btn = el(id);
    if (!btn) return;
    btn.disabled = !!busy;
    btn.textContent = text;
  }

  // ── 心跳 ──────────────────────────────────
  function startHeartbeat() {
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(function () {
      if (document.visibilityState === 'hidden') return;
      syncNow();
    }, HEARTBEAT_MS);
  }

  function stopHeartbeat() {
    if (S.timer) clearInterval(S.timer);
    S.timer = null;
  }

  async function syncNow() {
    if (!S.joined || !S.room || S.syncing) return;
    S.syncing = true;
    if (S.failCount === 0) setConn('connecting');
    try {
      var info = await buildSelfPayload();
      var data = await postJson('/api/room/sync', {
        room: S.room,
        device: S.device,
        nickname: S.nickname,
        status: info.status,
        focusSec: info.focusSec
      });
      S.room = data.room || S.room;
      S.members = data.members || [];
      S.failCount = 0;
      setConn('ok');
      renderIfActive();
    } catch (e) {
      var code = e && e.code;
      if (code === 'room_closed' || code === 'room_not_found' || code === 'not_member') {
        roomGone();
        return;
      }
      S.failCount++;
      setConn('error');
    } finally {
      S.syncing = false;
    }
  }

  function roomGone() {
    S.joined = false;
    S.room = '';
    S.members = [];
    S.failCount = 0;
    S.conn = 'idle';
    stopHeartbeat();
    clearSession();
    renderIfActive();
    if (isPageActive()) toast('房间已关闭或已过期');
  }

  function enterRoom(data) {
    S.room = data.room;
    S.joined = true;
    S.members = data.members || [];
    S.failCount = 0;
    S.conn = 'ok';
    saveSession();
    startHeartbeat();
    render();
  }

  // ── 用户操作 ──────────────────────────────
  function readNickname() {
    var inp = el('sr-nickname');
    var nick = inp ? String(inp.value || '') : '';
    nick = nick.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);
    if (!nick) {
      toast('请先填写昵称');
      if (inp) inp.focus();
      return '';
    }
    S.nickname = nick;
    saveNickname(nick);
    return nick;
  }

  function srOnCodeInput() {
    var inp = el('sr-code-input');
    if (!inp) return;
    inp.value = inp.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, 6);
  }

  async function srCreateRoom() {
    var btn = el('sr-create-btn');
    if (btn && btn.disabled) return;
    if (!readNickname()) return;
    setBtnBusy('sr-create-btn', true, '创建中…');
    try {
      var info = await buildSelfPayload();
      var data = await postJson('/api/room/create', {
        device: S.device,
        nickname: S.nickname,
        status: info.status,
        focusSec: info.focusSec
      });
      enterRoom(data);
      toast('房间已创建');
    } catch (e) {
      toast(errorText(e && e.code));
    } finally {
      setBtnBusy('sr-create-btn', false, '创建房间');
    }
  }

  async function srJoinRoom() {
    var btn = el('sr-join-btn');
    if (btn && btn.disabled) return;
    var codeInp = el('sr-code-input');
    var code = codeInp ? String(codeInp.value || '').toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '') : '';
    if (!ROOM_CODE_RE.test(code)) {
      toast('请输入 6 位房间码');
      if (codeInp) codeInp.focus();
      return;
    }
    if (!readNickname()) return;
    setBtnBusy('sr-join-btn', true, '加入中…');
    try {
      var info = await buildSelfPayload();
      var data = await postJson('/api/room/join', {
        room: code,
        device: S.device,
        nickname: S.nickname,
        status: info.status,
        focusSec: info.focusSec
      });
      enterRoom(data);
      toast('已加入自习室');
    } catch (e) {
      toast(errorText(e && e.code));
    } finally {
      setBtnBusy('sr-join-btn', false, '加入房间');
    }
  }

  async function srLeaveRoom() {
    if (!S.joined) return;
    if (typeof confirmDialog === 'function') {
      var ok = await confirmDialog('离开自习室？');
      if (!ok) return;
    }
    var room = S.room;
    var device = S.device;
    S.joined = false;
    S.room = '';
    S.members = [];
    S.failCount = 0;
    S.conn = 'idle';
    stopHeartbeat();
    clearSession();
    renderIfActive();
    toast('已离开自习室');
    try {
      await postJson('/api/room/leave', { room: room, device: device });
    } catch (e) { /* 离线时本地离开即可，服务端会按超时清理 */ }
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return false; });
    }
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      ta.remove();
      return Promise.resolve(ok);
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function srCopyCode() {
    if (!S.room) return;
    copyText(S.room).then(function (ok) {
      toast(ok ? '房间码已复制' : '复制失败，请手动记下房间码');
    });
  }

  function srShareCode() {
    if (!S.room) return;
    var text = '来「卷王课桌」自习室一起学习吧，房间码：' + S.room;
    if (navigator.share) {
      navigator.share({ title: '卷王课桌自习室', text: text }).catch(function (e) {
        if (e && e.name !== 'AbortError') srCopyCode();
      });
      return;
    }
    copyText(text).then(function (ok) {
      toast(ok ? '邀请文案已复制，发给同学即可' : '复制失败，请手动记下房间码 ' + S.room);
    });
  }

  function srRefreshBadge() {
    var page = el('page-studyroom');
    if (!page || !page.classList.contains('active')) return;
    var badge = el('header-badge');
    if (badge) badge.textContent = S.joined ? '房间 ' + S.room : '一起专注';
  }

  function srOnEnter() {
    render();
    if (S.joined) syncNow();
  }

  function srInit() {
    if (S.started) return;
    S.started = true;
    S.device = loadDeviceId();
    S.nickname = loadNickname();
    var saved = loadSession();
    if (saved) {
      S.room = saved.room;
      S.nickname = saved.nickname || S.nickname;
      S.joined = true;
      startHeartbeat();
      syncNow();
    }
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && S.joined) syncNow();
    });
  }

  window.srInit = srInit;
  window.srOnEnter = srOnEnter;
  window.srRefreshBadge = srRefreshBadge;
  window.srCreateRoom = srCreateRoom;
  window.srJoinRoom = srJoinRoom;
  window.srLeaveRoom = srLeaveRoom;
  window.srCopyCode = srCopyCode;
  window.srShareCode = srShareCode;
  window.srOnCodeInput = srOnCodeInput;
})();
