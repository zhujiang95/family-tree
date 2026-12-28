# mini-family 家族族谱

族谱相关功能模块（规划中）。目标：家族成员谱系管理，与 web-calendar 同源的轻量技术路线（纯 Web + localStorage，可选打包 APK / 飞牛 fpk）。

## 当前状态

v0.1 骨架：

- 目录结构与开发约定就绪（localStorage key 用 `mf_` 前缀、备份走原生桥写 `bak/`、静态资源 `?v=` 版本号、版本号显示右下角）
- APK 打包基建就绪：`android/build-apk.ps1`，产物 `mini-family-v0.1.apk`
- 功能清单待定，功能开发尚未开始

## 目录结构

```
mini-family/
├── index.html          入口占位页
├── css/ js/            样式与入口骨架
├── android/            APK 打包基建（与 web-calendar 同构）
├── dist/               构建产物（不入库）
└── 部署说明.md          结构约定与打包命令
```
