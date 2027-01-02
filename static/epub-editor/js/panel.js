/* panel.js — 属性面板、封面、排版预设、工具栏 */
import { Core } from './book.js';
import { Xhtml } from './importer.js';
import { Parse } from './importer.js';
import { Canvas } from './retouch.js';
import { Build } from './export.js';


  function refreshInspector() {
    var book = State.book;
    var ch = activeChapter();
    var on = !!book;
    [el.metaTitleInput, el.metaAuthorInput, el.metaLangInput,
      el.metaPublisherInput, el.metaYearInput, el.metaIsbnInput,
      el.metaBioInput, el.metaCopyrightInput].forEach(function (input) {
      if (input) input.disabled = !on;
    });
    if (el.metaIdInput) el.metaIdInput.disabled = !on;
    if (el.chapterTitleInput) el.chapterTitleInput.disabled = !ch;
    if (el.fieldIdentifier) el.fieldIdentifier.hidden = false;

    if (!book) {
      if (el.metaTitleInput) el.metaTitleInput.value = '';
      if (el.chapterTitleInput) el.chapterTitleInput.value = '';
      [el.metaPublisherInput, el.metaYearInput, el.metaIsbnInput, el.metaBioInput, el.metaCopyrightInput].forEach(function (i) { if (i) i.value = ''; });
      updateStatus();
      return;
    }
    el.metaTitleInput.value = book.meta.title || '';
    el.metaAuthorInput.value = book.meta.author || '';
    // 兼容旧数据：language 可能是单字符串或数组
    var langs = Array.isArray(book.meta.languages) ? book.meta.languages
              : (book.meta.language ? [book.meta.language] : []);
    if (!langs.length) langs = ['zh-CN'];
    book.meta.languages = langs;
    book.meta.language = langs[0] || 'zh-CN';
    renderLangTags();
    el.metaIdInput.value = book.meta.identifier || '';
    el.fieldIdentifier.hidden = book.kind !== 'epub';
    el.chapterTitleInput.value = ch ? ch.title : '';
    el.metaTitle.textContent = book.kind === 'epub' ? '书籍信息' : '文档信息';
    el.metaPublisherInput.value = book.meta.publisher || '';
    el.metaYearInput.value = book.meta.year || '';
    el.metaIsbnInput.value = book.meta.isbn || '';
    el.metaBioInput.value = book.meta.bio || '';
    el.metaCopyrightInput.value = book.meta.copyright || '';
    refreshCoverUI();
    refreshPresetUI();
    updateStatus();
  }

  /* ---------------- 封面 ---------------- */

  function refreshCoverUI() {
    var book = State.book;
    if (!el.coverPreview) return;
    el.coverPreview.innerHTML = '';
    el.btnSetCover.disabled = !book;
    el.btnClearCover.hidden = true;
    if (!book) return;

    if (book.coverPath && book.files.has(book.coverPath)) {
      var f = book.files.get(book.coverPath);
      f.bytes().then(function (bytes) {
        var img = document.createElement('img');
        img.src = Core.dataUrl(bytes, f.mediaType);
        img.alt = '封面预览';
        el.coverPreview.innerHTML = '';
        el.coverPreview.appendChild(img);
      }).catch(function () { /* ignore */ });
      el.btnClearCover.hidden = false;
    } else {
      var span = document.createElement('span');
      span.textContent = '未设置封面';
      el.coverPreview.appendChild(span);
    }
  }

  /** 图片资源统一放进书里已有的图片目录，避免 images / Images 两套目录并存 */
  function imageDirFor(book) {
    var dir = null;
    book.files.forEach(function (f, path) {
      if (dir) return;
      if (Core.isImage(f.mediaType)) {
        var d = Core.dirname(path);
        if (d) dir = d;
      }
    });
    if (dir) return dir;
    return book.kind === 'epub' ? Core.joinPath(book.opfDir || 'OEBPS', 'images') : 'images';
  }

  /** 整本书只保留一个 cover-image：把其它资源上的标记摘掉 */
  function stripOtherCovers(book, keepPath) {
    var keep = String(keepPath || '').toLowerCase();
    book.files.forEach(function (f, p) {
      if (p.toLowerCase() === keep) return;
      if (!f.properties) return;
      f.properties = String(f.properties).split(/\s+/).filter(function (x) {
        return x && x !== 'cover-image';
      }).join(' ');
    });
  }

  async function setCoverFromFile(file) {
    var book = State.book;
    if (!book || !file) return;
    var bytes = new Uint8Array(await file.arrayBuffer());
    var mediaType = file.type || Core.mediaTypeFor(file.name);
    if (!Core.isImage(mediaType)) { toast('封面必须是图片文件', 'warn'); return; }
    var ext = Core.extname(file.name) || 'png';
    var dir = imageDirFor(book);
    var path = Core.uniquePath(function (p) { return pathTaken(book, p); }, dir, 'cover', ext);
    // 之前上传的封面（用户添加、未被正文引用）直接清掉，避免包里留下用不到的旧封面
    var prev = book.coverPath ? book.files.get(book.coverPath) : null;
    if (prev && prev._userAdded) book.files.delete(book.coverPath);
    stripOtherCovers(book, path);
    book.files.set(path, {
      mediaType: mediaType,
      properties: 'cover-image',
      id: '',
      _userAdded: true,
      _cache: Promise.resolve(bytes),
      bytes: function () { return this._cache; }
    });
    book.coverPath = path;
    refreshCoverUI();
    renderAssets();
    markDirty();
    toast('已设置封面 ' + Core.basename(path), 'ok');
  }

  function clearCover() {
    var book = State.book;
    if (!book || !book.coverPath) return;
    var p = book.coverPath;
    var f = book.files.get(p);
    // 用户上传的封面直接删掉；原书自带的封面图（可能被正文引用）只摘掉 cover-image 标记，不删文件
    if (f && f._userAdded) book.files.delete(p);
    else if (f) {
      f.properties = String(f.properties || '').split(/\s+/).filter(function (x) {
        return x && x !== 'cover-image';
      }).join(' ');
    }
    book.coverPath = null;
    refreshCoverUI();
    renderAssets();
    markDirty();
    toast('已移除封面（不导出空封面）', 'ok');
  }

  /* ---------------- 排版预设 ---------------- */

  function refreshPresetUI() {
    var book = State.book;
    if (!el.presetSelect) return;
    el.presetSelect.disabled = !book;
    if (!book) { el.presetSelect.value = ''; return; }
    el.presetSelect.value = book.preset || '';
  }

  function applyPresetToCanvas() {
    var book = State.book;
    var doc = Canvas.doc;
    if (!book || !doc) return;
    // 清掉旧的预设 style
    Array.prototype.slice.call(doc.head.querySelectorAll('style[data-preset]')).forEach(function (s) { s.remove(); });
    var css = Build.presetCss(book.preset);
    if (!css) return;
    var s = doc.createElement('style');
    s.setAttribute('data-preset', '1');
    s.textContent = css;
    doc.head.appendChild(s);
  }

  function onPresetChange() {
    var book = State.book;
    if (!book) return;
    book.preset = el.presetSelect.value || '';
    applyPresetToCanvas();
    markDirty();
  }

  var scheduleChecks = Core.debounce(function () {
    if (!State.book) return;
    if (Canvas.doc) Canvas.flush();
    renderChecks();
    updateStatus();
  }, 500);

  function renderChecks() {
    var book = State.book;
    if (!book) return;
    var list = Build.checks(book);
    el.checkList.innerHTML = '';
    list.forEach(function (item) {
      var li = document.createElement('li');
      li.className = item.level;
      var icon = item.level === 'ok' ? 'i-check' : 'i-warn';
      li.innerHTML = '<svg class="ico"><use href="#' + icon + '"/></svg><span></span>';
      li.querySelector('span').textContent = item.text;
      el.checkList.appendChild(li);
    });
  }

  async function renderAssets() {
    var book = State.book;
    el.assetGrid.innerHTML = '';
    if (!book) {
      el.assetGrid.innerHTML = '<p class="empty-hint">暂无图片</p>';
      el.assetCount.textContent = '0';
      return;
    }
    var images = [];
    book.files.forEach(function (f, path) {
      if (Core.isImage(f.mediaType)) images.push({ path: path, file: f });
    });
    el.assetCount.textContent = String(images.length);
    if (!images.length) {
      el.assetGrid.innerHTML = '<p class="empty-hint">暂无图片</p>';
      return;
    }
    images.slice(0, 60).forEach(function (item) {
      var cell = document.createElement('div');
      cell.className = 'asset-cell';
      cell.title = item.path;
      cell.dataset.path = item.path;
      var name = document.createElement('span');
      name.className = 'asset-name';
      name.textContent = Core.basename(item.path);
      cell.appendChild(name);
      el.assetGrid.appendChild(cell);

      item.file.bytes().then(function (bytes) {
        var img = document.createElement('img');
        img.src = Core.dataUrl(bytes, item.file.mediaType);
        img.alt = Core.basename(item.path);
        cell.insertBefore(img, cell.firstChild);
      }).catch(function () { /* 忽略损坏资源 */ });
    });
  }

  /* ---------------- 工具栏 ---------------- */

  function syncToolbarState() {
    if (!Canvas.doc) return;
    var focused = false;
    try { focused = Canvas.doc.hasFocus(); } catch (e) { focused = false; }
    if (!focused) {
      Core.$$('.tb[data-state]', el.toolbar).forEach(function (btn) { btn.classList.remove('is-on'); });
      el.blockSelect.value = 'p';
      return;
    }
    Core.$$('.tb[data-state]', el.toolbar).forEach(function (btn) {
      if (Canvas.stateOf(btn.dataset.state)) btn.classList.add('is-on');
      else btn.classList.remove('is-on');
    });
    var tag = Canvas.blockTag();
    var has = Array.prototype.some.call(el.blockSelect.options, function (o) { return o.value === tag; });
    el.blockSelect.value = has ? tag : 'p';
  }

  function bindToolbar() {
    el.toolbar.addEventListener('mousedown', function (e) {
      if (e.target.closest('.tb')) e.preventDefault();
    });
    el.toolbar.addEventListener('click', function (e) {
      var btn = e.target.closest('.tb');
      if (!btn) return;
      if (!State.book) { toast('请先打开一个文件', 'warn'); return; }
      var cmd = btn.dataset.cmd;
      if (cmd === 'link') { App.openLinkDialog(); return; }
      if (cmd === 'image') { el.imageInput.value = ''; el.imageInput.click(); return; }
      Canvas.exec(cmd);
      syncToolbarState();
    });

    el.blockSelect.addEventListener('change', function () {
      if (!State.book) return;
      Canvas.exec('formatBlock', '<' + el.blockSelect.value + '>');
      syncToolbarState();
    });

    el.zoomSelect.addEventListener('change', function () {
      Canvas.applyZoom(parseFloat(el.zoomSelect.value) || 1);
    });
  }

  /* ---------------- 链接弹窗 ---------------- */

  var linkTarget = null;

  App.openLinkDialog = function () {
    if (!State.book) return;
    Canvas.saveSelection();
    linkTarget = Canvas.currentAnchor();
    el.linkUrl.value = linkTarget ? (linkTarget.getAttribute('href') || '') : '';
    el.linkText.value = '';
    el.modalMask.hidden = false;
    setTimeout(function () { el.linkUrl.focus(); el.linkUrl.select(); }, 30);
  };

  function closeLinkDialog() {
    el.modalMask.hidden = true;
    linkTarget = null;
    Canvas.focus();
  }

  function applyLink() {
    var raw = el.linkUrl.value.trim();
    var text = el.linkText.value.trim();
    if (!raw) { closeLinkDialog(); return; }
    // 协议白名单：只接受安全协议与相对地址，javascript: / vbscript: / data: 等一律拒绝
    var url = Core.safeUrl(raw);
    if (!url) { toast('不支持该链接协议：只能用 http/https/mailto 等安全协议或相对地址', 'warn'); return; }
    Canvas.focus();
    if (linkTarget && linkTarget.isConnected) {
      linkTarget.setAttribute('href', url);
      if (text) linkTarget.textContent = text;
    } else {
      var sel = Canvas.doc.getSelection();
      if (sel && sel.rangeCount && !sel.isCollapsed) {
        Canvas.doc.execCommand('createLink', false, url);
        if (text) {
          var a = Canvas.currentAnchor();
          if (a) a.textContent = text;
        }
      } else {
        Canvas.insertHtml('<a href="' + Core.escapeAttr(url) + '">' + Core.escapeHtml(text || url) + '</a>');
      }
    }
    el.modalMask.hidden = true;
    linkTarget = null;
    Canvas.onChange && Canvas.onChange();
    syncToolbarState();
  }

  /* ---------------- 图片 ---------------- */

  App.insertImageFiles = async function (files) {
    if (!State.book) return;
    for (var i = 0; i < files.length; i++) {
      try {
        await insertImageFile(files[i]);
      } catch (e) {
        toast('插入图片失败：' + e.message, 'bad');
      }
    }
  };

  async function insertImageFile(file) {
    var book = State.book;
    var bytes = new Uint8Array(await file.arrayBuffer());
    var mediaType = file.type || Core.mediaTypeFor(file.name);
    if (!Core.isImage(mediaType)) throw new Error('不支持的图片类型');
    var ext = Core.extname(file.name) || 'png';
    var base = Core.stripExt(file.name).replace(/[^\w\u4e00-\u9fa5-]+/g, '') || 'image';
    var dir = imageDirFor(book);
    var path = Core.uniquePath(function (p) { return pathTaken(book, p); }, dir, base, ext);
    book.files.set(path, {
      mediaType: mediaType,
      properties: '',
      id: '',
      _cache: Promise.resolve(bytes),
      bytes: function () { return this._cache; }
    });
    await Canvas.insertImage(book, path);
    renderAssets();
    markDirty();
    toast('已插入图片 ' + Core.basename(path), 'ok');
  }

  function bindImages() {
    el.imageInput.addEventListener('change', function () {
      var files = el.imageInput.files;
      if (!files || !files.length) return;
      var list = Array.prototype.slice.call(files);
      el.imageInput.value = '';
      App.insertImageFiles(list);
    });
    el.assetGrid.addEventListener('click', function (e) {
      var cell = e.target.closest('.asset-cell');
      if (!cell) return;
      Canvas.insertImage(State.book, cell.dataset.path).then(function () {
        markDirty();
      }).catch(function (err) {
        toast('插入失败：' + err.message, 'bad');
      });
    });
  }
