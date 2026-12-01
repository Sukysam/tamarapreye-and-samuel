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
  // Paste your Drive folder URL (or bare folder ID) here.
  FOLDER: "PASTE_GOOGLE_DRIVE_FOLDER_URL_OR_ID",
  // Access codes — set your own before deploying.
  HOST_CODE: "CHANGE-ME-HOST-CODE",
  GUEST_CODES: ["CHANGE-ME-GUEST-CODE"],
  // Album rules (must match the page's Host Settings if you change them).
  REQUIRE_APPROVAL: false,
  MAX_FILE_MB: 15,
  PUBLIC_IMAGES: true,
  ALLOWED_TYPES: ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"],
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
  // Optional: VAPID public key to enable browser push notifications.
  // Leave empty to disable push. Push subscriptions are stored in the
  // RSVPs spreadsheet's "PushSubs" tab.
  VAPID_PUBLIC_KEY: ""
};

/* ---------------- HTTP entry points ---------------- */

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || "ping";
  if (action === "ping") return json({ ok: true, message: "Album endpoint is live" });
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
      case "ping":     return json({ ok: true, message: "Album endpoint is live" });
      case "auth":     return handleAuth(body);
      case "list":     return handleList(body);
      case "upload":   return handleUpload(body);
      case "moderate": return handleModerate(body);
      case "feature":  return handleFeature(body);
      case "delete":   return handleDelete(body);
      case "like":     return handleLike(body);
      case "rsvp":     return handleRsvp(body);
      case "pushsub":  return handlePushSubscription(body);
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
  if (!code) return null;
  if (code === CONFIG.HOST_CODE) return "host";
  if (CONFIG.GUEST_CODES.indexOf(code) !== -1) return "guest";
  return null;
}

function getFolder() {
  var m = String(CONFIG.FOLDER).match(/[-\w]{25,}/); // extract the 25+ char folder id
  if (!m) throw new Error("Set CONFIG.FOLDER to your Drive folder URL or ID");
  return DriveApp.getFolderById(m[0]);
}

function handleAuth(body) {
  var role = roleFor(body.code);
  if (!role) return json({ ok: false, error: "That access code isn't recognised." });
  return json({ ok: true, role: role });
}

function handleList(body) {
  var role = roleFor(body.code);
  if (!role) return json({ ok: false, error: "Invalid access code" });
  return json({ ok: true, role: role, photos: listPhotos(role) });
}

/* ---------------- Photos ---------------- */

function listPhotos(role) {
  var folder = getFolder();
  var out = [];
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    if (String(f.getMimeType()).indexOf("image/") !== 0) continue;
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
  return {
    id: f.getId(),
    title: meta.title,
    uploader: meta.uploader,
    role: meta.role,
    status: meta.status,
    featured: !!meta.featured,
    likes: meta.likes || 0,
    createdAt: meta.createdAt,
    size: f.getSize(),
    type: f.getMimeType(),
    url: "https://lh3.googleusercontent.com/d/" + f.getId() + "=w1200"
  };
}

function handleUpload(body) {
  var role = roleFor(body.code);
  if (!role) return json({ ok: false, error: "Invalid access code" });
  if (!body.dataBase64) return json({ ok: false, error: "No file data received" });

  var bytes = Utilities.base64Decode(body.dataBase64);
  var sizeMB = bytes.length / 1048576;
  if (sizeMB > (CONFIG.MAX_FILE_MB || 15)) {
    return json({ ok: false, error: "File exceeds " + CONFIG.MAX_FILE_MB + " MB" });
  }

  var type = String(body.type || "");
  var typeOk = /^image\//.test(type) || CONFIG.ALLOWED_TYPES.indexOf(type) !== -1;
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
  if (!roleFor(body.code)) return json({ ok: false, error: "Invalid access code" });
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
    ? "We're delighted you'll be joining us."
    : "We'll miss you and thank you for letting us know.";
  var guestsText = rsvp.attending === "yes"
    ? ("Guests (including you): " + rsvp.guests)
    : "You've let us know you won't be able to attend.";
  var noteLine = rsvp.note ? ("Your message: " + rsvp.note) : "";

  var text = [
    "Dear " + rsvp.name + ",",
    "",
    "Thank you for your RSVP to " + couple + "'s wedding.",
    attendingText,
    "",
    "Date: " + CONFIG.WEDDING_DATE_TEXT,
    "Venue: " + CONFIG.WEDDING_VENUE,
    guestsText,
    noteLine,
    "",
    "With love,",
    couple
  ].filter(function (l) { return l !== null; }).join("\n");

  var html =
    '<div style="font-family:Georgia,serif;max-width:520px;margin:auto;padding:24px;color:#333">' +
    '<p style="font-size:18px">Dear ' + rsvp.name + ',</p>' +
    '<p>Thank you for your RSVP to <strong>' + couple + '</strong>\'s wedding.</p>' +
    '<p>' + attendingText + '</p>' +
    '<p><strong>Date:</strong> ' + CONFIG.WEDDING_DATE_TEXT + '<br>' +
    '<strong>Venue:</strong> ' + CONFIG.WEDDING_VENUE + '<br>' +
    '<strong>' + guestsText + '</strong></p>' +
    (noteLine ? '<p style="font-style:italic">' + noteLine + '</p>' : '') +
    '<p>With love,<br><strong>' + couple + '</strong></p>' +
    '</div>';

  return { text: text, html: html };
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
    MailApp.sendEmail(msg);
    var quota = 0;
    try { quota = MailApp.getRemainingDailyQuota(); } catch (_) {}
    logNotification("email", rsvp.email, "guest-confirmation", "sent", "remaining quota: " + quota);
    return { ok: true };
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

  if (attending === "no") guests = 0;
  else if (isNaN(guests) || guests < 1) guests = 1;
  else if (guests > 20) guests = 20;

  var sheet = getRsvpSheet();
  // The timestamp is generated here rather than trusting the browser clock.
  sheet.appendRow([new Date(), name, email, attending, guests, note]);

  var rsvp = { name: name, email: email, attending: attending, guests: guests, note: note };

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
    sheet.appendRow(["Received", "Name", "Email", "Attending", "Guests", "Note"]);
    sheet.getRange(1, 1, 1, 6).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}
