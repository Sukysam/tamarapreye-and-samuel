(function () {
  "use strict";

  var ENDPOINT = "https://script.google.com/macros/s/AKfycbzh-WsChucJUvB7lcID3vjNXSfReumpZJHKNees5I5aQKWVbYzHdyrhdG5CxPiCSjD05Q/exec";
  var HOST_CODES = ["HOST-2026"];
  var CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  var stats = { valid: 0, duplicate: 0, invalid: 0, expired: 0 };
  var scanner = null;
  var stream = null;
  var scanActive = false;
  var scanTimer = null;
  var scanTimeout = null;
  var scannerSession = 0;
  var frameBusy = false;
  var verifyBusy = false;
  var lastBadPayload = "";
  var lastBadAt = 0;
  var audioContext = null;
  var activeNotification = null;
  var canvas = document.createElement("canvas");
  var canvasContext = canvas.getContext("2d", { willReadFrequently: true });
  var video = document.getElementById("scannerVideo");

  function $(id) { return document.getElementById(id); }

  $("authBtn").addEventListener("click", unlock);
  $("hostCode").addEventListener("keydown", function (event) {
    if (event.key === "Enter") unlock();
  });
  $("verifyBtn").addEventListener("click", verify);
  $("codeInput").addEventListener("keydown", function (event) {
    if (event.key === "Enter") verify();
  });
  $("scanBtn").addEventListener("click", startScanner);
  $("stopScanBtn").addEventListener("click", function () {
    stopScanner("Camera stopped. You can scan again or enter the code manually.");
  });

  function unlock() {
    var message = $("authMessage");
    if (HOST_CODES.indexOf($("hostCode").value.trim()) === -1) {
      message.textContent = "That staff access code was not recognized. Please try again.";
      message.style.color = "var(--err)";
      $("hostCode").focus();
      return;
    }
    $("authCard").classList.add("hidden");
    $("verifyUI").classList.remove("hidden");
    $("codeInput").focus();

    var params = new URLSearchParams(window.location.search);
    if (params.getAll("code").length === 1) {
      var linkedCode = normalizeCode(params.get("code"));
      if (linkedCode) {
        $("codeInput").value = linkedCode;
        verify();
      }
    }
  }

  function normalizeCode(value) {
    var code = String(value || "").trim().toUpperCase();
    var formatted = code.match(/^WED-([A-Z0-9]{4})-([A-Z0-9]{4})-([A-Z0-9]{4})$/);
    if (formatted) {
      var token = formatted[1] + formatted[2] + formatted[3];
      if (isValidToken(token)) return "WED-" + formatted[1] + "-" + formatted[2] + "-" + formatted[3];
    } else if (code.length === 12 && isValidToken(code)) {
      return "WED-" + code.match(/.{4}/g).join("-");
    }
    return "";
  }

  function isValidToken(token) {
    for (var i = 0; i < token.length; i++) {
      if (CODE_ALPHABET.indexOf(token.charAt(i)) === -1) return false;
    }
    return token.length === 12;
  }

  function codeFromPayload(rawValue) {
    var raw = String(rawValue || "").trim();
    var directCode = normalizeCode(raw);
    if (directCode) return directCode;

    var url;
    try {
      url = new URL(raw);
    } catch (error) {
      return "";
    }

    var current = new URL(window.location.href);
    var trustedPage = url.protocol === "https:" &&
      url.origin === current.origin &&
      url.pathname === current.pathname &&
      !url.username && !url.password && !url.hash &&
      url.searchParams.getAll("code").length === 1 &&
      Array.from(url.searchParams.keys()).length === 1;
    if (!trustedPage) return "";
    return normalizeCode(url.searchParams.get("code"));
  }

  async function verify() {
    if (verifyBusy) return;
    var code = normalizeCode($("codeInput").value);
    if (!code) {
      showResult({
        status: "invalid",
        error: "Enter a valid entry code in the format WED-XXXX-XXXX-XXXX."
      });
      $("codeInput").focus();
      return;
    }

    stopScanner();
    verifyBusy = true;
    $("verifyBtn").disabled = true;
    showResult({ status: "loading" });

    var controller = typeof AbortController === "undefined" ? null : new AbortController();
    var requestTimer = window.setTimeout(function () {
      if (controller) controller.abort();
    }, 15000);

    try {
      var response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "verify", code: code, staff: "staff" }),
        signal: controller ? controller.signal : undefined
      });
      if (!response.ok) throw new Error("The verification service returned an error. Please try again.");
      var data = await response.json();
      showResult(data);
      if (data.status === "valid") feedback("success");
      else if (data.status === "duplicate" || data.status === "invalid" || data.status === "expired") feedback("error");
      $("codeInput").value = "";
      $("codeInput").focus();
    } catch (error) {
      showResult({
        status: "error",
        error: error.name === "AbortError"
          ? "The check took too long. Check your connection and try again."
          : "Could not reach the verification service. Check your connection and try again."
      });
      feedback("error");
    } finally {
      window.clearTimeout(requestTimer);
      verifyBusy = false;
      $("verifyBtn").disabled = false;
    }
  }

  function showResult(data) {
    var title = "";
    var message = "";
    var type = "info";
    var duration = 8000;
    if (data.status === "loading") {
      title = "Checking entry";
      message = "Contacting the secure verification service.";
      type = "info";
      duration = 15000;
    } else if (data.ok && data.status === "valid") {
      stats.valid++;
      title = "Entry granted";
      message = (data.name || "Guest") + "\nAttending: " + (data.attending || "Yes") + " · Guests: " + (data.guests || 0);
      type = "success";
    } else if (data.status === "duplicate") {
      stats.duplicate++;
      title = "Already checked in";
      message = (data.name || "Guest") + "\nGuests: " + (data.guests || 0);
      if (data.usedAt) {
        var usedDate = new Date(data.usedAt);
        if (!isNaN(usedDate.getTime())) {
          message += "\nLast entry: " + usedDate.toLocaleString();
        }
      }
      message += "\nThis entry code has already been used.";
      type = "warning";
      duration = 10000;
    } else if (data.status === "expired") {
      stats.expired++;
      title = "Code expired";
      message = (data.name ? data.name + "\n" : "") + (data.error || "This entry code has expired.");
      type = "error";
      duration = 10000;
    } else if (data.status === "error") {
      title = "Connection error";
      message = data.error || "Please try again.";
      type = "error";
      duration = 10000;
    } else {
      stats.invalid++;
      title = "Invalid code";
      message = data.error || "This code was not recognized.";
      type = "error";
      duration = 10000;
    }

    $("statValid").textContent = stats.valid;
    $("statDup").textContent = stats.duplicate;
    $("statInv").textContent = stats.invalid + stats.expired;
    showNotification(type, title, message, duration);
  }

  function showNotification(type, title, message, duration) {
    var host = $("notificationHost");
    var previousFocus = document.activeElement;
    if (activeNotification) dismissNotification(activeNotification, true);

    var icons = { success: "✓", error: "×", warning: "!", info: "i" };
    var toast = document.createElement("section");
    toast.className = "notification notification-" + type + " is-entering";
    toast.setAttribute("role", type === "error" ? "alert" : "status");
    toast.setAttribute("aria-atomic", "true");
    toast._remaining = duration;
    toast._dismissed = false;
    toast._returnFocus = previousFocus;
    toast.style.setProperty("--notice-duration", duration + "ms");

    var icon = document.createElement("span");
    icon.className = "notification-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = icons[type] || icons.info;

    var content = document.createElement("div");
    content.className = "notification-content";
    var heading = document.createElement("h2");
    heading.className = "notification-title";
    heading.textContent = title;
    var description = document.createElement("p");
    description.className = "notification-message";
    description.textContent = message;
    content.appendChild(heading);
    content.appendChild(description);

    var close = document.createElement("button");
    close.type = "button";
    close.className = "notification-close";
    close.setAttribute("aria-label", "Dismiss notification");
    close.textContent = "×";
    close.addEventListener("click", function () {
      var shouldRestoreFocus = document.activeElement === close;
      dismissNotification(toast, false);
      if (shouldRestoreFocus && toast._returnFocus && toast._returnFocus.isConnected) {
        toast._returnFocus.focus();
      }
    });

    var progress = document.createElement("div");
    progress.className = "notification-progress";
    progress.setAttribute("aria-hidden", "true");
    toast.appendChild(icon);
    toast.appendChild(content);
    toast.appendChild(close);
    toast.appendChild(progress);
    host.appendChild(toast);
    activeNotification = toast;

    toast.addEventListener("mouseenter", function () { pauseNotification(toast); });
    toast.addEventListener("mouseleave", function () { resumeNotification(toast); });
    toast.addEventListener("focusin", function () { pauseNotification(toast); });
    toast.addEventListener("focusout", function (event) {
      if (!toast.contains(event.relatedTarget)) resumeNotification(toast);
    });
    toast.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        event.preventDefault();
        dismissNotification(toast, false);
        if (toast._returnFocus && toast._returnFocus.isConnected) toast._returnFocus.focus();
      }
    });

    window.requestAnimationFrame(function () { toast.classList.remove("is-entering"); });
    resumeNotification(toast);
  }

  function pauseNotification(toast) {
    if (toast._dismissed || toast._timer === undefined) return;
    window.clearTimeout(toast._timer);
    toast._timer = undefined;
    toast._remaining = Math.max(0, toast._remaining - (Date.now() - toast._startedAt));
    toast.classList.add("is-paused");
  }

  function resumeNotification(toast) {
    if (toast._dismissed || toast._timer !== undefined || toast._remaining <= 0) return;
    toast.classList.remove("is-paused");
    toast._startedAt = Date.now();
    toast._timer = window.setTimeout(function () {
      toast._timer = undefined;
      dismissNotification(toast, false);
    }, toast._remaining);
  }

  function dismissNotification(toast, immediate) {
    if (!toast || !toast.isConnected) return;
    toast._dismissed = true;
    if (toast._timer !== undefined) window.clearTimeout(toast._timer);
    toast._timer = undefined;
    if (activeNotification === toast) activeNotification = null;
    if (immediate) {
      toast.remove();
      return;
    }
    toast.classList.remove("is-entering");
    toast.classList.add("is-leaving");
    window.setTimeout(function () { toast.remove(); }, 220);
  }

  async function startScanner() {
    if (scanActive) return;
    if (window.AudioContext || window.webkitAudioContext) {
      try {
        var AudioContextClass = window.AudioContext || window.webkitAudioContext;
        audioContext = audioContext || new AudioContextClass();
        if (audioContext.state === "suspended") audioContext.resume().catch(function () {});
      } catch (error) {
        audioContext = null;
      }
    }
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cameraError("Camera access requires a supported browser on a secure HTTPS page. Enter the code manually instead.");
      return;
    }

    var session = ++scannerSession;
    scanActive = true;
    $("scanBtn").disabled = true;
    $("scannerWrap").classList.add("open");
    $("cameraHelp").textContent = "Use a well-lit area and hold the pass steady inside the frame.";
    $("cameraHelp").style.color = "";
    setScanStatus("Requesting camera access…");
    try {
      scanTimeout = window.setTimeout(function () {
        if (session !== scannerSession || !scanActive) return;
        stopScanner("Scanning timed out after 90 seconds. Try again or enter the printed code.");
        cameraError("No valid pass was detected before the scan timed out.");
      }, 90000);

      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      });
      if (!scanActive || session !== scannerSession) {
        stream.getTracks().forEach(function (track) { track.stop(); });
        stream = null;
        return;
      }
      video.srcObject = stream;
      await video.play();
      setScanStatus("Center the QR code inside the frame.");
      feedback("scanning");
      stream.getVideoTracks().forEach(function (track) {
        track.addEventListener("ended", function () {
          if (scanActive) {
            stopScanner("Camera disconnected. You can try again or enter the code manually.");
            cameraError("Camera access ended unexpectedly.");
          }
        }, { once: true });
      });
      await prepareScanner();
      if (!scanActive || session !== scannerSession) return;
      scanLoop(session);
    } catch (error) {
      if (session !== scannerSession) return;
      stopScanner();
      cameraError(cameraErrorMessage(error));
    }
  }

  async function prepareScanner() {
    if (typeof window.BarcodeDetector === "function") {
      try {
        scanner = new window.BarcodeDetector({ formats: ["qr_code"] });
        return;
      } catch (error) {
        scanner = null;
      }
    }

    setScanStatus("Preparing QR reader…");
    await loadJsQr();
    if (typeof window.jsQR !== "function") {
      throw new Error("QR_READER_UNAVAILABLE");
    }
  }

  function loadJsQr() {
    if (typeof window.jsQR === "function") return Promise.resolve();
    if (window._weddingJsQrPromise) return window._weddingJsQrPromise;
    window._weddingJsQrPromise = new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      var timer = window.setTimeout(function () {
        window._weddingJsQrPromise = null;
        reject(new Error("QR_READER_UNAVAILABLE"));
      }, 12000);
      script.src = "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js";
      script.async = true;
      script.onload = function () {
        window.clearTimeout(timer);
        if (typeof window.jsQR === "function") resolve();
        else {
          window._weddingJsQrPromise = null;
          reject(new Error("QR_READER_UNAVAILABLE"));
        }
      };
      script.onerror = function () {
        window.clearTimeout(timer);
        window._weddingJsQrPromise = null;
        reject(new Error("QR_READER_UNAVAILABLE"));
      };
      document.head.appendChild(script);
    });
    return window._weddingJsQrPromise;
  }

  function scanLoop(session) {
    if (!scanActive || session !== scannerSession || frameBusy) return;
    if (video.readyState < video.HAVE_CURRENT_DATA || !video.videoWidth) {
      scanTimer = window.setTimeout(function () { scanLoop(session); }, 120);
      return;
    }
    frameBusy = true;
    decodeFrame().then(function (rawValue) {
      if (!scanActive || session !== scannerSession || !rawValue) return;
      var code = codeFromPayload(rawValue);
      if (code) {
        scanActive = false;
        stopScanner("Entry pass recognized. Verifying now…");
        $("codeInput").value = code;
        feedback("detected");
        verify();
        return;
      }
      reportBadQr(rawValue);
    }).catch(function () {
      // Ignore a bad frame; the next frame may decode cleanly.
    }).finally(function () {
      frameBusy = false;
      if (scanActive && session === scannerSession) {
        scanTimer = window.setTimeout(function () { scanLoop(session); }, 130);
      }
    });
  }

  async function decodeFrame() {
    if (scanner) {
      try {
        var detected = await scanner.detect(video);
        if (detected && detected.length) return detected[0].rawValue;
        return "";
      } catch (error) {
        scanner = null;
        await loadJsQr();
      }
    }
    if (typeof window.jsQR !== "function") return "";
    var scale = Math.min(1, 800 / video.videoWidth);
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvasContext.drawImage(video, 0, 0, canvas.width, canvas.height);
    var image = canvasContext.getImageData(0, 0, canvas.width, canvas.height);
    var result = window.jsQR(image.data, image.width, image.height, { inversionAttempts: "attemptBoth" });
    return result ? result.data : "";
  }

  function reportBadQr(raw) {
    var now = Date.now();
    if (raw === lastBadPayload && now - lastBadAt < 2500) return;
    lastBadPayload = raw;
    lastBadAt = now;
    setScanStatus("That QR code is not a recognized wedding entry pass. Keep scanning or enter the printed code.", "error");
    feedback("error");
    window.setTimeout(function () {
      if (scanActive) setScanStatus("Center the QR code inside the frame.");
    }, 2200);
  }

  function setScanStatus(message, state) {
    var status = $("scanStatus");
    status.textContent = message;
    status.className = state || "";
  }

  function cameraError(message) {
    $("cameraHelp").textContent = message + " Manual entry is always available below.";
    $("cameraHelp").style.color = "var(--err)";
    feedback("error");
  }

  function cameraErrorMessage(error) {
    if (error && error.message === "QR_READER_UNAVAILABLE") {
      return "This browser could not load its QR reader. Check your internet connection or enter the code manually.";
    }
    if (error && (error.name === "NotAllowedError" || error.name === "PermissionDeniedError" || error.name === "SecurityError")) {
      return "Camera permission was denied or blocked. Allow camera access for this site in browser settings, then try again.";
    }
    if (error && (error.name === "NotFoundError" || error.name === "DevicesNotFoundError")) {
      return "No camera was found on this device. Enter the printed code manually.";
    }
    if (error && (error.name === "NotReadableError" || error.name === "TrackStartError" || error.name === "AbortError")) {
      return "The camera is busy or unavailable. Close other apps using it, then try again.";
    }
    if (error && error.name === "OverconstrainedError") {
      return "This camera does not support the requested preview. Try another camera or enter the code manually.";
    }
    return "Camera scanning is unavailable in this browser or device. Enter the printed code manually.";
  }

  function stopScanner(message) {
    scanActive = false;
    scannerSession++;
    window.clearTimeout(scanTimer);
    window.clearTimeout(scanTimeout);
    scanTimer = null;
    scanTimeout = null;
    if (stream) {
      stream.getTracks().forEach(function (track) { track.stop(); });
      stream = null;
    }
    if (video.srcObject) {
      video.pause();
      video.srcObject = null;
    }
    scanner = null;
    $("scannerWrap").classList.remove("open");
    $("scanBtn").disabled = false;
    if (message) $("cameraHelp").textContent = message;
  }

  function feedback(kind) {
    if (navigator.vibrate && kind !== "scanning") {
      navigator.vibrate(kind === "success" ? [70, 40, 110] : kind === "detected" ? 40 : 70);
    }
    if (!audioContext || audioContext.state !== "running") return;
    var oscillator = audioContext.createOscillator();
    var gain = audioContext.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = kind === "success" ? 880 : kind === "detected" ? 660 : kind === "scanning" ? 440 : 240;
    gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
    var duration = kind === "scanning" ? 0.11 : 0.18;
    gain.gain.exponentialRampToValueAtTime(0.12, audioContext.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + duration);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + duration + 0.01);
  }
}());
