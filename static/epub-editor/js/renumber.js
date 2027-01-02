/* renumber.js — 章节重排、重命名、删除 */
import { Core } from './book.js';
import { Parse } from './importer.js';
import { Canvas } from './retouch.js';
import { FindRepl } from './replace.js';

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
