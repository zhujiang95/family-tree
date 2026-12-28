// ===== 小家庭 · 主页渲染 =====
// 依赖：js/lib/lunar.js（Solar/Lunar 类）、host.js（XJ）、weather.js（XJWeather）
(function () {
  const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

  function $(id) { return document.getElementById(id); }

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => t.classList.add('hidden'), 1800);
  }

  // ---------- 日期与农历 ----------
  function renderDate() {
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth() + 1, d = now.getDate();
    $('date-big').textContent = m + '月' + d + '日';
    $('date-week').textContent = WEEK[now.getDay()];
    $('lunar-txt').textContent = lunarLine(y, m, d);
  }

  // 丙午年(马) 冬月初三 · 大雪（无节气则用农历节日/公历节日，再无则省略）
  function lunarLine(y, m, d) {
    if (typeof Solar === 'undefined') return '';
    try {
      const solar = Solar.fromYmd(y, m, d);
      const lunar = solar.getLunar();
      const gz = lunar.getYearInGanZhi();
      const sx = lunar.getYearShengXiao();
      const mCn = lunar.getMonthInChinese();
      const monthTxt = (lunar.getMonth() < 0 ? '闰' : '') + (mCn.endsWith('月') ? mCn : mCn + '月');
      const dayTxt = lunar.getDayInChinese();
      const fest = lunar.getFestivals().concat(solar.getFestivals());
      const jieqi = lunar.getJieQi();
      const tail = jieqi || (fest && fest[0]) || '';
      return gz + '年(' + sx + ') ' + monthTxt + dayTxt + (tail ? ' · ' + tail : '');
    } catch (e) {
      return '';
    }
  }

  // ---------- 黄历宜忌 ----------
  function renderAlmanac() {
    const now = new Date();
    const body = $('almanac-body');
    if (typeof Solar === 'undefined') {
      body.innerHTML = '<div class="almanac-col"><div class="col-list">黄历库未加载</div></div>';
      return;
    }
    try {
      const lunar = Solar.fromYmd(now.getFullYear(), now.getMonth() + 1, now.getDate()).getLunar();
      const yi = lunar.getDayYi() || [];
      const ji = lunar.getDayJi() || [];
      body.innerHTML =
        '<div class="almanac-col yi"><div class="col-tag">宜</div>' +
        '<div class="col-list">' + termSpans(yi, 'yi') + '</div></div>' +
        '<div class="almanac-col ji"><div class="col-tag">忌</div>' +
        '<div class="col-list">' + termSpans(ji, 'ji') + '</div></div>';
    } catch (e) {
      body.innerHTML = '<div class="almanac-col"><div class="col-list">黄历数据不可用</div></div>';
    }
  }

  // 词条渲染成可点击 span（data-term 存词、data-kind 存宜/忌），空列表仍显示 '—' 纯文本
  function termSpans(arr, kind) {
    if (!arr || !arr.length) return '—';
    return arr.map(t =>
      '<span class="ym" data-term="' + esc(t) + '" data-kind="' + kind + '">' + esc(t) + '</span>'
    ).join(' ');
  }

  // ---------- 黄历词条解释弹层（事件委托 + 自绘弹层，写法同设置弹层） ----------
  function bindAlmanacTerms() {
    $('almanac-body').addEventListener('click', e => {
      const el = e.target.closest('.ym');
      if (!el) return;
      openAlmSheet(el.dataset.term, el.dataset.kind);
    });
  }

  function openAlmSheet(term, kind) {
    $('alm-term').textContent = term;
    const k = $('alm-kind');
    k.textContent = kind === 'ji' ? '忌' : '宜';
    k.classList.toggle('ji', kind === 'ji');
    k.classList.toggle('yi', kind !== 'ji');
    const dict = window.XJAlmanacDict || {};
    $('alm-exp').textContent = dict[term] || '传统黄历术语，本辞典暂未收录解释。';
    $('alm-mask').classList.remove('hidden');
    $('alm-sheet').classList.remove('hidden');
  }

  function closeAlmSheet() {
    $('alm-mask').classList.add('hidden');
    $('alm-sheet').classList.add('hidden');
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  // ---------- 天气（并入顶部日期区第二行，与农历同排；失败静默隐藏） ----------
  function renderWeather() {
    XJWeather.fetch(data => {
      const chip = $('date-wx');
      if (!chip) return;
      if (!data || !data.ok) {
        lastWx = null;
        chip.classList.add('hidden');
        return; // 保留上次成功的 xj_last_wx 缓存，小组件继续展示旧天气
      }
      lastWx = { icon: data.icon || '', text: data.text || '', temp: data.temp || '', city: data.city || '' };
      try { localStorage.setItem('xj_last_wx', JSON.stringify(lastWx)); } catch (e) { /* 忽略 */ }
      chip.classList.remove('hidden');
      chip.innerHTML =
        '<span class="wx-icon">' + (data.icon || '') + '</span>' +
        '<span>' + esc(data.text || '') + '</span>' +
        '<span class="wx-temp">' + esc(data.temp || '') + '</span>' +
        (data.city ? '<span class="wx-city"> · ' + esc(data.city) + '</span>' : '');
      XJWidget.push(); // 天气到位后立刻推送一次小组件数据
    });
  }

  // ---------- 底部模块宫格（长按图标进入编辑态，拖动换位；顺序存本地） ----------
  const DOCK_ORDER_KEY = 'xj_dock_order';

  function loadDockOrder() {
    try {
      const arr = JSON.parse(localStorage.getItem(DOCK_ORDER_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter(x => typeof x === 'string') : [];
    } catch (e) { return []; }
  }

  // 已存顺序优先；新增模块（存档里没有的）按注册顺序补在末尾
  function orderedModules() {
    const ord = loadDockOrder();
    const byId = new Map(XJ.modules.map(m => [m.id, m]));
    const out = [];
    ord.forEach(id => { const m = byId.get(id); if (m) { out.push(m); byId.delete(id); } });
    XJ.modules.forEach(m => { if (byId.has(m.id)) out.push(m); });
    return out;
  }

  function saveDockOrder() {
    const ids = Array.prototype.map.call(
      $('dock').querySelectorAll('.dock-item'), el => el.dataset.id);
    try { localStorage.setItem(DOCK_ORDER_KEY, JSON.stringify(ids)); } catch (e) { /* 忽略 */ }
  }

  // 应用坞不折叠：两行平铺全部模块、横向滑动查看（无需展开/收起）
  function renderDock() {
    const dock = $('dock');
    const list = orderedModules();
    dock.innerHTML = '';
    list.forEach(mod => {
      const btn = document.createElement('button');
      btn.className = 'dock-item';
      btn.dataset.id = mod.id;
      btn.innerHTML =
        '<span class="dock-ic">' +
        '<img src="' + mod.icon + '?v=' + XJ.VERSION + '" alt="" draggable="false">' +
        '<span class="dock-badge" id="badge-' + mod.id + '" style="display:none"></span>' +
        '</span>' +
        '<span class="dock-name">' + esc(mod.name) + '</span>';
      dock.appendChild(btn);
    });
    refreshBadges();
    bindDockEdit(dock);
  }

  // 长按 450ms 抖动进入编辑态；编辑态内按住拖动换位，「完成」保存退出
  function bindDockEdit(dock) {
    if (dock._editBound) return;
    dock._editBound = true;
    const bar = $('dock-bar');
    let timer = null, drag = null, suppressClick = false;
    const inEdit = () => dock.classList.contains('editing');

    function enterEdit() {
      dock.classList.add('editing');
      bar.classList.remove('hidden');
      if (navigator.vibrate) { try { navigator.vibrate(30); } catch (e) { /* 忽略 */ } }
    }
    function exitEdit() {
      if (!inEdit()) return;
      dock.classList.remove('editing');
      bar.classList.add('hidden');
      saveDockOrder();
    }
    $('btn-dock-done').addEventListener('click', exitEdit);
    dock.addEventListener('contextmenu', e => e.preventDefault()); // 长按别弹系统菜单

    dock.addEventListener('pointerdown', e => {
      const item = e.target.closest('.dock-item');
      if (!item) return;
      if (inEdit()) {
        const r = item.getBoundingClientRect();
        drag = { el: item, ox: r.left, oy: r.top, moved: false };
        try { item.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      } else {
        timer = setTimeout(() => { timer = null; suppressClick = true; enterEdit(); }, 450);
      }
    });

    dock.addEventListener('pointermove', e => {
      if (!inEdit()) { if (timer) { clearTimeout(timer); timer = null; } return; } // 滑动＝想滚动，取消长按
      if (!drag) return;
      if (!drag.moved && Math.abs(e.clientX - drag.ox) < 4 && Math.abs(e.clientY - drag.oy) < 4) return;
      if (!drag.moved) { drag.moved = true; drag.el.style.animation = 'none'; } // 停抖动，让位给拖拽 transform
      drag.el.style.transform =
        'translate(' + (e.clientX - drag.ox) + 'px,' + (e.clientY - drag.oy) + 'px) scale(1.06)';
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const tgt = hit && hit.closest ? hit.closest('.dock-item') : null;
      if (tgt && tgt !== drag.el) {
        const r1 = drag.el.getBoundingClientRect();
        const r2 = tgt.getBoundingClientRect();
        const before = e.clientX < r2.left + r2.width / 2;
        dock.insertBefore(drag.el, before ? tgt : tgt.nextSibling);
        const r3 = drag.el.getBoundingClientRect();
        drag.ox -= r1.left - r3.left; // 布局位置变化后平移原点，图标视觉不跳
        drag.oy -= r1.top - r3.top;
        drag.el.style.transform =
          'translate(' + (e.clientX - drag.ox) + 'px,' + (e.clientY - drag.oy) + 'px) scale(1.06)';
      }
    });

    function endPointer() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!drag) return;
      drag.el.style.transform = '';
      drag.el.style.animation = '';
      drag = null;
      saveDockOrder();
    }
    dock.addEventListener('pointerup', endPointer);
    dock.addEventListener('pointercancel', endPointer);

    dock.addEventListener('click', e => {
      const item = e.target.closest('.dock-item');
      if (!item) return;
      if (suppressClick) { suppressClick = false; return; } // 长按后的那次 click 不跳转
      if (inEdit()) return; // 编辑态点图标不跳转
      const mod = XJ.modules.find(m => m.id === item.dataset.id);
      if (mod) location.href = mod.url;
    });
  }

  // ---------- 模块角标（读同 origin localStorage，零网络） ----------
  function readJSON(key, fb) {
    try {
      const r = localStorage.getItem(key);
      return r ? JSON.parse(r) : fb;
    } catch (e) { return fb; }
  }
  function parseD(s) {
    const p = s.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }
  function today0() {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }
  function addMonths(dt, m) {
    const day = dt.getDate();
    const out = new Date(dt);
    out.setMonth(out.getMonth() + m);
    if (out.getDate() < day) out.setDate(0);
    return out;
  }

  // 爱车保养：任一车辆存在「已过期或 7 天/500km 内」的周期项 → 计 1
  function carCareBadge() {
    const vehicles = readJSON('cc_vehicles_v1', []);
    const service = readJSON('cc_service_v1', []);
    if (!Array.isArray(vehicles) || !vehicles.length) return 0;
    const today = today0();
    let n = 0;
    vehicles.forEach(v => {
      if (!v || !v.cycles || typeof v.cycles !== 'object') return;
      const svc = Array.isArray(service) ? service.filter(r => r && r.vehicleId === v.id) : [];
      let hit = false;
      for (const name of Object.keys(v.cycles)) {
        const c = v.cycles[name] || {};
        const km = +c.km || 0, months = +c.months || 0;
        if (!km && !months) continue;
        let last = null;
        svc.forEach(r => {
          if (!r || !Array.isArray(r.items)) return;
          if (!r.items.some(it => it && it.name === name)) return;
          if (!last || r.date > last.date || (r.date === last.date && (r.odo || 0) >= (last.odo || 0))) last = r;
        });
        const baseDate = last ? last.date : (v.boughtDate || null);
        const baseOdo = last ? (last.odo || 0) : 0;
        const kmLeft = km ? Math.round(baseOdo + km - (v.odo || 0)) : null;
        const daysLeft = (months && baseDate) ? Math.round((addMonths(parseD(baseDate), months) - today) / 864e5) : null;
        if ((kmLeft !== null && kmLeft < 0) || (daysLeft !== null && daysLeft < 0) ||
            (kmLeft !== null && kmLeft <= 500) || (daysLeft !== null && daysLeft <= 7)) { hit = true; break; }
      }
      if (hit) n++;
    });
    return n;
  }

  // 到期管家角标已随模块退役移除；旧 ex_items_v1 的兼容读取保留在小组件聚合里
  // 家当管理：未删除 且 未处理 且 已过期或 7 天内到期 → 计 1（本地 + 镜像合并，同 id 本地优先）
  function belBadge() {
    const items = mergeSource('bl_items_v1', MIRROR_KEYS['bel.items']);
    if (!items.length) return 0;
    const today = today0();
    let n = 0;
    items.forEach(it => {
      if (!it || it.del || it.done || !it.end) return;
      const left = Math.round((parseD(it.end) - today) / 864e5);
      if (left <= 7) n++;
    });
    return n;
  }

  // 备忘待办：全部清单中未完成条目数（模块本地 + 服务器镜像，同 id 本地优先）
  function memoLists() {
    return mergeSource('mt_lists_v1', MIRROR_KEYS['todo.lists']);
  }
  function memoBadge() {
    let n = 0;
    memoLists().forEach(l => {
      if (!l || !Array.isArray(l.items)) return;
      l.items.forEach(it => { if (it && !it.done) n++; });
    });
    return n;
  }

  function refreshBadges() {
    const map = { 'car-care': carCareBadge(), 'memo-todo': memoBadge(), 'belonging-mgr': belBadge() };
    Object.keys(map).forEach(id => {
      const el = $('badge-' + id);
      if (!el) return;
      if (map[id] > 0) { el.textContent = map[id] > 99 ? '99+' : map[id]; el.style.display = ''; }
      else el.style.display = 'none';
    });
  }

  // ---------- 倒计时（到期提醒/纪念日/节日/生日） ----------
  // 聚合逻辑统一在 js/widget-data.js（XJWD.collectCountdown，主页渲染与桌面小组件共用同一份，
  // 支持 30/90/…/0 天数档与「2月」档）。数据源：模块 localStorage + 主页只读镜像分区，
  // 按 id 去重、本地优先。节日用 lunar.js（与时光日历同源）。
  const MIRROR_KEYS = {
    'exp.items': 'xj_mirror_ex',
    'bel.items': 'xj_mirror_bel',
    'cal.anniversary': 'xj_mirror_anniv',
    'cal.birthday': 'xj_mirror_bd',
    'recipe.recipes': 'xj_mirror_fr',
    'recipe.week': 'xj_mirror_frw',
    'todo.lists': 'xj_mirror_mt'
  };

  // 注册只读镜像分区：服务器数据落到主页键，供倒计时零依赖展示
  Object.keys(MIRROR_KEYS).forEach(name => {
    const key = MIRROR_KEYS[name];
    XJSync.register(name, {
      read: () => ({ ver: '', ts: 0, data: readJSON(key, []) }),
      write: data => {
        try { localStorage.setItem(key, JSON.stringify(Array.isArray(data) ? data : [])); } catch (e) { /* 忽略 */ }
      },
      isDirty: () => false,
      setDirty: () => { /* 只读镜像，永不推送 */ },
      isEmpty: d => !Array.isArray(d) || d.length === 0
    });
  });

  // 合并镜像与模块本地数据（同 id 本地优先——模块页内改动最及时）
  function mergeSource(localKey, mirrorKey) {
    const map = new Map();
    (readJSON(mirrorKey, []) || []).forEach(x => { if (x && x.id) map.set(x.id, x); });
    (readJSON(localKey, []) || []).forEach(x => { if (x && x.id) map.set(x.id, x); });
    return Array.from(map.values());
  }

  // 家当管理分类 key → 倒计时副标题（与 belonging-mgr 系统内置分类一致）
  // （FEST_WHITELIST / nextAnniv / BEL_KEY_NAMES / collectCountdown 已随小组件聚合
  //   迁至 js/widget-data.js，主页只消费 XJWD.collectCountdown 的结果。）

  function daysText(days) {
    if (days < 0) return '过' + (-days) + '天';
    if (days === 0) return '今天';
    if (days === 1) return '明天';
    return days + '天';
  }

  function renderCountdown() {
    const body = $('countdown-body');
    if (!body) return;
    const items = XJWD.collectCountdown(); // 与桌面小组件同一份聚合（含「2月」档）
    if (!items.length) {
      body.innerHTML = '<div class="cd-empty">暂无临近的日子</div>';
      return;
    }
    body.innerHTML = items.map(it =>
      '<div class="cd-item' + (it.days < 0 ? ' over' : (it.days <= 3 ? ' soon' : '')) + '">' +
      '<span class="cd-ic">' + it.icon + '</span>' +
      '<span class="cd-name">' + esc(it.label) + (it.sub ? '<em>' + esc(it.sub) + '</em>' : '') + '</span>' +
      '<span class="cd-days">' + daysText(it.days) + '</span>' +
      '</div>').join('');
  }

  // ---------- 倒计时显示范围（卡片右上角 chips，与设置弹层共用 xj_cd_window） ----------
  // 取值与设置弹层 sel-cdwindow 完全一致：30/90/180/365/0（0=全部）+ 自定义天数 + feb（今年2月，含闰年）。
  let cdRangeSync = null; // 卡片范围 chips 选中态同步（设置弹层保存后也要刷新）

  function initCdRange() {
    const box = $('cd-range');
    if (!box) return;
    const sync = () => {
      const cur = String(XJ.getCdWindow());
      // 非档位预设的纯数字视为自定义天数，点亮「自定义」chip
      const customNum = /^\d+$/.test(cur) &&
        ['30', '60', '90', '180', '365', '0', 'feb'].indexOf(cur) < 0;
      box.querySelectorAll('button').forEach(b => {
        const on = (b.dataset.days === cur && b.dataset.days !== 'custom') ||
          (b.dataset.days === 'custom' && customNum);
        b.classList.toggle('on', !!on);
      });
    };
    cdRangeSync = sync;
    // 自定义天数：行内展开小输入框 + 确定，避免 WebView 不支持的 prompt()
    function openCustom() {
      if (box.querySelector('.cd-custom-row')) return;
      const row = document.createElement('div');
      row.className = 'cd-custom-row';
      row.innerHTML = '<input id="cd-custom-days" type="number" min="1" max="3650" placeholder="天数">' +
        '<button type="button" data-days="ok">确定</button>';
      box.appendChild(row);
      const inp = row.querySelector('input');
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') row.querySelector('[data-days="ok"]').click(); });
      row.addEventListener('click', e => {
        if (e.target.dataset.days !== 'ok') return;
        const n = parseInt(inp.value, 10);
        if (!n || n < 1 || n > 3650) { toast('请输入 1~3650 的天数'); return; }
        apply(String(n));
        row.remove();
      });
      inp.focus();
    }
    function apply(days) {
      XJ.setCdWindow(days);              // 写同一存储键，立即生效
      $('sel-cdwindow').value = days;    // 同步到设置弹层旧下拉
      sync();
      renderCountdown();                 // 触发现有重渲染
      XJWidget.push();
    }
    box.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || b.dataset.days === 'ok') return;
      if (b.dataset.days === 'custom') { openCustom(); return; }
      apply(b.dataset.days);
    });
    sync();
  }

  // ---------- 今日菜谱（读家庭菜谱模块本地数据 + 服务器镜像，只读展示；点击跳模块详情） ----------
  // ISO-8601 周号（与家庭菜谱 store.weekKeyFor 同算法）：周四所在年为周年，周一为一周起点
  function isoWeekKey(d) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    t.setDate(t.getDate() + 4 - (t.getDay() || 7));
    const y0 = new Date(t.getFullYear(), 0, 1);
    const wk = Math.ceil((((t - y0) / 864e5) + 1) / 7);
    return t.getFullYear() + '-W' + String(wk).padStart(2, '0');
  }

  // 本周排菜记录：周记录 id 恒为「固定」多周并存，不能走 mergeSource（按 id 去重），
  // 改按 weekKey 匹配，镜像与模块本地取 ts 最新的一条
  function todayWeekPlan() {
    const wKey = isoWeekKey(new Date());
    const dow = String(new Date().getDay() || 7); // 家庭菜谱 '1'=周一 … '7'=周日
    let rec = null;
    [MIRROR_KEYS['recipe.week'], 'fr_week_v1'].forEach(key => {
      readJSON(key, []).forEach(w => {
        if (w && w.weekKey === wKey && w.week && (!rec || (w.ts || 0) >= (rec.ts || 0))) rec = w;
      });
    });
    return { dow: dow, week: rec ? rec.week : null };
  }

  function renderRecipe() {
    const body = $('recipe-body');
    if (!body) return;
    const plan = todayWeekPlan();
    const rmap = new Map(); // 菜谱 id → 菜谱（本地优先，镜像兜底）
    (readJSON(MIRROR_KEYS['recipe.recipes'], []) || []).forEach(r => { if (r && r.id) rmap.set(r.id, r); });
    (readJSON('fr_recipes_v1', []) || []).forEach(r => { if (r && r.id) rmap.set(r.id, r); });
    if (!rmap.size) {
      body.innerHTML = '<div class="cd-empty">还没有录入菜谱，去「家庭菜谱」添加</div>';
      return;
    }
    const meals = [['breakfast', '🌅 早'], ['lunch', '☀️ 午'], ['dinner', '🌙 晚']];
    body.innerHTML = meals.map(m => {
      const rid = plan.week && plan.week[plan.dow] ? plan.week[plan.dow][m[0]] : '';
      const r = rid ? rmap.get(rid) : null;
      return '<div class="rc-row' + (r ? ' has' : '') + '"' + (r ? ' data-rid="' + esc(r.id) + '"' : '') + '>' +
        '<span class="rc-meal">' + m[1] + '</span>' +
        '<span class="rc-name">' + (r ? esc((r.emoji ? r.emoji + ' ' : '') + r.name) : '<em>未排</em>') + '</span>' +
        (r ? '<span class="rc-go">›</span>' : '') + '</div>';
    }).join('');
    if (!body._rcBound) {
      body._rcBound = true;
      body.addEventListener('click', e => {
        const row = e.target.closest('.rc-row.has');
        if (!row) return;
        location.href = 'modules/family-recipe/index.html?recipe=' + encodeURIComponent(row.dataset.rid);
      });
    }
  }

  // ---------- 卡片折叠（黄历/倒计时；点标题或右侧箭头切换，状态持久化） ----------
  const CARD_FOLD_KEY = 'xj_card_fold'; // {"almanac":false,"countdown":false}

  function loadCardFold() {
    try {
      const o = JSON.parse(localStorage.getItem(CARD_FOLD_KEY) || '{}');
      return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
  }

  function saveCardFold(state) {
    try { localStorage.setItem(CARD_FOLD_KEY, JSON.stringify(state)); } catch (e) { /* 忽略 */ }
  }

  // 初始化渲染时按存档应用折叠态（.folded 由 CSS 隐藏卡片主体、旋转箭头）
  function applyCardFold() {
    const st = loadCardFold();
    ['almanac', 'countdown', 'recipe'].forEach(k => {
      const sec = $(k + '-card');
      if (sec) sec.classList.toggle('folded', !!st[k]);
    });
  }

  function bindCardFold() {
    ['almanac', 'countdown', 'recipe'].forEach(k => {
      const sec = $(k + '-card');
      const title = sec && sec.querySelector('.card-title');
      if (!title || title._foldBound) return;
      title._foldBound = true;
      title.addEventListener('click', e => {
        if (e.target.closest('#cd-range')) return; // 卡内月份快捷 chips（含自定义输入行）不冒泡触发折叠
        const st = loadCardFold();
        st[k] = !st[k]; // 点整块标题（含右侧 .btn-fold，冒泡到此）都切换
        saveCardFold(st);
        sec.classList.toggle('folded', !!st[k]);
      });
    });
  }

  // ---------- 桌面小组件桥 ----------
  // payload 组装与推送统一在 js/widget-data.js（XJWD.build / XJWidget.push，200ms 防抖），
  // 主页与模块页共用同一份数据源与契约：{ dateBig, week, lunar, wx, pushTs, cds, quad,
  //   todos, today, dueToday, dueSoon, belDue, belQuick, roles, ver }。
  let lastWx = null;       // 最近一次天气结果（UI 展示用；同时写 xj_last_wx 缓存供小组件）

  // 角标 + 倒计时统一刷新（数据都在 localStorage，代价极低），末尾顺带推送小组件
  function refreshAll() { refreshBadges(); renderCountdown(); renderRecipe(); XJWidget.push(); }

  // ---------- 设置弹层 ----------
  function openSettings() {
    $('inp-server').value = XJ.getServer();
    fillCitySelect(XJ.getCity().name);
    $('sel-cdwindow').value = String(XJ.getCdWindow());
    if (cdRangeSync) cdRangeSync(); // 卡片 chips 选中态同步存量值
    $('sel-theme').value = XJ.getTheme();
    $('test-result').textContent = '';
    $('bk-status').textContent = '';
    resetImportBtn();
    $('mask').classList.remove('hidden');
    $('settings-sheet').classList.remove('hidden');
  }

  function closeSettings() {
    $('mask').classList.add('hidden');
    $('settings-sheet').classList.add('hidden');
  }

  function fillCitySelect(current) {
    const sel = $('sel-city');
    sel.innerHTML = '';
    XJ.CITIES.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = c.name;
      if (c.name === current) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function saveSettings() {
    XJ.setServer($('inp-server').value);
    const name = $('sel-city').value;
    const city = XJ.CITIES.find(c => c.name === name) || XJ.CITIES[0];
    XJ.setCity(city);
    XJ.setCdWindow($('sel-cdwindow').value);
    if (cdRangeSync) cdRangeSync(); // 设置保存后同步卡片 chips 选中态
    XJ.setTheme($('sel-theme').value); // 外观变化 → theme.js 监听 xjthemechange 即时切换
    closeSettings();
    toast('已保存');
    renderWeather(); // 城市可能变化，立即刷新天气
    renderCountdown(); // 显示范围可能变化，立即刷新倒计时
  }

  function testConnection() {
    // 先用输入框当前值测试（未保存也能测）
    const backup = XJ.getServer();
    XJ.setServer($('inp-server').value);
    $('test-result').textContent = '测试中…';
    XJSync.test().then(r => {
      $('test-result').textContent = r.ok ? '连接成功' : '失败：' + r.err;
      if (!r.ok) XJ.setServer(backup); // 测试失败还原旧值
    });
  }

  // ---------- 软件更新（NAS 端热更新，走 server.py /api/ota/*） ----------
  // 流程：检查更新（对比本地 www/version.txt 与 GitHub Release，API 不通自动走镜像固定地址）
  //   → 更新（后台下载：断点续传+重试 → 校验 → 原子换 www）→ 轮询进度 → 刷新页面
  // 失败提示：server 返回 code（错误码）/failStage（失败阶段）/http/bytes，界面拼装可排查信息，
  //   提供「更新（重试）/查看日志/取消更新」操作；详细日志在 NAS <DATA_ROOT>/ota_update.log。
  let otaInfo = null;
  let otaTimer = null;

  function otaStatus(msg) { $('ota-status').textContent = msg; }

  function fmtBytes(n) {
    n = +n || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + 'GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + 'MB';
    if (n >= 1024) return Math.round(n / 1024) + 'KB';
    return n + 'B';
  }

  // 服务端失败信息 → 可排查文案（错误码/阶段/HTTP/进度 + 日志指引）
  function otaFailText(j) {
    const bits = [];
    if (j && j.code) bits.push('错误码 ' + j.code);
    if (j && j.failStage) bits.push('阶段 ' + j.failStage);
    if (j && j.http) bits.push('HTTP ' + j.http);
    if (j && j.bytes && j.bytes.total) {
      const pct = Math.round((j.bytes.done || 0) * 100 / j.bytes.total);
      bits.push('进度 ' + pct + '%（' + fmtBytes(j.bytes.done) + '/' + fmtBytes(j.bytes.total) + '）');
    }
    let t = (j && (j.msg || j.err)) || '未知错误';
    if (bits.length) t += '［' + bits.join(' · ') + '］';
    return t + '。可点「更新」重试（下载支持断点续传）；详情见「查看日志」。';
  }

  function otaRunning(run) { $('btn-ota-cancel').hidden = !run; }

  function otaCheck() {
    otaStatus('检查中…');
    fetch(apiBase() + '/api/ota/check').then(r => r.json()).then(j => {
      if (!j || !j.ok) {
        otaInfo = null;
        $('btn-ota-apply').disabled = true;
        otaStatus('检查失败：' + ((j && (j.msg || j.err)) || '网络不通') +
          (j && j.code ? '［错误码 ' + j.code + '］' : '') +
          (j && j.stale ? '（已显示最近缓存）' : ''));
        return;
      }
      otaInfo = j;
      const cur = '当前 ' + j.local + '，最新 ' + j.remote + (j.mirror ? '（镜像模式）' : '');
      if (j.update) {
        $('btn-ota-apply').disabled = false;
        otaStatus('有新版本！' + cur +
          (j.force ? '【当前版本低于最低要求 ' + (j.minVer || '') + '，建议立即更新】' : '') +
          '\n' + (j.notes || '').slice(0, 200));
      } else {
        $('btn-ota-apply').disabled = true;
        otaStatus('已是最新。' + cur);
      }
    }).catch(e => otaStatus('检查失败：' + e.message));
  }

  function otaApply() {
    otaInfo = otaInfo || { update: true }; // 失败重试时 cache 里的 ok=false，但服务端仍可续传下载
    $('btn-ota-apply').disabled = true;
    otaStatus('开始更新…');
    fetch(apiBase() + '/api/ota/apply', { method: 'POST' })
      .then(r => r.json())
      .then(() => {
        clearInterval(otaTimer);
        otaRunning(true);
        otaTimer = setInterval(otaPoll, 1200); // 轮询下载/校验/换目录进度
      })
      .catch(e => { otaRunning(false); $('btn-ota-apply').disabled = false; otaStatus('更新失败：' + e.message); });
  }

  function otaCancel() {
    fetch(apiBase() + '/api/ota/cancel', { method: 'POST' })
      .then(() => otaStatus('正在取消…'))
      .catch(() => { /* 下轮轮询会看到 cancel 状态 */ });
  }

  function otaLogView() {
    fetch(apiBase() + '/api/ota/log').then(r => r.json()).then(j => {
      const lines = (j && j.lines) || [];
      otaStatus(lines.length ? '更新日志（最近 ' + lines.length + ' 行，完整文件：' + (j.path || '') + '）\n' +
        lines.slice(-10).join('\n') : '暂无更新日志（' + ((j && j.path) || '') + '）');
    }).catch(e => otaStatus('读取日志失败：' + e.message));
  }

  function otaPoll() {
    fetch(apiBase() + '/api/ota/state').then(r => r.json()).then(j => {
      const stage = j.stage || '';
      const pct = j.pct || 0;
      if (stage === 'done') {
        clearInterval(otaTimer);
        otaRunning(false);
        otaStatus('更新完成（' + (j.version || '') + '），正在刷新…');
        setTimeout(() => location.reload(true), 1200); // 换包完成，整页强刷拿新资源
      } else if (stage === 'fail') {
        clearInterval(otaTimer);
        otaRunning(false);
        otaStatus('更新失败：' + otaFailText(j));
        $('btn-ota-apply').disabled = false; // 「更新」即重试，服务端断点续传
      } else if (stage === 'cancel') {
        clearInterval(otaTimer);
        otaRunning(false);
        otaStatus('已取消更新。' + (j.msg || ''));
        $('btn-ota-apply').disabled = false;
      } else if (stage) {
        const name = { download: '下载中', verify: '校验中', extract: '解压中', swap: '替换文件', server: '更新服务端', starting: '准备中' }[stage] || stage;
        let extra = '';
        if (j.bytes && j.bytes.total) extra = ' ' + fmtBytes(j.bytes.done) + '/' + fmtBytes(j.bytes.total) +
          (j.resume ? '·续传' : '') + (j.attempt > 1 ? '·第' + j.attempt + '次' : '');
        otaStatus(name + (pct ? ' ' + pct + '%' : '') + extra + '…');
      }
    }).catch(() => { /* 瞬时网络抖动忽略，下轮再查 */ });
  }

  function bindOta() {
    const bc = $('btn-ota-check');
    const ba = $('btn-ota-apply');
    if (!bc || !ba) return;
    bc.addEventListener('click', otaCheck);
    ba.addEventListener('click', otaApply);
    $('btn-ota-cancel').addEventListener('click', otaCancel);
    $('btn-ota-log').addEventListener('click', otaLogView);
    const bd = $('btn-apk-dl');
    if (bd) bd.addEventListener('click', function () { apkEnsure(apkDownload); });
  }

  // ---------- 手机 APK 手动下载（读 www/version.json 包信息，<a download> 触发浏览器下载） ----------
  // 手机浏览器打开 NAS 页面 → 设置 → 下载 APK：不依赖 OTA 通道，GitHub 不通也能装安装包。
  let apkPkg = null;

  function apkStatus(msg) { const el = $('apk-status'); if (el) el.textContent = msg; }

  function apkEnsure(done) {
    if (apkPkg) { done(); return; }
    apkStatus('获取安装包信息…');
    fetch(apiBase() + '/version.json').then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      if (!j || !j.apkUrl) throw new Error('包信息缺失');
      apkPkg = j;
      apkStatus('内嵌 APK v' + (j.versionName || '?') + '。手机浏览器打开本页后点「下载 APK」，完成后在通知栏点开安装（需允许未知来源）');
      done();
    }).catch(function (e) {
      apkStatus('本机未内嵌 APK 安装包（' + e.message + '）。请先把 NAS 端更新到含 OTA 包的版本');
    });
  }

  function apkDownload() {
    if (!apkPkg || !apkPkg.apkUrl) return;
    const url = apiBase() + '/' + String(apkPkg.apkUrl).replace(/^\/+/, '');
    const a = document.createElement('a');
    a.href = url;
    a.download = String(apkPkg.apkUrl).split('/').pop() || '';
    document.body.appendChild(a);
    a.click();
    a.remove();
    apkStatus('已开始下载：' + url);
  }

  // ---------- 数据备份（设置弹层内，走 NAS 数据中心 API） ----------
  let pendingImport = null; // 已解析待确认的备份数据

  function apiBase() {
    // 留空 = 同源本机模式：页面由 server.py（局域网直连 / fnOS 反代 / FN Connect 域名）托管时，
    // 请求走当前访问域名，外网远程域名场景也能用（避免 HTTPS→HTTP 混合内容拦截）
    return (XJ.getServer() || '').replace(/\/+$/, '');
  }

  function exportBackup() {
    const base = apiBase();
    $('bk-status').textContent = '正在导出…';
    fetch(base + '/api/data').then(r => r.json()).then(j => {
      const n = Object.keys((j && j.sections) || {}).length;
      if (!n) throw new Error('服务器没有数据');
      const blob = new Blob([JSON.stringify(j, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'mini-family-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      $('bk-status').textContent = '已导出 ' + n + ' 个分区到下载文件';
    }).catch(e => { $('bk-status').textContent = '导出失败：' + e.message; });
  }

  function pickBackupFile() {
    if (pendingImport) { confirmImport(); return; } // 按钮第二击：执行导入
    $('inp-backup').value = '';
    $('inp-backup').click();
  }

  function onBackupFile(e) {
    const f = e.target.files[0];
    if (!f) return;
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const j = JSON.parse(fr.result);
        const keys = Object.keys(j.sections || {});
        if (!keys.length) throw new Error('文件里没有 sections 数据');
        pendingImport = j;
        $('bk-status').textContent = '已读取 ' + keys.length + ' 个分区（' + keys.join('、') + '），点「确认导入」写入 NAS';
        const btn = $('btn-import');
        btn.textContent = '确认导入';
        btn.classList.add('primary');
      } catch (err) {
        pendingImport = null;
        $('bk-status').textContent = '解析失败：' + err.message;
      }
    };
    fr.readAsText(f);
  }

  function confirmImport() {
    const base = apiBase(); // 留空 = 同源本机模式（fetch 相对路径）
    $('bk-status').textContent = '导入中…';
    fetch(base + '/api/data', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' }, // text/plain 免 CORS 预检
      body: JSON.stringify(pendingImport)
    }).then(r => r.json()).then(j => {
      if (j && j.ok) {
        $('bk-status').textContent = '导入成功，各端将在 15 秒内自动同步';
        toast('导入成功');
      } else {
        $('bk-status').textContent = '导入失败：' + ((j && j.err) || '未知错误');
      }
    }).catch(e => { $('bk-status').textContent = '导入失败：' + e.message; })
      .finally(resetImportBtn);
  }

  function resetImportBtn() {
    pendingImport = null;
    const btn = $('btn-import');
    btn.textContent = '导入备份';
    btn.classList.remove('primary');
  }

  // ---------- 自绘 overlay 滚动条（微信风格：4px 细条悬浮零占位，滚动显示、停 0.8s 淡出） ----------
  function initSbar(el) {
    if (!el || el._sbar) return;
    const bar = document.createElement('span');
    bar.className = 'xj-sbar';
    el.appendChild(bar);
    el._sbar = bar;
    let hideT = null;
    function paint() {
      const sc = el.scrollHeight, cl = el.clientHeight;
      if (sc <= cl + 1) { bar.classList.remove('show'); return; }
      const h = Math.max(28, Math.round(cl * cl / sc)); // 条高≈视口占比，最小 28px
      const y = el.scrollTop * (cl - h) / (sc - cl);
      bar.style.height = h + 'px';
      bar.style.top = (el.scrollTop + y) + 'px'; // absolute 随内容滚动，补 scrollTop 钉在视口位置
      bar.classList.add('show');
      clearTimeout(hideT);
      hideT = setTimeout(() => bar.classList.remove('show'), 800);
    }
    el.addEventListener('scroll', paint, { passive: true });
    window.addEventListener('resize', paint);
    if (typeof ResizeObserver === 'function') new ResizeObserver(paint).observe(el);
    paint();
  }

  // ---------- 初始化 ----------
  function init() {
    document.querySelectorAll('.ver-num').forEach(el => { el.textContent = XJ.VERSION; });
    renderDate();
    renderAlmanac();
    renderWeather();
    renderDock();
    initSbar($('cards')); // 自绘滚动条：主内容区 + 应用坞（原生条零占位隐藏）
    initSbar($('dock'));
    renderCountdown();
    applyCardFold();  // 按存档应用黄历/倒计时卡片折叠态
    bindCardFold();   // 点击标题/箭头切换折叠
    bindAlmanacTerms(); // 黄历词条点击弹解释
    initCdRange();      // 倒计时卡片范围下拉（与设置弹层同键同步）
    $('alm-mask').addEventListener('click', closeAlmSheet);
    $('alm-close').addEventListener('click', closeAlmSheet);
    XJSync.onChange = refreshAll;  // 镜像分区拉到远端更新 → 刷新角标/倒计时
    XJSync.init();                 // 主页也轮询：未打开过模块的设备同样有数据
    $('btn-settings').addEventListener('click', openSettings);
    $('btn-cancel').addEventListener('click', closeSettings);
    $('btn-save').addEventListener('click', saveSettings);
    $('btn-test').addEventListener('click', testConnection);
    $('btn-export').addEventListener('click', exportBackup);
    $('btn-import').addEventListener('click', pickBackupFile);
    $('inp-backup').addEventListener('change', onBackupFile);
    bindOta(); // NAS 端热更新按钮（检查/应用/进度轮询）
    $('mask').addEventListener('click', closeSettings);
    setInterval(renderDate, 60000); // 跨天时刷新日期/农历/黄历
    // 从模块页返回/切回前台时刷新角标与倒计时；其他标签页写入 localStorage 时也刷新
    window.addEventListener('storage', refreshAll);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAll(); });
    window.addEventListener('focus', refreshAll);
    setInterval(refreshAll, 60000); // 跨天兜底
  }

  document.addEventListener('DOMContentLoaded', init);
})();
