export interface StyleProperties {
  fontSizeMultiplier: number;
  lineHeightMultiplier: number;
  letterSpacingAdder: number;
  wordSpacingAdder: number;
  weightMultiplier: number;
  align: string;
  fontFamily: string;
}

function originalStyle(element: HTMLElement) {
  const css = getComputedStyle(element);
  return {
    element,
    size: parseFloat(css.fontSize),
    weight: Number(css.fontWeight),
    height: css.lineHeight === "normal" ? "1.5em" : css.lineHeight,
    spacing: css.letterSpacing === "normal" ? "0px" : css.letterSpacing,
    words: css.wordSpacing === "normal" ? "2px" : css.wordSpacing,
    align: css.textAlign,
    indent: css.textIndent,
    margin: css.marginInlineStart,
    family: css.fontFamily,
  };
}

function resourceReady(el: HTMLImageElement | HTMLLinkElement) {
  return new Promise<void>(resolve => {
    el.onload = el.onerror = () => resolve();
  });
}

export default class Page {
  readonly element: HTMLDivElement;
  readonly bodyId: string;
  private width = 0;
  readonly bookmarks;
  private elements: ReturnType<typeof originalStyle>[] = [];
  private layout = "";
  private current = -1;
  private readingOffset = 0;
  private starts = [0];

  constructor(readonly path: string, html: string) {
    // 按完整文档解析，保留指向 <body id="…"> 的章首链接。
    const content = document.implementation.createHTMLDocument();
    content.documentElement.innerHTML = html;
    this.bodyId = content.body.id;
    content.querySelectorAll("script,iframe,object,embed,base,meta,link:not([rel~=stylesheet])").forEach(el => el.remove());
    for (const el of content.querySelectorAll("*")) {
      for (const name of el.getAttributeNames()) {
        if (name.startsWith("on")) el.removeAttribute(name);
      }
    }
    // 挂载前留在独立文档中，避免 WebKit 按上一章的地址提前加载相对路径图片。
    this.element = content.createElement("div");
    this.bookmarks = window.createReaderBookmarks(this.element, () => this.width);
    this.element.className = "page";
    for (const name of ["epub:type", "role"]) {
      const value = content.body.getAttribute(name);
      if (value) this.element.setAttribute(name, value);
    }
    for (const section of [content.head, content.body]) {
      while (section.firstChild) this.element.appendChild(section.firstChild);
    }
  }

  toggleDetail(details: HTMLDetailsElement) {
    details.open = !details.open;
    this.layout = "";
  }

  async prepare(parent: HTMLElement) {
    // 样式表没有 complete 标志，挂载前就要监听。
    const pending: Promise<void>[] = [];
    for (const link of this.element.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"][href]:not([disabled])')) {
      pending.push(resourceReady(link));
    }
    parent.replaceChildren(this.element);
    for (const image of this.element.querySelectorAll("img")) {
      image.loading = "eager";
      if (!image.complete) pending.push(resourceReady(image));
    }
    if (pending.length) {
      let timer: number;
      const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error("章节资源加载超时")), 5000);
      });
      await Promise.race([Promise.all(pending), timeout]).finally(() => clearTimeout(timer));
    }
    if (!this.element.isConnected) return;
    this.elements = Array.from(this.element.querySelectorAll<HTMLElement>("*:not(style,link,title)"), originalStyle);
  }

  private applyStyle(style: StyleProperties) {
    for (const original of this.elements) {
      const css = original.element.style;
      css.fontSize = `${original.size * style.fontSizeMultiplier}px`;
      css.lineHeight = `calc(${original.height} * ${style.lineHeightMultiplier})`;
      css.letterSpacing = `calc(${original.spacing} + ${style.letterSpacingAdder}px)`;
      css.wordSpacing = `calc(${original.words} + ${style.wordSpacingAdder}px)`;
      css.fontWeight = String(original.weight * style.weightMultiplier);
      css.textIndent = style.align === "center" ? "0px" : original.indent;
      css.marginInlineStart = style.align === "center" ? "0px" : original.margin;
      if (original.align !== "center") css.textAlign = style.align;
      css.fontFamily = style.fontFamily && style.fontFamily !== "Default" ? style.fontFamily : original.family;
      for (const name of ["Before", "Inside", "After"]) {
        const field = ("break" + name) as "breakBefore" | "breakInside" | "breakAfter";
        if (css[field]) css[field] = "column";
      }
    }
  }

  async show(page: number, previousTotal: number, anchor: Element | null, style: StyleProperties, columns: 1 | 2, gap: number, keepPosition: boolean, active: () => boolean, returnOffset?: number) {
    // innerWidth 会取整，分栏和翻页必须共用实际栏宽，否则偏差会逐页累积。
    const { width: viewport, height } = this.element.getBoundingClientRect();
    // 相邻两屏之间也有一个栏间距，翻页、锚点和字数统计共用这个步长。
    const width = viewport + gap;
    const layout = JSON.stringify([width, height, style, columns, gap]);
    if (layout !== this.layout) {
      this.layout = "";
      this.width = width;
      this.element.classList.toggle("spread", columns === 2);
      this.element.style.setProperty("--gap", `${gap}px`);
      this.applyStyle(style);
      this.element.style.left = "0";
      void this.element.offsetWidth;
      await document.fonts.ready;
      if (!active()) return;
      // 双栏末屏可能只有左栏，先消除 scrollWidth 的整数舍入，再按整屏向上取整。
      const columnCount = Math.round((this.element.scrollWidth + gap) * columns / width);
      const count = Math.max(1, Math.ceil(columnCount / columns));
      const lengths = window.measurePageLengths(this.element, count, width, 0);
      this.starts = [0];
      for (const length of lengths) this.starts.push(this.starts[this.starts.length - 1] + length);
      this.layout = layout;
      if (keepPosition && this.current >= 0) returnOffset = this.readingOffset;
      if (returnOffset === undefined && this.current < 0 && previousTotal > 0) {
        page = Math.floor((page + 0.5) * count / previousTotal);
      }
    }
    // 以原页为起点，连续插图可能有相同的文字偏移，命中即停。
    if (returnOffset !== undefined) {
      const last = this.starts.length - 2;
      page = Math.min(page, last);
      while (page > 0 && this.starts[page] > returnOffset) page--;
      while (page < last && this.starts[page] < returnOffset && this.starts[page + 1] <= returnOffset) page++;
    }
    if (anchor) {
      const rect = anchor.getClientRects()[0];
      if (!rect) return { anchorMissing: true };
      page = Math.floor((rect.left - this.element.getBoundingClientRect().left) / width);
    }
    return this.go(page, keepPosition);
  }

  repaint() {
    return this.bookmarks.paint(this.current);
  }

  go(page: number, keepPosition = false) {
    const total = this.starts.length - 1;
    const next = page < 0 ? total - 1 : Math.min(page, total - 1);
    if (this.current < 0 || (!keepPosition && next !== this.current)) {
      this.readingOffset = this.starts[next];
    }
    this.current = next;
    this.element.style.left = `${-next * this.width}px`;
    return { page: next, total, offset: this.starts[next], length: this.starts[next + 1] - this.starts[next] };
  }
}
