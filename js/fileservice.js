// ===== 小家庭 · 统一文件服务（宿主公共层） =====
// 所有模块的图片/附件统一经此读写，禁止自行拼接路径或存 Base64。
// 规则（见 .doc/家当管理与健康中心设计方案.md 第 5 节）：
//   · JSON 只存元数据 { id, relPath, name, size, mime, ts, up }，不存文件内容；
//   · relPath = pic/<业务>/<分类key>/<yyyyMMdd>/<imageId>.<ext>，文件名用图片 ID；
//   · 本地 IndexedDB（库 xjfiles）即时保存兜底，NAS 可达时后台补传 /api/file；
//   · 读取优先 NAS /pic/<relPath>（长缓存），失败自动回退本地 blob（离线可用）；
//   · 文件不做压缩/转码，原样保存。
// 模块引入：<script src="../../js/fileservice.js?v=1.0.0"></script>（依赖 window.XJ 与 fetch）。
window.XJFiles = (function () {
  'use strict';

  var DB_NAME = 'xjfiles', DB_VER = 1, STORE = 'files';
  var _db = null, _opening = null;
  var objUrls = {};        // id -> objectURL 缓存
  var uploading = false;

  function genId() {
    return 'f' + Date.now().toString(36) + Math.floor(Math.random() * 1e8).toString(36);
  }
  function pad2(x) { x = String(x); return x.length < 2 ? '0' + x : x; }
  function dayDir() {
    var n = new Date();
    return '' + n.getFullYear() + pad2(n.getMonth() + 1) + pad2(n.getDate());
  }
  function extOf(name, mime) {
    var m = String(name || '').match(/\.([A-Za-z0-9]{1,8})$/);
    if (m) return m[1].toLowerCase();
    var map = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
      'image/gif': 'gif', 'image/bmp': 'bmp', 'image/heic': 'heic',
      'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv' };
    return map[mime] || 'bin';
  }
  function serverBase() {
    try { return (window.XJ && XJ.getServer()) || ''; } catch (e) { return ''; }
  }

  // ---- IndexedDB ----
  function open() {
    if (_db) return Promise.resolve(_db);
    if (_opening) return _opening;
    _opening = new Promise(function (resolve, reject) {
      var rq;
      try { rq = indexedDB.open(DB_NAME, DB_VER); } catch (e) { reject(e); return; }
      rq.onupgradeneeded = function () { rq.result.createObjectStore(STORE, { keyPath: 'id' }); };
      rq.onsuccess = function () { _db = rq.result; resolve(_db); };
      rq.onerror = function () { reject(rq.error || new Error('idb open failed')); };
    });
    return _opening;
  }
  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode);
        var out;
        try { out = fn(t.objectStore(STORE)); } catch (e) { reject(e); return; }
        t.oncomplete = function () { resolve(out); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error || new Error('idb abort')); };
      });
    });
  }
  function put(rec) { return tx('readwrite', function (st) { st.put(rec); }); }
  function all() {
    return open().then(function (db) {
      return new Promise(function (resolve) {
        var out = [];
        var t = db.transaction(STORE, 'readonly');
        var rq = t.objectStore(STORE).openCursor();
        rq.onsuccess = function () {
          var c = rq.result;
          if (c) { out.push(c.value); c.continue(); } else resolve(out);
        };
        rq.onerror = function () { resolve(out); };
      });
    });
  }

  // ---- 上传 ----
  function uploadOne(rec) {
    var base = serverBase();
    if (!base) return Promise.resolve(false);
    return fetch(base + '/api/file?path=' + encodeURIComponent(rec.relPath), {
      method: 'POST',
      body: rec.blob
    }).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }).then(function (res) {
      if (!res || !res.ok) throw new Error('bad response');
      rec.up = 1;
      return put(rec).then(function () { return true; });
    }).catch(function () { return false; });
  }
  function uploadPending() {
    if (uploading || !serverBase()) return Promise.resolve(0);
    uploading = true;
    return all().then(function (recs) {
      var todo = recs.filter(function (r) { return !r.up && r.blob; });
      var ok = 0, chain = Promise.resolve();
      todo.forEach(function (rec) {
        chain = chain.then(function () {
          return uploadOne(rec).then(function (good) { if (good) ok++; });
        });
      });
      return chain.then(function () { uploading = false; return ok; });
    }).catch(function () { uploading = false; return 0; });
  }

  // ---- 对外 API ----
  var api = {
    // 保存文件：catPath 形如 'pic/belonging/cert'（业务/分类段），file=File|Blob
    // 返回元数据对象（与 JSON 里 files[] 存的形状一致）
    save: function (catPath, file, origName) {
      var mime = file.type || 'application/octet-stream';
      var name = String(origName || file.name || '').slice(0, 120) || ('附件.' + extOf('', mime));
      var id = genId();
      var relPath = catPath.replace(/\/+$/, '') + '/' + dayDir() + '/' + id + '.' + extOf(name, mime);
      var rec = { id: id, relPath: relPath, name: name, size: file.size || 0,
        mime: mime, ts: Date.now(), up: 0, blob: file };
      return put(rec).then(function () {
        api.uploadSoon();
        return api.meta(rec);
      });
    },
    meta: function (rec) {
      return { id: rec.id, relPath: rec.relPath, name: rec.name,
        size: rec.size, mime: rec.mime, ts: rec.ts, up: rec.up ? 1 : 0 };
    },
    // 取可展示 URL：已上传且有服务器 → NAS 长缓存直链；否则本地 objectURL（找不到 reject）
    url: function (meta) {
      var base = serverBase();
      var viaNas = base && meta && meta.up && meta.relPath;
      var p = viaNas ? Promise.resolve(base + '/' + meta.relPath) : localUrl(meta && meta.id);
      return p;
    },
    // <img> 挂载：NAS 直链优先，onerror 自动回退本地 blob（覆盖离线/未上传/文件缺失）
    attach: function (imgEl, meta) {
      if (!imgEl || !meta) return;
      var base = serverBase();
      if (base && meta.up && meta.relPath) {
        imgEl.onerror = function () {
          imgEl.onerror = null;
          localUrl(meta.id).then(function (u) { imgEl.src = u; })
            .catch(function () { imgEl.style.display = 'none'; });
        };
        imgEl.src = base + '/' + meta.relPath;
      } else {
        localUrl(meta.id).then(function (u) { imgEl.src = u; })
          .catch(function () { imgEl.style.display = 'none'; });
      }
    },
    // 删除本地副本（物理文件清理阶段五提供 /api/orphans 工具，此处仅本地）
    removeLocal: function (id) {
      if (objUrls[id]) { try { URL.revokeObjectURL(objUrls[id]); } catch (e) { } delete objUrls[id]; }
      return tx('readwrite', function (st) { st.delete(id); });
    },
    pendingCount: function () {
      return all().then(function (recs) {
        return recs.filter(function (r) { return !r.up; }).length;
      });
    },
    uploadSoon: function () { setTimeout(function () { api.uploadPending(); }, 800); },
    uploadPending: uploadPending
  };

  function localUrl(id) {
    if (objUrls[id]) return Promise.resolve(objUrls[id]);
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, 'readonly');
        var rq = t.objectStore(STORE).get(id);
        rq.onsuccess = function () {
          var rec = rq.result;
          if (!rec || !rec.blob) { reject(new Error('not found')); return; }
          var u = URL.createObjectURL(rec.blob);
          objUrls[id] = u;
          resolve(u);
        };
        rq.onerror = function () { reject(new Error('idb error')); };
      });
    });
  }

  // 联网窗口聚焦时补传；宿主 XJSync 轮询无需感知文件队列
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', function () { api.uploadSoon(); });
  }
  return api;
})();
