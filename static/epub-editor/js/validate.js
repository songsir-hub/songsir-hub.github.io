/* validate.js — 导出前检查 */
import { Core } from './book.js';
import { Build } from './export.js';
import { Canvas } from './retouch.js';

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