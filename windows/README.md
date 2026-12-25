# 页边 · Margin 1.2.2 — Windows x64

**日常阅读推荐安装版。** 将 `Margin-1.2.2-Windows-x64-Setup.exe` 复制到 Windows，双击后按中文向导安装。默认装到当前账户的 `%LOCALAPPDATA%\Programs\MarginReader`，桌面和开始菜单会出现「页边 · Margin」。升级前先退出旧版本。

**免安装版**：将 `Margin-1.2.2-Windows-x64-Portable.zip` 解压到本地，打开 `Margin\Margin.exe`。请保留整个目录，不能只复制一个 EXE。两种版本都内置运行环境，不需要安装 Node.js、Python 或浏览器。

- 目标系统：Windows 10 / 11 x64。Windows 11 ARM 需支持 x64 应用模拟。此包不是原生 ARM64 构建。
- 本地构建未使用 Windows 发布者证书签名，系统可能显示「未知发布者」。如受组织策略限制，请联系管理员，不要关闭系统防护。
- 卸载：先退出页边，再到「设置 → 应用 → 已安装的应用」卸载。免安装版退出后可直接移走程序目录。两种方式都保留个人文库。

## 导入与阅读

- **Ctrl+O** 多选本地 PDF，或拖入窗口。**Ctrl+I** 粘贴 arXiv 链接或编号，例如 `1706.03762`。每个 PDF 上限 200 MiB，受密码保护的 PDF 需先解锁。
- 在左上方新建文库或标签。点论文标题旁的「分类」可同时加入多个文库和标签。同一 PDF 改名后重新导入不会重复建档。
- **Ctrl+K** 全库搜索，**Ctrl+F** 查找文内文字。**Ctrl+1 / 2 / 3** 分别切换论文库、右侧栏、专注阅读。
- 从英文单词中间拖选，松开后自动补齐首尾单词，中文按字选择。可高亮、写批注、问 AI。图表或扫描页用框选；右侧「批注」可导出带标记的 PDF 副本或 Markdown 笔记。
- 「详情」可修订题录。导出 BibTeX 前请核对作者、年份与 DOI。

**旧批注不用重画。** 打开文献或导出带批注 PDF 时，页边会按摘录和原位置重新定位文字。无法可靠匹配时保留原坐标。框选区域和整页笔记不变。

## 侧栏助手

按 **Ctrl+,** 打开设置。阅读、标注和本机检索不需要 AI 账号。

- **Codex CLI / Antigravity CLI**：需另行在 Windows 安装并登录相应命令行工具（`codex` / `agy`），再点「重新检测」。优先检测 Windows 原生可执行文件及 Codex 常用 npm 安装路径，不能直接使用 Mac 或 WSL 中的登录状态。
- **兼容 API**：支持 OpenAI、Ollama 或自定义 Chat Completions 服务。填入地址、模型名和服务要求的密钥。本机地址示例：`http://localhost:11434/v1`。远程服务只接受 HTTPS。保存的密钥由 Windows 用户账户加密保护。
- **本机检索**：仅从原文提取相关段落，不调用模型。CLI 和 API 可能联网并使用账号额度。提问前请确认服务可处理这篇论文；发送内容包含问题、相关论文片段和最近对话。
- 回复支持 Markdown 标题、表格、代码、公式以及可跳转的页码引用。

## 文库、备份与迁移

同一 Windows 用户的安装版与免安装版**共用文库**，数据不跟随 ZIP 移动。打开论文库的「… → 在资源管理器显示文库」，或在资源管理器地址栏输入 `%APPDATA%\MarginReader\Library`。

- 先退出页边，再完整备份文库。`papers` 存 PDF 副本，`thumbs` 存封面，`library.json` 保存文库分类、标签、阅读位置、批注和对话。`Backups` 只备份索引，不包含 PDF。
- 从 Mac 迁入：两端都退出页边，从 Mac 的 `~/Library/Application Support/MarginReader/` 将 `papers`、`thumbs`、`library.json` 一起复制到**空的** Windows 文库目录。已有 Windows 论文时不要覆盖索引。无需复制助手配置；请在 Windows 重新设置。
- 文库和对话以本地文件保存。分享论文时用「导出」，不要直接发送整个数据目录。

## 从源码打包

本版采用 Electron 45.8.1 Windows x64 外壳，与 Mac 版共享阅读器、PDF.js、Markdown 和 KaTeX。下列构建流程在 macOS 上使用 Node.js 22.23.3 完成。

1. 在项目的 `windows` 目录运行 `npm ci --ignore-scripts`。
2. 将 [Electron 45.8.1](https://github.com/electron/electron/releases/tag/v45.8.1) 的 `electron-v45.8.1-win32-x64.zip` 放入构建缓存，按发布页的校验文件验证。把 [NSIS 3.0.4.1](https://github.com/electron-userland/electron-builder-binaries/releases/tag/nsis-3.0.4.1) 的 `nsis-3.0.4.1.7z` 解压到缓存中的 `nsis` 目录，使 `nsis/mac/makensis` 可执行。Apple Silicon 构建主机需要 Rosetta 来运行该编译器。
3. 默认缓存为 `~/.cache/margin-win`；可设置环境变量 `MARGIN_WIN_CACHE` 指向已有目录。运行 `npm run build`，两份成品在项目的 `dist` 目录。
4. 测试需要 Playwright 和 Chromium，可在 `windows` 中运行 `npm install --no-save --package-lock=false playwright@1.60.0`、`npx playwright install chromium`、`npm test`。测试使用临时文库和模拟服务，不读取个人密钥。
5. 同版本 Electron 的界面测试：运行 `node build.mjs --stage`，用输出的临时目录作为第二个参数：`node ../tests/windows-smoke.cjs <Electron可执行文件> <临时目录> <1706.03762.pdf>`。附加 `--online` 会实际访问 arXiv。
