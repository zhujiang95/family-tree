/* mini-family 家族族谱 - 应用入口骨架
 * 功能清单待确认，当前仅初始化基础结构。
 * 规划约定（与 web-calendar 同构）：
 *   - 数据持久化：localStorage（key 前缀 mf_）
 *   - 备份导出：AndroidBridge.saveBackup(json, fileName)，文件名 日期_版本号.json
 *   - 静态资源引用统一带 ?v= 版本号，发版时更新以强制刷新缓存
 */
(function () {
  'use strict';

  var App = {
    version: '0.1',

    init: function () {
      this.renderVer();
      // TODO: 功能清单确认后，在此初始化存储层与视图层
    },

    renderVer: function () {
      document.getElementById('dataVer').textContent = 'v' + this.version;
    }
  };

  App.init();
})();
