# YeCrypt browser extension

Fills logins and 2FA codes from the YeCrypt desktop app. The extension never reads the vault: it asks
the app, and only the login you pick comes back. Everything you are asked (Master Lock passphrase, key
passphrase, "fill anyway?") is asked in the popup, so you never leave the browser.

## Saving logins

Open the popup on a site and use **Save a login for this site**: name (optional), username or email,
password. If the site already has a login with that username, the popup asks before replacing its
password. With the in-page button switched on, the extension also remembers (in memory only) what you
typed when you submit a login or sign-up form and shows a **Save this login?** card in the page
(top right), on that page or on the one it leads to: **Save**, **Not now**, and **Replace** when the
site already has that username with another password. A login you were already asked about (same site, username and password) is not offered again; a changed
password is. Only a salted, slow hash of it is kept in the browser. The password is never handed to the page, and
a passphrase is never typed there: if one is needed, the card sends you to the popup. The toolbar
icon also shows `+`, and the popup offers the same login, ready to save. Nothing is sent to YeCrypt until you press **Save**. Saving is not available while the
decoy vault is active.

## Independent of the app

The native host (`yec-bridge`) opens the vault files itself, so the YeCrypt window can be closed, and
locking it does not lock the extension. The popup asks for the Master Lock passphrase once; that starts
a session held only in the host process. It ends after the idle time chosen in the popup (5 minutes to
4 hours, or until the browser closes), with **Lock now**, or when the browser closes. The passphrase is
never stored. A vault encrypted at rest always needs it. Reveals are logged and show up in the app's
Access Report the next time it is opened.

## Install (development)

1. In YeCrypt open **Settings → Browser Extension**, switch it on and press **Register**.
2. Chrome / Edge / Brave: open `chrome://extensions`, enable Developer mode, **Load unpacked** and
   choose this folder. The manifest carries a fixed key, so the extension ID is
   `iomjhinjnpbleppaceaoocdncchjhicp`, which is the one the app allows.
3. Firefox: open `about:debugging#/runtime/this-firefox`, **Load Temporary Add-on** and pick
   `manifest.firefox.json` (Firefox runs the background as a script, Chrome as a service worker, and
   Chrome rejects the `scripts` key, which is why there are two manifests). For a permanent install the add-on must be signed (AMO).

Use the toolbar button or `Ctrl+Shift+L` on a login page.

## Publishing

A store assigns its own ID unless the same key is used. If the Chrome Web Store ID differs, add it
to `CHROME_EXTENSION_ID` handling in `src-tauri/src/browser_bridge.rs` and register again.

## Automatic fill

Off by default. In the popup, tick **Fill automatically when a page loads** (the browser asks for
access to sites), and tick **Skip the passphrase, and allow automatic fill on page load** in the app. A page is filled only when it
uses HTTPS, its form posts to the same site, and exactly one saved login matches. Otherwise the
toolbar icon shows `!` and the popup says why.

## In-page button

Tick **Show a YeCrypt button in login fields** in the popup (the browser asks for access to sites once).
A small button appears inside login fields; click it (or press the down arrow) to list the logins for
the site and pick one. The menu never takes a passphrase, because the page's own scripts could read
it: if the Master Lock passphrase or a key passphrase is needed, the popup opens for it.
