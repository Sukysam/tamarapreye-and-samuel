/* ============================================================
   Wedding Invitation — single-invitation interactions
   Edit the CONFIG block below to personalise the invitation.
   ============================================================ */
(function () {
  "use strict";

  /* ---------------- CONFIG ---------------- */
  var CONFIG = {
    // ISO local date/time of the ceremony
    weddingDate: "2026-12-05T17:00:00",
    // Duration of the calendar entry, in milliseconds (6 hours)
    duration: 6 * 60 * 60 * 1000,
    // Event title for the .ics file
    calendarTitle: "TamaraPreye & Samuel's Wedding",
    // Free-text venue used for the map deep-link and the .ics
    venue: "Glasshouse, Vibes by Ann",
    // Ambient music file. Blank by default: no audio ships with the site, and
    // the music button hides itself when this is empty. Point it at a file
    // (e.g. "assets/music.mp3") to bring the control back.
    music: "",
    // RSVPs are POSTed here to be stored in a Google Sheet. This is the same
    // Apps Script Web App URL used by the album (see apps-script/Code.gs).
    // The endpoint is intentionally public ("Anyone" access) so guests can
    // submit without signing in. Leave empty to keep responses in this
    // browser only — they are then never sent to the hosts.
    rsvpEndpoint: "https://script.google.com/macros/s/AKfycbzh-WsChucJUvB7lcID3vjNXSfReumpZJHKNees5I5aQKWVbYzHdyrhdG5CxPiCSjD05Q/exec"
  };

  // Optional local override (config.local.js, git-ignored) — lets you point at
  // a different endpoint during development without changing this file.
  (function mergeLocalConfig() {
    var local = window.ALBUM_LOCAL_CONFIG;
    if (local && local.rsvpEndpoint) CONFIG.rsvpEndpoint = local.rsvpEndpoint;
  })();

  var WEDDING_DATE = new Date(CONFIG.weddingDate);
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------------- DOM refs ---------------- */
  var $ = function (id) { return document.getElementById(id); };
  var gate = $("gate");
  var envelope = $("envelope");
  var openBtn = $("openBtn");
  var musicBtn = $("music");
  var directions = $("directions");
  var form = $("rsvpForm");
  var success = $("success");
  var successMsg = $("successMsg");
  var guestsField = $("guestsField");
  var lightbox = $("lightbox");
  var lbArt = $("lbArt");
  var lbCaption = $("lbCaption");
  var lbClose = $("lbClose");
  var tourShade = $("tourShade");
  var tourCard = $("tourCard");
  var tourStepLabel = $("tourStep");
  var tourTitle = $("tourTitle");
  var tourDescription = $("tourDescription");
  var tourProgress = $("tourProgress");
  var tourProgressFill = $("tourProgressFill");
  var tourSkip = $("tourSkip");
  var tourBack = $("tourBack");
  var tourNext = $("tourNext");

  /* ---------------- Directions deep-link ---------------- */
  if (directions) {
    directions.href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(CONFIG.venue);
  }

  /* ---------------- Countdown ---------------- */
  var cd = {
    days: document.querySelector('[data-cd="days"]'),
    hours: document.querySelector('[data-cd="hours"]'),
    mins: document.querySelector('[data-cd="mins"]'),
    secs: document.querySelector('[data-cd="secs"]')
  };
  function pad(n) { return String(n).padStart(2, "0"); }
  function renderCountdown() {
    if (!cd.days) return;
    var diff = WEDDING_DATE - new Date();
    if (diff < 0) diff = 0;
    var s = Math.floor(diff / 1000);
    cd.days.textContent  = pad(Math.floor(s / 86400));
    cd.hours.textContent = pad(Math.floor(s % 86400 / 3600));
    cd.mins.textContent  = pad(Math.floor(s % 3600 / 60));
    cd.secs.textContent  = pad(s % 60);
  }
  renderCountdown();
  setInterval(renderCountdown, 1000);

  /* ---------------- Envelope reveal ---------------- */
  if (openBtn) {
    openBtn.addEventListener("click", function () {
      envelope.classList.add("open");
      openBtn.disabled = true;
      setTimeout(function () {
        gate.classList.add("closed");
        gate.setAttribute("aria-hidden", "true");
        document.body.classList.remove("locked");
        startMusic();
        startGuestTour();
      }, reduceMotion ? 0 : 900);
    });
  }

  /* ---------------- First-visit guest tour ---------------- */
  var TOUR_STORAGE_KEY = "wedding-guest-tour-v1";
  var tourSteps = [
    {
      target: ".countdown",
      title: "Your celebration countdown",
      description: "See how long remains until the wedding. Scroll down the invitation to explore the rest of the page."
    },
    {
      target: "#story .h2",
      title: "How our story began",
      description: "The timeline shares a few milestones from our journey together."
    },
    {
      target: "#galleryGrid .shot:first-child",
      title: "A glimpse of us",
      description: "Browse our favourite moments. Select any photo to view it larger."
    },
    {
      target: ".grid-3 .card:first-child",
      title: "The order of the day",
      description: "Find ceremony and reception times, plus a note about the suggested attire."
    },
    {
      target: "#directions",
      title: "Find the venue",
      description: "View the venue details and use Get Directions to open a map."
    },
    {
      target: "#rsvpSection .h2",
      title: "Please RSVP",
      description: "Let us know whether you can join us, and send a message for the couple."
    },
    {
      target: "#gallery a.btn",
      title: "Share and view photos",
      description: "Visit the shared album to add your own pictures and see moments from the celebration."
    }
  ];
  var tourIndex = 0;
  var tourActive = false;
  var tourMoveTimer = null;
  var tourMoveId = 0;
  var tourPositionFrame = null;
  var tourAriaStates = [];

  function tourWasSeen() {
    try { return localStorage.getItem(TOUR_STORAGE_KEY) === "done"; }
    catch (_) { return false; }
  }
  function rememberTourChoice() {
    try { localStorage.setItem(TOUR_STORAGE_KEY, "done"); }
    catch (_) { /* Storage may be unavailable in private browsing. */ }
  }
  function startGuestTour() {
    if (!tourShade || tourWasSeen()) return;
    tourActive = true;
    tourAriaStates = [document.querySelector("main"), document.querySelector("footer"), musicBtn]
      .filter(Boolean)
      .map(function (element) {
        var previous = element.getAttribute("aria-hidden");
        element.setAttribute("aria-hidden", "true");
        return { element: element, previous: previous };
      });
    tourShade.hidden = false;
    document.body.classList.add("tour-active");
    showTourStep(0, true);
  }
  function showTourStep(index, initial) {
    if (!tourActive) return;
    tourIndex = index;
    var step = tourSteps[tourIndex];
    var target = document.querySelector(step.target);
    if (!target) {
      finishTour();
      return;
    }

    tourStepLabel.textContent = "Step " + (tourIndex + 1) + " of " + tourSteps.length;
    tourTitle.textContent = step.title;
    tourDescription.textContent = step.description;
    tourProgress.setAttribute("aria-valuemax", String(tourSteps.length));
    tourProgress.setAttribute("aria-valuenow", String(tourIndex + 1));
    tourProgressFill.style.width = ((tourIndex + 1) / tourSteps.length * 100) + "%";
    tourBack.hidden = tourIndex === 0;
    tourNext.textContent = tourIndex === tourSteps.length - 1 ? "Finish tour" : "Next";

    var moveId = ++tourMoveId;
    if (tourMoveTimer) window.clearTimeout(tourMoveTimer);
    target.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "center"
    });
    tourMoveTimer = window.setTimeout(function () {
      if (!tourActive || moveId !== tourMoveId) return;
      positionTour(target);
      if (initial) tourTitle.focus({ preventScroll: true });
    }, reduceMotion ? 0 : 450);
  }
  function positionTour(target) {
    var rect = target.getBoundingClientRect();
    var pad = 8;
    tourShade.style.setProperty("--spot-left", Math.max(0, rect.left - pad) + "px");
    tourShade.style.setProperty("--spot-top", Math.max(0, rect.top - pad) + "px");
    tourShade.style.setProperty("--spot-width", Math.min(window.innerWidth, rect.width + pad * 2) + "px");
    tourShade.style.setProperty("--spot-height", Math.min(window.innerHeight, rect.height + pad * 2) + "px");

    if (window.innerWidth > 640) {
      tourCard.style.transform = "none";
      var cardRect = tourCard.getBoundingClientRect();
      var left = Math.max(16, Math.min(
        rect.left + rect.width / 2 - cardRect.width / 2,
        window.innerWidth - cardRect.width - 16
      ));
      var below = rect.bottom + 20;
      var top = below + cardRect.height <= window.innerHeight - 16
        ? below
        : rect.top - cardRect.height - 20;
      top = Math.max(16, Math.min(top, window.innerHeight - cardRect.height - 16));
      tourShade.style.setProperty("--card-left", left + "px");
      tourShade.style.setProperty("--card-top", top + "px");
    }
  }
  function finishTour() {
    if (!tourActive) return;
    rememberTourChoice();
    tourActive = false;
    tourMoveId++;
    if (tourMoveTimer) window.clearTimeout(tourMoveTimer);
    if (tourPositionFrame) window.cancelAnimationFrame(tourPositionFrame);
    tourShade.hidden = true;
    document.body.classList.remove("tour-active");
    tourAriaStates.forEach(function (state) {
      if (state.previous === null) state.element.removeAttribute("aria-hidden");
      else state.element.setAttribute("aria-hidden", state.previous);
    });
    tourAriaStates = [];
    tourShade.style.removeProperty("--spot-left");
    tourShade.style.removeProperty("--spot-top");
    tourShade.style.removeProperty("--spot-width");
    tourShade.style.removeProperty("--spot-height");
    tourShade.style.removeProperty("--card-left");
    tourShade.style.removeProperty("--card-top");
    var firstHeading = document.querySelector("#top h1");
    if (firstHeading) {
      firstHeading.setAttribute("tabindex", "-1");
      firstHeading.focus({ preventScroll: true });
    }
  }
  if (tourSkip) tourSkip.addEventListener("click", finishTour);
  if (tourBack) {
    tourBack.addEventListener("click", function () {
      if (tourIndex > 0) showTourStep(tourIndex - 1, false);
    });
  }
  if (tourNext) {
    tourNext.addEventListener("click", function () {
      if (tourIndex === tourSteps.length - 1) finishTour();
      else showTourStep(tourIndex + 1, false);
    });
  }
  if (tourShade) {
    document.addEventListener("keydown", function (event) {
      if (!tourActive) return;
      if (event.key === "Escape") {
        event.preventDefault();
        finishTour();
        return;
      }
      if (event.key !== "Tab") return;
      var buttons = Array.prototype.slice.call(
        tourCard.querySelectorAll("button:not([disabled]):not([hidden])")
      );
      if (!buttons.length) return;
      var first = buttons[0];
      var last = buttons[buttons.length - 1];
      if (!tourCard.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
    window.addEventListener("resize", function () {
      if (tourActive) {
        var target = document.querySelector(tourSteps[tourIndex].target);
        if (target) positionTour(target);
      }
    });
    window.addEventListener("scroll", function () {
      if (!tourActive || tourPositionFrame) return;
      tourPositionFrame = window.requestAnimationFrame(function () {
        tourPositionFrame = null;
        if (!tourActive) return;
        var target = document.querySelector(tourSteps[tourIndex].target);
        if (target) positionTour(target);
      });
    }, { passive: true });
  }

  /* ---------------- Ambient music ---------------- */
  var audio = null;
  function setMusicUI(playing) {
    musicBtn.classList.toggle("paused", !playing);
    musicBtn.setAttribute("aria-pressed", String(playing));
    musicBtn.setAttribute("aria-label", playing ? "Pause ambient music" : "Play ambient music");
  }
  function ensureAudio() {
    if (!audio) {
      audio = new Audio(CONFIG.music);
      audio.loop = true;
      audio.preload = "none";
    }
    return audio;
  }
  function playMusic() {
    if (!CONFIG.music || reduceMotion) return;
    ensureAudio().play().then(function () { setMusicUI(true); }).catch(function () { setMusicUI(false); });
  }
  function startMusic() { playMusic(); }
  if (musicBtn) {
    if (!CONFIG.music) {
      // Nothing to play — hide the control rather than offer a dead button.
      musicBtn.hidden = true;
    } else {
      musicBtn.addEventListener("click", function () {
        if (!audio || audio.paused) { playMusic(); }
        else { audio.pause(); setMusicUI(false); }
      });
    }
  }

  /* ---------------- Scroll reveal ---------------- */
  var reveals = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
      });
    }, { threshold: 0.15 });
    reveals.forEach(function (el) { io.observe(el); });
  } else {
    reveals.forEach(function (el) { el.classList.add("in"); });
  }

  /* ---------------- Gallery lightbox ---------------- */
  var lastFocus = null;
  function openBox(shot) {
    var art = shot.querySelector(".ph");
    lastFocus = shot;
    lbCaption.textContent = shot.dataset.caption || "";
    lbArt.className = "ph " + (art ? art.className.replace("ph ", "") : "");
    lbArt.replaceChildren();
    var image = art && art.querySelector("img");
    if (image) {
      var enlarged = image.cloneNode();
      enlarged.removeAttribute("loading");
      lbArt.appendChild(enlarged);
    }
    lightbox.hidden = false;
    lbClose.focus();
  }
  function closeBox() {
    lightbox.hidden = true;
    if (lastFocus) lastFocus.focus();
  }
  document.querySelectorAll(".shot").forEach(function (shot) {
    shot.addEventListener("click", function () { openBox(shot); });
  });
  if (lbClose) lbClose.addEventListener("click", closeBox);
  if (lightbox) {
    lightbox.addEventListener("click", function (e) { if (e.target === lightbox) closeBox(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !lightbox.hidden) closeBox();
    });
  }

  /* ---------------- RSVP form ---------------- */
  var nameInput = $("name");
  var emailInput = $("email");
  var noteInput = $("note");

  function setErr(id, msg) {
    var el = $(id);
    if (el) el.textContent = msg || "";
    return !msg;
  }
  function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }

  form.addEventListener("change", function (e) {
    if (e.target.name === "attending") {
      guestsField.style.display = e.target.value === "no" ? "none" : "block";
    }
  });

  function showThanks(name, attending, notify) {
    form.style.display = "none";
    successMsg.textContent = attending === "yes"
      ? "Wonderful — we can't wait to see you, " + name.split(" ")[0] + "."
      : "Thank you for letting us know, " + name.split(" ")[0] + ". You'll be missed.";
    // In-app notification: surface email delivery status.
    var note = $("notifyNote");
    if (note) {
      var lines = [];
      if (notify) {
        if (notify.guest && notify.guest.ok && !notify.guest.skipped) {
          lines.push(attending === "yes"
            ? "A confirmation email with your entry pass (QR code) has been sent to your inbox."
            : "A confirmation email has been sent to your inbox.");
          lines.push("If you don't see it, please check your spam or junk folder.");
        } else if (notify.guest && notify.guest.error) {
          lines.push("We received your response, but the confirmation email could not be sent.");
        }
      }
      note.textContent = lines.join(" ");
      note.style.display = lines.length ? "" : "none";
    }
    success.classList.add("show");
  }

  function sendRsvp(entry) {
    // Without a backend the response stays on this device — the hosts do not
    // receive it. Set CONFIG.rsvpEndpoint (config.local.js) to store it.
    if (!CONFIG.rsvpEndpoint) {
      console.warn("[RSVP] CONFIG.rsvpEndpoint is not set — this response was NOT sent to the hosts.");
      try {
        var all = JSON.parse(localStorage.getItem("wedding-rsvp") || "[]");
        all.push({
          name: entry.name, email: entry.email, attending: entry.attending,
          guests: entry.guests, note: entry.note, ts: new Date().toISOString()
        });
        localStorage.setItem("wedding-rsvp", JSON.stringify(all));
      } catch (_) { /* storage may be unavailable (private mode) */ }
      return Promise.resolve();
    }
    // Sent as "text/plain" — a CORS "simple request", so no pre-flight is needed.
    return fetch(CONFIG.rsvpEndpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(entry)
    }).then(function (res) {
      if (!res.ok) throw new Error("Server error " + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || !data.ok) throw new Error((data && data.error) || "Could not send your response.");
      return data;
    });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var name = nameInput.value.trim();
    var email = emailInput.value.trim();
    var attending = form.querySelector('input[name="attending"]:checked');
    var ok = true;

    ok = setErr("nameErr", name.length < 2 ? "Please enter your full name." : "") && ok;
    ok = setErr("emailErr", validEmail(email) ? "" : "Please enter a valid email address.") && ok;
    ok = setErr("attendErr", attending ? "" : "Please let us know if you can attend.") && ok;
    ok = setErr("formErr", "") && ok;

    if (!ok) {
      var firstErr = form.querySelector(".err:not(:empty)");
      if (firstErr) firstErr.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    var entry = {
      action: "rsvp",
      name: name,
      email: email,
      attending: attending.value,
      // Guest count is fixed at 1 per invitation. A decline records 0.
      guests: attending.value === "yes" ? "1" : "0",
      note: noteInput.value.trim()
    };

    var submitBtn = form.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    submitBtn.textContent = "Sending…";

    sendRsvp(entry).then(function (data) {
      showThanks(name, attending.value, data && data.notify);
    }).catch(function (err) {
      setErr("formErr", err.message || "Something went wrong. Please try again.");
    }).finally(function () {
      submitBtn.disabled = false;
      submitBtn.textContent = "Send Response";
    });
  });

  /* ---------------- Add to calendar (.ics) ---------------- */
  var addCal = $("addCal");
  if (addCal) {
    addCal.addEventListener("click", function () {
      function stamp(d) { return d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z"; }
      var start = WEDDING_DATE;
      var end = new Date(start.getTime() + CONFIG.duration);
      var ics = [
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//WeddingIV//EN", "BEGIN:VEVENT",
        "UID:" + Date.now() + "@wedding",
        "DTSTAMP:" + stamp(new Date()),
        "DTSTART:" + stamp(start),
        "DTEND:" + stamp(end),
        "SUMMARY:" + CONFIG.calendarTitle,
        "LOCATION:" + CONFIG.venue.replace(/,/g, "\\,"),
        "DESCRIPTION:Wedding celebration at 5 PM. Formal attire in pink and burgundy.",
        "END:VEVENT", "END:VCALENDAR"
      ].join("\r\n");
      var a = document.createElement("a");
      a.href = "data:text/calendar;charset=utf-8," + encodeURIComponent(ics);
      a.download = "tamarapreye-samuel-wedding.ics";
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
  }

  /* ---------------- Falling petals ---------------- */
  var canvas = $("petals");
  if (canvas && !reduceMotion) {
    var ctx = canvas.getContext("2d");
    var petals = [];
    var colors = ["rgba(231,166,184,", "rgba(200,107,138,", "rgba(107,21,48,"];
    function resize() { canvas.width = window.innerWidth; canvas.height = window.innerHeight; }
    resize();
    window.addEventListener("resize", resize);
    var count = window.innerWidth < 600 ? 14 : 26;
    for (var i = 0; i < count; i++) {
      petals.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: 3 + Math.random() * 5,
        sp: 0.25 + Math.random() * 0.6,
        sway: Math.random() * Math.PI * 2,
        swaySp: 0.005 + Math.random() * 0.012,
        rot: Math.random() * Math.PI,
        rotSp: (0.005 + Math.random() * 0.02) * (Math.random() < 0.5 ? -1 : 1),
        c: colors[i % colors.length],
        a: 0.12 + Math.random() * 0.28
      });
    }
    (function draw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      petals.forEach(function (p) {
        p.sway += p.swaySp; p.rot += p.rotSp; p.y += p.sp;
        if (p.y > canvas.height + 20) { p.y = -20; p.x = Math.random() * canvas.width; }
        var x = p.x + Math.sin(p.sway) * 22;
        ctx.save();
        ctx.translate(x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.c + p.a + ")";
        ctx.beginPath();
        ctx.ellipse(0, 0, p.r, p.r * 0.62, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
      requestAnimationFrame(draw);
    })();
  }

  /* ---------------- Service worker + push notifications ---------------- */
  // Registers the service worker and offers push opt-in after RSVP.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(function () { /* offline/unsupported */ });
  }

  window.enablePushNotifications = function () {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      alert("This browser does not support push notifications.");
      return;
    }
    fetch(CONFIG.rsvpEndpoint + "?action=push-config").then(function (r) { return r.json(); }).then(function (cfg) {
      if (!cfg || !cfg.enabled || !cfg.vapidPublicKey) {
        alert("Push notifications are not configured for this site.");
        return;
      }
      var key = urlB64ToUint8Array(cfg.vapidPublicKey);
      return navigator.serviceWorker.ready.then(function (reg) {
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      }).then(function (sub) {
        return fetch(CONFIG.rsvpEndpoint, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({
            action: "pushsub", subscribe: true,
            endpoint: sub.endpoint,
            p256dh: btoa(String.fromCharCode.apply(null, new Uint8Array(sub.getKey("p256dh")))),
            auth: btoa(String.fromCharCode.apply(null, new Uint8Array(sub.getKey("auth"))))
          })
        });
      }).then(function () { alert("Push notifications enabled."); });
    }).catch(function (err) { alert("Could not enable push: " + err.message); });
  };

  function urlB64ToUint8Array(base64String) {
    var padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    var raw = window.atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
})();
