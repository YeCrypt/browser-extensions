// Registered only after the person turned on automatic fill. Runs in the top frame of every page.
// It waits for a visible password field, checks the form is safe to fill, and asks the extension
// to fill once per page load. Nothing is sent to the page, and nothing is filled when in doubt.
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  if (globalThis.__yecryptAutoInstalled) return;
  globalThis.__yecryptAutoInstalled = true;
  if (window.top !== window) return;

  const secure = location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname);
  if (!secure) return;

  const registrable = (host) => {
    const labels = host.replace(/^www\./, "").split(".");
    if (labels.length <= 2) return labels.join(".");
    const sld = ["co", "com", "org", "net", "gov", "edu", "ac", "ne", "or"].includes(labels[labels.length - 2]);
    return labels.slice(-(sld && labels[labels.length - 1].length === 2 ? 3 : 2)).join(".");
  };

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !el.disabled && !el.readOnly;
  };

  // A form that sends the password to another site is a sign of an injected or fake form.
  const formIsOurs = (pwd) => {
    const form = pwd.form;
    if (!form) return true;
    try {
      const target = new URL(form.getAttribute("action") || location.href, location.href);
      return registrable(target.hostname) === registrable(location.hostname);
    } catch {
      return false;
    }
  };

  let done = false;
  const tryFill = () => {
    if (done) return;
    const pwd = [...document.querySelectorAll("input[type=password]")].find(visible);
    if (!pwd || !formIsOurs(pwd)) return;
    done = true;
    observer.disconnect();
    clearTimeout(giveUp);
    void api.runtime.sendMessage({ type: "auto-fill" }).catch(() => undefined);
  };

  let timer = null;
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(tryFill, 300);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  // Login forms that never show up are not worth watching forever.
  const giveUp = setTimeout(() => observer.disconnect(), 15000);
  tryFill();
})();
