/* replace.js — 查找替换 */
import { Core } from './book.js';
import { Xhtml as X } from './importer.js';

var FR = {};

FR.state = {
  query: '',
  replace: '',
  caseSensitive: false,
  wholeWord: false,
  scope: 'chapter',      // 'chapter' | 'book'
  curAbs: -1,            // 当前命中的字符偏移（-1 表示尚未定位）
  curChapter: -1
};

function escapeRegex(s) {
  return String(s).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
}

function buildRegex() {
  var q = FR.state.query || '';
  if (!q) return null;
  var flags = 'g' + (FR.state.caseSensitive ? '' : 'i');
  var pattern = (FR.state.wholeWord ? '\\b' : '') + escapeRegex(q) + (FR.state.wholeWord ? '\\b' : '');
  try { return new RegExp(pattern, flags); } catch (e) { return null; }
}

function canvasDoc() {
  return global.Canvas && global.Canvas.doc;
}

function currentIndex(book) {
  return (book && typeof book._activeIndex === 'number') ? book._activeIndex : 0;
}

/**
 * 收集一份文档正文里的全部命中。
 * 每个命中记录所在文本节点与节点内起止位置；abs 为按文本节点顺序累计的字符偏移，
 * 仅用于比较先后（同一文档内一致即可）。
 */
function collectInDoc(doc) {
  var re = buildRegex();
  var out = [];
  if (!doc || !doc.body || !re) return out;
  var walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, null);
  var n, walked = 0;
  while ((n = walker.nextNode())) {
    var p = n.parentNode;
    var tag = p && (p.localName || '').toLowerCase();
    var txt = n.nodeValue || '';
    if (tag !== 'script' && tag !== 'style' && txt) {
      re.lastIndex = 0;
      var m;
      while ((m = re.exec(txt))) {
        out.push({ node: n, start: m.index, end: m.index + m[0].length, abs: walked + m.index });
        if (m[0].length === 0) re.lastIndex++;
        if (out.length >= 20000) break;
      }
    }
    walked += txt.length;
  }
  return out;
}

function countInText(text, re) {
  if (!text || !re) return 0;
  re.lastIndex = 0;
  var n = 0, m;
  while ((m = re.exec(text))) {
    n++;
    if (m[0].length === 0) re.lastIndex++;
    if (n >= 20000) break;
  }
  return n;
}

/** 当前章节（画布内）命中总数 */
FR.countInCurrentChapter = function () {
  return collectInDoc(canvasDoc()).length;
};

/** 当前查找范围的命中总数：本章 = 画布当前章；全书 = 各章之和（当前章用画布实时文本） */
FR.countInScope = function (book) {
  if (!book) return 0;
  var re = buildRegex();
  if (!re) return 0;
  if (FR.state.scope !== 'book') return FR.countInCurrentChapter();
  var total = 0;
  var idx = currentIndex(book);
  for (var i = 0; i < book.chapters.length; i++) {
    var ch = book.chapters[i];
    if (i === idx && canvasDoc() && global.Canvas.chapter === ch) {
      total += FR.countInCurrentChapter();
    } else if (ch.doc && ch.doc.body) {
      total += countInText(ch.doc.body.textContent || '', re);
    }
  }
  return total;
};

/** 把某个命中设为选区并滚动到视野中 */
function locateMatch(doc, m) {
  var range;
  try {
    range = doc.createRange();
    range.setStart(m.node, m.start);
    range.setEnd(m.node, m.end);
  } catch (e) { return false; }
  var sel = doc.getSelection();
  if (!sel) return false;
  sel.removeAllRanges();
  sel.addRange(range);
  try {
    var rect = range.getBoundingClientRect();
    var win = doc.defaultView;
    var scroller = doc.scrollingElement || doc.body;
    var vh = (win && win.innerHeight) || 600;
    if (rect && (rect.top < 0 || rect.bottom > vh)) {
      scroller.scrollTop += rect.top - vh / 2;
    }
  } catch (e) { /* ignore */ }
  return true;
}

/**
 * 在当前章内按方向找下一个命中。
 * dir = 1：abs 大于 curAbs 的第一个；dir = -1：abs 小于 curAbs 的最后一个。
 * curAbs = -1 表示从头开始：dir = 1 取第一个，dir = -1 取最后一个。
 * wrap = true 时，找不到就回绕到另一端。
 */
function stepInChapter(doc, dir, curAbs, wrap) {
  var ms = collectInDoc(doc);
  if (!ms.length) return null;
  var hit = null;
  if (dir > 0) {
    for (var i = 0; i < ms.length; i++) {
      if (curAbs < 0 || ms[i].abs > curAbs) { hit = ms[i]; break; }
    }
    if (!hit && wrap) hit = ms[0];
  } else {
    for (var j = ms.length - 1; j >= 0; j--) {
      if (curAbs < 0 || ms[j].abs < curAbs) { hit = ms[j]; break; }
    }
    if (!hit && wrap) hit = ms[ms.length - 1];
  }
  return hit;
}

/** 查找下一个（dir = 1 下一个 / -1 上一个）。返回是否命中。全书范围会跨章。 */
FR.findNext = async function (book, dir) {
  var st = FR.state;
  var doc = canvasDoc();
  if (!book || !doc || !buildRegex()) return false;

  var idx = currentIndex(book);
  if (st.curChapter !== idx) {
    st.curChapter = idx;
    st.curAbs = -1;
  }

  var hit = stepInChapter(doc, dir, st.curAbs, false);
  if (hit) {
    locateMatch(doc, hit);
    st.curAbs = hit.abs;
    return true;
  }

  if (st.scope !== 'book') {
    // 本章内回绕
    hit = stepInChapter(doc, dir, st.curAbs, true);
    if (hit) {
      locateMatch(doc, hit);
      st.curAbs = hit.abs;
      return true;
    }
    return false;
  }

  // 全书范围：按方向逐章查找（最后回到本章开头/结尾）
  var re = buildRegex();
  var n = book.chapters.length;
  for (var step = 1; step <= n; step++) {
    var j = ((idx + dir * step) % n + n) % n;
    var ch = book.chapters[j];
    if (!ch || !ch.doc || !ch.doc.body) continue;
    if (j !== idx) {
      // 当前章之外：先看这一章有没有命中，有才切过去（避免无谓地重绘画布）
      if (!countInText(ch.doc.body.textContent || '', re)) continue;
      if (!global.App || !global.App.selectChapterSilent) return false;
      await global.App.selectChapterSilent(j);
      doc = canvasDoc();
      if (!doc) return false;
    }
    st.curChapter = j;
    st.curAbs = -1;
    hit = stepInChapter(doc, dir, -1, true);
    if (hit) {
      locateMatch(doc, hit);
      st.curAbs = hit.abs;
      return true;
    }
  }
  return false;
};

FR.resetChapter = function () {
  FR.state.curChapter = -1;
  FR.state.curAbs = -1;
};

/* ---------------- 替换 ---------------- */

/** 用 execCommand 在当前选区写入替换文本（可撤销）；返回是否成功 */
function insertReplacement(doc, text) {
  try { doc.defaultView.focus(); } catch (e) { /* ignore */ }
  try { global.Canvas.iframe && global.Canvas.iframe.focus(); } catch (e) { /* ignore */ }
  var ok = false;
  try { ok = doc.execCommand('insertText', false, text); } catch (e) { ok = false; }
  return ok;
}

/** 当前选区起点在正文文本中的字符偏移（与 collectInDoc 的 abs 同一坐标系） */
function absOffsetOf(doc, node, offset) {
  if (!doc || !doc.body || !node) return -1;
  var walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, null);
  var n, walked = 0;
  while ((n = walker.nextNode())) {
    if (n === node) return walked + offset;
    walked += (n.nodeValue || '').length;
  }
  return -1;
}

/** 替换当前选中的命中（必须先 findNext 定位过），走 execCommand 可撤销；替换后自动跳到下一个 */
FR.replaceOne = async function (book) {
  var st = FR.state;
  var doc = canvasDoc();
  if (!doc || !st.query) return false;

  // 若当前选区不在命中上，先定位一次
  var sel = doc.getSelection();
  var selText = '';
  var r = null;
  if (sel && sel.rangeCount) {
    r = sel.getRangeAt(0);
    selText = r.toString();
  }
  var same = selText.length &&
    (st.caseSensitive ? selText === st.query : selText.toLowerCase() === st.query.toLowerCase());

  if (!same) {
    var found = await FR.findNext(book, 1);
    if (!found) return false;
    sel = doc.getSelection();
    if (!sel || !sel.rangeCount) return false;
    r = sel.getRangeAt(0);
  }

  var startAbs = absOffsetOf(doc, r.startContainer, r.startOffset);
  var ok = insertReplacement(doc, st.replace);
  if (ok && startAbs >= 0) {
    st.curAbs = startAbs + (st.replace || '').length - 1;
    st.curChapter = currentIndex(book);
  }
  if (global.Canvas.onChange) global.Canvas.onChange();
  // 替换后自动跳到下一个
  await FR.findNext(book, 1);
  return ok;
};

/**
 * 全部替换（当前范围）。
 * 每章内从右往左替换（不影响左侧命中的位置，替换文本含查找串也不会死循环）。
 * 替换前为涉及的章节拍快照，返回在 snapshot 里，供“撤销本次替换”使用。
 */
FR.replaceAll = async function (book) {
  var st = FR.state;
  if (!book || !st.query) return { replaced: 0, chapters: 0, snapshot: null };
  var re = buildRegex();
  if (!re) return { replaced: 0, chapters: 0, snapshot: null };

  var indices = [];
  if (st.scope === 'chapter') indices.push(currentIndex(book));
  else for (var i = 0; i < book.chapters.length; i++) indices.push(i);

  var origIndex = currentIndex(book);

  // 先把当前编辑章写回章节文档，保证快照与后续切换一致
  if (global.Canvas.doc) global.Canvas.flush();

  var snapshot = { book: book, items: [] };
  indices.forEach(function (idx) {
    var ch = book.chapters[idx];
    if (ch && ch.doc && ch.doc.body) {
      snapshot.items.push({ ch: ch, html: X.serializeChildren(ch.doc.body) });
    }
  });

  var replaced = 0;
  var touched = 0;

  for (var k = 0; k < indices.length; k++) {
    var idx = indices[k];
    var ch = book.chapters[idx];
    if (!ch) continue;

    if (currentIndex(book) !== idx) {
      if (global.App && global.App.selectChapterSilent) await global.App.selectChapterSilent(idx);
      else continue;
    }
    var doc = canvasDoc();
    if (!doc) continue;

    var did = 0;
    var boundary = Infinity;
    var guard = 0;
    while (guard < 5000) {
      guard++;
      var ms = collectInDoc(doc);
      var target = null;
      for (var t = ms.length - 1; t >= 0; t--) {
        if (ms[t].abs < boundary) { target = ms[t]; break; }
      }
      if (!target) break;
      locateMatch(doc, target);
      var ok = insertReplacement(doc, st.replace);
      if (!ok) break;
      boundary = target.abs;
      replaced++;
      did++;
    }
    if (did > 0) touched++;
  }

  // 回到用户原来所在的章节
  if (currentIndex(book) !== origIndex && global.App && global.App.selectChapterSilent) {
    await global.App.selectChapterSilent(origIndex);
  }
  if (replaced > 0) {
    FR.resetChapter();
    if (global.Canvas.onChange) global.Canvas.onChange();
  }
  return { replaced: replaced, chapters: touched, snapshot: replaced > 0 ? snapshot : null };
};

export { FR as FindRepl };