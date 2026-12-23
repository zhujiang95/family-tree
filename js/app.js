/* mini-family 族谱 - 应用入口与交互
 * 视图：树谱(拖拽/缩放/筛选) · 册谱 · 发现 · 我的
 * 弹层：成员详情 / 编辑表单 / 搜索 / 确认框 / Toast
 * 备份导出：AndroidBridge.saveBackup(json, fileName)
 */
(function () {
  'use strict';

  var S = MF.store;
  var VERSION = '1.3.0';
  var ALBUM_MAX = 10;               // 生活相册上限（与 store.js 保持一致）
  var DEATH_UNKNOWN = '0000-00-00'; // 已故但日期不详的占位值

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
      var stroke = lk.type === 'marry' ? '#c8bfa9' : '#b7c9bd';
      var w = lk.type === 'marry' ? 1.4 : 1.6;
      var dash = lk.type === 'marry' ? ' stroke-dasharray="4 3"' : '';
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
      return '<div class="' + cls + '" data-id="' + n.id + '" style="left:' + n.x + 'px;top:' + n.y + 'px" title="' + esc(p.name) + '">' +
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
    $('familySub').textContent = S.data.familyName || '未命名家族';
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
  function clampScale(s) { return Math.max(0.3, Math.min(2.5, s)); }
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
    if (wasTap && downNode) {
      openMember(downNode.dataset.id);
    }
    downNode = null;
  }
  vp.addEventListener('pointerup', pointerDone);
  vp.addEventListener('pointercancel', pointerDone);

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
    function chip(p, genTag) {
      var cls = 'bchip ' + p.gender + (p.death ? ' dead' : '');
      var gen = genTag ? '<span class="b-gen">' + genCN(S.genOf(p.id)) + '世</span>' : '';
      return '<span class="' + cls + '" data-id="' + p.id + '"><span class="b-avatar">' + avInner(p) + '</span><span class="b-name">' + esc(p.name) + '</span>' + gen + '</span>';
    }
    function unitHTML(p, visited, depth) {
      if (visited[p.id]) return '';
      visited[p.id] = true;
      var spouses = S.spouseList(p).filter(function (sp) { return !visited[sp.id] && !isBlood(sp); });
      spouses.forEach(function (sp) { visited[sp.id] = true; });
      var kids = S.childrenOf(p.id).filter(function (k) { return !visited[k.id]; });
      var row = chip(p, depth === 0);
      spouses.forEach(function (sp) { row += '<span class="b-marry">❤</span>' + chip(sp, false); });
      var childHTML = kids.map(function (k) { return unitHTML(k, visited, depth + 1); }).join('');
      return '<div class="book-unit"><div class="book-row">' + row + '</div>' +
        (childHTML ? '<div class="book-children">' + childHTML + '</div>' : '') + '</div>';
    }
    var visited = {};
    var body = '';
    all.filter(function (p) { return !isBlood(p); }).forEach(function (p) {
      if (visited[p.id]) return;
      body += unitHTML(p, visited, 0);
    });

    wrap.innerHTML =
      '<div class="book">' +
      '<div class="book-title">' + esc(S.data.familyName) + '族谱</div>' +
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
      '<text x="38" y="43" text-anchor="middle" font-size="15" font-weight="700" fill="#2e2a22">' + st.total + '</text>' +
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
      '<div class="me-item"><span class="mi-icon">🏡</span>' +
      '<input class="me-input" id="familyNameInput" value="' + esc(S.data.familyName) + '" placeholder="家族姓氏，如：朱氏">' +
      '<button class="btn sm primary" id="saveFamilyName">保存</button></div>' +
      '<div class="me-item"><span class="mi-icon">👥</span><div class="mi-main">成员规模<div class="mi-sub">' + st.total + ' 人 · ' + st.gens + ' 世 · 男 ' + st.male + ' 女 ' + st.female + '</div></div></div>' +
      '<div class="me-item"><span class="mi-icon">🎯</span><div class="mi-main">视图中心<div class="mi-sub">' + esc((S.get(S.CENTER()) || { name: '—' }).name) + ' · 在成员详情中可「设为中心」</div></div></div>' +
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
      '备份文件命名：日期_版本号.json<br>' +
      'APK 端备份写入应用私有目录 bak/ 文件夹</div>' +
      '</div>';

    $('saveFamilyName').addEventListener('click', function () {
      var v = $('familyNameInput').value.trim();
      if (!v) { toast('家族名称不能为空'); return; }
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
    root.querySelectorAll('[data-id]').forEach(function (el) {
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

  function sheetMaskClick(id) {
    $(id).addEventListener('click', function (e) {
      if (e.target === this) closeSheet(id);
    });
  }
  sheetMaskClick('memberMask');
  sheetMaskClick('formMask');

  function openMember(id) {
    var p = S.get(id);
    if (!p) return;
    treeState.selId = id;
    document.querySelectorAll('.tnode.sel').forEach(function (el) { el.classList.remove('sel'); });
    var selNode = document.querySelector('.tnode[data-id="' + id + '"]');
    if (selNode) selNode.classList.add('sel');

    var centerId = S.CENTER();
    var kin = S.kinship(centerId, id);
    var tags = [genderCN(p)];
    if (p.birth) tags.push('生日 ' + p.birth.replace(/-/g, '.'));
    if (ageOf(p)) tags.push(ageOf(p));
    if (p.order) tags.push('排行第' + p.order);
    var rows = '<div class="m-info-row"><span class="ir-label">姓名</span><span class="ir-val">' + esc(p.name) + '</span></div>' +
      '<div class="m-info-row"><span class="ir-label">性别</span><span class="ir-val">' + genderCN(p) + '</span></div>' +
      '<div class="m-info-row"><span class="ir-label">世代</span><span class="ir-val">第' + genCN(S.genOf(id)) + '世 · ' + esc(kin) + '</span></div>' +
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
      (id === centerId ? '' : '<span class="m-kin">' + esc(kin) + '</span>') +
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
        var act = b.dataset.act;
        if (act === 'edit') {
          closeSheet('memberMask');
          openForm({ mode: 'edit', targetId: id });
        } else if (act === 'center') {
          S.setCenter(id);
          closeSheet('memberMask');
          renderCurrent();
          toast('已以「' + p.name + '」为视图中心');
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
    if (mav && p.photo) mav.addEventListener('click', function () { openPhotoViewer(p.photo, p.name); });
    body.querySelectorAll('[data-album-idx]').forEach(function (t) {
      t.addEventListener('click', function () {
        var i = parseInt(t.dataset.albumIdx, 10);
        openPhotoViewer(album[i], p.name + ' · ' + (i + 1) + '/' + album.length);
      });
    });
    openSheet('memberMask');
  }

  /* ================= 编辑 / 添加表单 ================= */

  var formCtx = null;
  var formPhotoDraft = '';  // 表单头像照片草稿（dataURL）
  var formAlbumDraft = [];  // 表单生活相册草稿（dataURL 数组，≤10）

  // 压缩照片：中心裁方 → 400px JPEG → dataURL（单张约25~40KB，随主数据进 localStorage 与备份；
  // 400px 保证成员详情放大查看时依然清晰）
  function compressPhoto(file, cb) {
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
    fr.onerror = function () { toast('照片读取失败'); };
    fr.readAsDataURL(file);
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

  // 照片放大查看（全屏浮层，点击任意处关闭）
  function openPhotoViewer(src, caption) {
    $('photoBig').src = src;
    $('photoCap').textContent = caption || '';
    var m = $('photoMask');
    m.hidden = false;
    requestAnimationFrame(function () { m.classList.add('show'); });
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
    var deadUnknown = editing && p.death === DEATH_UNKNOWN;
    var defaults = {
      name: editing ? p.name : '',
      gender: editing ? p.gender : guessGender(ctx.rel),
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
      '<div class="f-field"><label>性别</label><div class="f-seg" id="fGender">' +
      '<button data-g="male" class="' + (defaults.gender !== 'female' ? 'on male-on' : '') + '">男</button>' +
      '<button data-g="female" class="' + (defaults.gender === 'female' ? 'on female-on' : '') + '">女</button>' +
      '</div></div>' +
      '<div class="f-field"><label>排行（同辈第几）</label><input class="f-input" id="fOrder" type="number" min="1" max="30" value="' + defaults.order + '"></div>' +
      '</div>' +
      '<div class="f-row">' +
      '<div class="f-field"><label>出生日期</label><input class="f-input" id="fBirth" type="date" value="' + esc(defaults.birth) + '"></div>' +
      '<div class="f-field" id="fDeathField" style="display:' + (defaults.death || !editing ? '' : '') + '"><label>逝世日期</label>' +
      '<input class="f-input" id="fDeath" type="date" value="' + esc(deadUnknown ? '' : defaults.death) + '">' +
      '<label class="f-dead-unknown"><input type="checkbox" id="fDeadUnknown"' + (deadUnknown ? ' checked' : '') + '>已故（日期不详）</label></div>' +
      '</div>' +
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
      $('fPhotoFile').value = '';
      $('fPhotoFile').click();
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
    function syncDeathField() {
      $('fDeath').disabled = fDead.checked;
      if (fDead.checked) $('fDeath').value = '';
    }
    fDead.addEventListener('change', syncDeathField);
    $('fDeath').addEventListener('change', function () {
      if ($('fDeath').value) { fDead.checked = false; syncDeathField(); }
    });
    syncDeathField();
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
      renderCurrent();
      toast('已保存');
      return;
    }

    var rel = formCtx.rel;
    var targetId = formCtx.targetId;
    var target = rel !== 'root' ? S.get(targetId) : null;
    if (rel !== 'root' && !target) { toast('关联成员不存在'); return; }

    var newId;
    if (rel === 'father' || rel === 'mother') {
      patch.fatherId = rel === 'father' ? '' : (target.fatherId || '');
      patch.motherId = rel === 'mother' ? '' : (target.motherId || '');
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
        return p.name.indexOf(kw) >= 0 || p.phone.indexOf(kw) >= 0 || (p.note || '').indexOf(kw) >= 0;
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
    $('fPhotoFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      compressPhoto(f, function (dataUrl) {
        formPhotoDraft = dataUrl;
        updatePhotoUI();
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
    $('photoMask').addEventListener('click', function () {
      var m = $('photoMask');
      m.classList.remove('show');
      setTimeout(function () { m.hidden = true; $('photoBig').src = ''; }, 220);
    });
    // 仅首次运行自动载入示例家族；已用过/清空过的设备即使数据为空也保持空，
    // 避免「清空后刷新又出现示例数据」的误会（载示例不置 clearedSinceSync，与同步逻辑互不干扰）
    if (firstRun && !S.count()) {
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
