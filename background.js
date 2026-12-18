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

async function ask(message) {
  try {
    const reply = await api.runtime.sendNativeMessage(HOST, message);
    return reply ?? { ok: false, error: "No answer from YeCrypt." };
  } catch (e) {
    return {
      ok: false,
      error: "The YeCrypt bridge is not installed. Open YeCrypt → Settings → Browser Extension and register it.",
    };
  }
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
  // Proof that the Master Lock passphrase was already typed in this browser session. It is a random
  // token kept in memory only (cleared when the browser closes), never the passphrase itself.
  const stored = await api.storage.session?.get("grant").catch(() => ({}));
  const grant = typeof stored?.grant === "string" ? stored.grant : undefined;
  const reply = await ask({
    op: "fill",
    grant,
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
  if (reply.grant) await api.storage.session?.set({ grant: reply.grant }).catch(() => {});
  if (reply.need === "master" && grant) await api.storage.session?.remove("grant").catch(() => {});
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
  if (msg?.type === "version") {
    sendResponse({ version: 6 });
    return false;
  }
  if (msg?.type === "ping") {
    ask({ op: "ping" }).then(sendResponse);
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
        { id: sc.id, js: [sc.file], matches: AUTO_MATCHES, runAt: "document_idle", allFrames: false, persistAcrossSessions: true },
      ]);
    } else if (!on && registered) {
      await api.scripting.unregisterContentScripts({ ids: [sc.id] });
    }
  }
}

api.runtime.onInstalled.addListener(() => void applyAutoSetting());
api.runtime.onStartup.addListener(() => void applyAutoSetting());

// The in-page button. Messages come from our own content script; the tab address is the browser's.
api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== api.runtime.id || !sender.tab?.id || !String(msg?.type).startsWith("inline-")) return false;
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
