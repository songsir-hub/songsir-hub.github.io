/* core.js — 通用工具（全局命名空间 Core，避免 file:// 下的模块限制） */
(function (global) {
  'use strict';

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

  Core.toast = function (message, kind, ms) {
    var host = document.getElementById('toasts');
    if (!host) return;
    var el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = message;
    host.appendChild(el);
    setTimeout(function () {
      el.style.transition = 'opacity .25s, transform .25s';
      el.style.opacity = '0';
      el.style.transform = 'translateY(4px)';
      setTimeout(function () { el.remove(); }, 260);
    }, ms || 2600);
  };

  global.Core = Core;
})(window);
