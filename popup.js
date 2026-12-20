const api = globalThis.browser ?? globalThis.chrome;
const hostEl = document.getElementById("host");
const listEl = document.getElementById("list");
const status = document.getElementById("status");
const panelsEl = document.getElementById("panels");
const mfaListEl = document.getElementById("mfaList");
const itemsListEl = document.getElementById("itemsList");

// ───── side tabs ─────
const TABS = ["logins", "save", "mfa", "items", "generate", "settings"];
function showTab(name) {
  for (const t of TABS) {
    const on = t === name;
    const btn = document.getElementById(`tab-${t}`);
    btn.setAttribute("aria-selected", String(on));
    btn.tabIndex = on ? 0 : -1;
    document.getElementById(`pane-${t}`).hidden = !on;
  }
  if (name === "generate" && !genPw.textContent) regenerate();
  if (name === "items" && itemsListEl.childElementCount === 0) void loadItems();
}
function setBadge(id, n) {
  const el = document.getElementById(id);
  el.textContent = String(n);
  el.hidden = !(n > 0);
}
for (const t of TABS) {
  document.getElementById(`tab-${t}`).addEventListener("click", () => showTab(t));
}
document.querySelector("nav").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const cur = TABS.findIndex((t) => document.getElementById(`tab-${t}`).getAttribute("aria-selected") === "true");
  const next = TABS[(cur + (e.key === "ArrowDown" ? 1 : TABS.length - 1)) % TABS.length];
  showTab(next);
  document.getElementById(`tab-${next}`).focus();
  e.preventDefault();
});

function emptyNote(text) {
  const d = document.createElement("div");
  d.className = "empty";
  d.textContent = text;
  return d;
}

// A page that looks like a site you have a login for, but is not it: likely a fake.
function warnLookalike(sites) {
  if (!Array.isArray(sites) || sites.length === 0) return;
  const w = document.createElement("div");
  w.className = "warn";
  w.style.cssText = "margin:0 0 8px;padding:10px;border-radius:10px;background:#3b0d12;border:1px solid #7f1d1d;color:#fecaca;line-height:1.4";
  w.textContent = `Careful: this site looks like ${sites.join(", ")}, which you have saved, but it is not the same address. It may be a fake login page. YeCrypt did not offer to fill it.`;
  listEl.prepend(w);
}

function say(text, cls = "") {
  status.className = cls;
  status.textContent = text;
  // When the app does not know this extension yet, the message carries its ID: offer to copy it.
  const id = /[a-p]{32}/.exec(text)?.[0];
  if (id) {
    const b = document.createElement("button");
    b.className = "ghost";
    b.style.marginTop = "8px";
    b.textContent = "Copy extension ID";
    b.addEventListener("click", () => {
      navigator.clipboard.writeText(id).then(() => (b.textContent = "Copied"), () => {});
    });
    status.append(document.createElement("br"), b);
  }
}

const promptBox = document.getElementById("prompt");
const promptText = document.getElementById("promptText");
const promptInput = document.getElementById("promptInput");

// Asks the person for something without leaving the browser. Resolves to the typed text (or true for
// a plain confirmation), or null if they cancel.
function askUser(text, { secret = true, options = null } = {}) {
  return new Promise((resolve) => {
    // The question takes the place of the tab content until it is answered.
    panelsEl.hidden = true;
    promptBox.hidden = false;
    promptText.textContent = text;
    const sel = document.getElementById("promptSelect");
    sel.hidden = !options;
    if (options) {
      sel.replaceChildren(
        ...options.map((o) => {
          const e = document.createElement("option");
          e.value = o.id;
          e.textContent = o.label;
          return e;
        }),
      );
    }
    promptInput.hidden = !secret || !!options;
    promptInput.value = "";
    if (secret && !options) promptInput.focus();
    const done = (value) => {
      promptBox.hidden = true;
      sel.hidden = true;
      panelsEl.hidden = false;
      promptInput.value = "";
      resolve(value);
    };
    document.getElementById("promptOk").onclick = () => done(options ? sel.value : secret ? promptInput.value || null : true);
    document.getElementById("promptCancel").onclick = () => done(null);
    promptInput.onkeydown = (e) => {
      if (e.key === "Enter") document.getElementById("promptOk").click();
    };
  });
}

// Everything from the app is shown with textContent, never as HTML.
const COLORS = ["#67e8f9", "#a5b4fc", "#86efac", "#fcd34d", "#f9a8d4", "#fdba74", "#c4b5fd"];
function avatar(name) {
  const clean = (name || "?").replace(/^(https?:\/\/)?(www\.|sso\.)?/i, "");
  const d = document.createElement("div");
  d.className = "avatar";
  d.textContent = (clean[0] || "?").toUpperCase();
  let h = 0;
  for (const ch of clean) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  d.style.background = COLORS[h % COLORS.length];
  return d;
}

function loginButton(l, onPick) {
  const b = document.createElement("button");
  b.className = "login";
  const meta = document.createElement("div");
  meta.className = "meta";
  const name = document.createElement("b");
  name.textContent = l.service || "(no name)";
  const sub = document.createElement("span");
  sub.textContent = l.username || "no username";
  meta.append(name, sub);
  const chev = document.createElement("div");
  chev.className = "chev";
  chev.textContent = "›";
  b.append(avatar(l.service), meta, chev);
  b.dataset.q = `${l.service} ${l.username}`.toLowerCase();
  b.addEventListener("click", onPick ?? (() => fill(l.id)));
  return b;
}

function otpButton(o) {
  return loginButton({ id: o.id, service: o.issuer, username: o.account }, () => fill(undefined, o.id));
}

// The app asks for what it needs, one thing at a time, and the popup supplies it and retries.
async function fill(entryId, otpOnlyId) {
  for (const b of document.querySelectorAll(".login")) b.disabled = true;
  const choice = otpOnlyId
    ? { type: "fill", otpOnly: true, otpId: otpOnlyId }
    : { type: "fill", entryId };
  say("Filling…");
  try {
    for (let step = 0; step < 6; step++) {
      const res = await api.runtime.sendMessage(choice);
      if (res?.ok) {
        const f = res.filled ?? {};
        const parts = [f.username && "username", f.password && "password", f.totp && "2FA code"].filter(Boolean);
        say(parts.length ? `Filled ${parts.join(", ")}.` : "No login fields found on this page.", parts.length ? "ok" : "err");
        break;
      }
      let answer = null;
      if (res?.need === "master") answer = await askUser(res.error || "Enter your Master Lock passphrase.");
      else if (res?.need === "key") answer = await askUser(`Passphrase of key “${res.keyLabel ?? ""}”.`);
      else if (res?.need === "weak") answer = await askUser(`${res.error} Fill anyway?`, { secret: false });
      else if (res?.need === "insecure") answer = await askUser(`${res.error} Fill anyway?`, { secret: false });
      else {
        say(res?.error ?? "Something went wrong.", "err");
        break;
      }
      if (answer === null) {
        say("Cancelled.");
        break;
      }
      if (res.need === "master") choice.masterPass = answer;
      if (res.need === "key") Object.assign(choice, { keyId: res.keyId, keyPass: answer });
      if (res.need === "weak") choice.weakOk = true;
      if (res.need === "insecure") choice.insecureOk = true;
      say("Filling…");
    }
  } catch {
    say("Could not reach the extension background.", "err");
  }
  delete choice.masterPass;
  delete choice.keyPass;
  for (const b of document.querySelectorAll(".login")) b.disabled = false;
}

async function load(extra = {}) {
  let res;
  try {
    res = await api.runtime.sendMessage({ type: "list", ...extra });
  } catch {
    return say("Could not reach the extension background.", "err");
  }
  if (res?.need === "master") {
    const pass = await askUser(res.error || "Enter your Master Lock passphrase to unlock YeCrypt.");
    if (pass === null) return say("Locked. Enter your passphrase to see the logins.");
    return load({ ...extra, masterPass: pass });
  }
  if (res?.need === "key") {
    const pass = await askUser(`${res.error} Passphrase of key “${res.keyLabel ?? ""}”.`);
    if (pass === null) return say("Cancelled.");
    return load({ keyId: res.keyId, keyPass: pass });
  }
  if (!res?.ok) return say(res?.error ?? "Something went wrong.", "err");

  hostEl.textContent = res.host ?? "";
  const logins = res.logins ?? [];
  // The 2FA codes for this site live in their own tab.
  const otpAll = res.otp ?? [];
  setBadge("badgeLogins", logins.length);
  setBadge("badgeMfa", otpAll.length);
  if (otpAll.length > 0) {
    const g = document.createElement("div");
    g.className = "group";
    g.textContent = "Fill only the 2FA code";
    mfaListEl.append(g, ...otpAll.map(otpButton));
  } else {
    mfaListEl.append(emptyNote(`No 2FA codes saved for ${res.host ?? "this site"}.`));
  }
  if (logins.length === 0) {
    // A 2FA page has no login to pick: open the codes.
    listEl.append(emptyNote(`No saved login matches ${res.host}.`));
    if (otpAll.length > 0) {
      say("");
      showTab("mfa");
      return;
    }
    warnLookalike(res.lookalike);
    return say("");
  }
  say("");
  // Logins saved for this address first; the ones that only matched by name are tucked away.
  const strong = logins.filter((l) => l.kind !== "name");
  const weak = logins.filter((l) => l.kind === "name");
  if (strong.length > 0) {
    const g = document.createElement("div");
    g.className = "group";
    g.textContent = `Saved for this site · ${strong.length}`;
    listEl.append(g, ...strong.map((l) => loginButton(l)));
  }
  if (weak.length > 0) {
    const d = document.createElement("details");
    d.open = strong.length === 0;
    const sm = document.createElement("summary");
    sm.textContent = `${weak.length} matched by name only`;
    d.append(sm, ...weak.map((l) => loginButton(l)));
    listEl.append(d);
  }
  if (logins.length > 5) {
    const search = document.getElementById("search");
    search.hidden = false;
    search.addEventListener("input", () => {
      const t = search.value.trim().toLowerCase();
      for (const b of listEl.querySelectorAll(".login")) b.hidden = t !== "" && !b.dataset.q.includes(t);
      for (const d of listEl.querySelectorAll("details")) if (t) d.open = true;
    });
  }
}

// A popup newer than the background worker would silently lose what the person types. The browser
// only reloads the worker when the extension is reloaded, so say so instead of looping.
async function start() {
  if ((await api.runtime.getPlatformInfo().catch(() => ({ os: "win" }))).os !== "win") {
    return say("YeCrypt supports Windows only for now. Linux and macOS are not supported.", "err");
  }
  let v = null;
  try {
    v = await api.runtime.sendMessage({ type: "version" });
  } catch {}
  if (!v || v.version < 18) {
    return say("The extension is out of date. Open chrome://extensions (or about:debugging) and reload YeCrypt, then try again.", "err");
  }
  void load().then(() => offerCapture());
}

void start();

// ───── switches for the page scripts ─────
// Both need access to the sites you visit, which the browser asks for from the click.
const SITES = ["https://*/*", "http://*/*"];
const autoBox = document.getElementById("auto");
const inlineBox = document.getElementById("inline");
const autoNote = document.getElementById("autoNote");

async function showAutoState() {
  const st = await api.runtime.sendMessage({ type: "auto-state" });
  autoBox.checked = !!st?.auto;
  inlineBox.checked = !!st?.inline;
  autoNote.textContent = st?.auto
    ? st.why || "Pages with one matching login are filled as they load."
    : "Both need access to the sites you visit. Off by default.";
}

function wire(box, which) {
  box.addEventListener("change", async () => {
    if (box.checked) {
      // Must run straight from the click: the browser only asks while the person is acting.
      const ok = await api.permissions.request({ origins: SITES });
      if (!ok) {
        box.checked = false;
        return;
      }
    }
    await api.runtime.sendMessage({ type: "auto-set", which, on: box.checked });
    // Access to sites is only given up when neither switch needs it.
    if (!autoBox.checked && !inlineBox.checked) {
      await api.permissions.remove({ origins: SITES }).catch(() => undefined);
    }
    await showAutoState();
  });
}
wire(autoBox, "auto");
wire(inlineBox, "inline");

void showAutoState();

// ───── session ─────
// The extension has its own session, apart from the YeCrypt window: it ends after this idle time,
// when the browser closes, or with "Lock now".
const sessionEl = document.getElementById("session");
void api.runtime.sendMessage({ type: "session-get" }).then((r) => {
  if (r && sessionEl) sessionEl.value = String(r.minutes);
});
sessionEl?.addEventListener("change", () => {
  void api.runtime.sendMessage({ type: "session-set", minutes: Number(sessionEl.value) });
});
document.getElementById("lockNow")?.addEventListener("click", async () => {
  await api.runtime.sendMessage({ type: "lock" });
  listEl.replaceChildren();
  mfaListEl.replaceChildren();
  setBadge("badgeLogins", 0);
  setBadge("badgeMfa", 0);
  showTab("logins");
  say("Locked. Close and reopen this popup to unlock again.", "ok");
});

// ───── save a login ─────
const saveTitle = document.getElementById("saveTitle");
const saveBtn = document.getElementById("saveBtn");
const savePass = document.getElementById("savePass");
document.getElementById("saveShow").addEventListener("click", (e) => {
  savePass.type = savePass.type === "password" ? "text" : "password";
  e.target.textContent = savePass.type === "password" ? "Show" : "Hide";
});

// A name for the login from the site: `www.github.com` becomes `Github`.
function nameFromHost(host) {
  const labels = (host ?? "").replace(/^www\./, "").split(":")[0].split(".");
  const word = labels.length > 1 ? labels[labels.length - 2] : labels[0];
  return word ? word[0].toUpperCase() + word.slice(1) : "";
}

// What was typed on the page when its form was submitted comes up here, already filled in (name,
// username, password), at the top of the popup: the person only has to confirm it.
async function offerCapture() {
  const cap = await api.runtime.sendMessage({ type: "capture-get" }).catch(() => ({}));
  if (!cap?.password) return;
  document.getElementById("saveService").value = nameFromHost(cap.host);
  document.getElementById("saveUser").value = cap.username ?? "";
  savePass.value = cap.password;
  saveTitle.textContent = "Save this login?";
  saveBtn.textContent = "Confirm and save";
  showTab("save");
  const discard = document.getElementById("saveDiscard");
  discard.hidden = false;
  discard.onclick = async () => {
    await api.runtime.sendMessage({ type: "capture-clear" });
    savePass.value = "";
    saveTitle.textContent = "Save a login for this site";
    saveBtn.textContent = "Save";
    setBadge("badgeSave", 0);
    discard.hidden = true;
    showTab("logins");
    say("");
  };
  setBadge("badgeSave", 1);
}

saveBtn.addEventListener("click", async () => {
  const msg = {
    type: "save",
    service: document.getElementById("saveService").value.trim(),
    username: document.getElementById("saveUser").value.trim(),
    password: savePass.value,
  };
  if (!msg.password) return say("Enter a password.", "err");
  saveBtn.disabled = true;
  say("Saving…");
  try {
    for (let step = 0; step < 7; step++) {
      const res = await api.runtime.sendMessage(msg);
      if (res?.ok) {
        say(res.unchanged ? "Already saved with this password." : res.updated ? "Password updated." : "Login saved.", "ok");
        savePass.value = "";
        void api.runtime.sendMessage({ type: "capture-clear" });
        document.getElementById("saveDiscard").hidden = true;
        saveTitle.textContent = "Save a login for this site";
        saveBtn.textContent = "Save";
        setBadge("badgeSave", 0);
        break;
      }
      let answer = null;
      if (res?.need === "master") answer = await askUser(res.error || "Enter your Master Lock passphrase.");
      else if (res?.need === "key") answer = await askUser(`Passphrase of key “${res.keyLabel ?? ""}”.`);
      else if (res?.need === "pickKey") answer = await askUser(res.error, { options: res.keys });
      else if (res?.need === "overwrite" || res?.need === "insecure") answer = await askUser(res.error, { secret: false });
      else {
        say(res?.error ?? "Something went wrong.", "err");
        break;
      }
      if (answer === null) {
        say("Cancelled.");
        break;
      }
      if (res.need === "master") msg.masterPass = answer;
      if (res.need === "key") Object.assign(msg, { keyId: res.keyId, keyPass: answer });
      if (res.need === "pickKey") msg.keyId = answer;
      if (res.need === "overwrite") msg.overwrite = true;
      if (res.need === "insecure") msg.insecureOk = true;
      say("Saving…");
    }
  } catch {
    say("Could not reach the extension background.", "err");
  }
  delete msg.masterPass;
  delete msg.keyPass;
  saveBtn.disabled = false;
});

// ───── password generator ─────
// Made here with the browser's own random source; nothing is sent to the app. Same character sets as
// the sign-up button on pages (inline.js), minus look-alike characters.
const GEN_SETS = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "!@#$%&*-_+=?"];
const genPw = document.getElementById("genPw");
const genLen = document.getElementById("genLen");
const genBits = document.getElementById("genBits");
const genChecks = [...document.querySelectorAll("[data-set]")];

// A uniform pick from 0..n-1 (rejection sampling, so no modulo bias).
function randBelow(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}

function regenerate() {
  const sets = genChecks.filter((c) => c.checked).map((c) => GEN_SETS[Number(c.dataset.set)]);
  const len = Math.max(sets.length, Number(genLen.value));
  const all = sets.join("");
  // One of each chosen kind first, so a site's "needs a digit and a symbol" rule always passes.
  const out = sets.map((s) => s[randBelow(s.length)]);
  while (out.length < len) out.push(all[randBelow(all.length)]);
  for (let i = out.length - 1; i > 0; i--) {
    const j = randBelow(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  genPw.textContent = out.join("");
  genBits.textContent = `About ${Math.round(len * Math.log2(all.length))} bits of strength`;
}

genLen.addEventListener("input", () => {
  document.getElementById("genLenOut").textContent = genLen.value;
  regenerate();
});
for (const c of genChecks) {
  c.addEventListener("change", () => {
    // At least one kind of character must stay on.
    if (!genChecks.some((x) => x.checked)) c.checked = true;
    regenerate();
  });
}
document.getElementById("genRefresh").addEventListener("click", regenerate);
document.getElementById("genCopy").addEventListener("click", (e) => {
  const b = e.currentTarget;
  navigator.clipboard.writeText(genPw.textContent).then(
    () => {
      b.textContent = "Copied";
      setTimeout(() => (b.textContent = "Copy"), 1500);
    },
    () => say("Could not copy to the clipboard.", "err"),
  );
});
document.getElementById("genUse").addEventListener("click", () => {
  savePass.value = genPw.textContent;
  showTab("save");
  say("Password added to the Save form.", "ok");
});

// ───── cards & identities ─────
async function loadItems(extra = {}) {
  itemsListEl.replaceChildren();
  const res = await api.runtime.sendMessage({ type: "list-items", ...extra });
  if (!res?.ok) {
    if (res?.need === "master") {
      const answer = await askUser(res.error || "Enter your Master Lock passphrase.");
      if (answer !== null) return loadItems({ ...extra, masterPass: answer });
    } else if (res?.need === "keyPass") {
      const answer = await askUser(`Passphrase of key “${res.keyLabel ?? ""}”.`);
      if (answer !== null) return loadItems({ ...extra, keyId: res.keyId, keyPass: answer });
    } else {
      itemsListEl.append(emptyNote(res?.error ?? "Could not load cards & identities."));
    }
    return;
  }
  const items = res.items ?? [];
  setBadge("badgeItems", items.length);
  if (items.length === 0) {
    itemsListEl.append(emptyNote("No cards or identities saved in YeCrypt yet."));
    return;
  }
  for (const it of items) {
    const b = document.createElement("button");
    b.className = "item";
    const av = avatar(it.title || it.kind);
    const meta = document.createElement("div");
    meta.className = "meta";
    const t = document.createElement("div");
    t.className = "title";
    t.textContent = it.title || (it.kind === "card" ? "Card" : "Identity");
    const sub = document.createElement("div");
    sub.className = "sub";
    sub.textContent = it.subtitle || it.kind;
    meta.append(t, sub);
    b.append(av, meta);
    b.addEventListener("click", () => void fillItem(it.id));
    itemsListEl.append(b);
  }
}

async function fillItem(entryId, extra = {}) {
  say("Filling form…");
  try {
    const res = await api.runtime.sendMessage({ type: "fill-item", entryId, ...extra });
    if (res?.ok) {
      const n = res.filled?.count ?? 0;
      say(n > 0 ? `Filled ${n} field(s).` : "No matching payment or address fields found on this page.", n > 0 ? "ok" : "");
      if (n > 0) setTimeout(() => window.close(), 500);
      return;
    }
    if (res?.need === "master") {
      const answer = await askUser(res.error || "Enter your Master Lock passphrase.");
      if (answer !== null) return fillItem(entryId, { ...extra, masterPass: answer });
    } else if (res?.need === "insecure") {
      const ok = await askUser(res.error, { secret: false });
      if (ok) return fillItem(entryId, { ...extra, insecureOk: true });
    } else {
      say(res?.error ?? "Could not fill item.", "err");
    }
  } catch {
    say("Could not reach the extension background.", "err");
  }
}

// ───── email alias generator ─────
const aliasProviderEl = document.getElementById("aliasProvider");
const aliasKeyEl = document.getElementById("aliasKey");
const aliasDomainEl = document.getElementById("aliasDomain");
const aliasBaseUrlEl = document.getElementById("aliasBaseUrl");
const aliasValueEl = document.getElementById("aliasValue");
const aliasCopyBtn = document.getElementById("aliasCopy");
const aliasUseBtn = document.getElementById("aliasUse");
let lastGeneratedAlias = "";

function syncAliasFieldVisibility() {
  const p = aliasProviderEl.value;
  aliasDomainEl.hidden = p !== "addy";
  aliasBaseUrlEl.hidden = p !== "simplelogin" && p !== "addy";
}

function originForAliasProvider(provider, baseUrl) {
  if (provider === "duckduckgo") return "https://quack.duckduckgo.com/*";
  const def = provider === "addy" ? "https://app.addy.io" : "https://app.simplelogin.io";
  const raw = (baseUrl || def).trim().replace(/\/+$/, "");
  try {
    const u = new URL(raw);
    return `${u.origin}/*`;
  } catch {
    return `${def}/*`;
  }
}

aliasProviderEl.addEventListener("change", syncAliasFieldVisibility);

api.storage.local
  .get(["aliasProvider", "aliasApiKey", "aliasDomain", "aliasBaseUrl"])
  .then((cfg) => {
    aliasProviderEl.value = cfg.aliasProvider || "";
    aliasKeyEl.value = cfg.aliasApiKey || "";
    aliasDomainEl.value = cfg.aliasDomain || "";
    aliasBaseUrlEl.value = cfg.aliasBaseUrl || "";
    syncAliasFieldVisibility();
  })
  .catch(() => {});

document.getElementById("aliasSaveCfg").addEventListener("click", async () => {
  const provider = aliasProviderEl.value;
  const apiKey = aliasKeyEl.value.trim();
  const domain = aliasDomainEl.value.trim();
  const baseUrl = aliasBaseUrlEl.value.trim();
  if (provider && api.permissions?.request) {
    const origin = originForAliasProvider(provider, baseUrl);
    await api.permissions.request({ origins: [origin] }).catch(() => false);
  }
  await api.storage.local.set({
    aliasProvider: provider,
    aliasApiKey: apiKey,
    aliasDomain: domain,
    aliasBaseUrl: baseUrl,
  });
  say(provider ? "Alias provider settings saved." : "Email alias generator disabled.", "ok");
});

async function generateAliasNow() {
  const cfg = await api.storage.local.get(["aliasProvider", "aliasBaseUrl"]);
  if (cfg.aliasProvider && api.permissions?.request) {
    const origin = originForAliasProvider(cfg.aliasProvider, cfg.aliasBaseUrl);
    await api.permissions.request({ origins: [origin] }).catch(() => false);
  }
  say("Generating email alias…");
  const res = await api.runtime.sendMessage({ type: "alias-generate" });
  if (!res?.ok || !res.alias) {
    say(res?.error ?? "Could not generate alias.", "err");
    return null;
  }
  lastGeneratedAlias = res.alias;
  aliasValueEl.textContent = res.alias;
  aliasCopyBtn.disabled = false;
  aliasUseBtn.disabled = false;
  say("Email alias generated.", "ok");
  return res.alias;
}

document.getElementById("aliasRefresh").addEventListener("click", () => {
  void generateAliasNow();
});

aliasCopyBtn.addEventListener("click", () => {
  if (!lastGeneratedAlias) return;
  navigator.clipboard.writeText(lastGeneratedAlias).then(
    () => {
      aliasCopyBtn.textContent = "Copied";
      setTimeout(() => (aliasCopyBtn.textContent = "Copy alias"), 1500);
    },
    () => say("Could not copy to the clipboard.", "err")
  );
});

aliasUseBtn.addEventListener("click", () => {
  if (!lastGeneratedAlias) return;
  document.getElementById("saveUser").value = lastGeneratedAlias;
  if (!savePass.value && genPw.textContent) savePass.value = genPw.textContent;
  showTab("save");
  say("Alias added to Save form.", "ok");
});

document.getElementById("saveAliasBtn").addEventListener("click", async () => {
  const alias = await generateAliasNow();
  if (alias) {
    document.getElementById("saveUser").value = alias;
  }
});
