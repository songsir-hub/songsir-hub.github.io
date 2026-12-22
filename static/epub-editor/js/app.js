/* app.js — 应用状态、界面联动、打开与导出流程（支持中英双语） */
(function (global) {
  'use strict';

  var Core = global.Core;
  var X = global.Xhtml;
  var Parse = global.Parse;
  var Canvas = global.Canvas;
  var Build = global.Build;
  var I18n = global.I18n;

  var App = {};
  var State = { book: null, index: 0, dirty: false, busy: false };

  var el = {};

  /* ---------------- i18n 辅助 ---------------- */

  function t(key, params) {
    return I18n.t(key, params);
  }

  /** 刷新所有带 data-i18n 属性的 DOM 文本 */
  function applyI18n() {
    var lang = I18n.lang;
    Core.$$('[data-i18n]').forEach(function (node) {
      var key = node.getAttribute('data-i18n');
      var txt = I18n.t(key);
      if (node.tagName === 'OPTION') node.textContent = txt;
      else node.textContent = txt;
    });
    Core.$$('[data-i18n-title]').forEach(function (node) {
      var key = node.getAttribute('data-i18n-title');
      node.setAttribute('title', I18n.t(key));
    });
    Core.$$('[data-i18n-html]').forEach(function (node) {
      var key = node.getAttribute('data-i18n-html');
      node.innerHTML = I18n.t(key);
    });
    Core.$$('[data-i18n-opt]').forEach(function (node) {
      var key = node.getAttribute('data-i18n-opt');
      node.textContent = I18n.t(key);
    });
    Core.$$('[data-i18n-ph]').forEach(function (node) {
      var key = node.getAttribute('data-i18n-ph');
      node.setAttribute('placeholder', I18n.t(key));
    });
    document.title = I18n.t('page_title');
    var metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', I18n.t('page_desc'));
    var canvasFrame = document.getElementById('canvas');
    if (canvasFrame) canvasFrame.title = I18n.t('canvas_title');
    /* 语言切换按钮标签 */
    var langLabel = document.getElementById('langLabel');
    if (langLabel) langLabel.textContent = lang === 'zh' ? 'EN' : '中文';
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    /* 状态栏字数单位与导出按钮动态提示 */
    if (State.book && el.btnExport) {
      el.btnExport.title = State.book.kind === 'epub' ? t('export_epub') : t('export_html');
    }
    updateStatus();
  }

  /* ---------------- 通用 UI ---------------- */

  function setBusy(on, text) {
    State.busy = !!on;
    if (!el.busy) return;
    el.busy.hidden = !on;
    if (text) el.busyText.textContent = text;
    else el.busyText.textContent = t('busy');
  }

  function toast(msg, kind, ms) { Core.toast(msg, kind, ms); }

  function activeChapter() {
    return State.book ? State.book.chapters[State.index] : null;
  }

  function markDirty() {
    State.dirty = true;
    updateSaveState();
    scheduleChecks();
  }

  function updateSaveState() {
    if (!el.statusSave) return;
    el.statusSave.className = 'save-state';
    if (!State.book) { el.statusSave.textContent = t('ready'); return; }
    if (State.dirty) {
      el.statusSave.textContent = t('unsaved');
      el.statusSave.classList.add('is-dirty');
    } else {
      el.statusSave.textContent = t('synced');
      el.statusSave.classList.add('is-saved');
    }
  }

  function updateStatus() {
    var ch = activeChapter();
    var text = Canvas.doc ? Canvas.bodyText() : '';
    var count = Core.charCount(text);
    el.statusChapter.textContent = ch ? ch.title : t('no_doc_status');
    el.statusWords.innerHTML = count + ' ' + t('chars');
    el.chapterWords.textContent = count.toLocaleString(I18n.lang === 'zh' ? 'zh-CN' : 'en-US');
    el.chapterPath.textContent = ch ? ch.path : '—';
    updateSaveState();
  }

  /* ---------------- 目录 ---------------- */

  function renderOutline() {
    var book = State.book;
    el.outline.innerHTML = '';
    el.outlineEmpty.style.display = book && book.chapters.length ? 'none' : 'block';
    el.outlineEmpty.textContent = book ? t('no_ch_in_book') : t('no_doc');
    if (!book) {
      el.outlineMeta.textContent = '—';
      return;
    }
    book.chapters.forEach(function (ch, i) {
      var li = document.createElement('li');
      li.className = 'outline-item' + (i === State.index ? ' is-active' : '');
      li.dataset.index = String(i);

      var num = document.createElement('span');
      num.className = 'oi-num';
      num.textContent = String(i + 1);

      var input = document.createElement('input');
      input.className = 'oi-title';
      input.type = 'text';
      input.value = ch.title || '';
      input.title = t('dbl_rename');
      input.setAttribute('aria-label', t('chapter_title'));

      var tools = document.createElement('span');
      tools.className = 'oi-tools';
      tools.innerHTML =
        '<button class="mini" data-act="up" title="↑"><svg class="ico"><use href="#i-up"/></svg></button>' +
        '<button class="mini" data-act="down" title="↓"><svg class="ico"><use href="#i-down"/></svg></button>' +
        '<button class="mini" data-act="del" title="✕"><svg class="ico"><use href="#i-trash"/></svg></button>';

      li.appendChild(num);
      li.appendChild(input);
      li.appendChild(tools);
      el.outline.appendChild(li);
    });
    el.outlineMeta.textContent = book.chapters.length + ' ' + t('chapters_count') + ' · ' + (book.kind === 'epub' ? 'EPUB 3.3' : 'HTML');
  }

  function highlightOutline() {
    Array.prototype.slice.call(el.outline.children).forEach(function (li) {
      var i = Number(li.dataset.index);
      li.classList.toggle('is-active', i === State.index);
    });
    var active = el.outline.querySelector('.outline-item.is-active');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }

  function bindOutline() {
    el.outline.addEventListener('click', function (e) {
      var li = e.target.closest('.outline-item');
      if (!li) return;
      var i = Number(li.dataset.index);
      var btn = e.target.closest('[data-act]');
      if (btn) {
        e.preventDefault();
        var act = btn.dataset.act;
        if (act === 'up') moveChapter(i, -1);
        else if (act === 'down') moveChapter(i, 1);
        else if (act === 'del') deleteChapter(i);
        return;
      }
      selectChapter(i);
    });

    el.outline.addEventListener('input', function (e) {
      var li = e.target.closest('.outline-item');
      if (!li || !e.target.classList.contains('oi-title')) return;
      var i = Number(li.dataset.index);
      var ch = State.book.chapters[i];
      ch.title = e.target.value;
      if (State.book.kind === 'html' && i === 0) {
        State.book.meta.title = e.target.value;
        if (el.metaTitleInput) el.metaTitleInput.value = e.target.value;
      }
      if (i === State.index) {
        el.chapterTitleInput.value = e.target.value;
        el.statusChapter.textContent = e.target.value || t('unnamed_ch');
      }
      markDirty();
    });

    el.outline.addEventListener('keydown', function (e) {
      if (e.target.classList.contains('oi-title') && e.key === 'Enter') {
        e.preventDefault();
        e.target.blur();
      }
    });
  }

  async function selectChapter(i) {
    var book = State.book;
    if (!book || i < 0 || i >= book.chapters.length) return;
    if (i === State.index && Canvas.doc && Canvas.chapter === book.chapters[i]) return;
    if (Canvas.doc) Canvas.flush();
    State.index = i;
    try {
      await Canvas.show(book, book.chapters[i]);
    } catch (e) {
      console.error(e);
      toast(t('open_fail', { m: e.message }), 'bad', 5000);
      return;
    }
    highlightOutline();
    refreshInspector();
    updateStatus();
    syncToolbarState();
  }

  function moveChapter(i, delta) {
    var book = State.book;
    var j = i + delta;
    if (!book || j < 0 || j >= book.chapters.length) return;
    var tmp = book.chapters[i];
    book.chapters[i] = book.chapters[j];
    book.chapters[j] = tmp;
    if (State.index === i) State.index = j;
    else if (State.index === j) State.index = i;
    renderOutline();
    refreshInspector();
    markDirty();
  }

  function deleteChapter(i) {
    var book = State.book;
    if (!book) return;
    if (book.chapters.length <= 1) {
      toast(t('at_least_one'), 'warn');
      return;
    }
    var ch = book.chapters[i];
    if (!confirm(t('del_chapter', { t: ch.title || ch.path }))) return;
    book.chapters.splice(i, 1);
    if (State.index >= book.chapters.length) State.index = book.chapters.length - 1;
    renderOutline();
    selectChapter(State.index, true);
    markDirty();
  }

  function pathTaken(book, p) {
    var key = p.toLowerCase();
    if (book.chapters.some(function (c) { return c.path.toLowerCase() === key; })) return true;
    var hit = false;
    book.files.forEach(function (f, name) { if (name.toLowerCase() === key) hit = true; });
    return hit;
  }

  function addChapter() {
    var book = State.book;
    if (!book) return;
    var dir = book.kind === 'epub' ? Core.dirname(book.chapters[book.chapters.length - 1].path) : '';
    var path = Core.uniquePath(function (p) { return pathTaken(book, p); }, dir, 'chapter', 'xhtml');
    var ch = Parse.blankChapter(path, t('new_ch_title', { n: book.chapters.length + 1 }));
    var prev = book.chapters[book.chapters.length - 1];
    ch.styles = (prev && Core.dirname(prev.path) === Core.dirname(path)) ? prev.styles.slice() : [];
    book.chapters.push(ch);
    renderOutline();
    selectChapter(book.chapters.length - 1);
    markDirty();
    toast(t('new_chapter'), 'ok');
  }

  /* ---------------- 检查器 ---------------- */

  function refreshInspector() {
    var book = State.book;
    var ch = activeChapter();
    var on = !!book;
    [el.metaTitleInput, el.metaAuthorInput, el.metaLangInput].forEach(function (input) {
      if (input) input.disabled = !on;
    });
    if (el.metaIdInput) el.metaIdInput.disabled = !on;
    if (el.chapterTitleInput) el.chapterTitleInput.disabled = !ch;
    if (el.fieldIdentifier) el.fieldIdentifier.hidden = false;

    if (!book) {
      if (el.metaTitleInput) el.metaTitleInput.value = '';
      if (el.chapterTitleInput) el.chapterTitleInput.value = '';
      updateStatus();
      return;
    }
    el.metaTitleInput.value = book.meta.title || '';
    el.metaAuthorInput.value = book.meta.author || '';
    el.metaLangInput.value = book.meta.language || 'zh-CN';
    el.metaIdInput.value = book.meta.identifier || '';
    el.fieldIdentifier.hidden = book.kind !== 'epub';
    el.chapterTitleInput.value = ch ? ch.title : '';
    el.metaTitle.textContent = book.kind === 'epub' ? t('book_info') : t('doc_info');
    updateStatus();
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
      el.assetGrid.innerHTML = '<p class="empty-hint">' + t('no_images') + '</p>';
      el.assetCount.textContent = '0';
      return;
    }
    var images = [];
    book.files.forEach(function (f, path) {
      if (Core.isImage(f.mediaType)) images.push({ path: path, file: f });
    });
    el.assetCount.textContent = String(images.length);
    if (!images.length) {
      el.assetGrid.innerHTML = '<p class="empty-hint">' + t('no_images') + '</p>';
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
      if (!State.book) { toast(t('open_first'), 'warn'); return; }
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
    var url = el.linkUrl.value.trim();
    var text = el.linkText.value.trim();
    if (!url) { closeLinkDialog(); return; }
    if (/^\s*javascript:/i.test(url)) { toast(t('js_link_err'), 'warn'); return; }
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
        toast(t('img_fail', { m: e.message }), 'bad');
      }
    }
  };

  async function insertImageFile(file) {
    var book = State.book;
    var bytes = new Uint8Array(await file.arrayBuffer());
    var mediaType = file.type || Core.mediaTypeFor(file.name);
    if (!Core.isImage(mediaType)) throw new Error(t('img_unsupported'));
    var ext = Core.extname(file.name) || 'png';
    var base = Core.stripExt(file.name).replace(/[^\w\u4e00-\u9fa5-]+/g, '') || 'image';
    var dir = book.kind === 'epub' ? Core.joinPath(book.opfDir || '', 'images') : 'images';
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
    toast(t('img_ok', { n: Core.basename(path) }), 'ok');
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
        toast(t('img_fail2', { m: err.message }), 'bad');
      });
    });
  }

  /* ---------------- 打开 / 关闭 ---------------- */

  async function openFile(file) {
    if (!file) return;
    if (State.busy) return;
    setBusy(true, t('parsing', { f: file.name }));
    await new Promise(function (r) { setTimeout(r, 30); });
    try {
      var bytes = new Uint8Array(await file.arrayBuffer());
      if (!bytes.length) throw new Error(t('open_file_err'));
      var book = await Parse.file(bytes, file.name);
      await mount(book);
      toast(t('open_ok', { f: file.name, n: book.chapters.length }), 'ok', 3000);
    } catch (e) {
      console.error(e);
      toast(t('open_fail', { m: e.message }), 'bad', 6000);
    } finally {
      setBusy(false);
    }
  }

  async function mount(book) {
    if (State.book && State.book !== book) Canvas.clear();
    State.book = book;
    State.index = 0;
    State.dirty = false;

    if (!book.meta.language) book.meta.language = 'zh-CN';

    el.welcome.hidden = true;
    el.docChip.hidden = false;
    el.chipKind.textContent = book.kind === 'epub' ? 'EPUB' : 'HTML';
    el.chipName.textContent = book.fileName;
    el.btnExport.disabled = false;
    el.btnAddChapter.disabled = false;
    el.btnExport.title = book.kind === 'epub' ? t('export_epub') : t('export_html');

    renderOutline();
    refreshInspector();
    await selectChapter(0);
    renderChecks();
    await renderAssets();
    updateStatus();
    book.notes.forEach(function (n) { toast(n, 'warn', 6000); });
  }

  function closeDoc() {
    if (!State.book) return;
    if (State.dirty && !confirm(t('close_confirm'))) return;
    Canvas.clear();
    State.book = null;
    State.index = 0;
    State.dirty = false;
    el.docChip.hidden = true;
    el.btnExport.disabled = true;
    el.btnAddChapter.disabled = true;
    el.welcome.hidden = false;
    el.chapterTitleInput.value = '';
    el.metaTitleInput.value = '';
    el.metaAuthorInput.value = '';
    el.metaLangInput.value = '';
    el.metaIdInput.value = '';
    el.chapterPath.textContent = '—';
    el.chapterWords.textContent = '0';
    el.checkList.innerHTML = '<li class="muted">' + t('auto_check') + '</li>';
    el.assetGrid.innerHTML = '<p class="empty-hint">' + t('no_images') + '</p>';
    el.assetCount.textContent = '0';
    renderOutline();
    updateStatus();
  }

  /* ---------------- 导出 ---------------- */

  App.exportDoc = async function () {
    if (!State.book) { toast(t('open_first'), 'warn'); return; }
    if (State.busy) return;
    if (Canvas.doc) Canvas.flush();
    setBusy(true, State.book.kind === 'epub' ? t('exporting_epub') : t('exporting_html'));
    await new Promise(function (r) { setTimeout(r, 30); });
    try {
      if (State.book.kind === 'epub') {
        var fixes = Build.repair(State.book);
        renderChecks();
        var res = await Build.epub(State.book);
        Core.download(res.blob, res.filename);
        State.dirty = false;
        updateSaveState();
        var extra = [];
        if (fixes.links) extra.push(t('fix_links', { n: fixes.links }));
        if (fixes.fragments) extra.push(t('fix_frags', { n: fixes.fragments }));
        if (fixes.images) extra.push(t('fix_imgs', { n: fixes.images }));
        if (res.skipped.length) extra.push(t('skip_files', { n: res.skipped.length }));
        toast(t('export_ok', { f: res.filename, n: res.chapters, r: res.resources, s: Core.formatBytes(res.blob.size) }), 'ok', 5000);
        extra.forEach(function (msg) { toast(msg, 'warn', 5000); });
      } else {
        var out = Build.html(State.book);
        Core.download(new Blob([out.text], { type: 'text/html;charset=utf-8' }), out.filename);
        State.dirty = false;
        updateSaveState();
        toast(t('export_ok_html', { f: out.filename, s: Core.formatBytes(out.text.length) }), 'ok', 4000);
      }
      renderChecks();
    } catch (e) {
      console.error(e);
      toast(t('export_fail', { m: e.message }), 'bad', 6000);
    } finally {
      setBusy(false);
    }
  };

  /* ---------------- 拖放与快捷键 ---------------- */

  function bindGlobal() {
    var dragDepth = 0;
    window.addEventListener('dragenter', function (e) {
      if (!e.dataTransfer || !Array.prototype.some.call(e.dataTransfer.types || [], function (tt) { return tt === 'Files'; })) return;
      dragDepth++;
      el.dropMask.classList.add('is-on');
    });
    window.addEventListener('dragleave', function () {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) el.dropMask.classList.remove('is-on');
    });
    window.addEventListener('dragover', function (e) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      e.preventDefault();
    });
    window.addEventListener('drop', function (e) {
      var target = e.target;
      if (target && target.closest && target.closest('#canvas')) return;
      dragDepth = 0;
      el.dropMask.classList.remove('is-on');
      if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
      e.preventDefault();
      var file = e.dataTransfer.files[0];
      if (/^image\//.test(file.type)) { App.insertImageFiles([file]); return; }
      openFile(file);
    });

    document.addEventListener('keydown', function (e) {
      var meta = e.ctrlKey || e.metaKey;
      if (meta && (e.key === 's' || e.key === 'S')) { e.preventDefault(); App.exportDoc(); }
      else if (meta && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); el.fileInput.value = ''; el.fileInput.click(); }
      else if (e.key === 'Escape' && !el.modalMask.hidden) closeLinkDialog();
      else if (e.key === 'Enter' && !el.modalMask.hidden) { e.preventDefault(); applyLink(); }
    });

    window.addEventListener('beforeunload', function (e) {
      if (State.dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  function bindMeta() {
    el.metaTitleInput.addEventListener('input', function () {
      if (!State.book) return;
      State.book.meta.title = el.metaTitleInput.value;
      if (State.book.kind === 'html' && State.book.chapters[0]) {
        State.book.chapters[0].title = el.metaTitleInput.value;
        var activeInput = el.outline.querySelector('.outline-item.is-active .oi-title');
        if (activeInput) activeInput.value = el.metaTitleInput.value;
        el.chapterTitleInput.value = el.metaTitleInput.value;
      }
      markDirty();
    });
    el.metaAuthorInput.addEventListener('input', function () {
      if (!State.book) return;
      State.book.meta.author = el.metaAuthorInput.value;
      markDirty();
    });
    el.metaLangInput.addEventListener('input', function () {
      if (!State.book) return;
      State.book.meta.language = el.metaLangInput.value;
      markDirty();
    });
    el.metaIdInput.addEventListener('input', function () {
      if (!State.book) return;
      State.book.meta.identifier = el.metaIdInput.value;
      markDirty();
    });
    el.chapterTitleInput.addEventListener('input', function () {
      var ch = activeChapter();
      if (!ch) return;
      ch.title = el.chapterTitleInput.value;
      var activeInput = el.outline.querySelector('.outline-item.is-active .oi-title');
      if (activeInput) activeInput.value = ch.title;
      if (State.book.kind === 'html') {
        State.book.meta.title = ch.title;
        el.metaTitleInput.value = ch.title;
      }
      el.statusChapter.textContent = ch.title || t('unnamed_ch');
      markDirty();
    });
  }

  /* ---------------- 初始化 ---------------- */

  function loadSample(kind) {
    var data = global.SAMPLES && global.SAMPLES[kind];
    if (!data) { toast(t('sample_unavail'), 'warn'); return; }
    var bytes = Core.fromB64(data.base64);
    var file = new File([bytes], data.name, { type: kind === 'epub' ? 'application/epub+zip' : 'text/html' });
    openFile(file);
  }

  function init() {
    el = {
      welcome: Core.$('#welcome'),
      docChip: Core.$('#docChip'),
      chipKind: Core.$('#chipKind'),
      chipName: Core.$('#chipName'),
      btnOpen: Core.$('#btnOpen'),
      btnExport: Core.$('#btnExport'),
      btnClose: Core.$('#btnClose'),
      btnAddChapter: Core.$('#btnAddChapter'),
      btnWelcomeOpen: Core.$('#btnWelcomeOpen'),
      btnSampleEpub: Core.$('#btnSampleEpub'),
      btnSampleHtml: Core.$('#btnSampleHtml'),
      btnRecheck: Core.$('#btnRecheck'),
      btnLangToggle: Core.$('#btnLangToggle'),
      fileInput: Core.$('#fileInput'),
      imageInput: Core.$('#imageInput'),
      outline: Core.$('#outline'),
      outlineEmpty: Core.$('#outlineEmpty'),
      outlineMeta: Core.$('#outlineMeta'),
      toolbar: Core.$('#toolbar'),
      blockSelect: Core.$('#blockSelect'),
      canvas: Core.$('#canvas'),
      canvasScroll: Core.$('#canvasScroll'),
      statusChapter: Core.$('#statusChapter'),
      statusWords: Core.$('#statusWords'),
      statusSave: Core.$('#statusSave'),
      zoomSelect: Core.$('#zoomSelect'),
      metaTitle: Core.$('#metaTitle'),
      metaTitleInput: Core.$('#metaTitleInput'),
      metaAuthorInput: Core.$('#metaAuthorInput'),
      metaLangInput: Core.$('#metaLangInput'),
      metaIdInput: Core.$('#metaIdInput'),
      fieldIdentifier: Core.$('#fieldIdentifier'),
      chapterTitleInput: Core.$('#chapterTitleInput'),
      chapterPath: Core.$('#chapterPath'),
      chapterWords: Core.$('#chapterWords'),
      checkList: Core.$('#checkList'),
      assetGrid: Core.$('#assetGrid'),
      assetCount: Core.$('#assetCount'),
      dropMask: Core.$('#dropMask'),
      busy: Core.$('#busy'),
      busyText: Core.$('#busyText'),
      modalMask: Core.$('#modalMask'),
      linkUrl: Core.$('#linkUrl'),
      linkText: Core.$('#linkText'),
      linkOk: Core.$('#linkOk'),
      linkCancel: Core.$('#linkCancel')
    };

    Canvas.init(el.canvas);
    Canvas.onChange = function () {
      updateStatus();
      markDirty();
    };
    Canvas.onSelection = syncToolbarState;

    bindToolbar();
    bindOutline();
    bindMeta();
    bindImages();
    bindGlobal();

    /* 语言切换 */
    I18n.onLangChange(function () {
      applyI18n();
      refreshInspector();
      renderOutline();
      renderChecks();
      Canvas.applyLang();
      if (el.busyText && el.busyText.textContent) el.busyText.textContent = t('busy');
    });
    if (el.btnLangToggle) {
      el.btnLangToggle.addEventListener('click', I18n.toggle);
    }

    el.btnOpen.addEventListener('click', function () { el.fileInput.value = ''; el.fileInput.click(); });
    el.btnWelcomeOpen.addEventListener('click', function () { el.fileInput.value = ''; el.fileInput.click(); });
    el.fileInput.addEventListener('change', function () {
      var f = el.fileInput.files && el.fileInput.files[0];
      if (f) openFile(f);
    });
    el.btnExport.addEventListener('click', function () { App.exportDoc(); });
    el.btnClose.addEventListener('click', closeDoc);
    el.btnAddChapter.addEventListener('click', addChapter);
    el.btnRecheck.addEventListener('click', function () {
      if (!State.book) return;
      if (Canvas.doc) Canvas.flush();
      renderChecks();
      toast(t('check_updated'), 'ok', 1500);
    });
    el.btnSampleEpub.addEventListener('click', function () { loadSample('epub'); });
    el.btnSampleHtml.addEventListener('click', function () { loadSample('html'); });
    el.linkOk.addEventListener('click', applyLink);
    el.linkCancel.addEventListener('click', closeLinkDialog);
    el.modalMask.addEventListener('click', function (e) {
      if (e.target === el.modalMask) closeLinkDialog();
    });

    Canvas.applyZoom(1);
    applyI18n();
    updateStatus();
    renderOutline();
  }

  App.init = init;
  App.openFile = openFile;
  App.state = State;
  global.App = App;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
