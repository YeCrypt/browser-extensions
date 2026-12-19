const api = globalThis.browser ?? globalThis.chrome;
const hostEl = document.getElementById("host");
const listEl = document.getElementById("list");
const otpEl = document.getElementById("otp");
const status = document.getElementById("status");

let otpSelect = null;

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
    const searchEl = document.getElementById("search");
    const searchWas = searchEl.hidden;
    searchEl.hidden = true;
    listEl.hidden = true;
    otpEl.hidden = true;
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
      listEl.hidden = false;
      otpEl.hidden = false;
      searchEl.hidden = searchWas;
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
    : { type: "fill", entryId, otpId: otpSelect?.value || undefined };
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
  if (logins.length === 0) {
    // A 2FA page has no login to pick: offer the codes.
    if ((res.otp ?? []).length > 0) {
      say("");
      const g = document.createElement("div");
      g.className = "group";
      g.textContent = "2FA codes for this site";
      listEl.append(g, ...res.otp.map(otpButton));
      return;
    }
    warnLookalike(res.lookalike);
    return say(`No saved login matches ${res.host}.`);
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

  const otp = res.otp ?? [];
  if (otp.length > 0) {
    const label = document.createElement("label");
    label.className = "small";
    label.textContent = "Also fill a 2FA code";
    otpSelect = document.createElement("select");
    const none = document.createElement("option");
    none.value = "";
    none.textContent = "No 2FA code";
    otpSelect.append(none);
    for (const o of otp) {
      const opt = document.createElement("option");
      opt.value = o.id;
      opt.textContent = `${o.issuer}${o.account ? ` (${o.account})` : ""}`;
      otpSelect.append(opt);
    }
    otpEl.append(label, otpSelect);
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
  otpEl.replaceChildren();
  say("Locked. Close and reopen this popup to unlock again.", "ok");
});

// ───── save a login ─────
const saveBox = document.getElementById("saveBox");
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
  saveBox.querySelector("summary").textContent = "Save this login?";
  saveBtn.textContent = "Confirm and save";
  promptBox.after(saveBox);
  saveBox.open = true;
  const discard = document.getElementById("saveDiscard");
  discard.hidden = false;
  discard.onclick = async () => {
    await api.runtime.sendMessage({ type: "capture-clear" });
    savePass.value = "";
    saveBox.open = false;
    discard.hidden = true;
    say("");
  };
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
