(function () {
  'use strict';

  var STORAGE_TOKEN = 'dr_blog_gh_token';
  var STORAGE_CFG = 'dr_blog_gh_cfg';
  var MAX_VIDEO_BYTES = 20 * 1024 * 1024;
  var POSTS_PAGE_SIZE = 30;

  var $ = function (id) { return document.getElementById(id); };

  var state = {
    token: '',
    cfg: { owner: 'dafnarot', repo: 'blog', branch: 'main' },
    repoInfo: null,
    data: { categories: [], posts: [] },
    gifts: {},
    editingPostId: null,
    origPostTs: null,
    origPostDate: null,
    stagedImages: [], // { src, caption, isNew, fullBytes, thumbBytes, previewUrl, sizeKb }
    stagedVideos: [], // { filename, isNew, videoBytes, posterBytes, previewUrl, posterPreviewUrl, sizeMb }
    postsFilter: 'all',
    postsShown: POSTS_PAGE_SIZE,
    catOrderDirty: false,
    confirmCallback: null
  };

  /* ---------- UTF-8 & Binary Safe Base64 (zero btoa(unescape(...))) ---------- */
  function bytesToBase64(bytes) {
    var bin = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function utf8ToBase64(str) {
    return bytesToBase64(new TextEncoder().encode(str));
  }

  function base64ToUtf8(b64) {
    var clean = String(b64 || '').replace(/\s+/g, '');
    var bin = atob(clean);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  /* ---------- Escaping, Hebrew normalization, & Post text renderer ---------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  var FIN = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
  var DROP = /[\u0591-\u05BD\u05BF-\u05C7'"׳״`’‘“”]/;
  function norm(s) {
    var out = '';
    s = String(s || '');
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (DROP.test(c)) continue;
      if (c === '\u05BE') c = '-';
      out += FIN[c] || c.toLowerCase();
    }
    return out;
  }

  var URL_RE = /https?:\/\/[^\s<>()\[\]"]+/g;
  function trimUrl(u) {
    var tail = '';
    while (/[.,:;!?…*'’”״]$/.test(u)) { tail = u.slice(-1) + tail; u = u.slice(0, -1); }
    return [u, tail];
  }
  function linkHtml(u) {
    var shown = u;
    try { shown = decodeURI(u); } catch (_) {}
    return '<a href="' + u + '" target="_blank" rel="noopener">' + shown + '</a>';
  }
  function renderPostText(text) {
    var keep = [];
    function hold(h) { keep.push(h); return '\u0000' + (keep.length - 1) + '\u0000'; }
    var s = esc(text || '');
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, function (m, label, u) {
      var plain = label.replace(/\*/g, '').trim();
      if (plain === u || /^https?:/.test(plain)) return hold(linkHtml(u));
      return hold('<a href="' + u + '" target="_blank" rel="noopener">' + label + '</a>');
    });
    s = s.replace(URL_RE, function (m) { var p = trimUrl(m); return hold(linkHtml(p[0])) + p[1]; });
    var paras = s.split(/\n\s*\n/);
    var html = paras.map(function (p) {
      p = p.replace(/^\s+|\s+$/g, '');
      if (!p) return '';
      p = p.split('\n').map(function (line) {
        var m = line.match(/^\s*#{1,6}\s+(.*)$/);
        return m ? '<span class="h">' + m[1] + '</span>' : line;
      }).join('\n');
      p = p.replace(/\*\*([\s\S]+?)\*\*/g, function (m, inner) { return inner.trim() ? '<strong>' + inner + '</strong>' : ''; });
      p = p.replace(/\*\*/g, '');
      p = p.replace(/(^|[\s(>])\*(?=\S)([^*\n]+?\S)\*(?=$|[\s.,:;!?)<])/gm, '$1<em>$2</em>');
      p = p.replace(/(<\/span>)\n/g, '$1').replace(/\n/g, '<br>');
      return '<p>' + p + '</p>';
    }).join('');
    return html.replace(/\u0000(\d+)\u0000/g, function (m, i) { return keep[+i]; });
  }

  function thumbUrl(src) {
    if (!src) return '';
    if (/^(data:|blob:|https?:)/.test(src)) return src;
    var clean = src.replace(/^\.\//, '').replace(/^\/+/, '');
    return './' + clean.replace(/^media\//, 'media/t/');
  }

  function todayIL() {
    try {
      var parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
      var map = {};
      parts.forEach(function (p) { map[p.type] = p.value; });
      return map.year + '-' + map.month + '-' + map.day;
    } catch (_) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  var heDateFmt;
  try {
    heDateFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jerusalem' });
  } catch (_) { heDateFmt = null; }

  function formatHeDate(dateStr, ts) {
    if (heDateFmt) {
      var d = ts ? new Date(ts * 1000) : new Date(dateStr + 'T12:00:00Z');
      if (!isNaN(d.getTime())) return heDateFmt.format(d);
    }
    return dateStr || '';
  }

  function cleanGiftKey(s) {
    return String(s || '').replace(/[\s:：\-–]+$/, '').trim();
  }

  /* ---------- Config detection ---------- */
  function loadConfig() {
    var base = Object.assign({ owner: 'dafnarot', repo: 'blog', branch: 'main' }, window.BLOG_CONFIG || {});
    var hostMatch = (location.hostname || '').match(/^([^.]+)\.github\.io$/i);
    if (hostMatch) {
      base.owner = hostMatch[1];
      var seg = (location.pathname || '').split('/').filter(Boolean)[0];
      if (seg && !/\.html?$/i.test(seg)) base.repo = seg;
    }
    try {
      var saved = JSON.parse(localStorage.getItem(STORAGE_CFG) || 'null');
      if (saved && saved.owner && saved.repo) {
        base.owner = saved.owner.trim();
        base.repo = saved.repo.trim();
        base.branch = (saved.branch || 'main').trim();
      }
    } catch (_) {}
    state.cfg = base;
    syncConfigInputs();
  }

  function syncConfigInputs() {
    $('loginOwner').value = state.cfg.owner;
    $('loginRepo').value = state.cfg.repo;
    $('loginBranch').value = state.cfg.branch;
    $('loginRepoSummary').textContent = state.cfg.owner + '/' + state.cfg.repo;
    $('guideRepoName').textContent = state.cfg.repo;
    $('setOwner').value = state.cfg.owner;
    $('setRepo').value = state.cfg.repo;
    $('setBranch').value = state.cfg.branch;
  }

  function saveConfig(owner, repo, branch) {
    state.cfg = {
      owner: (owner || 'dafnarot').trim(),
      repo: (repo || 'blog').trim(),
      branch: (branch || 'main').trim()
    };
    try { localStorage.setItem(STORAGE_CFG, JSON.stringify(state.cfg)); } catch (_) {}
    syncConfigInputs();
  }

  /* ---------- UI helpers: Toast, Progress, Confirm ---------- */
  var toastTimer = null;
  function showToast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 3200);
  }

  function showProgress(title, step, pct) {
    $('progressTitle').textContent = title || 'מעדכן ב-GitHub…';
    $('progressStep').textContent = step || '';
    $('progressFill').style.width = Math.max(8, Math.min(100, pct || 15)) + '%';
    $('progressOverlay').hidden = false;
  }

  function hideProgress() {
    $('progressOverlay').hidden = true;
  }

  function askConfirm(title, msg, okLabel, cb) {
    $('confirmTitle').textContent = title;
    $('confirmMsg').textContent = msg;
    $('confirmOkBtn').textContent = okLabel || 'אישור';
    state.confirmCallback = cb;
    $('confirmModal').hidden = false;
    $('confirmCancelBtn').focus();
  }

  function closeConfirm() {
    $('confirmModal').hidden = true;
    state.confirmCallback = null;
  }

  /* ---------- GitHub REST API ---------- */
  function ghHeaders(extra) {
    return Object.assign({
      'Authorization': 'Bearer ' + state.token,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    }, extra || {});
  }

  function ghUrl(path) {
    return 'https://api.github.com/repos/' +
      encodeURIComponent(state.cfg.owner) + '/' +
      encodeURIComponent(state.cfg.repo) + path;
  }

  async function validateTokenAndRepo(token) {
    var resp;
    try {
      resp = await fetch(ghUrl(''), {
        headers: {
          'Authorization': 'Bearer ' + token,
          'Accept': 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28'
        },
        cache: 'no-store'
      });
    } catch (_) {
      throw new Error('לא הצלחתי להתחבר ל-GitHub. בדקי חיבור לאינטרנט ונסי שוב.');
    }

    if (resp.status === 401) {
      throw new Error('המפתח שגוי או שפג תוקפו. ודאי שהעתקת אותו במלואו (מתחיל ב-github_pat_).');
    }
    if (resp.status === 403) {
      throw new Error('למפתח אין הרשאות מתאימות. ודאי שב-GitHub הגדרת Contents: Read and write.');
    }
    if (resp.status === 404) {
      throw new Error('המאגר ' + state.cfg.owner + '/' + state.cfg.repo + ' לא נמצא או שלמפתח אין גישה אליו. בדקי את הגדרות המאגר ושבחרת אותו במפתח.');
    }
    if (!resp.ok) {
      throw new Error('שגיאת חיבור ל-GitHub (קוד ' + resp.status + '). נסי שוב.');
    }

    var repo = await resp.json();
    if (repo.permissions && repo.permissions.push === false) {
      throw new Error('המפתח תקף לקריאה בלבד! כדי לפרסם פוסטים צריך להגדיר במפתח הרשאת Contents: Read and write.');
    }
    return repo;
  }

  async function ghGetFile(filePath) {
    var url = ghUrl('/contents/' + filePath + '?ref=' + encodeURIComponent(state.cfg.branch));
    var resp = await fetch(url, { headers: ghHeaders(), cache: 'no-store' });
    if (resp.status === 404) return { exists: false, sha: null, text: null };
    if (!resp.ok) {
      var errTxt = '';
      try { errTxt = (await resp.json()).message || ''; } catch (_) {}
      throw new Error('שגיאה בקריאת ' + filePath + ' מ-GitHub (' + resp.status + (errTxt ? ': ' + errTxt : '') + ')');
    }
    var meta = await resp.json();
    var text = null;
    if (meta.content) {
      text = base64ToUtf8(meta.content);
    } else if (meta.sha) {
      var blobResp = await fetch(ghUrl('/git/blobs/' + meta.sha), { headers: ghHeaders(), cache: 'no-store' });
      if (blobResp.ok) {
        var blob = await blobResp.json();
        if (blob.content) text = base64ToUtf8(blob.content);
      }
    }
    return { exists: true, sha: meta.sha || null, text: text };
  }

  async function ghPutFile(filePath, base64Content, message, sha) {
    var payload = {
      message: message,
      content: base64Content,
      branch: state.cfg.branch
    };
    if (sha) payload.sha = sha;

    var resp = await fetch(ghUrl('/contents/' + filePath), {
      method: 'PUT',
      headers: ghHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    });

    if (!resp.ok) {
      var errMsg = '';
      try { errMsg = (await resp.json()).message || ''; } catch (_) {}
      var err = new Error('שגיאה בשמירת ' + filePath + ' (' + resp.status + (errMsg ? ': ' + errMsg : '') + ')');
      err.status = resp.status;
      throw err;
    }
    return resp.json();
  }

  async function ghCommitJson(filePath, fallbackObj, mutateFn, commitMsg) {
    for (var attempt = 0; attempt < 2; attempt++) {
      var file = await ghGetFile(filePath);
      var currentObj;
      if (file.exists && file.text) {
        currentObj = JSON.parse(file.text);
      } else {
        currentObj = JSON.parse(JSON.stringify(fallbackObj));
      }
      var nextObj = mutateFn(currentObj);
      var jsonStr = JSON.stringify(nextObj, null, 1) + '\n';
      try {
        await ghPutFile(filePath, utf8ToBase64(jsonStr), commitMsg, file.sha);
        return nextObj;
      } catch (e) {
        if ((e.status === 409 || e.status === 422) && attempt === 0) continue;
        throw e;
      }
    }
  }

  function recalcCategoryCounts(data) {
    var counts = {};
    (data.posts || []).forEach(function (p) {
      if (p.hidden) return;
      (p.cats || []).forEach(function (k) { counts[k] = (counts[k] || 0) + 1; });
    });
    (data.categories || []).forEach(function (c) { c.count = counts[c.key] || 0; });
    (data.posts || []).sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    return data;
  }

  async function loadAllData() {
    var postsLoaded = null;
    var giftsLoaded = null;

    try {
      var pf = await ghGetFile('posts.json');
      if (pf.exists && pf.text) postsLoaded = JSON.parse(pf.text);
    } catch (_) {}

    if (!postsLoaded) {
      var r1 = await fetch('./posts.json', { cache: 'no-cache' });
      if (r1.ok) postsLoaded = await r1.json();
    }

    try {
      var gf = await ghGetFile('gifts.json');
      if (gf.exists && gf.text) giftsLoaded = JSON.parse(gf.text);
    } catch (_) {}

    if (!giftsLoaded) {
      try {
        var r2 = await fetch('./gifts.json', { cache: 'no-cache' });
        if (r2.ok) giftsLoaded = await r2.json();
      } catch (_) {}
    }

    state.data = recalcCategoryCounts(postsLoaded || { categories: [], posts: [] });
    state.gifts = giftsLoaded || {};
    state.catOrderDirty = false;
    renderAll();
  }

  /* ---------- Image Compression & Thumbnail Creation (HTML5 Canvas) ---------- */
  function loadImageElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('לא ניתן לקרוא את התמונה: ' + file.name)); };
      img.src = url;
    });
  }

  function resizeToJpegBytes(source, maxDim, quality) {
    return new Promise(function (resolve, reject) {
      var w = source.naturalWidth || source.width || 1;
      var h = source.naturalHeight || source.height || 1;
      var scale = Math.min(1, maxDim / Math.max(w, h));
      var cw = Math.max(1, Math.round(w * scale));
      var ch = Math.max(1, Math.round(h * scale));
      var canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(source, 0, 0, cw, ch);
      canvas.toBlob(function (blob) {
        if (!blob) return reject(new Error('שגיאה בדחיסת התמונה'));
        blob.arrayBuffer().then(function (buf) {
          resolve({ bytes: new Uint8Array(buf), dataUrl: canvas.toDataURL('image/jpeg', quality) });
        }, reject);
      }, 'image/jpeg', quality);
    });
  }

  async function processImageFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!f.type.startsWith('image/')) continue;
      try {
        var img = await loadImageElement(f);
        var full = await resizeToJpegBytes(img, 1600, 0.85);
        var th = await resizeToJpegBytes(img, 480, 0.82);
        var stamp = Date.now() + '-' + Math.floor(Math.random() * 9000 + 1000);
        var fname = 'p-' + stamp + '.jpg';
        state.stagedImages.push({
          src: 'media/' + fname,
          caption: '',
          isNew: true,
          fullBytes: full.bytes,
          thumbBytes: th.bytes,
          previewUrl: th.dataUrl,
          sizeKb: Math.max(1, Math.round(full.bytes.length / 1024))
        });
      } catch (err) {
        showToast(err.message || 'שגיאה בעיבוד תמונה');
      }
    }
    renderStagedImages();
    updatePreview();
  }

  /* ---------- Video Staging & Auto Poster Capture ---------- */
  function captureVideoPoster(blobUrl) {
    return new Promise(function (resolve) {
      var settled = false;
      var vid = document.createElement('video');
      vid.muted = true;
      vid.playsInline = true;
      vid.preload = 'auto';
      vid.crossOrigin = 'anonymous';

      var finish = function (res) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
        resolve(res);
      };

      var timer = setTimeout(function () { finish(null); }, 4500);

      function grab() {
        try {
          var vw = vid.videoWidth;
          var vh = vid.videoHeight;
          if (!vw || !vh) return finish(null);
          var scale = Math.min(1, 960 / Math.max(vw, vh));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(vw * scale));
          c.height = Math.max(1, Math.round(vh * scale));
          var ctx = c.getContext('2d');
          ctx.drawImage(vid, 0, 0, c.width, c.height);
          c.toBlob(function (blob) {
            if (!blob) return finish(null);
            blob.arrayBuffer().then(function (buf) {
              finish({ bytes: new Uint8Array(buf), dataUrl: c.toDataURL('image/jpeg', 0.82) });
            }).catch(function () { finish(null); });
          }, 'image/jpeg', 0.82);
        } catch (_) {
          finish(null);
        }
      }

      vid.addEventListener('loadeddata', function () {
        if (vid.duration && isFinite(vid.duration) && vid.duration > 0.6) {
          try { vid.currentTime = 0.5; } catch (_) { grab(); }
        } else {
          grab();
        }
      }, { once: true });
      vid.addEventListener('seeked', grab, { once: true });
      vid.addEventListener('error', function () { finish(null); }, { once: true });
      vid.src = blobUrl;
    });
  }

  async function processVideoFile(file) {
    $('vidWarn').hidden = true;
    if (!file) return;
    if (file.size > MAX_VIDEO_BYTES) {
      var mb = (file.size / (1024 * 1024)).toFixed(1);
      $('vidWarn').textContent = 'הסרטון שבחרת שוקל ' + mb + 'MB — מעבר למגבלת ההעלאה הישירה של GitHub (עד 20MB). טיפ: העלי את הסרטון ל-YouTube (כ"לא רשום") או ל-Google Drive והדביקי את הקישור כאן בפוסט 💡';
      $('vidWarn').hidden = false;
      return;
    }
    var extMatch = (file.name || '').match(/\.(mp4|mov|webm)$/i);
    var ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
    var stamp = Date.now() + '-' + Math.floor(Math.random() * 9000 + 1000);
    var filename = 'v-' + stamp + '.' + ext;
    var buf = await file.arrayBuffer();
    var blobUrl = URL.createObjectURL(file);
    var poster = await captureVideoPoster(blobUrl);

    state.stagedVideos.push({
      filename: filename,
      isNew: true,
      videoBytes: new Uint8Array(buf),
      posterBytes: poster ? poster.bytes : null,
      previewUrl: blobUrl,
      posterPreviewUrl: poster ? poster.dataUrl : null,
      sizeMb: (file.size / (1024 * 1024)).toFixed(1)
    });
    renderStagedVideos();
    updatePreview();
  }

  /* ---------- Editor Logic ---------- */
  function splitTitleAndBody(fullText) {
    var lines = String(fullText || '').split('\n');
    var first = lines[0] || '';
    var m1 = first.match(/^\s*#\s+\*\*([^*]+)\*\*\s*$/);
    if (m1) {
      return { title: m1[1].trim(), body: lines.slice(1).join('\n').replace(/^\s+/, '') };
    }
    var m2 = first.match(/^\s*#\s+([^*#\n]+?)\s*$/);
    if (m2) {
      return { title: m2[1].trim(), body: lines.slice(1).join('\n').replace(/^\s+/, '') };
    }
    return { title: '', body: fullText || '' };
  }

  function composeFullText(title, body) {
    var t = (title || '').trim();
    var b = (body || '').trim();
    if (t) {
      var head = /\*\*/.test(t) ? '# ' + t : '# **' + t + '**';
      return b ? head + '\n\n' + b : head;
    }
    return b;
  }

  function getSelectedCats() {
    var out = [];
    Array.prototype.forEach.call($('pCatChips').querySelectorAll('.cat-chip[aria-pressed="true"]'), function (b) {
      out.push(b.dataset.key);
    });
    return out;
  }

  function setSelectedCats(keys) {
    var set = {};
    (keys || []).forEach(function (k) { set[k] = true; });
    Array.prototype.forEach.call($('pCatChips').querySelectorAll('.cat-chip'), function (b) {
      b.setAttribute('aria-pressed', String(!!set[b.dataset.key]));
    });
  }

  function addGiftLinkRow(container, label, url) {
    var row = document.createElement('div');
    row.className = 'gift-link-row';
    row.innerHTML =
      '<input type="text" class="gl-label" placeholder="טקסט על הכפתור" value="' + esc(label || '🎁 להורדת המתנה') + '">' +
      '<input type="url" class="gl-url" dir="ltr" placeholder="https://..." value="' + esc(url || '') + '">' +
      '<button type="button" class="icon-btn gl-del" aria-label="הסרת קישור">✕</button>';
    row.querySelector('.gl-del').addEventListener('click', function () {
      row.remove();
      if (container === $('pGiftLinks')) updatePreview();
    });
    row.querySelectorAll('input').forEach(function (inp) {
      inp.addEventListener('input', function () {
        if (container === $('pGiftLinks')) updatePreview();
      });
    });
    container.appendChild(row);
  }

  function readGiftLinkRows(container) {
    var pairs = [];
    Array.prototype.forEach.call(container.querySelectorAll('.gift-link-row'), function (row) {
      var lbl = (row.querySelector('.gl-label').value || '').trim();
      var url = (row.querySelector('.gl-url').value || '').trim();
      if (url) pairs.push([lbl || '🎁 להורדת המתנה', url]);
    });
    return pairs;
  }

  function resetEditor() {
    state.editingPostId = null;
    state.origPostTs = null;
    state.origPostDate = null;
    state.stagedImages = [];
    state.stagedVideos = [];

    $('editingBar').hidden = true;
    $('tabBtnEditor').textContent = '✍️ פוסט חדש';
    $('publishBtn').textContent = '🚀 פרסם לבלוג';
    $('pTitle').value = '';
    $('pBody').value = '';
    $('pDate').value = todayIL();
    $('pPinned').checked = false;
    $('pHidden').checked = false;
    $('pLink').value = '';
    $('pLinkLabel').value = '';
    $('pHasGift').checked = false;
    $('giftFields').hidden = true;
    $('pGiftName').value = '';
    $('pGiftLinks').innerHTML = '';
    addGiftLinkRow($('pGiftLinks'), '🎁 להורדת המתנה', '');
    $('vidWarn').hidden = true;
    $('formError').hidden = true;
    $('imgInput').value = '';
    $('vidInput').value = '';

    setSelectedCats([]);
    renderStagedImages();
    renderStagedVideos();
    updatePreview();
  }

  function loadPostIntoEditor(post) {
    resetEditor();
    state.editingPostId = post.id;
    state.origPostTs = post.ts;
    state.origPostDate = post.date;

    $('editingBar').hidden = false;
    $('editingLabel').textContent = '✏️ עריכת פוסט #' + post.id;
    $('tabBtnEditor').textContent = '✏️ עריכת #' + post.id;
    $('publishBtn').textContent = '💾 שמירת שינויים לפוסט';

    var split = splitTitleAndBody(post.text);
    $('pTitle').value = post.title || split.title;
    $('pBody').value = split.body;
    $('pDate').value = post.date || todayIL();
    $('pPinned').checked = !!post.pinned;
    $('pHidden').checked = !!post.hidden;
    $('pLink').value = post.link || '';
    $('pLinkLabel').value = post.linkLabel || '';
    setSelectedCats(post.cats || []);

    state.stagedImages = (post.images || []).map(function (im) {
      return {
        src: im.src,
        caption: im.caption || '',
        isNew: false,
        previewUrl: thumbUrl(im.src)
      };
    });

    state.stagedVideos = (post.vids || []).map(function (v) {
      return {
        filename: v,
        isNew: false,
        previewUrl: './media/video/' + v,
        posterPreviewUrl: './media/video/' + v.replace(/\.[^.]+$/, '.jpg')
      };
    });

    if (post.gift) {
      $('pHasGift').checked = true;
      $('giftFields').hidden = false;
      $('pGiftName').value = post.gift;
      $('pGiftLinks').innerHTML = '';
      var existingLinks = findGiftEntry(post.gift);
      if (existingLinks && existingLinks.links.length) {
        existingLinks.links.forEach(function (pair) {
          addGiftLinkRow($('pGiftLinks'), pair[0], pair[1]);
        });
      } else {
        addGiftLinkRow($('pGiftLinks'), '🎁 להורדת המתנה', '');
      }
    }

    renderStagedImages();
    renderStagedVideos();
    updatePreview();
    switchTab('editor');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function findGiftEntry(giftName) {
    if (!giftName) return null;
    if (state.gifts[giftName]) {
      var v = state.gifts[giftName];
      return { key: giftName, links: typeof v === 'string' ? [['🎁 להורדת המתנה', v]] : v };
    }
    var cg = cleanGiftKey(giftName);
    var keys = Object.keys(state.gifts);
    for (var i = 0; i < keys.length; i++) {
      if (cleanGiftKey(keys[i]) === cg) {
        var val = state.gifts[keys[i]];
        return { key: keys[i], links: typeof val === 'string' ? [['🎁 להורדת המתנה', val]] : val };
      }
    }
    return null;
  }

  function renderEditorCatChips() {
    var selected = getSelectedCats();
    var wrap = $('pCatChips');
    wrap.innerHTML = '';
    (state.data.categories || []).forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-chip';
      b.dataset.key = c.key;
      b.setAttribute('aria-pressed', String(selected.indexOf(c.key) > -1));
      b.textContent = c.emoji + ' ' + c.name;
      b.addEventListener('click', function () {
        var cur = b.getAttribute('aria-pressed') === 'true';
        b.setAttribute('aria-pressed', String(!cur));
        updatePreview();
      });
      wrap.appendChild(b);
    });
  }

  function renderStagedImages() {
    var wrap = $('imgList');
    wrap.innerHTML = '';
    state.stagedImages.forEach(function (im, idx) {
      var div = document.createElement('div');
      div.className = 'media-item';
      div.innerHTML =
        '<div class="media-thumb-wrap">' +
          '<img src="' + esc(im.previewUrl) + '" alt="">' +
          (im.sizeKb ? '<span class="media-size">' + im.sizeKb + 'KB</span>' : '') +
        '</div>' +
        '<div class="media-controls">' +
          '<button type="button" class="mv-prev" title="הזזה קדימה" ' + (idx === 0 ? 'disabled' : '') + '>→</button>' +
          '<button type="button" class="mv-next" title="הזזה אחורה" ' + (idx === state.stagedImages.length - 1 ? 'disabled' : '') + '>←</button>' +
          '<button type="button" class="del-m" title="הסרה">✕</button>' +
        '</div>' +
        '<input type="text" class="media-cap" placeholder="כיתוב לתמונה (אופציונלי)" value="' + esc(im.caption) + '">';

      div.querySelector('.mv-prev').addEventListener('click', function () {
        if (idx === 0) return;
        var tmp = state.stagedImages[idx - 1];
        state.stagedImages[idx - 1] = state.stagedImages[idx];
        state.stagedImages[idx] = tmp;
        renderStagedImages();
        updatePreview();
      });
      div.querySelector('.mv-next').addEventListener('click', function () {
        if (idx >= state.stagedImages.length - 1) return;
        var tmp = state.stagedImages[idx + 1];
        state.stagedImages[idx + 1] = state.stagedImages[idx];
        state.stagedImages[idx] = tmp;
        renderStagedImages();
        updatePreview();
      });
      div.querySelector('.del-m').addEventListener('click', function () {
        state.stagedImages.splice(idx, 1);
        renderStagedImages();
        updatePreview();
      });
      div.querySelector('.media-cap').addEventListener('input', function (e) {
        im.caption = e.target.value;
      });
      wrap.appendChild(div);
    });
  }

  function renderStagedVideos() {
    var wrap = $('vidList');
    wrap.innerHTML = '';
    state.stagedVideos.forEach(function (v, idx) {
      var div = document.createElement('div');
      div.className = 'vid-item';
      var status = v.isNew
        ? (v.sizeMb + 'MB · ' + (v.posterBytes ? 'תמונת שער נוצרה ✓' : 'ללא תמונת שער'))
        : 'סרטון קיים בפוסט';
      div.innerHTML =
        '<div class="vid-item-top">' +
          '<div><strong style="font-size:.86rem;color:var(--navy)">🎬 ' + esc(v.filename) + '</strong> <span class="hint">(' + esc(status) + ')</span></div>' +
          '<button type="button" class="icon-btn del-v" aria-label="הסרת סרטון">✕</button>' +
        '</div>' +
        '<video controls preload="metadata" playsinline ' + (v.posterPreviewUrl ? 'poster="' + esc(v.posterPreviewUrl) + '" ' : '') + 'src="' + esc(v.previewUrl) + '"></video>';
      div.querySelector('.del-v').addEventListener('click', function () {
        state.stagedVideos.splice(idx, 1);
        renderStagedVideos();
        updatePreview();
      });
      wrap.appendChild(div);
    });
  }

  function updatePreview() {
    var title = $('pTitle').value;
    var body = $('pBody').value;
    var date = $('pDate').value || todayIL();
    var pinned = $('pPinned').checked;
    var hidden = $('pHidden').checked;
    var cats = getSelectedCats();
    var link = ($('pLink').value || '').trim();
    var linkLabel = ($('pLinkLabel').value || '').trim();
    var hasGift = $('pHasGift').checked;
    var giftName = ($('pGiftName').value || '').trim() || title.trim();

    var catMap = {};
    (state.data.categories || []).forEach(function (c) { catMap[c.key] = c; });

    var tagsHtml = cats.map(function (k) {
      var c = catMap[k];
      return c ? '<span class="pv-tag">' + c.emoji + ' ' + esc(c.name) + '</span>' : '';
    }).join('');

    var coverHtml = '';
    if (state.stagedImages.length) {
      coverHtml = '<div class="pv-cover"><img src="' + esc(state.stagedImages[0].previewUrl) + '" alt="">' +
        (state.stagedImages.length > 1 ? '<span class="pv-badge">📷 ' + state.stagedImages.length + '</span>' : '') + '</div>';
    }

    var fullText = composeFullText(title, body);
    var bodyHtml = fullText ? renderPostText(fullText) : '<p class="muted">התוכן שתכתבי יופיע כאן בתצוגה מקדימה…</p>';

    var vidHtml = state.stagedVideos.length
      ? '<p class="hint" style="margin:8px 0 0">🎬 מצורף ' + (state.stagedVideos.length === 1 ? 'סרטון אחד' : state.stagedVideos.length + ' סרטונים') + '</p>'
      : '';

    var extHtml = /^https?:\/\//i.test(link)
      ? '<span class="pv-ext">🌐 ' + esc(linkLabel || 'לפתיחת הקישור') + '</span>'
      : '';

    var giftHtml = (hasGift && giftName)
      ? '<div class="pv-gift">🎁 רוצים את המתנה? לחצו כאן</div>'
      : '';

    $('livePreview').innerHTML =
      '<article class="pv-post' + (pinned ? ' is-pinned' : '') + '">' +
        '<div class="pv-meta">' +
          '<span class="pv-date">' + esc(formatHeDate(date)) + '</span>' +
          (pinned ? '<span class="pv-pin">📌 נעוץ</span>' : '') +
          (hidden ? '<span class="pv-hidden">🙈 מוסתר</span>' : '') +
          tagsHtml +
        '</div>' +
        coverHtml +
        '<div class="pv-body">' + bodyHtml + '</div>' +
        vidHtml +
        '<div class="pv-actions"><span class="pv-share">🔗 שיתוף הפוסט</span>' + extHtml + '</div>' +
        giftHtml +
      '</article>';
  }

  function applyFormatting(type) {
    var ta = $('pBody');
    var start = ta.selectionStart || 0;
    var end = ta.selectionEnd || 0;
    var sel = ta.value.slice(start, end);
    var ins = '';
    if (type === 'bold') ins = '**' + (sel || 'טקסט מודגש') + '**';
    else if (type === 'italic') ins = '*' + (sel || 'טקסט נטוי') + '*';
    else if (type === 'link') ins = '[' + (sel || 'שם הקישור') + '](https://)';
    ta.value = ta.value.slice(0, start) + ins + ta.value.slice(end);
    ta.focus();
    ta.setSelectionRange(start + ins.length, start + ins.length);
    updatePreview();
  }

  /* ---------- Publish Post ---------- */
  async function handlePublish(e) {
    e.preventDefault();
    $('formError').hidden = true;
    $('publishSuccess').hidden = true;

    var title = $('pTitle').value.trim();
    var body = $('pBody').value.trim();
    var fullText = composeFullText(title, body);
    if (!fullText) {
      $('formError').textContent = 'יש לכתוב תוכן לפוסט לפני הפרסום.';
      $('formError').hidden = false;
      return;
    }

    var date = $('pDate').value || todayIL();
    var cats = getSelectedCats();
    var pinned = $('pPinned').checked;
    var hidden = $('pHidden').checked;
    var link = $('pLink').value.trim();
    var linkLabel = $('pLinkLabel').value.trim();
    var hasGift = $('pHasGift').checked;
    var giftName = hasGift ? ($('pGiftName').value.trim() || title) : '';
    var giftPairs = hasGift ? readGiftLinkRows($('pGiftLinks')) : [];

    if (hasGift && !giftName) {
      $('formError').textContent = 'סימנת שיש מתנה בפוסט — כתבי שם קצר למתנה.';
      $('formError').hidden = false;
      return;
    }

    var isEdit = state.editingPostId !== null;
    var uploadQueue = [];
    state.stagedImages.forEach(function (im) {
      if (im.isNew && im.fullBytes && im.thumbBytes) {
        uploadQueue.push({ path: im.src, bytes: im.fullBytes, label: 'מעלה תמונה (' + im.src + ')…' });
        uploadQueue.push({ path: im.src.replace(/^media\//, 'media/t/'), bytes: im.thumbBytes, label: 'מעלה תמונה ממוזערת…' });
      }
    });
    state.stagedVideos.forEach(function (v) {
      if (v.isNew && v.videoBytes) {
        uploadQueue.push({ path: 'media/video/' + v.filename, bytes: v.videoBytes, label: 'מעלה סרטון (' + v.sizeMb + 'MB)…' });
        if (v.posterBytes) {
          var posterName = v.filename.replace(/\.[^.]+$/, '.jpg');
          uploadQueue.push({ path: 'media/video/' + posterName, bytes: v.posterBytes, label: 'מעלה תמונת שער לסרטון…' });
        }
      }
    });

    var totalSteps = uploadQueue.length + 1 + (hasGift && giftPairs.length ? 1 : 0);
    var doneSteps = 0;

    try {
      showProgress(isEdit ? 'שומר שינויים לפוסט…' : 'מפרסם פוסט חדש לבלוג…', 'מתחיל העלאה…', 10);

      for (var i = 0; i < uploadQueue.length; i++) {
        var item = uploadQueue[i];
        showProgress(isEdit ? 'שומר שינויים…' : 'מפרסם לבלוג…', item.label, Math.round(((doneSteps + 0.5) / totalSteps) * 90));
        await ghPutFile(item.path, bytesToBase64(item.bytes), 'Upload media: ' + item.path, null);
        doneSteps++;
      }

      var ts;
      if (isEdit && date === state.origPostDate && state.origPostTs) {
        ts = state.origPostTs;
      } else if (date === todayIL()) {
        ts = Math.floor(Date.now() / 1000);
      } else {
        ts = Math.floor(new Date(date + 'T12:00:00Z').getTime() / 1000);
      }

      var savedPostId = state.editingPostId;

      showProgress(isEdit ? 'שומר שינויים…' : 'מפרסם לבלוג…', 'מעדכן את posts.json ב-GitHub…', Math.round(((doneSteps + 0.5) / totalSteps) * 92));
      var updatedPostsData = await ghCommitJson('posts.json', state.data, function (doc) {
        doc.posts = doc.posts || [];
        doc.categories = doc.categories || [];
        var postId = isEdit ? state.editingPostId : (doc.posts.reduce(function (mx, p) { return Math.max(mx, Number(p.id) || 0); }, 0) + 1);
        savedPostId = postId;

        var postObj = {
          id: postId,
          ts: ts,
          date: date,
          cats: cats,
          text: fullText,
          images: state.stagedImages.map(function (im) { return { src: im.src, caption: (im.caption || '').trim() }; }),
          videos: state.stagedVideos.length,
          gift: hasGift ? giftName : null
        };
        if (state.stagedVideos.length) {
          postObj.vids = state.stagedVideos.map(function (v) { return v.filename; });
        }
        if (pinned) postObj.pinned = true;
        if (hidden) postObj.hidden = true;
        if (link) {
          postObj.link = link;
          if (linkLabel) postObj.linkLabel = linkLabel;
        }

        if (isEdit) {
          var idx = doc.posts.findIndex(function (p) { return String(p.id) === String(postId); });
          if (idx > -1) doc.posts[idx] = postObj;
          else doc.posts.unshift(postObj);
        } else {
          doc.posts.unshift(postObj);
        }
        return recalcCategoryCounts(doc);
      }, (isEdit ? 'Update post #' + state.editingPostId : 'Add new post') + ' via blog admin');

      state.data = updatedPostsData;
      doneSteps++;

      if (hasGift && giftPairs.length) {
        showProgress('מעדכן מתנה…', 'מעדכן את gifts.json ב-GitHub…', 95);
        state.gifts = await ghCommitJson('gifts.json', state.gifts, function (gdoc) {
          gdoc[giftName] = giftPairs;
          return gdoc;
        }, 'Update gift "' + giftName + '" via blog admin');
      }

      hideProgress();
      renderAll();
      resetEditor();

      $('successTitle').textContent = isEdit ? '🎉 הפוסט עודכן בהצלחה!' : '🎉 הפוסט פורסם בהצלחה!';
      $('successSub').textContent = 'נשמר ב-GitHub (פוסט #' + savedPostId + '). הבלוג יתעדכן אוטומטית תוך כ-30–60 שניות.';
      $('successLink').href = './#p=' + savedPostId;
      $('publishSuccess').hidden = false;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      hideProgress();
      $('formError').textContent = err.message || 'אירעה שגיאה בשמירה ל-GitHub. נסי שוב.';
      $('formError').hidden = false;
    }
  }

  /* ---------- Tab 2: Posts Management ---------- */
  function getFilteredPosts() {
    var q = norm($('postsSearch').value || '').trim();
    var cat = $('postsCatFilter').value;
    var f = state.postsFilter;

    return (state.data.posts || []).filter(function (p) {
      if (cat && (p.cats || []).indexOf(cat) < 0) return false;
      if (f === 'visible' && p.hidden) return false;
      if (f === 'hidden' && !p.hidden) return false;
      if (f === 'pinned' && !p.pinned) return false;
      if (f === 'gift' && !p.gift) return false;
      if (q) {
        var hay = norm(String(p.id) + ' ' + (p.title || '') + ' ' + (p.text || '') + ' ' + (p.gift || ''));
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function renderPostsList() {
    var filtered = getFilteredPosts();
    var total = (state.data.posts || []).length;
    $('postsCount').textContent = 'מציג ' + Math.min(state.postsShown, filtered.length) + ' מתוך ' + filtered.length + ' פוסטים (סה״כ בבלוג: ' + total + ')';

    var catMap = {};
    (state.data.categories || []).forEach(function (c) { catMap[c.key] = c; });

    var wrap = $('postsList');
    wrap.innerHTML = '';

    var slice = filtered.slice(0, state.postsShown);
    if (!slice.length) {
      wrap.innerHTML = '<p class="muted" style="text-align:center;padding:24px 0">לא נמצאו פוסטים מתאימים לסינון.</p>';
      $('postsMoreBtn').hidden = true;
      return;
    }

    slice.forEach(function (p) {
      var split = splitTitleAndBody(p.text);
      var headline = p.title || split.title || (split.body || '').split('\n')[0] || ('פוסט #' + p.id);
      headline = headline.replace(/[*#]/g, '').trim().slice(0, 90);
      var snippet = (split.body || p.text || '').replace(/[*#]/g, '').replace(/\s+/g, ' ').trim().slice(0, 150);

      var thumbHtml = '📝';
      if (p.images && p.images.length) {
        thumbHtml = '<img src="' + esc(thumbUrl(p.images[0].src)) + '" alt="" loading="lazy">';
      } else if (p.vids && p.vids.length) {
        var vPoster = './media/video/' + p.vids[0].replace(/\.[^.]+$/, '.jpg');
        thumbHtml = '<img src="' + esc(vPoster) + '" alt="" loading="lazy" onerror="this.parentNode.textContent=\'🎬\'">';
      }

      var badges = '';
      if (p.pinned) badges += '<span class="mini-badge teal">📌 נעוץ</span>';
      if (p.hidden) badges += '<span class="mini-badge warn">🙈 מוסתר</span>';
      if (p.gift) badges += '<span class="mini-badge">🎁 מתנה</span>';
      if (p.vids && p.vids.length) badges += '<span class="mini-badge">🎬 סרטון</span>';
      (p.cats || []).slice(0, 3).forEach(function (k) {
        var c = catMap[k];
        if (c) badges += '<span class="mini-badge">' + c.emoji + ' ' + esc(c.name) + '</span>';
      });

      var row = document.createElement('div');
      row.className = 'post-row' + (p.hidden ? ' is-hidden' : '');
      row.innerHTML =
        '<div class="post-row-thumb">' + thumbHtml + '</div>' +
        '<div class="post-row-main">' +
          '<div class="post-row-title">' + esc(headline) + '</div>' +
          '<div class="post-row-snip">' + esc(snippet) + '</div>' +
          '<div class="post-row-meta"><span>#' + p.id + '</span> · <span>' + esc(formatHeDate(p.date, p.ts)) + '</span>' + badges + '</div>' +
        '</div>' +
        '<div class="post-row-actions">' +
          '<button type="button" class="btn btn-outline btn-sm act-edit">✏️ עריכה</button>' +
          '<button type="button" class="btn btn-outline btn-sm act-pin">' + (p.pinned ? '📌 בטל נעיצה' : '📌 נעיצה') + '</button>' +
          '<button type="button" class="btn btn-outline btn-sm act-hide">' + (p.hidden ? '👁️ הצג בבלוג' : '🙈 הסתר') + '</button>' +
          '<button type="button" class="btn btn-danger-outline btn-sm act-del">🗑️ מחיקה</button>' +
        '</div>';

      row.querySelector('.act-edit').addEventListener('click', function () { loadPostIntoEditor(p); });
      row.querySelector('.act-pin').addEventListener('click', function () { togglePostFlag(p.id, 'pinned'); });
      row.querySelector('.act-hide').addEventListener('click', function () { togglePostFlag(p.id, 'hidden'); });
      row.querySelector('.act-del').addEventListener('click', function () {
        askConfirm('מחיקת פוסט #' + p.id, 'האם למחוק את הפוסט "' + headline + '" לצמיתות מהבלוג?', '🗑️ כן, למחוק', function () {
          deletePost(p.id);
        });
      });
      wrap.appendChild(row);
    });

    var left = filtered.length - slice.length;
    $('postsMoreBtn').hidden = left <= 0;
    $('postsMoreBtn').textContent = 'הצגת פוסטים נוספים (' + left + ')';
  }

  async function togglePostFlag(postId, field) {
    try {
      showProgress('מעדכן פוסט…', 'שומר שינוי ב-GitHub…', 45);
      state.data = await ghCommitJson('posts.json', state.data, function (doc) {
        var p = (doc.posts || []).find(function (x) { return String(x.id) === String(postId); });
        if (p) {
          if (p[field]) delete p[field];
          else p[field] = true;
        }
        return recalcCategoryCounts(doc);
      }, 'Toggle ' + field + ' on post #' + postId);
      hideProgress();
      renderAll();
      showToast('הפוסט עודכן ונשמר ב-GitHub ✓');
    } catch (err) {
      hideProgress();
      showToast(err.message || 'שגיאה בעדכון הפוסט');
    }
  }

  async function deletePost(postId) {
    try {
      showProgress('מוחק פוסט…', 'מעדכן את posts.json ב-GitHub…', 50);
      state.data = await ghCommitJson('posts.json', state.data, function (doc) {
        doc.posts = (doc.posts || []).filter(function (x) { return String(x.id) !== String(postId); });
        return recalcCategoryCounts(doc);
      }, 'Delete post #' + postId + ' via blog admin');
      hideProgress();
      if (String(state.editingPostId) === String(postId)) resetEditor();
      renderAll();
      showToast('הפוסט נמחק בהצלחה ✓');
    } catch (err) {
      hideProgress();
      showToast(err.message || 'שגיאה במחיקת הפוסט');
    }
  }

  /* ---------- Tab 3: Categories Management ---------- */
  function renderCategoriesList() {
    $('catOrderBar').hidden = !state.catOrderDirty;
    var wrap = $('catsList');
    wrap.innerHTML = '';
    var cats = state.data.categories || [];
    cats.forEach(function (c, idx) {
      var row = document.createElement('div');
      row.className = 'cat-row';
      row.innerHTML =
        '<div class="cat-row-info">' +
          '<div class="cat-emoji">' + esc(c.emoji || '🏷️') + '</div>' +
          '<div><b>' + esc(c.name) + ' <span class="hint">(' + (c.count || 0) + ' פוסטים · <span dir="ltr">' + esc(c.key) + '</span>)</span></b>' +
          '<small>' + esc(c.desc || '') + '</small></div>' +
        '</div>' +
        '<div class="row-actions">' +
          '<button type="button" class="icon-btn cat-up" title="העלאה" ' + (idx === 0 ? 'disabled' : '') + '>▲</button>' +
          '<button type="button" class="icon-btn cat-dn" title="הורדה" ' + (idx === cats.length - 1 ? 'disabled' : '') + '>▼</button>' +
          '<button type="button" class="btn btn-outline btn-sm cat-edit">✏️ עריכה</button>' +
          '<button type="button" class="btn btn-danger-outline btn-sm cat-del">🗑️</button>' +
        '</div>';

      row.querySelector('.cat-up').addEventListener('click', function () {
        if (idx === 0) return;
        var tmp = cats[idx - 1]; cats[idx - 1] = cats[idx]; cats[idx] = tmp;
        state.catOrderDirty = true;
        renderCategoriesList();
      });
      row.querySelector('.cat-dn').addEventListener('click', function () {
        if (idx >= cats.length - 1) return;
        var tmp = cats[idx + 1]; cats[idx + 1] = cats[idx]; cats[idx] = tmp;
        state.catOrderDirty = true;
        renderCategoriesList();
      });
      row.querySelector('.cat-edit').addEventListener('click', function () {
        $('catFormTitle').textContent = 'עריכת קטגוריה: ' + c.name;
        $('catOrigKey').value = c.key;
        $('catEmoji').value = c.emoji || '';
        $('catName').value = c.name || '';
        $('catKey').value = c.key || '';
        $('catKey').readOnly = true;
        $('catDesc').value = c.desc || '';
        $('catForm').hidden = false;
        $('catName').focus();
      });
      row.querySelector('.cat-del').addEventListener('click', function () {
        askConfirm('מחיקת קטגוריה', 'האם למחוק את הקטגוריה "' + c.name + '"? (הפוסטים עצמם לא יימחקו, רק התגית תוסר מהם)', '🗑️ מחיקה', function () {
          deleteCategory(c.key);
        });
      });
      wrap.appendChild(row);
    });
  }

  async function saveCategoryForm(e) {
    e.preventDefault();
    var origKey = $('catOrigKey').value.trim();
    var emoji = ($('catEmoji').value || '✨').trim();
    var name = $('catName').value.trim();
    var desc = $('catDesc').value.trim();
    var key = ($('catKey').value || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!key) key = 'cat_' + Date.now().toString(36);
    if (!name) return;

    try {
      showProgress('שומר קטגוריות…', 'מעדכן posts.json ב-GitHub…', 50);
      state.data = await ghCommitJson('posts.json', state.data, function (doc) {
        doc.categories = doc.categories || [];
        if (origKey) {
          var c = doc.categories.find(function (x) { return x.key === origKey; });
          if (c) { c.emoji = emoji; c.name = name; c.desc = desc; }
        } else {
          if (doc.categories.some(function (x) { return x.key === key; })) {
            key = key + '_' + Math.floor(Math.random() * 90 + 10);
          }
          doc.categories.push({ key: key, name: name, emoji: emoji, desc: desc, count: 0 });
        }
        return recalcCategoryCounts(doc);
      }, (origKey ? 'Update category ' + origKey : 'Add category ' + key) + ' via blog admin');
      hideProgress();
      $('catForm').hidden = true;
      state.catOrderDirty = false;
      renderAll();
      showToast('הקטגוריה נשמרה ב-GitHub ✓');
    } catch (err) {
      hideProgress();
      showToast(err.message || 'שגיאה בשמירת הקטגוריה');
    }
  }

  async function saveCategoryOrder() {
    var orderKeys = (state.data.categories || []).map(function (c) { return c.key; });
    try {
      showProgress('שומר סדר קטגוריות…', 'מעדכן posts.json ב-GitHub…', 50);
      state.data = await ghCommitJson('posts.json', state.data, function (doc) {
        var map = {};
        (doc.categories || []).forEach(function (c) { map[c.key] = c; });
        var ordered = [];
        orderKeys.forEach(function (k) { if (map[k]) { ordered.push(map[k]); delete map[k]; } });
        Object.keys(map).forEach(function (k) { ordered.push(map[k]); });
        doc.categories = ordered;
        return recalcCategoryCounts(doc);
      }, 'Reorder categories via blog admin');
      hideProgress();
      state.catOrderDirty = false;
      renderAll();
      showToast('סדר הקטגוריות נשמר ✓');
    } catch (err) {
      hideProgress();
      showToast(err.message || 'שגיאה בשמירת הסדר');
    }
  }

  async function deleteCategory(key) {
    try {
      showProgress('מוחק קטגוריה…', 'מעדכן posts.json ב-GitHub…', 50);
      state.data = await ghCommitJson('posts.json', state.data, function (doc) {
        doc.categories = (doc.categories || []).filter(function (c) { return c.key !== key; });
        (doc.posts || []).forEach(function (p) {
          if (p.cats) p.cats = p.cats.filter(function (k) { return k !== key; });
        });
        return recalcCategoryCounts(doc);
      }, 'Delete category ' + key + ' via blog admin');
      hideProgress();
      renderAll();
      showToast('הקטגוריה נמחקה ✓');
    } catch (err) {
      hideProgress();
      showToast(err.message || 'שגיאה במחיקת הקטגוריה');
    }
  }

  /* ---------- Tab 4: Gifts Management ---------- */
  function renderGiftsList() {
    var wrap = $('giftsList');
    wrap.innerHTML = '';
    var keys = Object.keys(state.gifts || {});
    if (!keys.length) {
      wrap.innerHTML = '<p class="muted" style="text-align:center;padding:18px 0">אין עדיין מתנות עם קישור הורדה ישיר ב-gifts.json.</p>';
    }

    keys.forEach(function (name) {
      var val = state.gifts[name];
      var links = typeof val === 'string' ? [['🎁 להורדת המתנה', val]] : (Array.isArray(val) ? val : []);
      var row = document.createElement('div');
      row.className = 'gift-row';
      var pillsHtml = links.map(function (pair) {
        return '<a class="gift-pill" href="' + esc(pair[1]) + '" target="_blank" rel="noopener">' + esc(pair[0]) + ' ↗</a>';
      }).join('');
      row.innerHTML =
        '<div class="gift-row-info">' +
          '<div class="cat-emoji">🎁</div>' +
          '<div><b>' + esc(name) + '</b><div class="gift-pills">' + pillsHtml + '</div></div>' +
        '</div>' +
        '<div class="row-actions">' +
          '<button type="button" class="btn btn-outline btn-sm g-edit">✏️ עריכה</button>' +
          '<button type="button" class="btn btn-danger-outline btn-sm g-del">🗑️</button>' +
        '</div>';

      row.querySelector('.g-edit').addEventListener('click', function () {
        openGiftForm(name, links);
      });
      row.querySelector('.g-del').addEventListener('click', function () {
        askConfirm('מחיקת מתנה', 'להסיר את "' + name + '" מ-gifts.json?', '🗑️ מחיקה', function () {
          deleteGift(name);
        });
      });
      wrap.appendChild(row);
    });

    // Posts with gift name not yet in gifts.json
    var unlinked = [];
    var seen = {};
    (state.data.posts || []).forEach(function (p) {
      if (!p.gift) return;
      var cg = cleanGiftKey(p.gift);
      if (seen[cg] || findGiftEntry(p.gift)) return;
      seen[cg] = true;
      unlinked.push({ id: p.id, name: p.gift });
    });
    $('unlinkedGiftsCount').textContent = unlinked.length;
    var uWrap = $('unlinkedGiftsList');
    uWrap.innerHTML = '';
    unlinked.forEach(function (u) {
      var item = document.createElement('div');
      item.className = 'unlinked-item';
      item.innerHTML = '<span><strong>#' + u.id + '</strong> · ' + esc(u.name) + '</span>' +
        '<button type="button" class="btn btn-outline btn-sm">+ הוסף קישור הורדה</button>';
      item.querySelector('button').addEventListener('click', function () {
        openGiftForm(u.name, [['🎁 להורדת המתנה', '']], true);
      });
      uWrap.appendChild(item);
    });
  }

  function openGiftForm(name, links, isNew) {
    $('giftFormTitle').textContent = isNew ? 'הוספת קישור למתנה' : (name ? 'עריכת מתנה' : 'מתנה חדשה');
    $('giftOrigName').value = isNew ? '' : (name || '');
    $('giftNameInput').value = name || '';
    $('giftFormLinks').innerHTML = '';
    if (links && links.length) {
      links.forEach(function (p) { addGiftLinkRow($('giftFormLinks'), p[0], p[1]); });
    } else {
      addGiftLinkRow($('giftFormLinks'), '🎁 להורדת המתנה', '');
    }
    $('giftForm').hidden = false;
    $('giftNameInput').focus();
  }

  async function saveGiftForm(e) {
    e.preventDefault();
    var orig = $('giftOrigName').value.trim();
    var name = $('giftNameInput').value.trim();
    var pairs = readGiftLinkRows($('giftFormLinks'));
    if (!name || !pairs.length) {
      showToast('יש למלא שם מתנה ולפחות קישור אחד תקין');
      return;
    }
    try {
      showProgress('שומר מתנות…', 'מעדכן gifts.json ב-GitHub…', 55);
      state.gifts = await ghCommitJson('gifts.json', state.gifts, function (gdoc) {
        if (orig && orig !== name) delete gdoc[orig];
        gdoc[name] = pairs;
        return gdoc;
      }, 'Update gift "' + name + '" via blog admin');
      hideProgress();
      $('giftForm').hidden = true;
      renderAll();
      showToast('המתנה נשמרה ב-gifts.json ✓');
    } catch (err) {
      hideProgress();
      showToast(err.message || 'שגיאה בשמירת המתנה');
    }
  }

  async function deleteGift(name) {
    try {
      showProgress('מוחק מתנה…', 'מעדכן gifts.json ב-GitHub…', 55);
      state.gifts = await ghCommitJson('gifts.json', state.gifts, function (gdoc) {
        delete gdoc[name];
        return gdoc;
      }, 'Delete gift "' + name + '" via blog admin');
      hideProgress();
      renderAll();
      showToast('המתנה הוסרה מ-gifts.json ✓');
    } catch (err) {
      hideProgress();
      showToast(err.message || 'שגיאה במחיקת המתנה');
    }
  }

  /* ---------- Tab 5: Backup & Settings ---------- */
  function downloadJson(filename, obj) {
    var blob = new Blob([JSON.stringify(obj, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('הקובץ ' + filename + ' ירד למכשיר ✓');
  }

  /* ---------- Render All & Navigation ---------- */
  function renderAll() {
    var postsCount = (state.data.posts || []).length;
    var catsCount = (state.data.categories || []).length;
    var giftsCount = Object.keys(state.gifts || {}).length;

    $('badgePosts').textContent = postsCount;
    $('badgeCats').textContent = catsCount;
    $('badgeGifts').textContent = giftsCount;
    $('backupMeta').textContent = 'בגיבוי כרגע: ' + postsCount + ' פוסטים · ' + catsCount + ' קטגוריות · ' + giftsCount + ' מתנות ב-gifts.json';

    var selCat = $('postsCatFilter').value;
    $('postsCatFilter').innerHTML = '<option value="">כל הקטגוריות</option>';
    (state.data.categories || []).forEach(function (c) {
      var o = document.createElement('option');
      o.value = c.key;
      o.textContent = c.emoji + ' ' + c.name + ' (' + (c.count || 0) + ')';
      $('postsCatFilter').appendChild(o);
    });
    $('postsCatFilter').value = selCat;

    renderEditorCatChips();
    renderPostsList();
    renderCategoriesList();
    renderGiftsList();
    updatePreview();
  }

  function switchTab(tabName) {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.setAttribute('aria-selected', String(b.dataset.tab === tabName));
    });
    Array.prototype.forEach.call(document.querySelectorAll('.panel'), function (p) {
      p.hidden = p.id !== 'panel-' + tabName;
    });
  }

  function showDashboard() {
    $('loginView').hidden = true;
    $('dashView').hidden = false;
    $('headerLogout').hidden = false;
    $('connStatus').textContent = '✓ מחוברת בהצלחה למאגר ' + state.cfg.owner + '/' + state.cfg.repo + ' (ענף ' + state.cfg.branch + ')';
  }

  function doLogout() {
    state.token = '';
    try { localStorage.removeItem(STORAGE_TOKEN); } catch (_) {}
    $('tokenInput').value = '';
    $('dashView').hidden = true;
    $('headerLogout').hidden = true;
    $('loginView').hidden = false;
    $('loginError').hidden = true;
    showToast('התנתקת והמפתח נמחק מהדפדפן ✓');
  }

  /* ---------- Event Wiring & Boot ---------- */
  async function attemptLogin(token, silent) {
    $('loginError').hidden = true;
    $('loginBtn').disabled = true;
    $('loginBtn').textContent = 'בודק הרשאות ב-GitHub…';
    try {
      var repo = await validateTokenAndRepo(token);
      state.token = token;
      state.repoInfo = repo;
      try { localStorage.setItem(STORAGE_TOKEN, token); } catch (_) {}
      showDashboard();
      await loadAllData();
      resetEditor();
      if (!silent) showToast('התחברת בהצלחה! 💜');
    } catch (err) {
      if (!silent) {
        $('loginError').textContent = err.message || 'שגיאה בהתחברות';
        $('loginError').hidden = false;
      } else {
        try { localStorage.removeItem(STORAGE_TOKEN); } catch (_) {}
      }
    } finally {
      $('loginBtn').disabled = false;
      $('loginBtn').textContent = '🔓 התחברות לניהול הבלוג';
    }
  }

  function bindEvents() {
    $('toggleTokenVis').addEventListener('click', function () {
      var inp = $('tokenInput');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    $('loginForm').addEventListener('submit', function (e) {
      e.preventDefault();
      saveConfig($('loginOwner').value, $('loginRepo').value, $('loginBranch').value);
      var tok = $('tokenInput').value.trim();
      if (!tok) return;
      attemptLogin(tok, false);
    });

    $('headerLogout').addEventListener('click', function () {
      askConfirm('התנתקות', 'למחוק את מפתח הגישה מהדפדפן ולהתנתק?', 'התנתקות', doLogout);
    });
    $('settingsLogoutBtn').addEventListener('click', function () {
      askConfirm('התנתקות', 'למחוק את מפתח הגישה מהדפדפן ולהתנתק?', 'התנתקות', doLogout);
    });

    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.addEventListener('click', function () { switchTab(b.dataset.tab); });
    });

    $('successCloseBtn').addEventListener('click', function () { $('publishSuccess').hidden = true; });
    $('successNewBtn').addEventListener('click', function () {
      $('publishSuccess').hidden = true;
      resetEditor();
      switchTab('editor');
    });

    // Editor inputs -> live preview
    ['pTitle', 'pBody', 'pDate', 'pPinned', 'pHidden', 'pLink', 'pLinkLabel', 'pGiftName'].forEach(function (id) {
      $(id).addEventListener('input', updatePreview);
      $(id).addEventListener('change', updatePreview);
    });

    Array.prototype.forEach.call(document.querySelectorAll('.fmt-btn'), function (b) {
      b.addEventListener('click', function () { applyFormatting(b.dataset.fmt); });
    });

    $('pHasGift').addEventListener('change', function () {
      $('giftFields').hidden = !$('pHasGift').checked;
      if ($('pHasGift').checked && !$('pGiftName').value.trim() && $('pTitle').value.trim()) {
        $('pGiftName').value = $('pTitle').value.trim();
      }
      if ($('pHasGift').checked && !$('pGiftLinks').children.length) {
        addGiftLinkRow($('pGiftLinks'), '🎁 להורדת המתנה', '');
      }
      updatePreview();
    });

    $('addPostGiftLink').addEventListener('click', function () {
      addGiftLinkRow($('pGiftLinks'), '🎁 קישור נוסף', '');
    });

    $('imgInput').addEventListener('change', function (e) {
      processImageFiles(e.target.files);
      e.target.value = '';
    });

    $('vidInput').addEventListener('change', function (e) {
      processVideoFile(e.target.files && e.target.files[0]);
      e.target.value = '';
    });

    $('postForm').addEventListener('submit', handlePublish);
    $('resetFormBtn').addEventListener('click', resetEditor);
    $('cancelEditBtn').addEventListener('click', resetEditor);

    // Posts tab
    $('postsSearch').addEventListener('input', function () { state.postsShown = POSTS_PAGE_SIZE; renderPostsList(); });
    $('postsCatFilter').addEventListener('change', function () { state.postsShown = POSTS_PAGE_SIZE; renderPostsList(); });
    Array.prototype.forEach.call($('postsStatusPills').querySelectorAll('.fpill'), function (b) {
      b.addEventListener('click', function () {
        Array.prototype.forEach.call($('postsStatusPills').querySelectorAll('.fpill'), function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        state.postsFilter = b.dataset.filter;
        state.postsShown = POSTS_PAGE_SIZE;
        renderPostsList();
      });
    });
    $('postsMoreBtn').addEventListener('click', function () {
      state.postsShown += POSTS_PAGE_SIZE;
      renderPostsList();
    });

    // Categories tab
    $('openNewCatBtn').addEventListener('click', function () {
      $('catFormTitle').textContent = 'קטגוריה חדשה';
      $('catOrigKey').value = '';
      $('catEmoji').value = '✨';
      $('catName').value = '';
      $('catKey').value = '';
      $('catKey').readOnly = false;
      $('catDesc').value = '';
      $('catForm').hidden = false;
      $('catName').focus();
    });
    $('cancelCatBtn').addEventListener('click', function () { $('catForm').hidden = true; });
    $('catForm').addEventListener('submit', saveCategoryForm);
    $('saveCatOrderBtn').addEventListener('click', saveCategoryOrder);

    // Gifts tab
    $('openNewGiftBtn').addEventListener('click', function () { openGiftForm('', [['🎁 להורדת המתנה', '']], true); });
    $('addGiftFormLink').addEventListener('click', function () { addGiftLinkRow($('giftFormLinks'), '🎁 קישור נוסף', ''); });
    $('cancelGiftBtn').addEventListener('click', function () { $('giftForm').hidden = true; });
    $('giftForm').addEventListener('submit', saveGiftForm);

    // Settings & Backup tab
    $('dlPostsBtn').addEventListener('click', function () { downloadJson('posts.json', state.data); });
    $('dlGiftsBtn').addEventListener('click', function () { downloadJson('gifts.json', state.gifts); });
    $('settingsForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      saveConfig($('setOwner').value, $('setRepo').value, $('setBranch').value);
      try {
        showProgress('בודק חיבור…', 'מתחבר ל-' + state.cfg.owner + '/' + state.cfg.repo + '…', 50);
        await validateTokenAndRepo(state.token);
        await loadAllData();
        hideProgress();
        $('connStatus').textContent = '✓ מחוברת בהצלחה למאגר ' + state.cfg.owner + '/' + state.cfg.repo + ' (ענף ' + state.cfg.branch + ')';
        showToast('ההגדרות נשמרו והחיבור תקין ✓');
      } catch (err) {
        hideProgress();
        showToast(err.message || 'שגיאה בבדיקת החיבור');
      }
    });
    $('refreshDataBtn').addEventListener('click', async function () {
      try {
        showProgress('מרענן נתונים…', 'טוען posts.json ו-gifts.json מ-GitHub…', 55);
        await loadAllData();
        hideProgress();
        showToast('הנתונים עודכנו מ-GitHub ✓');
      } catch (err) {
        hideProgress();
        showToast(err.message || 'שגיאה ברענון');
      }
    });

    // Confirm modal
    $('confirmCancelBtn').addEventListener('click', closeConfirm);
    $('confirmModal').addEventListener('click', function (e) { if (e.target === $('confirmModal')) closeConfirm(); });
    $('confirmOkBtn').addEventListener('click', function () {
      var cb = state.confirmCallback;
      closeConfirm();
      if (cb) cb();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('confirmModal').hidden) closeConfirm();
    });
  }

  function boot() {
    loadConfig();
    bindEvents();
    $('pDate').value = todayIL();

    var savedToken = '';
    try { savedToken = localStorage.getItem(STORAGE_TOKEN) || ''; } catch (_) {}
    if (savedToken) {
      $('tokenInput').value = savedToken;
      attemptLogin(savedToken, true);
    }
  }

  boot();
})();
