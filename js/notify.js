// ─────────────────────────────────────────────
// 本地通知（仅在 Android App 内生效）
//   备忘提醒 / 复习到期 / 番茄钟结束
//   通过 Capacitor LocalNotifications 插件调度；浏览器里没有该插件时全部静默降级
//   通知 ID 分段：备忘 100000+id、复习 900001、番茄钟 900002
// ─────────────────────────────────────────────

(function () {
  'use strict';

  var CHANNEL_ID = 'jwkz-reminders';
  var ID_MEMO_BASE = 100000;
  var ID_MEMO_MAX = 200000;
  var ID_REVIEW = 900001;
  var ID_FOCUS = 900002;
  var ICON = 'ic_stat_notify';
  var ICON_COLOR = '#7c3aed';

  var channelReady = false;

  function plugin() {
    try {
      var cap = window.Capacitor;
      if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() &&
          cap.Plugins && cap.Plugins.LocalNotifications) {
        return cap.Plugins.LocalNotifications;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  function available() { return !!plugin(); }

  async function permissionState(p) {
    try {
      var r = await p.checkPermissions();
      return (r && r.display) || 'prompt';
    } catch (e) {
      return 'denied';
    }
  }

  // allowPrompt 为 true 时才弹系统授权框（Android 13+）
  async function ensurePermission(p, allowPrompt) {
    var st = await permissionState(p);
    if (st === 'granted') return true;
    if (!allowPrompt) return false;
    try {
      var r = await p.requestPermissions();
      return !!(r && r.display === 'granted');
    } catch (e) {
      return false;
    }
  }

  async function ensureChannel(p) {
    if (channelReady) return;
    try {
      await p.createChannel({
        id: CHANNEL_ID,
        name: '学习提醒',
        description: '备忘、复习与番茄钟提醒',
        importance: 4,
        visibility: 1,
        vibration: true,
        lights: true
      });
      channelReady = true;
    } catch (e) { /* 忽略 */ }
  }

  function buildNotification(id, title, body, atMs, extra) {
    var n = {
      id: id,
      title: title,
      body: body,
      channelId: CHANNEL_ID,
      smallIcon: ICON,
      iconColor: ICON_COLOR,
      // 用非精确闹钟：Android 12+ 精确闹钟需要用户单独去系统设置授权，
      // 静默提醒不值得弹那个设置页，setAndAllowWhileIdle 误差通常只有几分钟
      isExactNotification: false,
      schedule: { at: new Date(atMs).toISOString(), allowWhileIdle: true }
    };
    if (extra) Object.assign(n, extra);
    return n;
  }

  async function cancelIds(p, ids) {
    if (!ids.length) return;
    try {
      await p.cancel({ notifications: ids.map(function (id) { return { id: id }; }) });
    } catch (e) { /* 忽略 */ }
  }

  async function pendingIds(p) {
    try {
      var res = await p.getPending();
      var list = (res && res.notifications) || [];
      return list.map(function (n) { return n.id; });
    } catch (e) {
      return [];
    }
  }

  async function cancelRange(p, from, to) {
    var ids = (await pendingIds(p)).filter(function (id) { return id >= from && id < to; });
    await cancelIds(p, ids);
  }

  async function scheduleBatch(p, list) {
    if (!list.length) return false;
    try {
      await p.schedule({ notifications: list });
      return true;
    } catch (e) {
      return false;
    }
  }

  // 请求权限并建好通知渠道，供用户主动操作时调用
  async function requestPermission() {
    var p = plugin();
    if (!p) return false;
    var ok = await ensurePermission(p, true);
    if (ok) await ensureChannel(p);
    return ok;
  }

  // 备忘提醒：每次都按最新备忘全量重排（先清旧的全部备忘通知再排新的）
  async function syncMemos(memos, allowPrompt) {
    var p = plugin();
    if (!p) return false;
    if (!await ensurePermission(p, allowPrompt)) return false;
    await ensureChannel(p);
    await cancelRange(p, ID_MEMO_BASE, ID_MEMO_MAX);
    var now = Date.now();
    var list = (memos || []).filter(function (m) {
      return m && !m.done && m.remindAt && m.remindAt > now + 2000;
    }).map(function (m) {
      var body = String(m.content || '').trim();
      if (!body && m.deadline) body = '截止 ' + formatDateTime(m.deadline);
      return buildNotification(
        ID_MEMO_BASE + Number(m.id),
        m.title || '备忘提醒',
        body || '到提醒时间了',
        m.remindAt
      );
    });
    return scheduleBatch(p, list);
  }

  function formatDateTime(ts) {
    var d = new Date(ts);
    function p2(n) { return n < 10 ? '0' + n : '' + n; }
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }

  // 复习提醒：有到期的题就 30 分钟后提醒一次；没有到期的就在下一道题到期时提醒
  async function syncReview(dueCount, nextDueAt, allowPrompt) {
    var p = plugin();
    if (!p) return false;
    if (!await ensurePermission(p, allowPrompt)) return false;
    await ensureChannel(p);
    await cancelIds(p, [ID_REVIEW]);
    var now = Date.now();
    var at = 0;
    var body = '';
    if (dueCount > 0) {
      at = now + 30 * 60 * 1000;
      body = '有 ' + dueCount + ' 道题到期待复习';
    } else if (nextDueAt && nextDueAt > now + 2000) {
      at = nextDueAt;
      body = '复习时间到了，打开看看错题';
    }
    if (!at) return false;
    return scheduleBatch(p, [buildNotification(ID_REVIEW, '复习提醒', body, at)]);
  }

  // 番茄钟：按剩余秒数排一条完成通知；暂停 / 重置 / 完成时取消
  async function scheduleFocusEnd(remainingSec, taskName, allowPrompt) {
    var p = plugin();
    if (!p) return false;
    if (!(remainingSec > 0)) return false;
    if (!await ensurePermission(p, allowPrompt)) return false;
    await ensureChannel(p);
    await cancelIds(p, [ID_FOCUS]);
    var at = Date.now() + Math.round(remainingSec) * 1000;
    var body = (taskName ? taskName + ' · ' : '') + '专注完成，休息一下';
    return scheduleBatch(p, [buildNotification(ID_FOCUS, '番茄钟结束', body, at)]);
  }

  async function cancelFocus() {
    var p = plugin();
    if (!p) return;
    await cancelIds(p, [ID_FOCUS]);
  }

  window.JwkzNotify = {
    available: available,
    requestPermission: requestPermission,
    syncMemos: syncMemos,
    syncReview: syncReview,
    scheduleFocusEnd: scheduleFocusEnd,
    cancelFocus: cancelFocus
  };
})();
