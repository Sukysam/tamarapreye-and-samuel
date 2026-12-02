# TamaraPreye &amp; Samuel

A wedding website and a private, shared photo album for the wedding of
**TamaraPreye Adams** and **Samuel Nimfas** — Saturday, the fifth of December,
two thousand twenty-six, at Glasshouse (Vibes by Ann).

Static site, no build step. Photos are stored in **Google Drive** through a
Google Apps Script Web App.

## Pages

| Page | What it is |
| --- | --- |
| `index.html` | The invitation — envelope reveal, countdown, story timeline, gallery, venue map, RSVP form (all-in-one). |
| `photos.html` | The shared album — upload, preview, sort, moderate. Role-based (host / guest). Guests enter with no code. |
| `gallery.html` | Public, view-only gallery — lists all approved photos with a lightbox; no upload or edit controls. |
| `print-qr.html` | Printable QR code page — scannable code linking to the photo upload page, with instructions and download buttons. |
| `verify.html` | Staff entry verification — scan or type a guest's entry code to check them in. |
| `invitation.html` | Print-ready 5 × 7 in invitation artboard. |

## Preview locally

```bash
python3 -m http.server 8000
# open http://localhost:8000/
```

Open files directly over `file://` also works, except the shared album's
IndexedDB fallback behaves best when served over `http://`.

## The shared album

Two storage modes, chosen automatically:

- **Remote** — an Apps Script Web App (`apps-script/Code.gs`) writes files into a
  Drive folder. Used whenever an endpoint URL is configured.
- **Local** — with no endpoint, photos live in the browser (IndexedDB) so the
  album stays fully usable for demos and development.

**Roles.** Codes are verified **server-side** by the Apps Script endpoint; the
page cannot grant host powers on its own.

- **Host** — browse everything (including pending), approve / reject, feature,
  delete, like, filter by status, approve all, and configure the endpoint,
  folder, size limit and approval rule. Requires the host access code.
- **Guest** — **no access code needed.** Upload, view approved photos, search /
  sort / filter, and open the lightbox. Guests cannot like, edit, delete, or
  moderate (all blocked server-side). Guests never receive unapproved photos
  from the server.

**Uploads.** Drag-and-drop, click-to-pick or paste. JPG, PNG, WEBP, GIF and
HEIC. Live progress bars, size/type validation, per-file retry, and clear
success / awaiting-approval / error feedback.

## Printable photo-upload QR code

A print-ready QR code lets guests scan with their phone camera and jump
straight to the mobile-optimised upload page (`photos.html`) — no app to
install.

| Asset | Format | Use |
| --- | --- | --- |
| `qr-upload.svg` | Vector | Scales to any size without losing quality — best for professional print |
| `qr-upload.png` | Raster (2048 × 2048 px) | High-resolution for digital use or at-home printing |
| `print-qr.html` | Web page | On-screen preview with instructions + download buttons + print CSS |

**QR specs:** error-correction level M (15% recovery), 4-module quiet zone
(whitespace) on all sides, burgundy (`#4A0E1F`) on white. The encoded URL is
the live `photos.html` page.

**To use:**
1. Open `print-qr.html` (or print directly from the browser — the page has
   `@media print` rules that maximise the code and hide the toolbar).
2. Print on white cardstock, or download the SVG/PNG and place it in your
   printed materials (invitations, signage, table cards).
3. Guests point their phone camera at the code, tap the link, enter their
   name, and upload.

**To regenerate** (e.g. if the upload URL changes):
```bash
cd /tmp && npm install qrcode
node -e "
const QRCode = require('qrcode');
const URL = 'https://sukysam.github.io/tamarapreye-and-samuel/photos.html';
QRCode.toString(URL, { type:'svg', margin:4, errorCorrectionLevel:'M', color:{dark:'#4A0E1F',light:'#FFFFFF'} })
  .then(s => require('fs').writeFileSync('/Users/sam/WeddingIV/qr-upload.svg', s));
QRCode.toFile('/Users/sam/WeddingIV/qr-upload.png', URL, { width:2048, margin:4, errorCorrectionLevel:'M', color:{dark:'#4A0E1F',light:'#FFFFFF'} });
"
```

## RSVPs

Responses from the invitation form are `POST`ed to the Apps Script endpoint
(`action: "rsvp"`) and appended as rows to a Google Sheet:

| Column | Notes |
| --- | --- |
| Received | Timestamp generated **server-side** (the browser clock is not trusted) |
| Name | Trimmed, 2–120 characters |
| Email | Format-validated |
| Attending | `yes` or `no` |
| Guests | Fixed at `1` per invitation (server-enforced); `0` when declining |
| Note | Trimmed, capped at 1000 characters |

The sheet is created automatically the first time one arrives:

- Spreadsheet named **Wedding RSVPs**, tab `RSVPs`, with a bold frozen header row.
- Its ID is remembered in the script's properties, so it is created only once.
- To use your own sheet instead, put its ID (from
  `.../spreadsheets/d/<ID>/edit`) in `CONFIG.RSVP_SHEET_ID`.

The endpoint is unauthenticated, so anyone with the URL can add a row. Only
guest-facing fields are accepted and all values are length-capped, but there is
no rate limiting — treat the sheet as trusted input and check it before the day.

**If `rsvpEndpoint` is empty**, the page keeps responses in the visitor's own
browser (`localStorage`) and shows a warning in the console. They are then
**never delivered** to the hosts.

### RSVP notifications

After a successful RSVP the Apps Script sends notifications through three
channels. Each is independent — a failure in one never rolls back the RSVP
row or blocks the others.

| Channel | Recipient | Trigger |
| --- | --- | --- |
| **Email** | RSVP submitter | `CONFIG.NOTIFY_GUEST` (default `true`) — confirmation with date, venue and guest count |
| **Email** | Host(s) in `CONFIG.HOST_EMAILS` | `CONFIG.NOTIFY_HOST` (default `true`) — new-RSVP alert with all fields |
| **In-app** | RSVP submitter | Always — the success screen states whether a confirmation email was sent |
| **Push** | Subscribed browsers | `CONFIG.VAPID_PUBLIC_KEY` set — opt-in via the success screen |

**Email** is sent from the Google account that deployed the web app
(*Execute as: Me*). The first RSVP after deploying the updated script will
prompt you to authorise the **Gmail** scope — choose **Advanced → Go to …
(unsafe)** on the consent screen, the same as for Drive/Sheets.

Configure these in the `RSVP NOTIFICATIONS` block of `apps-script/Code.gs`:

- `HOST_EMAILS` — array of addresses that receive each new RSVP. Leave empty
  to auto-use the deploying account's address.
- `NOTIFY_GUEST` / `NOTIFY_HOST` — toggle each email channel.
- `RSVP_REPLY_TO` — reply-to shown on the guest confirmation.
- `WEDDING_COUPLE`, `WEDDING_DATE_TEXT`, `WEDDING_VENUE` — used in the email
  templates.
- `VAPID_PUBLIC_KEY` — set to enable browser push (see below).

**Delivery audit.** Every notification event is appended to a `NotifyLog`
tab in the *Wedding RSVPs* spreadsheet (Time, Channel, Recipient, Event,
Status, Detail). This lets you check delivery without opening the script
editor. Events are also written to the Apps Script **Executions** log.

**Push notifications** (optional):

1. Generate a VAPID key pair — e.g. with the `web-push` npm package:
   `npx web-push generate-vapid-keys`.
2. Put the **public** key in `CONFIG.VAPID_PUBLIC_KEY`.
3. Put the **private** key in the script's properties:
   Apps Script editor → **Project Settings → Script Properties → Add row**,
   name `VAPID_PRIVATE_KEY`.
4. Redeploy. Visitors can then opt in via the "Enable push notifications"
   link on the RSVP success screen. Subscriptions are stored in a `PushSubs`
   tab.

   > The current `sendPushNotifications` implementation stores and logs
   > subscriptions; full Web Push (RFC 8291) message signing requires an
   > ECDH/JWT library loaded into the Apps Script project. Until then, push
   > events are recorded as `queued` in `NotifyLog`.

## Attendance verification

Every guest who RSVPs **attending** receives a single-use entry pass in
their confirmation email: a scannable QR code and a plaintext code
(`WED-XXXX-XXXX-XXXX`). On the event day, staff verify entry at the door.

### How it works

1. **Code generation** — immediately after an RSVP, the script generates a
   unique 12-character code from an unambiguous alphabet (no `0/O/1/I/L`). Only
   the **SHA-256 hash** is stored in the RSVPs sheet; the plaintext code is
   sent only to the guest and never persisted.
2. **Email delivery** — the guest's confirmation email includes a QR image
   (encoding the verification link), the plaintext code, entry instructions,
   and a "Verify online" link. Guests who decline receive no code.
3. **On-site verification** — staff open [`verify.html`](verify.html), enter
   the host access code, then scan the guest's QR with the device camera or
   type the printed code manually. The scanner uses the native
   `BarcodeDetector` where available and a `jsQR` fallback (loaded from a
   CDN) in other modern browsers. Camera access requires HTTPS (or localhost).
4. **Validation** — the `action:"verify"` endpoint hashes the input and
   looks it up in the RSVPs sheet (single `getValues()` call, well under 2s).
   Outcome is one of:
   - `valid` — first use; the row's `Used` flag is set and `Used At`
     timestamped. Entry granted.
   - `duplicate` — code already used; guest name and last entry time shown.
   - `invalid` — code not in the registration database.
   - `expired` — current date is past `EVENT_DATE + 2 days`.
5. **Audit log** — every attempt (valid/duplicate/invalid/expired) is
   appended to an `Entries` tab with timestamp, masked code, name, email,
   status, and staff identifier.

### Staff verification page

[`verify.html`](verify.html) and [`verify.js`](verify.js) provide:
- Host-access-code gate (uses the same `HOST_CODE`).
- Responsive live camera preview, scanning frame, and manual-entry fallback.
- Camera permission, unsupported-device, decoder, and 90-second timeout
  messaging. The camera stream is stopped as soon as a pass is detected.
- QR payload filtering: accept only the expected entry-code alphabet/format,
  or a code link to this exact verification page. The server still checks the
  code hash, expiry, and single-use status before admitting anyone.
- Audio/haptic result feedback where supported, plus live scanning guidance.
- Colour-coded result panels: green (admitted), amber (already checked in),
  red (invalid / expired).
- Live counters for admitted / duplicate / invalid attempts.

### Camera test checklist

Before the event, test on the actual staff phones and laptops over the deployed
HTTPS page. For each device, try a printed QR at roughly 10 cm, 20 cm, and
35 cm in bright indoor light, dim venue light, and backlight. Repeat with
small (2 cm), medium (4 cm), and large (7 cm) printed QR codes; keep the
quiet-zone margin around each QR intact. Confirm valid passes verify once,
unrelated QR codes are rejected without leaving scan mode, and duplicate,
invalid, expired, and unreadable codes show clear feedback.

Also deny camera permission, test with no camera/another app using the camera,
and leave scanning idle until its 90-second timeout. In each case, verify the
manual code entry remains available. Repeat the browser checks on iOS Safari,
Android Chrome, and a desktop browser; physical lighting, size, and distance
results depend on the actual device camera and print quality.

### Configuration

In `apps-script/Code.gs` → `RSVP NOTIFICATIONS`:

- `EVENT_DATE` — ISO date (`YYYY-MM-DD`). Codes expire 2 days after this.
  Leave empty to disable expiry.
- `VERIFY_URL` — URL of the staff verification page (used in the QR and
  email link).

### Redeploy

After updating `Code.gs`, **Deploy → Manage deployments → Edit → New
version** so the new `verify` action and sheet columns take effect. The
existing RSVPs sheet automatically gets the new columns; existing rows
without codes are simply treated as `invalid` if someone tries to verify
them (they were created before this feature).

## Connect Google Drive

1. Create a folder in Google Drive for the event photos and copy its URL.
2. Open <https://script.google.com> → **New project**, and replace the contents
   of `Code.gs` with [`apps-script/Code.gs`](apps-script/Code.gs).
3. In that file set:
   - `CONFIG.FOLDER` — your Drive folder URL or bare folder ID
   - `CONFIG.HOST_CODE` — your host access code (guests need no code)
4. Run any function once to authorise the scopes — Drive (photos) and Sheets
   (RSVPs) — choosing **Advanced → Go to … (unsafe)** on the consent screen.
5. **Deploy → New deployment → Web app**
   - Execute as: **Me**
   - Who has access: **Anyone** *(not “Anyone with Google account” — guests are
     not signed in)*
6. Copy the `/exec` URL. Verify it in a private window:
   `<exec-url>?action=ping` → `{"ok":true,"message":"Album endpoint is live"}`
7. On `photos.html`, sign in as host, then paste the `/exec` URL into
   **Host Settings → Google Drive Web App URL → Save & Connect**.

> On a Google Workspace account the admin may block “Anyone” web apps. In that
> case use a personal Gmail account for the deployment — anonymous guests cannot
> reach a sign-in-gated endpoint.

## Configuration & secrets

The committed values in `photos.js` and `apps-script/Code.gs` are **placeholders**.
Supply real values one of two ways:

- **Host Settings** on the album page (persisted in the browser), or
- a git-ignored `config.local.js` next to `photos.html`:

```js
window.ALBUM_LOCAL_CONFIG = {
  driveEndpoint: "https://script.google.com/macros/s/YOUR-DEPLOYMENT/exec",
  driveFolderUrl: "https://drive.google.com/drive/folders/YOUR-FOLDER-ID",
  rsvpEndpoint: "https://script.google.com/macros/s/YOUR-DEPLOYMENT/exec",
  demo: { hostCode: "YOUR-HOST-CODE", guestCode: "YOUR-GUEST-CODE" }
};
```

`demo` codes apply only in local mode; real roles always come from the endpoint.
The same `config.local.js` is loaded by `index.html` and `photos.html`, so one
file configures both pages.

## Publish with GitHub Pages

```bash
git init
git add .
git commit -m "Wedding site and shared photo album"
git branch -M main
git remote add origin git@github.com:<you>/tamarapreye-and-samuel.git
git push -u origin main
```

Then **Settings → Pages → Source: Deploy from a branch → `main` / root**.
The album is at `/photos.html`; remember to paste the Apps Script `/exec` URL in
Host Settings on the published site too.

## Project structure

```
index.html          invitation (all-in-one)
styles.css          invitation styles
script.js           invitation interactions (countdown, RSVP, .ics, petals, push)
photos.html         shared album (guest upload + host moderation)
photos.css          album styles
photos.js           album logic (auth, upload, moderation, lightbox)
gallery.html        public view-only gallery
gallery.js          gallery logic (read-only photo grid + lightbox)
print-qr.html       printable QR code page for photo uploads
qr-upload.svg       vector QR code (print-ready)
qr-upload.png       2048px raster QR code
verify.html         staff entry verification
config.local.js     local overrides — git-ignored
invitation.html     print artboard (5 × 7 in)
sw.js               service worker (push notifications)
apps-script/Code.gs Drive backend (Apps Script Web App)
favicon.svg         site icon (T&S monogram)
assets/             images (invite-bg.jpg)
```

Ambient music is off by default — no audio file ships with the site, so the
music button hides itself. Drop a track into `assets/` and set `CONFIG.music`
in `script.js` to switch the control back on.
