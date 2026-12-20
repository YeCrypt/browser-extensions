// Talks to the YeCrypt app through the native messaging host. This extension never sees the vault:
// it asks, a person approves in the app, and only the chosen login comes back.
const api = globalThis.browser ?? globalThis.chrome;
const HOST = "app.yecrypt.bridge";

function hostOf(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.host : null;
  } catch {
    return null;
  }
}

// One long-lived connection to the host. The host process keeps the unlocked session (passphrases and
// the vault key, in its memory only), so it lives as long as this port: closing the browser, a lock,
// or the idle timeout ends it. The YeCrypt app does not need to be open.
let port = null;
let seq = 0;
const pending = new Map();

function connect() {
  const p = api.runtime.connectNative(HOST);
  p.onMessage.addListener((m) => {
    const done = pending.get(m?.rid);
    if (done) {
      pending.delete(m.rid);
      done(m);
    }
  });
  p.onDisconnect.addListener(() => {
    const why = api.runtime.lastError?.message ?? p.error?.message ?? "";
    if (port === p) port = null;
    // Chrome says "forbidden" when the host is registered but does not list this extension's ID (a store
    // build gets its own ID), and "not found" when it is not registered at all.
    const forbidden = /forbidden/i.test(why);
    const missing = /not found|not exist/i.test(why);
    const reply = {
      ok: false,
      error: forbidden
        ? `YeCrypt does not know this extension yet. In YeCrypt open Settings → Browser Extension → Other extension IDs and add ${api.runtime.id}`
        : missing
          ? "The YeCrypt bridge is not installed. Open YeCrypt → Settings → Browser Extension and register it."
          : "The YeCrypt bridge stopped. Try again.",
    };
    for (const done of pending.values()) done(reply);
    pending.clear();
  });
  return p;
}

// The idle time of the session, chosen in the popup. 0 means until the browser closes.
async function sessionMinutes() {
  const { sessionMinutes: m } = await api.storage.local.get("sessionMinutes");
  return Number.isInteger(m) && m >= 0 ? m : 15;
}

// The YeCrypt app and its native host exist for Windows only, for now.
const WINDOWS_ONLY = "YeCrypt supports Windows only for now. Linux and macOS are not supported.";
async function onWindows() {
  try {
    return (await api.runtime.getPlatformInfo()).os === "win";
  } catch {
    return true;
  }
}

async function ask(message) {
  if (!(await onWindows())) return { ok: false, error: WINDOWS_ONLY };
  const sessionM = await sessionMinutes();
  return new Promise((resolve) => {
    const rid = ++seq;
    pending.set(rid, (m) => resolve(m ?? { ok: false, error: "No answer from YeCrypt." }));
    try {
      port ??= connect();
      port.postMessage({ ...message, sessionMinutes: sessionM, rid });
    } catch {
      pending.delete(rid);
      port = null;
      resolve({ ok: false, error: "The YeCrypt bridge is not installed. Open YeCrypt → Settings → Browser Extension and register it." });
    }
  });
}

// A name for the login from the site: `www.github.com` becomes `Github`.
function nameFromHost(host) {
  const labels = (host ?? "").replace(/^www\./, "").split(":")[0].split(".");
  const word = labels.length > 1 ? labels[labels.length - 2] : labels[0];
  return word ? word[0].toUpperCase() + word.slice(1) : "";
}

// A login the person was already asked about (same site, same username, same password) is not offered
// again. Only a salted, slow hash is kept (in this browser's local storage), never the login itself, so
// the list reveals neither passwords nor which accounts exist. A new password gives a new hash, so a
// password change is still offered.
let saltPromise = null;
// One salt per install. The submit and click handlers can fire together, so the first call must finish
// creating it before a second one looks, or two different salts would be made.
function fingerprintSalt() {
  saltPromise ??= (async () => {
    let { fpSalt } = await api.storage.local.get("fpSalt");
    if (!fpSalt) {
      fpSalt = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
      await api.storage.local.set({ fpSalt });
    }
    return fpSalt;
  })();
  return saltPromise;
}

async function fingerprint(host, username, password) {
  const fpSalt = await fingerprintSalt();
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(`${host}\n${(username ?? "").toLowerCase()}\n${password}`), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(fpSalt), iterations: 100000 }, key, 256);
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function wasAsked(fp) {
  const { askedLogins = [] } = await api.storage.local.get("askedLogins");
  return askedLogins.includes(fp);
}

async function markAsked(fp) {
  if (!fp) return;
  const { askedLogins = [] } = await api.storage.local.get("askedLogins");
  if (askedLogins.includes(fp)) return;
  await api.storage.local.set({ askedLogins: [...askedLogins, fp].slice(-500) });
}

// The login captured from a form in this tab, if it is recent enough.
async function getCap(tabId, maxAge) {
  const key = `cap:${tabId}`;
  const cap = (await api.storage.session?.get(key))?.[key];
  return cap && Date.now() - cap.at < maxAge ? cap : null;
}

async function clearCap(tabId) {
  await api.storage.session?.remove(`cap:${tabId}`).catch(() => {});
  await api.action.setBadgeText({ tabId, text: "" }).catch(() => {});
}

async function activeTab() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function listActiveTab(extra = {}) {
  return listTab(await activeTab(), extra);
}

async function listTab(tab, extra = {}) {
  if (!tab?.url || !hostOf(tab.url)) return { ok: false, error: "This page can't be filled." };
  // Names only: the app answers without secrets. A key passphrase may be asked for in the popup.
  const reply = await ask({
    op: "list",
    url: tab.url,
    masterPass: typeof extra.masterPass === "string" ? extra.masterPass : undefined,
    keyId: typeof extra.keyId === "string" ? extra.keyId : undefined,
    keyPass: typeof extra.keyPass === "string" ? extra.keyPass : undefined,
    otpOnly: extra.otpOnly === true,
  });
  return reply.ok ? { ...reply, host: hostOf(tab.url) } : reply;
}

async function fillActiveTab(choice = {}) {
  return fillTab(await activeTab(), choice);
}

async function fillTab(tab, choice = {}) {
  if (!tab?.id || !tab.url || !hostOf(tab.url)) {
    return { ok: false, error: "This page can't be filled." };
  }
  const startedOn = hostOf(tab.url);
  // The address comes from the browser, never from the page. The app still asks for approval.
  const reply = await ask({
    op: "fill",
    url: tab.url,
    entryId: typeof choice.entryId === "string" ? choice.entryId : undefined,
    otpId: typeof choice.otpId === "string" ? choice.otpId : undefined,
    auto: choice.auto === true,
    // Typed in the popup when the app needs them, so the person never has to leave the browser.
    masterPass: typeof choice.masterPass === "string" ? choice.masterPass : undefined,
    keyId: typeof choice.keyId === "string" ? choice.keyId : undefined,
    keyPass: typeof choice.keyPass === "string" ? choice.keyPass : undefined,
    weakOk: choice.weakOk === true,
    otpOnly: choice.otpOnly === true,
    insecureOk: choice.insecureOk === true,
  });
  if (!reply.ok) return reply;

  // The person may have taken a while: never fill a page the tab has moved on to.
  const now = await api.tabs.get(tab.id);
  if (hostOf(now.url ?? "") !== startedOn) {
    return { ok: false, error: "The tab changed while waiting, so nothing was filled." };
  }
  await api.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  const result = await api.tabs.sendMessage(tab.id, {
    type: "yecrypt-fill",
    username: reply.username ?? "",
    password: reply.password ?? "",
    totp: reply.totp ?? null,
  });
  // What YeCrypt just filled is already saved, so submitting it must not offer to save it again.
  if (reply.password) await markAsked(await fingerprint(startedOn, reply.username ?? "", reply.password)).catch(() => {});
  return { ok: true, filled: result ?? {} };
}

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only our own popup may ask.
  if (sender.id !== api.runtime.id || sender.tab) return false;
  if (msg?.type === "list") {
    listActiveTab(msg).then(sendResponse);
    return true;
  }
  if (msg?.type === "fill") {
    fillActiveTab(msg).then(sendResponse);
    return true;
  }
  if (msg?.type === "list-items") {
    ask({
      op: "list_items",
      masterPass: typeof msg.masterPass === "string" ? msg.masterPass : undefined,
      keyId: typeof msg.keyId === "string" ? msg.keyId : undefined,
      keyPass: typeof msg.keyPass === "string" ? msg.keyPass : undefined,
    }).then(sendResponse);
    return true;
  }
  if (msg?.type === "fill-item") {
    (async () => {
      const tab = await activeTab();
      if (!tab?.id || !tab.url || !hostOf(tab.url)) {
        return { ok: false, error: "This page can't be filled." };
      }
      const startedOn = hostOf(tab.url);
      const reply = await ask({
        op: "fill_item",
        url: tab.url,
        entryId: typeof msg.entryId === "string" ? msg.entryId : undefined,
        masterPass: typeof msg.masterPass === "string" ? msg.masterPass : undefined,
        keyId: typeof msg.keyId === "string" ? msg.keyId : undefined,
        keyPass: typeof msg.keyPass === "string" ? msg.keyPass : undefined,
        insecureOk: msg.insecureOk === true,
      });
      if (!reply.ok) return reply;
      const now = await api.tabs.get(tab.id);
      if (hostOf(now.url ?? "") !== startedOn) {
        return { ok: false, error: "The tab changed while waiting, so nothing was filled." };
      }
      await api.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      const result = await api.tabs.sendMessage(tab.id, {
        type: "yecrypt-fill-item",
        kind: reply.kind,
        fields: reply.fields,
      });
      return { ok: true, filled: result ?? {} };
    })().then(sendResponse);
    return true;
  }
  // Save a login typed on this site (the popup's form, or what was captured from the page).
  if (msg?.type === "save") {
    (async () => {
      const tab = await activeTab();
      if (!tab?.url || !hostOf(tab.url)) return { ok: false, error: "This page can't be saved." };
      const str = (v) => (typeof v === "string" ? v : undefined);
      const reply = await ask({
        op: "save",
        url: tab.url,
        service: str(msg.service),
        username: str(msg.username),
        password: str(msg.password),
        masterPass: str(msg.masterPass),
        keyId: str(msg.keyId),
        keyPass: str(msg.keyPass),
        overwrite: msg.overwrite === true,
        insecureOk: msg.insecureOk === true,
      });
      if (reply.ok) {
        const key = `cap:${tab.id}`;
        await markAsked((await api.storage.session?.get(key))?.[key]?.fp);
        await api.storage.session?.remove(key).catch(() => {});
      }
      if (reply.ok && tab.id) await api.action.setBadgeText({ tabId: tab.id, text: "" }).catch(() => {});
      return reply;
    })().then(sendResponse);
    return true;
  }
  if (msg?.type === "capture-get") {
    (async () => {
      const tab = await activeTab();
      const key = `cap:${tab?.id}`;
      const cap = (await api.storage.session?.get(key))?.[key];
      const fresh = cap && Date.now() - cap.at < 10 * 60 * 1000 && cap.host === hostOf(tab.url ?? "");
      return fresh ? { host: cap.host, username: cap.username, password: cap.password } : {};
    })().then(sendResponse);
    return true;
  }
  if (msg?.type === "capture-clear") {
    (async () => {
      const tab = await activeTab();
      if (tab?.id) {
        await api.storage.session?.remove(`cap:${tab.id}`).catch(() => {});
        await api.action.setBadgeText({ tabId: tab.id, text: "" }).catch(() => {});
      }
      return { ok: true };
    })().then(sendResponse);
    return true;
  }
  if (msg?.type === "version") {
    sendResponse({ version: 18 });
    return false;
  }
  if (msg?.type === "ping") {
    ask({ op: "ping" }).then(sendResponse);
    return true;
  }
  // Ends the session now: the host drops the vault key and every remembered passphrase.
  if (msg?.type === "lock") {
    ask({ op: "lock" }).then(sendResponse);
    return true;
  }
  if (msg?.type === "session-get") {
    sessionMinutes().then((minutes) => sendResponse({ minutes }));
    return true;
  }
  if (msg?.type === "session-set") {
    const m = Number.isInteger(msg.minutes) && msg.minutes >= 0 && msg.minutes <= 1440 ? msg.minutes : 15;
    api.storage.local.set({ sessionMinutes: m }).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === "alias-generate") {
    (async () => {
      const cfg = await api.storage.local.get([
        "aliasProvider",
        "aliasApiKey",
        "aliasDomain",
        "aliasBaseUrl",
      ]);
      const provider = cfg.aliasProvider || "";
      const apiKey = (cfg.aliasApiKey || "").trim();
      if (!provider) return { ok: false, error: "Choose an email alias provider in Settings first." };
      if (!apiKey) return { ok: false, error: "Enter your API key/token for the alias provider in Settings." };

      const tab = await activeTab().catch(() => null);
      const host = tab?.url ? hostOf(tab.url) : null;
      const note = host ? `YeCrypt: ${host}` : "YeCrypt alias";

      try {
        if (provider === "simplelogin") {
          const base = (cfg.aliasBaseUrl || "https://app.simplelogin.io").replace(/\/+$/, "");
          const qs = host ? `?hostname=${encodeURIComponent(host)}` : "";
          const res = await fetch(`${base}/api/alias/random/new${qs}`, {
            method: "POST",
            headers: {
              Authentication: apiKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ note }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data?.alias) {
            return { ok: false, error: data?.error || `SimpleLogin error (${res.status})` };
          }
          return { ok: true, alias: data.alias };
        }

        if (provider === "addy") {
          const base = (cfg.aliasBaseUrl || "https://app.addy.io").replace(/\/+$/, "");
          const domain = (cfg.aliasDomain || "anonaddy.me").trim();
          const res = await fetch(`${base}/api/v1/aliases`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
              Accept: "application/json",
              "X-Requested-With": "XMLHttpRequest",
            },
            body: JSON.stringify({ domain, description: note }),
          });
          const data = await res.json().catch(() => ({}));
          const email = data?.data?.email;
          if (!res.ok || !email) {
            return { ok: false, error: data?.message || `Addy.io error (${res.status})` };
          }
          return { ok: true, alias: email };
        }

        if (provider === "duckduckgo") {
          const res = await fetch("https://quack.duckduckgo.com/api/email/addresses", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
            },
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data?.address) {
            return { ok: false, error: data?.error || `DuckDuckGo error (${res.status})` };
          }
          return { ok: true, alias: `${data.address}@duck.com` };
        }

        return { ok: false, error: "Unsupported alias provider." };
      } catch (e) {
        return { ok: false, error: `Network error: ${e?.message ?? String(e)}` };
      }
    })().then(sendResponse);
    return true;
  }
  return false;
});

api.commands.onCommand.addListener((command) => {
  // Choose in the extension, not in a big window in the app. Where the browser cannot open the popup
  // from a shortcut, fall back to asking the app.
  if (command === "fill-login") {
    if (api.action?.openPopup) api.action.openPopup().catch(() => void fillActiveTab());
    else void fillActiveTab();
  }
});

// ───── page scripts (opt-in) ─────
// The person turns these on in the popup, which asks the browser for access to sites. Until then the
// extension has no site access at all.
const SCRIPTS = [
  { setting: "auto", id: "yecrypt-auto", file: "auto.js" },
  { setting: "inline", id: "yecrypt-inline", file: "inline.js" },
  // Passkeys: runs in the page itself, early, so it can answer navigator.credentials.
  { setting: "inline", id: "yecrypt-passkey", file: "passkey-page.js", world: "MAIN", runAt: "document_start" },
];
const AUTO_MATCHES = ["https://*/*", "http://*/*"];

async function applyAutoSetting() {
  const settings = await api.storage.local.get(SCRIPTS.map((s) => s.setting));
  const granted = await api.permissions.contains({ origins: AUTO_MATCHES });
  for (const sc of SCRIPTS) {
    const on = !!settings[sc.setting] && granted;
    const registered = (await api.scripting.getRegisteredContentScripts({ ids: [sc.id] })).length > 0;
    if (on && !registered) {
      await api.scripting.registerContentScripts([
        {
          id: sc.id,
          js: [sc.file],
          matches: AUTO_MATCHES,
          runAt: sc.runAt ?? "document_idle",
          allFrames: false,
          persistAcrossSessions: true,
          ...(sc.world ? { world: sc.world } : {}),
        },
      ]);
    } else if (!on && registered) {
      await api.scripting.unregisterContentScripts({ ids: [sc.id] });
    }
  }
}

api.runtime.onInstalled.addListener(() => void applyAutoSetting());
api.runtime.onStartup.addListener(() => void applyAutoSetting());

// What was typed when a form was submitted, remembered (in memory only) so the popup can offer to save
// it. Nothing is sent to the app until the person presses Save in the popup.
api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== "inline-capture" || sender.id !== api.runtime.id || !sender.tab?.id) return false;
  (async () => {
    const { inline } = await api.storage.local.get("inline");
    const host = hostOf(sender.tab.url ?? "");
    const ok = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max;
    if (!inline || !host || !ok(msg.password, 4096)) return { ok: false };
    const username = ok(msg.username, 320) ? msg.username : "";
    const fp = await fingerprint(host, username, msg.password);
    // The same login on the same site was already offered: do not ask again.
    if (await wasAsked(fp)) return { ok: true, skipped: true };
    await api.storage.session?.set({
      [`cap:${sender.tab.id}`]: { fp, host, url: sender.tab.url, username: ok(msg.username, 320) ? msg.username : "", password: msg.password, at: Date.now() },
    });
    await api.action.setBadgeText({ tabId: sender.tab.id, text: "+" }).catch(() => {});
    await api.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: "#22c55e" }).catch(() => {});
    return { ok: true };
  })().then(sendResponse);
  return true;
});

// The in-page button. Messages come from our own content script; the tab address is the browser's.
api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== api.runtime.id || !sender.tab?.id || !String(msg?.type).startsWith("inline-") || msg.type === "inline-capture") return false;
  (async () => {
    const { inline } = await api.storage.local.get("inline");
    if (!inline) return { ok: false, error: "The in-page button is off." };
    const tab = await api.tabs.get(sender.tab.id);
    if (msg.type === "inline-list") return listTab(tab, { otpOnly: msg.otpOnly === true });
    if (msg.type === "inline-fill") {
      // Only these choices; no passphrases ever come from a page.
      return fillTab(tab, {
        entryId: msg.entryId,
        otpId: msg.otpId,
        otpOnly: msg.otpOnly === true,
        weakOk: msg.weakOk === true,
        insecureOk: msg.insecureOk === true,
      });
    }
    // The "save this login?" prompt in the page. The captured login stays in this background; the page
    // only learns the site and the username, and can only answer yes, replace, or no.
    if (msg.type === "inline-capture-get") {
      const cap = await getCap(tab.id, 2 * 60 * 1000);
      // Offered once per capture: on the page it was typed on, or the first page after it. Not again on
      // the pages that follow (a 2FA step, a redirect), or it would nag.
      if (!cap || cap.offered) return { ok: true, pending: false };
      await api.storage.session?.set({ [`cap:${tab.id}`]: { ...cap, offered: true } });
      await markAsked(cap.fp);
      return { ok: true, pending: true, host: cap.host, username: cap.username };
    }
    // Passkeys. The site and the page address are the browser's; only the site's own request comes
    // from the page, and the host checks that it belongs to this address.
    if (msg.type === "inline-passkey-list" || msg.type === "inline-passkey-get" || msg.type === "inline-passkey-create") {
      const str = (v, max) => (typeof v === "string" && v.length <= max ? v : undefined);
      const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.length <= 1400).slice(0, 64) : []);
      const base = { url: tab.url, rpId: str(msg.rpId, 253), challenge: str(msg.challenge, 1400) };
      if (msg.type === "inline-passkey-list") return ask({ ...base, op: "passkey_list", allow: list(msg.allow) });
      if (msg.type === "inline-passkey-get") return ask({ ...base, op: "passkey_get", entryId: str(msg.entryId, 64) });
      return ask({
        ...base,
        op: "passkey_create",
        rpName: str(msg.rpName, 120),
        service: str(msg.rpName, 120),
        userHandle: str(msg.userHandle, 200),
        username: str(msg.userName, 320),
        exclude: list(msg.exclude),
      });
    }
    if (msg.type === "inline-dismiss") {
      await clearCap(tab.id);
      return { ok: true };
    }
    if (msg.type === "inline-save") {
      const cap = await getCap(tab.id, 2 * 60 * 1000);
      if (!cap) return { ok: false, error: "There is nothing to save." };
      const reply = await ask({
        op: "save",
        url: cap.url,
        service: nameFromHost(cap.host),
        username: cap.username,
        password: cap.password,
        overwrite: msg.overwrite === true,
        insecureOk: msg.insecureOk === true,
      });
      if (reply.ok) await clearCap(tab.id);
      return reply.ok
        ? { ok: true, unchanged: reply.unchanged === true, updated: reply.updated === true }
        : { ok: false, need: reply.need, error: reply.error };
    }
    if (msg.type === "inline-open-popup") {
      await api.action?.openPopup?.().catch(() => undefined);
      return { ok: true };
    }
    return { ok: false };
  })().then(sendResponse);
  return true;
});

// Messages from the page-side script. They come from our own content script, and the address of the
// tab is the browser's, not the page's.
api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== "auto-fill" || sender.id !== api.runtime.id || !sender.tab?.id) return false;
  const tab = sender.tab;
  (async () => {
    const { auto } = await api.storage.local.get("auto");
    if (!auto) return { ok: false };
    const res = await fillTab(tab, { auto: true });
    const text = res.ok ? "" : "!";
    await api.action.setBadgeText({ tabId: tab.id, text });
    if (!res.ok) await api.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#f59e0b" });
    // Keep the reason for the popup to show.
    await api.storage.session?.set?.({ [`why:${tab.id}`]: res.ok ? "" : res.error ?? "" });
    return res;
  })().then(sendResponse);
  return true;
});

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== api.runtime.id || sender.tab) return false;
  if (msg?.type === "auto-state") {
    (async () => {
      await applyAutoSetting();
      const { auto, inline } = await api.storage.local.get(["auto", "inline"]);
      const granted = await api.permissions.contains({ origins: AUTO_MATCHES });
      const tab = await activeTab();
      const why = tab?.id ? (await api.storage.session?.get?.(`why:${tab.id}`))?.[`why:${tab.id}`] ?? "" : "";
      return { auto: !!auto && granted, inline: !!inline && granted, why };
    })().then(sendResponse);
    return true;
  }
  if (msg?.type === "auto-set") {
    (async () => {
      await api.storage.local.set({ [msg.which === "inline" ? "inline" : "auto"]: !!msg.on });
      await applyAutoSetting();
      return { ok: true };
    })().then(sendResponse);
    return true;
  }
  return false;
});

api.tabs.onRemoved.addListener((tabId) => void api.storage.session?.remove(`cap:${tabId}`).catch(() => {}));
