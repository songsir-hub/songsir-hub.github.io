/* parse.js — 解析 EPUB（container / OPF / spine / nav）与单文件 HTML */
(function (global) {
  'use strict';

  var Core = global.Core;
  var X = global.Xhtml;
  var P = {};
  var XHTML_NS = X.XHTML_NS;
  var I18n = global.I18n || { t: function(k, p) { return k; } };
  function pt(key, params) { return I18n.t(key, params); }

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
    var title = fallbackTitle || textOf(titleEl) || Core.stripExt(path) || pt('unnamed_ch');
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
    if (!opfPath) throw new Error(pt('no_opf_err'));

    var opfText = await readText(opfPath);
    if (!opfText) throw new Error(pt('cant_read_opf', { p: opfPath }));
    var opfDoc = P.parseXml(opfText);
    if (!opfDoc) throw new Error(pt('opf_parse_fail'));

    var opfDir = Core.dirname(opfPath);
    var pkg = opfDoc.documentElement;

    /* metadata */
    var meta = { identifier: '', title: '', language: '', author: '', publisher: '', description: '', modified: '' };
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
    var dcLang = elementsByLocalName(pkg, 'language')[0];
    meta.language = textOf(dcLang);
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
    if (!chapters.length) throw new Error(pt('epub_no_chapters'));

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
      notes.push(pt('epub_scripts_removed', { n: scriptChapters }));
    }
    var remoteRefs = 0;
    chapters.forEach(function (c) {
      Array.prototype.slice.call(c.doc.body.querySelectorAll('[src]')).forEach(function (el) {
        if (/^https?:/i.test(el.getAttribute('src') || '')) remoteRefs++;
      });
    });
    if (remoteRefs) notes.push(pt('remote_refs_note', { n: remoteRefs }));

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

    var title = textOf(doc.querySelector('title')) || Core.stripExt(fileName || pt('untitled_doc'));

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
    if (hadScripts) notes.push(pt('scripts_removed', { n: hadScripts }));
    if (brokenImages) {
      notes.push(pt('html_rel_imgs_note', { n: brokenImages }));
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
    if (bytes && bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'epub';
    return 'html';
  };

  P.file = async function (bytes, fileName) {
    var kind = P.detect(fileName, bytes);
    if (kind === 'epub') return P.epub(bytes, fileName);
    return P.html(Core.decodeText(bytes), fileName);
  };

  P.blankChapter = function (path, title) {
    var t = title || pt('new_ch_title', { n: '' }).trim();
    var xml = '<!DOCTYPE html><html xmlns="' + XHTML_NS + '"><head><title>' + Core.escapeText(t) +
      '</title></head><body><p><br/></p></body></html>';
    var doc = P.parseXml(xml) || P.parseHtml('<body><p><br></p></body>');
    return {
      path: path,
      title: t,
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

  global.Parse = P;
})(window);
