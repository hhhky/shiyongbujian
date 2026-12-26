// ─────────────────────────────────────────────
// 笔记本：空白手写本（空白 / 横线 / 方格 / 康奈尔）
//   新建、列表、多页手写、导出 PDF；手写内容存 ink_pages（key: nb:<id>:<pageId>）
// ─────────────────────────────────────────────
(function () {
  'use strict';

  var nb = { current: null, pageIndex: 0, exporting: false, swipe: null, newTemplate: 'blank' };
  var PAGE_RATIO = 297 / 210;
  var TEMPLATES = [
    { id: 'blank', name: '空白' },
    { id: 'lined', name: '横线' },
    { id: 'grid', name: '方格' },
    { id: 'cornell', name: '康奈尔' }
  ];

  function el(id) { return document.getElementById(id); }
  function uid() { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function templateName(id) {
    var t = TEMPLATES.find(function (x) { return x.id === id; });
    return t ? t.name : '空白';
  }

  function formatDay(ts) {
    var d = new Date(ts || Date.now());
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  // 纸张底色 + 模板线（ctx 为 CSS 像素坐标系）
  function drawPaper(ctx, w, h, template) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d7dce6';
    ctx.lineWidth = 1;
    if (template === 'lined') {
      var gap = h / 26;
      for (var y = gap * 2; y < h - gap; y += gap) {
        ctx.beginPath(); ctx.moveTo(w * 0.07, y); ctx.lineTo(w * 0.93, y); ctx.stroke();
      }
    } else if (template === 'grid') {
      var cell = w / 16;
      ctx.strokeStyle = '#e2e7ef';
      for (var x = cell; x < w; x += cell) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (var y2 = cell; y2 < h; y2 += cell) { ctx.beginPath(); ctx.moveTo(0, y2); ctx.lineTo(w, y2); ctx.stroke(); }
    } else if (template === 'cornell') {
      var cue = w * 0.3;
      var top = h * 0.16;
      var bottom = h * 0.86;
      ctx.beginPath(); ctx.moveTo(cue, 0); ctx.lineTo(cue, bottom); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(w, top); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, bottom); ctx.lineTo(w, bottom); ctx.stroke();
      var gap2 = (bottom - top) / 16;
      for (var y3 = top + gap2; y3 < bottom; y3 += gap2) {
        ctx.beginPath(); ctx.moveTo(cue, y3); ctx.lineTo(w, y3); ctx.stroke();
      }
    }
  }

  // ── 列表页 ─────────────────────────────────
  async function renderNotebooks() {
    var box = el('notebooks-list');
    if (!box) return;
    var list = [];
    try { list = await getNotebooks(); } catch (e) { list = []; }
    if (!list.length) {
      box.innerHTML = '<div class="text-center text-gray-400 py-12 text-sm col-span-full">还没有笔记本，点击上方新建</div>';
      return;
    }
    box.innerHTML = list.map(function (n) {
      var tpl = n.template || 'blank';
      var coverInner = tpl === 'lined' ? '<div class="nb-cover-lines"></div>'
        : tpl === 'grid' ? '<div class="nb-cover-grid"></div>'
        : tpl === 'cornell' ? '<div class="nb-cover-cornell"></div>'
        : '';
      return '<div class="relative rounded-[20px] p-3 cursor-pointer card-hover" style="background: var(--card-bg); backdrop-filter: var(--card-backdrop); -webkit-backdrop-filter: var(--card-backdrop); border: var(--card-border); box-shadow: var(--card-box-shadow);" onclick="openNotebook(' + n.id + ')">'
        + '<div class="nb-cover rounded-[12px] mb-2.5" style="aspect-ratio: 210 / 297; border: 1px solid rgba(128,128,128,0.18);">' + coverInner + '</div>'
        + '<p class="text-sm font-semibold truncate" style="color: var(--card-text);">' + esc(n.name) + '</p>'
        + '<p class="text-[11px] mt-0.5" style="color: var(--card-subtext);">' + esc(templateName(tpl)) + ' · ' + (n.pages ? n.pages.length : 0) + ' 页 · ' + formatDay(n.updatedAt) + '</p>'
        + '<button onclick="event.stopPropagation();deleteNotebookById(' + n.id + ')" class="absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center text-gray-400 hover:text-red-500" style="background: rgba(128,128,128,0.12);" aria-label="删除">'
        + '<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg></button>'
        + '</div>';
    }).join('');
  }

  // ── 新建 ───────────────────────────────────
  function showNbCreate() {
    nb.newTemplate = 'blank';
    el('nb-name-input').value = '';
    renderNbTemplateChips();
    el('nb-create-modal').classList.remove('hidden');
    setTimeout(function () { try { el('nb-name-input').focus(); } catch (e) { /* ignore */ } }, 60);
  }

  function hideNbCreate() {
    el('nb-create-modal').classList.add('hidden');
  }

  function renderNbTemplateChips() {
    var box = el('nb-template-chips');
    if (!box) return;
    box.innerHTML = TEMPLATES.map(function (t) {
      var on = nb.newTemplate === t.id;
      return '<button type="button" class="shua-pill' + (on ? ' is-accent' : '') + '" onclick="selectNbTemplate(\'' + t.id + '\')">' + t.name + '</button>';
    }).join('');
  }

  function selectNbTemplate(id) {
    nb.newTemplate = id;
    renderNbTemplateChips();
  }

  async function confirmCreateNotebook() {
    var name = String(el('nb-name-input').value || '').trim();
    if (!name) { toast('请输入笔记本名称'); return; }
    var book = { name: name, template: nb.newTemplate, pages: [{ id: uid() }], createdAt: Date.now(), updatedAt: Date.now() };
    try {
      var id = await addNotebook(book);
      hideNbCreate();
      await renderNotebooks();
      await openNotebook(id);
    } catch (e) {
      toast('创建失败：' + (e && e.message ? e.message : '未知错误'));
    }
  }

  async function deleteNotebookById(id) {
    if (!await confirmDialog('删除这个笔记本？里面的手写内容会一起删除。')) return;
    try {
      await deleteNotebook(id);
      toast('已删除');
      await renderNotebooks();
    } catch (e) {
      toast('删除失败');
    }
  }

  // ── 编辑器 ─────────────────────────────────
  async function openNotebook(id) {
    var n = null;
    try { n = await getNotebook(Number(id)); } catch (e) { /* ignore */ }
    if (!n) { toast('笔记本不存在'); return; }
    if (!n.pages || !n.pages.length) n.pages = [{ id: uid() }];
    nb.current = n;
    nb.pageIndex = 0;
    el('nb-editor-title').textContent = n.name;
    el('nb-toolbar').innerHTML = Ink.toolbarHtml();
    el('nb-overlay').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    await layoutNotebookCanvas();
  }

  async function layoutNotebookCanvas() {
    var wrap = el('nb-stage-wrap');
    var cvs = el('nb-canvas');
    if (!wrap || !cvs || !nb.current) return;
    var maxW = Math.max(200, wrap.clientWidth - 20);
    var maxH = Math.max(260, wrap.clientHeight - 20);
    var w = Math.min(maxW, maxH / PAGE_RATIO);
    var h = w * PAGE_RATIO;
    var page = nb.current.pages[nb.pageIndex];
    var key = 'nb:' + nb.current.id + ':' + page.id;
    var row = null;
    try { row = await getInkPage(key); } catch (e) { /* ignore */ }
    var template = nb.current.template || 'blank';
    Ink.attach(cvs, {
      cssW: Math.round(w),
      cssH: Math.round(h),
      strokes: row ? (row.strokes || []) : [],
      background: function (ctx, cw, ch) { drawPaper(ctx, cw, ch, template); },
      onChange: function (strokes) {
        putInkPage(key, strokes).catch(function () {});
        if (nb.current) {
          nb.current.updatedAt = Date.now();
          saveNotebook(nb.current).catch(function () {});
        }
      }
    });
    Ink.setEnabled(true);
    Ink.setAllowTouch(!isTabletLayout());
    Ink.syncToolbars();
    updateNotebookPager();
  }

  function updateNotebookPager() {
    var ind = el('nb-page-indicator');
    if (ind && nb.current) ind.textContent = (nb.pageIndex + 1) + '/' + nb.current.pages.length;
  }

  async function notebookPrevPage() {
    if (!nb.current || nb.pageIndex <= 0) return;
    nb.pageIndex--;
    await layoutNotebookCanvas();
  }

  async function notebookNextPage() {
    if (!nb.current || nb.pageIndex >= nb.current.pages.length - 1) return;
    nb.pageIndex++;
    await layoutNotebookCanvas();
  }

  async function notebookAddPage() {
    if (!nb.current) return;
    nb.current.pages.push({ id: uid() });
    nb.current.updatedAt = Date.now();
    await saveNotebook(nb.current);
    nb.pageIndex = nb.current.pages.length - 1;
    await layoutNotebookCanvas();
  }

  async function notebookDeletePage() {
    if (!nb.current) return;
    if (nb.current.pages.length <= 1) { toast('至少保留一页'); return; }
    if (!await confirmDialog('删除当前这一页？')) return;
    var page = nb.current.pages[nb.pageIndex];
    try { await putInkPage('nb:' + nb.current.id + ':' + page.id, []); } catch (e) { /* ignore */ }
    nb.current.pages.splice(nb.pageIndex, 1);
    if (nb.pageIndex >= nb.current.pages.length) nb.pageIndex = nb.current.pages.length - 1;
    nb.current.updatedAt = Date.now();
    await saveNotebook(nb.current);
    await layoutNotebookCanvas();
  }

  async function closeNotebookEditor() {
    Ink.detach();
    el('nb-overlay').classList.add('hidden');
    document.body.style.overflow = '';
    nb.current = null;
    await renderNotebooks();
  }

  // 平板：手指左右滑动翻页（笔仍用于书写）
  function nbTouchStart(e) {
    if (e.touches.length !== 1 || Ink.touchDrawActive()) { nb.swipe = null; return; }
    var t = e.touches[0];
    nb.swipe = { x: t.clientX, y: t.clientY, t: Date.now() };
  }

  function nbTouchEnd(e) {
    if (!nb.swipe) return;
    var s = nb.swipe;
    nb.swipe = null;
    if (Ink.touchDrawActive()) return;
    var t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    var dx = t.clientX - s.x;
    var dy = t.clientY - s.y;
    if (Date.now() - s.t > 900) return;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy)) return;
    if (dx < 0) notebookNextPage(); else notebookPrevPage();
  }

  async function exportNotebookPdf() {
    var n = nb.current;
    if (!n || nb.exporting) return;
    nb.exporting = true;
    try {
      toast('正在生成 PDF…');
      var canvases = [];
      var W = 1240, H = Math.round(W * PAGE_RATIO);
      for (var i = 0; i < n.pages.length; i++) {
        var page = n.pages[i];
        var row = await getInkPage('nb:' + n.id + ':' + page.id);
        var c = document.createElement('canvas');
        c.width = W; c.height = H;
        var ctx = c.getContext('2d');
        drawPaper(ctx, W, H, n.template || 'blank');
        if (row && row.strokes && row.strokes.length) Ink.drawStrokesOnto(ctx, row.strokes, W, H);
        canvases.push(c);
      }
      var res = await Ink.savePdfFromCanvases(canvases, (n.name || '笔记本') + '.pdf');
      if (res === 'browser') toast('已导出 PDF');
    } catch (e) {
      console.error('导出失败', e);
      toast('导出失败：' + (e && e.message ? e.message : '未知错误'));
    } finally {
      nb.exporting = false;
    }
  }

  // 窗口尺寸变化（平板横竖屏切换）时重排画布
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    if (!nb.current) return;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { layoutNotebookCanvas(); }, 200);
  });

  window.renderNotebooks = renderNotebooks;
  window.showNbCreate = showNbCreate;
  window.hideNbCreate = hideNbCreate;
  window.selectNbTemplate = selectNbTemplate;
  window.confirmCreateNotebook = confirmCreateNotebook;
  window.deleteNotebookById = deleteNotebookById;
  window.openNotebook = openNotebook;
  window.closeNotebookEditor = closeNotebookEditor;
  window.notebookPrevPage = notebookPrevPage;
  window.notebookNextPage = notebookNextPage;
  window.notebookAddPage = notebookAddPage;
  window.notebookDeletePage = notebookDeletePage;
  window.exportNotebookPdf = exportNotebookPdf;
  window.nbTouchStart = nbTouchStart;
  window.nbTouchEnd = nbTouchEnd;
})();
