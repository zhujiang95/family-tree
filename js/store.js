/* mini-family 族谱 - 数据存储层
 * 数据持久化：localStorage（key 前缀 mf_）
 * 数据模型：
 *   person = { id, name, gender:'male'|'female', birth, death, phone, order, note,
 *              photo, album:[], fatherId, motherId, spouseIds:[] }
 *   photo = 前端 canvas 压缩后的方形头像 dataURL（JPEG 400px, ~25~40KB），
 *   album = 生活相册（最多 10 张，压缩方式同头像），随主数据一起进 localStorage 与导出备份
 * 备份导出：AndroidBridge.saveBackup(json, fileName)，文件名 日期_版本号.json
 */
window.MF = window.MF || {};

(function () {
  'use strict';

  var STORE_KEY = 'mf_data_v1';

  var GENDER_MALE = 'male';
  var GENDER_FEMALE = 'female';

  var ALBUM_MAX = 10; // 每位成员生活相册上限

  var store = {
    data: { familyName: '我的家族', centerId: '', persons: {}, demo: false },
    genMap: {},   // id -> 世代(1起)
    isDemo: false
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
        photo: (typeof p.photo === 'string' && p.photo.indexOf('data:image/') === 0) ? p.photo : '',
        album: (Array.isArray(p.album) ? p.album : [])
          .filter(function (x) { return typeof x === 'string' && x.indexOf('data:image/') === 0; })
          .slice(0, ALBUM_MAX),
        fatherId: p.fatherId || '',
        motherId: p.motherId || '',
        spouseIds: Array.isArray(p.spouseIds) ? p.spouseIds.slice() : []
      };
    }
    return {
      familyName: obj.familyName || '我的家族',
      centerId: obj.centerId || '',
      demo: !!obj.demo,
      persons: persons
    };
  }

  store.isDemo = function () { return !!store.data.demo; };
  store.get = function (id) { return store.data.persons[id] || null; };
  store.all = function () {
    var arr = Object.keys(store.data.persons).map(function (k) { return store.data.persons[k]; });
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
    var all = store.all();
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

  /* ---------- 称谓计算（相对视图中心） ---------- */

  store.kinship = function (centerId, targetId) {
    if (centerId === targetId) return '自己';
    var center = store.get(centerId);
    var target = store.get(targetId);
    if (!center || !target) return '';

    // BFS 找最短亲属路径，路径记录为边标签序列
    var prev = {};   // id -> {from, via}  via: 'father'|'mother'|'child'|'spouse'
    var queue = [centerId];
    var seen = {}; seen[centerId] = true;
    while (queue.length) {
      var cur = queue.shift();
      if (cur === targetId) break;
      var cp = store.get(cur);
      // 向上：父母
      [cp.fatherId, cp.motherId].forEach(function (pid) {
        if (pid && store.data.persons[pid] && !seen[pid]) { seen[pid] = true; prev[pid] = { from: cur, via: 'parent' }; queue.push(pid); }
      });
      // 向下：子女
      store.childrenOf(cur).forEach(function (c) {
        if (!seen[c.id]) { seen[c.id] = true; prev[c.id] = { from: cur, via: 'child' }; queue.push(c.id); }
      });
      // 横向：配偶
      (cp.spouseIds || []).forEach(function (sid) {
        if (store.data.persons[sid] && !seen[sid]) { seen[sid] = true; prev[sid] = { from: cur, via: 'spouse' }; queue.push(sid); }
      });
    }
    if (!seen[targetId]) return '族人';

    // 回溯路径
    var path = [];
    var cur = targetId;
    while (cur !== centerId) {
      var step = prev[cur];
      path.unshift({ via: step.via, person: store.get(cur), fromId: step.from });
      cur = step.from;
    }

    var t = target; // 目标对象
    var isM = t.gender === GENDER_MALE;
    var cIsM = center.gender === GENDER_MALE;
    var via0 = path[0].via;

    // 1步
    if (path.length === 1) {
      if (via0 === 'parent') return isM ? '父亲' : '母亲';
      if (via0 === 'child') return isM ? '儿子' : '女儿';
      return cIsM ? '妻子' : '丈夫';
    }

    function cmpAge(a, b) { // a 比 b 年长? 1/-1/0(未知)
      if (a.birth && b.birth) return a.birth < b.birth ? 1 : (a.birth > b.birth ? -1 : 0);
      if (a.order && b.order && store.genOf(a.id) === store.genOf(b.id) && sameParents(a, b)) {
        return a.order < b.order ? 1 : (a.order > b.order ? -1 : 0);
      }
      return 0;
    }
    function sameParents(a, b) {
      return (a.fatherId && a.fatherId === b.fatherId) || (a.motherId && a.motherId === b.motherId);
    }

    // 2步
    if (path.length === 2) {
      var v0 = path[0].via, v1 = path[1].via;
      // 祖辈
      if (v0 === 'parent' && v1 === 'parent') {
        var mid = path[0].person;
        if (mid.gender === GENDER_MALE) return isM ? '祖父' : '祖母';
        return isM ? '外祖父' : '外祖母';
      }
      // 孙辈
      if (v0 === 'child' && v1 === 'child') {
        if (path[0].person.gender === GENDER_MALE) return isM ? '孙子' : '孙女';
        return isM ? '外孙' : '外孙女';
      }
      // 兄弟姐妹
      if (v0 === 'child' && v1 === 'parent') {
        var age = cmpAge(t, center);
        if (isM) return age > 0 ? '哥哥' : (age < 0 ? '弟弟' : '兄弟');
        return age > 0 ? '姐姐' : (age < 0 ? '妹妹' : '姐妹');
      }
      // 配偶的父母：儿媳公婆 / 女婿岳父母
      if (v0 === 'spouse' && v1 === 'parent') {
        if (cIsM) return isM ? '岳父' : '岳母';
        return isM ? '公公' : '婆婆';
      }
      // 父母的配偶（继父母，数据较少见）
      if (v0 === 'parent' && v1 === 'spouse') {
        return path[0].person.gender === GENDER_MALE ? (isM ? '继父' : '继母') : (isM ? '继父' : '继母');
      }
    }

    // 3步：叔伯姑舅姨 / 侄甥 / 堂表
    if (path.length === 3) {
      var v = [path[0].via, path[1].via, path[2].via];
      var parentSibling = v[0] === 'child' && v[1] === 'parent' && v[2] === 'parent';
      var cousin = v[0] === 'child' && v[1] === 'parent' && v[2] === 'child';
      var nephew = (v[0] === 'parent' && v[1] === 'child' && v[2] === 'child') ||
                   (v[0] === 'spouse' && v[1] === 'child' && v[2] === 'child');
      if (parentSibling) {
        var linker = path[1].person; // 父或母
        if (linker.gender === GENDER_MALE) {
          if (isM) {
            var age2 = cmpAge(t, linker);
            return age2 > 0 ? '伯父' : (age2 < 0 ? '叔叔' : '伯/叔');
          }
          return '姑妈';
        }
        return isM ? '舅舅' : '姨妈';
      }
      if (nephew) {
        var linker2 = path[0].person;
        if (linker2.gender === GENDER_MALE) return isM ? '侄子' : '侄女';
        return isM ? '外甥' : '外甥女';
      }
      if (cousin) {
        var linker3 = path[1].person; // 父/母
        var age3 = cmpAge(t, center);
        var elder = age3 > 0, younger = age3 < 0;
        if (linker3.gender === GENDER_MALE) {
          if (isM) return elder ? '堂兄' : (younger ? '堂弟' : '堂兄');
          return elder ? '堂姐' : (younger ? '堂妹' : '堂姐');
        }
        if (isM) return elder ? '表兄' : (younger ? '表弟' : '表哥');
        return elder ? '表姐' : (younger ? '表妹' : '表姐');
      }
    }

    return path.length >= 4 ? '远亲' : '族人';
  };

  /* ---------- 导出 / 导入 ---------- */

  store.exportJSON = function () {
    return JSON.stringify({
      app: 'mini-family',
      type: 'family-data',
      version: window.MF.version,
      exportedAt: new Date().toISOString(),
      familyName: store.data.familyName,
      centerId: store.data.centerId,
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
      store.data = { familyName: '我的家族', centerId: '', persons: {}, demo: false };
      clearedSinceSync = true;
    }
    store.save();
    store.recompute();
    store.bump();
  };

  store.setFamilyName = function (name) {
    store.data.familyName = name || '我的家族';
    store.data.demo = false;
    store.save();
    store.bump();
  };

  store.setCenter = function (id) {
    store.data.centerId = id;
    store.save();
    store.bump();
  };

  store.CENTER = function () {
    if (store.data.centerId && store.data.persons[store.data.centerId]) return store.data.centerId;
    var all = store.all();
    return all.length ? all[0].id : '';
  };

  /* ---------- 示例家族数据（朱氏） ---------- */

  var DEMO = {
    familyName: '朱氏',
    centerId: 'p09',
    demo: true,
    persons: {
      p01: { id: 'p01', name: '朱延庆', gender: 'male', birth: '1930-04-12', death: '2008-11-03', phone: '', order: 1, note: '一世祖，世居微山湖畔，务农传家。', fatherId: '', motherId: '', spouseIds: [] },
      p02: { id: 'p02', name: '朱英长', gender: 'male', birth: '1952-06-20', death: '2019-02-14', phone: '', order: 1, note: '', fatherId: 'p01', motherId: '', spouseIds: ['p03'] },
      p03: { id: 'p03', name: '王秀英', gender: 'female', birth: '1953-09-08', death: '', phone: '13853748291', order: 1, note: '', fatherId: '', motherId: '', spouseIds: ['p02'] },
      p04: { id: 'p04', name: '朱西椿', gender: 'male', birth: '1974-03-18', death: '', phone: '13905371234', order: 1, note: '', fatherId: 'p02', motherId: 'p03', spouseIds: ['p05'] },
      p05: { id: 'p05', name: '丁秀兰', gender: 'female', birth: '1975-07-22', death: '', phone: '', order: 1, note: '', fatherId: '', motherId: '', spouseIds: ['p04'] },
      p06: { id: 'p06', name: '朱西杨', gender: 'male', birth: '1977-10-05', death: '', phone: '', order: 2, note: '', fatherId: 'p02', motherId: 'p03', spouseIds: [] },
      p07: { id: 'p07', name: '朱西柳', gender: 'female', birth: '1980-01-26', death: '', phone: '', order: 3, note: '', fatherId: 'p02', motherId: 'p03', spouseIds: ['p08'] },
      p08: { id: 'p08', name: '马建军', gender: 'male', birth: '1978-05-16', death: '', phone: '15853709876', order: 1, note: '', fatherId: '', motherId: '', spouseIds: ['p07'] },
      p09: { id: 'p09', name: '朱恒祥', gender: 'male', birth: '1996-08-02', death: '', phone: '18553788017', order: 1, note: '现居济南，从事软件行业。', fatherId: 'p04', motherId: 'p05', spouseIds: ['p10'] },
      p10: { id: 'p10', name: '金兰美', gender: 'female', birth: '1997-12-11', death: '', phone: '', order: 1, note: '', fatherId: '', motherId: '', spouseIds: ['p09'] },
      p11: { id: 'p11', name: '朱恒叶', gender: 'female', birth: '1998-12-24', death: '', phone: '', order: 2, note: '', fatherId: 'p04', motherId: 'p05', spouseIds: ['p12'] },
      p12: { id: 'p12', name: '段成运', gender: 'male', birth: '1996-02-09', death: '', phone: '', order: 1, note: '', fatherId: '', motherId: '', spouseIds: ['p11'] },
      p13: { id: 'p13', name: '朱恒杨', gender: 'male', birth: '2000-04-30', death: '', phone: '', order: 1, note: '', fatherId: 'p06', motherId: '', spouseIds: [] },
      p14: { id: 'p14', name: '马晓芸', gender: 'female', birth: '2002-12-14', death: '', phone: '', order: 1, note: '', fatherId: 'p08', motherId: 'p07', spouseIds: [] },
      p15: { id: 'p15', name: '朱广福', gender: 'male', birth: '2018-06-15', death: '', phone: '', order: 1, note: '', fatherId: 'p09', motherId: 'p10', spouseIds: [] },
      p16: { id: 'p16', name: '朱广英', gender: 'female', birth: '2020-10-08', death: '', phone: '', order: 2, note: '', fatherId: 'p09', motherId: 'p10', spouseIds: [] },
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
    store.meta = { ver: sec.ver || genVer(), ts: sec.ts || 0, dirty: false };
    store.save();
    try { localStorage.setItem(META_KEY, JSON.stringify(store.meta)); } catch (e) { /* 忽略 */ }
    store.recompute();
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

  window.MF.store = store;
})();
