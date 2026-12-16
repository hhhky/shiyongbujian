/**
 * 刷题本地存储：题库、题目、作答记录、收藏/斩题标记
 * 数据放在 ReviewAppDB 的 shua_* 表里，题目按题一条记录，避免 localStorage 5MB 限制
 */
(function () {
  'use strict';

  const DB_NAME = 'ReviewAppDB';
  const DB_VERSION = (typeof window.__DB_VERSION === 'number') ? window.__DB_VERSION : 9;
  const SESSION_KEY = 'shua-session';
  const RECORD_LIMIT = 6000;

  function openDBReq() {
    return new Promise(function (resolve, reject) {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (e) {
        if (typeof upgradeSchema === 'function') upgradeSchema(e.target.result, e.oldVersion || 0, e.target.transaction);
      };
      req.onsuccess = function (e) { resolve(e.target.result); };
      req.onerror = function (e) { reject(e.target.error); };
      req.onblocked = function () { reject(new Error('数据库被占用，请关闭其他标签页')); };
    });
  }

  // 单表事务：callback 返回 IDBRequest 时取它的 result
  function op(storeName, mode, callback) {
    return openDBReq().then(function (db) {
      return new Promise(function (resolve, reject) {
        let tx;
        try { tx = db.transaction(storeName, mode); } catch (e) { db.close(); reject(e); return; }
        const store = tx.objectStore(storeName);
        let req;
        try { req = callback(store); } catch (e) { db.close(); reject(e); return; }
        tx.oncomplete = function () { db.close(); resolve(req && req.result !== undefined ? req.result : undefined); };
        tx.onerror = function () { db.close(); reject(tx.error || new Error('事务失败')); };
        tx.onabort = function () { db.close(); reject(new Error('事务被中止')); };
      });
    });
  }

  function getAll(storeName) {
    return op(storeName, 'readonly', function (s) { return s.getAll(); }).then(function (v) { return v || []; });
  }

  function getByIndex(storeName, indexName, key) {
    return openDBReq().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).index(indexName).getAll(key);
        req.onsuccess = function () { db.close(); resolve(req.result || []); };
        req.onerror = function () { db.close(); reject(req.error); };
      });
    });
  }

  // ── 题库 ──────────────────────────────────
  function getBanks() {
    return getAll('shua_banks').then(function (list) {
      return list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    });
  }

  function getBank(bankId) {
    return op('shua_banks', 'readonly', function (s) { return s.get(Number(bankId)); });
  }

  // 两段式写入：先拿到自增 id，再写题目
  function addBank(name, questions, sourceFileName) {
    const bank = {
      name: name || '未命名题库',
      sourceFileName: sourceFileName || '',
      count: 0,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    return op('shua_banks', 'readwrite', function (s) { return s.add(bank); }).then(function (bankId) {
      const rows = questions.map(function (q, i) {
        return Object.assign({}, q, {
          id: bankId * 1000000 + (i + 1),
          bankId: bankId,
          seq: i + 1,
          qid: bankId * 1000000 + (i + 1)
        });
      });
      return openDBReq().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(['shua_questions', 'shua_banks'], 'readwrite');
          const qStore = tx.objectStore('shua_questions');
          rows.forEach(function (row) { qStore.put(row); });
          const bStore = tx.objectStore('shua_banks');
          const getReq = bStore.get(bankId);
          getReq.onsuccess = function () {
            const b = getReq.result;
            if (b) {
              b.count = rows.length;
              b.updatedAt = Date.now();
              bStore.put(b);
            }
          };
          tx.oncomplete = function () { db.close(); resolve(bankId); };
          tx.onerror = function () { db.close(); reject(tx.error); };
          tx.onabort = function () { db.close(); reject(new Error('写入题库失败')); };
        });
      });
    });
  }

  function renameBank(bankId, name) {
    return openDBReq().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction('shua_banks', 'readwrite');
        const store = tx.objectStore('shua_banks');
        const getReq = store.get(Number(bankId));
        getReq.onsuccess = function () {
          const bank = getReq.result;
          if (!bank) { tx.abort(); return; }
          bank.name = name;
          bank.updatedAt = Date.now();
          store.put(bank);
        };
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); reject(tx.error); };
        tx.onabort = function () { db.close(); reject(new Error('题库不存在')); };
      });
    });
  }

  function removeBank(bankId) {
    const id = Number(bankId);
    return getByIndex('shua_questions', 'bankId', id).then(function (rows) {
      return openDBReq().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(['shua_banks', 'shua_questions'], 'readwrite');
          tx.objectStore('shua_banks').delete(id);
          const qStore = tx.objectStore('shua_questions');
          rows.forEach(function (row) { qStore.delete(row.id); });
          tx.oncomplete = function () { db.close(); resolve(true); };
          tx.onerror = function () { db.close(); reject(tx.error); };
        });
      });
    }).then(function (r) {
      // 题库删掉后，队列里属于它的复习项一并清掉
      return reviewRemoveByBank(id).then(function () { return r; });
    });
  }

  function getQuestions(bankId) {
    return getByIndex('shua_questions', 'bankId', Number(bankId)).then(function (rows) {
      return rows
        .sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); })
        .map(function (row) {
          return {
            id: row.seq,
            qid: row.qid,
            bankId: row.bankId,
            chapter: row.chapter || '',
            type: row.type,
            subtype: row.subtype || null,
            stem: row.stem,
            sharedStem: row.sharedStem || null,
            sharedOptions: row.sharedOptions || [],
            options: row.options || [],
            answer: row.answer || '',
            analysis: row.analysis || ''
          };
        });
    });
  }

  // ── 作答记录 ──────────────────────────────
  function getRecords() {
    return getAll('shua_records');
  }

  function getRecordsByBank(bankId) {
    return getByIndex('shua_records', 'bankId', Number(bankId));
  }

  function addRecord(record) {
    return op('shua_records', 'readwrite', function (s) { return s.add(record); }).then(function () {
      return op('shua_records', 'readonly', function (s) { return s.count(); });
    }).then(function (count) {
      if (!count || count <= RECORD_LIMIT) return;
      return openDBReq().then(function (db) {
        return new Promise(function (resolve) {
          const tx = db.transaction('shua_records', 'readwrite');
          const store = tx.objectStore('shua_records');
          let removed = 0;
          const target = count - RECORD_LIMIT;
          store.openCursor().onsuccess = function (e) {
            const cursor = e.target.result;
            if (!cursor || removed >= target) return;
            cursor.delete();
            removed++;
            cursor.continue();
          };
          tx.oncomplete = function () { db.close(); resolve(); };
          tx.onerror = function () { db.close(); resolve(); };
        });
      });
    });
  }

  // ── 标记（收藏 / 斩题）────────────────────
  function getFlags() {
    return getAll('shua_flags').then(function (list) {
      const map = {};
      list.forEach(function (f) { map[f.qid] = f; });
      return map;
    });
  }

  function getFlag(qid) {
    return op('shua_flags', 'readonly', function (s) { return s.get(Number(qid)); }).then(function (v) { return v || {}; });
  }

  function setFlag(qid, field, value) {
    const key = Number(qid);
    return getFlag(key).then(function (flag) {
      const item = Object.assign({ qid: key }, flag);
      item[field] = !!value;
      if (!item.favorite && !item.killed && !item.starred) {
        return op('shua_flags', 'readwrite', function (s) { return s.delete(key); });
      }
      return op('shua_flags', 'readwrite', function (s) { return s.put(item); });
    });
  }

  // ── 间隔重复复习队列 ──────────────────────
  // { qid, bankId, stage, dueAt, addedAt, lastAt, lastResult, reps, lapses }
  // 答对升一阶，间隔按 REVIEW_STEPS 递增；答错回到第 0 阶，10 分钟后再来
  const REVIEW_STEPS = [0, 1, 2, 4, 7, 15, 30, 60];
  const DAY_MS = 86400000;
  const RELEARN_MS = 10 * 60 * 1000;

  function getReviewList() {
    return getAll('shua_review');
  }

  function getReviewItem(qid) {
    return op('shua_review', 'readonly', function (s) { return s.get(Number(qid)); }).then(function (v) { return v || null; });
  }

  // 进队列：已存在时 reset 才重置到第 0 阶，否则保留原排期
  function reviewAdd(qid, bankId, reset) {
    const key = Number(qid);
    return getReviewItem(key).then(function (cur) {
      if (cur) {
        if (!reset) return cur;
        cur.stage = 0;
        cur.dueAt = Date.now();
        cur.lapses = (cur.lapses || 0) + 1;
        return op('shua_review', 'readwrite', function (s) { return s.put(cur); }).then(function () { return cur; });
      }
      const item = {
        qid: key,
        bankId: Number(bankId) || 0,
        stage: 0,
        dueAt: Date.now(),
        addedAt: Date.now(),
        lastAt: null,
        lastResult: null,
        reps: 0,
        lapses: 0
      };
      return op('shua_review', 'readwrite', function (s) { return s.put(item); }).then(function () { return item; });
    });
  }

  function reviewRemove(qid) {
    return op('shua_review', 'readwrite', function (s) { return s.delete(Number(qid)); });
  }

  function reviewAnswer(qid, correct) {
    const key = Number(qid);
    return getReviewItem(key).then(function (cur) {
      if (!cur) return null;
      const now = Date.now();
      cur.reps = (cur.reps || 0) + 1;
      cur.lastAt = now;
      cur.lastResult = !!correct;
      if (correct) {
        cur.stage = Math.min((cur.stage || 0) + 1, REVIEW_STEPS.length - 1);
        cur.dueAt = now + REVIEW_STEPS[cur.stage] * DAY_MS;
      } else {
        cur.stage = 0;
        cur.dueAt = now + RELEARN_MS;
        cur.lapses = (cur.lapses || 0) + 1;
      }
      return op('shua_review', 'readwrite', function (s) { return s.put(cur); }).then(function () { return cur; });
    });
  }

  function reviewDueCount(now) {
    const t = now || Date.now();
    return getReviewList().then(function (list) {
      return list.filter(function (r) { return r.dueAt <= t; }).length;
    });
  }

  function reviewRemoveByBank(bankId) {
    const id = Number(bankId);
    return getReviewList().then(function (list) {
      const targets = list.filter(function (r) { return r.bankId === id; });
      if (!targets.length) return 0;
      return openDBReq().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction('shua_review', 'readwrite');
          const s = tx.objectStore('shua_review');
          targets.forEach(function (r) { s.delete(r.qid); });
          tx.oncomplete = function () { db.close(); resolve(targets.length); };
          tx.onerror = function () { db.close(); reject(tx.error); };
        });
      });
    });
  }

  // ── 会话（退出后可恢复）────────────────────
  function saveSession(session) {
    try {
      if (!session) { localStorage.removeItem(SESSION_KEY); return; }
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (e) {}
  }

  function getSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  // ── 导出 ──────────────────────────────────
  function exportBankJson(bankId) {
    return Promise.all([getBank(bankId), getQuestions(bankId)]).then(function (res) {
      const bank = res[0];
      const questions = res[1];
      if (!bank) throw new Error('题库不存在');
      return JSON.stringify({
        version: 3,
        name: bank.name,
        exportedAt: Date.now(),
        questions: questions.map(function (q) {
          return {
            chapter: q.chapter || '',
            type: q.type,
            subtype: q.subtype || null,
            stem: q.stem,
            sharedStem: q.sharedStem || null,
            sharedOptions: q.sharedOptions || [],
            options: q.options,
            answer: q.answer,
            analysis: q.analysis || ''
          };
        })
      }, null, 2);
    });
  }

  // ── 追加 / 编辑题目 ───────────────────────
  function addQuestions(bankId, questions) {
    const id = Number(bankId);
    return Promise.all([getBank(id), getQuestions(id)]).then(function (res) {
      const bank = res[0];
      const existing = res[1] || [];
      if (!bank) throw new Error('题库不存在');
      let seq = existing.reduce(function (m, q) { return Math.max(m, q.id || 0); }, 0);
      const rows = questions.map(function (q) {
        seq++;
        return Object.assign({}, q, {
          id: id * 1000000 + seq,
          bankId: id,
          seq: seq,
          qid: id * 1000000 + seq
        });
      });
      return openDBReq().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(['shua_questions', 'shua_banks'], 'readwrite');
          const qStore = tx.objectStore('shua_questions');
          rows.forEach(function (row) { qStore.put(row); });
          const bStore = tx.objectStore('shua_banks');
          const getReq = bStore.get(id);
          getReq.onsuccess = function () {
            const b = getReq.result;
            if (b) {
              b.count = (existing.length || 0) + rows.length;
              b.updatedAt = Date.now();
              bStore.put(b);
            }
          };
          tx.oncomplete = function () { db.close(); resolve(rows.length); };
          tx.onerror = function () { db.close(); reject(tx.error); };
        });
      });
    });
  }

  function updateQuestion(qid, updates) {
    const key = Number(qid);
    return openDBReq().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction('shua_questions', 'readwrite');
        const store = tx.objectStore('shua_questions');
        const getReq = store.get(key);
        getReq.onsuccess = function () {
          const row = getReq.result;
          if (!row) { tx.abort(); return; }
          ['stem', 'options', 'answer', 'analysis', 'chapter', 'type', 'sharedStem', 'subtype'].forEach(function (k) {
            if (updates[k] !== undefined) row[k] = updates[k];
          });
          store.put(row);
        };
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); reject(tx.error); };
        tx.onabort = function () { db.close(); reject(new Error('题目不存在')); };
      });
    });
  }

  // 按题号区间批量设置章节（from/to 是从 1 开始的序号）
  function setChapterRange(bankId, from, to, chapter) {
    return getQuestions(bankId).then(function (list) {
      const targets = list.filter(function (q) { return q.id >= from && q.id <= to; });
      return Promise.all(targets.map(function (q) { return updateQuestion(q.qid, { chapter: chapter }); }))
        .then(function () { return targets.length; });
    });
  }

  // ── 题库组 ────────────────────────────────
  function getGroups() {
    return getAll('shua_groups').then(function (list) {
      return list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    });
  }

  function addGroup(name, bankIds) {
    return op('shua_groups', 'readwrite', function (s) {
      return s.add({ name: name, bankIds: bankIds || [], createdAt: Date.now(), updatedAt: Date.now() });
    });
  }

  function updateGroup(id, updates) {
    const key = Number(id);
    return openDBReq().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction('shua_groups', 'readwrite');
        const store = tx.objectStore('shua_groups');
        const getReq = store.get(key);
        getReq.onsuccess = function () {
          const g = getReq.result;
          if (!g) { tx.abort(); return; }
          if (updates.name !== undefined) g.name = updates.name;
          if (updates.bankIds !== undefined) g.bankIds = updates.bankIds;
          g.updatedAt = Date.now();
          store.put(g);
        };
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); reject(tx.error); };
        tx.onabort = function () { db.close(); reject(new Error('题库组不存在')); };
      });
    });
  }

  function removeGroup(id) {
    return op('shua_groups', 'readwrite', function (s) { return s.delete(Number(id)); });
  }

  // ── 刷题时长（按天累计）────────────────────
  function todayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function addStudySeconds(sec) {
    const add = Math.max(0, Math.round(Number(sec) || 0));
    if (!add) return Promise.resolve(0);
    const key = todayKey();
    return op('shua_time', 'readonly', function (s) { return s.get(key); }).then(function (row) {
      const next = { date: key, seconds: ((row && row.seconds) || 0) + add };
      return op('shua_time', 'readwrite', function (s) { return s.put(next); }).then(function () { return next.seconds; });
    });
  }

  function getStudyTime() {
    return getAll('shua_time');
  }

  // ── 删除作答记录 ─────────────────────────
  function deleteRecordsByBank(bankId) {
    const id = Number(bankId);
    return getByIndex('shua_records', 'bankId', id).then(function (rows) {
      return openDBReq().then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction('shua_records', 'readwrite');
          const store = tx.objectStore('shua_records');
          rows.forEach(function (r) { store.delete(r.id); });
          tx.oncomplete = function () { db.close(); resolve(rows.length); };
          tx.onerror = function () { db.close(); reject(tx.error); };
        });
      });
    });
  }

  function deleteAllRecords() {
    return op('shua_records', 'readonly', function (s) { return s.count(); }).then(function (count) {
      return op('shua_records', 'readwrite', function (s) { return s.clear(); }).then(function () {
        return count || 0;
      });
    });
  }

  // ── 全量导出 / 导入 ───────────────────────
  function exportAll() {
    return Promise.all([
      getBanks(), getAll('shua_questions'), getRecords(),
      getAll('shua_flags'), getGroups(), getStudyTime(), getReviewList()
    ]).then(function (res) {
      return JSON.stringify({
        app: 'shiyongbujian-shua',
        version: 1,
        exportedAt: Date.now(),
        banks: res[0],
        questions: res[1],
        records: res[2],
        flags: res[3],
        groups: res[4],
        time: res[5],
        review: res[6]
      });
    });
  }

  function importAll(data, mode) {
    if (!data || data.app !== 'shiyongbujian-shua') throw new Error('不是本 App 导出的刷题数据');
    if (mode === 'append') return importAppend(data);

    return openDBReq().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(
          ['shua_banks', 'shua_questions', 'shua_records', 'shua_flags', 'shua_groups', 'shua_time', 'shua_review'],
          'readwrite'
        );
        const stores = {
          banks: tx.objectStore('shua_banks'),
          questions: tx.objectStore('shua_questions'),
          records: tx.objectStore('shua_records'),
          flags: tx.objectStore('shua_flags'),
          groups: tx.objectStore('shua_groups'),
          time: tx.objectStore('shua_time'),
          review: tx.objectStore('shua_review')
        };
        Object.keys(stores).forEach(function (k) { stores[k].clear(); });
        (data.banks || []).forEach(function (x) { stores.banks.put(x); });
        (data.questions || []).forEach(function (x) { stores.questions.put(x); });
        (data.records || []).forEach(function (x) { stores.records.put(x); });
        (data.flags || []).forEach(function (x) { stores.flags.put(x); });
        (data.groups || []).forEach(function (x) { stores.groups.put(x); });
        (data.time || []).forEach(function (x) { stores.time.put(x); });
        (data.review || []).forEach(function (x) { stores.review.put(x); });
        tx.oncomplete = function () { db.close(); resolve({ banks: (data.banks || []).length }); };
        tx.onerror = function () { db.close(); reject(tx.error); };
        tx.onabort = function () { db.close(); reject(new Error('导入失败')); };
      });
    });
  }

  // 追加：只导入题库内容，重新分配 ID，不带入记录与标记
  function importAppend(data) {
    const banks = data.banks || [];
    const questions = data.questions || [];
    let index = 0;
    function next() {
      if (index >= banks.length) return Promise.resolve({ banks: banks.length });
      const bank = banks[index++];
      const list = questions.filter(function (q) { return q.bankId === bank.id; }).map(function (q) {
        return {
          chapter: q.chapter || '', type: q.type, subtype: q.subtype || null,
          stem: q.stem, sharedStem: q.sharedStem || null, sharedOptions: q.sharedOptions || [],
          options: q.options || [], answer: q.answer || '', analysis: q.analysis || ''
        };
      });
      return addBank((bank.name || '未命名题库') + '（导入）', list, bank.sourceFileName || '').then(next);
    }
    return next();
  }

  window.ShuaStore = {
    getBanks, getBank, addBank, renameBank, removeBank, getQuestions,
    addQuestions, updateQuestion, setChapterRange,
    getRecords, getRecordsByBank, addRecord,
    deleteRecordsByBank, deleteAllRecords,
    getFlags, getFlag, setFlag,
    getReviewList, getReviewItem, reviewAdd, reviewRemove, reviewAnswer, reviewDueCount, reviewRemoveByBank,
    REVIEW_STEPS,
    getGroups, addGroup, updateGroup, removeGroup,
    addStudySeconds, getStudyTime,
    exportAll, importAll,
    saveSession, getSession, exportBankJson
  };
})();
