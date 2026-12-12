# 画布编辑器打开性能对照（2026-12-12）

基线为 Git `41e280f`，使用同一份测试驱动运行当时的前端和 Python 服务。当前版为本次工作区。以下均为本机 Edge 无头浏览器，1440×900，DPR 1，隔离数据，每项 5 次的中位数，单位 ms。不是打包版或系统冷启动耗时。

## 从最近列表点击到首次缩放

| 场景 | 未预热：原 → 现 | 重复打开：原 → 现 | 重复打开揭幕后帧：原 → 现 | 重复打开最长任务：原 → 现 |
| --- | ---: | ---: | ---: | ---: |
| 95 卡片 / 94 线 | 552 → 409 | 452 → 289 | 415 → 257 | 67 → 68 |
| 80 图 + PDF + Markdown | 535 → 496 | 417 → 340 | 390 → 243 | 70 → 63 |
| 1200 旧文本 / 2359 线 | 871 → 427 | 747 → 334 | 708 → 284 | 227 → 69 |
| 3000 卡片 / 2970 线 | 619 → 410 | 511 → 311 | 467 → 268 | 96 → 67 |
| 10000 卡片 / 9999 线 | 826 → 494 | 640 → 390 | 593 → 341 | 212 → 114 |

- 未预热用新浏览器上下文并关闭全局预加载；重复打开在同一上下文返回首页，启用预加载并等待 700 ms。浏览器进程、服务进程及操作系统文件缓存未逐次重启。每次打开前将镜头恢复到 100%、中心 (330, 280)。
- 计时始于列表真实 click 事件，跨文档使用 performance.timeOrigin。揭幕后帧是 editor:ready 后的下一次帧回调，不是遮罩完全透明或 GPU 呈现。随后用 Playwright 发送真实滚轮，等相机 transform 变化后的下一帧，包含自动化往返。最长任务使用浏览器 longtask，未包含起步页任务。
- 混合夹具有 12 张同时可见的 1024×1024 纯色 PNG、一个空白页 PDF 文档和一份长 Markdown。点击至可见图片 decode 完成的中位数：未预热 763 → 557，重复打开 630 → 382。不代表照片、复杂教材或所有附件完成时间。当前版优先加载可见内容，混合场景从揭幕到首次缩放仍有约 100 ms 的间隔。
- 重复打开时，3 个版本化资源命中本地缓存。1200 节点用例挂载数从 1200 降至 130。四轮交替打开小画布和 3000 节点画布，后者每次强制 GC 后的 JS 堆约 9 MiB；未测进程总内存和 GPU 占用。

## 结果与边界

仅万节点用例达到 500 ms 的中位数目标，95 节点未达到 250/100 ms，混合附件未达到 250 ms，千级未达到 200 ms。不能从单次结果推断所有机器都能达标。小画布固定成本仍明显，下一步应拆分测量文档解析、控件初始化、布局和绘制。

复用的是服务端过滤后的静态 HTML 模板、辅助脚本及样式和浏览器资源缓存。没有常驻浏览器编辑器或跨画布复用 CanvasModule 实例。现有保存、撤销、桌面控制和附件销毁依赖文档生命周期；仅隐藏旧页面不能代替销毁。保留完整几何边界与索引同步构建，避免切入屏外时漏命中；无名边延迟创建 SVG、命中处理器和静态 Path2D。没有引入新的画布格式或常驻数据缓存。

## 复测

设置既有 RELATUM_PLAYWRIGHT、RELATUM_EDGE_PATH、RELATUM_PYTHON。测试脚本自动准备和关闭临时服务，历史快照由 git archive 和 tar 提取，不切换工作树。

```powershell
node tests/canvas-node-window-browser.js --route
node tests/canvas-node-window-browser.js --route --compare=41e280f
node tests/canvas-node-window-browser.js --regression
node tests/canvas-node-window-browser.js --quick
node tests/canvas-attachment-window-browser.js
node tests/editor-opening-performance-contract.js
node tests/canvas-performance-contract.js
py -B -m unittest tests.test_canvas_activity tests.test_canvas_large_save tests.test_feature_profile
```

WebView2 使用 RELATUM_WEBVIEW_PYTHON 和节点、附件专项的 --webview2。独立离线打包到临时目录后，设置 RELATUM_TEST_PACKAGE 为该目录下的 Relatum.exe，再运行节点专项 --webview2。已验证打包版拖动、撤销重做、合成输入、保存、最小化恢复与调整窗口，未做打包版五轮计时。索引目录专项 canvas-index-browser.js 在本版和基线均因 reverse 目录按钮不可见而悬停超时，未修改该阅读器。
