// ─────────────────────────────────────────────
// 专注计时 + 学习数据统计
//   focus_tasks    任务（用户自建，可多个）
//   focus_sessions 每次专注记录（开始/结束/时长）
// ─────────────────────────────────────────────

var FOCUS_ACCENT = '#f0522d';
// 主题强调色：暗黑主题下由 CSS 变量换成暖桃色 + 砖红按钮
function focusAccent() {
  return focusCssVar('--focus-accent', FOCUS_ACCENT);
}
function focusAccentRgba(alpha) {
  var hex = focusAccent().trim();
  var m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 'rgba(249,115,22,' + alpha + ')';
  var n = parseInt(m[1], 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
}
var FOCUS_TASK_COLORS = [
  '#ef4444', '#f43f5e', '#ec4899', '#d946ef', '#a855f7', '#8b5cf6',
  '#6366f1', '#3b82f6', '#0ea5e9', '#06b6d4', '#14b8a6', '#10b981',
  '#22c55e', '#84cc16', '#eab308', '#f59e0b', '#f97316', '#64748b'
];

var focusTasks = [];
var focusSessions = [];
var focusSelectedTaskId = null;
var focusDataReady = false;
var focusInited = false;
var focusEditingTaskId = null;
var focusTaskColor = FOCUS_TASK_COLORS[0];
var focusStatsRange = 7;
var focusStatsCustomStart = '';
var focusStatsCustomEnd = '';
var focusStatsMonth = null; // 热力图 / 月度统计共同查看的月份，格式 YYYY-MM
var focusMonthlyScrolledMonth = null;
var focusCalYear = null;
var focusCalMonth = null;
var focusCalSelected = null; // YYYY-MM-DD

var focusSettings = { pomodoroMin: 25 };
var FOCUS_SETTINGS_KEY = 'focus-settings';
var FOCUS_TIMER_KEY = 'focus-timer-state';

var focusTimer = {
  mode: 'up',          // 'up' 正计时 | 'down' 番茄钟
  running: false,
  startAt: 0,          // 当前这一段开始的墙钟时间
  segStartMono: 0,     // 当前这一段开始的单调时钟值，跨会话恢复时为 0
  accumulated: 0,      // 之前累计的秒数（暂停/恢复用）
  targetSec: 0,        // 番茄钟总时长
  taskId: null,
  tickId: null,
  completing: false
};

// 单调时钟不受系统时间调整影响；不可用时返回 0，调用方回退到墙钟
function focusNowMono() {
  return (window.performance && typeof performance.now === 'function') ? performance.now() : 0;
}

// ── 初始化 ───────────────────────────────────
async function initFocus() {
  loadFocusSettings();
  var firstInit = !focusInited;
  if (firstInit) {
    focusInited = true;
    syncFocusModeFromStorage();
    window.addEventListener('resize', function() {
      if (currentWidget === 'focus') setTimeout(renderStats, 160);
    });
    document.addEventListener('visibilitychange', function() {
      if (document.hidden) return;
      // 后台冻结期间可能已经到点，回到前台立刻结算，别等到下一次 ticker
      if (focusTimer.running && focusTimer.mode === 'down' && focusTimer.targetSec > 0 &&
          focusElapsed() >= focusTimer.targetSec) {
        completeFocusTimer();
        return;
      }
      updateFocusTimerDisplay();
      if (focusTimer.running) saveFocusTimerState();
    });
  }
  // 读数据库是异步的，先把计时面板按当前模式铺好，否则首帧会闪一下番茄钟圆环
  updateFocusModeUI();
  updateFocusTimerDisplay();
  await refreshFocus();
  if (firstInit) {
    // 恢复上次计时要用任务数据，必须等加载完成，不能提前
    restoreFocusTimer();
    updateFocusTimerDisplay();
    renderFocusTasks();
  }
  updateFocusModeUI();
}

// 只同步读取上次的模式，供数据库加载前的首帧使用，避免先闪一下另一种面板
function syncFocusModeFromStorage() {
  try {
    var raw = localStorage.getItem(FOCUS_TIMER_KEY);
    if (!raw) return;
    var s = JSON.parse(raw);
    if (s && s.mode === 'down') {
      focusTimer.mode = 'down';
      focusTimer.targetSec = s.targetSec || focusSettings.pomodoroMin * 60;
    }
  } catch (e) { /* ignore */ }
}

async function refreshFocus() {
  await loadFocusData();
  renderFocusTasks();
  updateFocusTimerDisplay();
  updateFocusModeUI();
  renderStats();
  renderFocusCalendar();
  var badges = document.querySelectorAll('#header-badge');
  if (badges.length && currentWidget === 'focus') {
    var s = focusSummary();
    badges[0].textContent = '今日 ' + Math.round(s.todaySec / 60) + ' 分钟';
  }
  var sc = document.getElementById('sidebar-footer-text');
  if (sc && currentWidget === 'focus') {
    sc.textContent = '累计 ' + formatFocusDuration(focusSummary().totalSec);
  }
}

async function loadFocusData() {
  try {
    var res = await Promise.all([getFocusTasks(), getFocusSessions()]);
    focusTasks = (res[0] || []).sort(function(a, b) { return a.createdAt - b.createdAt; });
    focusSessions = res[1] || [];
  } catch (e) {
    console.error('加载专注数据失败', e);
    focusTasks = focusTasks || [];
    focusSessions = focusSessions || [];
  }
  focusDataReady = true;
  if (focusSelectedTaskId !== null) {
    var exists = focusTasks.some(function(t) { return t.id === focusSelectedTaskId; });
    if (!exists) focusSelectedTaskId = null;
  }
  if (focusSelectedTaskId === null && focusTasks.length) {
    focusSelectedTaskId = focusTasks[0].id;
  }
}

// ── 设置 ─────────────────────────────────────
function loadFocusSettings() {
  try {
    var raw = localStorage.getItem(FOCUS_SETTINGS_KEY);
    if (raw) {
      var s = JSON.parse(raw);
      if (s && s.pomodoroMin) focusSettings.pomodoroMin = s.pomodoroMin;
    }
  } catch (e) { /* ignore */ }
  if (!focusTimer.targetSec && focusTimer.mode === 'down') {
    focusTimer.targetSec = focusSettings.pomodoroMin * 60;
  }
}

function saveFocusSettings() {
  try { localStorage.setItem(FOCUS_SETTINGS_KEY, JSON.stringify(focusSettings)); } catch (e) {}
}

function showFocusSettings() {
  var p = document.getElementById('focus-set-pomodoro');
  if (p) p.value = focusSettings.pomodoroMin;
  document.getElementById('focus-settings-modal').classList.remove('hidden');
}

function hideFocusSettings() {
  document.getElementById('focus-settings-modal').classList.add('hidden');
}

function confirmFocusSettings() {
  var p = parseInt(document.getElementById('focus-set-pomodoro').value, 10);
  if (!p || p < 1 || p > 180) { toast('番茄时长请填 1–180 分钟'); return; }
  focusSettings.pomodoroMin = p;
  saveFocusSettings();
  if (focusTimer.mode === 'down' && !focusTimer.running && focusTimer.accumulated === 0) {
    focusTimer.targetSec = p * 60;
  }
  hideFocusSettings();
  updateFocusTimerDisplay();
  renderStats();
  toast('设置已保存');
}

// ── 任务管理 ──────────────────────────────────
function focusTaskById(id) {
  for (var i = 0; i < focusTasks.length; i++) {
    if (focusTasks[i].id === id) return focusTasks[i];
  }
  return null;
}

function focusTaskSeconds(taskId) {
  var total = 0;
  focusSessions.forEach(function(s) {
    if (s.taskId === taskId) total += (s.durationSec || 0);
  });
  return total;
}

function renderFocusTasks() {
  var list = document.getElementById('focus-task-list');
  if (!list) return;
  var todayTaskIds = {};
  focusSessions.forEach(function(s) {
    if (dayKey(s.endAt || s.startAt) === dayKey(Date.now())) todayTaskIds[s.taskId] = true;
  });

  if (!focusTasks.length) {
    list.innerHTML = '<div class="text-center text-xs py-6" style="color: var(--text-tertiary);">还没有任务，点击右上角「新建任务」添加，例如：英语阅读、高数复习</div>';
    updateFocusTimerDisplay();
    return;
  }

  list.innerHTML = focusTasks.map(function(t) {
    var selected = t.id === focusSelectedTaskId;
    var total = focusTaskSeconds(t.id);
    var activeNow = focusTimer.running && focusTimer.taskId === t.id;
    return '<div onclick="selectFocusTask(' + t.id + ')" class="flex items-center gap-3 px-3 py-2.5 rounded-[16px] mb-1.5 cursor-pointer transition-all" style="background:' + (selected ? focusAccentRgba(0.12) : 'rgba(128,128,128,0.06)') + '; border:0.5px solid ' + (selected ? focusAccentRgba(0.35) : 'transparent') + ';">'
      + '<span class="shrink-0" style="width:10px;height:10px;border-radius:50%;background:' + t.color + ';box-shadow:0 0 6px ' + t.color + '66;"></span>'
      + '<div class="flex-1 min-w-0">'
        + '<p class="text-sm font-medium truncate" style="color: var(--text-primary);">' + esc(t.name)
          + (activeNow ? ' <span class="text-xs" style="color:' + focusAccent() + ';">● 计时中</span>' : '')
        + '</p>'
        + '<p class="text-xs mt-0.5" style="color: var(--text-tertiary);">累计 ' + formatFocusDuration(total) + '</p>'
      + '</div>'
      + (selected ? '<span class="text-xs shrink-0" style="color:' + focusAccent() + ';">当前</span>' : '')
      + '<button onclick="event.stopPropagation();showFocusTaskModal(' + t.id + ')" class="icon-btn-edit" title="编辑"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg></button>'
      + '<button onclick="event.stopPropagation();deleteFocusTaskById(' + t.id + ')" class="icon-btn-del" title="删除"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>'
    + '</div>';
  }).join('');
}

function selectFocusTask(id) {
  if ((focusTimer.running || focusTimer.accumulated > 0) && focusTimer.taskId && focusTimer.taskId !== id) {
    toast('计时进行中，请先结束当前计时');
    return;
  }
  focusSelectedTaskId = id;
  renderFocusTasks();
  updateFocusTimerDisplay();
  saveFocusTimerState();
}

function showFocusTaskModal(id) {
  focusEditingTaskId = id || null;
  var t = id ? focusTaskById(id) : null;
  document.getElementById('focus-task-modal-title').textContent = t ? '编辑任务' : '新建任务';
  document.getElementById('focus-task-name-input').value = t ? t.name : '';
  focusTaskColor = t ? t.color : FOCUS_TASK_COLORS[focusTasks.length % FOCUS_TASK_COLORS.length];
  renderFocusColorPicker();
  document.getElementById('focus-task-modal').classList.remove('hidden');
  setTimeout(function() {
    var inp = document.getElementById('focus-task-name-input');
    if (inp) inp.focus();
  }, 120);
}

function hideFocusTaskModal() {
  document.getElementById('focus-task-modal').classList.add('hidden');
  focusEditingTaskId = null;
}

function renderFocusColorPicker() {
  var container = document.getElementById('focus-color-picker');
  if (!container) return;
  container.innerHTML = FOCUS_TASK_COLORS.map(function(c) {
    return '<button type="button" onclick="selectFocusColor(\'' + c + '\')" class="w-9 h-9 rounded-full transition-all btn-jelly flex items-center justify-center" style="background:' + c + '; box-shadow:0 2px 8px ' + c + '55;">'
      + (focusTaskColor === c ? '<svg class="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>' : '')
      + '</button>';
  }).join('');
}

function selectFocusColor(c) {
  focusTaskColor = c;
  renderFocusColorPicker();
}

async function confirmFocusTask() {
  var name = document.getElementById('focus-task-name-input').value.trim();
  if (!name) { toast('请输入任务名称'); return; }
  if (focusEditingTaskId) {
    await updateFocusTask(focusEditingTaskId, { name: name, color: focusTaskColor });
    toast('任务已更新');
  } else {
    var id = await addFocusTask(name, focusTaskColor);
    focusSelectedTaskId = id;
    toast('任务已创建');
  }
  hideFocusTaskModal();
  await loadFocusData();
  renderFocusTasks();
  renderStats();
}

async function deleteFocusTaskById(id) {
  var t = focusTaskById(id);
  if (!t) return;
  if (!await confirmDialog('删除任务「' + t.name + '」？\n已有的专注记录会保留在统计中。')) return;
  await deleteFocusTask(id);
  if (focusSelectedTaskId === id) focusSelectedTaskId = null;
  if (focusTimer.taskId === id && !focusTimer.running) focusTimer.taskId = null;
  await loadFocusData();
  renderFocusTasks();
  renderStats();
  toast('任务已删除');
}

// ── 计时器 ────────────────────────────────────
function focusElapsed() {
  if (!focusTimer.running || !focusTimer.startAt) {
    return Math.max(0, focusTimer.accumulated);
  }
  var extra;
  var mono = focusNowMono();
  if (mono && focusTimer.segStartMono) {
    // 同一会话内用单调时钟，用户改系统时间也不会让时长跳变
    extra = (mono - focusTimer.segStartMono) / 1000;
  } else {
    // 冷启动恢复只能用墙钟；系统时间被往回拨时兜底为 0，不产生负时长
    extra = (Date.now() - focusTimer.startAt) / 1000;
  }
  if (!isFinite(extra) || extra < 0) extra = 0;
  return Math.max(0, focusTimer.accumulated + extra);
}

function setFocusMode(mode) {
  if (focusTimer.running || focusTimer.accumulated > 0) {
    toast('请先结束当前计时');
    return;
  }
  focusTimer.mode = mode;
  focusTimer.targetSec = mode === 'down' ? focusSettings.pomodoroMin * 60 : 0;
  updateFocusModeUI();
  updateFocusTimerDisplay();
  saveFocusTimerState();
  syncFocusNotification(false);
}

function updateFocusModeUI() {
  var up = document.getElementById('focus-mode-up');
  var down = document.getElementById('focus-mode-down');
  if (!up || !down) return;
  var isUp = focusTimer.mode === 'up';
  up.style.background = isUp ? focusAccentRgba(0.16) : 'transparent';
  up.style.color = isUp ? focusAccent() : 'var(--text-secondary)';
  up.style.borderColor = isUp ? focusAccentRgba(0.45) : 'transparent';
  down.style.background = !isUp ? focusAccentRgba(0.16) : 'transparent';
  down.style.color = !isUp ? focusAccent() : 'var(--text-secondary)';
  down.style.borderColor = !isUp ? focusAccentRgba(0.45) : 'transparent';
  var lbl = document.getElementById('focus-mode-hint');
  if (lbl) lbl.textContent = isUp ? '正计时：记录实际学习时长' : '番茄钟：' + focusSettings.pomodoroMin + ' 分钟后自动记录';

  // 正计时不需要进度圈：隐藏圆环，让计时文字直接居中显示
  var ringSvg = document.getElementById('focus-ring-svg');
  var dial = document.getElementById('focus-dial');
  var dialInner = document.getElementById('focus-dial-inner');
  if (ringSvg) ringSvg.style.display = isUp ? 'none' : '';
  if (dial) {
    if (isUp) {
      dial.style.width = 'auto';
      dial.style.aspectRatio = 'auto';
      dial.style.minHeight = '150px';
    } else {
      dial.style.width = 'min(290px, 78vw)';
      dial.style.aspectRatio = '1';
      dial.style.minHeight = '';
    }
  }
  if (dialInner) {
    if (isUp) {
      dialInner.style.position = 'static';
      dialInner.style.padding = '18px 0';
    } else {
      dialInner.style.position = '';
      dialInner.style.padding = '';
    }
  }
}

async function toggleFocusTimer() {
  if (focusTimer.running) { pauseFocusTimer(); return; }
  await startFocusTimer();
}

// 把番茄钟结束提醒同步到系统通知栏；暂停 / 重置 / 换模式时取消
function syncFocusNotification(allowPrompt) {
  if (typeof JwkzNotify === 'undefined' || !JwkzNotify.available()) return;
  if (focusTimer.running && focusTimer.mode === 'down' && focusTimer.targetSec > 0) {
    var remain = Math.max(0, focusTimer.targetSec - focusElapsed());
    var task = focusTaskById(focusTimer.taskId);
    if (remain > 0) JwkzNotify.scheduleFocusEnd(remain, task ? task.name : '', allowPrompt === true);
  } else {
    JwkzNotify.cancelFocus();
  }
}

async function startFocusTimer() {
  if (!focusSelectedTaskId) { toast('请先选择或新建一个任务'); return; }
  var task = focusTaskById(focusSelectedTaskId);
  if (!task) { toast('任务不存在'); return; }
  if (focusTimer.mode === 'down' && focusTimer.targetSec <= 0) {
    focusTimer.targetSec = focusSettings.pomodoroMin * 60;
  }
  focusTimer.taskId = task.id;
  focusTimer.running = true;
  focusTimer.startAt = Date.now();
  focusTimer.segStartMono = focusNowMono();
  startFocusTicker();
  saveFocusTimerState();
  updateFocusTimerDisplay();
  renderFocusTasks();
  var btn = document.getElementById('focus-start-btn');
  if (btn) btn.textContent = '暂停';
  unlockFocusAudio();
  syncFocusNotification(true);
}

function pauseFocusTimer() {
  if (!focusTimer.running) return;
  var mono = focusNowMono();
  var add = (mono && focusTimer.segStartMono)
    ? (mono - focusTimer.segStartMono) / 1000
    : (Date.now() - focusTimer.startAt) / 1000;
  if (!isFinite(add) || add < 0) add = 0;
  focusTimer.accumulated += add;
  focusTimer.startAt = 0;
  focusTimer.segStartMono = 0;
  focusTimer.running = false;
  stopFocusTicker();
  saveFocusTimerState();
  updateFocusTimerDisplay();
  renderFocusTasks();
  var btn = document.getElementById('focus-start-btn');
  if (btn) btn.textContent = '继续';
  syncFocusNotification(false);
}

async function stopFocusTimer(save) {
  var elapsed = focusElapsed();
  var sec = Math.round(elapsed);
  var t = focusTimer;
  var task = focusTaskById(t.taskId);
  var shouldSave = save && sec >= 5 && task;
  var endAt = Date.now();

  if (shouldSave) {
    if (!await confirmDialog('结束并记录？\n本次 ' + formatFocusDuration(sec) + '，' + task.name)) return;
    await addFocusSession({
      taskId: task.id,
      taskName: task.name,
      startAt: endAt - sec * 1000,
      endAt: endAt,
      durationSec: sec,
      mode: t.mode,
      completed: t.mode === 'down' && sec >= (t.targetSec || 0) - 2
    });
    toast('已记录 ' + formatFocusDuration(sec) + '，' + task.name);
  } else if (save && sec > 0 && sec < 5) {
    toast('时长太短，未记录');
  }

  resetFocusTimer();
  await loadFocusData();
  renderFocusTasks();
  renderStats();
  refreshFocusBadge();
}

function resetFocusTimer() {
  stopFocusTicker();
  focusTimer.running = false;
  focusTimer.startAt = 0;
  focusTimer.segStartMono = 0;
  focusTimer.accumulated = 0;
  focusTimer.targetSec = focusTimer.mode === 'down' ? focusSettings.pomodoroMin * 60 : 0;
  clearFocusTimerState();
  updateFocusTimerDisplay();
  var btn = document.getElementById('focus-start-btn');
  if (btn) btn.textContent = '开始';
  renderFocusTasks();
  syncFocusNotification(false);
}

function startFocusTicker() {
  stopFocusTicker();
  focusTimer.tickId = setInterval(function() {
    updateFocusTimerDisplay();
    if (focusTimer.mode === 'down' && focusTimer.targetSec > 0 && focusTimer.running) {
      if (focusElapsed() >= focusTimer.targetSec) completeFocusTimer();
    }
  }, 250);
}

function stopFocusTicker() {
  if (focusTimer.tickId) {
    clearInterval(focusTimer.tickId);
    focusTimer.tickId = null;
  }
}

async function completeFocusTimer() {
  if (focusTimer.completing) return;
  focusTimer.completing = true;
  var task = focusTaskById(focusTimer.taskId);
  var sec = Math.round(focusTimer.targetSec);
  // 后台被冻结时定时器不会准点触发，回来时往往已经超出目标时长；
  // 把结束时刻倒推到真正到点的那一刻，避免整条记录后移污染时段统计
  var overshoot = Math.max(0, focusElapsed() - focusTimer.targetSec);
  var endAt = Date.now() - Math.round(overshoot * 1000);
  if (task) {
    await addFocusSession({
      taskId: task.id,
      taskName: task.name,
      startAt: endAt - sec * 1000,
      endAt: endAt,
      durationSec: sec,
      mode: 'down',
      completed: true
    });
  }
  notifyFocusDone(task);
  resetFocusTimer();
  focusTimer.completing = false;
  await loadFocusData();
  renderFocusTasks();
  renderStats();
  refreshFocusBadge();
  toast('番茄完成，' + (task ? task.name : '') + '（' + sec / 60 + ' 分钟）');
}

function updateFocusTimerDisplay() {
  var timeEl = document.getElementById('focus-time');
  if (!timeEl) return;
  var elapsed = Math.max(0, Math.floor(focusElapsed()));
  var shown = focusTimer.mode === 'down'
    ? Math.max(0, Math.floor((focusTimer.targetSec || 0) - elapsed))
    : elapsed;
  timeEl.textContent = formatClock(shown);

  var ring = document.getElementById('focus-ring');
  if (ring && focusTimer.mode === 'down') {
    var C = 2 * Math.PI * 104;
    var progress;
    if (focusTimer.targetSec > 0) {
      progress = Math.min(1, elapsed / focusTimer.targetSec);
    } else {
      progress = 0;
    }
    ring.style.strokeDasharray = C;
    ring.style.strokeDashoffset = C * (1 - progress);
  }

  var stateEl = document.getElementById('focus-state-label');
  if (stateEl) {
    var label;
    if (focusTimer.running) label = focusTimer.mode === 'down' ? '专注中，倒计时' : '专注中，正计时';
    else if (focusTimer.accumulated > 0) label = '已暂停';
    else label = '未开始';
    stateEl.textContent = label;
  }

  var taskEl = document.getElementById('focus-task-label');
  if (taskEl) {
    var t = focusTaskById(focusTimer.taskId || focusSelectedTaskId);
    taskEl.textContent = t ? t.name : '未选择任务';
    taskEl.style.color = t ? (t.color || 'var(--text-secondary)') : 'var(--text-tertiary)';
  }

  var btn = document.getElementById('focus-start-btn');
  if (btn) btn.textContent = focusTimer.running ? '暂停' : (focusTimer.accumulated > 0 ? '继续' : '开始');
  var stopBtn = document.getElementById('focus-stop-btn');
  if (stopBtn) {
    var active = focusTimer.running || focusTimer.accumulated > 0;
    stopBtn.disabled = !active;
    stopBtn.style.opacity = active ? '1' : '0.4';
  }
  var ringColor = focusTaskById(focusTimer.taskId || focusSelectedTaskId);
  if (ring && focusTimer.mode === 'down') ring.style.stroke = ringColor ? ringColor.color : focusAccent();
}

// ── 计时状态持久化 ────────────────────────────
function saveFocusTimerState() {
  try {
    if (!focusTimer.running && focusTimer.accumulated <= 0) {
      localStorage.removeItem(FOCUS_TIMER_KEY);
      return;
    }
    localStorage.setItem(FOCUS_TIMER_KEY, JSON.stringify({
      mode: focusTimer.mode,
      running: focusTimer.running,
      startAt: focusTimer.startAt,
      accumulated: focusTimer.accumulated,
      targetSec: focusTimer.targetSec,
      taskId: focusTimer.taskId || focusSelectedTaskId
    }));
  } catch (e) { /* ignore */ }
}

function clearFocusTimerState() {
  try { localStorage.removeItem(FOCUS_TIMER_KEY); } catch (e) {}
}

function restoreFocusTimer() {
  var raw = null;
  try { raw = localStorage.getItem(FOCUS_TIMER_KEY); } catch (e) {}
  if (!raw) {
    if (focusTimer.mode === 'down' && !focusTimer.targetSec) focusTimer.targetSec = focusSettings.pomodoroMin * 60;
    return;
  }
  try {
    var s = JSON.parse(raw);
    if (!s) return;
    focusTimer.mode = s.mode === 'down' ? 'down' : 'up';
    focusTimer.accumulated = Math.max(0, s.accumulated || 0);
    focusTimer.targetSec = s.targetSec || (s.mode === 'down' ? focusSettings.pomodoroMin * 60 : 0);
    if (s.taskId) {
      focusTimer.taskId = s.taskId;
      if (focusTaskById(s.taskId)) focusSelectedTaskId = s.taskId;
    }
    focusTimer.segStartMono = 0;
    if (s.running && s.startAt) {
      focusTimer.running = true;
      focusTimer.startAt = s.startAt;
      var elapsed = focusElapsed();
      if (focusTimer.mode === 'down' && focusTimer.targetSec > 0 && elapsed >= focusTimer.targetSec) {
        // 番茄钟在后台已经到点，按到点时刻结算，endAt 由 completeFocusTimer 倒推
        completeFocusTimer();
      } else if (focusTimer.mode === 'up' && elapsed > 12 * 3600) {
        // 正计时超过 12 小时基本是忘了点结束，交给用户判断
        startFocusTicker();
        syncFocusNotification(false);
        setTimeout(function() { confirmAbandonLongTimer(elapsed); }, 600);
      } else {
        startFocusTicker();
        syncFocusNotification(false);
        setTimeout(function() { toast('已恢复上次计时，已专注 ' + formatFocusDuration(Math.round(focusElapsed()))); }, 600);
      }
    }
  } catch (e) { /* ignore */ }
}

// 上次正计时一直没结束，超过 12 小时时让用户决定这段时长算不算数
async function confirmAbandonLongTimer(elapsedSec) {
  var keep = await confirmDialog(
    '上次计时没有结束，已经过去 ' + formatFocusDuration(Math.round(elapsedSec)) + '。\n这段时长还算数吗？'
  );
  if (keep) return;
  resetFocusTimer();
  toast('已放弃这段计时');
}

function refreshFocusBadge() {
  if (currentWidget !== 'focus') return;
  var badge = document.getElementById('header-badge');
  if (badge) badge.textContent = '今日 ' + Math.round(focusSummary().todaySec / 60) + ' 分钟';
  var sc = document.getElementById('sidebar-footer-text');
  if (sc) sc.textContent = '累计 ' + formatFocusDuration(focusSummary().totalSec);
}

// ── 提醒 ──────────────────────────────────────
var _focusAudioCtx = null;
function unlockFocusAudio() {
  try {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!_focusAudioCtx) _focusAudioCtx = new AC();
    if (_focusAudioCtx.state === 'suspended') _focusAudioCtx.resume();
  } catch (e) { /* ignore */ }
}

function notifyFocusDone(task) {
  try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
  try {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!_focusAudioCtx) _focusAudioCtx = new AC();
    var ctx = _focusAudioCtx;
    var now = ctx.currentTime;
    [880, 1174].forEach(function(freq, i) {
      var o = ctx.createOscillator();
      var g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, now + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.22, now + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.28);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(now + i * 0.18);
      o.stop(now + i * 0.18 + 0.3);
    });
  } catch (e) { /* ignore */ }
}

// ── 统计数据工具 ──────────────────────────────
function dayKey(ts) {
  var d = new Date(ts);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function startOfDay(ts) {
  var d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function focusSummary() {
  var now = new Date();
  var todayStart = startOfDay(now.getTime());
  var mondayOffset = (now.getDay() + 6) % 7;
  var weekStart = todayStart - mondayOffset * 86400000;
  var monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

  var res = { todaySec: 0, weekSec: 0, monthSec: 0, totalSec: 0, todayCount: 0, totalCount: 0 };
  focusSessions.forEach(function(s) {
    var sec = s.durationSec || 0;
    var ts = focusSessionTs(s);
    res.totalSec += sec;
    res.totalCount++;
    if (ts >= todayStart) { res.todaySec += sec; res.todayCount++; }
    if (ts >= weekStart) res.weekSec += sec;
    if (ts >= monthStart) res.monthSec += sec;
  });
  return res;
}

function focusDayMap() {
  var map = {};
  focusSessions.forEach(function(s) {
    var ts = focusSessionTs(s);
    var k = dayKey(ts);
    map[k] = (map[k] || 0) + (s.durationSec || 0);
  });
  return map;
}

function focusStreak() {
  var map = focusDayMap();
  var d = new Date();
  d.setHours(0, 0, 0, 0);
  if (!map[dayKey(d.getTime())]) d.setDate(d.getDate() - 1);
  var streak = 0;
  while (map[dayKey(d.getTime())]) {
    streak++;
    d.setDate(d.getDate() - 1);
    if (streak > 3650) break;
  }
  return streak;
}

function formatClock(sec) {
  sec = Math.max(0, Math.floor(sec));
  var h = Math.floor(sec / 3600);
  var m = Math.floor((sec % 3600) / 60);
  var s = sec % 60;
  if (h > 0) return pad2(h) + ':' + pad2(m) + ':' + pad2(s);
  return pad2(m) + ':' + pad2(s);
}

function formatFocusDuration(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return sec + ' 秒';
  var m = Math.floor(sec / 60);
  if (m < 60) return m + ' 分钟';
  var h = Math.floor(m / 60);
  var rm = m % 60;
  return h + ' 小时' + (rm ? ' ' + rm + ' 分' : '');
}

// ── 统计页渲染 ────────────────────────────────
function setFocusStatsRange(range) {
  focusStatsRange = range;
  if (range === 'custom') {
    if (!focusStatsCustomStart || !focusStatsCustomEnd) {
      var now = Date.now();
      focusStatsCustomStart = dayKey(now - 6 * 86400000);
      focusStatsCustomEnd = dayKey(now);
    }
    syncFocusCustomInputs();
  }
  renderStats();
}

function syncFocusCustomInputs() {
  var s = document.getElementById('focus-range-start');
  var e = document.getElementById('focus-range-end');
  var today = dayKey(Date.now());
  if (s) { s.value = focusStatsCustomStart; s.max = today; }
  if (e) { e.value = focusStatsCustomEnd; e.max = today; }
}

function setFocusCustomRange() {
  var s = document.getElementById('focus-range-start');
  var e = document.getElementById('focus-range-end');
  if (!s || !e || !s.value || !e.value) return;
  var start = s.value;
  var end = e.value;
  if (start > end) {
    var tmp = start;
    start = end;
    end = tmp;
    s.value = start;
    e.value = end;
  }
  focusStatsCustomStart = start;
  focusStatsCustomEnd = end;
  focusStatsRange = 'custom';
  renderStats();
}

// ── 数据分析增强：目标 / 效率 / 周同比 / 时段 / 任务 ──
var focusGoals = { dailyMin: 0, weeklyMin: 0 };
var focusTaskInsightExpanded = false;

function loadFocusGoals() {
  try {
    var g = JSON.parse(localStorage.getItem('focus-goals') || '{}');
    focusGoals.dailyMin = Math.max(0, Number(g.dailyMin) || 0);
    focusGoals.weeklyMin = Math.max(0, Number(g.weeklyMin) || 0);
  } catch (e) {
    focusGoals = { dailyMin: 0, weeklyMin: 0 };
  }
}

function focusDayKey(ts) {
  var d = new Date(ts);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function focusDayKeyTs(key) {
  var p = key.split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])).getTime();
}

function focusMetricHtml(label, value, sub) {
  return '<div><p class="focus-metric-label">' + label + '</p>'
    + '<p class="focus-metric-value">' + value + '</p>'
    + (sub ? '<p class="text-[11px] mt-0.5 truncate" style="color: var(--text-tertiary);">' + esc(sub) + '</p>' : '')
    + '</div>';
}

function renderFocusGoalCard() {
  var box = document.getElementById('focus-goal-card');
  if (!box) return;
  var s = focusSummary();
  var dailyMin = focusGoals.dailyMin;
  var weeklyMin = focusGoals.weeklyMin;
  var todayMin = Math.round(s.todaySec / 60);
  var weekMin = Math.round(s.weekSec / 60);
  var hasGoal = dailyMin > 0;
  var pct = hasGoal ? Math.min(100, Math.round(todayMin / dailyMin * 100)) : 0;
  var deg = Math.round(pct * 3.6);
  var ring = hasGoal
    ? 'conic-gradient(var(--focus-accent) 0deg ' + deg + 'deg, rgba(128,128,128,0.16) ' + deg + 'deg 360deg)'
    : 'conic-gradient(rgba(128,128,128,0.16) 0deg 360deg)';

  box.innerHTML = '<div class="focus-panel flex items-center gap-4">'
    + '<div class="focus-goal-ring" style="background:' + ring + '"><span>' + (hasGoal ? pct + '%' : '—') + '</span></div>'
    + '<div class="flex-1 min-w-0">'
      + '<p class="text-sm font-bold" style="color: var(--text-primary);">专注目标</p>'
      + (hasGoal
        ? '<p class="text-xs mt-1" style="color: var(--text-secondary);">今日 ' + todayMin + ' / ' + dailyMin + ' 分钟</p>'
        : '<p class="text-xs mt-1" style="color: var(--text-secondary);">还没有设定每日目标</p>')
      + (weeklyMin > 0
        ? '<p class="text-xs mt-0.5" style="color: var(--text-tertiary);">本周 ' + weekMin + ' / ' + weeklyMin + ' 分钟</p>'
        : '')
      + '<button onclick="openFocusGoalModal()" class="text-[11px] font-semibold mt-2" style="color: var(--focus-accent);">'
        + (hasGoal || weeklyMin > 0 ? '调整目标' : '设定目标') + '</button>'
    + '</div></div>';
}

function renderFocusEfficiencyCard() {
  var box = document.getElementById('focus-efficiency-card');
  if (!box) return;
  var total = 0;
  var upSec = 0;
  var downSec = 0;
  var manualSec = 0;
  var longest = null;
  var downCount = 0;
  var downDone = 0;
  focusSessions.forEach(function (s) {
    var sec = s.durationSec || 0;
    total += sec;
    if (!longest || sec > (longest.durationSec || 0)) longest = s;
    if (s.mode === 'manual') manualSec += sec;
    else if (s.mode === 'down') { downSec += sec; downCount++; if (s.completed) downDone++; }
    else upSec += sec;
  });
  var count = focusSessions.length;
  var avg = count ? Math.round(total / count) : 0;
  var tomatoRate = downCount ? Math.round(downDone / downCount * 100) : 0;
  var pct = function (v) { return total > 0 ? Math.round(v / total * 100) : 0; };

  box.innerHTML = '<div class="focus-panel">'
    + '<h3 class="text-sm font-bold mb-2" style="color: var(--text-primary);">效率指标</h3>'
    + '<div class="grid grid-cols-2 gap-3">'
      + focusMetricHtml('专注次数', count + ' 次')
      + focusMetricHtml('平均单次', count ? formatFocusDuration(avg) : '—')
      + focusMetricHtml('最长单次', longest ? formatFocusDuration(longest.durationSec || 0) : '—', longest ? (longest.taskName || '未命名任务') : '')
      + focusMetricHtml('番茄完成率', downCount ? tomatoRate + '%' : '—')
    + '</div>'
    + '<div class="focus-stack mt-3">'
      + '<i style="width:' + pct(upSec) + '%;background:#f0522d"></i>'
      + '<i style="width:' + pct(downSec) + '%;background:#f59e0b"></i>'
      + '<i style="width:' + pct(manualSec) + '%;background:#94a3b8"></i>'
    + '</div>'
    + '<div class="flex items-center gap-3 mt-2 text-[11px]" style="color: var(--text-tertiary);">'
      + '<span>正计时 ' + formatFocusDuration(upSec) + '</span>'
      + '<span>番茄 ' + formatFocusDuration(downSec) + '</span>'
      + '<span>补录 ' + formatFocusDuration(manualSec) + '</span>'
    + '</div>'
  + '</div>';
}

function focusPercentText(cur, prev) {
  if (prev <= 0) return '上周无记录';
  var diff = Math.round((cur - prev) / prev * 100);
  return (diff >= 0 ? '+' : '') + diff + '%';
}

function focusStreakInfo() {
  var days = {};
  focusSessions.forEach(function (s) {
    var ts = focusSessionTs(s);
    if (ts) days[focusDayKey(ts)] = true;
  });
  var keys = Object.keys(days).sort();
  var longest = 0;
  var run = 0;
  var prevTs = null;
  keys.forEach(function (k) {
    var t = focusDayKeyTs(k);
    run = (prevTs !== null && t - prevTs === 86400000) ? run + 1 : 1;
    if (run > longest) longest = run;
    prevTs = t;
  });
  var current = 0;
  var cursor = focusDayKeyTs(focusDayKey(Date.now()));
  if (!days[focusDayKey(cursor)]) cursor -= 86400000;
  while (days[focusDayKey(cursor)]) {
    current++;
    cursor -= 86400000;
  }
  return { current: current, longest: longest };
}

function renderFocusWeekCard() {
  var box = document.getElementById('focus-week-card');
  if (!box) return;
  var now = Date.now();
  var today0 = startOfDay(now);
  var mondayOffset = (new Date().getDay() + 6) % 7;
  var weekStart = today0 - mondayOffset * 86400000;
  var elapsed = now - weekStart;
  var lastStart = weekStart - 7 * 86400000;
  var lastEnd = lastStart + elapsed;

  var cur = { sec: 0, count: 0 };
  var prev = { sec: 0, count: 0 };
  focusSessions.forEach(function (s) {
    var ts = focusSessionTs(s);
    if (!ts) return;
    var sec = s.durationSec || 0;
    if (ts >= weekStart && ts <= now) { cur.sec += sec; cur.count++; }
    else if (ts >= lastStart && ts < lastEnd) { prev.sec += sec; prev.count++; }
  });

  var streak = focusStreakInfo();
  var secText = prev.sec > 0 ? focusPercentText(cur.sec, prev.sec) : '上周无记录';
  var cntText = prev.count > 0 ? focusPercentText(cur.count, prev.count) : '上周无记录';

  box.innerHTML = '<div class="focus-panel">'
    + '<h3 class="text-sm font-bold mb-2" style="color: var(--text-primary);">本周对比</h3>'
    + '<div class="grid grid-cols-2 gap-3">'
      + focusMetricHtml('时长', secText, '本周 ' + formatFocusDuration(cur.sec))
      + focusMetricHtml('次数', cntText, '本周 ' + cur.count + ' 次')
    + '</div>'
    + '<div class="flex items-center justify-between mt-3 text-xs" style="color: var(--text-secondary);">'
      + '<span>连续专注 <b style="color: var(--focus-accent);">' + streak.current + '</b> 天</span>'
      + '<span>最长 <b style="color: var(--text-primary);">' + streak.longest + '</b> 天</span>'
    + '</div>'
  + '</div>';
}

function renderFocusHourInsight() {
  var box = document.getElementById('focus-hour-insight');
  if (!box) return;
  var hours = new Array(24);
  for (var i = 0; i < 24; i++) hours[i] = 0;
  var weekday = { sec: 0, count: 0, days: {} };
  var weekend = { sec: 0, count: 0, days: {} };

  focusSessions.forEach(function (s) {
    var ts = focusSessionTs(s);
    if (!ts) return;
    var d = new Date(ts);
    var sec = s.durationSec || 0;
    hours[d.getHours()] += sec;
    var bucket = (d.getDay() === 0 || d.getDay() === 6) ? weekend : weekday;
    bucket.sec += sec;
    bucket.count++;
    bucket.days[focusDayKey(ts)] = true;
  });

  var peak = 0;
  for (var h = 1; h < 24; h++) if (hours[h] > hours[peak]) peak = h;
  var max = Math.max.apply(null, hours.concat([1]));
  var peakText = hours[peak] > 0
    ? String(peak).padStart(2, '0') + ':00–' + String((peak + 1) % 24).padStart(2, '0') + ':00，累计 ' + Math.round(hours[peak] / 60) + ' 分钟'
    : '暂无足够记录';

  var bars = hours.map(function (sec, idx) {
    var hgt = Math.max(2, Math.round(sec / max * 56));
    var color = idx === peak && sec > 0 ? 'var(--focus-accent)' : 'rgba(240,82,45,0.32)';
    return '<div title="' + idx + ':00 ' + Math.round(sec / 60) + ' 分钟" style="flex:1;display:flex;align-items:flex-end;height:60px;">'
      + '<div style="width:100%;height:' + hgt + 'px;background:' + color + ';border-radius:3px 3px 0 0;"></div></div>';
  }).join('');

  var avgText = function (b) {
    var n = Object.keys(b.days).length;
    return n ? formatFocusDuration(Math.round(b.sec / n)) : '—';
  };

  box.innerHTML = '<div class="focus-panel">'
    + '<div class="flex items-center justify-between gap-2 mb-1">'
      + '<h3 class="text-sm font-bold" style="color: var(--text-primary);">时段洞察</h3>'
      + '<span class="text-[11px]" style="color: var(--text-tertiary);">累计</span>'
    + '</div>'
    + '<p class="text-xs mb-2" style="color: var(--text-secondary);">峰值 ' + peakText + '</p>'
    + '<div class="flex items-end gap-0.5 mb-3">' + bars + '</div>'
    + '<div class="grid grid-cols-2 gap-3">'
      + focusMetricHtml('工作日', formatFocusDuration(weekday.sec), weekday.count + ' 次 · 日均 ' + avgText(weekday))
      + focusMetricHtml('周末', formatFocusDuration(weekend.sec), weekend.count + ' 次 · 日均 ' + avgText(weekend))
    + '</div>'
  + '</div>';
}

function focusToggleTaskInsight() {
  focusTaskInsightExpanded = !focusTaskInsightExpanded;
  renderFocusTaskInsight();
}

function renderFocusTaskInsight() {
  var box = document.getElementById('focus-task-insight');
  if (!box) return;
  var map = {};
  focusSessions.forEach(function (s) {
    var key = s.taskId ? ('id:' + s.taskId) : ('name:' + (s.taskName || '未命名任务'));
    var item = map[key];
    if (!item) {
      item = map[key] = { name: s.taskName || '未命名任务', taskId: s.taskId || null, sec: 0, count: 0, last: 0 };
    }
    item.sec += s.durationSec || 0;
    item.count++;
    item.last = Math.max(item.last, focusSessionTs(s));
  });
  var rows = Object.keys(map).map(function (k) { return map[k]; })
    .sort(function (a, b) { return b.sec - a.sec; });
  if (!rows.length) {
    box.innerHTML = '<div class="focus-panel"><h3 class="text-sm font-bold mb-2" style="color: var(--text-primary);">任务洞察</h3>'
      + '<p class="text-xs" style="color: var(--text-tertiary);">还没有专注记录</p></div>';
    return;
  }
  var maxSec = Math.max(1, rows[0].sec);
  var shown = focusTaskInsightExpanded ? rows : rows.slice(0, 5);
  var html = shown.map(function (r) {
    var task = (r.taskId && typeof focusTaskById === 'function') ? focusTaskById(r.taskId) : null;
    var color = (task && task.color) || '#94a3b8';
    var avg = Math.round(r.sec / r.count);
    var lastText = r.last ? (new Date(r.last).getMonth() + 1) + '-' + new Date(r.last).getDate() : '—';
    return '<div class="mb-3 last:mb-0">'
      + '<div class="flex items-center gap-2 mb-1">'
        + '<span style="width:8px;height:8px;border-radius:50%;background:' + color + ';flex-shrink:0;"></span>'
        + '<span class="flex-1 min-w-0 truncate text-xs" style="color: var(--text-primary);">' + esc(r.name) + '</span>'
        + '<span class="text-xs font-semibold shrink-0" style="color: var(--text-secondary);">' + formatFocusDuration(r.sec) + '</span>'
      + '</div>'
      + '<p class="text-[11px] mb-1" style="color: var(--text-tertiary);margin-left:16px;">'
        + r.count + ' 次 · 平均 ' + formatFocusDuration(avg) + ' · 最近 ' + lastText
      + '</p>'
      + '<div class="shua-bar" style="margin-left:16px;"><div class="shua-bar-fill" style="width:' + Math.round(r.sec / maxSec * 100) + '%;background:' + color + ';"></div></div>'
    + '</div>';
  }).join('');

  box.innerHTML = '<div class="focus-panel">'
    + '<div class="flex items-center justify-between gap-2 mb-3">'
      + '<h3 class="text-sm font-bold" style="color: var(--text-primary);">任务洞察</h3>'
      + (rows.length > 5
        ? '<button onclick="focusToggleTaskInsight()" class="text-[11px] font-semibold" style="color: var(--focus-accent);">'
          + (focusTaskInsightExpanded ? '收起' : '展开全部（' + rows.length + '）') + '</button>'
        : '')
    + '</div>'
    + html
  + '</div>';
}

function renderFocusGoalModalValues() {
  loadFocusGoals();
  var d = document.getElementById('focus-goal-daily');
  var w = document.getElementById('focus-goal-weekly');
  if (d) d.value = focusGoals.dailyMin || '';
  if (w) w.value = focusGoals.weeklyMin || '';
}

function openFocusGoalModal() {
  renderFocusGoalModalValues();
  var modal = document.getElementById('focus-goal-modal');
  if (modal) modal.classList.remove('hidden');
}

function hideFocusGoalModal() {
  var modal = document.getElementById('focus-goal-modal');
  if (modal) modal.classList.add('hidden');
}

function setFocusGoalQuick(kind, minutes) {
  var input = document.getElementById(kind === 'daily' ? 'focus-goal-daily' : 'focus-goal-weekly');
  if (input) input.value = minutes;
}

function saveFocusGoals() {
  var d = Math.max(0, Number(document.getElementById('focus-goal-daily').value) || 0);
  var w = Math.max(0, Number(document.getElementById('focus-goal-weekly').value) || 0);
  try {
    localStorage.setItem('focus-goals', JSON.stringify({ dailyMin: d, weeklyMin: w }));
  } catch (e) { /* ignore */ }
  focusGoals = { dailyMin: d, weeklyMin: w };
  hideFocusGoalModal();
  renderFocusGoalCard();
  toast('目标已保存');
}

function renderFocusInsights() {
  if (!focusDataReady) return;
  loadFocusGoals();
  renderFocusGoalCard();
  renderFocusEfficiencyCard();
  renderFocusWeekCard();
  renderFocusHourInsight();
  renderFocusTaskInsight();
}

function renderStats() {
  if (!focusDataReady) return;
  if (!document.getElementById('page-stats')) return;
  focusMonthParts();
  syncFocusMonthInputs();
  updateStatsRangeUI();
  renderStatsOverview();
  drawDonutAndRank();
  drawTodayHourChart();
  drawHourChart();
  drawHeatmap();
  drawMonthlyChart();
  renderFocusInsights();
}

function updateStatsRangeUI() {
  var btns = document.querySelectorAll('.focus-range-btn');
  for (var i = 0; i < btns.length; i++) {
    var active = btns[i].getAttribute('data-range') === String(focusStatsRange);
    btns[i].style.background = active ? 'var(--focus-accent-soft)' : 'transparent';
    btns[i].style.color = active ? 'var(--focus-accent)' : 'var(--text-secondary)';
    btns[i].style.borderColor = active ? 'var(--focus-accent-line)' : 'transparent';
  }
  var box = document.getElementById('focus-custom-range');
  if (box) {
    var show = String(focusStatsRange) === 'custom';
    box.classList.toggle('hidden', !show);
    box.classList.toggle('flex', show);
  }
}

function renderStatsOverview() {
  var el = document.getElementById('stats-overview');
  if (!el) return;
  var s = focusSummary();
  var cards = [
    { label: '今日', sec: s.todaySec, sub: s.todayCount + ' 次专注' },
    { label: '本周', sec: s.weekSec, sub: '周一起算' },
    { label: '本月', sec: s.monthSec, sub: new Date().getMonth() + 1 + ' 月' },
    { label: '累计', sec: s.totalSec, sub: s.totalCount + ' 次记录' }
  ];
  el.innerHTML = cards.map(function(c) {
    return '<div class="rounded-[20px] p-3.5" style="background: var(--card-bg); border: var(--card-border); backdrop-filter: var(--card-backdrop); -webkit-backdrop-filter: var(--card-backdrop);">'
      + '<p class="text-xs mb-1" style="color: var(--text-tertiary);">' + c.label + '</p>'
      + '<p class="text-lg font-bold leading-tight" style="color: var(--text-primary);">' + formatFocusDuration(c.sec) + '</p>'
      + '<p class="text-xs mt-0.5" style="color: var(--text-tertiary);">' + c.sub + '</p>'
    + '</div>';
  }).join('');
}

// ── Canvas 工具 ───────────────────────────────
function focusCssVar(name, fallback) {
  try {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name);
    return (v && v.trim()) || fallback;
  } catch (e) { return fallback; }
}

function focusCanvas(id, height) {
  var c = document.getElementById(id);
  if (!c) return null;
  var parent = c.parentElement;
  c.style.width = '100%';
  c.style.height = height + 'px';
  var w = Math.floor(c.getBoundingClientRect().width || (parent ? parent.clientWidth : 320) || 320);
  if (w < 120) w = 320;
  var dpr = window.devicePixelRatio || 1;
  c.width = Math.round(w * dpr);
  c.height = Math.round(height * dpr);
  var ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, height);
  return { ctx: ctx, w: w, h: height, canvas: c };
}

function roundRectPath(ctx, x, y, w, h, r) {
  if (w < 0) w = 0;
  if (h < 0) h = 0;
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// ── 24 小时柱状图（时段分布与每日专注时长共用） ──
function drawHourBars(canvasId, height, hours, emptyText) {
  var cv = focusCanvas(canvasId, height);
  if (!cv) return;
  var ctx = cv.ctx, W = cv.w, H = cv.h;
  var maxV = Math.max.apply(null, hours.concat([1]));
  var top = Math.max(30, Math.ceil(maxV / 15) * 15);
  var pad = { l: 30, r: 8, t: 12, b: 22 };
  var pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  var text = focusCssVar('--text-tertiary', '#8e8e93');

  ctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
  for (var g = 0; g <= 2; g++) {
    var gy = pad.t + ph - ph * g / 2;
    ctx.strokeStyle = 'rgba(128,128,128,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.l, gy + 0.5);
    ctx.lineTo(W - pad.r, gy + 0.5);
    ctx.stroke();
    ctx.fillStyle = text;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.round(top * g / 2)), pad.l - 5, gy);
  }

  if (!hours.some(function(v) { return v > 0; })) {
    ctx.fillStyle = text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emptyText || '暂无数据', pad.l + pw / 2, pad.t + ph / 2);
    return;
  }

  var slot = pw / 24;
  var bw = Math.max(2, slot * 0.62);
  var peak = Math.max.apply(null, hours);
  for (var k = 0; k < 24; k++) {
    var v = hours[k];
    var x = pad.l + slot * k + (slot - bw) / 2;
    if (v > 0) {
      var bh = Math.max(2, ph * v / top);
      var y2 = pad.t + ph - bh;
      ctx.fillStyle = v === peak ? focusAccent() : focusAccentRgba(0.55);
      roundRectPath(ctx, x, y2, bw, bh, Math.min(3, bw / 2));
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(128,128,128,0.12)';
      roundRectPath(ctx, x, pad.t + ph - 2, bw, 2, 1);
      ctx.fill();
    }
  }

  ctx.fillStyle = text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (var hh = 0; hh < 24; hh += 4) {
    ctx.fillText(hh + '时', pad.l + slot * hh + slot / 2, pad.t + ph + 6);
  }
}

// ── 每日专注时长：今天各个时刻学了多久 ──────────
function drawTodayHourChart() {
  var start = startOfDay(Date.now());
  var end = start + 86400000;
  var raw = new Array(24).fill(0);
  var totalSec = 0;

  focusSessions.forEach(function(s) {
    var ts = focusSessionTs(s);
    if (ts < start || ts >= end) return;
    var sec = s.durationSec || 0;
    totalSec += sec;
    raw[new Date(s.startAt || ts).getHours()] += sec;
  });

  var totalEl = document.getElementById('focus-today-total');
  if (totalEl) totalEl.textContent = '今天 ' + formatFocusDuration(totalSec);

  drawHourBars('chart-today-hours', 190, raw.map(function(sec) {
    return Math.round(sec / 60);
  }), '今天还没有专注记录');
}

// ── 时段分布图 ────────────────────────────────
function drawHourChart() {
  var hours = new Array(24).fill(0);
  var bounds = focusMonthBounds();
  focusSessions.forEach(function(s) {
    var ts = focusSessionTs(s);
    if (ts < bounds.start || ts >= bounds.end) return;
    var hour = new Date(s.startAt || ts).getHours();
    hours[hour] += Math.round((s.durationSec || 0) / 60);
  });
  drawHourBars('chart-hours', 170, hours, '暂无数据');
}

// ── 月份选择 ──────────────────────────────────
function focusMonthParts() {
  if (!focusStatsMonth) {
    var now = new Date();
    focusStatsMonth = now.getFullYear() + '-' + pad2(now.getMonth() + 1);
  }
  var p = focusStatsMonth.split('-');
  return { year: parseInt(p[0], 10), month: parseInt(p[1], 10) - 1 };
}

// 当前查看月份的时间范围 [start, end)
function focusMonthBounds() {
  var mp = focusMonthParts();
  return {
    start: new Date(mp.year, mp.month, 1).getTime(),
    end: new Date(mp.year, mp.month + 1, 1).getTime()
  };
}

// 顶部「今天 / 7 天 / 本月 / 全部 / 自定义」按钮对应的记录范围 [start, end)
function focusStatsRangeBounds() {
  var end = startOfDay(Date.now()) + 86400000;
  if (focusStatsRange === 'all') return { start: 0, end: Infinity };
  if (focusStatsRange === 'month') {
    var n = new Date();
    return { start: new Date(n.getFullYear(), n.getMonth(), 1).getTime(), end: end };
  }
  if (focusStatsRange === 'custom') {
    if (focusStatsCustomStart && focusStatsCustomEnd) {
      var cs = focusDateKeyTs(focusStatsCustomStart);
      var ce = focusDateKeyTs(focusStatsCustomEnd);
      return { start: cs, end: ce + 86400000 };
    }
    return { start: end - 7 * 86400000, end: end };
  }
  var days = parseInt(focusStatsRange, 10) || 7;
  return { start: end - days * 86400000, end: end };
}

// YYYY-MM-DD 按本地时区解析成当天 0 点
function focusDateKeyTs(key) {
  var p = String(key || '').split('-');
  if (p.length !== 3) return 0;
  return new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)).getTime();
}

function syncFocusMonthInputs() {
  var input = document.getElementById('focus-stats-month');
  if (input && input.value !== focusStatsMonth) input.value = focusStatsMonth;
}

function setFocusStatsMonth(value) {
  if (!/^\d{4}-\d{2}$/.test(value || '')) return;
  focusStatsMonth = value;
  syncFocusMonthInputs();
  drawHourChart();
  drawHeatmap();
  drawMonthlyChart();
}

function changeFocusStatsMonth(delta) {
  var mp = focusMonthParts();
  var d = new Date(mp.year, mp.month + delta, 1);
  setFocusStatsMonth(d.getFullYear() + '-' + pad2(d.getMonth() + 1));
}

// ── 打卡热力图（按月份显示，时长越长颜色越深） ──
function focusHeatLevel(mins) {
  if (mins <= 0) return { bg: 'rgba(128,128,128,0.08)', strong: false };
  if (mins < 30) return { bg: focusAccentRgba(0.18), strong: false };
  if (mins < 60) return { bg: focusAccentRgba(0.34), strong: false };
  if (mins < 90) return { bg: focusAccentRgba(0.50), strong: false };
  if (mins < 120) return { bg: focusAccentRgba(0.66), strong: true };
  if (mins < 180) return { bg: focusAccentRgba(0.82), strong: true };
  return { bg: focusAccentRgba(0.96), strong: true };
}

function drawHeatmap() {
  var probe = focusCanvas('chart-heatmap', 250);
  if (!probe) return;
  syncFocusMonthInputs();

  var mp = focusMonthParts();
  var dayCount = new Date(mp.year, mp.month + 1, 0).getDate();
  var firstDow = (new Date(mp.year, mp.month, 1).getDay() + 6) % 7;
  var rows = Math.ceil((firstDow + dayCount) / 7);
  var gap = 4, top = 20, bottom = 4;
  var cell = Math.floor((probe.w - gap * 6) / 7);
  cell = Math.max(18, Math.min(38, cell));
  var height = top + rows * (cell + gap) + bottom;

  var cv = height === 250 ? probe : focusCanvas('chart-heatmap', height);
  if (!cv) return;
  var ctx = cv.ctx, W = cv.w;
  var gridW = 7 * cell + 6 * gap;
  var ox = Math.max(0, (W - gridW) / 2);
  var oy = 18;
  var text = focusCssVar('--text-tertiary', '#8e8e93');
  var primary = focusCssVar('--text-primary', '#1d1d1f');
  var map = focusDayMap();
  var now = new Date();
  var todayKeyStr = dayKey(now.getTime());

  ctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = text;
  var wd = ['一', '二', '三', '四', '五', '六', '日'];
  for (var w = 0; w < 7; w++) {
    ctx.fillText(wd[w], ox + w * (cell + gap) + cell / 2, 8);
  }

  for (var d = 1; d <= dayCount; d++) {
    var k = mp.year + '-' + pad2(mp.month + 1) + '-' + pad2(d);
    var mins = Math.round((map[k] || 0) / 60);
    var idx = firstDow + d - 1;
    var x = ox + (idx % 7) * (cell + gap);
    var y = oy + Math.floor(idx / 7) * (cell + gap);
    var lvl = focusHeatLevel(mins);
    ctx.fillStyle = lvl.bg;
    roundRectPath(ctx, x, y, cell, cell, 4);
    ctx.fill();

    ctx.font = (cell >= 30 ? '11px' : '9px') + ' -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = lvl.strong ? '#ffffff' : (mins > 0 ? primary : text);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(d), x + cell / 2, y + cell / 2 + 0.5);

    if (k === todayKeyStr) {
      ctx.strokeStyle = lvl.strong ? 'rgba(255,255,255,0.95)' : focusAccentRgba(0.95);
      ctx.lineWidth = 1.5;
      roundRectPath(ctx, x - 1, y - 1, cell + 2, cell + 2, 5);
      ctx.stroke();
    }
  }
}

// ── 月度专注曲线（可左右滑动） ─────────────────
function focusCanvasSized(id, height, width) {
  var c = document.getElementById(id);
  if (!c) return null;
  c.style.width = width + 'px';
  c.style.height = height + 'px';
  var dpr = window.devicePixelRatio || 1;
  c.width = Math.round(width * dpr);
  c.height = Math.round(height * dpr);
  var ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx: ctx, w: width, h: height, canvas: c };
}

function focusBuildCurve(ctx, pts, topY, bottomY) {
  for (var i = 0; i < pts.length - 1; i++) {
    var p0 = pts[i - 1] || pts[i];
    var p1 = pts[i];
    var p2 = pts[i + 1];
    var p3 = pts[i + 2] || p2;
    var c1x = p1.x + (p2.x - p0.x) / 6;
    var c1y = p1.y + (p2.y - p0.y) / 6;
    var c2x = p2.x - (p3.x - p1.x) / 6;
    var c2y = p2.y - (p3.y - p1.y) / 6;
    c1y = Math.max(topY, Math.min(bottomY, c1y));
    c2y = Math.max(topY, Math.min(bottomY, c2y));
    ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2.x, p2.y);
  }
}

function drawMonthlyChart() {
  var wrap = document.getElementById('chart-monthly-wrap');
  if (!wrap) return;
  syncFocusMonthInputs();

  var mp = focusMonthParts();
  var n = new Date(mp.year, mp.month + 1, 0).getDate();
  var pad = { l: 2, r: 12, t: 12, b: 24 };
  var slot = 42;
  var width = Math.max(wrap.clientWidth || 320, pad.l + n * slot + pad.r);
  var cv = focusCanvasSized('chart-monthly', 200, width);
  if (!cv) return;
  var ctx = cv.ctx, W = cv.w, H = cv.h;
  var map = focusDayMap();
  var vals = [];
  for (var i = 0; i < n; i++) {
    var k = mp.year + '-' + pad2(mp.month + 1) + '-' + pad2(i + 1);
    vals.push(Math.round((map[k] || 0) / 60));
  }
  var total = vals.reduce(function(a, v) { return a + v; }, 0);
  var activeDays = vals.filter(function(v) { return v > 0; }).length;
  var totalEl = document.getElementById('focus-monthly-total');
  if (totalEl) totalEl.textContent = '共 ' + total + ' 分钟，' + activeDays + ' 天有记录';

  var maxV = Math.max.apply(null, vals.concat([1]));
  var top = Math.max(30, Math.ceil(maxV / 15) * 15);
  var pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  var bottom = pad.t + ph;
  var text = focusCssVar('--text-tertiary', '#8e8e93');

  // 固定在左侧的纵轴刻度（不随横向滚动移动）
  var ycv = focusCanvasSized('chart-monthly-y', 200, 34);
  if (ycv) {
    var yctx = ycv.ctx;
    yctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
    yctx.fillStyle = text;
    yctx.textAlign = 'right';
    yctx.textBaseline = 'middle';
    for (var yg = 0; yg <= 3; yg++) {
      yctx.fillText(String(Math.round(top * yg / 3)), 30, pad.t + ph - ph * yg / 3);
    }
  }

  ctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
  for (var g = 0; g <= 3; g++) {
    var gy = pad.t + ph - ph * g / 3;
    ctx.strokeStyle = 'rgba(128,128,128,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.l, gy + 0.5);
    ctx.lineTo(W - pad.r, gy + 0.5);
    ctx.stroke();
  }

  var xAt = function(i) { return pad.l + i * slot + slot / 2; };
  var yAt = function(v) { return pad.t + ph - ph * Math.min(1, v / top); };
  var pts = vals.map(function(v, i) { return { x: xAt(i), y: yAt(v) }; });

  if (total === 0) {
    ctx.fillStyle = text;
    ctx.font = '11px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('这个月还没有专注记录', pad.l + pw / 2, pad.t + ph / 2);
  } else {
    var fill = ctx.createLinearGradient(0, pad.t, 0, bottom);
    fill.addColorStop(0, focusAccentRgba(0.30));
    fill.addColorStop(1, focusAccentRgba(0.02));
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, bottom);
    ctx.lineTo(pts[0].x, pts[0].y);
    focusBuildCurve(ctx, pts, pad.t, bottom);
    ctx.lineTo(pts[pts.length - 1].x, bottom);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = focusAccent();
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    focusBuildCurve(ctx, pts, pad.t, bottom);
    ctx.stroke();

    vals.forEach(function(v, i) {
      if (v <= 0) return;
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = focusAccent();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1;
      ctx.stroke();
    });
  }

  var now = new Date();
  var todayStr = dayKey(now.getTime());
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (var d = 0; d < n; d++) {
    var dayK = mp.year + '-' + pad2(mp.month + 1) + '-' + pad2(d + 1);
    var isToday = dayK === todayStr;
    ctx.fillStyle = isToday ? focusAccent() : text;
    ctx.font = (isToday ? 'bold ' : '') + '9px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(String(d + 1), xAt(d), bottom + 6);
    if (isToday) {
      ctx.strokeStyle = focusAccentRgba(0.35);
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xAt(d), pad.t);
      ctx.lineTo(xAt(d), bottom);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // 当前月份自动滚动到今天附近
  var statsVisible = document.getElementById('page-stats') && document.getElementById('page-stats').classList.contains('active');
  if (statsVisible && focusMonthlyScrolledMonth !== focusStatsMonth) {
    focusMonthlyScrolledMonth = focusStatsMonth;
    if (mp.year === now.getFullYear() && mp.month === now.getMonth()) {
      wrap.scrollLeft = Math.max(0, xAt(now.getDate() - 1) - Math.min(wrap.clientWidth * 0.75, 240));
    } else {
      wrap.scrollLeft = 0;
    }
  }
}

// ── 时长分布 + 排行 ───────────────────────────
function focusTaskGroups() {
  var groups = {};
  var bounds = focusStatsRangeBounds();
  focusSessions.forEach(function(s) {
    var ts = focusSessionTs(s);
    if (ts < bounds.start || ts >= bounds.end) return;
    var name = s.taskName || '未命名';
    if (!groups[name]) groups[name] = { name: name, sec: 0, taskId: s.taskId };
    groups[name].sec += (s.durationSec || 0);
  });
  var arr = Object.keys(groups).map(function(k) { return groups[k]; });
  arr.sort(function(a, b) { return b.sec - a.sec; });
  return arr;
}

function focusGroupColor(g, index) {
  var t = focusTaskById(g.taskId);
  if (t && t.color) return t.color;
  for (var i = 0; i < focusTasks.length; i++) {
    if (focusTasks[i].name === g.name) return focusTasks[i].color;
  }
  return FOCUS_TASK_COLORS[index % FOCUS_TASK_COLORS.length];
}

function drawDonutAndRank() {
  var rankEl = document.getElementById('stats-task-rank');
  var cv = focusCanvas('chart-donut', 190);
  if (!cv) return;
  var ctx = cv.ctx, W = cv.w, H = cv.h;
  var groups = focusTaskGroups();
  var totalSec = groups.reduce(function(a, g) { return a + g.sec; }, 0);
  var cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 14, r = R * 0.62;
  var text = focusCssVar('--text-tertiary', '#8e8e93');

  if (!groups.length || totalSec <= 0) {
    ctx.strokeStyle = 'rgba(128,128,128,0.16)';
    ctx.lineWidth = R - r;
    ctx.beginPath();
    ctx.arc(cx, cy, (R + r) / 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = text;
    ctx.font = '12px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('暂无数据', cx, cy);
  } else {
    var top = groups.slice(0, 6);
    var otherSec = groups.slice(6).reduce(function(a, g) { return a + g.sec; }, 0);
    if (otherSec > 0) top.push({ name: '其他', sec: otherSec, taskId: null });
    var ang = -Math.PI / 2;
    top.forEach(function(g, i) {
      var frac = g.sec / totalSec;
      var a2 = ang + frac * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, R, ang, a2);
      ctx.arc(cx, cy, r, a2, ang, true);
      ctx.closePath();
      ctx.fillStyle = g.name === '其他' ? 'rgba(128,128,128,0.45)' : focusGroupColor(g, i);
      ctx.fill();
      ang = a2;
    });
    ctx.fillStyle = focusCssVar('--text-primary', '#1d1d1f');
    ctx.font = 'bold 15px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatFocusDuration(totalSec), cx, cy - 7);
    ctx.fillStyle = text;
    ctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('总时长', cx, cy + 12);
  }

  if (!rankEl) return;
  if (!groups.length) {
    rankEl.innerHTML = '<p class="text-xs text-center py-8" style="color: var(--text-tertiary);">当前范围内的专注记录会按任务汇总在这里</p>';
    return;
  }
  var maxSec = groups[0].sec || 1;
  rankEl.innerHTML = groups.slice(0, 8).map(function(g, i) {
    var pct = totalSec ? Math.round(g.sec / totalSec * 100) : 0;
    var color = focusGroupColor(g, i);
    return '<div class="mb-2.5">'
      + '<div class="flex items-center gap-2 text-xs mb-1">'
        + '<span style="width:8px;height:8px;border-radius:50%;background:' + color + ';flex-shrink:0;"></span>'
        + '<span class="flex-1 truncate" style="color: var(--text-primary);">' + esc(g.name) + '</span>'
        + '<span style="color: var(--text-tertiary);">' + formatFocusDuration(g.sec) + '，' + pct + '%</span>'
      + '</div>'
      + '<div class="rounded-full overflow-hidden" style="height:5px;background:rgba(128,128,128,0.14);">'
        + '<div style="height:100%;width:' + Math.max(3, Math.round(g.sec / maxSec * 100)) + '%;background:' + color + ';border-radius:999px;"></div>'
      + '</div>'
    + '</div>';
  }).join('');
}

// ── 补录记录 ──────────────────────────────────
function focusSessionTs(s) {
  // 补录记录按用户选择的日期（开始时间）归日，其余按结束时间
  if (s.mode === 'manual') return s.startAt || s.endAt || 0;
  return s.endAt || s.startAt || 0;
}

function focusModeLabel(mode) {
  if (mode === 'manual') return '补录';
  return mode === 'down' ? '番茄钟' : '正计时';
}

function showFocusManualModal(dateStr) {
  if (!focusDataReady) return;
  var sel = document.getElementById('focus-manual-task');
  if (sel) {
    if (focusTasks.length) {
      sel.innerHTML = focusTasks.map(function(t) {
        return '<option value="' + t.id + '">' + esc(t.name) + '</option>';
      }).join('');
      if (focusSelectedTaskId !== null) sel.value = String(focusSelectedTaskId);
    } else {
      sel.innerHTML = '<option value="">未命名专注</option>';
    }
  }

  var dateEl = document.getElementById('focus-manual-date');
  var timeEl = document.getElementById('focus-manual-time');
  var minEl = document.getElementById('focus-manual-minutes');
  var now = new Date();
  if (dateEl) dateEl.value = dateStr || dayKey(now.getTime());
  if (timeEl) timeEl.value = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
  if (minEl) minEl.value = 30;

  var modal = document.getElementById('focus-manual-modal');
  if (modal) modal.classList.remove('hidden');
}

function hideFocusManualModal() {
  var modal = document.getElementById('focus-manual-modal');
  if (modal) modal.classList.add('hidden');
}

async function confirmFocusManual() {
  var taskSel = document.getElementById('focus-manual-task');
  var dateVal = (document.getElementById('focus-manual-date') || {}).value || '';
  var timeVal = (document.getElementById('focus-manual-time') || {}).value || '';
  var minutes = parseInt((document.getElementById('focus-manual-minutes') || {}).value, 10);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) { toast('请选择日期'); return; }
  if (!minutes || minutes < 1 || minutes > 1440) { toast('请输入 1–1440 分钟'); return; }
  if (!/^\d{2}:\d{2}$/.test(timeVal)) timeVal = '00:00';

  var dp = dateVal.split('-');
  var tp = timeVal.split(':');
  var startAt = new Date(+dp[0], +dp[1] - 1, +dp[2], +tp[0], +tp[1], 0, 0).getTime();
  if (isNaN(startAt)) { toast('时间格式有误'); return; }

  var taskId = taskSel && taskSel.value ? Number(taskSel.value) : null;
  var task = taskId ? focusTaskById(taskId) : null;
  var durationSec = minutes * 60;

  await addFocusSession({
    taskId: taskId,
    taskName: task ? task.name : '未命名专注',
    startAt: startAt,
    endAt: startAt + durationSec * 1000,
    durationSec: durationSec,
    mode: 'manual',
    completed: true
  });

  hideFocusManualModal();
  await loadFocusData();
  renderFocusTasks();
  renderStats();
  renderFocusCalendar();
  refreshFocusBadge();
  toast('已补录 ' + minutes + ' 分钟' + (task ? '，' + task.name : ''));
}

// ── 专注日历 ──────────────────────────────────
function ensureFocusCalendarState() {
  var now = new Date();
  if (focusCalYear === null || focusCalMonth === null) {
    focusCalYear = now.getFullYear();
    focusCalMonth = now.getMonth();
  }
  if (!focusCalSelected) focusCalSelected = dayKey(now.getTime());
}

function focusCalMonthKey() {
  return focusCalYear + '-' + pad2(focusCalMonth + 1);
}

// 日历格子右侧的时长文字，控制长度避免撑出格子
function focusCalTimeLabel(mins) {
  if (!mins) return '';
  if (mins < 300) return mins + '分';
  var h = mins / 60;
  return (h >= 10 ? Math.round(h) : Math.round(h * 10) / 10) + 'h';
}

function renderFocusCalendar() {
  var grid = document.getElementById('focus-cal-grid');
  if (!grid || !focusDataReady) return;
  ensureFocusCalendarState();

  var label = document.getElementById('focus-cal-label');
  if (label) label.textContent = focusCalYear + '年' + (focusCalMonth + 1) + '月';

  var dayCount = new Date(focusCalYear, focusCalMonth + 1, 0).getDate();
  var firstDow = (new Date(focusCalYear, focusCalMonth, 1).getDay() + 6) % 7;
  var map = focusDayMap();
  var todayStr = dayKey(Date.now());
  var prefix = focusCalMonthKey() + '-';
  var html = '';

  for (var b = 0; b < firstDow; b++) html += '<div></div>';

  for (var d = 1; d <= dayCount; d++) {
    var key = prefix + pad2(d);
    var mins = Math.round((map[key] || 0) / 60);
    var lvl = focusHeatLevel(mins);
    var selected = key === focusCalSelected;
    var isToday = key === todayStr;
    var style = 'min-height:46px;border-radius:10px;padding:4px 2px;line-height:1;background:' + lvl.bg + ';display:flex;align-items:center;justify-content:space-between;gap:1px;overflow:hidden;';
    if (selected) style += 'box-shadow:inset 0 0 0 2px ' + (lvl.strong ? 'rgba(255,255,255,0.95)' : focusAccent()) + ';';
    else if (isToday) style += 'box-shadow:inset 0 0 0 1px ' + focusAccentRgba(0.55) + ';';
    var numColor = lvl.strong ? '#ffffff' : (isToday ? focusAccent() : 'var(--text-primary)');
    var subColor = lvl.strong ? 'rgba(255,255,255,0.85)' : 'var(--text-tertiary)';
    var timeLabel = focusCalTimeLabel(mins);
    html += '<div onclick="selectFocusCalendarDay(\'' + key + '\')" title="' + (mins > 0 ? d + ' 日，' + mins + ' 分钟' : d + ' 日') + '" style="cursor:pointer;' + style + '">'
      + '<span style="font-size:12px;font-weight:600;color:' + numColor + ';flex:0 0 auto;">' + d + '</span>'
      + '<span style="flex:1 1 0;min-width:0;overflow:hidden;white-space:nowrap;text-align:right;font-size:8.5px;font-weight:600;color:' + (mins > 0 ? subColor : 'transparent') + ';">' + (mins > 0 ? timeLabel : '') + '</span>'
      + '</div>';
  }

  grid.innerHTML = html;
  renderFocusCalendarDay();
}

function renderFocusCalendarDay() {
  var listEl = document.getElementById('focus-cal-day-list');
  var titleEl = document.getElementById('focus-cal-day-title');
  var sumEl = document.getElementById('focus-cal-day-summary');
  if (!listEl || !focusCalSelected) return;

  var parts = focusCalSelected.split('-');
  var d = new Date(+parts[0], +parts[1] - 1, +parts[2]);
  var weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
  var isToday = focusCalSelected === dayKey(Date.now());
  if (titleEl) {
    titleEl.textContent = (+parts[1]) + '月' + (+parts[2]) + '日，' + weekday + (isToday ? '（今天）' : '');
  }

  var sessions = focusSessions.filter(function(s) {
    return dayKey(focusSessionTs(s)) === focusCalSelected;
  }).sort(function(a, b) { return (a.startAt || 0) - (b.startAt || 0); });

  var totalSec = sessions.reduce(function(a, s) { return a + (s.durationSec || 0); }, 0);
  if (sumEl) {
    sumEl.textContent = sessions.length
      ? formatFocusDuration(totalSec) + '，' + sessions.length + ' 次专注'
      : '这一天还没有专注记录';
  }

  if (!sessions.length) {
    listEl.innerHTML = '<p class="text-xs text-center py-6" style="color: var(--text-tertiary);">点右上角“＋ 补录”可以把漏记的专注补上</p>';
    return;
  }

  listEl.innerHTML = sessions.map(function(s) {
    var t = focusTaskById(s.taskId);
    var color = t ? t.color : '#9ca3af';
    var a = new Date(s.startAt || focusSessionTs(s));
    var b = new Date((s.startAt || focusSessionTs(s)) + (s.durationSec || 0) * 1000);
    var range = pad2(a.getHours()) + ':' + pad2(a.getMinutes()) + ' – ' + pad2(b.getHours()) + ':' + pad2(b.getMinutes());
    return '<div class="flex items-center gap-3 py-2.5" style="border-bottom:0.5px solid rgba(128,128,128,0.12);">'
      + '<span style="width:8px;height:8px;border-radius:50%;background:' + color + ';flex-shrink:0;"></span>'
      + '<div class="flex-1 min-w-0">'
        + '<p class="text-xs truncate font-medium" style="color: var(--text-primary);">' + esc(s.taskName || '未命名') + '</p>'
        + '<p class="text-xs mt-0.5" style="color: var(--text-tertiary);">' + range + '，' + focusModeLabel(s.mode) + '</p>'
      + '</div>'
      + '<span class="text-xs font-medium shrink-0" style="color: var(--text-secondary);">' + formatFocusDuration(s.durationSec || 0) + '</span>'
      + '<button onclick="deleteFocusSessionById(' + s.id + ')" class="icon-btn-del" title="删除记录"><svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>'
    + '</div>';
  }).join('');
}

function changeFocusCalendarMonth(delta) {
  ensureFocusCalendarState();
  var d = new Date(focusCalYear, focusCalMonth + delta, 1);
  focusCalYear = d.getFullYear();
  focusCalMonth = d.getMonth();

  var now = new Date();
  var inThisMonth = focusCalYear === now.getFullYear() && focusCalMonth === now.getMonth();
  focusCalSelected = focusCalMonthKey() + '-' + pad2(inThisMonth ? now.getDate() : 1);
  renderFocusCalendar();
}

function selectFocusCalendarDay(key) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key || '')) return;
  focusCalSelected = key;
  var parts = key.split('-');
  focusCalYear = +parts[0];
  focusCalMonth = +parts[1] - 1;
  renderFocusCalendar();
}

function focusCalendarToday() {
  var now = new Date();
  focusCalYear = now.getFullYear();
  focusCalMonth = now.getMonth();
  focusCalSelected = dayKey(now.getTime());
  renderFocusCalendar();
}

async function deleteFocusSessionById(id) {
  if (!await confirmDialog('删除这条专注记录？统计会同步更新。')) return;
  await deleteFocusSession(id);
  await loadFocusData();
  renderStats();
  renderFocusCalendar();
  renderFocusTasks();
  refreshFocusBadge();
  toast('记录已删除');
}
