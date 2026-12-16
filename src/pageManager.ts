import Page, { StyleProperties } from "./components/page";
import "./bookmark_decorator.js";

interface Bookmark {
  uuid: string;
  content: string;
  kind: string;
  locator: { start: number; prefix: string; suffix: string };
}

interface Turn {
  id: number;
  page: number;
}

interface Render extends Turn {
  path: string;
  anchor?: string;
  notes: Bookmark[];
  target?: string;
  style: StyleProperties;
  dark: boolean;
  keepPosition: boolean;
}

declare global {
  interface Window {
    installReaderSelection: (getMarks: () => Page["bookmarks"] | undefined, desktop: boolean) => void;
    createReaderBookmarks: (root: HTMLElement) => {
      selection(): Bookmark | null;
      highlightAt(selected: Range): string | undefined;
      tapHighlight(x: number, y: number): boolean;
      quick(): Bookmark | null;
      pageOf(mark: Bookmark): number;
      set(marks: Bookmark[]): void;
      paint(page: number): boolean;
      dispose(): void;
    };
    quickBookmark: () => Bookmark | null;
    flutter_inappwebview: { callHandler: (event: string, ...args: unknown[]) => void };
    measurePageLengths: (root: HTMLElement, count: number, width: number, origin: number) => number[];
    renderPage: (request: Turn | Render) => void;
    readerTap: (x: number, y: number) => string | null;
  }
}

export function startReader() {
  const app = document.getElementById("app")!;
  const send = (name: string, ...args: unknown[]) => window.flutter_inappwebview.callHandler(name, ...args);
  let latest = 0;
  let current: Page | undefined;
  window.installReaderSelection(() => current?.bookmarks, false);
  window.quickBookmark = () => current?.bookmarks.quick() ?? null;
  let pending: AbortController | undefined;

  window.renderPage = async request => {
    const { id, page } = request;
    latest = id;
    window.getSelection()?.removeAllRanges();
    const active = () => latest === id;
    const ready = (result: ReturnType<Page["go"]>) =>
      send("ready", id, { ...result, saved: current!.bookmarks.paint(result.page) });
    try {
      if (!("path" in request)) {
        ready(current!.go(page));
        return;
      }
      const { path, dark, style, anchor = "", notes } = request;
      document.documentElement.classList.toggle("dark", dark);
      if (current?.path !== path) {
        pending?.abort();
        pending = new AbortController();
        const response = await fetch(path, { signal: pending.signal });
        if (!response.ok) throw new Error(`章节读取失败 (${response.status})`);
        const html = await response.text();
        if (!html.trim()) throw new Error("章节内容为空");
        if (!active()) return;
        current?.bookmarks.dispose();
        current = undefined;
        history.replaceState(null, "", path);
        const chapter = new Page(app, path, html);
        await chapter.prepare();
        if (!active()) return;
        current = chapter;
      }
      let result = await current.show(page, anchor, style, request.keepPosition, active);
      if (!active() || !result) return;
      current.bookmarks.set(notes);
      if (request.target) {
        const mark = notes.find(m => m.uuid === request.target);
        const target = mark ? current.bookmarks.pageOf(mark) : -1;
        result = target < 0 ? { ...result, anchorMissing: true } : current.go(target);
      }
      ready(result);
    } catch (error) {
      if (active()) send("chapterError", id, String(error));
    }
  };

  // 空串表示本次点击已消费，null 才交还翻页手势。
  window.readerTap = (x, y) => {
    const link = document.elementFromPoint(x, y)?.closest("a[href]");
    if (!link) return current?.bookmarks.tapHighlight(x, y) ? "" : null;
    const url = new URL(link.getAttribute("href")!, document.baseURI);
    return url.origin === location.origin && url.pathname.startsWith("/book/") ? url.pathname + url.hash : "";
  };
  document.addEventListener("click", event => {
    if ((event.target as Element).closest("a")) event.preventDefault();
  });
  send("load");
}
