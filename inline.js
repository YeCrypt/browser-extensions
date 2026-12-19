// Registered only after the person turned on "Show the YeCrypt button in login fields".
// Puts a small button inside login fields; clicking it opens a menu of the logins for this site.
//
// The menu lives in a closed shadow root and only acts on trusted clicks. It never asks for a
// passphrase: anything typed on a page can be read by that page's own scripts, so when the app needs
// one the extension popup (a page the site cannot see) is opened instead.
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  if (globalThis.__yecryptInlineInstalled) return;
  globalThis.__yecryptInlineInstalled = true;
  if (window.top !== window) return;

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 24 && r.height > 12 && s.visibility !== "hidden" && s.display !== "none" && !el.disabled && !el.readOnly;
  };
  const isOtp = (i) =>
    i.autocomplete === "one-time-code" ||
    /otp|2fa|totp|token|verification|security.?code|authenticator|mfa/i.test(`${i.name} ${i.id} ${i.placeholder} ${i.getAttribute("aria-label") ?? ""}`);
  // A text input that only takes digits (numeric keyboard, digit pattern or a code-like name).
  const numericText = (i) =>
    ["text", ""].includes(i.type) &&
    (/^(numeric|decimal)$/i.test(i.inputMode || "") || /\\d|0-9|\[0-9\]/.test(i.pattern || "") || isOtp(i));

  // A field that takes a one-time code (2FA): number input or numeric-filtered text input.
  const isCodeField = (i) => i.type === "number" || numericText(i);

  // The username field of a login form: a text/email input right before a password input.
  const isLoginUser = (el) => {
    if (!["text", "email", ""].includes(el.type) || isCodeField(el)) return false;
    const all = [...document.querySelectorAll("input")].filter(visible);
    const next = all[all.indexOf(el) + 1];
    return !!next && next.type === "password";
  };

  // The button shows on password, number and digit-filtered text inputs, plus the username field
  // of a login form (the one right before a password field).
  const isCandidate = (el) => {
    if (!(el instanceof HTMLInputElement) || !visible(el)) return false;
    return el.type === "password" || isCodeField(el) || isLoginUser(el);
  };

  // ───── a strong password for sign-up forms ─────
  // Made here with the browser's own random source; no password ever comes from the app for this. The
  // page gets it the way it would get anything the person types. After the form is submitted, the
  // normal "save this login?" card offers to keep it.
  const isNewPassword = (el) => {
    if (!(el instanceof HTMLInputElement) || el.type !== "password") return false;
    if (el.autocomplete === "new-password") return true;
    if (/new.?pass|confirm|repeat|re-?enter|retype|sign.?up|regist|create.?pass/i.test(`${el.name} ${el.id} ${el.placeholder} ${el.getAttribute("aria-label") ?? ""}`)) return true;
    if (/sign.?up|regist|join|create.?account|cadastr|criar.?conta|new.?account/i.test(`${location.pathname} ${location.hash}`)) return true;
    const scope = el.form ?? document;
    return [...scope.querySelectorAll("input[type=password]")].filter(visible).length >= 2;
  };

  const GEN_SETS = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "!@#$%&*-_+=?"];
  // A uniform pick from 0..n-1 (rejection sampling, so no modulo bias).
  const randBelow = (n) => {
    const limit = Math.floor(0x100000000 / n) * n;
    const buf = new Uint32Array(1);
    do crypto.getRandomValues(buf);
    while (buf[0] >= limit);
    return buf[0] % n;
  };
  const generatePassword = (maxLen, want = 20) => {
    const len = Math.max(GEN_SETS.length, Math.min(want, maxLen > 0 ? maxLen : want));
    const all = GEN_SETS.join("");
    // One of each kind first, so a site's "needs a digit and a symbol" rule always passes.
    const out = GEN_SETS.map((set) => set[randBelow(set.length)]);
    while (out.length < len) out.push(all[randBelow(all.length)]);
    for (let i = out.length - 1; i > 0; i--) {
      const j = randBelow(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out.join("");
  };
  // Set a value the way a person typing would, so frameworks that track input notice it.
  const setValue = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  // The password fields of the form (the confirmation field gets the same password) and the shortest
  // length any of them accepts, or 0 when none says.
  const passwordFields = (target) => {
    const scope = target.form ?? document;
    const fields = [...scope.querySelectorAll("input[type=password]")].filter(visible);
    if (!fields.includes(target)) fields.unshift(target);
    const caps = fields.map((f) => f.maxLength).filter((n) => n > 0);
    return { fields, cap: caps.length ? Math.min(...caps) : 0 };
  };
  const fillGenerated = (target, given) => {
    const { fields, cap } = passwordFields(target);
    const pw = given ?? generatePassword(cap);
    for (const f of fields) setValue(f, pw);
    return fields.length;
  };

  // ───── the button and the menu ─────
  const host = document.createElement("div");
  host.style.cssText = "all:initial;position:fixed;z-index:2147483647;top:0;left:0;width:0;height:0;";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    * { box-sizing: border-box; font-family: system-ui, sans-serif; }
    .btn { position: fixed; width: 22px; height: 22px; border-radius: 5px; border: 0; padding: 0; cursor: pointer;
      background: transparent; display: none; align-items: center; justify-content: center; }
    .btn.on { display: flex; }
    .btn img { width: 22px; height: 22px; border-radius: 5px; display: block; }
    .menu { position: fixed; width: 300px; background: #202022; color: #e4e4e7; border: 1px solid #3f3f46;
      border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.5); padding: 6px; display: none; font-size: 13px; }
    .menu.on { display: block; }
    .head { padding: 4px 8px 6px; font-size: 11px; color: #a1a1aa; }
    .item { display: block; width: 100%; text-align: left; background: transparent; border: 0; color: inherit; padding: 8px; border-radius: 7px; cursor: pointer; }
    .item:hover { background: #2e2e32; }
    .tabs { display: flex; gap: 4px; padding: 0 0 6px; margin-bottom: 4px; border-bottom: 1px solid #3f3f46; }
    .tab { flex: 1; padding: 6px; border: 0; border-radius: 7px; background: transparent; color: #a1a1aa; font-size: 12px; cursor: pointer; }
    .tab:hover { background: #2a2a2e; color: #e4e4e7; }
    .tab[aria-selected="true"] { background: #2e2e32; color: #67e8f9; font-weight: 600; }
    .gpw { margin: 4px 8px 6px; padding: 10px; border-radius: 8px; background: #161618; border: 1px solid #3f3f46;
      font: 13px ui-monospace, Consolas, monospace; color: #67e8f9; word-break: break-all; user-select: all; }
    .glen { display: flex; align-items: center; gap: 8px; padding: 2px 8px 6px; font-size: 12px; color: #d4d4d8; }
    .glen input { flex: 1; accent-color: #22d3ee; }
    .glen output { width: 22px; text-align: right; font-variant-numeric: tabular-nums; }
    .gnote { padding: 0 8px 6px; font-size: 11px; color: #a1a1aa; line-height: 1.4; }
    .item b { display: block; font-weight: 600; }
    .item span { display: block; font-size: 11px; color: #a1a1aa; }
    .weak { color: #fbbf24 !important; }
    .msg { padding: 8px; color: #d4d4d8; line-height: 1.4; }
    .err { color: #fca5a5; }
    .row { display: flex; gap: 6px; padding: 4px 8px 6px; }
    .toast { position: fixed; top: 16px; right: 16px; width: 300px; background: #202022; color: #e4e4e7; border: 1px solid #3f3f46;
      border-radius: 12px; box-shadow: 0 12px 34px rgba(0,0,0,.55); padding: 8px; display: none; font-size: 13px; }
    .toast.on { display: block; }
    .toast .site { padding: 2px 8px; font-weight: 600; word-break: break-all; }
    .toast .who { padding: 0 8px 4px; font-size: 12px; color: #a1a1aa; word-break: break-all; }
    .row button.primary { background: linear-gradient(90deg, #22d3ee, #6366f1); border: 0; color: #08080c; font-weight: 600; }
    .row button { flex: 1; padding: 7px; border-radius: 7px; border: 1px solid #3f3f46; background: #2e2e32; color: inherit; cursor: pointer; }
  `;
  const btn = document.createElement("button");
  btn.className = "btn";
  btn.type = "button";
  btn.title = "YeCrypt";
  // The YeCrypt app icon, embedded so no extension file has to be exposed to pages.
  const img = document.createElement("img");
  img.alt = "YeCrypt";
  img.src = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACwAAAAsCAYAAAAehFoBAAAK40lEQVR42uVZbYxcZ3V+zjnvvTOzu961N45jxw6LE/MhpwHH3ipA5Ywt9Qd1IUUO6yj8KFCJEKyCAKlVSxvGS1BQm/5IP/OhCpSf3SWJSk0DpGSzEEJRsnwkjtXQJnWKkcmXjXd3Zu7H+57TH/fe2Vl7cbyN00bqSKOZ9507733uc5/znPOeC/y/f7WMYUYwI0xMyRsXqBlhagWAE1OCVosv1GncBViD0JoREHkA4dJbZ99jSreSgczo8ycmdz9aMD/jMLknAGSv7WSv5TU1JThwIADAxlu/PQaTWwj8eywxkRGQe7DaVyjLv/D8n+09VjBugmkK/7uAW8bAIWByUrd8ZqqRX7ThUwD9oUSNUWsvGispGYEAltoIIU1OkdHtycsv/uWJe67rFP8HMEn6+gI2I0yDcaBg6OIvPnw9EU9yPHAluh1wroGVhY1BRiADzCwQO5F4CEiToxTs0H/cfs10IW+T6Qko6PxlQqvS6eReDwDrv/gvO0nkVpZ4H7yC0ixIYBYVIkMJlkBafMLMjBDY1ZxQBGT5NxDCLc/ccc0TANBszbjZyb0BgL12wH06vbh1eKM2Bj7HRjeTq0XotNV5gahj1j6gRqC+MSsBIBhUjWASDwmy3IvhrgC97d/uGD8BABMTUzI9fSD8TwBzE02ebe1RTE4qbro7Gt267WYi+hzHjY1oL0I8B+edsC6B5BXY7c1XbANQ0gCGSDwCS7svcuDb4jz/u7l7xnOgxcAjDMwqAF01w+tu+9Y+ctEXOKrtQpKAs+Cj3Elx+wudVgB5Gdg+ho0AXX5BgFlgCxBxzg0BafIj1fTzT941fng1DBMA23z5/re4Tnrd4oEPvseueOt+ynJQNwuRdxx5t1ynZ97+Zewul0X/XDVWUvOiylFdhOvIfn7kgdPfv/sxV6//43PP3f/vFaaVABMAbNr0vkYkeFIQX+FHh9G5fkIjNBBlwqwEVKD6bnP/+ywt99jHWXPV8QCgDPXWxel/vYet/QqC5s8qNa46fnw6qTxqpUxn3i9wpPXY0rZHBIky5ghOJQDoZ/E8mTxLLn0SqtbiQAgO5NkodE9q6L6i5BpxGhakBNojdnnub7Zc5+i9Se13bt6ATW+6Nt+x60Vet6lB4gQhKAeGGBMbFycqgRRjhmg53zfHy+aWz4syAFhSz5A3QCSxRcOXLdQHNg40Lt15538e+esHm80Z9/zz9/aCb3lRsmcPACAb//Uk+8ABZG+5/LupdT5rQY9S3GBEQmaqrDAOJRjlAnjvfeaYesdRORZfHJPGmbXXZBRqjqD2i5ST++MNb3/2op0fx9DY3rQf0zmLH2l3iV0b0k2jfDA83U3brYFu2E3B3cC1wUs0TSHBlJWZ+m51qfHQH4xsLJUMRAspZHFuScMTXETkw4JH+sMQh2cJ1EaSbFNbANIOraJacyASAGyUY4CUa0ncfcih9jhnfF1k7v0c1+qWJMZKxkYFcDVzbkgq12AihKxtYkIcGN556w5lCDUheHho9lQe50/BqBMFbsAQk4kx5Kybf07ADCzZVVAVY5MQDTO7NK117zWqzdYy3OCktpuYCWmm5IHIrWHL0gdD0L9xAMzc79do+LdyXdTFoQ5lAyBSgoX8OR/7OYW+IupiUWuQMggw7tneauphLSyLwRA4IABkFEhNJPCIsp5IObmdFA+Lj28U13gruxjWTb73+Jd/bV/fSv+882M/fixZL+9WNSDoS3nkn8g5/1kUHItygw3KJsoGJmMAVFbMKzPMK09yWbQAEgABAxCQmZG5IIFjZ9GQiv9hIt0/UZ/8LSu31cLXAKPmh2fqzQ/P1GFGp4e79ymTzymd7TaSr+Uu/5kLUQwlx8pKygWbWpyPlZcz/Mh5AIYueSUAIJTAy7KEjI1gSsENsrFkcX44zU/+KQzPAGSzb96TzXZeykFkQfxiW17+ZtLIjpARc3AxG4yNDQqwFWCrRIRSEqvaIhUaLhYLkJLhwrYlFBdQpEZThoBzGyWJjqvCrvrEk+uemqRT1S4kzbKrGO6FyPMgFMZWwGEjELjMjAzGmRXeKiSB0uwJDOcrhmUJNMpxCZ6UAnkTB4zGXdvSy/WZ7BTlTexJoWS9Wx0YFbtFrACs6CWZczHM53KJQkfSS4c9WYTquOo3AZGZGXlxONV35f9FxikbiLSMDS3ZNC59eympwLhgufDv1bhEtQAV4FQgupTJBQKugJcXwSASJV/XsNjb1ifRS8QhI2PmigArAWnfp6EAXhG1ag2Xi5AyhHUJZgBQSaEcVxybEluw7uwVO+YxebUCwImpQz8fm3v0NCmthbEnZWKU9YSWn+CiVu7pl8/fh5sAZiv9WaEtrZjUpWqJUTlGAd4pG8yISLJdR59bowfn1i5akM4Tj2QEt0jKo6xloPVYLXRMobKySsOVS6wq05W7XmUSAp8VaCVQWdpMkwQJErBGOH/vvNmHasLDOcsx8mRiyMmYUGmzCrS+RFHoGFTtoX8VwyteBhV9BYNZBpIumYlZUZOeya4EWVajOkLRl1BSKMoQ4z4bo5JdLtnmKlkwg3I2+OLsK/cseOX2gw1QUBLj7ZTbdspxKlIO5E0qDUsfwwhcOkj5my1lrcLGygALS4HGZXXHagwzI6AtgS8hk0sIRFAbeFXAs0dfMgDEZo9qZyGRxrorHbk/d859RA0DBMyLgZhc8b8gfcCXHAS6xGRlY1wmB5SBxoEJxgC4KyZRnMXXRFn0gbpbt8VnCwlBvgOANmxY3qugFbs7RHbFp797pbjGIebog+IGEDq/fIFz3Oey6OEYlJvJoMutKF0qdhVwKja/tn1jEBtur+keEy+FBweGFMU8SWDAOGMPaWS1bS5zO2rR2hELORD8/SFLWg99fduRwleXd4XOlgSRodXiZ+/Y/fRP/2J8IuTZb2t3/vEoXnuJq685aDWd9BSuJm+LUMkIJmZEFbsCLG3zlVAFGiuBVJhA3gxpLZPNg8nAe+u6plmPR0c078ypT97/jQe2XP/Q17cdabVavFKnk87d8Csadrtuujvq1sc/ziZ/HNfXXRo6p8HeZqJE7qulfIwCD4LNReoC5WKn17ZvVNHhhTXJMQlMEoglcACQ1VIZrSX1d0YhelstGoVP538B6JdOHnv5zrm58bxVnnfyVzQKX71VNTElKNtH2w/+YKPj2h9x4E9E9XVxaJ9qS87/VG/L4UYWn/ZkQwLB/MjiDYFtuD3YfZ6VCaA0zqXe6NS217Loqji6qB6yeU9Kd7G2b/vmA9vLVpXJ9Ku0Ys+7Gdhszchs2QzcddNPdirJpJPG+5hiaHf+eJTwV4cX699h7/XkaPejQWx4YST5qfMkjXbj8kYa76jxyCgMUJ88KKBbvjU9NgcAzeaMm529UM3A5RFJExPgioXxm47uJ6VWFI+8A3kKS5If15P6P+TD0U4vfiTFL7uNdu3qug2+yfEgfLbwNAyHHp5+81eXGIWupiv/Ghrahb7fNfFYA0OjnySjP4jr69dn88ft1DP3vQBiWX/59esbjS3k01MnYXT7fPuVv5o7PN55NZ2+bq+JCevljnd/aG7s2o+9cM87dt8Ztlx8rW2+eLft+I27w2/+7sm/37v/6bGV/vN/9fiIms2ZXk2ydezAwa2X7betl+23rWM3HuwVVs0ZV/jqG+b5XIsnyudyY5v37R/bvG9/1aS+kI+9XhfGV/7+xnlOd2YcG9As1yV/oVf/b2FD9TMf6fMOAAAAAElFTkSuQmCC";
  btn.append(img);
  const menu = document.createElement("div");
  menu.className = "menu";
  root.append(style, btn, menu);

  let field = null;
  let menuOpen = false;
  let busy = false;

  const place = () => {
    if (!field || !field.isConnected) return hide();
    const r = field.getBoundingClientRect();
    btn.style.left = `${Math.max(0, r.right - 28)}px`;
    btn.style.top = `${r.top + (r.height - 22) / 2}px`;
    btn.classList.add("on");
    if (menuOpen) {
      menu.style.left = `${Math.min(r.left, innerWidth - 350)}px`;
      menu.style.top = `${r.bottom + 4}px`;
    }
  };
  const hide = () => {
    btn.classList.remove("on");
    closeMenu();
    field = null;
  };
  const closeMenu = () => {
    tabsFor = null;
    tab = "logins";
    gen = null;
    loginNodes = [];
    menuOpen = false;
    menu.classList.remove("on");
    menu.replaceChildren();
  };

  const show = (el) => {
    if (!host.isConnected) document.documentElement.append(host);
    field = el;
    place();
  };

  document.addEventListener(
    "focusin",
    (e) => {
      if (isCandidate(e.target)) show(e.target);
      else if (!menuOpen) hide();
    },
    true,
  );
  document.addEventListener(
    "focusout",
    () => {
      setTimeout(() => {
        if (!menuOpen && !(document.activeElement && isCandidate(document.activeElement))) hide();
      }, 150);
    },
    true,
  );
  addEventListener("scroll", () => field && place(), true);
  addEventListener("resize", () => field && place());
  // Close on a click anywhere outside our own button and menu.
  document.addEventListener(
    "mousedown",
    (e) => {
      if (menuOpen && !e.composedPath().includes(host)) closeMenu();
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && menuOpen) closeMenu();
      if (e.key === "ArrowDown" && e.isTrusted && field && e.target === field && !menuOpen) {
        e.preventDefault();
        void openMenu();
      }
    },
    true,
  );

  // The button must not steal focus from the field.
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", (e) => {
    if (!e.isTrusted) return;
    if (menuOpen) closeMenu();
    else void openMenu();
  });

  // ───── menu content (everything from the app goes in with textContent) ─────
  const text = (cls, t) => {
    const d = document.createElement("div");
    d.className = cls;
    d.textContent = t;
    return d;
  };
  const header = (t) => text("head", t);
  // On a password field the menu has two tabs: the logins, and a tab only for generating a password.
  let tabsFor = null; // the password field that gets the tabs, or null (no tabs)
  let tab = "logins";
  let loginNodes = []; // what the Logins tab shows (the list, or a message)
  let gen = null; // the password being previewed in the Generate tab: { pw, len }

  const tabBar = () => {
    const bar = document.createElement("div");
    bar.className = "tabs";
    bar.setAttribute("role", "tablist");
    for (const [id, label] of [["logins", "Logins"], ["generate", "Generate"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tab";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(tab === id));
      b.textContent = label;
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", (e) => {
        if (!e.isTrusted) return;
        tab = id;
        paint();
      });
      bar.append(b);
    }
    return bar;
  };

  const genPanel = (target) => {
    const { cap } = passwordFields(target);
    const max = cap > 0 ? Math.max(GEN_SETS.length, Math.min(64, cap)) : 64;
    if (!gen) gen = { pw: "", len: Math.min(20, max) };
    gen.len = Math.min(gen.len, max);
    if (!gen.pw) gen.pw = generatePassword(cap, gen.len);
    const box = text("gpw", gen.pw);

    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = String(Math.min(8, max));
    slider.max = String(max);
    slider.value = String(gen.len);
    const out = document.createElement("output");
    out.textContent = String(gen.len);
    slider.addEventListener("input", () => {
      gen.len = Number(slider.value);
      gen.pw = generatePassword(cap, gen.len);
      out.textContent = String(gen.len);
      box.textContent = gen.pw;
    });
    const len = document.createElement("div");
    len.className = "glen";
    const lab = document.createElement("span");
    lab.textContent = "Length";
    len.append(lab, slider, out);

    const mk = (label, primary, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      if (primary) b.className = "primary";
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", (e) => e.isTrusted && onClick(b));
      return b;
    };
    const row = document.createElement("div");
    row.className = "row";
    row.append(
      mk("Fill", true, () => {
        const n = fillGenerated(target, gen.pw);
        tabsFor = null;
        render(header("YeCrypt"), text("msg", n > 1 ? "Password filled in both fields." : "Password filled in."));
        setTimeout(closeMenu, 1800);
      }),
      mk("New", false, () => {
        gen.pw = generatePassword(cap, gen.len);
        box.textContent = gen.pw;
      }),
      mk("Copy", false, (b) => {
        navigator.clipboard.writeText(gen.pw).then(
          () => (b.textContent = "Copied"),
          () => (b.textContent = "Copy failed"),
        );
      }),
    );
    return [box, len, text("gnote", "Random, made in your browser. YeCrypt offers to save it when you submit."), row];
  };

  const paint = () => {
    const body = tabsFor && tab === "generate" ? genPanel(tabsFor) : loginNodes;
    menu.replaceChildren(...(tabsFor ? [tabBar(), ...body] : body));
    menu.classList.add("on");
    menuOpen = true;
    place();
  };
  const render = (...nodes) => {
    loginNodes = nodes;
    paint();
  };

  const ask = (message) =>
    api.runtime.sendMessage(message).catch(() => ({ ok: false, error: "Could not reach the YeCrypt extension." }));

  async function openMenu() {
    if (!field || busy) return;
    const codeMode = isCodeField(field);
    // Every password field gets a Generate tab. It opens first when the form looks like a sign-up;
    // sites word those in too many ways to always tell, so the tab is there on the others too.
    const isPassword = field instanceof HTMLInputElement && field.type === "password";
    tabsFor = !codeMode && isPassword ? field : null;
    tab = tabsFor && isNewPassword(field) ? "generate" : "logins";
    gen = null;
    render(header("YeCrypt"), text("msg", "Looking for logins…"));
    const res = await ask({ type: "inline-list", otpOnly: codeMode });
    if (!menuOpen) return;
    if (res?.need) return needsPopup(res);
    if (!res?.ok) return render(header("YeCrypt"), text("msg err", res?.error ?? "Something went wrong."));
    const logins = res.logins ?? [];
    const otp = res.otp ?? [];
    if (codeMode) {
      if (otp.length === 0) return render(header("YeCrypt"), text("msg", `No 2FA account matches ${res.host}.`));
      const codes = otp.map((o) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "item";
        b.addEventListener("mousedown", (e) => e.preventDefault());
        const name = document.createElement("b");
        name.textContent = o.issuer || "(no name)";
        const sub = document.createElement("span");
        sub.textContent = o.account || "2FA code";
        b.append(name, sub);
        b.addEventListener("click", (e) => {
          if (e.isTrusted) void pick(undefined, o.id, { otpOnly: true });
        });
        return b;
      });
      return render(header(`2FA codes for ${res.host}`), ...codes);
    }
    if (logins.length === 0) {
      const fake = Array.isArray(res.lookalike) && res.lookalike.length > 0;
      const warn = fake
        ? text("msg err", `Careful: this site looks like ${res.lookalike.join(", ")}, which you have saved, but it is not the same address. It may be a fake login page.`)
        : text("msg", `No saved login matches ${res.host}.`);
      return render(header("YeCrypt"), warn);
    }
    const otpId = otp.length === 1 ? otp[0].id : undefined;
    const items = logins.map((l) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "item";
      b.addEventListener("mousedown", (e) => e.preventDefault());
      const name = document.createElement("b");
      name.textContent = l.service || "(no name)";
      const sub = document.createElement("span");
      sub.textContent = l.username || "no username";
      if (l.kind === "name") {
        sub.textContent += " · matched by name only";
        sub.className = "weak";
      }
      b.append(name, sub);
      b.addEventListener("click", (e) => {
        if (e.isTrusted) void pick(l.id, otpId, {});
      });
      return b;
    });
    render(header(`Logins for ${res.host}`), ...items);
  }

  async function pick(entryId, otpId, extra) {
    if (busy) return;
    busy = true;
    render(header("YeCrypt"), text("msg", "Filling…"));
    const res = await ask({ type: "inline-fill", entryId, otpId, ...extra });
    busy = false;
    if (res?.ok) return closeMenu();
    if (res?.need === "weak" || res?.need === "insecure") {
      const yes = document.createElement("button");
      yes.type = "button";
      yes.textContent = "Fill anyway";
      yes.addEventListener("click", (e) => {
        if (e.isTrusted) void pick(entryId, otpId, { ...extra, [res.need === "weak" ? "weakOk" : "insecureOk"]: true });
      });
      const no = document.createElement("button");
      no.type = "button";
      no.textContent = "Cancel";
      no.addEventListener("click", (e) => e.isTrusted && closeMenu());
      const row = document.createElement("div");
      row.className = "row";
      row.append(yes, no);
      return render(header("YeCrypt"), text("msg", res.error ?? ""), row);
    }
    if (res?.need) return needsPopup(res);
    render(header("YeCrypt"), text("msg err", res?.error ?? "Something went wrong."));
  }

  // A passphrase is needed: never typed on the page. The popup takes it.
  function needsPopup(res) {
    void ask({ type: "inline-open-popup" });
    render(
      header("YeCrypt"),
      text(
        "msg",
        res.need === "master"
          ? "Confirm your Master Lock passphrase in the YeCrypt popup (toolbar button), then click here again."
          : `Unlock the key “${res.keyLabel ?? ""}” in the YeCrypt popup (toolbar button), then click here again.`,
      ),
    );
  }

  // A field that is already focused when the script runs.
  if (document.activeElement && isCandidate(document.activeElement)) show(document.activeElement);

  // ───── remember what was typed, so the popup can offer to save it ─────
  // Only read when a form is submitted by the person (trusted events). It goes to the extension's
  // background, which keeps it in memory until the popup saves or discards it.
  const capture = () => {
    const all = [...document.querySelectorAll("input")].filter(visible);
    const pw = all.find((i) => i.type === "password" && i.value);
    if (!pw) return;
    const before = all
      .slice(0, all.indexOf(pw))
      .reverse()
      .find((i) => ["text", "email", "tel", ""].includes(i.type) && i.value);
    api.runtime
      .sendMessage({ type: "inline-capture", username: before?.value ?? "", password: pw.value })
      .then(() => submitted())
      .catch(() => {});
  };
  document.addEventListener("submit", (e) => e.isTrusted && capture(), true);
  document.addEventListener(
    "click",
    (e) => {
      if (!e.isTrusted) return;
      const b = e.target instanceof Element ? e.target.closest("button, input[type=submit]") : null;
      if (b && (b.type === "submit" || b.form)) capture();
    },
    true,
  );

  // ───── "save this login?" ─────
  // Shown after a login or sign-up form was submitted (here, or on the page it led to). The password
  // is never given to the page: this only asks the extension to save what it already holds.
  const toast = document.createElement("div");
  toast.className = "toast";
  root.append(toast);
  const showToast = (...nodes) => {
    if (!host.isConnected) document.documentElement.append(host);
    toast.replaceChildren(...nodes);
    toast.classList.add("on");
  };
  const hideToast = () => toast.classList.remove("on");
  const tbtn = (label, onClick, primary) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (primary) b.className = "primary";
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => e.isTrusted && onClick());
    return b;
  };
  const buttons = (...bs) => {
    const row = document.createElement("div");
    row.className = "row";
    row.append(...bs);
    return row;
  };

  async function offerSave() {
    const info = await ask({ type: "inline-capture-get" });
    if (!info?.pending) return;
    const save = async (extra = {}) => {
      showToast(header("YeCrypt"), text("msg", "Saving…"));
      const res = await ask({ type: "inline-save", ...extra });
      if (res?.ok) {
        showToast(header("YeCrypt"), text("msg", res.unchanged ? "Already saved." : res.updated ? "Password updated." : "Login saved."));
        return void setTimeout(hideToast, 2500);
      }
      if (res?.need === "overwrite" || res?.need === "insecure") {
        const flag = res.need === "overwrite" ? { overwrite: true } : { insecureOk: true };
        return showToast(
          header("YeCrypt"),
          text("msg", res.error ?? ""),
          buttons(
            tbtn(res.need === "overwrite" ? "Replace" : "Save anyway", () => void save(flag), true),
            tbtn("Cancel", () => {
              hideToast();
              void ask({ type: "inline-dismiss" });
            }),
          ),
        );
      }
      if (res?.need) {
        // A passphrase is needed: never typed on the page. The popup takes it, and offers this login.
        void ask({ type: "inline-open-popup" });
        return showToast(
          header("YeCrypt"),
          text("msg", "Confirm in the YeCrypt popup (toolbar button) to save this login."),
          buttons(tbtn("Close", hideToast)),
        );
      }
      showToast(header("YeCrypt"), text("msg err", res?.error ?? "Something went wrong."), buttons(tbtn("Close", hideToast)));
    };
    showToast(
      header("YeCrypt · Save this login?"),
      text("site", info.host ?? ""),
      text("who", info.username || "no username"),
      buttons(
        tbtn("Save", () => void save(), true),
        tbtn("Not now", () => {
          hideToast();
          void ask({ type: "inline-dismiss" });
        }),
      ),
    );
  }

  // ───── passkeys ─────
  // passkey-page.js (in the page) hands over the site's request; the choice is made here, in the closed
  // shadow root, on a trusted click. The answer goes back as plain data for that script to wrap.
  const reply = (id, body) => postMessage({ __yec: "pk-reply", id, ...body }, "*");
  addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.__yec !== "pk" || typeof d.id !== "string") return;
    reply(d.id, { status: "ack" });
    void passkeyRequest(d);
  });

  async function passkeyRequest(d) {
    const done = (body) => {
      hideToast();
      reply(d.id, body);
    };
    const p = d.payload ?? {};
    const showError = (message) =>
      showToast(header("YeCrypt · Passkey"), text("msg err", message), buttons(tbtn("Use the browser's", () => done({ status: "fallback" })), tbtn("Cancel", () => done({ status: "cancel" }))));
    const locked = (res) => {
      showToast(
        header("YeCrypt · Passkey"),
        text("msg", res.need === "master" ? "YeCrypt is locked. Unlock it from the toolbar button, then try the passkey again." : `Unlock the key “${res.keyLabel ?? ""}” from the toolbar button, then try again.`),
        buttons(
          tbtn("Open YeCrypt", () => {
            void ask({ type: "inline-open-popup" });
            done({ status: "cancel" });
          }, true),
          tbtn("Use the browser's", () => done({ status: "fallback" })),
        ),
      );
    };

    if (d.kind === "get") {
      const res = await ask({ type: "inline-passkey-list", rpId: p.rpId, allow: p.allow });
      if (res?.need) return locked(res);
      // No passkey here, or not usable: the browser handles it, with no prompt from us.
      if (!res?.ok || !(res.passkeys ?? []).length) return done({ status: "fallback" });
      const use = async (entryId) => {
        showToast(header("YeCrypt · Passkey"), text("msg", "Signing in…"));
        const r = await ask({ type: "inline-passkey-get", rpId: p.rpId, challenge: p.challenge, entryId });
        if (r?.ok) return done({ status: "ok", result: r });
        if (r?.need) return locked(r);
        showError(r?.error ?? "Could not use that passkey.");
      };
      return showToast(
        header("YeCrypt · Sign in with a passkey"),
        text("site", res.rpId ?? ""),
        ...res.passkeys.map((k) => buttons(tbtn(`${k.username || "(no name)"} · ${k.service}`, () => void use(k.id), true))),
        buttons(tbtn("Use the browser's", () => done({ status: "fallback" })), tbtn("Cancel", () => done({ status: "cancel" }))),
      );
    }

    if (d.kind === "create") {
      const save = async () => {
        showToast(header("YeCrypt · Passkey"), text("msg", "Saving…"));
        const r = await ask({ type: "inline-passkey-create", ...p });
        if (r?.ok) return done({ status: "ok", result: r });
        if (r?.exists) return done({ status: "exists" });
        if (r?.need === "pickKey") return showError("Save one login in YeCrypt first, so it knows which key should protect passkeys, then try again.");
        if (r?.need) return locked(r);
        showError(r?.error ?? "Could not save the passkey.");
      };
      return showToast(
        header("YeCrypt · Save a passkey?"),
        text("site", p.rpId || location.hostname),
        text("who", p.userName || "no username"),
        buttons(tbtn("Save in YeCrypt", () => void save(), true), tbtn("Use the browser's", () => done({ status: "fallback" }))),
        buttons(tbtn("Cancel", () => done({ status: "cancel" }))),
      );
    }
    done({ status: "fallback" });
  }

  // On this page, a moment after submitting (if it did not navigate away), and on the next page load.
  const submitted = () => setTimeout(() => void offerSave(), 800);
  void offerSave();
})();
