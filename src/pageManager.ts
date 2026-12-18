import Page, { StyleProperties } from "./components/page";
import "./bookmark_decorator.js";

interface Bookmark {
  uuid: string;
  content: string;
  kind: string;
  locator: { start: number; prefix: string; suffix: string };
}

interface Turn {
  page: number;
  keepPosition?: boolean;
}

interface Render extends Turn {
  previousTotal: number;
  book: boolean;
  columns: 1 | 2;
  columnGap?: number;
  path: string;
  anchor?: string;
  initialAnchor?: string;
  returnOffset?: number;
  notes: Bookmark[];
  target?: string;
  style: StyleProperties;
  dark: boolean;
  keepPosition: boolean;
}

declare global {
  interface Window {
    installReaderSelection: (getMarks: () => Page["bookmarks"] | undefined, desktop: boolean) => void;
    createReaderBookmarks: (root: HTMLElement, pageWidth: () => number) => {
      selection(): Bookmark | null;
      highlightAt(selected: Range): string | undefined;
      tapHighlight(x: number, y: number): boolean;
      quick(): Bookmark | null;
      closedDetail(mark: Bookmark): HTMLDetailsElement | null;
      pageOf(mark: Bookmark): number;
      set(marks: Bookmark[]): void;
      paint(page: number): boolean;
      dispose(): void;
    };
    quickBookmark: () => Bookmark | null;
    flutter_inappwebview: { callHandler: (event: string, ...args: unknown[]) => void };
    measurePageLengths: (root: HTMLElement, count: number, width: number, origin: number) => number[];
    renderPage: (request: Turn | Render) => Promise<(ReturnType<Page["go"]> & { saved: boolean; glossaries?: string[] }) | { link: "note" | "missing" } | undefined>;
    preloadChapter: (path: string) => void;
    readerTap: (x: number, y: number) => string | null;
  }
}

export function startReader() {
  const app = document.getElementById("app")!;
  const send = (name: string, ...args: unknown[]) => window.flutter_inappwebview.callHandler(name, ...args);
  const glossref = 'a[epub\\:type~="glossref"], a[role="doc-glossref"]';
  let latest = 0;
  let current: Page | undefined;
  const desktop = new URLSearchParams(location.search).has("desktop");
  window.installReaderSelection(() => current?.bookmarks, desktop);
  window.quickBookmark = () => current?.bookmarks.quick() ?? null;
  let preload: { path: string; html: Promise<string | undefined> } | undefined;
  async function readChapter(path: string) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`章节读取失败 (${response.status})`);
    const html = await response.text();
    if (!html.trim()) throw new Error("章节内容为空");
    return html;
  }
  window.preloadChapter = path => {
    if (preload?.path !== path) preload = { path, html: readChapter(path).catch(() => undefined) };
  };

  // 旋转时 WebView 的实际视口可能晚于 Flutter 布局更新。
  let measuredViewport = "";
  const viewport = () => `${innerWidth}x${innerHeight}`;
  window.addEventListener("resize", () => {
    if (measuredViewport && measuredViewport !== viewport()) send("resize");
  });

  window.renderPage = async request => {
    const id = ++latest;
    const page = request.page;
    window.getSelection()?.removeAllRanges();
    const active = () => latest === id;
    let result;
    let glossaries: string[] | undefined;
    if ("path" in request) {
      const { path, dark, style, notes } = request;
      document.documentElement.classList.toggle("book", request.book);
      document.documentElement.classList.toggle("dark", dark);
      let chapter = current;
      if (!chapter || chapter.path !== path) {
        const cached = preload;
        preload = undefined;
        const html = (cached?.path === path ? await cached.html : undefined) ?? await readChapter(path);
        if (!active()) return;
        chapter = new Page(path, html);
        const refs = chapter.element.querySelectorAll(glossref);
        if (refs.length) glossaries = [...new Set(Array.from(refs, a => (a.getAttribute("href") ?? "").split("#")[0]))];
      }
      // 链接目标先在未挂载的章节里查找。注释和失效链接不替换当前页。
      const anchor = request.anchor === chapter.bodyId ? "" : request.anchor ?? request.initialAnchor;
      const target = anchor ? chapter.element.querySelector(`#${CSS.escape(anchor)}, a[name="${CSS.escape(anchor)}"]`) : null;
      if (request.anchor && anchor && !target) return { link: "missing" };
      if (request.anchor && target?.matches('[epub\\:type~="footnote"],[epub\\:type~="endnote"],[role="doc-footnote"],[role="doc-endnote"]')) {
        return { link: "note" };
      }
      const previous = target && chapter !== current ? current : undefined;
      if (chapter !== current) {
        current?.bookmarks.dispose();
        current = undefined;
        history.replaceState(null, "", path);
        await chapter.prepare(app);
        if (!active()) return;
      }
      const mark = request.target ? notes.find(m => m.uuid === request.target) : undefined;
      if (mark) {
        const details = chapter.bookmarks.closedDetail(mark);
        if (details) chapter.toggleDetail(details);
      }
      measuredViewport = viewport();
      result = await chapter.show(
        page, request.previousTotal, target, style, request.columns,
        request.columnGap ?? 0, request.keepPosition, active, request.returnOffset,
      );
      if (!active() || !result) return;
      if ("anchorMissing" in result) {
        if (previous) {
          current = previous;
          history.replaceState(null, "", current.path);
          app.replaceChildren(current.element);
          current.repaint();
        }
        return { link: "missing" };
      }
      current = chapter;
      current.bookmarks.set(notes);
      if (request.target) {
        const target = mark ? current.bookmarks.pageOf(mark) : -1;
        result = target < 0 ? { ...result, anchorMissing: true } : current.go(target);
      }
    } else {
      result = current!.go(page, request.keepPosition);
    }
    const saved = current!.repaint();
    return { ...result, saved, glossaries };
  };

  // 空串表示本次点击已消费，null 才交还翻页手势。
  window.readerTap = (x, y) => {
    const target = document.elementFromPoint(x, y);
    const link = target?.closest("a[href]");
    if (!link) {
      if (current?.bookmarks.tapHighlight(x, y)) return "";
      const details = target?.closest("details > summary")?.parentElement;
      if (details instanceof HTMLDetailsElement) {
        current!.toggleDetail(details);
        return "details";
      }
      const image = target?.closest<HTMLImageElement>("img[src]");
      if (image?.closest('[epub\\:type~="glossary"],[role="doc-glossary"],[epub\\:type~="titlepage"]')) {
        return JSON.stringify({ href: image.getAttribute("src"), note: false, glossary: false });
      }
      return null;
    }
    const note = link.matches('[epub\\:type~="noteref"],[role="doc-noteref"]');
    const glossary = link.matches(glossref);
    return JSON.stringify({ href: link.getAttribute("href")!.trim(), note, glossary });
  };
  document.addEventListener("click", event => {
    if ((event.target as Element).closest("a, details > summary")) event.preventDefault();
  });
  send("load");
}
