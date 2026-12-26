// ─────────────────────────────────────────────
// 手写墨迹引擎：钢笔 / 荧光笔 / 橡皮 + 撤销重做
//   坐标归一化到页面尺寸（0~1），笔宽按页面宽度归一化，缩放后依然清晰
//   文档批注与笔记本共用；PDF 导出也复用这里的笔迹绘制
// ─────────────────────────────────────────────
(function () {
  'use strict';

  var COLORS = ['#1f2937', '#ef4444', '#f97316', '#eab308', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899'];
  var SIZES = [0.0022, 0.0045, 0.008];

  var st = {
    canvas: null,
    ctx: null,
    dpr: 1,
    cssW: 0,
    cssH: 0,
    strokes: [],
    background: null,
    onChange: null,
    enabled: false,
    allowTouch: false,
    allowPen: true,
    allowMouse: true,
    tool: 'pen',
    color: '#1f2937',
    size: 0.0045,
    drawing: null,
    erasing: false,
    eraseTouched: false,
    pointerId: null,
    undoStack: [],
    redoStack: [],
    handlers: null
  };

  try {
    var prefs = JSON.parse(localStorage.getItem('ink-prefs') || '{}');
    if (prefs.tool === 'pen' || prefs.tool === 'highlighter' || prefs.tool === 'eraser') st.tool = prefs.tool;
    if (prefs.color) st.color = prefs.color;
    if (typeof prefs.size === 'number' && prefs.size > 0) st.size = prefs.size;
  } catch (e) { /* 忽略 */ }

  function savePrefs() {
    try {
      localStorage.setItem('ink-prefs', JSON.stringify({ tool: st.tool, color: st.color, size: st.size }));
    } catch (e) { /* 忽略 */ }
  }

  function toolbarHtml(extraHtml) {
    var colors = COLORS.map(function (c) {
      return '<button type="button" class="ink-swatch' + (st.color === c ? ' is-active' : '') + '" data-ink-color="' + c + '" style="background:' + c + '" aria-label="颜色"></button>';
    }).join('');
    var sizes = SIZES.map(function (s, i) {
      var px = [5, 8, 12][i];
      return '<button type="button" class="ink-btn ink-size-btn' + (Math.abs(st.size - s) < 0.0001 ? ' is-active' : '') + '" data-ink-size="' + s + '" aria-label="粗细">'
        + '<span class="ink-size-dot" style="width:' + px + 'px;height:' + px + 'px"></span></button>';
    }).join('');
    return '<div class="ink-toolbar">'
      + '<div class="ink-tb-group">'
      + '<button type="button" class="ink-btn' + (st.tool === 'pen' ? ' is-active' : '') + '" data-ink-tool="pen" title="钢笔">'
      + '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/><circle cx="11" cy="11" r="2"/></svg></button>'
      + '<button type="button" class="ink-btn' + (st.tool === 'highlighter' ? ' is-active' : '') + '" data-ink-tool="highlighter" title="荧光笔">'
      + '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l-6 6v3h9l3-3"/><path d="M22 12l-4.6 4.6a2 2 0 01-2.8 0l-5.2-5.2a2 2 0 010-2.8L14 4l8 8z"/></svg></button>'
      + '<button type="button" class="ink-btn' + (st.tool === 'eraser' ? ' is-active' : '') + '" data-ink-tool="eraser" title="橡皮">'
      + '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 21h10"/><path d="M19.5 12.5l-6-6a2 2 0 00-2.8 0l-7 7a2 2 0 000 2.8l3.2 3.2h4.2l8.4-8.4a2 2 0 000-2.8z"/></svg></button>'
      + '</div>'
      + '<span class="ink-sep"></span>'
      + '<div class="ink-tb-group ink-colors">' + colors + '</div>'
      + '<span class="ink-sep"></span>'
      + '<div class="ink-tb-group">' + sizes + '</div>'
      + '<span class="ink-sep"></span>'
      + '<div class="ink-tb-group">'
      + '<button type="button" class="ink-btn" data-ink-act="undo" title="撤销">'
      + '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/></svg></button>'
      + '<button type="button" class="ink-btn" data-ink-act="redo" title="重做">'
      + '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/></svg></button>'
      + '</div>'
      + (extraHtml ? '<div class="ink-tb-group ink-tb-right">' + extraHtml + '</div>' : '')
      + '</div>';
  }

  function syncToolbars() {
    var bars = document.querySelectorAll('.ink-toolbar');
    for (var i = 0; i < bars.length; i++) {
      var bar = bars[i];
      var tools = bar.querySelectorAll('[data-ink-tool]');
      for (var a = 0; a < tools.length; a++) tools[a].classList.toggle('is-active', tools[a].getAttribute('data-ink-tool') === st.tool);
      var cols = bar.querySelectorAll('[data-ink-color]');
      for (var b = 0; b < cols.length; b++) cols[b].classList.toggle('is-active', cols[b].getAttribute('data-ink-color') === st.color);
      var szs = bar.querySelectorAll('[data-ink-size]');
      for (var c = 0; c < szs.length; c++) szs[c].classList.toggle('is-active', Math.abs(parseFloat(szs[c].getAttribute('data-ink-size')) - st.size) < 0.0001);
      var undos = bar.querySelectorAll('[data-ink-act="undo"]');
      for (var d = 0; d < undos.length; d++) undos[d].disabled = !st.undoStack.length;
      var redos = bar.querySelectorAll('[data-ink-act="redo"]');
      for (var e = 0; e < redos.length; e++) redos[e].disabled = !st.redoStack.length;
    }
  }

  document.addEventListener('click', function (e) {
    var el;
    if ((el = e.target.closest('[data-ink-tool]'))) {
      setTool(el.getAttribute('data-ink-tool'));
      e.preventDefault();
      return;
    }
    if ((el = e.target.closest('[data-ink-color]'))) {
      setColor(el.getAttribute('data-ink-color'));
      e.preventDefault();
      return;
    }
    if ((el = e.target.closest('[data-ink-size]'))) {
      setSize(parseFloat(el.getAttribute('data-ink-size')));
      e.preventDefault();
      return;
    }
    if ((el = e.target.closest('[data-ink-act]'))) {
      var act = el.getAttribute('data-ink-act');
      if (act === 'undo') undo();
      else if (act === 'redo') redo();
      e.preventDefault();
    }
  });

  function setTool(t) {
    if (t !== 'pen' && t !== 'highlighter' && t !== 'eraser') return;
    st.tool = t;
    savePrefs();
    syncToolbars();
  }
  function setColor(c) { if (!c) return; st.color = c; savePrefs(); syncToolbars(); }
  function setSize(s) { if (!(s > 0)) return; st.size = s; savePrefs(); syncToolbars(); }

  function setEnabled(v) {
    st.enabled = !!v;
    updateTouchAction();
  }
  function setAllowTouch(v) {
    st.allowTouch = !!v;
    updateTouchAction();
  }
  function updateTouchAction() {
    if (!st.canvas) return;
    st.canvas.style.touchAction = (st.enabled) ? 'none' : 'auto';
  }

  function attach(canvas, opts) {
    detach();
    opts = opts || {};
    st.canvas = canvas;
    st.ctx = canvas.getContext('2d');
    st.dpr = opts.dpr || Math.min(window.devicePixelRatio || 1, 2);
    st.cssW = opts.cssW;
    st.cssH = opts.cssH;
    canvas.width = Math.round(st.cssW * st.dpr);
    canvas.height = Math.round(st.cssH * st.dpr);
    canvas.style.width = st.cssW + 'px';
    canvas.style.height = st.cssH + 'px';
    st.background = opts.background || null;
    st.strokes = opts.strokes || [];
    st.onChange = opts.onChange || null;
    st.undoStack = [];
    st.redoStack = [];
    st.drawing = null;
    st.erasing = false;
    st.pointerId = null;
    st.handlers = { down: onDown, move: onMove, up: onUp, cancel: onUp };
    canvas.addEventListener('pointerdown', st.handlers.down);
    canvas.addEventListener('pointermove', st.handlers.move);
    canvas.addEventListener('pointerup', st.handlers.up);
    canvas.addEventListener('pointercancel', st.handlers.cancel);
    updateTouchAction();
    redraw();
  }

  function detach() {
    if (st.canvas && st.handlers) {
      st.canvas.removeEventListener('pointerdown', st.handlers.down);
      st.canvas.removeEventListener('pointermove', st.handlers.move);
      st.canvas.removeEventListener('pointerup', st.handlers.up);
      st.canvas.removeEventListener('pointercancel', st.handlers.cancel);
    }
    st.canvas = null;
    st.ctx = null;
    st.handlers = null;
    st.drawing = null;
    st.erasing = false;
    st.pointerId = null;
  }

  function redraw() {
    if (!st.ctx) return;
    var ctx = st.ctx;
    ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
    ctx.clearRect(0, 0, st.cssW, st.cssH);
    if (st.background) {
      ctx.save();
      st.background(ctx, st.cssW, st.cssH);
      ctx.restore();
    }
    ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
    drawStrokesOnto(ctx, st.strokes, st.cssW, st.cssH);
    syncToolbars();
  }

  // 供画布重绘与 PDF 导出共用；ctx 的坐标单位需为 CSS 像素
  function drawStrokesOnto(ctx, strokes, w, h) {
    if (!strokes || !strokes.length) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (var i = 0; i < strokes.length; i++) {
      var s = strokes[i];
      var pts = s.points || [];
      if (!pts.length) continue;
      var isHi = s.tool === 'highlighter';
      ctx.globalAlpha = isHi ? 0.32 : 1;
      ctx.strokeStyle = s.color || '#1f2937';
      ctx.fillStyle = s.color || '#1f2937';
      var baseW = Math.max(0.6, (s.size || 0.004) * w);
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0][0] * w, pts[0][1] * h, Math.max(0.6, baseW / 2), 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      for (var j = 1; j < pts.length; j++) {
        var p0 = pts[j - 1], p1 = pts[j];
        var press = ((p0[2] == null ? 0.5 : p0[2]) + (p1[2] == null ? 0.5 : p1[2])) / 2;
        ctx.lineWidth = isHi ? baseW * 2.6 : baseW * (0.55 + 0.75 * press);
        ctx.beginPath();
        ctx.moveTo(p0[0] * w, p0[1] * h);
        ctx.lineTo(p1[0] * w, p1[1] * h);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function pointOf(e) {
    var r = st.canvas.getBoundingClientRect();
    var x = (e.clientX - r.left) / Math.max(1, r.width);
    var y = (e.clientY - r.top) / Math.max(1, r.height);
    var p = e.pressure;
    if (e.pointerType !== 'pen' || !p || p <= 0) p = 0.5;
    return [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000, Math.round(p * 100) / 100];
  }

  function pushUndoSnapshot() {
    st.undoStack.push(JSON.stringify(st.strokes));
    if (st.undoStack.length > 60) st.undoStack.shift();
    st.redoStack = [];
  }

  function onDown(e) {
    if (!st.enabled || !st.canvas) return;
    if (st.drawing || st.erasing) return;
    if (e.pointerType === 'pen') { if (!st.allowPen) return; }
    else if (e.pointerType === 'touch') { if (!st.allowTouch) return; }
    else if (e.pointerType === 'mouse') { if (!st.allowMouse) return; }
    else return;
    e.preventDefault();
    st.pointerId = e.pointerId;
    try { st.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    pushUndoSnapshot();
    if (st.tool === 'eraser') {
      st.erasing = true;
      st.eraseTouched = false;
      eraseAt(pointOf(e));
      return;
    }
    var pt = pointOf(e);
    st.drawing = { tool: st.tool, color: st.color, size: st.size, points: [pt] };
    st.strokes.push(st.drawing);
  }

  function onMove(e) {
    if (!st.canvas) return;
    if (st.drawing) {
      if (e.pointerId !== st.pointerId) return;
      e.preventDefault();
      var list = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
      if (!list.length) list = [e];
      var pts = st.drawing.points;
      for (var i = 0; i < list.length; i++) {
        var pt = pointOf(list[i]);
        var prev = pts[pts.length - 1];
        if (Math.abs(pt[0] - prev[0]) < 0.0004 && Math.abs(pt[1] - prev[1]) < 0.0004) continue;
        pts.push(pt);
        drawLiveSegment(prev, pt);
      }
    } else if (st.erasing && e.pointerId === st.pointerId) {
      e.preventDefault();
      eraseAt(pointOf(e));
    }
  }

  function drawLiveSegment(p0, p1) {
    var ctx = st.ctx;
    var s = st.drawing;
    if (!ctx || !s) return;
    var isHi = s.tool === 'highlighter';
    ctx.save();
    ctx.globalAlpha = isHi ? 0.32 : 1;
    ctx.strokeStyle = s.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    var baseW = Math.max(0.6, s.size * st.cssW);
    var press = ((p0[2] == null ? 0.5 : p0[2]) + (p1[2] == null ? 0.5 : p1[2])) / 2;
    ctx.lineWidth = isHi ? baseW * 2.6 : baseW * (0.55 + 0.75 * press);
    ctx.beginPath();
    ctx.moveTo(p0[0] * st.cssW, p0[1] * st.cssH);
    ctx.lineTo(p1[0] * st.cssW, p1[1] * st.cssH);
    ctx.stroke();
    ctx.restore();
  }

  function distToSegment(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    var len2 = dx * dx + dy * dy;
    var t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    var qx = x1 + t * dx, qy = y1 + t * dy;
    return Math.hypot(px - qx, py - qy);
  }

  function eraseAt(pt) {
    var w = st.cssW, h = st.cssH;
    var x = pt[0] * w, y = pt[1] * h;
    var radius = Math.max(14, 16 * Math.min(w, h) / 800);
    var idx = -1;
    for (var i = st.strokes.length - 1; i >= 0; i--) {
      var s = st.strokes[i];
      var pts = s.points || [];
      var hit = false;
      if (pts.length === 1) {
        hit = Math.hypot(pts[0][0] * w - x, pts[0][1] * h - y) <= radius + 4;
      } else {
        for (var j = 1; j < pts.length; j++) {
          if (distToSegment(x, y, pts[j - 1][0] * w, pts[j - 1][1] * h, pts[j][0] * w, pts[j][1] * h) <= radius) {
            hit = true;
            break;
          }
        }
      }
      if (hit) { idx = i; break; }
    }
    if (idx >= 0) {
      st.strokes.splice(idx, 1);
      st.eraseTouched = true;
      redraw();
    }
  }

  function onUp(e) {
    if (!st.canvas) return;
    if (e.pointerId !== st.pointerId) return;
    var hadDraw = !!st.drawing;
    var hadErase = st.erasing;
    st.drawing = null;
    st.erasing = false;
    st.pointerId = null;
    try { st.canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (hadDraw || (hadErase && st.eraseTouched)) {
      redraw();
      commit();
    } else if (hadErase) {
      st.undoStack.pop();
      syncToolbars();
    }
  }

  function commit() {
    if (st.onChange) {
      try { st.onChange(st.strokes); } catch (e) { /* ignore */ }
    }
    syncToolbars();
  }

  function undo() {
    if (!st.undoStack.length) return;
    st.redoStack.push(JSON.stringify(st.strokes));
    st.strokes = JSON.parse(st.undoStack.pop());
    redraw();
    commit();
  }

  function redo() {
    if (!st.redoStack.length) return;
    st.undoStack.push(JSON.stringify(st.strokes));
    st.strokes = JSON.parse(st.redoStack.pop());
    redraw();
    commit();
  }

  // ── 导出 PDF ───────────────────────────────
  function bytesToBase64(bytes) {
    var chunk = 0x8000, parts = [];
    for (var i = 0; i < bytes.length; i += chunk) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
    }
    return btoa(parts.join(''));
  }

  async function deliverBlob(blob, filename) {
    var bytes = new Uint8Array(await blob.arrayBuffer());
    if (window.AndroidFile && typeof window.AndroidFile.saveBase64 === 'function') {
      try {
        window.__savedFileLabel = 'PDF';
        window.AndroidFile.saveBase64(filename, bytesToBase64(bytes), 'application/pdf');
        return 'android';
      } catch (e) { /* 降级到浏览器下载 */ }
    }
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    return 'browser';
  }

  // canvases: 按页排好序的 canvas 列表，每页会嵌入成图片生成一份 PDF
  async function savePdfFromCanvases(canvases, filename) {
    await loadScript('js/pdf-lib.min.js');
    var PDFLib = window.PDFLib;
    if (!PDFLib) throw new Error('PDF 组件加载失败');
    var pdf = await PDFLib.PDFDocument.create();
    var A4W = 595.28, A4H = 841.89;
    for (var i = 0; i < canvases.length; i++) {
      var c = canvases[i];
      var jpg = c.toDataURL('image/jpeg', 0.9);
      var bin = atob(jpg.split(',')[1]);
      var bytes = new Uint8Array(bin.length);
      for (var k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
      var img = await pdf.embedJpg(bytes);
      var s = Math.min(A4W / c.width, A4H / c.height);
      var pw = c.width * s, ph = c.height * s;
      var page = pdf.addPage([pw, ph]);
      page.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
    }
    var out = await pdf.save();
    var blob = new Blob([out], { type: 'application/pdf' });
    return deliverBlob(blob, filename);
  }

  window.Ink = {
    toolbarHtml: toolbarHtml,
    attach: attach,
    detach: detach,
    redraw: redraw,
    setTool: setTool,
    setColor: setColor,
    setSize: setSize,
    setEnabled: setEnabled,
    setAllowTouch: setAllowTouch,
    undo: undo,
    redo: redo,
    syncToolbars: syncToolbars,
    drawStrokesOnto: drawStrokesOnto,
    savePdfFromCanvases: savePdfFromCanvases,
    isEnabled: function () { return st.enabled; },
    touchDrawActive: function () { return st.enabled && st.allowTouch; },
    getTool: function () { return st.tool; }
  };
})();
