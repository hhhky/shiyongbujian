// ─────────────────────────────────────────────
// 匿名使用统计
//   只上报：匿名设备 ID、会话 ID、版本号、各部件点击次数
//   不采集任何内容、账号或位置信息，也没有任何用户数据快照
//   上报地址来自远程 announce.json 的 usageEndpoint 字段：
//   该字段为空或拉取失败时不会发送任何请求
// ─────────────────────────────────────────────

(function () {
  var DEVICE_KEY = 'jwkz-usage-device';
  var ENDPOINT_KEY = 'jwkz-usage-endpoint';
  var FLUSH_MS = 5 * 60 * 1000;
  var FIRST_DELAY = 5000;

  var deviceId = '';
  var sessionId = '';
  var endpoint = '';
  var pending = {};
  var dirty = false;
  var timer = null;
  var started = false;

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

  // 形如 32 位十六进制，满足服务端 [A-Za-z0-9_-]{8,64}
  function makeId() {
    return randomHex(24) + Date.now().toString(36).slice(-8);
  }

  function loadDeviceId() {
    try {
      var v = localStorage.getItem(DEVICE_KEY);
      if (v && /^[A-Za-z0-9_-]{8,64}$/.test(v)) return v;
    } catch (e) { /* 隐私模式读不到就本次临时用 */ }
    var id = makeId();
    try { localStorage.setItem(DEVICE_KEY, id); } catch (e) { /* ignore */ }
    return id;
  }

  function cacheEndpoint(u) {
    try {
      if (u) localStorage.setItem(ENDPOINT_KEY, u);
      else localStorage.removeItem(ENDPOINT_KEY);
    } catch (e) { /* ignore */ }
  }

  function cachedEndpoint() {
    try {
      var u = localStorage.getItem(ENDPOINT_KEY) || '';
      return /^https:\/\//.test(u) ? u : '';
    } catch (e) {
      return '';
    }
  }

  // announce.json 可能是对象，也可能是数组，取第一条带 usageEndpoint 的
  function endpointFromAnnounce(data) {
    var items = Array.isArray(data) ? data : (data ? [data] : []);
    for (var i = 0; i < items.length; i++) {
      var u = items[i] && items[i].usageEndpoint;
      if (typeof u === 'string' && /^https:\/\//.test(u)) return u.replace(/\/+$/, '');
    }
    return '';
  }

  function appVersion() {
    return (typeof APP_VERSION !== 'undefined') ? APP_VERSION : '0';
  }

  function snapshotWidgets() {
    var out = {};
    for (var k in pending) {
      if (!Object.prototype.hasOwnProperty.call(pending, k)) continue;
      if (pending[k] > 0) out[k] = pending[k];
    }
    return out;
  }

  function flush(useBeacon) {
    if (!endpoint || !deviceId) return;
    if (!dirty && !Object.keys(pending).length) return;

    var payload = {
      device: deviceId,
      session: sessionId,
      version: appVersion(),
      widgets: snapshotWidgets()
    };
    var body = JSON.stringify(payload);
    var url = endpoint + '/api/usage';

    if (useBeacon && navigator.sendBeacon) {
      var ok = false;
      try {
        ok = navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
      } catch (e) {
        ok = false;
      }
      if (ok) { pending = {}; dirty = false; }
      return;
    }

    // 先清空再发：失败也不需要重试，下一次 flush 会带上新的计数
    pending = {};
    dirty = false;
    try {
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
        keepalive: true
      }).catch(function () { /* 离线静默放弃 */ });
    } catch (e) { /* ignore */ }
  }

  function schedule() {
    if (timer) clearInterval(timer);
    timer = setInterval(function () { flush(false); }, FLUSH_MS);
  }

  async function init() {
    if (started) return;
    started = true;

    deviceId = loadDeviceId();
    sessionId = makeId();

    var data = null;
    if (typeof announceFetchShared === 'function') {
      data = await announceFetchShared();
    }
    if (data) {
      endpoint = endpointFromAnnounce(data);
      cacheEndpoint(endpoint); // 远端改成空值就同步关掉
    } else {
      endpoint = cachedEndpoint(); // 离线时用上次拿到的地址
    }

    if (!endpoint) return;

    dirty = true; // 先记一次活跃，即使没点部件也能统计到当日使用人数
    schedule();
    setTimeout(function () { flush(false); }, FIRST_DELAY);

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flush(true);
    });
  }

  // 由 enterWidget 调用
  window.usageCountWidget = function (id) {
    if (!id) return;
    if (!Object.prototype.hasOwnProperty.call(pending, id)) pending[id] = 0;
    if (pending[id] >= 500) return;
    pending[id]++;
    dirty = true;
  };

  window.usageFlush = flush;
  window.usageInit = init;
})();
