/* mini-family 族谱 - 应用入口与交互
 * 视图：树谱(拖拽/缩放/筛选) · 册谱 · 发现 · 我的
 * 弹层：成员详情 / 快速编辑(v1.5.0) / 编辑表单 / 搜索 / 确认框 / Toast
 * 备份导出：AndroidBridge.saveBackup(json, fileName)
 */
(function () {
  'use strict';

  var S = MF.store;
  var VERSION = '1.6.3';
  var ALBUM_MAX = 10;               // 生活相册上限（与 store.js 保持一致）
  var DEATH_UNKNOWN = '0000-00-00'; // 已故但日期不详的占位值
  var PHOTO_MAX_MB = 20;            // 单张照片体积上限（超出给明确提示）
  var PHOTO_MAX_BYTES = PHOTO_MAX_MB * 1024 * 1024;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // 头像内容：有照片用图片，否则用姓名首字
  function avInner(p) {
    if (p.photo) return '<img class="ph-img" src="' + p.photo + '" alt="">';
    return esc(p.name.charAt(0) || '家');
  }
  function fmtDate(d) {
    if (!d) return '—';
    var parts = d.split('-');
    if (parts[0] === '0000') return '日期不详';
    if (parts.length !== 3) return d;
    return parts[0] + '年' + parseInt(parts[1], 10) + '月' + parseInt(parts[2], 10) + '日';
  }
  function ageOf(p) {
    if (!p.birth) return '';
    var end = p.death ? new Date(p.death) : new Date();
    var b = new Date(p.birth);
    var a = end.getFullYear() - b.getFullYear();
    if (end.getMonth() < b.getMonth() || (end.getMonth() === b.getMonth() && end.getDate() < b.getDate())) a--;
    return a >= 0 && a < 130 ? a + '岁' : '';
  }
  // 排行昵称：order 数值 → 老大/老二/…/老三十（数据层仍存数值，仅展示与选择用）；
  // 第一名固定「老大」不叫「老一」（2027-01-01 需求一），其余数字规则不变
  function orderCN(n) {
    n = Math.min(30, Math.max(1, parseInt(n, 10) || 1));
    if (n === 1) return '老大';
    var D = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    var t;
    if (n < 10) t = D[n];
    else if (n === 10) t = '十';
    else if (n < 20) t = '十' + D[n - 10];
    else t = D[Math.floor(n / 10)] + '十' + (n % 10 ? D[n % 10] : '');
    return '老' + t;
  }
  function orderOptions(sel) {
    var cur = Math.min(30, Math.max(1, parseInt(sel, 10) || 1));
    var h = '';
    for (var i = 1; i <= 30; i++) {
      h += '<option value="' + i + '"' + (i === cur ? ' selected' : '') + '>' + orderCN(i) + '</option>';
    }
    return h;
  }
  var GEN_CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  function genCN(g) { return g <= 10 ? GEN_CN[g] : String(g); }
  function genderCN(p) { return p.gender === 'female' ? '女' : '男'; }

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1800);
  }

  var confirmCb = null;
  function showConfirm(title, msg, okText, cb) {
    $('modalTitle').textContent = title;
    $('modalMsg').textContent = msg;
    $('modalOk').textContent = okText || '确定';
    confirmCb = cb;
    $('modalMask').classList.add('show');
  }
  $('modalOk').addEventListener('click', function () {
    $('modalMask').classList.remove('show');
    if (confirmCb) { var cb = confirmCb; confirmCb = null; cb(); }
  });
  $('modalCancel').addEventListener('click', function () {
    $('modalMask').classList.remove('show');
    confirmCb = null;
  });

  /* ================= 视图切换 ================= */

  var currentView = 'tree';
  function switchView(name) {
    currentView = name;
    document.body.dataset.view = name;
    var btns = document.querySelectorAll('#tabbar button');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('on', btns[i].dataset.view === name);
    }
    var views = document.querySelectorAll('.view');
    for (var j = 0; j < views.length; j++) {
      views[j].classList.toggle('active', views[j].id === 'view-' + name);
    }
    renderCurrent();
  }
  function renderCurrent() {
    if (currentView === 'tree') renderTree();
    else if (currentView === 'book') renderBook();
    else if (currentView === 'discover') renderDiscover();
    else if (currentView === 'me') renderMe();
  }

  document.querySelectorAll('#tabbar button').forEach(function (b) {
    b.addEventListener('click', function () { switchView(b.dataset.view); });
  });

  /* ================= 树谱视图 ================= */

  var treeState = {
    filter: 'all',        // all | paternal | maternal | near
    branchRoot: '',       // 仅看此分支
    selId: '',
    T: { x: 0, y: 0, s: 1 },
    layout: null
  };

  var vp = $('treeViewport');
  var canvas = $('treeCanvas');
  var nodesBox = $('treeNodes');
  var linksSvg = $('treeLinks');

  function visibleSet() {
    var all = S.all();
    if (!all.length) return {};
    var centerId = S.CENTER();
    var set = {};
    if (treeState.branchRoot && S.get(treeState.branchRoot)) {
      var sub = S.descendantsOf(treeState.branchRoot);
      Object.keys(sub).forEach(function (id) { if (S.get(id)) set[id] = S.get(id); });
      return set;
    }
    if (treeState.filter === 'paternal' || treeState.filter === 'maternal') {
      var c = S.get(centerId);
      var startId = '';
      if (c) startId = treeState.filter === 'paternal' ? c.fatherId : c.motherId;
      if (startId && S.get(startId)) {
        var anc = S.ancestorsOf(startId);
        var acc = {};
        Object.keys(anc).forEach(function (id) {
          if (!S.get(id)) return;
          var desc = S.descendantsOf(id);
          Object.keys(desc).forEach(function (d) { acc[d] = true; });
        });
        Object.keys(acc).forEach(function (id) { if (S.get(id)) set[id] = S.get(id); });
        // 跨家婚配联动：把集内成员的配偶并入（显式 spouses + 共同子女推断的另一亲），
        // 使母系树能看到女婿/儿媳及联姻支线（如段家树中的朱思成、周娜娜）
        var extra = {};
        S.all().forEach(function (c) {
          if (c.fatherId && acc[c.fatherId] && c.motherId && S.get(c.motherId)) extra[c.motherId] = true;
          if (c.motherId && acc[c.motherId] && c.fatherId && S.get(c.fatherId)) extra[c.fatherId] = true;
        });
        Object.keys(acc).forEach(function (id) {
          var p = S.get(id);
          (p && p.spouses || []).forEach(function (s) {
            if (s && s.id && S.get(s.id)) extra[s.id] = true;
          });
        });
        Object.keys(extra).forEach(function (id) { if (!set[id]) set[id] = S.get(id); });
        if (!Object.keys(set).length) return allSet();
        return set;
      }
      toast('暂无' + (treeState.filter === 'paternal' ? '父系' : '母系') + '数据，已展示全部');
      treeState.filter = 'all';
      syncFilterTabs();
      return allSet();
    }
    return allSet();
  }
  function allSet() {
    var set = {};
    S.all().forEach(function (p) { set[p.id] = p; });
    return set;
  }

  function renderTree() {
    renderHeader();
    var oldNear = $('nearWrap');
    if (oldNear) oldNear.remove();
    var set = visibleSet();
    var ids = Object.keys(set);
    $('treeEmpty').hidden = ids.length > 0 || treeState.filter === 'near';
    $('statPill').style.display = ids.length ? '' : 'none';
    $('demoChip').hidden = !S.isDemo();
    $('branchChip').hidden = !treeState.branchRoot;

    if (treeState.filter === 'near') {
      renderNear(set);
      return;
    }
    $('genRail').style.display = '';
    $('genRail').innerHTML = '';

    nodesBox.innerHTML = '';
    linksSvg.innerHTML = '';

    var L = MF.treeLayout(set);
    treeState.layout = L;
    if (!ids.length) { $('statPill').textContent = ''; return; }

    linksSvg.setAttribute('width', L.width);
    linksSvg.setAttribute('height', L.height);
    var paths = L.links.map(function (lk) {
      var stroke = lk.type === 'marry-x' ? '#c98ba6' : (lk.type === 'marry' ? '#c8bfa9' : '#b7c9bd');
      var w = lk.type === 'marry' || lk.type === 'marry-x' ? 1.4 : 1.6;
      var dash = lk.type === 'marry' ? ' stroke-dasharray="4 3"' : (lk.type === 'marry-x' ? ' stroke-dasharray="2 4"' : '');
      return '<path d="' + lk.d + '" fill="none" stroke="' + stroke + '" stroke-width="' + w + '"' + dash + '/>';
    });
    linksSvg.innerHTML = paths.join('');

    var centerId = S.CENTER();
    var html = L.nodes.map(function (n) {
      var p = S.get(n.id);
      if (!p) return '';
      var cls = 'tnode ' + p.gender + (p.death ? ' dead' : '') +
        (n.id === centerId ? ' self' : '') + (n.id === treeState.selId ? ' sel' : '');
      var deadTag = p.death ? '<i class="t-dead-tag">故</i>' : '';
      var tip = p.genWord ? p.name + '（' + p.genWord + '字辈）' : p.name;
      return '<div class="' + cls + '" data-id="' + n.id + '" style="left:' + n.x + 'px;top:' + n.y + 'px" title="' + esc(tip) + '">' +
        '<span class="t-avatar">' + avInner(p) + '</span>' +
        '<span class="t-name">' + esc(p.name) + '</span>' +
        deadTag + '</div>';
    });
    nodesBox.innerHTML = html.join('');

    // 世代左栏
    var rail = $('genRail');
    rail.innerHTML = L.rows.map(function (r) {
      return '<div class="rail-item" data-gen="' + r.gen + '"><b>第' + genCN(r.gen) + '世</b><span>男' + r.male + '·女' + r.female + '</span></div>';
    }).join('');

    var st = S.stats();
    $('statPill').innerHTML = '共 <b>' + st.total + '</b> 人 · 男 <b>' + st.male + '</b> · 女 <b>' + st.female + '</b> · ' + st.gens + ' 世';

    fitView();
  }

  function renderHeader() {
    $('familySub').textContent = S.familyName() || '未命名家族';
  }

  /* ---------- 平移 / 缩放 ---------- */

  function applyT(animate) {
    canvas.classList.toggle('anim', !!animate);
    var t = treeState.T;
    canvas.style.transform = 'translate(' + t.x + 'px,' + t.y + 'px) scale(' + t.s + ')';
    syncRail();
  }
  function syncRail() {
    var rail = $('genRail');
    var items = rail.querySelectorAll('.rail-item');
    if (!items.length) return;
    var ROW = MF.treeConst.ROW;
    var t = treeState.T;
    for (var i = 0; i < items.length; i++) {
      var g = parseInt(items[i].dataset.gen, 10);
      var y = t.y + ((g - 1) * ROW + ROW / 2 - 18) * t.s;
      items[i].style.transform = 'translateY(' + y + 'px)';
    }
  }
  function clampScale(s) {
    s = +s;
    if (!isFinite(s)) return 1; // 异常数据产生 NaN 时兜底，避免缩放被冻结
    return Math.max(0.3, Math.min(2.5, s));
  }
  function zoomAt(px, py, ns) {
    var t = treeState.T;
    ns = clampScale(ns);
    t.x = px - (px - t.x) * ns / t.s;
    t.y = py - (py - t.y) * ns / t.s;
    t.s = ns;
    applyT(false);
  }
  function fitView(animate) {
    var L = treeState.layout;
    if (!L || !L.nodes.length) return;
    var vw = vp.clientWidth, vh = vp.clientHeight;
    var pad = 56;
    var s = clampScale(Math.min((vw - pad * 2) / L.width, (vh - pad * 2) / L.height, 1.15));
    treeState.T.s = s;
    treeState.T.x = (vw - L.width * s) / 2;
    treeState.T.y = Math.max(16, (vh - L.height * s) / 2 - 10);
    applyT(animate !== false);
  }
  function scrollToPerson(id, zoomTo) {
    var L = treeState.layout;
    if (!L) return;
    var node = null;
    for (var i = 0; i < L.nodes.length; i++) if (L.nodes[i].id === id) { node = L.nodes[i]; break; }
    if (!node) return;
    var vw = vp.clientWidth, vh = vp.clientHeight;
    if (zoomTo && treeState.T.s < 0.7) {
      var cx = vw / 2, cy = vh / 2;
      var ns = 0.9;
      treeState.T.x = cx - (cx - treeState.T.x) * ns / treeState.T.s;
      treeState.T.y = cy - (cy - treeState.T.y) * ns / treeState.T.s;
      treeState.T.s = ns;
    }
    var t = treeState.T;
    t.x += vw / 2 - (node.x + node.w / 2) * t.s;
    t.y += vh / 2 - (node.y + node.h / 2) * t.s;
    applyT(true);
  }

  $('zoomIn').addEventListener('click', function () { zoomAt(vp.clientWidth / 2, vp.clientHeight / 2, treeState.T.s * 1.25); });
  $('zoomOut').addEventListener('click', function () { zoomAt(vp.clientWidth / 2, vp.clientHeight / 2, treeState.T.s / 1.25); });
  $('zoomFit').addEventListener('click', function () { fitView(true); });

  vp.addEventListener('wheel', function (e) {
    e.preventDefault();
    var r = vp.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, treeState.T.s * (e.deltaY < 0 ? 1.12 : 0.9));
  }, { passive: false });

  // 指针事件：单指拖动 / 双指捏合 / 点击节点
  var pointers = {};
  var pinch = null;
  var downInfo = null;
  var downNode = null;
  var moved = 0;
  var tapCandidate = null; // pointerup 登记的轻点候选 {id,t}，由随后的 click 消费（防开层穿透）
  var lastOpen = { id: '', t: 0 }; // openMember 去抖：同成员 400ms 内重复调用直接忽略

  vp.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest && e.target.closest('.zoom-ctrl, .fab-col')) return; // 按钮区域不参与画布手势
    vp.setPointerCapture(e.pointerId);
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ks = Object.keys(pointers);
    if (ks.length === 1) {
      downInfo = { x: e.clientX, y: e.clientY };
      downNode = e.target.closest ? e.target.closest('.tnode') : null; // capture 后 pointerup 目标会变，先记录
      moved = 0;
      canvas.classList.remove('anim');
    } else if (ks.length === 2) {
      var a = pointers[ks[0]], b = pointers[ks[1]];
      pinch = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        s: treeState.T.s,
        x: treeState.T.x, y: treeState.T.y
      };
    }
    vp.classList.add('dragging');
  });

  vp.addEventListener('pointermove', function (e) {
    if (!pointers[e.pointerId]) return;
    var prev = pointers[e.pointerId];
    var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    moved += Math.abs(dx) + Math.abs(dy);
    var ks = Object.keys(pointers);
    if (ks.length === 1 && !pinch) {
      treeState.T.x += dx;
      treeState.T.y += dy;
      applyT(false);
    } else if (ks.length === 2 && pinch) {
      var a = pointers[ks[0]], b = pointers[ks[1]];
      var dist = Math.hypot(a.x - b.x, a.y - b.y);
      var ns = clampScale(pinch.s * dist / (pinch.dist || 1));
      var midX = (a.x + b.x) / 2 - vp.getBoundingClientRect().left;
      var midY = (a.y + b.y) / 2 - vp.getBoundingClientRect().top;
      treeState.T.x = midX - (midX - pinch.x) * ns / pinch.s;
      treeState.T.y = midY - (midY - pinch.y) * ns / pinch.s;
      treeState.T.s = ns;
      applyT(false);
    }
  });

  function pointerDone(e) {
    var wasTap = moved < 8 && Object.keys(pointers).length === 1 && !pinch;
    delete pointers[e.pointerId];
    if (Object.keys(pointers).length < 2) pinch = null;
    if (!Object.keys(pointers).length) vp.classList.remove('dragging');
    // v1.7.0 修复"单击成员随机弹删除/设为中心/展示分支"：
    // 原实现在 pointerup 里直接 openMember()，弹层当场插入并盖在手指下方，
    // 浏览器随后补发的 click 会命中弹层里同位置的按钮（删除/设为中心/仅看此支）→ 一次单击三种结果。
    // 改为只登记"轻点候选"，由随后的 click 打开弹层（click 时本次手势已结束，不再穿透）。
    tapCandidate = (wasTap && downNode) ? { id: downNode.dataset.id, t: Date.now() } : null;
    downNode = null;
  }
  vp.addEventListener('pointerup', pointerDone);
  vp.addEventListener('pointercancel', function (e) {
    pointerDone(e);
    tapCandidate = null; // 手势被打断不会再补发 click，清掉候选防误开
  });

  // 轻点开层：pointerup 登记后 600ms 内的 click 才算这次轻点（拖动/缩放/长按不触发）
  vp.addEventListener('click', function (e) {
    var cand = tapCandidate;
    tapCandidate = null;
    if (!cand) return;
    if (Date.now() - cand.t > 600) return;
    if (e.target.closest && e.target.closest('.zoom-ctrl, .fab-col')) return;
    openMember(cand.id);
  });

  /* ---------- 筛选 / 模式 ---------- */

  function syncFilterTabs() {
    var btns = document.querySelectorAll('#filterTabs button');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('on', btns[i].dataset.filter === treeState.filter);
    }
  }
  document.querySelectorAll('#filterTabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      treeState.filter = b.dataset.filter;
      treeState.selId = '';
      syncFilterTabs();
      renderTree();
    });
  });
  $('branchChip').addEventListener('click', function () {
    treeState.branchRoot = '';
    renderTree();
    toast('已恢复完整族谱');
  });
  $('demoChip').addEventListener('click', function () {
    switchView('me');
  });

  $('btnCreateFirst').addEventListener('click', function () {
    openForm({ mode: 'add', rel: 'root', targetId: '' });
  });
  $('fabInvite').addEventListener('click', function () {
    toast('邀请家人功能将在后续版本开放');
  });
  $('fabPrint').addEventListener('click', function () {
    toast('印刷功能将在后续版本开放');
  });

  /* ================= 近亲视图（树谱页签内） ================= */

  function pcardHTML(p, relLabel) {
    var cls = 'pcard ' + p.gender + (p.death ? ' dead' : '');
    return '<div class="' + cls + '" data-id="' + p.id + '">' +
      '<span class="p-avatar">' + avInner(p) + '</span>' +
      '<span class="p-info"><span class="p-name">' + esc(p.name) + '</span>' +
      '<span class="p-rel">' + esc(relLabel || '') + (p.death ? ' · 故' : '') + '</span></span></div>';
  }
  function addcardHTML(rel, label) {
    return '<div class="pcard add" data-rel="' + rel + '"><span class="add-plus">＋</span><span class="p-info"><span class="p-name">' + label + '</span></span></div>';
  }

  function renderNear(set) {
    $('genRail').style.display = 'none';
    nodesBox.innerHTML = '';
    linksSvg.innerHTML = '';
    $('genRail').innerHTML = '';
    treeState.layout = null;

    var centerId = S.CENTER();
    var c = S.get(centerId);
    var wrapId = 'nearWrap';
    var old = $(wrapId);
    if (old) old.remove();

    var wrap = document.createElement('div');
    wrap.id = wrapId;
    wrap.className = 'scroll-area';
    if (!c) {
      wrap.innerHTML = '<div class="near-head">还没有成员，先创建一位家人吧</div>';
      vp.appendChild(wrap);
      return;
    }
    var centerName = esc(c.name);
    var html = '<div class="near-head">以 <b>' + centerName + '</b> 为中心 · 点击成员查看详情</div>';

    function group(title, persons, relFn, addRel, addLabel) {
      var cards = persons.map(function (p) { return pcardHTML(p, relFn ? relFn(p) : S.kinship(centerId, p.id)); }).join('');
      var add = addRel ? addcardHTML(addRel, addLabel) : '';
      if (!cards && !add) return '';
      return '<div class="near-group"><div class="near-group-title">' + title + '</div><div class="near-row">' + cards + add + '</div></div>';
    }

    var spouse = S.get(centerId) ? S.spouseList(c) : [];
    var children = S.childrenOf(centerId);
    var grandKids = [];
    children.forEach(function (ch) { grandKids = grandKids.concat(S.childrenOf(ch.id)); });
    var siblings = S.siblingsOf(centerId);
    var c2 = S.get(centerId);
    var fAncest = c2.fatherId ? S.get(c2.fatherId) : null;
    var mAncest = c2.motherId ? S.get(c2.motherId) : null;
    var grandparents = [], grandparentRels = [];
    if (fAncest) {
      var fp = S.parentsOf(fAncest);
      fp.forEach(function (g) { grandparents.push(g); grandparentRels.push(g.gender === 'male' ? '祖父' : '祖母'); });
    }
    if (mAncest) {
      var mp = S.parentsOf(mAncest);
      mp.forEach(function (g) { grandparents.push(g); grandparentRels.push(g.gender === 'male' ? '外祖父' : '外祖母'); });
    }
    // 父辈兄弟姐妹 & 堂表亲
    var uncles = [], uncleRels = [];
    S.parentsOf(c).forEach(function (par) {
      S.siblingsOf(par.id).forEach(function (u) {
        uncles.push(u);
        uncleRels.push(S.kinship(centerId, u.id));
      });
    });
    var cousins = [], cousinRels = [];
    uncles.forEach(function (u) {
      S.childrenOf(u.id).forEach(function (co) {
        if (co.id === centerId) return;
        cousins.push(co);
        cousinRels.push(S.kinship(centerId, co.id));
      });
    });
    var parents = S.parentsOf(c);

    html += group('配偶', spouse, null, spouse.length ? '' : 'spouse', '添加配偶');
    html += group('子女', children, null, children.length ? '' : (spouse.length ? 'child' : ''), '添加子女');
    html += group('孙辈', grandKids, null, '', '');
    // 父母组：含缺失项的添加入口
    var pCards = parents.map(function (p) { return pcardHTML(p, S.kinship(centerId, p.id)); }).join('');
    var pAdd = '';
    if (!c2.fatherId) pAdd += addcardHTML('father', '添加父亲');
    if (!c2.motherId) pAdd += addcardHTML('mother', '添加母亲');
    if (pCards || pAdd) {
      html += '<div class="near-group"><div class="near-group-title">父母</div><div class="near-row">' + pCards + pAdd + '</div></div>';
    }
    html += group('兄弟姐妹', siblings, null, (!c2.fatherId && !c2.motherId) ? '' : 'sibling', '添加兄弟姐妹');
    html += group('祖父母 · 外祖父母', grandparents, function (p, i) { return grandparentRels[grandparents.indexOf(p)]; }, '', '');
    html += group('叔伯姑舅姨', uncles, function (p) { return uncleRels[uncles.indexOf(p)]; }, '', '');
    html += group('堂表兄弟姐妹', cousins, function (p) { return cousinRels[cousins.indexOf(p)]; }, '', '');

    if (!spouse.length && !children.length && !parents.length && !siblings.length && !grandKids.length && !uncles.length && !grandparents.length) {
      html += '<div class="near-head" style="padding-top:20px">还没有亲属数据，点击上方「添加」开始构建家族</div>';
    }
    wrap.innerHTML = html;
    vp.appendChild(wrap);
    bindNodeTaps(wrap);
  }

  /* ================= 册谱视图 ================= */

  function renderBook() {
    renderHeader();
    var wrap = $('bookWrap');
    var all = S.all();
    if (!all.length) {
      wrap.innerHTML = '<div class="empty-tip" style="position:static;transform:none;padding-top:60px"><div class="empty-art">📖</div><p>族谱空空如也</p><button class="btn primary" id="bookCreate">创建第一位家人</button></div>';
      $('bookCreate').addEventListener('click', function () { openForm({ mode: 'add', rel: 'root', targetId: '' }); });
      return;
    }
    var st = S.stats();
    var strip = S.gens().map(function (g) {
      var members = all.filter(function (p) { return S.genOf(p.id) === g; });
      var male = members.filter(function (p) { return p.gender !== 'female'; }).length;
      var female = members.length - male;
      return '<div class="gs"><b>' + genCN(g) + '世</b><span>男' + male + '·女' + female + '</span></div>';
    }).join('');

    // 按血脉单元递归渲染
    var inSet = {};
    all.forEach(function (p) { inSet[p.id] = true; });
    function isBlood(p) { return (p.fatherId && inSet[p.fatherId]) || (p.motherId && inSet[p.motherId]); }
    // 配偶挂靠：非血脉成员挂首位谱内配偶；双血统夫妻妻随夫（挂靠方在原生家只显示本人卡片）
    // 宿主优先级：血脉 > 男性 > 女性，同分取 id 较小者 —— 双方均非血脉的夫妻（如姻亲父母
    // 单独成户）男方作根、女方挂靠，避免互相挂靠导致整户从册谱中消失
    function hostRank(x) { return isBlood(x) ? 3 : (x.gender !== 'female' ? 2 : 1); }
    var anchor = {};
    all.forEach(function (p) {
      if (isBlood(p)) return;
      var sps = S.spouseList(p).filter(function (sp) { return inSet[sp.id]; });
      if (!sps.length) return;
      var host = sps[0];
      sps.forEach(function (s) {
        if (hostRank(s) > hostRank(host) || (hostRank(s) === hostRank(host) && s.id < host.id)) host = s;
      });
      if (host.id !== p.id && (hostRank(host) > hostRank(p) || (hostRank(host) === hostRank(p) && host.id < p.id))) {
        anchor[p.id] = host.id;
      }
    });
    all.forEach(function (p) {
      if (!isBlood(p) || anchor[p.id]) return;
      S.spouseList(p).forEach(function (sp) {
        if (!inSet[sp.id] || anchor[sp.id]) return;
        if (isBlood(sp) && p.gender === 'female' && sp.gender === 'male') anchor[p.id] = sp.id;
      });
    });
    Object.keys(anchor).forEach(function (k) { // 挂靠链追到最终宿主
      var host = anchor[k], hops = 0;
      while (anchor[host] && hops++ < 10) host = anchor[host];
      anchor[k] = host;
    });
    function chip(p, genTag) {
      var cls = 'bchip ' + p.gender + (p.death ? ' dead' : '');
      var gen = genTag ? '<span class="b-gen">' + genCN(S.genOf(p.id)) + '世</span>' : '';
      return '<span class="' + cls + '" data-id="' + p.id + '"><span class="b-avatar">' + avInner(p) + '</span><span class="b-name">' + esc(p.name) + '</span>' + gen + '</span>';
    }
    function unitHTML(p, visited, depth) {
      if (visited[p.id]) return chip(p, false); // 已在他处渲染：补一张本人卡片（挂靠方叶子）
      visited[p.id] = true;
      if (anchor[p.id] && isBlood(p)) return chip(p, depth === 0); // 挂靠方：家庭随夫单元，原生家仅显示本人
      var spouses = S.spouseList(p).filter(function (sp) { return !visited[sp.id] && anchor[sp.id] === p.id; });
      spouses.forEach(function (sp) { visited[sp.id] = true; });
      var kids = S.childrenOf(p.id).filter(function (k) { return !visited[k.id]; });
      var row = chip(p, depth === 0);
      spouses.forEach(function (sp) { row += '<span class="b-marry">❤</span>' + chip(sp, false); });
      var childHTML = kids.map(function (k) { return unitHTML(k, visited, depth + 1); }).join('');
      return '<div class="book-unit"><div class="book-row">' + row + '</div>' +
        (childHTML ? '<div class="book-children">' + childHTML + '</div>' : '') + '</div>';
    }
    var visited = {};
    // 主姓优先：本姓独立根先渲染成主册正文；外姓独立根（姻亲家族）整体挪到正文之后的
    // 「关联族人 · 姻亲」附册（外姓姻亲本人若已随配偶挂靠主册，附册中仅显示本人叶子卡片）。
    // 主姓根为空（如族谱以外姓祖先起头）时保持原顺序全部展示，不拆附册。
    var mainChar = (S.familyName() || '').trim().charAt(0);
    var rootList = all.filter(function (p) { return !isBlood(p) && !anchor[p.id]; });
    function rootIsMain(p) { return !mainChar || (p.name || '').charAt(0) === mainChar; }
    var mainRoots = mainChar ? rootList.filter(rootIsMain) : rootList;
    var relRoots = mainChar ? rootList.filter(function (p) { return !rootIsMain(p); }) : [];
    var body = mainRoots.map(function (p) { return unitHTML(p, visited, 0); }).join('');
    if (mainRoots.length && relRoots.length) {
      body += '<div class="book-sub" style="margin:24px 0 14px">—— 关联族人 · 姻亲 ——</div>';
      body += relRoots.map(function (p) { return unitHTML(p, visited, 0); }).join('');
    } else if (!mainRoots.length) {
      body = rootList.map(function (p) { return unitHTML(p, visited, 0); }).join('');
    }
    // 兜底：互挂/环引用等异常数据可能让个别家庭不在任何根子树内，补一节避免整户消失
    var missed = all.filter(function (p) { return !visited[p.id]; });
    if (missed.length) {
      body += '<div class="book-sub" style="margin:24px 0 14px">—— 其他族人 ——</div>';
      body += missed.map(function (p) { return unitHTML(p, visited, 0); }).join('');
    }

    wrap.innerHTML =
      '<div class="book">' +
      '<div class="book-title">' + esc(S.familyName()) + '族谱</div>' +
      '<div class="book-sub">共 ' + st.total + ' 人 · ' + st.gens + ' 世 · 男 ' + st.male + ' 女 ' + st.female + '</div>' +
      '<div class="gen-strip">' + strip + '</div>' +
      '<div class="book-body">' + body + '</div>' +
      '<div class="book-sub" style="margin:18px 0 0">— 家族绵延 · 枝繁叶茂 —</div>' +
      '</div>';
    bindNodeTaps(wrap);
  }

  /* ================= 发现视图 ================= */

  function renderDiscover() {
    renderHeader();
    var wrap = $('discoverWrap');
    var all = S.all();
    if (!all.length) {
      wrap.innerHTML = '<div class="empty-tip" style="position:static;transform:none;padding-top:60px"><div class="empty-art">🧭</div><p>暂无家族数据</p><button class="btn primary" id="discCreate">创建第一位家人</button></div>';
      $('discCreate').addEventListener('click', function () { openForm({ mode: 'add', rel: 'root', targetId: '' }); });
      return;
    }
    var st = S.stats();
    var centerId = S.CENTER();
    var malePct = st.total ? Math.round(st.male / st.total * 100) : 50;
    var C = 2 * Math.PI * 30;
    var donut =
      '<svg width="76" height="76" viewBox="0 0 76 76">' +
      '<circle cx="38" cy="38" r="30" fill="none" stroke="' + getVar('--male-bg') + '" stroke-width="11"/>' +
      '<circle cx="38" cy="38" r="30" fill="none" stroke="' + getVar('--male') + '" stroke-width="11" stroke-dasharray="' + (C * st.male / st.total) + ' ' + C + '" stroke-linecap="round" transform="rotate(-90 38 38)"/>' +
      '<text x="38" y="43" text-anchor="middle" font-size="15" font-weight="700" fill="var(--ink)">' + st.total + '</text>' +
      '</svg>';
    var maxGen = 0;
    var genCounts = {};
    all.forEach(function (p) {
      var g = S.genOf(p.id);
      genCounts[g] = (genCounts[g] || 0) + 1;
      if (g > maxGen) maxGen = g;
    });
    var bars = '';
    for (var g = 1; g <= maxGen; g++) {
      var n = genCounts[g] || 0;
      var pct = maxGen ? Math.round(n / Math.max.apply(null, Object.keys(genCounts).map(function (k) { return genCounts[k]; })) * 100) : 0;
      bars += '<div class="gen-bar"><span class="gb-label">' + genCN(g) + '世</span>' +
        '<div class="gb-track"><div class="gb-fill" style="width:' + Math.max(pct, 8) + '%"></div></div>' +
        '<span class="gb-num">' + n + ' 人</span></div>';
    }
    // 本月寿星
    var now = new Date();
    var month = now.getMonth() + 1;
    var birthday = all.filter(function (p) {
      if (!p.birth || p.death) return false;
      var m = parseInt(p.birth.split('-')[1], 10);
      return m === month;
    });
    var bdayHTML = birthday.map(function (p) {
      var d = parseInt(p.birth.split('-')[2], 10);
      return '<div class="row-item ' + p.gender + '" data-id="' + p.id + '">' +
        '<span class="p-avatar">' + avInner(p) + '</span>' +
        '<div class="r-main"><div class="r-name">' + esc(p.name) + '</div><div class="r-sub">' + month + '月' + d + '日 · ' + ageOf(p) + '</div></div>' +
        '<span class="r-tag cake">🎂 寿星</span></div>';
    }).join('') || '<div class="me-about" style="padding:6px 0">本月暂无寿星</div>';

    // 成员名录
    var listHTML = all.map(function (p) {
      var kin = S.kinship(centerId, p.id);
      var sub = genCN(S.genOf(p.id)) + '世' + (p.birth ? ' · ' + p.birth.replace(/-/g, '.') : '') + (p.death ? ' · 已故' : '');
      var tag = p.id === centerId ? '<span class="r-tag">自己</span>' : '<span class="r-tag">' + esc(kin) + '</span>';
      return '<div class="row-item ' + p.gender + (p.death ? ' dead' : '') + '" data-id="' + p.id + '">' +
        '<span class="p-avatar">' + avInner(p) + '</span>' +
        '<div class="r-main"><div class="r-name">' + esc(p.name) + '</div><div class="r-sub">' + sub + '</div></div>' +
        tag + '</div>';
    }).join('');

    wrap.innerHTML =
      '<div class="stat-grid">' +
      '<div class="stat-card"><b>' + st.total + '</b><span>家族成员</span></div>' +
      '<div class="stat-card male"><b>' + st.male + '</b><span>男性</span></div>' +
      '<div class="stat-card female"><b>' + st.female + '</b><span>女性</span></div>' +
      '<div class="stat-card"><b>' + st.gens + '</b><span>传世</span></div>' +
      '</div>' +
      '<div class="sec-title">性别构成</div>' +
      '<div class="chart-card">' + donut +
      '<div class="legend">' +
      '<div><i style="background:' + getVar('--male') + '"></i>男性 ' + st.male + ' 人 · ' + malePct + '%</div>' +
      '<div><i style="background:' + getVar('--female') + '"></i>女性 ' + st.female + ' 人 · ' + (100 - malePct) + '%</div>' +
      '<div style="color:var(--muted)">已故 ' + st.dead + ' 人</div>' +
      '</div></div>' +
      '<div class="sec-title">世代分布</div>' +
      '<div class="chart-card" style="display:block"><div class="gen-bars">' + bars + '</div></div>' +
      '<div class="sec-title">本月寿星（' + month + '月）</div>' +
      '<div class="row-list">' + bdayHTML + '</div>' +
      '<div class="sec-title">成员名录</div>' +
      '<div class="row-list">' + listHTML + '</div>';
    bindNodeTaps(wrap);
  }

  function getVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  /* ================= 我的视图 ================= */

  function syncStatusText() {
    if (window.XJ) {
      return S.remote.on
        ? '数据由「小家庭」统一管理 · 当前已连接，同步中'
        : '数据由「小家庭」统一管理（尚未连通，将在小家庭配置服务器后自动同步）';
    }
    if (S.remote.on) {
      return '已连接 ' + (S.getServer() ? S.getServer() : '（同源数据服务）') + ' · 同步中';
    }
    if (!S.getServer()) return '本机模式 · 数据仅保存在本设备';
    return '未连通，将自动重试';
  }

  function renderMe() {
    renderHeader();
    var wrap = $('meWrap');
    var st = S.stats();
    var hosted = !!window.XJ;
    // 集成模式（小家庭宿主加载）：服务器地址由小家庭统一管理，本模块只读展示状态
    var syncCard =
      '<div class="me-card">' +
      '<div class="mc-head">数据同步</div>' +
      (hosted ? '' :
        '<div class="me-item"><span class="mi-icon">🔄</span>' +
        '<input class="me-input" id="serverInput" value="' + esc(S.getServer()) + '" placeholder="如 http://192.168.31.5:8093，留空仅本机">' +
        '<button class="btn sm primary" id="saveServer">保存</button></div>') +
      '<div class="me-item" id="opSyncTest"><span class="mi-icon">📡</span><div class="mi-main">测试连接<div class="mi-sub" id="syncStatus">' + syncStatusText() + '</div></div><span class="mi-arrow">›</span></div>' +
      '<div class="me-item"><span class="mi-icon">☁️</span><div class="mi-main">多端共享<div class="mi-sub">' + (hosted ? '数据统一保存在小家庭的数据服务，手机与电脑自动同步' : '配置 server.py 服务地址后，手机与电脑读写同一份数据，约 15 秒自动同步') + '</div></div></div>' +
      '</div>';
    wrap.innerHTML =
      '<div class="me-card">' +
      '<div class="mc-head">家族信息</div>' +
      '<div class="me-item" id="opFam"><span class="mi-icon">📚</span><div class="mi-main">族谱管理<div class="mi-sub">当前：' + esc(S.familyName()) + ' · 共 ' + S.families().length + ' 部族谱</div></div><span class="mi-arrow">›</span></div>' +
      '<div class="me-item"><span class="mi-icon">🏡</span>' +
      '<input class="me-input" id="familyNameInput" value="' + esc(S.familyName()) + '" placeholder="族谱名称，如：朱氏">' +
      '<button class="btn sm primary" id="saveFamilyName">保存</button></div>' +
      '<div class="me-item"><span class="mi-icon">👥</span><div class="mi-main">成员规模<div class="mi-sub">' + st.total + ' 人 · ' + st.gens + ' 世 · 男 ' + st.male + ' 女 ' + st.female + '</div></div></div>' +
      '<div class="me-item" id="opCenter"><span class="mi-icon">🎯</span><div class="mi-main">中心人物<div class="mi-sub">' + esc((S.get(S.CENTER()) || { name: '—' }).name) + ' · 按设备独立保存</div></div><span class="mi-arrow">›</span></div>' +
      '<div class="me-item" id="opFu"><span class="mi-icon">🪢</span><div class="mi-main">五服关系表<div class="mi-sub">以' + esc((S.get(S.CENTER()) || { name: '—' }).name) + '为基准的服属关系一览</div></div><span class="mi-arrow">›</span></div>' +
      '</div>' +
      '<div class="me-card">' +
      '<div class="mc-head">数据管理</div>' +
      '<div class="me-item" id="opExport"><span class="mi-icon">📤</span><div class="mi-main">导出备份<div class="mi-sub">JSON 全量备份，APK 端写入 bak 目录</div></div><span class="mi-arrow">›</span></div>' +
      '<div class="me-item" id="opImport"><span class="mi-icon">📥</span><div class="mi-main">导入恢复<div class="mi-sub">从备份 JSON 文件恢复</div></div><span class="mi-arrow">›</span></div>' +
      '<div class="me-item" id="opDemo"><span class="mi-icon">🎭</span><div class="mi-main">载入示例家族<div class="mi-sub">体验数据 · 覆盖现有数据</div></div><span class="mi-arrow">›</span></div>' +
      '<div class="me-item danger" id="opClear"><span class="mi-icon">🗑</span><div class="mi-main">清空数据<div class="mi-sub">删除全部成员，谨慎操作</div></div><span class="mi-arrow">›</span></div>' +
      '</div>' +
      syncCard +
      '<div class="me-card">' +
      '<div class="mc-head">关于</div>' +
      '<div class="me-about">族谱 v' + VERSION + '<br>' +
      '轻量族谱应用 · 可选服务器多端同步，未配置时仅存本机<br>' +
      '支持多部族谱（按姓氏隔离）与中心人物按设备独立<br>' +
      '备份文件命名：日期_版本号.json · 设备标识：' + esc(S.deviceId()) + '<br>' +
      'APK 端备份写入应用私有目录 bak/ 文件夹</div>' +
      '</div>';

    $('opFam').addEventListener('click', renderFamSheet);
    $('opCenter').addEventListener('click', renderCenterSheet);
    $('opFu').addEventListener('click', renderFuSheet);
    $('saveFamilyName').addEventListener('click', function () {
      var v = $('familyNameInput').value.trim();
      if (!v) { toast('族谱名称不能为空'); return; }
      S.setFamilyName(v);
      toast('已保存');
      renderMe();
    });
    if (!hosted) {
      $('saveServer').addEventListener('click', function () {
        S.setServer($('serverInput').value);
        toast(S.getServer() ? '已保存，开始同步' : '已切换为本机模式');
        renderMe();
      });
    }
    $('opSyncTest').addEventListener('click', function () {
      var st = $('syncStatus');
      st.textContent = '正在连接…';
      S.testServer().then(function (res) {
        st.textContent = res.ok
          ? (res.ts ? '连接成功 · 服务器已有数据' : '连接成功 · 服务器暂无数据')
          : '连接失败：' + res.err;
      });
    });
    $('opExport').addEventListener('click', doExport);
    $('opImport').addEventListener('click', function () { $('importFile').click(); });
    $('opDemo').addEventListener('click', function () {
      showConfirm('载入示例家族', '将用示例数据覆盖当前全部数据，确定继续吗？', '覆盖载入', function () {
        S.reset(S.demoData());
        treeState.filter = 'all';
        treeState.branchRoot = '';
        syncFilterTabs();
        renderCurrent();
        toast('示例家族已载入');
      });
    });
    $('opClear').addEventListener('click', function () {
      showConfirm('清空数据', '将删除全部家族成员且不可恢复，确定清空吗？', '确认清空', function () {
        S.reset(null);
        treeState.filter = 'all';
        treeState.branchRoot = '';
        syncFilterTabs();
        renderCurrent();
        toast('数据已清空');
      });
    });
  }

  function doExport() {
    var json = S.exportJSON();
    var d = new Date();
    var dateStr = d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
    var fileName = dateStr + '_v' + VERSION + '.json';
    if (window.AndroidBridge && window.AndroidBridge.saveBackup) {
      var path = window.AndroidBridge.saveBackup(json, fileName);
      toast('已备份：' + path);
    } else {
      var blob = new Blob([json], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName;
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
      toast('已导出 ' + fileName);
    }
  }

  $('importFile').addEventListener('change', function () {
    var file = this.files && this.files[0];
    this.value = '';
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        S.importJSON(reader.result);
        treeState.filter = 'all';
        treeState.branchRoot = '';
        syncFilterTabs();
        renderCurrent();
        toast('导入成功，共 ' + S.count() + ' 位成员');
      } catch (err) {
        toast('导入失败：' + err.message);
      }
    };
    reader.readAsText(file, 'UTF-8');
  });

  /* ================= 节点点击绑定 ================= */

  function bindNodeTaps(root) {
    // v1.7.0：只绑近亲视图的成员卡（.pcard），不再泛绑 [data-id]——
    // 树节点 .tnode 由画布 pointerup + click 统一处理，泛绑会导致同一次单击开层两次
    root.querySelectorAll('.pcard[data-id]').forEach(function (el) {
      el.addEventListener('click', function () { openMember(el.dataset.id); });
    });
    root.querySelectorAll('.pcard.add').forEach(function (el) {
      el.addEventListener('click', function () {
        var rel = el.dataset.rel;
        if (!rel) return;
        openForm({ mode: 'add', rel: rel, targetId: S.CENTER() });
      });
    });
  }

  /* ================= 成员详情弹层 ================= */

  function openSheet(maskId) { $(maskId).classList.add('show'); }
  function closeSheet(maskId) { $(maskId).classList.remove('show'); }

  // 关闭守卫：成员弹层处于快速编辑且有未保存修改时，先确认再关（取消编辑不落盘，直接丢弃草稿）
  function closeSheetGuarded(maskId) {
    if (maskId === 'memberMask' && quickCtx && quickCtx.dirty) {
      showConfirm('放弃修改？', '快速编辑有未保存的修改，关闭后将丢失。', '放弃修改', function () {
        quickCtx = null;
        closeSheet(maskId);
      });
      return;
    }
    closeSheet(maskId);
  }

  function sheetMaskClick(id) {
    $(id).addEventListener('click', function (e) {
      if (e.target === this) closeSheetGuarded(id);
    });
  }
  sheetMaskClick('memberMask');
  sheetMaskClick('formMask');
  sheetMaskClick('famMask');
  sheetMaskClick('centerMask');
  sheetMaskClick('fuMask');

  /* ================= 族谱管理 / 中心人物弹层 ================= */

  // 切换族谱后重置视图状态（筛选/分支/选中），避免残留上一谱的分支上下文
  function resetTreeState() {
    treeState.filter = 'all';
    treeState.branchRoot = '';
    treeState.selId = '';
    syncFilterTabs();
  }

  function renderFamSheet() {
    var fams = S.families();
    var active = S.activeFam();
    var rows = fams.map(function (f) {
      var on = f.code === active;
      return '<div class="fam-row' + (on ? ' on' : '') + '" data-code="' + esc(f.code) + '">' +
        '<span class="fam-dot"></span>' +
        '<div class="fam-main"><b>' + esc(f.name) + '</b><span>' + S.familyCount(f.code) + ' 人</span></div>' +
        (on ? '<span class="r-tag">当前</span>' : '') +
        '</div>';
    }).join('');
    $('famBody').innerHTML =
      '<div class="f-title">族谱管理</div>' +
      '<div class="f-sub">按姓氏/家族隔离数据，各谱成员与关系互不串扰；当前族谱仅对本设备生效</div>' +
      rows +
      '<div class="f-field"><label>新增族谱（姓氏）</label>' +
      '<input class="f-input" id="famNewName" maxlength="10" placeholder="如：王氏、李氏"></div>' +
      '<button class="btn primary block" id="famCreate">创建并切换</button>';
    $('famBody').querySelectorAll('.fam-row').forEach(function (r) {
      r.addEventListener('click', function () {
        if (r.dataset.code === S.activeFam()) { closeSheet('famMask'); return; }
        S.setActiveFam(r.dataset.code);
        resetTreeState();
        closeSheet('famMask');
        renderCurrent();
        toast('已切换到「' + S.familyName() + '」');
      });
    });
    $('famCreate').addEventListener('click', function () {
      var v = $('famNewName').value.trim();
      if (!v) { toast('请输入族谱名称'); return; }
      S.addFamily(v);
      resetTreeState();
      closeSheet('famMask');
      renderCurrent();
      toast('已创建「' + v + '」并切换');
    });
    openSheet('famMask');
  }

  function renderCenterSheet() {
    var all = S.all();
    if (!all.length) { toast('当前族谱暂无成员'); return; }
    var cur = S.CENTER();
    var rows = all.map(function (p) {
      var on = p.id === cur;
      return '<div class="row-item ' + p.gender + (p.death ? ' dead' : '') + '" data-id="' + p.id + '">' +
        '<span class="p-avatar">' + avInner(p) + '</span>' +
        '<div class="r-main"><div class="r-name">' + esc(p.name) + '</div>' +
        '<div class="r-sub">' + genCN(S.genOf(p.id)) + '世' + (p.birth ? ' · ' + p.birth.replace(/-/g, '.') : '') + '</div></div>' +
        (on ? '<span class="r-tag">当前</span>' : '') +
        '</div>';
    }).join('');
    $('centerBody').innerHTML =
      '<div class="f-title">选择中心人物</div>' +
      '<div class="f-sub">称呼与各视图将以此为基准；每台设备独立设置，互不覆盖</div>' +
      '<div class="center-list">' + rows + '</div>';
    $('centerBody').querySelectorAll('[data-id]').forEach(function (r) {
      r.addEventListener('click', function () {
        var p = S.get(r.dataset.id);
        S.setCenter(r.dataset.id);
        closeSheet('centerMask');
        renderCurrent();
        toast('已以「' + (p ? p.name : '') + '」为本设备中心');
      });
    });
    openSheet('centerMask');
  }

  /* ================= 五服关系表弹层（req18，依赖中心人物） ================= */
  // 服属按 BFS 关系路径的世代步数粗分（民间口径，非古代服制严格对应）：
  // 1步=一服(父母/配偶/子女) 2步=二服(兄弟/祖孙) 3步=三服(叔伯侄) 4步=四服(堂表/曾孙) 5步=五服，
  // 6 步及以上或断链=服外；路径含 S（配偶边）标注姻亲。展示顺序：本人→一服→…→服外。
  function fuLevel(path) {
    if (path === null) return { lv: 9, txt: '服外' };
    var n = path.length;
    if (n === 0) return { lv: 0, txt: '本人' };
    var married = path.some(function (s) { return s.dir === 'S'; });
    var zh = ['一', '二', '三', '四', '五'];
    var lv = n > 5 ? 9 : n;
    return { lv: lv, txt: (married && lv < 9 ? '姻·' : '') + (lv < 9 ? zh[n - 1] + '服' : '服外') };
  }

  /* ---- 五服金字塔卡片：横排=世代（上高祖下玄孙），卡片=称谓归类，男蓝/女粉/直系青/服外灰 ---- */
  // 称谓归类：长幼/内外变体合并为一张卡（堂兄/堂弟→堂兄弟），卡内共N人、点击展开成员
  var WU_CAT_MAP = {
    '父亲': '父母', '母亲': '父母',
    '儿子': '儿女', '女儿': '儿女',
    '哥哥': '兄弟', '弟弟': '兄弟',
    '姐姐': '姐妹', '妹妹': '姐妹',
    '堂兄': '堂兄弟', '堂弟': '堂兄弟',
    '堂姐': '堂姐妹', '堂妹': '堂姐妹',
    '表兄': '表兄弟', '表弟': '表兄弟',
    '表姐': '表姐妹', '表妹': '表姐妹',
    '伯父': '叔伯', '叔叔': '叔伯', '伯/叔': '叔伯',
    '孙子': '孙子(女)', '孙女': '孙子(女)',
    '曾孙': '曾孙(女)', '曾孙女': '曾孙(女)',
    '玄孙': '玄孙(女)', '玄孙女': '玄孙(女)',
    '外孙': '外孙(女)', '外孙女': '外孙(女)',
    '外甥': '外甥(女)', '外甥女': '外甥(女)',
    '继兄': '继兄弟', '继弟': '继兄弟',
    '继姐': '继姐妹', '继妹': '继姐妹'
  };
  // 直系合卡（上下直传血亲）：男女混编，卡底色用直系青
  var WU_DIRECT = { '父母': 1, '儿女': 1, '孙子(女)': 1, '曾孙(女)': 1, '玄孙(女)': 1, '外孙(女)': 1, '自己': 1 };
  var WU_ROW_LABEL = { 5: '天祖辈', 4: '高祖辈', 3: '曾祖辈', 2: '祖辈', 1: '父母辈', 0: '同辈',
                       '-1': '子女辈', '-2': '孙辈', '-3': '曾孙辈', '-4': '玄孙辈', '-5': '来孙辈' };

  function wufuCat(kin) { return WU_CAT_MAP[kin] || kin || '族人'; }

  function _wuRowLabel(d) {
    return WU_ROW_LABEL[d] || (d > 0 ? '上' + d + '辈' : '下' + (-d) + '辈');
  }

  function _wuMajority(members) {
    var m = 0;
    members.forEach(function (p) { if (p.gender === 'male') m++; });
    return (members.length - m) > m ? 'female' : 'male';
  }

  function _wuAva(p) {
    return p.photo
      ? '<img src="' + p.photo + '" alt="">'
      : '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Zm0 2c-4.4 0-8 2.4-8 5.5V21h16v-1.5c0-3.1-3.6-5.5-8-5.5Z"/></svg>';
  }

  function _wuCard(c) {
    var cls = c.gender === 'female' ? 'female'
      : c.gender === 'mix' ? 'mix'
      : c.gender === 'far' ? 'far' : 'male';
    var first = c.members[0];
    var ids = c.members.map(function (m) { return m.id; }).join(',');
    var name = c.members.length === 1 ? esc(first.name) : esc(first.name) + ' 等';
    var chips = c.members.length > 1
      ? '<div class="wu-members">' + c.members.map(function (m) {
          return '<button type="button" data-mid="' + m.id + '">' + esc(m.name) + '</button>';
        }).join('') + '</div>'
      : '';
    return '<div class="wu-card ' + cls + '" data-ids="' + ids + '">' +
      '<span class="wu-fu">' + esc(c.fl ? c.fl.txt : '服外') + '</span>' +
      '<div class="wu-kin">' + esc(c.title) + '</div>' +
      '<div class="wu-ava">' + _wuAva(first) + '</div>' +
      '<div class="wu-name">' + name + (first.death ? ' <i class="fu-dead">故</i>' : '') + '</div>' +
      '<div class="wu-n">共' + c.members.length + '人</div>' + chips +
      '</div>';
  }

  function renderFuSheet() {
    var centerId = S.CENTER();
    var center = S.get(centerId);
    var all = S.all();
    if (!center || !all.length) { toast('当前族谱暂无成员'); return; }
    var rowsMap = {}; // 世代差(相对基准) -> { 称谓 -> 卡片 }
    var far = [];     // 与基准无连通关系的服外族人
    all.forEach(function (p) {
      if (p.id === centerId) {
        var r0 = rowsMap[0] || (rowsMap[0] = {});
        var c0 = r0['自己'] || (r0['自己'] = { title: '自己', members: [], fl: fuLevel([]) });
        c0.members.push(p);
        return;
      }
      var path = S.relationPath(centerId, p.id);
      if (path === null) { far.push(p); return; }
      var u = 0, d = 0;
      path.forEach(function (s) { if (s.dir === 'U') u++; else if (s.dir === 'D') d++; });
      var kin = wufuCat(S.kinship(centerId, p.id));
      var r = rowsMap[u - d] || (rowsMap[u - d] = {});
      var c = r[kin] || (r[kin] = { title: kin, members: [], fl: null });
      var fl = fuLevel(path);
      if (!c.fl || fl.lv < c.fl.lv) c.fl = fl;
      c.members.push(p);
    });
    var total = all.length - 1;
    var html = '<div class="f-title">五服关系表</div>' +
      '<div class="f-sub">以「' + esc(center.name) + '」为基准 · 共 ' + total + ' 位亲族 · 横排为世代、卡片为称谓（服属按世代步数粗分，含配偶边标「姻」）</div>' +
      '<div class="wu-legend"><span><i class="lg-m"></i>男系</span><span><i class="lg-f"></i>女系</span><span><i class="lg-x"></i>直系合卡</span><span><i class="lg-o"></i>服外</span></div>';
    Object.keys(rowsMap).map(Number).sort(function (a, b) { return b - a; }).forEach(function (d) {
      var males = [], females = [], self = null;
      Object.keys(rowsMap[d]).forEach(function (k) {
        var c = rowsMap[d][k];
        if (c.title === '自己') { self = c; return; }
        c.gender = (c.title in WU_DIRECT) ? 'mix' : _wuMajority(c.members);
        ((c.gender === 'female') ? females : males).push(c);
      });
      males.sort(function (a, b) { return b.fl.lv - a.fl.lv; });   // 左：远→近（近的贴中心）
      females.sort(function (a, b) { return a.fl.lv - b.fl.lv; }); // 右：近→远
      var cards = males.map(_wuCard);
      if (self) cards.push(_wuCard(self));
      cards = cards.concat(females.map(_wuCard));
      html += '<div class="wu-cap">' + _wuRowLabel(d) + '</div><div class="wu-row">' + cards.join('') + '</div>';
    });
    if (far.length) {
      html += '<div class="wu-cap">服外 · 与基准人物无连通关系</div><div class="wu-row">' +
        _wuCard({ title: '族人', members: far, fl: fuLevel(null), gender: 'far' }) + '</div>';
    }
    $('fuBody').innerHTML = html;
    $('fuBody').querySelectorAll('.wu-card').forEach(function (card) {
      card.addEventListener('click', function (ev) {
        var chip = ev.target.closest('[data-mid]');
        if (chip) {
          closeSheet('fuMask');
          openMember(chip.getAttribute('data-mid'));
          return;
        }
        var ids = card.getAttribute('data-ids').split(',');
        if (ids.length === 1) {
          closeSheet('fuMask');
          openMember(ids[0]); // 复用成员详情弹层，可继续看称呼/编辑
          return;
        }
        card.classList.toggle('exp'); // 多人卡片：展开/收起成员名单
      });
    });
    openSheet('fuMask');
  }

  // 弹层动作按钮守卫：开层后 350ms 内忽略点击（双保险，防任何来源的合成点击穿透到按钮上）
  var sheetOpenedAt = 0;

  function openMember(id) {
    var p = S.get(id);
    if (!p) return;
    // 去抖：pointerup+click 双路径/快速连点都可能重复调用，同成员 400ms 内只开一次
    var now = Date.now();
    if (lastOpen.id === id && now - lastOpen.t < 400) return;
    lastOpen = { id: id, t: now };
    quickCtx = null; // 离开快速编辑态（正常详情/重入均重置）
    treeState.selId = id;
    document.querySelectorAll('.tnode.sel').forEach(function (el) { el.classList.remove('sel'); });
    var selNode = document.querySelector('.tnode[data-id="' + id + '"]');
    if (selNode) selNode.classList.add('sel');

    var centerId = S.CENTER();
    var kin = S.kinship(centerId, id);
    var kinLoc = S.kinLocal ? S.kinLocal(kin) : '';
    var kinShow = kinLoc ? kin + '（' + kinLoc + '）' : kin; // 追加济宁微山当地称呼
    var tags = [genderCN(p)];
    if (p.birth) tags.push('生日 ' + p.birth.replace(/-/g, '.'));
    if (ageOf(p)) tags.push(ageOf(p));
    if (p.order) tags.push('排行' + orderCN(p.order));
    var rows = '<div class="m-info-row"><span class="ir-label">姓名</span><span class="ir-val">' + esc(p.name) + '</span></div>' +
      '<div class="m-info-row"><span class="ir-label">性别</span><span class="ir-val">' + genderCN(p) + '</span></div>' +
      '<div class="m-info-row"><span class="ir-label">世代</span><span class="ir-val">第' + genCN(S.genOf(id)) + '世 · ' + esc(kinShow) + '</span></div>' +
      (p.genWord ? '<div class="m-info-row"><span class="ir-label">辈分字</span><span class="ir-val">' + esc(p.genWord) + '</span></div>' : '') +
      '<div class="m-info-row"><span class="ir-label">生日</span><span class="ir-val">' + fmtDate(p.birth) + '</span></div>' +
      (p.death ? '<div class="m-info-row"><span class="ir-label">逝世</span><span class="ir-val">' + fmtDate(p.death) + '</span></div>' : '') +
      (p.phone ? '<div class="m-info-row"><span class="ir-label">电话</span><span class="ir-val"><a href="tel:' + esc(p.phone) + '">' + esc(p.phone) + '</a></span></div>' : '') +
      (p.note ? '<div class="m-info-row"><span class="ir-label">备注</span><span class="ir-val">' + esc(p.note) + '</span></div>' : '');

    var c = S.get(centerId);
    var canFather = !p.fatherId;
    var canMother = !p.motherId;
    var canSibling = p.fatherId || p.motherId;
    var quick =
      '<div class="quick-grid">' +
      '<button data-add="father" ' + (canFather ? '' : 'disabled') + '>添加父亲</button>' +
      '<button data-add="mother" ' + (canMother ? '' : 'disabled') + '>添加母亲</button>' +
      '<button data-add="spouse">添加配偶</button>' +
      '<button data-add="child">添加子女</button>' +
      '<button data-add="sibling" ' + (canSibling ? '' : 'disabled') + '>添加兄弟姐妹</button>' +
      '</div>';

    var selfBtn = id === centerId ? '' : '<button data-act="center"><span class="ag-icon">🎯</span>设为中心</button>';
    var acts =
      '<div class="act-grid">' +
      '<button data-act="quickedit"><span class="ag-icon">⚡</span>快速编辑</button>' +
      '<button data-act="edit"><span class="ag-icon">✏️</span>编辑</button>' +
      selfBtn +
      '<button data-act="branch"><span class="ag-icon">🌿</span>仅看此支</button>' +
      '<button data-act="delete" class="danger"><span class="ag-icon">🗑</span>删除</button>' +
      '</div>';

    var album = Array.isArray(p.album) ? p.album : [];
    var albumHTML = album.length
      ? '<div class="m-sec-title">生活相册（' + album.length + '/' + ALBUM_MAX + '）</div>' +
        '<div class="m-album-grid">' +
        album.map(function (src, i) {
          return '<span class="m-album-thumb" data-album-idx="' + i + '"><img src="' + src + '" alt=""></span>';
        }).join('') +
        '</div>'
      : '';

    $('memberBody').innerHTML =
      '<div class="m-head ' + p.gender + (p.death ? ' dead' : '') + '">' +
      '<span class="m-avatar' + (p.photo ? ' av-big' : '') + '" id="mAvatar">' + avInner(p) + '</span>' +
      '<div><div class="m-name-row"><span class="m-name">' + esc(p.name) + '</span>' +
      (id === centerId ? '' : '<span class="m-kin">' + esc(kinShow) + '</span>') +
      (id === centerId ? '<span class="m-kin" style="background:var(--primary-soft);color:var(--primary-deep)">视图中心</span>' : '') +
      '</div><div class="m-tags">' + tags.map(function (t) { return '<span>' + esc(t) + '</span>'; }).join('') + '</div></div>' +
      '</div>' +
      '<div class="m-info">' + rows + '</div>' +
      albumHTML +
      '<div class="m-sec-title">操作</div>' + acts +
      '<div class="m-sec-title">开枝散叶 · 添加亲人</div>' + quick;

    var body = $('memberBody');
    body.querySelectorAll('[data-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (Date.now() - sheetOpenedAt < 350) return; // 开层瞬间的穿透点击直接丢弃
        var act = b.dataset.act;
        if (act === 'quickedit') {
          openQuickEdit(id); // 同一弹层内切换为快速编辑，不关弹窗
        } else if (act === 'edit') {
          closeSheet('memberMask');
          openForm({ mode: 'edit', targetId: id });
        } else if (act === 'center') {
          S.setCenter(id);
          closeSheet('memberMask');
          renderCurrent();
          toast('已以「' + p.name + '」为本设备视图中心');
        } else if (act === 'branch') {
          treeState.branchRoot = id;
          treeState.filter = 'all';
          syncFilterTabs();
          closeSheet('memberMask');
          switchView('tree');
          toast('仅显示「' + p.name + '」的后代分支');
        } else if (act === 'delete') {
          closeSheet('memberMask');
          showConfirm('删除成员', '确定删除「' + p.name + '」吗？其关联的亲属关系将一并移除。', '删除', function () {
            S.remove(id);
            treeState.selId = '';
            renderCurrent();
            toast('已删除');
          });
        }
      });
    });
    body.querySelectorAll('[data-add]').forEach(function (b) {
      b.addEventListener('click', function () {
        closeSheet('memberMask');
        openForm({ mode: 'add', rel: b.dataset.add, targetId: id });
      });
    });
    var mav = $('mAvatar');
    if (mav && p.photo) mav.addEventListener('click', function () {
      window.XJImgViewer.open([{ dataUrl: p.photo, name: p.name, category: '头像' }]);
    });
    body.querySelectorAll('[data-album-idx]').forEach(function (t) {
      t.addEventListener('click', function () {
        var i = parseInt(t.dataset.albumIdx, 10);
        window.XJImgViewer.open(album.map(function (src) {
          return { dataUrl: src, name: p.name, category: '生活相册' };
        }), i);
      });
    });
    openSheet('memberMask');
    sheetOpenedAt = Date.now(); // 守卫起点：350ms 内的动作按钮点击视为开层穿透
  }

  /* ================= 快速编辑（成员弹层内联，v1.5.0） =================
   * 在成员详情弹层内直接修改常用资料：头像/姓名/辈分字/性别/排行/生卒/电话/备注/
   * 快捷亲属关系（父亲/母亲/配偶的选择与解除）。草稿态保存于 quickCtx，仅点「保存」落盘；
   * 有未保存修改时关闭弹层需确认。选择亲属复用 centerMask 弹层作成员选择器。
   */
  var quickCtx = null; // 快速编辑草稿：{ id, dirty, gender, photo, fatherId, motherId, spouseIds[] }

  // dirty 跟踪：输入类控件走 input/change 委托（memberBody 仅在快速编辑时含输入控件），点击类操作在各 handler 内标记
  $('memberBody').addEventListener('input', function () { if (quickCtx) quickCtx.dirty = true; });
  $('memberBody').addEventListener('change', function () { if (quickCtx) quickCtx.dirty = true; });

  function openQuickEdit(id) {
    var p = S.get(id);
    if (!p) return;
    // 重入（如关系选择/解除后重绘）：沿用现有草稿，避免丢正在输入的文本
    if (!(quickCtx && quickCtx.id === id)) {
      quickCtx = {
        id: id,
        dirty: false,
        gender: p.gender,
        photo: p.photo || '',
        fatherId: p.fatherId || '',
        motherId: p.motherId || '',
        spouseIds: (p.spouseIds || []).filter(function (sid) { return !!S.get(sid); }),
        spBefore: (p.spouseIds || []).slice(), // 编辑前配偶快照，保存时做解除方向差集
        draft: {
          name: p.name,
          genWord: p.genWord || '',
          order: p.order || 1,
          birth: p.birth || '',
          death: p.death === DEATH_UNKNOWN ? '' : (p.death || ''),
          dead: !!p.death, // 已故（含日期不详占位）
          phone: p.phone || '',
          note: p.note || ''
        }
      };
    }
    renderQuickEdit();
  }

  // 关系改动重绘前，把当前输入框值收进草稿，防止重绘丢字
  function collectQuickDraft() {
    if (!quickCtx) return;
    function val(elId) { var el = $(elId); return el ? el.value : ''; }
    quickCtx.draft.name = val('fqName');
    quickCtx.draft.genWord = val('fqGenWord');
    quickCtx.draft.order = val('fqOrder');
    quickCtx.draft.birth = val('fqBirth');
    quickCtx.draft.death = val('fqDeath');
    var dk = $('fqDeadUnknown');
    quickCtx.draft.dead = dk ? dk.checked : false;
    quickCtx.draft.phone = val('fqPhone');
    quickCtx.draft.note = val('fqNote');
  }

  function renderQuickEdit() {
    var d = quickCtx.draft;
    var relRow = function (label, pid, pickKey) {
      var q = pid ? S.get(pid) : null;
      return '<div class="qe-rel-row"><span class="ir-label">' + label + '</span>' +
        '<span class="qe-rel-name">' + (q ? esc(q.name) : '<i class="qe-rel-none">未设置</i>') + '</span>' +
        '<button type="button" class="qe-rel-op" data-qrel="' + pickKey + '-pick">选择</button>' +
        (q ? '<button type="button" class="qe-rel-op del" data-qrel="' + pickKey + '-clear">清除</button>' : '') +
        '</div>';
    };
    var spouseRows = quickCtx.spouseIds.map(function (sid, i) {
      var q = S.get(sid);
      return '<div class="qe-rel-row"><span class="ir-label">配偶' + (i + 1) + '</span>' +
        '<span class="qe-rel-name">' + esc(q ? q.name : '') + '</span>' +
        '<button type="button" class="qe-rel-op del" data-qrel="spouse-del" data-sid="' + esc(sid) + '">解除</button>' +
        '</div>';
    }).join('');
    var spouseAdd = '<div class="qe-rel-row"><span class="ir-label">配偶</span>' +
      '<span class="qe-rel-name"><i class="qe-rel-none">' + (quickCtx.spouseIds.length ? '再添加一位' : '未设置') + '</i></span>' +
      '<button type="button" class="qe-rel-op" data-qrel="spouse-pick">选择</button></div>';

    $('memberBody').innerHTML =
      '<div class="f-title">快速编辑</div>' +
      '<div class="f-sub">在弹层内直接修改常用资料，点「保存」生效</div>' +
      '<div class="qe-avatar-row">' +
      '<span class="qe-avatar" id="fqAvatar"></span>' +
      '<div class="f-photo-info"><b>头像</b>点击头像更换（自动居中裁方压缩）' +
      '<button type="button" class="qe-avatar-del" id="fqAvatarDel">移除头像</button></div>' +
      '</div>' +
      '<div class="f-field"><label>姓名 *</label><input class="f-input" id="fqName" maxlength="20" value="' + esc(d.name) + '" placeholder="请输入姓名"></div>' +
      '<div class="f-row">' +
      '<div class="f-field"><label>辈分字</label><input class="f-input" id="fqGenWord" maxlength="4" value="' + esc(d.genWord) + '" placeholder="如：恒（选填）"></div>' +
      '<div class="f-field"><label>性别</label><div class="f-seg" id="fqGender">' +
      '<button type="button" data-g="male" class="' + (quickCtx.gender !== 'female' ? 'on male-on' : '') + '">男</button>' +
      '<button type="button" data-g="female" class="' + (quickCtx.gender === 'female' ? 'on female-on' : '') + '">女</button>' +
      '</div></div>' +
      '</div>' +
      '<div class="f-row">' +
      '<div class="f-field"><label>排行（同辈）</label><select class="f-input" id="fqOrder">' + orderOptions(d.order) + '</select></div>' +
      '<div class="f-field"><label>出生日期</label><input class="f-input" id="fqBirth" type="date" value="' + esc(d.birth) + '"></div>' +
      '</div>' +
      '<div class="f-field"><label>逝世日期</label>' +
      '<input class="f-input" id="fqDeath" type="date" value="' + esc(d.death) + '">' +
      '<label class="f-dead-unknown"><input type="checkbox" id="fqDeadUnknown"' + (d.dead ? ' checked' : '') + '>已故（不填日期 = 日期不详）</label></div>' +
      '<div class="f-field"><label>联系电话</label><input class="f-input" id="fqPhone" type="tel" maxlength="20" value="' + esc(d.phone) + '" placeholder="选填"></div>' +
      '<div class="f-field"><label>备注</label><textarea class="f-textarea" id="fqNote" maxlength="100" placeholder="籍贯、职业、迁居等（选填）">' + esc(d.note) + '</textarea></div>' +
      '<div class="m-sec-title">亲属关系（快捷编辑）</div>' +
      relRow('父亲', quickCtx.fatherId, 'father') +
      relRow('母亲', quickCtx.motherId, 'mother') +
      spouseRows + spouseAdd +
      '<div class="qe-btns"><button type="button" class="btn" id="fqCancel">取消</button>' +
      '<button type="button" class="btn primary" id="fqSave">保存</button></div>';

    updateQuickAvatar();

    $('fqAvatar').addEventListener('click', function () {
      pickPhoto(function (dataUrl) {
        if (!quickCtx) return;
        quickCtx.photo = dataUrl;
        quickCtx.dirty = true;
        updateQuickAvatar();
        toast('头像已更换，保存后生效');
      });
    });
    $('fqAvatarDel').addEventListener('click', function () {
      if (!quickCtx || !quickCtx.photo) return;
      quickCtx.photo = '';
      quickCtx.dirty = true;
      updateQuickAvatar();
    });
    $('fqGender').querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!quickCtx) return;
        quickCtx.gender = b.dataset.g;
        quickCtx.dirty = true;
        $('fqGender').querySelectorAll('button').forEach(function (x) { x.classList.remove('on', 'male-on', 'female-on'); });
        b.classList.add('on', quickCtx.gender === 'female' ? 'female-on' : 'male-on');
      });
    });
    // 已故勾选与完整表单一致：勾选后日期仍可编辑（不填=日期不详），取消勾选清空日期
    var fqDead = $('fqDeadUnknown');
    function syncQuickDeath() {
      if (!fqDead.checked) $('fqDeath').value = '';
    }
    fqDead.addEventListener('change', syncQuickDeath);
    $('fqDeath').addEventListener('change', function () {
      if ($('fqDeath').value) fqDead.checked = true;
    });

    $('memberBody').querySelectorAll('[data-qrel]').forEach(function (b) {
      b.addEventListener('click', function () {
        handleQuickRel(b.dataset.qrel, b.dataset.sid || '');
      });
    });

    $('fqCancel').addEventListener('click', function () {
      var done = function () { quickCtx = null; openMember(id); }; // 取消不落盘，回到详情视图
      if (quickCtx && quickCtx.dirty) {
        showConfirm('放弃修改？', '快速编辑有未保存的修改，取消后将丢弃。', '放弃修改', done);
      } else {
        done();
      }
    });
    $('fqSave').addEventListener('click', saveQuickEdit);
  }

  function updateQuickAvatar() {
    var el = $('fqAvatar');
    if (!el) return;
    var has = quickCtx && quickCtx.photo;
    el.innerHTML = (has ? '<img class="ph-img" src="' + quickCtx.photo + '" alt="">' : '👤') + '<i class="qe-cam">📷</i>';
    var del = $('fqAvatarDel');
    if (del) del.style.display = has ? '' : 'none';
  }

  // 快捷亲属关系操作：pick 弹成员选择器（带冲突过滤），clear/del 直接改草稿（保存时统一落盘）
  function handleQuickRel(op, sid) {
    if (!quickCtx) return;
    var id = quickCtx.id;
    if (op === 'father-pick' || op === 'mother-pick') {
      var wantMale = op === 'father-pick';
      var desc = S.descendantsOf(id); // 含本人：候选排除自己与全部后代，防止把自己/晚辈设为父辈形成环路
      openMemberPicker(wantMale ? '选择父亲' : '选择母亲', '仅限' + (wantMale ? '男性' : '女性') + '成员，已排除本人与后代',
        function (c) {
          return (wantMale ? c.gender !== 'female' : c.gender === 'female') &&
            !desc[c.id] &&
            c.id !== (wantMale ? quickCtx.fatherId : quickCtx.motherId);
        },
        function (q) {
          if (!quickCtx) return;
          collectQuickDraft();
          if (wantMale) quickCtx.fatherId = q.id; else quickCtx.motherId = q.id;
          quickCtx.dirty = true;
          renderQuickEdit();
          toast('已选「' + q.name + '」，保存后生效');
        });
      return;
    }
    if (op === 'father-clear') { collectQuickDraft(); quickCtx.fatherId = ''; quickCtx.dirty = true; renderQuickEdit(); return; }
    if (op === 'mother-clear') { collectQuickDraft(); quickCtx.motherId = ''; quickCtx.dirty = true; renderQuickEdit(); return; }
    if (op === 'spouse-del') {
      collectQuickDraft();
      quickCtx.spouseIds = quickCtx.spouseIds.filter(function (x) { return x !== sid; });
      quickCtx.dirty = true;
      renderQuickEdit();
      return;
    }
    if (op === 'spouse-pick') {
      var childIds = {};
      S.childrenOf(id).forEach(function (c) { childIds[c.id] = true; });
      openMemberPicker('选择配偶', '已排除本人、父母、子女与现有配偶',
        function (c) {
          return c.id !== id &&
            c.id !== quickCtx.fatherId && c.id !== quickCtx.motherId &&
            !childIds[c.id] && quickCtx.spouseIds.indexOf(c.id) < 0;
        },
        function (q) {
          if (!quickCtx) return;
          collectQuickDraft();
          quickCtx.spouseIds.push(q.id);
          quickCtx.dirty = true;
          renderQuickEdit();
          toast('已选「' + q.name + '」，保存后生效');
        });
    }
  }

  // 保存快速编辑：草稿校验 → 更新成员 → 配偶关系双向同步 → 全视图刷新 → 回到详情
  function saveQuickEdit() {
    if (!quickCtx) return;
    var id = quickCtx.id;
    var name = $('fqName').value.trim();
    if (!name) { toast('请填写姓名'); return; }
    var birth = $('fqBirth').value || '';
    var death = $('fqDeath').value || ($('fqDeadUnknown').checked ? DEATH_UNKNOWN : '');
    if (birth && death && death !== DEATH_UNKNOWN && death < birth) { toast('逝世日期不能早于出生日期'); return; }
    // 关系冲突兜底（选择器已过滤，此处防草稿期间数据变动）：
    var desc = S.descendantsOf(id);
    if (quickCtx.fatherId && desc[quickCtx.fatherId]) { toast('不能把自己或后代设为父亲'); return; }
    if (quickCtx.motherId && desc[quickCtx.motherId]) { toast('不能把自己或后代设为母亲'); return; }
    if (quickCtx.fatherId === quickCtx.motherId && quickCtx.fatherId) { toast('父母不能是同一人'); return; }

    var doSave = function () {
      var before = quickCtx.spBefore;
      var newSpouses = quickCtx.spouseIds.filter(function (sid) { return !!S.get(sid); });
      S.update(id, {
        name: name,
        gender: quickCtx.gender,
        genWord: $('fqGenWord').value.trim(),
        birth: birth,
        death: death,
        phone: $('fqPhone').value.trim(),
        order: Math.max(1, parseInt($('fqOrder').value, 10) || 1),
        note: $('fqNote').value.trim(),
        photo: quickCtx.photo,
        fatherId: quickCtx.fatherId,
        motherId: quickCtx.motherId,
        spouseIds: newSpouses
      });
      // 配偶关系双向同步（与 linkSpouse 语义一致）：新增方向补对方的反向链接
      newSpouses.forEach(function (sid) {
        var o = S.get(sid);
        if (o && o.spouseIds.indexOf(id) < 0) S.update(sid, { spouseIds: o.spouseIds.concat(id) });
      });
      // 解除方向：编辑前在册、保存后不在册 → 清对方的反向链接，保持数据对称
      before.forEach(function (sid) {
        if (newSpouses.indexOf(sid) >= 0 || !S.get(sid)) return;
        var o = S.get(sid);
        if (o && o.spouseIds.indexOf(id) >= 0) {
          S.update(sid, { spouseIds: o.spouseIds.filter(function (x) { return x !== id; }) });
        }
      });
      // 父母都在册时联动二人配偶关系（与表单流程一致；linkSpouse 幂等，已互为配偶则不重复写）
      if (quickCtx.fatherId && quickCtx.motherId) linkSpouse(quickCtx.fatherId, quickCtx.motherId);
      quickCtx = null;
      refreshViewsAfterEdit();
      openMember(id); // 回到详情视图（详情/图谱/称呼等随渲染取最新数据）
      toast('已保存');
    };

    var dup = S.all().some(function (q) { return q.id !== id && q.name === name; });
    if (dup) {
      showConfirm('存在同名成员', '家族中已有叫「' + name + '」的成员。仍要保存吗？', '仍要保存', doSave);
    } else {
      doSave();
    }
  }

  // 成员数据变化后的统一刷新：当前视图 + 搜索结果 + 五服表（各自若处于打开状态）
  function refreshViewsAfterEdit() {
    renderCurrent();
    if ($('searchMask').classList.contains('show')) renderSearch($('searchInput').value.trim());
    if ($('fuMask').classList.contains('show')) renderFuSheet();
  }

  // 通用成员选择器（复用 centerMask 弹层）：filterFn 过滤候选，选中回调 cb(person)
  function openMemberPicker(title, sub, filterFn, cb) {
    var all = S.all().filter(filterFn);
    if (!all.length) { toast('没有可选择的成员'); return; }
    var rows = all.map(function (p) {
      return '<div class="row-item ' + p.gender + (p.death ? ' dead' : '') + '" data-id="' + p.id + '">' +
        '<span class="p-avatar">' + avInner(p) + '</span>' +
        '<div class="r-main"><div class="r-name">' + esc(p.name) + '</div>' +
        '<div class="r-sub">' + genCN(S.genOf(p.id)) + '世' + (p.birth ? ' · ' + p.birth.replace(/-/g, '.') : '') + (p.genWord ? ' · ' + esc(p.genWord) + '字辈' : '') + '</div></div>' +
        '</div>';
    }).join('');
    $('centerBody').innerHTML =
      '<div class="f-title">' + esc(title) + '</div>' +
      '<div class="f-sub">' + esc(sub) + '</div>' +
      '<div class="center-list">' + rows + '</div>';
    $('centerBody').querySelectorAll('[data-id]').forEach(function (r) {
      r.addEventListener('click', function () {
        var q = S.get(r.dataset.id);
        closeSheet('centerMask');
        if (q) cb(q);
      });
    });
    openSheet('centerMask');
  }

  /* ================= 编辑 / 添加表单 ================= */

  var formCtx = null;
  var formPhotoDraft = '';  // 表单头像照片草稿（dataURL）
  var formAlbumDraft = [];  // 表单生活相册草稿（dataURL 数组，≤10）

  // 压缩照片：中心裁方 → 400px JPEG → dataURL（单张约25~40KB，随主数据进 localStorage 与备份；
  // 400px 保证成员详情放大查看时依然清晰）
  // v1.5.0 加固：格式/体积前置校验，读图与解析的每个失败分支都有明确 toast（手机端不再"点了没反应"）
  function compressPhoto(file, cb) {
    if (!file) return;
    if (file.type && file.type.indexOf('image/') !== 0) {
      toast('仅支持图片文件（JPG/PNG/WebP 等）');
      return;
    }
    if (file.size > PHOTO_MAX_BYTES) {
      toast('图片超过 ' + PHOTO_MAX_MB + 'MB 上限，请先压缩或换一张');
      return;
    }
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        var side = Math.min(img.naturalWidth, img.naturalHeight);
        if (!side) { toast('无法读取该图片'); return; }
        var c = document.createElement('canvas');
        c.width = 400; c.height = 400;
        c.getContext('2d').drawImage(img,
          (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side,
          0, 0, 400, 400);
        cb(c.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = function () { toast('照片解析失败，请换一张试试'); };
      img.src = fr.result;
    };
    fr.onerror = function () { toast('照片读取失败，请重试'); };
    try {
      fr.readAsDataURL(file);
    } catch (e) {
      toast('照片读取失败，请重试');
    }
  }

  // 照片选择统一入口：先登记回调再唤起系统相册；change 事件按 photoPickCb 分发到
  // 完整表单或快速编辑各自的草稿（v1.5.0，详情见 boot 内 #fPhotoFile 监听）
  var photoPickCb = null;
  function pickPhoto(cb) {
    var inp = $('fPhotoFile');
    inp.value = ''; // 先清空，保证连续两次选同一张图片也能触发 change
    photoPickCb = cb;
    inp.click(); // Android WebView 侧依赖 MainActivity 的 onShowFileChooser 实现，取消/不支持时无 change 事件
  }
  function updatePhotoUI() {
    var prev = $('fPhotoPrev');
    if (!prev) return;
    prev.innerHTML = formPhotoDraft ? '<img class="ph-img" src="' + formPhotoDraft + '" alt="">' : '＋';
    $('fPhotoDel').hidden = !formPhotoDraft;
  }
  function updateAlbumUI() {
    var grid = $('fAlbumGrid');
    if (!grid) return;
    $('fAlbumCount').textContent = formAlbumDraft.length + '/' + ALBUM_MAX;
    var html = formAlbumDraft.map(function (src, i) {
      return '<span class="f-album-item"><img src="' + src + '" alt="">' +
        '<button type="button" class="f-album-del" data-album-del="' + i + '">✕</button></span>';
    }).join('');
    if (formAlbumDraft.length < ALBUM_MAX) {
      html += '<button type="button" class="f-album-add" id="fAlbumAdd">＋</button>';
    }
    grid.innerHTML = html;
  }

  var REL_TITLE = {
    root: '创建第一位家人', father: '添加父亲', mother: '添加母亲',
    spouse: '添加配偶', child: '添加子女', sibling: '添加兄弟姐妹'
  };

  function openForm(ctx) {
    formCtx = ctx;
    var editing = ctx.mode === 'edit';
    var p = editing ? S.get(ctx.targetId) : null;
    formPhotoDraft = editing ? (p.photo || '') : '';
    formAlbumDraft = editing && Array.isArray(p.album) ? p.album.slice() : [];
    var wasDead = editing && !!p.death; // 有逝世日期（含日期不详占位）即视为已故
    var defaults = {
      name: editing ? p.name : '',
      gender: editing ? p.gender : guessGender(ctx.rel),
      genWord: editing ? (p.genWord || '') : '',
      birth: editing ? p.birth : '',
      death: editing ? p.death : '',
      phone: editing ? p.phone : '',
      order: editing ? (p.order || 1) : guessOrder(ctx, ctx.targetId),
      note: editing ? p.note : ''
    };

    var title = editing ? '编辑成员资料' : (REL_TITLE[ctx.rel] || '添加成员');
    var sub = '';
    if (!editing && ctx.rel !== 'root') {
      var t = S.get(ctx.targetId);
      if (t) {
        sub = '关联到「' + esc(t.name) + '」';
        if (ctx.rel === 'child') {
          var sp = S.spouseList(t);
          var mate = sp.length ? sp[0] : null;
          sub += mate ? ' · 另一位家长：' + esc(mate.name) : ' · 暂无配偶';
        }
        if (ctx.rel === 'sibling') {
          sub += ' · 共享父母';
        }
      }
    } else if (!editing) {
      sub = '第一位成员建议填入辈分最高的先祖';
    }

    $('formBody').innerHTML =
      '<div class="f-title">' + title + '</div>' +
      '<div class="f-sub">' + sub + '</div>' +
      '<div class="f-photo-row">' +
      '<span class="f-photo-prev" id="fPhotoPrev"></span>' +
      '<div class="f-photo-info"><b>头像照片</b>选填，自动居中裁方并压缩保存' +
      '<button type="button" class="f-photo-del" id="fPhotoDel" hidden>移除照片</button></div>' +
      '</div>' +
      '<div class="f-album-block">' +
      '<div class="f-album-head"><b>生活相册</b><span id="fAlbumCount"></span></div>' +
      '<div class="f-album-grid" id="fAlbumGrid"></div>' +
      '<div class="f-photo-info" style="margin-top:6px">选填，最多 10 张，压缩方式同头像</div>' +
      '</div>' +
      '<div class="f-field"><label>姓名 *</label><input class="f-input" id="fName" maxlength="20" value="' + esc(defaults.name) + '" placeholder="请输入姓名"></div>' +
      '<div class="f-row">' +
      '<div class="f-field"><label>辈分字</label><input class="f-input" id="fGenWord" maxlength="4" value="' + esc(defaults.genWord) + '" placeholder="如：恒（选填）"></div>' +
      '<div class="f-field"><label>性别</label><div class="f-seg" id="fGender">' +
      '<button data-g="male" class="' + (defaults.gender !== 'female' ? 'on male-on' : '') + '">男</button>' +
      '<button data-g="female" class="' + (defaults.gender === 'female' ? 'on female-on' : '') + '">女</button>' +
      '</div></div>' +
      '</div>' +
      '<div class="f-row">' +
      '<div class="f-field"><label>排行（同辈）</label><select class="f-input" id="fOrder">' + orderOptions(defaults.order) + '</select></div>' +
      '<div class="f-field"><label>出生日期</label><input class="f-input" id="fBirth" type="date" value="' + esc(defaults.birth) + '"></div>' +
      '</div>' +
      '<div class="f-field" id="fDeathField"><label>逝世日期</label>' +
      '<input class="f-input" id="fDeath" type="date" value="' + esc(defaults.death === DEATH_UNKNOWN ? '' : defaults.death) + '">' +
      '<label class="f-dead-unknown"><input type="checkbox" id="fDeadUnknown"' + (wasDead ? ' checked' : '') + '>已故（不填日期 = 日期不详）</label></div>' +
      '<div class="f-field"><label>联系电话</label><input class="f-input" id="fPhone" type="tel" maxlength="20" value="' + esc(defaults.phone) + '" placeholder="选填"></div>' +
      '<div class="f-field"><label>备注</label><textarea class="f-textarea" id="fNote" maxlength="100" placeholder="籍贯、职业、迁居等（选填）">' + esc(defaults.note) + '</textarea></div>' +
      '<button class="btn primary block f-submit" id="fSubmit">' + (editing ? '保存修改' : '确认添加') + '</button>';

    var gender = defaults.gender;
    $('fGender').querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        gender = b.dataset.g;
        $('fGender').querySelectorAll('button').forEach(function (x) { x.classList.remove('on', 'male-on', 'female-on'); });
        b.classList.add('on', gender === 'female' ? 'female-on' : 'male-on');
      });
    });
    updatePhotoUI();
    $('fPhotoPrev').addEventListener('click', function () {
      pickPhoto(function (dataUrl) {
        formPhotoDraft = dataUrl;
        updatePhotoUI();
      });
    });
    $('fPhotoDel').addEventListener('click', function () {
      formPhotoDraft = '';
      updatePhotoUI();
    });
    updateAlbumUI();
    $('fAlbumGrid').addEventListener('click', function (e) {
      var del = e.target.closest ? e.target.closest('[data-album-del]') : null;
      if (del) {
        formAlbumDraft.splice(parseInt(del.dataset.albumDel, 10), 1);
        updateAlbumUI();
        return;
      }
      if (e.target.closest && e.target.closest('#fAlbumAdd')) {
        $('fAlbumFile').value = '';
        $('fAlbumFile').click();
      }
    });
    var fDead = $('fDeadUnknown');
    // 已故勾选不再清日期：勾选后日期仍可编辑（不填=日期不详）；取消勾选=在世，清空日期；填日期自动勾选
    function syncDeathField() {
      if (!fDead.checked) $('fDeath').value = '';
    }
    fDead.addEventListener('change', syncDeathField);
    $('fDeath').addEventListener('change', function () {
      if ($('fDeath').value) fDead.checked = true;
    });
    $('fSubmit').addEventListener('click', function () {
      submitForm(gender);
    });
    openSheet('formMask');
    setTimeout(function () { try { $('fName').focus(); } catch (e) { } }, 300);
  }

  function guessGender(rel) {
    if (rel === 'father' || rel === 'spouse-m') return 'male';
    if (rel === 'mother') return 'female';
    return 'male';
  }
  function guessOrder(ctx, targetId) {
    if (ctx.rel === 'child' && targetId) {
      return S.childrenOf(targetId).length + 1;
    }
    if (ctx.rel === 'sibling' && targetId) {
      var t = S.get(targetId);
      if (t) return (t.order || 1) + 1;
    }
    return 1;
  }

  function submitForm(gender) {
    var name = $('fName').value.trim();
    if (!name) { toast('请填写姓名'); return; }
    var birth = $('fBirth').value || '';
    var death = $('fDeath').value || ($('fDeadUnknown').checked ? DEATH_UNKNOWN : '');
    if (birth && death && death !== DEATH_UNKNOWN && death < birth) { toast('逝世日期不能早于出生日期'); return; }
    var patch = {
      name: name,
      gender: gender,
      genWord: ($('fGenWord').value || '').trim(),
      birth: birth,
      death: death,
      phone: $('fPhone').value.trim(),
      order: Math.max(1, parseInt($('fOrder').value, 10) || 1),
      note: $('fNote').value.trim(),
      photo: formPhotoDraft,
      album: formAlbumDraft.slice()
    };

    if (formCtx.mode === 'edit') {
      S.update(formCtx.targetId, patch);
      closeSheet('formMask');
      refreshViewsAfterEdit(); // 同步刷新图谱/册谱/发现/我的 + 打开中的搜索与五服表
      toast('已保存');
      return;
    }

    var rel = formCtx.rel;
    var targetId = formCtx.targetId;
    var target = rel !== 'root' ? S.get(targetId) : null;
    if (rel !== 'root' && !target) { toast('关联成员不存在'); return; }

    var newId;
    if (rel === 'father' || rel === 'mother') {
      // 新父母的父母未知，必须留空：旧版误填 target.fatherId/motherId，
      // 会把新配偶写成「子女父/母的孩子」（如母亲 fatherId=其丈夫），形成环引用
      patch.fatherId = '';
      patch.motherId = '';
      newId = S.add(patch);
      if (rel === 'father') {
        S.update(targetId, { fatherId: newId });
        if (target.motherId) linkSpouse(newId, target.motherId);
      } else {
        S.update(targetId, { motherId: newId });
        if (target.fatherId) linkSpouse(newId, target.fatherId);
      }
    } else if (rel === 'spouse') {
      newId = S.add(patch);
      linkSpouse(targetId, newId);
    } else if (rel === 'child') {
      // 父母：目标与其配偶中异性一方
      patch.fatherId = ''; patch.motherId = '';
      var sp = S.spouseList(target);
      var mate = null;
      for (var i = 0; i < sp.length; i++) {
        if (sp[i].gender !== target.gender) { mate = sp[i]; break; }
      }
      if (target.gender === 'male') {
        patch.fatherId = targetId;
        if (mate) patch.motherId = mate.id;
      } else {
        patch.motherId = targetId;
        if (mate) patch.fatherId = mate.id;
      }
      var kids = S.childrenOf(targetId);
      patch.order = kids.length + 1;
      newId = S.add(patch);
    } else if (rel === 'sibling') {
      patch.fatherId = target.fatherId || '';
      patch.motherId = target.motherId || '';
      var sibs = S.siblingsOf(targetId);
      var maxOrder = 0;
      sibs.forEach(function (sb) { maxOrder = Math.max(maxOrder, sb.order || 1); });
      patch.order = Math.max(maxOrder + 1, target.order ? target.order + 1 : 1);
      newId = S.add(patch);
    } else {
      newId = S.add(patch);
      if (!S.CENTER()) S.setCenter(newId);
    }

    closeSheet('formMask');
    renderCurrent();
    toast('已添加「' + name + '」');
    if (currentView === 'tree' && newId) {
      setTimeout(function () { scrollToPerson(newId, true); }, 150);
    }
  }

  function linkSpouse(aId, bId) {
    var a = S.get(aId), b = S.get(bId);
    if (!a || !b) return;
    if (a.spouseIds.indexOf(bId) < 0) S.update(aId, { spouseIds: a.spouseIds.concat(bId) });
    if (b.spouseIds.indexOf(aId) < 0) S.update(bId, { spouseIds: b.spouseIds.concat(aId) });
  }

  /* ================= 搜索 ================= */

  // 宿主小家庭环境（../../js/host.js 提供的 window.XJ）才显示「返回主页」按钮
  if (typeof window.XJ !== 'undefined') {
    $('btnHome').style.display = '';
    $('btnHome').addEventListener('click', function () { location.href = '../../index.html'; });
  }

  $('btnSearch').addEventListener('click', function () {
    $('searchMask').classList.add('show');
    $('searchInput').value = '';
    renderSearch('');
    setTimeout(function () { $('searchInput').focus(); }, 250);
  });
  $('searchClose').addEventListener('click', function () {
    $('searchMask').classList.remove('show');
  });
  $('searchMask').addEventListener('click', function (e) {
    if (e.target === this) this.classList.remove('show');
  });
  $('searchInput').addEventListener('input', function () {
    renderSearch(this.value.trim());
  });

  function renderSearch(kw) {
    var box = $('searchResult');
    var all = S.all();
    if (!all.length) {
      box.innerHTML = '<div class="me-about" style="text-align:center;padding:30px 0">暂无成员数据</div>';
      return;
    }
    var list = all;
    if (kw) {
      list = all.filter(function (p) {
        // 姓名 + 辈分字 + 电话 + 备注 联合匹配（辈分字为 v1.5.0 新增，旧数据为空不影响）
        return p.name.indexOf(kw) >= 0 || (p.genWord || '').indexOf(kw) >= 0 ||
          p.phone.indexOf(kw) >= 0 || (p.note || '').indexOf(kw) >= 0;
      });
    }
    if (!list.length) {
      box.innerHTML = '<div class="me-about" style="text-align:center;padding:30px 0">未找到匹配的成员</div>';
      return;
    }
    var centerId = S.CENTER();
    box.innerHTML = list.map(function (p) {
      var cls = 'row-item ' + p.gender + (p.death ? ' dead' : '');
      var sub = genCN(S.genOf(p.id)) + '世 · ' + S.kinship(centerId, p.id) + (p.phone ? ' · ' + p.phone : '');
      return '<div class="' + cls + '" data-id="' + p.id + '">' +
        '<span class="p-avatar">' + avInner(p) + '</span>' +
        '<div class="r-main"><div class="r-name">' + esc(p.name) + '</div><div class="r-sub">' + esc(sub) + '</div></div>' +
        '<span class="mi-arrow">›</span></div>';
    }).join('');
    box.querySelectorAll('[data-id]').forEach(function (el) {
      el.addEventListener('click', function () {
        $('searchMask').classList.remove('show');
        openMember(el.dataset.id);
      });
    });
  }

  /* ================= 启动 ================= */

  window.addEventListener('resize', function () {
    if (currentView === 'tree' && treeState.layout) fitView(false);
  });

  function boot() {
    document.getElementById('dataVer').textContent = 'v' + VERSION;
    // 首次运行判定：mf_meta_v1 尚不存在才算首次。必须在 S.load() 之前读取——
    // S.load 内部会对无版本号 meta 执行 bump 并把 mf_meta_v1 写入 localStorage，之后判永远非首次
    var firstRun = false;
    try { firstRun = !localStorage.getItem('mf_meta_v1'); } catch (e) { /* 忽略 */ }
    S.load();
    S.onQuota = function () { toast('存储空间不足，建议导出备份或删除部分照片'); };
    // 头像选择 change 分发：结果交给 pickPhoto 登记的回调（完整表单 / 快速编辑各自更新草稿与预览）；
    // 未选文件（用户取消）静默返回——与系统相册取消行为一致，不打扰
    $('fPhotoFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var cb = photoPickCb;
      photoPickCb = null;
      compressPhoto(f, function (dataUrl) {
        if (cb) cb(dataUrl);
      });
    });
    $('fAlbumFile').addEventListener('change', function (e) {
      var files = Array.prototype.slice.call(e.target.files || []);
      e.target.value = '';
      if (!files.length) return;
      var room = ALBUM_MAX - formAlbumDraft.length;
      if (room <= 0) { toast('相册已满（' + ALBUM_MAX + ' 张）'); return; }
      if (files.length > room) toast('最多再添加 ' + room + ' 张，超出部分已忽略');
      files.slice(0, room).forEach(function (file) {
        compressPhoto(file, function (dataUrl) {
          formAlbumDraft.push(dataUrl);
          updateAlbumUI();
        });
      });
    });
    // 仅首次运行自动载入示例家族；已用过/清空过的设备即使数据为空也保持空，
    // 避免「清空后刷新又出现示例数据」的误会（载示例不置 clearedSinceSync，与同步逻辑互不干扰）
    // req13 修复：多端模式（宿主托管或已配置服务器）不自动载示例——示例数据被 push()
    // 拒推，用户在示例上新增的成员永远不同步，被误认为「数据丢失」；等 pollRemote
    // 采纳服务器数据即可。仅纯单机模式保留开箱体验。
    var hostedMode = false;
    try { hostedMode = !!(window.XJ || S.getServer()); } catch (e2) { /* 忽略 */ }
    if (firstRun && !S.count() && !hostedMode) {
      S.reset(S.demoData());
    }
    S.onChange = function () {
      renderHeader();
      renderCurrent();
    };
    S.initRemote(); // 多端共享：未配置服务器地址时自动静默回退本机模式
    renderHeader();
    syncFilterTabs();
    renderCurrent();
  }

  window.MF.app = { boot: boot, switchView: switchView };
  boot();
})();
