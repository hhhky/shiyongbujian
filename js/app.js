if (typeof pdfjsLib !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'js/pdf.worker.min.js';
}

window.addEventListener('unhandledrejection', function(e) {
  console.error('未捕获的Promise错误:', e.reason);
  toast('系统错误: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason)));
});

const COLORS = [
  '#a855f7','#c084fc','#e879f9','#f472b6','#ec4899','#f43f5e',
  '#fb923c','#f97316','#ef4444','#dc2626','#f59e0b','#eab308',
  '#22c55e','#10b981','#34d399','#14b8a6','#06b6d4','#22d3ee',
  '#3b82f6','#60a5fa','#6366f1','#8b5cf6','#7c3aed','#6d28d9'
];

const APP_VERSION = '1.4.0';
let selectedColor = COLORS[0];
let selectedFile = null;
let selectedUploadCat = null;
let currentFilterCat = null;
let _rfId = 0;
let pdfDoc = null;
let pdfCurrentPage = 1;
let pdfBaseScale = 1;
let previewFileId = null;
let zoomLevel = 1;
let pinchDist0 = 0;
let pinchZoom0 = 1;
// 预览翻页：kind 取 pdf / word / ppt，total 为总页数，index 从 0 开始
let previewPager = { kind: '', total: 0, index: 0 };
let wordPages = [];
let pptSlides = [];
let previewSwipe = null;
let previewCat = '';
let noteMode = false;
let previewExporting = false;

// ── Widget Registry ────────────────────────
// 图标统一用内联 SVG：系统 emoji 在不同手机上字体不同，尺寸与造型都不可控。
// 24×24 线性图标，颜色继承卡片文字色，随主题自动适配。
const WIDGET_ICON_ATTRS = 'class="widget-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const WIDGET_ICONS = {
  tomato: '<svg ' + WIDGET_ICON_ATTRS + '><circle cx="12" cy="14" r="7"/><path d="M12 7.2c-1.6 0-2.8-.8-3.4-2M12 7.2c1.6 0 2.8-.8 3.4-2M12 7.2V4.4"/></svg>',
  folder: '<svg ' + WIDGET_ICON_ATTRS + '><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
  note: '<svg ' + WIDGET_ICON_ATTRS + '><path d="M6 3.5h7L17.5 8v12a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V5A1.5 1.5 0 0 1 6 3.5Z"/><path d="M13 3.5V8h4.5"/><path d="M8 12h6M8 15.5h4"/></svg>',
  brain: '<svg ' + WIDGET_ICON_ATTRS + '><path d="M9.5 3.5a3 3 0 0 0-3 3 2.6 2.6 0 0 0-1.4 4.6A2.9 2.9 0 0 0 6 15.6a3 3 0 0 0 3.5 2.9V3.5Z"/><path d="M14.5 3.5a3 3 0 0 1 3 3 2.6 2.6 0 0 1 1.4 4.6A2.9 2.9 0 0 1 18 15.6a3 3 0 0 1-3.5 2.9V3.5Z"/><path d="M12 6v11"/></svg>',
  calendar: '<svg ' + WIDGET_ICON_ATTRS + '><rect x="3" y="4.5" width="18" height="16" rx="3"/><path d="M8 3v3M16 3v3M3 9.5h18"/><path d="M8 13h2M14 13h2M8 17h2M14 17h2"/></svg>',
  quizzes: '<svg ' + WIDGET_ICON_ATTRS + '><rect x="3.5" y="5" width="12" height="15" rx="3"/><path d="M8 5V4a1.5 1.5 0 0 1 1.5-1.5H18A2.5 2.5 0 0 1 20.5 5v9.5A1.5 1.5 0 0 1 19 16h-1"/><path d="M7.5 10h4M7.5 13.5h2.5"/></svg>',
  robot: '<svg ' + WIDGET_ICON_ATTRS + '><rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 8V5.5"/><circle cx="12" cy="4" r="1"/><circle cx="9" cy="13" r="1"/><circle cx="15" cy="13" r="1"/><path d="M9.5 16.5h5"/></svg>'
};
const WIDGETS = [
  {
    id: 'focus', name: '专注', icon: WIDGET_ICONS.tomato, desc: '任务计时、学习时长统计与打卡', color: '#f97316',
    tabs: [
      { id: 'pomodoro', name: '计时', shortName: '计时', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/>' },
      { id: 'stats', name: '数据统计', shortName: '统计', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/>' },
      { id: 'focus-calendar', name: '日历', shortName: '日历', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/>' },
      { id: 'focus-data', name: '数据', shortName: '数据', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 7v10c0 1.657 3.582 3 8 3s8-1.343 8-3V7M4 7c0 1.657 3.582 3 8 3s8-1.343 8-3-3.582-3-8-3-8 1.343-8 3zm0 5c0 1.657 3.582 3 8 3s8-1.343 8-3"/>' }
    ]
  },
  {
    id: 'schedule', name: '课表', icon: WIDGET_ICONS.calendar, desc: '课程表、手动排课与 Excel/CSV 导入', color: '#0ea5e9',
    tabs: [
      { id: 'timetable', name: '课程表', shortName: '课表', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/>' },
      { id: 'schedule-import', name: '导入课表', shortName: '导入', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/>' },
      { id: 'schedule-settings', name: '课表设置', shortName: '设置', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>' }
    ]
  },
  {
    id: 'shua', name: '刷题', icon: WIDGET_ICONS.quizzes, desc: '导入题库，多模式刷题与间隔复习', color: '#8b5cf6',
    tabs: [
      { id: 'shua-banks', name: '题库', shortName: '题库', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 5.5A2.5 2.5 0 016.5 3H19v15H6.5A2.5 2.5 0 004 20.5V5.5z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 18.5A2.5 2.5 0 016.5 16H19"/>' },
      { id: 'shua-study', name: '刷题', shortName: '刷题', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 20h9"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>' },
      { id: 'shua-review', name: '复习', shortName: '复习', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 2l4 4-4 4"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 11v-1a4 4 0 014-4h14"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 22l-4-4 4-4"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 13v1a4 4 0 01-4 4H3"/>' },
      { id: 'shua-wrong', name: '错题', shortName: '错题', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 21V4"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 4h11l-1.6 3.5L16 11H5"/>' },
      { id: 'shua-stats', name: '统计', shortName: '统计', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 20h16"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 20v-6M12 20v-9M17 20v-4"/>' }
    ]
  },
  {
    id: 'review', name: '资料阅读器', icon: WIDGET_ICONS.folder, desc: '分类管理、上传和阅读各类资料', color: '#8b5cf6',
    tabs: [
      { id: 'categories', name: '分类管理', shortName: '分类', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/>' },
      { id: 'files', name: '资料列表', shortName: '资料', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>' },
      { id: 'notebooks', name: '笔记本', shortName: '笔记', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 5a2 2 0 012-2h12a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V5z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7v10M8 12h8"/>' },
      { id: 'upload', name: '上传资料', shortName: '上传', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/>' }
    ]
  },
  {
    id: 'memo', name: '备忘录', icon: WIDGET_ICONS.note, desc: '记录待办事项，查看日历', color: '#10b981',
    tabs: [
      { id: 'calendar', name: '日历', shortName: '日历', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/>' },
      { id: 'memos', name: '备忘', shortName: '备忘', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>' }
    ]
  },
  {
    id: 'mindmap', name: '思维导图', icon: WIDGET_ICONS.brain, desc: '工作流 + 知识梳理 | 可导出 PNG/JPEG，PDF/Word 需电脑端', color: '#f43f5e',
    tabs: [
      { id: 'workflows', name: '工作流', shortName: '工作流', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/>' },
      { id: 'knowledge', name: '知识导图', shortName: '知识', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"/>' }
    ]
  }
];
let currentWidget = null;
let currentWorkflowId = null;
let editingMemoId = null;
let memoFilter = 'all'; // all | linked | due
let memoDueCount = 0;      // 已到提醒时间（含已处理）
let memoUnfiredCount = 0;  // 其中还没弹过窗的
let shuaDueCount = 0;      // 刷题复习队列里今天到期的题数
let memoRemindShown = [];  // 当前弹窗里展示了 id，关闭时统一标记已提醒
let workflowModalMode = null;
let editingNodeId = null;
let calendarYear = null;
let calendarMonth = null;
let selectedDateStr = null;
let currentMindmapType = 'workflow';
let currentAboutItem = null; // 关于页当前打开的二级条目（theme/version/intro/opensource）

function renderWidgets() {
  var grid = document.getElementById('widgets-grid');
  if (!grid) return;
  // 长按卡片不弹系统菜单（拷贝、分享、搜索等）；只绑一次，卡片内容重绘不受影响
  if (!grid.dataset.noContextMenu) {
    grid.dataset.noContextMenu = '1';
    grid.addEventListener('contextmenu', function(e) { e.preventDefault(); });
  }
  var filesCount = 0;
  grid.innerHTML = WIDGETS.map(function(w) {
    var dueBadge = (w.id === 'memo' && memoUnfiredCount > 0)
      ? '<span class="widget-due-badge">' + memoUnfiredCount + '</span>'
      : ((w.id === 'shua' && shuaDueCount > 0)
        ? '<span class="widget-due-badge">' + shuaDueCount + '</span>' : '');
    return `<div onclick="enterWidget('${w.id}')" class="widget-card-outer rounded-[24px] p-4 cursor-pointer card-hover">
      ${dueBadge}
      <div class="widget-icon-wrap mb-2">${w.icon}</div>
      <h3 class="font-bold text-[15px] mb-1 leading-snug" style="color: var(--card-text);">${esc(w.name)}</h3>
      <p class="text-[11px] leading-relaxed widget-card-desc" style="color: var(--card-subtext);">${w.desc}</p>
    </div>`;
  }).join('');
}

function enterWidget(id) {
  currentWidget = id;
  currentAboutItem = null;
  if (typeof usageCountWidget === 'function') usageCountWidget(id);
  var w = WIDGETS.find(function(x){ return x.id === id; });
  if (!w) return;

  // Show widget pages
  document.getElementById('page-home').classList.remove('active');
  document.querySelectorAll('.page').forEach(function(p){ p.classList.remove('active'); });
  var firstTabId = w.tabs[0].id;
  var firstPage = document.getElementById('page-' + firstTabId);
  if (firstPage) {
    firstPage.classList.add('active');
    animatePageIn(firstPage, true);
  }

  // Header
  document.getElementById('header-back-btn').classList.remove('hidden');
  document.getElementById('header-title').textContent = w.name;
  document.getElementById('header-badge').style.display = '';

  // Bottom nav
  document.getElementById('bottom-nav').classList.remove('hidden');
  document.querySelector('.main-content').classList.add('has-nav');

  // Hide home switch bar
  document.getElementById('home-switch-bar').style.display = 'none';

  // Sidebar: show back link + widget nav
  document.getElementById('sidebar-back-btn').classList.remove('hidden');
  document.getElementById('sidebar-footer').classList.remove('hidden');
  renderSidebarTabs(w);
  renderBottomNavTabs(w);

  // Activate first tab
  switchTab(firstTabId);
  refreshAll();
  if (id === 'review') renderColorPicker();
  if (id === 'memo') { var now = new Date(); calendarYear = now.getFullYear(); calendarMonth = now.getMonth(); selectedDateStr = null; }
  if (id === 'mindmap') { currentWorkflowId = null; currentMindmapType = 'workflow'; backToWorkflowsList(true); }
  if (id === 'focus' && typeof initFocus === 'function') initFocus();
  if (id === 'schedule' && typeof initSchedule === 'function') initSchedule();
  if (id === 'shua' && typeof initShua === 'function') initShua();
}

function goHome() {
  currentWidget = null;
  currentWorkflowId = null;
  currentAboutItem = null;
  if (typeof resetReportState === 'function') resetReportState();

  // Hide widget pages, show home
  document.querySelectorAll('.page').forEach(function(p){ p.classList.remove('active'); });
  document.getElementById('page-home').classList.add('active');
  animatePageIn(document.getElementById('page-home'), false);
  switchHomeTab('widgets'); // reset to widgets tab

  // Header
  document.getElementById('header-back-btn').classList.add('hidden');
  document.getElementById('header-title').textContent = '卷王课桌';
  document.getElementById('header-badge').style.display = '';
  updateHomeBadge();

  // Bottom nav
  document.getElementById('bottom-nav').classList.add('hidden');
  document.querySelector('.main-content').classList.remove('has-nav');

  // Show home switch bar
  document.getElementById('home-switch-bar').style.display = '';

  // Sidebar
  document.getElementById('sidebar-back-btn').classList.add('hidden');
  document.getElementById('sidebar-back-label').textContent = '卷王课桌';
  document.getElementById('sidebar-footer').classList.add('hidden');
  document.getElementById('sidebar-tabs-container').innerHTML = '';
  document.getElementById('bottom-nav-tabs-container').innerHTML = '';

  closePreview();
  renderWidgets();
  if (typeof refreshHomeBoard === 'function') refreshHomeBoard();
}

// ── 系统返回键（Android / 鸿蒙）─────────────
// 由原生 MainActivity 通过 evaluateJavascript 同步调用：
// 返回 true 表示已在 App 内处理（留在当前页面），false 表示已在首页、交给系统退出。
function androidBackCloseOverlay() {
  var overlays = [
    ['preview-overlay', 'closePreview'],
    ['nb-overlay', 'closeNotebookEditor'],
    ['nb-create-modal', 'hideNbCreate'],
    ['category-modal', 'hideCategoryModal'],
    ['memo-modal', 'hideMemoModal'],
    ['workflow-modal', 'hideWorkflowModal'],
    ['focus-task-modal', 'hideFocusTaskModal'],
    ['focus-settings-modal', 'hideFocusSettings'],
    ['focus-manual-modal', 'hideFocusManualModal'],
    ['shua-import-guide-modal', 'shuaCloseImportGuide'],
    ['shua-group-modal', 'shuaCloseGroupManager'],
    ['shua-editor-modal', 'shuaCloseEditor'],
    ['shua-data-modal', 'shuaCloseDataModal'],
    ['memo-remind-modal', 'memoRemindDismiss'],
    ['focus-goal-modal', 'hideFocusGoalModal'],
    ['shua-records-modal', 'shuaCloseDeleteRecords'],
    ['shua-detail-modal', 'shuaCloseDetail'],
    ['shua-rename-modal', 'shuaCancelRename'],
    ['shua-bank-menu-modal', 'shuaCloseBankMenu'],
    ['shua-import-modal', 'shuaCloseImport'],
    ['shua-setup-modal', 'shuaCloseSetup'],
    ['shua-sheet-modal', 'shuaCloseSheet']
  ];
  for (var i = 0; i < overlays.length; i++) {
    var el = document.getElementById(overlays[i][0]);
    var close = window[overlays[i][1]];
    // 关闭函数可能定义在 focus.js，未加载时跳过该项，不影响其它层
    if (el && !el.classList.contains('hidden') && typeof close === 'function') {
      close();
      return true;
    }
  }
  return false;
}

function handleAndroidBack() {
  // 1. 公告弹窗：有就关掉，不因返回键直接退出 App；强制更新公告不响应返回键
  var ann = document.getElementById('announce-mask');
  if (ann) {
    if (ann.dataset.forceUpdate === '1') return true;
    var annBtn = ann.querySelector('.announce-secondary') || ann.querySelector('.announce-primary');
    if (annBtn) annBtn.click();
    return true;
  }
  // 2. 打开着的浮层 / 弹窗
  if (androidBackCloseOverlay()) return true;
  // 2.5 学习报告页退回首页
  if (typeof isReportOpen === 'function' && isReportOpen()) { closeReport(); return true; }
  // 3. 思维导图：具体导图退回导图列表
  if (currentWidget === 'mindmap' && currentWorkflowId) {
    backToWorkflowsList();
    return true;
  }
  // 4. 部件内页退回首页
  if (currentWidget) { goHome(); return true; }
  // 5. 关于二级页退回关于首页（个人主页编辑中先退回个人主页）
  if (currentAboutItem) {
    if (currentAboutItem === 'profile' && typeof pfIsEditing === 'function' && pfIsEditing()) { pfCancelEdit(); return true; }
    backToAbout(); return true;
  }
  // 6. 首页的「关于」/「自习室」页退回「部件」页
  var aboutPage = document.getElementById('page-about');
  if (aboutPage && aboutPage.classList.contains('active')) { switchHomeTab('widgets'); return true; }
  var studyPage = document.getElementById('page-studyroom');
  if (studyPage && studyPage.classList.contains('active')) { switchHomeTab('widgets'); return true; }
  // 7. 已经在首页，交给系统退出
  return false;
}

// ── 关于页：条目入口与二级页 ──────────────────
var ABOUT_ITEMS = [
  { id: 'profile', name: '个人主页', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/>' },
  { id: 'theme', name: '主题样式', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01"/>' },
  { id: 'version', name: '版本更新', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/>' },
  { id: 'intro', name: '介绍', svg: '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>' }
];

// 顶部 / 侧边栏返回按钮：关于二级页回关于首页，学习报告回首页，其余回首页
function goBack() {
  if (typeof isReportOpen === 'function' && isReportOpen()) { closeReport(); return; }
  if (currentAboutItem === 'profile' && typeof pfIsEditing === 'function' && pfIsEditing()) { pfCancelEdit(); return; }
  if (currentAboutItem) { backToAbout(); return; }
  goHome();
}

function gotoAboutItem(item) {
  var found = ABOUT_ITEMS.find(function(x){ return x.id === item; });
  if (!found) return;
  currentAboutItem = item;

  document.querySelectorAll('.page').forEach(function(p){ p.classList.remove('active'); });
  var page = document.getElementById('page-about-' + item);
  if (page) page.classList.add('active');

  // Header
  document.getElementById('header-back-btn').classList.remove('hidden');
  document.getElementById('header-title').textContent = found.name;
  document.getElementById('header-badge').style.display = 'none';

  // Bottom nav / 首页切换栏
  document.getElementById('bottom-nav').classList.add('hidden');
  document.querySelector('.main-content').classList.remove('has-nav');
  document.getElementById('home-switch-bar').style.display = 'none';

  // Sidebar：显示关于条目导航
  document.getElementById('sidebar-back-btn').classList.remove('hidden');
  document.getElementById('sidebar-back-label').textContent = '关于';
  document.getElementById('sidebar-footer').classList.add('hidden');
  renderAboutSidebar(item);
  document.getElementById('bottom-nav-tabs-container').innerHTML = '';

  updateAboutVersion();
  updateThemeSelection();
  if (item === 'profile' && typeof profileOnEnter === 'function') profileOnEnter();
  // 打开版本页时自动检查一次，有新版本直接展示更新内容
  if (item === 'version' && typeof checkVersionPage === 'function') setTimeout(checkVersionPage, 120);
}

function backToAbout() {
  currentAboutItem = null;

  document.querySelectorAll('.page').forEach(function(p){ p.classList.remove('active'); });
  document.getElementById('page-about').classList.add('active');

  // Header
  document.getElementById('header-back-btn').classList.add('hidden');
  document.getElementById('header-title').textContent = '卷王课桌';
  document.getElementById('header-badge').style.display = '';
  updateHomeBadge();

  // 恢复首页切换栏
  document.getElementById('home-switch-bar').style.display = '';

  // Sidebar
  document.getElementById('sidebar-back-btn').classList.add('hidden');
  document.getElementById('sidebar-back-label').textContent = '卷王课桌';
  document.getElementById('sidebar-footer').classList.add('hidden');
  document.getElementById('sidebar-tabs-container').innerHTML = '';
  document.getElementById('bottom-nav-tabs-container').innerHTML = '';

  switchHomeTab('about');
}

function renderAboutSidebar(active) {
  var container = document.getElementById('sidebar-tabs-container');
  if (!container) return;
  container.innerHTML = ABOUT_ITEMS.map(function(t){
    return '<button onclick="gotoAboutItem(\'' + t.id + '\')" class="sidebar-tab flex items-center gap-3 px-3 py-2.5 rounded-[20px] text-sm ' + (t.id === active ? 'active font-semibold' : 'font-medium text-gray-500') + '" data-tab="' + t.id + '">'
      + '<svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">' + t.svg + '</svg>'
      + '<span class="hidden lg:inline">' + esc(t.name) + '</span>'
    + '</button>';
  }).join('');
}

function switchHomeTab(tab) {
  var widgetsBtn = document.getElementById('home-switch-widgets');
  var aboutBtn = document.getElementById('home-switch-about');
  var srBtn = document.getElementById('home-switch-studyroom');
  var aiBtn = document.getElementById('home-switch-ai');
  var homePage = document.getElementById('page-home');
  var aboutPage = document.getElementById('page-about');
  var studyPage = document.getElementById('page-studyroom');

  // AI 小助手目前只作为一级入口占位，点击只弹测试提示
  if (tab === 'ai') {
    showAiBetaModal();
    return;
  }
  if (tab !== 'about' && tab !== 'studyroom') tab = 'widgets';

  if (aiBtn) {
    aiBtn.style.background = 'transparent';
    aiBtn.style.color = 'var(--text-secondary)';
    aiBtn.style.fontWeight = '500';
  }

  var tabBtns = { widgets: widgetsBtn, studyroom: srBtn, about: aboutBtn };
  Object.keys(tabBtns).forEach(function(k) {
    var b = tabBtns[k];
    if (!b) return;
    var on = k === tab;
    b.style.background = on ? 'rgba(0,0,0,0.06)' : 'transparent';
    b.style.color = on ? 'var(--text-primary)' : 'var(--text-tertiary)';
    b.style.fontWeight = on ? '600' : '500';
  });

  if (homePage) homePage.classList.remove('active');
  if (aboutPage) aboutPage.classList.remove('active');
  if (studyPage) studyPage.classList.remove('active');

  if (tab === 'about') {
    if (aboutPage) {
      aboutPage.classList.add('active');
      animatePageIn(aboutPage, true);
    }
    if (typeof updateHomeBadge === 'function') updateHomeBadge();
    updateAboutVersion();
    updateThemeSelection();
  } else if (tab === 'studyroom') {
    if (typeof usageCountWidget === 'function') usageCountWidget('studyroom');
    if (studyPage) {
      studyPage.classList.add('active');
      animatePageIn(studyPage, true);
    }
    if (typeof srOnEnter === 'function') srOnEnter();
    if (typeof srRefreshBadge === 'function') srRefreshBadge();
  } else {
    if (homePage) {
      homePage.classList.add('active');
      animatePageIn(homePage, false);
    }
    if (typeof updateHomeBadge === 'function') updateHomeBadge();
    if (typeof refreshHomeBoard === 'function') refreshHomeBoard();
  }
}

function showAiBetaModal() {
  var mask = document.getElementById('ai-beta-modal');
  if (!mask) return;
  mask.classList.remove('hidden');
  mask.classList.add('flex');
}

function hideAiBetaModal() {
  var mask = document.getElementById('ai-beta-modal');
  if (!mask) return;
  mask.classList.add('hidden');
  mask.classList.remove('flex');
}

// 自定义背景图功能已移除：启动时清掉旧版本留下的图片与标记
async function cleanupLegacyBackground() {
  document.documentElement.removeAttribute("data-custom-bg");
  try {
    var asset = await getAppAsset("bg");
    if (asset) await deleteAppAsset("bg");
  } catch (e) { /* 旧数据不存在或删除失败都不影响启动 */ }
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('app-theme', theme);
  var colors = { glass: '#edeff4', white: '#ffffff', dark: '#1c1c1e', warm: '#fdf7f0', sky: '#eaf6ff', grass: '#eefaf0', cherry: '#fff2f7' };
  document.querySelector('meta[name="theme-color"]').setAttribute('content', colors[theme] || '#e5e5ea');
  // 系统栏（状态栏/导航栏）图标黑白与底色跟随主题
  if (typeof window.syncSystemBars === 'function') window.syncSystemBars(theme);
  updateThemeSelection();
  // 统计页图表、计时环与任务/日历列表都依赖强调色，切主题后重绘
  if (currentWidget === 'focus') {
    if (typeof renderStats === 'function') setTimeout(renderStats, 60);
    if (typeof updateFocusModeUI === 'function') updateFocusModeUI();
    if (typeof updateFocusTimerDisplay === 'function') updateFocusTimerDisplay();
    if (typeof renderFocusTasks === 'function') renderFocusTasks();
    if (typeof renderFocusCalendar === 'function') renderFocusCalendar();
  }
}

function updateThemeSelection() {
  var current = document.documentElement.getAttribute('data-theme') || 'glass';
  ['glass', 'white', 'dark', 'warm', 'sky', 'grass', 'cherry'].forEach(function(t) {
    var opt = document.getElementById('theme-opt-' + t);
    if (opt) {
      var active = current === t;
      opt.style.borderColor = active ? 'var(--text-primary)' : 'transparent';
      opt.style.boxShadow = active ? '0 0 0 1px var(--text-primary)' : 'none';
    }
  });
  // 关于首页条目上显示当前主题
  var entry = document.getElementById('about-theme-entry');
  if (entry) {
    var names = { glass: '玻璃 · iOS 风格', white: '白色 · 清爽纯白', dark: '曜石黑 · 深邃护眼', warm: '暖色调 · 米杏暖光', sky: '天空蓝 · 清透晴空', grass: '青草绿 · 清新草甸', cherry: '樱花粉 · 柔和樱色' };
    entry.textContent = names[current] || names.glass;
  }
}

// 各版本的更新内容：版本页展示当前安装版本对应的条目
var APP_CHANGELOG = {
  '1.4.0': [
    '个人主页改为只读展示；点击「编辑资料」才进入编辑页，可修改昵称、头像、个人签名与学习目标',
    '学习目标和个人签名会展示给自习室里的所有成员',
    '退出登录不再退出自习室，重新登录后自动恢复；连续 30 天未上线会自动退出房间',
    '昵称、个人签名与学习目标加入敏感词过滤',
    '个人主页按钮改为黄色，精简自习室与个人主页的提示文案'
  ],
  '1.3.8': [
    '「关于」新增个人主页：支持邮箱 + 密码注册登录，一个邮箱一个账号，可修改昵称与表情头像',
    '自习室改为使用账号的昵称和头像作为显示身份，未登录时引导先注册登录',
    '密码仅保存加盐哈希；忘记密码可联系开发者重置（重置后旧登录会全部失效）',
    '介绍页补充账号与自习室相关数据说明'
  ],
  '1.3.7': [
    '自习室改为每 5 分钟自动同步一次，页面不再显示同步间隔与连接状态',
    '房间成员改为显示「在线 / 专注中 / 离线」，离线成员会保留在房间里，只有主动离开才会移除'
  ],
  '1.3.6': [
    '新增「自习室」：位于首页底部一级导航，可用 6 位房间码创建或加入房间，和同学一起专注',
    '房间内实时显示成员昵称、在线状态、是否在专注与今日专注时长，每 10 秒自动同步，断线自动重连',
    '重新打开 App 会自动回到上次加入的房间；支持复制/邀请房间码与离开房间',
    '自习室不提供聊天，介绍页补充了相关数据说明'
  ],
  '1.3.5': [
    '首页新增「今日战况」：汇总今日专注、刷题、待办完成与待复习错题',
    '新增学习报告：支持本日、本周、本月与自定义日期，生成海报并保存或分享到其他应用',
    '公告与更新提示支持强制更新，安装完成前每次启动继续提示',
    '介绍页补充匿名使用统计说明'
  ],
  '1.3.4': [
    '资料阅读器支持手写批注：PDF、图片上可用手写笔写字画线，含钢笔、荧光笔、橡皮、颜色粗细与撤销重做',
    '新增「笔记本」标签：可新建空白、横线、方格、康奈尔模板笔记本，支持多页手写',
    '批注与笔记本都支持导出合并笔迹的 PDF，App 内保存到选择的位置',
    '平板恢复横竖屏自适应，手机端以阅读查看为主'
  ],
  '1.3.3': [
    '「资料管理」更名为「资料阅读器」',
    '阅读 Word 与 PPT 时支持单指左右或上下滑动翻页，同时保留底部按钮与页码',
    '新增 .pptx 文本预览，按幻灯片分页展示',
    'Word 文档按屏幕高度自动分页，一次只显示一页'
  ],
  '1.3.2': [
    '刷题新增「复习」标签：答错的题自动进入间隔复习队列，按 1/2/4/7/15/30/60 天排期，答错回到 10 分钟后再练',
    '首页刷题卡片显示今日待复习数量，复习页可查看队列、提前复习与移出',
    '支持系统通知提醒：备忘到点、复习到期、番茄钟结束都会在通知栏提醒',
    '通知权限在首次使用相关功能时申请，不想要可在系统设置中关闭'
  ],
  '1.3.1': [
    '软件正式更名为「卷王课桌」',
    '移除自定义背景图功能，修复暗黑主题文字看不清的问题，并更名为「曜石黑」',
    '关于页移除「开源」入口',
    '移除匿名使用统计开关及相关代码，App 不再包含任何统计上报逻辑',
    '刷题热力图改为与专注页一致的月历画布视图，可按月切换'
  ],
  '1.3.0': [
    '新增天空蓝、青草绿、樱花粉三套主题，并支持设置自定义背景图',
    '备忘新增到期提醒：应用内弹窗、首页角标、到期横幅与「已到期」筛选',
    '专注统计新增目标进度、效率指标、周同比与连续天数、时段洞察、任务洞察',
    '刷题统计支持按题库批量删除作答记录，删除后自动刷新正确率与错题本',
    '关于页改为纵向列表，条目更易点按',
    '修复刷题模块数据库版本写死导致应用升级后打不开题库的问题'
  ],
  '1.2.9': [
    '刷题支持左右滑动切题、题目详情查看，速刷间隔可在 1–10 秒间调整并暂停',
    '刷题新增刷题时长、8/16/32 周热力图、每日明细与「当日错题」重刷，测试报告可看分章节正确率',
    '新增题库组（多库合并刷）、向已有题库追加题目、题目与章节批量编辑、全库搜索',
    '刷题新增重点标记与 A1/A2/A3/B 亚型筛选',
    '刷题可直接导入文字型 Word（.docx）与 PDF，并支持全量数据导出与恢复',
    '下载更新改用更快的加速线路，修复低速线路被误判放弃的问题',
    '关于页新增「匿名使用统计」开关；统计服务未启用前不会发送任何数据'
  ],
  '1.2.8': [
    '刷题导入前增加说明与豆包提示词，支持直接读取 Excel（.xlsx/.xls）与 CSV',
    '备忘新增完成勾选：未完成在前、已完成沉底，可切换「已完成淡显 / 隐藏」并记住设置',
    '备忘按开始日期分组（今天 / 昨天 / 日期），点分组标题可收起展开',
    '日历改为区间色条：开始到截止跨天显示，跨周自动分段、同周多条堆叠，点色条直接编辑',
    '日历点某天新建默认是当天任务，备忘页新建默认无截止',
    '修复未开启自动删除却显示「自动删除」、历史数据误删的问题',
    '备忘改用深绿渐变主色，子导航调整为「日历 → 备忘」',
    '所有弹窗统一米白底、黄渐变主按钮与新的升降动画',
    '新增「暖色调」主题，首页、专注、课表、备忘、刷题等页面整体适配'
  ],
  '1.2.7': [
    '新增「刷题」部件：导入题库后可在本机离线刷题',
    '支持 JSON、CSV/TSV 与纯文本题库，带解析预览与题型统计',
    '五种模式：标准、速刷、背题、随机、测试；可按状态、章节、题型筛选',
    '单选、多选、判断、填空、简答均可作答，即时判分并显示答案解析',
    '答题卡跳题、收藏与斩题、错题本单独重刷、分库进度统计',
    '题库与作答记录存本机 IndexedDB，退出后可继续上次进度'
  ],
  '1.2.6': [
    '页面切换加入过渡动画：按标签顺序左右滑动进出，返回时反向',
    '所有弹窗改为升起式入场，关闭时先收回再消失',
    '列表与卡片逐条错开淡入，首页部件、分类、资料、备忘录、导图与专注任务均可感知',
    '系统开启「减少动态效果」时自动关闭全部动画'
  ],
  '1.2.4': [
    '课表星期下方显示具体日期，只有本周的今天会高亮',
    '课表设置改为逐节自定义上下课时间，可一键按 45 分钟自动排满',
    '当前时间落在某一节课时，课表对应整行高亮，每半分钟刷新',
    '课表设置新增「清空当前课表」，二次确认后删除；关联备忘录保留但解除关联',
    '专注配色改为柿红/珊瑚色，开始按钮使用渐变，暗黑主题改用暖桃与砖红',
    '修复跨天后课表日期不会自动更新的问题'
  ],
  '1.2.3': [
    '课表设置独立成标签页：开学日期、总周数、每天节数、第一节上课时间、每节时长与课间休息',
    '按设置自动计算每节课的上下课时间，并显示在课表左侧',
    '加课弹窗改为与专注「新建任务」一致的底部弹层，自动聚焦输入框',
    '课程颜色扩充到 20 种，重复导入时优先分配不同颜色',
    '课表按钮改用青蓝渐变，不再沿用专注的番茄橙',
    '内嵌浏览器支持通用课表识别：自动读取课表表格、iframe、role=grid 网格与课表数据数组',
    '网页识别结果在导入前先展示课程清单确认，避免误导入'
  ],
  '1.2.2': [
    '课表改为整块实色卡片，七天完整铺满一个屏幕，不再左右滑动',
    '支持直接导入教务系统导出的整表（星期为列、节次为行）',
    '自动识别多段周次与单双周、合并同一门课的不同教师',
    '导入时自动读取开学日期与总周数',
    '修复内嵌浏览器地址栏与状态栏重叠，可正常输入网址',
    '修复教务系统登录被拦：支持 http、普通浏览器 UA、登录弹窗与第三方 Cookie'
  ],
  '1.2.1': [
    '新增课表模块：手动新增/编辑/删除课程，支持星期、节次、周次与单双周',
    '课程与备忘录双向关联：课程详情可管理笔记，备忘录可筛选并跳转课程',
    '支持 Excel / CSV 导入课表，自动识别字段，重复课程可覆盖或跳过',
    '新增课表导入内嵌浏览器框架，预留教务系统 DOM 解析钩子',
    '课程与关联关系全部本地保存，数据表预留扩展字段'
  ],
  '1.2.0': [
    '全新应用图标，各机型上居中显示一致',
    '新增「AI 小助手」一级入口，与部件、关于并列；功能仍在测试中',
    '公告与版本更新拆分：仅旧版本提示升级，版本页单独展示更新内容',
    '关于页「介绍」内容更新'
  ],
  '1.1.28': [
    '关于页四个条目图标改为线性矢量图标',
    '专注时长分布新增「今天」和「自定义」时间范围',
    '暗黑主题下专注页改用低饱和陶土色强调色'
  ],
  '1.1.27': [
    '玻璃主题进一步提透并移除彩色底斑',
    '按钮新增按压缩放与原生触感反馈',
    '五个部件图标统一为线性矢量图标'
  ]
};

function updateAboutVersion() {
  var el = document.getElementById('about-version');
  if (el) el.textContent = 'v' + APP_VERSION;
  // 关于首页条目上的版本号
  var entry = document.getElementById('about-version-entry');
  if (entry) entry.textContent = 'v' + APP_VERSION;
  renderVersionCurrentNotes();
}

function renderVersionCurrentNotes() {
  var box = document.getElementById('version-current-notes');
  if (!box) return;
  var notes = APP_CHANGELOG[APP_VERSION] || ['本版本为常规修复与体验优化。'];
  box.innerHTML = notes.map(function(n) {
    return '<li style="display:flex;gap:7px;"><span style="color:var(--focus-accent);flex-shrink:0;">·</span><span>' + esc(n) + '</span></li>';
  }).join('');
}

function renderSidebarTabs(w) {
  var container = document.getElementById('sidebar-tabs-container');
  if (!container) return;
  container.innerHTML = w.tabs.map(function(t, i) {
    return '<button onclick="switchTab(\'' + t.id + '\')" class="sidebar-tab flex items-center gap-3 px-3 py-2.5 rounded-[20px] text-sm ' + (i === 0 ? 'active font-semibold' : 'font-medium text-gray-500') + '" data-tab="' + t.id + '">'
      + '<svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">' + t.svg + '</svg>'
      + '<span class="hidden lg:inline">' + esc(t.name) + '</span>'
    + '</button>';
  }).join('');
}

function renderBottomNavTabs(w) {
  var container = document.getElementById('bottom-nav-tabs-container');
  if (!container) return;
  container.innerHTML = w.tabs.map(function(t, i) {
    return '<button onclick="switchTab(\'' + t.id + '\')" class="nav-tab flex flex-col items-center gap-0.5 py-1 px-4 rounded-[28px] transition-all' + (i === 0 ? ' active' : ' text-gray-400') + '" style="' + (i === 0 ? 'color: var(--nav-active-color);' : '') + '" data-tab="' + t.id + '">'
      + '<svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">' + t.svg + '</svg>'
      + '<span class="text-xs font-medium">' + esc(t.shortName) + '</span>'
    + '</button>';
  }).join('');
}

function updateHomeBadge() {
  var badge = document.getElementById('header-badge');
  if (badge) badge.textContent = WIDGETS.length + ' 个部件';
}

// ── Init ──────────────────────────────────
async function init() {
  renderWidgets();
  updateHomeBadge();
  updateAboutVersion();
  updateThemeSelection();
  await cleanupExpiredMemos();
  var el;
  el = document.getElementById('header-back-btn'); if (el) el.classList.add('hidden');
  el = document.getElementById('header-title'); if (el) el.textContent = '卷王课桌';
  el = document.getElementById('bottom-nav'); if (el) el.classList.add('hidden');
  el = document.querySelector('.main-content'); if (el) el.classList.remove('has-nav');
  el = document.getElementById('sidebar-back-btn'); if (el) el.classList.add('hidden');
  el = document.getElementById('sidebar-footer'); if (el) el.classList.add('hidden');
  el = document.getElementById('page-home'); if (el) el.classList.add('active');
  if (document.getElementById('sidebar-tabs-container')) document.getElementById('sidebar-tabs-container').innerHTML = '';
  if (document.getElementById('bottom-nav-tabs-container')) document.getElementById('bottom-nav-tabs-container').innerHTML = '';
  // 清掉旧版本可能留下的背景图数据，再检查备忘到期提醒
  if (typeof cleanupLegacyBackground === 'function') await cleanupLegacyBackground();
  if (typeof checkMemoReminders === 'function') checkMemoReminders();
  syncMemoNotifications(false);
  if (typeof refreshShuaReviewBadge === 'function') refreshShuaReviewBadge();
  if (typeof refreshHomeBoard === 'function') refreshHomeBoard();
  // 匿名使用统计：地址来自远程公告，未配置时不发任何请求
  if (typeof usageInit === 'function') usageInit();
  // 账号：恢复本地登录状态并校验 token
  if (typeof profileInit === 'function') profileInit();
  // 自习室：恢复上次加入的房间，保持在线心跳
  if (typeof srInit === 'function') srInit();
}

async function refreshAll() {
  if (!currentWidget) return;
  if (currentWidget === 'review') {
    var _a = await Promise.all([getCategories(), getFiles()]);
    var cats = _a[0]; var files = _a[1];
    var count = files.length;
    var badge = document.getElementById('header-badge');
    if (badge) badge.textContent = count + ' 份资料';
    var sc = document.getElementById('sidebar-footer-text');
    if (sc) sc.textContent = '共 ' + count + ' 份资料';
    renderCategories();
    renderFiles();
    renderUploadCategories();
    renderCategoryFilter();
  } else if (currentWidget === 'memo') {
    await cleanupExpiredMemos();
    var memos = await getMemos();
    var undone = memos.filter(function(m) { return !m.done; }).length;
    var badge = document.getElementById('header-badge');
    if (badge) badge.textContent = undone + ' 条未完成';
    var sc = document.getElementById('sidebar-footer-text');
    if (sc) sc.textContent = memos.length + ' 条备忘';
    if (typeof updateMemoDoneViewUI === 'function') updateMemoDoneViewUI();
    renderMemos();
    if (document.getElementById('page-calendar') && document.getElementById('page-calendar').classList.contains('active')) renderCalendar();
  } else if (currentWidget === 'mindmap') {
    var workflows = await getWorkflowsByType(currentMindmapType);
    var label = currentMindmapType === 'knowledge' ? '知识导图' : '工作流';
    var badge = document.getElementById('header-badge');
    if (badge) badge.textContent = workflows.length + ' 个' + label;
    var sc = document.getElementById('sidebar-footer-text');
    if (sc) sc.textContent = workflows.length + ' 个' + label;
    renderWorkflows();
  } else if (currentWidget === 'focus') {
    if (typeof refreshFocus === 'function') await refreshFocus();
  } else if (currentWidget === 'schedule') {
    if (typeof refreshSchedule === 'function') await refreshSchedule();
    var scCount = (typeof scheduleCourses !== 'undefined' && scheduleCourses.length) || 0;
    var scBadge = document.getElementById('header-badge');
    if (scBadge) scBadge.textContent = scCount + ' 门课程';
    var scFoot = document.getElementById('sidebar-footer-text');
    if (scFoot) scFoot.textContent = scCount + ' 门课程';
  } else if (currentWidget === 'shua') {
    if (typeof initShua === 'function') await initShua();
  }
}

// ── Tab Navigation ────────────────────────
function tabIndexFor(id) {
  var w = WIDGETS.find(function(x){ return x.id === currentWidget; });
  if (!w) return -1;
  for (var i = 0; i < w.tabs.length; i++) if (w.tabs[i].id === id) return i;
  return -1;
}

function animatePageIn(page, forward) {
  if (!page) return;
  page.classList.remove('page-in-forward', 'page-in-back');
  void page.offsetWidth;
  page.classList.add(forward ? 'page-in-forward' : 'page-in-back');
  clearTimeout(page.__motionTimer);
  page.__motionTimer = setTimeout(function() {
    page.classList.remove('page-in-forward', 'page-in-back');
  }, 260);
}

function switchTab(tab) {
  if (!currentWidget) return;
  var page = document.getElementById('page-' + tab);
  var wasActive = !!page && page.classList.contains('active');
  var activePage = document.querySelector('.page.active');
  var prevTab = activePage && activePage.id.indexOf('page-') === 0 ? activePage.id.slice(5) : '';
  var prevIdx = tabIndexFor(prevTab);
  var nextIdx = tabIndexFor(tab);
  var forward = (prevIdx < 0 || nextIdx < 0) ? true : nextIdx >= prevIdx;

  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  if (page) {
    page.classList.add('active');
    if (!wasActive) animatePageIn(page, forward);
  }

  // Bottom nav buttons (mobile)
  document.querySelectorAll('.nav-tab').forEach(function(b) {
    b.style.color = ''; b.classList.add('text-gray-400'); b.classList.remove('active');
  });
  var navBtn = document.querySelector('.nav-tab[data-tab="' + tab + '"]');
  if (navBtn) { navBtn.classList.remove('text-gray-400'); navBtn.classList.add('active'); navBtn.style.color = 'var(--nav-active-color)'; }

  // Sidebar nav buttons (tablet+)
  document.querySelectorAll('.sidebar-tab').forEach(function(b) {
    b.classList.remove('active'); b.classList.add('text-gray-500'); b.classList.remove('font-semibold'); b.classList.add('font-medium');
  });
  var sideBtn = document.querySelector('.sidebar-tab[data-tab="' + tab + '"]');
  if (sideBtn) { sideBtn.classList.remove('text-gray-500','font-medium'); sideBtn.classList.add('active','font-semibold'); }

  if (currentWidget === 'review') {
    if (tab === 'files') { renderCategoryFilter(); renderFiles(); }
    if (tab === 'notebooks' && typeof renderNotebooks === 'function') renderNotebooks();
    if (tab === 'upload') renderUploadCategories();
  } else if (currentWidget === 'memo') {
    if (tab === 'memos') renderMemos();
    if (tab === 'calendar') renderCalendar();
    if (tab === 'memo-data' && typeof initDataPage === 'function') initDataPage('memo');
  } else if (currentWidget === 'mindmap') {
    document.getElementById('page-workflows').classList.add('active');
    if (tab === 'workflows') currentMindmapType = 'workflow';
    if (tab === 'knowledge') currentMindmapType = 'knowledge';
    backToWorkflowsList(true); renderWorkflows();
  } else if (currentWidget === 'focus') {
    if (tab === 'stats') {
      if (typeof renderStats === 'function') renderStats();
    } else if (tab === 'focus-calendar') {
      if (typeof renderFocusCalendar === 'function') renderFocusCalendar();
    } else if (tab === 'focus-data') {
      if (typeof initDataPage === 'function') initDataPage('focus');
    } else {
      if (typeof renderFocusTasks === 'function') renderFocusTasks();
      if (typeof updateFocusTimerDisplay === 'function') updateFocusTimerDisplay();
    }
  } else if (currentWidget === 'schedule') {
    if (tab === 'timetable' && typeof renderTimetable === 'function') renderTimetable();
    if (tab === 'schedule-settings' && typeof renderScheduleSettingsPage === 'function') renderScheduleSettingsPage();
  } else if (currentWidget === 'shua') {
    if (tab !== 'shua-study' && typeof shuaPauseAutoNext === 'function') shuaPauseAutoNext();
    if (typeof renderShua === 'function') renderShua(tab);
  }
}

// ── Toast ─────────────────────────────────
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 2000);
}

function confirmDialog(msg) {
  return new Promise(resolve => {
    if (confirm(msg)) { resolve(true); } else { resolve(false); }
  });
}

// ── 弹层动画 ──────────────────────────────
// 打开时由 CSS 自动播放入场；关闭时先播放收回动画，再真正加上 hidden
(function initOverlayMotion() {
  if (typeof MutationObserver === 'undefined') return;
  var SELECTOR = '.modal-sheet, #schedule-clear-modal';
  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var observed = [];
  var pending = [];
  var scheduled = false;

  var observer = new MutationObserver(function (records) {
    records.forEach(function (record) {
      if (record.attributeName !== 'class') return;
      if (pending.indexOf(record.target) < 0) pending.push(record.target);
    });
    if (scheduled || !pending.length) return;
    scheduled = true;
    setTimeout(flush, 0);
  });

  // 同一轮里可能连续开关，统一按最终状态处理一次
  function flush() {
    scheduled = false;
    var list = pending.slice();
    pending.length = 0;
    if (reduceMotion) return;
    list.forEach(handle);
  }

  function handle(el) {
    if (!el.classList) return;
    if (!el.classList.contains('hidden')) {
      if (!el.__closing) return;
      clearTimeout(el.__closeTimer);
      el.__closing = false;
      paused(function () { el.classList.remove('is-closing'); });
      return;
    }
    if (el.__closing || el.classList.contains('is-closing')) return;
    el.__closing = true;
    paused(function () {
      el.classList.remove('hidden');
      el.classList.add('is-closing');
    });
    el.__closeTimer = setTimeout(function () {
      paused(function () {
        el.classList.remove('is-closing');
        el.classList.add('hidden');
      });
      el.__closing = false;
    }, 160);
  }

  function observeAll() {
    observer.disconnect();
    observed = Array.prototype.slice.call(document.querySelectorAll(SELECTOR));
    observed.forEach(function (el) {
      observer.observe(el, { attributes: true, attributeFilter: ['class'] });
    });
  }

  // 自己改 class 时暂停观察，避免递归触发
  function paused(fn) {
    observer.disconnect();
    try { fn(); } finally { observeAll(); }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', observeAll);
  } else {
    observeAll();
  }
})();

// ── Category Modal ────────────────────────
function showAddCategory() {
  document.getElementById('category-modal').classList.remove('hidden');
  document.getElementById('new-cat-name').value = '';
  selectedColor = COLORS[0];
  renderColorPicker();
  document.getElementById('new-cat-name').focus();
}

function hideCategoryModal() {
  document.getElementById('category-modal').classList.add('hidden');
}

function renderColorPicker() {
  const container = document.getElementById('color-picker');
  container.innerHTML = COLORS.map(c =>
    `<button type="button" onclick="selectColor('${c}')" class="w-10 h-10 rounded-full transition-all btn-jelly flex items-center justify-center shadow-md hover:scale-110 hover:shadow-xl" style="background:${c}; box-shadow: 0 2px 8px ${c}66, 0 0 16px ${c}33">${
      selectedColor === c ? '<svg class="w-5 h-5 text-white drop-shadow" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>' : ''
    }</button>`
  ).join('');
}

function selectColor(c) { selectedColor = c; renderColorPicker(); }

async function confirmAddCategory() {
  const name = document.getElementById('new-cat-name').value.trim();
  if (!name) { toast('请输入分类名称'); return; }
  await addCategory(name, selectedColor);
  hideCategoryModal();
  toast('分类已创建');
  await refreshAll();
}

// ── Category Management ───────────────────
async function renderCategories() {
  const cats = await getCategories();
  const files = await getFiles();
  const container = document.getElementById('categories-list');
  if (cats.length === 0) {
    container.innerHTML = '<div class="text-center text-gray-400 py-12 text-sm col-span-full">还没有分类，点击上方按钮创建</div>';
    return;
  }
  container.innerHTML = cats.map(c => {
    const count = files.filter(f => f.categoryId === c.id).length;
    return `<div class="rounded-[20px] p-4 flex items-center gap-3 cursor-pointer shadow-sm card-hover" style="background:${c.color}; color:#fff;" onclick="goToCategory(${c.id})">
      <div class="flex-1 min-w-0">
        <p class="font-semibold text-sm" style="color:#fff;">${esc(c.name)}</p>
        <p class="text-xs" style="color:rgba(255,255,255,0.75);">${count} 份资料</p>
      </div>
      <button onclick="event.stopPropagation();removeCategory(${c.id})" class="icon-btn-del cat-card-del" title="删除分类"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>
    </div>`;
  }).join('');
}

function goToCategory(catId) {
  currentFilterCat = catId;
  switchTab('files');
}

async function removeCategory(id) {
  const files = await getFiles(id);
  if (files.length > 0) {
    if (!await confirmDialog('该分类下有 ' + files.length + ' 份资料，删除分类会同时删除这些资料。确定删除？')) return;
    for (const f of files) await deleteFile(f.id);
  }
  await deleteCategory(id);
  toast('分类已删除');
  await refreshAll();
}

// ── File List ─────────────────────────────
async function renderFiles() {
  var id = ++_rfId;
  var catFilter = currentFilterCat;
  const files = await getFiles(catFilter);
  if (id !== _rfId) return;
  const search = (document.getElementById('file-search')?.value || '').toLowerCase();
  const filtered = files.filter(f => f.name.toLowerCase().includes(search));
  const container = document.getElementById('files-list');
  if (filtered.length === 0) {
    container.innerHTML = '<div class="text-center text-gray-400 py-12 text-sm col-span-full">还没有上传资料</div>';
    return;
  }
  container.innerHTML = filtered.sort((a,b) => b.createdAt - a.createdAt).map(f => {
    var icon = getFileIcon(f.type, f.name);
    var sizeStr = f.size > 1024*1024 ? (f.size/(1024*1024)).toFixed(1)+'MB' : (f.size/1024).toFixed(0)+'KB';
    return `<div class="theme-card rounded-[20px] p-4 flex items-center gap-3 card-hover cursor-pointer" onclick="previewFile(${f.id})">
      <span class="text-2xl shrink-0">${icon}</span>
      <div class="flex-1 min-w-0">
        <span id="fname-${f.id}" class="font-medium text-sm truncate block" style="color: var(--card-text);">${esc(f.name)}</span>
        <p class="text-xs" style="color: var(--card-subtext);">${sizeStr}，${new Date(f.createdAt).toLocaleDateString('zh-CN')}</p>
      </div>
      <button onclick="event.stopPropagation();startRename(${f.id})" class="icon-btn-edit shrink-0" title="重命名"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg></button>
      <button onclick="event.stopPropagation();removeFile(${f.id})" class="icon-btn-del shrink-0" title="删除"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>
    </div>`;
  }).join('');
}

function filterFiles(catId) {
  currentFilterCat = catId;
  document.querySelectorAll('.cat-filter-btn').forEach(b => {
    var matchAll = catId === null && b.dataset.cat === 'all';
    var matchCat = catId !== null && Number(b.dataset.cat) === catId;
    b.className = b.className.replace(/btn-gradient|shadow-md|text-white|bg-gray-100|text-gray-600|font-semibold/g,'');
    if (matchAll || matchCat) {
      b.classList.add('btn-gradient','shadow-md','text-white','font-semibold');
    } else {
      b.classList.add('bg-gray-100','text-gray-600','font-medium');
    }
  });
  renderFiles();
}

async function renderCategoryFilter() {
  const cats = await getCategories();
  const bar = document.getElementById('category-filter-bar');
  const files = await getFiles();
  bar.innerHTML = `<button onclick="filterFiles(null)" class="cat-filter-btn shrink-0 px-4 py-1.5 rounded-full text-sm font-semibold btn-jelly transition-all ${currentFilterCat === null ? 'text-white btn-gradient shadow-md' : 'font-medium bg-gray-100 text-gray-600'}" data-cat="all">全部 (${files.length})</button>` +
    cats.map(c => {
      const count = files.filter(f => f.categoryId === c.id).length;
      const isActive = currentFilterCat === c.id;
      return `<button onclick="filterFiles(${c.id})" class="cat-filter-btn shrink-0 px-4 py-1.5 rounded-full text-sm btn-jelly transition-transform ${isActive ? 'font-semibold text-white btn-gradient shadow-md' : 'font-medium bg-gray-100 text-gray-600'}" data-cat="${c.id}">${esc(c.name)} (${count})</button>`;
    }).join('');
}

async function removeFile(id) {
  if (!await confirmDialog('确定删除这份资料？')) return;
  await deleteFile(id);
  toast('资料已删除');
  await refreshAll();
  if (previewFileId === id) closePreview();
}

// ── Rename ─────────────────────────────────
function startRename(id) {
  var el = document.getElementById('fname-' + id);
  if (!el || el.querySelector('input')) return;
  var oldName = el.textContent;
  el.innerHTML = '<input id="rename-input-' + id + '" value="' + esc(oldName) + '" class="w-full text-sm font-medium rounded-[10px] px-2 py-0.5 outline-none border border-primary-500" style="background: rgba(128,128,128,0.18); color: var(--card-text);">';
  var inp = document.getElementById('rename-input-' + id);
  inp.focus();
  inp.select();
  inp.addEventListener('blur', function() { finishRename(id); });
  inp.addEventListener('keydown', function(e) { if (e.key === 'Enter') { e.preventDefault(); finishRename(id); } });
}

async function finishRename(id) {
  var inp = document.getElementById('rename-input-' + id);
  if (!inp) return;
  var newName = inp.value.trim();
  if (!newName) {
    toast('文件名不能为空');
    inp.focus();
    return;
  }
  try {
    await updateFileName(id, newName);
    toast('已重命名');
    await refreshAll();
  } catch(e) {
    toast('重命名失败: ' + (e && e.message ? e.message : ''));
  }
}

// ── Zoom ───────────────────────────────────
function onZoomInput(el) {
  var v = parseInt(el.value);
  if (isNaN(v)) { el.value = Math.round(zoomLevel * 100); return; }
  v = Math.max(25, Math.min(300, v));
  zoomLevel = v / 100;
  el.value = v;
  applyZoom();
}

function setZoom(val) {
  zoomLevel = val;
  var inp = document.getElementById('zoom-input');
  if (inp) inp.value = Math.round(zoomLevel * 100);
  applyZoom();
}

function resetZoom() { setZoom(1); }

function updateZoomIndicator() {
  var inp = document.getElementById('zoom-input');
  if (inp) inp.value = Math.round(zoomLevel * 100);
}

function applyZoom() {
  updateZoomIndicator();
  var content = document.getElementById('preview-content');
  if (!content) return;
  var docTarget = content.querySelector('.word-preview') || content.querySelector('.excel-preview');
  if (docTarget) {
    var oldZoom = parseFloat(docTarget.style.zoom) || 1;
    docTarget.style.zoom = zoomLevel;
    if (oldZoom !== zoomLevel) {
      var ratio = zoomLevel / oldZoom;
      var cx = content.clientWidth / 2;
      var cy = content.clientHeight / 2;
      content.scrollLeft = (content.scrollLeft + cx) * ratio - cx;
      content.scrollTop = (content.scrollTop + cy) * ratio - cy;
    }
  } else if (pdfDoc) {
    renderPdfPage(pdfCurrentPage);
  } else {
    var img = content.querySelector('img');
    if (img) {
      var imgStage = img.closest('.ink-stage') || img;
      imgStage.style.transform = 'scale(' + zoomLevel + ')';
      imgStage.style.transformOrigin = 'center center';
      imgStage.style.transition = 'transform 0.15s ease';
    }
  }
}

// Mouse wheel zoom (desktop)
function onWheelZoom(e) {
  if (!e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    var delta = e.deltaY > 0 ? -0.05 : 0.05;
    setZoom(Math.max(0.25, Math.min(3, zoomLevel + delta)));
  }
}

// Pinch-to-zoom (mobile) + 单指左右/上下滑动翻页
function onPreviewTouchStart(e) {
  if (e.touches.length === 2) {
    e.preventDefault();
    previewSwipe = null;
    pinchDist0 = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    pinchZoom0 = zoomLevel;
    return;
  }
  if (e.touches.length === 1) {
    var t = e.touches[0];
    previewSwipe = { x: t.clientX, y: t.clientY, t: Date.now() };
  }
}
function onPreviewTouchMove(e) {
  if (e.touches.length === 2 && pinchDist0 > 0) {
    e.preventDefault();
    var dist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    var raw = pinchZoom0 * (dist / pinchDist0);
    setZoom(Math.max(0.25, Math.min(3, raw)));
  }
}
function onPreviewTouchEnd(e) {
  if (e.touches.length < 2) {
    pinchDist0 = 0;
  }
  if (window.Ink && Ink.touchDrawActive()) { previewSwipe = null; return; }
  if (!previewSwipe) return;
  if (e.touches.length > 0) return;
  var t = e.changedTouches && e.changedTouches[0];
  var s = previewSwipe;
  previewSwipe = null;
  if (!t || previewPager.total < 2) return;
  var dx = t.clientX - s.x;
  var dy = t.clientY - s.y;
  if (Date.now() - s.t > 900) return;
  var adx = Math.abs(dx), ady = Math.abs(dy);
  if (adx < 50 && ady < 50) return;
  var content = document.getElementById('preview-content');
  if (!content) return;
  if (adx >= ady) {
    // 放大后可以横向滚动时，滑动交给滚动，不翻页
    if (content.scrollWidth > content.clientWidth + 4) return;
    if (dx < 0) previewNextPage(); else previewPrevPage();
  } else {
    // 页面内容可上下滚动时，纵向滑动保留给滚动
    if (content.scrollHeight > content.clientHeight + 4) return;
    if (dy < 0) previewNextPage(); else previewPrevPage();
  }
}

// ── Upload ────────────────────────────────
function onFileSelected(input) {
  const file = input.files[0];
  if (!file) return;

  // Validate file type
  var ext = file.name.toLowerCase().split('.').pop();
  var supported = ['pdf','doc','docx','ppt','pptx','xls','xlsx','jpg','jpeg','png','gif','webp','bmp'];
  var isImage = file.type.startsWith('image/');
  if (supported.indexOf(ext) === -1 && !isImage) {
    toast('不支持的文件格式 (.{})'.replace('{}', ext));
    input.value = '';
    return;
  }
  selectedFile = file;
  document.getElementById('selected-file-info').classList.remove('hidden');
  document.getElementById('selected-file-name').textContent = file.name;
  const size = file.size > 1024*1024 ? (file.size/(1024*1024)).toFixed(1)+'MB' : (file.size/1024).toFixed(0)+'KB';
  document.getElementById('selected-file-size').textContent = size;
  document.getElementById('selected-file-icon').textContent = getFileIcon(file.type, file.name);
  updateUploadBtn();
}

function clearSelectedFile() {
  selectedFile = null;
  document.getElementById('file-input').value = '';
  document.getElementById('selected-file-info').classList.add('hidden');
  updateUploadBtn();
}

function selectUploadCategory(catId) {
  selectedUploadCat = catId;
  document.querySelectorAll('.upload-cat-option').forEach(el => {
    var sel = Number(el.dataset.cat) === catId;
    el.classList.toggle('ring-2', sel);
    el.classList.toggle('ring-gray-400', sel);
    el.style.transform = sel ? 'scale(1.02)' : '';
  });
  updateUploadBtn();
}

function updateUploadBtn() {
  const btn = document.getElementById('upload-btn');
  if (selectedFile && selectedUploadCat !== null) {
    btn.disabled = false;
    btn.classList.remove('bg-gray-300');
    btn.classList.add('btn-gradient','shadow-lg');
  } else {
    btn.disabled = true;
    btn.className = btn.className.replace('btn-gradient','').replace('shadow-lg','');
    btn.classList.add('bg-gray-300');
  }
}

async function renderUploadCategories() {
  const cats = await getCategories();
  const container = document.getElementById('upload-category-list');
  if (cats.length === 0) {
    container.innerHTML = '<div class="text-center text-gray-400 py-4 text-sm col-span-full">请先到"分类"页面创建分类</div>';
    return;
  }
  container.innerHTML = cats.map(c => `<div onclick="selectUploadCategory(${c.id})" class="upload-cat-option theme-card rounded-[20px] p-3 flex items-center gap-3 card-hover cursor-pointer transition-all" data-cat="${c.id}">
    <span class="cat-color" style="background:${c.color}"></span>
    <span class="text-sm font-medium" style="color: var(--card-text);">${esc(c.name)}</span>
  </div>`).join('');
}

async function uploadFile() {
  const btn = document.getElementById('upload-btn');

  try {
    if (!selectedFile) { toast('❌ 未选择文件'); return; }
    if (selectedUploadCat === null || selectedUploadCat === undefined) {
      toast('❌ 未选择分类'); return;
    }
    if (selectedFile.size > 100 * 1024 * 1024) { toast('❌ 文件不能超过100MB'); return; }

    btn.disabled = true;
    btn.textContent = '读取中...';
    toast('⏳ 正在读取文件...');

    const arrayBuffer = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('读取失败'));
      reader.readAsArrayBuffer(selectedFile);
    });

    btn.textContent = '保存中...';
    toast('⏳ 正在保存到本地...');

    const id = await dbOp('files', 'readwrite', function(store) {
      return store.add({
        name: selectedFile.name,
        categoryId: selectedUploadCat,
        type: selectedFile.type || 'application/octet-stream',
        data: arrayBuffer,
        size: selectedFile.size,
        createdAt: Date.now()
      });
    });

    toast('✅ 上传成功！id=' + id);
    clearSelectedFile();
    selectedUploadCat = null;
    document.querySelectorAll('.upload-cat-option').forEach(el => { el.classList.remove('ring-2','ring-gray-400'); el.style.transform = ''; });
    updateUploadBtn();
    btn.textContent = '上传资料';
    await refreshAll();

  } catch (e) {
    console.error('Upload error:', e);
    toast('❌ 失败: ' + (e && e.message ? e.message : String(e)));
    btn.disabled = false;
    btn.textContent = '上传资料';
  }
}

// ── Preview ───────────────────────────────
async function previewFile(id) {
  previewFileId = id;
  var file = await getFileById(id);
  if (!file) return;
  if (window.Ink) Ink.detach();
  noteMode = false;
  document.getElementById('preview-overlay').classList.remove('hidden');
  document.getElementById('preview-title').textContent = file.name;
  document.getElementById('preview-controls').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  previewPager = { kind: '', total: 0, index: 0 };
  wordPages = [];
  pptSlides = [];
  setZoom(1);
  setPreviewPager(0);
  resetPreviewNoteControls();

  var cat = getFileCategory(file.type, file.name);
  previewCat = cat;
  var canAnnotate = cat === 'pdf' || cat === 'image';
  var noteBtn = document.getElementById('btn-note-mode');
  var exportBtn = document.getElementById('btn-export-pdf');
  if (noteBtn) noteBtn.classList.toggle('hidden', !canAnnotate);
  if (exportBtn) exportBtn.classList.toggle('hidden', !canAnnotate);
  if (canAnnotate) {
    var inkBar = document.getElementById('preview-ink-toolbar');
    if (inkBar) inkBar.innerHTML = Ink.toolbarHtml();
  }

  if (cat === 'pdf') {
    await renderPdf(file.data);
  } else if (cat === 'word') {
    renderWord(file.data, file.name);
  } else if (cat === 'excel') {
    renderExcel(file.data, file.name);
  } else if (cat === 'ppt') {
    renderPpt(file.data, file.name);
  } else {
    renderImage(file.data, file.type);
  }
}

function isTabletLayout() {
  return window.innerWidth >= 768;
}

function resetPreviewNoteControls() {
  var tb = document.getElementById('preview-ink-toolbar');
  var btn = document.getElementById('btn-note-mode');
  if (tb) tb.classList.add('hidden');
  if (btn) {
    btn.classList.remove('is-active');
    btn.textContent = '批注';
  }
  if (window.Ink) {
    Ink.setEnabled(false);
    Ink.setAllowTouch(false);
  }
}

function toggleNoteMode() {
  if (previewCat !== 'pdf' && previewCat !== 'image') {
    toast('当前格式暂不支持手写批注');
    return;
  }
  noteMode = !noteMode;
  var tb = document.getElementById('preview-ink-toolbar');
  var btn = document.getElementById('btn-note-mode');
  if (tb) tb.classList.toggle('hidden', !noteMode);
  if (btn) {
    btn.classList.toggle('is-active', noteMode);
    btn.textContent = noteMode ? '完成' : '批注';
  }
  if (window.Ink) {
    Ink.setEnabled(noteMode);
    // 平板：笔写、手指翻页；手机：进入批注后手指书写（查看为主，一般不会进）
    Ink.setAllowTouch(noteMode && !isTabletLayout());
    Ink.syncToolbars();
  }
  if (noteMode && !isTabletLayout()) toast('手指书写模式已开启，点「完成」退出');
}

function makeInkOverlay(parent, cssW, cssH) {
  var overlay = document.createElement('canvas');
  overlay.className = 'ink-overlay';
  overlay.style.position = 'absolute';
  overlay.style.left = '0';
  overlay.style.top = '0';
  overlay.style.borderRadius = '4px';
  parent.appendChild(overlay);
  return overlay;
}

async function attachDocInk(overlay, cssW, cssH, pageIndex) {
  if (!window.Ink || previewFileId === null) return;
  var key = 'doc:' + previewFileId + ':' + pageIndex;
  var row = null;
  try { row = await getInkPage(key); } catch (e) { /* ignore */ }
  if (!overlay.isConnected) return; // 页面已经切走
  Ink.attach(overlay, {
    cssW: cssW,
    cssH: cssH,
    strokes: row ? (row.strokes || []) : [],
    onChange: function (strokes) {
      putInkPage(key, strokes).catch(function () { /* ignore */ });
    }
  });
  Ink.setEnabled(noteMode);
  Ink.setAllowTouch(noteMode && !isTabletLayout());
  Ink.syncToolbars();
}

async function exportPreviewPdf() {
  if (!previewFileId || (previewCat !== 'pdf' && previewCat !== 'image')) return;
  if (previewExporting) return;
  previewExporting = true;
  try {
    toast('正在生成 PDF…');
    var file = await getFileById(previewFileId);
    if (!file) return;
    var canvases = [];
    if (previewCat === 'pdf') {
      if (!pdfDoc) { toast('PDF 还没加载完成'); return; }
      for (var i = 1; i <= pdfDoc.numPages; i++) {
        var page = await pdfDoc.getPage(i);
        var vp1 = page.getViewport({ scale: 1 });
        var scale = 1400 / vp1.width;
        var vp = page.getViewport({ scale: scale });
        var c = document.createElement('canvas');
        c.width = Math.round(vp.width);
        c.height = Math.round(vp.height);
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        var row = await getInkPage('doc:' + previewFileId + ':' + (i - 1));
        if (row && row.strokes && row.strokes.length) {
          Ink.drawStrokesOnto(ctx, row.strokes, c.width, c.height);
        }
        canvases.push(c);
      }
    } else {
      var blob = new Blob([file.data], { type: file.type });
      var url = URL.createObjectURL(blob);
      var img = await new Promise(function (resolve, reject) {
        var im = new Image();
        im.onload = function () { resolve(im); };
        im.onerror = function () { reject(new Error('图片加载失败')); };
        im.src = url;
      });
      var maxSide = 2000;
      var sc = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      var cw = Math.max(1, Math.round((img.naturalWidth || 1) * sc));
      var ch = Math.max(1, Math.round((img.naturalHeight || 1) * sc));
      var c2 = document.createElement('canvas');
      c2.width = cw;
      c2.height = ch;
      var ctx2 = c2.getContext('2d');
      ctx2.fillStyle = '#ffffff';
      ctx2.fillRect(0, 0, cw, ch);
      ctx2.drawImage(img, 0, 0, cw, ch);
      URL.revokeObjectURL(url);
      var row2 = await getInkPage('doc:' + previewFileId + ':0');
      if (row2 && row2.strokes && row2.strokes.length) {
        Ink.drawStrokesOnto(ctx2, row2.strokes, cw, ch);
      }
      canvases.push(c2);
    }
    var baseName = (file.name || '资料').replace(/\.[^.]+$/, '');
    var res = await Ink.savePdfFromCanvases(canvases, baseName + '-批注.pdf');
    if (res === 'browser') toast('已导出 PDF');
  } catch (e) {
    console.error('导出 PDF 失败', e);
    toast('导出失败：' + (e && e.message ? e.message : '未知错误'));
  } finally {
    previewExporting = false;
  }
}

window.onFileSaved = function (ok, msg) {
  if (ok) toast((window.__savedFileLabel || '文件') + ' 已保存');
  else if (msg) toast(msg);
  else toast('未保存');
};

function setPreviewPager(total, index) {
  previewPager.total = total || 0;
  previewPager.index = index || 0;
  var show = previewPager.total > 1;
  var prev = document.getElementById('btn-prev-page');
  var next = document.getElementById('btn-next-page');
  var ind = document.getElementById('pdf-page-indicator');
  var sep = document.getElementById('ctl-sep');
  if (prev) prev.classList.toggle('hidden', !show);
  if (next) next.classList.toggle('hidden', !show);
  if (ind) ind.style.display = show ? '' : 'none';
  if (sep) sep.style.display = show ? '' : 'none';
  updatePagerIndicator();
}

function updatePagerIndicator() {
  var ind = document.getElementById('pdf-page-indicator');
  if (!ind) return;
  ind.textContent = previewPager.total ? ((previewPager.index + 1) + '/' + previewPager.total) : '';
}

function previewNextPage() {
  previewGoPage(previewPager.index + 1);
}

function previewPrevPage() {
  previewGoPage(previewPager.index - 1);
}

function previewGoPage(idx) {
  if (!previewPager.total) return;
  if (idx < 0) idx = 0;
  if (idx > previewPager.total - 1) idx = previewPager.total - 1;
  if (idx === previewPager.index && previewPager.kind !== 'pdf') return;
  if (previewPager.kind === 'pdf') {
    if (idx === pdfCurrentPage - 1) return;
    pdfCurrentPage = idx + 1;
    renderPdfPage(idx + 1);
  } else if (previewPager.kind === 'word') {
    renderWordPage(idx);
  } else if (previewPager.kind === 'ppt') {
    renderPptSlide(idx);
  }
  previewPager.index = idx;
  updatePagerIndicator();
  var content = document.getElementById('preview-content');
  if (content) { content.scrollTop = 0; content.scrollLeft = 0; }
}

async function renderPdf(data) {
  document.getElementById('preview-content').innerHTML = '<div class="text-white text-sm">加载中...</div>';
  pdfCurrentPage = 1;
  try {
    pdfDoc = await pdfjsLib.getDocument({ data }).promise;
    previewPager.kind = 'pdf';
    previewPager.total = pdfDoc.numPages;
    previewPager.index = 0;
    await renderPdfPage(1);
    setPreviewPager(pdfDoc.numPages, 0);
  } catch (e) {
    document.getElementById('preview-content').innerHTML = '<div class="text-red-400 text-sm">PDF 加载失败</div>';
  }
}

async function renderPdfPage(pageNum) {
  if (!pdfDoc) return;
  var page = await pdfDoc.getPage(pageNum);
  var container = document.getElementById('preview-content');
  var maxW = container.clientWidth - 32;
  var maxH = window.innerHeight * 0.75;
  pdfBaseScale = maxW / page.getViewport({ scale: 1 }).width;
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var viewport = page.getViewport({ scale: pdfBaseScale * zoomLevel * dpr });

  var displayW = viewport.width / dpr;
  var displayH = viewport.height / dpr;

  // 默认缩放时适配屏幕；放大后允许溢出滚动
  if (zoomLevel <= 1.01) {
    if (displayW > maxW || displayH > maxH) {
      var fit = Math.min(maxW / displayW, maxH / displayH);
      displayW = Math.floor(displayW * fit);
      displayH = Math.floor(displayH * fit);
    }
  }

  var canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  canvas.style.width = displayW + 'px';
  canvas.style.height = displayH + 'px';
  canvas.style.borderRadius = '4px';
  var ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport: viewport }).promise;

  container.innerHTML = '';
  var stage = document.createElement('div');
  stage.className = 'ink-stage';
  stage.style.cssText = 'position:relative;display:inline-block;line-height:0;';
  canvas.style.display = 'block';
  stage.appendChild(canvas);
  var overlay = makeInkOverlay(stage, displayW, displayH);
  container.appendChild(stage);
  pdfCurrentPage = pageNum;
  updatePdfIndicator();
  attachDocInk(overlay, displayW, displayH, pageNum - 1);
}

function updatePdfIndicator() {
  if (previewPager.kind === 'pdf') {
    previewPager.index = Math.max(0, pdfCurrentPage - 1);
    updatePagerIndicator();
  }
}

function prevPdfPage() {
  previewPrevPage();
}
function nextPdfPage() {
  previewNextPage();
}

function renderImage(data, type) {
  var blob = new Blob([data], { type: type });
  var url = URL.createObjectURL(blob);
  var container = document.getElementById('preview-content');
  container.innerHTML = '';
  var maxW = Math.max(160, container.clientWidth - 24);
  var maxH = Math.max(160, container.clientHeight - 24);
  var stage = document.createElement('div');
  stage.className = 'ink-stage';
  stage.style.cssText = 'position:relative;display:inline-block;line-height:0;transition:transform 0.15s ease;transform:scale(1);transform-origin:center center;';
  var img = document.createElement('img');
  img.alt = 'preview';
  img.style.cssText = 'display:block;border-radius:10px;max-width:' + maxW + 'px;max-height:' + maxH + 'px;width:auto;height:auto;';
  img.onload = function () {
    var w = img.clientWidth, h = img.clientHeight;
    if (!w || !h) return;
    var overlay = makeInkOverlay(stage, w, h);
    attachDocInk(overlay, w, h, 0);
  };
  img.src = url;
  stage.appendChild(img);
  container.appendChild(stage);
  previewPager.kind = 'image';
  previewPager.total = 1;
  previewPager.index = 0;
  setPreviewPager(1, 0);
}

async function renderWord(data, name) {
  var container = document.getElementById('preview-content');
  container.innerHTML = '<div class="text-white text-sm">正在加载 Word 预览组件...</div>';
  var ext = (name || '').toLowerCase().split('.').pop();
  if (ext !== 'docx') {
    container.innerHTML = '<div class="bg-white rounded-[20px] p-6 max-w-lg mx-auto text-center"><p class="text-gray-600 text-sm">.doc 格式无法直接在浏览器中预览</p><p class="text-gray-400 text-xs mt-2">请用 Word 打开后另存为 .docx 格式再上传</p></div>';
    return;
  }
  try {
    await loadScript('js/mammoth.browser.min.js');
    var arr = new Uint8Array(data);
    mammoth.convertToHtml({ arrayBuffer: arr.buffer }, {
      styleMap: [
        "p[style-name='Heading 1'] => h2:fresh",
        "p[style-name='Heading 2'] => h3:fresh",
        "p[style-name='Heading 3'] => h4:fresh",
        "r[style-name='Strong'] => strong",
        "r[style-name='Emphasis'] => em"
      ]
    }).then(function(result) {
      container.innerHTML = '<div class="doc-paper rounded-[20px] p-4 md:p-6 max-w-3xl mx-auto word-preview" id="word-paper" style="zoom:' + zoomLevel + '"></div>';
      var paper = document.getElementById('word-paper');
      if (paper) {
        paper.innerHTML = result.value || '';
        paginateWord(paper);
      }
      previewPager.kind = 'word';
      previewPager.total = wordPages.length;
      previewPager.index = 0;
      renderWordPage(0);
      setPreviewPager(wordPages.length, 0);
      if (result.messages && result.messages.length > 0) {
        console.warn('Mammoth warnings:', result.messages);
      }
    }).catch(function(err) {
      container.innerHTML = '<div class="bg-white rounded-[20px] p-6 max-w-lg mx-auto text-center"><p class="text-red-500 text-sm">Word 解析失败</p><p class="text-gray-400 text-xs mt-2">' + esc(String(err)) + '</p></div>';
    });
  } catch (e) {
    container.innerHTML = '<div class="bg-white rounded-[20px] p-6 max-w-lg mx-auto text-center"><p class="text-red-500 text-sm">Word 解析失败</p><p class="text-gray-400 text-xs mt-2">' + esc(String(e)) + '</p></div>';
  }
}

// 按可视高度把 Word 内容切成若干页，返回每页 HTML
function paginateWord(paper) {
  var container = document.getElementById('preview-content');
  var nodes = Array.prototype.slice.call(paper.childNodes);
  paper.innerHTML = '';
  wordPages = [];
  var cs = getComputedStyle(container);
  var pcs = getComputedStyle(paper);
  var padV = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
    + (parseFloat(pcs.paddingTop) || 0) + (parseFloat(pcs.paddingBottom) || 0);
  var avail = (container.clientHeight || 600) - padV - 6;
  if (avail < 160) avail = Math.max(200, (window.innerHeight || 600) * 0.6);
  var cur = document.createElement('div');
  cur.className = 'word-page';
  paper.appendChild(cur);
  nodes.forEach(function(node) {
    if (node.nodeType === 3 && !node.textContent.trim()) return;
    cur.appendChild(node);
    if (cur.offsetHeight > avail && cur.childNodes.length > 1) {
      var last = cur.lastChild;
      cur.removeChild(last);
      cur = document.createElement('div');
      cur.className = 'word-page';
      paper.appendChild(cur);
      cur.appendChild(last);
    }
  });
  var pageEls = paper.querySelectorAll('.word-page');
  for (var i = 0; i < pageEls.length; i++) wordPages.push(pageEls[i].innerHTML);
  if (!wordPages.length) wordPages.push('<p>（空白文档）</p>');
}

function renderWordPage(idx) {
  var container = document.getElementById('preview-content');
  var paper = document.getElementById('word-paper');
  if (!paper) return;
  paper.innerHTML = wordPages[idx] || '';
  previewPager.index = idx;
  updatePagerIndicator();
}

// ── PPT 预览（.pptx 文本）──────────────────
async function renderPpt(data, name) {
  var container = document.getElementById('preview-content');
  container.innerHTML = '<div class="text-white text-sm">正在加载 PPT 预览组件...</div>';
  var ext = (name || '').toLowerCase().split('.').pop();
  if (ext !== 'pptx') {
    container.innerHTML = '<div class="bg-white rounded-[20px] p-6 max-w-lg mx-auto text-center"><p class="text-gray-600 text-sm">.ppt 格式无法直接预览</p><p class="text-gray-400 text-xs mt-2">请用 PowerPoint 打开后另存为 .pptx 格式再上传</p></div>';
    return;
  }
  try {
    var zip = unzipIndex(data);
    pptSlides = await extractPptSlides(zip);
    if (!pptSlides.length) {
      container.innerHTML = '<div class="bg-white rounded-[20px] p-6 max-w-lg mx-auto text-center"><p class="text-gray-600 text-sm">没有找到 PPT 文字内容</p></div>';
      return;
    }
    previewPager.kind = 'ppt';
    previewPager.total = pptSlides.length;
    previewPager.index = 0;
    renderPptSlide(0);
    setPreviewPager(pptSlides.length, 0);
  } catch (e) {
    container.innerHTML = '<div class="bg-white rounded-[20px] p-6 max-w-lg mx-auto text-center"><p class="text-red-500 text-sm">PPT 解析失败</p><p class="text-gray-400 text-xs mt-2">' + esc(String(e)) + '</p></div>';
  }
}

// 最小 ZIP 读取：只用于从 pptx 中取幻灯片 XML，解压走系统自带的 DecompressionStream
function unzipIndex(buf) {
  var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  var eocd = -1;
  for (var i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 PPT 文件');
  var count = dv.getUint16(eocd + 10, true);
  var p = dv.getUint32(eocd + 16, true);
  var map = {};
  var td = new TextDecoder('utf-8');
  for (var n = 0; n < count; n++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) break;
    var method = dv.getUint16(p + 10, true);
    var compSize = dv.getUint32(p + 20, true);
    var nameLen = dv.getUint16(p + 28, true);
    var extraLen = dv.getUint16(p + 30, true);
    var commentLen = dv.getUint16(p + 32, true);
    var localOff = dv.getUint32(p + 42, true);
    var name = td.decode(u8.subarray(p + 46, p + 46 + nameLen));
    map[name] = { method: method, compSize: compSize, localOff: localOff };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { u8: u8, dv: dv, map: map };
}

async function unzipText(zip, name) {
  var e = zip.map[name];
  if (!e) return null;
  var p = e.localOff;
  if (zip.dv.getUint32(p, true) !== 0x04034b50) throw new Error('PPT 文件损坏');
  var nameLen = zip.dv.getUint16(p + 26, true);
  var extraLen = zip.dv.getUint16(p + 28, true);
  var start = p + 30 + nameLen + extraLen;
  var data = zip.u8.subarray(start, start + e.compSize);
  var td = new TextDecoder('utf-8');
  if (e.method === 0) return td.decode(data);
  if (e.method === 8) {
    if (typeof DecompressionStream === 'undefined') throw new Error('当前系统不支持 PPT 预览');
    var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return td.decode(new Uint8Array(await new Response(stream).arrayBuffer()));
  }
  throw new Error('不支持的压缩格式');
}

async function extractPptSlides(zip) {
  var order = [];
  try {
    var presXml = await unzipText(zip, 'ppt/presentation.xml');
    var relsXml = await unzipText(zip, 'ppt/_rels/presentation.xml.rels');
    if (presXml && relsXml) {
      var map = {};
      var re = /<Relationship\b[^>]*>/g, m;
      while ((m = re.exec(relsXml))) {
        var id = (m[0].match(/\bId="([^"]+)"/) || [])[1];
        var target = (m[0].match(/\bTarget="([^"]+)"/) || [])[1];
        if (id && target) map[id] = target;
      }
      var re2 = /<p:sldId\b[^>]*>/g, m2;
      while ((m2 = re2.exec(presXml))) {
        var rid = (m2[0].match(/\br:id="([^"]+)"/) || [])[1];
        var t = rid && map[rid];
        if (!t) continue;
        if (t.charAt(0) === '/') t = t.slice(1);
        else t = 'ppt/' + t.replace(/^\.\//, '');
        order.push(t);
      }
    }
  } catch (e) { /* 回退到按文件名排序 */ }
  if (!order.length) {
    Object.keys(zip.map).forEach(function(path) {
      if (/^ppt\/slides\/slide\d+\.xml$/.test(path)) order.push(path);
    });
    order.sort(function(a, b) {
      var na = parseInt((a.match(/(\d+)\.xml$/) || [0, 0])[1], 10);
      var nb = parseInt((b.match(/(\d+)\.xml$/) || [0, 0])[1], 10);
      return na - nb;
    });
  }
  var slides = [];
  for (var i = 0; i < order.length; i++) {
    var xml = await unzipText(zip, order[i]);
    if (!xml) continue;
    slides.push({ lines: pptXmlLines(xml) });
  }
  return slides;
}

function pptXmlDecode(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function pptXmlLines(xml) {
  var lines = [];
  var paras = String(xml).split('</a:p>');
  paras.forEach(function(chunk) {
    var texts = [], re = /<a:t[^>]*>([\s\S]*?)<\/a:t>/g, m;
    while ((m = re.exec(chunk))) texts.push(pptXmlDecode(m[1]));
    var line = texts.join('').trim();
    if (line) lines.push(line);
  });
  return lines;
}

function renderPptSlide(idx) {
  var container = document.getElementById('preview-content');
  var slide = pptSlides[idx] || { lines: [] };
  var body = slide.lines.length
    ? slide.lines.map(function(l) { return '<p>' + esc(l) + '</p>'; }).join('')
    : '<p>（此页没有文字）</p>';
  container.innerHTML = '<div class="doc-paper rounded-[20px] p-5 md:p-7 max-w-3xl mx-auto word-preview" id="ppt-paper" style="zoom:' + zoomLevel + '">'
    + '<p class="text-[11px] mb-2" style="color: #9ca3af;">第 ' + (idx + 1) + ' 页</p>'
    + body
    + '</div>';
  previewPager.index = idx;
  updatePagerIndicator();
}

async function renderExcel(data, name) {
  var container = document.getElementById('preview-content');
  container.innerHTML = '<div class="text-white text-sm">正在加载 Excel 预览组件...</div>';
  try {
    await loadScript('js/xlsx.full.min.js');
    var arr = new Uint8Array(data);
    var wb = XLSX.read(arr, { type: 'array' });
    var sheetName = wb.SheetNames[0];
    var sheet = wb.Sheets[sheetName];
    var html = XLSX.utils.sheet_to_html(sheet, { id: 'excel-table', editable: false });
    container.innerHTML = '<div class="doc-paper rounded-[20px] p-2 md:p-4 max-w-full mx-auto excel-preview" style="zoom:' + zoomLevel + '">' + html + '</div>';
    // Style the generated table
    var tbl = container.querySelector('#excel-table');
    if (tbl) {
      tbl.style.borderCollapse = 'collapse';
      tbl.style.fontSize = '0.8125rem';
      tbl.style.whiteSpace = 'nowrap';
      var cells = tbl.querySelectorAll('td, th');
      cells.forEach(function(c) {
        c.style.border = '1px solid #e5e7eb';
        c.style.padding = '4px 8px';
        c.style.maxWidth = '300px';
        c.style.overflow = 'hidden';
        c.style.textOverflow = 'ellipsis';
      });
    }
  } catch (e) {
    container.innerHTML = '<div class="bg-white rounded-[20px] p-6 max-w-lg mx-auto text-center"><p class="text-red-500 text-sm">Excel 解析失败</p><p class="text-gray-400 text-xs mt-2">' + esc(String(e)) + '</p></div>';
  }
}

function closePreview() {
  if (window.Ink) Ink.detach();
  noteMode = false;
  previewCat = '';
  document.getElementById('preview-overlay').classList.add('hidden');
  document.getElementById('preview-content').innerHTML = '';
  document.getElementById('preview-controls').classList.add('hidden');
  document.getElementById('btn-prev-page').classList.add('hidden');
  document.getElementById('btn-next-page').classList.add('hidden');
  document.getElementById('pdf-page-indicator').style.display = 'none';
  document.getElementById('ctl-sep').style.display = 'none';
  document.body.style.overflow = '';
  pdfDoc = null;
  pdfCurrentPage = 1;
  pdfBaseScale = 1;
  previewFileId = null;
  zoomLevel = 1;
  pinchDist0 = 0;
  previewPager = { kind: '', total: 0, index: 0 };
  wordPages = [];
  pptSlides = [];
  previewSwipe = null;
  resetPreviewNoteControls();
}

async function deletePreviewFile() {
  if (previewFileId !== null) {
    if (await confirmDialog('确定删除当前预览的资料？')) {
      await deleteFile(previewFileId);
      closePreview();
      toast('资料已删除');
      await refreshAll();
    }
  }
}

// ── Lazy script loader ─────────────────────
var _loadedScripts = {};
function loadScript(src) {
  if (_loadedScripts[src]) return _loadedScripts[src];
  var p = new Promise(function(resolve, reject) {
    var s = document.createElement('script');
    s.src = src;
    s.onload = function() { resolve(); };
    s.onerror = function() { reject(new Error('Failed to load: ' + src)); };
    document.head.appendChild(s);
  });
  _loadedScripts[src] = p;
  return p;
}

// ── File type helpers ──────────────────────
function getFileCategory(type, name) {
  if (type === 'application/pdf') return 'pdf';
  if (type.startsWith('image/')) return 'image';
  if (type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || type === 'application/msword') return 'word';
  if (type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' || type === 'application/vnd.ms-powerpoint') return 'ppt';
  if (type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' || type === 'application/vnd.ms-excel') return 'excel';
  // Fallback by extension if MIME is generic
  const ext = (name || '').toLowerCase().split('.').pop();
  if (ext === 'docx' || ext === 'doc') return 'word';
  if (ext === 'pptx' || ext === 'ppt') return 'ppt';
  if (ext === 'xlsx' || ext === 'xls') return 'excel';
  return 'unknown';
}

function getFileIcon(type, name) {
  const cat = getFileCategory(type, name);
  if (cat === 'pdf') return '📕';
  if (cat === 'image') return '🖼️';
  if (cat === 'word') return '📝';
  if (cat === 'ppt') return '📽️';
  if (cat === 'excel') return '📊';
  return '📎';
}

// ── Memo ───────────────────────────────────
async function populateMemoCourseOptions(selectedId) {
  var sel = document.getElementById('memo-course-input');
  if (!sel) return;
  var courses = [];
  try { courses = await getCourses(); scheduleCourses = courses; } catch (e) { courses = []; }
  courses.sort(function(a, b) { return (a.dayOfWeek - b.dayOfWeek) || (a.startSection - b.startSection) || String(a.name).localeCompare(String(b.name)); });
  sel.innerHTML = '<option value="">不关联课程</option>' + courses.map(function(c) {
    return '<option value="' + c.id + '">' + esc(c.name) + (c.teacher ? ' · ' + esc(c.teacher) : '') + '</option>';
  }).join('');
  sel.value = selectedId ? String(selectedId) : '';
  if (sel.value !== String(selectedId || '')) sel.value = '';
}

// ── Memo helpers：完成态与日期分组 ──────────
var MEMO_DONE_VIEW_KEY = 'memo-done-view';
var memoDoneView = 'dim';
try { memoDoneView = localStorage.getItem(MEMO_DONE_VIEW_KEY) === 'hide' ? 'hide' : 'dim'; } catch (e) { memoDoneView = 'dim'; }
var memoCollapsedDays = {};
var memoCreateDefaults = { onCalendar: false, startKey: '' };

function memoDayKey(ts) {
  var d = new Date(ts);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function memoTodayKey() { return memoDayKey(Date.now()); }

function memoDayLabel(key) {
  if (key === memoTodayKey()) return '今天';
  if (key === memoDayKey(Date.now() - 86400000)) return '昨天';
  var p = key.split('-');
  return p[0] + '/' + p[1] + '/' + p[2];
}

function memoStartTs(m) {
  return (typeof m.startDate === 'number' && m.startDate > 0) ? m.startDate : (m.createdAt || Date.now());
}

function memoEndTs(m) {
  return m.deadline || memoStartTs(m);
}

function memoDayStart(key) {
  var p = key.split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])).getTime();
}

function memoTimeValue(ts) {
  var d = new Date(ts);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + 'T' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function setMemoDoneView(mode) {
  memoDoneView = mode === 'hide' ? 'hide' : 'dim';
  try { localStorage.setItem(MEMO_DONE_VIEW_KEY, memoDoneView); } catch (e) { /* ignore */ }
  updateMemoDoneViewUI();
  if (typeof currentWidget !== 'undefined' && currentWidget === 'memo') {
    var activePage = document.querySelector('.page.active');
    if (activePage && activePage.id === 'page-calendar') renderCalendar();
    else renderMemos();
  }
}

function updateMemoDoneViewUI() {
  ['memo-done-dim', 'calendar-done-dim'].forEach(function(id) {
    var b = document.getElementById(id);
    if (!b) return;
    b.style.background = memoDoneView === 'dim' ? 'var(--memo-accent-soft)' : 'rgba(128,128,128,0.12)';
    b.style.color = memoDoneView === 'dim' ? 'var(--memo-accent)' : 'var(--text-secondary)';
  });
  ['memo-done-hide', 'calendar-done-hide'].forEach(function(id) {
    var b = document.getElementById(id);
    if (!b) return;
    b.style.background = memoDoneView === 'hide' ? 'var(--memo-accent-soft)' : 'rgba(128,128,128,0.12)';
    b.style.color = memoDoneView === 'hide' ? 'var(--memo-accent)' : 'var(--text-secondary)';
  });
}

function toggleMemoGroup(key) {
  memoCollapsedDays[key] = !memoCollapsedDays[key];
  renderMemos();
}

function memoBarColor(m, now) {
  if (m.done) return '#c7cbd4';
  if (!m.deadline) return '#94a3b8';
  if (now > m.deadline) return '#ef4444';
  var days = Math.ceil((m.deadline - now) / 86400000);
  if (days <= 1) return '#ef4444';
  if (days <= 3) return '#fb923c';
  return '#34d399';
}

function memoCardHtml(m) {
  var info = getDaysInfo(m);
  var preview = (m.content || '').substring(0, 80);
  if ((m.content || '').length > 80) preview += '...';
  var course = m.courseId ? (typeof courseById === 'function' ? courseById(m.courseId) : null) : null;
  var courseTag = '';
  if (m.courseId) {
    courseTag = '<div class="mb-2"><button onclick="event.stopPropagation();jumpToCourse(' + m.courseId + ')" class="memo-course-tag">'
      + '<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>'
      + '<span>' + esc(course ? course.name : '关联课程已删除') + '</span></button></div>';
  }
  var dateLabel = new Date(memoStartTs(m)).toLocaleDateString('zh-CN');
  var isDue = !m.done && m.remindAt && m.remindAt <= Date.now();
  return '<div class="theme-card rounded-[20px] p-4 card-hover memo-card' + (m.done ? ' is-done' : '') + '">'
    + '<div class="flex items-start gap-2.5">'
      + (isDue ? '<span class="memo-due-dot"></span>' : '')
      + '<button onclick="event.stopPropagation();toggleMemoDone(' + m.id + ', ' + (m.done ? 'false' : 'true') + ')" class="memo-check' + (m.done ? ' on' : '') + '" title="' + (m.done ? '标记为未完成' : '标记为完成') + '">'
        + '<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>'
      + '</button>'
      + '<div class="flex-1 min-w-0">'
        + '<div class="flex items-start justify-between mb-1">'
          + '<h4 class="memo-title font-semibold text-sm flex-1 min-w-0" style="color: var(--card-text);">' + esc(m.title) + '</h4>'
          + '<div class="flex gap-0.5 shrink-0 ml-2">'
            + '<button onclick="event.stopPropagation();showEditMemo(' + m.id + ')" class="icon-btn-edit" title="编辑"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg></button>'
            + '<button onclick="event.stopPropagation();deleteMemoById(' + m.id + ')" class="icon-btn-del" title="删除"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>'
          + '</div>'
        + '</div>'
        + (preview ? '<p class="text-xs mb-2" style="color: var(--card-subtext);">' + esc(preview) + '</p>' : '')
        + courseTag
        + '<div class="flex items-center justify-between gap-2 text-xs">'
          + (m.done
              ? '<span class="memo-done-tag">已完成</span>'
              : '<span style="color: var(--card-subtext);">' + dateLabel + (m.autoDelete ? '，自动删除' : '') + '</span>')
          + '<span class="font-medium" style="color:' + info.color + '">' + info.label + '</span>'
        + '</div>'
      + '</div>'
    + '</div>'
  + '</div>';
}

async function toggleMemoDone(id, done) {
  await updateMemo(id, { done: done === true });
  if (done === true && memoDoneView === 'hide') toast('已完成，已按设置隐藏');
  await renderMemos();
  if (typeof refreshMemoReminders === 'function') await refreshMemoReminders();
  syncMemoNotifications(false);
  var activePage = document.querySelector('.page.active');
  if (activePage && activePage.id === 'page-calendar') renderCalendar();
  var memos = await getMemos();
  var badge = document.getElementById('header-badge');
  if (badge) badge.textContent = memos.filter(function(m) { return !m.done; }).length + ' 条未完成';
}

function showAddMemo(courseId) {
  editingMemoId = null;
  var onCalendar = !!document.querySelector('#page-calendar.active');
  var startKey = (onCalendar && selectedDateStr) ? selectedDateStr : memoTodayKey();
  memoCreateDefaults = { onCalendar: onCalendar, startKey: startKey };
  document.getElementById('memo-modal-title').textContent = '新建备忘录';
  document.getElementById('memo-confirm-btn').textContent = '确认创建';
  document.getElementById('memo-title-input').value = '';
  document.getElementById('memo-content-input').value = '';
  document.getElementById('memo-start-input').value = startKey;
  // 日历页新建默认是当天任务：开始与截止都是选中的那一天
  document.getElementById('memo-deadline-input').value = onCalendar ? startKey + 'T23:59' : '';
  document.getElementById('memo-autodelete-check').checked = false;
  var remindCheck = document.getElementById('memo-remind-check');
  if (remindCheck) remindCheck.checked = false;
  var remindOffset = document.getElementById('memo-remind-offset');
  if (remindOffset) remindOffset.value = '0';
  memoRemindSync();
  populateMemoCourseOptions(courseId || '');
  document.getElementById('memo-modal').classList.remove('hidden');
  document.getElementById('memo-title-input').focus();
}

// 日历页默认截止就是开始当天 23:59；改了开始日期时同步过去，用户改截止则不跟随
function memoStartChanged(value) {
  if (!value) return;
  var deadlineEl = document.getElementById('memo-deadline-input');
  if (memoCreateDefaults.onCalendar && deadlineEl && deadlineEl.value === memoCreateDefaults.startKey + 'T23:59') {
    deadlineEl.value = value + 'T23:59';
    memoCreateDefaults.startKey = value;
  }
}

function showEditMemo(id) {
  editingMemoId = id;
  getMemos().then(function(memos) {
    var m = memos.find(function(x) { return x.id === id; });
    if (!m) return;
    document.getElementById('memo-modal-title').textContent = '编辑备忘录';
    document.getElementById('memo-confirm-btn').textContent = '确认更新';
    document.getElementById('memo-title-input').value = m.title;
    document.getElementById('memo-content-input').value = m.content || '';
    populateMemoCourseOptions(m.courseId || '');
    document.getElementById('memo-start-input').value = memoDayKey(memoStartTs(m));
    if (m.deadline) {
      document.getElementById('memo-deadline-input').value = memoTimeValue(m.deadline);
    } else {
      document.getElementById('memo-deadline-input').value = '';
    }
    document.getElementById('memo-autodelete-check').checked = !!m.autoDelete;
    var hasRemind = m.remindAt != null;
    var remindCheck = document.getElementById('memo-remind-check');
    if (remindCheck) remindCheck.checked = hasRemind;
    var remindOffset = document.getElementById('memo-remind-offset');
    if (remindOffset) remindOffset.value = hasRemind ? String(m.remindOffsetMin || 0) : '0';
    memoRemindSync();
    document.getElementById('memo-modal').classList.remove('hidden');
    document.getElementById('memo-title-input').focus();
  });
}

function hideMemoModal() {
  document.getElementById('memo-modal').classList.add('hidden');
  editingMemoId = null;
}

// ── 备忘到期提醒（仅应用内展示，不发系统通知）──
function formatRemindTime(ts) {
  var d = new Date(ts);
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 '
    + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

// 截止时间 / 开关 / 偏移变化时，更新可用状态与预览文案
function memoRemindSync() {
  var deadlineEl = document.getElementById('memo-deadline-input');
  var check = document.getElementById('memo-remind-check');
  var offset = document.getElementById('memo-remind-offset');
  var hint = document.getElementById('memo-remind-hint');
  if (!deadlineEl || !check || !offset || !hint) return;

  var hasDeadline = !!deadlineEl.value;
  if (!hasDeadline) {
    check.checked = false;
    check.disabled = true;
    offset.disabled = true;
    hint.textContent = '设置截止时间后才能开启提醒';
    return;
  }
  check.disabled = false;
  offset.disabled = !check.checked;
  if (!check.checked) {
    hint.textContent = '';
    return;
  }
  var mins = Number(offset.value) || 0;
  var when = new Date(deadlineEl.value).getTime() - mins * 60000;
  hint.textContent = '将在 ' + formatRemindTime(when) + ' 提醒';
}

function updateMemoBanner() {
  var banner = document.getElementById('memo-remind-banner');
  if (!banner) return;
  if (memoDueCount > 0) {
    banner.classList.remove('hidden');
    banner.textContent = memoDueCount + ' 条备忘已到提醒时间';
  } else {
    banner.classList.add('hidden');
  }
}

function updateMemoDueBadge() {
  if (currentWidget === null && typeof renderWidgets === 'function') renderWidgets();
}

function updateShuaDueBadge(n) {
  shuaDueCount = typeof n === 'number' ? n : 0;
  if (currentWidget === null && typeof renderWidgets === 'function') renderWidgets();
}

async function refreshMemoReminders() {
  try {
    var memos = await getMemos();
    var now = Date.now();
    var due = memos.filter(function(m) { return !m.done && m.remindAt && m.remindAt <= now; });
    memoDueCount = due.length;
    memoUnfiredCount = due.filter(function(m) { return !m.remindFiredAt; }).length;
    updateMemoBanner();
    updateMemoDueBadge();
  } catch (e) { /* 静默 */ }
}

// 把当前备忘提醒同步成本地通知（仅 App 内生效；allowPrompt 为 true 时才弹系统授权框）
async function syncMemoNotifications(allowPrompt) {
  if (typeof JwkzNotify === 'undefined' || !JwkzNotify.available()) return;
  try {
    var memos = await getMemos();
    await JwkzNotify.syncMemos(memos, allowPrompt === true);
  } catch (e) { /* 静默 */ }
}

// 启动与回到前台时检查；已展示的批次不再重复弹
async function checkMemoReminders() {
  var memos;
  try { memos = await getMemos(); } catch (e) { return; }
  var now = Date.now();
  var due = memos.filter(function(m) { return !m.done && m.remindAt && m.remindAt <= now; });
  memoDueCount = due.length;
  var unfired = due.filter(function(m) { return !m.remindFiredAt; });
  memoUnfiredCount = unfired.length;
  updateMemoBanner();
  updateMemoDueBadge();
  if (memoRemindShown.length || !unfired.length) return;

  var shown = unfired.slice(0, 3);
  memoRemindShown = shown.map(function(m) { return m.id; });
  var list = document.getElementById('memo-remind-list');
  if (!list) return;
  list.innerHTML = shown.map(function(m) {
    return '<div class="flex items-center gap-2 py-1.5">'
      + '<span class="memo-due-dot" style="margin-top:0"></span>'
      + '<span class="flex-1 min-w-0 truncate text-sm" style="color: var(--text-primary);">' + esc(m.title) + '</span>'
      + '<span class="text-[11px] shrink-0" style="color: var(--text-tertiary);">' + formatRemindTime(m.remindAt) + '</span>'
      + '</div>';
  }).join('') + (memoUnfiredCount > 3
    ? '<p class="text-[11px] mt-1" style="color: var(--text-tertiary);">还有 ' + (memoUnfiredCount - 3) + ' 条未展示</p>'
    : '');
  var modal = document.getElementById('memo-remind-modal');
  if (modal) modal.classList.remove('hidden');
}

async function memoRemindDismiss(goto) {
  var ids = memoRemindShown.slice();
  memoRemindShown = [];
  var modal = document.getElementById('memo-remind-modal');
  if (modal) modal.classList.add('hidden');
  for (var i = 0; i < ids.length; i++) {
    try { await updateMemo(ids[i], { remindFiredAt: Date.now() }); } catch (e) { /* 忽略单条失败 */ }
  }
  await refreshMemoReminders();
  syncMemoNotifications(false);
  if (goto) {
    if (currentWidget !== 'memo') enterWidget('memo');
    switchTab('memos');
    setMemoFilter('due');
  }
}

async function confirmMemo() {
  var title = document.getElementById('memo-title-input').value.trim();
  if (!title) { toast('请输入备忘录标题'); return; }
  var content = document.getElementById('memo-content-input').value.trim();
  var deadlineVal = document.getElementById('memo-deadline-input').value;
  var deadline = deadlineVal ? new Date(deadlineVal).getTime() : null;
  var startVal = document.getElementById('memo-start-input').value;
  var startDate = startVal ? new Date(startVal + 'T00:00:00').getTime() : Date.now();
  if (deadline && deadline < startDate) deadline = startDate;
  var autoDelete = document.getElementById('memo-autodelete-check').checked;
  var remindCheck = document.getElementById('memo-remind-check');
  var remindOn = !!deadline && !!(remindCheck && remindCheck.checked);
  var remindOffsetMin = remindOn ? (Number(document.getElementById('memo-remind-offset').value) || 0) : null;
  var remindAt = remindOn ? (deadline - remindOffsetMin * 60000) : null;
  var courseIdVal = document.getElementById('memo-course-input').value;
  var courseId = courseIdVal ? Number(courseIdVal) : null;

  if (editingMemoId) {
    await updateMemo(editingMemoId, { title: title, content: content, deadline: deadline, autoDelete: autoDelete, courseId: courseId, startDate: startDate, remindAt: remindAt, remindOffsetMin: remindOffsetMin });
    toast('备忘录已更新');
  } else {
    await addMemo(title, content, deadline, autoDelete, courseId, startDate, remindAt, remindOffsetMin);
    toast('备忘录已创建');
  }
  hideMemoModal();
  await refreshAll();
  if (typeof checkMemoReminders === 'function') checkMemoReminders();
  syncMemoNotifications(remindOn);
  if (currentWidget === 'schedule' && typeof renderCourseDetail === 'function' && scheduleDetailCourseId) renderCourseDetail();
}

async function deleteMemoById(id) {
  if (!await confirmDialog('确定删除这条备忘录？')) return;
  await deleteMemo(id);
  toast('备忘录已删除');
  await refreshAll();
  syncMemoNotifications(false);
}

async function cleanupExpiredMemos() {
  try {
    var memos = await getMemos();
    var now = Date.now();
    var GRACE = 7 * 24 * 60 * 60 * 1000;
    for (var i = 0; i < memos.length; i++) {
      // 只有明确开启自动删除的事项才允许删除；历史数据里的 "false"、0 不算
      if (memos[i].autoDelete === true && memos[i].deadline && (memos[i].deadline + GRACE) < now) {
        await deleteMemo(memos[i].id);
      }
    }
  } catch(e) { /* silent */ }
}

function getDaysInfo(memo) {
  if (memo.done) return { label: '已完成', color: '#94a3b8', urgent: false };
  if (!memo.deadline) return { label: '无截止日期', color: '#94a3b8', urgent: false };
  var now = Date.now();
  var deadline = memo.deadline;
  var auto = memo.autoDelete === true;
  var GRACE = 7 * 24 * 60 * 60 * 1000;
  if (now > deadline) {
    var overDays = Math.max(1, Math.ceil((now - deadline) / 86400000));
    if (auto) {
      var left = Math.ceil((deadline + GRACE - now) / 86400000);
      if (left <= 0) return { label: '即将删除...', color: '#ef4444', urgent: true };
      return { label: '已过期 ' + overDays + ' 天，' + left + ' 天后自动删除', color: '#ef4444', urgent: true };
    }
    return { label: '已过期 ' + overDays + ' 天', color: '#ef4444', urgent: true };
  }
  var daysToDeadline = Math.ceil((deadline - now) / 86400000);
  if (daysToDeadline <= 1) {
    return { label: '即将到期' + (auto ? '，到期 7 天后自动删除' : ''), color: '#ef4444', urgent: true };
  }
  if (daysToDeadline <= 3) {
    return { label: daysToDeadline + ' 天后到期' + (auto ? '，到期 7 天后自动删除' : ''), color: '#fb923c', urgent: false };
  }
  return { label: daysToDeadline + ' 天后到期' + (auto ? '，到期 7 天后自动删除' : ''), color: '#6b7280', urgent: false };
}

function setMemoFilter(mode) {
  memoFilter = (mode === 'linked' || mode === 'due') ? mode : 'all';
  [['all', 'memo-filter-all'], ['linked', 'memo-filter-linked'], ['due', 'memo-filter-due']].forEach(function(pair) {
    var btn = document.getElementById(pair[1]);
    if (!btn) return;
    var active = memoFilter === pair[0];
    btn.style.background = active ? 'var(--memo-accent-soft)' : 'transparent';
    btn.style.color = active ? 'var(--memo-accent)' : 'var(--text-secondary)';
  });
  renderMemos();
}

async function renderMemos() {
  await cleanupExpiredMemos();
  var memos = await getMemos();
  if (typeof scheduleCourses !== 'undefined' && !scheduleCourses.length) {
    try { scheduleCourses = await getCourses(); } catch (e) { /* ignore */ }
  }
  updateMemoDoneViewUI();
  var now = Date.now();
  memoDueCount = memos.filter(function(m) { return !m.done && m.remindAt && m.remindAt <= now; }).length;
  memoUnfiredCount = memos.filter(function(m) { return !m.done && m.remindAt && m.remindAt <= now && !m.remindFiredAt; }).length;
  var banner = document.getElementById('memo-remind-banner');
  if (banner) {
    if (memoDueCount > 0) {
      banner.classList.remove('hidden');
      banner.textContent = memoDueCount + ' 条备忘已到提醒时间';
    } else {
      banner.classList.add('hidden');
    }
  }
  // 已完成：淡显保留在列表里，隐藏则整条剔除
  if (memoDoneView === 'hide') memos = memos.filter(function(m) { return !m.done; });
  if (memoFilter === 'linked') memos = memos.filter(function(m) { return !!m.courseId; });
  if (memoFilter === 'due') memos = memos.filter(function(m) { return !m.done && m.remindAt && m.remindAt <= now; });
  var container = document.getElementById('memos-list');
  if (!container) return;
  if (memos.length === 0) {
    container.innerHTML = '<div class="text-center text-gray-400 py-12 text-sm">'
      + (memoFilter === 'linked' ? '还没有关联课程的备忘录，新建时可以选择课程'
        : memoFilter === 'due' ? '没有到期的备忘'
        : '还没有备忘录，点击上方按钮创建')
      + '</div>';
    return;
  }
  // 按开始日期分组，组内未完成在前、已完成沉底
  var groups = {};
  var order = [];
  memos.forEach(function(m) {
    var key = memoDayKey(memoStartTs(m));
    if (!groups[key]) { groups[key] = []; order.push(key); }
    groups[key].push(m);
  });
  order.sort(function(a, b) { return a < b ? 1 : -1; });
  container.innerHTML = order.map(function(key) {
    var list = groups[key].slice().sort(function(a, b) {
      if (a.done !== b.done) return a.done ? 1 : -1;
      return memoStartTs(b) - memoStartTs(a);
    });
    var collapsed = !!memoCollapsedDays[key];
    return '<div class="memo-group' + (collapsed ? ' collapsed' : '') + '">'
      + '<button class="memo-group-head" onclick="toggleMemoGroup(\'' + key + '\')">'
        + '<svg class="memo-arrow w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 9l6 6 6-6"/></svg>'
        + '<span>' + memoDayLabel(key) + '</span>'
        + '<span class="memo-group-count">' + list.length + ' 条</span>'
      + '</button>'
      + '<div class="memo-group-body space-y-2 mt-1">' + list.map(memoCardHtml).join('') + '</div>'
      + '</div>';
  }).join('');
}

// ── Calendar ────────────────────────────────
async function renderCalendar() {
  var allMemos = await getMemos();
  updateMemoDoneViewUI();
  var memos = memoDoneView === 'hide' ? allMemos.filter(function(m) { return !m.done; }) : allMemos;
  var year = calendarYear || new Date().getFullYear();
  var month = calendarMonth !== null ? calendarMonth : new Date().getMonth();

  document.getElementById('calendar-month-label').textContent = year + '年 ' + (month + 1) + '月';

  var firstDay = new Date(year, month, 1).getDay();
  var daysInMonth = new Date(year, month + 1, 0).getDate();
  var totalCells = Math.ceil((firstDay + daysInMonth) / 7) * 7;
  if (totalCells < 35) totalCells = 35;
  var weekCount = totalCells / 7;
  var todayKey = memoTodayKey();
  var now = Date.now();

  var grid = document.getElementById('calendar-grid');
  var html = '';

  for (var w = 0; w < weekCount; w++) {
    var days = [];
    for (var i = 0; i < 7; i++) {
      days.push(new Date(year, month, 1 - firstDay + w * 7 + i));
    }
    var weekStartTs = memoDayStart(memoDayKey(days[0].getTime()));
    var weekEndTs = memoDayStart(memoDayKey(days[6].getTime()));

    // 找出本周内的所有事项区间，跨周的按周切成段
    var segs = [];
    memos.forEach(function(m) {
      var s = memoDayStart(memoDayKey(memoStartTs(m)));
      var e = memoDayStart(memoDayKey(memoEndTs(m)));
      if (e < s) e = s;
      if (e < weekStartTs || s > weekEndTs) return;
      var from = Math.round((Math.max(s, weekStartTs) - weekStartTs) / 86400000);
      var to = Math.round((Math.min(e, weekEndTs) - weekStartTs) / 86400000);
      segs.push({ m: m, from: from, to: to, contStart: s < weekStartTs, contEnd: e > weekEndTs });
    });
    segs.sort(function(a, b) { return a.from - b.from || (b.to - b.from) - (a.to - a.from); });

    // 同周内自动换行堆叠：每条占一个未被占用的泳道
    var lanes = [];
    segs.forEach(function(seg) {
      var lane = 0;
      while (lane < lanes.length && lanes[lane].some(function(x) { return !(seg.to < x.from || seg.from > x.to); })) lane++;
      if (!lanes[lane]) lanes[lane] = [];
      lanes[lane].push(seg);
      seg.lane = lane;
    });
    var laneCount = Math.max(1, lanes.length);

    html += '<div class="cal-week">';
    html += '<div class="cal-week-days">';
    days.forEach(function(d) {
      var key = memoDayKey(d.getTime());
      var inMonth = d.getMonth() === month;
      var cls = 'cal-day-num' + (inMonth ? '' : ' other') + (key === todayKey ? ' today' : '') + (key === selectedDateStr ? ' selected' : '');
      html += '<div class="' + cls + '"' + (inMonth ? ' onclick="selectDate(\'' + key + '\')"' : '') + '>' + d.getDate() + '</div>';
    });
    html += '</div>';

    html += '<div class="cal-week-lanes" style="grid-template-rows: repeat(' + laneCount + ', 15px)">';
    for (var r = 0; r < laneCount; r++) {
      for (var c = 0; c < 7; c++) {
        var cellKey = memoDayKey(days[c].getTime());
        var clickable = days[c].getMonth() === month;
        html += '<div class="cal-lane-bg" style="grid-row:' + (r + 1) + ';grid-column:' + (c + 1) + '"'
          + (clickable ? ' onclick="selectDate(\'' + cellKey + '\')"' : '') + '></div>';
      }
    }
    segs.forEach(function(seg) {
      var color = memoBarColor(seg.m, now);
      var cls = 'cal-bar' + (seg.m.done ? ' is-done' : '')
        + (seg.contStart ? ' is-cont-start' : '') + (seg.contEnd ? ' is-cont-end' : '');
      html += '<button class="' + cls + '" style="grid-row:' + (seg.lane + 1)
        + ';grid-column:' + (seg.from + 1) + ' / span ' + (seg.to - seg.from + 1) + ';background:' + color + '"'
        + ' onclick="event.stopPropagation();showEditMemo(' + seg.m.id + ')" title="' + esc(seg.m.title) + '">'
        + esc(seg.m.title) + '</button>';
    });
    html += '</div></div>';
  }
  grid.innerHTML = html;

  // 选中某天：列出当天覆盖的所有事项（含跨天区间）
  var memoContainer = document.getElementById('calendar-memos');
  if (selectedDateStr) {
    var selTs = memoDayStart(selectedDateStr);
    var dayMemos = memos.filter(function(m) {
      var s = memoDayStart(memoDayKey(memoStartTs(m)));
      var e = memoDayStart(memoDayKey(memoEndTs(m)));
      return selTs >= s && selTs <= e;
    }).sort(function(a, b) {
      if (a.done !== b.done) return a.done ? 1 : -1;
      return memoStartTs(a) - memoStartTs(b);
    });
    if (dayMemos.length) {
      memoContainer.innerHTML = '<div class="flex items-center gap-2 mb-3"><h3 class="font-semibold text-sm" style="color: var(--text-primary);">'
        + memoDayLabel(selectedDateStr) + '（' + dayMemos.length + ' 条）</h3></div>'
        + '<div class="space-y-2">' + dayMemos.map(memoCardHtml).join('') + '</div>';
    } else {
      memoContainer.innerHTML = '<div class="text-center text-gray-400 py-6 text-sm">当天没有事项</div>';
    }
  } else {
    memoContainer.innerHTML = '';
  }

  var badge = document.getElementById('header-badge');
  if (badge) badge.textContent = memos.filter(function(m) { return !m.done; }).length + ' 条未完成';
}

function navigateMonth(delta) {
  calendarMonth += delta;
  if (calendarMonth > 11) { calendarMonth = 0; calendarYear++; }
  if (calendarMonth < 0) { calendarMonth = 11; calendarYear--; }
  renderCalendar();
}

function goToToday() {
  var now = new Date();
  calendarYear = now.getFullYear();
  calendarMonth = now.getMonth();
  selectedDateStr = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  renderCalendar();
}

function selectDate(dateStr) {
  selectedDateStr = selectedDateStr === dateStr ? null : dateStr;
  renderCalendar();
}

// ── Workflow / Mind Map ──────────────────────
let quickAddParentId = null;
let quickAddDirection = null;
let mindmapZoom = 1;
let mmPinchDist0 = 0;
let mmPinchZoom0 = 1;
let mmDragInfo = null; // { nodeId, nodeEl, startX, startY, nodeLeft, nodeTop, timer, isDragging }
let mmPanX = 0;
let mmPanY = 0;
let mmPan = null; // { startX, startY, panX, panY }

function showAddWorkflow() {
  workflowModalMode = 'create-workflow';
  document.getElementById('workflow-modal-title').textContent = currentMindmapType === 'knowledge' ? '新建知识导图' : '新建工作流';
  document.getElementById('workflow-name-input').value = '';
  document.getElementById('workflow-name-input').style.display = '';
  document.getElementById('workflow-node-fields').classList.add('hidden');
  document.getElementById('workflow-modal').classList.remove('hidden');
  document.getElementById('workflow-name-input').focus();
}

function selectNodeShape(shape) {
  document.querySelectorAll('.node-shape-btn').forEach(function(b) {
    if (b.dataset.shape === shape) {
      b.classList.add('border-gray-400','bg-gray-100','text-gray-600');
      b.classList.remove('border-gray-200','text-gray-500');
    } else {
      b.classList.remove('border-gray-400','bg-gray-100','text-gray-600');
      b.classList.add('border-gray-200','text-gray-500');
    }
  });
}

function selectNodeSize(size) {
  document.querySelectorAll('.node-size-btn').forEach(function(b) {
    if (b.dataset.size === size) {
      b.classList.add('border-gray-400','bg-gray-100','text-gray-600');
      b.classList.remove('border-gray-200','text-gray-500');
    } else {
      b.classList.remove('border-gray-400','bg-gray-100','text-gray-600');
      b.classList.add('border-gray-200','text-gray-500');
    }
  });
}

function showEditNode(nodeId) {
  workflowModalMode = 'edit-node';
  editingNodeId = nodeId;
  getWorkflowNodes(currentWorkflowId).then(function(nodes) {
    var n = nodes.find(function(x) { return x.id === nodeId; });
    if (!n) return;
    document.getElementById('workflow-modal-title').textContent = '编辑节点';
    document.getElementById('workflow-name-input').style.display = 'none';
    document.getElementById('workflow-node-fields').classList.remove('hidden');
    document.getElementById('node-title-input').value = n.title;
    document.getElementById('node-desc-input').value = n.description || '';
    selectNodeShape(n.shape || 'rounded');
    selectNodeSize(n.size || 'medium');
    document.getElementById('workflow-modal').classList.remove('hidden');
    document.getElementById('node-title-input').focus();
  });
}

function hideWorkflowModal() {
  document.getElementById('workflow-modal').classList.add('hidden');
  workflowModalMode = null;
  editingNodeId = null;
}

async function confirmWorkflowModal() {
  if (workflowModalMode === 'create-workflow') {
    var name = document.getElementById('workflow-name-input').value.trim();
    if (!name) { toast('请输入名称'); return; }
    var id = await addWorkflow(name, currentMindmapType);
    toast(currentMindmapType === 'knowledge' ? '知识导图已创建' : '工作流已创建');
    hideWorkflowModal();
    enterWorkflow(id);
    await refreshAll();
  } else if (workflowModalMode === 'edit-node') {
    var title = document.getElementById('node-title-input').value.trim();
    if (!title) { toast('请输入节点标题'); return; }
    var desc = document.getElementById('node-desc-input').value.trim();
    var selShapeBtn = document.querySelector('.node-shape-btn.border-gray-400');
    var shape = selShapeBtn ? selShapeBtn.dataset.shape : 'rounded';
    var selSizeBtn = document.querySelector('.node-size-btn.border-gray-400');
    var size = selSizeBtn ? selSizeBtn.dataset.size : 'medium';
    await updateWorkflowNode(editingNodeId, { title: title, description: desc, shape: shape, size: size });
    toast('节点已更新');
    hideWorkflowModal();
    await renderMindMap(currentWorkflowId);
  }
}

async function renderWorkflows() {
  var workflows = await getWorkflowsByType(currentMindmapType);
  var container = document.getElementById('workflows-grid');
  var isKnowledge = currentMindmapType === 'knowledge';
  var emptyLabel = isKnowledge ? '还没有知识导图，点击上方按钮创建' : '还没有工作流，点击上方按钮创建';
  if (workflows.length === 0) {
    container.innerHTML = '<div class="text-center text-gray-400 py-12 text-sm col-span-full">' + emptyLabel + '</div>';
    return;
  }
  container.innerHTML = '';
  for (var i = 0; i < workflows.length; i++) {
    var w = workflows[i];
    var nodes = await getWorkflowNodes(w.id);
    var total = nodes.length;
    var div = document.createElement('div');
    div.className = 'theme-card rounded-[20px] p-4 card-hover cursor-pointer';
    div.onclick = function(wf) { return function() { enterWorkflow(wf.id); }; }(w);
    var infoHtml = '';
    if (isKnowledge) {
      infoHtml = '<div class="flex items-center gap-2 text-xs mb-2" style="color: var(--card-subtext);"><span>' + total + ' 个节点</span></div>';
    } else {
      var doneCount = nodes.filter(function(n) { return n.done; }).length;
      var progress = total > 0 ? Math.round(doneCount / total * 100) : 0;
      infoHtml = '<div class="flex items-center gap-2 text-xs mb-2" style="color: var(--card-subtext);">'
        + '<span>' + total + ' 个节点</span>'
        + '<span>，</span>'
        + '<span>' + doneCount + ' 已完成</span>'
        + '</div>'
        + '<div class="w-full rounded-full h-1.5 overflow-hidden" style="background: rgba(128,128,128,0.18);">'
          + '<div class="h-full rounded-full transition-all duration-500" style="width:' + progress + '%; background: linear-gradient(90deg, #10b981, #34d399);"></div>'
        + '</div>';
    }
    div.innerHTML = '<div class="flex items-start justify-between mb-2">'
      + '<h4 class="font-semibold text-sm flex-1 min-w-0" style="color: var(--card-text);">' + esc(w.name) + '</h4>'
      + '<button onclick="event.stopPropagation();deleteWorkflowById(' + w.id + ')" class="icon-btn-del shrink-0 ml-2" title="删除"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>'
      + '</div>'
      + infoHtml;
    container.appendChild(div);
  }
}

async function enterWorkflow(id) {
  try {
    currentWorkflowId = id;
    mindmapZoom = 1;
    mmPanX = 0;
    mmPanY = 0;
    var workflows = await getWorkflows();
    var w = workflows.find(function(x) { return x.id === id; });
    if (!w) return;
    currentMindmapType = w.type || 'workflow';
    document.getElementById('workflows-list-view').classList.add('hidden');
    document.getElementById('workflow-detail-view').classList.remove('hidden');
    document.getElementById('workflow-detail-title').textContent = w.name;
    await renderMindMap(id);
  } catch (err) {
    console.error('enterWorkflow error:', err);
    toast('打开导图失败: ' + (err.message || String(err)));
    backToWorkflowsList(true);
  }
}

function backToWorkflowsList(silent) {
  currentWorkflowId = null;
  cancelQuickAdd();
  var listView = document.getElementById('workflows-list-view');
  var detailView = document.getElementById('workflow-detail-view');
  if (listView) listView.classList.remove('hidden');
  if (detailView) detailView.classList.add('hidden');
  if (!silent) refreshAll();
}

async function deleteWorkflowById(id) {
  if (!await confirmDialog('确定删除该思维导图及其所有节点？')) return;
  await deleteWorkflow(id);
  toast('思维导图已删除');
  if (currentWorkflowId === id) backToWorkflowsList();
  await refreshAll();
}

async function deleteCurrentWorkflow() {
  if (!currentWorkflowId) return;
  await deleteWorkflowById(currentWorkflowId);
}

// ── Mind Map Layout & Rendering ─────────────
function calcLayout(nodes) {
  var root = nodes.find(function(n) { return n.parentId == null; });
  if (!root) return { positions: {}, rootId: null, w: 0, h: 0 };

  var H_GAP = 80, V_GAP = 40;

  function nodeW(n) {
    var s = n.size || 'medium';
    if (s === 'small') return 120;
    if (s === 'large') return 210;
    return 160;
  }

  function nodeH(n) {
    var s = n.size || 'medium';
    if (s === 'small') return 55;
    if (s === 'large') return 90;
    return 70;
  }

  var positions = {};
  // Use custom position if set, otherwise default to 0,0 for root
  positions[root.id] = { x: (root.posX != null) ? root.posX : 0, y: (root.posY != null) ? root.posY : 0 };

  function getBounds(nodeId) {
    var p = positions[nodeId];
    var n = nodes.find(function(x) { return x.id === nodeId; });
    var w = n ? nodeW(n) : 160;
    var h = n ? nodeH(n) : 70;
    if (!p) return { minX: 0, maxX: w, minY: 0, maxY: h };
    var minX = p.x, maxX = p.x + w, minY = p.y, maxY = p.y + h;
    var children = nodes.filter(function(n) { return n.parentId === nodeId; });
    children.forEach(function(c) {
      var b = getBounds(c.id);
      minX = Math.min(minX, b.minX);
      maxX = Math.max(maxX, b.maxX);
      minY = Math.min(minY, b.minY);
      maxY = Math.max(maxY, b.maxY);
    });
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY };
  }

  function layoutChildren(nodeId) {
    var p = positions[nodeId];
    if (!p) return;
    var parentNode = nodes.find(function(x) { return x.id === nodeId; });
    var pw = parentNode ? nodeW(parentNode) : 160;
    var children = nodes.filter(function(n) { return n.parentId === nodeId; });

    var groups = { up: [], down: [], left: [], right: [] };
    children.forEach(function(c) {
      var d = c.direction || 'right';
      if (groups[d]) groups[d].push(c); else groups[d] = [c];
    });

    // Right: stack vertically, extend right
    var ry = p.y;
    groups.right.forEach(function(c) {
      var cw = nodeW(c);
      if (c.posX != null && c.posY != null) {
        positions[c.id] = { x: c.posX, y: c.posY };
      } else {
        positions[c.id] = { x: p.x + pw + H_GAP, y: ry };
        layoutChildren(c.id);
        var b = getBounds(c.id);
        ry = b.maxY + V_GAP;
      }
      layoutChildren(c.id);
    });

    // Left: stack vertically, extend left
    var ly = p.y;
    groups.left.forEach(function(c) {
      var cw = nodeW(c);
      if (c.posX != null && c.posY != null) {
        positions[c.id] = { x: c.posX, y: c.posY };
      } else {
        positions[c.id] = { x: p.x - cw - H_GAP, y: ly };
        layoutChildren(c.id);
        var b = getBounds(c.id);
        ly = b.maxY + V_GAP;
      }
      layoutChildren(c.id);
    });

    // Down: stack horizontally, extend down
    var dx = p.x;
    groups.down.forEach(function(c) {
      var cw = nodeW(c);
      if (c.posX != null && c.posY != null) {
        positions[c.id] = { x: c.posX, y: c.posY };
      } else {
        positions[c.id] = { x: dx, y: p.y + nodeH(parentNode) + V_GAP };
        layoutChildren(c.id);
        var b = getBounds(c.id);
        dx = b.maxX + V_GAP;
      }
      layoutChildren(c.id);
    });

    // Up: stack horizontally, extend up
    var ux = p.x;
    groups.up.forEach(function(c) {
      var cw = nodeW(c);
      if (c.posX != null && c.posY != null) {
        positions[c.id] = { x: c.posX, y: c.posY };
      } else {
        positions[c.id] = { x: ux, y: p.y - nodeH(c) - V_GAP };
        layoutChildren(c.id);
        var b = getBounds(c.id);
        ux = b.maxX + V_GAP;
      }
      layoutChildren(c.id);
    });
  }

  layoutChildren(root.id);

  var bounds = getBounds(root.id);
  var pad = 120;
  var offsetX = -bounds.minX + pad;
  var offsetY = -bounds.minY + pad;

  Object.keys(positions).forEach(function(id) {
    var node = nodes.find(function(n) { return n.id === parseInt(id) || n.id === id; });
    if (node && node.posX != null && node.posY != null) return;
    positions[id].x += offsetX;
    positions[id].y += offsetY;
  });

  return {
    positions: positions,
    rootId: root.id,
    w: bounds.maxX - bounds.minX + pad * 2,
    h: bounds.maxY - bounds.minY + pad * 2
  };
}

function drawConnections(nodes, positions, isKnowledge) {
  function nw(n) {
    var s = n.size || 'medium';
    if (s === 'small') return 120;
    if (s === 'large') return 210;
    return 160;
  }
  function nh(n) {
    var s = n.size || 'medium';
    if (s === 'small') return 55;
    if (s === 'large') return 90;
    return 70;
  }
  var lines = '';
  nodes.forEach(function(n) {
    if (n.parentId == null) return;
    var parentPos = positions[n.parentId];
    var childPos = positions[n.id];
    if (!parentPos || !childPos) return;

    // Start from edge of parent
    var x1, y1, x2, y2;
    var dir = n.direction || 'right';
    var parentNode = nodes.find(function(x) { return x.id === n.parentId; });
    var pw = parentNode ? nw(parentNode) : 160;
    var cw = nw(n);
    var ph = parentNode ? nh(parentNode) : 70;
    var ch = nh(n);

    if (dir === 'right') {
      x1 = parentPos.x + pw; y1 = parentPos.y + ph / 2;
      x2 = childPos.x; y2 = childPos.y + ch / 2;
    } else if (dir === 'left') {
      x1 = parentPos.x; y1 = parentPos.y + ph / 2;
      x2 = childPos.x + cw; y2 = childPos.y + ch / 2;
    } else if (dir === 'down') {
      x1 = parentPos.x + pw / 2; y1 = parentPos.y + ph;
      x2 = childPos.x + cw / 2; y2 = childPos.y;
    } else {
      x1 = parentPos.x + pw / 2; y1 = parentPos.y;
      x2 = childPos.x + cw / 2; y2 = childPos.y + ch;
    }

    var strokeColor;
    if (isKnowledge) {
      strokeColor = '#c4b5fd';
    } else {
      strokeColor = n.done ? '#a7f3d0' : '#fecdd3';
    }
    // Auto-judge: straight line if nearly aligned, otherwise curve
    var dx = Math.abs(x2 - x1);
    var dy = Math.abs(y2 - y1);
    var path;
    if (dy < 25) {
      // nearly horizontal → straight line
      path = 'M' + x1 + ',' + y1 + ' L' + x2 + ',' + y2;
    } else if (dx < 40) {
      // nearly vertical → straight line
      path = 'M' + x1 + ',' + y1 + ' L' + x2 + ',' + y2;
    } else {
      // diagonal → bezier curve
      var cx1 = x1 + (x2 - x1) * 0.4;
      var cy1 = y1;
      var cx2 = x2 - (x2 - x1) * 0.4;
      var cy2 = y2;
      path = 'M' + x1 + ',' + y1 + ' C' + cx1 + ',' + cy1 + ' ' + cx2 + ',' + cy2 + ' ' + x2 + ',' + y2;
    }

    lines += '<path d="' + path + '" stroke="' + strokeColor + '" stroke-width="2" fill="none"/>';
  });
  return lines;
}

async function renderMindMap(workflowId) {
  var canvas = document.getElementById('mindmap-canvas');
  if (!canvas) return;
  cancelQuickAdd();

  try {
    var nodes = await getWorkflowNodes(workflowId);

    var root = nodes.find(function(n) { return n.parentId == null; });
    if (!root) {
      var workflows = await getWorkflows();
      var wf = workflows.find(function(w) { return w.id === workflowId; });
      await addWorkflowNode(workflowId, null, null, wf ? wf.name : '根节点', '');
      return renderMindMap(workflowId);
    }

    var isKnowledge = currentMindmapType === 'knowledge';

  var layout = calcLayout(nodes);
  var positions = layout.positions;
  var canvasW = Math.max(layout.w, 900);
  var canvasH = Math.max(layout.h, 700);

  var svgLines = drawConnections(nodes, positions, isKnowledge);

  // Compute node depth levels for aria-level
  var levelMap = {};
  function assignLevel(nid, level) {
    levelMap[nid] = level;
    nodes.filter(function(x) { return x.parentId === nid; }).forEach(function(child) {
      assignLevel(child.id, level + 1);
    });
  }
  var rootNode = nodes.find(function(x) { return x.parentId == null; });
  if (rootNode) assignLevel(rootNode.id, 1);

  // Arrow SVG for direction buttons (replaces "+" to avoid ad-blocker false positives)
  var arrowUp = '<svg class="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 15l7-7 7 7"/></svg>';
  var arrowDown = '<svg class="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M19 9l-7 7-7-7"/></svg>';
  var arrowLeft = '<svg class="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M15 5l-7 7 7 7"/></svg>';
  var arrowRight = '<svg class="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M9 5l7 7-7 7"/></svg>';

  var nodesHtml = nodes.map(function(n) {
    var pos = positions[n.id];
    if (!pos) return '';
    var isRoot = n.parentId == null;
    var nodeLevel = levelMap[n.id] || 1;
    var knowledgeClass = isKnowledge ? ' knowledge' : '';
    var doneClass = (!isKnowledge && n.done) ? ' done' : '';
    var rootClass = isRoot ? ' root' : '';
    var shape = n.shape || 'rounded';
    var shapeClass = shape !== 'rounded' ? ' shape-' + shape : '';
    var descLimit = isKnowledge ? 80 : 30;
    var descSnippet = (n.description || '').substring(0, descLimit);
    if ((n.description || '').length > descLimit) descSnippet += '...';

    var sizeClass = ' size-' + (n.size || (isKnowledge ? 'large' : 'medium'));
    var bottomHtml = '';
    if (isKnowledge) {
      bottomHtml = '<div class="flex justify-end mt-2 pt-2" style="border-top:1px solid rgba(128,128,128,0.22)">'
        + '<div class="flex gap-0.5">'
          + '<button onclick="event.stopPropagation();showEditNode(' + n.id + ')" class="icon-btn-edit" title="编辑"><svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg></button>'
          + '<button onclick="event.stopPropagation();deleteNodeById(' + n.id + ')" class="icon-btn-del" title="删除"><svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>'
        + '</div>'
      + '</div>';
    } else {
      bottomHtml = '<div class="flex items-center justify-between mt-2 pt-2" style="border-top:1px solid rgba(128,128,128,0.22)">'
        + '<button onclick="event.stopPropagation();toggleNodeDone(' + n.id + ')" class="text-xs px-2 py-0.5 rounded-full font-medium transition-all" style="font-size:0.7rem;'
          + (n.done ? 'background:rgba(16,185,129,0.18);color:#34d399' : 'background:rgba(128,128,128,0.18);color:var(--card-subtext)') + '">'
          + (n.done ? '取消' : '完成') + '</button>'
        + '<div class="flex gap-0.5">'
          + '<button onclick="event.stopPropagation();showEditNode(' + n.id + ')" class="icon-btn-edit" title="编辑"><svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg></button>'
          + '<button onclick="event.stopPropagation();deleteNodeById(' + n.id + ')" class="icon-btn-del" title="删除"><svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>'
        + '</div>'
      + '</div>';
    }
    return '<div class="mindmap-node' + knowledgeClass + doneClass + rootClass + shapeClass + sizeClass + '" role="treeitem" aria-level="' + nodeLevel + '" aria-label="' + esc(n.title) + '" style="left:' + pos.x + 'px; top:' + pos.y + 'px;" data-node-id="' + n.id + '">'
      + '<button class="mindmap-dir-btn top" onclick="event.stopPropagation();quickAddNode(' + n.id + ',\'up\')" aria-label="在上方添加子节点">' + arrowUp + '</button>'
      + '<button class="mindmap-dir-btn bottom" onclick="event.stopPropagation();quickAddNode(' + n.id + ',\'down\')" aria-label="在下方添加子节点">' + arrowDown + '</button>'
      + '<button class="mindmap-dir-btn left" onclick="event.stopPropagation();quickAddNode(' + n.id + ',\'left\')" aria-label="在左侧添加子节点">' + arrowLeft + '</button>'
      + '<button class="mindmap-dir-btn right" onclick="event.stopPropagation();quickAddNode(' + n.id + ',\'right\')" aria-label="在右侧添加子节点">' + arrowRight + '</button>'
      + '<div class="mindmap-node-title">' + esc(n.title) + '</div>'
      + (descSnippet ? '<div class="text-xs" style="color: var(--card-subtext);">' + esc(descSnippet) + '</div>' : '')
      + bottomHtml
    + '</div>';
  }).join('');

  canvas.innerHTML = ''
    + '<div id="mindmap-zoom-container" role="tree" aria-label="思维导图" style="transform:scale(' + mindmapZoom + '); transform-origin:0 0; width:' + canvasW + 'px; height:' + canvasH + 'px;">'
    + '<svg class="mindmap-svg" style="width:' + canvasW + 'px; height:' + canvasH + 'px;">' + svgLines + '</svg>'
    + '<div role="presentation" style="position:relative; width:' + canvasW + 'px; height:' + canvasH + 'px;">'
    + nodesHtml
    + '</div>'
    + '</div>';
  applyMindmapTransform();
  canvas.onwheel = onMindmapWheel;
  canvas.onpointerdown = onMindmapPointerDown;
  canvas.ontouchstart = onMindmapTouchStart;
  canvas.ontouchmove = onMindmapTouchMove;
  canvas.ontouchend = onMindmapTouchEnd;

  if (!document._mmPanBound) {
    document._mmPanBound = true;
    document.addEventListener('pointermove', onPanPointerMove);
    document.addEventListener('pointerup', onPanPointerUp);
  }

  // Attach drag handlers to nodes
  var nodeEls = canvas.querySelectorAll('.mindmap-node');
  nodeEls.forEach(function(nodeEl) {
    var nid = parseInt(nodeEl.getAttribute('data-node-id'));
    if (!nid) return;
    nodeEl.addEventListener('pointerdown', function(e) { onNodePointerDown(e, nid, nodeEl); });
    nodeEl.addEventListener('touchstart', function(e) { onNodePointerDown(e, nid, nodeEl); }, { passive: false });
  });
  // Document-level move/up for drag (attached once)
  if (!document._mmDragBound) {
    document._mmDragBound = true;
    document.addEventListener('pointermove', onNodePointerMove);
    document.addEventListener('pointerup', onNodePointerUp);
    document.addEventListener('touchmove', onNodePointerMove, { passive: false });
    document.addEventListener('touchend', onNodePointerUp);
    // Close export dropdown on outside click
    document.addEventListener('click', function(e) {
      var dd = document.getElementById('export-dropdown');
      var wrap = document.getElementById('export-dropdown-wrapper');
      if (dd && wrap && !wrap.contains(e.target)) dd.classList.add('hidden');
    });
  }

  var badge = document.getElementById('header-badge');
  if (badge) badge.textContent = nodes.length + ' 个节点';

  // Center on root
  var rootPos = positions[layout.rootId];
  if (rootPos) {
    var rootNode = nodes.find(function(n) { return n.id === layout.rootId; });
    var rSize = rootNode ? (rootNode.size || 'medium') : 'medium';
    var rootW = rSize === 'small' ? 120 : rSize === 'large' ? 210 : 160;
    var rootH = rSize === 'small' ? 55 : rSize === 'large' ? 90 : 70;
    mmPanX = canvas.clientWidth / (2 * mindmapZoom) - rootPos.x - rootW / 2;
    mmPanY = canvas.clientHeight / (2 * mindmapZoom) - rootPos.y - rootH / 2;
    applyMindmapTransform();
  }

  } catch (err) {
    console.error('renderMindMap error:', err);
    canvas.innerHTML = '<div class="text-center text-red-400 py-12 text-sm">加载失败: ' + esc(err.message || String(err)) + '<br><button onclick="backToWorkflowsList()" class="text-gray-500 underline mt-2 text-xs">返回列表</button></div>';
  }
}

// ── Mind Map Zoom ──────────────────────────
function updateMindmapZoomLabel() {
  var label = document.getElementById('mindmap-zoom-label');
  if (label) label.textContent = Math.round(mindmapZoom * 100) + '%';
}

function applyMindmapTransform() {
  var container = document.getElementById('mindmap-zoom-container');
  if (container) {
    container.style.transform = 'translate(' + mmPanX + 'px, ' + mmPanY + 'px) scale(' + mindmapZoom + ')';
    container.style.transformOrigin = '0 0';
  }
  updateMindmapZoomLabel();
}

function applyMindmapZoom(oldZoom, anchorX, anchorY) {
  var canvas = document.getElementById('mindmap-canvas');
  if (canvas && oldZoom && oldZoom !== mindmapZoom) {
    var ratio = mindmapZoom / oldZoom;
    var ax = anchorX != null ? anchorX : canvas.clientWidth / 2;
    var ay = anchorY != null ? anchorY : canvas.clientHeight / 2;
    mmPanX = ax - ratio * (ax - mmPanX);
    mmPanY = ay - ratio * (ay - mmPanY);
  }
  applyMindmapTransform();
}

function mindmapZoomIn() {
  var old = mindmapZoom;
  mindmapZoom = Math.min(3, mindmapZoom + 0.1);
  applyMindmapZoom(old);
}

function mindmapZoomOut() {
  var old = mindmapZoom;
  mindmapZoom = Math.max(0.25, mindmapZoom - 0.1);
  applyMindmapZoom(old);
}

function mindmapZoomReset() {
  var old = mindmapZoom;
  mindmapZoom = 1;
  applyMindmapZoom(old);
}

// ── Export Mind Map as Image ────────────────
function toggleExportDropdown(e) {
  e.stopPropagation();
  var dd = document.getElementById('export-dropdown');
  dd.classList.toggle('hidden');
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function wrapText(ctx, text, maxWidth) {
  var chars = text.split('');
  var lines = [];
  var cur = '';
  for (var i = 0; i < chars.length; i++) {
    var test = cur + chars[i];
    if (ctx.measureText(test).width > maxWidth && cur.length > 0) {
      lines.push(cur);
      cur = chars[i];
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [text];
}

async function renderMindmapToCanvas(scale) {
  var nodes = await getWorkflowNodes(currentWorkflowId);
  if (!nodes.length) return null;
  var isKnowledge = currentMindmapType === 'knowledge';
  var layout = calcLayout(nodes);
  var positions = layout.positions;
  var canvasW = Math.max(layout.w, 900);
  var canvasH = Math.max(layout.h, 700);
  scale = scale || 2;
  var canvas = document.createElement('canvas');
  canvas.width = canvasW * scale;
  canvas.height = canvasH * scale;
  var ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // White background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Draw connections via SVG image
  var svgLines = drawConnections(nodes, positions, isKnowledge);
  var svgStr = '<svg xmlns="http://www.w3.org/2000/svg" width="' + canvasW + '" height="' + canvasH + '">' + svgLines + '</svg>';
  var svgBlob = new Blob([svgStr], { type: 'image/svg+xml' });
  var svgUrl = URL.createObjectURL(svgBlob);
  try {
    await new Promise(function(resolve, reject) {
      var img = new Image();
      img.onload = function() { ctx.drawImage(img, 0, 0); URL.revokeObjectURL(svgUrl); resolve(); };
      img.onerror = function() { URL.revokeObjectURL(svgUrl); reject(new Error('SVG load failed')); };
      img.src = svgUrl;
    });
  } catch(e) { URL.revokeObjectURL(svgUrl); }

  // Draw nodes
  var nodeDim = { small: [120, 55, 8], medium: [160, 70, 12], large: [210, 90, 16] };
  nodes.forEach(function(n) {
    var pos = positions[n.id];
    if (!pos) return;
    var size = n.size || (isKnowledge ? 'large' : 'medium');
    var d = nodeDim[size];
    var w = d[0], h = d[1], pad = d[2];
    var x = pos.x, y = pos.y;
    var isRoot = n.parentId == null;
    var shape = n.shape || 'rounded';
    var borderColor = n.done ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.18)';

    ctx.save();
    var radius = shape === 'pill' ? h / 2 : 12;
    roundRect(ctx, x, y, w, h, radius);
    ctx.clip();

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, w, h);

    if (isRoot) {
      var grad = ctx.createLinearGradient(x, y, x + w, y + h);
      grad.addColorStop(0, 'rgba(0,0,0,0.03)');
      grad.addColorStop(1, 'rgba(0,0,0,0.01)');
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);
    }

    if (n.done && !isKnowledge) {
      ctx.fillStyle = 'rgba(0,0,0,0.04)';
      ctx.fillRect(x, y, w, h);
    }

    ctx.beginPath();
    roundRect(ctx, x + 1, y + 1, w - 2, h - 2, Math.max(0, radius - 1));
    ctx.lineWidth = isRoot ? 3 : 2;
    ctx.strokeStyle = borderColor;
    ctx.stroke();

    var titleFontSize = size === 'small' ? 11 : (size === 'large' ? 15 : 13);
    ctx.font = (isRoot ? 'bold ' : '600 ') + titleFontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = (n.done && !isKnowledge) ? '#9ca3af' : '#1f2937';
    ctx.textBaseline = 'top';
    var maxW = w - pad * 2;
    var title = n.title || '';
    var titleLines = wrapText(ctx, title, maxW);
    var maxTitleLines = size === 'small' ? 1 : 2;
    for (var i = 0; i < Math.min(titleLines.length, maxTitleLines); i++) {
      ctx.fillText(titleLines[i], x + pad, y + pad + i * (titleFontSize + 2));
    }

    var descLimit = isKnowledge ? 80 : 30;
    var desc = (n.description || '').substring(0, descLimit);
    if (desc) {
      var descFontSize = size === 'small' ? 9 : (size === 'large' ? 11 : 10);
      ctx.font = descFontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillStyle = '#9ca3af';
      ctx.textBaseline = 'top';
      var descLines = wrapText(ctx, desc, maxW);
      var descY = y + pad + Math.min(titleLines.length, maxTitleLines) * (titleFontSize + 2) + 4;
      var maxDescLines = size === 'small' ? 1 : 2;
      for (var j = 0; j < Math.min(descLines.length, maxDescLines); j++) {
        ctx.fillText(descLines[j], x + pad, descY + j * (descFontSize + 2));
      }
    }

    ctx.restore();
  });

  var wfName = document.getElementById('workflow-detail-title');
  var name = wfName ? wfName.textContent.trim() : '思维导图';
  return { canvas: canvas, name: name, nodes: nodes, isKnowledge: isKnowledge };
}

async function exportMindmapImage(format) {
  try {
    var result = await renderMindmapToCanvas();
    if (!result) { toast('没有可导出的节点'); return; }
    var mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
    var ext = format === 'jpg' ? 'jpg' : 'png';
    result.canvas.toBlob(function(blob) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = result.name + '.' + ext;
      a.click();
      URL.revokeObjectURL(url);
      toast('已导出 ' + result.name + '.' + ext);
    }, mimeType, 0.95);
  } catch (err) {
    console.error('exportMindmapImage error:', err);
    toast('导出失败: ' + (err.message || String(err)));
  }
}

async function exportMindmapPDF() {
  // Open window synchronously (before any await) to avoid popup blocker
  var w = window.open('', '_blank', 'width=900,height=700');
  if (!w) { toast('请允许浏览器弹窗后重试'); return; }
  w.document.write('<html><body style="display:flex;align-items:center;justify-content:center;height:100vh;font-family:sans-serif;color:#888"><p>正在生成...</p></body></html>');
  try {
    var result = await renderMindmapToCanvas();
    if (!result) { w.close(); toast('没有可导出的节点'); return; }
    var dataUrl = result.canvas.toDataURL('image/png');
    w.document.open();
    w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + result.name + '</title>');
    w.document.write('<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;margin:30px;text-align:center;color:#333}img{max-width:100%;height:auto;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,0.1)}h1{margin-bottom:20px;font-size:20px}@media print{body{margin:0}img{max-width:100%;box-shadow:none;border-radius:0}}</style>');
    w.document.write('</head><body><h1>' + result.name + '</h1><img src="' + dataUrl + '" /></body></html>');
    w.document.close();
    w.focus();
    setTimeout(function() { w.print(); }, 800);
    toast('请在打印对话框中保存为 PDF');
  } catch (err) {
    w.close();
    console.error('exportMindmapPDF error:', err);
    toast('导出失败: ' + (err.message || String(err)));
  }
}

async function exportMindmapWord() {
  try {
    // Use 1x scale for smaller image size in Word
    var result = await renderMindmapToCanvas(1);
    if (!result) { toast('没有可导出的节点'); return; }
    // Use JPEG for much smaller data URL than PNG
    var dataUrl = result.canvas.toDataURL('image/jpeg', 0.85);
    var nodes = result.nodes;

    // Build hierarchical outline (text-only, no image dependency)
    var childrenMap = {};
    nodes.forEach(function(n) {
      var pid = n.parentId;
      if (!childrenMap[pid]) childrenMap[pid] = [];
      childrenMap[pid].push(n);
    });

    function buildOutline(pid) {
      var children = childrenMap[pid] || [];
      if (!children.length) return '';
      var html = '<ul>';
      children.forEach(function(child) {
        var prefix = result.isKnowledge ? '' : (child.done ? '[DONE] ' : '[TODO] ');
        html += '<li style="margin-bottom:4px">';
        html += '<strong>' + prefix + esc(child.title) + '</strong>';
        if (child.description) {
          html += '<br><span style="color:#666;font-size:0.9em">' + esc(child.description.substring(0, 200)) + '</span>';
        }
        html += buildOutline(child.id);
        html += '</li>';
      });
      html += '</ul>';
      return html;
    }

    var outline = buildOutline(null);

    var html = '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">';
    html += '<head><meta charset="utf-8"><title>' + result.name + '</title>';
    html += '<style>body{font-family:"Microsoft YaHei",sans-serif;margin:30px;color:#333}h1{font-size:22px;border-bottom:2px solid #374151;padding-bottom:8px}h2{font-size:16px;margin-top:24px;color:#374151}img{max-width:100%;border-radius:12px}ul{margin-left:20px}li{margin:2px 0}</style>';
    html += '</head><body>';
    html += '<h1>' + result.name + '</h1>';
    html += '<p style="color:#888">类型：' + (result.isKnowledge ? '知识导图' : '工作流思维导图') + ' | 节点数：' + nodes.length + ' | 导出时间：' + new Date().toLocaleString() + '</p>';
    html += '<img src="' + dataUrl + '" style="margin:20px 0;border:1px solid #eee" />';
    html += '<h2>节点大纲</h2>';
    html += outline;
    html += '</body></html>';

    var blob = new Blob(['﻿' + html], { type: 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = result.name + '.doc';
    a.click();
    URL.revokeObjectURL(url);
    toast('已导出 ' + result.name + '.doc');
  } catch (err) {
    console.error('exportMindmapWord error:', err);
    toast('导出失败: ' + (err.message || String(err)));
  }
}

function onMindmapWheel(e) {
  if (e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  var old = mindmapZoom;
  var delta = e.deltaY > 0 ? -0.05 : 0.05;
  mindmapZoom = Math.max(0.25, Math.min(3, mindmapZoom + delta));
  var canvas = document.getElementById('mindmap-canvas');
  var rect = canvas.getBoundingClientRect();
  applyMindmapZoom(old, e.clientX - rect.left, e.clientY - rect.top);
}

function onMindmapPointerDown(e) {
  if (e.button !== undefined && e.button !== 0) return;
  if (e.target.closest('.mindmap-node') || e.target.closest('button')) return;
  if (e.target.closest('#mindmap-quick-add')) return;
  var canvas = document.getElementById('mindmap-canvas');
  mmPan = { startX: e.clientX, startY: e.clientY, panX: mmPanX, panY: mmPanY };
  canvas.style.cursor = 'grabbing';
  canvas.setPointerCapture(e.pointerId);
}

function onPanPointerMove(e) {
  if (!mmPan) return;
  mmPanX = mmPan.panX + (e.clientX - mmPan.startX) / mindmapZoom;
  mmPanY = mmPan.panY + (e.clientY - mmPan.startY) / mindmapZoom;
  applyMindmapTransform();
}

function onPanPointerUp(e) {
  if (!mmPan) return;
  var canvas = document.getElementById('mindmap-canvas');
  if (canvas) canvas.style.cursor = '';
  mmPan = null;
}

function onMindmapTouchStart(e) {
  if (e.touches.length === 2) {
    e.preventDefault();
    mmPinchDist0 = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    mmPinchZoom0 = mindmapZoom;
  }
}

function onMindmapTouchMove(e) {
  if (e.touches.length === 2 && mmPinchDist0 > 0) {
    e.preventDefault();
    var dist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    var old = mindmapZoom;
    mindmapZoom = Math.max(0.25, Math.min(3, mmPinchZoom0 * (dist / mmPinchDist0)));
    var cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
    var cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    var canvas = document.getElementById('mindmap-canvas');
    var rect = canvas.getBoundingClientRect();
    applyMindmapZoom(old, cx - rect.left, cy - rect.top);
  }
}

function onMindmapTouchEnd(e) {
  if (e.touches.length < 2) {
    mmPinchDist0 = 0;
  }
}

// ── Quick Add Node ──────────────────────────
function quickAddNode(parentId, direction) {
  cancelQuickAdd();
  quickAddParentId = parentId;
  quickAddDirection = direction;

  var canvas = document.getElementById('mindmap-canvas');
  var nodeEl = canvas.querySelector('[data-node-id="' + parentId + '"]');
  if (!nodeEl) return;

  var nodeRect = nodeEl.getBoundingClientRect();
  var canvasRect = canvas.getBoundingClientRect();

  var popup = document.createElement('div');
  popup.id = 'mindmap-quick-add';
  popup.className = 'mindmap-quick-add';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', '添加子节点');

  // Position near the direction button
  var top = nodeRect.top - canvasRect.top + canvas.scrollTop;
  var left = nodeRect.left - canvasRect.left + canvas.scrollLeft;
  var dirLabels = { up: '上方', down: '下方', left: '左侧', right: '右侧' };

  if (direction === 'up') top -= 60;
  if (direction === 'down') top += 80;
  if (direction === 'left') left -= 170;
  if (direction === 'right') left += 140;

  popup.style.top = Math.max(0, top) + 'px';
  popup.style.left = Math.max(0, left) + 'px';

  popup.innerHTML = '<div style="font-size:0.7rem; color:var(--text-tertiary); margin-bottom:4px">向' + (dirLabels[direction] || direction) + '添加子节点</div>'
    + '<input id="quick-add-input" placeholder="节点标题" onkeydown="if(event.key===\'Enter\')confirmQuickAdd()">'
    + '<div style="display:flex; gap:6px; margin:6px 0;" id="quick-shape-select">'
      + '<button onclick="event.stopPropagation();document.getElementById(\'quick-shape-select\').dataset.shape=\'rounded\';renderQuickShapeBtns()" class="quick-shape-btn quick-opt active" data-shape="rounded" style="border-radius:12px; font-size:0.65rem;">圆角</button>'
      + '<button onclick="event.stopPropagation();document.getElementById(\'quick-shape-select\').dataset.shape=\'pill\';renderQuickShapeBtns()" class="quick-shape-btn quick-opt" data-shape="pill" style="border-radius:30px; font-size:0.65rem;">胶囊</button>'
    + '</div>'
    + '<div style="display:flex; gap:6px; margin:0 0 6px 0;" id="quick-size-select" data-size="' + (currentMindmapType === 'knowledge' ? 'large' : 'medium') + '">'
      + '<button onclick="event.stopPropagation();document.getElementById(\'quick-size-select\').dataset.size=\'small\';renderQuickSizeBtns()" class="quick-size-btn quick-opt" data-size="small" style="border-radius:10px; font-size:0.6rem;">小</button>'
      + '<button onclick="event.stopPropagation();document.getElementById(\'quick-size-select\').dataset.size=\'medium\';renderQuickSizeBtns()" class="quick-size-btn quick-opt' + (currentMindmapType === 'knowledge' ? '' : ' active') + '" data-size="medium" style="border-radius:6px; font-size:0.6rem;">中</button>'
      + '<button onclick="event.stopPropagation();document.getElementById(\'quick-size-select\').dataset.size=\'large\';renderQuickSizeBtns()" class="quick-size-btn quick-opt' + (currentMindmapType === 'knowledge' ? ' active' : '') + '" data-size="large" style="border-radius:6px; font-size:0.6rem;">大</button>'
    + '</div>'
    + '<div class="mindmap-quick-add-btns">'
      + '<button class="mindmap-quick-add-confirm" onclick="confirmQuickAdd()">添加</button>'
      + '<button class="mindmap-quick-add-cancel" onclick="cancelQuickAdd()">取消</button>'
    + '</div>';

  var existing = document.getElementById('mindmap-quick-add');
  if (existing) existing.remove();

  var innerContainer = canvas.querySelector('div[style*="position:relative"]') || canvas;
  innerContainer.appendChild(popup);

  setTimeout(function() {
    var inp = document.getElementById('quick-add-input');
    if (inp) inp.focus();
  }, 50);
}

function renderQuickShapeBtns() {
  var container = document.getElementById('quick-shape-select');
  if (!container) return;
  var selected = container.dataset.shape || 'rounded';
  var btns = container.querySelectorAll('.quick-shape-btn');
  btns.forEach(function(b) {
    b.classList.toggle('active', b.dataset.shape === selected);
  });
}

function renderQuickSizeBtns() {
  var container = document.getElementById('quick-size-select');
  if (!container) return;
  var selected = container.dataset.size || 'medium';
  var btns = container.querySelectorAll('.quick-size-btn');
  btns.forEach(function(b) {
    b.classList.toggle('active', b.dataset.size === selected);
  });
}

async function confirmQuickAdd() {
  var inp = document.getElementById('quick-add-input');
  var title = inp ? inp.value.trim() : '';
  if (!title) { toast('请输入节点标题'); return; }
  if (quickAddParentId == null) return;

  var shapeContainer = document.getElementById('quick-shape-select');
  var shape = shapeContainer ? (shapeContainer.dataset.shape || 'rounded') : 'rounded';
  var sizeContainer = document.getElementById('quick-size-select');
  var size = sizeContainer ? (sizeContainer.dataset.size || 'medium') : 'medium';

  await addWorkflowNode(currentWorkflowId, quickAddParentId, quickAddDirection, title, '', shape, size);
  cancelQuickAdd();
  await renderMindMap(currentWorkflowId);
  var nodes = await getWorkflowNodes(currentWorkflowId);
  var badge = document.getElementById('header-badge');
  if (badge) badge.textContent = nodes.length + ' 个节点';
}

function cancelQuickAdd() {
  var el = document.getElementById('mindmap-quick-add');
  if (el) el.remove();
  quickAddParentId = null;
  quickAddDirection = null;
}

// ── Node Drag (long-press) ───────────────────
function onNodePointerDown(e, nodeId, nodeEl) {
  if (e.button !== undefined && e.button !== 0) return;
  if (e.target.tagName === 'BUTTON' || e.target.closest('button')) return;
  var clientX = e.touches ? e.touches[0].clientX : e.clientX;
  var clientY = e.touches ? e.touches[0].clientY : e.clientY;
  var isTouch = e.pointerType === 'touch' || !!e.touches;
  mmDragInfo = {
    nodeId: nodeId,
    nodeEl: nodeEl,
    startX: clientX,
    startY: clientY,
    nodeLeft: parseFloat(nodeEl.style.left) || 0,
    nodeTop: parseFloat(nodeEl.style.top) || 0,
    timer: isTouch ? setTimeout(function() {
      mmDragInfo.isDragging = true;
      nodeEl.classList.add('dragging');
    }, 400) : null,
    isDragging: false,
    isTouch: isTouch
  };
  // Capture pointer for mouse/pen to ensure we receive all move events
  if (!isTouch && e.pointerId != null) {
    nodeEl.setPointerCapture(e.pointerId);
  }
}

function onNodePointerMove(e) {
  if (!mmDragInfo) return;
  var clientX = e.touches ? e.touches[0].clientX : e.clientX;
  var clientY = e.touches ? e.touches[0].clientY : e.clientY;
  if (!mmDragInfo.isDragging) {
    var dx = Math.abs(clientX - mmDragInfo.startX);
    var dy = Math.abs(clientY - mmDragInfo.startY);
    if (!mmDragInfo.isTouch && (dx > 3 || dy > 3)) {
      mmDragInfo.isDragging = true;
      mmDragInfo.nodeEl.classList.add('dragging');
    } else if (mmDragInfo.isTouch && (dx > 5 || dy > 5)) {
      clearTimeout(mmDragInfo.timer); mmDragInfo = null;
    }
    if (!mmDragInfo || !mmDragInfo.isDragging) return;
  }
  e.preventDefault();
  var dx = (clientX - mmDragInfo.startX) / mindmapZoom;
  var dy = (clientY - mmDragInfo.startY) / mindmapZoom;
  mmDragInfo.nodeEl.style.left = (mmDragInfo.nodeLeft + dx) + 'px';
  mmDragInfo.nodeEl.style.top = (mmDragInfo.nodeTop + dy) + 'px';
}

async function onNodePointerUp(e) {
  if (!mmDragInfo) return;
  if (mmDragInfo.isDragging) {
    var el = mmDragInfo.nodeEl;
    var nid = mmDragInfo.nodeId;
    el.classList.remove('dragging');
    if (!mmDragInfo.isTouch && e.pointerId != null) {
      try { el.releasePointerCapture(e.pointerId); } catch(ex) {}
    }
    var newX = Math.round(parseFloat(el.style.left) || 0);
    var newY = Math.round(parseFloat(el.style.top) || 0);
    mmDragInfo = null;
    await updateWorkflowNode(nid, { posX: newX, posY: newY });
    await renderMindMap(currentWorkflowId);
  } else {
    if (mmDragInfo.timer) clearTimeout(mmDragInfo.timer);
    if (!mmDragInfo.isTouch && e.pointerId != null) {
      try { mmDragInfo.nodeEl.releasePointerCapture(e.pointerId); } catch(ex) {}
    }
    mmDragInfo = null;
  }
}

// ── Node Actions ────────────────────────────
async function toggleNodeDone(nodeId) {
  if (currentMindmapType === 'knowledge') return;
  var nodes = await getWorkflowNodes(currentWorkflowId);
  var node = nodes.find(function(n) { return n.id === nodeId; });
  if (!node) return;
  await updateWorkflowNode(nodeId, { done: !node.done });
  await renderMindMap(currentWorkflowId);
}

async function deleteNodeById(nodeId) {
  if (!await confirmDialog('确定删除该节点及其所有子节点？')) return;
  await deleteWorkflowNode(nodeId);
  toast('节点已删除');
  await renderMindMap(currentWorkflowId);
  var nodes = await getWorkflowNodes(currentWorkflowId);
  var badge = document.getElementById('header-badge');
  if (badge) badge.textContent = nodes.length + ' 个节点';
}

// ── Helpers ───────────────────────────────
function esc(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ── Bootstrap ─────────────────────────────
init().catch(function(e) {
  console.error('Init failed:', e);
  toast('初始化失败，请刷新页面: ' + (e && e.message ? e.message : String(e)));
});

// 回到前台时再检查一次到期提醒
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState === 'visible' && typeof checkMemoReminders === 'function') {
    checkMemoReminders();
  }
});
