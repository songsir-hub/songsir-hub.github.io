(function () {
  'use strict';

  /* 字号选择控件：仅在含正文的文章页出现；首页/列表/搜索页无 .post-content，不显示 */
  var content = document.querySelector('.post-content');
  if (!content) return;

  var KEY = 'songsir-font-scale';
  var LEVELS = {
    s: { scale: 0.92, label: '小字号' },
    m: { scale: 1, label: '标准字号' },
    l: { scale: 1.25, label: '大字号' }
  };

  /* 样式随脚本注入：不改动既有 custom.css，回滚只需删 head-additions 的一行 + 删本文件 */
  var style = document.createElement('style');
  style.id = 'fs-control-style';
  style.textContent = [
    ':root{--reader-scale:1}',
    '.post-content{font-size:calc(1rem * var(--reader-scale))}',
    '.post-content p,.post-content li,.post-content blockquote{font-size:calc(1rem * var(--reader-scale))}',
    '.post-content .classical-para,.post-content .classical-para-trad{font-size:calc(1.05rem * var(--reader-scale))}',
    '.post-content .classical-quote{font-size:calc(1.1rem * var(--reader-scale))}',
    '.post-content .classical-intro{font-size:calc(0.95rem * var(--reader-scale))}',
    '.post-content .en-subtitle{font-size:calc(1.25rem * var(--reader-scale))}',
    '.post-content table{font-size:calc(0.92rem * var(--reader-scale))}',
    '.post-content .source-note{font-size:calc(0.85rem * var(--reader-scale))}',
    '.fs-control{position:fixed;right:18px;bottom:18px;z-index:120;display:flex;align-items:center;gap:4px;',
      'padding:6px 8px;border:1px solid #c9c2b4;border-radius:999px;background:rgba(250,248,243,.96);',
      'box-shadow:0 4px 16px rgba(60,45,20,.18);font-family:inherit;backdrop-filter:blur(4px)}',
    '.fs-control .fs-cap{font-size:12px;color:#8a8578;padding:0 4px;white-space:nowrap}',
    '.fs-control button{min-width:30px;height:28px;padding:0 7px;border:1px solid transparent;border-radius:999px;',
      'background:transparent;color:#5f5e5a;font-size:13px;font-family:inherit;cursor:pointer;line-height:1}',
    '.fs-control button:hover{border-color:#c9c2b4;background:#f3f0e9}',
    '.fs-control button[aria-pressed="true"]{background:#efe3cb;border-color:#b8956a;color:#6b4e12;font-weight:700}',
    '@media(max-width:640px){.fs-control{right:10px;bottom:10px;padding:5px 6px}',
      '.fs-control .fs-cap{display:none}.fs-control button{min-width:34px;height:30px}}'
  ].join('');
  document.head.appendChild(style);

  var saved = 'm';
  try { saved = localStorage.getItem(KEY) || 'm'; } catch (e) {}
  if (!LEVELS[saved]) saved = 'm';

  var bar = document.createElement('div');
  bar.className = 'fs-control';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '字号选择 / Font size');
  bar.innerHTML =
    '<span class="fs-cap">字号</span>' +
    '<button type="button" data-scale="s" aria-label="小字号" title="小字号">A-</button>' +
    '<button type="button" data-scale="m" aria-label="标准字号" title="标准字号">A</button>' +
    '<button type="button" data-scale="l" aria-label="大字号" title="大字号">A+</button>';
  document.body.appendChild(bar);

  function apply(key) {
    var lv = LEVELS[key];
    if (!lv) return;
    document.documentElement.style.setProperty('--reader-scale', lv.scale);
    try { localStorage.setItem(KEY, key); } catch (e) {}
    Array.prototype.forEach.call(bar.querySelectorAll('button'), function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-scale') === key));
    });
  }

  Array.prototype.forEach.call(bar.querySelectorAll('button'), function (b) {
    b.addEventListener('click', function () { apply(b.getAttribute('data-scale')); });
  });

  apply(saved);
})();
