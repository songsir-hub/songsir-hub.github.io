/* app.js — 应用入口：状态、界面联动、打开与导出流程 */
import { Core, Store } from './book.js';
import { Xhtml as X, Parse, ImportText, ImportDocx } from './importer.js';
import { Canvas } from './retouch.js';
import { Build, DocxExport } from './export.js';
import { FindRepl as FR } from './replace.js';
import { SAMPLES } from './version.js';

var App = {};
var State = { book: null, index: 0, dirty: false, busy: false, savedOnce: false, saveFailed: false };

var el = {};

/* ---------------- 通用 UI ---------------- */

function setBusy(on, text) {
  State.busy = !!on;
  if (!el.busy) return;
  el.busy.hidden = !on;
  if (text) el.busyText.textContent = text;
}

function toast(msg, kind, ms, action) { Core.toast(msg, kind, ms, action); }

function activeChapter() {
  return State.book ? State.book.chapters[State.index] : null;
}

function markDirty() {
  State.dirty = true;
  updateSaveState();
  scheduleChecks();
  scheduleAutosave();
}

function renderLangTags() {
  if (!el.langTags) return;
  el.langTags.innerHTML = '';
  var langs = State.book && State.book.meta.languages ? State.book.meta.languages : [];
  langs.forEach(function (lang, idx) {
    var tag = document.createElement('span');
    tag.className = 'lang-tag';
    tag.textContent = lang;
    var btn = document.createElement('button');
    btn.textContent = '×';
    btn.title = '移除';
    btn.addEventListener('click', function () {
      if (!State.book) return;
      State.book.meta.languages.splice(idx, 1);
      if (!State.book.meta.languages.length) State.book.meta.languages = ['zh-CN'];
      State.book.meta.language = State.book.meta.languages[0];
      renderLangTags();
      markDirty();
    });
    tag.appendChild(btn);
    el.langTags.appendChild(tag);
  });
}

/* 自动语言检测：按段落判断（支持中日双语这类混合文档） */
function detectLanguages(book) {
  var units = [];
  var total = 0;
  var chapters = book.chapters || [];
  for (var i = 0; i < chapters.length && total < 3000; i++) {
    var ch = chapters[i];
    if (!ch.doc || !ch.doc.body) continue;
    var blocks = ch.doc.body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote');
    if (blocks.length) {
      for (var j = 0; j < blocks.length && total < 3000; j++) {
        var t = (blocks[j].textContent || '').trim();
        if (t) { units.push(t); total += t.length; }
      }
    } else {
      var t2 = (ch.doc.body.textContent || '').trim();
      if (t2) { units.push(t2); total += t2.length; }
    }
  }

  var ja = false, ko = false, zh = false, ru = false;
  var latin = 0, letters = 0;
  units.forEach(function (u) {
    if (/[\u3040-\u30ff]/.test(u)) { ja = true; return; }   // 假名 → 日语
    if (/[\uac00-\ud7af]/.test(u)) { ko = true; return; }   // 谚文 → 韩语
    if (/[\u4e00-\u9fff]/.test(u)) { zh = true; return; }   // 只有汉字、没有假名 → 中文
    if (/[\u0400-\u04ff]/.test(u)) { ru = true; return; }
    latin += (u.match(/[a-zA-Z]/g) || []).length;
    letters += u.replace(/\s+/g, '').length;
  });
  // 拉丁字母占比 > 30% 才认为是拉丁语言（避免汉字里夹杂少量英文单词误判）
  var isLatin = letters > 0 && latin / letters > 0.3;

  var langs = [];
  if (ja) langs.push('ja');
  if (zh) langs.push('zh-CN');
  if (ko) langs.push('ko');
  if (ru) langs.push('ru');
  if (isLatin) langs.push('en');

  return langs;
}

function updateSaveState() {
  if (!el.statusSave) return;
  el.statusSave.className = 'save-state';
  if (!State.book) { el.statusSave.textContent = '就绪'; return; }
  if (State.saveFailed) {
    el.statusSave.textContent = '自动暂存失败 · 请及时导出';
    el.statusSave.classList.add('is-bad');
    return;
  }
  if (State.dirty && !State.savedOnce) {
    el.statusSave.textContent = '有未导出的修改 · 正在本地暂存';
    el.statusSave.classList.add('is-dirty');
  } else if (State.dirty) {
    el.statusSave.textContent = '已暂存本机 · 尚未导出';
    el.statusSave.classList.add('is-dirty');
  } else if (State.savedOnce) {
    el.statusSave.textContent = '已暂存到本机浏览器';
    el.statusSave.classList.add('is-saved');
  } else {
    el.statusSave.textContent = '没有未导出的修改';
    el.statusSave.classList.add('is-saved');
  }
}

/* ---------------- 本地自动保存（IndexedDB） ---------------- */

var autosaveTimer = null;
function scheduleAutosave() {
  if (!State.book) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(function () { doAutosave(); }, 900);
}

async function doAutosave() {
  var book = State.book;
  if (!book) return;
  try {
    if (Canvas.doc) Canvas.flush();
    book._activeIndex = State.index;
    var how = await Store.saveDraft(book, { dirty: State.dirty, activeIndex: State.index });
    State.savedOnce = true;
    State.saveFailed = false;
    if (how === 'ls' && book.files.size) {
      toast('浏览器存储不可用：草稿只暂存了文字，图片未暂存，请及时导出', 'warn', 5000);
    }
    updateSaveState();
  } catch (e) {
    console.warn('自动暂存失败：', e);
    State.saveFailed = true;
    updateSaveState();
  }
}

/* 切章/导出前强制 flush 一次草稿 */
async function flushDraftNow() {
  if (!State.book || !State.dirty) return;
  clearTimeout(autosaveTimer);
  await doAutosave();
}

/** 全书字数：当前章用画布实时文本，其余章用已落盘的章节文档 */
function totalWords() {
  var book = State.book;
  if (!book) return 0;
  var total = 0;
  var live = Canvas.doc ? Canvas.bodyText() : null;
  for (var i = 0; i < book.chapters.length; i++) {
    var ch = book.chapters[i];
    if (i === State.index && live !== null && Canvas.chapter === ch) total += Core.charCount(live);
    else if (ch.doc && ch.doc.body) total += Core.charCount(ch.doc.body.textContent || '');
  }
  return total;
}

function updateStatus() {
  var ch = activeChapter();
  var text = Canvas.doc ? Canvas.bodyText() : '';
  el.statusChapter.textContent = ch ? ch.title : '未打开文档';
  var here = Core.charCount(text);
  var all = State.book ? totalWords() : 0;
  if (State.book) {
    var label = State.book.kind === 'epub' ? '全书' : '全文';
    el.statusWords.textContent = '本章 ' + here + ' 字 · ' + label + ' ' + all + ' 字';
  } else {
    el.statusWords.textContent = '0 字';
  }
  el.chapterWords.textContent = here.toLocaleString('zh-CN');
  el.chapterPath.textContent = ch ? ch.path : '—';
  updateSaveState();
}

/* ---------------- 目录 ---------------- */

function renderOutline() {
  var book = State.book;
  el.outline.innerHTML = '';
  el.outlineEmpty.style.display = book && book.chapters.length ? 'none' : 'block';
  el.outlineEmpty.textContent = book ? '本章书没有章节' : '尚未打开文档';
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
    input.title = '点击进入该章节，双击可重命名';
    input.setAttribute('aria-label', '章节标题');

    var tools = document.createElement('span');
    tools.className = 'oi-tools';
    tools.innerHTML =
      '<button class="mini" data-act="up" title="上移"><svg class="ico"><use href="#i-up"/></svg></button>' +
      '<button class="mini" data-act="down" title="下移"><svg class="ico"><use href="#i-down"/></svg></button>' +
      '<button class="mini" data-act="del" title="删除章节"><svg class="ico"><use href="#i-trash"/></svg></button>';

    li.appendChild(num);
    li.appendChild(input);
    li.appendChild(tools);
    el.outline.appendChild(li);
  });
  el.outlineMeta.textContent = book.chapters.length + ' 个章节 · ' +
    (book.importedFrom === 'docx' ? 'DOCX 原格式可用'
      : book.importedFrom === 'md' ? 'Markdown 原格式可用'
      : book.importedFrom === 'txt' ? 'TXT 原格式可用'
      : originLabel(book));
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
      el.statusChapter.textContent = e.target.value || '未命名章节';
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
  book._activeIndex = i;
  FR.resetChapter();
  try {
    await Canvas.show(book, book.chapters[i]);
  } catch (e) {
    console.error(e);
    toast('章节渲染失败：' + e.message, 'bad', 5000);
    return;
  }
  highlightOutline();
  refreshInspector();
  updateStatus();
  syncToolbarState();
  // 排版预设作用于编辑视图
  applyPresetToCanvas();
}

/** 供 FindRepl.replaceAll 调用：静默切章并刷新画布 */
App.selectChapterSilent = async function (i) {
  await selectChapter(i);
};

/** 替换后重绘当前章节 */
App.refreshCanvasAfterReplace = async function () {
  var book = State.book;
  if (!book) return;
  var i = State.index;
  if (Canvas.doc) Canvas.flush();
  try {
    await Canvas.show(book, book.chapters[i]);
  } catch (e) { /* ignore */ }
  markDirty();
};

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
    toast('至少保留一个章节', 'warn');
    return;
  }
  var ch = book.chapters[i];
  if (!ch) return;
  if (!confirm('删除章节「' + (ch.title || ch.path) + '」？此操作不可撤销。')) return;
  book.chapters.splice(i, 1);
  // 删除当前章之前的章节时，当前章索引前移，视图留在原章节不跳走
  if (i < State.index) State.index--;
  if (State.index >= book.chapters.length) State.index = book.chapters.length - 1;
  if (State.index < 0) State.index = 0;
  renderOutline();
  highlightOutline();
  selectChapter(State.index);
  refreshInspector();
  updateStatus();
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
  if (book.kind !== 'epub') {
    toast('HTML 文档只有一章，不能新增章节', 'warn');
    return;
  }
  var dir = Core.dirname(book.chapters[book.chapters.length - 1].path);
  var path = Core.uniquePath(function (p) { return pathTaken(book, p); }, dir, 'chapter', 'xhtml');
  var ch = Parse.blankChapter(path, '新章节 ' + (book.chapters.length + 1));
  var prev = book.chapters[book.chapters.length - 1];
  ch.styles = (prev && Core.dirname(prev.path) === Core.dirname(path)) ? prev.styles.slice() : [];
  book.chapters.push(ch);
  renderOutline();
  selectChapter(book.chapters.length - 1);
  markDirty();
  toast('已新增章节', 'ok');
}

/* ---------------- 检查器 ---------------- */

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

/* ---------------- 打开 / 关闭 ---------------- */

/** 离开当前文档前：有未导出修改先确认，并立即暂存一次，保证旧稿可从“最近打开”找回 */
async function leaveCurrentDoc() {
  if (!State.book) return true;
  if (State.dirty && !confirm('当前文档有未导出的修改。继续打开别的文件会把这份稿子留在「最近打开」里，确定继续吗？')) {
    return false;
  }
  await flushDraftNow();
  return true;
}

async function openFile(file) {
  if (!file) return;
  if (State.busy) return;
  if (!(await leaveCurrentDoc())) return;
  setBusy(true, '正在解析 ' + file.name + ' …');
  await new Promise(function (r) { setTimeout(r, 30); });
  try {
    var bytes = new Uint8Array(await file.arrayBuffer());
    if (!bytes.length) throw new Error('文件为空');
    var book = await Parse.file(bytes, file.name);
    book._sourceFileName = file.name;
    await mount(book);
    toast('已打开 ' + file.name + '（' + book.chapters.length + ' 个章节）', 'ok', 3000);
  } catch (e) {
    console.error(e);
    toast('打开失败：' + e.message, 'bad', 6000);
  } finally {
    setBusy(false);
  }
}

async function mount(book) {
  clearTimeout(autosaveTimer);
  if (State.book && State.book !== book) Canvas.clear();
  State.book = book;
  State.index = 0;
  State.dirty = false;
  State.savedOnce = false;
  State.saveFailed = false;
  if (el.app) el.app.classList.remove('empty');

  if (!book.meta.language) book.meta.language = 'zh-CN';

  // 自动语言检测：仅当导入文档没有显式语言元数据时
  if (!book.meta.languages || !book.meta.languages.length) {
    var detected = detectLanguages(book);
    book.meta.languages = detected.length ? detected : ['zh-CN'];
    book.meta.language = book.meta.languages[0];
  }

  el.welcome.hidden = true;
  el.docChip.hidden = false;
  el.chipKind.textContent = book.importedFrom === 'docx' ? 'DOCX'
    : book.importedFrom === 'md' ? 'MD'
    : book.importedFrom === 'txt' ? 'TXT'
    : (book.kind === 'epub' ? 'EPUB' : 'HTML');
  el.chipName.textContent = book.fileName;
  el.btnExport.disabled = false;
  el.btnAddChapter.disabled = book.kind !== 'epub';
  el.btnAddChapter.title = book.kind === 'epub' ? '新增章节' : 'HTML 文档只有一章，不能新增章节';
  el.btnExport.title = '选择导出格式 (Ctrl+S 按默认：' + fmtLabel(defaultFormat(book)) + ')';

  renderOutline();
  refreshInspector();
  await selectChapter(book._activeIndex || 0);
  renderChecks();
  await renderAssets();
  updateStatus();
  book.notes.forEach(function (n) { toast(n, 'warn', 6000); });
  if (book.importedFrom === 'docx') {
    toast('DOCX 已导入基础文本；导出时选「原格式 DOCX」可原样保留未改动的复杂排版。', 'warn', 6500);
  }
}

/* ---------------- 新建空白书 ---------------- */

function newBlankBook() {
  (async function () {
    if (!(await leaveCurrentDoc())) return;
    var ch = Parse.blankChapter('OEBPS/chapter-1.xhtml', '第一章');
    var book = {
      kind: 'epub',
      fileName: '未命名书籍.epub',
      opfPath: 'OEBPS/package.opf',
      opfDir: 'OEBPS',
      navPath: null,
      coverPath: null,
      preset: '',
      meta: {
        identifier: '',
        title: '未命名书籍',
        language: 'zh-CN',
        author: '',
        publisher: '',
        description: '',
        modified: ''
      },
      chapters: [ch],
      files: new Map(),
      navTitles: {},
      navHierarchy: [],
      notes: [],
      importedFrom: 'blank'
    };
    await mount(book);
    markDirty();
    toast('已新建空白 EPUB，可直接开始写作', 'ok');
  })();
}

/* ---------------- 最近打开 / 恢复草稿 ---------------- */

function renderRecentList() {
  var list = Store.draftList();
  el.recentList.innerHTML = '';
  if (!list.length) {
    el.recentList.innerHTML = '<p class="empty-hint">暂无草稿。打开过的文档会自动暂存在本机浏览器。</p>';
    return;
  }
  list.forEach(function (item) {
    var row = document.createElement('div');
    row.className = 'recent-item';
    var main = document.createElement('div');
    main.className = 'ri-main';
    var title = document.createElement('div');
    title.className = 'ri-title';
    title.textContent = item.title || item.fileName || '未命名';
    var sub = document.createElement('div');
    sub.className = 'ri-sub';
    var d = new Date(item.savedAt);
    sub.textContent = (isNaN(d) ? '' : d.toLocaleString()) + ' · ' + item.chapters + ' 章';
    main.appendChild(title);
    main.appendChild(sub);
    row.appendChild(main);

    var del = document.createElement('button');
    del.className = 'mini ri-del';
    del.title = '删除此草稿';
    del.innerHTML = '<svg class="ico"><use href="#i-trash"/></svg>';
    del.addEventListener('click', function (e) {
      e.stopPropagation();
      Store.deleteDraft(item.id).then(function () {
        renderRecentList();
        toast('已删除草稿', 'ok', 1500);
      });
    });
    row.appendChild(del);

    row.addEventListener('click', function () { openDraft(item.id); });
    el.recentList.appendChild(row);
  });
}

async function openDraft(id) {
  if (State.busy) return;
  if (!(await leaveCurrentDoc())) return;
  setBusy(true, '正在恢复草稿…');
  try {
    var book = await Store.loadDraft(id);
    if (!book) { toast('草稿已损坏或不存在', 'bad'); return; }
    await mount(book);
    State.savedOnce = true;
    updateSaveState();
    el.recentPop.hidden = true;
    toast('已恢复草稿「' + (book.meta.title || book.fileName) + '」', 'ok');
  } catch (e) {
    console.error(e);
    toast('恢复失败：' + e.message, 'bad');
  } finally {
    setBusy(false);
  }
}

/** 启动时检查是否有未导出的草稿 */
function checkPendingDraft() {
  var list = Store.draftList();
  if (!list.length) return;
  var latest = list[0];
  var d = new Date(latest.savedAt);
  el.restoreInfo.textContent = '上次编辑的「' + (latest.title || latest.fileName) + '」（' +
    (isNaN(d) ? '' : d.toLocaleString()) + ' · ' + latest.chapters + ' 章）已自动暂存在本机浏览器，是否恢复？';
  el.restoreMask.hidden = false;
}

function closeDoc() {
  if (!State.book) return;
  if (State.dirty && !confirm('当前文档有未导出的修改，确定关闭吗？')) return;
  clearTimeout(autosaveTimer);
  Canvas.clear();
  State.book = null;
  State.index = 0;
  State.dirty = false;
  State.savedOnce = false;
  State.saveFailed = false;
  if (el.app) el.app.classList.add('empty');
  el.docChip.hidden = true;
  el.btnExport.disabled = true;
  el.btnAddChapter.disabled = true;
  el.welcome.hidden = false;
  el.chapterTitleInput.value = '';
  el.metaTitleInput.value = '';
  el.metaAuthorInput.value = '';
  el.metaLangInput.value = '';
  el.metaIdInput.value = '';
  [el.metaPublisherInput, el.metaYearInput, el.metaIsbnInput, el.metaBioInput, el.metaCopyrightInput].forEach(function (i) {
    if (i) i.value = '';
  });
  el.chapterPath.textContent = '—';
  el.chapterWords.textContent = '0';
  el.checkList.innerHTML = '<li class="muted">打开文档后自动检查</li>';
  el.assetGrid.innerHTML = '<p class="empty-hint">暂无图片</p>';
  el.assetCount.textContent = '0';
  refreshCoverUI();
  refreshPresetUI();
  renderOutline();
  updateStatus();
}

/* ---------------- 导出 ---------------- */

/** 当前文档可用的导出格式（顺序即菜单顺序） */
App.exportFormats = function (book) {
  var list = [];
  if (!book) return list;
  if (book.importedFrom === 'docx' && book._docxBytes) {
    list.push({ fmt: 'docx', label: '原格式 DOCX', desc: '保留原排版，只写回你改过的文字' });
  }
  if (book.importedFrom === 'md') {
    list.push({ fmt: 'md', label: '原格式 Markdown', desc: '按标题层级写回 .md，可继续用别的编辑器打开' });
  }
  if (book.importedFrom === 'txt') {
    list.push({ fmt: 'txt', label: '原格式 TXT', desc: '纯文本，段落之间空一行' });
  }
  if (book.kind === 'epub') {
    list.push({ fmt: 'epub', label: 'EPUB 3.3', desc: '电子书成品，可直接交给读者' });
  }
  list.push({ fmt: 'html', label: 'HTML', desc: '单文件网页文档' });
  return list;
};

/** 默认格式：DOCX / Markdown / TXT 来源按原格式写回；其余按打开时的类型 */
function defaultFormat(book) {
  if (!book) return 'epub';
  if (book.importedFrom === 'docx' && book._docxBytes) return 'docx';
  if (book.importedFrom === 'md') return 'md';
  if (book.importedFrom === 'txt') return 'txt';
  return book.kind === 'epub' ? 'epub' : 'html';
}

function fmtLabel(fmt) {
  return fmt === 'docx' ? '原格式 DOCX'
    : fmt === 'md' ? '原格式 Markdown'
    : fmt === 'txt' ? '原格式 TXT'
    : fmt === 'epub' ? 'EPUB 3.3'
    : fmt === 'html' ? 'HTML' : fmt;
}

function originLabel(book) {
  if (!book) return '';
  if (book.importedFrom === 'docx') return 'DOCX';
  if (book.importedFrom === 'md') return 'Markdown';
  if (book.importedFrom === 'txt') return 'TXT';
  return book.kind === 'epub' ? 'EPUB 3.3' : 'HTML';
}

/* 各来源导出时的已知取舍，显示在导出菜单底部 */
var EXPORT_NOTES = {
  docx: '原格式 DOCX 只写回文字与加粗/斜体/删除线；增删图片、改表格结构不会生效，以原文件为准。编辑视图是简化视图，复杂排版只在导出的文件里保留。',
  md: '原格式 Markdown 按编辑器里的内容重新排版写出，不是原文件逐字节还原；表格不支持合并单元格，单元格里的 HTML 按文本处理。',
  txt: '原格式 TXT 按编辑器里的内容重新写出：段落之间空一行，表格以制表符分列；原文件的排版空白不会保留。',
  epub: 'EPUB 3.3 保留原样式与图片，OPF 元数据、目录与 zip 结构会重建；导入时已剔除的脚本/表单类内容不会回来。',
  html: 'HTML 导出为单文件网页文档，不含 EPUB 的封装结构。'
};

function renderExportMenu() {
  if (!el.exportList) return;
  el.exportList.innerHTML = '';
  if (el.exportNote) {
    var note = EXPORT_NOTES[State.book && State.book.importedFrom] || EXPORT_NOTES[State.book && State.book.kind] || '';
    el.exportNote.textContent = note;
    el.exportNote.hidden = !note;
  }
  App.exportFormats(State.book).forEach(function (f) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'export-opt';
    b.setAttribute('data-fmt', f.fmt);
    var strong = document.createElement('b');
    strong.textContent = f.label;
    var span = document.createElement('span');
    span.textContent = f.desc;
    b.appendChild(strong);
    b.appendChild(span);
    b.addEventListener('click', function () {
      el.exportPop.hidden = true;
      App.exportDoc(f.fmt);
    });
    el.exportList.appendChild(b);
  });
}

App.toggleExportMenu = function () {
  if (!State.book) { toast('请先打开一个文件', 'warn'); return; }
  renderExportMenu();
  el.exportPop.hidden = !el.exportPop.hidden;
};

App.exportDoc = async function (fmt) {
  if (!State.book) { toast('请先打开一个文件', 'warn'); return; }
  if (State.busy) return;
  if (Canvas.doc) Canvas.flush();
  if (!fmt) fmt = defaultFormat(State.book);
  if (fmt === 'epub' && State.book.kind !== 'epub') fmt = 'html';

  if (fmt === 'docx') {
    if (!DocxExport.available(State.book)) { toast('当前文档不是 DOCX，无法按原格式导出', 'warn'); return; }
    setBusy(true, '正在按原格式写回 DOCX…');
    await new Promise(function (r) { setTimeout(r, 30); });
    try {
      // 先备份原文件：原始 _docxBytes 写为 .bak 到下载目录
      var srcName = State.book._sourceFileName || State.book.fileName || 'document.docx';
      if (State.book._docxBytes) {
        var bakName = srcName + '.bak';
        var bakBlob = new Blob([State.book._docxBytes], { type: 'application/octet-stream' });
        Core.download(bakBlob, bakName);
      }
      var dx = await DocxExport.build(State.book);
      Core.download(dx.blob, dx.filename);
      State.dirty = false;
      State.savedOnce = false;
      State.saveFailed = false;
      if (State.book._draftId) {
        Store.deleteDraft(State.book._draftId);
        State.book._draftId = null;
      }
      var st = dx.stats;
      var bits = [];
      if (st.changed) bits.push('改写 ' + st.changed + ' 段文字');
      if (st.fmt) bits.push('调整 ' + st.fmt + ' 段格式');
      if (st.inserted) bits.push('新增 ' + st.inserted + ' 段');
      if (st.deleted) bits.push('删除 ' + st.deleted + ' 段');
      var bakHint = State.book._docxBytes ? '原文件备份 ' + srcName + '.bak 已一并下载到同一目录，请手动将新文件移回原位置' : '';
      toast('已导出 ' + dx.filename + '（原格式：' + (bits.length ? bits.join('、') : '文字未改动') +
        '，其余排版原样保留）' + (bakHint ? '；' + bakHint : ''), 'ok', 8000);
      (dx.warnings || []).forEach(function (w) { toast(w, 'warn', 7000); });
      renderChecks();
      updateSaveState();
    } catch (e) {
      console.error(e);
      toast('导出失败：' + e.message, 'bad', 6000);
    } finally {
      setBusy(false);
    }
    return;
  }

  if (fmt === 'md' || fmt === 'txt') {
    try {
      var txtOut = fmt === 'md' ? Build.md(State.book) : Build.txt(State.book);
      var txtBlob = new Blob([txtOut.text], { type: (fmt === 'md' ? 'text/markdown' : 'text/plain') + ';charset=utf-8' });
      Core.download(txtBlob, txtOut.filename);
      State.dirty = false;
      State.savedOnce = false;
      State.saveFailed = false;
      if (State.book._draftId) {
        Store.deleteDraft(State.book._draftId);
        State.book._draftId = null;
      }
      toast('已导出 ' + txtOut.filename + '（原格式：' + Core.charCount(txtOut.text) + ' 字，' +
        Core.formatBytes(txtBlob.size) + '）', 'ok', 5000);
      renderChecks();
      updateSaveState();
    } catch (e) {
      console.error(e);
      toast('导出失败：' + e.message, 'bad', 6000);
    }
    return;
  }

  setBusy(true, fmt === 'epub' ? '正在生成 EPUB 3.3 包…' : '正在生成 HTML 文档…');
  await new Promise(function (r) { setTimeout(r, 30); });
  try {
    if (fmt === 'epub') {
      var fixes = Build.repair(State.book);
      renderChecks();
      var res = await Build.epub(State.book);
      Core.download(res.blob, res.filename);
      State.dirty = false;
      State.savedOnce = false;
      State.saveFailed = false;
      // 导出后：把当前草稿从"待恢复"队列移除，避免下次启动再问
      if (State.book._draftId) {
        Store.deleteDraft(State.book._draftId);
        State.book._draftId = null;
      }
      var extra = [];
      if (fixes.links) extra.push('修复了 ' + fixes.links + ' 个指向不存在文件的链接');
      if (fixes.fragments) extra.push('修复了 ' + fixes.fragments + ' 个无效锚点');
      if (fixes.images) extra.push(fixes.images + ' 张缺失图片已替换为文字占位');
      if (res.skipped.length) extra.push('已忽略 ' + res.skipped.length + ' 个不在 EPUB 允许类型内的文件');
      toast('已导出 ' + res.filename + '（' + res.chapters + ' 章 + ' + res.resources + ' 个资源，' +
        Core.formatBytes(res.blob.size) + '）', 'ok', 5000);
      extra.forEach(function (t) { toast(t, 'warn', 5000); });
    } else {
      var out = Build.html(State.book);
      var htmlBlob = new Blob([out.text], { type: 'text/html;charset=utf-8' });
      Core.download(htmlBlob, out.filename);
      State.dirty = false;
      State.savedOnce = false;
      State.saveFailed = false;
      if (State.book._draftId) {
        Store.deleteDraft(State.book._draftId);
        State.book._draftId = null;
      }
      toast('已导出 ' + out.filename + '（' + Core.formatBytes(htmlBlob.size) + '）', 'ok', 4000);
    }
    renderChecks();
    updateSaveState();
  } catch (e) {
    console.error(e);
    toast('导出失败：' + e.message, 'bad', 6000);
  } finally {
    setBusy(false);
  }
};

/* ---------------- 拖放与快捷键 ---------------- */

function bindGlobal() {
  var dragDepth = 0;
  window.addEventListener('dragenter', function (e) {
    if (!e.dataTransfer || !Array.prototype.some.call(e.dataTransfer.types || [], function (t) { return t === 'Files'; })) return;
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
    if (target && target.closest && target.closest('#canvas')) return; // 画布内图片由画布处理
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

  // 点击“最近打开”/“导出”以外的地方收起浮层
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (el.exportPop && !el.exportPop.hidden) {
      if (!(t && t.closest && (t.closest('#exportPop') || t.closest('#btnExport')))) el.exportPop.hidden = true;
    }
    if (!el.recentPop || el.recentPop.hidden) return;
    if (t && t.closest && (t.closest('#recentPop') || t.closest('#btnRecent') || t.closest('#btnWelcomeRecent'))) return;
    el.recentPop.hidden = true;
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
  el.metaLangInput.addEventListener('keydown', function (e) {
    if (!State.book) return;
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      var v = el.metaLangInput.value.trim().replace(/,+$/, '');
      if (v && State.book.meta.languages.indexOf(v) === -1) {
        State.book.meta.languages.push(v);
        State.book.meta.language = State.book.meta.languages[0];
        renderLangTags();
        markDirty();
      }
      el.metaLangInput.value = '';
    }
  });
  el.metaIdInput.addEventListener('input', function () {
    if (!State.book) return;
    State.book.meta.identifier = el.metaIdInput.value;
    markDirty();
  });
  el.metaPublisherInput.addEventListener('input', function () {
    if (!State.book) return;
    State.book.meta.publisher = el.metaPublisherInput.value;
    markDirty();
  });
  el.metaYearInput.addEventListener('input', function () {
    if (!State.book) return;
    State.book.meta.year = el.metaYearInput.value;
    markDirty();
  });
  el.metaIsbnInput.addEventListener('input', function () {
    if (!State.book) return;
    State.book.meta.isbn = el.metaIsbnInput.value;
    markDirty();
  });
  el.metaBioInput.addEventListener('input', function () {
    if (!State.book) return;
    State.book.meta.bio = el.metaBioInput.value;
    markDirty();
  });
  el.metaCopyrightInput.addEventListener('input', function () {
    if (!State.book) return;
    State.book.meta.copyright = el.metaCopyrightInput.value;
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
    el.statusChapter.textContent = ch.title || '未命名章节';
    markDirty();
  });
}

/* ---------------- 初始化 ---------------- */

function loadSample(kind) {
  var data = SAMPLES && SAMPLES[kind];
  if (!data) { toast('示例数据不可用', 'warn'); return; }
  var bytes = Core.fromB64(data.base64);
  var file = new File([bytes], data.name, { type: kind === 'epub' ? 'application/epub+zip' : 'text/html' });
  openFile(file);
}

function init() {
  el = {
    app: Core.$('#app'),
    welcome: Core.$('#welcome'),
    btnToggleOutline: Core.$('#btnToggleOutline'),
    btnToggleInspector: Core.$('#btnToggleInspector'),
    docChip: Core.$('#docChip'),
    chipKind: Core.$('#chipKind'),
    chipName: Core.$('#chipName'),
    btnOpen: Core.$('#btnOpen'),
    btnNewBlank: Core.$('#btnNewBlank'),
    btnRecent: Core.$('#btnRecent'),
    btnExport: Core.$('#btnExport'),
    btnClose: Core.$('#btnClose'),
    btnAddChapter: Core.$('#btnAddChapter'),
    btnWelcomeOpen: Core.$('#btnWelcomeOpen'),
    btnWelcomeNew: Core.$('#btnWelcomeNew'),
    btnWelcomeRecent: Core.$('#btnWelcomeRecent'),
    btnSampleEpub: Core.$('#btnSampleEpub'),
    btnSampleHtml: Core.$('#btnSampleHtml'),
    btnRecheck: Core.$('#btnRecheck'),
    fileInput: Core.$('#fileInput'),
    imageInput: Core.$('#imageInput'),
    coverInput: Core.$('#coverInput'),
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
    langTags: Core.$('#langTags'),
    metaIdInput: Core.$('#metaIdInput'),
    fieldIdentifier: Core.$('#fieldIdentifier'),
    metaPublisherInput: Core.$('#metaPublisherInput'),
    metaYearInput: Core.$('#metaYearInput'),
    metaIsbnInput: Core.$('#metaIsbnInput'),
    metaBioInput: Core.$('#metaBioInput'),
    metaCopyrightInput: Core.$('#metaCopyrightInput'),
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
    linkCancel: Core.$('#linkCancel'),
    coverPreview: Core.$('#coverPreview'),
    coverHint: Core.$('#coverHint'),
    btnSetCover: Core.$('#btnSetCover'),
    btnClearCover: Core.$('#btnClearCover'),
    presetSelect: Core.$('#presetSelect'),
    findbar: Core.$('#findbar'),
    findInput: Core.$('#findInput'),
    replInput: Core.$('#replInput'),
    findCase: Core.$('#findCase'),
    findWord: Core.$('#findWord'),
    findScope: Core.$('#findScope'),
    findCount: Core.$('#findCount'),
    btnFind: Core.$('#btnFind'),
    btnFindClose: Core.$('#btnFindClose'),
    btnFindPrev: Core.$('#btnFindPrev'),
    btnFindNext: Core.$('#btnFindNext'),
    btnReplOne: Core.$('#btnReplOne'),
    btnReplAll: Core.$('#btnReplAll'),
    recentPop: Core.$('#recentPop'),
    recentList: Core.$('#recentList'),
    exportPop: Core.$('#exportPop'),
    exportList: Core.$('#exportList'),
    exportNote: Core.$('#exportNote'),
    restoreMask: Core.$('#restoreMask'),
    restoreInfo: Core.$('#restoreInfo'),
    btnRestore: Core.$('#btnRestore'),
    btnRestoreDiscard: Core.$('#btnRestoreDiscard')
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

  el.btnOpen.addEventListener('click', function () { el.fileInput.value = ''; el.fileInput.click(); });
  el.btnWelcomeOpen.addEventListener('click', function () { el.fileInput.value = ''; el.fileInput.click(); });
  el.btnNewBlank.addEventListener('click', newBlankBook);
  el.btnWelcomeNew.addEventListener('click', newBlankBook);
  el.btnRecent.addEventListener('click', function () {
    renderRecentList();
    el.recentPop.hidden = !el.recentPop.hidden;
  });
  el.btnWelcomeRecent.addEventListener('click', function () {
    renderRecentList();
    el.recentPop.hidden = false;
  });

  // 封面
  el.btnSetCover.addEventListener('click', function () { el.coverInput.value = ''; el.coverInput.click(); });
  el.coverInput.addEventListener('change', function () {
    var f = el.coverInput.files && el.coverInput.files[0];
    if (f) setCoverFromFile(f);
  });
  el.btnClearCover.addEventListener('click', clearCover);

  // 排版预设
  el.presetSelect.addEventListener('change', onPresetChange);
  el.fileInput.addEventListener('change', function () {
    var f = el.fileInput.files && el.fileInput.files[0];
    if (f) openFile(f);
  });
  el.btnExport.addEventListener('click', function () { App.toggleExportMenu(); });
  el.btnClose.addEventListener('click', closeDoc);
  el.btnAddChapter.addEventListener('click', addChapter);
  el.btnRecheck.addEventListener('click', function () {
    if (!State.book) return;
    if (Canvas.doc) Canvas.flush();
    renderChecks();
    toast('检查已更新', 'ok', 1500);
  });
  el.btnSampleEpub.addEventListener('click', function () { loadSample('epub'); });
  el.btnSampleHtml.addEventListener('click', function () { loadSample('html'); });
  el.linkOk.addEventListener('click', applyLink);
  el.linkCancel.addEventListener('click', closeLinkDialog);
  el.modalMask.addEventListener('click', function (e) {
    if (e.target === el.modalMask) closeLinkDialog();
  });

  /* ---------------- 查找替换 ---------------- */

  el.btnFind.addEventListener('click', function () { App.openFindBar(); });
  el.btnFindClose.addEventListener('click', function () { el.findbar.hidden = true; });
  el.findInput.addEventListener('input', function () {
    FR.state.query = el.findInput.value;
    FR.resetChapter();
    updateFindCount();
  });
  el.replInput.addEventListener('input', function () { FR.state.replace = el.replInput.value; });
  el.findCase.addEventListener('change', function () { FR.state.caseSensitive = el.findCase.checked; FR.resetChapter(); updateFindCount(); });
  el.findWord.addEventListener('change', function () { FR.state.wholeWord = el.findWord.checked; FR.resetChapter(); updateFindCount(); });
  el.findScope.addEventListener('change', function () { FR.state.scope = el.findScope.value; FR.resetChapter(); updateFindCount(); });
  el.btnFindNext.addEventListener('click', function () { doFind(1); });
  el.btnFindPrev.addEventListener('click', function () { doFind(-1); });
  el.findInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); doFind(e.shiftKey ? -1 : 1); }
  });
  el.btnReplOne.addEventListener('click', async function () {
    if (!State.book) return;
    FR.state.replace = el.replInput.value;
    var ok = await FR.replaceOne(State.book);
    toast(ok ? '已替换当前命中（可按 Ctrl+Z 撤销）' : '没有可替换的命中', ok ? 'ok' : 'warn');
    updateFindCount();
  });
  el.btnReplAll.addEventListener('click', async function () {
    if (!State.book) return;
    FR.state.replace = el.replInput.value;
    setBusy(true, '正在全部替换…');
    await new Promise(function (r) { setTimeout(r, 30); });
    try {
      var res = await FR.replaceAll(State.book);
      if (!res.replaced) {
        toast('没有找到可替换的命中', 'warn');
      } else if (res.snapshot && FR.state.scope === 'book') {
        // 全书替换跨章后无法靠 Ctrl+Z 撤销，改为给出可点击的撤销按钮（恢复替换前快照）
        toast('已全部替换 ' + res.replaced + ' 处（涉及 ' + res.chapters + ' 章）', 'ok', 8000, {
          label: '撤销',
          onClick: function () { App.undoReplace(res.snapshot); }
        });
      } else {
        toast('已全部替换 ' + res.replaced + ' 处（可按 Ctrl+Z 撤销）', 'ok', 5000);
      }
      updateFindCount();
      markDirty();
    } finally { setBusy(false); }
  });

  /* ---------------- 恢复草稿 ---------------- */

  el.btnRestore.addEventListener('click', function () {
    el.restoreMask.hidden = true;
    var list = Store.draftList();
    if (list.length) openDraft(list[0].id);
  });
  el.btnRestoreDiscard.addEventListener('click', function () {
    el.restoreMask.hidden = true;
    var list = Store.draftList();
    if (list.length) {
      Store.deleteDraft(list[0].id).then(function () {
        toast('已丢弃上次草稿', 'ok', 1500);
      });
    }
  });

  /* ---------------- 全局快捷键 ---------------- */
  // Ctrl+H / Ctrl+F 打开查找替换（编辑区内的按键由 Canvas 内的监听转交到这里）
  document.addEventListener('keydown', function (e) {
    var meta = e.ctrlKey || e.metaKey;
    if (meta && (e.key === 'h' || e.key === 'H' || e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      App.openFindBar();
    }
  });

  // 面板开关：窄屏默认收起（小屏上以抽屉形式浮出），可随时点开；跨断点缩放窗口时自动跟随
  el.app.classList.add('empty');
  var syncPanelButtons = function () {
    if (el.btnToggleOutline) {
      var onO = !el.app.classList.contains('no-outline');
      el.btnToggleOutline.classList.toggle('is-on', onO);
      el.btnToggleOutline.setAttribute('aria-pressed', onO ? 'true' : 'false');
    }
    if (el.btnToggleInspector) {
      var onI = !el.app.classList.contains('no-inspector');
      el.btnToggleInspector.classList.toggle('is-on', onI);
      el.btnToggleInspector.setAttribute('aria-pressed', onI ? 'true' : 'false');
    }
  };
  var mqInspector = window.matchMedia('(max-width: 1040px)');
  var mqOutline = window.matchMedia('(max-width: 780px)');
  var syncPanelsForWidth = function () {
    if (mqInspector.matches) el.app.classList.add('no-inspector');
    else el.app.classList.remove('no-inspector');
    if (mqOutline.matches) el.app.classList.add('no-outline');
    else el.app.classList.remove('no-outline');
    syncPanelButtons();
  };
  if (mqInspector.addEventListener) mqInspector.addEventListener('change', syncPanelsForWidth);
  if (mqOutline.addEventListener) mqOutline.addEventListener('change', syncPanelsForWidth);
  if (el.btnToggleOutline) el.btnToggleOutline.addEventListener('click', function () {
    el.app.classList.toggle('no-outline');
    syncPanelButtons();
  });
  if (el.btnToggleInspector) el.btnToggleInspector.addEventListener('click', function () {
    el.app.classList.toggle('no-inspector');
    syncPanelButtons();
  });
  syncPanelsForWidth();

  // Esc 收起窄屏上浮出的抽屉面板（弹窗打开时先关弹窗）
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!el.modalMask.hidden || !el.restoreMask.hidden) return;
    if (el.recentPop && !el.recentPop.hidden) { el.recentPop.hidden = true; return; }
    if (mqInspector.matches && !el.app.classList.contains('no-inspector')) {
      el.app.classList.add('no-inspector');
      syncPanelButtons();
      return;
    }
    if (mqOutline.matches && !el.app.classList.contains('no-outline')) {
      el.app.classList.add('no-outline');
      syncPanelButtons();
    }
  });

  Canvas.applyZoom(1);
  updateStatus();
  renderOutline();
  checkPendingDraft();
}

function updateFindCount() {
  if (!el.findCount) return;
  if (!State.book || !FR.state.query) { el.findCount.textContent = ''; return; }
  var n = FR.countInScope(State.book);
  el.findCount.textContent = (FR.state.scope === 'chapter' ? '本章 ' : '全书 ') + n + ' 处';
}

async function doFind(dir) {
  if (!State.book) { toast('请先打开文档', 'warn'); return; }
  FR.state.query = el.findInput.value;
  if (!FR.state.query) { el.findInput.focus(); return; }
  var found = await FR.findNext(State.book, dir);
  if (!found) toast('未找到「' + FR.state.query + '」', 'warn');
  updateFindCount();
}

/** 打开查找替换条并聚焦输入框（顶栏按钮、Ctrl+H / Ctrl+F 共用） */
App.openFindBar = function () {
  if (!State.book) { toast('请先打开文档', 'warn'); return; }
  el.findbar.hidden = false;
  setTimeout(function () {
    el.findInput.focus();
    el.findInput.select();
  }, 30);
};

/** 撤销一次“全部替换”：把涉及章节恢复成替换前的快照 */
App.undoReplace = async function (snap) {
  if (!snap || snap.book !== State.book) {
    toast('无法撤销：文档已经切换或关闭', 'warn');
    return;
  }
  try {
    snap.items.forEach(function (it) {
      var html = '<!DOCTYPE html><html xmlns="' + X.XHTML_NS + '"><head><title>' +
        Core.escapeText(it.ch.title || '') + '</title></head><body>' + (it.html || '') + '</body></html>';
      var doc = Parse.parseXml(html) || Parse.parseHtml('<body>' + (it.html || '') + '</body>');
      it.ch.doc = doc;
      it.ch._displayCss = null;
    });
    var idx = State.index;
    if (State.book && State.book.chapters[idx]) {
      await Canvas.show(State.book, State.book.chapters[idx]);
      applyPresetToCanvas();
    }
    FR.resetChapter();
    markDirty();
    updateStatus();
    updateFindCount();
    toast('已撤销本次全部替换', 'ok');
  } catch (e) {
    console.error(e);
    toast('撤销失败：' + e.message, 'bad');
  }
};

App.openFileWithConfirm = function (file) { return openFile(file); };

App.init = init;
App.openFile = openFile;
App.state = State;

window.App = App;