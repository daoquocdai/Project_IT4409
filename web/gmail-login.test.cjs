const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const userID = "11111111-1111-4111-8111-111111111111";

function fixture({ accounts = [], usernames = [], passwords = {} } = {}) {
  const element = () => ({ value: "", type: "password", textContent: "", hidden: false, disabled: false, events: {}, children: [],
    addEventListener(name, fn) { this.events[name] = fn; }, setAttribute() {}, removeAttribute() {}, focus() {},
    append(...items) { this.children.push(...items); }, replaceChildren() { this.children = []; } });
  const nodes = {};
  const node = (id) => nodes[id] ||= element();
  const form = node("login-form"), codeForm = node("email-login-form");
  form.elements = { username: element(), password: element() };
  form.querySelector = () => element();
  codeForm.elements = { code: element() };
  codeForm.reset = () => { codeForm.elements.code.value = ""; };
  codeForm.hidden = node("account-picker").hidden = true;
  const calls = [], stored = {};
  let location = "";
  const token = "x." + Buffer.from(JSON.stringify({ sub: userID })).toString("base64url") + ".x";
  const fetch = async (url, options) => {
    const body = options?.body && JSON.parse(options.body);
    calls.push({ url, body });
    const reply = (status, value) => ({ ok: status < 300, status, json: async () => value });
    if (url.startsWith("/auth/params")) {
      const username = decodeURIComponent(url.split("=")[1]);
      return usernames.includes(username) ? reply(200, { username, kdf: {} }) : reply(404, { error: "user not found" });
    }
    if (url === "/auth/email-login") return reply(202, { verification_id: "challenge" });
    if (url === "/auth/verify-email-login") return body.code === "123456" ? reply(200, { accounts }) : reply(400, { error: "invalid or expired code" });
    if (url === "/auth/login") {
      return body.auth_credential === body.username + ":" + passwords[body.username]
        ? reply(200, { access_token: token, user_id: userID }) : reply(401, { error: "invalid username or password" });
    }
    return reply(200, { ok: true });
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, "auth.js"), "utf8"), vm.createContext({
    document: { body: { dataset: { authPage: "login" } }, querySelector: (selector) => node(selector.slice(1)), createElement: element },
    URLSearchParams, location: { search: "", replace: (value) => { location = value; } }, atob, fetch, setInterval: () => 1, clearInterval() {},
    sessionStorage: { setItem: (key, value) => { stored[key] = value; } }, MiniHermesWASM: { load: async () => {} },
    MiniHermesE2EEClient: { normalizeUsername: (value) => value.trim().toLowerCase(), validKey: () => true,
      deriveCredentials: async (username, password) => ({ auth_credential: username + ":" + password, vault_key: "key" }) },
  }));
  const submit = async (target) => target.events.submit({ preventDefault() {} });
  return { nodes, form, codeForm, calls, stored, submit, get location() { return location; },
    async enter(username, password) { form.elements.username.value = username; form.elements.password.value = password; await submit(form); },
    async code(value) { codeForm.elements.code.value = value; await submit(codeForm); } };
}

test("a username still signs in directly", async () => {
  const f = fixture({ usernames: ["alice"], passwords: { alice: "password one" } });
  await f.enter("Alice", "password one");
  assert.equal(f.location, "/app");
  assert.deepEqual(f.calls.map((call) => call.url), ["/auth/params?username=alice", "/auth/login"]);
});

test("a Gmail address signs in to its only account after the code", async () => {
  const f = fixture({ accounts: [{ username: "alice", kdf: {} }], passwords: { alice: "password one" } });
  await f.enter("Alice@Gmail.com", "password one");
  assert.equal(f.location, "");
  assert.equal(f.form.hidden, true);
  assert.equal(f.codeForm.hidden, false);
  await f.code("000000");
  assert.match(f.nodes["email-login-error"].textContent, /không đúng hoặc đã hết hạn/);
  await f.code("123456");
  assert.equal(f.location, "/app");
  assert.equal(f.stored["mini-hermes.username"], "alice");
  // Only derived credentials leave the device, never the password itself.
  assert.ok(f.calls.filter((call) => call.url !== "/auth/login").every((call) => !JSON.stringify(call).includes("password one")));
});

test("a Gmail address with several accounts asks which one to open", async () => {
  const f = fixture({ accounts: [{ username: "alice", kdf: {} }, { username: "bob", kdf: {} }], passwords: { bob: "password two" } });
  await f.enter("shared@gmail.com", "password two");
  await f.code("123456");
  const choices = f.nodes["account-choices"].children;
  assert.equal(f.nodes["account-picker"].hidden, false);
  assert.deepEqual(choices.map((choice) => choice.textContent), ["alice", "bob"]);
  await choices[1].events.click();
  assert.equal(f.location, "/app");
  assert.equal(f.stored["mini-hermes.username"], "bob");
});

test("a wrong password keeps the found username so no second code is needed", async () => {
  const f = fixture({ accounts: [{ username: "alice", kdf: {} }], usernames: ["alice"], passwords: { alice: "password one" } });
  await f.enter("alice@gmail.com", "wrong password");
  await f.code("123456");
  assert.equal(f.location, "");
  assert.equal(f.form.hidden, false);
  assert.equal(f.form.elements.username.value, "alice");
  assert.equal(f.form.elements.password.value, "");
  assert.match(f.nodes.error.textContent, /Mật khẩu của tài khoản alice không đúng/);
  await f.enter(f.form.elements.username.value, "password one");
  assert.equal(f.location, "/app");
});

test("unknown names and other email providers do not request a code", async () => {
  const f = fixture();
  for (const name of ["nobody", "nobody@example.com"]) {
    await f.enter(name, "password one");
    assert.match(f.nodes.error.textContent, /không đúng/);
  }
  assert.ok(f.calls.every((call) => call.url.startsWith("/auth/params")));
});
