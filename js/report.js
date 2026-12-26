// ─────────────────────────────────────────────
// 今日战况 + 学习报告（小程序版「分享今日战况」移植）
//   首页卡片：今日专注 / 刷题 / 待办完成 / 待复习错题
//   学习报告：本日 / 本周 / 本月 / 自定义，生成海报，保存与分享
// ─────────────────────────────────────────────
(function () {
  'use strict';

  var DAY = 86400000;
  var RANGES = ['day', 'week', 'month', 'custom'];
  var state = { open: false, range: 'day', customStart: '', customEnd: '', canvas: null, stats: null, seq: 0 };
  var DPR = 2;
  var W = 600;
  var H = 900;

  function el(id) { return document.getElementById(id); }
  function setText(id, text) { var n = el(id); if (n) n.textContent = text; }

  function loadStatsData() {
    var sessionsP = typeof getFocusSessions === 'function' ? getFocusSessions() : Promise.resolve([]);
    var recordsP = (window.ShuaStore && typeof ShuaStore.getRecords === 'function') ? ShuaStore.getRecords() : Promise.resolve([]);
    var memosP = typeof getMemos === 'function' ? getMemos() : Promise.resolve([]);
    var dueP = (window.ShuaStore && typeof ShuaStore.reviewDueCount === 'function') ? ShuaStore.reviewDueCount() : Promise.resolve(0);
    return Promise.all([
      Promise.resolve(sessionsP).catch(function () { return []; }),
      Promise.resolve(recordsP).catch(function () { return []; }),
      Promise.resolve(memosP).catch(function () { return []; }),
      Promise.resolve(dueP).catch(function () { return 0; })
    ]).then(function (res) {
      return { sessions: res[0] || [], records: res[1] || [], memos: res[2] || [], dueReview: res[3] || 0 };
    });
  }

  // ── 首页「今日战况」卡片 ──────────────────
  function refreshHomeBoard() {
    return loadStatsData().then(function (data) {
      var now = Date.now();
      var todayStart = startOfDay(now);
      var todayEnd = todayStart + DAY;
      var sec = 0;
      data.sessions.forEach(function (s) {
        var ts = focusSessionTs(s);
        if (ts >= todayStart && ts < todayEnd) sec += (s.durationSec || 0);
      });
      var answered = 0;
      data.records.forEach(function (r) {
        var at = r.at || 0;
        if (at >= todayStart && at < todayEnd) answered++;
      });
      var memoDone = data.memos.filter(function (m) {
        return m.done && (m.doneAt || 0) >= todayStart && (m.doneAt || 0) < todayEnd;
      }).length;
      setText('hb-focus', formatFocusDuration(sec));
      setText('hb-answered', String(answered));
      setText('hb-memo', String(memoDone));
      setText('hb-review', String(data.dueReview));
      return data;
    }).catch(function (e) {
      console.error('今日战况加载失败', e);
    });
  }

  function openReviewFromBoard() {
    if (typeof enterWidget === 'function') enterWidget('shua');
    if (typeof switchTab === 'function') switchTab('shua-review');
  }

  // ── 学习报告统计 ──────────────────────────
  function calcStreak(sessions) {
    var days = {};
    sessions.forEach(function (s) {
      var ts = focusSessionTs(s);
      if (ts) days[focusDayKey(ts)] = true;
    });
    var cursor = focusDayKeyTs(focusDayKey(Date.now()));
    if (!days[focusDayKey(cursor)]) cursor -= DAY;
    var streak = 0;
    while (days[focusDayKey(cursor)]) {
      streak++;
      cursor -= DAY;
      if (streak > 3650) break;
    }
    return streak;
  }

  function computeRange(range, data) {
    var now = Date.now();
    var todayStart = startOfDay(now);
    var start, end, label;
    if (range === 'month') {
      var d = new Date(now);
      start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
      end = now + 1;
      label = '本月';
    } else if (range === 'custom') {
      var cs = state.customStart || focusDayKey(now - 6 * DAY);
      var ce = state.customEnd || focusDayKey(now);
      start = focusDayKeyTs(cs);
      end = focusDayKeyTs(ce) + DAY;
      label = cs.slice(5) + ' ~ ' + ce.slice(5);
    } else if (range === 'week') {
      var mondayOffset = (new Date(now).getDay() + 6) % 7;
      start = todayStart - mondayOffset * DAY;
      end = now + 1;
      label = '本周';
    } else {
      start = todayStart;
      end = todayStart + DAY;
      label = '本日';
    }
    if (end <= start) end = start + DAY;

    var focusSec = 0;
    var daySet = {};
    data.sessions.forEach(function (s) {
      var ts = focusSessionTs(s);
      if (ts < start || ts >= end) return;
      focusSec += (s.durationSec || 0);
      daySet[focusDayKey(ts)] = true;
    });

    var answered = 0;
    var correct = 0;
    data.records.forEach(function (r) {
      var at = r.at || 0;
      if (at < start || at >= end) return;
      answered++;
      if (r.correct) correct++;
    });

    var memoDone = data.memos.filter(function (m) {
      return m.done && (m.doneAt || 0) >= start && (m.doneAt || 0) < end;
    }).length;

    return {
      start: start,
      focusText: formatFocusDuration(focusSec),
      focusSec: focusSec,
      activeDays: Object.keys(daySet).length,
      answered: answered,
      accuracy: answered ? Math.round(correct / answered * 100) : 0,
      memoDone: memoDone,
      streak: calcStreak(data.sessions),
      rangeLabel: label
    };
  }

  // ── 海报绘制（600×900 逻辑尺寸，2 倍输出）──
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function todayLabel() {
    var d = new Date();
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function drawReport(st) {
    var canvas = el('report-canvas');
    if (!canvas || !st) return;
    if (canvas.width !== W * DPR) canvas.width = W * DPR;
    if (canvas.height !== H * DPR) canvas.height = H * DPR;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#fff7ed');
    bg.addColorStop(1, '#ffe9d6');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(255, 170, 110, 0.22)';
    ctx.beginPath(); ctx.arc(520, 90, 150, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(124, 58, 237, 0.12)';
    ctx.beginPath(); ctx.arc(70, 820, 130, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = '#3f342a';
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText('学习报告', 48, 86);

    ctx.fillStyle = '#9c8b79';
    ctx.font = '22px sans-serif';
    ctx.fillText(st.rangeLabel + ' · ' + todayLabel(), 48, 124);

    // 主卡片
    ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
    roundRect(ctx, 40, 160, W - 80, 230, 32);
    ctx.fill();
    ctx.fillStyle = '#9c8b79';
    ctx.font = '24px sans-serif';
    ctx.fillText('专注总时长', 72, 214);
    ctx.fillStyle = '#d9480f';
    ctx.font = 'bold 72px sans-serif';
    ctx.fillText(st.focusText, 72, 300);
    ctx.fillStyle = '#6b7280';
    ctx.font = '22px sans-serif';
    ctx.fillText('打卡 ' + st.activeDays + ' 天 · 当前连续 ' + st.streak + ' 天', 72, 350);

    // 四格
    var cells = [
      { label: '答题', value: String(st.answered) },
      { label: '正确率', value: st.accuracy + '%' },
      { label: '完成待办', value: String(st.memoDone) },
      { label: '打卡天数', value: String(st.activeDays) }
    ];
    var cw = (W - 80 - 20) / 2;
    cells.forEach(function (c, i) {
      var col = i % 2;
      var row = Math.floor(i / 2);
      var x = 40 + col * (cw + 20);
      var y = 420 + row * 190;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
      roundRect(ctx, x, y, cw, 168, 28);
      ctx.fill();
      ctx.fillStyle = '#9c8b79';
      ctx.font = '22px sans-serif';
      ctx.fillText(c.label, x + 30, y + 56);
      ctx.fillStyle = '#3f342a';
      ctx.font = 'bold 54px sans-serif';
      ctx.fillText(c.value, x + 30, y + 128);
    });

    ctx.fillStyle = '#a8967f';
    ctx.font = '20px sans-serif';
    ctx.fillText('卷王课桌 · 学习报告', 48, 858);

    state.canvas = canvas;
  }

  // ── 页面交互 ──────────────────────────────
  function updateRangeUI() {
    document.querySelectorAll('#rp-seg .rp-seg-item').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-range') === state.range);
    });
    var row = el('rp-custom-row');
    if (row) row.classList.toggle('hidden', state.range !== 'custom');
    var s = el('rp-start');
    var e = el('rp-end');
    if (s) s.value = state.customStart || '';
    if (e) e.value = state.customEnd || '';
  }

  function refreshReport() {
    var seq = ++state.seq;
    return loadStatsData().then(function (data) {
      if (seq !== state.seq) return state.stats;
      state.stats = computeRange(state.range, data);
      drawReport(state.stats);
      return state.stats;
    }).catch(function (e) {
      console.error('学习报告加载失败', e);
      if (seq !== state.seq) return state.stats;
      state.stats = computeRange(state.range, { sessions: [], records: [], memos: [], dueReview: 0 });
      drawReport(state.stats);
      return state.stats;
    });
  }

  function reportSwitchRange(range) {
    state.range = RANGES.indexOf(range) >= 0 ? range : 'day';
    updateRangeUI();
    return refreshReport();
  }

  function reportOnCustomDate() {
    var s = el('rp-start');
    var e = el('rp-end');
    if (s && s.value) state.customStart = s.value;
    if (e && e.value) state.customEnd = e.value;
    if (state.range !== 'custom') return;
    return refreshReport();
  }

  function openReport() {
    state.open = true;
    state.range = 'day';
    var now = Date.now();
    if (!state.customStart) state.customStart = focusDayKey(now - 6 * DAY);
    if (!state.customEnd) state.customEnd = focusDayKey(now);

    document.querySelectorAll('.page').forEach(function (p) { p.classList.remove('active'); });
    var page = el('page-report');
    if (page) {
      page.classList.add('active');
      if (typeof animatePageIn === 'function') animatePageIn(page, true);
    }
    var back = el('header-back-btn'); if (back) back.classList.remove('hidden');
    var title = el('header-title'); if (title) title.textContent = '学习报告';
    var badge = el('header-badge'); if (badge) badge.style.display = 'none';
    var bar = el('home-switch-bar'); if (bar) bar.style.display = 'none';
    var main = el('main-content'); if (main) main.scrollTop = 0;

    updateRangeUI();
    return refreshReport();
  }

  function closeReport() {
    state.open = false;
    document.querySelectorAll('.page').forEach(function (p) { p.classList.remove('active'); });
    var home = el('page-home');
    if (home) {
      home.classList.add('active');
      if (typeof animatePageIn === 'function') animatePageIn(home, false);
    }
    var back = el('header-back-btn'); if (back) back.classList.add('hidden');
    var title = el('header-title'); if (title) title.textContent = '卷王课桌';
    var badge = el('header-badge'); if (badge) badge.style.display = '';
    if (typeof updateHomeBadge === 'function') updateHomeBadge();
    var bar = el('home-switch-bar'); if (bar) bar.style.display = '';
    refreshHomeBoard();
  }

  function isReportOpen() { return state.open; }
  function resetReportState() { state.open = false; }

  // ── 保存与分享 ────────────────────────────
  function reportBase64() {
    if (!state.canvas) return '';
    var url = state.canvas.toDataURL('image/png');
    var i = url.indexOf(',');
    return i >= 0 ? url.slice(i + 1) : '';
  }

  function posterFileName() {
    var tag = state.range === 'week' ? '本周' : state.range === 'month' ? '本月' : state.range === 'custom' ? '自定义' : '本日';
    return '卷王课桌-学习报告-' + tag + '-' + focusDayKey(Date.now()) + '.png';
  }

  function reportSave() {
    var b64 = reportBase64();
    if (!b64) { toast('海报还没生成好，请稍候'); return; }
    if (window.AndroidFile && typeof window.AndroidFile.saveBase64 === 'function') {
      try {
        window.__savedFileLabel = '海报';
        window.AndroidFile.saveBase64(posterFileName(), b64, 'image/png');
        return;
      } catch (e) { /* 降级到浏览器下载 */ }
    }
    var a = document.createElement('a');
    a.href = 'data:image/png;base64,' + b64;
    a.download = posterFileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast('海报已下载');
  }

  function reportShare() {
    var b64 = reportBase64();
    if (!b64) { toast('海报还没生成好，请稍候'); return; }
    if (window.AndroidFile && typeof window.AndroidFile.shareBase64 === 'function') {
      try {
        window.AndroidFile.shareBase64('jwkz-report-' + focusDayKey(Date.now()).replace(/-/g, '') + '.png', b64, 'image/png');
        return;
      } catch (e) { /* 降级到浏览器分享 */ }
    }
    try {
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var file = new File([bytes], posterFileName(), { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: '学习报告', text: '看看我的学习报告' }).catch(function (e) {
          if (e && e.name !== 'AbortError') toast('分享失败，请重试');
        });
        return;
      }
    } catch (e) { /* 降级下载 */ }
    reportSave();
  }

  window.refreshHomeBoard = refreshHomeBoard;
  window.openReviewFromBoard = openReviewFromBoard;
  window.openReport = openReport;
  window.closeReport = closeReport;
  window.isReportOpen = isReportOpen;
  window.resetReportState = resetReportState;
  window.reportSwitchRange = reportSwitchRange;
  window.reportOnCustomDate = reportOnCustomDate;
  window.reportSave = reportSave;
  window.reportShare = reportShare;
})();
