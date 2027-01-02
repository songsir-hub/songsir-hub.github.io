/* retouch.js — 所见即所得编辑画布 */
import { Core } from './book.js';
import { Xhtml as X } from './importer.js';
import { Parse as P } from './importer.js';

var Canvas = {
  iframe: null,
  doc: null,
  book: null,
  chapter: null,
  savedRange: null,
  onChange: null,
  onSelection: null,
  zoom: 1,

  init: function (iframe) {
    this.iframe = iframe;
  },

  /* ---------- 资源与样式 ---------- */

  assetUrl: async function (book, path) {
    if (!book._urls) book._urls = new Map();
    if (book._urls.has(path)) return book._urls.get(path);
    var f = book.files.get(path);
    if (!f) return null;
    var bytes = await f.bytes();
    var url = Core.dataUrl(bytes, f.mediaType);
    book._urls.set(path, url);
    return url;
  },

  resolveRef: async function (book, ref, baseDir) {
    if (!ref) return null;
    var r = String(ref).trim();
    if (!r) return null;
    if (/^(data:|https?:|mailto:|tel:|javascript:|#)/i.test(r)) return null;
    var clean = r.split('#')[0].split('?')[0];
    if (!clean) return null;
    var path = Core.normalizePath(baseDir ? baseDir + '/' + Core.safeDecode(clean) : Core.safeDecode(clean));
    var f = book.files.get(path);
    if (!f) return null;
    var isMedia = Core.isImage(f.mediaType) || /^(audio|video|font)\//.test(f.mediaType);
    if (!isMedia) return null;
    return await this.assetUrl(book, path);
  },

  rewriteCss: async function (book, css, baseDir, depth) {
    depth = depth || 0;
    var self = this;
    var out = '';
    var last = 0;
    var importRe = /@import\s+(?:url\(\s*)?["']?([^"'\s)]+)["']?\s*\)?[^;]*;/gi;
    var m;

    if (depth < 4) {
      while ((m = importRe.exec(css))) {
        out += css.slice(last, m.index);
        last = m.index + m[0].length;
        var target = m[1];
        var sub = null;
        if (target && !/^(data:|https?:)/i.test(target)) {
          var p = Core.normalizePath(baseDir ? baseDir + '/' + Core.safeDecode(target) : Core.safeDecode(target));
          var f = book.files.get(p);
          if (f) {
            try {
              var text = Core.decodeText(await f.bytes());
              sub = await this.rewriteCss(book, text, Core.dirname(p), depth + 1);
            } catch (e) { sub = null; }
          }
        }
        out += sub === null ? m[0] : sub;
      }
    }
    out += css.slice(last);
    css = out;

    out = '';
    last = 0;
    var urlRe = /url\(\s*(['"]?)([^'")]*)\1\s*\)/gi;
    while ((m = urlRe.exec(css))) {
      out += css.slice(last, m.index);
      last = m.index + m[0].length;
      var raw = (m[2] || '').trim();
      var url = null;
      if (raw && !/^(data:|https?:|#|about:)/i.test(raw)) {
        url = await self.resolveRef(book, raw, baseDir);
      }
      out += url ? 'url("' + url + '")' : m[0];
    }
    out += css.slice(last);
    return out;
  },

  collectCss: async function (book, chapter) {
    if (chapter._displayCss) return chapter._displayCss;
    var result = [];
    var chapterDir = Core.dirname(chapter.path);
    var styles = chapter.styles || [];
    for (var i = 0; i < styles.length; i++) {
      var s = styles[i];
      if (s.kind === 'style') {
        result.push(await this.rewriteCss(book, s.text || '', chapterDir, 0));
      } else if (s.kind === 'link' && s.href) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(s.href)) continue;
        if (s.media && !/^(all|screen)?$/i.test(s.media.trim())) continue;
        var p = Core.normalizePath(Core.joinPath(chapterDir, Core.safeDecode(s.href.split('#')[0])));
        var f = book.files.get(p);
        if (!f) continue;
        try {
          var text = Core.decodeText(await f.bytes());
          result.push(await this.rewriteCss(book, text, Core.dirname(p), 0));
        } catch (e) { /* 忽略无法读取的样式表 */ }
      }
    }
    chapter._displayCss = result;
    return result;
  },

  /* ---------- 载入章节 ---------- */

  show: async function (book, chapter) {
    this.book = book;
    this.chapter = chapter;
    this.savedRange = null;

    var iframe = this.iframe;
    var d = iframe.contentDocument;
    d.open();
    d.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title></title></head><body></body></html>');
    d.close();

    var doc = iframe.contentDocument;
    var lang = book.meta.language || 'zh-CN';
    doc.documentElement.lang = lang;

    var styleEl = doc.createElement('style');
    styleEl.textContent = BASE_CSS;
    doc.head.appendChild(styleEl);

    var cssList = await this.collectCss(book, chapter);
    cssList.forEach(function (css) {
      var s = doc.createElement('style');
      s.textContent = css;
      doc.head.appendChild(s);
    });

    var body = doc.body;
    (chapter.bodyAttrs || []).forEach(function (a) {
      var n = String(a.name || '').toLowerCase();
      if (!n || n === 'style' || n === 'contenteditable' || n.indexOf('data-') === 0) return;
      try { body.setAttribute(a.name, a.value || ''); } catch (e) { /* 忽略非法属性 */ }
    });
    body.style.padding = '30px 36px 48px';
    body.style.minHeight = '100%';

    // 先在游离文档中改写资源地址，避免浏览器按相对路径发起真实请求
    var stage = doc.implementation.createHTMLDocument('stage');
    var pending = [];
    for (var n = chapter.doc.body.firstChild; n; n = n.nextSibling) {
      var clone = stage.importNode(n, true);
      this.stripAssetSources(clone, pending);
      stage.body.appendChild(clone);
    }
    this.doc = doc;
    await this.applyAssets(book, chapter, pending);
    while (stage.body.firstChild) body.appendChild(doc.adoptNode(stage.body.firstChild));

    body.setAttribute('contenteditable', 'true');
    body.setAttribute('spellcheck', 'false');

    this.bind();
    iframe.classList.add('is-ready');
    this.applyZoom(this.zoom);
    return doc;
  },

  /** 摘下资源地址并记录，避免离线环境下产生无效请求 */
  stripAssetSources: function (node, pending) {
    if (!node || node.nodeType !== 1) return;
    var list = [node].concat(Array.prototype.slice.call(
      node.getElementsByTagName ? node.getElementsByTagName('*') : []));
    list.forEach(function (el) {
      var tag = (el.localName || '').toLowerCase();
      if (tag === 'link' || tag === 'meta') { el.remove(); return; }
      var attr = null;
      if (tag === 'img' || tag === 'source' || tag === 'audio' || tag === 'video' || tag === 'track') attr = 'src';
      else if (tag === 'image' || tag === 'use') attr = el.hasAttribute('xlink:href') ? 'xlink:href' : 'href';
      if (!attr) return;
      var val = el.getAttribute(attr);
      if (val) {
        el.removeAttribute(attr);
        el.removeAttribute('srcset');
        el.removeAttribute('sizes');
      }
      pending.push({ el: el, tag: tag, attr: attr, val: val });
    });
  },

  applyAssets: async function (book, chapter, pending) {
    var baseDir = Core.dirname(chapter.path);
    for (var i = 0; i < pending.length; i++) {
      var p = pending[i];
      var el = p.el;
      var tag = p.tag;
      var val = p.val;
      if (!val) {
        if (tag === 'img') {
          el.setAttribute('alt', el.getAttribute('alt') || '图片缺失');
          el.setAttribute('data-ehe-missing', '1');
        }
        continue;
      }
      if (/^(data:|https?:)/i.test(val)) {
        el.setAttribute(p.attr, val);
        continue;
      }
      var url = await this.resolveRef(book, val, baseDir);
      el.setAttribute('data-epub-src', val);
      if (url) {
        if (tag === 'image' || tag === 'use') {
          el.setAttribute('href', url);
          if (p.attr === 'xlink:href') el.setAttributeNS(X.XLINK_NS, 'xlink:href', url);
        } else {
          el.setAttribute('src', url);
        }
      } else if (tag === 'img') {
        el.setAttribute('data-ehe-missing', '1');
        if (!el.getAttribute('alt')) el.setAttribute('alt', '图片：' + Core.basename(Core.safeDecode(val)));
      }
    }
  },

  /* ---------- 事件 ---------- */

  bind: function () {
    var self = this;
    var doc = this.doc;
    this.loadToken = (this.loadToken || 0) + 1;
    var token = this.loadToken;
    var alive = function () { return self.loadToken === token; };

    doc.addEventListener('click', function (e) {
      if (!alive()) return;
      var a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (a) e.preventDefault();
    }, true);

    doc.addEventListener('selectionchange', function () {
      if (!alive()) return;
      self.saveSelection();
      if (self.onSelection) self.onSelection();
    });

    var handleInput = Core.debounce(function () {
      if (!alive()) return;
      if (self.onChange) self.onChange();
    }, 160);
    doc.addEventListener('input', handleInput);

    doc.addEventListener('paste', function (e) {
      if (!alive()) return;
      var cd = e.clipboardData;
      if (!cd) return;
      var html = cd.getData('text/html');
      var text = cd.getData('text/plain');
      var files = cd.files;
      if (files && files.length) {
        var imgs = Array.prototype.slice.call(files).filter(function (f) { return /^image\//.test(f.type); });
        if (imgs.length && global.App && App.insertImageFiles) {
          e.preventDefault();
          App.insertImageFiles(imgs);
          return;
        }
      }
      if (html) {
        e.preventDefault();
        doc.execCommand('insertHTML', false, sanitizePasted(html));
      } else if (text) {
        e.preventDefault();
        doc.execCommand('insertText', false, text);
      }
    });

    // 画布内拖入文件：允许浏览器把 drop 交给我们处理（否则默认会导航 iframe）
    doc.addEventListener('dragover', function (e) {
      if (!alive()) return;
      var dt = e.dataTransfer;
      if (dt && Array.prototype.indexOf.call(dt.types || [], 'Files') >= 0) {
        e.preventDefault();
        dt.dropEffect = 'copy';
      }
    });

    doc.addEventListener('drop', function (e) {
      if (!alive()) return;
      var files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      e.preventDefault();
      var list = Array.prototype.slice.call(files);
      var imgs = list.filter(function (f) { return /^image\//.test(f.type); });
      if (imgs.length) {
        if (global.App && App.insertImageFiles) App.insertImageFiles(imgs);
      } else if (global.App && App.openFileWithConfirm) {
        // 拖入的是文档（epub / txt / md / docx / html）：与拖到画布外一致，直接打开
        App.openFileWithConfirm(list[0]);
      }
    });

    doc.addEventListener('keydown', function (e) {
      if (!alive()) return;
      var meta = e.ctrlKey || e.metaKey;
      if (meta && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        if (global.App) App.exportDoc();
      } else if (meta && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if (global.App) App.openLinkDialog();
      } else if (meta && (e.key === 'h' || e.key === 'H' || e.key === 'f' || e.key === 'F')) {
        // 编辑区里按 Ctrl+H / Ctrl+F：打开查找替换（父文档收不到 iframe 内的按键）
        e.preventDefault();
        if (global.App && App.openFindBar) App.openFindBar();
      }
    });
  },

  saveSelection: function () {
    var doc = this.doc;
    if (!doc) return;
    var sel = doc.getSelection();
    if (!sel || !sel.rangeCount) return;
    var r = sel.getRangeAt(0);
    if (!doc.body.contains(r.commonAncestorContainer)) return;
    this.savedRange = r.cloneRange();
  },

  restoreSelection: function () {
    var doc = this.doc;
    if (!doc) return;
    var sel = doc.getSelection();
    if (!sel) return;
    var range = this.savedRange;
    if (range && range.startContainer && doc.body.contains(range.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    if (!sel.rangeCount) {
      var r = doc.createRange();
      r.selectNodeContents(doc.body);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
  },

  focus: function () {
    try { this.iframe.focus(); } catch (e) { /* ignore */ }
    if (this.doc) {
      try { this.doc.body.focus(); } catch (e) { /* ignore */ }
      this.restoreSelection();
    }
  },

  exec: function (cmd, value) {
    if (!this.doc) return false;
    this.focus();
    var ok = false;
    try { ok = this.doc.execCommand(cmd, false, value === undefined ? null : value); } catch (e) { ok = false; }
    // Chrome 的 insertHorizontalRule 会插入 <hr id="null">，同章多条会产生重复 id，导出即不合规
    if (cmd === 'insertHorizontalRule' && this.doc.body) {
      Array.prototype.slice.call(this.doc.body.querySelectorAll('hr[id="null"], hr[id=""]')).forEach(function (hr) {
        hr.removeAttribute('id');
      });
    }
    this.saveSelection();
    if (this.onChange) this.onChange();
    return ok;
  },

  insertHtml: function (html) {
    if (!this.doc) return;
    this.focus();
    this.doc.execCommand('insertHTML', false, html);
    this.saveSelection();
    if (this.onChange) this.onChange();
  },

  insertImage: async function (book, assetPath) {
    var url = await this.assetUrl(book, assetPath);
    if (!url) throw new Error('无法读取该图片');
    var ch = this.chapter;
    var attrs = ' src="' + url + '" alt=""';
    if (book.kind === 'epub') {
      var rel = Core.relative(Core.dirname(ch.path), assetPath);
      attrs += ' data-epub-src="' + Core.escapeAttr(rel) + '"';
    }
    this.insertHtml('<img' + attrs + '/>');
  },

  blockEl: function () {
    var doc = this.doc;
    if (!doc) return null;
    var sel = doc.getSelection();
    if (!sel || !sel.anchorNode) return null;
    var el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentNode;
    while (el && el !== doc.body) {
      var t = (el.localName || '').toLowerCase();
      if (/^(p|h1|h2|h3|h4|h5|h6|blockquote|pre|li|div|td|th|figcaption)$/.test(t)) return el;
      el = el.parentNode;
    }
    return doc.body;
  },

  blockTag: function () {
    var el = this.blockEl();
    if (!el || el === this.doc.body) return 'p';
    return (el.localName || 'p').toLowerCase();
  },

  /** 工具栏状态：对齐与列表用计算样式判断，比 queryCommandState 更可靠 */
  stateOf: function (cmd) {
    if (!this.doc) return false;
    if (cmd === 'justifyLeft' || cmd === 'justifyCenter' || cmd === 'justifyRight') {
      var block = this.blockEl();
      var align = 'left';
      try {
        align = this.doc.defaultView.getComputedStyle(block).textAlign || 'left';
      } catch (e) { align = 'left'; }
      if (align === 'start' || align === 'justify' || align === 'initial') align = 'left';
      return cmd === 'justify' + align.charAt(0).toUpperCase() + align.slice(1);
    }
    if (cmd === 'insertUnorderedList' || cmd === 'insertOrderedList') {
      var want = cmd === 'insertUnorderedList' ? 'ul' : 'ol';
      var el = this.blockEl();
      while (el && el !== this.doc.body) {
        if ((el.localName || '').toLowerCase() === want) return true;
        el = el.parentNode;
      }
      return false;
    }
    return this.queryState(cmd);
  },

  currentAnchor: function () {
    var doc = this.doc;
    if (!doc) return null;
    var sel = doc.getSelection();
    if (!sel || !sel.anchorNode) return null;
    var el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentNode;
    while (el && el !== doc.body) {
      if ((el.localName || '').toLowerCase() === 'a') return el;
      el = el.parentNode;
    }
    return null;
  },

  queryState: function (cmd) {
    if (!this.doc) return false;
    try { return this.doc.queryCommandState(cmd); } catch (e) { return false; }
  },

  /** 把编辑结果写回章节的规范文档 */
  flush: function () {
    var doc = this.doc;
    var chapter = this.chapter;
    if (!doc || !chapter) return false;

    var liveBody = doc.body;
    Array.prototype.slice.call(liveBody.querySelectorAll('style')).forEach(function (s) {
      var text = (s.textContent || '').trim();
      if (text) chapter.styles.push({ kind: 'style', text: text });
      s.remove();
    });

    var clone = liveBody.cloneNode(true);
    clone.removeAttribute('contenteditable');
    clone.removeAttribute('style');
    clone.removeAttribute('spellcheck');

    // 先把节点搬进章节的惰性文档，再还原原始相对地址：
    // 惰性文档没有浏览上下文，不会因为设置 src 而发起网络请求。
    var nodes = [];
    for (var n = clone.firstChild; n; n = n.nextSibling) {
      nodes.push(chapter.doc.importNode(n, true));
    }
    while (chapter.doc.body.firstChild) chapter.doc.body.removeChild(chapter.doc.body.firstChild);
    nodes.forEach(function (node) { chapter.doc.body.appendChild(node); });

    X.normalize(chapter.doc.body);

    chapter._displayCss = null;
    return true;
  },

  bodyText: function () {
    if (!this.doc) return '';
    return this.doc.body.textContent || '';
  },

  applyZoom: function (z) {
    this.zoom = z || 1;
    var page = document.getElementById('page');
    if (page) page.style.width = Math.round(780 * this.zoom) + 'px';
    if (this.iframe) this.iframe.style.zoom = this.zoom;
  },

  clear: function () {
    if (!this.doc) return;
    var d = this.doc;
    if (d.body) {
      d.body.removeAttribute('contenteditable');
      while (d.body.firstChild) d.body.removeChild(d.body.firstChild);
    }
    this.doc = null;
    this.chapter = null;
    this.savedRange = null;
    this.loadToken = (this.loadToken || 0) + 1;
    if (this.iframe) this.iframe.classList.remove('is-ready');
  }
};

Canvas.sanitizePasted = sanitizePasted;

export { Canvas };