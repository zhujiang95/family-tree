// ===== 小家庭 · 桌面小组件数据桥（主页与模块页共用） =====
// 职责：从 localStorage（模块本地键 + 服务器只读镜像键）统一组装小组件 payload，
// 经 AndroidBridge.saveWidgetData 写入 files/widget_data.json 并立即刷新桌面实例。
// 单一数据源：所有字段与应用内 JSON 同源，不单独维护数据。
//
// 契约（files/widget_data.json）：
//   dateBig/week/lunar/wx      信息型小组件（日期/农历/天气，lunar 缺省时原生端隐藏该行）
//   pushTs                     本次推送时间戳（小组件展示「最后更新」）
//   cds:[{label,sub,days}]     倒计时（家当临期/旧到期/纪念日/生日/节日，窗口=倒计时档位）
//   quad:[{name,icon,n}x4]     四象限概览计数（含自定义象限名）
//   quadItems:{q0..q3:[{text,role}]≤6} 按象限分组的未完成待办（象限列表小组件数据源）
//   todos:[{text,q,role}]≤6    待办速览（未完成，按当前角色偏好过滤）
//   today:[{text,src}]≤4       时光日历今日未完成事项（旧字段，兼容旧小组件）
//   dueToday:[{text,role,src}]≤8   今日待办 = 备忘待办 due=今天 + 日历今日事项
//   dueSoon:[{text,days,role}]≤8   即将到期待办（明天起 7 天内，due 升序）
//   belDue:[{id,text,icon,cat,days}]≤8  家当临期（含已过期，按剩余天数升序）
//   belQuick:[{id,key,name,icon,color,n}]≤8 家当快捷分类（quick=1 的分类 + 计数）
//   roles:[name..]             成员/角色列表（展示用）
//   wTodo:[{id,text,done,due,pri,q}]≤10  待办清单小组件（可交互：按 xj_widget_cfg.todo 过滤排序）
//   wQuadList:[{id,text,done,due,pri,q}]≤40 四象限列表小组件（按 xj_widget_cfg.quad 过滤）
//   cfg:{todo:{role,showDone,count,sort,showDue,opacity},
//        quad:{role,showDone,count,q,sort,opacity}} 组件配置（Android 端读 opacity 换背景档）
//   ver                        应用版本
//
// 刷新策略：应用启动（主页加载后推送）/ 数据变更（模块页改动后 XJWidget.push()）/
//   系统定时（Android updatePeriodMillis 30 分钟）。Android 对小组件有刷新频率限制，
//   秒级定时不可行，以上三点组合已覆盖「打开即新、改完即新、兜底定时」。
(function () {
  'use strict';

  var MIRROR_KEYS = {
    'exp.items': 'xj_mirror_ex',
    'bel.items': 'xj_mirror_bel',
    'cal.anniversary': 'xj_mirror_anniv',
    'cal.birthday': 'xj_mirror_bd',
    'todo.lists': 'xj_mirror_mt'
  };
  var QUAD_NAMES = ['重要且紧急', '重要不紧急', '紧急不重要', '不紧急不重要'];
  var QUAD_ICONS = ['🔥', '⭐', '⚡', '🍂'];
  var BEL_KEY_NAMES = { cert: '证件', contract: '合同', invoice: '发票', ticket: '票据',
    policy: '保单', account: '账号密码', medicine: '药品', car: '车辆资料',
    house: '房产资料', pay: '银行卡/支付', other: '家当' };
  var FEST_WHITELIST = ['元旦', '情人节', '元宵节', '妇女节', '植树节', '愚人节',
    '清明', '清明节', '劳动节', '青年节', '母亲节', '儿童节', '父亲节', '端午节',
    '建党节', '七夕节', '建军节', '教师节', '中秋节', '国庆节', '重阳节', '感恩节',
    '平安夜', '圣诞节', '腊八节', '小年', '北方小年', '南方小年', '除夕', '春节'];

  function readJSON(key, fb) {
    try {
      var r = localStorage.getItem(key);
      return r ? JSON.parse(r) : fb;
    } catch (e) { return fb; }
  }

  // 镜像 + 模块本地合并（同 id 本地优先——模块页内改动最及时）
  function mergeSource(localKey, mirrorKey) {
    var map = {};
    var out = [];
    function put(x) {
      if (!x || !x.id || map[x.id]) return;
      map[x.id] = 1; out.push(x);
    }
    (readJSON(mirrorKey, []) || []).forEach(put);
    (readJSON(localKey, []) || []).forEach(put);
    return out;
  }

  function pad2(x) { x = String(x); return x.length < 2 ? '0' + x : x; }
  function ymdStr(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function parseD(s) {
    var p = String(s || '').split('-');
    if (p.length !== 3) return null;
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return isNaN(d.getTime()) ? null : d;
  }
  function stripD(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }

  // 「2月」档：当前年度 2/1 00:00:00 ~ 2/28(闰年 2/29) 23:59:59.999 的闭区间
  function febDays(y) { return ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 29 : 28; }
  function febRange(year) {
    return { s: new Date(year, 1, 1, 0, 0, 0, 0), e: new Date(year, 1, febDays(year), 23, 59, 59, 999) };
  }
  function inFeb(d, year) {
    if (!d) return false;
    var r = febRange(year);
    return d >= r.s && d <= r.e;
  }

  // 农历行：主页有 lunar.js 时现算并写缓存；模块页无 lunar.js 时读当日缓存兜底
  function lunarLine(now) {
    var y = now.getFullYear(), m = now.getMonth() + 1, d = now.getDate();
    var stamp = y + '-' + pad2(m) + '-' + pad2(d);
    if (typeof Solar === 'undefined') {
      var cache = readJSON('xj_last_lunar', null);
      return (cache && cache.ymd === stamp) ? String(cache.line || '') : '';
    }
    try {
      var lunar = Solar.fromYmd(y, m, d).getLunar();
      var gz = lunar.getYearInGanZhi();
      var sx = lunar.getYearShengXiao();
      var mCn = lunar.getMonthInChinese();
      var monthTxt = (lunar.getMonth() < 0 ? '闰' : '') + (mCn.indexOf('月') >= 0 ? mCn : mCn + '月');
      var tail = lunar.getJieQi() ||
        (lunar.getFestivals().concat(Solar.fromYmd(y, m, d).getFestivals())[0] || '');
      var line = gz + '年(' + sx + ') ' + monthTxt + lunar.getDayInChinese() + (tail ? ' · ' + tail : '');
      try { localStorage.setItem('xj_last_lunar', JSON.stringify({ ymd: stamp, line: line })); } catch (e) { /* 忽略 */ }
      return line;
    } catch (e) { return ''; }
  }

  function wxCache() {
    var w = readJSON('xj_last_wx', null);
    return (w && w.text) ? { icon: w.icon || '', text: w.text, temp: w.temp || '', city: w.city || '' } : null;
  }

  // 下一次周年日期：阳历 MM-DD（今年/明年），农历 {m,d} 经 lunar.js 换算（与主页 home.js 同算法）
  function nextAnniv(b, today) {
    var y = today.getFullYear();
    if (b.solar) {
      var p = String(b.solar).split('-');
      var t = new Date(y, (+p[0] || 1) - 1, +p[1] || 1);
      if (t < today) t = new Date(y + 1, (+p[0] || 1) - 1, +p[1] || 1);
      return t;
    }
    if (b.lunar && typeof Lunar !== 'undefined') {
      for (var ly = y; ly <= y + 1; ly++) {
        try {
          var s = Lunar.fromYmd(ly, b.lunar.m, b.lunar.d).getSolar();
          var t2 = new Date(s.getYear(), s.getMonth() - 1, s.getDay());
          if (t2 >= today) return t2;
        } catch (e) { /* 该农历月无此日，跳过 */ }
      }
    }
    return null;
  }

  function festOfDay(d) {
    try {
      var solar = Solar.fromYmd(d.getFullYear(), d.getMonth() + 1, d.getDate());
      var lunar = solar.getLunar();
      var names = solar.getFestivals().concat(lunar.getFestivals());
      if (lunar.getJieQi() === '清明') names.push('清明');
      for (var i = 0; i < names.length; i++) {
        if (FEST_WHITELIST.indexOf(names[i]) >= 0) return names[i];
      }
    } catch (e) { /* 忽略单日异常 */ }
    return null;
  }

  // 倒计时聚合（与主页渲染同一套逻辑与档位；'feb' 档 = 当前年度 2 月区间）
  function collectCountdown(now) {
    now = now || new Date();
    var today = stripD(now);
    var mode = (window.XJ && XJ.getCdWindow) ? XJ.getCdWindow() : 90;
    var feb = mode === 'feb';
    var win = feb ? 9999 : (typeof mode === 'number' && mode > 0 ? mode : 9999);
    var out = [];
    function push(days, icon, label, sub) {
      if (days === null || days === undefined || isNaN(days)) return;
      out.push({ days: days, icon: icon, label: label, sub: sub || '' });
    }

    // 1) 家当管理临期（本地 + 镜像；同源去重）
    var belSeen = {};
    mergeSource('bl_items_v1', MIRROR_KEYS['bel.items']).forEach(function (it) {
      if (!it || it.del || it.done || !it.end) return;
      belSeen[it.id] = 1;
      var end = parseD(it.end);
      if (!end) return;
      if (feb && !inFeb(end, now.getFullYear())) return;
      var left = Math.round((end - today) / 864e5);
      if (!feb && left > win) return;
      push(left, '🗄️', it.name, BEL_KEY_NAMES[it.key] || it.cat || '');
    });

    // 1.5) 旧到期管家条目（未迁移的旧设备数据兜底；同 id 已迁移的跳过防双份）
    mergeSource('ex_items_v1', MIRROR_KEYS['exp.items']).forEach(function (it) {
      if (!it || it.done || !it.end || belSeen[it.id]) return;
      var end = parseD(it.end);
      if (!end) return;
      if (feb && !inFeb(end, now.getFullYear())) return;
      var left = Math.round((end - today) / 864e5);
      if (!feb && left > win) return;
      push(left, '⏳', it.name, it.cat || '');
    });

    // 2) 纪念日 / 生日 ← 时光日历
    function annivList(localKey, mirrorKey, icon, sub) {
      mergeSource(localKey, mirrorKey).forEach(function (b) {
        if (!b || !b.name) return;
        var t = nextAnniv(b, today);
        if (!t) return;
        if (feb && !(inFeb(t, now.getFullYear()) || inFeb(t, now.getFullYear() + 1))) return;
        var days = Math.round((stripD(t) - today) / 864e5);
        if (!feb && days > win) return;
        push(days, icon, b.name, sub);
      });
    }
    annivList('calendar-anniversary-v1', MIRROR_KEYS['cal.anniversary'], '❤️', '纪念日');
    annivList('calendar-birthday-v1', MIRROR_KEYS['cal.birthday'], '🎂', '生日');

    // 3) 节日 ← lunar.js 白名单：普通档向后扫描窗口；2月档扫当年整个 2 月（含已过，历史可看）
    if (typeof Solar !== 'undefined') {
      if (feb) {
        var r = febRange(now.getFullYear());
        for (var d = new Date(r.s); d <= r.e; d.setDate(d.getDate() + 1)) {
          var nm = festOfDay(d);
          if (nm) push(Math.round((stripD(d) - today) / 864e5), '🎉', nm, '节日');
        }
      } else {
        for (var i = 0; i <= Math.min(win, 370); i++) {
          var dd = new Date(today);
          dd.setDate(dd.getDate() + i);
          var nm2 = festOfDay(dd);
          if (nm2) push(i, '🎉', nm2, '节日');
        }
      }
    }

    out.sort(function (a, b) { return a.days - b.days; });
    return out;
  }

  // ---------- 备忘待办（角色偏好过滤；due 截止日字段为可选增量） ----------
  function roleFilter() {
    // memo-todo 侧存两种格式兼容：裸值（''/'__none__'/roleId）或 JSON {lists,quad}（清单页+象限页双偏好）
    var v = '';
    try { v = localStorage.getItem('mt_ui_role') || ''; } catch (e) { /* 忽略 */ }
    if (!v) return '';
    if (v.charAt(0) === '{') {
      try {
        var o = JSON.parse(v);
        return (o && typeof o.lists === 'string') ? o.lists : '';
      } catch (e) { return ''; }
    }
    return v;
  }
  function roleMatch(it, rf) {
    if (!rf) return true;
    var rid = String(it.roleId || '');
    return rf === '__none__' ? !rid : rid === rf;
  }
  function mtItems() {
    var out = [];
    mergeSource('mt_lists_v1', MIRROR_KEYS['todo.lists']).forEach(function (l) {
      if (!l || !Array.isArray(l.items)) return;
      l.items.forEach(function (it) { if (it && it.text) out.push(it); });
    });
    return out;
  }
  function roleNameOf(it) {
    if (!it.roleId && !it.roleName) return '';
    var roles = readJSON('mt_roles_v1', []) || [];
    for (var i = 0; i < roles.length; i++) {
      if (roles[i] && roles[i].id === it.roleId) return roles[i].name;
    }
    return String(it.roleName || '');
  }

  // ---------- 小组件自身配置（req9：待办/四象限组件可交互+个性化） ----------
  // 存 localStorage xj_widget_cfg（新键，旧版本无此键走默认值；memo-todo 组件内设置页读写）：
  //   todo/quad 各自：role('all'|'__none__'|roleId) showDone count(3..10) sort('due'|'default')
  //                   showDue；quad 另有 q(0..3 预选象限)；opacity(1 最透..4 不透明)
  var WCFG_DEF = {
    todo: { role: 'all', showDone: false, count: 6, sort: 'due', showDue: true, opacity: 3 },
    quad: { role: 'all', showDone: false, count: 6, q: 0, sort: 'due', showDue: true, opacity: 3 }
  };
  function widgetCfg() {
    var c = readJSON('xj_widget_cfg', null) || {};
    function fix(sec) {
      var d = WCFG_DEF[sec], o = {}, v;
      for (var k in d) {
        v = c[sec] ? c[sec][k] : undefined;
        o[k] = (v === undefined || v === null || v === '') ? d[k] : v;
      }
      o.count = Math.min(10, Math.max(3, parseInt(o.count, 10) || d.count));
      var opv = parseInt(o.opacity, 10);
      o.opacity = isNaN(opv) ? d.opacity : Math.min(4, Math.max(1, opv)); // 0/9 等非法值钳到档位
      if (sec === 'quad') o.q = Math.min(3, Math.max(0, parseInt(o.q, 10) || 0));
      o.showDone = !!o.showDone;
      o.showDue = !!o.showDue;
      return o;
    }
    return { todo: fix('todo'), quad: fix('quad') };
  }
  function cfgRoleMatch(it, role) {
    if (!role || role === 'all') return true;
    var rid = String(it.roleId || '');
    return role === '__none__' ? !rid : rid === role;
  }
  function dueSortVal(it) {
    var d = parseD(it.due);
    return d ? d.getTime() : Infinity; // 无截止日的排后面
  }
  function wRowOf(it) {
    return { id: it.id, text: it.text, done: !!it.done, due: it.due || '',
             pri: parseInt(it.pri, 10) || 0, q: Math.min(3, Math.max(0, parseInt(it.q, 10) || 0)) };
  }
  // 待办清单小组件数据（req9.2）：带 id/done 供组件内勾选，按配置过滤/排序/截断
  function widgetTodoList(cfg) {
    var rows = mtItems().filter(function (it) {
      return it && it.text && cfgRoleMatch(it, cfg.role) && (cfg.showDone || !it.done);
    });
    if (cfg.sort === 'due') {
      rows.sort(function (a, b) {
        if (!!a.done !== !!b.done) return a.done ? 1 : -1; // 已完成沉底
        return dueSortVal(a) - dueSortVal(b);
      });
    }
    return rows.slice(0, cfg.count).map(wRowOf);
  }
  // 四象限列表小组件数据（req9.3）：Provider 按 q 过滤出本象限条目
  function widgetQuadList(cfg) {
    var rows = mtItems().filter(function (it) {
      return it && it.text && cfgRoleMatch(it, cfg.role) && (cfg.showDone || !it.done);
    });
    if (cfg.sort === 'due') rows.sort(function (a, b) { return dueSortVal(a) - dueSortVal(b); });
    return rows.slice(0, 40).map(wRowOf);
  }

  function widgetMemo(now) {
    var quadCfg = readJSON('mt_quad_v1', {}) || {};
    var quad = QUAD_NAMES.map(function (name, i) {
      var t = quadCfg['q' + i];
      return { name: (t && t.name) || name, icon: QUAD_ICONS[i], n: 0 };
    });
    var rf = roleFilter();
    var today = stripD(now || new Date());
    var todos = [], dueToday = [], dueSoon = [];
    var quadItems = { q0: [], q1: [], q2: [], q3: [] };
    mtItems().forEach(function (it) {
      if (it.done) return;
      if (!roleMatch(it, rf)) return;
      var q = Math.min(3, Math.max(0, parseInt(it.q, 10) || 0));
      quad[q].n++;
      if (quadItems['q' + q].length < 6) quadItems['q' + q].push({ text: it.text, role: roleNameOf(it) });
      if (todos.length < 6) todos.push({ text: it.text, q: q, role: roleNameOf(it) });
      var due = parseD(it.due);
      if (due) {
        var diff = Math.round((stripD(due) - today) / 864e5);
        if (diff === 0 && dueToday.length < 8) dueToday.push({ text: it.text, role: roleNameOf(it), src: 'mt' });
        if (diff > 0 && diff <= 7) dueSoon.push({ text: it.text, days: diff, role: roleNameOf(it) });
      }
    });
    dueSoon.sort(function (a, b) { return a.days - b.days; });
    dueSoon = dueSoon.slice(0, 8);
    return { quad: quad, quadItems: quadItems, todos: todos, dueToday: dueToday, dueSoon: dueSoon };
  }

  // 时光日历今日未完成事项（含家当到期📌/食材临期🥬/复查🩺等桥接事项）
  function calToday(now) {
    var out = [];
    var notes = readJSON('calendar-notes-v1', {}) || {};
    var list = notes[ymdStr(now)];
    (Array.isArray(list) ? list : []).forEach(function (e) {
      if (!e || e.done || !e.text) return;
      if (out.length < 8) out.push({ text: e.text, src: 'cal' });
    });
    return out;
  }

  // ---------- 家当管理（临期 + 快捷分类） ----------
  function belData(now) {
    var today = stripD(now || new Date());
    var cats = readJSON('bl_cats_v1', []) || [];
    var items = mergeSource('bl_items_v1', MIRROR_KEYS['bel.items']);
    var due = [];
    items.forEach(function (it) {
      if (!it || it.del || it.done || !it.end) return;
      var end = parseD(it.end);
      if (!end) return;
      var left = Math.round((end - today) / 864e5);
      var line = (it.remindDays > 0 ? it.remindDays : 7); // 提前提醒线（与角标同口径）
      if (left > line) return; // 已过期（负数）与提醒线内才展示
      var icon = '📦', catName = BEL_KEY_NAMES[it.key] || '';
      for (var i = 0; i < cats.length; i++) {
        if (cats[i] && cats[i].id === it.catId) { icon = cats[i].icon || icon; catName = cats[i].name || catName; break; }
      }
      due.push({ id: it.id, text: it.name, icon: icon, cat: catName, days: left });
    });
    due.sort(function (a, b) { return a.days - b.days; });
    due = due.slice(0, 8);

    var quick = [];
    var active = cats.filter(function (c) { return c && c.on && c.quick; })
      .sort(function (a, b) { return (a.sort || 99) - (b.sort || 99); });
    active.forEach(function (c) {
      var n = 0;
      items.forEach(function (it) { if (it && !it.del && it.catId === c.id) n++; });
      quick.push({ id: c.id, key: c.key, name: c.name, icon: c.icon || '📦', color: c.color || '#8A94A6', n: n });
    });
    return { due: due, quick: quick.slice(0, 8) };
  }

  // ---------- payload 组装 ----------
  function buildPayload(now) {
    now = now || new Date();
    var memo = widgetMemo(now);
    var cal = calToday(stripD(now));
    var bel = belData(now);
    var wcfg = widgetCfg();
    var roles = (readJSON('mt_roles_v1', []) || [])
      .filter(function (r) { return r && r.name && !r.del; })
      .map(function (r) { return r.name; });
    return {
      dateBig: (now.getMonth() + 1) + '月' + now.getDate() + '日',
      week: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][now.getDay()],
      lunar: lunarLine(now),
      wx: wxCache(),
      pushTs: Date.now(),
      cds: collectCountdown(now).slice(0, 5).map(function (it) {
        return { label: it.label, sub: it.sub, days: it.days };
      }),
      quad: memo.quad,
      quadItems: memo.quadItems,
      todos: memo.todos,
      today: cal.slice(0, 4),
      dueToday: memo.dueToday.concat(cal).slice(0, 8),
      dueSoon: memo.dueSoon,
      belDue: bel.due,
      belQuick: bel.quick,
      wTodo: widgetTodoList(wcfg.todo),
      wQuadList: widgetQuadList(wcfg.quad),
      cfg: wcfg,
      roles: roles.slice(0, 12),
      ver: (window.XJ && XJ.VERSION) || ''
    };
  }

  // ---------- 推送（200ms 防抖合并同帧多次变更） ----------
  var timer = null;
  function push() {
    if (timer) return;
    timer = setTimeout(function () {
      timer = null;
      try {
        if (window.AndroidBridge && window.AndroidBridge.saveWidgetData) {
          window.AndroidBridge.saveWidgetData(JSON.stringify(buildPayload()));
        }
      } catch (e) { /* 无原生桥或序列化失败时静默 */ }
    }, 200);
  }

  window.XJWD = {
    build: buildPayload,
    push: push,
    collectCountdown: collectCountdown,
    febRange: febRange,
    mergeSource: mergeSource,
    readJSON: readJSON
  };
  window.XJWidget = { push: push };
})();
