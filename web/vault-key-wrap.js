/* Wrap the existing vault key so password changes need not re-encrypt epoch backups. */
((root) => {
  "use strict";
  const encode = (bytes) => btoa(String.fromCharCode(...bytes));
  function decodeKey(value) {
    if (typeof value !== "string") throw new Error("Invalid key");
    let raw;
    try { raw = atob(value); } catch (_) { throw new Error("Invalid key"); }
    if (raw.length !== 32 || btoa(raw) !== value) throw new Error("Invalid key");
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  function context(userID) {
    if (typeof userID !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(userID)) throw new Error("Invalid user ID");
    return new TextEncoder().encode("Mini-Hermes/vault-key-wrap/v1\0" + userID);
  }
  async function wrap(userID, derivedKey, originalVaultKey) {
    const aad = context(userID), wrapping = decodeKey(derivedKey), vault = decodeKey(originalVaultKey);
    try {
      const key = await crypto.subtle.importKey("raw", wrapping, "AES-GCM", false, ["encrypt"]);
      const nonce = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 }, key, vault);
      return { version: 1, nonce: encode(nonce), ciphertext: encode(new Uint8Array(ciphertext)) };
    } finally { wrapping.fill(0); vault.fill(0); }
  }
  async function unwrap(userID, derivedKey, record) {
    const aad = context(userID), wrapping = decodeKey(derivedKey);
    try {
      if (!record || record.version !== 1 || typeof record.nonce !== "string" || typeof record.ciphertext !== "string") throw new Error("Invalid wrapped key");
      const nonce = Uint8Array.from(atob(record.nonce), (c) => c.charCodeAt(0));
      const ciphertext = Uint8Array.from(atob(record.ciphertext), (c) => c.charCodeAt(0));
      if (nonce.length !== 12 || ciphertext.length !== 48 || encode(nonce) !== record.nonce || encode(ciphertext) !== record.ciphertext) throw new Error("Invalid wrapped key");
      const key = await crypto.subtle.importKey("raw", wrapping, "AES-GCM", false, ["decrypt"]);
      const plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 }, key, ciphertext));
      try { return encode(plaintext); } finally { plaintext.fill(0); }
    } finally { wrapping.fill(0); }
  }
  root.MiniHermesVaultKeyWrap = { wrap, unwrap };
  if (typeof module !== "undefined" && module.exports) module.exports = root.MiniHermesVaultKeyWrap;
})(globalThis);
