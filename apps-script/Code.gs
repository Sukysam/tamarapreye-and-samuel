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
  RSVP_SHEET_NAME: "RSVPs"
};

/* ---------------- HTTP entry points ---------------- */

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || "ping";
  if (action === "ping") return json({ ok: true, message: "Album endpoint is live" });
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

  return json({ ok: true, attending: attending, guests: guests });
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
