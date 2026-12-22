/* build.js — 生成 EPUB 3.3 包与 HTML Living Standard 文档，并做导出前检查 */
(function (global) {
  'use strict';

  var Core = global.Core;
  var X = global.Xhtml;
  var P = global.Parse;
  var I18n = global.I18n || { lang: 'zh', t: function(k){return k;} };
  var Build = {};

  function bt(key, params) {
    return I18n.t ? I18n.t(key, params) : key;
  }

  /* ---------------- 元数据 ---------------- */

  function normLang(lang, fallback) {
    var l = String(lang || '').trim().replace(/_/g, '-');
    if (/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(l)) {
      // 规范化大小写：zh-cn → zh-CN
      var parts = l.split('-');
      parts[0] = parts[0].toLowerCase();
      for (var i = 1; i < parts.length; i++) {
        parts[i] = parts[i].length === 2 ? parts[i].toUpperCase() : parts[i];
      }
      return parts.join('-');
    }
    return fallback || 'zh-CN';
  }

  function bookTitle(book) {
    return String(book.meta.title || '').trim() || bt('unnamed_book');
  }

  function bookLang(book) {
    return normLang(book.meta.language, 'zh-CN');
  }

  function bookId(book) {
    var id = String(book.meta.identifier || '').trim();
    if (!id) {
      id = Core.uuid();
      book.meta.identifier = id;
    }
    return id;
  }

  /* ---------------- 章节属性 ---------------- */

  var PROP_KEEP = { 'cover-image': 1, svg: 1, mathml: 1, 'remote-resources': 1, 'page-spread-left': 1, 'page-spread-right': 1 };

  function cleanProps(props) {
    return String(props || '').split(/\s+/).filter(function (p) {
      return p && PROP_KEEP[p];
    }).join(' ');
  }

  function chapterProps(ch) {
    // 只保留版式类属性；svg / mathml / remote-resources 依据实际内容重新判定
    var props = String(ch.properties || '').split(/\s+/).filter(function (p) {
      return p === 'page-spread-left' || p === 'page-spread-right';
    }).join(' ');
    var body = ch.doc && ch.doc.body;
    if (!body) return props;
    var hasSvg = false, hasMath = false, hasRemote = false;
    var all = body.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var tag = (el.localName || '').toLowerCase();
      if (tag === 'svg' && el.namespaceURI === X.SVG_NS) hasSvg = true;
      if (tag === 'math' && el.namespaceURI === X.MATHML_NS) hasMath = true;
      if (!hasRemote) {
        var src = el.getAttribute('src') || el.getAttribute('poster');
        if (src && /^https?:/i.test(src)) hasRemote = true;
      }
    }
    if (hasSvg && props.indexOf('svg') < 0) props = (props + ' svg').trim();
    if (hasMath && props.indexOf('mathml') < 0) props = (props + ' mathml').trim();
    if (hasRemote && props.indexOf('remote-resources') < 0) props = (props + ' remote-resources').trim();
    return props;
  }

  /* ---------------- 校验 ---------------- */

  function xhtmlProblem(text) {
    var doc = P.parseXml(text);
    if (!doc) return bt('xml_invalid');
    if (!doc.documentElement || doc.documentElement.localName !== 'html') return bt('no_html_root');
    if (!doc.body) return bt('no_body');
    return null;
  }

  Build.chapterXhtml = function (book, ch) {
    return X.xhtmlDocument({
      lang: bookLang(book),
      title: ch.title || bt('unnamed_ch'),
      styles: ch.styles || [],
      bodyAttrs: ch.bodyAttrs || [],
      body: X.serializeChildren(ch.doc.body)
    });
  };

  /* ---------------- 导出前体检与修复 ---------------- */

  function fold(p) { return String(p).toLowerCase(); }

  /**
   * 修复导出会违反规范的问题（仅 EPUB）：
   * - 指向不存在文件的链接 → 拆掉 <a>
   * - 指向不存在锚点的片段 → 去掉 #fragment
   * - 找不到图片文件的 <img> → 替换为文字占位
   * 返回修复统计，便于提示用户。
   */
  Build.repair = function (book) {
    var report = { links: 0, fragments: 0, images: 0 };
    if (!book || book.kind !== 'epub') return report;

    var exists = {};
    book.chapters.forEach(function (ch) { exists[fold(ch.path)] = ch; });
    book.files.forEach(function (f, p) { exists[fold(p)] = null; });

    var idCache = {};
    var idsOf = function (path) {
      var key = fold(path);
      if (idCache[key]) return idCache[key];
      var set = null;
      var target = exists[key];
      if (target) {
        set = {};
        var all = target.doc.body ? target.doc.body.getElementsByTagName('*') : [];
        for (var i = 0; i < all.length; i++) {
          var id = all[i].getAttribute('id');
          if (id) set[id] = 1;
        }
      }
      idCache[key] = set;
      return set;
    };

    book.chapters.forEach(function (ch) {
      var body = ch.doc && ch.doc.body;
      if (!body) return;
      var baseDir = Core.dirname(ch.path);
      var doc = ch.doc;

      // 样式表：目标文件不存在时不再输出 link，避免导出包引用缺失资源
      if (ch.styles && ch.styles.length) {
        ch.styles = ch.styles.filter(function (s) {
          if (!s || s.kind !== 'link' || !s.href) return true;
          if (/^[a-z][a-z0-9+.-]*:/i.test(s.href)) return false;
          var p = Core.normalizePath(Core.joinPath(baseDir, Core.safeDecode(s.href.split('#')[0])));
          return exists[fold(p)] !== undefined;
        });
      }

      // 图片
      var imgs = Array.prototype.slice.call(body.getElementsByTagName('img'));
      imgs.forEach(function (img) {
        var src = img.getAttribute('src') || '';
        if (!src || /^(data:|https?:)/i.test(src)) return;
        var path = Core.normalizePath(Core.joinPath(baseDir, Core.safeDecode(src.split('#')[0].split('?')[0])));
        if (exists[fold(path)] !== undefined) return;
        var alt = img.getAttribute('alt') || bt('img_missing');
        var span = doc.createElementNS(X.XHTML_NS, 'span');
        span.textContent = '［' + alt + '］';
        img.parentNode.replaceChild(span, img);
        report.images++;
      });

      // 链接
      var anchors = Array.prototype.slice.call(body.getElementsByTagName('a'));
      anchors.forEach(function (a) {
        var href = (a.getAttribute('href') || '').trim();
        if (!href || /^(https?:|mailto:|tel:|data:)/i.test(href)) return;
        if (href.charAt(0) === '#') {
          var id = Core.safeDecode(href.slice(1));
          if (id && idsOf(ch.path) && !idsOf(ch.path)[id]) {
            while (a.firstChild) a.parentNode.insertBefore(a.firstChild, a);
            a.parentNode.removeChild(a);
            report.fragments++;
          }
          return;
        }
        var parts = href.split('#');
        var raw = Core.safeDecode(parts[0].split('?')[0]);
        var path = Core.normalizePath(Core.joinPath(baseDir, raw));
        if (exists[fold(path)] === undefined) {
          while (a.firstChild) a.parentNode.insertBefore(a.firstChild, a);
          a.parentNode.removeChild(a);
          report.links++;
          return;
        }
        if (parts[1]) {
          var fragId = Core.safeDecode(parts[1]);
          var ids = idsOf(path);
          if (ids && !ids[fragId]) {
            a.setAttribute('href', parts[0]);
            report.fragments++;
          }
        }
      });
    });
    return report;
  };

  /* ---------------- EPUB ---------------- */

  Build.epub = async function (book) {
    var opfPath = book.opfPath || 'OEBPS/package.opf';
    var opfDir = Core.dirname(opfPath);
    var lang = bookLang(book);
    var title = bookTitle(book);

    if (!book.chapters.length) throw new Error(bt('need_chapter'));

    var taken = {};
    book.chapters.forEach(function (ch) { taken[ch.path.toLowerCase()] = 1; });
    book.files.forEach(function (f, p) { taken[p.toLowerCase()] = 1; });
    taken[opfPath.toLowerCase()] = 1;

    var navPath = Core.joinPath(opfDir, 'nav.xhtml');
    var navN = 1;
    while (taken[navPath.toLowerCase()]) {
      navN++;
      navPath = Core.joinPath(opfDir, 'nav-' + navN + '.xhtml');
    }

    /* 章节内容 */
    var chapterTexts = [];
    for (var i = 0; i < book.chapters.length; i++) {
      var ch = book.chapters[i];
      var text = Build.chapterXhtml(book, ch);
      var problem = xhtmlProblem(text);
      if (problem) throw new Error(bt('chapter_xhtml_err', { t: ch.title || ch.path, p: problem }));
      chapterTexts.push(text);
    }

    /* 清单 */
    var items = [];
    book.chapters.forEach(function (ch, idx) {
      items.push({
        id: 'c' + (idx + 1),
        path: ch.path,
        mediaType: 'application/xhtml+xml',
        props: chapterProps(ch)
      });
    });
    items.push({ id: 'nav', path: navPath, mediaType: 'application/xhtml+xml', props: 'nav' });

    var skipped = [];
    var rIndex = 0;
    book.files.forEach(function (f, path) {
      if (path === opfPath || path === navPath) return;
      if (book.chapters.some(function (c) { return c.path === path; })) return;
      if (Core.EPUB_KEEP_TYPES.indexOf(f.mediaType) < 0) { skipped.push(path); return; }
      var props = cleanProps(f.properties);
      // 注意：image/svg+xml 资源不能声明 properties="svg"（该属性只用于含内联 SVG 的 XHTML）
      items.push({ id: 'r' + (++rIndex), path: path, mediaType: f.mediaType, props: props });
    });

    /* 导航文档 */
    var navItems = book.chapters.map(function (ch) {
      return {
        href: Core.hrefEncode(Core.relative(Core.dirname(navPath), ch.path)),
        title: ch.title || bt('unnamed_ch')
      };
    });
    var navText = X.navDocument({
      lang: lang,
      title: bt('toc'),
      items: navItems,
      navHref: Core.hrefEncode(Core.relative(Core.dirname(navPath), navPath))
    });

    /* OPF */
    var opfText = buildOpf({
      lang: lang,
      title: title,
      identifier: bookId(book),
      author: String(book.meta.author || '').trim(),
      publisher: String(book.meta.publisher || '').trim(),
      description: String(book.meta.description || '').trim(),
      opfDir: opfDir,
      items: items,
      spineIds: book.chapters.map(function (ch, idx) { return 'c' + (idx + 1); }),
      coverId: (function () {
        var found = null;
        items.forEach(function (it) {
          if (!found && /(^|\s)cover-image(\s|$)/.test(it.props)) found = it.id;
        });
        return found;
      })()
    });

    /* 打包 */
    var zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file('META-INF/container.xml', containerXml(opfPath), { compression: 'DEFLATE' });
    zip.file(navPath, navText, { compression: 'DEFLATE' });
    book.chapters.forEach(function (ch, idx) {
      zip.file(ch.path, chapterTexts[idx], { compression: 'DEFLATE' });
    });
    for (var j = 0; j < items.length; j++) {
      var it = items[j];
      if (it.id === 'nav') continue;
      if (book.chapters.some(function (c) { return c.path === it.path; })) continue;
      var file = book.files.get(it.path);
      if (!file) continue;
      var bytes = await file.bytes();
      zip.file(it.path, bytes, { compression: 'DEFLATE', binary: true });
    }
    zip.file(opfPath, opfText, { compression: 'DEFLATE' });

    var blob = await zip.generateAsync({
      type: 'blob',
      mimeType: 'application/epub+zip',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });

    return {
      blob: blob,
      filename: Core.safeFilename(title, 'book') + '.epub',
      skipped: skipped,
      navPath: navPath,
      opfPath: opfPath,
      chapters: book.chapters.length,
      resources: items.length - book.chapters.length - 1
    };
  };

  function containerXml(opfPath) {
    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
      '  <rootfiles>',
      '    <rootfile full-path="' + Core.escapeAttr(opfPath) + '" media-type="application/oebps-package+xml"/>',
      '  </rootfiles>',
      '</container>',
      ''
    ].join('\n');
  }

  function buildOpf(o) {
    var manifest = o.items.map(function (it) {
      var href = Core.hrefEncode(Core.relative(o.opfDir, it.path));
      return '    <item id="' + it.id + '" href="' + Core.escapeAttr(href) + '" media-type="' + it.mediaType + '"' +
        (it.props ? ' properties="' + Core.escapeAttr(it.props) + '"' : '') + '/>';
    }).join('\n');

    var spine = o.spineIds.map(function (id) {
      return '    <itemref idref="' + id + '"/>';
    }).join('\n');

    var meta = [];
    meta.push('    <dc:identifier id="pub-id">' + Core.escapeText(o.identifier) + '</dc:identifier>');
    meta.push('    <dc:title>' + Core.escapeText(o.title) + '</dc:title>');
    meta.push('    <dc:language>' + Core.escapeText(o.lang) + '</dc:language>');
    if (o.author) meta.push('    <dc:creator id="creator">' + Core.escapeText(o.author) + '</dc:creator>');
    if (o.publisher) meta.push('    <dc:publisher>' + Core.escapeText(o.publisher) + '</dc:publisher>');
    if (o.description) meta.push('    <dc:description>' + Core.escapeText(o.description) + '</dc:description>');
    meta.push('    <meta property="dcterms:modified">' + Core.nowIso() + '</meta>');
    if (o.coverId) meta.push('    <meta name="cover" content="' + o.coverId + '"/>');

    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="' +
        Core.escapeAttr(o.lang) + '">',
      '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
      meta.join('\n'),
      '  </metadata>',
      '  <manifest>',
      manifest,
      '  </manifest>',
      '  <spine>',
      spine,
      '  </spine>',
      '</package>',
      ''
    ].join('\n');
  }

  /* ---------------- HTML ---------------- */

  Build.html = function (book) {
    var ch = book.chapters[0];
    if (!ch) throw new Error(bt('no_chapters'));
    var body = X.serializeChildren(ch.doc.body, { html: true });
    return {
      text: X.htmlDocument({
        lang: bookLang(book),
        title: String(book.meta.title || '').trim() || ch.title || bt('untitled_doc'),
        description: String(book.meta.description || '').trim(),
        styles: ch.styles || [],
        bodyAttrs: ch.bodyAttrs || [],
        body: body
      }),
      filename: Core.safeFilename(book.meta.title || ch.title || 'index', 'index') + '.html'
    };
  };

  /* ---------------- 导出前检查 ---------------- */

  Build.checks = function (book) {
    var list = [];
    var add = function (level, text) { list.push({ level: level, text: text }); };

    var title = String(book.meta.title || '').trim();
    add(title ? 'ok' : 'warn', title ? bt('check_title_ok', { t: title }) : bt('check_title_warn'));

    var lang = bookLang(book);
    add(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/i.test(lang) ? 'ok' : 'bad', bt('check_lang', { l: lang }));

    if (book.kind === 'epub') {
      var id = String(book.meta.identifier || '').trim();
      add(id ? 'ok' : 'warn', id ? bt('check_id_ok', { i: id.length > 28 ? id.slice(0, 26) + '…' : id }) : bt('check_id_warn'));
    }

    add(book.chapters.length ? 'ok' : 'bad', bt('check_chapters', { n: book.chapters.length }));

    var empty = 0;
    var missingImgs = 0;
    var haveFiles = {};
    book.files.forEach(function (f, p) { haveFiles[p.toLowerCase()] = 1; });
    book.chapters.forEach(function (ch) {
      if (Core.charCount(ch.doc.body ? ch.doc.body.textContent : '') === 0) empty++;
      var imgs = ch.doc.body ? ch.doc.body.getElementsByTagName('img') : [];
      for (var i = 0; i < imgs.length; i++) {
        var src = imgs[i].getAttribute('src') || '';
        if (!src) continue;
        if (/^(data:|https?:)/i.test(src)) continue;
        var ref = Core.normalizePath(Core.joinPath(Core.dirname(ch.path), Core.safeDecode(src.split('#')[0])));
        if (book.kind === 'epub' && !haveFiles[ref.toLowerCase()]) missingImgs++;
      }
    });
    if (empty) add('warn', bt('check_empty', { n: empty }));
    else add('ok', bt('check_all_ok'));
    if (missingImgs) add('warn', bt('check_missing_imgs', { n: missingImgs }));
    if (book.kind === 'html') {
      var rel = 0;
      Array.prototype.forEach.call(book.chapters[0].doc.body.querySelectorAll('img[src]'), function (img) {
        if (!/^(data:|https?:)/i.test(img.getAttribute('src') || '')) rel++;
      });
      if (rel) add('warn', bt('check_rel_imgs', { n: rel }));
    }
    (book.notes || []).forEach(function (n) { add('warn', n); });
    return list;
  };

  global.Build = Build;
})(window);
