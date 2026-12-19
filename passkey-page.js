// Runs inside the page (MAIN world), only after the person turned on the in-page button.
// It lets YeCrypt answer navigator.credentials.create/get for passkeys. It holds no secret: it only
// passes the site's request to the extension (inline.js) and wraps the answer. Anything YeCrypt cannot or
// should not handle is left to the browser's own passkey prompt.
(() => {
  if (window.top !== window || globalThis.__yecryptPasskeys) return;
  const creds = navigator.credentials;
  if (!creds || !globalThis.PublicKeyCredential) return;
  globalThis.__yecryptPasskeys = true;
  const origCreate = creds.create.bind(creds);
  const origGet = creds.get.bind(creds);

  const bytes = (v) =>
    v instanceof ArrayBuffer ? new Uint8Array(v) : ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : null;
  const enc = (u8) => {
    let s = "";
    for (const b of u8) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const dec = (text) => {
    const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
  };
  const buf = (text) => dec(text).buffer;

  // One request at a time: the extension answers "ack" quickly if it is listening, so a page without
  // our relay (script not ready, extension off) falls back to the browser at once.
  const pending = new Map();
  let seq = 0;
  addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.__yec !== "pk-reply") return;
    const p = pending.get(d.id);
    if (!p) return;
    if (d.status === "ack") return p.ack();
    pending.delete(d.id);
    p.done(d);
  });
  const call = (kind, payload) =>
    new Promise((resolve) => {
      const id = `${++seq}:${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => {
        if (pending.delete(id)) resolve({ status: "fallback" });
      }, 1500);
      pending.set(id, { ack: () => clearTimeout(timer), done: resolve });
      postMessage({ __yec: "pk", id, kind, payload }, "*");
    });

  const def = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, configurable: true, writable: false });

  function credential(kind, r) {
    const raw = buf(r.credentialId);
    const clientDataJSON = buf(r.clientDataJSON);
    const authenticatorData = buf(r.authenticatorData);
    const json = { id: r.credentialId, rawId: r.credentialId, type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {} };
    const response = Object.create((kind === "create" ? globalThis.AuthenticatorAttestationResponse : globalThis.AuthenticatorAssertionResponse)?.prototype ?? Object.prototype);
    def(response, "clientDataJSON", clientDataJSON);
    if (kind === "create") {
      def(response, "attestationObject", buf(r.attestationObject));
      def(response, "getAuthenticatorData", () => authenticatorData);
      def(response, "getPublicKey", () => buf(r.publicKey));
      def(response, "getPublicKeyAlgorithm", () => -7);
      def(response, "getTransports", () => ["internal"]);
      json.response = {
        clientDataJSON: r.clientDataJSON,
        attestationObject: r.attestationObject,
        authenticatorData: r.authenticatorData,
        publicKey: r.publicKey,
        publicKeyAlgorithm: -7,
        transports: ["internal"],
      };
    } else {
      def(response, "authenticatorData", authenticatorData);
      def(response, "signature", buf(r.signature));
      def(response, "userHandle", r.userHandle ? buf(r.userHandle) : null);
      json.response = {
        clientDataJSON: r.clientDataJSON,
        authenticatorData: r.authenticatorData,
        signature: r.signature,
        userHandle: r.userHandle || undefined,
      };
    }
    const cred = Object.create(globalThis.PublicKeyCredential.prototype);
    def(cred, "id", r.credentialId);
    def(cred, "rawId", raw);
    def(cred, "type", "public-key");
    def(cred, "authenticatorAttachment", "platform");
    def(cred, "response", response);
    def(cred, "getClientExtensionResults", () => ({}));
    def(cred, "toJSON", () => json);
    return cred;
  }

  const denied = () => new DOMException("The operation either timed out or was not allowed.", "NotAllowedError");
  const ids = (list) => (Array.isArray(list) ? list.map((c) => bytes(c?.id)).filter(Boolean).map(enc) : []);

  creds.get = async function get(options) {
    const pk = options?.publicKey;
    const challenge = bytes(pk?.challenge);
    // Autofill ("conditional") requests and anything unusual stay with the browser.
    if (!pk || !challenge || options.mediation === "conditional" || options.signal?.aborted) return origGet(options);
    const r = await call("get", { rpId: typeof pk.rpId === "string" ? pk.rpId : undefined, challenge: enc(challenge), allow: ids(pk.allowCredentials) });
    if (r.status === "ok") return credential("get", r.result);
    if (r.status === "cancel") throw denied();
    return origGet(options);
  };

  creds.create = async function create(options) {
    const pk = options?.publicKey;
    const challenge = bytes(pk?.challenge);
    const userId = bytes(pk?.user?.id);
    const algs = (pk?.pubKeyCredParams ?? []).map((p) => p?.alg);
    // Only ES256 passkeys on this device; security keys and attestation are left to the browser.
    if (
      !pk || !challenge || !userId || options.signal?.aborted ||
      (algs.length > 0 && !algs.includes(-7)) ||
      pk.authenticatorSelection?.authenticatorAttachment === "cross-platform" ||
      ["direct", "enterprise", "indirect"].includes(pk.attestation)
    ) {
      return origCreate(options);
    }
    const r = await call("create", {
      rpId: typeof pk.rp?.id === "string" ? pk.rp.id : undefined,
      rpName: typeof pk.rp?.name === "string" ? pk.rp.name : "",
      challenge: enc(challenge),
      userHandle: enc(userId),
      userName: String(pk.user?.name ?? pk.user?.displayName ?? ""),
      exclude: ids(pk.excludeCredentials),
    });
    if (r.status === "ok") return credential("create", r.result);
    if (r.status === "exists") throw new DOMException("The authenticator was previously registered.", "InvalidStateError");
    if (r.status === "cancel") throw denied();
    return origCreate(options);
  };
})();
