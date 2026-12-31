/* mini-family 族谱 - 数据存储层
 * 数据持久化：localStorage（key 前缀 mf_）
 * 数据模型：
 *   data = { familyName, centerId(旧版视图中心，仅作回退), demo, families:[族谱注册表], persons:{} }
 *   family = { code:'fam*', name:'朱氏', createdAt }   // 族谱注册表：按姓氏/家族隔离数据
 *   person = { id, familyCode(所属族谱), name, gender:'male'|'female', birth, death, phone,
 *              order, note, genWord(辈分字，v1.5.0 新增可选字段，旧数据缺失为空串),
 *              photo, album:[], fatherId, motherId, spouseIds:[] }
 *   photo = 前端 canvas 压缩后的方形头像 dataURL（JPEG 400px, ~25~40KB），
 *   album = 生活相册（最多 10 张，压缩方式同头像），随主数据一起进 localStorage 与导出备份
 * 设备级状态（不参与多端同步，localStorage mf_ui_v1）：
 *   ui = { fam:'fam1', centers:{ famCode: personId } }  当前族谱 + 各族谱的视图中心（中心人物按设备独立）
 * 备份导出：AndroidBridge.saveBackup(json, fileName)，文件名 日期_版本号.json
 */
window.MF = window.MF || {};

(function () {
  'use strict';

  var STORE_KEY = 'mf_data_v1';
  var UI_KEY = 'mf_ui_v1';   // 设备级状态：当前族谱 + 中心人物（不参与同步）
  var DEV_KEY = 'xj_device'; // 设备标识（与宿主其他模块约定一致）

  var GENDER_MALE = 'male';
  var GENDER_FEMALE = 'female';

  var ALBUM_MAX = 10; // 每位成员生活相册上限

  var store = {
    data: { familyName: '我的家族', centerId: '', demo: false, families: [], persons: {} },
    genMap: {},   // id -> 世代(1起)
    isDemo: false
  };

  // 设备级 UI 状态（当前族谱 / 中心人物），模块加载即恢复
  var ui = { fam: '', centers: {} };
  function loadUi() {
    try {
      var o = JSON.parse(localStorage.getItem(UI_KEY));
      if (o && typeof o === 'object') {
        ui.fam = typeof o.fam === 'string' ? o.fam : '';
        ui.centers = (o.centers && typeof o.centers === 'object') ? o.centers : {};
      }
    } catch (e) { /* 忽略 */ }
  }
  function saveUi() {
    try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) { /* 忽略 */ }
  }

  store.deviceId = function () {
    try {
      var v = localStorage.getItem(DEV_KEY);
      if (!v) { v = 'dev-' + Math.random().toString(36).slice(2, 8); localStorage.setItem(DEV_KEY, v); }
      return v;
    } catch (e) { return 'dev-unknown'; }
  };

  /* ---------- 族谱注册表（按姓氏隔离） ---------- */

  // 存量迁移与一致性校验：无注册表则按旧 familyName 建首族；person.familyCode 缺失或
 // 指向不存在的族谱时归入首族。返回是否发生迁移（需保存并推送）。
  function migrateFamilies() {
    var changed = false;
    if (!Array.isArray(store.data.families)) { store.data.families = []; changed = true; }
    var fams = store.data.families;
    if (!fams.length) {
      fams.push({ code: 'fam1', name: store.data.familyName || '我的家族', createdAt: Date.now() });
      changed = true;
    }
    if (!store.data.familyName) { store.data.familyName = fams[0].name; changed = true; }
    var codes = {};
    fams.forEach(function (f) { if (f.code) codes[f.code] = true; });
    Object.keys(store.data.persons).forEach(function (id) {
      var p = store.data.persons[id];
      if (!p.familyCode || !codes[p.familyCode]) { p.familyCode = fams[0].code; changed = true; }
    });
    return changed;
  }

  store.families = function () { return (store.data.families || []).slice(); };
  store.familyCount = function (code) {
    var n = 0;
    Object.keys(store.data.persons).forEach(function (id) {
      if (store.data.persons[id].familyCode === code) n++;
    });
    return n;
  };
  store.activeFam = function () {
    var fams = store.data.families || [];
    for (var i = 0; i < fams.length; i++) if (fams[i].code === ui.fam) return ui.fam;
    return fams.length ? fams[0].code : '';
  };
  store.activeFamily = function () {
    var code = store.activeFam();
    var fams = store.data.families || [];
    for (var i = 0; i < fams.length; i++) if (fams[i].code === code) return fams[i];
    return null;
  };
  store.familyName = function () {
    var f = store.activeFamily();
    return (f && f.name) || store.data.familyName || '我的家族';
  };
  store.setActiveFam = function (code) {
    ui.fam = code;
    saveUi();
    store.recompute();
    if (store.onChange) store.onChange();
  };
  // 重命名当前族谱（首族保持与旧字段 familyName 镜像，兼容旧版本读取）
  store.setFamilyName = function (name) {
    name = (name || '').trim() || '我的家族';
    var f = store.activeFamily();
    if (!f) return;
    f.name = name;
    if (f.code === (store.data.families[0] || {}).code) store.data.familyName = name;
    store.data.demo = false;
    store.save();
    store.bump();
  };
  // 新增族谱并切换（本设备）
  store.addFamily = function (name) {
    name = (name || '').trim() || '新族谱';
    var code = 'fam' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
    store.data.families.push({ code: code, name: name, createdAt: Date.now() });
    ui.fam = code;
    saveUi();
    store.data.demo = false;
    store.save();
    store.recompute();
    store.bump();
    return code;
  };

  /* ---------- 基础读写 ---------- */

  store.load = function () {
    var raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { /* ignore */ }
    if (raw) {
      try {
        var obj = JSON.parse(raw);
        if (obj && obj.persons) {
          store.data = normalize(obj);
        }
      } catch (e) { /* 数据损坏则重置 */ }
    }
    try {
      var m = JSON.parse(localStorage.getItem(META_KEY));
      if (m && m.ver && typeof m.ts === 'number') store.meta = m;
    } catch (e) { /* 忽略 */ }
    if (store.meta.dirty === undefined) store.meta.dirty = false; // 旧版 meta 补字段
    // 刷新后恢复「刚清空且未同步」状态（dirty + 空），否则清空会被远端旧数据回灌
    if (store.meta.dirty && store.count() === 0) clearedSinceSync = true;
    // 族谱注册表迁移 + familyCode 一致性校验 + 关系环引用自愈（需保存并推送）
    if (migrateFamilies() || sanitizeRelations()) {
      store.save();
      store.bump();
    }
    store.recompute();
    // 存量迁移：老用户没有版本号，补一个新时间戳，连接服务器后即可把已有数据推上去
    if (!store.meta.ver) store.bump();
  };

  store.save = function () {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store.data));
    } catch (e) {
      // 配额超限（照片过多等）：数据仍在内存可用，提示用户导出
      if (e && (e.name === 'QuotaExceededError' || e.code === 22) && store.onQuota) store.onQuota();
    }
  };

  function normalize(obj) {
    var persons = {};
    var src = obj.persons || {};
    var keys = Object.keys(src);
    for (var i = 0; i < keys.length; i++) {
      var p = src[keys[i]];
      persons[keys[i]] = {
        id: keys[i],
        name: p.name || '无名',
        gender: p.gender === GENDER_FEMALE ? GENDER_FEMALE : GENDER_MALE,
        birth: p.birth || '',
        death: p.death || '',
        phone: p.phone || '',
        order: p.order || 1,
        note: p.note || '',
        // 辈分字（字辈）：纯展示/搜索属性，缺省空串兼容旧数据；不参与世代推导（世代仅由父母链计算）
        genWord: typeof p.genWord === 'string' ? p.genWord.slice(0, 4) : '',
        photo: (typeof p.photo === 'string' && p.photo.indexOf('data:image/') === 0) ? p.photo : '',
        album: (Array.isArray(p.album) ? p.album : [])
          .filter(function (x) { return typeof x === 'string' && x.indexOf('data:image/') === 0; })
          .slice(0, ALBUM_MAX),
        fatherId: p.fatherId || '',
        motherId: p.motherId || '',
        spouseIds: Array.isArray(p.spouseIds) ? p.spouseIds.slice() : [],
        familyCode: typeof p.familyCode === 'string' ? p.familyCode : ''
      };
    }
    return {
      familyName: obj.familyName || '我的家族',
      centerId: obj.centerId || '',
      demo: !!obj.demo,
      families: (Array.isArray(obj.families) ? obj.families : []).map(function (f) {
        return { code: String(f.code || ''), name: String(f.name || '我的家族'), createdAt: f.createdAt || 0 };
      }),
      persons: persons
    };
  }

  store.isDemo = function () { return !!store.data.demo; };
  store.get = function (id) { return store.data.persons[id] || null; };
  // 当前列表仅返回「当前族谱」的成员：树谱/册谱/发现/搜索/统计天然按姓氏隔离
  store.all = function () {
    var fam = store.activeFam();
    var arr = Object.keys(store.data.persons).map(function (k) { return store.data.persons[k]; })
      .filter(function (p) { return !fam || p.familyCode === fam; });
    arr.sort(function (a, b) {
      var g = store.genOf(a.id) - store.genOf(b.id);
      if (g) return g;
      if (a.order !== b.order) return a.order - b.order;
      return (a.birth || '').localeCompare(b.birth || '') || a.id.localeCompare(b.id);
    });
    return arr;
  };
  store.count = function () { return Object.keys(store.data.persons).length; };

  function newId() {
    return 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
  }

  store.add = function (p) {
    var id = newId();
    store.data.persons[id] = normalize({ persons: (function () { var o = {}; o[id] = p; return o; })() }).persons[id];
    store.data.persons[id].id = id;
    store.data.persons[id].familyCode = p.familyCode || store.activeFam() || 'fam1';
    store.data.demo = false;
    store.save();
    store.recompute();
    store.bump();
    return id;
  };

  store.update = function (id, patch) {
    var p = store.get(id);
    if (!p) return;
    for (var k in patch) {
      if (k === 'id') continue;
      p[k] = patch[k];
    }
    store.data.demo = false;
    store.save();
    store.recompute();
    store.bump();
  };

  /** 删除成员并清理双向引用 */
  store.remove = function (id) {
    var p = store.get(id);
    if (!p) return;
    delete store.data.persons[id];
    // 跨族谱清理：store.all() 只返回当前族谱成员，须全量遍历 persons（含其他族谱），
    // 否则其他族谱里会残留指向该 id 的孤儿父子/配偶引用
    var all = Object.keys(store.data.persons).map(function (k) { return store.data.persons[k]; });
    for (var i = 0; i < all.length; i++) {
      var q = all[i];
      var dirty = false;
      if (q.fatherId === id) { q.fatherId = ''; dirty = true; }
      if (q.motherId === id) { q.motherId = ''; dirty = true; }
      if (q.spouseIds.indexOf(id) >= 0) { q.spouseIds = q.spouseIds.filter(function (s) { return s !== id; }); dirty = true; }
      if (dirty && q.id) { /* 直接改对象即可 */ }
    }
    if (store.data.centerId === id) {
      var rest = store.all();
      store.data.centerId = rest.length ? rest[0].id : '';
    }
    store.data.demo = false;
    store.save();
    store.recompute();
    store.bump();
  };

  /* ---------- 关系查询 ---------- */

  store.spouseList = function (p) {
    return (p.spouseIds || []).map(store.get).filter(Boolean);
  };
  store.childrenOf = function (id) {
    return store.all().filter(function (p) { return p.fatherId === id || p.motherId === id; });
  };
  store.parentsOf = function (p) {
    var out = [];
    if (p.fatherId && store.get(p.fatherId)) out.push(store.get(p.fatherId));
    if (p.motherId && store.get(p.motherId)) out.push(store.get(p.motherId));
    return out;
  };
  store.siblingsOf = function (id) {
    var p = store.get(id);
    if (!p) return [];
    return store.all().filter(function (q) {
      return q.id !== id && (
        (p.fatherId && q.fatherId === p.fatherId) ||
        (p.motherId && q.motherId === p.motherId));
    });
  };

  /** 血脉后代（含本人） */
  store.descendantsOf = function (id) {
    var out = {};
    var queue = [id];
    while (queue.length) {
      var cur = queue.shift();
      if (out[cur]) continue;
      out[cur] = true;
      store.childrenOf(cur).forEach(function (c) { queue.push(c.id); });
    }
    return out;
  };

  /** 血脉祖先（含本人） */
  store.ancestorsOf = function (id) {
    var out = {};
    var queue = [id];
    while (queue.length) {
      var cur = queue.shift();
      if (out[cur]) continue;
      out[cur] = true;
      var p = store.get(cur);
      if (!p) continue;
      if (p.fatherId && store.data.persons[p.fatherId]) queue.push(p.fatherId);
      if (p.motherId && store.data.persons[p.motherId]) queue.push(p.motherId);
    }
    return out;
  };

  /* ---------- 世代计算 ---------- */

  /* ---------- 关系数据自愈（v1.5.1） ----------
   * 旧版「添加父亲/母亲」表单会把子女已有父/母的 id 误写为新父母的父/母 id，
   * 产生「配偶同时是父/母」的环引用（如 妻子.fatherId=丈夫），导致世代错乱、
   * 树谱 NaN 坐标卡死、册谱整户消失。加载/导入/同步采纳时清除：
   *   1) 父/母 id 指向本人；2) 父/母 id 指向自己的配偶。
   * 返回是否清理过（需保存并推送，治愈其他设备上的同源坏数据）。
   */
  function sanitizeRelations() {
    var persons = store.data.persons;
    var changed = false;
    Object.keys(persons).forEach(function (id) {
      var p = persons[id];
      var sp = Array.isArray(p.spouseIds) ? p.spouseIds : [];
      if (p.fatherId === id || p.motherId === id) { p.fatherId = ''; p.motherId = ''; changed = true; }
      if (p.fatherId && sp.indexOf(p.fatherId) >= 0) { p.fatherId = ''; changed = true; }
      if (p.motherId && sp.indexOf(p.motherId) >= 0) { p.motherId = ''; changed = true; }
    });
    return changed;
  }

  store.recompute = function () {
    store.genMap = {};
    var memo = {};
    var visiting = {};
    function genOf(id) {
      if (memo[id] != null) return memo[id];
      if (visiting[id]) return 1; // 防环
      visiting[id] = true;
      var p = store.data.persons[id];
      var g = 1;
      if (p) {
        var gf = p.fatherId && store.data.persons[p.fatherId] ? genOf(p.fatherId) : 0;
        var gm = p.motherId && store.data.persons[p.motherId] ? genOf(p.motherId) : 0;
        var parentGen = Math.max(gf, gm);
        g = parentGen > 0 ? parentGen + 1 : 1;
      }
      visiting[id] = false;
      memo[id] = g;
      return g;
    }
    var keys = Object.keys(store.data.persons);
    for (var i = 0; i < keys.length; i++) genOf(keys[i]);
    store.genMap = memo;
  };

  store.genOf = function (id) { return store.genMap[id] || 1; };
  store.gens = function () {
    var set = {};
    store.all().forEach(function (p) { set[store.genOf(p.id)] = true; });
    return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
  };

  /* ---------- 统计 ---------- */

  store.stats = function () {
    var all = store.all();
    var male = 0, female = 0, dead = 0;
    all.forEach(function (p) {
      if (p.gender === GENDER_FEMALE) female++; else male++;
      if (p.death) dead++;
    });
    return { total: all.length, male: male, female: female, dead: dead, gens: store.gens().length };
  };

  /* ---------- 称谓计算（相对当前设备视图中心） ----------
   * BFS 求中心到目标的最短亲属路径，每步记录方向：
   *   U=向上(父母) D=向下(子女) S=配偶，路径形如 UU(祖辈) UD(兄弟姐妹) SU(岳父母)…
   * 按方向序列 + 途经人性别/长幼查表输出称呼，覆盖父系/母系/配偶/子女/兄弟姐妹/
   * 祖辈/孙辈/姻亲(岳父母/姑父舅妈/大舅子/嫂子女婿…)/继亲(继父母/继子女/继兄弟…)；
   * 无法精确定义时按世代差兜底（长辈/同辈/晚辈族人）。
   * v1.4.0 修复：旧版兄弟/叔伯/堂表分支的方向序列写反导致永不命中（被标成「族人」）。
   */
  // 关系路径：中心到目标的 BFS 最短路径 [{dir,id}...]（自中心向外排序）。
  // 返回 null=不可达（非同谱/断链），[]=目标即中心；路径同时供 kinship 与五服表使用。
  store.relationPath = function (centerId, targetId) {
    if (centerId === targetId) return [];
    var center = store.get(centerId);
    var target = store.get(targetId);
    if (!center || !target) return null;
    var prev = {};   // id -> { from, dir }
    var queue = [centerId];
    var seen = {}; seen[centerId] = true;
    while (queue.length) {
      var cur = queue.shift();
      if (cur === targetId) break;
      var cp = store.get(cur);
      // 向上：父母
      [cp.fatherId, cp.motherId].forEach(function (pid) {
        if (pid && store.data.persons[pid] && !seen[pid]) { seen[pid] = true; prev[pid] = { from: cur, dir: 'U' }; queue.push(pid); }
      });
      // 向下：子女
      store.childrenOf(cur).forEach(function (c) {
        if (!seen[c.id]) { seen[c.id] = true; prev[c.id] = { from: cur, dir: 'D' }; queue.push(c.id); }
      });
      // 横向：配偶
      (cp.spouseIds || []).forEach(function (sid) {
        if (store.data.persons[sid] && !seen[sid]) { seen[sid] = true; prev[sid] = { from: cur, dir: 'S' }; queue.push(sid); }
      });
    }
    if (!seen[targetId]) return null;
    // 回溯路径：path[0] 为自中心出发的第一步
    var path = [];
    var cur = targetId;
    while (cur !== centerId) {
      var step = prev[cur];
      path.unshift({ dir: step.dir, id: cur });
      cur = step.from;
    }
    return path;
  };

  store.kinship = function (centerId, targetId) {
    if (centerId === targetId) return '自己';
    var center = store.get(centerId);
    var target = store.get(targetId);
    if (!center || !target) return '';
    var path = store.relationPath(centerId, targetId);
    if (path === null) return '族人';

    var t = target;
    var isM = t.gender !== GENDER_FEMALE;
    var cIsM = center.gender === GENDER_MALE;
    var key = path.map(function (s) { return s.dir; }).join('');
    function P(i) { return store.get(path[i].id); } // 第 i 步到达的人
    function cmpAge(a, b) { // a 比 b 年长? 1/-1/0(未知)
      if (a.birth && b.birth && a.birth !== b.birth) return a.birth < b.birth ? 1 : -1;
      if (a.birth && b.birth) return 0;
      if (a.order && b.order && store.genOf(a.id) === store.genOf(b.id) && sameParents(a, b)) {
        return a.order < b.order ? 1 : (a.order > b.order ? -1 : 0);
      }
      return 0;
    }
    function sameParents(a, b) {
      return (a.fatherId && a.fatherId === b.fatherId) || (a.motherId && a.motherId === b.motherId);
    }
    // 直系尊辈统称：n=2 祖辈 / 3 曾祖辈 / 4 高祖辈，经母亲一方加「外」
    function grandWord(n) {
      var maleSide = P(0).gender !== GENDER_FEMALE;
      var pre = maleSide ? ['祖', '曾祖', '高祖'][n - 2] : ['外祖', '外曾祖', '外高祖'][n - 2];
      return pre + (isM ? '父' : '母');
    }
    // 直系卑辈统称：n=3 曾孙辈 / 4 玄孙辈，经女儿一方加「外」
    function grandKidWord(n) {
      var viaDaughter = P(0).gender === GENDER_FEMALE;
      var pre = viaDaughter ? ['外曾孙', '外玄孙'][n - 3] : ['曾孙', '玄孙'][n - 3];
      return pre + (isM ? '' : '女');
    }
    function fallback() {
      var diff = store.genOf(targetId) - store.genOf(centerId);
      if (diff > 0) return '晚辈族人';
      if (diff < 0) return '长辈族人';
      return '同辈族人';
    }

    // 1~2 步精确规则
    switch (key) {
      case 'U': return isM ? '父亲' : '母亲';
      case 'D': return isM ? '儿子' : '女儿';
      case 'S': return cIsM ? '妻子' : '丈夫';
      case 'UU': return grandWord(2);
      case 'DD': { // 孙辈：经儿子为孙，经女儿为外孙
        if (P(0).gender === GENDER_FEMALE) return isM ? '外孙' : '外孙女';
        return isM ? '孙子' : '孙女';
      }
      case 'UD': { // 兄弟姐妹
        var d = cmpAge(t, center);
        if (isM) return d > 0 ? '哥哥' : (d < 0 ? '弟弟' : '兄弟');
        return d > 0 ? '姐姐' : (d < 0 ? '妹妹' : '姐妹');
      }
      case 'DU': return cIsM ? '妻子' : '丈夫'; // 子女的另一位家长（未互设配偶时）
      case 'US': return isM ? '继父' : '继母';  // 父/母的另一位配偶
      case 'SU': return cIsM ? (isM ? '岳父' : '岳母') : (isM ? '公公' : '婆婆');
      case 'SD': return isM ? '继子' : '继女';  // 配偶与他人所生子女
      case 'DS': return P(0).gender === GENDER_FEMALE ? '女婿' : '儿媳';
      case 'SS': return '姻亲';
    }

    if (key.length === 3) {
      switch (key) {
        case 'UUU': return grandWord(3);
        case 'UUS': return grandWord(2); // 祖辈的配偶（未互链时）
        case 'UUD': { // 父/母的兄弟姐妹：伯叔姑 / 舅姨
          var par = P(0);
          if (par.gender !== GENDER_FEMALE) { // 父系
            if (!isM) return '姑妈';
            var d1 = cmpAge(t, par);
            return d1 > 0 ? '伯父' : (d1 < 0 ? '叔叔' : '伯/叔');
          }
          return isM ? '舅舅' : '姨妈';
        }
        case 'UDS': { // 兄弟姐妹的配偶：嫂子/弟妹/姐夫/妹夫
          var sib = P(1);
          var d2 = cmpAge(sib, center);
          if (sib.gender === GENDER_FEMALE) return d2 < 0 ? '妹夫' : '姐夫';
          return d2 < 0 ? '弟妹' : '嫂子';
        }
        case 'USD': { // 继父/母的子女：继兄弟姐妹
          var d3 = cmpAge(t, center);
          if (isM) return d3 > 0 ? '继兄' : '继弟';
          return d3 > 0 ? '继姐' : '继妹';
        }
        case 'UDD': { // 兄弟姐妹的子女：侄子侄女 / 外甥外甥女
          var sib2 = P(1);
          if (sib2.gender === GENDER_FEMALE) return isM ? '外甥' : '外甥女';
          return isM ? '侄子' : '侄女';
        }
        case 'DDD': return grandKidWord(3);
        case 'DDU': return P(0).gender === GENDER_FEMALE ? '女婿' : '儿媳'; // 孙辈的另一位家长
        case 'DUD': return isM ? '继子' : '继女';
        case 'DSU': return isM ? '亲家公' : '亲家母'; // 儿媳/女婿的父母
        case 'SUD': { // 配偶的兄弟姐妹：大舅子/小舅子/大姨子/小姨子/大伯子/小叔子/大姑子/小姑子
          var sp = P(0);
          var d4 = cmpAge(t, sp);
          if (cIsM) {
            if (isM) return d4 > 0 ? '大舅子' : '小舅子';
            return d4 > 0 ? '大姨子' : '小姨子';
          }
          if (isM) return d4 > 0 ? '大伯子' : '小叔子';
          return d4 > 0 ? '大姑子' : '小姑子';
        }
      }
      return fallback();
    }

    if (key.length === 4) {
      switch (key) {
        case 'UUUU': return grandWord(4);
        case 'UUUS': return grandWord(3);
        case 'UUUD': { // 祖辈的兄弟姐妹：伯祖父/叔祖父/姑祖母/舅祖父/姨祖母
          var gpar = P(1);
          if (P(0).gender !== GENDER_FEMALE) { // 父系
            if (!isM) return '姑祖母';
            return cmpAge(t, gpar) > 0 ? '伯祖父' : '叔祖父';
          }
          return isM ? '舅祖父' : '姨祖母';
        }
        case 'UUDD': { // 堂/表兄弟姐妹（父之兄弟之子为堂，其余为表）
          var tang = P(0).gender !== GENDER_FEMALE && P(2).gender !== GENDER_FEMALE;
          var d5 = cmpAge(t, center);
          if (tang) {
            if (isM) return d5 > 0 ? '堂兄' : '堂弟';
            return d5 > 0 ? '堂姐' : '堂妹';
          }
          if (isM) return d5 > 0 ? '表兄' : '表弟';
          return d5 > 0 ? '表姐' : '表妹';
        }
        case 'UUDS': { // 父/母兄弟姐妹的配偶：姑父/婶婶/舅妈/姨父
          var sb = P(2);
          if (P(0).gender !== GENDER_FEMALE) { // 父系
            return sb.gender === GENDER_FEMALE ? '姑父' : '婶婶';
          }
          return sb.gender === GENDER_FEMALE ? '姨父' : '舅妈';
        }
        case 'DDDD': return grandKidWord(4);
        case 'DDDS': return grandKidWord(4); // 玄孙辈的配偶
      }
      return fallback();
    }

    if (key.length === 5) {
      if (key === 'UUDDD') { // 堂/表侄（父/母兄弟姐妹的孙辈）
        var tangN = P(0).gender !== GENDER_FEMALE && P(2).gender !== GENDER_FEMALE;
        return (tangN ? '堂侄' : '表侄') + (isM ? '' : '女');
      }
      return fallback();
    }

    return fallback();
  };

  /* ---------- 济宁微山当地称呼（v1.6.0） ----------
   * 标准称呼 → 微山本地叫法，成员详情在标准称呼后追加展示。
   * 仅收录与标准叫法有差异的称呼；无映射的称呼原样显示。
   */
  store.KIN_LOCAL = {
    '父亲': '爹', '母亲': '娘',
    '祖父': '爷爷', '祖母': '奶奶',
    '外祖父': '姥爷', '外祖母': '姥姥',
    '曾祖父': '老爷爷', '曾祖母': '老奶奶',
    '外曾祖父': '老姥爷', '外曾祖母': '老姥姥',
    '高祖父': '老老爷爷', '高祖母': '老老奶奶',
    '外高祖父': '老老姥爷', '外高祖母': '老老姥姥',
    '儿子': '小子', '女儿': '闺女',
    '妻子': '媳妇',
    '伯父': '大爷', '伯/叔': '大爷/叔',
    '姑妈': '姑姑', '婶婶': '婶子',
    '舅妈': '妗子', '姨妈': '姨',
    '儿媳': '媳妇',
    '岳父': '老丈人', '岳母': '丈母娘'
  };
  store.kinLocal = function (kin) { return store.KIN_LOCAL[kin] || ''; };

  /* ---------- 导出 / 导入 ---------- */

  store.exportJSON = function () {
    return JSON.stringify({
      app: 'mini-family',
      type: 'family-data',
      version: window.MF.version,
      exportedAt: new Date().toISOString(),
      familyName: store.data.familyName,
      centerId: store.data.centerId,
      families: store.data.families,
      persons: store.data.persons
    }, null, 2);
  };

  store.importJSON = function (text) {
    var obj = JSON.parse(text);
    if (!obj || !obj.persons) throw new Error('文件格式不正确：缺少 persons 数据');
    var normalized = normalize(obj);
    if (!Object.keys(normalized.persons).length) throw new Error('文件中没有成员数据');
    normalized.demo = false;
    if (!normalized.centerId || !normalized.persons[normalized.centerId]) {
      var first = Object.keys(normalized.persons)[0];
      normalized.centerId = first;
    }
    // 族谱注册表合并：备份中本地没有的族谱追加进来（同 code 保留本地名称），
    // 避免导入含「王氏」等族谱的备份时成员被误归入首族
    var localCodes = {};
    (store.data.families || []).forEach(function (f) { localCodes[f.code] = f; });
    (normalized.families || []).forEach(function (f) {
      if (f.code && !localCodes[f.code]) store.data.families.push(f);
    });
    // 并集合并进现有数据（不再整库覆盖）：同 id 以导入为准，导入独有的新增，本地独有的保留
    var ids = Object.keys(normalized.persons);
    for (var i = 0; i < ids.length; i++) {
      store.data.persons[ids[i]] = normalized.persons[ids[i]];
    }
    store.data.demo = false; // 导入真实数据后退出示例模式
    if (!store.data.familyName) store.data.familyName = normalized.familyName; // 本地为空才取导入的家族名
    if (!store.data.centerId || !store.data.persons[store.data.centerId]) {
      store.data.centerId = normalized.centerId; // 本地为空（或已失效）才取导入的视图中心
    }
    migrateFamilies(); // 补齐缺失注册表 / 修正无效 familyCode
    sanitizeRelations(); // 清理备份中可能携带的关系环引用
    store.save();
    store.recompute();
    store.bump();
    return true;
  };

  store.reset = function (demoData) {
    if (demoData) {
      store.data = normalize(demoData);
      store.data.demo = true;
    } else {
      // 显式清空（用户点「清空」）：标记清空未同步，空数据也要推送覆盖服务器，防止 NAS 旧数据回灌
      store.data = {
        familyName: '我的家族', centerId: '', demo: false,
        families: [{ code: 'fam1', name: '我的家族', createdAt: Date.now() }],
        persons: {}
      };
      clearedSinceSync = true;
    }
    migrateFamilies(); // 补齐注册表与 familyCode（旧备份/示例数据）
    store.save();
    store.recompute();
    store.bump();
  };

  // 中心人物按「设备 + 族谱」独立保存在本机（mf_ui_v1），不参与多端同步，
  // 不同设备可各自以自己为视图中心而互不覆盖。
  // 兼容回退：本机未设置时依次取旧版 data.centerId（须属当前族谱）→ 当前族谱首位成员。
  store.setCenter = function (id) {
    var p = store.get(id);
    if (!p) return;
    ui.centers[store.activeFam()] = id;
    saveUi();
    // 不再写入 data.centerId / 不触发 bump：中心是设备级配置，推送会覆盖其他设备
  };

  store.CENTER = function () {
    var fam = store.activeFam();
    var cid = ui.centers[fam];
    var p = cid && store.data.persons[cid];
    if (p && p.familyCode === fam) return cid;
    var legacy = store.data.centerId;
    var lp = legacy && store.data.persons[legacy];
    if (lp && lp.familyCode === fam) return legacy;
    var all = store.all();
    return all.length ? all[0].id : '';
  };

  /* ---------- 示例家族数据（朱氏） ---------- */

  var DEMO = {
    familyName: '朱氏',
    centerId: 'p09',
    demo: true,
    families: [{ code: 'fam1', name: '朱氏', createdAt: 0 }],
    persons: {
      p01: { id: 'p01', name: '朱延庆', gender: 'male', birth: '1930-04-12', death: '2008-11-03', phone: '', order: 1, note: '一世祖，世居微山湖畔，务农传家。', genWord: '延', fatherId: '', motherId: '', spouseIds: [] },
      p02: { id: 'p02', name: '朱英长', gender: 'male', birth: '1952-06-20', death: '2019-02-14', phone: '', order: 1, note: '', genWord: '英', fatherId: 'p01', motherId: '', spouseIds: ['p03'] },
      p03: { id: 'p03', name: '王秀英', gender: 'female', birth: '1953-09-08', death: '', phone: '13853748291', order: 1, note: '', fatherId: '', motherId: '', spouseIds: ['p02'] },
      p04: { id: 'p04', name: '朱西椿', gender: 'male', birth: '1974-03-18', death: '', phone: '13905371234', order: 1, note: '', genWord: '西', fatherId: 'p02', motherId: 'p03', spouseIds: ['p05'] },
      p05: { id: 'p05', name: '丁秀兰', gender: 'female', birth: '1975-07-22', death: '', phone: '', order: 1, note: '', fatherId: '', motherId: '', spouseIds: ['p04'] },
      p06: { id: 'p06', name: '朱西杨', gender: 'male', birth: '1977-10-05', death: '', phone: '', order: 2, note: '', genWord: '西', fatherId: 'p02', motherId: 'p03', spouseIds: [] },
      p07: { id: 'p07', name: '朱西柳', gender: 'female', birth: '1980-01-26', death: '', phone: '', order: 3, note: '', genWord: '西', fatherId: 'p02', motherId: 'p03', spouseIds: ['p08'] },
      p08: { id: 'p08', name: '马建军', gender: 'male', birth: '1978-05-16', death: '', phone: '15853709876', order: 1, note: '', fatherId: '', motherId: '', spouseIds: ['p07'] },
      p09: { id: 'p09', name: '朱恒祥', gender: 'male', birth: '1996-08-02', death: '', phone: '18553788017', order: 1, note: '现居济南，从事软件行业。', genWord: '恒', fatherId: 'p04', motherId: 'p05', spouseIds: ['p10'] },
      p10: { id: 'p10', name: '金兰美', gender: 'female', birth: '1997-12-11', death: '', phone: '', order: 1, note: '', fatherId: '', motherId: '', spouseIds: ['p09'] },
      p11: { id: 'p11', name: '朱恒叶', gender: 'female', birth: '1998-12-24', death: '', phone: '', order: 2, note: '', genWord: '恒', fatherId: 'p04', motherId: 'p05', spouseIds: ['p12'] },
      p12: { id: 'p12', name: '段成运', gender: 'male', birth: '1996-02-09', death: '', phone: '', order: 1, note: '', fatherId: '', motherId: '', spouseIds: ['p11'] },
      p13: { id: 'p13', name: '朱恒杨', gender: 'male', birth: '2000-04-30', death: '', phone: '', order: 1, note: '', genWord: '恒', fatherId: 'p06', motherId: '', spouseIds: [] },
      p14: { id: 'p14', name: '马晓芸', gender: 'female', birth: '2002-12-14', death: '', phone: '', order: 1, note: '', fatherId: 'p08', motherId: 'p07', spouseIds: [] },
      p15: { id: 'p15', name: '朱广福', gender: 'male', birth: '2018-06-15', death: '', phone: '', order: 1, note: '', genWord: '广', fatherId: 'p09', motherId: 'p10', spouseIds: [] },
      p16: { id: 'p16', name: '朱广英', gender: 'female', birth: '2020-10-08', death: '', phone: '', order: 2, note: '', genWord: '广', fatherId: 'p09', motherId: 'p10', spouseIds: [] },
      p17: { id: 'p17', name: '段元佑', gender: 'male', birth: '2019-03-27', death: '', phone: '', order: 1, note: '', fatherId: 'p12', motherId: 'p11', spouseIds: [] },
      p18: { id: 'p18', name: '段元春', gender: 'female', birth: '2021-08-19', death: '', phone: '', order: 2, note: '', fatherId: 'p12', motherId: 'p11', spouseIds: [] },
      p19: { id: 'p19', name: '朱浩宇', gender: 'male', birth: '2022-05-06', death: '', phone: '', order: 1, note: '', fatherId: 'p13', motherId: '', spouseIds: [] }
    }
  };

  store.demoData = function () { return JSON.parse(JSON.stringify(DEMO)); };

  /* ---------- 多端共享：与服务器 /api/data 同步（seq 分区协议，与宿主小家庭一致） ----------
   * localStorage 即时写兜底；连接服务器后 15 秒轮询 + 聚焦拉取 + 编辑 400ms 防抖推送；
   * 分区名 tree.data，版本号由服务器分配（单调递增 seq），免疫设备时钟偏差；
   * 本地改动以 dirty 标记，推送成功后清除；示例数据与空数据不推送，防止覆盖真实数据；
   * 集成模式（宿主小家庭加载，../../js/host.js 提供 window.XJ）下服务器地址统一存
   * 宿主配置 xj_server；独立运行保持 mf_server。无服务端环境 fetch 失败静默回退本机。
   */

  var SERVER_KEY = 'mf_server'; // 独立运行时的服务器地址（localStorage 持久化），空 = 相对路径本机模式
  var META_KEY = 'mf_meta_v1';  // 数据版本号 { ver, ts, dirty }
  var SECTION = 'tree.data';    // 小家庭服务器上的分区名（tree. 前缀命名空间）
  var remote = { on: false, lastSeq: 0, seen: false, pollTimer: null, pushTimer: null };
  var clearedSinceSync = false; // 本端刚执行过「显式清空」且尚未推送到服务器：期间空数据也要推送，防止旧数据回灌

  store.meta = { ver: '', ts: 0, dirty: false };
  store.remote = remote;
  store.onChange = null; // 远端数据更新后的回调（app.js 指向重渲染）

  function expectApp() { return window.XJ ? XJ.APP : 'mini-family'; }

  function genVer() {
    var n = new Date();
    function p(x) { x = String(x); return x.length < 2 ? '0' + x : x; }
    return 'v' + n.getFullYear() + p(n.getMonth() + 1) + p(n.getDate()) +
      p(n.getHours()) + p(n.getMinutes()) + p(n.getSeconds()) +
      Math.random().toString(36).slice(2, 6);
  }

  // 数据版本：每次增删改刷新并标记未同步；推送成功后由 push 清除 dirty
  store.bump = function () {
    store.meta = { ver: genVer(), ts: Date.now(), dirty: true };
    try { localStorage.setItem(META_KEY, JSON.stringify(store.meta)); } catch (e) { /* 忽略 */ }
    schedulePush();
  };

  store.getServer = function () {
    try {
      var key = window.XJ ? XJ.SERVER_KEY : SERVER_KEY;
      return (localStorage.getItem(key) || '').trim();
    } catch (e) { return ''; }
  };

  store.setServer = function (addr) {
    addr = (addr || '').trim().replace(/\/+$/, '');
    if (addr && !/^https?:\/\//i.test(addr)) addr = 'http://' + addr;
    try {
      localStorage.setItem(window.XJ ? XJ.SERVER_KEY : SERVER_KEY, addr);
    } catch (e) { /* 忽略 */ }
    remote.lastSeq = 0;  // 立即按新地址重新对账
    remote.seen = false;
    pollRemote();
  };

  store.apiUrl = function () {
    return store.getServer() + '/api/data';
  };

  // 「测试连接」：拉取一次，返回 { ok, ts, err }（ts=分区最新时间戳）
  store.testServer = function () {
    return fetch(store.apiUrl(), { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (rd) {
        if (rd.app && rd.app !== expectApp()) {
          return { ok: false, err: '该地址是「' + rd.app + '」的数据服务，不能混用' };
        }
        remote.on = true;
        var sec = rd.sections && rd.sections[SECTION];
        return { ok: true, ts: (sec && sec.ts) || 0 };
      })
      .catch(function (err) { return { ok: false, err: (err && err.message) || '无法连接' }; });
  };

  store.initRemote = function () {
    pollRemote();
    remote.pollTimer = setInterval(pollRemote, 15000);
    window.addEventListener('focus', pollRemote);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) pollRemote();
    });
  };

  function adoptRemote(sec) {
    store.data = normalize(sec.data && sec.data.persons ? sec.data : {});
    // 远端数据可能来自旧版本（无族谱注册表/familyCode、含关系环引用）：补齐/自愈后把结果推回
    var migrated = migrateFamilies();
    var healed = sanitizeRelations();
    store.meta = { ver: sec.ver || genVer(), ts: sec.ts || 0, dirty: false };
    store.save();
    try { localStorage.setItem(META_KEY, JSON.stringify(store.meta)); } catch (e) { /* 忽略 */ }
    store.recompute();
    if (migrated || healed) store.bump();
    if (store.onChange) store.onChange();
  }

  function pollRemote() {
    fetch(store.apiUrl(), { cache: 'no-store' })
      .then(function (r) {
        return r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status));
      })
      .then(function (rd) {
        if (rd.app && rd.app !== expectApp()) return; // 不是本应用的数据服务
        remote.on = true;
        var sec = rd.sections && rd.sections[SECTION];
        var rseq = sec && sec.seq ? sec.seq : 0;
        if (rseq === remote.lastSeq && remote.seen && !store.meta.dirty) return; // 无变化
        var firstSeen = !remote.seen;
        remote.seen = true;
        remote.lastSeq = rseq;
        var localEmpty = store.data.demo || store.count() === 0;
        if (store.meta.dirty) { push(); return; } // 本地有未推送改动：以本地为准
        if (rseq > 0) { adoptRemote(sec); return; } // 远端有数据且本地干净：采纳
        if (firstSeen && !localEmpty) { // 服务器尚无分区而本地有存量：迁移上传
          store.meta.dirty = true;
          push();
        }
      })
      .catch(function () { /* 无服务端或网络异常：保持本地模式，等待下个周期 */ });
  }

  // meta（版本号/dirty 标记）单独落盘，避免刷新后状态残留或误判
  function persistMeta() {
    try { localStorage.setItem(META_KEY, JSON.stringify(store.meta)); } catch (e) { /* 忽略 */ }
  }

  function push() {
    // 示例数据不推送；空数据仅在非「刚清空」状态下不推送，避免新设备覆盖服务器真实数据，
    // 同时保证用户显式清空能以空数据推送覆盖服务器，而非被远端旧数据回灌
    if (store.data.demo || (store.count() === 0 && !clearedSinceSync)) {
      store.meta.dirty = false;
      persistMeta();
      return Promise.resolve();
    }
    var sections = {};
    sections[SECTION] = { ver: store.meta.ver, ts: store.meta.ts, data: store.data };
    return fetch(store.apiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app: expectApp(), sections: sections })
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (res) {
      if (!res || !res.ok) throw new Error('bad response');
      remote.on = true;
      if (res.seqs && res.seqs[SECTION]) remote.lastSeq = res.seqs[SECTION];
      store.meta.dirty = false;
      clearedSinceSync = false; // 清空已成功同步，恢复正常空数据守卫
      persistMeta(); // dirty 落盘，避免刷新后残留导致反复无效推送
    }).catch(function () { /* 推送失败静默：dirty 保留，网络恢复后由轮询补推 */ });
  }

  function schedulePush() {
    clearTimeout(remote.pushTimer);
    remote.pushTimer = setTimeout(push, 400); // 合并短时间内的连续编辑
  }

  loadUi(); // 恢复设备级状态（当前族谱 / 中心人物）

  window.MF.store = store;
})();
