// The login token lives in an HttpOnly cookie, which scripts cannot read. This
// file keeps what the page needs beside it: whose login it is and the key that
// opens the E2EE vault. That key must never reach the server, so it is not a cookie.
(() => {
  "use strict";

  const storageKey = "mini-hermes.session";

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      return ["id", "userID", "username", "vaultKey"].every((field) => typeof saved?.[field] === "string" && saved[field])
        ? saved : null;
    } catch (_) { return null; }
  }

  // The id names this login within the browser. It is not a credential.
  function save({ userID, username, vaultKey }) {
    const session = { id: crypto.randomUUID(), userID, username, vaultKey };
    try { localStorage.setItem(storageKey, JSON.stringify(session)); }
    catch (_) { throw new Error("Trình duyệt đang chặn lưu dữ liệu nên không thể giữ đăng nhập."); }
    return session;
  }

  // Another tab may already have logged in again. Only remove the login asked for.
  function remove(id) {
    if (id && load()?.id === id) localStorage.removeItem(storageKey);
  }

  globalThis.MiniHermesSession = Object.freeze({ storageKey, load, save, remove });
})();
