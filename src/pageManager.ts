import urlJoin from "url-join";
import Page, { StyleProperties, StyleThemes } from "./components/page";
import {
  notifyLoad,
  notifyReady,
  notifySelection,
  onCSS,
  onPage,
  onPageAnchor,
  onPageElement,
  onPageNode,
  onPageTextNode,
  onClearSelection,
  onStyle,
  notifyLink,
  notifyNotePress,
} from "./controllerCom";
import InnerLocation from "./models/innerLocation";
import NoteData, { NoteRangeData } from "./models/noteData";
import QuickSelection from "./quickSelection";
import { assert } from "./utils/assert";
import clearSelection from "./utils/clearSelection";

const isUrlRegex = new RegExp("^(?:[a-z+]+:)?//", "i");

class PageManager {
  page: Page | null = null;
  pageFilePath: string | null = null;
  pageInnerLocation: InnerLocation | null = null;
  queuedPage: {
    pageFilePath: string;
    innerLocation: InnerLocation;
    forced: boolean;
    notesData: NoteData[];
  } | null = null;
  makingPage: boolean = false;
  /** fetch/processPage 异步期间若又来了 onPage，递增后用于丢弃过期结果（与旧 assets/index.html 一致） */
  pageVersion: number = 0;

  quickSelection = new QuickSelection();
  additionalCSSElement: HTMLStyleElement;
  fontCSSElement: HTMLStyleElement;
  style: StyleProperties = {
    margin: {
      side: 28,
      top: 50,
      bottom: 20,
    },
    fontSizeMultiplier: 1.125,
    lineHeightMultiplier: 1.2,
    weightMultiplier: 1,
    letterSpacingAdder: 0,
    wordSpacingAdder: 0,
    align: "left",
    fontFamily: "Arial",
    fontPath: "",
    theme: StyleThemes.dark,
  };

  constructor(public parent: HTMLElement) {
    this.additionalCSSElement = document.createElement("style");
    document.head.appendChild(this.additionalCSSElement);
    this.fontCSSElement = document.createElement("style");
    document.head.appendChild(this.fontCSSElement);

    onPage(this.onPage.bind(this));
    onPageAnchor(this.onPage.bind(this));
    onPageElement(this.onPage.bind(this));
    onPageNode(this.onPage.bind(this));
    onPageTextNode(this.onPage.bind(this));
    onStyle(this.onStyle.bind(this));
    onCSS(this.onCSS.bind(this));
    onClearSelection(this.onClearSelection.bind(this));

    document.addEventListener("selectionchange", this.onSelection.bind(this));
    this.quickSelection.toggle(true);

    notifyLoad();
  }

  async processPage(page: Page) {
    console.log("waiting for links to load");
    await Promise.all(
      Array.from(page.container.querySelectorAll("link"))
        .filter((link) => link.getAttribute("type") == "text/css")
        .map(
          (link) =>
            new Promise((resolve) => {
              link.onload = link.onerror = resolve;
            })
        )
    ).then(() => {
      console.log("links finished loading");
    });

    console.log("waiting for images to load");
    await Promise.all(
      Array.from(page.container.querySelectorAll("img"))
        .filter((img) => !img.complete)
        .map(
          (img) =>
            new Promise((resolve) => {
              img.onload = img.onerror = resolve;
            })
        )
    ).then(() => {
      console.log("images finished loading");
    });

    Array.from(page.container.getElementsByTagName("a")).forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const href = a.getAttribute("href");
        if (href) {
          let link: string;
          link = href.trim();

          if (!isUrlRegex.test(href)) {
            switch (link[0]) {
              case "#":
                link = window.location.pathname + link;
                break;
              default:
                link = urlJoin(window.location.pathname, "..", link);
                break;
            }
          }

          if (link[0] === "/") {
            link = link.substring(1);
          }

          notifyLink(link);
        }
      });
    });
  }

  quickClicked = false;
  selectionDelay: NodeJS.Timeout | null = null;

  onSelection() {
    if (this.selectionDelay) {
      clearTimeout(this.selectionDelay);
    }
    this.selectionDelay = setTimeout(() => {
      const selection = window.getSelection();
      const text = selection?.toString() ?? "";
      const ranges: Range[] = [];

      if (selection) {
        for (let i = 0; i < selection.rangeCount; i++) {
          ranges.push(selection.getRangeAt(i));
        }
      }

      // const noteElementsKeys = [...this.page!.noteElements.keys()];

      // const selectedNoteIds = getNodesFromSelection(selection!)
      //   .map((node) =>
      //     noteElementsKeys.find((key) => {
      //       return this.page!.noteElements.get(key)?.includes(
      //         node.parentElement!
      //       );
      //     })
      //   )
      //   .filter((id) => typeof id === "string") as string[];

      notifySelection(
        text,
        ranges.map((range) => NoteRangeData.fromRange(this.page!, range)),
        text.length > 0
          ? window.getSelection()!.getRangeAt(0).getBoundingClientRect()
          : new DOMRect(0, 0, 0, 0)
      );
    }, 100);
  }

  onNotePress(noteId: string) {
    window.getSelection()?.removeAllRanges();
    notifyNotePress(noteId);
  }

  async onPage(
    pageFilePath: string,
    innerLocation: InnerLocation,
    forced: boolean,
    notesData: NoteData[]
  ) {
    notesData.forEach(
      (note) =>
        (note.ranges = note.ranges.map(
          (range) =>
            new NoteRangeData(
              range.startNodeIndex,
              range.startOffset,
              range.endNodeIndex,
              range.endOffset
            )
        ))
    );

    const version = ++this.pageVersion;

    if (this.makingPage) {
      this.queuedPage = {
        pageFilePath,
        innerLocation,
        forced,
        notesData,
      };
      return;
    }

    // 与旧包一致：进入主流程时置 makingPage，并用逗号表达式等价于先赋值再判断
    if (
      ((this.makingPage = true),
      forced ||
        innerLocation.identifier != this.pageInnerLocation?.identifier ||
        pageFilePath != this.pageFilePath)
    ) {
      if (forced || pageFilePath != this.pageFilePath) {
        window.history.pushState("", "", "/");
        const html = await (await fetch(pageFilePath)).text();

        if (this.pageVersion !== version) {
          console.log(
            `onPage version expired: ${version} vs ${this.pageVersion}, skipping page creation`
          );
          this.makingPage = false;
          return;
        }

        this.page?.destroy();
        this.pageFilePath = pageFilePath;
        window.history.pushState("", "", pageFilePath);
        this.page = new Page(
          this.parent,
          html!,
          this.style,
          notesData,
          this.onNotePress.bind(this)
        );
        await this.processPage(this.page);

        if (this.pageVersion !== version) {
          console.log(
            `onPage version expired after processPage: ${version} vs ${this.pageVersion}`
          );
          this.makingPage = false;
          return;
        }

        this.page.initialize();
      }

      assert(this.page != null, "Page should not be null");

      this.pageInnerLocation = innerLocation;
      this.page.innerPage =
        this.page.getInnerPageFromInnerLocation(innerLocation);
      this.page.applyStyleShowInnerPage();
    }

    this.makingPage = false;

    if (this.queuedPage) {
      const q = this.queuedPage;
      this.queuedPage = null;
      this.onPage(q.pageFilePath, q.innerLocation, q.forced, q.notesData);
    } else {
      this.onPageReady();
    }
  }

  onStyle(style: StyleProperties) {
    this.style = style;
    let theme: string;
    switch (style.theme) {
      case StyleThemes.light:
        theme = "light";
        break;
      case StyleThemes.dark:
        theme = "dark";
        break;
    }
    document.getElementsByTagName("html")[0].className = theme;
    this.page?.unsafelySetStyle(style);
  }

  onCSS(css: string) {
    this.additionalCSSElement.innerHTML = css;
  }

  onPageReady() {
    const pageWordLengths = this.page!.computePageWordLengths();
    notifyReady(
      this.page!.innerPage,
      this.page!.innerPages,
      this.page!.passedAnchors,
      this.page!.consistentInnerLocation!,
      pageWordLengths
    );
  }

  onClearSelection() {
    clearSelection();
  }
}

export default PageManager;
