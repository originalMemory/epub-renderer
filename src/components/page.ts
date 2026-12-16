import NoteData, { NoteRangeData } from "../models/noteData";
import getAllNodes from "../utils/getAllNodes";
import highlightElements from "../utils/highlightElements";

export interface StyleProperties {
  fontSizeMultiplier: number;
  lineHeightMultiplier: number;
  letterSpacingAdder: number;
  wordSpacingAdder: number;
  weightMultiplier: number;
  align: string;
  fontFamily: string;
}

export class OriginalNodeData {
  constructor(public parts: { node: Node; preLength: number }[]) {}

  getOffsetOfNode(node: Node) {
    let offset = 0;
    for (const part of this.parts) {
      offset += part.preLength;
      if (part.node === node) return offset;
      offset += part.node.textContent?.length ?? 0;
    }
    throw new Error("选区不属于当前章节");
  }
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
  private nodes?: OriginalNodeData[];

  get originalNodesData() {
    // 书签按章节 DOM 的原始节点序号定位。无选区、无书签时不创建节点索引。
    return this.nodes ??= getAllNodes(this.element).slice(1)
      .map(node => new OriginalNodeData([{ node, preLength: 0 }]));
  }
  private elements: ReturnType<typeof originalStyle>[] = [];
  private layout = "";
  private current = -1;
  private readingOffset = 0;
  private starts = [0];

  constructor(parent: HTMLElement, readonly path: string, readonly html: string, readonly notesKey: string, notes: NoteData[]) {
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
    parent.replaceChildren(this.element);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    for (const note of notes) {
      for (const r of note.ranges) {
        try {
          const range = new NoteRangeData(r.startNodeIndex, r.startOffset, r.endNodeIndex, r.endOffset).toRange(this);
          selection.addRange(range);
          const color = ["yellow", "green", "blue", "red"][note.color];
          highlightElements(selection, `__highlight-${color} __highlight-bold`, this.originalNodesData);
        } catch (error) {
          console.warn("跳过无效的书签高亮", note.id, error);
        } finally {
          selection.removeAllRanges();
        }
      }
    }
  }

  async prepare() {
    const pending: Promise<void>[] = [];
    for (const link of this.element.querySelectorAll("link")) {
      if (!link.sheet) pending.push(resourceReady(link));
    }
    for (const image of this.element.querySelectorAll("img")) {
      image.loading = "eager";
      if (!image.complete) pending.push(resourceReady(image));
    }
    await Promise.all(pending);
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

  async show(page: number, anchor: string, style: StyleProperties, keepPosition: boolean, active: () => boolean) {
    const layout = JSON.stringify([innerWidth, innerHeight, style]);
    if (layout !== this.layout) {
      this.layout = "";
      this.element.style.columnWidth = this.element.style.width = innerWidth + "px";
      this.element.style.height = innerHeight + "px";
      this.applyStyle(style);
      this.element.style.left = "0";
      void this.element.offsetWidth;
      await document.fonts.ready;
      if (!active()) return;
      const count = Math.max(1, Math.round(this.element.scrollWidth / innerWidth));
      const lengths = window.measurePageLengths(this.element, count, innerWidth, 0);
      this.starts = [0];
      for (const length of lengths) this.starts.push(this.starts[this.starts.length - 1] + length);
      this.layout = layout;
      // 连续重排始终使用上一次主动翻页的位置，避免逐次向前取整。
      if (keepPosition && this.readingOffset > 0) {
        page = count - 1;
        while (page > 0 && this.starts[page] > this.readingOffset) page--;
      }
    }
    if (anchor) {
      const el = this.element.querySelector(`#${CSS.escape(anchor)}, a[name="${CSS.escape(anchor)}"]`);
      const rect = el?.getClientRects()[0];
      if (!rect) return { ...this.go(page), anchorMissing: true };
      page = Math.floor((rect.left - this.element.getBoundingClientRect().left) / innerWidth);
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
    this.element.style.left = `${-next * 100}vw`;
    return { page: next, total, length: this.starts[next + 1] - this.starts[next] };
  }
}
