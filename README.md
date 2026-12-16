# EPUB 移动端渲染器

使用 Node.js 24，执行 `npm ci` 和 `npm run build`，将 `dist/index.html`、`dist/pageLengths.js` 和 `dist/bookmark_decorator.js` 复制到 Flutter 项目的 `assets/`。HTML 内联移动端渲染代码，桌面端单独加载同一份字数统计和书签脚本。

移动端只保留一个 WebView。收到 `load` 后，Flutter 等待 `window.renderPage(request)` 返回实际页码、总页数、当前页 UTF-16 长度 `length` 和书签状态 `saved`。页码从 0 开始，负数表示末页。同章普通翻页只传 `page`，跨章和重排传完整请求。过期请求的结果会被丢弃，锚点未找到时返回 `anchorMissing`。在章首或章末调用 `window.preloadChapter(path)` 只预取一章 HTML，不创建第二套 DOM。

`window.readerTap(x, y)` 使用视口坐标，优先处理链接，再检查已有划线。书内链接返回本地路径和片段，外部链接或已处理的划线点击返回空串，只有返回 `null` 时 Flutter 才继续判断翻页或打开阅读菜单。选区通过 `selection` 上报。
