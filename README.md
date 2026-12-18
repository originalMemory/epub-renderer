# EPUB 网页渲染器

使用 Node.js 24，执行 `npm ci` 和 `npm run build`，只需将 `dist/index.html` 复制到 Flutter 项目的 `assets/`。桌面端通过 `?desktop` 启用键鼠交互，完整渲染请求用 `book` 启用桌面和平板共用的书页样式， `columns` 决定一屏显示一栏还是两栏。双栏时 `columnGap` 指定中缝的像素宽度，外侧留白由 Flutter 控制。

桌面和移动端均只保留一个 WebView。收到 `load` 后，Flutter 等待 `window.renderPage(request)` 返回实际页码、总页数、当前页 UTF-16 长度 `length` 和书签状态 `saved`。页码从 0 开始，负数表示末页。首次排版用 `previousTotal` 将原页中心按章内比例映射到当前屏数，传 0 表示没有历史分页。同章普通翻页只传 `page`，同章截图预取和恢复额外传 `keepPosition: true` 保留重排定位，跨章和重排传完整请求。过期请求的结果会被丢弃，书签原文未找到时返回 `anchorMissing`。在章首或章末调用 `window.preloadChapter(path)` 只预取一章 HTML，不创建第二套 DOM。

`window.readerTap(x, y)` 使用视口坐标，优先处理链接。已有划线优先于折叠标题，点击未划线区域或箭头可切换折叠状态。点击折叠标题会切换 details，返回字符串 `details`，Flutter 随即清除翻页快照并保留阅读位置重新分页。链接返回包含原始 `href`、脚注标识 `note` 和词条引用标识 `glossary` 的 JSON 字符串，已处理的划线返回空串，只有返回 `null` 时 Flutter 才继续判断翻页或打开阅读菜单。选区通过 `selection` 上报。

链接跳转时，`renderPage` 在替换章节前查找锚点，指向 `body` 的 ID 时打开章首。目标是注释或不存在时分别返回 `{link: "note"}` 或 `{link: "missing"}`，保留当前正文。正常分页结果的 `offset` 是当前屏起始文字位置，返回原处时通过 `returnOffset` 定位，偏移为 0 时也按原文定位。连续插图可能共享偏移，查找时从原页出发。

加载新章节时，渲染器通过 `glossaries` 返回去重后的词条引用文件路径。两种模式共用 Flutter 的词条索引和图文资料卡，书内只需普通 XHTML 链接、定义列表和 EPUB 语义。

从目录启动时，`initialAnchor` 仅用于首屏定位。主动选择书签时，先展开包含目标的 details，再测量并定位。跨过收起正文的选区通过 `crossesFold` 通知 Flutter 保留复制、隐藏划线。
