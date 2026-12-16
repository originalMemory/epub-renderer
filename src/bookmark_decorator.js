// 文字提取、移动和桌面 WebView 都用去空白的 UTF-16 偏移；图片占一个对象替换字符。
window.createReaderBookmarks = function (root) {
  const compact = text => text.replace(/\s+/g, '');
  let entries, text;
  function index() {
    if (entries) return;
    entries = [];
    const chunks = [];
    let start = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const image = node.nodeName === 'IMG';
      if (!image && node.nodeType !== Node.TEXT_NODE) continue;
      if (node.parentElement.closest('style,script,title,#epub-custom-context-menu')) continue;
      const value = image ? '\uFFFC' : compact(node.data);
      if (!value) continue;
      chunks.push(value);
      entries.push({node, image, start, end: start + value.length});
      start += value.length;
    }
    text = chunks.join('');
  }

  function make(start, content) {
    const end = start + compact(content).length;
    return {content, locator: {start, prefix: text.slice(Math.max(0, start - 50), start), suffix: text.slice(end, end + 50)}};
  }

  function selection() {
    const selected = window.getSelection();
    if (!selected || selected.isCollapsed || !selected.rangeCount) return null;
    const r = selected.getRangeAt(0);
    if (!root.contains(r.commonAncestorContainer)) return null;
    index();
    const first = entries.find(item => r.intersectsNode(item.node));
    if (!first) return null;
    const skip = first.node === r.startContainer ? compact(first.node.data.slice(0, r.startOffset)).length : 0;
    // Range.toString() 会丢掉图片，和章节索引中的位置不一致。
    const fragment = r.cloneContents();
    for (const node of fragment.querySelectorAll('style,script,title')) node.remove();
    for (const image of fragment.querySelectorAll('img')) image.replaceWith('\uFFFC');
    const content = fragment.textContent.trim();
    return content ? make(first.start + skip, content) : null;
  }

  function find(mark) {
    index();
    const {start, prefix, suffix} = mark.locator;
    const exact = compact(mark.content);
    if (!exact) return -1;
    if (text.startsWith(exact, start)) return start;
    const context = prefix + exact + suffix;
    const at = text.indexOf(context);
    if (at >= 0 && text.indexOf(context, at + 1) < 0) return at + prefix.length;
    const only = text.indexOf(exact);
    return only >= 0 && text.indexOf(exact, only + 1) < 0 ? only : -1;
  }

  function point(r, at, end) {
    let lo = 0, hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (entries[mid].end <= at) lo = mid + 1;
      else hi = mid;
    }
    const item = entries[lo];
    if (item.image) {
      if (end) r.setEndAfter(item.node);
      else r.setStartBefore(item.node);
      return;
    }
    let n = at - item.start;
    const data = item.node.data;
    let i = 0;
    while (i < data.length && (/\s/.test(data[i]) || n-- > 0)) i++;
    if (end) r.setEnd(item.node, i + 1);
    else r.setStart(item.node, i);
  }

  function locate(mark) {
    const start = find(mark);
    if (start < 0) return null;
    const range = document.createRange();
    point(range, start, false);
    point(range, start + compact(mark.content).length - 1, true);
    return range;
  }

  function pageOf(mark) {
    const rect = locate(mark)?.getClientRects()[0];
    if (!rect) return -1;
    const origin = root === document.body ? -window.scrollX : root.getBoundingClientRect().left;
    return Math.floor((rect.left - origin) / innerWidth);
  }

  function quick() {
    index();
    const r = document.createRange();
    for (const item of entries) {
      if (item.image) r.selectNode(item.node);
      else r.selectNodeContents(item.node);
      const rects = r.getClientRects();
      if (!rects.length || rects[rects.length - 1].right <= 0) continue;
      if (rects[0].left >= innerWidth) return null;
      if (item.image) return make(item.start, '\uFFFC');
      const data = item.node.data;
      let lo = 0, hi = data.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        r.setStart(item.node, mid);
        r.setEnd(item.node, mid + 1);
        if (r.getBoundingClientRect().right <= 0) lo = mid + 1;
        else hi = mid;
      }
      const content = Array.from(data.slice(lo, lo + 48).trimStart()).slice(0, 24).join('');
      if (content) return make(item.start + compact(data.slice(0, lo)).length, content);
    }
    return null;
  }

  let layer;
  let ranges = [];
  let savedPages = new Set();
  function paint(page) {
    const saved = savedPages.has(page);
    if (!ranges.length) return saved;
    if (!layer) {
      layer = document.createElement('div');
      layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:999';
      document.body.appendChild(layer);
    }
    const lines = document.createDocumentFragment();
    for (const range of ranges) {
      for (const rect of range.getClientRects()) {
        if (rect.right <= 0 || rect.left >= innerWidth || !rect.width) continue;
        const line = document.createElement('div');
        line.style.cssText = `position:absolute;left:${rect.left}px;top:${rect.top + rect.height * .12}px;width:${rect.width}px;height:${rect.height * .86}px;background:#309e952b;border-bottom:1px solid #278b82bd;border-radius:2px`;
        lines.appendChild(line);
      }
    }
    layer.replaceChildren(lines);
    return saved;
  }

  function set(marks) {
    ranges = marks.filter(m => m.kind === 'highlight').map(locate).filter(Boolean);
    savedPages = new Set(marks.filter(m => m.kind === 'bookmark').map(pageOf));
    if (!ranges.length) dispose();
  }
  function dispose() { layer?.remove(); layer = undefined; }
  return {selection, quick, pageOf, set, paint, dispose};
};
