(function () {
  'use strict';

  if (!('speechSynthesis' in window) || !window.SpeechSynthesisUtterance) return;
  var content = document.querySelector('.post-content');
  if (!content) return;

  var SEL = 'p, h2, h3, h4, h5, li, blockquote';
  var SKIP = 'pre, code, figure, script, style, .tts-bar, .tts-voice-row';
  var MAXLEN = 80;
  var RATES = [0.8, 1.0, 1.25, 1.5, 1.75];
  var LS_KEY = 'songsir-tts-voices-v1';

  /* ---- 调试开关：URL 带 ?ttsdebug=1 时在左下角打印朗读序列 ---- */
  var DEBUG = /[?&]ttsdebug=1/.test(location.search || '');
  var dbgEl = null;
  if (DEBUG) {
    dbgEl = document.createElement('div');
    dbgEl.style.cssText = 'position:fixed;left:4px;bottom:4px;max-width:92vw;max-height:42vh;overflow:auto;' +
      'background:rgba(0,0,0,.82);color:#0f0;font:11px/1.4 monospace;z-index:99999;padding:4px 6px;' +
      'border-radius:6px;white-space:pre-wrap;';
    document.body.appendChild(dbgEl);
    dbgEl.textContent = 'TTS debug on\n';
  }
  function dbg(t) { if (DEBUG && dbgEl) dbgEl.textContent += t; }

  /* ---- 语言检测：CJK / Latin 字符占比 ---- */
  function langStats(text) {
    var cjk = 0, latin = 0, i, ch;
    for (i = 0; i < text.length; i++) {
      ch = text.charAt(i);
      if ((ch >= '\u4e00' && ch <= '\u9fff') || (ch >= '\u3400' && ch <= '\u4dbf')) cjk++;
      else if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) latin++;
    }
    var total = cjk + latin;
    return { total: total, zhRatio: total ? cjk / total : 1, enRatio: total ? latin / total : 0 };
  }

  /* ---- 切句 ---- */
  function textOf(el) { return (el.textContent || '').replace(/\s+/g, ' ').trim(); }
  function hardSplit(s) {
    var out = [], buf = '';
    for (var i = 0; i < s.length; i++) {
      buf += s.charAt(i);
      if ('\u3001\uFF0C\u002C\u3002\uFF1F\uFF01\u3003\uFF1B\u003B'.indexOf(s.charAt(i)) >= 0 && buf.length > 40) {
        out.push(buf); buf = '';
      } else if (buf.length >= MAXLEN) {
        out.push(buf); buf = '';
      }
    }
    if (buf) out.push(buf);
    return out;
  }
  function splitText(t) {
    var rough = t.match(/[^。\uff01\uff00\uff1f\uff1b\u003b\uff0c\u002c]+[。\uff01\uff00\uff1f\uff1b\u003b\uff0c\u002c]?/g) || [t];
    var out = [];
    rough.forEach(function (s) {
      s = s.trim();
      if (!s) return;
      if (s.length <= MAXLEN) out.push(s);
      else out = out.concat(hardSplit(s));
    });
    return out;
  }

  /* ---- 收集三类列表：
     flow  顺序读：按 DOM 出现顺序逐句，带每句 lang（中英自动切换）
     zhList 读中文：段内 CJK 占比 >=85% 的段落
     enList 读英文：段内 Latin 占比 >=85% 的段落 ---- */
  function dedupe(arr) {
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      if (out.length && arr[i].text === out[out.length - 1].text && arr[i].el === out[out.length - 1].el) continue;
      out.push(arr[i]);
    }
    var n = out.length;
    for (var L = 1; L <= Math.floor(n / 2); L++) {
      var ok = true;
      for (var k = 0; k < L; k++) { if (out[k].text !== out[L + k].text) { ok = false; break; } }
      if (ok) { out = out.slice(0, L).concat(out.slice(2 * L)); break; }
    }
    return out;
  }
  var flow = [], zhList = [], enList = [];
  Array.prototype.forEach.call(content.querySelectorAll(SEL), function (el) {
    if (el.querySelector(SKIP)) return;
    var t = textOf(el);
    if (t.length < 2) return;
    var st = langStats(t);
    var isZh = (st.total < 4) ? true : (st.zhRatio > 0.5);
    if (isZh && st.zhRatio >= 0.85) {
      splitText(t).forEach(function (s) { zhList.push({ text: s, el: el }); });
    }
    if (!isZh && st.enRatio >= 0.85) {
      splitText(t).forEach(function (s) { enList.push({ text: s, el: el }); });
    }
    splitText(t).forEach(function (s) {
      flow.push({ text: s, el: el, lang: isZh ? 'zh' : 'en' });
    });
  });
  flow = dedupe(flow);
  zhList = dedupe(zhList);
  enList = dedupe(enList);
  if (!flow.length) return;
  if (DEBUG) dbg('flow=' + flow.length + ' zh=' + zhList.length + ' en=' + enList.length + '\n');

  var ICON_PLAY = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.5v9l7-4.5z"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="3" y="2" width="2.2" height="8" rx="1"/><rect x="6.8" y="2" width="2.2" height="8" rx="1"/></svg>';

  /* ---- 音色：中文/英文各可单独选定（localStorage 记忆）；未选定则按语言自动优选 ---- */
  function voiceKey(v) { return v.name + '|' + (v.lang || ''); }
  function allVoices() { return window.speechSynthesis.getVoices() || []; }
  function pickVoice(lang) {
    var vs = allVoices();
    if (!vs.length) return null;
    var pref = (lang === 'en')
      ? ['Online (Natural)', 'Aria', 'Jenny', 'Samantha', 'US English', 'en-US', 'British English', 'en-GB', 'Google US English']
      : ['Online (Natural)', 'Xiaoxiao', 'Yaoyao', 'Xiaoyi', 'Huihui', 'Tingting', 'Ting-Ting', 'Chinese', 'Mandarin', 'zh-CN'];
    var cand = vs.filter(function (v) { return new RegExp('^' + lang, 'i').test(v.lang || ''); });
    var pool = cand.length ? cand : vs;
    if (!pool.length) return null;
    for (var i = 0; i < pref.length; i++) {
      for (var j = 0; j < pool.length; j++) {
        var name = (pool[j].name || '') + ' ' + (pool[j].lang || '');
        if (name.indexOf(pref[i]) >= 0) return pool[j];
      }
    }
    return pool[0];
  }

  var voiceZh = null, voiceEn = null; /* 用户选定；null=自动 */
  function loadVoices() {
    voiceZh = voiceEn = null;
    try {
      var d = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      if (d.zh) { var f = allVoices().filter(function (v) { return voiceKey(v) === d.zh; })[0]; if (f) voiceZh = f; }
      if (d.en) { var f2 = allVoices().filter(function (v) { return voiceKey(v) === d.en; })[0]; if (f2) voiceEn = f2; }
    } catch (e) {}
  }
  function saveVoices() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        zh: voiceZh ? voiceKey(voiceZh) : '',
        en: voiceEn ? voiceKey(voiceEn) : ''
      }));
    } catch (e) {}
  }
  /* 读一段该用什么音色：所选与段语言同族则用所选；所选跨语言族且系统有该语言族音色时用默认，
     系统没有该语言族音色时仍用所选（保证有声）。 */
  function voiceFor(lang) {
    var user = (lang === 'en') ? voiceEn : voiceZh;
    if (user) {
      var ub = ((user.lang || '').split(/[-_]/)[0] || '').toLowerCase();
      if (ub === lang) return user;
      var dv = pickVoice(lang);
      return dv || user;
    }
    return pickVoice(lang);
  }

  var rateIdx = 1;
  var keepAlive = null;
  var activeEl = null;
  var IS_TOUCH = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  var liveUtts = [];

  function stopKeepAlive() { if (keepAlive) { clearInterval(keepAlive); keepAlive = null; } }
  function startKeepAlive() {
    stopKeepAlive();
    if (IS_TOUCH) return;
    keepAlive = setInterval(function () {
      var sp = window.speechSynthesis;
      if (document.visibilityState !== 'visible') return;
      if (sp.speaking && !sp.paused) { sp.pause(); sp.resume(); }
    }, 13000);
  }

  /* ---- 单一会话状态机（三个按钮共用，一次只播一个）---- */
  var sess = {
    chunks: flow, idx: 0, playing: false, lang: 'mix',
    activeUtt: null, lastEl: null, hiddenAt: 0, hideInterrupted: false,
    btn: null, stopEl: null, nowEl: null, progEl: null,
    zhBtn: null, enBtn: null
  };

  function setBtns() {
    if (sess.btn) {
      if (sess.chunks === flow) {
        sess.btn.innerHTML = sess.playing
          ? ICON_PAUSE + '<span class="tts-btn-text">暂停</span>'
          : ICON_PLAY + '<span class="tts-btn-text">' + (sess.idx >= sess.chunks.length ? '重读' : (sess.idx > 0 ? '续读' : '朗读全文')) + '</span>';
      } else {
        sess.btn.innerHTML = ICON_PLAY + '<span class="tts-btn-text">朗读全文</span>';
      }
    }
    if (sess.zhBtn) {
      sess.zhBtn.innerHTML = (sess.chunks === zhList && sess.playing)
        ? ICON_PAUSE + '<span class="tts-btn-text">暂停</span>'
        : ICON_PLAY + '<span class="tts-btn-text">读中文</span>';
    }
    if (sess.enBtn) {
      sess.enBtn.innerHTML = (sess.chunks === enList && sess.playing)
        ? ICON_PAUSE + '<span class="tts-btn-text">Pause</span>'
        : ICON_PLAY + '<span class="tts-btn-text">Read English</span>';
    }
  }

  function clearMark() {
    if (sess.lastEl) sess.lastEl.className = (sess.lastEl.className || '').replace(/\s*tts-active/g, '');
    sess.lastEl = null;
    if (activeEl === sess.lastEl) activeEl = null;
  }

  function markNow() {
    var c = sess.chunks[sess.idx];
    if (!c) return;
    if (sess.nowEl) sess.nowEl.textContent = c.text.length > 24 ? c.text.slice(0, 24) + '\u2026' : c.text;
    if (sess.progEl) sess.progEl.style.width = Math.round(((sess.idx + 1) / sess.chunks.length) * 100) + '%';
    if (c.el !== sess.lastEl) {
      clearMark();
      sess.lastEl = c.el;
      c.el.className = (c.el.className || '') + ' tts-active';
      activeEl = c.el;
      if ((sess.idx % 3 === 0)) {
        try {
          var r = c.el.getBoundingClientRect();
          if (r.bottom < 0 || r.top > (window.innerHeight || document.documentElement.clientHeight)) {
            c.el.scrollIntoView({ block: 'center', behavior: 'auto' });
          }
        } catch (e) {}
      }
    }
  }

  var stuckTimer = null;
  function clearStuck() { if (stuckTimer) { clearTimeout(stuckTimer); stuckTimer = null; } }

  function finish() {
    clearStuck();
    sess.playing = false;
    sess.activeUtt = null;
    stopKeepAlive();
    try { window.speechSynthesis.cancel(); } catch (e) {}
    clearMark();
    if (sess.nowEl) sess.nowEl.textContent = '已读完';
    if (sess.progEl) sess.progEl.style.width = '100%';
    setBtns();
    if (DEBUG) dbg('[done]\n');
  }

  function start(chunks, lang) {
    clearStuck();
    sess.chunks = chunks;
    sess.lang = lang;
    sess.idx = 0;
    sess.playing = true;
    sess.activeUtt = null;
    clearMark();
    if (sess.nowEl) sess.nowEl.textContent = '';
    if (sess.progEl) sess.progEl.style.width = '0%';
    setBtns();
    speakCurrent();
    startKeepAlive();
  }

  function pause() {
    if (!sess.playing) return;
    sess.playing = false;
    try { window.speechSynthesis.pause(); } catch (e) {}
    stopKeepAlive();
    setBtns();
  }

  function resume() {
    sess.playing = true;
    setBtns();
    if (IS_TOUCH) {
      sess.activeUtt = null;
      try { window.speechSynthesis.cancel(); } catch (e) {}
      setTimeout(function () { if (sess.playing) speakCurrent(); }, 60);
      return;
    }
    try { window.speechSynthesis.resume(); } catch (e) { sess.activeUtt = null; speakCurrent(); }
    startKeepAlive();
  }

  function stop() {
    clearStuck();
    sess.playing = false;
    sess.activeUtt = null;
    stopKeepAlive();
    try { window.speechSynthesis.cancel(); } catch (e) {}
    clearMark();
    if (sess.nowEl) sess.nowEl.textContent = '';
    if (sess.progEl) sess.progEl.style.width = '0%';
    setBtns();
  }

  function advance() {
    clearStuck();
    sess.idx++;
    if (sess.idx >= sess.chunks.length) { finish(); return; }
    setTimeout(function () { if (sess.playing) speakCurrent(); }, 120);
  }

  function speakCurrent() {
    clearStuck();
    if (sess.idx >= sess.chunks.length) { finish(); return; }
    if (sess.activeUtt) { dbg('[blocked dup idx=' + sess.idx + ']\n'); return; }
    var c = sess.chunks[sess.idx];
    var segLang = (sess.lang === 'mix') ? c.lang : sess.lang;
    var voice = voiceFor(segLang);
    var u = new window.SpeechSynthesisUtterance(c.text);
    u.lang = (voice && voice.lang) || (segLang === 'en' ? 'en-US' : 'zh-CN');
    if (voice) u.voice = voice;
    u.rate = RATES[rateIdx];
    u.pitch = 1;
    sess.activeUtt = u;
    liveUtts.push(u);
    if (liveUtts.length > 8) liveUtts.shift();
    dbg('speak idx=' + sess.idx + ' [' + segLang + '/' + (voice ? voice.name : 'auto') + '] ' + c.text.slice(0, 8) + (c.text.length > 8 ? '\u2026' : '') + '\n');
    u.onstart = function () { clearStuck(); };
    u.onend = function () {
      if (u !== sess.activeUtt) return;
      sess.activeUtt = null;
      if (!sess.playing) return;
      advance();
    };
    u.onerror = function (e) {
      if (u !== sess.activeUtt) return;
      sess.activeUtt = null;
      if (!sess.playing) return;
      if (e && (e.error === 'interrupted' || e.error === 'canceled')) return;
      advance();
    };
    markNow();
    setTimeout(function () {
      try { window.speechSynthesis.speak(u); } catch (e2) {}
    }, 0);
    var est = Math.max(6000, Math.min(30000, c.text.length * 90 + 4000));
    stuckTimer = setTimeout(function () {
      stuckTimer = null;
      if (u !== sess.activeUtt) return;
      sess.activeUtt = null;
      if (!sess.playing) return;
      sess.playing = false; try { window.speechSynthesis.cancel(); } catch (e2) {} sess.playing = true;
      advance();
    }, est);
  }

  /* ---- 构建 UI：
     [语速▾  中文音色▾  English 音色▾]
     [▶ 朗读全文 | ▓▓▓ | 停止]
     [▶ 读中文] [▶ Read English]
  ---- */
  var bar = document.createElement('div');
  bar.className = 'tts-bar';

  var ctlRow = document.createElement('div');
  ctlRow.className = 'tts-ctl-row';
  var speedOpts = RATES.map(function (r, i) {
    return '<option value="' + i + '"' + (i === rateIdx ? ' selected' : '') + '>' + r.toFixed(2).replace(/0$/, '') + '\u00d7</option>';
  }).join('');
  ctlRow.innerHTML =
    '<label class="tts-voice-label" for="ttsSpeedSel">\u901f\u7387 / Speed</label>' +
    '<select id="ttsSpeedSel" class="tts-voice tts-speed">' + speedOpts + '</select>' +
    '<label class="tts-voice-label" for="ttsZhVoiceSel">\u4e2d\u6587\u97f3\u8272</label>' +
    '<select id="ttsZhVoiceSel" class="tts-voice"></select>' +
    '<label class="tts-voice-label" for="ttsEnVoiceSel">English \u97f3\u8272</label>' +
    '<select id="ttsEnVoiceSel" class="tts-voice"></select>';
  bar.appendChild(ctlRow);

  var zhSel = ctlRow.querySelector('#ttsZhVoiceSel');
  var enSel = ctlRow.querySelector('#ttsEnVoiceSel');
  var speedSel = ctlRow.querySelector('#ttsSpeedSel');

  function fillVoiceSel(sel, lang) {
    var vs = allVoices();
    var pool = vs.filter(function (v) { return new RegExp('^' + lang, 'i').test(v.lang || ''); });
    var chosen = voiceFor(lang);
    var opts = '<option value="">\u81ea\u52a8 / Auto</option>';
    if (!pool.length) {
      opts += '<option value="" disabled>\u8bed\u97f3\u52a0\u8f7d\u4e2d\u2026</option>';
    } else {
      pool.forEach(function (v) {
        opts += '<option value="' + encodeURIComponent(voiceKey(v)) + '"' +
          (chosen && voiceKey(v) === voiceKey(chosen) ? ' selected' : '') + '>' + v.name + '</option>';
      });
    }
    sel.innerHTML = opts;
  }

  loadVoices();
  fillVoiceSel(zhSel, 'zh');
  fillVoiceSel(enSel, 'en');

  /* Chrome 首次访问时 getVoices() 常返回空且 voiceschanged 事件不可靠（懒加载不触发）；
     短轮询兜底：每 400ms 复查一次，最多 8 秒，一旦拿到音色立即填充并停止轮询。
     这样控制条首帧就有"语音加载中…"占位，2 秒内（通常远快于事件驱动）音色列表就绪。 */
  var voicePoll = 0;
  var pollTimer = setInterval(function () {
    voicePoll++;
    var vs = allVoices();
    if (vs.length || voicePoll >= 20) {
      clearInterval(pollTimer);
      loadVoices();
      fillVoiceSel(zhSel, 'zh');
      fillVoiceSel(enSel, 'en');
    }
  }, 400);

  zhSel.addEventListener('change', function () {
    var v = decodeURIComponent(zhSel.value);
    voiceZh = v ? allVoices().filter(function (x) { return voiceKey(x) === v; })[0] || null : null;
    saveVoices();
  });
  enSel.addEventListener('change', function () {
    var v = decodeURIComponent(enSel.value);
    voiceEn = v ? allVoices().filter(function (x) { return voiceKey(x) === v; })[0] || null : null;
    saveVoices();
  });
  speedSel.addEventListener('change', function () {
    rateIdx = parseInt(speedSel.value, 10);
    if (sess.playing) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
      setTimeout(function () { if (sess.playing) speakCurrent(); }, 60);
    }
  });

  /* Chrome 没有神经音色时给一行提示 */
  var hasNeural = allVoices().some(function (v) { return /Online \(Natural\)/i.test(v.name || ''); });
  if (!hasNeural) {
    var hint = document.createElement('div');
    hint.className = 'tts-voice-hint';
    hint.textContent = '\u97f3\u8272\u8f83\u5c11\uff1f\u7528 Edge \u6253\u5f00\u672c\u9875\u53ef\u9009\u5728\u7ebf\u795e\u7ecf\u97f3\u8272\uff08\u66f4\u81ea\u7136\uff09';
    hint.style.cssText = 'font-size:12px;color:#8a6d3b;margin-top:4px;line-height:1.4;';
    bar.appendChild(hint);
  }

  if (typeof window.speechSynthesis.onvoiceschanged !== 'undefined') {
    window.speechSynthesis.onvoiceschanged = function () {
      loadVoices();
      fillVoiceSel(zhSel, 'zh');
      fillVoiceSel(enSel, 'en');
      hasNeural = allVoices().some(function (v) { return /Online \(Natural\)/i.test(v.name || ''); });
      var h = bar.querySelector('.tts-voice-hint');
      if (h && hasNeural) bar.removeChild(h);
      else if (!h && !hasNeural) {
        var hint2 = document.createElement('div');
        hint2.className = 'tts-voice-hint';
        hint2.textContent = '\u97f3\u8272\u8f83\u5c11\uff1f\u7528 Edge \u6253\u5f00\u672c\u9875\u53ef\u9009\u5728\u7ebf\u795e\u7ecf\u97f3\u8272\uff08\u66f4\u81ea\u7136\uff09';
        hint2.style.cssText = 'font-size:12px;color:#8a6d3b;margin-top:4px;line-height:1.4;';
        bar.appendChild(hint2);
      }
    };
  }

  /* 主按钮行：顺序读 + 进度条（首帧即渲染，不依赖 voices 是否就绪） */
  var mainRow = document.createElement('div');
  mainRow.className = 'tts-btn-group tts-main-row';
  mainRow.innerHTML =
    '<button type="button" class="tts-btn tts-main" aria-label="\u6709\u58f0\u9605\u8bfb\uff0c\u6309\u987a\u5e8f\u81ea\u52a8\u5207\u6362\u4e2d\u82f1\u6587\u97f3\u8272">' + ICON_PLAY +
    '<span class="tts-btn-text">\u6709\u58f0\u9605\u8bfb</span></button>' +
    '<span class="tts-prog"><i></i></span>' +
    '<button type="button" class="tts-stop">\u505c\u6b62</button>' +
    '<span class="tts-now"></span>';
  bar.appendChild(mainRow);
  sess.btn = mainRow.querySelector('.tts-btn');
  sess.stopEl = mainRow.querySelector('.tts-stop');
  sess.nowEl = mainRow.querySelector('.tts-now');
  sess.progEl = mainRow.querySelector('.tts-prog i');

  /* 副按钮行：读中文 / Read English（段收集在页面加载时同步完成，不依赖 voices，首帧即可显示） */
  var subRow = document.createElement('div');
  subRow.className = 'tts-btn-group tts-sub-row';
  if (zhList.length) {
    var zhBtn = document.createElement('button');
    zhBtn.type = 'button';
    zhBtn.className = 'tts-btn tts-zh';
    zhBtn.setAttribute('aria-label', '\u53ea\u8bfb\u4e2d\u6587\u6bb5\u843d');
    zhBtn.innerHTML = ICON_PLAY + '<span class="tts-btn-text">\u8bfb\u4e2d\u6587</span>';
    subRow.appendChild(zhBtn);
    sess.zhBtn = zhBtn;
  }
  if (enList.length) {
    var enBtn = document.createElement('button');
    enBtn.type = 'button';
    enBtn.className = 'tts-btn tts-en';
    enBtn.setAttribute('aria-label', 'read English passages only');
    enBtn.innerHTML = ICON_PLAY + '<span class="tts-btn-text">Read English</span>';
    subRow.appendChild(enBtn);
    sess.enBtn = enBtn;
  }
  if (subRow.children.length) bar.appendChild(subRow);

  /* 主按钮：顺序读（中英自动切声）；暂停/续读/重读 */
  sess.btn.addEventListener('click', function () {
    if (sess.chunks !== flow) { stop(); start(flow, 'mix'); return; }
    if (sess.playing) { pause(); return; }
    if (sess.idx > 0) { resume(); return; }
    start(flow, 'mix');
  });
  sess.stopEl.addEventListener('click', stop);

  if (sess.zhBtn) sess.zhBtn.addEventListener('click', function () {
    if (!zhList.length) return;
    if (sess.chunks === zhList) {
      if (sess.playing) { pause(); }
      else if (sess.idx > 0) { resume(); }
      else { start(zhList, 'zh'); }
      return;
    }
    start(zhList, 'zh');
  });
  if (sess.enBtn) sess.enBtn.addEventListener('click', function () {
    if (!enList.length) return;
    if (sess.chunks === enList) {
      if (sess.playing) { pause(); }
      else if (sess.idx > 0) { resume(); }
      else { start(enList, 'en'); }
      return;
    }
    start(enList, 'en');
  });

  /* 息屏/切后台后续读（沿用旧守卫：先隐后显、<400ms 抖动不重读） */
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') {
      if (sess.playing) { sess.hiddenAt = Date.now(); sess.hideInterrupted = true; }
      return;
    }
    if (sess.hideInterrupted && sess.playing && !window.speechSynthesis.speaking) {
      sess.hideInterrupted = false;
      if (sess.hiddenAt && (Date.now() - sess.hiddenAt) < 400) return;
      try { window.speechSynthesis.cancel(); } catch (e) {}
      setTimeout(function () { if (sess.playing) speakCurrent(); }, 60);
    }
  });

  if (content.parentNode) content.parentNode.insertBefore(bar, content);
  else return;

  setBtns();

  window.addEventListener('beforeunload', function () {
    try { window.speechSynthesis.cancel(); } catch (e) {}
  });
})();
