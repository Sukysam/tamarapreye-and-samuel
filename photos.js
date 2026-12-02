/* ============================================================
   Shared Event Photo Space
   ------------------------------------------------------------
   Two storage modes:
     • remote — a Google Apps Script Web App that stores files in a
                Drive folder (see apps-script/Code.gs). Set the URL in
                CONFIG.driveEndpoint below or in Host Settings.
     • local  — when no endpoint is set, photos are kept in this
                browser (IndexedDB) so the album stays fully usable.
   Roles (host / guest) are verified by the Apps Script endpoint.
   The passcodes below are ONLY used in local demo mode.
   ============================================================ */
(function () {
  "use strict";

  /* ---------------- CONFIG ---------------- */
  // The values committed here are placeholders. Real values belong in the
  // git-ignored config.local.js (loaded by photos.html before this file),
  // or can be entered once in Host Settings — the browser remembers them.
  var CONFIG = {
    // Public endpoint URL; access codes are verified by the Apps Script backend.
    driveEndpoint: "https://script.google.com/macros/s/AKfycbzh-WsChucJUvB7lcID3vjNXSfReumpZJHKNees5I5aQKWVbYzHdyrhdG5CxPiCSjD05Q/exec",
    // Optional public Drive folder link (shown to hosts as a shortcut).
    driveFolderUrl: "",
    // Album rules (also editable from Host Settings).
    maxFileSizeMB: 100,
    requireApproval: false,
    allowedTypes: [
      "image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif",
      "video/mp4", "video/quicktime", "video/webm", "video/ogg", "video/x-matroska"
    ],
    // Local demo mode only — real roles come from the endpoint.
    demo: { hostCode: "CHANGE-ME-HOST", guestCode: "CHANGE-ME-GUEST" }
  };

  // Merge local overrides so real codes and the endpoint never reach git.
  (function mergeLocalConfig() {
    var local = window.ALBUM_LOCAL_CONFIG;
    if (!local) return;
    Object.keys(local).forEach(function (key) { CONFIG[key] = local[key]; });
  })();

  var SETTINGS_KEY = "album.settings";
  var SESSION_KEY = "album.session";
  var LIKES_KEY = "album.likes";

  /* ---------------- small helpers ---------------- */
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var fmtSize = function (b) {
    if (b < 1024) return b + " B";
    if (b < 1048576) return (b / 1024).toFixed(0) + " KB";
    return (b / 1048576).toFixed(1) + " MB";
  };
  var fmtDate = function (ms) {
    try {
      return new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  };

  /* ---------------- state ---------------- */
  var state = {
    role: null,          // "host" | "guest"
    code: null,
    name: "",
    photos: [],          // all loaded records
    visible: [],         // filtered + sorted (used by the lightbox)
    sort: "newest",
    uploader: "all",
    status: "all",
    search: "",
    mineOnly: false,
    likes: {}            // id -> true (this device only)
  };

  /* ---------------- DOM refs ---------------- */
  var el = {
    roleBadge: $("roleBadge"), switchRole: $("switchRole"),
    gateCard: $("gateCard"), gateForm: $("gateForm"), codeInput: $("codeInput"),
    codeToggle: $("codeToggle"), eyeOpen: document.querySelector(".eye-open"), eyeClosed: document.querySelector(".eye-closed"),
    codeErr: $("codeErr"), nameInput: $("nameInput"), hostToggle: $("hostToggle"), hostCodeField: $("hostCodeField"),
    appView: $("appView"), storageNotice: $("storageNotice"),
    dropzone: $("dropzone"), pickBtn: $("pickBtn"), fileInput: $("fileInput"),
    uploads: $("uploads"), grid: $("grid"), empty: $("empty"), resultCount: $("resultCount"),
    searchInput: $("searchInput"), sortSelect: $("sortSelect"),
    uploaderSelect: $("uploaderSelect"), statusWrap: $("statusWrap"), statusSelect: $("statusSelect"),
    myUploadsBtn: $("myUploadsBtn"), approveAll: $("approveAll"),
    hostPanel: $("hostPanel"), endpointInput: $("endpointInput"), folderInput: $("folderInput"),
    endpointDot: $("endpointDot"), endpointState: $("endpointState"),
    saveEndpoint: $("saveEndpoint"), testEndpoint: $("testEndpoint"), driveFolderLink: $("driveFolderLink"),
    maxSizeInput: $("maxSizeInput"), requireApproval: $("requireApproval"), saveSettings: $("saveSettings"),
    lightbox: $("lightbox"), lbImage: $("lbImage"), lbVideo: $("lbVideo"), lbCaption: $("lbCaption"),
    lbClose: $("lbClose"), lbPrev: $("lbPrev"), lbNext: $("lbNext"),
    toasts: $("toasts")
  };

  /* ============================================================
     Feedback
     ============================================================ */
  function toast(msg, type, ms) {
    var t = document.createElement("div");
    t.className = "toast" + (type ? " " + type : "");
    t.textContent = msg;
    el.toasts.appendChild(t);
    setTimeout(function () { t.remove(); }, ms || 4200);
  }

  // Translate raw server errors into friendly, actionable messages.
  // Common case: the Apps Script still has the placeholder folder ID.
  function friendlyUploadError(msg) {
    var s = String(msg || "");
    if (/PASTE_GOOGLE_DRIVE_FOLDER_URL_OR_ID|not set up yet|does not contain a valid Drive folder ID|looks like placeholder text/i.test(s)) {
      return "The photo album backend isn't set up yet. The host must open the Apps Script editor, set CONFIG.FOLDER to the real Google Drive folder URL or ID, and deploy a new version.";
    }
    if (/Cannot access the Drive folder/i.test(s)) {
      return "Can't access the Drive folder. The host should check that the folder exists and the deploying account has permission.";
    }
    if (/exceeds/i.test(s) && /MB/i.test(s)) return s; // size limit — keep as-is
    if (/Unsupported file type/i.test(s)) return "This file type isn't allowed. Use JPG, PNG, WEBP, GIF, HEIC or MP4/MOV videos.";
    return s;
  }

  /* ============================================================
     Settings
     ============================================================ */
  function loadSettings() {
    try {
      var saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      if (saved.driveEndpoint) CONFIG.driveEndpoint = saved.driveEndpoint;
      if (saved.driveFolderUrl) CONFIG.driveFolderUrl = saved.driveFolderUrl;
      if (typeof saved.maxFileSizeMB === "number") CONFIG.maxFileSizeMB = saved.maxFileSizeMB;
      if (typeof saved.requireApproval === "boolean") CONFIG.requireApproval = saved.requireApproval;
    } catch (e) { /* ignore */ }
    try { state.likes = JSON.parse(localStorage.getItem(LIKES_KEY) || "{}"); } catch (e) { state.likes = {}; }
  }
  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        driveEndpoint: CONFIG.driveEndpoint,
        driveFolderUrl: CONFIG.driveFolderUrl,
        maxFileSizeMB: CONFIG.maxFileSizeMB,
        requireApproval: CONFIG.requireApproval
      }));
    } catch (e) { /* ignore */ }
  }
  function saveLikes() { try { localStorage.setItem(LIKES_KEY, JSON.stringify(state.likes)); } catch (e) { /* ignore */ } }

  function isRemote() { return !!CONFIG.driveEndpoint; }

  /* ============================================================
     Storage — remote (Apps Script) API
     ============================================================ */
  function api(action, payload) {
    return fetch(CONFIG.driveEndpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(Object.assign({ action: action, code: state.code }, payload || {})),
      redirect: "follow"
    }).then(function (res) {
      if (!res.ok) throw new Error("Server error " + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || !data.ok) throw new Error((data && data.error) || "Request failed");
      return data;
    });
  }
  function apiUpload(payload) {
    // Uses fetch (not XHR) because Apps Script POSTs return a 302 redirect
    // to the googleusercontent.com echo endpoint, which XMLHttpRequest fails
    // to follow reliably in some browsers. fetch handles it transparently.
    return fetch(CONFIG.driveEndpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (!res.ok) throw new Error("Server error " + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || !data.ok) throw new Error((data && data.error) || "Upload failed");
      return data;
    });
  }

  /* ============================================================
     Storage — local (IndexedDB) so the album works without a backend
     ============================================================ */
  function idb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open("wedding-album", 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains("photos")) req.result.createObjectStore("photos", { keyPath: "id" });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idbAll() {
    return idb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("photos", "readonly");
        var r = tx.objectStore("photos").getAll();
        r.onsuccess = function () { resolve(r.result || []); };
        r.onerror = function () { reject(r.error); };
      });
    });
  }
  function idbPut(rec) {
    return idb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("photos", "readwrite");
        tx.objectStore("photos").put(rec);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function idbDel(id) {
    return idb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("photos", "readwrite");
        tx.objectStore("photos").delete(id);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function readFileProgress(file, onProgress) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onprogress = function (e) { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      fr.onload = function () { resolve(); };
      fr.onerror = function () { reject(fr.error || new Error("Could not read file")); };
      fr.readAsArrayBuffer(file);
    });
  }
  function toBase64(file, onProgress) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onprogress = function (e) { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      fr.onload = function () { resolve(String(fr.result).split(",")[1] || ""); };
      fr.onerror = function () { reject(fr.error); };
      fr.readAsDataURL(file);
    });
  }

  function displayUrl(rec) {
    if (rec._url) return rec._url;
    if (rec.blob) { rec._url = URL.createObjectURL(rec.blob); return rec._url; }
    return rec.url || "";
  }

  /* ============================================================
     Auth
     ============================================================ */
  function authenticate(code, name) {
    if (isRemote()) {
      return api("auth", { code: code }).then(function (d) {
        return { role: d.role === "host" ? "host" : "guest", name: name };
      });
    }
    // local demo mode — only the host code elevates; everything else is guest
    return new Promise(function (resolve) {
      setTimeout(function () {
        resolve({ role: code === CONFIG.demo.hostCode ? "host" : "guest", name: name });
      }, 250);
    });
  }

  function enterApp(session) {
    state.role = session.role;
    state.code = session.code;
    state.name = session.name || "";
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ role: state.role, code: state.code, name: state.name })); } catch (e) { /* ignore */ }

    el.gateCard.hidden = true;
    el.appView.hidden = false;
    el.roleBadge.hidden = false;
    el.switchRole.hidden = false;
    el.roleBadge.textContent = state.role === "host" ? "Host" : "Guest";
    el.roleBadge.classList.toggle("host", state.role === "host");

    var host = state.role === "host";
    el.statusWrap.hidden = !host;
    el.approveAll.hidden = !host;
    el.hostPanel.hidden = !host;

    el.maxSizeInput.value = CONFIG.maxFileSizeMB;
    el.requireApproval.checked = !!CONFIG.requireApproval;
    el.endpointInput.value = CONFIG.driveEndpoint;
    el.folderInput.value = CONFIG.driveFolderUrl;
    refreshStorageUI();

    loadPhotos().then(function () {
      if (!state.name && el.nameInput.value) { state.name = el.nameInput.value.trim(); persistSession(); }
    });
  }

  function persistSession() {
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ role: state.role, code: state.code, name: state.name })); } catch (e) { /* ignore */ }
  }

  function refreshStorageUI() {
    var remote = isRemote();
    el.storageNotice.hidden = false;
    if (remote) {
      el.storageNotice.className = "notice";
      el.storageNotice.innerHTML = "<strong>Connected.</strong> Photos upload to the event's Google Drive folder.";
      el.endpointDot.className = "dot on";
      el.endpointState.textContent = "Connected to Google Drive";
    } else {
      el.storageNotice.className = "notice warn";
      el.storageNotice.innerHTML = "<strong>Local demo mode.</strong> Photos are stored only in this browser. A host can connect the Google Drive endpoint in Host Settings to share them for real.";
      el.endpointDot.className = "dot off";
      el.endpointState.textContent = "Not connected — running in local demo mode";
    }
    if (CONFIG.driveFolderUrl) {
      el.driveFolderLink.hidden = false;
      el.driveFolderLink.href = CONFIG.driveFolderUrl;
    } else {
      el.driveFolderLink.hidden = true;
    }
  }

  /* ============================================================
     Loading photos
     ============================================================ */
  function reconcile(fetched) {
    // keep records that were added locally while the list was in flight
    var ids = {};
    fetched.forEach(function (r) { ids[r.id] = 1; });
    state.photos.forEach(function (r) { if (!ids[r.id]) fetched.push(r); });
    return fetched;
  }
  function loadPhotos() {
    if (isRemote()) {
      return api("list").then(function (d) {
        state.photos = reconcile((d.photos || []).map(normalize));
        render();
      }).catch(function (err) {
        toast(err.message, "err");
        render();
      });
    }
    return idbAll().then(function (rows) {
      state.photos = reconcile(rows.map(normalize));
      render();
    }).catch(function () {
      render();
    });
  }

  function normalize(r) {
    return {
      id: r.id,
      title: r.title || r.name || "Untitled",
      uploader: r.uploader || "Guest",
      role: r.role || "guest",
      size: r.size || 0,
      type: r.type || "",
      createdAt: r.createdAt || Date.now(),
      likes: r.likes || 0,
      status: r.status || "approved",
      featured: !!r.featured,
      url: r.url || "",
      blob: r.blob || null
    };
  }

  /* ============================================================
     Filter / sort / render
     ============================================================ */
  function canSee(rec) {
    if (state.role === "host") return true;
    return rec.status === "approved";
  }

  function computeVisible() {
    var q = state.search.trim().toLowerCase();
    var list = state.photos.filter(function (r) {
      if (!canSee(r)) return false;
      if (state.uploader !== "all" && r.uploader !== state.uploader) return false;
      if (state.role === "host" && state.status !== "all" && r.status !== state.status) return false;
      if (state.mineOnly && (!state.name || r.uploader !== state.name)) return false;
      if (q && (r.title + " " + r.uploader).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var s = state.sort;
    list.sort(function (a, b) {
      if (s === "oldest") return a.createdAt - b.createdAt;
      if (s === "title") return a.title.localeCompare(b.title);
      if (s === "uploader") return a.uploader.localeCompare(b.uploader);
      if (s === "likes") return b.likes - a.likes || b.createdAt - a.createdAt;
      return b.createdAt - a.createdAt;
    });
    return list;
  }

  function render() {
    state.visible = computeVisible();

    // uploader filter options
    var names = [];
    state.photos.forEach(function (r) { if (names.indexOf(r.uploader) === -1) names.push(r.uploader); });
    names.sort();
    var opts = '<option value="all">Everyone</option>' + names.map(function (n) {
      return '<option value="' + esc(n) + '"' + (state.uploader === n ? " selected" : "") + ">" + esc(n) + "</option>";
    }).join("");
    el.uploaderSelect.innerHTML = opts;

    el.grid.innerHTML = state.visible.map(cardHTML).join("");
    el.empty.hidden = state.visible.length > 0;
    el.resultCount.textContent = state.visible.length + (state.visible.length === 1 ? " item" : " items");
  }

  function cardHTML(r) {
    var url = displayUrl(r);
    var isVideo = /^video\//.test(r.type || "");
    var liked = !!state.likes[r.id];
    var host = state.role === "host";
    var tag = "";
    if (host && r.status === "pending") tag = '<span class="tag pending">Pending review</span>';
    else if (r.featured) tag = '<span class="tag featured">Featured</span>';
    var acts = "";
    if (host) {
      acts = '<div class="acts">' +
        (r.status === "pending" ? '<button class="btn sm" data-act="approve" data-id="' + esc(r.id) + '">Approve</button>' : "") +
        '<button class="btn ghost sm" data-act="feature" data-id="' + esc(r.id) + '">' + (r.featured ? "Unfeature" : "Feature") + "</button>" +
        '<button class="btn ghost sm" data-act="delete" data-id="' + esc(r.id) + '">Delete</button>' +
        "</div>";
    }
    // Likes are host-only (they modify photo metadata), so the like button
    // is only shown to hosts. Guests see a read-only album.
    var likeBtn = host
      ? '<button class="like' + (liked ? " on" : "") + '" data-act="like" data-id="' + esc(r.id) + '" aria-pressed="' + liked + '" aria-label="Like this photo">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-4.4-9.5-8.6A5.4 5.4 0 0 1 12 6a5.4 5.4 0 0 1 9.5 6.4C19 16.6 12 21 12 21Z"/></svg>' +
          "<span>" + (r.likes || 0) + "</span>" +
        "</button>"
      : "";
    var media = isVideo
      ? '<video src="' + esc(url) + '" muted playsinline preload="metadata"></video>' +
        '<span class="play-badge" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>'
      : '<img src="' + esc(url) + '" alt="' + esc(r.title) + '" loading="lazy" />';
    return '<article class="card' + (r.status === "pending" ? " is-pending" : "") + '" data-id="' + esc(r.id) + '">' +
      '<button class="shot" data-act="open" data-id="' + esc(r.id) + '" aria-label="View ' + esc(r.title) + '">' +
        media +
      "</button>" +
      likeBtn +
      '<button class="open" data-act="open" data-id="' + esc(r.id) + '" aria-label="Enlarge ' + esc(r.title) + '">' +
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M15 3h6v6M21 3l-7 7M9 21H3v-6M3 21l7-7"/></svg>' +
      "</button>" +
      '<div class="cap"><span class="t">' + esc(r.title) + '</span><span class="m">' + esc(r.uploader) + " · " + esc(fmtDate(r.createdAt)) + "</span></div>" +
      tag + acts +
      "</article>";
  }

  /* ============================================================
     Uploads
     ============================================================ */
  function validate(file) {
    var type = (file.type || "").toLowerCase();
    var okType = CONFIG.allowedTypes.indexOf(type) !== -1 || /^image\//.test(type) || /^video\//.test(type);
    if (!okType) return "Unsupported file type.";
    if (file.size > CONFIG.maxFileSizeMB * 1048576) return "Larger than " + CONFIG.maxFileSizeMB + " MB.";
    return null;
  }

  function queueUploads(files) {
    Array.prototype.slice.call(files).forEach(function (file) {
      var problem = validate(file);
      var rowId = "u" + Math.random().toString(36).slice(2);
      var row = document.createElement("li");
      row.className = "upload-row";
      row.id = rowId;
      var isVid = file.type.indexOf("video/") === 0;
      row.innerHTML =
        (isVid
          ? '<video class="thumb" src="' + URL.createObjectURL(file) + '" muted playsinline></video>'
          : '<img class="thumb" alt="" src="' + URL.createObjectURL(file) + '" />') +
        '<div class="meta"><span class="nm">' + esc(file.name) + '</span>' +
        '<span class="st">' + esc(fmtSize(file.size)) + "</span>" +
        '<div class="bar"><i></i></div></div>' +
        '<div class="act"></div>';
      el.uploads.appendChild(row);

      if (problem) {
        setRowState(row, "err", "Rejected — " + problem, true);
        toast(file.name + ": " + problem, "err");
        return;
      }
      uploadFile(file, row);
    });
  }

  function setRowProgress(row, pct) {
    var bar = row.querySelector(".bar i");
    if (bar) bar.style.width = Math.max(0, Math.min(100, Math.round(pct * 100))) + "%";
  }
  function setRowState(row, kind, text, showRetry) {
    var st = row.querySelector(".st");
    st.className = "st " + kind;
    st.textContent = text;
    var act = row.querySelector(".act");
    act.innerHTML = "";
    if (showRetry) {
      var b = document.createElement("button");
      b.className = "btn ghost sm";
      b.textContent = "Retry";
      b.addEventListener("click", function () { retryRow(row); });
      act.appendChild(b);
    } else {
      setTimeout(function () { row.remove(); }, 2600);
    }
  }

  var pendingFiles = {};
  function retryRow(row) {
    var f = pendingFiles[row.id];
    if (!f) return;
    uploadFile(f, row);
  }

  function uploadFile(file, row) {
    pendingFiles[row.id] = file;
    var title = file.name.replace(/\.[^.]+$/, "");
    setRowState(row, "", "Uploading…", false);
    setRowProgress(row, 0);

    if (isRemote()) {
      // Read phase (0 → 80%), then the fetch upload (80 → 100%).
      toBase64(file, function (p) { setRowProgress(row, p * 0.8); }).then(function (b64) {
        var payload = {
          action: "upload", code: state.code,
          name: file.name, type: file.type, title: title,
          uploader: state.name || (state.role === "host" ? "Host" : "Guest"),
          role: state.role, dataBase64: b64
        };
        setRowProgress(row, 0.85);
        return apiUpload(payload);
      }).then(function (d) {
        setRowProgress(row, 1);
        var pending = d.photo && d.photo.status === "pending";
        setRowState(row, "ok", pending ? "Uploaded — awaiting host approval" : "Uploaded", false);
        if (d.photo) state.photos.push(normalize(d.photo));
        render();
        toast("Uploaded “" + title + "”", "ok");
      }).catch(function (err) {
        var msg = friendlyUploadError(err.message);
        setRowState(row, "err", "Failed — " + msg, true);
        toast("Upload failed: " + msg, "err", 7000);
      });
      return;
    }

    // local demo mode — real read progress, then persist the blob
    readFileProgress(file, function (p) { setRowProgress(row, p * 0.8); }).then(function () {
      var rec = {
        id: "p" + Date.now() + Math.random().toString(36).slice(2),
        title: title,
        uploader: state.name || (state.role === "host" ? "Host" : "Guest"),
        role: state.role,
        size: file.size,
        type: file.type,
        createdAt: Date.now(),
        likes: 0,
        status: (CONFIG.requireApproval && state.role !== "host") ? "pending" : "approved",
        featured: false,
        blob: file
      };
      return idbPut(rec).then(function () {
        setRowProgress(row, 1);
        setRowState(row, "ok", rec.status === "pending" ? "Uploaded — awaiting host approval" : "Saved", false);
        state.photos.push(normalize(rec));
        render();
        toast("Uploaded “" + title + "”", "ok");
      });
    }).catch(function (err) {
      var msg = friendlyUploadError(err.message);
      setRowState(row, "err", "Failed — " + msg, true);
      toast("Upload failed: " + msg, "err", 7000);
    });
  }

  /* ============================================================
     Card actions (event delegation)
     ============================================================ */
  function findPhoto(id) {
    for (var i = 0; i < state.photos.length; i++) if (state.photos[i].id === id) return state.photos[i];
    return null;
  }

  el.grid.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-act]");
    if (!btn) return;
    var id = btn.getAttribute("data-id");
    var act = btn.getAttribute("data-act");
    if (act === "open") openBox(id);
    else if (act === "like") toggleLike(id);
    else if (act === "approve") moderate(id, "approved");
    else if (act === "feature") feature(id);
    else if (act === "delete") removePhoto(id);
  });

  function toggleLike(id) {
    var r = findPhoto(id);
    if (!r) return;
    var liked = !state.likes[id];
    state.likes[id] = liked;
    if (!liked) delete state.likes[id];
    r.likes = Math.max(0, (r.likes || 0) + (liked ? 1 : -1));
    saveLikes();
    if (isRemote()) api("like", { id: id, delta: liked ? 1 : -1 }).catch(function () { /* best effort */ });
    else if (r.blob) { /* local record persists likes via re-render only */ }
    render();
  }

  function moderate(id, status) {
    var r = findPhoto(id);
    if (!r || state.role !== "host") return;
    if (isRemote()) {
      api("moderate", { id: id, status: status }).then(function () { r.status = status; render(); toast("Photo approved", "ok"); })
        .catch(function (err) { toast(err.message, "err"); });
    } else {
      r.status = status; persistLocal(r); render(); toast("Photo approved", "ok");
    }
  }

  function feature(id) {
    var r = findPhoto(id);
    if (!r || state.role !== "host") return;
    var next = !r.featured;
    if (isRemote()) {
      api("feature", { id: id, featured: next }).then(function () { r.featured = next; render(); })
        .catch(function (err) { toast(err.message, "err"); });
    } else {
      r.featured = next; persistLocal(r); render();
    }
  }

  function removePhoto(id) {
    var r = findPhoto(id);
    if (!r || state.role !== "host") return;
    if (!window.confirm("Delete “" + r.title + "”? This cannot be undone.")) return;
    var done = function () {
      if (r._url) URL.revokeObjectURL(r._url);
      state.photos = state.photos.filter(function (p) { return p.id !== id; });
      render();
      toast("Photo deleted", "ok");
    };
    if (isRemote()) api("delete", { id: id }).then(done).catch(function (err) { toast(err.message, "err"); });
    else idbDel(id).then(done).catch(function (err) { toast(err.message, "err"); });
  }

  function persistLocal(r) {
    if (r.blob) idbPut(r).catch(function () { /* ignore */ });
  }

  el.approveAll.addEventListener("click", function () {
    if (state.role !== "host") return;
    var pending = state.photos.filter(function (r) { return r.status === "pending"; });
    if (!pending.length) { toast("Nothing awaiting approval", "ok"); return; }
    var jobs = pending.map(function (r) { return moderate2(r); });
    Promise.all(jobs).then(function () { render(); toast(pending.length + " photos approved", "ok"); });
  });
  function moderate2(r) {
    if (isRemote()) return api("moderate", { id: r.id, status: "approved" }).then(function () { r.status = "approved"; }).catch(function () { /* skip */ });
    r.status = "approved"; persistLocal(r); return Promise.resolve();
  }

  /* ============================================================
     Lightbox
     ============================================================ */
  var lbIndex = -1, lastFocus = null;
  function openBox(id) {
    lbIndex = state.visible.findIndex(function (r) { return r.id === id; });
    if (lbIndex < 0) return;
    lastFocus = document.activeElement;
    paintBox();
    el.lightbox.hidden = false;
    el.lbClose.focus();
  }
  function paintBox() {
    var r = state.visible[lbIndex];
    if (!r) return;
    var url = displayUrl(r);
    var isVideo = /^video\//.test(r.type || "");
    if (isVideo) {
      el.lbImage.hidden = true;
      el.lbVideo.hidden = false;
      el.lbVideo.src = url;
      el.lbVideo.load();
    } else {
      el.lbVideo.hidden = true;
      el.lbVideo.pause();
      el.lbVideo.removeAttribute("src");
      el.lbImage.hidden = false;
      el.lbImage.src = url;
      el.lbImage.alt = r.title;
    }
    el.lbCaption.innerHTML = esc(r.title) + '<span class="m">' + esc(r.uploader) + " · " + esc(fmtDate(r.createdAt)) + " · " + esc(fmtSize(r.size)) + "</span>";
    var many = state.visible.length > 1;
    el.lbPrev.hidden = !many;
    el.lbNext.hidden = !many;
  }
  function nav(step) {
    if (!state.visible.length) return;
    lbIndex = (lbIndex + step + state.visible.length) % state.visible.length;
    paintBox();
  }
  function closeBox() {
    el.lightbox.hidden = true;
    el.lbImage.src = "";
    el.lbVideo.pause();
    el.lbVideo.removeAttribute("src");
    el.lbVideo.load();
    if (lastFocus) lastFocus.focus();
  }
  el.lbClose.addEventListener("click", closeBox);
  el.lbPrev.addEventListener("click", function () { nav(-1); });
  el.lbNext.addEventListener("click", function () { nav(1); });
  el.lightbox.addEventListener("click", function (e) { if (e.target === el.lightbox) closeBox(); });
  document.addEventListener("keydown", function (e) {
    if (el.lightbox.hidden) return;
    if (e.key === "Escape") closeBox();
    else if (e.key === "ArrowLeft") nav(-1);
    else if (e.key === "ArrowRight") nav(1);
    else if (e.key === "Tab") {
      var f = [el.lbPrev, el.lbNext, el.lbClose].filter(function (b) { return !b.hidden; });
      var i = f.indexOf(document.activeElement);
      e.preventDefault();
      var n = e.shiftKey ? (i - 1 + f.length) % f.length : (i + 1) % f.length;
      f[n].focus();
    }
  });

  /* ============================================================
     Toolbar wiring
     ============================================================ */
  el.sortSelect.addEventListener("change", function () { state.sort = el.sortSelect.value; render(); });
  el.uploaderSelect.addEventListener("change", function () { state.uploader = el.uploaderSelect.value; render(); });
  el.statusSelect.addEventListener("change", function () { state.status = el.statusSelect.value; render(); });
  el.searchInput.addEventListener("input", function () { state.search = el.searchInput.value; render(); });
  el.myUploadsBtn.addEventListener("click", function () {
    if (!state.name) { toast("Add your name when you sign in to use this filter", "err"); return; }
    state.mineOnly = !state.mineOnly;
    el.myUploadsBtn.setAttribute("aria-pressed", String(state.mineOnly));
    render();
  });

  /* ============================================================
     File input + drag & drop
     ============================================================ */
  el.pickBtn.addEventListener("click", function () { el.fileInput.click(); });
  el.fileInput.addEventListener("change", function () {
    if (el.fileInput.files && el.fileInput.files.length) queueUploads(el.fileInput.files);
    el.fileInput.value = "";
  });
  ["dragenter", "dragover"].forEach(function (ev) {
    el.dropzone.addEventListener(ev, function (e) { e.preventDefault(); el.dropzone.classList.add("drag"); });
  });
  ["dragleave", "drop"].forEach(function (ev) {
    el.dropzone.addEventListener(ev, function (e) { e.preventDefault(); el.dropzone.classList.remove("drag"); });
  });
  el.dropzone.addEventListener("drop", function (e) {
    if (e.dataTransfer && e.dataTransfer.files.length) queueUploads(e.dataTransfer.files);
  });

  /* ============================================================
     Host settings
     ============================================================ */
  el.saveEndpoint.addEventListener("click", function () {
    var url = el.endpointInput.value.trim();
    if (url && !/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(url)) {
      if (!window.confirm("That doesn't look like an Apps Script Web App URL (…/macros/s/…/exec). Save anyway?")) return;
    }
    CONFIG.driveEndpoint = url;
    CONFIG.driveFolderUrl = el.folderInput.value.trim();
    saveSettings();
    refreshStorageUI();
    toast(url ? "Drive endpoint saved" : "Drive endpoint cleared — local demo mode", "ok");
    loadPhotos();
  });
  el.testEndpoint.addEventListener("click", function () {
    var saved = CONFIG.driveEndpoint;
    CONFIG.driveEndpoint = el.endpointInput.value.trim() || CONFIG.driveEndpoint;
    if (!CONFIG.driveEndpoint) { CONFIG.driveEndpoint = saved; toast("Add the Web App URL first", "err"); return; }
    toast("Testing connection…", "", 1500);
    api("ping").then(function (d) {
      if (d.folderConfigured === false) {
        // The script is live but the Drive folder is not set up.
        toast("Endpoint live, but Drive folder not set up. " +
          "Set CONFIG.FOLDER in Apps Script and deploy a new version.", "err", 8000);
      } else {
        toast(d.message || "Connection OK", "ok");
      }
    }).catch(function (err) {
      toast("Connection failed: " + err.message, "err");
    }).finally(function () { CONFIG.driveEndpoint = saved || CONFIG.driveEndpoint; });
  });
  el.saveSettings.addEventListener("click", function () {
    var mb = parseInt(el.maxSizeInput.value, 10);
    CONFIG.maxFileSizeMB = (mb >= 1 && mb <= 100) ? mb : 15;
    CONFIG.requireApproval = el.requireApproval.checked;
    el.maxSizeInput.value = CONFIG.maxFileSizeMB;
    saveSettings();
    toast("Album rules saved", "ok");
  });

  /* ============================================================
     Gate + init
     ============================================================ */
  el.codeToggle.addEventListener("click", function () {
    var visible = el.codeInput.type === "password";
    el.codeInput.type = visible ? "text" : "password";
    el.codeToggle.setAttribute("aria-label", visible ? "Hide access code" : "Show access code");
    el.codeToggle.setAttribute("aria-pressed", String(visible));
    el.eyeOpen.hidden = visible;
    el.eyeClosed.hidden = !visible;
  });

  // Hosts can reveal the access-code field; guests submit with no code.
  el.hostToggle.addEventListener("click", function () {
    var hidden = el.hostCodeField.hidden;
    el.hostCodeField.hidden = !hidden;
    el.hostToggle.textContent = hidden ? "Hide host code" : "I\u2019m a host \u2192";
    if (hidden) { el.codeInput.focus(); el.codeInput.required = true; }
    else { el.codeInput.required = false; el.codeInput.value = ""; }
  });

  el.gateForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var name = el.nameInput.value.trim();
    // The host code is optional — if the host code field is visible and
    // filled, we authenticate as host; otherwise we enter as guest (no code).
    var code = (!el.hostCodeField.hidden) ? el.codeInput.value.trim() : "";
    if (!el.hostCodeField.hidden && !code) {
      el.codeErr.textContent = "Please enter the host access code.";
      return;
    }
    el.codeErr.textContent = "";
    var btn = el.gateForm.querySelector("button[type=submit]");
    btn.disabled = true; btn.textContent = "Checking…";
    authenticate(code, name).then(function (s) {
      enterApp({ role: s.role, code: code, name: name });
      toast("Welcome — signed in as " + s.role, "ok");
    }).catch(function (err) {
      el.codeErr.textContent = err.message;
    }).finally(function () {
      btn.disabled = false; btn.textContent = "Enter as Guest";
    });
  });

  el.switchRole.addEventListener("click", function () {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
    location.reload();
  });

  function init() {
    loadSettings();
    el.maxSizeInput.value = CONFIG.maxFileSizeMB;
    el.requireApproval.checked = !!CONFIG.requireApproval;
    el.endpointInput.value = CONFIG.driveEndpoint;
    el.folderInput.value = CONFIG.driveFolderUrl;

    // invite links can carry ?code=…&name=…
    var params = new URLSearchParams(location.search);
    var qCode = params.get("code");
    var qName = params.get("name");
    if (qName) el.nameInput.value = qName;
    if (qCode) el.codeInput.value = qCode;

    var session = null;
    try { session = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null"); } catch (e) { session = null; }

    if (session && session.role === "guest" && qCode && qCode !== session.code) session = null;

    if (session) {
      enterApp(session);
    } else if (qCode) {
      authenticate(qCode, qName || "").then(function (s) {
        enterApp({ role: s.role, code: qCode, name: qName || "" });
      }).catch(function (err) {
        el.codeErr.textContent = err.message;
        el.gateCard.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  }

  init();
})();
