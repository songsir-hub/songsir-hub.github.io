/* book.js — 核心工具与本地存储 */
var Core = {};

Core.$ = function (sel, root) { return (root || document).querySelector(sel); };
Core.$$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

/* ---------- 转义 ---------- */

var TEXT_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
var ATTR_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\t': '&#9;', '\n': '&#10;', '\r': '&#13;' };

Core.escapeText = function (s) {
  // 去掉 XML 1.0 不允许的控制字符
  return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[&<>]/g, function (c) { return TEXT_MAP[c]; });
};

Core.escapeAttr = function (s) {
  return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[&<>"\t\n\r]/g, function (c) { return ATTR_MAP[c]; });
};

/* ---------- 字节 / base64 ---------- */

Core.b64 = function (bytes) {
  var out = '';
  var CHUNK = 0x8000;
  for (var i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(out);
};

Core.fromB64 = function (str) {
  var bin = atob(str.replace(/\s+/g, ''));
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
};

Core.dataUrl = function (bytes, mime) {
  return 'data:' + (mime || 'application/octet-stream') + ';base64,' + Core.b64(bytes);
};

Core.decodeText = function (bytes) {
  return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
};

Core.encodeText = function (text) {
  return new TextEncoder().encode(text);
};

/* ---------- 路径 ---------- */

Core.normalizePath = function (p) {
  var out = [];
  String(p).split('/').forEach(function (seg) {
    if (!seg || seg === '.') return;
    if (seg === '..') { out.pop(); return; }
    out.push(seg);
  });
  return out.join('/');
};

Core.dirname = function (p) {
  var i = String(p).lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
};

Core.basename = function (p) {
  var i = String(p).lastIndexOf('/');
  return i < 0 ? p : p.slice(i + 1);
};

Core.extname = function (p) {
  var b = Core.basename(p);
  var i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i + 1).toLowerCase();
};

Core.stripExt = function (p) {
  var b = Core.basename(p);
  var i = b.lastIndexOf('.');
  return i <= 0 ? b : b.slice(0, i);
};

Core.joinPath = function (dir, rel) {
  return Core.normalizePath(dir ? dir + '/' + rel : rel);
};

/** 相对路径：从 fromDir 到 target */
Core.relative = function (fromDir, target) {
  var a = fromDir ? String(fromDir).split('/').filter(Boolean) : [];
  var b = String(target).split('/').filter(Boolean);
  var i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  var up = new Array(a.length - i + 1).join('../');
  return up + b.slice(i).join('/');
};

/** 路径 → URI：逐段百分号编码，保证 OPF/nav 中的 href 合法 */
Core.hrefEncode = function (relPath) {
  return String(relPath).split('/').map(function (seg) {
    if (!seg || seg === '..' || seg === '.') return seg;
    try { return encodeURIComponent(seg); } catch (e) { return seg; }
  }).join('/');
};

Core.safeDecode = function (s) {
  try { return decodeURIComponent(s); } catch (e) { return s; }
};

/* ---------- 媒体类型 ---------- */

var MIME = {
  xhtml: 'application/xhtml+xml',
  xht: 'application/xhtml+xml',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  ico: 'image/vnd.microsoft.icon',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/mp4',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ncx: 'application/x-dtbncx+xml',
  opf: 'application/oebps-package+xml',
  xml: 'application/xml',
  txt: 'text/plain',
  js: 'text/javascript',
  json: 'application/json',
  smil: 'application/smil+xml'
};

Core.mediaTypeFor = function (path) {
  return MIME[Core.extname(path)] || 'application/octet-stream';
};

Core.IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml', 'image/webp', 'image/avif', 'image/bmp'];
Core.isImage = function (mime) { return Core.IMAGE_TYPES.indexOf(mime) >= 0; };

/** EPUB 3.3 允许打包的核心媒体类型 + 常用资源类型 */
Core.EPUB_KEEP_TYPES = [
  'application/xhtml+xml', 'text/css', 'image/png', 'image/jpeg', 'image/gif', 'image/svg+xml',
  'image/webp', 'image/avif', 'font/ttf', 'font/otf', 'font/woff', 'font/woff2',
  'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'video/mp4', 'video/webm', 'video/ogg'
];

/* ---------- 其他小工具 ---------- */

Core.uuid = function () {
  if (global.crypto && crypto.randomUUID) return 'urn:uuid:' + crypto.randomUUID();
  var b = new Uint8Array(16);
  (global.crypto || {}).getRandomValues ? crypto.getRandomValues(b) : b.forEach(function (_, i) { b[i] = Math.random() * 256; });
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
  return 'urn:uuid:' + h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
};

Core.nowIso = function () {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
};

Core.debounce = function (fn, wait) {
  var t = null;
  return function () {
    var args = arguments, self = this;
    clearTimeout(t);
    t = setTimeout(function () { fn.apply(self, args); }, wait);
  };
};

Core.uid = function (prefix) {
  Core._n = (Core._n || 0) + 1;
  return (prefix || 'u') + Core._n;
};

Core.uniquePath = function (exists, dir, base, ext) {
  var i = 1, path = (dir ? dir + '/' : '') + base + (ext ? '.' + ext : '');
  while (exists(path)) {
    i++;
    path = (dir ? dir + '/' : '') + base + '-' + i + (ext ? '.' + ext : '');
  }
  return path;
};

Core.charCount = function (text) {
  return String(text || '').replace(/\s+/g, '').length;
};

Core.formatBytes = function (n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
};

Core.escapeHtml = function (s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
};

Core.safeFilename = function (name, fallback) {
  var s = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^\.+/, '').slice(0, 80);
  return s || (fallback || 'document');
};

/** 安全协议白名单：无协议的相对地址放行；带协议的只放行常见安全协议 */
var SAFE_SCHEMES = { http: 1, https: 1, mailto: 1, tel: 1, ftp: 1, sftp: 1, ssh: 1, file: 1 };

/**
 * 过滤链接 / 资源地址：白名单之外的协议（javascript:、vbscript:、data: 及其大小写、
 * 夹空白/换行/控制字符的变体）一律返回空串。
 *  - 相对地址（chapter1.xhtml、#锚点、//host/x）没有协议，直接放行；
 *  - opts.allowData 为真时额外放行 data:image/*（只给 img 等资源地址用，不给 <a href>）。
 */
Core.safeUrl = function (url, opts) {
  // 浏览器解析 URL 时会忽略制表符/换行，先去掉控制字符再判断协议，防 java\nscript: 这类变体
  var u = String(url == null ? '' : url).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  var m = /^([a-z][a-z0-9+.\-]*):/i.exec(u);
  if (!m) return u;
  var scheme = m[1].toLowerCase();
  if (SAFE_SCHEMES[scheme] === 1) return u;
  if (opts && opts.allowData && scheme === 'data') {
    // 只放行图片子类型，data:text/html、data:application/* 等一律拒绝
    if (/^data:image\/[a-z0-9.+-]+[;,]/i.test(u)) return u;
    return '';
  }
  return '';
};

Core.download = function (blob, filename) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  setTimeout(function () {
    URL.revokeObjectURL(url);
    a.remove();
  }, 4000);
};

/**
 * 底部提示条。action 可选：{ label, onClick }，带按钮时鼠标可点击。
 */
Core.toast = function (message, kind, ms, action) {
  var host = document.getElementById('toasts');
  if (!host) return;
  var el = document.createElement('div');
  el.className = 'toast' + (kind ? ' ' + kind : '');
  var text = document.createElement('span');
  text.textContent = message;
  el.appendChild(text);

  var closed = false;
  var close = function () {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    el.style.transition = 'opacity .25s, transform .25s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(4px)';
    setTimeout(function () { el.remove(); }, 260);
  };

  if (action && action.label) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-act';
    btn.textContent = action.label;
    btn.addEventListener('click', function () {
      close();
      if (typeof action.onClick === 'function') action.onClick();
    });
    el.appendChild(btn);
    el.classList.add('has-act');
  }

  host.appendChild(el);
  var timer = setTimeout(close, ms || 2600);
};

/* ---- 本地存储 ---- */
import { Core } from './book.js';
import { Xhtml } from './importer.js';
import { Parse } from './importer.js';

Store.enabled = false;
    Store.lastError = e;
  });
  return Store.dbPromise;
}

function txDone(req) {
  return new Promise(function (resolve, reject) {
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error || new Error('IndexedDB 写入失败')); };
  });
}

/* 降级：localStorage（容量小，仅兜底元数据与少量章节；不存图片） */
function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }

/* ---------------- 序列化 / 反序列化 ---------------- */

function newDraftId() {
  return 'draft-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

/**
 * 把 book 序列化成纯 JSON（章节文档序列化为 XHTML 字符串）。
 * 当前编辑章节先经 flushCb 写回 doc.body。
 */
Store.serializeBook = async function (book, extra) {
  extra = extra || {};
  var chapters = book.chapters.map(function (ch) {
    var bodyHtml = X.serializeChildren(ch.doc.body);
    return {
      path: ch.path,
      title: ch.title,
      bodyHtml: bodyHtml,
      styles: ch.styles || [],
      bodyAttrs: ch.bodyAttrs || [],
      properties: ch.properties || '',
      titleLevel: ch.titleLevel || 0,
      titleHeading: !!ch.titleHeading
    };
  });

  var files = {};
  var entries = [];
  book.files.forEach(function (f, path) { entries.push([path, f]); });
  for (var i = 0; i < entries.length; i++) {
    var path = entries[i][0], f = entries[i][1];
    var bytes = null;
    try { bytes = await f.bytes(); } catch (e) { bytes = null; }
    if (!bytes) continue;
    // 资源一旦读入就不再变化：base64 只编码一次，后续自动保存直接复用，避免每次停顿都重编码全部图片
    if (typeof f._b64 === 'undefined') {
      try { f._b64 = Core.b64(bytes); } catch (e2) { f._b64 = null; }
    }
    if (f._b64 === null) continue;
    files[path] = {
      mediaType: f.mediaType || 'application/octet-stream',
      properties: f.properties || '',
      id: f.id || '',
      userAdded: !!f._userAdded,
      bytes: f._b64
    };
  }

  var out = {
    id: book._draftId || newDraftId(),
    savedAt: new Date().toISOString(),
    fileName: book.fileName || '未命名',
    kind: book.kind,
    importedFrom: book.importedFrom || '',
    opfPath: book.opfPath || '',
    opfDir: book.opfDir || '',
    coverPath: book.coverPath || '',
    preset: book.preset || '',
    meta: book.meta || {},
    chapters: chapters,
    files: files,
    notes: book.notes || [],
    dirty: !!extra.dirty,
    activeIndex: extra.activeIndex || 0
  };
  // DOCX 原始包随草稿一起暂存，恢复草稿后仍可「原格式导出」；只编码一次
  if (book._docxBytes && book._docxBytes.length) {
    if (typeof book._docxB64 === 'undefined') {
      try { book._docxB64 = Core.b64(book._docxBytes); } catch (e) { book._docxB64 = null; }
    }
    if (book._docxB64) out.docxOriginal = book._docxB64;
  }
  return out;
};

function fileFromRecord(rec) {
  var bytes = Core.fromB64(rec.bytes);
  return {
    mediaType: rec.mediaType,
    properties: rec.properties || '',
    id: rec.id || '',
    _userAdded: !!rec.userAdded,
    _b64: rec.bytes,
    _cache: Promise.resolve(bytes),
    bytes: function () { return this._cache; }
  };
}

/** 把序列化数据还原成 book 对象（惰性文档） */
Store.deserializeBook = function (data) {
  var chapters = data.chapters.map(function (c) {
    var html = '<!DOCTYPE html><html xmlns="' + X.XHTML_NS + '"><head><title>' +
      Core.escapeText(c.title || c.path) + '</title></head><body>' + (c.bodyHtml || '') + '</body></html>';
    var doc = Parse.parseXml(html) || Parse.parseHtml('<body>' + (c.bodyHtml || '') + '</body>');
    return {
      path: c.path,
      title: c.title || Core.stripExt(c.path) || '未命名章节',
      doc: doc,
      styles: (c.styles || []).slice(),
      bodyAttrs: (c.bodyAttrs || []).slice(),
      properties: c.properties || '',
      titleLevel: c.titleLevel || 0,
      titleHeading: !!c.titleHeading,
      language: ''
    };
  });

  var files = new Map();
  Object.keys(data.files || {}).forEach(function (p) {
    files.set(p, fileFromRecord(data.files[p]));
  });

  var book = {
    kind: data.kind,
    fileName: data.fileName || '未命名',
    opfPath: data.opfPath || 'OEBPS/package.opf',
    opfDir: data.opfDir || 'OEBPS',
    navPath: null,
    coverPath: data.coverPath || null,
    preset: data.preset || '',
    meta: data.meta || {},
    chapters: chapters,
    files: files,
    navTitles: {},
    navHierarchy: [],
    notes: data.notes || [],
    importedFrom: data.importedFrom || 'draft',
    _draftId: data.id
  };
  if (data.docxOriginal) {
    try {
      book._docxBytes = Core.fromB64(data.docxOriginal);
      book._docxB64 = data.docxOriginal;
    } catch (e) { /* 原始包损坏时忽略，仍可导出 EPUB/HTML */ }
  }
  return book;
};

/* ---------------- 存取 ---------------- */

Store.saveDraft = async function (book, extra) {
  if (!book) return;
  var data = await Store.serializeBook(book, extra);
  book._draftId = data.id;

  if (Store.enabled && global.indexedDB) {
    try {
      var db = await openDb();
      var req = db.transaction(STORE, 'readwrite').objectStore(STORE).put(data);
      await txDone(req);
      await Store.touchList(data);
      return 'idb';
    } catch (e) {
      Store.enabled = false;
      Store.lastError = e;
    }
  }
  // 降级 localStorage（不存图片二进制，避免超限）
  var lite = JSON.parse(JSON.stringify(data));
  Object.keys(lite.files || {}).forEach(function (p) {
    delete lite.files[p].bytes;
  });
  var ok = lsSet('boya-lite-' + data.id, JSON.stringify(lite));
  if (!ok) throw new Error('浏览器本地存储已满，草稿未能保存，请及时导出文件');
  await Store.touchList(data);
  return 'ls';
};

Store.touchList = async function (data) {
  var list = Store.draftList().filter(function (d) { return d.id !== data.id; });
  list.unshift({
    id: data.id,
    savedAt: data.savedAt,
    fileName: data.fileName,
    title: (data.meta && data.meta.title) || '',
    chapters: data.chapters.length
  });
  list = list.slice(0, MAX_DRAFTS);
  lsSet(LIST_KEY, JSON.stringify(list));
};

Store.draftList = function () {
  try { return JSON.parse(lsGet(LIST_KEY) || '[]'); } catch (e) { return []; }
};

Store.loadDraft = async function (id) {
  if (global.indexedDB) {
    try {
      var db = await openDb();
      var req = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
      var data = await txDone(req);
      if (data) return Store.deserializeBook(data);
    } catch (e) { /* fallthrough */ }
  }
  var lite = lsGet('boya-lite-' + id);
  if (lite) return Store.deserializeBook(JSON.parse(lite));
  return null;
};

Store.deleteDraft = async function (id) {
  if (global.indexedDB) {
    try {
      var db = await openDb();
      await txDone(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id));
    } catch (e) { /* ignore */ }
  }
  lsDel('boya-lite-' + id);
  var list = Store.draftList().filter(function (d) { return d.id !== id; });
  lsSet(LIST_KEY, JSON.stringify(list));
};

Store.hasDraft = function () {
  return Store.draftList().length > 0;
};

export { Core, Store };