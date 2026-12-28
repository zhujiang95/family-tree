// ===== 小家庭 · 统一 seq 同步引擎（宿主公共层） =====
// 蓝本：time-calendar js/storage.js 的 Cloud（seq 分区协议，2026-12-21 上线版）。
// 所有模块页面（同 origin）通过 <script src="../../js/sync.js"> 引入本文件，
// 用 XJSync.register('<模块前缀>.<分区名>', part) 注册分区；服务器地址统一读
// XJ.getServer()（xj_server），模块内不再各自配置。
// 分区命名约定：cal.*（时光日历）/ tree.*（小家族）/ 后续 <前缀>.*，防止互相覆盖。
window.XJSync = {
  state: { on: false, last: {}, pushTimer: null },
  parts: {},      // 分区注册表：name -> { read, write, isDirty, setDirty, isEmpty, merge? }（merge：冲突并集合并，见 poll）
  onChange: null, // 任一分区被远端更新后的回调（各页面自行指向刷新函数）

  api() {
    const s = XJ.getServer();
    return (s ? s : '') + '/api/data';
  },

  // 设置页「测试连接」：拉取一次并返回 { ok, err }
  test() {
    return fetch(this.api(), { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(remote => {
        if (remote.app && remote.app !== XJ.APP) {
          return { ok: false, err: '该地址是「' + remote.app + '」的数据服务，不能混用' };
        }
        this.state.on = true;
        return { ok: true };
      })
      .catch(err => ({ ok: false, err: (err && err.message) || '无法连接' }));
  },

  register(name, part) {
    this.parts[name] = part;
    this.state.last[name] = 0; // 0 = 尚未见过该分区的远端版本
  },

  // ---- 冲突合并辅助（仅注册了 merge 钩子的分区生效，见 poll） ----
  // 数组分区按 id 并集：本地条目优先（同 id 不覆盖），远端新增条目追加末尾。
  // 取舍：并发删除可能被对方端旧数据"复活"（无墓碑机制，家庭多端场景可接受）。
  unionById(localArr, remoteArr) {
    const L = Array.isArray(localArr) ? localArr : [];
    const R = Array.isArray(remoteArr) ? remoteArr : [];
    const seen = new Set();
    L.forEach(x => { if (x && x.id != null) seen.add(x.id); });
    const out = L.slice();
    R.forEach(x => {
      if (x && x.id != null && !seen.has(x.id)) { out.push(x); seen.add(x.id); }
    });
    return out;
  },

  // 日期键对象分区（如 cal.notes：{ 'YYYY-MM-DD': [{id,...}] }）：键并集，键内再按 id 并集
  mergeDateKeyed(localObj, remoteObj) {
    const L = (localObj && typeof localObj === 'object' && !Array.isArray(localObj)) ? localObj : {};
    const R = (remoteObj && typeof remoteObj === 'object' && !Array.isArray(remoteObj)) ? remoteObj : {};
    const out = {};
    Object.keys(L).forEach(k => { out[k] = this.unionById(L[k], R[k]); });
    Object.keys(R).forEach(k => { if (!(k in out)) out[k] = Array.isArray(R[k]) ? R[k].slice() : R[k]; });
    return out;
  },

  // 标记分区有未同步改动（模块写入/备份导入后调用），等待防抖推送
  markDirty(name) {
    const part = this.parts[name];
    if (!part) return;
    part.setDirty(true);
    this.pushSoon();
  },

  // 启动接入：先拉一次；此后 15 秒轮询 + 窗口聚焦/切回时拉取。
  // 主页（只读镜像分区）与模块页面均调用。
  init() {
    this.poll();
    setInterval(() => this.poll(), 15000);
    window.addEventListener('focus', () => this.poll());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.poll();
    });
  },

  poll() {
    fetch(this.api(), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('http ' + r.status))))
      .then(remote => {
        if (remote.app && remote.app !== XJ.APP) return; // 不是小家庭的数据服务
        this.state.on = true;
        const sections = remote.sections || {};
        let needPush = false;
        let changed = false;
        for (const name of Object.keys(this.parts)) {
          const part = this.parts[name];
          const sec = sections[name];
          const rseq = sec && sec.seq ? sec.seq : 0;
          const dirty = part.isDirty();
          const seen = this.state.last[name];
          const firstSeen = seen === 0;
          const localEmpty = part.isEmpty(part.read().data);
          // 无变化则跳过；但"首次接入且本地有存量"例外（需迁移上传）
          if (rseq === this.state.last[name] && !dirty && !(firstSeen && !localEmpty)) continue;
          this.state.last[name] = rseq;
          if (dirty) {
            // 远端比本机上次见过的更新：先按分区形状合并再推，避免整分区覆盖丢掉其他端的新增
            // （rseq 与上次相同说明远端没动过；未注册 merge 的分区维持整分区覆盖）
            if (sec && sec.data != null && rseq > 0 && (firstSeen || rseq !== seen) &&
                typeof part.merge === 'function') {
              const cur = part.read();
              const merged = part.merge(sec.data, cur.data);
              if (merged != null) {
                part.write(merged, cur.ts || 0, cur.ver || '');
                part.setDirty(true); // write 内部会清 dirty，重新标上等待下方推送
                changed = true;      // 合并进了远端新增，通知页面刷新
              }
            }
            needPush = true;
          } else if (rseq > 0) {
            part.write(sec.data, sec.ts || 0, sec.ver || '');
            changed = true;
          } else if (firstSeen && !localEmpty) {
            // 服务器尚无该分区而本地有存量（旧 APP 迁移/离线首次接入）：标记待上传
            part.setDirty(true);
            needPush = true;
          }
        }
        if (needPush) this.push();
        if (changed && this.onChange) this.onChange();
      })
      .catch(() => { /* 无服务端或网络异常：保持本地模式，等待下个周期 */ });
  },

  // 只推送 dirty 分区；服务器为各分区分配新 seq 后返回
  push() {
    const sections = {};
    const names = [];
    for (const name of Object.keys(this.parts)) {
      if (!this.parts[name].isDirty()) continue;
      const s = this.parts[name].read();
      sections[name] = { ver: s.ver || '', ts: s.ts || 0, data: s.data };
      names.push(name);
    }
    if (names.length === 0) return Promise.resolve();
    return fetch(this.api(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app: XJ.APP, sections: sections })
    }).then(r => {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }).then(res => {
      if (!res || !res.ok) throw new Error('bad response');
      this.state.on = true;
      for (const name of names) {
        if (res.seqs && res.seqs[name]) this.state.last[name] = res.seqs[name];
        this.parts[name].setDirty(false);
      }
    }).catch(() => { /* 推送失败静默：dirty 保留，网络恢复后由轮询补推 */ });
  },

  // 改动后延迟同步，合并短时间内的连续编辑；走 poll（先拉远端对账/合并再推），防并发覆盖
  pushSoon() {
    clearTimeout(this.state.pushTimer);
    this.state.pushTimer = setTimeout(() => this.poll(), 400);
  }
};
