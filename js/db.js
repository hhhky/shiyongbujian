const DB_NAME = 'ReviewAppDB';
const DB_VERSION = 10;
// 其他模块（如刷题存储）共用同一个版本号，避免各处写死后不一致
window.__DB_VERSION = DB_VERSION;

// 统一的数据库结构升级逻辑（openDB / dbOp 共用）
function upgradeSchema(db, oldVersion, tx) {
  if (oldVersion < 1) {
    if (!db.objectStoreNames.contains('categories')) {
      db.createObjectStore('categories', { keyPath: 'id', autoIncrement: true });
    }
    if (!db.objectStoreNames.contains('files')) {
      const fs = db.createObjectStore('files', { keyPath: 'id', autoIncrement: true });
      fs.createIndex('categoryId', 'categoryId', { unique: false });
    }
  }

  if (oldVersion < 2) {
    if (!db.objectStoreNames.contains('memos')) {
      const ms = db.createObjectStore('memos', { keyPath: 'id', autoIncrement: true });
      ms.createIndex('createdAt', 'createdAt', { unique: false });
    }
    if (!db.objectStoreNames.contains('workflows')) {
      db.createObjectStore('workflows', { keyPath: 'id', autoIncrement: true });
    }
    if (!db.objectStoreNames.contains('workflow_nodes')) {
      const wns = db.createObjectStore('workflow_nodes', { keyPath: 'id', autoIncrement: true });
      wns.createIndex('workflowId', 'workflowId', { unique: false });
    }
  }

  if (oldVersion < 3) {
    if (db.objectStoreNames.contains('workflow_nodes')) {
      db.deleteObjectStore('workflow_nodes');
    }
    const wns = db.createObjectStore('workflow_nodes', { keyPath: 'id', autoIncrement: true });
    wns.createIndex('workflowId', 'workflowId', { unique: false });
  }

  if (oldVersion < 4) {
    if (!db.objectStoreNames.contains('focus_tasks')) {
      db.createObjectStore('focus_tasks', { keyPath: 'id', autoIncrement: true });
    }
    if (!db.objectStoreNames.contains('focus_sessions')) {
      const fss = db.createObjectStore('focus_sessions', { keyPath: 'id', autoIncrement: true });
      fss.createIndex('taskId', 'taskId', { unique: false });
      fss.createIndex('startAt', 'startAt', { unique: false });
    }
  }

  // v5：课表课程 + 备忘录关联课程。meta 字段留给后续扩展（单双周、调课等）
  if (oldVersion < 5) {
    if (!db.objectStoreNames.contains('courses')) {
      const cs = db.createObjectStore('courses', { keyPath: 'id', autoIncrement: true });
      cs.createIndex('dayOfWeek', 'dayOfWeek', { unique: false });
    }
    if (tx) {
      const memos = tx.objectStore('memos');
      if (!memos.indexNames.contains('courseId')) {
        memos.createIndex('courseId', 'courseId', { unique: false });
      }
    }
  }
  // v6：刷题题库、题目、作答记录与标记
  if (oldVersion < 6) {
    if (!db.objectStoreNames.contains('shua_banks')) {
      db.createObjectStore('shua_banks', { keyPath: 'id', autoIncrement: true });
    }
    if (!db.objectStoreNames.contains('shua_questions')) {
      const sq = db.createObjectStore('shua_questions', { keyPath: 'id', autoIncrement: true });
      sq.createIndex('bankId', 'bankId', { unique: false });
    }
    if (!db.objectStoreNames.contains('shua_records')) {
      const sr = db.createObjectStore('shua_records', { keyPath: 'id', autoIncrement: true });
      sr.createIndex('bankId', 'bankId', { unique: false });
      sr.createIndex('qid', 'qid', { unique: false });
    }
    if (!db.objectStoreNames.contains('shua_flags')) {
      db.createObjectStore('shua_flags', { keyPath: 'qid' });
    }
  }

  // v7：刷题时长与题库组
  if (oldVersion < 7) {
    if (!db.objectStoreNames.contains('shua_time')) {
      db.createObjectStore('shua_time', { keyPath: 'date' });
    }
    if (!db.objectStoreNames.contains('shua_groups')) {
      db.createObjectStore('shua_groups', { keyPath: 'id', autoIncrement: true });
    }
  }

  // v8：自定义背景图资源表 + 备忘提醒字段
  if (oldVersion < 8) {
    if (!db.objectStoreNames.contains('app_assets')) {
      db.createObjectStore('app_assets', { keyPath: 'key' });
    }
    // 旧备忘补 null，不删字段、不重排；读路径 normalizeMemo 还会再兜底一次
    if (tx && db.objectStoreNames.contains('memos')) {
      const memoStore = tx.objectStore('memos');
      memoStore.openCursor().onsuccess = function (e) {
        const cursor = e.target.result;
        if (!cursor) return;
        const m = cursor.value;
        if (m.remindAt === undefined) m.remindAt = null;
        if (m.remindOffsetMin === undefined) m.remindOffsetMin = null;
        if (m.remindFiredAt === undefined) m.remindFiredAt = null;
        cursor.update(m);
        cursor.continue();
      };
    }
  }

  // v9：刷题间隔重复复习队列（qid → 阶数、到期时间）
  if (oldVersion < 9) {
    if (!db.objectStoreNames.contains('shua_review')) {
      db.createObjectStore('shua_review', { keyPath: 'qid' });
    }
  }

  // v10：手写批注页（ink_pages）+ 笔记本（notebooks）
  if (oldVersion < 10) {
    if (!db.objectStoreNames.contains('ink_pages')) {
      db.createObjectStore('ink_pages', { keyPath: 'key' });
    }
    if (!db.objectStoreNames.contains('notebooks')) {
      db.createObjectStore('notebooks', { keyPath: 'id', autoIncrement: true });
    }
  }
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (e) => {
      upgradeSchema(e.target.result, e.oldVersion || 0, e.target.transaction);
    };

    req.onsuccess = (e) => { const db = e.target.result; resolve(db); };
    req.onerror = (e) => reject(e.target.error);
    req.onblocked = () => reject(new Error('数据库被占用，请关闭其他标签页'));
  });
}

function dbOp(storeName, mode, callback) {
  return new Promise((resolve, reject) => {
    const openReq = indexedDB.open(DB_NAME, DB_VERSION);

    openReq.onupgradeneeded = (e) => {
      upgradeSchema(e.target.result, e.oldVersion || 0, e.target.transaction);
    };

    openReq.onsuccess = (e) => {
      const db = e.target.result;
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let reqResult;

      try {
        reqResult = callback(store);
      } catch (err) {
        db.close();
        reject(err);
        return;
      }

      tx.oncomplete = () => {
        db.close();
        resolve(reqResult instanceof IDBRequest ? reqResult.result : reqResult);
      };

      tx.onerror = () => { db.close(); reject(tx.error || new Error('事务失败')); };
      tx.onabort = () => { db.close(); reject(new Error('事务被中止')); };
    };

    openReq.onerror = (e) => reject(e.target.error);
    openReq.onblocked = () => reject(new Error('数据库被占用'));
  });
}

// Category operations
async function addCategory(name, color) {
  return dbOp('categories', 'readwrite', (s) => s.add({ name, color, createdAt: Date.now() }));
}

async function getCategories() {
  return dbOp('categories', 'readonly', (s) => s.getAll());
}

async function deleteCategory(id) {
  return dbOp('categories', 'readwrite', (s) => s.delete(id));
}

// File operations
async function addFile(name, categoryId, type, data, size) {
  return dbOp('files', 'readwrite', (s) => s.add({ name, categoryId, type, data, size, createdAt: Date.now() }));
}

async function getFiles(categoryId) {
  const all = await dbOp('files', 'readonly', (s) => s.getAll());
  if (categoryId) return all.filter(f => f.categoryId === categoryId);
  return all;
}

async function getFileById(id) {
  return dbOp('files', 'readonly', (s) => s.get(id));
}

async function deleteFile(id) {
  await dbOp('files', 'readwrite', (s) => s.delete(id));
  try { await deleteInkByPrefix('doc:' + Number(id) + ':'); } catch (e) { /* 忽略清理失败 */ }
}

async function updateFileName(id, newName) {
  return new Promise((resolve, reject) => {
    var openReq = indexedDB.open(DB_NAME, DB_VERSION);
    openReq.onsuccess = function(e) {
      var db = e.target.result;
      var tx = db.transaction('files', 'readwrite');
      var store = tx.objectStore('files');
      var getReq = store.get(id);
      getReq.onsuccess = function() {
        var file = getReq.result;
        if (!file) { db.close(); reject(new Error('文件不存在')); return; }
        file.name = newName;
        store.put(file);
      };
      getReq.onerror = function() { db.close(); reject(getReq.error); };
      tx.oncomplete = function() { db.close(); resolve(); };
      tx.onerror = function() { db.close(); reject(tx.error); };
    };
    openReq.onerror = function(e) { reject(e.target.error); };
  });
}

// ── Memo operations ────────────────────────
// 旧数据可能缺少 done / doneAt / startDate，读取时补默认值，不重排、不清空
function normalizeMemo(m) {
  if (!m) return m;
  var created = typeof m.createdAt === 'number' ? m.createdAt : Date.now();
  m.done = m.done === true;
  m.doneAt = m.done ? (typeof m.doneAt === 'number' ? m.doneAt : (m.updatedAt || created)) : null;
  m.startDate = (typeof m.startDate === 'number' && m.startDate > 0) ? m.startDate : created;
  // 历史数据里可能存成 "false" / 0 / "0"，只有明确 true 才允许自动删除
  m.autoDelete = m.autoDelete === true;
  // 提醒字段：老数据没有就给 null，避免 NaN 参与比较
  m.remindAt = (typeof m.remindAt === 'number' && m.remindAt > 0) ? m.remindAt : null;
  m.remindOffsetMin = (typeof m.remindOffsetMin === 'number') ? m.remindOffsetMin : null;
  m.remindFiredAt = (typeof m.remindFiredAt === 'number' && m.remindFiredAt > 0) ? m.remindFiredAt : null;
  return m;
}

async function addMemo(title, content, deadline, autoDelete, courseId, startDate, remindAt, remindOffsetMin) {
  return dbOp('memos', 'readwrite', (s) => s.add({
    title: title,
    content: content,
    deadline: deadline || null,
    autoDelete: autoDelete === true,
    done: false,
    doneAt: null,
    startDate: (typeof startDate === 'number' && startDate > 0) ? startDate : Date.now(),
    remindAt: (typeof remindAt === 'number' && remindAt > 0) ? remindAt : null,
    remindOffsetMin: (typeof remindOffsetMin === 'number') ? remindOffsetMin : null,
    remindFiredAt: null,
    courseId: courseId || null,
    meta: {},
    createdAt: Date.now()
  }));
}

async function getMemos() {
  const list = await dbOp('memos', 'readonly', (s) => s.getAll());
  return (list || []).map(normalizeMemo);
}

async function deleteMemo(id) {
  return dbOp('memos', 'readwrite', (s) => s.delete(id));
}

async function updateMemo(id, updates) {
  return new Promise((resolve, reject) => {
    var openReq = indexedDB.open(DB_NAME, DB_VERSION);
    openReq.onsuccess = function(e) {
      var db = e.target.result;
      var tx = db.transaction('memos', 'readwrite');
      var store = tx.objectStore('memos');
      var getReq = store.get(id);
      getReq.onsuccess = function() {
        var memo = getReq.result;
        if (!memo) { db.close(); reject(new Error('备忘录不存在')); return; }
        if (updates.title !== undefined) memo.title = updates.title;
        if (updates.content !== undefined) memo.content = updates.content;
        if (updates.deadline !== undefined) memo.deadline = updates.deadline;
        if (updates.autoDelete !== undefined) memo.autoDelete = updates.autoDelete === true;
        if (updates.courseId !== undefined) memo.courseId = updates.courseId || null;
        if (updates.startDate !== undefined) memo.startDate = updates.startDate || memo.createdAt;
        if (updates.done !== undefined) {
          memo.done = updates.done === true;
          memo.doneAt = memo.done ? Date.now() : null;
        }
        if (updates.doneAt !== undefined) memo.doneAt = updates.doneAt || null;
        if (updates.remindAt !== undefined) {
          const next = (typeof updates.remindAt === 'number' && updates.remindAt > 0) ? updates.remindAt : null;
          if (next !== memo.remindAt) memo.remindFiredAt = null; // 提醒时间变了就重新触发
          memo.remindAt = next;
        }
        if (updates.remindOffsetMin !== undefined) memo.remindOffsetMin = updates.remindOffsetMin;
        if (updates.remindFiredAt !== undefined) memo.remindFiredAt = updates.remindFiredAt || null;
        store.put(normalizeMemo(memo));
      };
      getReq.onerror = function() { db.close(); reject(getReq.error); };
      tx.oncomplete = function() { db.close(); resolve(); };
      tx.onerror = function() { db.close(); reject(tx.error); };
    };
    openReq.onerror = function(e) { reject(e.target.error); };
  });
}

// ── Workflow operations ────────────────────────
async function addWorkflow(name, type) {
  var t = type || 'workflow';
  var id = await dbOp('workflows', 'readwrite', (s) => s.add({ name, type: t, createdAt: Date.now() }));
  // Auto-create root node
  var rootSize = t === 'knowledge' ? 'large' : 'medium';
  await dbOp('workflow_nodes', 'readwrite', (s) => s.add({ workflowId: id, parentId: null, direction: null, title: name, description: '', shape: 'rounded', size: rootSize, posX: null, posY: null, done: false, createdAt: Date.now() }));
  return id;
}

async function getWorkflows() {
  return dbOp('workflows', 'readonly', (s) => s.getAll());
}

async function getWorkflowsByType(type) {
  var all = await dbOp('workflows', 'readonly', (s) => s.getAll());
  return all.filter(function(w) { return (w.type || 'workflow') === type; });
}

async function deleteWorkflow(id) {
  await dbOp('workflows', 'readwrite', (s) => s.delete(id));
  var nodes = await getWorkflowNodes(id);
  for (var i = 0; i < nodes.length; i++) {
    await dbOp('workflow_nodes', 'readwrite', (s) => s.delete(nodes[i].id));
  }
}

// ── Workflow Node operations ────────────────────
async function addWorkflowNode(workflowId, parentId, direction, title, desc, shape, size) {
  return dbOp('workflow_nodes', 'readwrite', (s) => s.add({ workflowId, parentId, direction, title, description: desc || '', shape: shape || 'rounded', size: size || 'medium', posX: null, posY: null, done: false, createdAt: Date.now() }));
}

async function getWorkflowNodes(workflowId) {
  var all = await dbOp('workflow_nodes', 'readonly', (s) => s.getAll());
  return all.filter(function(n) { return n.workflowId === workflowId; });
}

async function updateWorkflowNode(id, updates) {
  return new Promise((resolve, reject) => {
    var openReq = indexedDB.open(DB_NAME, DB_VERSION);
    openReq.onsuccess = function(e) {
      var db = e.target.result;
      var tx = db.transaction('workflow_nodes', 'readwrite');
      var store = tx.objectStore('workflow_nodes');
      var getReq = store.get(id);
      getReq.onsuccess = function() {
        var node = getReq.result;
        if (!node) { db.close(); reject(new Error('节点不存在')); return; }
        if (updates.title !== undefined) node.title = updates.title;
        if (updates.description !== undefined) node.description = updates.description;
        if (updates.done !== undefined) node.done = updates.done;
        if (updates.parentId !== undefined) node.parentId = updates.parentId;
        if (updates.direction !== undefined) node.direction = updates.direction;
        if (updates.shape !== undefined) node.shape = updates.shape;
        if (updates.size !== undefined) node.size = updates.size;
        if (updates.posX !== undefined) node.posX = updates.posX;
        if (updates.posY !== undefined) node.posY = updates.posY;
        store.put(node);
      };
      getReq.onerror = function() { db.close(); reject(getReq.error); };
      tx.oncomplete = function() { db.close(); resolve(); };
      tx.onerror = function() { db.close(); reject(tx.error); };
    };
    openReq.onerror = function(e) { reject(e.target.error); };
  });
}

async function deleteWorkflowNode(id) {
  var all = await dbOp('workflow_nodes', 'readonly', (s) => s.getAll());
  // Collect all descendant IDs recursively
  var toDelete = [];
  function collectDescendants(pid) {
    for (var i = 0; i < all.length; i++) {
      if (all[i].parentId === pid) {
        toDelete.push(all[i].id);
        collectDescendants(all[i].id);
      }
    }
  }
  collectDescendants(id);
  toDelete.push(id);
  for (var i = 0; i < toDelete.length; i++) {
    await dbOp('workflow_nodes', 'readwrite', (s) => s.delete(toDelete[i]));
  }
}

// ── Focus / Pomodoro operations ────────────────
// focus_tasks:    { id, name, color, createdAt }
// focus_sessions: { id, taskId, taskName, startAt, endAt, durationSec, mode, completed }

async function addFocusTask(name, color) {
  return dbOp('focus_tasks', 'readwrite', (s) => s.add({ name, color, createdAt: Date.now() }));
}

async function getFocusTasks() {
  return dbOp('focus_tasks', 'readonly', (s) => s.getAll());
}

async function updateFocusTask(id, updates) {
  return new Promise((resolve, reject) => {
    var openReq = indexedDB.open(DB_NAME, DB_VERSION);
    openReq.onsuccess = function(e) {
      var db = e.target.result;
      var tx = db.transaction('focus_tasks', 'readwrite');
      var store = tx.objectStore('focus_tasks');
      var getReq = store.get(id);
      getReq.onsuccess = function() {
        var task = getReq.result;
        if (!task) { db.close(); reject(new Error('任务不存在')); return; }
        if (updates.name !== undefined) task.name = updates.name;
        if (updates.color !== undefined) task.color = updates.color;
        store.put(task);
      };
      getReq.onerror = function() { db.close(); reject(getReq.error); };
      tx.oncomplete = function() { db.close(); resolve(); };
      tx.onerror = function() { db.close(); reject(tx.error); };
    };
    openReq.onerror = function(e) { reject(e.target.error); };
  });
}

async function deleteFocusTask(id) {
  return dbOp('focus_tasks', 'readwrite', (s) => s.delete(id));
}

async function addFocusSession(session) {
  return dbOp('focus_sessions', 'readwrite', (s) => s.add(session));
}

async function getFocusSessions() {
  return dbOp('focus_sessions', 'readonly', (s) => s.getAll());
}

async function deleteFocusSession(id) {
  return dbOp('focus_sessions', 'readwrite', (s) => s.delete(id));
}

// ── Course / Timetable operations ───────────────
// courses: { id, name, teacher, room, dayOfWeek(1-7), startSection, endSection,
//            startWeek, endWeek, weekParity('all'|'odd'|'even'), color, note, meta }
async function addCourse(data) {
  const course = Object.assign({
    name: '',
    teacher: '',
    room: '',
    dayOfWeek: 1,
    startSection: 1,
    endSection: 2,
    startWeek: 1,
    endWeek: 20,
    weekParity: 'all',
    color: '#0ea5e9',
    note: '',
    meta: {}
  }, data || {});
  course.createdAt = Date.now();
  course.updatedAt = course.createdAt;
  return dbOp('courses', 'readwrite', (s) => s.add(course));
}

async function getCourses() {
  return dbOp('courses', 'readonly', (s) => s.getAll());
}

async function getCourseById(id) {
  return dbOp('courses', 'readonly', (s) => s.get(id));
}

async function updateCourse(id, updates) {
  return new Promise((resolve, reject) => {
    const openReq = indexedDB.open(DB_NAME, DB_VERSION);
    openReq.onupgradeneeded = (e) => {
      upgradeSchema(e.target.result, e.oldVersion || 0, e.target.transaction);
    };
    openReq.onsuccess = (e) => {
      const db = e.target.result;
      const tx = db.transaction('courses', 'readwrite');
      const store = tx.objectStore('courses');
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const course = getReq.result;
        if (!course) { db.close(); reject(new Error('课程不存在')); return; }
        Object.keys(updates || {}).forEach((k) => {
          if (k === 'id' || k === 'createdAt') return;
          course[k] = updates[k];
        });
        course.updatedAt = Date.now();
        store.put(course);
      };
      getReq.onerror = () => { db.close(); reject(getReq.error); };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
    openReq.onerror = (e) => reject(e.target.error);
  });
}

async function deleteCourse(id) {
  return dbOp('courses', 'readwrite', (s) => s.delete(id));
}

async function getMemosByCourse(courseId) {
  const memos = await dbOp('memos', 'readonly', (s) => s.getAll());
  return (memos || []).map(normalizeMemo).filter((m) => m.courseId === courseId);
}

// ── App assets（自定义背景图等）──────────────
// 只存 Blob，不进 localStorage，避免占用 main-thread 的 5MB 配额
async function getAppAsset(key) {
  return dbOp('app_assets', 'readonly', (s) => s.get(key));
}

async function deleteAppAsset(key) {
  return dbOp('app_assets', 'readwrite', (s) => s.delete(key));
}

// ── 手写批注页 / 笔记本 ─────────────────────
// ink_pages: { key: 'doc:<fileId>:<pageIndex>' | 'nb:<notebookId>:<pageId>', strokes: [...], updatedAt }
async function getInkPage(key) {
  const row = await dbOp('ink_pages', 'readonly', (s) => s.get(key));
  return row || null;
}

async function putInkPage(key, strokes) {
  if (!strokes || !strokes.length) {
    return dbOp('ink_pages', 'readwrite', (s) => s.delete(key));
  }
  return dbOp('ink_pages', 'readwrite', (s) => s.put({ key: key, strokes: strokes, updatedAt: Date.now() }));
}

async function deleteInkByPrefix(prefix) {
  return new Promise((resolve, reject) => {
    const openReq = indexedDB.open(DB_NAME, DB_VERSION);
    openReq.onupgradeneeded = (e) => upgradeSchema(e.target.result, e.oldVersion || 0, e.target.transaction);
    openReq.onsuccess = (e) => {
      const db = e.target.result;
      const tx = db.transaction('ink_pages', 'readwrite');
      const store = tx.objectStore('ink_pages');
      let removed = 0;
      store.openCursor().onsuccess = (ev) => {
        const cur = ev.target.result;
        if (!cur) return;
        if (String(cur.key).indexOf(prefix) === 0) {
          cur.delete();
          removed++;
        }
        cur.continue();
      };
      tx.oncomplete = () => { db.close(); resolve(removed); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
    openReq.onerror = (e) => reject(e.target.error);
  });
}

async function getNotebooks() {
  const list = await dbOp('notebooks', 'readonly', (s) => s.getAll());
  return (list || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

async function getNotebook(id) {
  return dbOp('notebooks', 'readonly', (s) => s.get(Number(id)));
}

async function addNotebook(notebook) {
  return dbOp('notebooks', 'readwrite', (s) => s.add(notebook));
}

async function saveNotebook(notebook) {
  notebook.updatedAt = Date.now();
  return dbOp('notebooks', 'readwrite', (s) => s.put(notebook));
}

async function deleteNotebook(id) {
  const key = Number(id);
  await dbOp('notebooks', 'readwrite', (s) => s.delete(key));
  try { await deleteInkByPrefix('nb:' + key + ':'); } catch (e) { /* 忽略清理失败 */ }
}
