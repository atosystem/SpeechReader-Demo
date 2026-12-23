/* SpeechReader-Demo page script. Apache License 2.0 (LICENSE).
 * Every example has two layers: a plain default view (the recordings, the task, the result) and "Under the hood"
 * (comparisons across settings and AIs, the SpectroText and its changes, reasoning, prompts, scores, spectrograms),
 * closed until it is opened for an example (2026-12-07: no page-wide switch, user). Each section is a master-detail view: the selected example on the left, the list of examples on the
 * right (a chip row on narrow screens). Data come from data/*.js (window.SR.*); grid cells, full reasoning and documents
 * load on demand from data/cells/<slot>.js and data/full/<key>.js. No fetch, so the page also works from file://.
 * URL hash: #<section>/<example>, e.g. #editing/emotion-sad.
 */
(function () {
  'use strict';
  var SR = window.SR = window.SR || {};
  var LLMS = (SR.site && SR.site.llms) || [];
  var NAMES = {};
  LLMS.forEach(function (l) { NAMES[l.key] = l.name; });
  var KEYS = LLMS.map(function (l) { return l.key; });
  var SHORT = {deepseek: 'DeepSeek', mimo: 'MiMo', glm: 'GLM', kimi: 'Kimi', astra: 'Astra'};
  var SETLAB = {zero: 'Zero-shot', sheet: '+ decoder sheet', skill: '+ skill', fewshot: '+ few-shot'};
  var SETSHORT = {zero: '0-shot', sheet: '+ sheet', skill: '+ skill', fewshot: '+ few-shot'};
  var MD = {};
  var TECH = false;  // expert layers start closed (the page-wide "Technical details" switch was removed, user 2026-12-07)
  var AI_TIP = 'A large language model that reads and writes only text: it sees the text version of the recording, never the audio.';

  // ------------------------------------------------------------------------------------------- DOM helpers
  function el(tag, attrs) {
    var e = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'text') e.textContent = v;
        else if (k === 'cls') e.className = v;
        else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(e, x); }); return; }
    e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  function fmt(x, nd) {
    if (x === null || x === undefined) return '–';
    return typeof x === 'number' ? x.toFixed(nd === undefined ? 2 : nd) : String(x);
  }
  function num(n) { return Number(n).toLocaleString('en-US'); }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
  function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

  // ------------------------------------------------------------------------------------------- audio
  document.addEventListener('play', function (e) {  // one player at a time
    var all = document.getElementsByTagName('audio');
    for (var i = 0; i < all.length; i++) if (all[i] !== e.target) all[i].pause();
  }, true);
  function player(label, a, o) {
    o = o || {};
    return el('div', {cls: 'pl' + (o.cls ? ' ' + o.cls : '')},
      el('span', {cls: 'lab', title: o.title || label}, label),
      el('audio', {controls: true, preload: 'none', src: a.src, 'aria-label': label}),
      o.small ? el('span', {cls: 'src', text: o.small}) : null);  // 2026-12-07: the source dataset under the player
  }
  function audioOf(p) { return p ? p.querySelector('audio') : null; }
  function seekPlay(au, t) {
    function go() {
      try { au.currentTime = Math.max(0, t); } catch (e) { /* not seekable yet */ }
      var p = au.play();
      if (p && p.catch) p.catch(function () {});
    }
    if (au.readyState >= 1) { go(); return; }
    au.addEventListener('loadedmetadata', function h() { au.removeEventListener('loadedmetadata', h); go(); });
    au.preload = 'auto';
    au.load();
  }

  // ------------------------------------------------------------------------------------------- on-demand texts
  SR._full = {}; SR._wait = {};
  SR.got = function (key, text) {
    SR._full[key] = text;
    (SR._wait[key] || []).forEach(function (cb) { cb(text); });
    delete SR._wait[key];
  };
  function loadScript(src, onerror) {
    var s = document.createElement('script');
    s.src = src;
    s.onerror = onerror;
    document.body.appendChild(s);
  }
  function loadFull(key, cb) {
    if (Object.prototype.hasOwnProperty.call(SR._full, key)) { cb(SR._full[key]); return; }
    if (SR._wait[key]) { SR._wait[key].push(cb); return; }
    SR._wait[key] = [cb];
    loadScript('data/full/' + encodeURIComponent(key) + '.js', function () {
      (SR._wait[key] || []).forEach(function (f) { f(null); }); delete SR._wait[key];
    });
  }
  SR._cells = {}; SR._cellWait = {};
  SR.gotCells = function (slot, cells) {
    SR._cells[slot] = cells;
    (SR._cellWait[slot] || []).forEach(function (cb) { cb(cells); });
    delete SR._cellWait[slot];
  };
  function loadCells(slot, cb) {
    if (SR._cells[slot]) { cb(SR._cells[slot]); return; }
    if (SR._cellWait[slot]) { SR._cellWait[slot].push(cb); return; }
    SR._cellWait[slot] = [cb];
    loadScript('data/cells/' + encodeURIComponent(slot) + '.js', function () {
      (SR._cellWait[slot] || []).forEach(function (f) { f(null); }); delete SR._cellWait[slot];
    });
  }

  // ------------------------------------------------------------------------------------------- SpectroText view
  function timings(text) {
    var out = [], t = 0;
    text.split('\n').forEach(function (line, i) {
      var tok = line.split('#')[0].trim().split(/\s+/);
      if (tok.length >= 2 && /^\d+$/.test(tok[0])) { var d = +tok[0]; out.push([i, t, t + d]); t += d; }
    });
    return out;
  }
  // the SpectroText with the current line highlighted while any of the given players plays; the nearest scrolling
  // box follows the highlight
  function stView(text, players) {
    var pre = el('pre', {cls: 'st'});
    var spans = text.split('\n').map(function (line) {
      var s = el('span', {cls: line.charAt(0) === '@' || line.charAt(0) === '#' ? 'hd' : null}, line || ' ');
      pre.appendChild(s);
      return s;
    });
    var tm = timings(text), cur = null;
    function at(ms) {
      var lo = 0, hi = tm.length - 1;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (tm[mid][2] <= ms) lo = mid + 1; else if (tm[mid][1] > ms) hi = mid - 1; else return tm[mid][0];
      }
      return null;
    }
    function show(i) {
      if (i === cur || !pre.isConnected) return;
      if (cur !== null) spans[cur].classList.remove('cur');
      cur = i;
      if (i === null) return;
      var s = spans[i], box = pre.parentElement;
      s.classList.add('cur');
      if (box && box.clientHeight) {
        var top = s.offsetTop - box.offsetTop;
        if (top < box.scrollTop + 16 || top > box.scrollTop + box.clientHeight - 32) box.scrollTop = Math.max(0, top - box.clientHeight / 3);
      }
    }
    players.forEach(function (au) {
      if (!au) return;
      var raf = null;
      function tick() { show(at(au.currentTime * 1000)); if (!au.paused) raf = requestAnimationFrame(tick); }
      au.addEventListener('play', tick);
      au.addEventListener('seeked', function () { show(at(au.currentTime * 1000)); });
      au.addEventListener('pause', function () { if (raf) cancelAnimationFrame(raf); });
      au.addEventListener('ended', function () { show(null); });
    });
    return pre;
  }

  // ------------------------------------------------------------------------------------------- spectrograms
  // image rows are evenly spaced on the (Slaney) mel scale from 0 to fmax
  function melFrac(f) {
    function mel(x) { return x < 1000 ? x * 3 / 200 : 15 + 27 * Math.log(x / 1000) / Math.log(6.4); }
    return mel(f) / mel(((SR.site && SR.site.spec) || {}).fmax || 8000);
  }
  // a playhead on the image while its audio plays; the button shows play / pause
  function linkHead(au, ph, btn, dur) {
    var raf = null;
    function pos() {
      var d = au.duration || dur;
      ph.style.left = (100 * Math.min(1, au.currentTime / d)).toFixed(2) + '%';
      ph.style.opacity = au.currentTime > 0 && !au.ended ? '1' : '0';
    }
    function tick() { if (!ph.isConnected) return; pos(); if (!au.paused) raf = requestAnimationFrame(tick); }
    au.addEventListener('play', function () { btn.textContent = '❚❚'; cancelAnimationFrame(raf); tick(); });
    function stop() { btn.textContent = '▶'; cancelAnimationFrame(raf); if (ph.isConnected) pos(); }
    au.addEventListener('pause', stop);
    au.addEventListener('ended', stop);
    au.addEventListener('seeked', function () { if (ph.isConnected) pos(); });
  }
  // a stack of spectrograms on one time scale; rows = [{label, a: audio object (with .spec), audio: its <audio> or null}]
  function specView(rows) {
    var P = (SR.site && SR.site.spec) || {};
    var maxDur = Math.max.apply(null, rows.map(function (r) { return r.a.seconds; }));
    var stack = el('div', {cls: 'spec-stack', style: 'max-width:' + Math.ceil(34 + maxDur * 100) + 'px'});
    rows.forEach(function (r) {
      var au = r.audio || el('audio', {preload: 'none', src: r.a.src});
      var btn = el('button', {type: 'button', cls: 'sp-play', title: 'Play or pause', 'aria-label': 'Play ' + r.label}, '▶');
      var lab = el('div', {cls: 'spec-lab'}, btn, r.label, el('small', {text: (r.a.sr / 1000) + ' kHz · ' + fmt(r.a.seconds, 1) + ' s'}));
      if (!r.audio) lab.appendChild(au);
      var y = el('div', {cls: 'spec-y'});
      [[0, '0'], [1000, '1k'], [2000, '2k'], [4000, '4k'], [8000, '8k']].forEach(function (t) {
        y.appendChild(el('span', {style: 'bottom:' + (100 * melFrac(t[0])).toFixed(1) + '%', text: t[1]}));
      });
      var img = el('img', {src: r.a.spec.src, loading: 'lazy', width: String(r.a.spec.w / 2), height: String(r.a.spec.h / 2),
        alt: 'Spectrogram of ' + r.label, draggable: 'false'});
      var ph = el('div', {cls: 'ph'});
      var wrap = el('div', {cls: 'spec-img', style: 'width:' + (100 * r.a.seconds / maxDur).toFixed(2) + '%',
        title: 'Click to play from here'}, img, ph);
      linkHead(au, ph, btn, r.a.seconds);
      wrap.addEventListener('click', function (ev) {
        var b = wrap.getBoundingClientRect();
        seekPlay(au, (ev.clientX - b.left) / b.width * (au.duration || r.a.seconds));
      });
      btn.addEventListener('click', function () { if (au.paused) seekPlay(au, au.ended ? 0 : au.currentTime); else au.pause(); });
      stack.appendChild(el('div', {cls: 'spec-row'}, lab, el('div', {cls: 'spec-fig'}, y, el('div', null, wrap))));
    });
    var ax = el('div', {cls: 'ax'}), step = maxDur > 8 ? 2 : 1;
    for (var s = 0; s <= maxDur + 1e-6; s += step) {
      ax.appendChild(el('span', {cls: s === 0 ? 'first' : null, style: 'left:' + (100 * s / maxDur).toFixed(2) + '%',
        text: s === 0 ? '0 s' : String(s)}));
    }
    stack.appendChild(el('div', {cls: 'spec-x'}, el('div'), ax));
    var grad = 'linear-gradient(to right,' + (P.stops || ['#ffffff', '#0d366b']).join(',') + ')';
    return [stack, el('div', {cls: 'spec-key'}, 'quiet', el('span', {cls: 'grad', style: 'background:' + grad}), 'loud',
      el('span', {text: '· log-mel spectrogram, 0–' + ((P.fmax || 8000) / 1000) + ' kHz, ' + P.db_lo + ' to +' + P.db_hi +
        ' dB on every image; the rows share one time scale; click an image to play from that point'}))];
  }

  // ------------------------------------------------------------------------------------------- diff, texts
  function marked(s, spans) {
    var out = [], pos = 0;
    (spans || []).forEach(function (sp) {
      if (sp[0] > pos) out.push(s.slice(pos, sp[0]));
      out.push(el('mark', {text: s.slice(sp[0], sp[1])}));
      pos = sp[1];
    });
    if (pos < s.length) out.push(s.slice(pos));
    if (!out.length) out.push(' ');
    return out;
  }
  function diffView(d) {
    var box = el('div', {cls: 'diff'});
    d.rows.forEach(function (r) {
      if (r.t === 'ctx') box.appendChild(el('div', {cls: 'ctx'}, r.s || ' '));
      else if (r.t === 'skip') box.appendChild(el('div', {cls: 'skip'}, '⋯ ' + num(r.n) + ' unchanged line' + (r.n === 1 ? '' : 's')));
      else if (r.t === 'del') box.appendChild(el('div', {cls: 'del'}, r.s || ' '));
      else if (r.t === 'add') box.appendChild(el('div', {cls: 'add'}, r.s || ' '));
      else {
        box.appendChild(el('div', {cls: 'del'}, marked(r.a, r.ha)));
        box.appendChild(el('div', {cls: 'add'}, marked(r.b, r.hb)));
      }
    });
    return box;
  }
  function diffStats(st) {
    var parts = [];
    if (st.changed) parts.push(num(st.changed) + ' changed');
    if (st.added) parts.push(num(st.added) + ' added');
    if (st.removed) parts.push(num(st.removed) + ' removed');
    if (!parts.length) parts.push('no line changed');
    return parts.join(' · ') + ' · ' + num(st.unchanged) + ' unchanged lines';
  }
  function changesView(d, emptyText, what) {
    if (!d.stats.changed && !d.stats.added && !d.stats.removed && emptyText) return el('p', {cls: 'dstats', text: emptyText});
    return [el('p', {cls: 'dstats', text: (what ? what + ': ' : '') + diffStats(d.stats)}), diffView(d)];
  }
  function reasoningView(rs, llm) {
    if (!rs) return el('p', {cls: 'nore', text: (NAMES[llm] || 'This LLM') + '’s API returns no reasoning text, so none was stored.'});
    var pre = el('pre', {cls: 'reason'}, rs.excerpt + (rs.cut ? ' […]' : ''));
    var box = [pre];
    if (rs.cut && rs.full) {
      var b = el('button', {cls: 'btn', type: 'button', text: 'Show all ' + num(rs.chars) + ' characters'});
      b.addEventListener('click', function () {
        b.disabled = true; b.textContent = 'Loading…';
        loadFull(rs.full.key, function (t) {
          if (t === null) { b.textContent = 'Could not load the full text.'; return; }
          pre.textContent = t; b.remove();
        });
      });
      box.push(b);
    }
    return box;
  }
  function docLine(d, label) {
    var line = el('div', {cls: 'docline'});
    var rel = SR.site.links.release;
    line.appendChild(document.createTextNode(label + ' '));
    if (d.release_path && rel && rel !== '#') {
      line.appendChild(el('a', {href: rel.replace(/\/$/, '') + '/blob/main/' + d.release_path, target: '_blank', rel: 'noopener', text: d.release_path}));
    } else if (d.release_path) {
      line.appendChild(el('code', {text: d.release_path}));
    } else {
      line.appendChild(el('b', {text: d.title || d.name.replace(/_/g, ' ')}));
    }
    line.appendChild(document.createTextNode(' · ' + num(d.chars) + ' characters'));
    var pre = el('pre', {cls: 'txt wrap', hidden: true});
    var b = el('button', {cls: 'btn', type: 'button', text: 'Show'});
    b.addEventListener('click', function () {
      if (!pre.hidden) { pre.hidden = true; b.textContent = 'Show'; return; }
      b.textContent = 'Loading…';
      loadFull(d.key, function (t) {
        pre.textContent = t === null ? 'Could not load the document.' : t;
        pre.hidden = false; b.textContent = 'Hide';
      });
    });
    line.appendChild(b);
    return [line, pre];
  }
  var DOC_NOTE = 'Documents: the cleaned Release versions (the runs read them before 21 internal labels were removed).';
  function promptNote(how, llm) {
    if (!how || how === 'logged') return 'Logged prompt. ' + DOC_NOTE;
    if (/hash/.test(how)) return 'Rebuilt with the evaluation’s builder; matches the logged request hash. ' + DOC_NOTE;
    return (NAMES[llm] || '') + ': not logged; rebuilt and identical to DeepSeek-V4-Pro’s logged prompt. ' + DOC_NOTE;
  }
  function promptView(p, note, extra) {
    return [
      el('div', {cls: 'who2', text: 'system'}), el('pre', {cls: 'txt wrap', text: p.system}),
      el('div', {cls: 'who2', text: 'user'}), el('pre', {cls: 'txt', text: '# Syntax document'}),
      docLine(p.doc, 'Document:'),
      p.doc2 ? docLine(p.doc2, 'Followed by:') : null,
      p.examples ? docLine({key: p.examples.key, title: p.examples.title, chars: p.examples.chars, name: 'examples'}, 'Examples:') : null,
      el('pre', {cls: 'txt', text: p.rest}),
      extra || null,
      el('p', {cls: 'caption', text: note || ''})];
  }
  function answerView(text) { return el('pre', {cls: 'txt', text: text}); }
  function scoresTable(rows) {
    var t = el('table', {cls: 'plain'}, el('tr', null, el('th', {text: 'score'}), el('th', {text: 'value'}), el('th', {text: 'what it measures'})));
    rows.forEach(function (r) { t.appendChild(el('tr', null, el('td', {text: r[0]}), el('td', null, el('b', {text: r[1]})), el('td', {text: r[2]}))); });
    return t;
  }

  // ------------------------------------------------------------------------------------------- tabs, layers, layout
  // tabs with a fixed-height body that scrolls inside; contents render on first view; start = the tab shown first
  function tabsPanel(defs, info, start, onShow) {
    var wrap = el('div', {cls: 'tabs'});
    var bar = el('div', {cls: 'tabbar', role: 'tablist'});
    var body = el('div', {cls: 'tabbody', role: 'tabpanel', tabindex: '0'});
    var btns = [], cache = {};
    function show(i) {
      btns.forEach(function (b, j) { b.setAttribute('aria-selected', j === i ? 'true' : 'false'); b.tabIndex = j === i ? 0 : -1; });
      body.innerHTML = '';
      body.className = 'tabbody' + (defs[i].cls ? ' ' + defs[i].cls : '');
      if (!cache[i]) cache[i] = defs[i].render();
      add(body, cache[i]);
      body.scrollTop = 0;
      if (onShow) onShow(i);
    }
    defs.forEach(function (d, i) {
      var b = el('button', {type: 'button', role: 'tab', 'aria-selected': 'false', onclick: function () { show(i); }}, d.label);
      b.addEventListener('keydown', function (ev) {
        var j = ev.key === 'ArrowRight' ? (i + 1) % defs.length : ev.key === 'ArrowLeft' ? (i + defs.length - 1) % defs.length : null;
        if (j !== null) { ev.preventDefault(); show(j); btns[j].focus(); }
      });
      btns.push(b); bar.appendChild(b);
    });
    if (info) bar.appendChild(el('span', {cls: 'info', text: info}));
    wrap.appendChild(bar); wrap.appendChild(body);
    show(Math.max(0, Math.min(start || 0, defs.length - 1)));
    return wrap;
  }
  // the expert layer of one example: closed unless the page-wide switch is on
  function xpLayer(body, hint) {
    var d = el('details', {cls: 'xp'}, el('summary', null, el('span', {text: 'Under the hood'}),
      hint ? el('span', {cls: 'xp-h', text: hint}) : null), el('div', {cls: 'xp-body'}, body));
    d.open = TECH;
    d.addEventListener('toggle', function () { syncXp(d.closest('.md-detail')); });
    return d;
  }
  function syncXp(detail) {  // an example whose expert layer is open: class xp-open (its chat box gets shorter)
    if (detail) detail.classList.toggle('xp-open', !!detail.querySelector('details.xp[open]'));
  }
  function head(eyebrow, title, extra) {
    return [el('div', {cls: 'eyebrow', text: eyebrow}), title ? el('div', {cls: 'title', text: title}) : null, extra || null];
  }
  function card(cls, children, attrs) {
    var c = el('div', attrs || null, children);
    c.className = 'card' + (cls ? ' ' + cls : '');
    return c;
  }
  function flow(cols, cls) {
    var f = el('div', {cls: 'flow' + (cls ? ' ' + cls : '')});
    cols.forEach(function (c, i) {
      if (i) f.appendChild(el('div', {cls: 'arrow', 'aria-hidden': 'true'}, el('span', {text: '→'})));
      f.appendChild(c);
    });
    return f;
  }
  function cap1(text, tip) { return el('div', {cls: 'cap', text: text, title: tip || null}); }
  // master-detail: entries = [{id, group, label, badge, sub, render}]; the detail of the selected entry on the left
  function masterDetail(sectionId, entries) {
    var host = document.getElementById('md-' + sectionId);
    if (!host || !entries.length) return;
    var detail = el('div', {cls: 'md-detail'});
    var list = el('nav', {cls: 'md-list', 'aria-label': 'Examples'});
    var buttons = [], lastGroup = null, cur = -1;
    function select(i, setHash) {
      if (i === cur) return;
      if (cur >= 0) buttons[cur].setAttribute('aria-current', 'false');
      cur = i;
      buttons[i].setAttribute('aria-current', 'true');
      detail.querySelectorAll('audio').forEach(function (a) { a.pause(); });
      detail.innerHTML = '';
      add(detail, entries[i].render());
      syncXp(detail);
      detail.setAttribute('data-entry', entries[i].id);
      if (setHash && history.replaceState) history.replaceState(null, '', '#' + sectionId + '/' + entries[i].id);
      reveal(i);
    }
    // scroll the list (vertical list or chip row) only if the selected entry is out of view; keep its group label in view
    function reveal(i) {
      var b = buttons[i], t = b.previousElementSibling && b.previousElementSibling.classList.contains('grp') ? b.previousElementSibling : b;
      var lr = list.getBoundingClientRect(), tr = t.getBoundingClientRect(), br = b.getBoundingClientRect();
      if (list.scrollWidth > list.clientWidth + 4 && (tr.left < lr.left || br.right > lr.right))
        list.scrollLeft = Math.max(0, list.scrollLeft + tr.left - lr.left - 8);
      if (list.scrollHeight > list.clientHeight + 4 && (tr.top < lr.top || br.bottom > lr.bottom))
        list.scrollTop = Math.max(0, list.scrollTop + tr.top - lr.top - 8);
    }
    entries.forEach(function (e, i) {
      if (e.group && e.group !== lastGroup) { list.appendChild(el('div', {cls: 'grp', text: e.group})); lastGroup = e.group; }
      var b = el('button', {type: 'button', cls: 'entry', 'aria-current': 'false', 'data-id': e.id, title: e.title || e.label},
        el('span', {cls: 'lb', text: e.label}), el('span', {cls: 'bd', text: e.badge || ''}),
        e.sub ? el('span', {cls: 'sb', text: e.sub}) : null);
      b.addEventListener('click', function () { select(i, true); });
      b.addEventListener('keydown', function (ev) {
        var j = (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') ? Math.min(i + 1, entries.length - 1)
          : (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') ? Math.max(i - 1, 0) : null;
        if (j !== null) { ev.preventDefault(); select(j, true); buttons[j].focus(); }
      });
      buttons.push(b); list.appendChild(b);
    });
    host.appendChild(detail);
    host.appendChild(list);
    select(0, false);
    MD[sectionId] = {select: select, ids: entries.map(function (e) { return e.id; })};
  }
  function uniqueIds(entries) {
    var seen = {};
    entries.forEach(function (e) {
      var id = e.id, n = 2;
      while (seen[id]) { id = e.id + '-' + n; n++; }
      seen[id] = true; e.id = id;
    });
    return entries;
  }

  // ------------------------------------------------------------------------------------------- header
  function renderLinks() {
    var box = document.getElementById('links');
    if (!box || !SR.site) return;
    var L = SR.site.links;
    // 2026-12-23 (user): the paper (arXiv) link only (was Paper, Release, Dev, Weights)
    [['Paper', L.paper]].forEach(function (x) {
      box.appendChild(el('a', {href: x[1], cls: x[1] === '#' ? 'todo' : null, text: x[0]}));
    });
    var p = document.getElementById('paper-link');
    if (p) p.setAttribute('href', L.paper || '#');
  }

  // ------------------------------------------------------------------------------------------- reconstruction
  var SRC_PLAIN = {'LibriTTS-R test-clean': ['Audiobook', 'Audiobook'],
    'LibriTTS-R test-other': ['Audiobook, a harder recording', 'Audiobook (harder)'],
    'VoxPopuli': ['European Parliament speech', 'Parliament speech'], 'Common Voice': ['Volunteer recording', 'Volunteer recording']};
  function renderRecon() {
    if (!SR.recon) return;
    masterDetail('reconstruction', uniqueIds(SR.recon.map(function (x, i) {
      var src = ['Example ' + (i + 1), 'Example ' + (i + 1)];  // 2026-12-07 (user): numbered, not described (was SRC_PLAIN)
      return {id: slug(x.slot.replace(/^recon_/, '')), label: src[1], badge: fmt(x.input.seconds, 1) + ' s', sub: x.transcript,
        title: x.set + ': ' + x.transcript, render: function () {
          var pIn = player('Original recording', x.input, {title: 'The recording given to SpeechReader (' + x.set + ')', small: x.source});
          var pOut = player('Rebuilt from the text', x.output, {title: 'SpeechReader wrote the recording as text, then turned that text back into speech'});
          var m = x.metrics;
          var tabs = tabsPanel([
            {label: 'Spectrograms', render: function () {
              return specView([{label: 'Original recording', a: x.input, audio: audioOf(pIn)}, {label: 'Rebuilt from the text', a: x.output, audio: audioOf(pOut)}]);
            }},
            {label: 'SpectroText', cls: 'stbox', render: function () {
              return [el('p', {cls: 'caption', text: 'The text both recordings share: one line per speech sound with its duration (ms), phone, pitch f0 (Hz), loudness L and formants F; # marks a word. The line under way is marked while either recording plays.'}),
                stView(x.text, [audioOf(pIn), audioOf(pOut)])];
            }},
            {label: 'Scores', render: function () {
              return scoresTable([
                ['UTMOS', fmt(m.utmos), 'predicted naturalness of the rebuilt speech, 1 (bad) to 5 (excellent)'],
                ['speaker similarity', fmt(m.sim), 'WavLM-ECAPA cosine similarity of the two voices (1 = the same)'],
                ['Whisper word errors', m.word_errors + ' of ' + m.ref_words, 'Whisper hears: “' + m.whisper + '”'],
                ['PESQ', fmt(m.pesq), 'perceptual quality against the recording, 1 to 4.5'],
                ['ESTOI', fmt(m.estoi), 'intelligibility against the recording, 0 to 1']]);
            }}
          ], x.set);
          return [head(src[0] + (x.category ? ' · ' + x.category : ''), '“' + x.transcript + '”'),
            flow([card(null, pIn), card(null, pOut)], 'two'),
            el('p', {cls: 'caption', text: 'The rebuilt speech is made from the text alone: the words, the voice and the way of speaking come back.'}),
            xpLayer(tabs, 'spectrograms, the text, scores')];
        }};
    })));
  }

  // ------------------------------------------------------------------------------------------- understanding
  var TASK_PLAIN = {gender_prediction: 'Gender', age_prediction: 'Age', accent_identification: 'Accent'};
  function choiceText(x, letter) {  // an empty MMSU option reads "None", as in the benchmark's prompt
    var c = x.choices[letter];
    return c === null || c === undefined ? 'None' : c;
  }
  function renderUnderstanding() {
    if (!SR.understanding) return;
    masterDetail('understanding', uniqueIds(SR.understanding.map(function (x) {
      var nRight = KEYS.filter(function (k) { return x.tabs[k].correct; }).length;
      var task = TASK_PLAIN[x.task] || x.task_title;
      return {id: slug(x.task_title.replace(/ (prediction|identification)$/i, '')), label: task, badge: nRight + '/5 AIs right',
        sub: x.choices[x.gold], title: x.question + ' (' + nRight + ' of the 5 AIs answered right)',
        render: function () {
          var pl = player('Recording', x.audio, {title: 'A Common Voice clip, as the MMSU benchmark gives it', small: x.source});
          var ansCard = card('anscard');
          var sel = el('div', {cls: 'sel aisel'}), buttons = {};
          var xpHost = el('div'), tabState = {i: 0};
          function selectLLM(k) {
            KEYS.forEach(function (j) { buttons[j].setAttribute('aria-pressed', j === k ? 'true' : 'false'); });
            var tb = x.tabs[k];
            ansCard.innerHTML = '';
            add(ansCard, [cap1('A text-only AI answered', AI_TIP),
              el('div', {cls: 'big'}, (tb.letter || '–') + ' · ' + (tb.letter ? choiceText(x, tb.letter) : 'no answer')),
              el('div', {cls: 'outcome ' + (tb.correct ? 'ok' : 'bad'), text: tb.correct ? '✓ correct' : '✗ not correct'}),
              el('div', {cls: 'byline', text: NAMES[k]})]);
            xpHost.innerHTML = '';
            xpHost.appendChild(tabsPanel([
              {label: 'Reasoning', render: function () { return reasoningView(tb.reasoning, k); }},
              {label: 'Answer', render: function () { return answerView(tb.answer); }},
              {label: 'Prompt', render: function () { return promptView(x.prompt, promptNote(tb.prompt_source, k)); }},
              {label: 'SpectroText', cls: 'stbox', render: function () { return stView(x.text, [audioOf(pl)]); }},
              {label: 'Spectrogram', render: function () { return specView([{label: 'Recording', a: x.audio, audio: audioOf(pl)}]); }}
            ], NAMES[k] + ' · zero-shot', tabState.i, function (i) { tabState.i = i; }));
            xpHost.setAttribute('data-llm', k);
          }
          // the default view lists the options that have a text; the expert layer lists all four as the AIs read them
          var ol = el('ol', {cls: 'opts'}), letters = Object.keys(x.choices);
          var empties = letters.filter(function (c) { return x.choices[c] === null; });
          letters.forEach(function (c) {
            if (x.choices[c] === null) return;
            ol.appendChild(el('li', {cls: c === x.gold ? 'gold' : null},
              c + '. ' + choiceText(x, c), c === x.gold ? el('span', {cls: 'goldtag', text: '✓ right answer'}) : null));
          });
          var allOpts = empties.length ? el('p', {cls: 'setnote'}, 'The benchmark’s four options, as the AIs read them: ',
            el('b', {text: letters.map(function (c) { return c + '. ' + choiceText(x, c); }).join(' · ')}),
            ' (MMSU leaves ' + empties.join(' and ') + ' empty and shows ' + (empties.length > 1 ? 'them' : 'it') + ' as “None”; the default view hides ' +
            (empties.length > 1 ? 'them' : 'it') + ').') : null;
          KEYS.forEach(function (k) {
            var tb = x.tabs[k];
            buttons[k] = el('button', {type: 'button', 'aria-pressed': 'false', 'data-k': k, title: NAMES[k] + ' answered ' + (tb.letter || '–'),
              onclick: function () { selectLLM(k); }}, SHORT[k] + ' ', el('span', {cls: tb.correct ? 'ok' : 'bad', text: (tb.letter || '–') + (tb.correct ? ' ✓' : ' ✗')}));
            sel.appendChild(buttons[k]);
          });
          selectLLM(x.default_llm || KEYS.filter(function (k) { return x.tabs[k].correct; })[0] || KEYS[0]);
          return [head('Question about the speaker · ' + task, x.question),
            flow([card(null, [pl, el('div', {cls: 'says', text: 'The AI never hears this: it reads the recording’s text version.'})]),
              card('task', [cap1('Choices'), ol]), ansCard]),
            xpLayer([allOpts, el('div', {cls: 'xp-bar'}, el('span', {text: 'All five AIs:'}), sel), xpHost],
              'all five answers, reasoning, prompt, the text, the spectrogram')];
        }};
    })));
  }

  // ------------------------------------------------------------------------------------------- settings grids
  // a settings x LLMs grid; selecting a chip loads that cell and calls show(cell, key)
  function settingsGrid(x, chipView, show) {
    var table = el('table', {cls: 'sgrid'});
    var hr = el('tr', null, el('th', {text: ''}));
    LLMS.forEach(function (l) { hr.appendChild(el('th', {title: l.name}, el('span', {cls: 'ln', text: SHORT[l.key] || l.name}), el('span', {cls: 'sn', text: SHORT[l.key] || l.name}))); });
    table.appendChild(hr);
    var buttons = {}, current = null;
    function select(key) {
      if (current) buttons[current].setAttribute('aria-pressed', 'false');
      current = key;
      buttons[key].setAttribute('aria-pressed', 'true');
      loadCells(x.slot, function (cells) { if (current === key) show(cells && cells[key], key); });
    }
    x.settings.forEach(function (kind) {
      var tr = el('tr', null, el('th', {cls: 'rowh', title: SETLAB[kind]}, el('span', {cls: 'ln', text: SETLAB[kind]}),
        el('span', {cls: 'sn', text: SETSHORT[kind]})));
      LLMS.forEach(function (l) {
        var key = kind + '|' + l.key, c = chipView(x.chips[kind][l.key]);
        buttons[key] = el('button', {type: 'button', cls: 'chip ' + c.cls, 'aria-pressed': 'false', 'data-slot': x.slot, 'data-cell': key,
          title: SETLAB[kind] + ' · ' + l.name + ': ' + c.title, onclick: function () { select(key); }}, c.text);
        tr.appendChild(el('td', null, buttons[key]));
      });
      table.appendChild(tr);
    });
    return {table: table, select: select};
  }
  function setNote(section, extra) {
    var st = ((SR.site && SR.site.settings) || {})[section] || [];
    var p = el('p', {cls: 'setnote'}, 'Rows: what the AI read besides the task. ');
    st.forEach(function (s, i) { add(p, [el('b', {text: s.label}), ': ' + s.note + (extra && extra[s.key] ? ' ' + extra[s.key] : '') + (i < st.length - 1 ? '; ' : '.')]); });
    return p;
  }
  function verdictView(v) {
    return el('div', {cls: 'verdict' + (v.pass ? '' : ' bad')},
      el('p', null, el('b', {cls: 'v', text: v.pass ? '✓ Passed' : '✗ Failed'}), ' (benchmark verdict)'),
      v.lines.map(function (l) { return el('p', {text: l}); }),
      v.quote ? el('p', null, 'Judge: ', el('q', {text: v.quote})) : null);
  }

  // ------------------------------------------------------------------------------------------- editing
  var CAT_PLAIN = {content: 'Words', emotion: 'Emotion', style: 'Speaking style', paralinguistic: 'Non-verbal sounds',
    speaker: 'Voice', prosody: 'Speed, pitch and stress', acoustic: 'Room and background', compositional: 'Two changes at once'};
  var SUB_PLAIN = {'insert': 'Insert words', 'replace': 'Replace a word', 'delete': 'Delete a word', 'fearful': 'Fearful',
    'sad': 'Sad', 'excited': 'Excited', 'intimate': 'Intimate', 'storytelling': 'Storytelling', 'restrained flat': 'Flat and restrained',
    'add breath': 'Add breathing', 'add sigh': 'Add sighs', 'add laugh': 'Add laughter', 'voice conversion': 'Take on another voice',
    'speed slower': 'Slower', 'pitch higher': 'Higher pitch', 'stress': 'Stress a word', 'dereverberation': 'Remove the echo',
    'noise removal': 'Remove the noise', 'add outdoor': 'Add outdoor noise', 'content + prosody': 'Words and speed',
    'content + emotion': 'Words and emotion', 'speaker + acoustic': 'Voice and background'};
  function editEntry(x) {
    var top = x.settings.indexOf('skill') >= 0 ? 'skill' : 'sheet';
    var nTop = KEYS.filter(function (k) { return x.chips[top][k]; }).length;
    var label = SUB_PLAIN[x.subtype] || cap(x.subtype);
    return {id: slug(x.category + '-' + x.subtype), group: CAT_PLAIN[x.category] || x.category_title, label: label,
      badge: nTop + '/5 AIs', title: x.instruction + ' (the edit worked for ' + nTop + ' of the 5 AIs)',
      render: function () {
        var pIn = player('Original', x.input, {title: 'The recording to edit', small: x.source});
        var pRef = x.reference ? player('Voice to take on', x.reference, {title: 'The edit should make the speech sound like this speaker', small: x.ref_source}) : null;
        var outCard = card('out');
        var verdictBox = el('div'), xpHost = el('div'), tabState = {i: 0};
        var grid = settingsGrid(x, function (pass) {
          return {cls: pass ? 'ok' : 'bad', text: pass ? '✓' : '✗', title: pass ? 'passed' : 'failed'};
        }, function (c, key) {
          var kind = key.split('|')[0], llm = key.split('|')[1];
          outCard.innerHTML = ''; verdictBox.innerHTML = ''; xpHost.innerHTML = '';
          if (!c) { outCard.appendChild(el('p', {cls: 'loading', text: 'Could not load.'})); return; }
          var pOut = player('Edited', c.audio, {title: 'The new speech, made from the AI’s rewritten text'});
          add(outCard, [pOut, el('div', {cls: 'outcome ' + (c.verdict.pass ? 'ok' : 'bad'), title: 'Judged with the benchmark’s official checks',
            text: c.verdict.pass ? '✓ The edit worked' : '✗ The edit did not work'}), el('div', {cls: 'byline', text: 'by ' + NAMES[llm]})]);
          verdictBox.appendChild(verdictView(c.verdict));
          xpHost.appendChild(tabsPanel([
            {label: 'Compare', render: function () { return compare; }},
            {label: 'Spectrograms', render: function () {
              var rows = [{label: 'Original', a: x.input, audio: audioOf(pIn)}];
              if (pRef) rows.push({label: 'Voice to take on', a: x.reference, audio: audioOf(pRef)});
              rows.push({label: 'Original, decoded without edits', a: x.unedited, audio: null});
              rows.push({label: 'Edited · ' + SETLAB[kind] + ' · ' + NAMES[llm], a: c.audio, audio: audioOf(pOut)});
              return specView(rows);
            }},
            {label: 'Changes', render: function () { return changesView(c.diff, null, 'SpectroText lines'); }},
            {label: 'Reasoning', render: function () { return reasoningView(c.reasoning, llm); }},
            {label: 'Prompt', render: function () {
              return promptView(x.prompts[kind], promptNote(c.prompt_source, llm), x.reference_text ?
                [el('div', {cls: 'who2', text: 'payload B: the reference voice'}), el('pre', {cls: 'txt', text: x.reference_text})] : null);
            }},
            {label: 'Answer', render: function () { return answerView(c.answer); }}
          ], SETLAB[kind] + ' · ' + NAMES[llm] + (c.repaired ? ' · after one repair turn' : ''), tabState.i, function (i) { tabState.i = i; }));
          xpHost.setAttribute('data-cell', key);
          outCard.setAttribute('data-cell', key);
        });
        var compare = [el('div', {cls: 'cmp'}, el('div', {cls: 'tablewrap'}, grid.table),
          el('div', null, setNote('editing'), el('span', {cls: 'role role-' + x.role, text: x.role_note}))), verdictBox];
        var ins = [pIn];
        if (x.transcript) ins.push(el('div', {cls: 'says', title: x.transcript, text: 'Says: “' + x.transcript + '”'}));
        if (pRef) ins.push(pRef);
        var node = [head((CAT_PLAIN[x.category] || x.category_title) + ' · ' + label),
          flow([card(null, ins), card('task', [cap1('Instruction', 'The request the AI received, word for word'), el('div', {cls: 'q', text: '“' + x.instruction + '”'})]), outCard]),
          xpLayer(xpHost, 'every AI and setting, spectrograms, changes to the text, reasoning, prompt')];
        grid.select(x['default'][0] + '|' + x['default'][1]);
        return node;
      }};
  }
  function renderEditing() {
    if (!SR.editing) return;
    var seen = {};
    masterDetail('editing', uniqueIds(SR.editing.map(editEntry).map(function (e) {
      seen[e.label] = (seen[e.label] || 0) + 1;
      if (seen[e.label] > 1) e.label += ' · ' + seen[e.label];  // a sub-type shown twice
      return e;
    })));
  }

  // ------------------------------------------------------------------------------------------- voice cloning
  function vcChip(m) {
    return {cls: m.state === 'good' ? 'ok' : (m.state === 'fail' ? 'bad' : 'mid'),
      text: [el('span', {cls: 'ln', text: ''}), fmt(100 * m.wer, 0) + '%'], title: 'WER ' + fmt(100 * m.wer, 1) + ' %, speaker similarity ' + fmt(m.sim)};
  }
  function renderCloning() {
    if (!SR.cloning) return;
    masterDetail('cloning', uniqueIds(SR.cloning.map(function (x, i) {
      var s = KEYS.filter(function (k) { return x.chips.skill[k].wer === 0; }).length;
      return {id: 'voice-' + (i + 1), label: 'Voice ' + (i + 1), badge: s + '/5 AIs', sub: x.target_text,
        title: x.target_text + ' (every word right for ' + s + ' of the 5 AIs)', render: function () {
          var pPr = player('Voice sample', x.prompt_audio, {title: 'A short recording of the voice to copy', small: x.source});
          var pReal = player('The real person saying it', x.real, {title: 'The same speaker reading the new sentence; the AI never had it', small: x.source});
          var outCard = card('out'), metricsBox = el('div'), xpHost = el('div'), tabState = {i: 0};
          var fk = (SR.site.settings || {}).fewshot_k || {};
          var grid = settingsGrid(x, vcChip, function (c, key) {
            var kind = key.split('|')[0], llm = key.split('|')[1];
            outCard.innerHTML = ''; metricsBox.innerHTML = ''; xpHost.innerHTML = '';
            if (!c) { outCard.appendChild(el('p', {cls: 'loading', text: 'Could not load.'})); return; }
            var m = c.metrics, pk = kind === 'fewshot' ? 'fewshot_k' + c.k : kind;
            var pOut = player('Generated in that voice', c.audio, {title: 'Speech made from the text the AI wrote'});
            add(outCard, [pOut, el('div', {cls: 'outcome ' + (m.wer === 0 ? 'ok' : 'mid'), title: 'Checked by an automatic transcriber',
              text: m.wer === 0 ? '✓ Every word came out right' : 'Some words came out wrong'}), el('div', {cls: 'byline', text: 'by ' + NAMES[llm]}), pReal]);
            add(metricsBox, [el('div', {cls: 'kv'}, SETLAB[kind] + (kind === 'fewshot' ? ' (k = ' + c.k + ')' : '') + ' · ' + NAMES[llm] + ': WER ',
              el('b', {text: fmt(100 * m.wer, 1) + ' %'}), ' · speaker similarity ', el('b', {text: fmt(m.sim)}), ' · UTMOS ', el('b', {text: fmt(m.utmos)})),
              el('div', {cls: 'caption', text: 'Whisper hears: “' + m.hyp + '”'})]);
            xpHost.appendChild(tabsPanel([
              {label: 'Compare', render: function () { return compare; }},
              {label: 'Spectrograms', render: function () {
                return specView([{label: 'Voice sample', a: x.prompt_audio, audio: audioOf(pPr)},
                  {label: 'Generated · ' + SETLAB[kind] + ' · ' + NAMES[llm], a: c.audio, audio: audioOf(pOut)},
                  {label: 'The real person saying it', a: x.real, audio: audioOf(pReal)}]);
              }},
              {label: 'Voice lines', render: function () { return changesView(c.header_diff, 'The header lines (@voice, @phone, @floor) were copied unchanged from the voice prompt.', 'Header lines against the voice prompt'); }},
              {label: 'Reasoning', render: function () { return reasoningView(c.reasoning, llm); }},
              {label: 'Prompt', render: function () { return promptView(x.prompts[pk], promptNote(c.prompt_source, llm)); }},
              {label: 'Answer', render: function () { return answerView(c.answer); }}
            ], SETLAB[kind] + ' · ' + NAMES[llm], tabState.i, function (i) { tabState.i = i; }));
            xpHost.setAttribute('data-cell', key);
            outCard.setAttribute('data-cell', key);
          });
          var compare = [el('div', {cls: 'cmp'}, el('div', {cls: 'tablewrap'}, grid.table),
            el('div', null, setNote('cloning', {fewshot: '(k per LLM: ' + Object.keys(fk).map(function (n) { return n + ' ' + fk[n]; }).join(', ') + ')'}),
              el('span', {cls: 'role role-' + (x.role === 'VR' ? 'R' : 'Z'), text: x.role === 'VR' ? 'the skill fixes what zero-shot misses' : 'zero-shot already works'}))),
            el('p', {cls: 'caption', text: 'Grid: word error rate (WER) of each result. The selected result:'}), metricsBox];
          var node = [head('Voice cloning · voice ' + (i + 1)),
            flow([card(null, [pPr, el('div', {cls: 'says', title: x.prompt_text, text: 'Says: “' + x.prompt_text + '”'})]),
              card('task', [cap1('New sentence', 'The AI writes the text for this sentence in the sample’s voice'), el('div', {cls: 'q', text: '“' + x.target_text + '”'})]), outCard]),
            xpLayer(xpHost, 'every AI and setting, spectrograms, the voice lines, reasoning, prompt')];
          grid.select(x['default'][0] + '|' + x['default'][1]);
          return node;
        }};
    })));
  }

  // ------------------------------------------------------------------------------------------- multi-turn
  // one dialogue as a chat thread in time order: the listener's request with the original recording attached, each
  // attempt as the AI's reply with its audio, then the listener's reply (2026-12-07: no "about try n" tag and attempts,
  // not tries, user: the chat order shows it). Selecting an attempt (a click on
  // its bubble) shows it in the expert layer: its spectrogram against the previous one, its changes, reasoning, measurements
  function dialogueView(x, getTabs, llmKeys, orig, defaultLLM) {
    var thread = el('div', {cls: 'chat'}), bar = el('div', {cls: 'xp-bar'}), xpHost = el('div');
    var aisel = llmKeys ? el('div', {cls: 'sel aisel'}) : null, aiButtons = {};
    var showing = el('b');
    var state = {llm: null, tab: 0};
    var pOrig = player(orig.label, x.recording, {cls: 'att', title: orig.title, small: x.source});  // 2026-12-07: source dataset
    function renderLLM(llm) {
      state.llm = llm;
      var d = getTabs(llm), turns = d.turns, name = NAMES[llm] || 'GPT-6 Astra', ok = d.outcome === 'accepted';
      var bubbles = {}, players = {};
      if (aisel) Object.keys(aiButtons).forEach(function (j) { aiButtons[j].setAttribute('aria-pressed', String(j === llm)); });
      thread.innerHTML = '';
      thread.appendChild(el('div', {cls: 'msg left'}, el('span', {cls: 'who', text: 'Listener'}), el('span', {cls: 'mtxt', text: d.first}), pOrig));
      turns.forEach(function (t, i) {
        players[t.k] = el('audio', {controls: true, preload: 'none', src: t.audio.src, 'aria-label': name + ', attempt ' + t.k});
        var b = el('div', {cls: 'msg right', 'data-k': String(t.k), role: 'button', tabindex: '0', 'aria-pressed': 'false',
          title: 'Attempt ' + t.k + ' by ' + name + ': select it for the details under the hood'},
          el('span', {cls: 'who', text: name + ' · Attempt ' + t.k}), players[t.k]);
        b.addEventListener('click', function (ev) { if (ev.target !== players[t.k]) selectTry(t.k); });
        b.addEventListener('keydown', function (ev) {
          if (ev.target === b && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); selectTry(t.k); }
        });
        bubbles[t.k] = b;
        thread.appendChild(b);
        if (t.listener_after) {
          var fin = i === turns.length - 1 && ok;
          thread.appendChild(el('div', {cls: 'msg left' + (fin ? ' ok' : '')}, el('span', {cls: 'who', text: 'Listener'}),
            el('span', {cls: 'mtxt', text: t.listener_after + (fin ? ' ✓' : '')})));
        }
      });
      thread.setAttribute('data-llm', llm || 'astra');
      thread.scrollTop = 0;
      function turn(k) { return turns.filter(function (u) { return u.k === k; })[0]; }
      function measures(k) {
        var tb = el('table', {cls: 'plain'}, el('tr', null, el('th', {text: 'attempt'}), el('th', {text: 'measured'}), el('th', {text: 'listener’s reply'})));
        turns.forEach(function (u) {
          tb.appendChild(el('tr', {cls: u.k === k ? 'sel' : null}, el('td', {text: String(u.k)}), el('td', {text: u.measure || '–'}),
            el('td', {text: u.listener_after || ''})));
        });
        return tb;
      }
      function selectTry(k) {
        Object.keys(bubbles).forEach(function (j) { bubbles[j].setAttribute('aria-pressed', String(+j === k)); });
        showing.textContent = 'attempt ' + k;
        var t = turn(k);
        var prev = k === 1 ? {label: 'The start: the recording decoded without edits', a: x.start, audio: null}
          : {label: name + ' · Attempt ' + (k - 1), a: turn(k - 1).audio, audio: players[k - 1]};
        xpHost.innerHTML = '';
        xpHost.appendChild(tabsPanel([
          {label: 'Spectrograms', render: function () { return specView([prev, {label: name + ' · Attempt ' + k, a: t.audio, audio: players[k]}]); }},
          {label: 'Changes', render: function () { return changesView(t.diff, null, 'Attempt ' + k + (k === 1 ? ' against the start' : ' against attempt ' + (k - 1))); }},
          {label: 'Reasoning', render: function () { return t.reasoning ? reasoningView(t.reasoning, llm) : reasoningView(null, 'astra'); }},
          {label: 'Measurements', render: function () {
            return [el('p', {cls: 'kv'}, el('b', {text: 'Attempt ' + k + ': '}), t.measure || '–'),
              el('p', {cls: 'kv'}, el('b', {text: 'Goal (hidden from the AI): '}), x.goal), measures(k),
              x.caveat_tech ? el('p', {cls: 'caveat', text: x.caveat_tech}) : null,
              player('The start: the recording decoded without edits', x.start, {title: 'Attempt 1 edits the text of this decoding'})];
          }},
          {label: 'Answer', render: function () { return answerView(t.answer); }},
          {label: 'Prompt', render: function () {
            var follow = turns.filter(function (u) { return u.message_before; }).map(function (u) {
              return [el('div', {cls: 'who2', text: 'user, before attempt ' + u.k}), el('pre', {cls: 'txt wrap', text: u.message_before})];
            });
            return promptView(x.prompt, 'The first request; each listener reply followed as a new message. ' + DOC_NOTE, follow);
          }}
        ], 'Attempt ' + k + ' · ' + name, state.tab, function (i) { state.tab = i; }));
        xpHost.setAttribute('data-attempt', String(k));
      }
      selectTry(d.accept_k || turns[turns.length - 1].k);
    }
    if (llmKeys) {
      llmKeys.forEach(function (k) {
        var d = getTabs(k);
        aiButtons[k] = el('button', {type: 'button', 'aria-pressed': 'false', 'data-k': k, title: NAMES[k] + ': ' + d.turns.length + ' attempts',
          onclick: function () { renderLLM(k); }}, SHORT[k] + ' · ' + d.turns.length, d.outcome === 'accepted' ? el('span', {cls: 'ok', text: ' ✓'}) : null);
        aisel.appendChild(aiButtons[k]);
      });
      add(bar, [el('span', {text: 'AI:'}), aisel]);
    }
    add(bar, el('span', null, 'Showing ', showing, ' · pick another attempt in the chat'));
    renderLLM(defaultLLM);
    return {thread: thread, xp: [bar, xpHost]};
  }
  function goalLine(x) { return el('div', {cls: 'goal'}, el('b', {text: 'Goal: '}), x.goal_plain + '.'); }
  function renderMultiturn() {
    if (!SR.multiturn) return;
    var open = KEYS.filter(function (k) { return k !== 'astra'; });
    var entries = SR.multiturn.entries.map(function (x) {
      var dl = x.default_llm || open[0];
      return {id: slug(x.title.split(' ')[0] + '-' + (x.track === 'W' ? 'word' : 'utterance')), label: x.label_plain,
        badge: x.tabs[dl].turns.length + ' attempts', sub: x.utterance, title: 'Goal: ' + x.goal_plain, render: function () {
          var quiet = x.round === 'loudness_v1';
          var v = dialogueView(x, function (k) { return x.tabs[k]; }, open,
            {label: quiet ? 'Original recording (a quieter copy)' : 'Original recording',
              title: quiet ? 'The recording made 12 dB quieter: the test starts from it' : 'The recording to edit'}, dl);
          return [head('Multiturn Edit · ' + x.label_plain, '“' + x.utterance + '”', goalLine(x)), v.thread,
            xpLayer(v.xp, 'every AI; per attempt: spectrograms, changes, reasoning, measurements, prompt')];
        }};
    });
    var a = SR.multiturn.accent;
    if (a) {
      var ca = a.commonaccent.filter(function (y) { return y; });
      a.caveat_tech = 'Pilot run (' + a.arm + '). A second accent classifier (CommonAccent) never agreed (here: ' + ca.join(', ') +
        '); speaker similarity fell to ' + fmt(a.final.sim) + ', UTMOS to ' + fmt(a.final.utmos) + '.';
      entries.push({id: 'accent', label: a.label_plain, badge: a.accept_k + ' attempts', sub: a.utterance, title: 'Goal: ' + a.goal_plain,
        render: function () {
          var v = dialogueView(a, function () { return a; }, null, {label: 'Original recording', title: 'The recording to edit'}, 'astra');
          return [head('Multiturn Edit · ' + a.label_plain, '“' + a.utterance + '”', goalLine(a)), v.thread,
            el('p', {cls: 'caveat', text: 'A pilot run: the listener is an automatic accent detector, and a second detector never agreed. ' +
              'The goal was the accent alone: keeping the speaker’s voice and a natural sound was not required, and both dropped.'}),
            xpLayer(v.xp, 'per attempt: spectrograms, changes, measurements, answer, prompt')];
        }});
    }
    // 2026-12-07: several accent examples (SR.multiturn.accents); the listener's words come from an LLM (a.listener)
    // reading the accent classifier's output
    (SR.multiturn.accents || []).forEach(function (b) {
      var cb = b.commonaccent.filter(function (y) { return y; });
      var agreed = cb.indexOf(b.target) >= 0;
      b.caveat_tech = 'Pilot run (' + b.arm + '). A second accent classifier (CommonAccent) ' + (agreed ? 'named the target in some attempts' : 'never agreed') +
        ' (here: ' + cb.join(', ') + '); speaker similarity fell to ' + fmt(b.final.sim) + ', UTMOS to ' + fmt(b.final.utmos) + '.';
      entries.push({id: 'accent-' + b.slot.replace(/^mt_accent_/, ''), label: b.label_plain, badge: b.accept_k + ' attempts', sub: b.utterance,
        title: 'Goal: ' + b.goal_plain, render: function () {
          var v = dialogueView(b, function () { return b; }, null, {label: 'Original recording', title: 'The recording to edit'}, 'astra');
          return [head('Multiturn Edit · ' + b.label_plain, '“' + b.utterance + '”', goalLine(b)), v.thread,
            xpLayer(v.xp, 'per attempt: spectrograms, changes, measurements, answer, prompt')];
        }});
    });
    masterDetail('multiturn', uniqueIds(entries));
  }

  // (2026-12-07, user: the credits and settings are not on the page; the build writes them to a review file next to
  // the site folder, SpeechReader-Demo-credits-and-settings.md)

  // ------------------------------------------------------------------------------------------- start
  function route() {
    var h = decodeURIComponent((location.hash || '').slice(1)).split('/');
    if (h.length === 2 && MD[h[0]]) {
      var i = MD[h[0]].ids.indexOf(h[1]);
      if (i >= 0) {
        MD[h[0]].select(i, false);
        var sec = document.getElementById(h[0]);
        if (sec) sec.scrollIntoView();
      }
    }
  }
  function start() {
    try { renderLinks(); } catch (e) { console.error(e); }
    [renderRecon, renderUnderstanding, renderEditing, renderCloning, renderMultiturn].forEach(function (f) {
      try { f(); } catch (e) { console.error(e); throw e; }
    });
    var b = document.getElementById('built');
    if (b && SR.site) b.textContent = 'built ' + SR.site.built;
    window.addEventListener('hashchange', route);
    route();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
