// Run after building the matching Go/WASM artifacts: node --test web/e2ee-client.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const nativeFetch = globalThis.fetch;

globalThis.crypto ||= require("node:crypto").webcrypto;
globalThis.isSecureContext = true;
globalThis.localStorage = (() => {
  const values = new Map();
  return { get length() { return values.size; }, key: (index) => [...values.keys()][index],
    getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key), clear: () => values.clear() };
})();
globalThis.fetch = async (url) => {
  assert.equal(url, "/e2ee.wasm");
  const bytes = fs.readFileSync(path.join(__dirname, "e2ee.wasm"));
  return { ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
};
require("./wasm_exec.js");
require("./e2ee-wasm.js");
require("./e2ee-state.js");
require("./e2ee.js");

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const T = "33333333-3333-4333-8333-333333333333";
const OFFLINE = "44444444-4444-4444-8444-444444444444";
const toB = (id = T) => ({ id, kind: "direct", peer: { id: B, username: "bob", contact:"friends" } });
const toA = (id = T) => ({ id, kind: "direct", peer: { id: A, username: "alice" } });
const clone = (value) => structuredClone(value);

function browserFixture(fetchAPI, cache = new Map()) {
  function element(tag = "div") {
    return { tag, hidden: false, disabled: false, value: "", checked: false, textContent: "", dataset: {},
      children: [], events: {}, scrollHeight: 100, scrollTop: 0, clientHeight: 100, elements: {},
      style: {}, classList: { add() {}, toggle() {} }, get options() { return this.children.filter((child) => child.tag === "option"); },
      addEventListener(name, listener) { this.events[name] = listener; },
      append(...items) { this.children.push(...items); if (this.tag === "select" && !this.value) this.value = this.options[0]?.value || ""; },
      replaceChildren(...items) { this.children = []; if (this.tag === "select") this.value = ""; this.append(...items); },
      reset() { for (const item of Object.values(this.elements)) item.value = ""; },
      pause() {}, load() {}, focus() {}, setAttribute() {}, removeAttribute(name) { if (name === "maxlength") this.maxLength = -1; },
      querySelectorAll(selector) {
        const descendants = this.children.flatMap((child) => [child, ...child.querySelectorAll("*")]);
        if (selector === "input:checked") return descendants.filter((child) => child.tag === "input" && child.checked);
        if (selector === "[data-presence-user-id]") return descendants.filter((child) => "presenceUserId" in child.dataset);
        return descendants;
      },
      querySelector(selector) { return selector === ".message:last-child"
        ? this.children.filter((item) => item.dataset?.seq).at(-1) : null; },
      getBoundingClientRect() { return { top: 0, bottom: 100, left: 0, right: 100 }; } };
  }
  const nodes = new Map([...fs.readFileSync(path.join(__dirname, "app.html"), "utf8")
    .matchAll(/<([a-z][a-z0-9]*)\b[^>]*\bid="([^"]+)"/g)].map((match) => [match[2], element(match[1])]));
  for (const name of ["register", "login"]) nodes.get(name + "-form").elements = {
    username: nodes.get(name + "-username"), password: nodes.get(name + "-password") };
  nodes.get("group-form").elements = { name: nodes.get("group-name") };
  class Socket { static OPEN = 1; readyState = 0;
    constructor(url) { this.url = url; sockets.push(this); }
    close() { this.readyState = 3; this.onclose?.(); } }
  const sockets = [];
  const timers = new Map(), windowEvents = {}, documentEvents = {}, redirects = [];
  let timerID = 0, now = 0;
  const context = vm.createContext({ console, crypto, WebAssembly, isSecureContext: true,
    MiniHermesWASM, MiniHermesE2EEStorage, Headers, AbortController, AbortSignal, URL, URLSearchParams,
    atob, btoa, structuredClone, WebSocket: Socket, innerWidth: 100, innerHeight: 100,
    location: { origin: "https://chat.test", pathname: "/app", replace: (url) => redirects.push(url) }, fetch: fetchAPI,
    setInterval() { return 0; }, setTimeout(callback, delay) { timers.set(++timerID, { callback, due: now + delay }); return timerID; },
    clearTimeout(id) { timers.delete(id); }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    localStorage: { getItem: (key) => cache.get(key) ?? null, setItem: (key, value) => cache.set(key, value),
      removeItem: (key) => cache.delete(key) },
    window: { addEventListener(name, listener) { windowEvents[name] = listener; }, innerWidth: 100, innerHeight: 100 },
    document: { getElementById: id => nodes.get(id), createTextNode: text => ({textContent:text}), visibilityState: "visible", querySelector: (selector) => nodes.get(selector.slice(1)) || null,
      createElement: element, addEventListener(name, listener) { documentEvents[name] = listener; } } });
  // The scripts share one global scope and load in the order of app.html.
  for (const file of ["session.js", "e2ee.js", "realtime-core.js", "presence.js", "notifications.js", "social.js", "app.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, file), "utf8"), context, { filename: file });
  }
  return { context, nodes, cache, timers, sockets, windowEvents, documentEvents, redirects,
    run: (code) => vm.runInContext(code, context),
    async advance(milliseconds) {
      const target = now + milliseconds;
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.due <= target).sort((a, b) => a[1].due - b[1].due)[0];
        if (!next) break;
        now = next[1].due; timers.delete(next[0]); next[1].callback();
        await new Promise(setImmediate);
      }
      now = target;
      await new Promise(setImmediate);
    } };
}

function apiResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => clone(body) };
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function frontendFixture(handler) {
  const calls = [], typing = [];
  const ui = browserFixture(async (url, options = {}) => {
    if (url.endsWith("/typing")) { typing.push(url); return apiResponse(null, 204); }
    const call = { url, method: options.method || "GET", raw: options.body,
      body: typeof options.body === "string" ? JSON.parse(options.body) : null };
    calls.push(call);
    return handler(call);
  });
  ui.context.fixtureUsers = [{ id: A, username: "alice" }, { id: B, username: "bob", contact:"friends" }];
  ui.context.fixtureThread = { id: T, kind: "group", name: "Fixture group", role: "admin", member_count: 2,
    joined_seq: 1, last_seq: 0, last_read_seq: 0, unread_count: 0 };
  ui.run(`state.sessionID = "fixture-session"; state.currentUserID = fixtureUsers[0].id;
    state.currentUsername = fixtureUsers[0].username; state.users = fixtureUsers;
    state.e2ee = { canRead: () => true, canSend: () => true,
      snapshot: () => ({ status: "ready", pending: [] }), close: async () => {} };
    state.currentCache = reconcileThreadSummary(fixtureThread); state.threadID = fixtureThread.id;
    state.currentCache.messagesLoaded = true; renderThreadHeading(); renderPeerList();`);
  return { ...ui, calls, typing, submit: () => ui.nodes.get("message-form").events.submit({ preventDefault() {} }),
    refresh: () => ui.nodes.get("refresh-users-button").events.click(),
    socketEvent(event) { ui.context.fixtureEvent = JSON.stringify(event); ui.run("handleSocketMessage(fixtureEvent)"); } };
}

function sentMessage(call, seq = 1) {
  return { id: call.body.message_id, thread_id: T, sender_id: A, seq, kind: "text", content_format: "plaintext",
    content: call.body.content, created_at: "2026-10-11T00:00:00Z" };
}

async function proposeSession(client, thread) {
  const context = { thread_id: thread.id, epoch_id: crypto.randomUUID(),
    sender_id: client.userID, recipient_id: thread.peer.id };
  const bundle = await client.request("/e2ee/bundles/" + thread.peer.id + "/claim", {
    method: "POST", body: JSON.stringify({ thread_id: thread.id }) });
  const bridge = await MiniHermesWASM.load();
  const created = bridge.call("createEpoch", { context, identity: client.account.identity, bundle });
  const backup = bridge.call("encryptEpochBackup", { vault_key: client.vaultKey, owner_id: client.userID,
    header: created.header, session_key: created.session_key });
  return { epoch_id: context.epoch_id, bootstrap: created.header, key_backup: backup.backup };
}

// This API fixture selects one fixed session per thread and immutable owner backups.
// Crypto always runs through the real Go/WASM bridge.
function server(accounts) {
  const epochs = new Map();
  const current = new Map();
  const messages = new Map();
  const claims = new Map([...accounts].map(([id, value]) => [id, [...value.public_bundle.one_time_prekeys]]));
  const log = [];
  let loseMessageReply = false;
  let failBackup = false;
  function response(record, owner) {
    return { epoch_id: record.epoch_id, thread_id: record.thread_id, sender_id: record.sender_id,
      recipient_id: record.recipient_id, bootstrap: record.bootstrap, key_backup: record.backups.get(owner) || null };
  }
  function error(status, body) { return Object.assign(new Error(body.error), { status, details: body }); }
  const request = (owner) => async (url, options = {}) => {
    const method = options.method || "GET";
    const body = options.body ? JSON.parse(options.body) : null;
    log.push({ owner, url, method, body, raw: options.body });
    if (url === "/e2ee/account") {
      const account = accounts.get(owner);
      return clone({ user_id: owner, username: account.username, kdf: account.kdf,
        public_bundle: account.public_bundle, account_vault: account.account_vault });
    }
    let match = url.match(/^\/e2ee\/bundles\/([^/]+)\/claim$/);
    if (match && method === "POST") {
      const bundle = accounts.get(match[1]).public_bundle;
      return clone({ user_id: match[1], identity_public_key: bundle.identity_public_key,
        signed_prekey: bundle.signed_prekey, one_time_prekey: claims.get(match[1]).shift() || null });
    }
    match = url.match(/^\/threads\/([^/]+)\/epochs$/);
    if (match) {
      const threadID = match[1], active = current.get(threadID) || null;
      if (method === "GET") return clone({ epochs: [...epochs.values()].filter((item) => item.thread_id === threadID)
        .map((item) => response(item, owner)), current_epoch_id: active });
      assert.deepEqual(Object.keys(body).sort(), ["bootstrap", "epoch_id", "key_backup"]);
      if (active) {
        const winner = epochs.get(active);
        if (body.epoch_id === active && winner.sender_id === owner && winner.bootstrap === body.bootstrap &&
            JSON.stringify(winner.backups.get(owner)) === JSON.stringify(body.key_backup)) {
          return clone(response(winner, owner));
        }
        throw error(409, { error: "epoch conflict", epoch: response(winner, owner) });
      }
      const header = JSON.parse(body.bootstrap);
      const record = { ...body, thread_id: threadID, sender_id: header.sender_id, recipient_id: header.recipient_id,
        backups: new Map([[owner, body.key_backup]]) };
      epochs.set(body.epoch_id, record);
      current.set(threadID, body.epoch_id);
      return clone(response(record, owner));
    }
    match = url.match(/^\/threads\/([^/]+)\/epochs\/([^/]+)\/key$/);
    if (match && method === "PUT") {
      if (failBackup) { failBackup = false; throw error(503, { error: "backup unavailable" }); }
      const record = epochs.get(match[2]);
      assert.equal(record.thread_id, match[1]);
      if (!record.backups.has(owner)) record.backups.set(owner, body.key_backup);
      return clone({ key_backup: record.backups.get(owner) });
    }
    match = url.match(/^\/threads\/([^/]+)\/messages$/);
    if (match && method === "POST") {
      if (!messages.has(body.message_id)) messages.set(body.message_id, {
        id: body.message_id, thread_id: match[1], sender_id: owner, seq: messages.size + 1, kind: "text",
        content_format: body.content_format, content: body.content, created_at: new Date().toISOString() });
      if (loseMessageReply) { loseMessageReply = false; throw new Error("response lost after commit"); }
      return clone(messages.get(body.message_id));
    }
    throw new Error("Unexpected API request: " + url);
  };
  return { request, log, epochs, messages, current,
    loseNextMessageReply() { loseMessageReply = true; }, failNextBackup() { failBackup = true; } };
}

test("fixed multi-device sessions, concurrent initialization, password recovery and exact retries", { timeout: 300000 }, async () => {
  const alice = await MiniHermesE2EEClient.createAccount("alice", "Alice portable password!");
  const bob = await MiniHermesE2EEClient.createAccount("bob", "Bob portable password!");
  const api = server(new Map([[A, alice], [B, bob]]));
  const make = async (id, account, credential = account) => {
    const client = MiniHermesE2EEClient.create({ apiURL: "https://chat.test", userID: id,
      username: account.username, vaultKey: credential.vault_key, request: api.request(id) });
    await client.start();
    assert.equal(client.canRead(), true);
    return client;
  };
  const a1 = await make(A, alice), a2 = await make(A, alice), b1 = await make(B, bob);
  const [first, reply] = await Promise.all([a1.send(toB(), "alice first"), b1.send(toA(), "bob reply")]);
  assert.equal(api.epochs.size, 1, "concurrent proposals must select one committed epoch");
  assert.equal(JSON.parse(first.content).epoch_id, JSON.parse(reply.content).epoch_id);
  const sessionID = JSON.parse(first.content).epoch_id;
  const accepted = api.log.find((item) => item.method === "POST" && item.url === "/threads/" + T + "/epochs" &&
    item.body.epoch_id === sessionID);
  const repeated = await api.request(accepted.owner)(accepted.url, { method: "POST", body: accepted.raw });
  assert.equal(repeated.epoch_id, sessionID, "an exact initialization retry must return the same session");
  assert.equal(api.epochs.size, 1);
  assert.equal((await a2.receive(toB(), { ...first, recipient_id: A })).plaintext, "alice first",
    "sender delivery target must not be mistaken for crypto recipient");
  assert.equal((await a1.receive(toB(), reply)).plaintext, "bob reply");
  assert.equal((await b1.receive(toA(), first)).plaintext, "alice first");
  const claimsBefore = api.log.filter((item) => item.url.endsWith("/claim")).length;
  const concurrent = await Promise.all([a1.send(toB(), "from device one"), a2.send(toB(), "from device two")]);
  assert.equal(new Set(concurrent.map((item) => item.id)).size, 2);
  assert.equal(api.log.filter((item) => item.url.endsWith("/claim")).length, claimsBefore,
    "messages in an existing epoch must not claim prekeys or repeat X3DH");

  const offline = await a1.send(toB(OFFLINE), "recipient has not opened this thread");
  const offlineEpoch = api.epochs.get(JSON.parse(offline.content).epoch_id);
  assert.equal(offlineEpoch.backups.has(B), false);
  localStorage.clear(); // Fresh profile / ended private-browsing session.
  const restoredBob = await MiniHermesE2EEClient.deriveCredentials("bob", "Bob portable password!", bob.kdf);
  const bFresh = await make(B, bob, restoredBob);
  api.failNextBackup();
  assert.equal((await bFresh.receive(toA(OFFLINE), offline)).status, "error",
    "recipient must not accept SK before its backup is durably acknowledged");
  assert.equal((await bFresh.receive(toA(OFFLINE), offline)).plaintext, "recipient has not opened this thread");
  assert.equal(offlineEpoch.backups.has(B), true);

  const competing = await proposeSession(b1, toA());
  await assert.rejects(() => api.request(B)("/threads/" + T + "/epochs", {
    method: "POST", body: JSON.stringify(competing) }),
  (error) => error.status === 409 && error.details.epoch.epoch_id === sessionID);
  assert.equal(api.epochs.size, 2, "an initialized direct thread must refuse a different session proposal");
  const continued = await b1.send(toA(), "same session message");
  assert.equal(JSON.parse(continued.content).epoch_id, sessionID);
  localStorage.clear();
  const restoredAlice = await MiniHermesE2EEClient.deriveCredentials("alice", "Alice portable password!", alice.kdf);
  const aFresh = await make(A, alice, restoredAlice);
  assert.equal((await aFresh.receive(toB(), first)).plaintext, "alice first", "sent history survives an empty profile");
  assert.equal((await aFresh.receive(toB(), reply)).plaintext, "bob reply", "received history survives an empty profile");
  assert.equal((await aFresh.receive(toB(), continued)).plaintext, "same session message");
  assert.equal((await aFresh.receive(toB(OFFLINE), offline)).plaintext, "recipient has not opened this thread");
  assert.equal(bFresh.account.one_time_prekeys.length, 20, "immutable archived private OPKs must remain recoverable");
  const claimsAfterRestore = api.log.filter((item) => item.url.endsWith("/claim")).length;
  const resumed = await aFresh.send(toB(), "fresh device keeps the session");
  assert.equal(JSON.parse(resumed.content).epoch_id, sessionID);
  assert.equal((await bFresh.receive(toA(), resumed)).plaintext, "fresh device keeps the session");
  assert.equal(api.log.filter((item) => item.url.endsWith("/claim")).length, claimsAfterRestore,
    "fresh devices must restore the fixed session without another prekey claim");
  assert.equal(api.current.get(T), sessionID);

  api.loseNextMessageReply();
  await assert.rejects(() => a2.send(toB(), "retry unchanged"), /response lost/);
  const pending = a2.snapshot().pending[0];
  const original = api.log.filter((item) => item.body?.message_id === pending.message_id).at(-1).raw;
  const retried = await a2.retry(pending.message_id);
  assert.equal(retried.id, pending.message_id);
  assert.equal(api.log.filter((item) => item.body?.message_id === pending.message_id).at(-1).raw, original);
  assert.equal(a2.snapshot().pending.length, 0);
  assert.equal((await bFresh.receive(toA(), retried)).plaintext, "retry unchanged");
  const corrupted = { ...retried, content: retried.content.replace(/ciphertext":"./, 'ciphertext":"!') };
  assert.equal((await bFresh.receive(toA(), corrupted)).status, "error");
  assert.equal(JSON.stringify(api.log).includes("Alice portable password!"), false);
  assert.equal(JSON.stringify(api.log).includes(alice.vault_key), false);
  assert.equal(JSON.stringify(api.log).includes(a1.account.identity.private_key), false);
  await Promise.all([a1, a2, b1, bFresh, aFresh].map((client) => client.close()));
});

test("UI registration/login never send password, reload recovers the vault, groups remain plaintext", { timeout: 300000 }, async () => {
  const password = "One password for ui account!";
  const userID = crypto.randomUUID();
  const groupID = crypto.randomUUID();
  const logs = [], groupMessages = [];
  let registered;
  const jwt = "header.payload.signature";
  const group = { id: groupID, kind: "group", name: "UI group", role: "admin", member_count: 2,
    joined_seq: 1, last_seq: 0, last_read_seq: 0, unread_count: 0 };
  async function fetchAPI(url, options = {}) {
    const body = options.body ? JSON.parse(options.body) : null;
    logs.push({ url, method: options.method || "GET", body });
    assert.equal(options.headers.get("Authorization"), null, "the browser authenticates with its cookie");
    const ok = (data, status = 200) => ({ ok: true, status, json: async () => clone(data) });
    if (url === "/auth/register") {
      assert.deepEqual(Object.keys(body).sort(), ["account_vault", "auth_credential", "kdf", "public_bundle", "username"]);
      registered = body;
      return ok({ id: userID, username: body.username }, 201);
    }
    if (url.startsWith("/auth/params?")) return ok({ username: registered.username, kdf: registered.kdf });
    if (url === "/auth/login") {
      assert.deepEqual(Object.keys(body).sort(), ["auth_credential", "username"]);
      if (body.auth_credential !== registered.auth_credential) {
        return { ok: false, status: 401, json: async () => ({ error: "invalid credentials" }) };
      }
      return ok({ access_token: jwt, token_type: "Bearer", user_id: userID });
    }
    assert.equal(options.headers.get("X-Session-User"), userID);
    if (url === "/auth/logout") return ok(null, 204);
    if (url === "/users") return ok([{ id: userID, username: registered.username }, { id: B, username: "bob", contact:"friends" }]);
    if (url === "/e2ee/account") return ok({ ...registered, auth_credential: undefined, user_id: userID });
    if (url === "/threads") return ok([group]);
    if (url === "/auth/ws-ticket") return ok({ ws_url: "wss://chat.test/ws", ticket: "test-ticket" });
    if (url.startsWith("/threads/" + groupID + "/messages?")) return ok({ messages: groupMessages, next_cursor: null });
    if (url === "/threads/" + groupID + "/messages") {
      assert.equal(body.content_format, undefined);
      const message = { id: body.message_id, thread_id: groupID, sender_id: userID, seq: groupMessages.length + 1,
        kind: "text", content_format: "plaintext", content: body.content, created_at: new Date().toISOString() };
      groupMessages.push(message);
      group.last_seq = message.seq;
      return ok(message);
    }
    throw new Error("Unexpected UI request: " + url);
  }
  function browser(cache = new Map()) {
    return browserFixture(fetchAPI, cache);
  }
  const first = browser();
  first.nodes.get("register-username").value = " Ui_User ";
  first.nodes.get("register-password").value = password;
  await first.nodes.get("register-form").events.submit({ preventDefault() {} });
  assert.equal(first.run("state.e2ee?.canRead()"), true);
  assert.equal(first.nodes.get("chat-view").hidden, false);
  assert.equal(first.nodes.get("register-password").value, "");
  assert.equal(registered.username, "ui_user");
  const saved = JSON.parse(first.cache.get("mini-hermes.session"));
  assert.equal(saved.userID, userID);
  assert.equal(saved.vaultKey, first.run("state.vaultKey"));
  assert.equal([...first.cache.values()].some((value) => value.includes(password) || value.includes(jwt)), false,
    "neither the password nor the login token may be stored where scripts can read it");
  first.context.groupID = groupID;
  await first.run("openThread(groupID)");
  first.nodes.get("content").value = "group stays plaintext";
  await first.nodes.get("message-form").events.submit({ preventDefault() {} });
  assert.equal(groupMessages[0].content, "group stays plaintext");
  assert.equal(first.run("state.currentCache.pendingSend"), null);

  const reloadLogs = logs.length;
  const reload = browser(new Map(first.cache));
  while (reload.run("state.authBusy")) await new Promise(setImmediate);
  assert.equal(reload.run("state.e2ee?.canRead()"), true);
  assert.equal(logs.slice(reloadLogs).some((item) => item.url === "/e2ee/account"), true);
  assert.equal(logs.slice(reloadLogs).some((item) => item.url === "/auth/login"), false);
  assert.equal(logs.slice(reloadLogs).some((item) => item.url === "/auth/register"), false);

  const fresh = browser(); // No token, key, IndexedDB or prior tab required.
  fresh.nodes.get("login-username").value = "ui_user";
  fresh.nodes.get("login-password").value = "wrong password";
  await fresh.nodes.get("login-form").events.submit({ preventDefault() {} });
  assert.equal(fresh.run("state.e2ee"), null);
  assert.equal(fresh.nodes.get("chat-view").hidden, true);
  fresh.nodes.get("login-password").value = password;
  await fresh.nodes.get("login-form").events.submit({ preventDefault() {} });
  assert.equal(fresh.run("state.e2ee.canRead()"), true);
  assert.equal(fresh.nodes.get("login-password").value, "");
  assert.equal(fresh.run("state.e2ee.fingerprint"), first.run("state.e2ee.fingerprint"));
  assert.equal(JSON.stringify(logs).includes(password), false);
  assert.equal(JSON.stringify(logs).includes(first.run("state.vaultKey")), false);
  assert.equal(first.run("state.currentCache.messages.get(1).content"), "group stays plaintext");
  for (const instance of [first, reload, fresh]) {
    await instance.nodes.get("logout-button").events.click();
    assert.equal(logs.at(-1).url, "/auth/logout");
    assert.equal(instance.run("state.sessionID"), "");
    assert.equal(instance.cache.has("mini-hermes.session"), false);
    assert.equal(instance.redirects.at(-1), "/login?logged_out=1");
  }
});

test("group validation precedes UUID/pending and uses Go whitespace and Unicode code points", async () => {
  const ui = frontendFixture((call) => apiResponse(sentMessage(call)));
  let generated = 0;
  ui.context.crypto = { randomUUID() { generated += 1; return crypto.randomUUID(); } };
  for (const content of ["", "  \t\r\n  ", "\u0085\u00a0\u3000", "hello\0world", "🙂".repeat(1001)]) {
    ui.nodes.get("content").value = content;
    await ui.submit();
    assert.equal(ui.run("state.currentCache.pendingSend"), null);
    assert.equal(ui.calls.length, 0);
    assert.equal(generated, 0, "invalid content must not allocate a request UUID");
    assert.equal(ui.nodes.get("content").value, content);
    assert.equal(ui.nodes.get("send-button").textContent, "Gửi");
    assert.doesNotMatch(ui.nodes.get("error").textContent, /Gửi lại/);
  }
  const content = "\u0085 " + "🙂".repeat(1000) + " \u3000";
  ui.nodes.get("content").value = content;
  ui.nodes.get("content").events.input();
  assert.equal(ui.nodes.get("error").textContent, "");
  await ui.submit();
  assert.equal(generated, 1);
  assert.equal(ui.calls[0].body.content, content, "validation must preserve the original send body");
  assert.equal(ui.nodes.get("content").maxLength, undefined, "HTML UTF-16 maxlength must not truncate 1000 astral points");
  assert.equal(ui.run('validMessageText("\\ufeff")'), true, "Go TrimSpace preserves U+FEFF");
});

test("definite 400/413 rejection releases pending, preserves edited draft, and permits a new UUID", async () => {
  for (const status of [400, 413]) {
    const first = deferred();
    const ui = frontendFixture((call) => ui.calls.length === 1 ? first.promise : apiResponse(sentMessage(call)));
    ui.nodes.get("content").value = "first body";
    const sending = ui.submit();
    const pending = ui.run("state.currentCache.pendingSend");
    ui.nodes.get("content").value = "edited while waiting";
    ui.nodes.get("content").events.input();
    first.resolve(apiResponse({ error: "invalid content" }, status));
    await sending;
    assert.equal(ui.run("state.currentCache.pendingSend"), null);
    assert.equal(ui.nodes.get("content").value, "edited while waiting");
    assert.equal(ui.run("state.currentCache.draftContent"), "edited while waiting");
    assert.equal(ui.nodes.get("send-button").textContent, "Gửi");
    assert.equal(ui.nodes.get("send-button").disabled, false);
    assert.doesNotMatch(ui.nodes.get("error").textContent, /Gửi lại|nội dung cũ|chưa được xác nhận/);
    await ui.submit();
    assert.equal(ui.calls.length, 2, "definite rejection must not automatically retry");
    assert.notEqual(ui.calls[1].body.message_id, pending.messageID);
    assert.equal(ui.calls[1].body.content, "edited while waiting");
    assert.equal(ui.run("state.currentCache.pendingSend"), null);
  }
});

test("network errors, timeouts and 503 retain the exact group UUID and body on every retry", async () => {
  for (const failure of [new Error("connection lost"), Object.assign(new Error("timeout"), { name: "TimeoutError" }), 503]) {
    const ui = frontendFixture((call) => {
      if (ui.calls.length <= 2) {
        if (failure === 503) return apiResponse({ error: "publish unavailable" }, 503);
        throw failure;
      }
      return apiResponse(sentMessage(call));
    });
    const original = " \u0085retry unchanged 🙂\u3000 ";
    ui.nodes.get("content").value = original;
    await ui.submit();
    const pending = ui.run("state.currentCache.pendingSend");
    assert.ok(pending);
    assert.equal(pending.inFlight, false);
    assert.equal(pending.content, original);
    assert.equal(ui.calls.length, 2);
    assert.equal(ui.calls[0].raw, ui.calls[1].raw);
    assert.equal(ui.nodes.get("send-button").textContent, "Gửi lại");
    ui.nodes.get("content").value = "different draft";
    ui.nodes.get("content").events.input();
    await ui.submit();
    assert.equal(ui.calls.length, 2, "an uncertain send may not be replaced with edited content");
    ui.nodes.get("content").value = original;
    ui.nodes.get("content").events.input();
    await ui.submit();
    assert.equal(ui.calls[2].raw, ui.calls[0].raw);
    assert.equal(ui.calls[2].body.message_id, pending.messageID);
    assert.equal(ui.run("state.currentCache.pendingSend"), null);
  }
});

test("a definite rejection clears only the pending belonging to that request", async () => {
  const reply = deferred();
  const ui = frontendFixture(() => reply.promise);
  ui.nodes.get("content").value = "old pending";
  const sending = ui.submit();
  ui.run(`state.currentCache.pendingSend = { messageID: "replacement", content: "new pending", inFlight: false };
    state.currentCache.draftContent = "new pending"; contentInput.value = "new pending";`);
  const replacement = ui.run("state.currentCache.pendingSend");
  reply.resolve(apiResponse({ error: "request rejected" }, 400));
  await sending;
  assert.equal(ui.run("state.currentCache.pendingSend"), replacement);
  assert.equal(ui.nodes.get("content").value, "new pending");
  assert.equal(ui.nodes.get("send-button").textContent, "Gửi lại");
});

test("old send responses preserve another conversation and a replacement account session", async () => {
  for (const status of [200, 400, 413, 401]) {
    const reply = deferred();
    const ui = frontendFixture(() => reply.promise);
    ui.nodes.get("content").value = "old request";
    const sending = ui.submit();
    ui.context.otherThreadID = OFFLINE;
    ui.run(`const other = reconcileThreadSummary({ ...fixtureThread, id: otherThreadID, name: "Other" });
      other.messagesLoaded = true; other.pendingSend = { messageID: "other-pending", content: "other draft", inFlight: false };
      other.draftContent = "other draft"; state.currentCache = other; state.threadID = other.threadID;
      state.conversationVersion += 1; contentInput.value = other.draftContent; renderThreadHeading(); showError("other error");`);
    reply.resolve(status === 200 ? apiResponse(sentMessage(ui.calls[0])) : apiResponse({ error: "old error" }, status));
    await sending;
    if (status === 401) {
      assert.equal(ui.run("state.sessionID"), "", "a current-session 401 must retain the existing logout behavior");
    } else {
      assert.equal(ui.nodes.get("content").value, "other draft");
      assert.equal(ui.nodes.get("error").textContent, "other error");
      assert.equal(ui.run("state.currentCache.pendingSend.messageID"), "other-pending");
      assert.equal(ui.run("state.currentCache.messages.size"), 0);
      assert.equal(ui.run("state.currentCache.summary.last_seq"), 0);
    }

    const oldReply = deferred();
    const switched = frontendFixture(() => oldReply.promise);
    switched.nodes.get("content").value = "account A request";
    const oldSending = switched.submit();
    switched.run(`clearSession(); state.sessionID = "new-account-session"; state.currentUserID = "${B}";
      state.currentUsername = "bob"; state.currentCache = reconcileThreadSummary({ ...fixtureThread });
      state.currentCache.messagesLoaded = true; state.threadID = fixtureThread.id;
      state.currentCache.pendingSend = { messageID: "new-account-pending", content: "account B draft", inFlight: false };
      contentInput.value = "account B draft"; renderThreadHeading(); showError("account B error");`);
    oldReply.resolve(status === 200 ? apiResponse(sentMessage(switched.calls[0])) : apiResponse({ error: "old error" }, status));
    await oldSending;
    assert.equal(switched.run("state.sessionID"), "new-account-session");
    assert.equal(switched.nodes.get("content").value, "account B draft");
    assert.equal(switched.nodes.get("error").textContent, "account B error");
    assert.equal(switched.run("state.currentCache.pendingSend.messageID"), "new-account-pending");
    assert.equal(switched.run("state.currentCache.messages.size"), 0);
    assert.equal(switched.run("state.currentCache.summary.last_seq"), 0);
  }
});

test("403 refreshes permissions and 409 preserves the existing uncertain pending behavior", async () => {
  for (const status of [403, 409]) {
    const ui = frontendFixture((call) => call.url === "/threads" ? apiResponse([ui.context.fixtureThread])
      : apiResponse({ error: "send refused" }, status));
    ui.nodes.get("content").value = "keep request";
    await ui.submit();
    assert.ok(ui.run("state.currentCache.pendingSend"));
    assert.equal(ui.nodes.get("send-button").textContent, "Gửi lại");
    assert.equal(ui.calls.filter((call) => call.method === "POST").length, 1);
    assert.equal(ui.calls.filter((call) => call.url === "/threads").length, status === 403 ? 1 : 0);
  }
});

test("thread.updated validates recipient/thread, debounces summary refresh and never creates a message", async () => {
  const ui = frontendFixture((call) => {
    assert.equal(call.url, "/threads", "read notifications may only request summaries when history is complete");
    return apiResponse([{ ...ui.context.fixtureThread, last_seq: 5, last_read_seq: 5, unread_count: 0 }]);
  });
  ui.run("state.currentCache.syncedSeq = 5; state.currentCache.summary.last_seq = 5; state.currentCache.summary.unread_count = 3;");
  for (const event of [null, {}, { type: "heartbeat" }, { type: "thread.updated", thread_id: T, recipient_id: B },
    { type: "thread.updated", thread_id: "bad-thread", recipient_id: A },
    { type: "thread.updated", thread_id: "00000000-0000-0000-0000-000000000000", recipient_id: A },
    { type: "thread.updated", thread_id: 1, recipient_id: A }, { type: "thread.updated", thread_id: T }]) ui.socketEvent(event);
  await ui.advance(1000);
  assert.equal(ui.calls.length, 0);
  assert.equal(ui.timers.size, 0);
  for (let index = 0; index < 5; index += 1) ui.socketEvent({ type: "thread.updated", thread_id: T, recipient_id: A });
  assert.equal(ui.run("state.currentCache.summary.unread_count"), 3, "the notification must not invent counters");
  assert.equal(ui.run("state.currentCache.lastReadSeq"), 0);
  assert.equal(ui.run("state.currentCache.messages.size"), 0);
  assert.equal(ui.run("state.currentCache.summary.last_seq"), 5);
  await ui.advance(749);
  assert.equal(ui.calls.length, 0);
  await ui.advance(1);
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.run("state.currentCache.lastReadSeq"), 5);
  assert.equal(ui.run("state.currentCache.summary.unread_count"), 0);
  assert.equal(ui.run("state.currentCache.messages.size"), 0);
  assert.equal(ui.run("state.currentCache.messageIDs.size"), 0);
  assert.equal(ui.run("state.currentCache.eventMessages.size"), 0);
  assert.equal(ui.run("state.currentCache.syncedSeq"), 5);
  ui.socketEvent({ type: "heartbeat" });
  await ui.advance(10000);
  assert.equal(ui.calls.length, 1, "idle and heartbeat frames may not add polling");
  ui.socketEvent({ type: "message.created", thread_id: T, recipient_id: A, message_id: crypto.randomUUID(),
    sender_id: B, seq: 6, kind: "text", content_format: "plaintext", content: "ordinary message",
    created_at: "2026-10-11T00:00:00Z" });
  assert.equal(ui.run("state.currentCache.messages.size"), 1, "message.created must retain normal dispatch");
  assert.equal(ui.run("state.currentCache.summary.last_seq"), 6);
  assert.equal(ui.run("state.currentCache.syncedSeq"), 6);
  assert.equal(ui.run("state.currentCache.summary.unread_count"), 1);
});

test("a queued read notification cannot refresh a replacement login session", async () => {
  const ui = frontendFixture(() => { throw new Error("old session must not refresh"); });
  ui.socketEvent({ type: "thread.updated", thread_id: T, recipient_id: A });
  ui.run(`clearSession(); state.sessionID = "replacement-session"; state.currentUserID = "${B}";`);
  await ui.advance(750);
  assert.equal(ui.calls.length, 0);
});

test("recall tombstones win both before and after a delayed message event", () => {
  const ui = frontendFixture(async () => apiResponse({}));
  const first = { type: "message.created", recipient_id: A, message_id: crypto.randomUUID(),
    thread_id: T, sender_id: A, seq: 1, kind: "text", content_format: "plaintext",
    content: "must disappear", created_at: "2026-10-19T10:00:00Z" };
  ui.socketEvent(first);
  ui.socketEvent({ type: "message.recalled", recipient_id: A, event_id: crypto.randomUUID(),
    change_seq: 1, message_id: first.message_id, thread_id: T, sender_id: A,
    recalled_at: "2026-10-19T10:01:00Z" });
  ui.context.fixtureMessageID = first.message_id;
  assert.equal(ui.run(`(() => { const seq = state.currentCache.messageIDs.get(fixtureMessageID);
    const message = state.currentCache.messages.get(seq); return JSON.stringify([message.content, message.recalled_at, state.recallCursor]); })()`),
  JSON.stringify(["", "2026-10-19T10:01:00Z", 1]));

  const delayedID = crypto.randomUUID();
  ui.socketEvent({ type: "message.recalled", recipient_id: A, event_id: crypto.randomUUID(),
    change_seq: 2, message_id: delayedID, thread_id: T, sender_id: B,
    recalled_at: "2026-10-19T10:02:00Z" });
  ui.socketEvent({ type: "message.created", recipient_id: A, message_id: delayedID,
    thread_id: T, sender_id: B, seq: 2, kind: "text", content_format: "plaintext",
    content: "late payload", created_at: "2026-10-19T10:00:30Z" });
  ui.context.fixtureMessageID = delayedID;
  assert.equal(ui.run(`(() => { const seq = state.currentCache.messageIDs.get(fixtureMessageID);
    const message = state.currentCache.messages.get(seq); return JSON.stringify([message.content, message.recalled_at,
      state.currentCache.summary.last_message.content, state.currentCache.summary.last_message.recalled_at]); })()`),
  JSON.stringify(["", "2026-10-19T10:02:00Z", "", "2026-10-19T10:02:00Z"]));
});

test("read summaries update peer read markers and cannot overwrite a newer local read", async () => {
  let summary;
  const ui = frontendFixture(() => apiResponse([summary]));
  ui.run(`state.currentCache.summary = { ...fixtureThread, kind: "direct", peer: fixtureUsers[1], last_seq: 5 };
    state.currentCache.syncedSeq = 5; state.currentCache.lastReadSeq = 5;
    state.currentCache.peerLastReadSeq = 2;`);
  summary = { ...ui.context.fixtureThread, kind: "direct", peer: { id: B, username: "bob", contact:"friends" }, last_seq: 5,
    last_read_seq: 3, peer_last_read_seq: 4, unread_count: 2 };
  ui.socketEvent({ type: "thread.updated", thread_id: T, recipient_id: A });
  await ui.advance(750);
  assert.equal(ui.run("state.currentCache.lastReadSeq"), 5);
  assert.equal(ui.run("state.currentCache.summary.unread_count"), 0);
  assert.equal(ui.run("state.currentCache.peerLastReadSeq"), 4);
  summary.peer_last_read_seq = 1;
  ui.socketEvent({ type: "thread.updated", thread_id: T, recipient_id: A });
  await ui.advance(750);
  assert.equal(ui.run("state.currentCache.peerLastReadSeq"), 4);
  assert.equal(ui.calls.length, 2);
});

test("refresh users adds accounts, preserves group/member choices and conversation/E2EE state", async () => {
  const refreshed = [{ id: A, username: "alice" }, { id: B, username: "bob", contact:"friends" }, { id: OFFLINE, username: "new account", inbox:"accepted" }];
  const second = deferred();
  const ui = frontendFixture((call) => {
    assert.equal(call.url, "/users");
    return ui.calls.length === 2 ? second.promise : apiResponse(refreshed);
  });
  await ui.run("loadUsers()");
  ui.nodes.get("group-users").querySelectorAll("*").find((node) => node.tag === "input" && node.value === B).checked = true;
  ui.nodes.get("group-name").value = "unfinished group";
  ui.nodes.get("members-panel").hidden = false;
  ui.run(`state.currentCache.members = [fixtureUsers[0]]; state.currentCache.membersDirty = false;
    state.currentCache.pendingSend = { messageID: "preserved-pending", content: "preserved draft", inFlight: false };
    state.currentCache.draftContent = "preserved draft"; contentInput.value = "preserved draft";
    renderMembers(state.currentCache);`);
  ui.nodes.get("add-member-user").value = B;
  const cache = ui.run("state.currentCache"), client = ui.run("state.e2ee"), pending = cache.pendingSend;
  ui.run('MiniHermesE2EEClient.create = () => { throw new Error("user refresh must not restart E2EE"); };');
  const refresh = ui.refresh();
  assert.equal(ui.nodes.get("refresh-users-button").disabled, true);
  await ui.refresh();
  assert.equal(ui.calls.length, 2, "concurrent clicks must not create more user requests");
  second.resolve(apiResponse([...refreshed, { id: "55555555-5555-4555-8555-555555555555", username: "latest account" }]));
  await refresh;
  assert.equal(ui.nodes.get("refresh-users-button").disabled, false);
  assert.equal(ui.nodes.get("peer-list").children.some((button) => button.children[1]?.textContent === "latest account"), true);
  assert.equal(ui.nodes.get("group-users").querySelectorAll("input:checked")[0].value, B);
  assert.equal(ui.nodes.get("add-member-user").value, B);
  assert.equal(ui.nodes.get("add-member-user").options.some((option) => option.textContent === "latest account"), false);
  assert.equal(ui.nodes.get("group-name").value, "unfinished group");
  assert.equal(ui.nodes.get("content").value, "preserved draft");
  assert.equal(ui.run("state.currentCache"), cache);
  assert.equal(ui.run("state.currentCache.pendingSend"), pending);
  assert.equal(ui.run("state.e2ee"), client);
  assert.equal(ui.run("state.threadID"), T);
  assert.equal(ui.calls.every((call) => call.url === "/users"), true);
  const html = fs.readFileSync(path.join(__dirname, "app.html"), "utf8");
  assert.ok(html.includes('id="refresh-users-button"') && html.includes('id="refresh-users-button" type="button" hidden'),
    "the automatic user refresh control keeps a hidden retry target");
});

test("refresh remains available without peers and drops choices for removed users", async () => {
  let users = [{ id: A, username: "alice" }];
  const ui = frontendFixture(() => apiResponse(users));
  await ui.run("loadUsers()");
  assert.equal(ui.nodes.get("new-direct-section").hidden, true);
  assert.equal(ui.nodes.get("refresh-users-button").disabled, false);
  users = [...users, { id: B, username: "bob", contact:"friends" }];
  await ui.refresh();
  assert.equal(ui.nodes.get("new-direct-section").hidden, false);
  assert.equal(ui.nodes.get("peer-list").children[0].children[1].textContent, "bob");
  ui.nodes.get("group-users").querySelectorAll("*").find((node) => node.tag === "input").checked = true;
  ui.nodes.get("members-panel").hidden = false;
  ui.run("state.currentCache.members = [fixtureUsers[0]]; renderMembers(state.currentCache);");
  ui.nodes.get("add-member-user").value = B;
  users = [{ id: A, username: "alice" }, { id: OFFLINE, username: "replacement peer", inbox:"accepted" }];
  await ui.refresh();
  assert.equal(ui.nodes.get("group-users").querySelectorAll("input:checked").length, 0);
  assert.equal(ui.nodes.get("add-member-user").value, OFFLINE);
  assert.equal(ui.nodes.get("add-member-user").options.some((option) => option.value === B), false);
  assert.equal(ui.calls.every((call) => call.url === "/users"), true);
});

test("user refresh errors restore its button and obsolete responses cannot change a new session", async () => {
  const failure = frontendFixture(() => apiResponse({ error: "users unavailable" }, 503));
  await failure.refresh();
  assert.equal(failure.nodes.get("refresh-users-button").disabled, false);
  assert.equal(failure.run("state.usersRequest"), null);

  const old = deferred(), fresh = deferred();
  const ui = frontendFixture(() => ui.calls.length === 1 ? old.promise : fresh.promise);
  const oldRequest = ui.refresh();
  ui.run(`clearSession(); state.sessionID = "new-user-session"; state.currentUserID = "${B}";
    state.currentUsername = "bob"; state.users = [{ id: "${B}", username: "bob" }];`);
  assert.equal(ui.nodes.get("refresh-users-button").disabled, false);
  const newRequest = ui.refresh();
  old.resolve(apiResponse([{ id: A, username: "old alice" }]));
  await oldRequest;
  assert.equal(ui.nodes.get("refresh-users-button").disabled, true,
    "old completion may not enable the button during the new session's active refresh");
  assert.equal(ui.run("state.currentUsername"), "bob");
  assert.equal(ui.run("state.users[0].id"), B);
  fresh.resolve(apiResponse([{ id: B, username: "new bob" }, { id: OFFLINE, username: "new peer" }]));
  await newRequest;
  assert.equal(ui.nodes.get("refresh-users-button").disabled, false);
  assert.equal(ui.run("state.currentUsername"), "new bob");
  assert.equal(ui.nodes.get("peer-list").children[0].children[1].textContent, "new peer");
});

test("stranger inbox, disabled composer and blocked identities follow the current viewer", () => {
  const ui=frontendFixture(() => { throw new Error("unexpected API request"); });
  ui.run(`state.currentCache.summary = { ...fixtureThread, kind:"direct", peer:{id:fixtureUsers[1].id, username:"bob"} };
    state.users[1].contact="none"; state.users[1].inbox="incoming"; renderThreadHeading(); renderPeerList();`);
  assert.equal(ui.nodes.get("content").disabled,true);
  assert.equal(ui.nodes.get("direct-thread-list").children[0].tag,"p");
  ui.run('state.conversationFilter="requests"; renderPeerList()');
  assert.equal(ui.nodes.get("direct-thread-list").children[0].tag,"button");
  ui.run('state.users[1].inbox="accepted"; renderThreadHeading()');
  assert.equal(ui.nodes.get("content").disabled,false);
  ui.run('state.users[1].contact="blocked"; renderThreadHeading()');
  assert.equal(ui.nodes.get("content").disabled,true);
  assert.ok(ui.nodes.get("contact-status").children.some(item=>item.textContent==="Bỏ chặn"));
  ui.run('state.users[1].contact="deleted"; renderThreadHeading()');
  assert.ok(ui.nodes.get("contact-status").children.some(item=>item.textContent.includes("Tài khoản này đã xóa")));
});

test("presence validates complete frames, applies consecutive deltas and ignores stale snapshots", async () => {
  const ui = frontendFixture(() => { throw new Error("presence must not request REST data"); });
  const snapshot = (revision, ids) => ({ type: "presence.snapshot", revision, online_user_ids: ids });
  const changed = (revision, online, user_id = B) => ({ type: "presence.changed", revision, user_id, online });
  assert.equal(ui.run(`presenceForUser("${B}")`), "unknown");
  ui.socketEvent(changed(1, true));
  assert.equal(ui.run("state.presenceReady"), false, "delta before snapshot is ignored");
  for (const event of [snapshot(-1, [B]), snapshot(1.1, [B]), snapshot("1", [B]),
    snapshot(Number.MAX_SAFE_INTEGER + 1, [B]), snapshot(1, null), snapshot(1, {}),
    snapshot(1, [B, "bad-id"]), snapshot(1, [B, "00000000-0000-0000-0000-000000000000"])]) {
    ui.socketEvent(event);
    assert.equal(ui.run("state.presenceReady"), false);
    assert.equal(ui.run("state.onlineUserIDs.size"), 0, "invalid snapshot must never be applied partially");
  }
  ui.socketEvent(snapshot(10, [A, B, B.toUpperCase()]));
  assert.equal(ui.run("state.onlineUserIDs.size"), 2);
  assert.equal(ui.run(`presenceForUser("${B}")`), "online");
  assert.equal(ui.run(`presenceForUser("${OFFLINE}")`), "offline");
  for (const event of [changed(11, "false"), changed(11, 0), changed(11, false, "bad-id"),
    changed(11, false, "00000000-0000-0000-0000-000000000000"), changed(-1, false),
    changed(11.1, false), changed("11", false), changed(Number.MAX_SAFE_INTEGER + 1, false),
    snapshot(12, [A, "bad-id"])]) ui.socketEvent(event);
  assert.equal(ui.run("state.presenceRevision"), 10);
  assert.equal(ui.run(`presenceForUser("${B}")`), "online");
  ui.socketEvent(changed(11, false));
  ui.socketEvent(changed(11, true));
  ui.socketEvent(changed(9, true));
  ui.socketEvent(snapshot(10, [B]));
  ui.socketEvent(snapshot(11, [B]));
  assert.equal(ui.run("state.presenceRevision"), 11);
  assert.equal(ui.run(`presenceForUser("${B}")`), "offline");
  ui.socketEvent(changed(12, true));
  assert.equal(ui.run(`presenceForUser("${B}")`), "online");
  ui.socketEvent(snapshot(13, []));
  assert.equal(ui.run("state.onlineUserIDs.size"), 0, "snapshot replaces the entire online set");
  assert.equal(ui.calls.length, 0);
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.run("state.currentCache.messages.size + state.currentCache.eventMessages.size"), 0);
  assert.equal(ui.run("state.currentCache.summary.unread_count"), 0);
  assert.equal([...ui.cache.keys()].some((key) => /presence|online/i.test(key)), false);
});

test("presence updates all four UI locations in place and preserves forms, read state and E2EE", async () => {
  const ui = frontendFixture(() => { throw new Error("presence must not request REST data"); });
  ui.context.fixtureDirect = { id: "55555555-5555-4555-8555-555555555555", kind: "direct",
    peer: { id: B, username: "bob" }, last_seq: 3, unread_count: 2 };
  ui.nodes.get("members-panel").hidden = false;
  ui.run(`state.users.push({ id: "${OFFLINE}", username: "carol" });
    state.currentCache.members = fixtureUsers; state.currentCache.lastReadSeq = 2;
    state.currentCache.syncedSeq = 3; state.currentCache.pendingReadSeq = 2;
    state.currentCache.draftContent = "saved draft"; contentInput.value = "unfinished draft";
    reconcileThreadSummary(fixtureDirect); renderPeerList(); renderMembers(state.currentCache);
    const choice = document.createElement("input"); choice.type = "checkbox"; choice.value = "${B}";
    choice.checked = true; groupUsers.append(choice);`);
  ui.nodes.get("group-name").value = "unfinished group";
  ui.nodes.get("add-member-user").value = OFFLINE;
  ui.nodes.get("history").scrollTop = 23;
  const cache = ui.run("state.currentCache"), client = ui.run("state.e2ee");
  const directButton = ui.nodes.get("direct-thread-list").children.find((item) => item.querySelectorAll("[data-presence-user-id]").length);
  const newPeerButton = ui.nodes.get("peer-list").children[0];
  const memberRows = [...ui.nodes.get("member-list").children];
  const memberOptions = [...ui.nodes.get("add-member-user").options];
  const directLabel = directButton.querySelectorAll("[data-presence-user-id]")[0];
  const newPeerLabel = newPeerButton.querySelectorAll("[data-presence-user-id]")[0];
  const memberLabels = ui.nodes.get("member-list").querySelectorAll("[data-presence-user-id]");
  assert.equal(directLabel.textContent, "Chưa xác định");
  assert.equal(ui.nodes.get("peer-presence").hidden, true, "group heading has no peer presence");
  ui.socketEvent({ type: "presence.snapshot", revision: 1, online_user_ids: [A, B] });
  assert.equal(directLabel.textContent, "Trực tuyến");
  assert.equal(newPeerLabel.textContent, "Ngoại tuyến");
  assert.equal(memberLabels.find((label) => label.dataset.presenceUserId === B).textContent, "Trực tuyến");
  ui.socketEvent({ type: "presence.changed", revision: 2, user_id: B, online: false });
  assert.equal(directLabel.textContent, "Ngoại tuyến");
  assert.equal(memberLabels.find((label) => label.dataset.presenceUserId === B).textContent, "Ngoại tuyến");
  assert.equal(ui.nodes.get("direct-thread-list").children.includes(directButton), true);
  assert.equal(ui.nodes.get("peer-list").children[0], newPeerButton);
  assert.deepEqual(ui.nodes.get("member-list").children, memberRows);
  assert.deepEqual(ui.nodes.get("add-member-user").options, memberOptions);
  assert.equal(ui.nodes.get("add-member-user").value, OFFLINE);
  assert.equal(ui.nodes.get("group-users").querySelectorAll("input:checked")[0].value, B);
  assert.equal(ui.nodes.get("group-name").value, "unfinished group");
  assert.equal(ui.nodes.get("content").value, "unfinished draft");
  assert.equal(cache.draftContent, "saved draft");
  assert.equal(ui.run("state.currentCache"), cache);
  assert.equal(ui.run("state.threadID"), T);
  assert.equal(ui.run("state.e2ee"), client);
  assert.equal(cache.lastReadSeq, 2);
  assert.equal(cache.pendingReadSeq, 2);
  assert.equal(cache.syncedSeq, 3);
  assert.equal(ui.nodes.get("history").scrollTop, 23);
  assert.equal(ui.calls.length, 0);
  ui.run("state.currentCache = state.threads.get(fixtureDirect.id); state.threadID = fixtureDirect.id; renderThreadHeading();");
  const encryptionStatus = ui.nodes.get("thread-status").textContent;
  assert.equal(ui.nodes.get("peer-presence").hidden, false);
  assert.equal(ui.nodes.get("peer-presence").textContent, "Ngoại tuyến");
  ui.socketEvent({ type: "presence.changed", revision: 3, user_id: B, online: true });
  assert.equal(ui.nodes.get("peer-presence").textContent, "Trực tuyến");
  assert.equal(ui.nodes.get("thread-status").textContent, encryptionStatus);
  ui.run("stopWebSocket()");
  assert.equal(ui.nodes.get("peer-presence").textContent, "Chưa xác định");
  assert.equal(directLabel.textContent, "Chưa xác định");
  assert.equal(newPeerLabel.textContent, "Chưa xác định");
});

test("user refresh renders new accounts using the existing in-memory presence snapshot", async () => {
  const ui = frontendFixture(() => apiResponse([{ id: A, username: "alice" }, { id: B, username: "bob" },
    { id: OFFLINE, username: "new account" }]));
  ui.socketEvent({ type: "presence.snapshot", revision: 8, online_user_ids: [A, OFFLINE] });
  await ui.refresh();
  const labels = ui.nodes.get("peer-list").querySelectorAll("[data-presence-user-id]");
  assert.equal(labels.find((label) => label.dataset.presenceUserId === B).textContent, "Ngoại tuyến");
  assert.equal(labels.find((label) => label.dataset.presenceUserId === OFFLINE).textContent, "Trực tuyến");
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.calls[0].url, "/users");
});

function presenceSocketFixture() {
  const ui = frontendFixture((call) => {
    if (call.url === "/auth/ws-ticket") return apiResponse({ ticket: "test-ticket", ws_url: "wss://chat.test/ws" });
    if (call.url.startsWith("/message-changes?")) return apiResponse({ changes: [], next_cursor: 0 });
    assert.equal(call.url, "/threads", "only the existing reconnect summary request is expected");
    return apiResponse([]);
  });
  ui.run('state.currentCache = null; state.threadID = "";');
  ui.openSocket = async () => {
    await ui.run("connectWebSocket()");
    const socket = ui.sockets.at(-1);
    socket.readyState = 1; socket.onopen();
    await new Promise(setImmediate);
    return socket;
  };
  ui.deliver = (socket, event) => socket.onmessage({ data: JSON.stringify(event) });
  return ui;
}

test("socket disconnect becomes unknown and reconnect accepts a lower gateway revision with a full replacement", async () => {
  const ui = presenceSocketFixture();
  const first = await ui.openSocket();
  assert.equal(ui.run("state.presenceReady"), false, "open must wait for snapshot");
  ui.deliver(first, { type: "presence.snapshot", revision: 40, online_user_ids: [A, B] });
  first.close();
  assert.equal(ui.run(`presenceForUser("${B}")`), "unknown");
  assert.equal(ui.run("state.onlineUserIDs.size"), 0);
  assert.equal(ui.run("state.presenceRevision"), null);
  assert.equal(ui.sockets.length, 1, "reconnect is delayed");
  await ui.advance(999);
  assert.equal(ui.sockets.length, 1);
  await ui.advance(1);
  const second = ui.sockets.at(-1);
  assert.notEqual(second, first);
  second.readyState = 1; second.onopen();
  assert.equal(ui.run(`presenceForUser("${B}")`), "unknown");
  ui.deliver(second, { type: "presence.snapshot", revision: 1, online_user_ids: [A, OFFLINE] });
  assert.equal(ui.run("state.presenceRevision"), 1);
  assert.equal(ui.run(`presenceForUser("${B}")`), "offline", "missed offline delta is repaired");
  assert.equal(ui.run(`presenceForUser("${OFFLINE}")`), "online", "missed online delta is repaired");
  ui.deliver(first, { type: "presence.snapshot", revision: 99, online_user_ids: [B] });
  assert.equal(ui.run("state.presenceRevision"), 1, "late old-socket frames are ignored");
  ui.run("stopWebSocket()");
});

test("revision gaps invalidate presence and use delayed reconnect backoff", async () => {
  const ui = presenceSocketFixture();
  const socket = await ui.openSocket();
  ui.deliver(socket, { type: "presence.snapshot", revision: 1, online_user_ids: [A, B] });
  ui.run("state.reconnectDelay = 4000");
  const before = ui.calls.length;
  ui.deliver(socket, { type: "presence.changed", revision: 3, user_id: B, online: false });
  assert.equal(socket.readyState, 3);
  assert.equal(ui.run("state.presenceReady"), false);
  assert.equal(ui.run(`presenceForUser("${B}")`), "unknown");
  assert.equal(ui.run("state.reconnectDelay"), 8000);
  assert.equal(ui.calls.length, before, "gap itself does not fetch REST/history");
  await ui.advance(3999);
  assert.equal(ui.sockets.length, 1);
  await ui.advance(1);
  assert.equal(ui.sockets.length, 2);
  const replacement = ui.sockets.at(-1);
  replacement.readyState = 1; replacement.onopen();
  ui.deliver(replacement, { type: "presence.snapshot", revision: 4, online_user_ids: [A] });
  assert.equal(ui.run(`presenceForUser("${B}")`), "offline");
  ui.run("stopWebSocket()");
});

test("logout and account replacement ignore old socket callbacks and clear presence", async () => {
  const ui = presenceSocketFixture();
  const old = await ui.openSocket();
  ui.deliver(old, { type: "presence.snapshot", revision: 5, online_user_ids: [A, B] });
  ui.run(`clearSession(); state.sessionID = "bob-session"; state.currentUserID = "${B}";`);
  assert.equal(ui.run("state.presenceReady"), false);
  assert.equal(ui.run("state.onlineUserIDs.size"), 0);
  const current = await ui.openSocket();
  ui.deliver(current, { type: "presence.snapshot", revision: 2, online_user_ids: [B] });
  const timer = ui.run("state.socketHealthTimer");
  old.onopen(); old.onclose();
  ui.deliver(old, { type: "presence.changed", revision: 3, user_id: A, online: true });
  assert.equal(ui.run("state.socket"), current);
  assert.equal(ui.run("state.socketHealthTimer"), timer);
  assert.equal(ui.run("state.presenceRevision"), 2);
  assert.equal(ui.run(`presenceForUser("${A}")`), "offline");
  // Session identity is an additional guard, even if a caller changes credentials
  // before normal session cleanup increments the socket generation.
  ui.run('state.sessionID = "another-session"; state.sessionVersion += 1;');
  ui.deliver(current, { type: "presence.changed", revision: 3, user_id: A, online: true });
  current.onclose();
  assert.equal(ui.run("state.presenceRevision"), 2);
  assert.equal(ui.run("state.reconnectTimer"), null);
  ui.run("clearSession()");
});

test("an old session's pending socket ticket cannot replace a new account's socket or presence", async () => {
  const oldTicket = deferred(), newTicket = deferred();
  const ui = frontendFixture((call) => {
    assert.equal(call.url, "/auth/ws-ticket");
    return ui.calls.length === 1 ? oldTicket.promise : newTicket.promise;
  });
  ui.run('state.currentCache = null; state.threadID = "";');
  const oldConnect = ui.run("connectWebSocket()");
  ui.run(`clearSession(); state.sessionID = "bob-session"; state.currentUserID = "${B}";`);
  const newConnect = ui.run("connectWebSocket()");
  newTicket.resolve(apiResponse({ ticket: "new-ticket", ws_url: "wss://chat.test/ws" }));
  await newConnect;
  const socket = ui.sockets[0];
  socket.readyState = 1; socket.onopen();
  socket.onmessage({ data: JSON.stringify({ type: "presence.snapshot", revision: 2, online_user_ids: [B] }) });
  oldTicket.resolve(apiResponse({ ticket: "obsolete-ticket", ws_url: "wss://chat.test/ws" }));
  await oldConnect;
  assert.equal(ui.sockets.length, 1);
  assert.equal(ui.run("state.socket"), socket);
  assert.equal(ui.run("state.socketConnecting"), false);
  assert.equal(ui.run("state.presenceRevision"), 2);
  assert.equal(ui.run(`presenceForUser("${B}")`), "online");
  assert.equal(ui.run(`presenceForUser("${A}")`), "offline");
  ui.run("stopWebSocket()");
});

test("hidden and idle tabs retain presence; visible resume keeps the existing heartbeat grace", async () => {
  const ui = presenceSocketFixture();
  const socket = await ui.openSocket();
  ui.deliver(socket, { type: "presence.snapshot", revision: 1, online_user_ids: [A, B] });
  ui.run('document.visibilityState = "hidden";');
  ui.documentEvents.visibilitychange();
  assert.equal(ui.run("state.socketHealthTimer"), null);
  await ui.advance(60000);
  assert.equal(socket.readyState, 1);
  assert.equal(ui.run(`presenceForUser("${B}")`), "online");
  ui.deliver(socket, { type: "heartbeat" });
  assert.equal(ui.run("state.socketHealthTimer"), null);
  ui.run('document.visibilityState = "visible"; state.socketLastActivityAt = Date.now() - 20000;');
  ui.documentEvents.visibilitychange();
  await ui.advance(4999);
  assert.equal(socket.readyState, 1);
  assert.equal(ui.run(`presenceForUser("${B}")`), "online");
  ui.deliver(socket, { type: "heartbeat" });
  await ui.advance(5000);
  assert.equal(socket.readyState, 1, "queued heartbeat must cancel the stale resume deadline");
  ui.windowEvents.online();
  assert.equal(ui.run(`presenceForUser("${B}")`), "online");
  await ui.advance(15000);
  assert.equal(socket.readyState, 3, "visible heartbeat timeout must still restart the socket");
  assert.equal(ui.run(`presenceForUser("${B}")`), "unknown");
  ui.run("stopWebSocket()");
});

const keyFixture = Buffer.alloc(32, 7).toString("base64");
const fileFixture = (overrides = {}) => ({ version: 1, algorithm: "AES-256-GCM", key: keyFixture,
  iv: Buffer.alloc(12, 3).toString("base64"), name: "report.pdf", mimeType: "application/pdf", sizeBytes: 5,
  attachmentId: "66666666-6666-4666-8666-666666666666", ...overrides });
const M1 = "77777777-7777-4777-8777-777777777771", M2 = "77777777-7777-4777-8777-777777777772";
const textOf = (node) => [node.textContent, ...node.querySelectorAll("*").map((child) => child.textContent)].join(" ");
const incoming = (overrides = {}) => ({ type: "message.created", message_id: M1, thread_id: T, sender_id: B, recipient_id: A,
  seq: 1, kind: "text", content_format: "plaintext", content: "xin chào", created_at: "2026-10-11T00:00:00Z", ...overrides });

test("[message format] replies and attachments round-trip and malformed payloads stay plain text", () => {
  const ui = frontendFixture(() => apiResponse({}));
  const parse = (value) => { ui.context.value = value; return ui.run("JSON.stringify(parseMessage(value))"); };
  const encode = (input) => { ui.context.input = input; return ui.run("encodeMessage(input).content"); };
  assert.equal(encode({ text: " xin chào " }), " xin chào ", "a plain message is sent as typed");
  assert.deepEqual(JSON.parse(parse(encode({ text: "đồng ý", replyTo: M1 }))), { type: "text", text: "đồng ý", attachments: [], replyTo: M1 });
  const file = JSON.parse(parse(encode({ text: "", descriptor: fileFixture(), replyTo: M1 })));
  assert.equal(file.type, "attachment"); assert.equal(file.replyTo, M1); assert.equal(file.attachments[0].name, "report.pdf");
  const voice = { type: "voice", descriptor: fileFixture({ mimeType: "audio/webm" }), durationMs: 120000 };
  assert.equal(JSON.parse(parse(encode(voice))).durationMs, 120000);
  for (const invalid of ["xin chào", "{", "{}", '{"version":1,"type":"text","text":"no reply"}',
    JSON.stringify({ version: 1, type: "text", text: "x", replyTo: "not-an-id" }),
    JSON.stringify({ version: 1, type: "text", text: "x", replyTo: M1, attachments: [fileFixture()] }),
    JSON.stringify({ version: 1, type: "attachment", text: "x", attachments: [] }),
    encode({ ...voice, durationMs: 120001 }), encode({ descriptor: fileFixture({ key: "short" }) })]) {
    assert.equal(parse(invalid), "null", invalid);
  }
  const summary = (value) => { ui.context.value = value; return ui.run("messageSummary(value)"); };
  assert.equal(summary(encode({ descriptor: fileFixture() })), "Tệp: report.pdf");
  assert.equal(summary(encode({ text: "chú thích", descriptor: fileFixture({ mimeType: "image/png" }) })), "Ảnh · chú thích");
  assert.equal(summary(encode({ ...voice, durationMs: 65000 })), "Tin nhắn thoại · 01:05");
});

test("[reply] quotes the original by ID, survives a recall and is cleared after sending", async () => {
  const ui = frontendFixture((call) => apiResponse(sentMessage(call, 2)));
  ui.socketEvent(incoming());
  ui.run(`startReply("${M1}")`);
  assert.equal(ui.nodes.get("reply-draft").hidden, false);
  assert.equal(ui.nodes.get("reply-draft-sender").textContent, "Đang trả lời: bob");
  assert.equal(ui.nodes.get("reply-draft-text").textContent, "xin chào");
  ui.nodes.get("content").value = "chào bạn";
  await ui.submit();
  const body = ui.calls[0].body;
  assert.deepEqual(JSON.parse(body.content), { version: 1, type: "text", text: "chào bạn", replyTo: M1 });
  assert.equal(body.content.includes("xin chào"), false, "a reply must not copy the original text");
  assert.equal(ui.nodes.get("reply-draft").hidden, true);
  assert.equal(ui.run("state.currentCache.replyTo"), "");
  const shown = () => textOf(ui.nodes.get("history").children.at(-1));
  assert.match(shown(), /bob.*xin chào.*chào bạn/s);
  ui.socketEvent({ type: "message.recalled", message_id: M1, thread_id: T, recipient_id: A, recalled_at: "2026-10-11T00:01:00Z", change_seq: 1 });
  assert.doesNotMatch(shown(), /xin chào/);
  assert.match(shown(), /Tin nhắn đã được thu hồi/);
  assert.match(textOf(ui.nodes.get("direct-thread-list")), /chào bạn/, "the conversation list shows text, not JSON");
  assert.doesNotMatch(textOf(ui.nodes.get("direct-thread-list")), /version/);
});

test("[group file] uploads once, sends the attachment ID and retries the exact message", async () => {
  let sends = 0;
  const uploads = [];
  const ui = frontendFixture((call) => {
    if (call.url.endsWith("/attachments")) { uploads.push(call); return apiResponse({ attachmentId: fileFixture().attachmentId }, 201); }
    sends += 1;
    return sends <= 2 ? apiResponse({ error: "unavailable" }, 503) : apiResponse(sentMessage(call));
  });
  ui.context.Blob = Blob; ui.context.FormData = FormData; ui.context.Uint8Array = Uint8Array;
  ui.context.file = new File(["hello"], "report.pdf", { type: "application/pdf" });
  ui.run("showSelectedAttachment(file); updateSendButton()");
  assert.equal(ui.nodes.get("attachment-draft").hidden, false);
  assert.equal(ui.nodes.get("send-button").hidden, false);
  await ui.submit();
  assert.equal(ui.run("state.currentCache.pendingSend.inFlight"), false);
  assert.equal(ui.nodes.get("send-button").textContent, "Gửi lại");
  assert.equal(ui.nodes.get("remove-attachment").disabled, true, "an unconfirmed message must keep its file");
  await ui.submit();
  const sent = ui.calls.filter((call) => call.url.endsWith("/messages"));
  assert.equal(uploads.length, 1);
  assert.equal(new Set(sent.map((call) => call.raw)).size, 1, "every retry must repeat the same message");
  assert.deepEqual(sent[0].body.attachment_ids, [fileFixture().attachmentId]);
  assert.equal(JSON.parse(sent[0].body.content).attachments[0].name, "report.pdf");
  assert.equal(ui.run("state.currentCache.pendingSend"), null);
  assert.equal(ui.run("selectedAttachmentFile"), null);
  assert.equal(ui.nodes.get("attachment-draft").hidden, true);
});

test("[group file] a failed upload leaves nothing pending and keeps the file", async () => {
  const ui = frontendFixture((call) => {
    assert.equal(call.url.endsWith("/attachments"), true, "no message may be sent without its file");
    return apiResponse({ error: "forbidden" }, 403);
  });
  ui.context.Blob = Blob; ui.context.FormData = FormData;
  ui.context.file = new File(["hello"], "report.pdf", { type: "application/pdf" });
  ui.run("showSelectedAttachment(file); loadThreads = async () => {};");
  await ui.submit();
  assert.equal(ui.run("state.currentCache.pendingSend"), null);
  assert.equal(ui.run("selectedAttachmentFile"), ui.context.file);
  assert.equal(ui.nodes.get("error").textContent, "Bạn không có quyền thực hiện thao tác này.");
});

test("[draft] text, file and reply stay with their conversation", async () => {
  const ui = frontendFixture(() => apiResponse({ messages: [], next_cursor: null }));
  ui.context.otherThread = { ...ui.context.fixtureThread, id: OFFLINE, name: "Other" };
  ui.run("reconcileThreadSummary(otherThread).messagesLoaded = true;");
  ui.socketEvent(incoming());
  ui.context.file = new File(["hello"], "report.pdf", { type: "application/pdf" });
  ui.nodes.get("content").value = "còn dở";
  ui.run(`showSelectedAttachment(file); startReply("${M1}");`);
  await ui.run(`openThread("${OFFLINE}")`);
  assert.equal(ui.nodes.get("content").value, "");
  assert.equal(ui.nodes.get("attachment-draft").hidden, true);
  assert.equal(ui.nodes.get("reply-draft").hidden, true);
  await ui.run(`openThread("${T}")`);
  assert.equal(ui.nodes.get("content").value, "còn dở");
  assert.equal(ui.run("selectedAttachmentFile"), ui.context.file);
  assert.equal(ui.nodes.get("reply-draft").hidden, false);
});

test("[typing] is throttled when sent and disappears by time or by the message itself", async () => {
  const ui = frontendFixture(() => { throw new Error("typing must not load data"); });
  const input = (value) => { ui.nodes.get("content").value = value; ui.nodes.get("content").events.input(); };
  input("x"); input("xi"); input("xin");
  assert.deepEqual(ui.typing, [`/threads/${T}/typing`]);
  ui.run("state.currentCache.typingSentAt = 0");
  input("");
  assert.equal(ui.typing.length, 1, "clearing the box is not typing");
  const status = ui.nodes.get("thread-status"), idle = status.textContent;
  const event = { type: "typing", thread_id: T, sender_id: B, recipient_id: A };
  for (const ignored of [{ ...event, sender_id: A }, { ...event, recipient_id: B }, { ...event, thread_id: OFFLINE }, { ...event, sender_id: "x" }]) ui.socketEvent(ignored);
  assert.equal(status.textContent, idle);
  ui.socketEvent(event);
  assert.equal(status.textContent, "bob đang nhập…");
  await ui.advance(3000);
  ui.socketEvent(event);
  await ui.advance(3000);
  assert.equal(status.textContent, "bob đang nhập…", "a new hint extends the time");
  await ui.advance(2000);
  assert.equal(status.textContent, idle);
  ui.socketEvent(event);
  ui.socketEvent(incoming());
  assert.equal(status.textContent, idle);
});

test("[rename] only an admin can rename, and refreshes keep a name being typed", async () => {
  const ui = frontendFixture((call) => {
    if (call.method === "PATCH") return apiResponse({ id: M1, thread_id: T, sender_id: A, seq: 1, kind: "system",
      content_format: "plaintext", content: "alice đã đổi tên nhóm thành Nhóm mới", created_at: "2026-10-11T00:00:00Z" });
    if (call.url === "/threads") return apiResponse([{ ...ui.context.fixtureThread, name: "Nhóm mới", last_seq: 1 }]);
    return apiResponse([]);
  });
  const form = ui.nodes.get("rename-group-form"), name = ui.nodes.get("rename-group-name");
  ui.nodes.get("members-panel").hidden = false;
  ui.run("renderMembers(state.currentCache)");
  assert.equal(form.hidden, false);
  assert.equal(name.value, "Fixture group");
  name.value = "Nhóm m";
  ui.run("renderMembers(state.currentCache)");
  assert.equal(name.value, "Nhóm m");
  name.value = " Nhóm mới ";
  form.events.submit({ preventDefault() {} });
  while (ui.run("Boolean(state.currentCache.memberMutation || state.threadListRequest)")) await new Promise(setImmediate);
  assert.deepEqual([ui.calls[0].method, ui.calls[0].url, ui.calls[0].body], ["PATCH", `/threads/${T}/group`, { name: "Nhóm mới" }]);
  assert.equal(ui.nodes.get("peer-name").textContent, "Nhóm mới");
  ui.run('state.currentCache.summary.role = "member"; renderMembers(state.currentCache)');
  assert.equal(form.hidden, true);
});

test("[session] logout waits for the server and follows other tabs without touching their login", async () => {
  let status = 503;
  const ui = frontendFixture((call) => {
    assert.equal(call.url, "/auth/logout");
    return status ? apiResponse({ error: "logout was not confirmed" }, status) : apiResponse(null, 204);
  });
  const stored = (id) => JSON.stringify({ id, userID: A, username: "alice", vaultKey: keyFixture });
  ui.cache.set("mini-hermes.session", stored("fixture-session"));
  await ui.nodes.get("logout-button").events.click();
  assert.equal(ui.run("state.sessionID"), "fixture-session", "an unconfirmed logout must not look like one");
  assert.match(ui.nodes.get("error").textContent, /Chưa đăng xuất được/);
  ui.redirects.length = 0;
  ui.windowEvents.storage({ key: "something-else" });
  ui.windowEvents.storage({ key: "mini-hermes.session" });
  assert.equal(ui.redirects.length, 0);
  ui.cache.set("mini-hermes.session", stored("another-tab"));
  ui.windowEvents.storage({ key: "mini-hermes.session" });
  assert.equal(ui.run("state.sessionID"), "");
  assert.deepEqual(ui.redirects, ["/app"]);
  assert.equal(ui.cache.get("mini-hermes.session"), stored("another-tab"));

  const last = frontendFixture(() => apiResponse(null, 204));
  last.windowEvents.storage({ key: null });
  assert.equal(last.redirects.at(-1), "/login");
});

test("[session] an unreachable server keeps the saved login and is tried again", async () => {
  let online = false;
  const urls = [];
  const cache = new Map([["mini-hermes.session", JSON.stringify({ id: "saved", userID: A, username: "alice", vaultKey: keyFixture })]]);
  const ui = browserFixture(async (url) => {
    urls.push(url);
    return online ? apiResponse({ error: "unauthorized" }, 401) : apiResponse({ error: "internal server error" }, 500);
  }, cache);
  while (ui.run("state.authBusy")) await new Promise(setImmediate);
  assert.equal(cache.has("mini-hermes.session"), true);
  assert.equal(ui.redirects.length, 0);
  assert.match(ui.nodes.get("notice").textContent, /Đang thử lại/);
  online = true;
  await ui.advance(5000);
  while (ui.run("state.authBusy")) await new Promise(setImmediate);
  assert.equal(urls.length, 2);
  assert.equal(cache.has("mini-hermes.session"), false, "an expired login is removed");
  assert.equal(ui.redirects.at(-1), "/login");
});

test("[notification] only for unseen messages of others, once, and without their text", async () => {
  const ui = frontendFixture(() => apiResponse([]));
  const shown = [];
  let focused = false;
  ui.context.Notification = class { static permission = "granted";
    constructor(title, options) { shown.push({ title, ...options }); } close() {} };
  ui.run("document").hasFocus = () => focused;
  ui.socketEvent(incoming());
  await ui.advance(1000);
  assert.equal(shown.length, 0, "notifications are off until the user turns them on");
  await ui.nodes.get("notification-toggle").events.click();
  assert.equal(ui.cache.get("mini-hermes.notifications"), "on");
  ui.socketEvent(incoming({ message_id: M2, seq: 2, content: "nội dung riêng tư" }));
  ui.socketEvent(incoming({ message_id: M2, seq: 2, content: "nội dung riêng tư" }));
  await ui.advance(1000);
  assert.deepEqual(shown.map(({ title, body, tag }) => [title, body, tag]), [["Fixture group", "bob đã gửi một tin nhắn.", M2]]);
  ui.socketEvent(incoming({ message_id: OFFLINE, seq: 3, sender_id: A }));
  focused = true;
  ui.socketEvent(incoming({ message_id: B, seq: 4 }));
  await ui.advance(1000);
  assert.equal(shown.length, 1);
  assert.equal(ui.cache.get("mini-hermes.notification-seen"), B, "a focused tab silences the others");
});

test("[group call] an offer that arrives before its sender is announced is still answered", async () => {
  const room = "88888888-8888-4888-8888-888888888888", own = "ffffffff-ffff-4fff-8fff-ffffffffffff", newcomer = M1;
  const element = () => new Proxy({ classList: { toggle() {} }, append() {}, setAttribute() {}, replaceChildren() {},
    querySelector: () => null, play: async () => {} }, { get: (target, key) => target[key] });
  const elements = new Map(), sent = [], listeners = {};
  const node = (id) => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); };
  const person = (session_id, name) => ({ session_id, name, status: "ready" });
  const snapshot = (version, participants) => ({ id: room, thread_id: T, status: "open", media_type: "audio", created_by: A, version, participants });
  const stream = { getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] };
  class Peer {
    async setRemoteDescription(value) { this.remoteDescription = value; }
    async setLocalDescription(value) { this.localDescription = { toJSON: () => value }; }
    async createAnswer() { return { type: "answer" }; }
    async addIceCandidate() {}
    addTrack() {} close() {}
  }
  const tile = Object.assign(element(), { dataset: {}, querySelector: element });
  const window = { addEventListener: (type, listener) => { listeners[type] = listener; }, MiniHermesCallAPI: {
    groupActive: async () => snapshot(1, []), groupCreate: async () => snapshot(1, []),
    groupJoin: async () => ({ ...snapshot(2, [person(own, "alice")]), self_session_id: own }),
    groupReady: async () => snapshot(3, [person(own, "alice")]),
    groupGet: async () => snapshot(5, [person(own, "alice"), person(newcomer, "bob")]),
    groupSignal: async (...args) => { sent.push(args); },
  } };
  const context = vm.createContext({ window, console, setTimeout, MediaStream: class { getVideoTracks() { return []; } }, RTCPeerConnection: Peer,
    CSS: { escape: (value) => value }, navigator: { mediaDevices: { getUserMedia: async () => stream } }, alert: (text) => { throw new Error(text); },
    document: { getElementById: node, createElement: (tag) => tag === "article" ? tile : element() } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "group-call-manager.js"), "utf8"), context);
  listeners.DOMContentLoaded();
  await window.MiniHermesGroupCalls.start({ id: T, kind: "group", name: "Nhóm" }, "audio", A);
  window.MiniHermesGroupCalls.handleEvent({ type: "group-call.offer", call_id: room, from_session_id: newcomer, target_session_id: own, payload: { type: "offer" } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(sent.map(([, type, source, target]) => [type, source, target]), [["group-call.answer", own, newcomer]]);
});

test("real HTTP/Redis/WebSocket round trip and password-only history recovery", {
  skip: !process.env.CHAT_API_TEST_URL, timeout: 300000,
}, async () => {
  const base = process.env.CHAT_API_TEST_URL.replace(/\/$/, "");
  const suffix = Date.now().toString(36);
  const password = "fetest account password 2026!";
  const sockets = [], clients = [];
  const calls = [];
  async function call(url, options = {}, token) {
    const headers = new Headers(options.headers || {});
    if (token) headers.set("Authorization", "Bearer " + token);
    if (options.body) headers.set("Content-Type", "application/json");
    calls.push({ url, body: options.body });
    const response = await nativeFetch(base + url, { ...options, headers });
    const body = response.status === 204 ? null : await response.json();
    if (!response.ok) throw Object.assign(new Error("API " + response.status + " " + (options.method || "GET") + " " + url),
      { status: response.status, details: body });
    return body;
  }
  async function register(name) {
    const username = "fetest_" + suffix + "_" + name;
    const account = await MiniHermesE2EEClient.createAccount(username, password);
    await call("/auth/register", { method: "POST", body: JSON.stringify({
      username, auth_credential: account.auth_credential, kdf: account.kdf,
      public_bundle: account.public_bundle, account_vault: account.account_vault }) });
    return username;
  }
  async function login(username) {
    const params = await call("/auth/params?username=" + encodeURIComponent(username));
    const credential = await MiniHermesE2EEClient.deriveCredentials(username, password, params.kdf);
    const login = await call("/auth/login", { method: "POST",
      body: JSON.stringify({ username, auth_credential: credential.auth_credential }) });
    const request = (url, options) => call(url, options, login.access_token);
    const client = MiniHermesE2EEClient.create({ apiURL: base, userID: login.user_id, username,
      vaultKey: credential.vault_key, request });
    clients.push(client);
    await client.start();
    return { client, request, id: login.user_id, token:login.access_token };
  }
  async function connect(actor) {
    const ticket = await actor.request("/auth/ws-ticket", { method: "POST" });
    const url = new URL(process.env.CHAT_WS_TEST_URL || ticket.ws_url);
    url.searchParams.set("ticket", ticket.ticket);
    const socket = new WebSocket(url);
    sockets.push(socket);
    const events = [];
    socket.addEventListener("message", (event) => {
      try { const value = JSON.parse(event.data); if (value.type !== "heartbeat") events.push(value); } catch (_) {}
    });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("gateway connect timeout")), 5000);
      socket.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
      socket.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("gateway connect failed")); }, { once: true });
    });
    return events;
  }
  async function eventFor(events, id) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const value = events.find((event) => event.message_id === id);
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("gateway message delivery timeout");
  }
  async function callEventFor(events, type, id) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const value = events.find((event) => event.type === type && event.call_id === id);
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("gateway call event delivery timeout");
  }
  try {
    const aliceName = await register("a"), bobName = await register("b"), offlineName = await register("c");
    const a1 = await login(aliceName), a2 = await login(aliceName), b1 = await login(bobName);
    const [eventsA1, eventsA2, eventsB] = await Promise.all([connect(a1), connect(a2), connect(b1)]);
    const thread = await a1.request("/threads/direct", { method: "POST", body: JSON.stringify({ peer_id: b1.id }) });
    await a1.request("/contacts/"+b1.id+"/friend", {method:"POST"});
    assert.equal((await b1.request("/users")).find(p => p.id === a1.id).contact, "incoming");
    await assert.rejects(b1.request("/contacts/"+a1.id+"/cancel-friend",{method:"POST"}),{status:409});
    await a1.request("/contacts/"+b1.id+"/cancel-friend",{method:"POST"});
    assert.equal((await b1.request("/users")).find(p=>p.id===a1.id).contact,"none");
    await assert.rejects(a1.request("/threads/group",{method:"POST",body:JSON.stringify({name:"invalid",member_ids:[b1.id]})}),{status:403});
    await a1.request("/contacts/"+b1.id+"/friend",{method:"POST"});
    const emptyGroup=await a1.request("/threads/group",{method:"POST",body:JSON.stringify({name:"invite restriction",member_ids:[]})});
    await assert.rejects(a1.request("/threads/"+emptyGroup.id+"/members",{method:"POST",body:JSON.stringify({user_id:b1.id})}),{status:403});
    await a1.request("/threads/"+emptyGroup.id+"/group",{method:"DELETE"});
    await b1.request("/contacts/"+a1.id+"/accept-friend", {method:"POST"});
    const requestID = crypto.randomUUID();
    const createdCall = await a1.request("/threads/" + thread.id + "/calls", { method: "POST",
      body: JSON.stringify({ mediaType: "audio", clientRequestId: requestID }) });
    assert.equal(createdCall.status, "ringing");
    const retriedCall = await a1.request("/threads/" + thread.id + "/calls", { method: "POST",
      body: JSON.stringify({ mediaType: "audio", clientRequestId: requestID }) });
    assert.equal(retriedCall.id, createdCall.id);
    assert.equal((await callEventFor(eventsB, "call.invited", createdCall.id)).caller_id, a1.id);
    assert.equal(eventsA1.some((event) => event.type === "call.invited" && event.call_id === createdCall.id), false,
      "caller must never receive its own invitation and switch roles");
    const acceptedCall = await b1.request("/calls/" + createdCall.id + "/accept", { method: "POST" });
    assert.equal(acceptedCall.status, "connecting");
    await callEventFor(eventsA1, "call.accepted", createdCall.id);
    await a1.request("/calls/" + createdCall.id + "/signal", { method: "POST",
      body: JSON.stringify({ type: "call.offer", payload: { type: "offer", sdp: "fixture-offer" } }) });
    assert.equal((await callEventFor(eventsB, "call.offer", createdCall.id)).payload.sdp, "fixture-offer");
    await b1.request("/calls/" + createdCall.id + "/signal", { method: "POST",
      body: JSON.stringify({ type: "call.answer", payload: { type: "answer", sdp: "fixture-answer" } }) });
    assert.equal((await callEventFor(eventsA2, "call.answer", createdCall.id)).payload.sdp, "fixture-answer");
    await a1.request("/calls/" + createdCall.id + "/connected", { method: "POST" });
    const endedCall = await b1.request("/calls/" + createdCall.id + "/end", { method: "POST", body: JSON.stringify({ reason: "completed" }) });
    assert.equal(endedCall.status, "ended");
    await callEventFor(eventsA2, "call.ended", createdCall.id);
    const callHistory = await a1.request("/threads/" + thread.id + "/messages?limit=100");
    assert.ok(callHistory.messages.some((message) => message.kind === "system" && message.content.includes("Cuộc gọi thoại")));
    const ab = { id: thread.id, kind: "direct", peer: { id: b1.id } };
    const ba = { id: thread.id, kind: "direct", peer: { id: a1.id } };
    const [sent, replied] = await Promise.all([a1.client.send(ab, "real A first"), b1.client.send(ba, "real B first")]);
    assert.ok(JSON.parse(sent.content).epoch_id === JSON.parse(replied.content).epoch_id);
    const epochs = await a1.request("/threads/" + thread.id + "/epochs");
    assert.equal(epochs.epochs.length, 1);
    const senderCopy = await eventFor(eventsA2, sent.id);
    assert.ok(senderCopy.recipient_id === a1.id);
    assert.equal((await a2.client.receive(ab, senderCopy)).plaintext, "real A first");
    assert.equal((await b1.client.receive(ba, await eventFor(eventsB, sent.id))).plaintext, "real A first");
    assert.equal((await a1.client.receive(ab, await eventFor(eventsA1, replied.id))).plaintext, "real B first");
    await Promise.all([a1.client.send(ab, "real device one"), a2.client.send(ab, "real device two")]);
    assert.equal((await a1.request("/threads/" + thread.id + "/epochs")).epochs.length, 1);

    // C has never unlocked the account or accepted an epoch before its first message.
    const users = await a1.request("/users");
    const offlineID = users.find((user) => user.username === offlineName).id;
    const ac = await a1.request("/threads/direct", { method: "POST", body: JSON.stringify({ peer_id: offlineID }) });
    const offlineMessage = await a1.client.send({ id: ac.id, kind: "direct", peer: { id: offlineID } }, "real offline recipient");
    localStorage.clear();
    const cFresh = await login(offlineName);
    const ca = { id: ac.id, kind: "direct", peer: { id: a1.id } };
    const cHistory = await cFresh.request("/threads/" + ac.id + "/messages?limit=100");
    assert.equal((await cFresh.client.receive(ca, cHistory.messages.find((message) => message.id === offlineMessage.id))).plaintext,
      "real offline recipient");

    const competing = await proposeSession(b1.client, ba);
    await assert.rejects(() => b1.request("/threads/" + thread.id + "/epochs", {
      method: "POST", body: JSON.stringify(competing) }),
    (error) => error.status === 409 && error.details.epoch.epoch_id === epochs.current_epoch_id);
    const newest = await b1.client.send(ba, "real same session");
    assert.equal(JSON.parse(newest.content).epoch_id, epochs.current_epoch_id);
    localStorage.clear();
    const aFresh = await login(aliceName);
    const history = await aFresh.request("/threads/" + thread.id + "/messages?limit=100");
    for (const message of history.messages.filter((item) => item.kind === "text")) {
      const view = await aFresh.client.receive(ab, message);
      assert.ok(view.status === "ready", "fresh browser must read both directions using the restored session");
    }
    assert.ok(history.messages.some((message) => message.id === newest.id));
    assert.equal((await aFresh.request("/threads/" + thread.id + "/epochs")).epochs.length, 1);
    const claimsBeforeResume = calls.filter((item) => item.url.endsWith("/claim")).length;
    const resumed = await aFresh.client.send(ab, "real fresh device same session");
    assert.equal(JSON.parse(resumed.content).epoch_id, epochs.current_epoch_id);
    assert.equal(calls.filter((item) => item.url.endsWith("/claim")).length, claimsBeforeResume);

    const remote = {id: ac.id, kind:"direct", peer:{id:offlineID}};
    // Independent requests compete for the four slots after the first message.
    const invite = message_id => a1.request("/threads/"+ac.id+"/messages",{
      method:"POST",body:JSON.stringify({message_id,content_format:"e2ee_v2",content:offlineMessage.content})
    });
    const deliveries = await Promise.allSettled(Array.from({length:6},(_,i)=>a1.client.send(remote,"Lời chào "+i)));
    assert.equal(deliveries.filter(result=>result.status==="fulfilled").length,4);
    assert.ok(deliveries.filter(result=>result.status==="rejected").every(result=>result.reason.status===409));
    assert.equal((await invite(offlineMessage.id)).id,offlineMessage.id);
    assert.equal((await cFresh.request("/users")).find(p=>p.id===a1.id).inbox,"incoming");
    await assert.rejects(a1.client.send(remote,"Sixth pending message"));
    await assert.rejects(a1.request("/contacts/"+offlineID+"/accept-message",{method:"POST"}),{status:409});
    await cFresh.request("/contacts/"+a1.id+"/accept-message",{method:"POST"});
    await cFresh.client.send(ca,"Accepted");
    await cFresh.request("/contacts/"+a1.id+"/block",{method:"POST"});
    assert.equal((await a1.request("/users")).find(p=>p.id===offlineID).contact,"missing");
    await assert.rejects(a1.client.send(remote,"Blocked message"),{status:404});
    await assert.rejects(a1.request("/threads/direct",{method:"POST",body:JSON.stringify({peer_id:offlineID})}),{status:404});
    await cFresh.request("/contacts/"+a1.id+"/unblock",{method:"POST"});
    const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC","base64");
    const upload = await nativeFetch(base+"/account/avatar",{method:"PUT",headers:{Authorization:"Bearer "+cFresh.token},body:photo});
    assert.equal(upload.status,204);
    const version = (await a1.request("/users")).find(p=>p.id===offlineID).avatar;
    assert.deepEqual(Buffer.from(await (await nativeFetch(base+"/avatars/"+version,{headers:{Authorization:"Bearer "+a1.token}})).arrayBuffer()),photo);
    const deletion = await cFresh.request("/account",{method:"DELETE"});
    assert.ok(Math.abs(Date.parse(deletion.delete_after)-Date.now()-30*86400000) < 60000);
    await assert.rejects(cFresh.request("/users"),{status:401});
    assert.equal((await a1.request("/users")).find(p=>p.id===offlineID).contact,"deleted");
    const recovered = await login(offlineName);
    assert.equal((await a1.request("/users")).find(p=>p.id===offlineID).inbox,"accepted");
    await recovered.request("/contacts/"+a1.id+"/block",{method:"POST"});
    assert.equal((await nativeFetch(base+"/avatars/"+version,{headers:{Authorization:"Bearer "+a1.token}})).status,404);
    await recovered.request("/contacts/"+a1.id+"/unblock",{method:"POST"});
    const group = await a1.request("/threads/group", { method: "POST",
      body: JSON.stringify({ name: "fetest group", member_ids: [b1.id] }) });
    const groupMessage = await a1.request("/threads/" + group.id + "/messages", { method: "POST",
      body: JSON.stringify({ message_id: crypto.randomUUID(), content: "real group plaintext" }) });
    assert.equal(groupMessage.content_format, "plaintext");
    assert.equal(groupMessage.content, "real group plaintext");
    const groupHistory = await b1.request("/threads/" + group.id + "/messages?limit=100");
    assert.ok(groupHistory.messages.some((message) => message.id === groupMessage.id && message.content === "real group plaintext"));
    assert.ok((await eventFor(eventsA2, groupMessage.id)).recipient_id === a1.id);
    const groupPath = "/threads/"+group.id;
    await assert.rejects(b1.request(groupPath+"/group",{method:"DELETE"}),{status:403});
    await a1.request(groupPath+"/members",{method:"POST",body:JSON.stringify({user_id:offlineID})});
    await a1.request(groupPath+"/admin/"+b1.id,{method:"POST"});
    const members=await b1.request(groupPath+"/members");
    assert.equal(members.find(m=>m.id===b1.id).role,"admin");
    assert.equal(members.find(m=>m.id===a1.id).role,"member");
    await assert.rejects(a1.request(groupPath+"/group",{method:"DELETE"}),{status:403});
    await b1.request(groupPath+"/group",{method:"DELETE"});
    for(const account of [b1,a1,recovered]) assert.ok(!(await account.request("/threads")).some(t=>t.id===group.id));
    assert.equal(JSON.stringify(calls).includes(password), false);
    assert.equal(calls.some((item) => item.body?.includes('"vault_key"')), false);
  } finally {
    for (const socket of sockets) socket.close();
    await Promise.all(clients.map((client) => client.close()));
  }
});
