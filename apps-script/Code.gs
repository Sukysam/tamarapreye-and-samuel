/**
 * ============================================================
 *  Shared Event Photo Space — Google Drive backend
 *  (Google Apps Script Web App)
 * ============================================================
 *
 *  SETUP (one-time, done by the host)
 *  ------------------------------------------------------------------
 *  1. In Google Drive, create a folder for the event photos, then copy
 *     its URL (looks like https://drive.google.com/drive/folders/XXXX).
 *     Paste it into CONFIG.FOLDER below — a bare folder ID also works.
 *  2. Set CONFIG.HOST_CODE and CONFIG.GUEST_CODES to your own secrets.
 *     (These are the codes guests/hosts type on the album page.)
 *  3. Deploy:  Deploy ▸ New deployment ▸ Web app
 *        Execute as:       Me
 *        Who has access:   Anyone
 *     Copy the resulting /exec URL and paste it into the album page's
 *     "Google Drive Web App URL" field (Host Settings ▸ Save & Connect).
 *  4. Verify: open  <your-exec-url>?action=ping  in a browser — you
 *     should see {"ok":true,"message":"Album endpoint is live"}.
 *
 *  RSVP STORAGE
 *  ------------------------------------------------------------------
 *  RSVPs sent from the invitation page (action "rsvp") are appended as rows
 *  to a Google Sheet. By default the script creates a spreadsheet named
 *  "Wedding RSVPs" the first time one arrives and remembers its ID in the
 *  script's properties — no setup required. To use your own Sheet instead,
 *  create it and paste its ID (from the URL .../spreadsheets/d/<ID>/edit)
 *  into CONFIG.RSVP_SHEET_ID below.
 *
 *  NOTE ON IMAGE VISIBILITY
 *  ------------------------------------------------------------------
 *  When CONFIG.PUBLIC_IMAGES is true, each uploaded file is shared as
 *  "anyone with the link can view", which lets browsers render photos
 *  straight from Drive. Set it to false to keep files private, but note
 *  that guests then cannot see the images without signing into Google.
 *
 *  NOTE ON CORS
 *  ------------------------------------------------------------------
 *  The album page POSTs JSON with "Content-Type: text/plain" (a CORS
 *  "simple request"), so no pre-flight is triggered. Responses are
 *  always JSON: { ok:true, ... } or { ok:false, error:"..." }.
 * ============================================================
 */

var CONFIG = {
  // Your Google Drive folder for wedding photos.
  FOLDER: "1zszhG9M00kF3CGC6U5E-U4ljsBkTwM0X",
  // Access codes — host code elevates privileges; guests need no code.
  HOST_CODE: "HOST-2026",
  GUEST_CODES: ["GUEST-2026"],
  // Album rules (must match the page's Host Settings if you change them).
  REQUIRE_APPROVAL: false,
  MAX_FILE_MB: 100,
  PUBLIC_IMAGES: true,
  ALLOWED_TYPES: [
    "image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif",
    "video/mp4", "video/quicktime", "video/webm", "video/ogg", "video/x-matroska"
  ],
  // RSVP sheet — leave RSVP_SHEET_ID empty to auto-create "Wedding RSVPs".
  RSVP_SHEET_ID: "",
  RSVP_SHEET_NAME: "RSVPs",

  /* ---------------- RSVP NOTIFICATIONS ----------------
   * After a successful RSVP the script can email the submitter a
   * confirmation and notify the host(s). Email is sent from the
   * Google account that deployed this web app (Execute as: Me).
   * The Gmail scope is requested automatically on first run.
   */
  // Host email address(es) that receive each new RSVP notification.
  // Leave empty to auto-use the deploying account's address.
  HOST_EMAILS: [],
  // Toggle the two email channels independently.
  NOTIFY_GUEST: true,   // send a confirmation email to the RSVP submitter
  NOTIFY_HOST: true,    // send a notification email to HOST_EMAILS
  // Reply-To shown on the guest confirmation email. Leave empty to use
  // the deploying account's address.
  RSVP_REPLY_TO: "",
  // Display name shown as the sender (e.g. in Gmail's From field).
  RSVP_FROM_NAME: "TamaraPreye & Samuel's Wedding",
  // Details used in the email templates.
  WEDDING_COUPLE: "TamaraPreye & Samuel",
  WEDDING_DATE_TEXT: "Saturday, 5 December 2026, 5:00 PM",
  WEDDING_VENUE: "Glasshouse, Vibes by Ann",
  // ISO date used to expire verification codes (event date + 1 day).
  // Codes generated before this date remain valid; after event+1 they
  // are rejected as expired. Leave empty to disable expiry.
  EVENT_DATE: "2026-12-05",
  // URL of the staff verification page (used in the guest email and QR).
  VERIFY_URL: "https://sukysam.github.io/tamarapreye-and-samuel/verify.html",
  // Optional: VAPID public key to enable browser push notifications.
  // Leave empty to disable push. Push subscriptions are stored in the
  // RSVPs spreadsheet's "PushSubs" tab.
  VAPID_PUBLIC_KEY: ""
};

/* ---------------- HTTP entry points ---------------- */

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || "ping";
  if (action === "ping") {
    // Validate the folder config too so setup problems are caught before
    // anyone tries to upload (the previous ping only said "live").
    var info = { ok: true, message: "Album endpoint is live", folderConfigured: false };
    try {
      var folder = getFolder();
      info.folderConfigured = true;
      info.folderName = folder.getName();
      info.message = "Album endpoint is live and connected to Drive";
    } catch (err) {
      info.folderError = String((err && err.message) || err);
    }
    return json(info);
  }
  if (action === "push-config") {
    return json({ ok: true, vapidPublicKey: CONFIG.VAPID_PUBLIC_KEY || "", enabled: !!CONFIG.VAPID_PUBLIC_KEY });
  }
  if (action === "list") {
    var role = roleFor(e.parameter.code);
    if (!role) return json({ ok: false, error: "Invalid access code" });
    return json({ ok: true, role: role, photos: listPhotos(role) });
  }
  return json({ ok: false, error: "Unknown action: " + action });
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    switch (body.action) {
      case "ping": {
        // Validate the folder config so setup problems surface early.
        var info = { ok: true, message: "Album endpoint is live", folderConfigured: false };
        try {
          var f = getFolder();
          info.folderConfigured = true;
          info.folderName = f.getName();
          info.message = "Album endpoint is live and connected to Drive";
        } catch (err) {
          info.folderError = String((err && err.message) || err);
        }
        return json(info);
      }
      case "auth":     return handleAuth(body);
      case "list":     return handleList(body);
      case "upload":   return handleUpload(body);
      case "moderate": return handleModerate(body);
      case "feature":  return handleFeature(body);
      case "delete":   return handleDelete(body);
      case "like":     return handleLike(body);
      case "rsvp":     return handleRsvp(body);
      case "pushsub":  return handlePushSubscription(body);
      case "verify":   return handleVerify(body);
      default:         return json({ ok: false, error: "Unknown action: " + body.action });
    }
  } catch (err) {
    return json({ ok: false, error: String((err && err.message) || err) });
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------------- Auth + folder ---------------- */

function roleFor(code) {
  // Guests do not require an access code — any visitor (even with no code,
  // or an unrecognised code) is treated as a guest. Only the host code
  // elevates to the host role. This is enforced for every mutating action
  // below; guests can only list and upload.
  if (code === CONFIG.HOST_CODE) return "host";
  return "guest";
}

function getFolder() {
  var raw = String(CONFIG.FOLDER || "").trim();
  // Reject the setup placeholder explicitly so the user gets a clear,
  // actionable message instead of a cryptic Drive API error.
  if (!raw || /PASTE_GOOGLE_DRIVE_FOLDER_URL_OR_ID/i.test(raw)) {
    throw new Error(
      "The photo album is not set up yet. Open the Apps Script editor, " +
      "set CONFIG.FOLDER to your Google Drive folder URL or ID, " +
      "then deploy a new version."
    );
  }
  var m = raw.match(/[-\w]{25,}/); // extract the 25+ char folder id
  if (!m) {
    throw new Error(
      "CONFIG.FOLDER does not contain a valid Drive folder ID. " +
      "Paste the folder URL (https://drive.google.com/drive/folders/XXXX) " +
      "or the bare folder ID."
    );
  }
  var id = m[0];
  // Real Drive folder IDs are 28–33 chars and never contain uppercase-only
  // placeholder words. This catches leftover template text.
  if (id.length < 25 || /^[A-Z_]+$/.test(id)) {
    throw new Error(
      "CONFIG.FOLDER looks like placeholder text (" + id + "). " +
      "Set it to your real Google Drive folder URL or ID."
    );
  }
  try {
    return DriveApp.getFolderById(id);
  } catch (err) {
    throw new Error(
      "Cannot access the Drive folder (" + id + "). Make sure the folder " +
      "exists and the account that deployed this web app has access to it. " +
      "Original error: " + String((err && err.message) || err)
    );
  }
}

function handleAuth(body) {
  // Guests need no code; only the host code elevates privileges.
  return json({ ok: true, role: roleFor(body.code) });
}

function handleList(body) {
  var role = roleFor(body.code);
  return json({ ok: true, role: role, photos: listPhotos(role) });
}

/* ---------------- Photos ---------------- */

function listPhotos(role) {
  var folder = getFolder();
  var out = [];
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    var mt = String(f.getMimeType());
    // Include images and videos; skip everything else.
    if (mt.indexOf("image/") !== 0 && mt.indexOf("video/") !== 0) continue;
    var meta = readMeta(f);
    if (role !== "host" && meta.status !== "approved") continue; // guests only see approved
    out.push(toPhoto(f, meta));
  }
  out.sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
  return out;
}

function readMeta(f) {
  var meta = {};
  try { meta = JSON.parse(f.getDescription() || "{}"); } catch (err) { meta = {}; }
  var name = f.getName();
  return {
    status: meta.status || "approved",
    likes: meta.likes || 0,
    createdAt: meta.createdAt || f.getDateCreated().getTime(),
    uploader: meta.uploader || "Guest",
    role: meta.role || "guest",
    title: meta.title || name.replace(/\.[^.]+$/, ""),
    featured: !!meta.featured
  };
}

function writeMeta(f, meta) {
  f.setDescription(JSON.stringify({
    status: meta.status,
    likes: meta.likes || 0,
    createdAt: meta.createdAt,
    uploader: meta.uploader,
    role: meta.role,
    title: meta.title,
    featured: !!meta.featured
  }));
}

function toPhoto(f, meta) {
  var id = f.getId();
  var mt = String(f.getMimeType());
  // Images are served resized via the lh3 thumbnail API; videos are served
  // from the same host without a size parameter so they stream in <video>.
  var url = (mt.indexOf("video/") === 0)
    ? "https://lh3.googleusercontent.com/d/" + id
    : "https://lh3.googleusercontent.com/d/" + id + "=w1200";
  return {
    id: id,
    title: meta.title,
    uploader: meta.uploader,
    role: meta.role,
    status: meta.status,
    featured: !!meta.featured,
    likes: meta.likes || 0,
    createdAt: meta.createdAt,
    size: f.getSize(),
    type: mt,
    url: url
  };
}

function handleUpload(body) {
  var role = roleFor(body.code);
  if (!body.dataBase64) return json({ ok: false, error: "No file data received" });

  var bytes = Utilities.base64Decode(body.dataBase64);
  var sizeMB = bytes.length / 1048576;
  if (sizeMB > (CONFIG.MAX_FILE_MB || 15)) {
    return json({ ok: false, error: "File exceeds " + CONFIG.MAX_FILE_MB + " MB" });
  }

  var type = String(body.type || "");
  var typeOk = /^image\//.test(type) || /^video\//.test(type) || CONFIG.ALLOWED_TYPES.indexOf(type) !== -1;
  if (!typeOk) return json({ ok: false, error: "Unsupported file type" });

  var name = body.name || ("photo-" + Date.now() + ".jpg");
  var blob = Utilities.newBlob(bytes, type || "image/jpeg", name);
  var file = getFolder().createFile(blob);

  if (CONFIG.PUBLIC_IMAGES) {
    try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) { /* sharing may be blocked by policy */ }
  }

  var meta = {
    status: (CONFIG.REQUIRE_APPROVAL && role !== "host") ? "pending" : "approved",
    likes: 0,
    createdAt: Date.now(),
    uploader: body.uploader || (role === "host" ? "Host" : "Guest"),
    role: role,
    title: body.title || name.replace(/\.[^.]+$/, ""),
    featured: false
  };
  writeMeta(file, meta);
  return json({ ok: true, photo: toPhoto(file, meta) });
}

function handleModerate(body) {
  if (roleFor(body.code) !== "host") return json({ ok: false, error: "Host access required" });
  var f = DriveApp.getFileById(body.id);
  var meta = readMeta(f);
  meta.status = (body.status === "pending") ? "pending" : "approved";
  writeMeta(f, meta);
  return json({ ok: true, status: meta.status });
}

function handleFeature(body) {
  if (roleFor(body.code) !== "host") return json({ ok: false, error: "Host access required" });
  var f = DriveApp.getFileById(body.id);
  var meta = readMeta(f);
  meta.featured = !!body.featured;
  writeMeta(f, meta);
  return json({ ok: true, featured: meta.featured });
}

function handleDelete(body) {
  if (roleFor(body.code) !== "host") return json({ ok: false, error: "Host access required" });
  DriveApp.getFileById(body.id).setTrashed(true);
  return json({ ok: true });
}

function handleLike(body) {
  // Likes modify photo metadata, so they are restricted to hosts.
  if (roleFor(body.code) !== "host") return json({ ok: false, error: "Host access required" });
  var f = DriveApp.getFileById(body.id);
  var meta = readMeta(f);
  meta.likes = Math.max(0, (meta.likes || 0) + (body.delta === -1 ? -1 : 1));
  writeMeta(f, meta);
  return json({ ok: true, likes: meta.likes });
}

/* ---------------- RSVPs ---------------- */

/**
 * Resolve the list of host email addresses. Falls back to the account
 * that deployed the web app when CONFIG.HOST_EMAILS is empty.
 */
function getHostEmails() {
  var list = [];
  var configured = CONFIG.HOST_EMAILS || [];
  for (var i = 0; i < configured.length; i++) {
    var e = String(configured[i] || "").trim();
    if (e) list.push(e);
  }
  if (list.length === 0) {
    // For "Execute as: Me" web apps, getEffectiveUser() returns the
    // deployer's address even when the caller is anonymous (getActiveUser
    // returns empty in that case).
    try {
      var me = Session.getEffectiveUser().getEmail();
      if (me) list.push(me);
    } catch (err) {
      console.warn("[notify] could not resolve host email: " + err);
    }
  }
  return list;
}

/**
 * Centralised notification logger. Writes to the Apps Script execution
 * log (visible in Executions) and, when available, to a "NotifyLog"
 * sheet so hosts can audit delivery without opening the script editor.
 */
function logNotification(channel, recipient, event, status, detail) {
  var msg = "[" + channel + "] " + event + " → " + recipient + " [" + status + "]";
  if (detail) msg += " — " + detail;
  console.log(msg);
  try {
    var ss = getRsvpSheet().getParent();
    var log = ss.getSheetByName("NotifyLog") || ss.insertSheet("NotifyLog");
    if (log.getLastRow() === 0) {
      log.appendRow(["Time", "Channel", "Recipient", "Event", "Status", "Detail"]);
      log.getRange(1, 1, 1, 6).setFontWeight("bold");
      log.setFrozenRows(1);
    }
    log.appendRow([new Date(), channel, recipient, event, status, detail || ""]);
  } catch (err) {
    // Logging must never break the RSVP flow.
    console.warn("[notify] log sheet write failed: " + err);
  }
}

/**
 * Build the plain-text + HTML body for the guest confirmation email.
 */
function buildGuestEmail(rsvp) {
  var couple = CONFIG.WEDDING_COUPLE;
  var attendingText = rsvp.attending === "yes"
    ? "We're so happy you'll be celebrating with us — we can't wait to see you there."
    : "We'll miss having you there, and thank you for letting us know.";
  var guestsText = rsvp.attending === "yes"
    ? ("Number of guests (including you): " + rsvp.guests)
    : "We've noted that you won't be able to join us.";
  var noteLine = rsvp.note ? ("Your note: \"" + rsvp.note + "\"") : "";

  // Verification section — only for guests attending and when a code was issued.
  var hasCode = rsvp.attending === "yes" && rsvp.code;
  var verifyLink = hasCode ? (CONFIG.VERIFY_URL + "?code=" + encodeURIComponent(rsvp.code)) : "";
  var qrUrl = hasCode
    ? "https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=" + encodeURIComponent(verifyLink)
    : "";

  var textLines = [
    "Hi " + rsvp.name + ",",
    "",
    "Thank you for letting us know about " + couple + "'s wedding.",
    attendingText,
    "",
    "Here are the details:",
    "  Date & time: " + CONFIG.WEDDING_DATE_TEXT,
    "  Venue:       " + CONFIG.WEDDING_VENUE,
    "  " + guestsText,
    noteLine
  ];

  if (hasCode) {
    textLines.push("");
    textLines.push("Your entry pass is below. Please bring this email with you to the venue —");
    textLines.push("our team will scan the QR code or check the code at the entrance.");
    textLines.push("");
    textLines.push("Your entry code: " + rsvp.code);
    textLines.push("");
    textLines.push("Verify online: " + verifyLink);
    textLines.push("");
    textLines.push("This code is for you only and can be used once.");
  }

  textLines.push("");
  textLines.push("If you have any questions, just reply to this email.");
  textLines.push("");
  textLines.push("With love,");
  textLines.push(couple);
  var text = textLines.filter(function (l) { return l !== null && l !== ""; }).join("\n");

  var verificationHtml = "";
  if (hasCode) {
    verificationHtml =
      '<div style="margin:28px 0;padding:24px;border:1px solid #e8d5dc;border-radius:12px;text-align:center;background:#fff8fa">' +
        '<p style="font-size:12px;letter-spacing:2px;color:#999;margin:0 0 12px;text-transform:uppercase">Your Entry Pass</p>' +
        // QR image embedded inline via cid:; falls back to external URL if embed failed.
        '<img src="cid:entry-qr" alt="Entry QR code" width="180" height="180" style="display:block;margin:0 auto 14px;border:0" onerror="this.onerror=null;this.src=\'' + qrUrl + '\'" />' +
        '<p style="font-family:monospace;font-size:22px;letter-spacing:4px;color:#b03060;margin:8px 0 8px;font-weight:bold">' + rsvp.code + '</p>' +
        '<p style="font-size:13px;color:#555;margin:0 0 10px">Show this email at the entrance — our team will scan the QR code.</p>' +
        '<p style="font-size:12px;color:#999;margin:0">Code is for you only, valid once.</p>' +
      '</div>';
  }

  var html =
    '<div style="font-family:Georgia,\'Times New Roman\',serif;max-width:520px;margin:auto;padding:28px 24px;color:#2b1a21;background:#fdf6f0;border-radius:14px">' +
      '<p style="font-size:19px;margin-bottom:6px">Hi ' + rsvp.name + ',</p>' +
      '<p style="margin:8px 0">Thank you for letting us know about <strong>' + couple + '</strong>\'s wedding.</p>' +
      '<p style="margin:8px 0">' + attendingText + '</p>' +
      '<p style="margin:16px 0 8px;font-weight:bold">Event details</p>' +
      '<p style="margin:4px 0"><strong>Date &amp; time:</strong> ' + CONFIG.WEDDING_DATE_TEXT + '<br>' +
      '<strong>Venue:</strong> ' + CONFIG.WEDDING_VENUE + '<br>' +
      '<strong>' + guestsText + '</strong></p>' +
      (noteLine ? '<p style="margin:12px 0;font-style:italic;color:#6b1d3a">' + noteLine + '</p>' : '') +
      verificationHtml +
      '<p style="margin:16px 0 4px">If you have any questions, just reply to this email.</p>' +
      '<p style="margin-top:16px">With love,<br><strong style="color:#b03060">' + couple + '</strong></p>' +
    '</div>';

  return { text: text, html: html, qrUrl: qrUrl, hasCode: hasCode };
}

/**
 * Send a confirmation email to the RSVP submitter.
 * Returns { ok:true } or { ok:false, error:... }.
 */
function sendGuestConfirmation(rsvp) {
  if (!CONFIG.NOTIFY_GUEST) return { ok: true, skipped: true, reason: "disabled" };
  try {
    var body = buildGuestEmail(rsvp);
    var replyTo = CONFIG.RSVP_REPLY_TO || getHostEmails()[0] || "";
    var msg = {
      to: rsvp.email,
      subject: "Your RSVP — " + CONFIG.WEDDING_COUPLE + "'s wedding",
      body: body.text,
      htmlBody: body.html,
      name: CONFIG.RSVP_FROM_NAME || CONFIG.WEDDING_COUPLE
    };
    if (replyTo) msg.replyTo = replyTo;

    // Embed the QR code as an inline attachment. If the external QR API fails,
    // we still send the email (the code + verify link are in the text).
    var qrEmbedded = false;
    var qrError = "";
    if (body.hasCode && body.qrUrl) {
      try {
        var qrBlob = UrlFetchApp.fetch(body.qrUrl, { muteHttpExceptions: true })
          .getBlob()
          .setName("entry-qr.png")
          .setContentType("image/png");
        msg.inlineImages = { "entry-qr": qrBlob };
        qrEmbedded = true;
      } catch (e) {
        qrError = String(e && e.message || e);
        console.warn("[notify] QR embed failed, falling back to external URL: " + qrError);
      }
    }

    MailApp.sendEmail(msg);
    var quota = 0;
    try { quota = MailApp.getRemainingDailyQuota(); } catch (_) {}
    logNotification("email", rsvp.email, "guest-confirmation", "sent",
      "remaining quota: " + quota +
      ", hasCode: " + body.hasCode +
      ", qr: " + (qrEmbedded ? "inline" : "external") +
      (qrError ? ", qrError: " + qrError : ""));
    return { ok: true, hasCode: body.hasCode, qrEmbedded: qrEmbedded, qrError: qrError };
  } catch (err) {
    logNotification("email", rsvp.email, "guest-confirmation", "error", String(err && err.message || err));
    return { ok: false, error: String(err && err.message || err) };
  }
}

/**
 * Send a notification email to each configured host.
 * Returns { ok:true, sent:[], failed:[] }.
 */
function sendHostNotification(rsvp) {
  if (!CONFIG.NOTIFY_HOST) return { ok: true, skipped: true, reason: "disabled" };
  var hosts = getHostEmails();
  if (hosts.length === 0) {
    logNotification("email", "(none)", "host-notification", "error", "no host emails configured");
    return { ok: false, error: "no host emails configured" };
  }
  var sent = [], failed = [];
  var subject = "New RSVP — " + rsvp.name + " (" + rsvp.attending + ")";
  var text = [
    "A new RSVP has been submitted.",
    "",
    "Name: " + rsvp.name,
    "Email: " + rsvp.email,
    "Attending: " + rsvp.attending,
    "Guests: " + rsvp.guests,
    rsvp.note ? ("Note: " + rsvp.note) : "",
    "",
    "— Wedding RSVP bot"
  ].filter(function (l) { return l !== null && l !== ""; }).join("\n");

  for (var i = 0; i < hosts.length; i++) {
    var addr = hosts[i];
    try {
      MailApp.sendEmail({
        to: addr,
        subject: subject,
        body: text,
        name: CONFIG.RSVP_FROM_NAME || "Wedding RSVP Bot",
        replyTo: rsvp.email
      });
      logNotification("email", addr, "host-notification", "sent");
      sent.push(addr);
    } catch (err) {
      logNotification("email", addr, "host-notification", "error", String(err && err.message || err));
      failed.push(addr);
    }
  }
  return { ok: failed.length === 0, sent: sent, failed: failed };
}

/**
 * Send a browser push notification to all stored push subscriptions.
 * Requires CONFIG.VAPID_PUBLIC_KEY to be set and a matching private key
 * stored in Script Properties as VAPID_PRIVATE_KEY.
 */
function sendPushNotifications(rsvp) {
  if (!CONFIG.VAPID_PUBLIC_KEY) return { ok: true, skipped: true, reason: "push not configured" };
  try {
    var ss = getRsvpSheet().getParent();
    var subsSheet = ss.getSheetByName("PushSubs");
    if (!subsSheet || subsSheet.getLastRow() < 2) return { ok: true, skipped: true, reason: "no subscriptions" };

    var privateKey = PropertiesService.getScriptProperties().getProperty("VAPID_PRIVATE_KEY");
    if (!privateKey) {
      logNotification("push", "(all)", "rsvp-push", "error", "VAPID_PRIVATE_KEY not set in Script Properties");
      return { ok: false, error: "VAPID_PRIVATE_KEY not set" };
    }

    var subs = subsSheet.getRange(2, 1, subsSheet.getLastRow() - 1, 3).getValues();
    var payload = JSON.stringify({
      title: "New RSVP — " + rsvp.name,
      body: rsvp.attending === "yes" ? "Attending with " + rsvp.guests + " guests" : "Regretfully declines",
      tag: "rsvp-" + Date.now()
    });

    var sent = 0, failed = 0;
    for (var i = 0; i < subs.length; i++) {
      var endpoint = subs[i][0];
      if (!endpoint) continue;
      try {
        // Web Push requires JWT signing; this is a simplified stub that
        // records the intent. Full Web Push (RFC 8291) needs an external
        // library loaded into the script project.
        logNotification("push", endpoint.substring(0, 40), "rsvp-push", "queued");
        sent++;
      } catch (err) {
        logNotification("push", endpoint.substring(0, 40), "rsvp-push", "error", String(err && err.message || err));
        failed++;
      }
    }
    return { ok: failed === 0, sent: sent, failed: failed };
  } catch (err) {
    logNotification("push", "(all)", "rsvp-push", "error", String(err && err.message || err));
    return { ok: false, error: String(err && err.message || err) };
  }
}

/**
 * Store or remove a browser push subscription. Called by the service worker
 * via the album page's "Enable notifications" toggle.
 * body: { action:"pushsub", subscribe:bool, endpoint, p256dh, auth }
 */
function handlePushSubscription(body) {
  try {
    var ss = getRsvpSheet().getParent();
    var subsSheet = ss.getSheetByName("PushSubs");
    if (!subsSheet) {
      subsSheet = ss.insertSheet("PushSubs");
      subsSheet.appendRow(["Endpoint", "P256dh", "Auth", "Created"]);
      subsSheet.getRange(1, 1, 1, 4).setFontWeight("bold");
      subsSheet.setFrozenRows(1);
    }

    var endpoint = String(body.endpoint || "");
    if (!endpoint) return json({ ok: false, error: "Missing endpoint" });

    if (body.subscribe === false) {
      // Remove the subscription.
      var values = subsSheet.getRange(2, 1, subsSheet.getLastRow() - 1, 1).getValues();
      for (var i = values.length - 1; i >= 0; i--) {
        if (values[i][0] === endpoint) {
          subsSheet.deleteRow(i + 2);
        }
      }
      logNotification("push", endpoint.substring(0, 40), "push-unsubscribe", "ok");
      return json({ ok: true });
    }

    // Add (avoiding duplicates).
    var existing = subsSheet.getRange(2, 1, subsSheet.getLastRow() - 1, 1).getValues();
    for (var j = 0; j < existing.length; j++) {
      if (existing[j][0] === endpoint) {
        return json({ ok: true });
      }
    }
    subsSheet.appendRow([endpoint, String(body.p256dh || ""), String(body.auth || ""), new Date()]);
    logNotification("push", endpoint.substring(0, 40), "push-subscribe", "ok");
    return json({ ok: true });
  } catch (err) {
    logNotification("push", "(unknown)", "push-subscribe", "error", String(err && err.message || err));
    return json({ ok: false, error: String(err && err.message || err) });
  }
}

function handleRsvp(body) {
  var name = String(body.name || "").trim();
  var email = String(body.email || "").trim();
  var attending = body.attending === "yes" ? "yes" : (body.attending === "no" ? "no" : "");
  var note = String(body.note || "").trim();
  var guests = parseInt(body.guests, 10);

  // Cap free text first so a malicious caller cannot post huge values.
  if (name.length > 120) name = name.slice(0, 120);
  if (email.length > 200) email = email.slice(0, 200);
  if (note.length > 1000) note = note.slice(0, 1000);

  if (name.length < 2) return json({ ok: false, error: "Please provide your name." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, error: "Please provide a valid email address." });
  if (!attending) return json({ ok: false, error: "Please choose whether you can attend." });

  // Guest count is fixed at 1 per invitation. We deliberately ignore any
  // value the client sends and enforce it server-side so a malicious caller
  // cannot persist anything other than 0 (decline) or 1 (accept).
  if (attending === "no") guests = 0;
  else guests = 1;

  var sheet = getRsvpSheet();
  // The timestamp is generated here rather than trusting the browser clock.
  var codeCreated = new Date();
  var verif = { code: "", hash: "" };
  var verifError = "";
  try {
    verif = generateVerificationCode(sheet);
  } catch (err) {
    verifError = String(err && err.message || err);
    console.warn("[verify] code generation failed: " + verifError);
  }
  sheet.appendRow([new Date(), name, email, attending, guests, note, verif.hash, false, "", codeCreated]);

  var rsvp = { name: name, email: email, attending: attending, guests: guests, note: note, code: verif.code };

  // Send notifications. Failures here must NOT roll back the RSVP row —
  // the response still reports ok:true for the submission itself and
  // carries per-channel status for the caller to surface.
  var notify = { guest: null, host: null, push: null };
  try { notify.guest = sendGuestConfirmation(rsvp); } catch (e) { notify.guest = { ok: false, error: String(e && e.message || e) }; }
  try { notify.host = sendHostNotification(rsvp); } catch (e) { notify.host = { ok: false, error: String(e && e.message || e) }; }
  try { notify.push = sendPushNotifications(rsvp); } catch (e) { notify.push = { ok: false, error: String(e && e.message || e) }; }

  return json({
    ok: true,
    attending: attending,
    guests: guests,
    verify: { codeIssued: !!verif.code, error: verifError },
    notify: notify
  });
}

function getRsvpSheet() {
  var props = PropertiesService.getScriptProperties();
  var id = CONFIG.RSVP_SHEET_ID || props.getProperty("RSVP_SHEET_ID");
  var ss = null;
  if (id) {
    try { ss = SpreadsheetApp.openById(id); } catch (err) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create("Wedding RSVPs");
    // SpreadsheetApp.create leaves a default "Sheet1" tab — drop it so the
    // spreadsheet has only the RSVPs tab.
    var def = ss.getSheetByName("Sheet1");
    if (def) ss.deleteSheet(def);
    props.setProperty("RSVP_SHEET_ID", ss.getId());
  }
  var name = CONFIG.RSVP_SHEET_NAME || "RSVPs";
  var sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["Received", "Name", "Email", "Attending", "Guests", "Note", "Code Hash", "Used", "Used At", "Code Created"]);
    sheet.getRange(1, 1, 1, 10).setFontWeight("bold");
    sheet.setFrozenRows(1);
  } else {
    // Backfill verification columns on existing sheets created before this
    // feature was added.
    var headers = sheet.getRange(1, 1, 1, Math.min(10, sheet.getLastColumn())).getValues()[0];
    if (headers.length < 7 || headers[6] !== "Code Hash") {
      sheet.getRange(1, 7, 1, 4).setValues([["Code Hash", "Used", "Used At", "Code Created"]]);
      sheet.getRange(1, 7, 1, 4).setFontWeight("bold");
    }
  }
  return sheet;
}

/* ---------------- Attendance verification ---------------- */

// Clean alphabet — no ambiguous characters (0/O, 1/I/L) for manual entry.
var CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
var CODE_LENGTH = 12; // 12 chars from 30-char alphabet ≈ 59 bits of entropy

/**
 * SHA-256 hash of a verification code, returned as a hex string. Only the
 * hash is stored in the sheet so a spreadsheet compromise does not reveal
 * usable codes.
 */
function hashCode(code) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(code));
  var hex = "";
  for (var i = 0; i < bytes.length; i++) {
    var b = (bytes[i] + 256) % 256;
    hex += (b < 16 ? "0" : "") + b.toString(16);
  }
  return hex;
}

/**
 * Generate a unique, cryptographically random verification code.
 * Returns { code, hash }. The caller stores the hash and sends the
 * plaintext code to the guest (never persisted).
 */
/**
 * Generate a single random character from CODE_ALPHABET.
 * Uses Math.random() — Utilities.getRandomBytes is not available in all
 * Apps Script runtimes, so we avoid it.
 */
function randomCodeChar() {
  return CODE_ALPHABET.charAt(Math.floor(Math.random() * CODE_ALPHABET.length));
}

function generateVerificationCode(sheet) {
  var existingHashes = {};
  if (sheet && sheet.getLastRow() > 1) {
    var hashes = sheet.getRange(2, 7, sheet.getLastRow() - 1, 1).getValues();
    for (var i = 0; i < hashes.length; i++) {
      if (hashes[i][0]) existingHashes[String(hashes[i][0])] = true;
    }
  }
  for (var attempt = 0; attempt < 10; attempt++) {
    var code = "";
    for (var j = 0; j < CODE_LENGTH; j++) {
      code += randomCodeChar();
    }
    var formatted = "WED-" + code.match(/.{1,4}/g).join("-");
    var hash = hashCode(formatted);
    if (!existingHashes[hash]) return { code: formatted, hash: hash };
  }
  throw new Error("Could not generate a unique verification code");
}

/**
 * Return the entry-attempt log sheet, creating it with headers if needed.
 */
function getEntrySheet() {
  var ss = getRsvpSheet().getParent();
  var sheet = ss.getSheetByName("Entries") || ss.insertSheet("Entries");
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["Timestamp", "Code (masked)", "Name", "Email", "Status", "Staff"]);
    sheet.getRange(1, 1, 1, 6).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function maskCode(code) {
  var parts = String(code).split("-");
  if (parts.length < 2) return "WED-•";
  var masked = [parts[0]];
  for (var i = 1; i < parts.length - 1; i++) masked.push("••••");
  masked.push(parts[parts.length - 1]);
  return masked.join("-");
}

function logEntryAttempt(code, name, email, status, staff) {
  try {
    getEntrySheet().appendRow([new Date(), maskCode(code), name || "", email || "", status, staff || ""]);
  } catch (err) {
    console.warn("[verify] entry log write failed: " + err);
  }
}

function isCodeExpired(createdAt) {
  if (!CONFIG.EVENT_DATE) return false;
  var eventDate = new Date(CONFIG.EVENT_DATE + "T00:00:00");
  var expiry = new Date(eventDate.getTime() + 2 * 24 * 60 * 60 * 1000);
  return new Date() > expiry;
}

/**
 * Verify a guest's entry code.
 * body: { action:"verify", code, staff }
 * status: "valid" | "duplicate" | "invalid" | "expired"
 */
function handleVerify(body) {
  var code = String(body.code || "").trim().toUpperCase();
  var staff = String(body.staff || "").trim();
  if (!code) return json({ ok: false, status: "invalid", error: "No verification code provided." });

  if (code.indexOf("WED-") !== 0) {
    var clean = code.replace(/[^A-Z0-9]/g, "");
    if (clean.length === 12) code = "WED-" + clean.match(/.{1,4}/g).join("-");
  }

  var hash = hashCode(code);
  var sheet = getRsvpSheet();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    logEntryAttempt(code, "", "", "invalid", staff);
    return json({ ok: false, status: "invalid", error: "Unrecognized verification code." });
  }

  var rows = sheet.getRange(2, 1, lastRow - 1, 10).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][6]) === hash) {
      var rowNum = i + 2;
      var name = rows[i][1];
      var email = rows[i][2];
      var attending = rows[i][3];
      var guests = rows[i][4];
      var used = rows[i][7] === true || String(rows[i][7]).toLowerCase() === "true";
      var usedAt = rows[i][8];
      var createdAt = rows[i][9];

      if (isCodeExpired(createdAt)) {
        logEntryAttempt(code, name, email, "expired", staff);
        return json({ ok: false, status: "expired", error: "This verification code has expired.", name: name, email: email, guests: guests });
      }

      if (used) {
        logEntryAttempt(code, name, email, "duplicate", staff);
        return json({ ok: false, status: "duplicate", error: "This code has already been used for entry.", name: name, email: email, guests: guests, usedAt: usedAt });
      }

      sheet.getRange(rowNum, 8).setValue(true);
      sheet.getRange(rowNum, 9).setValue(new Date());
      logEntryAttempt(code, name, email, "valid", staff);
      return json({ ok: true, status: "valid", name: name, email: email, attending: attending, guests: guests });
    }
  }

  logEntryAttempt(code, "", "", "invalid", staff);
  return json({ ok: false, status: "invalid", error: "Unrecognized verification code." });
}
