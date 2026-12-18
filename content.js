// Injected on demand into the top frame of the active tab, only after the app approved a fill.
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  if (globalThis.__yecryptFillInstalled) return;
  globalThis.__yecryptFillInstalled = true;

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !el.disabled && !el.readOnly;
  };

  // Frameworks track their own value, so go through the native setter and fire the events they watch.
  const setValue = (el, value) => {
    const proto = Object.getPrototypeOf(el);
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    el.focus();
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const inputs = () => [...document.querySelectorAll("input")].filter(visible);

  const findPassword = () => inputs().find((i) => i.type === "password");

  const findUsername = (pwd) => {
    const all = inputs();
    const textual = (i) => ["text", "email", "tel", ""].includes(i.type) && !isOtp(i);
    if (pwd) {
      // The closest text field before the password field.
      const idx = all.indexOf(pwd);
      for (let k = idx - 1; k >= 0; k--) if (textual(all[k])) return all[k];
    }
    return all.find((i) => textual(i) && /user|login|email|mail|account|identif/i.test(`${i.name} ${i.id} ${i.autocomplete} ${i.placeholder}`)) ?? null;
  };

  const isOtp = (i) =>
    i.autocomplete === "one-time-code" ||
    /otp|2fa|totp|token|verification|security.?code|authenticator|mfa/i.test(`${i.name} ${i.id} ${i.placeholder} ${i.getAttribute("aria-label") ?? ""}`);

  const findOtp = () => inputs().find((i) => ["text", "number", "tel", ""].includes(i.type) && isOtp(i)) ?? null;

  api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type !== "yecrypt-fill" || sender.id !== api.runtime.id) return false;
    const done = { username: false, password: false, totp: false };

    const pwd = findPassword();
    const user = findUsername(pwd);
    if (user && msg.username) {
      setValue(user, msg.username);
      done.username = true;
    }
    if (pwd && msg.password) {
      setValue(pwd, msg.password);
      done.password = true;
    }
    if (msg.totp) {
      // A code-only page may not label its field: then use the one the person is in.
      const active = document.activeElement;
      const focused =
        !msg.username && !msg.password && active instanceof HTMLInputElement && visible(active) && ["text", "number", "tel", ""].includes(active.type)
          ? active
          : null;
      const otp = findOtp() ?? focused;
      if (otp) {
        setValue(otp, msg.totp);
        done.totp = true;
      }
    }
    sendResponse(done);
    return false;
  });
})();
