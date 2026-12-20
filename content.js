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
    if (sender.id !== api.runtime.id) return false;
    if (msg?.type === "yecrypt-fill") {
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
    }

    if (msg?.type === "yecrypt-fill-item" && msg.fields) {
      const controls = [...document.querySelectorAll("input, select")].filter(visible);
      const hintOf = (el) =>
        `${el.autocomplete ?? ""} ${el.name ?? ""} ${el.id ?? ""} ${el.placeholder ?? ""} ${el.getAttribute("aria-label") ?? ""}`.toLowerCase();
      const setSelectOrInput = (el, val) => {
        if (!val) return false;
        if (el.tagName === "SELECT") {
          const target = String(val).trim().toLowerCase();
          const opt = [...el.options].find(
            (o) => o.value.toLowerCase() === target || o.textContent.trim().toLowerCase() === target || o.value.replace(/^0+/, "") === target.replace(/^0+/, "")
          );
          if (!opt) return false;
          el.value = opt.value;
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        }
        setValue(el, String(val));
        return true;
      };
      const fillFirst = (patterns, val) => {
        if (!val) return false;
        for (const el of controls) {
          const h = hintOf(el);
          if (patterns.some((re) => re.test(h)) && setSelectOrInput(el, val)) return true;
        }
        return false;
      };

      let count = 0;
      const f = msg.fields;
      if (msg.kind === "card") {
        if (fillFirst([/cc-number|card.?num|cardnumber|pan\b/], f.cardNumber)) count++;
        if (fillFirst([/cc-name|card.?holder|name.?on.?card/], f.holderName)) count++;
        if (fillFirst([/cc-csc|cvv|cvc|security.?code/], f.cvv)) count++;
        if (f.expMonth && f.expYear) {
          const yy = f.expYear.length === 4 ? f.expYear.slice(2) : f.expYear;
          const mm = f.expMonth.padStart(2, "0");
          const expMonthFilled = fillFirst([/cc-exp-month|exp.?month|month/], mm);
          const expYearFilled = fillFirst([/cc-exp-year|exp.?year|year/], f.expYear) || fillFirst([/cc-exp-year|exp.?year|year/], yy);
          if (!expMonthFilled && !expYearFilled) {
            if (fillFirst([/cc-exp\b|expir|valid.?thru/], `${mm}/${yy}`)) count++;
          } else {
            if (expMonthFilled) count++;
            if (expYearFilled) count++;
          }
        }
        if (fillFirst([/postal|zip|billing.?zip/], f.billingZip)) count++;
      } else if (msg.kind === "identity") {
        const fullName = `${f.firstName ?? ""} ${f.lastName ?? ""}`.trim();
        if (fillFirst([/given-name|first.?name|fname/], f.firstName)) count++;
        if (fillFirst([/family-name|last.?name|lname|surname/], f.lastName)) count++;
        if (!f.firstName && !f.lastName ? false : fillFirst([/\bcc-name\b|\bfull.?name\b/], fullName)) count++;
        if (fillFirst([/\bemail\b|e-mail/], f.email)) count++;
        if (fillFirst([/\btel\b|phone|mobile|celular/], f.phone)) count++;
        if (fillFirst([/organization|company|org\b/], f.company)) count++;
        if (fillFirst([/address-line1|street|address1|addr1/], f.address1)) count++;
        if (fillFirst([/address-line2|address2|addr2|apt|suite/], f.address2)) count++;
        if (fillFirst([/address-level2|\bcity\b|town/], f.city)) count++;
        if (fillFirst([/address-level1|\bstate\b|province|region/], f.state)) count++;
        if (fillFirst([/postal-code|\bzip\b|postcode|cep/], f.postalCode)) count++;
        if (fillFirst([/\bcountry\b/], f.country)) count++;
      }
      sendResponse({ count });
      return false;
    }

    return false;
  });
})();
