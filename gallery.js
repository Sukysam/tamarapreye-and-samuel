/* gallery.js — public, view-only photo gallery.
   Fetches approved photos from the Apps Script list endpoint (no auth
   required) and renders them in a grid with a read-only lightbox.
   No upload, edit, delete, or like controls are present. */
(function () {
  "use strict";

  var ENDPOINT = (window.ALBUM_LOCAL_CONFIG && window.ALBUM_LOCAL_CONFIG.driveEndpoint)
    || "https://script.google.com/macros/s/AKfycbzh-WsChucJUvB7lcID3vjNXSfReumpZJHKNees5I5aQKWVbYzHdyrhdG5CxPiCSjD05Q/exec";

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var fmtDate = function (t) {
    if (!t) return "";
    var d = new Date(t);
    return isNaN(d.getTime()) ? "" : d.toLocaleDateString();
  };

  var state = { photos: [], index: 0 };

  function api(action, payload) {
    return fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(Object.assign({ action: action }, payload || {})),
      redirect: "follow"
    }).then(function (res) {
      if (!res.ok) throw new Error("Server error " + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || !data.ok) throw new Error((data && data.error) || "Request failed");
      return data;
    });
  }

  function loadPhotos() {
    var notice = $("loadNotice");
    notice.hidden = false;
    notice.className = "notice";
    notice.textContent = "Loading photos…";
    return api("list", {}).then(function (d) {
      state.photos = (d.photos || []).filter(function (p) { return p.status === "approved"; });
      notice.hidden = true;
      render();
    }).catch(function (err) {
      notice.hidden = false;
      notice.className = "notice warn";
      notice.textContent = "Couldn't load photos: " + err.message + ". Please try again later.";
    });
  }

  function render() {
    var grid = $("grid");
    var empty = $("empty");
    var count = $("resultCount");
    var n = state.photos.length;
    count.textContent = n ? n + " item" + (n === 1 ? "" : "s") : "";
    empty.hidden = n > 0;
    grid.innerHTML = state.photos.map(function (r, i) {
      var url = r.url;
      var isVideo = /^video\//.test(r.type || "");
      var media = isVideo
        ? '<video src="' + esc(url) + '" muted playsinline preload="metadata"></video>' +
          '<span class="play-badge" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>'
        : '<img src="' + esc(url) + '" alt="' + esc(r.title) + '" loading="lazy" />';
      return '<article class="card" data-id="' + esc(r.id) + '">' +
        '<button class="shot" data-idx="' + i + '" aria-label="View ' + esc(r.title) + '">' +
          media +
        "</button>" +
        '<div class="cap"><span class="t">' + esc(r.title) + '</span><span class="m">' + esc(r.uploader) + " · " + esc(fmtDate(r.createdAt)) + "</span></div>" +
        "</article>";
    }).join("");
  }

  /* ---------------- Lightbox (read-only) ---------------- */
  function openLightbox(idx) {
    if (!state.photos.length) return;
    state.index = (idx + state.photos.length) % state.photos.length;
    var r = state.photos[state.index];
    var isVideo = /^video\//.test(r.type || "");
    var lbImage = $("lbImage");
    var lbVideo = $("lbVideo");
    if (isVideo) {
      lbImage.hidden = true;
      lbVideo.hidden = false;
      lbVideo.src = r.url;
      lbVideo.load();
    } else {
      lbVideo.hidden = true;
      lbVideo.pause();
      lbVideo.removeAttribute("src");
      lbImage.hidden = false;
      lbImage.src = r.url;
      lbImage.alt = r.title || "";
    }
    $("lbCaption").innerHTML = esc(r.title) + '<span class="m">' + esc(r.uploader) + " · " + esc(fmtDate(r.createdAt)) + "</span>";
    $("lightbox").hidden = false;
    document.body.style.overflow = "hidden";
  }
  function closeLightbox() {
    $("lightbox").hidden = true;
    var lbVideo = $("lbVideo");
    lbVideo.pause();
    lbVideo.removeAttribute("src");
    lbVideo.load();
    document.body.style.overflow = "";
  }

  document.addEventListener("click", function (e) {
    var shot = e.target.closest(".shot");
    if (shot) { openLightbox(parseInt(shot.getAttribute("data-idx"), 10)); return; }
    if (e.target.closest("#lbClose") || e.target.closest("#lightbox") === e.target) { closeLightbox(); return; }
    if (e.target.closest("#lbPrev")) { openLightbox(state.index - 1); return; }
    if (e.target.closest("#lbNext")) { openLightbox(state.index + 1); return; }
  });
  document.addEventListener("keydown", function (e) {
    if ($("lightbox").hidden) return;
    if (e.key === "Escape") closeLightbox();
    else if (e.key === "ArrowLeft") openLightbox(state.index - 1);
    else if (e.key === "ArrowRight") openLightbox(state.index + 1);
  });

  loadPhotos();
})();
