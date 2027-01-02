/* importer.js — XHTML 规范化与文档导入解析 */
import { Core } from './book.js';

var X = {};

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
      if (n === 'id' && v === 'null') { el.removeAttribute(a.name); return; }
      if (!v && !KEEP_EMPTY_ATTRS[n]) { el.removeAttribute(a.name); return; }
      // 地址属性走协议白名单（Core.safeUrl）；src/poster 额外允许 data:（图片等内嵌资源）
      if (/(^|:)(href|src|poster)$/.test(n) && !Core.safeUrl(v, { allowData: /^(src|poster)$/.test(n) })) {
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
    if (/(^|:)(href|src|poster)$/.test(low) && !Core.safeUrl(a.value, { allowData: /^(src|poster)$/.test(low) })) continue;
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
    '<head><meta charset="utf-8"/><title>' + Core.escapeText(o.title || '未命名') + '</title>' +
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
    return '<li><a href="' + Core.escapeAttr(it.href) + '">' + Core.escapeText(it.title || '未命名章节') + '</a></li>';
  }).join('');
  // 正文起点：优先指向第一份正文（不含自动生成的版权页 / 作者简介页）
  var first = o.bodymatterHref || (o.items && o.items[0] ? o.items[0].href : '');
  var landmarks = first
    ? '<nav epub:type="landmarks" id="landmarks" hidden="hidden"><h2>指南</h2><ol>' +
      '<li><a epub:type="bodymatter" href="' + Core.escapeAttr(first) + '">正文</a></li>' +
      '</ol></nav>'
    : '';
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<!DOCTYPE html>',
    '<html xmlns="' + X.XHTML_NS + '" xmlns:epub="' + X.EPUB_NS + '" lang="' + Core.escapeAttr(lang) +
      '" xml:lang="' + Core.escapeAttr(lang) + '">',
    '<head><meta charset="utf-8"/><title>' + Core.escapeText(o.title || '目录') + '</title></head>',
    '<body>',
    '<nav epub:type="toc" id="toc"><h1>' + Core.escapeText(o.title || '目录') + '</h1><ol>' + items + '</ol></nav>',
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
    '<title>' + Core.escapeText(o.title || '未命名文档') + '</title>'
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

/* ---- EPUB / HTML 解析 ---- */
import { Xhtml as X } from './importer.js';

var P = {};
var XHTML_NS = X.XHTML_NS;

/* ---------------- 基础解析 ---------------- */

P.parseXml = function (text) {
  var doc = new DOMParser().parseFromString(text, 'application/xml');
  if (!doc || !doc.documentElement) return null;
  if (doc.getElementsByTagName('parsererror').length) return null;
  return doc;
};

P.parseHtml = function (text) {
  return new DOMParser().parseFromString(text, 'text/html');
};

/** 优先按 XHTML(XML) 解析；失败或不带命名空间时退回 HTML 解析 */
P.parseContentDoc = function (text) {
  var doc = P.parseXml(text);
  if (doc && doc.documentElement && doc.documentElement.namespaceURI === XHTML_NS && doc.body) return doc;
  var html = P.parseHtml(text);
  if (!html.body) html = P.parseHtml('<body>' + text + '</body>');
  return html;
};

function elementsByLocalName(root, name) {
  var out = [];
  var lower = name.toLowerCase();
  var walk = function (node) {
    for (var c = node.firstElementChild; c; c = c.nextElementSibling) {
      if ((c.localName || '').toLowerCase() === lower) out.push(c);
      walk(c);
    }
  };
  walk(root);
  return out;
}

function textOf(el) {
  return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : '';
}

function resolvePath(baseDir, href) {
  var h = String(href || '').trim();
  if (!h) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return null;
  h = h.split('#')[0].split('?')[0];
  if (!h) return null;
  h = Core.safeDecode(h);
  return Core.normalizePath(baseDir ? baseDir + '/' + h : h);
}

/* ---------------- 章节对象 ---------------- */

function buildChapter(path, text, fallbackTitle) {
  var doc = P.parseContentDoc(text || '');
  var body = doc.body;
  if (!body) {
    doc = P.parseHtml('<!DOCTYPE html><html><head><title></title></head><body></body></html>');
    body = doc.body;
  }
  var hadScripts = doc.querySelectorAll('script').length;

  // 移除脚本等危险节点
  Array.prototype.slice.call(doc.querySelectorAll('script,noscript,iframe,object,embed,base')).forEach(function (el) {
    if (el.parentNode) el.parentNode.removeChild(el);
  });

  var styles = [];
  var headEl = doc.head || (doc.documentElement && doc.documentElement.querySelector('head'));
  if (headEl) {
    Array.prototype.slice.call(headEl.children).forEach(function (el) {
      var t = (el.localName || '').toLowerCase();
      if (t === 'link') {
        var rel = (el.getAttribute('rel') || '').toLowerCase();
        var href = el.getAttribute('href') || '';
        if (rel.indexOf('stylesheet') >= 0 && href) styles.push({ kind: 'link', href: href, media: el.getAttribute('media') || '' });
      } else if (t === 'style') {
        styles.push({ kind: 'style', text: el.textContent || '' });
      }
    });
  }

  var bodyAttrs = [];
  if (body.attributes) {
    for (var i = 0; i < body.attributes.length; i++) {
      var a = body.attributes[i];
      bodyAttrs.push({ name: a.name, value: a.value });
    }
  }

  var titleEl = doc.querySelector('title');
  var title = fallbackTitle || textOf(titleEl) || Core.stripExt(path) || '未命名章节';
  if (title.length > 120) title = title.slice(0, 120);

  return {
    path: path,
    title: title,
    doc: doc,
    styles: styles,
    bodyAttrs: bodyAttrs,
    hadScripts: hadScripts,
    language: (doc.documentElement && doc.documentElement.getAttribute('lang')) || ''
  };
}

function chapterText(ch) {
  try { return ch.doc.body ? ch.doc.body.textContent : ''; } catch (e) { return ''; }
}

function countWords(ch) {
  return Core.charCount(chapterText(ch));
}

/* ---------------- EPUB ---------------- */

P.epub = async function (bytes, fileName) {
  var zip = await JSZip.loadAsync(bytes);
  var names = Object.keys(zip.files).filter(function (n) { return !zip.files[n].dir; });
  var lowerMap = {};
  names.forEach(function (n) { lowerMap[n.toLowerCase()] = n; });

  var readBytes = async function (path) {
    if (!path) return null;
    var real = lowerMap[String(path).toLowerCase()];
    if (!real) return null;
    return zip.file(real).async('uint8array');
  };
  var readText = async function (path) {
    var b = await readBytes(path);
    return b ? Core.decodeText(b) : null;
  };

  /* container.xml → OPF 路径 */
  var opfPath = null;
  var containerText = await readText('META-INF/container.xml');
  if (containerText) {
    var cdoc = P.parseXml(containerText);
    if (cdoc) {
      var rf = elementsByLocalName(cdoc.documentElement, 'rootfile')[0];
      var fp = rf && (rf.getAttribute('full-path') || rf.getAttribute('fullpath'));
      if (fp) opfPath = Core.normalizePath(Core.safeDecode(fp));
    }
  }
  if (!opfPath) {
    opfPath = names.filter(function (n) { return /\.opf$/i.test(n); })[0] || null;
  }
  if (!opfPath) throw new Error('未找到 OPF 包文件（EPUB 结构不完整）');

  var opfText = await readText(opfPath);
  if (!opfText) throw new Error('无法读取 OPF：' + opfPath);
  var opfDoc = P.parseXml(opfText);
  if (!opfDoc) throw new Error('OPF 解析失败，文件可能已损坏');

  var opfDir = Core.dirname(opfPath);
  var pkg = opfDoc.documentElement;

  /* metadata */
  var meta = { identifier: '', title: '', language: '', languages: [], author: '', publisher: '', description: '', modified: '' };
  var dcIdent = elementsByLocalName(pkg, 'identifier');
  var uniqueId = pkg.getAttribute('unique-identifier');
  var chosen = null;
  dcIdent.forEach(function (el) {
    if (!chosen && uniqueId && el.getAttribute('id') === uniqueId) chosen = el;
  });
  if (!chosen) chosen = dcIdent[0];
  meta.identifier = textOf(chosen);
  var dcTitle = elementsByLocalName(pkg, 'title')[0];
  meta.title = textOf(dcTitle);
  var dcLangEls = elementsByLocalName(pkg, 'language');
  meta.languages = dcLangEls.map(function (el) { return textOf(el); }).filter(Boolean);
  if (!meta.languages.length) meta.languages = ['zh-CN'];
  meta.language = meta.languages[0];
  var dcCreator = elementsByLocalName(pkg, 'creator')[0];
  meta.author = textOf(dcCreator);
  var dcPublisher = elementsByLocalName(pkg, 'publisher')[0];
  meta.publisher = textOf(dcPublisher);
  var dcDesc = elementsByLocalName(pkg, 'description')[0];
  meta.description = textOf(dcDesc);
  elementsByLocalName(pkg, 'meta').forEach(function (el) {
    var prop = el.getAttribute('property') || '';
    if (prop === 'dcterms:modified') meta.modified = textOf(el);
  });

  /* manifest */
  var items = {};
  var manifestEl = elementsByLocalName(pkg, 'manifest')[0];
  var itemEls = manifestEl ? elementsByLocalName(manifestEl, 'item') : [];
  var manifestByPath = {};
  itemEls.forEach(function (el) {
    var id = el.getAttribute('id') || '';
    var href = el.getAttribute('href') || '';
    var mediaType = (el.getAttribute('media-type') || '').toLowerCase();
    var props = el.getAttribute('properties') || '';
    var path = resolvePath(opfDir, href);
    if (!path) return;
    var item = { id: id, href: href, path: path, mediaType: mediaType, properties: props };
    if (id) items[id] = item;
    manifestByPath[path] = item;
  });

  /* spine */
  var spineEl = elementsByLocalName(pkg, 'spine')[0];
  var spineIds = [];
  if (spineEl) {
    elementsByLocalName(spineEl, 'itemref').forEach(function (el) {
      var idref = el.getAttribute('idref');
      if (idref) spineIds.push(idref);
    });
  }

  /* nav 文档 */
  var navItem = null;
  Object.keys(items).forEach(function (id) {
    var it = items[id];
    if (!navItem && /(^|\s)nav(\s|$)/.test(it.properties)) navItem = it;
  });
  if (!navItem) {
    Object.keys(manifestByPath).forEach(function (p) {
      var it = manifestByPath[p];
      if (!navItem && /(^|\s)nav(\s|$)/.test(it.properties)) navItem = it;
    });
  }
  var navPath = navItem ? navItem.path : null;

  /* ncx（EPUB2 回退） */
  var ncxItem = null;
  Object.keys(items).forEach(function (id) {
    var it = items[id];
    if (!ncxItem && it.mediaType === 'application/x-dtbncx+xml') ncxItem = it;
  });

  /* 目录标题映射（nav 文档） */
  var navTitles = {};
  var navHierarchy = [];
  var navText = navPath ? await readText(navPath) : null;
  if (navText) {
    var navDoc = P.parseXml(navText) || P.parseHtml(navText);
    var navDir = Core.dirname(navPath);
    var navEls = Array.prototype.slice.call(navDoc.querySelectorAll('nav'));
    var tocNav = navEls.filter(function (n) {
      var t = n.getAttribute('epub:type') || n.getAttributeNS(X.EPUB_NS, 'type') || '';
      return t === 'toc';
    })[0] || navEls[0];
    if (tocNav) {
      Array.prototype.slice.call(tocNav.querySelectorAll('a')).forEach(function (a) {
        var p = resolvePath(navDir, a.getAttribute('href'));
        var label = textOf(a);
        if (p && label && !navTitles[p]) navTitles[p] = label;
      });
      var collect = function (ol, level) {
        Array.prototype.slice.call(ol.children).forEach(function (li) {
          if ((li.localName || '').toLowerCase() !== 'li') return;
          var a = li.querySelector('a');
          if (a) {
            var p = resolvePath(navDir, a.getAttribute('href'));
            if (p) navHierarchy.push({ path: p, label: textOf(a), level: level });
          }
          var sub = li.querySelector('ol, ul');
          if (sub) collect(sub, level + 1);
        });
      };
      var rootOl = tocNav.querySelector('ol, ul');
      if (rootOl) collect(rootOl, 0);
    }
  }
  if (!Object.keys(navTitles).length && ncxItem) {
    var ncxText = await readText(ncxItem.path);
    if (ncxText) {
      var ncxDoc = P.parseXml(ncxText);
      if (ncxDoc) {
        var ncxDir = Core.dirname(ncxItem.path);
        elementsByLocalName(ncxDoc.documentElement, 'navpoint').forEach(function (np) {
          var contentEl = elementsByLocalName(np, 'content')[0];
          var src = contentEl ? contentEl.getAttribute('src') : np.getAttribute('src');
          var labelEl = elementsByLocalName(np, 'text')[0];
          var p = resolvePath(ncxDir, src);
          var label = textOf(labelEl);
          if (p && label && !navTitles[p]) navTitles[p] = label;
        });
      }
    }
  }

  /* 章节 */
  var chapters = [];
  var chapterPaths = {};
  for (var i = 0; i < spineIds.length; i++) {
    var item = items[spineIds[i]];
    if (!item) continue;
    if (!/xhtml|html/.test(item.mediaType) && !/\.x?html?$/i.test(item.path)) continue;
    if (navPath && item.path === navPath) continue; // 导航文档由导出时重建
    if (chapterPaths[item.path]) continue;
    var text = await readText(item.path);
    if (text == null) continue;
    var ch = buildChapter(item.path, text, navTitles[item.path]);
    ch.manifestId = item.id;
    ch.properties = item.properties || '';
    chapters.push(ch);
    chapterPaths[item.path] = ch;
  }
  if (!chapters.length) throw new Error('EPUB 中没有可编辑的章节（spine 为空）');

  /* 非章节资源 */
  var files = new Map();
  names.forEach(function (name) {
    if (/^mimetype$|^META-INF\//i.test(name)) return;
    if (name === opfPath || name === navPath) return;
    if (chapterPaths[name]) return;
    if (ncxItem && name === ncxItem.path) return;
    if (/\.(js|mjs)$/i.test(name)) return;
    var mf = manifestByPath[name];
    var mediaType = mf && mf.mediaType && mf.mediaType !== 'application/octet-stream'
      ? mf.mediaType : Core.mediaTypeFor(name);
    files.set(name, {
      mediaType: mediaType,
      properties: mf ? (mf.properties || '') : '',
      id: mf ? mf.id : '',
      _zipName: lowerMap[name.toLowerCase()],
      _cache: null,
      _zip: zip,
      bytes: function () {
        var self = this;
        if (!self._cache) {
          self._cache = self._zip.file(self._zipName).async('uint8array');
        }
        return self._cache;
      }
    });
  });

  var coverPath = null;
  files.forEach(function (f, p) {
    if (!coverPath && /(^|\s)cover-image(\s|$)/.test(f.properties || '')) coverPath = p;
  });

  var notes = [];
  var scriptChapters = chapters.filter(function (c) { return c.hadScripts > 0; }).length;
  if (scriptChapters) {
    notes.push(scriptChapters + ' 个章节包含脚本，已移除（导出为静态 XHTML）');
  }
  var remoteRefs = 0;
  chapters.forEach(function (c) {
    Array.prototype.slice.call(c.doc.body.querySelectorAll('[src]')).forEach(function (el) {
      if (/^https?:/i.test(el.getAttribute('src') || '')) remoteRefs++;
    });
  });
  if (remoteRefs) notes.push(remoteRefs + ' 个资源引用外部网址，离线编辑时不会显示');

  return {
    kind: 'epub',
    fileName: fileName || 'untitled.epub',
    opfPath: opfPath,
    opfDir: opfDir,
    navPath: navPath,
    coverPath: coverPath,
    meta: meta,
    chapters: chapters,
    files: files,
    navTitles: navTitles,
    navHierarchy: navHierarchy,
    notes: notes
  };
};

/* ---------------- HTML ---------------- */

P.html = function (text, fileName) {
  var doc = P.parseHtml(text);
  var body = doc.body || (doc.documentElement && doc.documentElement.querySelector('body'));
  var hadScripts = doc.querySelectorAll('script').length;
  if (!body) {
    doc = P.parseHtml('<!DOCTYPE html><html><head><title></title></head><body></body></html>');
    body = doc.body;
  }
  Array.prototype.slice.call(doc.querySelectorAll('script,noscript,iframe,object,embed,base')).forEach(function (el) {
    if (el.parentNode) el.parentNode.removeChild(el);
  });

  var styles = [];
  if (doc.head) {
    Array.prototype.slice.call(doc.head.children).forEach(function (el) {
      var t = (el.localName || '').toLowerCase();
      if (t === 'link') {
        var rel = (el.getAttribute('rel') || '').toLowerCase();
        var href = el.getAttribute('href') || '';
        if (rel.indexOf('stylesheet') >= 0 && href) styles.push({ kind: 'link', href: href });
      } else if (t === 'style') {
        styles.push({ kind: 'style', text: el.textContent || '' });
      }
    });
  }

  var bodyAttrs = [];
  for (var i = 0; i < body.attributes.length; i++) {
    bodyAttrs.push({ name: body.attributes[i].name, value: body.attributes[i].value });
  }

  var metaDesc = '';
  var md = doc.querySelector('meta[name="description"]');
  if (md) metaDesc = md.getAttribute('content') || '';

  var title = textOf(doc.querySelector('title')) || Core.stripExt(fileName || '未命名文档');

  var chapter = {
    path: Core.basename(fileName || 'index.html'),
    title: title,
    doc: doc,
    styles: styles,
    bodyAttrs: bodyAttrs,
    language: doc.documentElement.getAttribute('lang') || doc.documentElement.getAttribute('xml:lang') || ''
  };

  var brokenImages = Array.prototype.slice.call(doc.querySelectorAll('img[src]')).filter(function (img) {
    var s = img.getAttribute('src') || '';
    return s && !/^(data:|https?:)/i.test(s);
  }).length;

  var notes = [];
  if (hadScripts) notes.push('已移除 ' + hadScripts + ' 个脚本，导出为静态 HTML 文档');
  if (brokenImages) {
    notes.push('该页面有 ' + brokenImages + ' 张图片使用相对路径，浏览器无法读取本地目录，编辑视图中会显示为占位符；可重新插入图片或改用 data URL。');
  }

  return {
    kind: 'html',
    fileName: fileName || 'index.html',
    meta: {
      identifier: '',
      title: title,
      author: (doc.querySelector('meta[name="author"]') || { getAttribute: function () { return ''; } }).getAttribute('content') || '',
      language: chapter.language || 'zh-CN',
      publisher: '',
      description: metaDesc,
      modified: ''
    },
    chapters: [chapter],
    files: new Map(),
    navTitles: {},
    navHierarchy: [],
    notes: notes
  };
};

/* ---------------- 入口 ---------------- */

P.detect = function (name, bytes) {
  var lower = String(name || '').toLowerCase();
  if (/\.epub$/.test(lower)) return 'epub';
  if (/\.(html?|xhtml|xht)$/.test(lower)) return 'html';
  if (/\.(txt|text)$/.test(lower)) return 'txt';
  if (/\.md$/.test(lower) || /\.markdown$/.test(lower)) return 'md';
  if (/\.docx$/.test(lower)) return 'docx';
  // 二进制魔数：PK 开头
  if (bytes && bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    // docx 也是 zip；进一步看 [Content_Types].xml
    return 'docx';
  }
  return 'html';
};

P.file = async function (bytes, fileName) {
  var kind = P.detect(fileName, bytes);
  if (kind === 'epub') return P.epub(bytes, fileName);
  if (kind === 'txt') return global.ImportText.txt(bytes, fileName);
  if (kind === 'md') return global.ImportText.md(bytes, fileName);
  if (kind === 'docx') return global.ImportDocx.docx(bytes, fileName);
  return P.html(Core.decodeText(bytes), fileName);
};

P.blankChapter = function (path, title) {
  var xml = '<!DOCTYPE html><html xmlns="' + XHTML_NS + '"><head><title>' + Core.escapeText(title || '新章节') +
    '</title></head><body><p><br/></p></body></html>';
  var doc = P.parseXml(xml) || P.parseHtml('<body><p><br></p></body>');
  return {
    path: path,
    title: title || '新章节',
    doc: doc,
    styles: [],
    bodyAttrs: [],
    language: ''
  };
};

P.countWords = countWords;
P.textOf = textOf;
P.resolvePath = resolvePath;
P.buildChapter = buildChapter;

/* ---- TXT / Markdown 导入 ---- */
import { Xhtml as X } from './importer.js';
import { Parse as P } from './importer.js';

var IT = {};

/* ==================== 编码识别 ==================== */

/**
 * 自动识别文本编码并解码：
 * 优先按 BOM；UTF-16LE/BE、UTF-8 无 BOM；最后按 GBK/GB18030（中文常见编码）兜底，避免乱码。
 * 返回 { text, encoding }。
 */
IT.decodeSmart = function (bytes) {
  var b = bytes;
  var len = b.length;

  /* BOM 判断 */
  if (len >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) {
    return { text: new TextDecoder('utf-8').decode(b.subarray(3)), encoding: 'UTF-8 (BOM)' };
  }
  if (len >= 2 && b[0] === 0xFF && b[1] === 0xFE) {
    return { text: new TextDecoder('utf-16le').decode(b.subarray(2)), encoding: 'UTF-16LE (BOM)' };
  }
  if (len >= 2 && b[0] === 0xFE && b[1] === 0xFF) {
    return { text: new TextDecoder('utf-16be').decode(b.subarray(2)), encoding: 'UTF-16BE (BOM)' };
  }

  /* UTF-16 无 BOM：以 0x00 间隔判定（按字数前若干字节） */
  var sample = Math.min(len, 64);
  var nulAscii = 0, asciiRun = 0;
  for (var i = 0; i < sample; i++) {
    if (b[i] === 0x00) nulAscii++;
  }
  if (sample >= 8 && nulAscii >= 3) {
    // 判断 LE 还是 BE
    var le = 0, be = 0;
    for (var j = 0; j + 1 < sample; j += 2) {
      if (b[j + 1] === 0x00 && b[j] !== 0x00) le++;
      if (b[j] === 0x00 && b[j + 1] !== 0x00) be++;
    }
    var enc = le >= be ? 'utf-16le' : 'utf-16be';
    return { text: new TextDecoder(enc).decode(b), encoding: enc === 'utf-16le' ? 'UTF-16LE' : 'UTF-16BE' };
  }

  /* 严格 UTF-8：若整段都是合法 UTF-8，则按 UTF-8 */
  try {
    var td = new TextDecoder('utf-8', { fatal: true });
    var txt = td.decode(b);
    return { text: txt, encoding: 'UTF-8' };
  } catch (e) { /* 含非法字节，转 GBK */ }

  /* 兜底：GBK / GB18030（覆盖中文常见编码） */
  try {
    var gbk = new TextDecoder('gb18030').decode(b);
    return { text: gbk, encoding: 'GBK/GB18030' };
  } catch (e2) {
    return { text: Core.decodeText(b), encoding: 'UTF-8（已按宽松解码）' };
  }
};

/* ==================== 内部工具 ==================== */

function normDoc(bodyInnerHtml, title) {
  var html = '<!DOCTYPE html><html xmlns="' + X.XHTML_NS + '"><head><meta charset="utf-8"/><title>' +
    Core.escapeText(title || '未命名章节') + '</title></head><body>' + bodyInnerHtml + '</body></html>';
  return P.parseXml(html) || P.parseHtml('<body>' + bodyInnerHtml + '</body>');
}

function chapterObj(path, title, bodyHtml, images) {
  return {
    path: path,
    title: title || '未命名章节',
    doc: normDoc(bodyHtml, title),
    styles: [],
    bodyAttrs: [],
    language: '',
    images: images || null // DOCX 等需要时附带的图片资源
  };
}

/* ==================== TXT 切段 ==================== */

/** 匹配章节标题的常见中文命名：第X章/节/回/卷 等，以及序言、附录一类 */
var CHAPTER_RE = new RegExp(
  '^\\s*(第\\s*[0-9零一二三四五六七八九十百千万两〇]{1,6}\\s*[章回卷部篇集节]' +
  '|楔子|序言|序|前言|后记|尾声|结语|附录[一二三四五六七八九十0-9A-Za-z]*|内容简介)' +
  '(\\s*[:：、.．·—\\-]?\\s*)(.*)$'
);

/**
 * 判断一段文字是不是章节标题，是则返回规整后的标题，否则返回 null。
 * 规则（避免把正文里的普通句子误判成标题）：
 * - 整段不超过 40 字，且不以句末标点或逗号结尾；
 * - 「序言 / 附录 / 内容简介」这类词后面必须直接结束，或隔空白、标点再接短标题
 *   （「序言部分。」这类句子不算）；
 * - 「第X节」后面若没有分隔符，不当作标题（「第三节课……」这类句子不算）。
 */
function matchHeading(p) {
  var s = String(p || '').trim();
  if (!s) return null;
  // Markdown 风格：# = 书名(level1)，## = 章(level2)，### = 节(level3)
  // 允许井号后无空格（如 "###1.私の部屋"）
  var mdMatch = s.match(/^(#{1,6})\s*(.+)$/);
  if (mdMatch) {
    var level = Math.min(mdMatch[1].length, 3);
    var title = mdMatch[2].trim();
    // 显式写了 # 就是标题，不再用句末标点做启发式排除
    if (!title) return null;
    return { title: title, level: level };
  }
  if (s.length > 40) return null;
  if (/[。！？!?；;，,]$/.test(s)) return null;
  var m = CHAPTER_RE.exec(s);
  if (!m) return null;
  var head = m[1], sep = m[2] || '', rest = m[3] || '';
  var numbered = head.charAt(0) === '第';
  if (!numbered) {
    if (rest && !sep) return null;
  } else if (rest && !sep && /节$/.test(head)) {
    return null;
  }
  if (rest && rest.length > 30) return null;
  // "第X节" = 节(level3)，其余章节名 = 章(level2)
  var isSection = /节$/.test(head);
  return { title: (head + (rest ? ' ' + rest : '')).trim(), level: isSection ? 3 : 2 };
}

/**
 * 把纯文本切成若干段（段落数组），每段为字符串。
 * 优先按空行分段；若没有空行，则按硬换行分段。
 */
IT.splitTXTParagraphs = function (text) {
  var t = String(text || '').replace(/\r\n?/g, '\n');
  // 按空行分段
  var blocks = t.split(/\n[ \t]*\n+/);
  var paras = [];
  blocks.forEach(function (blk) {
    var lines = blk.split('\n').map(function (l) { return l.trim(); }).filter(function (l) { return l.length; });
    if (lines.length === 1) paras.push(lines[0]);
    else if (lines.length > 1) paras.push(lines.join('\n'));
  });
  return paras.filter(function (p) { return p.replace(/\s+/g, '').length; });
};

/**
 * 把 TXT 段落数组切成章节。若识别到「第X章」类标题，则按其分章；
 * 否则把长文按 MAX_CHARS 字数自动分章（默认每章约 4000 字）。
 * 返回 { chapters:[{title, paras:[...]}] }
 */
IT.buildTXTSections = function (paras, opts) {
  opts = opts || {};
  var MAX_CHARS = opts.maxChars || 4000;
  var sections = [];
  var cur = null;
  var bookTitle = null;

  var startSection = function (title, heading) {
    cur = { title: title, paras: [], heading: !!heading };
    sections.push(cur);
  };

  // 收集所有标题
  var matches = paras.map(function (p) { return matchHeading(p); });

  // level1 (# 书名) 只取第一个，作为书名
  for (var i = 0; i < paras.length; i++) {
    if (matches[i] && matches[i].level === 1) { bookTitle = matches[i].title; break; }
  }

  // 分章逻辑：
  // - 有 ##（level 2）→ ## 是章，###（level 3）是节留章内
  // - 没有 ## 只有 ###（level 3）→ 整本书是一章，### 是节留章内
  // - 中文"第X章"是章（level 2），"第X节"是节（level 3）
  var hasChapter = matches.some(function (m) { return m && m.level === 2; });

  if (hasChapter) {
    // 有章标题：按 level 2 拆章
    startSection('', true);
    paras.forEach(function (p, i) {
      var m = matches[i];
      if (m && m.level === 1) return; // 书名行跳过
      if (m && m.level === 2) {
        if (cur.title === '' && cur.paras.length === 0) {
          cur.title = m.title;
        } else {
          startSection(m.title, true);
        }
      } else {
        if (cur.title === '') cur.title = '正文';
        if (m && m.level === 3) {
          cur.paras.push('【' + m.title + '】');
        } else {
          cur.paras.push(p);
        }
      }
    });
    if (sections.length === 1 && sections[0].paras.length === 0 && sections[0].title === '') {
      sections[0].title = '正文';
    }
  } else {
    // 没有章标题：整本书合成一章，节标题（level 3）留章内
    startSection('正文', true);
    paras.forEach(function (p, i) {
      var m = matches[i];
      if (m && m.level === 1) return; // 书名行跳过
      if (m && m.level === 3) {
        cur.paras.push('【' + m.title + '】');
      } else {
        cur.paras.push(p);
      }
    });
  }

  // 去掉空段落章节（至少保留一章）
  sections = sections.filter(function (s, idx) {
    return s.paras.length > 0 || idx === 0;
  });
  if (!sections.length) sections = [{ title: '正文', paras: [] }];
  return { sections: sections, bookTitle: bookTitle };
};

/** 把段落（可能含换行）转成 <p> HTML */
function parasToHtml(paras) {
  return paras.map(function (p) {
    var lines = p.split('\n');
    var inner = lines.map(function (l) { return Core.escapeText(l); }).join('<br/>');
    return '<p>' + inner + '</p>';
  }).join('\n');
}

/**
 * TXT 导入主入口。
 * 返回 book 对象（kind=epub，单文档）。
 */
IT.txt = function (bytes, fileName) {
  var dec = IT.decodeSmart(bytes);
  // 预处理：把 # 开头的标题行前后强制加空行，确保独立成段
  // （原文里标题行可能紧跟正文，被合并成一个段落）
  dec.text = dec.text.replace(/^(\s*#{1,6}\s*\S.*)$/gm, '\n\n$1\n\n');
  var paras = IT.splitTXTParagraphs(dec.text);
  var result = IT.buildTXTSections(paras);
  var sections = result.sections;
  var bookTitle = result.bookTitle;

  var base = Core.stripExt(fileName || 'book') || '书籍';
  var chapters = sections.map(function (s, i) {
    var path = 'OEBPS/' + (i === 0 ? 'chapter-1' : 'chapter-' + (i + 1)) + '.xhtml';
    var ch = chapterObj(path, s.title, parasToHtml(s.paras));
    ch.titleHeading = !!s.heading;
    return ch;
  });

  var title = bookTitle || Core.stripExt(fileName || '');
  var notes = [];
  notes.push('已按 ' + dec.encoding + ' 编码读取，共 ' + chapters.length + ' 个章节');
  if (bookTitle) notes.push('识别到书名：' + bookTitle);

  return {
    kind: 'epub',
    fileName: fileName || 'untitled.txt',
    opfPath: 'OEBPS/package.opf',
    opfDir: 'OEBPS',
    navPath: null,
    coverPath: null,
    meta: {
      identifier: '',
      title: title || '未命名书籍',
      language: 'zh-CN',
      author: '',
      publisher: '',
      description: '',
      modified: ''
    },
    chapters: chapters,
    files: new Map(),
    navTitles: {},
    navHierarchy: [],
    notes: notes,
    importedFrom: 'txt'
  };
};

/* ==================== Markdown ==================== */

/** 转义 HTML 特殊字符用于文本节点 */
function esc(s) { return Core.escapeText(s); }

/** 处理行内 Markdown：加粗、斜体、删除线、代码、链接、图片 */
function inlineMd(text) {
  // 占位图片与链接的地址需要保留。先把图片 ![alt](url) 换成私有区占位符（不含空白、
  // 不会被后续转义与行内规则误伤），行内规则跑完后再还原——独占一段的图片也能还原。
  var imgs = [];
  var PH_A = '\uE000', PH_B = '\uE001';
  var PH_C = '\uE002', PH_D = '\uE003';
  var PH_E = '\uE004', PH_F = '\uE005';
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, function (_, alt, url) {
    imgs.push({ alt: alt, url: url });
    return PH_A + (imgs.length - 1) + PH_B;
  });

  // 转义 HTML（此时不含 <>，但可能含 &）
  text = esc(text);

  // 行内代码 `code` / `` code ``：内容按字面量处理，先抽成占位符，
  // 免得被下面的反斜杠还原与强调规则误伤（代码内的 \ * _ ` 都是字面字符）
  var codes = [];
  text = text.replace(/`` ([\s\S]*?) ``/g, function (_, c) {
    codes.push(c);
    return PH_C + (codes.length - 1) + PH_D;
  });
  text = text.replace(/`([^`]+)`/g, function (_, c) {
    codes.push(c);
    return PH_C + (codes.length - 1) + PH_D;
  });

  // 反斜杠转义（\* \_ \` \# \> \| \\ 等，与 build.js 的 escMdStructure 对应）：
  // 还原为字面字符并先保护起来，避免再被强调 / 链接 / 引用等规则当成语法
  var lits = [];
  text = text.replace(/\\([\\`*_{}\[\]()#+\-.!~|>])/g, function (_, ch) {
    lits.push(esc(ch));
    return PH_E + (lits.length - 1) + PH_F;
  });
  // 加粗+斜体 ***x*** / ___x___
  text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  text = text.replace(/___([^_]+)___/g, '<strong><em>$1</em></strong>');
  // 加粗 **x** / __x__
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  // 斜体 *x*（此时 **加粗** 已被替换，剩余的 * 都是单对）
  text = text.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  // 下划线斜体只在词边界生效（snake_case 这类词内下划线不算斜体，与 CommonMark 一致）
  text = text.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
  // 删除线 ~~x~~
  text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  // 链接 [text](url)；协议白名单（Core.safeUrl）：只放行安全协议与相对地址，其余置空
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, function (_, t, url) {
    return '<a href="' + Core.escapeAttr(Core.safeUrl(url)) + '">' + t + '</a>';
  });

  // 还原行内代码与反斜杠转义字符
  text = text.replace(/\uE002(\d+)\uE003/g, function (_, n) { return '<code>' + (codes[Number(n)] || '') + '</code>'; });
  text = text.replace(/\uE004(\d+)\uE005/g, function (_, n) { return lits[Number(n)] || ''; });

  // 还原图片占位（不要求两侧有空白，也不吞空格）
  text = text.replace(/\uE000(\d+)\uE001/g, function (_, n) {
    var im = imgs[Number(n)];
    if (!im) return '';
    return '<img src="' + Core.escapeAttr(im.url) + '" alt="' + Core.escapeAttr(im.alt) + '"/>';
  });
  return text;
}

/* ---------- GFM 表格 ---------- */

/** 拆一行表格：按 | 分格，支持 \| 转义与反引号内 | 不切分，去掉首尾竖线 */
function splitMdRow(line) {
  var s = String(line || '').trim();
  if (s.charAt(0) === '|') s = s.slice(1);
  if (s.length && s.charAt(s.length - 1) === '|' && s.charAt(s.length - 2) !== '\\') s = s.slice(0, -1);
  var cells = [], cur = '';
  var inCode = false;
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (ch === '`') { inCode = !inCode; cur += ch; continue; }
    if (ch === '\\' && s.charAt(i + 1) === '|') { cur += '|'; i++; continue; }
    if (ch === '|' && !inCode) { cells.push(cur); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur);
  return cells.map(function (c) { return c.trim(); });
}

/** 判断一行是否是表格分隔行（| --- | :---: | ---: |），必须带竖线以免和水平线 --- 混淆 */
function isMdTableSep(line) {
  var s = String(line || '').trim();
  if (!s || s.indexOf('|') < 0 || s.indexOf('-') < 0) return false;
  var cells = splitMdRow(s);
  if (!cells.length) return false;
  for (var i = 0; i < cells.length; i++) {
    if (!/^:?-{1,}:?$/.test(cells[i])) return false;
  }
  return true;
}

/** 判断第 i 行是否是表格起始（本行含 |，下一行是分隔行） */
function isMdTableStart(lines, i) {
  return i + 1 < lines.length && lines[i].indexOf('|') >= 0 && isMdTableSep(lines[i + 1]);
}

/** 由表头、分隔行对齐、数据行生成 <table> HTML */
function mdTableHtml(head, aligns, rows) {
  var cols = Math.max(head.length, aligns.length);
  rows.forEach(function (r) { if (r.length > cols) cols = r.length; });
  function cell(tag, text, ci) {
    var al = aligns[ci] || '';
    var style = al ? ' style="text-align:' + al + '"' : '';
    return '<' + tag + style + '>' + inlineMd(text || '') + '</' + tag + '>';
  }
  var html = ['<table><thead><tr>'];
  for (var c = 0; c < cols; c++) html.push(cell('th', head[c], c));
  html.push('</tr></thead>');
  if (rows.length) {
    html.push('<tbody>');
    rows.forEach(function (r) {
      html.push('<tr>');
      for (var k = 0; k < cols; k++) html.push(cell('td', r[k], k));
      html.push('</tr>');
    });
    html.push('</tbody>');
  }
  html.push('</table>');
  return html.join('');
}

/**
 * Markdown 解析为 HTML 片段（body 内容）。
 * 支持：标题、段落、加粗/斜体/删除线、有序/无序列表、引用、代码块、链接、图片、水平线、GFM 表格。
 */
IT.mdToHtml = function (mdText) {
  var t = String(mdText || '').replace(/\r\n?/g, '\n');
  // 去掉代码块围栏外的内容统一处理
  var out = [];
  var lines = t.split('\n');
  var i = 0;
  var inCode = false;
  var codeLang = '';
  var codeBuf = [];
  var listStack = []; // 用于嵌套列表层级

  var closeList = function () {
    while (listStack.length) {
      out.push('</' + listStack.pop() + '>');
    }
  };

  while (i < lines.length) {
    var line = lines[i];

    // 代码块围栏
    if (/^\s*```/.test(line)) {
      if (!inCode) {
        inCode = true;
        codeLang = line.replace(/^\s*```/, '').trim();
        codeBuf = [];
      } else {
        inCode = false;
        closeList();
        out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
      }
      i++;
      continue;
    }
    if (inCode) { codeBuf.push(line); i++; continue; }

    // 空行
    if (/^\s*$/.test(line)) { closeList(); i++; continue; }

    // 水平线
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) { closeList(); out.push('<hr/>'); i++; continue; }

    // 标题
    var h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      closeList();
      var level = h[1].length;
      out.push('<h' + level + '>' + inlineMd(h[2].trim()) + '</h' + level + '>');
      i++;
      continue;
    }

    // 引用（连续行合并）
    if (/^\s*>/.test(line)) {
      closeList();
      var qbuf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        qbuf.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      out.push('<blockquote><p>' + inlineMd(qbuf.join(' ')) + '</p></blockquote>');
      continue;
    }

    // 表格（GFM：表头行 + 分隔行 + 若干数据行）
    if (isMdTableStart(lines, i)) {
      closeList();
      var head = splitMdRow(line);
      var aligns = splitMdRow(lines[i + 1]).map(function (c) {
        var l = c.charAt(0) === ':';
        var r = c.charAt(c.length - 1) === ':';
        return (l && r) ? 'center' : r ? 'right' : l ? 'left' : '';
      });
      i += 2;
      var trows = [];
      while (i < lines.length && !/^\s*$/.test(lines[i]) && lines[i].indexOf('|') >= 0 &&
        !/^\s*```/.test(lines[i]) && !/^(#{1,6})\s+/.test(lines[i]) && !isMdTableStart(lines, i)) {
        trows.push(splitMdRow(lines[i]));
        i++;
      }
      out.push(mdTableHtml(head, aligns, trows));
      continue;
    }

    // 列表（无序列表 -, *, +；有序 1. ）
    var ul = /^\s*[-*+]\s+/.test(line);
    var ol = /^\s*\d+[.)]\s+/.test(line);
    if (ul || ol) {
      var tag = ul ? 'ul' : 'ol';
      if (!listStack.length || listStack[listStack.length - 1] !== tag) {
        // 切换列表类型：关闭旧的，开新的
        closeList();
        out.push('<' + tag + '>');
        listStack.push(tag);
      }
      out.push('<li>' + inlineMd(line.replace(/^\s*([-*+]|\d+[.)])\s+/, '')) + '</li>');
      i++;
      continue;
    }

    // 普通段落（连续非空行合并）
    closeList();
    var pbuf = [line];
    i++;
    while (i < lines.length && !/^\s*$/.test(lines[i]) &&
      !/^\s*```/.test(lines[i]) && !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*>/.test(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) && !isMdTableStart(lines, i)) {
      pbuf.push(lines[i]);
      i++;
    }
    out.push('<p>' + inlineMd(pbuf.join(' ')) + '</p>');
  }
  if (inCode) { closeList(); out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>'); }
  closeList();
  return out.join('\n');
};

/**
 * 按 Markdown 标题层级把 HTML 切成多章。
 * 规则：有 H1 时只按 H1 分章（H2 及以下的小节留在章内）；
 * 没有 H1 时按 H2 分章；第一个分章标题之前的内容进入第 1 章（序言）。
 * 返回 { chapters:[{title, bodyHtml}] }
 */
IT.mdSplitSections = function (bodyHtml) {
  // bodyHtml 是规范 HTML 片段，解析成 DOM 再按标题切分
  var xmlDoc = P.parseXml('<root xmlns="' + X.XHTML_NS + '">' + bodyHtml + '</root>');
  var htmlDoc = P.parseHtml('<body>' + bodyHtml + '</body>');
  var root = (xmlDoc && xmlDoc.documentElement) ? xmlDoc.documentElement : htmlDoc.body;
  var body = root;

  // 先看全文有没有 H1，决定用哪一级标题分章
  var splitTag = 'h2';
  for (var h = body.firstChild; h; h = h.nextSibling) {
    if (h.nodeType === 1 && (h.localName || '').toLowerCase() === 'h1') { splitTag = 'h1'; break; }
  }

  var sections = [];
  var cur = { title: '序言', nodes: [], headingLevel: 0 };
  sections.push(cur);
  var splitLevel = splitTag === 'h1' ? 1 : 2;

  for (var c = body.firstChild; c; c = c.nextSibling) {
    if (c.nodeType !== 1) { cur.nodes.push(c.cloneNode(true)); continue; }
    var tag = (c.localName || '').toLowerCase();
    if (tag === splitTag) {
      var title = (c.textContent || '').trim() || '未命名';
      if (sections.length === 1 && sections[0].nodes.length === 0 && sections[0].title === '序言') {
        cur.title = title;
        cur.headingLevel = splitLevel;
      } else {
        cur = { title: title, nodes: [], headingLevel: splitLevel };
        sections.push(cur);
      }
    } else {
      cur.nodes.push(c.cloneNode(true));
    }
  }

  // 序列化每节
  return sections.map(function (s) {
    var container = document.createElementNS(X.XHTML_NS, 'body');
    s.nodes.forEach(function (n) { container.appendChild(n); });
    var html = X.serializeChildren(container) || '<p><br/></p>';
    return { title: s.title, bodyHtml: html, headingLevel: s.headingLevel || 0 };
  }).filter(function (s, idx, arr) {
    var hasText = s.bodyHtml.replace(/<[^>]+>/g, '').trim().length > 0;
    var hasMedia = /<(img|table|hr)\b/i.test(s.bodyHtml);
    if (hasText || hasMedia) return true;
    return arr.length === 1;
  });
};

/** Markdown 导入主入口 */
IT.md = function (bytes, fileName) {
  // Markdown 默认 UTF-8
  var dec = IT.decodeSmart(bytes);
  var bodyHtml = IT.mdToHtml(dec.text);
  var sections = IT.mdSplitSections(bodyHtml);
  if (!sections.length) sections = [{ title: '未命名', bodyHtml: '<p><br/></p>' }];

  var chapters = sections.map(function (s, i) {
    var path = 'OEBPS/chapter-' + (i + 1) + '.xhtml';
    var ch = chapterObj(path, s.title, s.bodyHtml);
    // 章标题来自原文的标题行（# / ##）：原格式导出 Markdown 时按原层级写回
    ch.titleLevel = s.headingLevel || 0;
    return ch;
  });

  var title = Core.stripExt(fileName || '');
  return {
    kind: 'epub',
    fileName: fileName || 'untitled.md',
    opfPath: 'OEBPS/package.opf',
    opfDir: 'OEBPS',
    navPath: null,
    coverPath: null,
    meta: {
      identifier: '',
      title: title || '未命名书籍',
      language: 'zh-CN',
      author: '',
      publisher: '',
      description: '',
      modified: ''
    },
    chapters: chapters,
    files: new Map(),
    navTitles: {},
    navHierarchy: [],
    notes: ['已导入 Markdown，按标题层级切成 ' + chapters.length + ' 个章节'],
    importedFrom: 'md'
  };
};

/* ---- DOCX 导入 ---- */
import { Xhtml as X } from './importer.js';
import { Parse as P } from './importer.js';
import { ImportText as IT } from './importer.js';

var ID = {};

function local(el) { return (el && el.localName || '').toLowerCase(); }

/** 取元素下指定本地名的子元素列表 */
function childrenByLocal(parent, name) {
  var out = [];
  for (var c = parent.firstElementChild; c; c = c.nextElementSibling) {
    if (local(c) === name) out.push(c);
  }
  return out;
}
function firstChildByLocal(parent, name) {
  for (var c = parent.firstElementChild; c; c = c.nextElementSibling) {
    if (local(c) === name) return c;
  }
  return null;
}

/* ---------- 样式名 → 标题层级 ---------- */
function headingLevelFromStyle(pStyleVal) {
  var s = String(pStyleVal || '').toLowerCase().replace(/[\s_]/g, '');
  // Word 内置 Heading1..6 / 中文“标题1..6” / heading1
  var m = /(?:heading|标题|title|subheading)(\d)/.exec(s);
  if (m) return Math.max(1, Math.min(6, Number(m[1])));
  if (/^(title|标题)$/.test(s)) return 1;
  return 0;
}

/* ---------- 运行（run）→ 行内 HTML ---------- */
function runsToHtml(p) {
  var html = '';
  for (var c = p.firstElementChild; c; c = c.nextElementSibling) {
    var tag = local(c);
    if (tag === 'r') {
      var rPr = firstChildByLocal(c, 'rpr');
      var bold = !!(rPr && firstChildByLocal(rPr, 'b'));
      var ital = !!(rPr && firstChildByLocal(rPr, 'i'));
      var strike = !!(rPr && firstChildByLocal(rPr, 'strike'));
      // 收集 run 内文本、换行、tab、图片占位
      var inner = '';
      for (var k = c.firstElementChild; k; k = k.nextElementSibling) {
        var kt = local(k);
        if (kt === 't') inner += Core.escapeText(k.textContent || '');
        else if (kt === 'tab') inner += '&#9;';
        else if (kt === 'br') inner += '<br/>';
        else if (kt === 'drawing') {
          var blip = k.getElementsByTagName && k.getElementsByTagName('*');
          // 找 a:blip 或 v:imagedata
          var rid = null;
          var nodes = k.getElementsByTagNameNS ? null : null;
          // 遍历后代找 blip
          var all = k.querySelectorAll('*');
          for (var q = 0; q < all.length; q++) {
            var ln = (all[q].localName || '').toLowerCase();
            if (ln === 'blip') {
              // r:embed 属性
              var emb = all[q].getAttribute('r:embed') || all[q].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');
              if (emb) { rid = emb; break; }
            }
          }
          if (rid) inner += 'IMG' + rid + '';
        }
      }
      if (!inner.trim() && inner.indexOf('IMG') < 0) continue;
      var runHtml = inner;
      if (strike) runHtml = '<del>' + runHtml + '</del>';
      if (ital) runHtml = '<em>' + runHtml + '</em>';
      if (bold) runHtml = '<strong>' + runHtml + '</strong>';
      html += runHtml;
    }
  }
  return html;
}

/* ---------- 段落属性 → 是否标题 / 列表 ---------- */
function paraInfo(p) {
  var pPr = firstChildByLocal(p, 'ppr');
  var styleVal = '';
  var isList = false;
  if (pPr) {
    var pStyle = firstChildByLocal(pPr, 'pstyle');
    if (pStyle) styleVal = pStyle.getAttribute('w:val') || pStyle.getAttribute('val') || '';
    var numPr = firstChildByLocal(pPr, 'numpr');
    if (numPr) isList = true;
  }
  return { level: headingLevelFromStyle(styleVal), isList: isList };
}

/* ---------- 表格 ---------- */
function tableToHtml(tbl) {
  var rows = childrenByLocal(tbl, 'tr');
  var html = '<table>';
  rows.forEach(function (tr) {
    html += '<tr>';
    var cells = childrenByLocal(tr, 'tc');
    cells.forEach(function (tc) {
      var cellText = '';
      childrenByLocal(tc, 'p').forEach(function (p) {
        var t = runsToHtml(p);
        cellText += (cellText ? '<br/>' : '') + t;
      });
      html += '<td>' + (cellText || '<br/>') + '</td>';
    });
    html += '</tr>';
  });
  html += '</table>';
  return html;
}

/* ---------- document.xml → 顶层 HTML 片段 ---------- */
function documentToHtml(body, relMap) {
  var out = [];
  for (var c = body.firstElementChild; c; c = c.nextElementSibling) {
    var tag = local(c);
    if (tag === 'p') {
      var info = paraInfo(c);
      var inner = runsToHtml(c);
      // 还原图片占位：占位形如 IMGrId9，前后可能没有空格。
      // 章节在 OEBPS/ 下，图片在 OEBPS/images/，相对路径为 images/xxx.png。
      inner = inner.replace(/\s?IMG([^\s<]+)\s?/g, function (_, rid) {
        var media = relMap[rid];
        if (!media) return '';
        var rel = media.replace(/^OEBPS\//, '');
        return '<img src="' + Core.escapeAttr(rel) + '" alt="图片"/>';
      });
      if (!inner.trim()) continue;
      if (info.level) {
        out.push('<h' + info.level + '>' + stripImgFromHeading(inner) + '</h' + info.level + '>');
      } else if (info.isList) {
        out.push('<ul><li>' + inner + '</li></ul>');
      } else {
        out.push('<p>' + inner + '</p>');
      }
    } else if (tag === 'tbl') {
      out.push(tableToHtml(c));
    }
    // sectPr / 页眉页脚 / 批注引用 / 脚注引用等 → 忽略
  }
  return out.join('\n');
}

function stripImgFromHeading(html) {
  return html.replace(/<img[^>]*>/g, '').trim() || '未命名';
}

/* ---------- 主入口 ---------- */
ID.docx = async function (bytes, fileName) {
  var zip = await JSZip.loadAsync(bytes);
  var names = Object.keys(zip.files).filter(function (n) { return !zip.files[n].dir; });
  var lowerMap = {};
  names.forEach(function (n) { lowerMap[n.toLowerCase()] = n; });

  // 1) document.xml
  var docName = lowerMap['word/document.xml'];
  if (!docName) throw new Error('不是有效的 DOCX（缺少 word/document.xml）');
  var docXml = await zip.file(docName).async('string');
  var ddoc = P.parseXml(docXml);
  if (!ddoc) throw new Error('DOCX 正文解析失败（document.xml 损坏）');
  var bodyEl = ddoc.getElementsByTagName('w:body')[0] || ddoc.documentElement;

  // 2) 关系映射：rId → media 路径（word/media/xxx）
  var relMap = {};
  var relName = lowerMap['word/_rels/document.xml.rels'];
  if (relName) {
    var relXml = await zip.file(relName).async('string');
    var rdoc = P.parseXml(relXml);
    if (rdoc) {
      Array.prototype.forEach.call(rdoc.getElementsByTagName('Relationship'), function (rel) {
        var id = rel.getAttribute('Id') || '';
        var target = rel.getAttribute('Target') || '';
        // 仅保留媒体（图片）类
        if (/^media\//.test(target) || /\.(png|jpe?g|gif|svg|webp|bmp|emf|wmf)$/i.test(target)) {
          var clean = target.replace(/^\.?\//, '');
          // word/media/xxx.png
          relMap[id] = /^media\//.test(clean) ? 'word/' + clean : clean;
        }
      });
    }
  }

  // 3) 读取媒体文件 → 进入 book.files（EPUB 下统一放到 images/）
  var files = new Map();
  var imgRelToBookPath = {};
  for (var rid in relMap) {
    var mediaZipPath = relMap[rid]; // e.g. word/media/image1.png
    var real = lowerMap[mediaZipPath.toLowerCase()];
    if (!real) continue;
    var b = await zip.file(real).async('uint8array');
    if (!b || !b.length) continue;
    var mt = Core.mediaTypeFor(real);
    var ext = Core.extname(real) || 'png';
    var base = Core.stripExt(Core.basename(real)) || 'image';
    var bookPath = Core.uniquePath(function (p) {
      var hit = false;
      files.forEach(function (f, name) { if (name.toLowerCase() === p.toLowerCase()) hit = true; });
      return hit;
    }, 'OEBPS/images', base, ext);
    files.set(bookPath, {
      mediaType: mt, properties: '', id: '',
      _cache: Promise.resolve(b),
      bytes: function () { return this._cache; }
    });
    imgRelToBookPath[rid] = bookPath;
  }

  // 4) 生成 HTML：图片占位用 book 内路径
  var bodyHtml = documentToHtml(bodyEl, imgRelToBookPath);

  // 5) 按标题切章
  var sections = IT.mdSplitSections(bodyHtml);
  if (!sections.length) sections = [{ title: '未命名', bodyHtml: '<p><br/></p>' }];

  var chapters = sections.map(function (s, i) {
    var path = 'OEBPS/chapter-' + (i + 1) + '.xhtml';
    return IT && P ? buildChapterObj(path, s.title, s.bodyHtml) : null;
  });

  var title = Core.stripExt(fileName || '');
  return {
    kind: 'epub',
    fileName: fileName || 'untitled.docx',
    opfPath: 'OEBPS/package.opf',
    opfDir: 'OEBPS',
    navPath: null,
    coverPath: null,
    meta: {
      identifier: '',
      title: title || '未命名书籍',
      language: 'zh-CN',
      author: '',
      publisher: '',
      description: '',
      modified: ''
    },
    chapters: chapters,
    files: files,
    navTitles: {},
    navHierarchy: [],
    notes: [
      'DOCX 已按基础文本导入（标题、段落、加粗/斜体、列表、简单表格、内嵌图片）。',
      '文本框、分栏、页眉页脚、精确字号/缩进、批注修订、脚注等复杂排版不进入编辑视图；导出时选「原格式 DOCX」可原样保留它们。'
    ],
    importedFrom: 'docx',
    // 原始包留底：导出「原格式 DOCX」时以它为底，只把改过的文字写回 document.xml
    _docxBytes: bytes,
    _docxName: fileName || ''
  };
};

function buildChapterObj(path, title, bodyHtml) {
  var html = '<!DOCTYPE html><html xmlns="' + X.XHTML_NS + '"><head><meta charset="utf-8"/><title>' +
    Core.escapeText(title || '未命名章节') + '</title></head><body>' + bodyHtml + '</body></html>';
  var doc = P.parseXml(html) || P.parseHtml('<body>' + bodyHtml + '</body>');
  return {
    path: path,
    title: title || '未命名章节',
    doc: doc,
    styles: [],
    bodyAttrs: [],
    language: ''
  };
}

export { X as Xhtml, P as Parse, IT as ImportText, ID as ImportDocx };