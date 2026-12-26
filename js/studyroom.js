// ─────────────────────────────────────────────
// 自习室：创建 / 加入 6 位房间码，同步成员与专注状态
//   昵称、头像、签名、学习目标来自登录账号；退出登录后仍保留房间身份（显示为离线），
//   重新登录会继续同步；连续 30 天未上线自动退出房间
//   只上传匿名设备 ID、是否在专注、今日专注秒数；
//   每 5 分钟同步一次，房间内不提供聊天，离线成员保留在列表里
// ─────────────────────────────────────────────
(function () {
  'use strict';

  var SYNC_MS = 5 * 60 * 1000;
  var TICK_MS = 30 * 1000;
  var SESSION_KEY = 'jwkz-sr-session';
  var DEVICE_KEY = 'jwkz-usage-device';
  var ENDPOINT_KEY = 'jwkz-usage-endpoint';
  var ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
  var AVATAR_COLORS = ['#f97316', '#0ea5e9', '#10b981', '#8b5cf6', '#ec4899', '#eab308', '#14b8a6', '#ef4444'];

  var S = {
    room: '',
    nickname: '',
    avatar: '',
    device: '',
    endpoint: '',
    joined: false,
    members: [],
    lastSyncAt: 0,
    needSync: false,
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
      var headers = { 'Content-Type': 'application/json' };
      var token = '';
      try { token = localStorage.getItem('jwkz-auth-token') || ''; } catch (e) { /* ignore */ }
      if (token) headers['Authorization'] = 'Bearer ' + token;
      return fetch(ep + path, {
        method: 'POST',
        headers: headers,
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
    if (code === 'unauthorized') return '登录已失效，请先在个人主页重新登录';
    if (code === 'no_endpoint' || code === 'network') return '自习室暂不可用，请检查网络后重试';
    return '操作失败，请稍后重试';
  }

  function currentAccount() {
    return (typeof pfGetUser === 'function') ? pfGetUser() : null;
  }

  function syncAccountFromProfile() {
    var u = currentAccount();
    if (u) {
      S.nickname = u.nickname || S.nickname;
      S.avatar = u.avatar || S.avatar;
    }
  }

  // ── 界面渲染 ──────────────────────────────
  function isPageActive() {
    var p = el('page-studyroom');
    return !!(p && p.classList.contains('active'));
  }

  function renderIfActive() {
    if (isPageActive()) render();
  }

  function renderAccountCard() {
    var box = el('sr-account');
    var actions = el('sr-entry-actions');
    if (!box) return;
    var user = currentAccount();
    if (user) {
      var name = user.nickname || '同学';
      var escName = (typeof esc === 'function') ? esc(name) : name;
      box.innerHTML = '<div class="flex items-center gap-3">'
        + '<div class="sr-avatar" style="background:' + avatarColor(name) + ';">' + ((typeof esc === 'function') ? esc(user.avatar || '🐼') : (user.avatar || '🐼')) + '</div>'
        + '<div class="flex-1 min-w-0">'
        + '<div class="font-bold text-[14px]" style="color: var(--card-text);">' + escName + '</div>'
        + '</div></div>';
      if (actions) actions.classList.remove('hidden');
    } else {
      box.innerHTML = '<div class="text-[13px] font-semibold mb-1" style="color: var(--card-text);">先登录账号再使用自习室</div>'
        + '<div class="text-[11px] mb-3" style="color: var(--card-subtext);">登录后昵称和头像会作为自习室里的显示身份</div>'
        + '<button class="rp-btn rp-btn-primary w-full" onclick="gotoAboutItem(\'profile\')">去登录 / 注册</button>';
      if (actions) actions.classList.add('hidden');
    }
  }

  function render() {
    var entry = el('sr-entry');
    var room = el('sr-room');
    if (!entry || !room) return;
    renderAccountCard();
    // 退出登录后保留房间身份，但不显示房间内容；重新登录后自动恢复
    var showRoom = S.joined && !!currentAccount();
    if (showRoom) {
      entry.classList.add('hidden');
      room.classList.remove('hidden');
      var code = el('sr-room-code'); if (code) code.textContent = S.room;
      renderMembers();
    } else {
      room.classList.add('hidden');
      entry.classList.remove('hidden');
    }
    srRefreshBadge();
  }

  function avatarColor(name) {
    var sum = 0;
    for (var i = 0; i < name.length; i++) sum += name.charCodeAt(i);
    return AVATAR_COLORS[sum % AVATAR_COLORS.length];
  }

  function escText(v) {
    var s = String(v == null ? '' : v);
    return (typeof esc === 'function') ? esc(s) : s.replace(/[<>&"]/g, '');
  }

  function renderMembers() {
    var box = el('sr-members');
    if (!box) return;
    var list = S.members.slice().sort(function (a, b) {
      if (a.self) return -1;
      if (b.self) return 1;
      var ao = a.online !== false;
      var bo = b.online !== false;
      if (ao !== bo) return ao ? -1 : 1;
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
      var online = m.online !== false;
      var focusing = online && m.status === 'focus';
      var escName = (typeof esc === 'function') ? esc(name) : name.replace(/[<>&]/g, '');
      var badgeCls = !online ? ' is-offline' : (focusing ? ' is-focus' : '');
      var badgeText = !online ? '离线' : (focusing ? '专注中' : '在线');
      var avatarText = m.avatar ? ((typeof esc === 'function') ? esc(m.avatar) : m.avatar) : escName.slice(0, 1);
      var avatarClass = 'sr-avatar' + (m.avatar ? ' has-emoji' : '');
      var avatarStyle = m.avatar ? '' : ' style="background:' + avatarColor(name) + ';"';
      var goal = m.goal || '';
      var sign = m.signature || '';
      return '<div class="sr-member' + (m.self ? ' is-self' : '') + (online ? '' : ' is-offline') + '">'
        + '<div class="' + avatarClass + '"' + avatarStyle + '>' + avatarText + '</div>'
        + '<div class="sr-member-main">'
        + '<div class="sr-member-name">' + escName + (m.self ? '<span class="sr-me-tag">我</span>' : '') + '</div>'
        + (goal ? '<div class="sr-member-goal">🎯 ' + escText(goal) + '</div>' : '')
        + (sign ? '<div class="sr-member-sign">“' + escText(sign) + '”</div>' : '')
        + '<div class="sr-member-sub">今日专注 ' + formatFocusDuration(m.focusSec || 0) + '</div>'
        + '</div>'
        + '<span class="sr-status' + badgeCls + '">' + badgeText + '</span>'
        + '</div>';
    }).join('');
  }

  function setBtnBusy(id, busy, text) {
    var btn = el(id);
    if (!btn) return;
    btn.disabled = !!busy;
    btn.textContent = text;
  }

  // ── 每 5 分钟同步一次 ────────────────────
  function maybeSync() {
    if (!S.joined || !S.room || !currentAccount()) return;
    if (Date.now() - S.lastSyncAt < SYNC_MS) return;
    syncNow();
  }

  function startHeartbeat() {
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(function () {
      if (document.visibilityState === 'hidden') return;
      maybeSync();
    }, TICK_MS);
  }

  function stopHeartbeat() {
    if (S.timer) clearInterval(S.timer);
    S.timer = null;
  }

  async function syncNow() {
    if (!S.joined || !S.room || S.syncing || !currentAccount()) return;
    S.syncing = true;
    S.needSync = false;
    try {
      var info = await buildSelfPayload();
      var data = await postJson('/api/room/sync', {
        room: S.room,
        device: S.device,
        nickname: S.nickname,
        avatar: S.avatar || '',
        status: info.status,
        focusSec: info.focusSec
      });
      S.room = data.room || S.room;
      S.members = data.members || [];
      S.lastSyncAt = Date.now();
      renderIfActive();
    } catch (e) {
      var code = e && e.code;
      if (code === 'room_closed' || code === 'room_not_found' || code === 'not_member') {
        roomGone();
        return;
      }
    } finally {
      S.syncing = false;
      if (S.needSync && S.joined) {
        S.needSync = false;
        S.lastSyncAt = 0;
        syncNow();
      }
    }
  }

  function roomGone() {
    S.joined = false;
    S.room = '';
    S.members = [];
    S.lastSyncAt = 0;
    stopHeartbeat();
    clearSession();
    renderIfActive();
    if (isPageActive()) toast('房间已关闭或已过期');
  }

  function enterRoom(data) {
    S.room = data.room;
    S.joined = true;
    S.members = data.members || [];
    S.lastSyncAt = Date.now();
    saveSession();
    startHeartbeat();
    render();
  }

  // ── 用户操作 ──────────────────────────────
  function readNickname() {
    var user = currentAccount();
    if (!user) {
      toast('请先在「关于 → 个人主页」登录');
      return '';
    }
    S.nickname = user.nickname || '同学';
    S.avatar = user.avatar || '';
    return S.nickname;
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
        avatar: S.avatar || '',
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
        avatar: S.avatar || '',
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
    S.lastSyncAt = 0;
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
    if (badge) badge.textContent = (S.joined && currentAccount()) ? '房间 ' + S.room : '一起专注';
  }

  function srOnEnter() {
    render();
    maybeSync();
  }

  function srOnProfileChanged(user) {
    if (user) {
      S.nickname = user.nickname || S.nickname;
      S.avatar = user.avatar || S.avatar;
      if (S.joined) {
        S.lastSyncAt = 0;
        S.needSync = true;
        startHeartbeat();
        syncNow();
      }
      renderIfActive();
      return;
    }
    // 退出登录不等于离开自习室：保留房间身份并停止同步（显示为离线），
    // 重新登录后自动恢复；连续 30 天未上线由服务端自动退出房间
    if (S.joined) {
      stopHeartbeat();
      S.lastSyncAt = 0;
      S.needSync = false;
      S.members = [];
    }
    S.nickname = '';
    S.avatar = '';
    renderIfActive();
  }

  function srInit() {
    if (S.started) return;
    S.started = true;
    S.device = loadDeviceId();
    syncAccountFromProfile();
    var saved = loadSession();
    if (saved) {
      S.room = saved.room;
      S.joined = true;
      if (currentAccount()) {
        startHeartbeat();
        syncNow();
      }
    }
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && S.joined) maybeSync();
    });
  }

  window.srInit = srInit;
  window.srOnEnter = srOnEnter;
  window.srOnProfileChanged = srOnProfileChanged;
  window.srRefreshBadge = srRefreshBadge;
  window.srCreateRoom = srCreateRoom;
  window.srJoinRoom = srJoinRoom;
  window.srLeaveRoom = srLeaveRoom;
  window.srCopyCode = srCopyCode;
  window.srShareCode = srShareCode;
  window.srOnCodeInput = srOnCodeInput;
})();
