# Turning AnyModel Chat into an installed app (Windows & Android)

AnyModel Chat is a PWA (Progressive Web App). Once it is hosted over HTTPS,
you can install it like a real app — no rewrite, no app-store account needed.

You need these files in the repo (already prepared):

- `index.html` — the app itself
- `manifest.webmanifest` — name, icon and display settings
- `sw.js` — service worker (makes the installed app open fast and offline)
- `icons/icon-192.png` and `icons/icon-512.png` — app icons

---

## Step 1 — Turn on GitHub Pages (the HTTPS address)

The app only becomes installable when it is served from an **https://**
address. A file opened from your disk (`file://...`) will never offer
"Install".

1. Open the repo on GitHub: https://github.com/stvexx/anymodel-chat
2. Go to **Settings → Pages**.
3. Under "Build and deployment", choose **Deploy from a branch**.
4. Pick branch **main** and folder **/ (root)**, then **Save**.
5. Wait a minute or two and refresh the Pages settings page. GitHub shows
   your site address:

   **https://stvexx.github.io/anymodel-chat/**

6. Open that address once in your browser and check the app loads.

Every time new files are pushed to `main`, this address updates by itself.

---

## Step 2 — Install it directly (no build, no package)

This is the simplest route and already gives you a real installed app:
its own window, its own icon, no browser address bar.

### Windows (Edge or Chrome)

1. Open https://stvexx.github.io/anymodel-chat/ in Edge or Chrome.
2. Edge: click the **"App available / Install AnyModel Chat"** icon at the
   right end of the address bar (or menu **… → Apps → Install this site
   as an app**).
   Chrome: click the install icon in the address bar, or menu
   **⋮ → Save and share → Install page as app**.
3. Confirm **Install**. AnyModel Chat now appears in the Start menu and
   can be pinned to the taskbar like any other program.

### Android (Chrome)

1. Open https://stvexx.github.io/anymodel-chat/ in Chrome.
2. Tap **⋮ → Add to Home screen → Install app** (wording varies slightly).
3. Confirm. The app lands on the home screen / app drawer with its icon
   and opens in its own full-screen window.

> On iPhone/iPad: open the address in Safari → **Share → Add to Home
> Screen**. Same result, Apple just does not call it "install".

---

## Step 3 — Store-style packages via PWA Builder (optional)

If you want actual package files (an MSIX for Windows, a signed APK for
Android), Microsoft's free PWA Builder generates them from the same
address:

1. Go to https://www.pwabuilder.com
2. Paste **https://stvexx.github.io/anymodel-chat/** and run the analysis.
   It should find the manifest, icons and service worker.
3. Choose **Package for stores** and generate the package you want.

### What each package honestly needs

- **Windows (MSIX):** the package PWA Builder generates is meant for the
  Microsoft Store. Installing an MSIX like this directly on your own PC
  (sideloading) usually requires either **Developer Mode** turned on
  (Settings → System → For developers) or trusting/installing the
  **test certificate** that comes with the package. Expect a couple of
  extra clicks the first time — that is normal for sideloaded MSIX files,
  not a fault in the app.
- **Android (APK/AAB):** PWA Builder produces a **signed APK you can
  install directly on your phone** (you may need to allow "install from
  this source" once). It also generates a **keystore file** — **keep that
  file safe and backed up.** You only need it if you ever want to publish
  or update the app on Google Play under the same identity; for your own
  phone it is not needed day to day.

### Good to know about the packaged apps

- They are the **same web app in a native wrapper** (on Android this is
  called a TWA — Trusted Web Activity). There is no second codebase.
- They **update automatically**: change the site (push to GitHub Pages)
  and the installed apps pick up the new version on their own. You never
  rebuild or reinstall the package for an app update.
- **Your API keys and chats stay on the device**, exactly as in the
  browser — packaging changes nothing about where data lives. The ACP
  bridge on your PC keeps working the same way, because the app still
  talks to `localhost` the same way.

---

## Moving your chats between copies of the app

Each address (origin) keeps its **own** storage: the app opened from a
local file, the GitHub Pages address, and an installed PWA do not share
chats or keys. To move your data between them, use the built-in backup:

1. In the copy that has your chats: sidebar → **Export backup** (a JSON
   file; it never contains API keys).
2. In the new copy: sidebar → **Import backup** and pick that file.
3. Re-enter your API keys in the new copy (they are deliberately not in
   the backup).

## If an installed app looks stale after an update

The app shell is cached by a service worker with a versioned cache
(`anymodel-v3` for the current version). After a push, an installed app
normally picks the new version up on its next launch or the one after.
If it still shows an old version: close the app fully and reopen it; if
that does not help, clear the site data for the app's address in your
browser (that wipes its local chats and keys, so export a backup first).

## What this is not

This is **not a from-scratch native rewrite**. There is no separate
Windows or Android codebase to maintain. Features, limits and behaviour
are identical to the web app, because it *is* the web app — just
installed, with its own icon and window.
