/* export.js — EPUB / HTML / DOCX / MD / TXT 导出 */
import { Core } from './book.js';
import { Xhtml as X } from './importer.js';
import { Parse as P } from './importer.js';

var Build = {};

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
  return String(book.meta.title || '').trim() || '未命名书籍';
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
  if (!doc) return 'XML 结构不合法';
  if (!doc.documentElement || doc.documentElement.localName !== 'html') return '缺少 html 根元素';
  if (!doc.body) return '缺少 body 元素';
  return null;
}

Build.chapterXhtml = function (book, ch, extraStyles) {
  var styles = (ch.styles || []);
  if (extraStyles && extraStyles.length) styles = styles.concat(extraStyles);
  return X.xhtmlDocument({
    lang: bookLang(book),
    title: ch.title || '未命名章节',
    styles: styles,
    bodyAttrs: ch.bodyAttrs || [],
    body: X.serializeChildren(ch.doc.body)
  });
};

/* ---------------- 书籍要素页（版权页 / 作者简介） ---------------- */

function makePageChapter(path, title, bodyHtml) {
  var xml = '<!DOCTYPE html><html xmlns="' + X.XHTML_NS + '"><head><title>' +
    Core.escapeText(title) + '</title></head><body>' + bodyHtml + '</body></html>';
  var doc = P.parseXml(xml);
  return {
    path: path,
    title: title,
    doc: doc,
    styles: [],
    bodyAttrs: [],
    language: '',
    isGenerated: true
  };
}

/**
 * 根据已填写的元数据，生成版权页与作者简介页。
 * 只有填写了的字段才会出现，绝不臆造出版社/书号/年份。
 * 版权页仅在填写了「版权声明」或任一出版要素（出版社 / 出版年 / 书号）时生成；
 * 只填了书名、作者不会凭空多出一页。
 * claim(name) 可选：返回不与现有文件冲突的路径（由 Build.epub 传入）。
 */
Build.elementPages = function (book, claim) {
  var meta = book.meta || {};
  var pages = [];
  var opfDir = book.opfDir || Core.dirname(book.opfPath || 'OEBPS/package.opf');
  var pathOf = function (name) {
    if (typeof claim === 'function') return claim(name);
    return Core.joinPath(opfDir, name);
  };

  var bio = String(meta.bio || '').trim();
  var copyright = String(meta.copyright || '').trim();
  var publisher = String(meta.publisher || '').trim();
  var year = String(meta.year || '').trim();
  var isbn = String(meta.isbn || '').trim();
  var author = String(meta.author || '').trim();
  var title = String(meta.title || '').trim();

  // 版权页：必须填写了版权声明，或至少一项出版要素
  if (copyright || publisher || year || isbn) {
    var copyLines = [];
    if (title) copyLines.push('<p>' + Core.escapeText(title) + '</p>');
    if (author) copyLines.push('<p>著者：' + Core.escapeText(author) + '</p>');
    if (publisher) copyLines.push('<p>出版：' + Core.escapeText(publisher) + '</p>');
    if (year) copyLines.push('<p>出版年：' + Core.escapeText(year) + '</p>');
    if (isbn) copyLines.push('<p>ISBN / 书号：' + Core.escapeText(isbn) + '</p>');
    if (copyright) {
      copyLines.push('<p>' + copyright.split('\n').map(function (l) {
        return Core.escapeText(l.trim());
      }).filter(Boolean).join('</p><p>') + '</p>');
    }
    pages.push(makePageChapter(pathOf('copyright.xhtml'), '版权页',
      '<h1>版权页</h1>' + copyLines.join('\n')));
  }

  // 作者简介页：仅当填写了简介
  if (bio) {
    var bioParas = bio.split(/\n+/).map(function (p) {
      var t = p.trim();
      return t ? '<p>' + Core.escapeText(t) + '</p>' : '';
    }).join('\n');
    pages.push(makePageChapter(pathOf('author.xhtml'), '作者简介',
      '<h1>作者简介</h1>' + bioParas));
  }

  return pages;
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
  // 自动生成的版权页 / 作者简介页也算“存在”，避免指向它们的链接被当成坏链拆掉
  Build.elementPages(book).forEach(function (pg) {
    if (exists[fold(pg.path)] === undefined) exists[fold(pg.path)] = null;
  });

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
      var alt = img.getAttribute('alt') || '图片缺失';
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

  if (!book.chapters.length) throw new Error('至少需要一个章节');

  // 路径登记：章节、资源、OPF 与自动生成页共用，保证 manifest 中不出现重复 href
  var taken = {};
  book.chapters.forEach(function (ch) { taken[ch.path.toLowerCase()] = 1; });
  book.files.forEach(function (f, p) { taken[p.toLowerCase()] = 1; });
  taken[opfPath.toLowerCase()] = 1;

  var claim = function (name) {
    var base = Core.stripExt(name);
    var ext = Core.extname(name) || 'xhtml';
    var p = Core.joinPath(opfDir, name);
    var n = 1;
    while (taken[p.toLowerCase()]) {
      n++;
      p = Core.joinPath(opfDir, base + '-' + n + '.' + ext);
    }
    taken[p.toLowerCase()] = 1;
    return p;
  };

  // 排版预设：生成一份全局样式文件（只写进导出包，不改动 book 本身）
  var presetCss = Build.presetCss(book.preset);
  var presetPath = presetCss ? claim('styles-preset.css') : null;

  // 生成版权页 / 作者简介页（只在有内容时生成，置于正文之前；路径避让已有章节）
  var elementPages = Build.elementPages(book, claim);
  var allChapters = elementPages.concat(book.chapters);
  allChapters.forEach(function (ch) { taken[ch.path.toLowerCase()] = 1; });

  var navPath = claim('nav.xhtml');

  /* 章节内容（含生成的版权页 / 作者简介页） */
  var chapterTexts = [];
  for (var i = 0; i < allChapters.length; i++) {
    var ch = allChapters[i];
    var extra = null;
    if (presetPath) {
      extra = [{ kind: 'link', href: Core.relative(Core.dirname(ch.path), presetPath), media: '' }];
    }
    var text = Build.chapterXhtml(book, ch, extra);
    var problem = xhtmlProblem(text);
    if (problem) throw new Error('章节「' + (ch.title || ch.path) + '」导出为 XHTML 时出错：' + problem);
    chapterTexts.push(text);
  }

  /* 清单 */
  var items = [];
  allChapters.forEach(function (ch, idx) {
    items.push({
      id: 'c' + (idx + 1),
      path: ch.path,
      mediaType: 'application/xhtml+xml',
      props: chapterProps(ch)
    });
  });
  items.push({ id: 'nav', path: navPath, mediaType: 'application/xhtml+xml', props: 'nav' });
  if (presetPath) items.push({ id: 'preset', path: presetPath, mediaType: 'text/css', props: '' });

  var skipped = [];
  var rIndex = 0;
  var coverPathNorm = book.coverPath ? book.coverPath.toLowerCase() : '';
  book.files.forEach(function (f, path) {
    if (path === opfPath || path === navPath) return;
    if (allChapters.some(function (c) { return c.path === path; })) return;
    if (Core.EPUB_KEEP_TYPES.indexOf(f.mediaType) < 0) { skipped.push(path); return; }
    var props = cleanProps(f.properties);
    // 封面：整本书只允许一个 cover-image。设置了封面时以 book.coverPath 为准，
    // 其余资源上的 cover-image 一律剥掉（避免换封面后旧封面仍被标记）。
    if (coverPathNorm) {
      if (path.toLowerCase() === coverPathNorm && /^image\//.test(f.mediaType)) {
        if (props.indexOf('cover-image') < 0) props = (props + ' cover-image').trim();
      } else {
        props = props.split(/\s+/).filter(function (p) { return p && p !== 'cover-image'; }).join(' ');
      }
    }
    // 注意：image/svg+xml 资源不能声明 properties="svg"（该属性只用于含内联 SVG 的 XHTML）
    items.push({ id: 'r' + (++rIndex), path: path, mediaType: f.mediaType, props: props });
  });

  /* 导航文档 */
  var navItems = allChapters.map(function (ch) {
    return {
      href: Core.hrefEncode(Core.relative(Core.dirname(navPath), ch.path)),
      title: ch.title || '未命名章节'
    };
  });
  // 正文起点指向第一份正文（book.chapters[0]），不指向自动生成的版权页 / 作者简介页
  var bodyStart = book.chapters[0];
  var navText = X.navDocument({
    lang: lang,
    title: '目录',
    items: navItems,
    bodymatterHref: bodyStart ? Core.hrefEncode(Core.relative(Core.dirname(navPath), bodyStart.path)) : '',
    navHref: Core.hrefEncode(Core.relative(Core.dirname(navPath), navPath))
  });

  /* OPF */
  var opfText = buildOpf({
    lang: lang,
    langs: Array.isArray(book.meta.languages) ? book.meta.languages : [lang],
    title: title,
    identifier: bookId(book),
    author: String(book.meta.author || '').trim(),
    publisher: String(book.meta.publisher || '').trim(),
    description: String(book.meta.description || '').trim(),
    opfDir: opfDir,
    items: items,
    spineIds: allChapters.map(function (ch, idx) { return 'c' + (idx + 1); }),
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
  if (presetPath) zip.file(presetPath, presetCss, { compression: 'DEFLATE' });
  allChapters.forEach(function (ch, idx) {
    zip.file(ch.path, chapterTexts[idx], { compression: 'DEFLATE' });
  });
  for (var j = 0; j < items.length; j++) {
    var it = items[j];
    if (it.id === 'nav' || it.id === 'preset') continue;
    if (allChapters.some(function (c) { return c.path === it.path; })) continue;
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
    chapters: allChapters.length,
    resources: items.length - allChapters.length - 1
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
  // 支持多语言：o.langs 是数组，每个语言生成一个 dc:language
  var langs = Array.isArray(o.langs) && o.langs.length ? o.langs : [o.lang || 'zh-CN'];
  langs.forEach(function (l) {
    meta.push('    <dc:language>' + Core.escapeText(l) + '</dc:language>');
  });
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
  if (!ch) throw new Error('没有可导出的内容');
  // 排版预设：以 <style> 内联追加到 styles 数组头部
  var presetCss = Build.presetCss(book.preset);
  // 合并各章样式（HTML 文档通常只有一章；若有多章，全部导出，不丢内容）
  var styles = [];
  var seen = {};
  book.chapters.forEach(function (c) {
    (c.styles || []).forEach(function (s) {
      var key = s.kind === 'link' ? 'L:' + (s.href || '') : 'S:' + (s.text || '');
      if (seen[key]) return;
      seen[key] = 1;
      styles.push(s);
    });
  });
  if (presetCss) styles.unshift({ kind: 'style', text: presetCss });
  // 版权页 / 作者简介页以<section>形式拼接到 HTML 文档正文前（仅当有内容）
  var elementPages = Build.elementPages(book);
  var pre = elementPages.map(function (p) {
    return '<section class="generated-page">' + X.serializeChildren(p.doc.body, { html: true }) + '</section>';
  }).join('\n');
  var body = pre + book.chapters.map(function (c) {
    return X.serializeChildren(c.doc.body, { html: true });
  }).join('\n');
  return {
    text: X.htmlDocument({
      lang: bookLang(book),
      title: String(book.meta.title || '').trim() || ch.title || '未命名文档',
      description: String(book.meta.description || '').trim(),
      styles: styles,
      bodyAttrs: ch.bodyAttrs || [],
      body: body
    }),
    filename: Core.safeFilename(book.meta.title || ch.title || 'index', 'index') + '.html'
  };
};

/* ---------------- Markdown / 纯文本（原格式导出） ---------------- */

function inlineTag(el) { return (el && el.localName || '').toLowerCase(); }

/**
 * 只转义会改变 Markdown 结构的字符，普通文本不加多余反斜杠：
 *  - 行内 `*` `_` `` ` ``：不转会被当成斜体 / 加粗 / 行内代码定界符
 *  - 行首 `>`：不转会被当成引用块；行首 `#`：不转会被当成标题
 * 行首锚定用 `^` 与 `\n` 两种边界，避免把段落中间的 `#` / `>` 也转掉。
 */
function escMdStructure(s) {
  return String(s)
    .replace(/([*_`])/g, '\\$1')
    .replace(/~~/g, '\\~\\~')
    .replace(/\]\(/g, '\\]\\(')
    .replace(/(^|\n)(\s*)([>#])/g, '$1$2\\$3')
    .replace(/(^|\n)(\s*)([-+])(\s)/g, '$1$2\\$3$4')
    .replace(/(^|\n)(\s*)(\d+)([.)])(\s)/g, '$1$2$3\\$4$5');
}

function mdInlineNode(n) {
  if (n.nodeType === 3) return escMdStructure(n.nodeValue || '');
  if (n.nodeType !== 1) return '';
  var tag = inlineTag(n);
  if (tag === 'br') return '  \n';
  if (tag === 'img') {
    var alt = String(n.getAttribute('alt') || '').replace(/\]/g, '\\]');
    return '![' + alt + '](' + (n.getAttribute('src') || '') + ')';
  }
  if (tag === 'code') {
    // 行内代码按字面量原样写出：里面的 * _ ` 不加反斜杠（代码内反斜杠是字面字符）
    // 换行按 CommonMark 折成空格，代码段里不能出现换行
    var raw = String(n.textContent || '').replace(/\s*\n\s*/g, ' ');
    if (!raw) return '';
    return raw.indexOf('`') >= 0 ? '`` ' + raw + ' ``' : '`' + raw + '`';
  }
  var inner = mdInline(n);
  if (tag === 'strong' || tag === 'b') return inner.trim() ? '**' + inner + '**' : inner;
  if (tag === 'em' || tag === 'i') return inner.trim() ? '*' + inner + '*' : inner;
  if (tag === 'del' || tag === 's' || tag === 'strike') return inner.trim() ? '~~' + inner + '~~' : inner;
  if (tag === 'a') {
    var href = String(n.getAttribute('href') || '').replace(/\)/g, '%29').replace(/\s/g, '%20');
    return href ? '[' + inner.replace(/\]/g, '\\]') + '](' + href + ')' : inner;
  }
  return inner;
}

function mdInline(el) {
  var s = '';
  for (var c = el.firstChild; c; c = c.nextSibling) s += mdInlineNode(c);
  return s;
}

function mdList(el, depth) {
  var lines = [];
  var ordered = inlineTag(el) === 'ol';
  var idx = 0;
  for (var c = el.firstChild; c; c = c.nextSibling) {
    if (c.nodeType !== 1 || inlineTag(c) !== 'li') continue;
    idx++;
    var inline = '';
    var subs = [];
    for (var k = c.firstChild; k; k = k.nextSibling) {
      if (k.nodeType === 1 && (inlineTag(k) === 'ul' || inlineTag(k) === 'ol')) subs.push(mdList(k, depth + 1));
      else inline += mdInlineNode(k);
    }
    lines.push(new Array(depth + 1).join('  ') + (ordered ? idx + '. ' : '- ') + inline.trim());
    subs.forEach(function (s) { if (s) lines.push(s); });
  }
  return lines.join('\n');
}

function mdCellAlign(el) {
  var st = String(el.getAttribute('style') || '') + ' ' + String(el.getAttribute('align') || '');
  if (/text-align\s*:\s*center/i.test(st) || /(^|\s)center(\s|$)/i.test(String(el.getAttribute('align') || ''))) return 'center';
  if (/text-align\s*:\s*right/i.test(st) || /(^|\s)right(\s|$)/i.test(String(el.getAttribute('align') || ''))) return 'right';
  if (/text-align\s*:\s*left/i.test(st) || /(^|\s)left(\s|$)/i.test(String(el.getAttribute('align') || ''))) return 'left';
  return '';
}

function mdTable(el) {
  var rows = [];
  var aligns = [];
  var trs = el.getElementsByTagName('tr');
  for (var i = 0; i < trs.length; i++) {
    var cells = [];
    var als = [];
    for (var c = trs[i].firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1 && (inlineTag(c) === 'td' || inlineTag(c) === 'th')) {
        cells.push(mdInline(c).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim());
        als.push(mdCellAlign(c));
      }
    }
    if (cells.length) {
      rows.push(cells);
      if (!aligns.length) aligns = als;
    }
  }
  if (!rows.length) return '';
  var width = 0;
  rows.forEach(function (r) { if (r.length > width) width = r.length; });
  var out = [];
  rows.forEach(function (r, ri) {
    var cells = [];
    for (var k = 0; k < width; k++) cells.push(r[k] || '');
    out.push('| ' + cells.join(' | ') + ' |');
    if (ri === 0) {
      var sep = [];
      for (var k2 = 0; k2 < width; k2++) {
        var al = aligns[k2] || '';
        sep.push(al === 'center' ? ':---:' : al === 'right' ? '---:' : al === 'left' ? ':---' : '---');
      }
      out.push('| ' + sep.join(' | ') + ' |');
    }
  });
  return out.join('\n');
}

function mdBlocks(el) {
  var out = [];
  for (var c = el.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 3) {
      var t = (c.nodeValue || '').trim();
      if (t) out.push(t);
      continue;
    }
    if (c.nodeType !== 1) continue;
    var tag = inlineTag(c);
    if (/^h[1-6]$/.test(tag)) {
      var s = mdInline(c).replace(/\s+/g, ' ').trim();
      if (s) out.push(new Array(Number(tag.charAt(1)) + 1).join('#') + ' ' + s);
    } else if (tag === 'p') {
      var p = mdInline(c).trim();
      if (p) out.push(p);
    } else if (tag === 'hr') {
      out.push('---');
    } else if (tag === 'blockquote') {
      var inner = mdBlocks(c);
      if (inner.length) {
        out.push(inner.join('\n\n').split('\n').map(function (l) { return '> ' + l; }).join('\n'));
      }
    } else if (tag === 'pre') {
      var code = String(c.textContent || '').replace(/\n+$/, '');
      out.push('```\n' + code + '\n```');
    } else if (tag === 'ul' || tag === 'ol') {
      var li = mdList(c, 0);
      if (li) out.push(li);
    } else if (tag === 'table') {
      var tb = mdTable(c);
      if (tb) out.push(tb);
    } else if (tag === 'img') {
      out.push(mdInlineNode(c));
    } else if (/^(div|section|article|header|footer|aside|main|nav|figure)$/.test(tag)) {
      mdBlocks(c).forEach(function (x) { out.push(x); });
    } else {
      var inl = mdInline(c).trim();
      if (inl) out.push(inl);
    }
  }
  return out;
}

/** 导出 Markdown（原格式）：章标题按导入时的标题层级写回，正文按块还原 */
Build.md = function (book) {
  var parts = [];
  (book.chapters || []).forEach(function (ch) {
    var lines = [];
    var lvl = ch.titleLevel || 0;
    if (lvl > 0 && ch.title) lines.push(new Array(lvl + 1).join('#') + ' ' + ch.title);
    mdBlocks(ch.doc.body).forEach(function (b) { lines.push(b); });
    if (lines.length) parts.push(lines.join('\n\n'));
  });
  var base = Core.stripExt(book.fileName || book.meta.title || 'document') || 'document';
  return {
    text: parts.join('\n\n') + '\n',
    filename: Core.safeFilename(base, 'document') + '.md'
  };
};

/* ---------- 纯文本 ---------- */

function txtInline(el) {
  var s = '';
  for (var c = el.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 3) s += c.nodeValue || '';
    else if (c.nodeType === 1) {
      var tag = inlineTag(c);
      if (tag === 'br') s += '\n';
      else if (tag === 'img') continue;
      else s += txtInline(c);
    }
  }
  return s;
}

function txtBlocks(el, out) {
  for (var c = el.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 3) {
      var t = (c.nodeValue || '').trim();
      if (t) out.push(t);
      continue;
    }
    if (c.nodeType !== 1) continue;
    var tag = inlineTag(c);
    if (tag === 'hr') { out.push('* * *'); continue; }
    if (tag === 'img') continue;
    if (tag === 'table') {
      var trs = c.getElementsByTagName('tr');
      for (var i = 0; i < trs.length; i++) {
        var cells = [];
        for (var k = trs[i].firstChild; k; k = k.nextSibling) {
          if (k.nodeType === 1 && (inlineTag(k) === 'td' || inlineTag(k) === 'th')) {
            cells.push(txtInline(k).replace(/\s*\n\s*/g, ' ').trim());
          }
        }
        if (cells.length) out.push(cells.join('\t'));
      }
      continue;
    }
    if (tag === 'ul' || tag === 'ol') {
      var ordered = tag === 'ol';
      var idx = 0;
      for (var li = c.firstChild; li; li = li.nextSibling) {
        if (li.nodeType !== 1 || inlineTag(li) !== 'li') continue;
        idx++;
        var s = txtInline(li).trim();
        if (s) out.push((ordered ? idx + '. ' : '- ') + s);
      }
      continue;
    }
    if (/^(div|section|article|header|footer|aside|main|nav|figure|blockquote)$/.test(tag)) {
      txtBlocks(c, out);
      continue;
    }
    var leaf = txtInline(c).trim();
    if (leaf) out.push(leaf);
  }
}

/** 导出纯文本（原格式）：段落之间空一行；原本是标题行的章标题写回 */
Build.txt = function (book) {
  var parts = [];
  (book.chapters || []).forEach(function (ch) {
    var blocks = [];
    if (ch.titleHeading && ch.title) blocks.push(ch.title);
    txtBlocks(ch.doc.body, blocks);
    if (blocks.length) parts.push(blocks.join('\n\n'));
  });
  var base = Core.stripExt(book.fileName || book.meta.title || 'document') || 'document';
  return {
    text: parts.join('\n\n') + '\n',
    filename: Core.safeFilename(base, 'document') + '.txt'
  };
};

/* ---------------- 排版预设 ---------------- */

/**
 * 三套克制的排版预设：
 * - song：书刊宋体排印（正文宋体 1em，行距 1.7，段距 0.6em，标题黑体居中）
 * - reading：网文宽松阅读（正文 1.05em，行距 2.0，段距 1em，首行缩进 2em）
 * - compact：紧凑学术论文（正文 0.92em，行距 1.5，段距 0.3em，标题左对齐加粗）
 * 返回 CSS 字符串；空串表示不写预设。
 */
Build.presetCss = function (name) {
  var presets = {
    song: [
      'body{margin:0;padding:6%;}',
      'p{font-family:"Songti SC","SimSun","Noto Serif CJK SC",serif;font-size:1em;line-height:1.7;margin:0 0 .6em;text-indent:2em;}',
      'h1,h2,h3,h4{font-family:"Heiti SC","SimHei","Noto Sans CJK SC",sans-serif;text-align:center;line-height:1.5;margin:1.2em 0 .6em;}',
      'h1{font-size:1.6em;}h2{font-size:1.35em;}h3{font-size:1.15em;}',
      'blockquote{margin:1em 1.5em;font-size:.92em;color:#555;border-left:3px solid #ccc;padding-left:1em;}',
      'hr{border:0;border-top:1px solid #ccc;margin:1.5em auto;width:30%;}'
    ].join('\n'),
    reading: [
      'body{margin:0;padding:6%;}',
      'p{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;font-size:1.05em;line-height:2;margin:0 0 1em;text-indent:2em;}',
      'h1,h2,h3,h4{font-family:"Heiti SC","SimHei","Noto Sans CJK SC",sans-serif;line-height:1.6;margin:1.5em 0 .8em;}',
      'h1{font-size:1.6em;text-align:center;}h2{font-size:1.35em;text-align:center;}h3{font-size:1.15em;}',
      'blockquote{margin:1em 1.2em;font-size:.95em;color:#666;}',
      'hr{border:0;border-top:1px solid #ddd;margin:2em auto;width:25%;}'
    ].join('\n'),
    compact: [
      'body{margin:0;padding:5%;}',
      'p{font-family:"Times New Roman","Songti SC",serif;font-size:.92em;line-height:1.5;margin:0 0 .3em;text-indent:2em;}',
      'h1,h2,h3,h4{font-family:"Heiti SC","SimHei",sans-serif;font-weight:bold;line-height:1.4;margin:1em 0 .4em;}',
      'h1{font-size:1.4em;}h2{font-size:1.2em;}h3{font-size:1.05em;}',
      'blockquote{margin:.8em 1.2em;font-size:.9em;color:#555;}',
      'hr{border:0;border-top:1px solid #999;margin:1em auto;width:40%;}'
    ].join('\n')
  };
  return presets[name] || '';
};

/* ---------------- 导出前检查 ---------------- */

Build.checks = function (book) {
  var list = [];
  var add = function (level, text) { list.push({ level: level, text: text }); };

  var title = String(book.meta.title || '').trim();
  add(title ? 'ok' : 'warn', title ? '书名：' + title : '缺少书名，导出时会使用「未命名书籍」');

  var lang = bookLang(book);
  add(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/i.test(lang) ? 'ok' : 'bad', '语言：' + lang);

  if (book.kind === 'epub') {
    var id = String(book.meta.identifier || '').trim();
    add(id ? 'ok' : 'warn', id ? '标识符：' + (id.length > 28 ? id.slice(0, 26) + '…' : id) : '缺少标识符，导出时自动生成 UUID');
    var pages = Build.elementPages(book);
    if (pages.length) {
      add('ok', '导出时附带：' + pages.map(function (p) { return p.title; }).join('、') + '（由已填写的书籍要素生成）');
    }
  }

  add(book.chapters.length ? 'ok' : 'bad', book.chapters.length + ' 个章节');

  if (book.importedFrom === 'docx' && book._docxBytes) {
    add('ok', '原格式 DOCX 可用：保留原排版，只写回改过的文字');
  } else if (book.importedFrom === 'md') {
    add('ok', '原格式 Markdown 可用：按标题层级写回 .md');
  } else if (book.importedFrom === 'txt') {
    add('ok', '原格式 TXT 可用：段落之间空一行');
  }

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
  if (empty) add('warn', empty + ' 个章节没有正文内容');
  else add('ok', '所有章节均有正文');
  if (missingImgs) add('warn', missingImgs + ' 处图片引用找不到文件，导出时会替换为文字占位');
  if (book.kind === 'html') {
    var rel = 0;
    book.chapters.forEach(function (c) {
      Array.prototype.forEach.call(c.doc.body.querySelectorAll('img[src]'), function (img) {
        if (!/^(data:|https?:)/i.test(img.getAttribute('src') || '')) rel++;
      });
    });
    if (rel) add('warn', rel + ' 张图片使用相对路径，导出后需与图片文件放在一起');
  }
  (book.notes || []).forEach(function (n) { add('warn', n); });
  return list;
};

/* ---- 原格式 DOCX 导出 ---- */
import { Core } from './book.js';
import { Parse as P } from './importer.js';

var DE = {};

/* ---------- 小工具 ---------- */

function ln(el) { return (el && el.localName || '').toLowerCase(); }
function isEl(n) { return !!(n && n.nodeType === 1); }

function kids(el, name) {
  var out = [];
  for (var c = el.firstChild; c; c = c.nextSibling) {
    if (isEl(c) && ln(c) === name) out.push(c);
  }
  return out;
}
function firstKid(el, name) {
  for (var c = el.firstChild; c; c = c.nextSibling) {
    if (isEl(c) && ln(c) === name) return c;
  }
  return null;
}
function wAttr(el, name) {
  if (!el || !el.attributes) return null;
  for (var i = 0; i < el.attributes.length; i++) {
    var a = el.attributes[i];
    if ((a.localName || a.name) === name) return a.value;
  }
  return null;
}

/* ---------- 段落文本与 run ---------- */

/** 与 import-docx.js 的 runsToHtml 保持一致：只取段落直属的 w:r；w:t 取文字，w:tab 记为 \t，w:br / w:drawing 不产生文字 */
function runText(r) {
  var s = '';
  for (var c = r.firstChild; c; c = c.nextSibling) {
    if (!isEl(c)) continue;
    var t = ln(c);
    if (t === 't') s += c.textContent || '';
    else if (t === 'tab') s += '\t';
  }
  return s;
}

function textRuns(p) {
  var out = [];
  var rs = kids(p, 'r');
  for (var i = 0; i < rs.length; i++) {
    var r = rs[i];
    if (!firstKid(r, 't') && !firstKid(r, 'tab')) continue;
    out.push({ el: r, text: runText(r) });
  }
  return out;
}

function paraText(p) {
  var rs = textRuns(p), s = '';
  for (var i = 0; i < rs.length; i++) s += rs[i].text;
  return s;
}

function hasDrawing(p) {
  var rs = kids(p, 'r');
  for (var i = 0; i < rs.length; i++) {
    var all = rs[i].getElementsByTagName('*');
    for (var k = 0; k < all.length; k++) {
      var t = ln(all[k]);
      if (t === 'drawing' || t === 'pict' || t === 'object') return true;
    }
  }
  return false;
}

function countTag(root, tag) {
  var all = root.getElementsByTagName('*');
  var n = 0;
  for (var i = 0; i < all.length; i++) if (ln(all[i]) === tag) n++;
  return n;
}

/** 段落样式 → 标题层级（与 import-docx.js 的 headingLevelFromStyle 一致） */
function headingLevel(p) {
  var pPr = firstKid(p, 'ppr');
  if (!pPr) return 0;
  var pStyle = firstKid(pPr, 'pstyle');
  if (!pStyle) return 0;
  var s = String(wAttr(pStyle, 'val') || '').toLowerCase().replace(/[\s_]/g, '');
  var m = /(?:heading|标题|title|subheading)(\d)/.exec(s);
  if (m) return Math.max(1, Math.min(6, Number(m[1])));
  if (/^(title|标题)$/.test(s)) return 1;
  return 0;
}

/* ---------- 原文档段落收集（顺序与 import-docx.js 一致：body 直属 w:p 与表格单元格里的 w:p） ---------- */

function collectOrigParas(body) {
  var out = [];
  for (var c = body.firstChild; c; c = c.nextSibling) {
    if (!isEl(c)) continue;
    var t = ln(c);
    if (t === 'p') {
      out.push(c);
    } else if (t === 'tbl') {
      var trs = kids(c, 'tr');
      for (var i = 0; i < trs.length; i++) {
        var tcs = kids(trs[i], 'tc');
        for (var j = 0; j < tcs.length; j++) {
          var ps = kids(tcs[j], 'p');
          for (var k = 0; k < ps.length; k++) out.push(ps[k]);
        }
      }
    }
  }
  return out;
}

/* ---------- 编辑后 HTML → 段落块 ---------- */

var BLOCK = {
  p: 1, h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, li: 1, blockquote: 1, pre: 1, td: 1, th: 1,
  figcaption: 1, div: 1, section: 1, article: 1, header: 1, footer: 1, aside: 1, main: 1, nav: 1,
  ul: 1, ol: 1, table: 1, tr: 1, tbody: 1, thead: 1, tfoot: 1, dl: 1, dt: 1, dd: 1, caption: 1, figure: 1
};

function blocksOfChapter(ch, out) {
  var body = ch && ch.doc && ch.doc.body;
  if (!body) return;
  var cur = [];
  var flush = function () {
    if (!cur.length) return;
    var runs = [];
    var text = '';
    for (var i = 0; i < cur.length; i++) {
      var r = cur[i];
      if (!r.text) continue;
      var last = runs[runs.length - 1];
      if (last && last.b === r.b && last.i === r.i && last.s === r.s) last.text += r.text;
      else runs.push({ text: r.text, b: r.b, i: r.i, s: r.s });
      text += r.text;
    }
    cur = [];
    if (!text.trim()) return; // 空行与纯图片段落不参与对齐，保持原样
    out.push({ text: text, runs: runs });
  };
  var walk = function (el, b, i, s) {
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        var t = n.nodeValue || '';
        if (t) cur.push({ text: t, b: b, i: i, s: s });
      } else if (n.nodeType === 1) {
        var tag = ln(n);
        if (tag === 'br') { flush(); continue; }
        if (tag === 'img' || tag === 'hr' || tag === 'script' || tag === 'style') continue;
        var nb = b || tag === 'b' || tag === 'strong';
        var ni = i || tag === 'i' || tag === 'em';
        var ns = s || tag === 's' || tag === 'strike' || tag === 'del';
        if (BLOCK[tag]) { flush(); walk(n, nb, ni, ns); flush(); }
        else walk(n, nb, ni, ns);
      }
    }
  };
  walk(body, false, false, false);
  flush();
}

/* ---------- 段落对齐 ---------- */

function bigrams(s) {
  var m = Object.create(null), n = 0;
  for (var i = 0; i < s.length - 1; i++) {
    var k = s.slice(i, i + 2);
    m[k] = (m[k] || 0) + 1;
    n++;
  }
  return { m: m, n: n };
}

function sim(a, b) {
  if (a === b) return 1;
  if (!a || !b || a.length < 2 || b.length < 2) return 0;
  var A = bigrams(a), B = bigrams(b);
  var inter = 0;
  for (var k in A.m) if (B.m[k]) inter += Math.min(A.m[k], B.m[k]);
  return (2 * inter) / (A.n + B.n);
}

/**
 * 段落级对齐：配对（改写）/ 删除 / 新增。
 * 配对得分 = 2*相似度 - 1.2，空位 = -0.55：
 * 完全相同的段落得 0.8；相似度低于 0.3 时宁可「删一段 + 增一段」，避免把不相干的段落错配改写。
 */
function align(orig, blocks) {
  var n = orig.length, m = blocks.length;
  var ops = [];
  if (!n && !m) return { ops: ops };
  if (!n) { for (var j0 = 0; j0 < m; j0++) ops.push({ type: 'ins', j: j0 }); return { ops: ops }; }
  if (!m) { for (var i0 = 0; i0 < n; i0++) ops.push({ type: 'del', i: i0 }); return { ops: ops }; }

  // 先剥掉首尾完全相同的段落（长书通常只改了几处），中间再对齐
  var pre = 0;
  while (pre < n && pre < m && orig[pre].text === blocks[pre].text) pre++;
  var suf = 0;
  while (suf < n - pre && suf < m - pre && orig[n - 1 - suf].text === blocks[m - 1 - suf].text) suf++;
  for (var p = 0; p < pre; p++) ops.push({ type: 'pair', i: p, j: p });

  var a0 = pre, a1 = n - suf, b0 = pre, b1 = m - suf;
  var an = a1 - a0, bm = b1 - b0;

  if (an && bm) {
    if (an * bm > 4000000) {
      // 差异段过大：退化为按位置配对，避免 DP 占用过多内存
      var k = Math.min(an, bm);
      var i1;
      for (i1 = 0; i1 < k; i1++) ops.push({ type: 'pair', i: a0 + i1, j: b0 + i1 });
      for (i1 = k; i1 < an; i1++) ops.push({ type: 'del', i: a0 + i1 });
      for (var j1 = k; j1 < bm; j1++) ops.push({ type: 'ins', j: b0 + j1 });
    } else {
      var cols = bm + 1;
      var dp = new Float32Array((an + 1) * cols);
      var GAP = -0.55;
      var i, j;
      for (i = 1; i <= an; i++) dp[i * cols] = dp[(i - 1) * cols] + GAP;
      for (j = 1; j <= bm; j++) dp[j] = dp[j - 1] + GAP;
      for (i = 1; i <= an; i++) {
        var ot = orig[a0 + i - 1].text;
        for (j = 1; j <= bm; j++) {
          var s = sim(ot, blocks[b0 + j - 1].text);
          var best = dp[(i - 1) * cols + j - 1] + (2 * s - 1.2);
          var up = dp[(i - 1) * cols + j] + GAP;
          var left = dp[i * cols + j - 1] + GAP;
          if (up > best) best = up;
          if (left > best) best = left;
          dp[i * cols + j] = best;
        }
      }
      var rev = [];
      i = an; j = bm;
      while (i > 0 || j > 0) {
        if (i > 0 && j > 0) {
          var s2 = sim(orig[a0 + i - 1].text, blocks[b0 + j - 1].text);
          if (Math.abs(dp[i * cols + j] - (dp[(i - 1) * cols + j - 1] + (2 * s2 - 1.2))) < 1e-4) {
            rev.push({ type: 'pair', i: a0 + i - 1, j: b0 + j - 1 }); i--; j--; continue;
          }
        }
        if (i > 0 && Math.abs(dp[i * cols + j] - (dp[(i - 1) * cols + j] + GAP)) < 1e-4) {
          rev.push({ type: 'del', i: a0 + i - 1 }); i--; continue;
        }
        if (j > 0) { rev.push({ type: 'ins', j: b0 + j - 1 }); j--; continue; }
        break;
      }
      rev.reverse();
      for (i = 0; i < rev.length; i++) ops.push(rev[i]);
    }
  } else {
    for (var d = a0; d < a1; d++) ops.push({ type: 'del', i: d });
    for (var q = b0; q < b1; q++) ops.push({ type: 'ins', j: q });
  }

  for (var s3 = 0; s3 < suf; s3++) ops.push({ type: 'pair', i: n - suf + s3, j: m - suf + s3 });
  return { ops: ops };
}

/* ---------- 字符级差异 ---------- */

/** 返回长度 b.length 的数组：b[i] 来自 a 的下标；新插入的字符为 -1 */
function charMap(a, b) {
  var n = a.length, m = b.length;
  var map = new Array(m);
  var i;
  for (i = 0; i < m; i++) map[i] = -1;
  var p = 0;
  while (p < n && p < m && a[p] === b[p]) { map[p] = p; p++; }
  var s = 0;
  while (s < n - p && s < m - p && a[n - 1 - s] === b[m - 1 - s]) { map[m - 1 - s] = n - 1 - s; s++; }
  var la = n - p - s, lb = m - p - s;
  if (!la || !lb) return map;
  if (la * lb > 2500000) return map; // 差异段过大：整段按新文字替换（沿用首段格式）
  var cols = lb + 1;
  var dp = new Int32Array((la + 1) * cols);
  for (i = 1; i <= la; i++) {
    for (var j = 1; j <= lb; j++) {
      if (a[p + i - 1] === b[p + j - 1]) dp[i * cols + j] = dp[(i - 1) * cols + j - 1] + 1;
      else {
        var up = dp[(i - 1) * cols + j], left = dp[i * cols + j - 1];
        dp[i * cols + j] = up >= left ? up : left;
      }
    }
  }
  i = la; var j = lb;
  while (i > 0 && j > 0) {
    if (a[p + i - 1] === b[p + j - 1]) { map[p + j - 1] = p + i - 1; i--; j--; }
    else if (dp[(i - 1) * cols + j] >= dp[i * cols + j - 1]) i--;
    else j--;
  }
  return map;
}

/* ---------- rPr 读写 ---------- */

var RPR_ORDER = ['rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'dstrike',
  'outline', 'shadow', 'emboss', 'imprint', 'noProof', 'snapToGrid', 'vanish', 'webHidden', 'color',
  'spacing', 'w', 'kern', 'position', 'sz', 'szCs', 'highlight', 'u', 'effect', 'bdr', 'shd', 'fitText',
  'vertAlign', 'rtl', 'cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath'];

function flagOf(rPr, tag) {
  if (!rPr) return false;
  var el = firstKid(rPr, tag);
  if (!el) return false;
  var v = wAttr(el, 'val');
  return !(v && /^(0|false|off)$/i.test(v));
}

function runFlags(r) {
  var rPr = firstKid(r, 'rpr');
  return { b: flagOf(rPr, 'b'), i: flagOf(rPr, 'i'), s: flagOf(rPr, 'strike') || flagOf(rPr, 'dstrike') };
}

function setRprFlag(doc, rPr, tag, on) {
  var els = kids(rPr, tag);
  if (!on) {
    els.forEach(function (e) { e.parentNode.removeChild(e); });
    return;
  }
  var keep = null;
  els.forEach(function (e) {
    var v = wAttr(e, 'val');
    if (v && /^(0|false|off)$/i.test(v)) e.parentNode.removeChild(e);
    else if (!keep) keep = e;
    else e.parentNode.removeChild(e);
  });
  if (keep) return;
  var ne = doc.createElementNS(W_NS, 'w:' + tag);
  var idx = RPR_ORDER.indexOf(tag);
  var before = null;
  for (var c = rPr.firstChild; c; c = c.nextSibling) {
    if (!isEl(c)) continue;
    var ci = RPR_ORDER.indexOf(ln(c));
    if (ci > idx) { before = c; break; }
  }
  rPr.insertBefore(ne, before);
}

/* ---------- run 构造 ---------- */

function appendText(doc, r, text) {
  var parts = String(text).split('\t');
  for (var i = 0; i < parts.length; i++) {
    if (i > 0) r.appendChild(doc.createElementNS(W_NS, 'w:tab'));
    var t = parts[i];
    if (!t) continue;
    var te = doc.createElementNS(W_NS, 'w:t');
    if (/^\s|\s$|\s\s/.test(t)) te.setAttributeNS(XML_NS, 'xml:space', 'preserve');
    te.textContent = t;
    r.appendChild(te);
  }
}

function makeRun(doc, text, rPr) {
  var r = doc.createElementNS(W_NS, 'w:r');
  if (rPr) r.appendChild(rPr);
  appendText(doc, r, text);
  return r;
}

/* ---------- 段落改写 ---------- */

/**
 * 把一个原始段落改写成编辑后的块。
 * 返回 { text: 文本有改动, fmt: 格式有改动 }
 */
function patchParagraph(doc, p, block) {
  var runs = textRuns(p);
  var origText = '';
  var bounds = [];
  for (var i = 0; i < runs.length; i++) {
    bounds.push([origText.length, origText.length + runs[i].text.length]);
    origText += runs[i].text;
  }
  var newText = block.text;
  var textChanged = newText !== origText;

  // 含图片等内嵌对象的段落：只按纯文本改写，不动 run 结构
  if (hasDrawing(p)) {
    if (!textChanged) return { text: false, fmt: false };
    if (!runs.length) return { text: false, fmt: false };
    var ts = kids(runs[0].el, 't');
    if (ts.length) {
      ts[0].textContent = newText;
      if (/^\s|\s$|\s\s/.test(newText)) ts[0].setAttributeNS(XML_NS, 'xml:space', 'preserve');
      for (var k = 1; k < ts.length; k++) ts[k].parentNode.removeChild(ts[k]);
    } else {
      appendText(doc, runs[0].el, newText);
    }
    for (var r = 1; r < runs.length; r++) {
      kids(runs[r].el, 't').forEach(function (t) { t.parentNode.removeChild(t); });
      kids(runs[r].el, 'tab').forEach(function (t) { t.parentNode.removeChild(t); });
    }
    return { text: true, fmt: false };
  }

  // 新文字每字符的格式
  var fb = [], fi = [], fs = [];
  for (var q = 0; q < block.runs.length; q++) {
    var rr = block.runs[q];
    for (var c = 0; c < rr.text.length; c++) { fb.push(rr.b); fi.push(rr.i); fs.push(rr.s); }
  }
  if (fb.length !== newText.length) {
    // 理论不会发生；保底按无格式处理
    fb = []; fi = []; fs = [];
    for (var c2 = 0; c2 < newText.length; c2++) { fb.push(false); fi.push(false); fs.push(false); }
  }

  var map;
  if (textChanged) map = charMap(origText, newText);
  else {
    map = new Array(newText.length);
    for (var c3 = 0; c3 < newText.length; c3++) map[c3] = c3;
  }

  // 每个新字符的来源 run
  var srcOf = new Array(newText.length);
  for (var c4 = 0; c4 < newText.length; c4++) {
    var oi = map[c4];
    if (oi >= 0) {
      for (var b = 0; b < bounds.length; b++) {
        if (oi >= bounds[b][0] && oi < bounds[b][1]) { srcOf[c4] = b; break; }
      }
    }
    if (srcOf[c4] === undefined) srcOf[c4] = -1;
  }
  var lastSeen = -1;
  for (var c5 = 0; c5 < newText.length; c5++) {
    if (srcOf[c5] >= 0) lastSeen = srcOf[c5];
    else srcOf[c5] = lastSeen;
  }
  var nextSeen = -1;
  for (var c6 = newText.length - 1; c6 >= 0; c6--) {
    if (srcOf[c6] >= 0) nextSeen = srcOf[c6];
    else srcOf[c6] = nextSeen;
  }
  for (var c7 = 0; c7 < newText.length; c7++) if (!(srcOf[c7] >= 0)) srcOf[c7] = 0;

  // 切分新 run：来源 run 与格式都相同的连续字符合并
  var segs = [];
  for (var c8 = 0; c8 < newText.length; c8++) {
    var src = srcOf[c8];
    var seg = segs[segs.length - 1];
    if (seg && seg.src === src && seg.b === fb[c8] && seg.i === fi[c8] && seg.s === fs[c8]) {
      seg.text += newText[c8];
    } else {
      segs.push({ src: src, text: newText[c8], b: fb[c8], i: fi[c8], s: fs[c8] });
    }
  }

  var fmtChanged = false;
  var newRuns = [];
  segs.forEach(function (sg) {
    var srcRun = runs[sg.src];
    var origFmt = srcRun ? runFlags(srcRun.el) : { b: false, i: false, s: false };
    var sameFmt = origFmt.b === sg.b && origFmt.i === sg.i && origFmt.s === sg.s;
    // 完全没变的 run 直接沿用原元素，保留 rsid 等所有属性
    if (sameFmt && !textChanged && srcRun && sg.text === srcRun.text) {
      newRuns.push(srcRun.el);
      return;
    }
    if (!sameFmt) fmtChanged = true;
    var rPr = srcRun && firstKid(srcRun.el, 'rpr') ? firstKid(srcRun.el, 'rpr').cloneNode(true) : null;
    if (!sameFmt) {
      if (!rPr) rPr = doc.createElementNS(W_NS, 'w:rPr');
      setRprFlag(doc, rPr, 'b', sg.b);
      setRprFlag(doc, rPr, 'i', sg.i);
      setRprFlag(doc, rPr, 's', sg.s);
    }
    newRuns.push(makeRun(doc, sg.text, rPr));
  });

  if (!textChanged && !fmtChanged) return { text: false, fmt: false };

  // 用新 run 替换原文本 run（pPr、书签、批注范围等其它子元素原位保留）
  var anchor = runs.length ? runs[0].el : null;
  var after = anchor ? anchor.nextSibling : firstKid(p, 'sectpr');
  runs.forEach(function (r) {
    if (r.el.parentNode) r.el.parentNode.removeChild(r.el);
  });
  var ref = after && after.parentNode === p ? after : null;
  newRuns.forEach(function (r) { p.insertBefore(r, ref); });
  return { text: textChanged, fmt: fmtChanged };
}

/* ---------- 段落增删 ---------- */

function deleteParagraph(p, stats) {
  var parent = p.parentNode;
  if (!parent) return false;
  if (ln(parent) === 'tc' && kids(parent, 'p').length <= 1) { stats.skipped++; return false; }
  if (hasDrawing(p)) { stats.skipped++; return false; }
  parent.removeChild(p);
  return true;
}

function cloneParagraphShell(tplP, doc) {
  if (!tplP) return doc.createElementNS(W_NS, 'w:p');
  var np = tplP.cloneNode(true);
  var pPr = firstKid(np, 'ppr');
  while (np.firstChild) np.removeChild(np.firstChild);
  if (pPr) np.appendChild(pPr);
  return np;
}

function makeParagraphFromBlock(doc, block, tplP) {
  var np = cloneParagraphShell(tplP, doc);
  var rPrTpl = null;
  if (tplP) {
    var rs = textRuns(tplP);
    if (rs.length) rPrTpl = firstKid(rs[0].el, 'rpr');
  }
  for (var i = 0; i < block.runs.length; i++) {
    var rr = block.runs[i];
    if (!rr.text) continue;
    var rPr = rPrTpl ? rPrTpl.cloneNode(true) : null;
    if (!rPr && (rr.b || rr.i || rr.s)) rPr = doc.createElementNS(W_NS, 'w:rPr');
    if (rPr) {
      setRprFlag(doc, rPr, 'b', rr.b);
      setRprFlag(doc, rPr, 'i', rr.i);
      setRprFlag(doc, rPr, 's', rr.s);
    }
    np.appendChild(makeRun(doc, rr.text, rPr));
  }
  return np;
}

/* ---------- 主入口 ---------- */

DE.build = async function (book) {
  if (!book || !book._docxBytes) throw new Error('当前文档不是 DOCX，无法按原格式导出');
  if (typeof JSZip === 'undefined') throw new Error('缺少 JSZip，无法写回 DOCX');

  var zip = await JSZip.loadAsync(book._docxBytes);
  var names = Object.keys(zip.files).filter(function (n) { return !zip.files[n].dir; });
  var lowerMap = {};
  names.forEach(function (n) { lowerMap[n.toLowerCase()] = n; });
  var docName = lowerMap['word/document.xml'];
  if (!docName) throw new Error('原始 DOCX 缺少 word/document.xml');

  var docXml = await zip.file(docName).async('string');
  var doc = P.parseXml(docXml);
  if (!doc) throw new Error('原始 DOCX 的 document.xml 无法解析');
  var body = doc.getElementsByTagNameNS(W_NS, 'body')[0] || doc.getElementsByTagName('w:body')[0] || doc.documentElement;

  var origDrawings = countTag(body, 'blip') + countTag(body, 'imagedata');

  // 1) 原始段落（只取有文字的段落参与对齐，空段落与纯图片段保持原样）
  var allParas = collectOrigParas(body);
  // 分章标题段落（导入时被抽成章节标题，不在正文里）：与 mdSplitSections 同一规则——有 H1 按 H1 分章，否则按 H2
  var splitLevel = 2;
  for (var s = 0; s < allParas.length; s++) {
    if (headingLevel(allParas[s]) === 1) { splitLevel = 1; break; }
  }
  var orig = [];
  allParas.forEach(function (p) {
    var text = paraText(p);
    if (!text.trim()) return;
    if (headingLevel(p) === splitLevel) return;
    orig.push({ el: p, text: text });
  });

  // 2) 编辑后的段落块（按章节顺序）
  var blocks = [];
  (book.chapters || []).forEach(function (ch) { blocksOfChapter(ch, blocks); });

  // 3) 对齐并改写
  var result = align(orig, blocks);
  var stats = { changed: 0, fmt: 0, inserted: 0, deleted: 0, skipped: 0, paragraphs: orig.length };
  var insertAt = null;   // 下一个新增段落的插入点 { parent, before }
  var tplP = null;       // 新增段落的格式模板（最近的已配对原段落）
  var ops = result.ops || [];

  for (var k = 0; k < ops.length; k++) {
    var op = ops[k];
    if (op.type === 'pair') {
      var o = orig[op.i], blk = blocks[op.j];
      var res = patchParagraph(doc, o.el, blk);
      if (res.text) stats.changed++;
      if (res.fmt) stats.fmt++;
      if (!tplP && o.el.parentNode) tplP = o.el;
      insertAt = { parent: o.el.parentNode, before: o.el.nextSibling };
    } else if (op.type === 'del') {
      var dp = orig[op.i].el;
      var before = dp.nextSibling;
      var parent = dp.parentNode;
      if (deleteParagraph(dp, stats)) stats.deleted++;
      insertAt = { parent: parent, before: before };
    } else if (op.type === 'ins') {
      var parentEl = insertAt && insertAt.parent ? insertAt.parent : body;
      var beforeEl = insertAt ? insertAt.before : null;
      // 插入点所在容器若已脱离文档，退回 body 末尾
      if (beforeEl && beforeEl.parentNode !== parentEl) beforeEl = null;
      var np = makeParagraphFromBlock(doc, blocks[op.j], tplP && tplP.parentNode ? tplP : null);
      parentEl.insertBefore(np, beforeEl);
      stats.inserted++;
      insertAt = { parent: parentEl, before: np.nextSibling };
    }
  }

  // 4) 图片数量变化提醒（原格式导出不改图片）
  var warnings = [];
  var imgCount = 0;
  (book.chapters || []).forEach(function (ch) {
    if (ch.doc && ch.doc.body) imgCount += ch.doc.body.getElementsByTagName('img').length;
  });
  if (imgCount !== origDrawings) {
    warnings.push('检测到图片有增删（原文件 ' + origDrawings + ' 张，当前 ' + imgCount + ' 张）：原格式导出不写入图片改动，仍以原文件为准。');
  }
  if (stats.skipped) {
    warnings.push('有 ' + stats.skipped + ' 个段落未删除（表格单元格至少保留一段，或含图片的段落不删）。');
  }

  // 5) 写回 word/document.xml，其余部件原样保留
  var bodyXml = new XMLSerializer().serializeToString(doc).replace(/^\s*<\?xml[^>]*\?>\s*/i, '');
  var xmlOut = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + bodyXml;
  zip.file(docName, xmlOut);

  var blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    compression: 'DEFLATE'
  });

  var filename = book.fileName || 'document.docx';
  if (!/\.docx$/i.test(filename)) filename += '.docx';

  return { blob: blob, filename: filename, stats: stats, warnings: warnings };
};

DE.available = function (book) {
  return !!(book && book._docxBytes && book._docxBytes.length);
};

export { Build, DE as DocxExport };