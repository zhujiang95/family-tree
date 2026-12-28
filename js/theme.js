// ===== 小家庭 · 全局主题（浅色/深色/跟随系统） =====
// 模块页经 ../../js/theme.js 引用同一份；在 <head> 尽早加载以免闪白。
(function () {
  var KEY = 'xj_theme';
  function mode() { try { return localStorage.getItem(KEY) || 'auto'; } catch (e) { return 'auto'; } }
  function isDark() {
    var m = mode();
    return m === 'dark' || (m !== 'light' && !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches));
  }
  function apply() {
    var dark = isDark();
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var m = document.querySelector('meta[name="theme-color"]');
    if (!m) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.appendChild(m); }
    m.setAttribute('content', dark ? '#161311' : '#f6f4f0');
    syncBtn();
  }
  function setMode(m) {
    if (m !== 'light' && m !== 'dark') m = 'auto';
    try { localStorage.setItem(KEY, m); } catch (e) { /* 忽略 */ }
    apply();
  }
  // 模块页 ⌂ 旁的深浅色切换按钮（#btnTheme）：存在即自动接线，auto → light → dark 循环
  function syncBtn() {
    var b = document.getElementById('btnTheme');
    if (!b) return;
    var m = mode();
    b.textContent = m === 'dark' ? '🌙' : (m === 'light' ? '☀️' : '🌓');
    b.title = '当前' + (m === 'dark' ? '深色' : (m === 'light' ? '浅色' : '跟随系统')) + '，点击切换';
  }
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('#btnTheme') : null;
    if (!b) return;
    var order = ['auto', 'light', 'dark'];
    setMode(order[(order.indexOf(mode()) + 1) % 3]);
  });
  apply();
  window.addEventListener('xjthemechange', apply);
  if (window.matchMedia) {
    var mq = matchMedia('(prefers-color-scheme: dark)');
    var onChange = function () { if (mode() === 'auto') apply(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
  }
  window.XJTheme = { mode: mode, isDark: isDark, setMode: setMode, apply: apply };
})();
