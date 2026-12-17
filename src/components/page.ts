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
  readonly element = document.createElement("div");
  private width = 0;
  readonly bookmarks = window.createReaderBookmarks(this.element, () => this.width);
  private elements: ReturnType<typeof originalStyle>[] = [];
  private layout = "";
  private current = -1;
  private readingOffset = 0;
  private starts = [0];

  constructor(readonly path: string, html: string) {
    const template = document.createElement("template");
    template.innerHTML = html;
    const content = template.content;
    content.querySelectorAll("script,iframe,object,embed,base,meta,link:not([rel~=stylesheet])").forEach(el => el.remove());
    for (const el of content.querySelectorAll("*")) {
      for (const name of el.getAttributeNames()) {
        if (name.startsWith("on")) el.removeAttribute(name);
      }
    }
    this.element.className = "page";
    this.element.appendChild(content);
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

  async show(page: number, previousTotal: number, anchor: string, style: StyleProperties, columns: 1 | 2, gap: number, keepPosition: boolean, active: () => boolean) {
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
      // 连续重排始终使用上一次主动翻页的位置，避免逐次向前取整。
      if (keepPosition && this.readingOffset > 0) {
        page = count - 1;
        while (page > 0 && this.starts[page] > this.readingOffset) page--;
      } else if (this.current < 0 && previousTotal > 0) {
        page = Math.floor((page + 0.5) * count / previousTotal);
      }
    }
    if (anchor) {
      const el = this.element.querySelector(`#${CSS.escape(anchor)}, a[name="${CSS.escape(anchor)}"]`);
      const rect = el?.getClientRects()[0];
      if (!rect) return { ...this.go(page), anchorMissing: true };
      page = Math.floor((rect.left - this.element.getBoundingClientRect().left) / width);
    }
    return this.go(page, keepPosition);
  }

  go(page: number, keepPosition = false) {
    const total = this.starts.length - 1;
    const next = page < 0 ? total - 1 : Math.min(page, total - 1);
    if (this.current < 0 || (!keepPosition && next !== this.current)) {
      this.readingOffset = this.starts[next];
    }
    this.current = next;
    this.element.style.left = `${-next * this.width}px`;
    return { page: next, total, length: this.starts[next + 1] - this.starts[next] };
  }
}
