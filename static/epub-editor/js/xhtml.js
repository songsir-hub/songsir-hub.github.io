/* xhtml.js — XHTML/HTML 规范化与序列化，以及规范文档模板 */
(function (global) {
  'use strict';

  var Core = global.Core;
  var X = {};
  var I18n = global.I18n || { t: function (k) { return k; } };
  function xt(key, params) { return I18n.t(key, params); }

  X.XHTML_NS = 'http://www.w3.org/1999/xhtml';
  X.SVG_NS = 'http://www.w3.org/2000/svg';
  X.MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
  X.XLINK_NS = 'http://www.w3.org/1999/xlink';
  X.EPUB_NS = 'http://www.idpf.org/2007/ops';

  var VOID = {
    area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1,
    link: 1, meta: 1, param: 1, source: 1, track: 1, wbr: 1
  };

  /* 无法在内容文档中保留的标签（脚本、表单、嵌套文档等） */
  var DROP_TAGS = {
    script: 1, noscript: 1, template: 1, iframe: 1, frame: 1, frameset: 1,
    object: 1, embed: 1, applet: 1, canvas: 1, form: 1, input: 1, button: 1,
    select: 1, option: 1, optgroup: 1, textarea: 1, base: 1, link: 1, meta: 1, title: 1
  };

  var BLOCK_TAGS = {
    address: 1, article: 1, aside: 1, blockquote: 1, div: 1, dl: 1, dt: 1, dd: 1,
    fieldset: 1, figcaption: 1, figure: 1, footer: 1, form: 1, h1: 1, h2: 1, h3: 1,
    h4: 1, h5: 1, h6: 1, header: 1, li: 1, main: 1, nav: 1, ol: 1, p: 1,
    pre: 1, section: 1, table: 1, tbody: 1, td: 1, tfoot: 1, th: 1, thead: 1,
    tr: 1, ul: 1, video: 1, audio: 1, details: 1, summary: 1, hgroup: 1, hr: 1
  };

  var DROP_ATTRS = {
    contenteditable: 1, spellcheck: 1, draggable: 1, translate: 1,
    autocorrect: 1, autocapitalize: 1, autofocus: 1, 'xml:base': 1
  };

  var KEEP_EMPTY_ATTRS = { alt: 1, hidden: 1, controls: 1, open: 1, reversed: 1, muted: 1, loop: 1, autoplay: 1 };

  /* ---------------- 小工具 ---------------- */

  function localName(el) {
    var n = el.localName || el.nodeName || '';
    return n.replace(/^.*:/, '');
  }

  function lowerTag(el) {
    return localName(el).toLowerCase();
  }

  function unwrap(el) {
    var parent = el.parentNode;
    if (!parent) return;
    while (el.firstChild) parent.insertBefore(el.firstChild, el);
    parent.removeChild(el);
  }

  function allElements(root) {
    var out = [];
    if (!root.querySelectorAll) return out;
    var list = root.querySelectorAll('*');
    for (var i = 0; i < list.length; i++) out.push(list[i]);
    return out;
  }

  function depth(el) {
    var d = 0, p = el.parentNode;
    while (p) { d++; p = p.parentNode; }
    return d;
  }

  /* ---------------- 规范化 ---------------- */

  function removeJunk(root) {
    var walk = function (node) {
      var c = node.firstChild;
      while (c) {
        var next = c.nextSibling;
        if (c.nodeType === 8) {
          node.removeChild(c);
        } else if (c.nodeType === 1) {
          if (DROP_TAGS[lowerTag(c)]) node.removeChild(c);
          else walk(c);
        }
        c = next;
      }
    };
    walk(root);
  }

  function restoreSources(root) {
    allElements(root).forEach(function (el) {
      var orig = el.getAttribute('data-epub-src');
      if (orig === null) return;
      el.removeAttribute('data-epub-src');
      var t = lowerTag(el);
      if (el.namespaceURI === X.SVG_NS && (t === 'image' || t === 'use')) {
        el.removeAttributeNS(X.XLINK_NS, 'href');
        el.setAttribute('href', orig);
      } else if (t === 'img' || t === 'video' || t === 'audio' || t === 'source' || t === 'track') {
        el.setAttribute('src', orig);
      } else if (t === 'a') {
        el.setAttribute('href', orig);
      } else {
        el.setAttribute('src', orig);
      }
    });
  }

  function unwrapPass(root) {
    var changed = false;
    var candidates = [];
    allElements(root).forEach(function (el) {
      var t = lowerTag(el);
      if (t === 'font') { candidates.push(el); return; }
      if (t === 'span' && el.attributes.length === 0) { candidates.push(el); return; }
      if (t === 'a') {
        if (!el.getAttribute('href')) { candidates.push(el); return; }
        var p = el.parentNode;
        while (p && p !== root) {
          if (p.nodeType === 1 && lowerTag(p) === 'a') { candidates.push(el); return; }
          p = p.parentNode;
        }
      }
    });
    candidates.sort(function (a, b) { return depth(b) - depth(a); });
    candidates.forEach(function (el) {
      if (el.parentNode) { unwrap(el); changed = true; }
    });
    return changed;
  }

  function renameTag(el, tag) {
    var doc = el.ownerDocument;
    var nel = doc.createElementNS(el.namespaceURI || X.XHTML_NS, tag);
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      try { nel.setAttributeNS(a.namespaceURI, a.name, a.value); } catch (e) { nel.setAttribute(a.name, a.value); }
    }
    while (el.firstChild) nel.appendChild(el.firstChild);
    el.parentNode.replaceChild(nel, el);
    return nel;
  }

  function fixParagraphs(root) {
    allElements(root).forEach(function (el) {
      if (lowerTag(el) !== 'p') return;
      var hasBlock = false;
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 1) {
          var t = lowerTag(c);
          if (BLOCK_TAGS[t] && t !== 'hr') { hasBlock = true; break; }
        }
      }
      if (hasBlock) renameTag(el, 'div');
    });
  }

  function fixAttrs(root) {
    allElements(root).forEach(function (el) {
      var list = [];
      for (var i = 0; i < el.attributes.length; i++) {
        list.push({ name: el.attributes[i].name, value: el.attributes[i].value });
      }
      list.forEach(function (a) {
        var n = a.name.toLowerCase();
        var v = a.value;
        if (n.indexOf('on') === 0 && n.length > 2) { el.removeAttribute(a.name); return; }
        if (DROP_ATTRS[n]) { el.removeAttribute(a.name); return; }
        if (n.indexOf('data-') === 0) { el.removeAttribute(a.name); return; }
        if (n.indexOf('xmlns') === 0) { el.removeAttribute(a.name); return; }
        if (!v && !KEEP_EMPTY_ATTRS[n]) { el.removeAttribute(a.name); return; }
        if ((n === 'href' || n === 'src' || n === 'poster') && /^\s*(javascript|vbscript):/i.test(v)) {
          el.removeAttribute(a.name);
        }
      });
      if (lowerTag(el) === 'img' && !el.hasAttribute('alt')) el.setAttribute('alt', '');
    });
  }

  /** 清理编辑产物，使其可安全序列化为 XHTML */
  X.normalize = function (root) {
    removeJunk(root);
    restoreSources(root);
    for (var pass = 0; pass < 3; pass++) {
      if (!unwrapPass(root)) break;
    }
    fixParagraphs(root);
    fixAttrs(root);
  };

  /* ---------------- 序列化 ---------------- */

  function serializeAttrs(el, parentNS) {
    var out = '';
    var ns = el.namespaceURI || '';
    if (ns && ns !== parentNS && ns !== X.XHTML_NS) {
      if (ns === X.SVG_NS) out += ' xmlns="' + X.SVG_NS + '" xmlns:xlink="' + X.XLINK_NS + '"';
      else out += ' xmlns="' + ns + '"';
    }
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      var name = a.name;
      var low = name.toLowerCase();
      if (low.indexOf('xmlns') === 0) continue;
      if (low.indexOf('on') === 0 && low.length > 2) continue;
      if (DROP_ATTRS[low]) continue;
      if (low.indexOf('data-') === 0) continue;
      if (!a.value && !KEEP_EMPTY_ATTRS[low]) continue;
      if ((low === 'href' || low === 'src' || low === 'poster') && /^\s*(javascript|vbscript):/i.test(a.value)) continue;
      if (a.namespaceURI === X.XLINK_NS) name = 'xlink:href';
      out += ' ' + name + '="' + Core.escapeAttr(a.value) + '"';
    }
    return out;
  }

  function serializeNode(node, parentNS, opts) {
    var t = node.nodeType;
    if (t === 3) return Core.escapeText(node.nodeValue);
    if (t === 4) return Core.escapeText(node.nodeValue);
    if (t !== 1) return '';

    var el = node;
    var tag = localName(el);
    var lower = tag.toLowerCase();
    var ns = el.namespaceURI || X.XHTML_NS;

    if (DROP_TAGS[lower]) return '';

    var attrs = serializeAttrs(el, parentNS);
    var open = '<' + tag + attrs;
    var children = '';
    for (var c = el.firstChild; c; c = c.nextSibling) children += serializeNode(c, ns, opts);

    if (children === '') {
      if (ns !== X.XHTML_NS) return open + '/>';
      if (VOID[lower]) return opts && opts.html ? open + '>' : open + '/>';
      return open + '></' + tag + '>';
    }
    return open + '>' + children + '</' + tag + '>';
  }

  X.serializeChildren = function (parent, opts) {
    var out = '';
    var parentNS = parent.namespaceURI || X.XHTML_NS;
    for (var c = parent.firstChild; c; c = c.nextSibling) out += serializeNode(c, parentNS, opts);
    return out;
  };

  X.serializeNode = serializeNode;

  /* ---------------- 文档模板 ---------------- */

  function styleBlocks(styles, encodeHref) {
    var out = '';
    (styles || []).forEach(function (s) {
      if (!s) return;
      if (s.kind === 'link' && s.href) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(s.href)) return; // 远程样式离线不可用
        var href = encodeHref ? encodeHref(s.href) : s.href;
        var media = s.media && s.media !== 'all' ? ' media="' + Core.escapeAttr(s.media) + '"' : '';
        out += '<link rel="stylesheet" type="text/css" href="' + Core.escapeAttr(href) + '"' + media + '/>';
      } else if (s.kind === 'style' && s.text) {
        out += '<style type="text/css">' + s.text.replace(/<\//g, '<\\/') + '</style>';
      }
    });
    return out;
  }

  function bodyAttrString(attrs) {
    var out = '';
    (attrs || []).forEach(function (a) {
      var n = String(a.name || '').toLowerCase();
      if (!n) return;
      if (n === 'contenteditable' || n === 'style' || n.indexOf('data-') === 0) return;
      if (n.indexOf('on') === 0) return;
      if (!a.value && !KEEP_EMPTY_ATTRS[n]) return;
      out += ' ' + n + '="' + Core.escapeAttr(a.value || '') + '"';
    });
    return out;
  }

  /** EPUB 3.3 内容文档 */
  X.xhtmlDocument = function (o) {
    var lang = o.lang || 'zh-CN';
    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<!DOCTYPE html>',
      '<html xmlns="' + X.XHTML_NS + '" xmlns:epub="' + X.EPUB_NS + '" lang="' + Core.escapeAttr(lang) +
        '" xml:lang="' + Core.escapeAttr(lang) + '">',
      '<head><meta charset="utf-8"/><title>' + Core.escapeText(o.title || xt('untitled')) + '</title>' +
        styleBlocks(o.styles, Core.hrefEncode) + '</head>',
      '<body' + bodyAttrString(o.bodyAttrs) + '>' + (o.body || '') + '</body>',
      '</html>',
      ''
    ].join('\n');
  };

  /** EPUB 3.3 导航文档 */
  X.navDocument = function (o) {
    var lang = o.lang || 'zh-CN';
    var items = (o.items || []).map(function (it) {
      return '<li><a href="' + Core.escapeAttr(it.href) + '">' + Core.escapeText(it.title || xt('unnamed_ch')) + '</a></li>';
    }).join('');
    var first = o.items && o.items[0] ? o.items[0].href : '';
    var landmarks = first
      ? '<nav epub:type="landmarks" id="landmarks" hidden="hidden"><h2>' + xt('landmarks') + '</h2><ol>' +
        '<li><a epub:type="bodymatter" href="' + Core.escapeAttr(first) + '">' + xt('bodymatter') + '</a></li>' +
        '</ol></nav>'
      : '';
    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<!DOCTYPE html>',
      '<html xmlns="' + X.XHTML_NS + '" xmlns:epub="' + X.EPUB_NS + '" lang="' + Core.escapeAttr(lang) +
        '" xml:lang="' + Core.escapeAttr(lang) + '">',
      '<head><meta charset="utf-8"/><title>' + Core.escapeText(o.title || xt('toc')) + '</title></head>',
      '<body>',
      '<nav epub:type="toc" id="toc"><h1>' + Core.escapeText(o.title || xt('toc')) + '</h1><ol>' + items + '</ol></nav>',
      landmarks,
      '</body>',
      '</html>',
      ''
    ].join('\n');
  };

  /** HTML Living Standard 文档 */
  X.htmlDocument = function (o) {
    var lang = o.lang || 'zh-CN';
    var head = [
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<title>' + Core.escapeText(o.title || xt('untitled_doc')) + '</title>'
    ];
    if (o.description) head.push('<meta name="description" content="' + Core.escapeAttr(o.description) + '">');
    (o.styles || []).forEach(function (s) {
      if (s && s.kind === 'link' && s.href) {
        head.push('<link rel="stylesheet" href="' + Core.escapeAttr(s.href) + '">');
      } else if (s && s.kind === 'style' && s.text) {
        head.push('<style>' + s.text.replace(/<\//g, '<\\/') + '</style>');
      }
    });
    return [
      '<!DOCTYPE html>',
      '<html lang="' + Core.escapeAttr(lang) + '">',
      '<head>',
      head.join('\n'),
      '</head>',
      '<body' + bodyAttrString(o.bodyAttrs) + '>',
      (o.body || ''),
      '</body>',
      '</html>',
      ''
    ].join('\n');
  };

  global.Xhtml = X;
})(window);
