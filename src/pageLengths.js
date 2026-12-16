// WebView 单栏和桌面双栏均按一屏的宽度分组，偏移单位与 DOM Range 一致（UTF-16）。
window.measurePageLengths = function (root, count, width, origin) {
  const lengths = Array(count).fill(0);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const pageOf = rect => Math.max(0, Math.min(count - 1,
    Math.floor(((rect.left + rect.right) / 2 - origin) / width)));

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue;
    if (!/\S/.test(text)) continue;
    range.selectNodeContents(node);
    const rects = range.getClientRects();
    if (!rects.length) continue;
    const last = pageOf(rects[rects.length - 1]);
    let start = 0;
    // 只对跨屏节点二分查找各屏的首字符，每段只分配一次。
    for (let page = pageOf(rects[0]); page < last; page++) {
      let lo = start, hi = text.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        range.setStart(node, mid);
        range.setEnd(node, mid + 1);
        const rect = range.getClientRects()[0];
        if (!rect || pageOf(rect) <= page) lo = mid + 1;
        else hi = mid;
      }
      lengths[page] += lo - start;
      start = lo;
    }
    lengths[last] += text.length - start;
  }
  return lengths;
};
