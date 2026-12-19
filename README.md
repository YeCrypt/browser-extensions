# YeCrypt browser extension

Fills logins and 2FA codes from the YeCrypt desktop app. The extension never reads the vault: it asks
the app, and only the login you pick comes back. Everything you are asked (Master Lock passphrase, key
passphrase, "fill anyway?") is asked in the popup, so you never leave the browser.

## Passkeys

With the in-page button on, the extension answers `navigator.credentials.create/get` for passkeys:

- **Saving:** a site that offers to create a passkey gets a "Save a passkey?" card. The ES256 key pair is
  made in the YeCrypt host and stored in your vault as an item of category *Passkey*, protected by your own
  PQC key like any login.
- **Signing in:** if you have a passkey for the site, a card lists your accounts; one click signs the
  challenge in the host. The private key never reaches the page or the extension.
- **Left to the browser:** sites with no passkey of yours, autofill (conditional) requests, security keys,
  attestation requests and algorithms other than ES256.
- Only on HTTPS, in the top frame, and the site's passkey domain must belong to the page's own domain.
- Needs Chrome 111 or newer (Firefox 128).

## Look-alike sites

When the page has no saved login but its address is easy to mistake for one you have (`paypa1.com`,
`paypal.co`, `rnicrosoft.com`, an `xn--` lookalike), the popup and the in-page menu warn that it may be a
fake login page instead of just saying nothing matched.

## Generating passwords

On a sign-up form (a field marked `new-password`, a confirmation field, or two password fields), the
YeCrypt button's menu starts with **Generate a strong password**: 20 random characters from the browser's
own random source, with a letter of each kind, filled into the field and its confirmation. The password is
not asked from the app. After you submit the form, the usual "Save this login?" card offers to keep it.
It respects a field's `maxlength` and does not appear on plain login forms.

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

Windows only for now: the YeCrypt app registers the native host for Chrome, Edge, Brave and Firefox in
the Windows registry. Linux and macOS are not supported.

## Install (development)

1. In YeCrypt open **Settings → Browser Extension**, switch it on and press **Register**.
2. Chrome / Edge / Brave: open `chrome://extensions`, enable Developer mode, **Load unpacked** and
   choose this folder. The manifest has no fixed key, so the browser gives the extension an ID of its
   own. YeCrypt detects it in Chrome, Edge and Brave by itself the next time the app starts or you open
   Settings → Browser Extension; press **Register** once. Only for another Chromium browser, add its ID
   there by hand under Other extension IDs. If you skip this, the popup tells you which ID to add.
3. Firefox: open `about:debugging#/runtime/this-firefox`, **Load Temporary Add-on** and pick
   `manifest.firefox.json` (Firefox runs the background as a script, Chrome as a service worker, and
   Chrome rejects the `scripts` key, which is why there are two manifests). For a permanent install the add-on must be signed (AMO).

Use the toolbar button or `Ctrl+Shift+L` on a login page.

## Publishing

Build the package with `pnpm pack:extension` (it copies only the files the extension runs, and drops
the manifest `key`). Never zip this folder by hand: it can hold a `.pem` private key, a `.crx` and a
`Chrome/` folder from "Pack extension", none of which belong in a store package. The store assigns its
own extension ID: add it in YeCrypt under Settings → Browser Extension → Other extension IDs.

Store listing URLs: privacy policy `PRIVACY.md` (push it, then use its GitHub URL), home and support
pages the repository `https://github.com/YeDawa/YeCrypt` and its `/issues`.

Chrome Web Store text for the review (the "single purpose" field and permission justifications):

- **Single purpose:** fill and save logins and 2FA codes from the user's own YeCrypt vault. Everything
  the extension does (the toolbar popup, the in-page button, automatic fill, the "save this login"
  card, locking its session) serves that one purpose.
- **nativeMessaging:** the only way the extension talks to the YeCrypt desktop app on the same computer.
  The vault is never read by the extension itself.
- **activeTab, scripting:** to put the chosen username, password or code into the form of the page the
  user is on.
- **storage:** its own settings (idle time, switches) and a short-lived, in-memory capture of a login
  just submitted, so it can offer to save it.
- **Optional access to http(s) sites:** asked only when the user turns on the in-page button or
  automatic fill; without it the extension has no site access.
- It does not collect, sell or send any data to a server. Nothing leaves the user's computer.

The extension has no fixed key, so every install (unpacked or from a store) has its own ID, and each
user presses Register in YeCrypt once; the ID is detected automatically.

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
