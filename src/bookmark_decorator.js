// 文字提取、移动和桌面 WebView 都用去空白的 UTF-16 偏移；图片占一个对象替换字符。
window.createReaderBookmarks = function (root, pageWidth = () => innerWidth) {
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
      if (node.parentElement.closest('style,script,title')) continue;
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
    const images = fragment.querySelectorAll('img');
    for (const image of images) image.replaceWith('\uFFFC');
    const content = images.length ? fragment.textContent.trim() : selected.toString().trim();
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
      return lo;
    }
    let n = at - item.start;
    const data = item.node.data;
    let i = 0;
    while (i < data.length && (/\s/.test(data[i]) || n-- > 0)) i++;
    if (end) r.setEnd(item.node, i + 1);
    else r.setStart(item.node, i);
    return lo;
  }

  function locate(mark) {
    const start = find(mark);
    if (start < 0) return null;
    const range = document.createRange();
    const first = point(range, start, false);
    const last = point(range, start + compact(mark.content).length - 1, true);
    return {range, first, last};
  }

  function closedDetail(mark) {
    const end = locate(mark)?.range.endContainer.parentElement;
    return end && !end.closest('summary') ? end.closest('details:not([open])') : null;
  }

  function pageOf(mark) {
    const rect = locate(mark)?.range.getClientRects()[0];
    if (!rect) return -1;
    const origin = root === document.body ? -window.scrollX : root.getBoundingClientRect().left;
    return Math.floor((rect.left - origin) / pageWidth());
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
  let highlights = [];
  const visible = [];
  let savedPages = new Set();
  // 跨段 Range 会包含整块元素的矩形。只取文字片段，绘制和点击共用这些坐标。
  const part = document.createRange();
  function* textRects({range, first, last}) {
    for (let i = first; i <= last; i++) {
      const {node, image} = entries[i];
      if (image) continue;
      part.setStart(node, i === first ? range.startOffset : 0);
      part.setEnd(node, i === last ? range.endOffset : node.length);
      yield* part.getClientRects();
    }
  }

  function paint(page) {
    const saved = savedPages.has(page);
    if (!highlights.length) return saved;
    if (!layer) {
      layer = document.createElement('div');
      layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:999';
      document.body.appendChild(layer);
    }
    const width = innerWidth;
    const lines = document.createDocumentFragment();
    visible.length = 0;
    for (const highlight of highlights) {
      for (const rect of textRects(highlight)) {
        if (rect.right <= 0 || rect.left >= width || !rect.width) continue;
        visible.push({uuid: highlight.uuid, rect});
        const line = document.createElement('div');
        line.style.cssText = `position:absolute;left:${rect.left}px;top:${rect.top + rect.height * .12}px;width:${rect.width}px;height:${rect.height * .86}px;background:#309e952b;border-bottom:1px solid #278b82bd;border-radius:2px`;
        lines.appendChild(line);
      }
    }
    layer.replaceChildren(lines);
    return saved;
  }

  function set(marks) {
    highlights = [];
    for (const mark of marks) {
      if (mark.kind !== 'highlight') continue;
      const location = locate(mark);
      if (location) highlights.push({uuid: mark.uuid, ...location});
    }
    savedPages = new Set(marks.filter(m => m.kind === 'bookmark').map(pageOf));
    if (!highlights.length) dispose();
  }
  function dispose() {
    visible.length = 0;
    layer?.remove();
    layer = undefined;
  }

  function tapHighlight(x, y) {
    const hit = visible.find(({rect}) => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom);
    if (!hit) return false;
    const {uuid, rect} = hit;
    window.flutter_inappwebview.callHandler('readerMenu', {uuid, x, top: rect.top, bottom: rect.bottom, whole: true});
    return true;
  }

  function highlightAt(selected) {
    return highlights.find(({range}) =>
      range.compareBoundaryPoints(Range.START_TO_START, selected) <= 0 &&
      range.compareBoundaryPoints(Range.END_TO_END, selected) >= 0)?.uuid;
  }
  return {selection, quick, closedDetail, pageOf, set, paint, dispose, highlightAt, tapHighlight};
};

// 拖动时只上报选区状态。菜单稳定后读取可见文本，用户点击划线才构造定位信息。
window.installReaderSelection = function (getMarks, desktop) {
  const send = (name, ...args) => window.flutter_inappwebview.callHandler(name, ...args);
  const selected = () => !window.getSelection().isCollapsed;
  let active = false, pending;
  function menu() {
    const selection = window.getSelection();
    if (!selection.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const plain = selection.toString().trim();
    if (!plain) return;
    const rect = range.getBoundingClientRect();
    const x = Math.max(0, Math.min(innerWidth, rect.left + rect.width / 2));
    const top = Math.max(0, rect.top);
    const bottom = Math.min(innerHeight, rect.bottom);
    const fragment = range.cloneContents();
    const containsImage = fragment.querySelector('img') !== null;
    const crossesFold = Array.from(fragment.querySelectorAll('details:not([open])')).some(details =>
      Array.from(details.childNodes).some(child => child.nodeName !== 'SUMMARY' && child.textContent.trim()));
    send('readerMenu', {x, top, bottom, plain, containsImage, crossesFold,
      uuid: crossesFold ? null : getMarks().highlightAt(range)});
  }
  window.takeReaderHighlight = () => {
    const mark = getMarks().selection();
    window.getSelection().removeAllRanges();
    return mark;
  };
  document.addEventListener('selectionchange', () => {
    const next = selected();
    if (next !== active) {
      active = next;
      send('selection', active);
    }
    if (!desktop) {
      clearTimeout(pending);
      if (next) pending = setTimeout(menu, 160);
    }
  });
  document.addEventListener('contextmenu', event => {
    if (!selected()) return;
    event.preventDefault();
    if (desktop) menu();
  });
  if (!desktop) return;
  document.addEventListener('mouseup', event => {
    if (event.button === 0) menu();
  });
  const editable = target => target.isContentEditable || target.closest('textarea,input');
  document.addEventListener('keydown', event => {
    if (editable(event.target) || !['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Escape'].includes(event.key)) return;
    if (selected()) {
      if (event.key === 'Escape') window.getSelection().removeAllRanges();
      return;
    }
    event.preventDefault();
    send('onKeyDown', event.key);
  });
  let down;
  document.addEventListener('mousedown', event => {
    down = event.button === 0 && !selected() && !editable(event.target) ? event : null;
  });
  document.addEventListener('click', event => {
    if (!down || selected() || event.timeStamp - down.timeStamp > 300) return;
    if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) <= 5) {
      const payload = window.readerTap(event.clientX, event.clientY);
      if (payload !== '') send('onMouseClick', payload);
    }
  });
};
