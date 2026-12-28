// ===== 小家庭 · 宿主统一配置与模块注册表 =====
// 所有模块（同 WebView 同 origin）共享这里的配置；模块自身不再有服务器配置 UI。
// 后续新增模块：在 modules 数组加一行 { id, name, icon, url }，主页宫格自动渲染。
window.XJ = {
  APP: 'mini-family',
  VERSION: '2.1.0',
  SERVER_KEY: 'xj_server', // NAS 数据中心地址（http://IP:8090），显式存空 = 相对路径本机模式
  CITY_KEY: 'xj_city',     // { name, lat, lon } 家庭所在城市（天气用）
  CD_WINDOW_KEY: 'xj_cd_window', // 倒计时显示窗口（天）：30/60/90/180/365，0 = 全部
  THEME_KEY: 'xj_theme',   // 外观主题（auto/light/dark），js/theme.js 消费

  // 出厂默认数据中心地址（用户家里的飞牛 NAS）；用户在设置里改过/清空后以用户为准
  DEFAULT_SERVER: 'http://192.168.1.83:8090',

  // 统一数据中心天气/数据端口见 doc/小家庭APP整合方案.md（server.py 统一版 8090）
  modules: [
    { id: 'time-calendar', name: '时光日历', icon: 'assets/icons/time-calendar.png', url: 'modules/time-calendar/index.html' },
    { id: 'family-tree',   name: '族谱',     icon: 'assets/icons/family-tree.png',   url: 'modules/family-tree/index.html' },
    { id: 'car-care',      name: '爱车保养', icon: 'assets/icons/car-care.png',      url: 'modules/car-care/index.html' },
    { id: 'belonging-mgr', name: '家当管理', icon: 'assets/icons/belonging-mgr.png', url: 'modules/belonging-mgr/index.html' },
    { id: 'memo-todo',     name: '备忘待办', icon: 'assets/icons/memo-todo.png',     url: 'modules/memo-todo/index.html' },
    { id: 'family-recipe', name: '家庭菜谱', icon: 'assets/icons/family-recipe.png', url: 'modules/family-recipe/index.html' },
    { id: 'weather-pro',   name: '天气预报', icon: 'assets/icons/weather-pro.png',   url: 'modules/weather-pro/index.html' },
    { id: 'family-finance', name: '家庭收支', icon: 'assets/icons/family-finance.png', url: 'modules/family-finance/index.html' },
    { id: 'growth-tracker', name: '生长记录', icon: 'assets/icons/growth-tracker.png', url: 'modules/growth-tracker/index.html' },
    { id: 'travel-plan',   name: '旅行规划', icon: 'assets/icons/travel-plan.png',   url: 'modules/travel-plan/index.html' },
    { id: 'photo-book',    name: '照片书',   icon: 'assets/icons/photo-book.png',    url: 'modules/photo-book/index.html' },
    { id: 'health-center', name: '健康中心', icon: 'assets/icons/health-center.png', url: 'modules/health-center/index.html' },
    { id: 'contacts',      name: '通讯录',   icon: 'assets/icons/contacts.png',      url: 'modules/contacts/index.html' }
  ],

  // 城市预设（天气经纬度；默认济南，可改）
  CITIES: [
    { name: '济南', lat: 36.6512, lon: 117.1201 },
    { name: '太原', lat: 37.8706, lon: 112.5489 },
    { name: '北京', lat: 39.9042, lon: 116.4074 },
    { name: '上海', lat: 31.2304, lon: 121.4737 },
    { name: '广州', lat: 23.1291, lon: 113.2644 },
    { name: '深圳', lat: 22.5431, lon: 114.0579 },
    { name: '杭州', lat: 30.2741, lon: 120.1551 },
    { name: '成都', lat: 30.5728, lon: 104.0668 },
    { name: '西安', lat: 34.3416, lon: 108.9398 },
    { name: '武汉', lat: 30.5928, lon: 114.3055 }
  ],

  getServer() {
    try {
      const v = localStorage.getItem(this.SERVER_KEY);
      if (v === null) return this.DEFAULT_SERVER; // 从未配置过 → 出厂默认
      return v.trim(); // 用户显式存的值（含空串 = 本机模式）优先
    } catch (e) { return this.DEFAULT_SERVER; }
  },

  setServer(addr) {
    addr = (addr || '').trim().replace(/\/+$/, '');
    if (addr && !/^https?:\/\//i.test(addr)) addr = 'http://' + addr;
    try { localStorage.setItem(this.SERVER_KEY, addr); } catch (e) { /* 忽略 */ }
  },

  getCity() {
    try {
      const c = JSON.parse(localStorage.getItem(this.CITY_KEY));
      if (c && typeof c.lat === 'number') return c;
    } catch (e) { /* 忽略 */ }
    return this.CITIES[0]; // 默认济南
  },

  setCity(c) {
    try { localStorage.setItem(this.CITY_KEY, JSON.stringify(c)); } catch (e) { /* 忽略 */ }
  },

  getCdWindow() {
    // 'feb' = 当前年度 2 月档（2/1 ~ 2/28 或闰年 2/29），其余为天数窗口
    try {
      const raw = localStorage.getItem(this.CD_WINDOW_KEY);
      if (raw === 'feb') return 'feb';
      const n = parseInt(raw, 10);
      if (n === 0 || (n >= 7 && n <= 3650)) return n;
    } catch (e) { /* 忽略 */ }
    return 90; // 默认近 3 个月
  },

  setCdWindow(days) {
    if (days === 'feb') {
      try { localStorage.setItem(this.CD_WINDOW_KEY, 'feb'); } catch (e) { /* 忽略 */ }
      return;
    }
    const n = parseInt(days, 10);
    try { localStorage.setItem(this.CD_WINDOW_KEY, String(isNaN(n) ? 90 : n)); } catch (e) { /* 忽略 */ }
  },

  getTheme() {
    // 读外观主题；只认 light/dark，其余（含未设置/非法值）一律回 'auto'
    try {
      const v = localStorage.getItem(this.THEME_KEY);
      return (v === 'light' || v === 'dark') ? v : 'auto';
    } catch (e) { return 'auto'; }
  },

  setTheme(v) {
    const t = (v === 'light' || v === 'dark') ? v : 'auto';
    try { localStorage.setItem(this.THEME_KEY, t); } catch (e) { /* 忽略 */ }
    // 广播变更，js/theme.js 监听后立即重算 data-theme
    window.dispatchEvent(new Event('xjthemechange'));
  }
};
