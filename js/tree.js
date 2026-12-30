/* mini-family 族谱 - 族谱树布局算法
 * 世代分横行排布，配偶卡片挂靠在血脉成员右侧，
 * 递归测量子树宽度后居中放置，输出节点坐标与连线。
 */
window.MF = window.MF || {};

(function () {
  'use strict';

  var S = MF.store;

  var CARD_W = 54;
  var CARD_H = 96;
  var COUPLE_GAP = 10;   // 夫妻间距
  var SIB_GAP = 18;      // 同级间距
  var ROW = 136;         // 世级行高

  /**
   * @param {Object} set id->person 的可见成员集合
   * @returns {{nodes:Array, links:Array, width:number, height:number, rows:Array}}
   *   nodes: {id, kind:'blood'|'spouse', x, y, w, h}
   *   links: {type:'child'|'marry', d:path}
   *   rows:  [{gen, male, female}]
   */
  function layout(set) {
    var inSet = function (id) { return !!(id && set[id]); };
    var isBlood = function (p) { return inSet(p.fatherId) || inSet(p.motherId); };

    // 1. 配偶挂靠归属：非血脉成员（集合内无父母）挂到其集合内首位配偶；
    //    双血统夫妻（双方父母均在谱内）按男系主线：妻挂靠夫单元，妻在原生家仅保留血统卡片
    var spouseAnchor = {};
    var ids = Object.keys(set);
    ids.sort(function (a, b) {
      var g = S.genOf(a) - S.genOf(b);
      if (g) return g;
      if (set[a].order !== set[b].order) return set[a].order - set[b].order;
      return a.localeCompare(b);
    });
    ids.forEach(function (id) {
      var p = set[id];
      if (!isBlood(p) || spouseAnchor[id]) return;
      (p.spouseIds || []).forEach(function (sid) {
        if (!inSet(sid) || spouseAnchor[sid]) return;
        var sp = set[sid];
        if (isBlood(sp) && p.gender === 'female' && sp.gender === 'male') spouseAnchor[id] = sid;
      });
    });
    function hostRank(id) { // 宿主优先级：血脉 > 男性 > 女性（双方均非血脉时男方作根，防互挂消失）
      var x = set[id];
      return isBlood(x) ? 3 : (x.gender !== 'female' ? 2 : 1);
    }
    ids.forEach(function (id) {
      var p = set[id];
      if (isBlood(p) || spouseAnchor[id]) return;
      var spouses = (p.spouseIds || []).filter(inSet);
      if (!spouses.length) return;
      var host = spouses[0];
      spouses.forEach(function (s) {
        if (hostRank(s) > hostRank(host) || (hostRank(s) === hostRank(host) && s < host)) host = s;
      });
      // 宿主优先级不低于自己（或同分且 id 更小）才挂靠，否则自成一单元作根
      if (host !== id && (hostRank(host) > hostRank(id) || (hostRank(host) === hostRank(id) && host < id))) {
        var hops = 0;
        while (spouseAnchor[host] && spouseAnchor[host] !== id && host !== id && hops++ < 10) host = spouseAnchor[host]; // 挂靠链追到最终宿主
        if (host !== id) spouseAnchor[id] = host; // 自挂防护：追回自己时保持根单元
      }
    });

    // 2. 构造家庭单元：{blood, spouses[], children[]}
    var units = [];
    var unitByBlood = {};
    ids.forEach(function (id) {
      var p = set[id];
      var claimed = !!spouseAnchor[id]; // 被挂靠者不单开单元（含双血统挂靠妻）
      if (claimed) return; // 作为配偶渲染，不单开单元
      var unit = { blood: p, spouses: [], children: [] };
      (p.spouseIds || []).forEach(function (sid) {
        if (inSet(sid) && spouseAnchor[sid] === id) unit.spouses.push(set[sid]);
      });
      units.push(unit);
      unitByBlood[id] = unit;
    });

    // 3. 父子关系：孩子的父母任一在本单元成员中
    var childOwner = {}; // childId -> unit，保证唯一归属
    units.forEach(function (unit) {
      var members = [unit.blood].concat(unit.spouses);
      S.all().forEach(function (c) {
        if (!set[c.id] || childOwner[c.id]) return;
        if (!isBlood(c)) return;
        var hit = members.some(function (m) {
          return c.fatherId === m.id || c.motherId === m.id;
        });
        if (hit) { childOwner[c.id] = unit; }
      });
    });
    Object.keys(childOwner).forEach(function (cid) {
      childOwner[cid].children.push(set[cid]);
    });

    // 4. 递归测量与放置
    function unitWidth(u) {
      return CARD_W * (1 + u.spouses.length) + COUPLE_GAP * u.spouses.length;
    }
    var guard = 0;
    function measure(u) {
      if (++guard > 5000) { u.span = unitWidth(u); return u.span; }
      var w = unitWidth(u);
      if (!u.children.length) { u.span = w; return w; }
      var sum = 0;
      u.children.forEach(function (c, i) {
        if (i) sum += SIB_GAP;
        var cu = unitByBlood[c.id];
        sum += cu ? measure(cu) : CARD_W; // 挂靠方血叶：仅占一张卡片宽
      });
      u.span = Math.max(w, sum);
      return u.span;
    }
    function place(u, left, trail) {
      trail = trail || {};
      if (trail[u.blood.id]) return; // 环引用数据防重入
      trail[u.blood.id] = true;
      placed[u.blood.id] = true;
      var w = unitWidth(u);
      u.x = left + (u.span - w) / 2;
      // 姻亲户主（外姓入谱，无父母记录）世代恒为 1，而其孩子按血脉排在第 6~8 世，
      // 单元若按自身世代落首行会产生纵贯全图的超长连线——对齐到「最高孩子世代 - 1」行；
      // 正常家庭孩子世代恰为自身 +1，此规则不改变任何既有摆放
      var maxChildGen = 0;
      u.children.forEach(function (c) {
        var cu = unitByBlood[c.id];
        var cg = S.genOf(cu ? cu.blood.id : c.id);
        if (cg > maxChildGen) maxChildGen = cg;
      });
      u.alignLift = maxChildGen - 1 > S.genOf(u.blood.id); // 世代被提升的姻亲户（如卜宪磊/孙印伦/郑作民）
      if (!trail.mark) trail.mark = u.alignLift;
      u.lifted = !!trail.mark; // 整棵姻亲子树标记（收拢阶段整树平移）
      u.y = (Math.max(S.genOf(u.blood.id), maxChildGen - 1) - 1) * ROW;
      var cx = left;
      u.children.forEach(function (c) {
        var cu = unitByBlood[c.id];
        if (!cu) { leafX[c.id] = cx + CARD_W / 2; cx += CARD_W + SIB_GAP; return; } // 挂靠方血叶占位
        place(cu, cx, trail);
        cx += cu.span + SIB_GAP;
      });
    }

    var roots = units.filter(function (u) { return !isBlood(u.blood); });
    if (!roots.length && units.length) roots = [units[0]];
    var leafX = {}; // 挂靠方血叶卡片水平位置（place 阶段记录）
    var placed = {}; // 已放置单元（环引用等异常数据防重复/漏放置）
    var cursor = 0;
    function measureAndPlace(u) {
      if (placed[u.blood.id]) return;
      measure(u);
      place(u, cursor);
      cursor += u.span + SIB_GAP * 2;
    }
    roots.forEach(measureAndPlace);
    // 兜底：异常数据（如父/母环引用）可能让部分单元不属任何根子树，逐个补根放置，
    // 防止未放置单元坐标为 NaN 导致画布宽度 NaN、缩放卡死
    units.forEach(measureAndPlace);

    // 4.5 姻亲子树收拢：世代提升的姻亲户（郑/孙/卜家）按根流分配会落在整图最左侧，
    //     视觉上孤悬主册之外——整棵子树平移到主册所在行的左边界，同多组自右向左依次排开
    var rowEdge = {};
    units.forEach(function (u) {
      if (u.lifted) return;
      var row = Math.round(u.y / ROW);
      if (rowEdge[row] === undefined || u.x < rowEdge[row]) rowEdge[row] = u.x;
    });
    units.filter(function (u) { return u.alignLift; }).sort(function (a, b) {
      return b.span - a.span;
    }).forEach(function (r) {
      var row = Math.round(r.y / ROW);
      if (rowEdge[row] === undefined || r.x >= rowEdge[row]) return; // 已在主册带内，无需收拢
      var dx = rowEdge[row] - SIB_GAP * 2 - (r.x + r.span);
      (function walk(u) {
        u.x += dx;
        u.children.forEach(function (c) {
          var cu = unitByBlood[c.id];
          if (!cu) { if (leafX[c.id] !== undefined) leafX[c.id] += dx; }
          else walk(cu);
        });
      })(r);
      rowEdge[row] = r.x; // walk 已含根自身，r.x 即新位置；下一组继续向左排
    });

    // 5. 输出节点与连线
    var nodes = [];
    var links = [];
    var maxX = 0, maxY = 0;
    var leafCard = {};   // 挂靠方血叶（原生家本人卡）位置：id -> {x,y} 卡中心
    var coupleSlot = {}; // 婚配单元中本人配偶卡位置：id -> {x,y} 卡中心

    units.forEach(function (u) {
      var bw = CARD_W;
      nodes.push({ id: u.blood.id, kind: 'blood', x: u.x, y: u.y, w: CARD_W, h: CARD_H });
      var groupW = unitWidth(u);
      u.spouses.forEach(function (sp, i) {
        nodes.push({ id: sp.id, kind: 'spouse', x: u.x + CARD_W + COUPLE_GAP + i * (CARD_W + COUPLE_GAP), y: u.y, w: CARD_W, h: CARD_H });
        var x1 = u.x + CARD_W, x2 = u.x + CARD_W + COUPLE_GAP + i * (CARD_W + COUPLE_GAP);
        var midY = u.y + CARD_H / 2;
        links.push({ type: 'marry', d: 'M' + x1 + ' ' + midY + ' H' + x2 });
        coupleSlot[sp.id] = { x: x2 + CARD_W / 2, y: midY };
      });
      maxX = Math.max(maxX, u.x + groupW);
      maxY = Math.max(maxY, u.y + CARD_H);

      if (u.children.length) {
        var ax = u.x + groupW / 2;             // 夫妻组中心
        var ay = u.y + CARD_H;
        u.children.forEach(function (c) {
          var cu = unitByBlood[c.id];
          var cx, cy;
          if (cu) { cx = cu.x + CARD_W / 2; cy = cu.y; }         // 孩子血脉卡中心
          else {   // 挂靠方血叶：无单元，输出本人卡片节点
            cx = leafX[c.id]; cy = (S.genOf(c.id) - 1) * ROW;
            nodes.push({ id: c.id, kind: 'blood', x: cx - CARD_W / 2, y: cy, w: CARD_W, h: CARD_H });
            leafCard[c.id] = { x: cx, y: cy + CARD_H / 2 };
            maxX = Math.max(maxX, cx + CARD_W / 2);
            maxY = Math.max(maxY, cy + CARD_H);
          }
          if (cy <= ay) return;                // 数据异常时跳过连线
          var mid = ay + Math.min(20, (cy - ay) / 2);
          links.push({ type: 'child', d: 'M' + ax + ' ' + ay + ' V' + mid + ' H' + cx + ' V' + cy });
        });
      }
    });

    // 5.5 跨树婚姻联动线：双血统成员在原生家是孤立血叶、在婚配单元是配偶卡，
    //     两卡之间画淡粉虚线，直观呈现两家联姻（如段家树 ↔ 朱家树的段夫珍）
    Object.keys(spouseAnchor).forEach(function (id) {
      if (!isBlood(set[id])) return;
      var a = leafCard[id], b = coupleSlot[id];
      if (!a || !b) return;
      var dx = b.x - a.x;
      if (Math.abs(dx) <= CARD_W * 2) return; // 同树内相邻挂靠不画
      var x1 = a.x + (dx > 0 ? CARD_W / 2 : -CARD_W / 2);
      var x2 = b.x + (dx > 0 ? -CARD_W / 2 : CARD_W / 2);
      var c1 = x1 + dx * 0.35, c2 = x2 - dx * 0.35;
      links.push({ type: 'marry-x', d: 'M' + x1 + ' ' + a.y + ' C' + c1 + ' ' + a.y + ' ' + c2 + ' ' + b.y + ' ' + x2 + ' ' + b.y });
    });

    // 6. 世代行统计（按可见集合）
    var rowMap = {};
    ids.forEach(function (id) {
      var g = S.genOf(id);
      if (!rowMap[g]) rowMap[g] = { gen: g, male: 0, female: 0 };
      if (set[id].gender === 'female') rowMap[g].female++; else rowMap[g].male++;
    });
    var rows = Object.keys(rowMap).map(Number).sort(function (a, b) { return a - b; })
      .map(function (g) { return rowMap[g]; });

    return {
      nodes: nodes,
      links: links,
      width: Math.max(maxX, CARD_W),
      height: Math.max(maxY, CARD_H),
      rows: rows
    };
  }

  MF.treeLayout = layout;
  MF.treeConst = { CARD_W: CARD_W, CARD_H: CARD_H, ROW: ROW };
})();
