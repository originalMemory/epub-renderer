# EPUB 移动端渲染器

使用 Node.js 24，执行 `npm ci` 和 `npm run build`，将 `dist/index.html`、`dist/pageLengths.js` 和 `dist/bookmark_decorator.js` 复制到 Flutter 项目的 `assets/`。HTML 内联移动端渲染代码，桌面端单独加载同一份字数统计和书签脚本。

Flutter 收到 `load` 后调用 `window.renderPage(request)`。请求结构见 `src/pageManager.ts`。每个 WebView 单独递增请求编号，只有最新请求可以回报 `ready(id, result)` 或 `chapterError(id, message)`。页码从 0 开始，负数表示末页。同章普通翻页只需传入 `id` 和 `page`。每次成功均返回实际页码、总页数和当前页 UTF-16 长度 `length`，锚点无效时另带 `anchorMissing`。

`window.readerTap(x, y)` 使用视口坐标，优先处理链接，再检查已有划线。书内链接返回本地路径和片段，外部链接或已处理的划线点击返回空串，只有返回 `null` 时 Flutter 才继续判断翻页或打开阅读菜单。选区通过 `selection` 上报。
