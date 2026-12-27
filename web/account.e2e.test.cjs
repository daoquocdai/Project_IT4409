// Account life cycle against a disposable stack started with docker-compose.test.yml:
// Gmail registration, Gmail sign-in, guess limiting and permanent deletion.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("register, sign in with Gmail and permanently delete an account", {
  skip: !process.env.CHAT_API_TEST_URL, timeout: 180000,
}, async (t) => {
  const { mailTo, mailedCode } = require("../test/mailbox.cjs");
  const base = process.env.CHAT_API_TEST_URL.replace(/\/$/, "");
  const nativeFetch = globalThis.fetch;
  globalThis.isSecureContext = true;
  globalThis.fetch = async (url, options) => {
    if (url !== "/e2ee.wasm") return nativeFetch(url, options);
    const data = fs.readFileSync(path.join(__dirname, "e2ee.wasm"));
    return { ok: true, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
  };
  t.after(() => { globalThis.fetch = nativeFetch; });
  require("./wasm_exec.js"); require("./e2ee-wasm.js"); require("./e2ee.js");

  const suffix = Date.now().toString(36);
  const password = "account password 2026!";
  async function call(url, { method = "GET", body, token } = {}) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = "Bearer " + token;
    const response = await nativeFetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  async function ok(url, options) {
    const response = await call(url, options);
    assert.ok(response.status < 300, `${options?.method || "GET"} ${url}: ${response.status} ${JSON.stringify(response.body)}`);
    return response.body;
  }
  const post = (body, token) => ({ method: "POST", body, token });
  async function startRegistration(username, email, secret = password) {
    const account = await MiniHermesE2EEClient.createAccount(username, secret);
    return call("/auth/register", post({ email, registration: { username, auth_credential: account.auth_credential,
      kdf: account.kdf, public_bundle: account.public_bundle, account_vault: account.account_vault } }));
  }
  async function register(name, email = `acct.${suffix}.${name}@gmail.com`, secret = password) {
    const username = `acct_${suffix}_${name}`;
    const pending = await startRegistration(username, email, secret);
    assert.equal(pending.status, 202);
    const { code } = await mailedCode(email);
    assert.equal((await ok("/auth/verify-email", post({ verification_id: pending.body.verification_id, code }))).username, username);
    return { username, email };
  }
  async function login(username, secret = password) {
    const { kdf } = await ok("/auth/params?username=" + encodeURIComponent(username));
    const credential = (await MiniHermesE2EEClient.deriveCredentials(username, secret, kdf)).auth_credential;
    const session = await ok("/auth/login", post({ username, auth_credential: credential }));
    return { username, credential, id: session.user_id, token: session.access_token };
  }
  async function connect(account) {
    const ticket = await ok("/auth/ws-ticket", post({}, account.token));
    const url = new URL(process.env.CHAT_WS_TEST_URL || ticket.ws_url);
    url.searchParams.set("ticket", ticket.ticket);
    const socket = new WebSocket(url);
    const events = [];
    socket.addEventListener("message", ({ data }) => events.push(JSON.parse(data)));
    const closed = new Promise((resolve) => socket.addEventListener("close", resolve, { once: true }));
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", () => reject(new Error("gateway connect failed")), { once: true });
    });
    t.after(() => socket.close());
    return { events, closed };
  }
  async function until(check, message) {
    const deadline = Date.now() + 8000;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > deadline) throw new Error("timed out: " + message);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  const gone = await register("gone");
  await t.test("registration rejects bad codes and unusable names", async () => {
    const taken = await startRegistration(gone.username.toUpperCase(), `acct.${suffix}.other@gmail.com`);
    assert.deepEqual([taken.status, taken.body.error], [409, "username already exists"]);
    assert.equal((await startRegistration(`acct${suffix}@gmail.com`, `acct.${suffix}.other@gmail.com`)).status, 400);
    const email = `acct.${suffix}.retry@gmail.com`;
    const pending = await startRegistration(`acct_${suffix}_retry`, email);
    const { code, subject } = await mailedCode(email);
    assert.match(subject, /xác thực tài khoản/);
    const id = pending.body.verification_id;
    assert.equal((await call("/auth/verify-email", post({ verification_id: id, code: code === "000000" ? "000001" : "000000" }))).status, 400);
    assert.equal((await call("/auth/resend-otp", post({ verification_id: id }))).status, 200);
    const replacement = (await mailedCode(email, 1)).code;
    assert.equal((await call("/auth/resend-otp", post({ verification_id: id }))).status, 429);
    assert.equal((await call("/auth/verify-email", post({ verification_id: id, code: replacement }))).status, 201);
  });

  await t.test("Gmail sign-in lists the accounts of a verified address", async () => {
    const second = await register("second", gone.email, "a different password 2026!");
    const before = (await mailTo(gone.email)).length;
    const start = await ok("/auth/email-login", post({ email: gone.email.toUpperCase() }));
    const { code, subject } = await mailedCode(gone.email, before);
    assert.match(subject, /đăng nhập/);
    const { accounts } = await ok("/auth/verify-email-login", post({ verification_id: start.verification_id, code }));
    assert.deepEqual(accounts.map((account) => account.username).sort(), [gone.username, second.username].sort());
    const { kdf } = accounts.find((account) => account.username === second.username);
    const credential = await MiniHermesE2EEClient.deriveCredentials(second.username, "a different password 2026!", kdf);
    await ok("/auth/login", post({ username: second.username, auth_credential: credential.auth_credential }));
    assert.equal((await call("/auth/verify-email-login", post({ verification_id: start.verification_id, code }))).status, 400);
    // An unknown address gets the same answer.
    assert.equal((await call("/auth/email-login", post({ email: `nobody.${suffix}@gmail.com` }))).status, 202);
  });

  await t.test("password guessing is limited per account", async () => {
    const { username } = await register("guessed");
    const wrong = Buffer.alloc(32, 7).toString("base64");
    const guesses = await Promise.all(Array.from({ length: 30 }, () => call("/auth/login", post({ username, auth_credential: wrong }))));
    assert.equal(guesses.filter((guess) => guess.status === 401).length, 10);
    assert.equal(guesses.filter((guess) => guess.status === 429).length, 20);
  });

  await t.test("deletion is permanent and other people see it at once", async () => {
    const friend = await login((await register("friend")).username);
    const member = await login((await register("member")).username);
    const actor = await login(gone.username);
    for (const other of [friend, member]) {
      await ok(`/contacts/${other.id}/friend`, post(undefined, actor.token));
      await ok(`/contacts/${actor.id}/accept-friend`, post(undefined, other.token));
    }
    // The deleted account is the only admin here. The friend joined first.
    const group = await ok("/threads/group", post({ name: "nhóm thử xóa", member_ids: [friend.id] }, actor.token));
    await ok(`/threads/${group.id}/members`, post({ user_id: member.id }, actor.token));
    const direct = await ok("/threads/direct", post({ peer_id: friend.id }, actor.token));
    const watching = await connect(friend), own = await connect(actor);
    const ringing = await ok(`/threads/${direct.id}/calls`, post({ mediaType: "audio", clientRequestId: crypto.randomUUID() }, actor.token));

    const remove = (credential) => call("/account", { method: "DELETE", token: actor.token, body: { current_credential: credential } });
    const refused = await remove(Buffer.alloc(32, 9).toString("base64"));
    assert.deepEqual([refused.status, refused.body.error], [400, "invalid current credential"]);
    assert.equal((await call("/users", { token: actor.token })).status, 200);
    const eventsBefore = watching.events.length;
    const deleted = await remove(actor.credential);
    assert.deepEqual([deleted.status, deleted.body], [200, { ok: true }]);

    // The session, its socket and every way to sign in are gone.
    assert.equal((await call("/users", { token: actor.token })).status, 401);
    await until(() => Promise.race([own.closed.then(() => true), new Promise((resolve) => setTimeout(resolve, 50, false))]), "socket closed");
    assert.equal((await call("/auth/params?username=" + gone.username)).status, 404);
    assert.equal((await call("/auth/login", post({ username: gone.username, auth_credential: actor.credential }))).status, 401);

    // Friends learn about it without reloading.
    const news = (type) => until(() => watching.events.slice(eventsBefore).find((event) => event.type === type), type);
    await news("contacts.changed");
    assert.equal((await news("call.ended")).call_id, ringing.id);
    const farewell = await until(() => watching.events.slice(eventsBefore).find((event) => event.thread_id === group.id && event.kind === "system"), "group notice");
    assert.match(farewell.content, /đã xóa tài khoản và rời nhóm; .* trở thành quản trị viên/);
    assert.ok(!farewell.content.includes(gone.username));
    for (const viewer of [friend, member]) {
      const entry = (await ok("/users", { token: viewer.token })).find((person) => person.id === actor.id);
      assert.deepEqual([entry.username, entry.contact, entry.avatar], ["Tài khoản đã xóa", "deleted", ""]);
    }
    const members = await ok(`/threads/${group.id}/members`, { token: friend.token });
    assert.deepEqual(members.map((person) => [person.id, person.role]).sort(), [[friend.id, "admin"], [member.id, "member"]].sort());
    assert.equal((await ok("/threads", { token: friend.token })).find((thread) => thread.id === direct.id).peer.username, "Tài khoản đã xóa");
    assert.equal((await call(`/threads/${direct.id}/messages`, post({ message_id: crypto.randomUUID(), content: "x" }, friend.token))).status >= 400, true);

    // The name and the Gmail address can be used again, as a new account.
    const mailed = (await mailTo(gone.email)).length;
    const again = await startRegistration(gone.username, gone.email);
    assert.equal(again.status, 202);
    const { code } = await mailedCode(gone.email, mailed);
    await ok("/auth/verify-email", post({ verification_id: again.body.verification_id, code }));
    const reborn = await login(gone.username);
    assert.notEqual(reborn.id, actor.id);
    assert.deepEqual(await ok("/threads", { token: reborn.token }), []);
  });
});
