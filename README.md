# 页边 · MarginReader

把文献库、PDF 和阅读笔记放在同一个窗口。导入本地 PDF 或粘贴 arXiv 编号，读到关键段落就高亮、批注，或把选段送到侧栏提问。支持 Apple Silicon Mac 和 Windows x64。

![页边的文库、PDF 阅读区和批注侧栏，使用示例文稿](docs/reading.webp)

## 阅读一篇论文

1. **导入与分类**：用 ⌘O 选择本地 PDF，或用 ⌘I 输入 arXiv 编号、链接或 PDF 地址。Windows 使用 Ctrl。每个文件不超过 200 MiB，受密码保护的 PDF 需先解锁。
2. **跨库整理**：一篇论文可以同时出现在多个文库和标签下。重复导入同一文件会共用批注，不同修订版分开保存。
3. **精读**：文字高亮按 PDF 字形定位，跨行时分段显示。图表或没有文字层的扫描件用框选。点侧栏摘录回到原页。
4. **导出**：保存带批注的 PDF 副本或 Markdown 笔记，也可复制 BibTeX。投稿前请核对自动识别的作者、年份与 DOI。

## 构建

### macOS 14+ · Apple Silicon

安装 Xcode 或匹配的 Swift 与 macOS SDK，以及支持 Rust 2024 edition 的稳定版 Rust。首次构建需下载 Cargo 依赖。

```sh
./build.sh
open dist/页边.app
```

macOS 版使用 Rust / GPUI 与 Swift / WebKit，本机签名，未经 Apple 公证。默认使用系统 Cargo。如需单独的工具链和缓存，可将 MARGIN_BUILD 指向包含 cargo/bin、rustup 和 target 的目录。

### Windows 10 / 11 · x64

Windows 版用 Electron 运行同一套阅读界面。请按 [Windows 构建说明](windows/README.md#从源码打包) 准备 Electron 和 NSIS 缓存，在 macOS 上生成安装版与便携版。两者共用文库。

## 侧栏助手与数据边界

- 本机检索仅提取相关段落，无需 AI 账号。也可以配置 Codex CLI、Antigravity CLI 或兼容 Chat Completions 的服务。
- 使用 CLI 或远程 API 时，问题、相关文献片段与最近对话可能发往所选服务并消耗额度。处理未公开稿件前，请先确认可分享范围。
- 本地文库包含 PDF 副本、标记和对话，未单独加密。退出应用后完整备份，单独复制索引不包含论文原件。
- Mac：`~/Library/Application Support/MarginReader/`。Windows：`%APPDATA%\MarginReader\Library`。

## 验证与依赖

以下浏览器测试使用测试文库和模拟接口，不需要个人账号。

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/workspace.cjs
node tests/reader.cjs
node tests/assistant.cjs
```

`web/vendor/` 保留 PDF.js、KaTeX、markdown-it、Lucide 与 GPUI 的许可文件。PDF.js worker 增加字形位置输出，更新依赖前请阅读 [改动说明](web/vendor/pdfjs/NOTICE.txt)。
