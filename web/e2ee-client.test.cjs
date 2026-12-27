// Run after building the matching Go/WASM artifacts: node --test web/e2ee-client.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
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
  const vm = require("node:vm");
  function element(tag = "div") {
    return { tag, hidden: false, disabled: false, value: "", checked: false, textContent: "", dataset: {},
      children: [], events: {}, scrollHeight: 100, scrollTop: 0, clientHeight: 100, elements: {},
      style: {}, classList: { add() {}, remove() {}, toggle() {} }, get options() { return this.children.filter((child) => child.tag === "option"); },
      addEventListener(name, listener) { this.events[name] = listener; },
      append(...items) { this.children.push(...items); if (this.tag === "select" && !this.value) this.value = this.options[0]?.value || ""; },
      replaceChildren(...items) { this.children = []; if (this.tag === "select") this.value = ""; this.append(...items); },
      reset() { for (const item of Object.values(this.elements)) item.value = ""; },
      async play() {}, pause() {}, load() {}, focus() {}, scrollIntoView() { this.scrolled = true; },
      showModal() { this.open = true; }, close() { this.open = false; this.events.close?.(); }, setAttribute() {}, removeAttribute(name) { if (name === "maxlength") this.maxLength = -1; },
      querySelectorAll(selector) {
        const descendants = this.children.flatMap((child) => [child, ...child.querySelectorAll("*")]);
        if (selector === "input:checked") return descendants.filter((child) => child.tag === "input" && child.checked);
        if (selector === "[data-presence-user-id]") return descendants.filter((child) => "presenceUserId" in child.dataset);
        return descendants;
      },
      querySelector(selector) {
        if (selector === ".message:last-child") return this.children.filter(item => item.dataset?.seq).at(-1);
        const session = selector.match(/^\[data-session-id="([^"]+)"\]$/);
        if (session) return this.children.find(item => item.dataset?.sessionId === session[1]) || null;
        return this.children.find(item => item.tag === selector) || null;
      },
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
  const timers = new Map(), windowEvents = {}, documentEvents = {};
  let timerID = 0, now = 0;
  const context = vm.createContext({ console, crypto, WebAssembly, isSecureContext: true,
    MiniHermesWASM, MiniHermesE2EEStorage, Headers, AbortController, AbortSignal, URL, URLSearchParams,
    atob, btoa, structuredClone, WebSocket: Socket, innerWidth: 100, innerHeight: 100,
    location: { origin: "https://chat.test" }, fetch: fetchAPI,
    setInterval() { return 0; }, clearInterval() {}, setTimeout(callback, delay) { timers.set(++timerID, { callback, due: now + delay }); return timerID; },
    clearTimeout(id) { timers.delete(id); }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    sessionStorage: { getItem: (key) => cache.get(key) ?? null, setItem: (key, value) => cache.set(key, value),
      removeItem: (key) => cache.delete(key) },
    window: { addEventListener(name, listener) { windowEvents[name] = listener; }, matchMedia: () => ({matches:false}), innerWidth: 100, innerHeight: 100 },
    document: { getElementById: id => nodes.get(id), createTextNode: text => ({textContent:text}), visibilityState: "visible", querySelector: (selector) => nodes.get(selector.slice(1)) || null,
      createElement: element, createElementNS: (_, tag) => element(tag), addEventListener(name, listener) { documentEvents[name] = listener; } } });
  for (const file of ["e2ee.js", "realtime-core.js", "call-api.js", "social.js", "conversation-tools.js", "app.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, file), "utf8"), context, { filename: file });
  }
  return { context, nodes, cache, timers, sockets, windowEvents, documentEvents,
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
  const calls = [];
  const ui = browserFixture(async (url, options = {}) => {
    const call = { url, method: options.method || "GET", raw: options.body,
      body: options.body ? JSON.parse(options.body) : null };
    calls.push(call);
    return handler(call);
  });
  ui.context.fixtureUsers = [{ id: A, username: "alice" }, { id: B, username: "bob", contact:"friends" }];
  ui.context.fixtureThread = { id: T, kind: "group", name: "Fixture group", role: "admin", member_count: 2,
    joined_seq: 1, last_seq: 0, last_read_seq: 0, unread_count: 0 };
  ui.run(`state.token = "fixture-token"; state.currentUserID = fixtureUsers[0].id;
    state.currentUsername = fixtureUsers[0].username; state.users = fixtureUsers;
    state.e2ee = { canRead: () => true, canSend: () => true,
      snapshot: () => ({ status: "ready", pending: [] }), close: async () => {} };
    state.currentCache = reconcileThreadSummary(fixtureThread); state.threadID = fixtureThread.id;
    state.currentCache.messagesLoaded = true; renderThreadHeading(); renderPeerList();`);
  return { ...ui, calls, submit: () => ui.nodes.get("message-form").events.submit({ preventDefault() {} }),
    refresh: () => ui.nodes.get("refresh-users-button").events.click(),
    socketEvent(event) { ui.context.fixtureEvent = JSON.stringify(event); ui.run("handleSocketMessage(fixtureEvent)"); } };
}

function sentMessage(call, seq = 1) {
  return { id: call.body.message_id, thread_id: T, sender_id: A, seq, kind: "text", content_format: "plaintext",
    content: call.body.content, created_at: "2026-10-11T00:00:00Z" };
}

test("save actions download attachments to the device with their original filename", async () => {
  const downloads = [];
  const content = new Blob(["file contents"]);
  const ui = frontendFixture(call => {
    assert.match(call.url,/^\/attachments\/.+\/content$/);
    return {ok:true,status:200,blob:async () => content};
  });
  ui.context.URL = class extends URL {
    static createObjectURL(blob) {
      assert.equal(blob.size,content.size);
      return "blob:download-fixture";
    }
  };
  ui.context.document.body = {append(link) {
    link.click = () => downloads.push({name:link.download,url:link.href});
    link.remove = () => {};
  }};
  const attachmentId = crypto.randomUUID();
  ui.context.photo = {attachmentId,algorithm:"none",name:"anh-nhom.png",mimeType:"image/png",sizeBytes:content.size};
  ui.context.file = {...ui.context.photo,name:"tai-lieu.txt",mimeType:"application/octet-stream"};
  const photoCard = ui.run("attachmentCard(photo)");
  const savePhoto = photoCard.children.find(node => node.textContent === "Lưu ảnh về máy");
  assert.ok(savePhoto);
  savePhoto.events.click();
  await new Promise(setImmediate);
  const menu = ui.run(`messageActions(state.currentCache,{id:"fixture"},false,{type:"group_attachment",attachments:[file]})`);
  const saveFile = menu.querySelectorAll("*").find(node => node.textContent === "Lưu tệp về máy");
  assert.ok(saveFile);
  saveFile.events.click();
  await new Promise(setImmediate);
  assert.deepEqual(downloads,[
    {name:"anh-nhom.png",url:"blob:download-fixture"},
    {name:"tai-lieu.txt",url:"blob:download-fixture"}
  ]);
  assert.equal(ui.calls.length,2);
});

test("group attachments upload once, retry the same message, and show a file card after send", async () => {
  const attachmentId = crypto.randomUUID();
  let attempts = 0, uploads = 0;
  const ui = frontendFixture(call => {
    if (call.url.endsWith("/messages") && call.method === "POST") {
      attempts += 1;
      return attempts === 1 ? apiResponse({error:"temporary"},503) : apiResponse(sentMessage(call),201);
    }
    return apiResponse([]);
  });
  ui.context.FormData = FormData;
  ui.context.fixtureFile = new File(["group attachment"],"fixture.txt",{type:"text/plain"});
  ui.context.XMLHttpRequest = class {
    handlers = {};
    upload = {addEventListener() {}};
    open(method,url) { assert.equal(method,"POST"); assert.ok(url.endsWith("/attachments")); }
    setRequestHeader() {}
    addEventListener(name,handler) { this.handlers[name] = handler; }
    send(data) {
      uploads += 1;
      assert.equal(data.get("file").size,ui.context.fixtureFile.size);
      this.status = 201;
      this.response = {attachmentId};
      this.handlers.load();
      this.handlers.loadend();
    }
  };
  ui.run("selectAttachment(fixtureFile)");
  assert.equal(ui.nodes.get("attachment-draft").hidden,false);
  assert.equal(ui.nodes.get("send-button").disabled,false);
  await ui.submit();
  const posts = ui.calls.filter(call => call.method === "POST" && call.url.endsWith("/messages"));
  assert.equal(uploads,1);
  assert.equal(posts.length,2);
  assert.equal(posts[0].raw,posts[1].raw);
  assert.deepEqual(posts[1].body.attachment_ids,[attachmentId]);
  assert.equal(JSON.parse(posts[1].body.content).attachments[0].name,"fixture.txt");
  assert.equal(ui.nodes.get("attachment-draft").hidden,true);
  assert.ok(ui.nodes.get("history").querySelectorAll("*").some(node => node.className === "attachment-card"));
});

test("typing status stays in its conversation and clears when the sender posts", () => {
  const ui = frontendFixture(() => apiResponse(null,204));
  const typing = { type:"thread.typing", thread_id:T, sender_id:B, recipient_id:A, expires_at:Date.now() + 5000 };
  const status = ui.nodes.get("typing-status");
  ui.socketEvent({ ...typing, thread_id:OFFLINE });
  assert.equal(status.hidden,true);
  ui.socketEvent(typing);
  assert.equal(status.hidden,false);
  assert.match(status.textContent,/bob đang nhập/i);
  ui.socketEvent({ ...sentMessage({body:{message_id:crypto.randomUUID(),content:"test"}}),
    type:"message.created", message_id:crypto.randomUUID(), sender_id:B, recipient_id:A });
  assert.equal(status.hidden,true);
  ui.socketEvent({ ...typing, expires_at:Date.now() - 50 });
  assert.equal(status.hidden,true);
});

test("a group video call receives video without a camera and negotiates with each participant independently", async () => {
  const ui = browserFixture(async () => apiResponse(null,204));
  const created = [], sent = [], slow = deferred();
  const attempt = {id:"room",thread_id:T,media_type:"video",status:"open",version:1};
  const participants = ["a","b","z"].map(session_id => ({session_id,status:"ready",name:session_id}));
  ui.context.navigator = {mediaDevices:{async getUserMedia({video}) {
    if (video) throw Object.assign(new Error("camera unavailable"),{name:"NotFoundError"});
    return {getTracks:() => [{kind:"audio"}],getVideoTracks:() => []};
  }}};
  ui.context.CSS = {escape:value => value};
  ui.context.MediaStream = class {};
  ui.context.RTCPeerConnection = class {
    constructor() { this.transceivers = []; created.push(this); }
    addTrack() {}
    addTransceiver(kind, options) { this.transceivers.push([kind,options.direction]); }
    async setRemoteDescription(description) { this.remoteDescription = description; }
    async createAnswer() { return {type:"answer",sdp:"answer"}; }
    async setLocalDescription(description) { this.localDescription = {toJSON:() => description}; }
  };
  Object.assign(ui.context.window.MiniHermesCallAPI,{
    groupCreate: async () => attempt,
    groupJoin: async () => ({...attempt,participants,self_session_id:"z"}),
    groupReady: async () => ({...attempt,participants}),
    async groupSignal(_,type,source,target,payload) {
      sent.push({type,source,target,payload});
      if (target === "a") await slow.promise;
    }
  });
  ui.run(fs.readFileSync(path.join(__dirname,"group-call-manager.js"),"utf8"));
  ui.windowEvents.DOMContentLoaded();
  const manager = ui.context.window.MiniHermesGroupCalls;
  await manager.start({id:T,kind:"group"},"video",A);
  assert.equal(created.length,2);
  assert.deepEqual(created.map(peer => peer.transceivers),[[["video","recvonly"]],[["video","recvonly"]]]);
  assert.equal(ui.nodes.get("group-camera-btn").hidden,true);
  for (const sender of ["a","b"]) manager.handleEvent({
    type:"group-call.offer",call_id:attempt.id,from_session_id:sender,target_session_id:"z",
    payload:{type:"offer",sdp:"offer-"+sender,offer_id:"id-"+sender}
  });
  await new Promise(setImmediate);
  assert.deepEqual(sent.map(item => [item.target,item.payload.offer_id]),[["a","id-a"],["b","id-b"]]);
  slow.resolve();
});

test("the speaker switch mutes received media and retries blocked playback", async () => {
  const ui = browserFixture(async () => apiResponse(null,204));
  const button = ui.nodes.get("speaker-btn");
  let blocked = true;
  const media = {muted:false,srcObject:{getAudioTracks:() => [{}]},async play() {
    if (blocked) throw new Error("autoplay blocked");
  }};
  const speaker = ui.context.window.MiniHermesCallAPI.createSpeakerControl(button,() => [media]);
  speaker.reset();
  speaker.play(media);
  await new Promise(setImmediate);
  assert.equal(button.textContent,"Bật loa");
  blocked = false;
  button.onclick();
  await new Promise(setImmediate);
  assert.equal(media.muted,false);
  assert.equal(button.textContent,"Tắt loa");
  button.onclick();
  assert.equal(media.muted,true);
  const newPeer = {muted:false,async play() {}};
  speaker.play(newPeer);
  assert.equal(newPeer.muted,true);
});

test("group calls adapt video, control the camera and recover signaling", async () => {
  const ui = browserFixture(async () => apiResponse(null,204));
  const intervals = new Map(), connections = [], signals = [];
  const camera = { kind:"video", enabled:true };
  const microphone = { kind:"audio", enabled:true };
  const room = {id:"room",thread_id:T,media_type:"video",status:"open",version:1};
  let bitrate = 150000;
  ui.context.navigator = {onLine:true,mediaDevices:{async getUserMedia() {
    return {getTracks:() => [microphone,camera],getVideoTracks:() => [camera],getAudioTracks:() => [microphone]};
  }}};
  ui.context.CSS = {escape:value => value};
  ui.context.MediaStream = class {};
  ui.context.setInterval = (callback, delay) => intervals.set(delay,callback);
  ui.context.RTCPeerConnection = class {
    connectionState = "connected";
    constructor() { connections.push(this); }
    addTrack(track) {
      const sender = {
        track, parameters:{encodings:[{}]},
        replaceTrack: async next => { sender.track = next; },
        getParameters: () => structuredClone(sender.parameters),
        setParameters: async parameters => { sender.parameters = parameters; }
      };
      this[track.kind] = sender;
      return sender;
    }
    async getStats() {
      return new Map([["pair",{type:"candidate-pair",state:"succeeded",nominated:true,availableOutgoingBitrate:bitrate}]]);
    }
    close() { this.connectionState = "closed"; }
  };
  const participants = ["a","z"].map(session_id => ({session_id,status:"ready",name:session_id}));
  Object.assign(ui.context.window.MiniHermesCallAPI,{
    groupCreate: async () => room,
    groupJoin: async () => ({...room,participants,self_session_id:"z"}),
    groupReady: async () => ({...room,participants}),
    async groupSignal(_,type,source,target,payload) { signals.push({type,target,payload}); }
  });
  ui.run(fs.readFileSync(path.join(__dirname,"group-call-manager.js"),"utf8"));
  ui.windowEvents.DOMContentLoaded();
  const manager = ui.context.window.MiniHermesGroupCalls;
  await manager.start({id:T,kind:"group"},"video",A);
  const [peer] = connections;
  const settle = () => new Promise(setImmediate);
  await settle();
  assert.equal(peer.video.parameters.encodings[0].maxBitrate,420000);
  const quality = intervals.get(3000);
  for (let i=0;i<2;i++) { await quality(); await settle(); }
  assert.equal(peer.video.parameters.encodings[0].maxBitrate,100000);
  assert.match(ui.nodes.get("group-call-network").textContent,/Mạng yếu/);
  bitrate = 600000;
  for (let i=0;i<4;i++) { await quality(); await settle(); }
  assert.equal(peer.video.parameters.encodings[0].maxBitrate,420000);
  const toggle = ui.nodes.get("group-camera-btn");
  assert.equal(ui.nodes.get("end-group-call-btn").hidden,true);
  toggle.onclick();
  await settle();
  assert.equal(camera.enabled,false);
  assert.equal(peer.video.track,null);
  assert.equal(peer.audio.track,microphone);
  toggle.onclick();
  await settle();
  assert.equal(camera.enabled,true);
  assert.equal(peer.video.track,camera);
  peer.connectionState = "disconnected";
  peer.onconnectionstatechange();
  await settle();
  assert.equal(signals.at(-1).type,"group-call.reconnect");
  assert.match(ui.nodes.get("group-call-network").textContent,/Đang kết nối lại/);
});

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

test("a wrapped existing vault key preserves encrypted history with a newly derived password key", { timeout: 300000 }, async () => {
  require("./wasm_exec.js");
  const { wrap, unwrap } = require("./vault-key-wrap.js");
  const alice = await MiniHermesE2EEClient.createAccount("alice", "Alice old password!");
  const bob = await MiniHermesE2EEClient.createAccount("bob", "Bob old password!");
  const api = server(new Map([[A, alice], [B, bob]]));
  const original = MiniHermesE2EEClient.create({ apiURL:"https://chat.test", userID:A, username:"alice", vaultKey:alice.vault_key, request:api.request(A) });
  await original.start();
  const sent = await original.send(toB(), "message before password change");
  const next = await MiniHermesE2EEClient.deriveCredentials("alice", "Alice new password!", alice.kdf);
  assert.notEqual(next.auth_credential, alice.auth_credential);
  assert.notEqual(next.vault_key, alice.vault_key);
  const record = await wrap(A, next.vault_key, alice.vault_key);
  const stableVaultKey = await unwrap(A, next.vault_key, record);
  const restored = MiniHermesE2EEClient.create({ apiURL:"https://chat.test", userID:A, username:"alice", vaultKey:stableVaultKey, request:api.request(A) });
  await restored.start();
  assert.equal((await restored.receive(toB(), sent)).plaintext, "message before password change");
  assert.equal(restored.fingerprint, original.fingerprint);
  await assert.rejects(unwrap(A, alice.vault_key, record));
});

test("fixed multi-device sessions, concurrent initialization, password recovery and exact retries", { timeout: 300000 }, async () => {
  require("./wasm_exec.js");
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
  const separate = await a2.send(toB(), "retry unchanged");
  assert.notEqual(separate.id, pending.message_id, "a new send must not reuse the earlier pending message");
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
  require("./wasm_exec.js");
  const password = "One password for ui account!";
  const userID = crypto.randomUUID();
  const groupID = crypto.randomUUID();
  const logs = [], groupMessages = [];
  let registered;
  const jwt = "header." + Buffer.from(JSON.stringify({ sub: userID })).toString("base64url") + ".signature";
  const group = { id: groupID, kind: "group", name: "UI group", role: "admin", member_count: 2,
    joined_seq: 1, last_seq: 0, last_read_seq: 0, unread_count: 0 };
  async function fetchAPI(url, options = {}) {
    const body = options.body ? JSON.parse(options.body) : null;
    logs.push({ url, method: options.method || "GET", body, authorization: options.headers.get("Authorization") });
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
    assert.equal(options.headers.get("Authorization"), "Bearer " + jwt);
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
  assert.equal(first.cache.has("mini-hermes.vault-key.v2"), true);
  assert.equal([...first.cache.values()].includes(password), false);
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
  for (const instance of [first, reload, fresh]) instance.nodes.get("logout-button").events.click();
});

test("composer only submits once with Enter and leaves Shift+Enter and IME input alone", async () => {
  const request = deferred();
  const ui = frontendFixture(() => request.promise);
  const input = ui.nodes.get("content"), send = ui.nodes.get("send-button");
  let sending;
  ui.nodes.get("message-form").requestSubmit = (button) => {
    assert.equal(button, send);
    sending = ui.submit();
  };
  const enter = (options = {}) => {
    let prevented = false;
    input.events.keydown({ key: "Enter", ...options, preventDefault() { prevented = true; } });
    return prevented;
  };
  input.value = "  \n ";
  input.events.input();
  assert.equal(send.disabled, true);
  enter();
  input.value = "Chào bạn\n🙂";
  input.events.input();
  assert.equal(send.disabled, false);
  assert.equal(enter({ shiftKey: true }), false);
  assert.equal(enter({ isComposing: true }), false);
  assert.equal(enter({ keyCode: 229 }), false);
  enter({ repeat: true });
  assert.equal(ui.calls.length, 0);
  assert.equal(enter(), true);
  assert.equal(send.disabled, true);
  enter();
  assert.equal(ui.calls.length, 1);
  request.resolve(apiResponse(sentMessage(ui.calls[0])));
  await sending;
  assert.equal(input.value, "");
  assert.equal(send.disabled, true);
  assert.equal(ui.nodes.get("send-label").textContent, "Gửi");
});

function voiceFixture(handler = () => apiResponse([]), size = 512) {
  const ui = frontendFixture(handler);
  const track = { stopped: false, stop() { this.stopped = true; } };
  class Recorder {
    static isTypeSupported() { return true; }
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob([new Uint8Array(size)], { type: "audio/webm" }) });
        this.onstop();
      });
    }
  }
  Object.assign(ui.context, { Blob, File, MediaRecorder: Recorder, performance: { now: () => ui.time },
    navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } },
    direct: toB(), otherID: OFFLINE });
  ui.time = 0;
  ui.run(fs.readFileSync(path.join(__dirname, "voice-recorder.js"), "utf8"));
  ui.run(`Object.assign(window, { setTimeout, clearTimeout, setInterval, clearInterval() {} });
    voiceRecordingDuration.before = voicePreviewPlayer.after = () => {};
    state.currentCache.summary = direct;
    reconcileThreadSummary({ ...fixtureThread, id: otherID }).messagesLoaded = true;`);
  ui.nodes.get("voice-record-button").events.click();
  return { ui, track };
}

test("an empty WebM header is never offered as a voice message", async () => {
  const { ui, track } = voiceFixture(undefined, 110);
  await new Promise(setImmediate);
  ui.time = 1400;
  ui.run("voiceRecorder.stop()");
  await new Promise(setImmediate);
  assert.equal(track.stopped, true);
  assert.equal(ui.run("voiceDraft"), null);
  assert.equal(ui.run("voiceState"), "idle");
});

test("a late voice timeout preserves a valid preview only in the original chat", async () => {
  const { ui, track } = voiceFixture();
  await new Promise(setImmediate);
  ui.time = 300005;
  await ui.advance(300000);
  assert.equal(track.stopped, true);
  assert.equal(ui.run("voiceDraft.durationMs"), 300000);
  await ui.run("openThread(direct.id)");
  assert.equal(ui.run("voiceDraft.origin.cache === state.currentCache"), true);
  await ui.run("openThread(otherID)");
  assert.equal(ui.run("voiceDraft"), null);
  assert.equal(ui.run("voicePreviewURL"), null);
});

test("switching chats stops the microphone and ignores delayed recorder callbacks", async () => {
  const { ui, track } = voiceFixture();
  await new Promise(setImmediate);
  assert.equal(ui.run("voiceState"), "recording");
  ui.run("globalThis.oldRecorder = voiceRecorder");
  await ui.run("openThread(otherID)");
  assert.equal(track.stopped, true);
  ui.run("oldRecorder.onState('recording'); oldRecorder.onReady({ blob: new Blob(['late']), mimeType: 'audio/webm', durationMs: 500 })");
  assert.equal(ui.run("voiceState"), "idle");
  assert.equal(ui.run("voiceDraft"), null);
});

test("opening an uncached direct chat cancels pending microphone access before the API responds", async () => {
  const reply = deferred();
  const { ui, track } = voiceFixture(() => reply.promise);
  assert.equal(ui.run("voiceState"), "requesting");
  const opening = ui.run("openDirect(otherID)");
  await new Promise(setImmediate);
  assert.equal(track.stopped, true);
  assert.equal(ui.run("voiceState"), "idle");
  reply.resolve(apiResponse({ error: "unavailable" }, 503));
  await opening;
  assert.equal(ui.run("voiceDraft"), null);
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
    assert.equal(ui.nodes.get("send-label").textContent, "Gửi");
    assert.doesNotMatch(ui.nodes.get("error").textContent, /Gửi lại/);
  }
  const content = "\u0085 " + "🙂".repeat(1000) + " \u3000";
  ui.nodes.get("content").value = content;
  ui.nodes.get("content").events.input();
  assert.equal(ui.nodes.get("error").textContent, "");
  await ui.submit();
  assert.equal(generated, 1);
  assert.equal(ui.calls[0].body.content, content, "validation must preserve the original send body");
  assert.equal(ui.nodes.get("content").maxLength, -1, "HTML UTF-16 maxlength must not truncate 1000 astral points");
  assert.equal(ui.run('validGroupContent("\\ufeff")'), true, "Go TrimSpace preserves U+FEFF");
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
    assert.equal(ui.nodes.get("send-label").textContent, "Gửi");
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
    assert.equal(ui.nodes.get("send-label").textContent, "Gửi lại");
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
  assert.equal(ui.nodes.get("send-label").textContent, "Gửi lại");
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
      assert.equal(ui.run("state.token"), "", "a current-session 401 must retain the existing logout behavior");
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
    switched.run(`clearSession(); state.token = "new-account-token"; state.currentUserID = "${B}";
      state.currentUsername = "bob"; state.currentCache = reconcileThreadSummary({ ...fixtureThread });
      state.currentCache.messagesLoaded = true; state.threadID = fixtureThread.id;
      state.currentCache.pendingSend = { messageID: "new-account-pending", content: "account B draft", inFlight: false };
      contentInput.value = "account B draft"; renderThreadHeading(); showError("account B error");`);
    oldReply.resolve(status === 200 ? apiResponse(sentMessage(switched.calls[0])) : apiResponse({ error: "old error" }, status));
    await oldSending;
    assert.equal(switched.run("state.token"), "new-account-token");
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
    assert.equal(ui.nodes.get("send-label").textContent, "Gửi lại");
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
  ui.run(`clearSession(); state.token = "replacement-token"; state.currentUserID = "${B}";`);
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
  ui.nodes.get("add-member-dialog").open = true;
  ui.run("renderInviteOptions(state.currentCache)");
  ui.nodes.get("group-invite-list").children.find(node => node.dataset.invitee === B).events.click();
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
  assert.equal(ui.run("inviteSelection"), B);
  assert.equal(ui.nodes.get("group-invite-list").children.some(option => option.dataset.invitee === "55555555-5555-4555-8555-555555555555"), false);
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
  ui.nodes.get("add-member-dialog").open = true;
  ui.run("renderInviteOptions(state.currentCache)");
  ui.nodes.get("group-invite-list").children.find(node => node.dataset.invitee === B).events.click();
  users = [{ id: A, username: "alice" }, { id: OFFLINE, username: "replacement peer", inbox:"accepted" }];
  await ui.refresh();
  assert.equal(ui.nodes.get("group-users").querySelectorAll("input:checked").length, 0);
  assert.equal(ui.run("inviteSelection"), "");
  assert.equal(ui.nodes.get("group-invite-list").children.some(option => option.dataset.invitee === B), false);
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
  ui.run(`clearSession(); state.token = "new-user-token"; state.currentUserID = "${B}";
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


test("sidebar shows the mute icon only while the conversation is muted", () => {
  const ui = frontendFixture(() => { throw new Error("unexpected API request"); });
  const icons = () => ui.nodes.get("direct-thread-list").querySelectorAll("*").filter(node=>node.className==="conversation-muted");
  assert.equal(icons().length,0);
  ui.run(`notifications.muted = ["${T}"]; renderPeerList();`);
  assert.equal(icons().length,1);
  ui.run(`notifications.mute_until = {"${T}":new Date(Date.now()-1000).toISOString()}; renderPeerList();`);
  assert.equal(icons().length,0);
});

test("sidebar conversation options include timed mute and hide cleared history", () => {
  const ui = frontendFixture(() => { throw new Error("unexpected API request"); });
  const entry = ui.nodes.get("direct-thread-list").children[0];
  assert.equal(entry.children[1].textContent,"⋯");
  entry.children[1].events.click();
  const items = ui.nodes.get("conversation-tools-list").children;
  assert.equal(items[0].children[0].children[0].textContent,"Tắt thông báo");
  assert.equal(items.at(-1).children[0].children[0].textContent,"Xóa đoạn chat");
  items[0].children[0].events.click();
  assert.deepEqual(ui.nodes.get("conversation-tools-list").children.map(item=>item.children[0].children[0].textContent),
    ["30 phút","1 giờ","8 giờ","Đến khi bật lại"]);
  ui.run(`const clearedCache=state.currentCache;
    clearedCache.summary.last_seq=5;
    applyThreadClearance(clearedCache,5);
    handleSocketMessage(JSON.stringify({type:"message.created",recipient_id:"${A}",message_id:"old",thread_id:"${T}",seq:5}));
    renderPeerList();`);
  assert.equal(ui.nodes.get("direct-thread-list").children[0].tag,"p");
  assert.equal(ui.run("state.currentCache.messages.size"),0);
});

test("missed video call history shows a callback with the original media type", () => {
  const ui = frontendFixture(() => { throw new Error("unexpected API request"); });
  ui.run(`state.currentCache.summary = { ...fixtureThread, kind:"direct", peer:fixtureUsers[1] };
    window.MiniHermesCalls = { start(thread, mediaType) { window.callback = [thread.peer.id, mediaType]; } };
    state.currentCache.messages.set(1,{id:"missed",thread_id:"${T}",seq:1,kind:"system",
      sender_id:"${B}",content:"Cuộc gọi video nhỡ",created_at:"2026-12-24T10:00:00Z"});
    renderMessages();`);
  const missed = ui.nodes.get("history").children.find(row=>row.dataset.seq==="1");
  const button = missed.children.at(-1);
  assert.equal(button.textContent,"Gọi lại");
  button.events.click();
  assert.equal(ui.run("window.callback.join(':')"),B+":video");
});

test("floating notices expire three seconds after the latest update", async () => {
  const ui = frontendFixture(() => { throw new Error("unexpected API request"); });
  const notice = ui.nodes.get("notice");
  ui.run('showNotice("Đã lưu")');
  await ui.advance(2000);
  assert.equal(notice.hidden,false);
  ui.run('showNotice("Đã bật thông báo")');
  await ui.advance(2999);
  assert.equal(notice.hidden,false);
  assert.equal(notice.textContent,"Đã bật thông báo");
  await ui.advance(1);
  assert.equal(notice.hidden,true);
  assert.equal(notice.textContent,"");
});

test("web confirmation resolves through its buttons and Escape", async () => {
  const ui = frontendFixture(() => { throw new Error("unexpected API request"); });
  const open = () => ui.run('confirmAction({title:"Thu hồi?",detail:"Xác nhận thao tác",label:"Thu hồi",danger:true})');
  const first = open();
  assert.equal(ui.nodes.get("app-confirmation").open,true);
  ui.nodes.get("confirmation-accept").events.click();
  assert.equal(await first,true);
  const second = open();
  ui.nodes.get("app-confirmation").events.cancel({preventDefault(){}});
  assert.equal(await second,false);
  assert.equal(ui.nodes.get("app-confirmation").open,false);
});

test("group composer preserves reply and mentions in the send payload", async () => {
  const ui = frontendFixture(call => {
    assert.equal(call.method,"POST");
    assert.equal(call.body.reply_to,OFFLINE);
    assert.equal(call.body.content,"@{bob} xem tin này");
    return apiResponse({ id:call.body.message_id, thread_id:T, sender_id:A, seq:2, kind:"text",
      content_format:"plaintext", content:call.body.content, reply_to:OFFLINE, created_at:"2026-12-24T10:00:00Z" });
  });
  ui.run(`state.currentCache.members = fixtureUsers;
    state.currentCache.replyTo = "${OFFLINE}";
    state.currentCache.syncedSeq = 1;
    contentInput.value = "@bob xem tin này";`);
  await ui.submit();
  assert.equal(ui.run("state.currentCache.replyTo"),"");
  assert.equal(ui.run("state.currentCache.messages.get(2).reply_to"),OFFLINE);
});

test("group actions are available with the drawer closed and hidden for a direct chat", () => {
  const ui = frontendFixture(() => { throw new Error("unexpected request"); });
  ui.run("membersPanel.hidden = true; renderThreadHeading()");
  assert.equal(ui.nodes.get("mention-member").hidden, false);
  assert.equal(ui.nodes.get("create-poll").hidden, false);
  ui.run('contentInput.value = "Draft"; updateSendButton()');
  assert.equal(ui.nodes.get("create-poll").hidden, true);
  ui.run('state.currentCache.summary = {...fixtureThread, kind:"direct", peer:fixtureUsers[1]}; renderThreadHeading()');
  assert.equal(ui.nodes.get("mention-member").hidden, true);
});

test("a multi-file draft supports removing one file and survives an invalid replacement", () => {
  const ui = frontendFixture(() => { throw new Error("unexpected request"); });
  ui.run('selectFiles([{name:"a.pdf",size:12},{name:"b.pdf",size:18}])');
  const tray = ui.nodes.get("draft-files");
  assert.equal(tray.children.length, 2);
  tray.children[0].events.click();
  assert.equal(ui.nodes.get("attachment-name").textContent, "b.pdf");
  assert.equal(tray.hidden, true);
  ui.run('selectFiles([{name:"empty",size:0}])');
  assert.equal(ui.run("selectedAttachmentFile.name"), "b.pdf");
  assert.equal(ui.calls.length, 0);
});

test("shared library lists links separately and hides recalled content", () => {
  const ui = frontendFixture(() => { throw new Error("unexpected API request"); });
  ui.run(`const sharedCache=state.currentCache;
    sharedCache.messages.set(1,{id:"shared-a",seq:1,sender_id:"${B}",kind:"text",content:"Xem https://example.com/guide",created_at:"2026-12-23T12:00:00Z"});
    sharedCache.messages.set(2,{id:"shared-b",seq:2,sender_id:"${B}",kind:"text",content:"Xem https://example.com/recalled",recalled_at:"2026-12-23T12:00:01Z",created_at:"2026-12-23T12:00:00Z"});`);
  ui.nodes.get("open-shared-content").events.click();
  const results = ui.nodes.get("conversation-tools-list");
  assert.equal(results.children.length,0);
  ui.nodes.get("shared-content-tabs").events.click({target:{closest:()=>({dataset:{shared:"link"}})}});
  assert.equal(results.children.length,1);
  assert.equal(results.children[0].children[0].href,"https://example.com/guide");
  assert.equal(ui.calls.length,0);
});

test("search filters match sender, dates and shared links without sending a query", () => {
  const ui = frontendFixture(() => { throw new Error("unexpected API request"); });
  ui.run(`const filtersCache=state.currentCache;
    filtersCache.messages.set(1,{id:"link-one",seq:1,sender_id:"${A}",kind:"text",content:"Đọc https://example.com/one",created_at:"2026-12-22T12:00:00"});
    filtersCache.messages.set(2,{id:"link-two",seq:2,sender_id:"${B}",kind:"text",content:"Đọc https://example.com/two",created_at:"2026-12-23T12:00:00"});
    filtersCache.messages.set(3,{id:"no-link",seq:3,sender_id:"${B}",kind:"text",content:"Không có URL",created_at:"2026-12-23T12:00:00"});`);
  ui.nodes.get("open-thread-search").events.click();
  ui.nodes.get("search-sender").value=B;
  ui.nodes.get("search-kind").value="link";
  ui.nodes.get("search-from").value="2026-12-23";
  ui.nodes.get("search-from").events.change();
  const results=ui.nodes.get("thread-search-results").children;
  assert.equal(results.length,1);
  assert.equal(results[0].children.at(-1).dataset.searchMessage,"link-two");
  assert.equal(ui.calls.length,0);
});

test("conversation search loads older group history without transmitting the query and jumps to a match", async () => {
  const oldMessage = { id: OFFLINE, thread_id: T, sender_id: B, seq: 3, kind: "text",
    content_format: "plaintext", content: "Họp nhóm ở phòng A.1", created_at: "2026-12-20T08:00:00Z" };
  const ui = frontendFixture(call => {
    assert.equal(call.url, `/threads/${T}/messages?limit=30&before_seq=4`);
    return apiResponse({ messages: [oldMessage], next_cursor: null });
  });
  ui.run("state.currentCache.nextCursor = 4");
  ui.nodes.get("open-thread-search").events.click();
  const query = ui.nodes.get("thread-search-query");
  query.value = "a.1";
  query.events.input();
  await ui.run("scanOlderForSearch()");
  assert.equal(ui.calls.length, 1);
  const result = ui.nodes.get("thread-search-results").children[0].children.at(-1);
  assert.equal(result.children[1].children[1].children[1].textContent, "A.1");
  result.events.click();
  assert.equal(ui.nodes.get("thread-search-dialog").open, false);
  assert.equal(query.value, "");
  assert.equal(ui.run("state.currentCache.searchHighlightSeq"), 3);
  assert.equal(ui.nodes.get("history").children.find(row => row.dataset.seq === "3").scrolled, true);
  ui.nodes.get("open-thread-search").events.click();
  assert.equal(query.value, "a.1");
  assert.equal(ui.calls.length, 1);
});

test("conversation search indexes only locally decrypted, non-recalled direct messages", () => {
  const ui = frontendFixture(() => { throw new Error("search must not transmit the query"); });
  ui.run(`const cacheForSearch = state.currentCache;
    cacheForSearch.summary = { ...fixtureThread, kind: "direct", peer: fixtureUsers[1] };
    for (let seq = 1; seq <= 3; seq++) cacheForSearch.messages.set(seq, {
      id: "direct-" + seq, seq, sender_id: fixtureUsers[1].id, kind: "text",
      content_format: "e2ee_v2", content: "ciphertext matches", created_at: "2026-12-20T08:00:00Z"
    });
    cacheForSearch.decryptedViews.set("direct-2", { status: "ready", plaintext: "Hẹn gặp ngày mai" });
    cacheForSearch.decryptedViews.set("direct-3", { status: "ready", plaintext: "Hẹn gặp ngày mai" });
    cacheForSearch.recalls.set("direct-3", "2026-12-20T09:00:00Z");`);
  ui.nodes.get("open-thread-search").events.click();
  const query = ui.nodes.get("thread-search-query");
  query.value = "ciphertext";
  query.events.input();
  assert.equal(ui.nodes.get("thread-search-results").children.length, 0);
  query.value = "HẸN GẶP";
  query.events.input();
  assert.equal(ui.nodes.get("thread-search-results").children.length, 1);
  assert.equal(ui.nodes.get("thread-search-results").children[0].children.at(-1).dataset.searchMessage, "direct-2");
  ui.nodes.get("close-thread-search").events.click();
  assert.equal(ui.nodes.get("thread-search-results").children.length, 0);
  assert.equal(ui.calls.length, 0);
});

test("stranger inbox, disabled composer and blocked identities follow the current viewer", () => {
  const ui=frontendFixture(() => { throw new Error("unexpected API request"); });
  ui.run(`state.currentCache.summary = { ...fixtureThread, kind:"direct", peer:{id:fixtureUsers[1].id, username:"bob"} };
    state.users[1].contact="none"; state.users[1].inbox="incoming"; renderThreadHeading(); renderPeerList();`);
  assert.equal(ui.nodes.get("content").disabled,true);
  assert.equal(ui.nodes.get("direct-thread-list").children[0].tag,"p");
  ui.run('state.conversationFilter="requests"; renderPeerList()');
  assert.equal(ui.nodes.get("direct-thread-list").children[0].children[0].tag,"button");
  ui.run('state.users[1].inbox="accepted"; renderThreadHeading()');
  assert.equal(ui.nodes.get("content").disabled,false);
  ui.run('state.users[1].contact="blocked"; renderThreadHeading()');
  assert.equal(ui.nodes.get("content").disabled,true);
  assert.ok(ui.nodes.get("contact-status").children.some(item=>item.textContent==="Bỏ chặn"));
  ui.run('state.users[1].contact="deleted"; renderThreadHeading()');
  assert.ok(ui.nodes.get("contact-status").children.some(item=>item.textContent.includes("Tài khoản này đã xóa")));
});

test("real HTTP/Redis/WebSocket round trip and password-only history recovery", {
  skip: !process.env.CHAT_API_TEST_URL, timeout: 300000,
}, async () => {
  require("./wasm_exec.js");
  const { mailedCode } = require("../test/mailbox.cjs");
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
    const email = "fetest." + suffix + "." + name + "@gmail.com";
    const account = await MiniHermesE2EEClient.createAccount(username, password);
    const pending = await call("/auth/register", { method: "POST", body: JSON.stringify({ email, registration: {
      username, auth_credential: account.auth_credential, kdf: account.kdf,
      public_bundle: account.public_bundle, account_vault: account.account_vault } }) });
    const { code } = await mailedCode(email);
    await call("/auth/verify-email", { method: "POST", body: JSON.stringify({ verification_id: pending.verification_id, code }) });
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
    await a1.request("/threads/"+thread.id+"/typing",{method:"POST"});
    const typingDeadline = Date.now() + 5000;
    while (!eventsB.some(event => event.type === "thread.typing") && Date.now() < typingDeadline) {
      await new Promise(resolve => setTimeout(resolve,20));
    }
    const typing = eventsB.find(event => event.type === "thread.typing");
    assert.equal(typing?.sender_id,a1.id);
    assert.equal(typing?.thread_id,thread.id);
    assert.equal(typing?.recipient_id,b1.id);
    assert.ok(!Object.hasOwn(typing,"content"));
    assert.ok(!eventsA2.some(event => event.type === "thread.typing"));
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
    const groupEdit = groupPath+"/messages/"+groupMessage.id;
    const put = value=>({method:"PUT",body:JSON.stringify(value)});
    await assert.rejects(b1.request(groupEdit+"/text",put({content:"invalid"})),{status:404});
    await a1.request(groupEdit+"/text",put({revision:0,content:"Nội dung nhóm đã sửa"}));
    await assert.rejects(a2.request(groupEdit+"/text",put({revision:0,content:"obsolete"})),{status:409});
    await b1.request(groupEdit+"/reaction",put({emoji:"👍"}));
    const changes=await a2.request(groupPath+"/interactions");
    const edited=changes.items.find(i=>i.id===groupMessage.id);
    assert.equal(edited.content,"Nội dung nhóm đã sửa");
    assert.equal(edited.revision,1);
    assert.deepEqual(edited.reactions,[{emoji:"👍",mine:false}]);
    await b1.request(groupEdit+"/reaction",put({emoji:""}));
    assert.deepEqual((await a2.request(groupPath+"/interactions")).items.find(i=>i.id===groupMessage.id).reactions,[]);
    const groupFile = new TextEncoder().encode("Group attachment fixture");
    const groupForm = new FormData();
    groupForm.append("file",new Blob([groupFile]),"attachment.bin");
    const groupUpload = await nativeFetch(base+groupPath+"/attachments",{method:"POST",
      headers:{Authorization:"Bearer "+a1.token},body:groupForm});
    assert.equal(groupUpload.status,201);
    const groupFileID = (await groupUpload.json()).attachmentId;
    const groupFileMessage = await a1.request(groupPath+"/messages",{method:"POST",body:JSON.stringify({
      message_id:crypto.randomUUID(),attachment_ids:[groupFileID],content:JSON.stringify({
        version:1,type:"group_attachment",text:"",attachments:[{
          attachmentId:groupFileID,algorithm:"none",name:"group.txt",mimeType:"application/octet-stream",sizeBytes:groupFile.length
        }]
      })
    })});
    const memberHistory = await b1.request(groupPath+"/messages?limit=100");
    assert.ok(memberHistory.messages.some(message => message.id === groupFileMessage.id));
    const groupFilePath = base+"/attachments/"+groupFileID+"/content";
    const memberDownload = await nativeFetch(groupFilePath,{headers:{Authorization:"Bearer "+b1.token}});
    assert.equal(memberDownload.status,200);
    assert.deepEqual(new Uint8Array(await memberDownload.arrayBuffer()),groupFile);
    assert.equal((await nativeFetch(groupFilePath,{headers:{Authorization:"Bearer "+recovered.token}})).status,403);
    const pinPreference = await a1.request(groupPath+"/preferences",{method:"PUT",body:JSON.stringify({pinned:true})});
    assert.ok(pinPreference.pinned_at);
    await a1.request(groupPath+"/preferences",{method:"PUT",body:JSON.stringify({archived:true})});
    const organization = (await a2.request("/chat/notifications")).preferences.find(item=>item.thread_id===group.id);
    assert.equal(organization.pinned_at,pinPreference.pinned_at);
    assert.equal(organization.archived,true);
    await a1.request(groupPath+"/preferences",{method:"PUT",body:JSON.stringify({color:"teal"})});
    assert.equal((await a2.request("/chat/notifications")).preferences.find(item=>item.thread_id===group.id).color,"teal");
    assert.ok(!(await b1.request("/chat/notifications")).preferences.some(item=>item.thread_id===group.id && item.color==="teal"));
    assert.ok(!(await b1.request("/chat/notifications")).preferences.some(item=>item.thread_id===group.id));
    await assert.rejects(recovered.request(groupPath+"/preferences",{method:"PUT",body:JSON.stringify({pinned:true})}),{status:404});
    const restored = await a1.request(groupPath+"/preferences",{method:"PUT",body:JSON.stringify({archived:false})});
    assert.equal(restored.archived,false);
    assert.equal(restored.pinned_at,pinPreference.pinned_at);
    const renamed = "Nhóm Demo mới";
    const rename = {method:"PUT",body:JSON.stringify({name:renamed})};
    await assert.rejects(b1.request(groupPath+"/group/name",rename),{status:403});
    await a1.request(groupPath+"/group/name",rename);
    await a1.request(groupPath+"/group/name",rename);
    assert.equal((await b1.request("/threads")).find(room=>room.id===group.id).name,renamed);
    await b1.request(groupPath+"/members/"+b1.id+"/nickname",{method:"PUT",body:JSON.stringify({nickname:"Mèo nhóm"})});
    await assert.rejects(b1.request(groupPath+"/members/"+a1.id+"/nickname",{method:"PUT",body:JSON.stringify({nickname:"Không quyền"})}),{status:403});
    await a1.request(groupPath+"/members/"+b1.id+"/nickname",{method:"PUT",body:JSON.stringify({nickname:"Mèo"})});
    const nicknamed = (await a1.request(groupPath+"/members")).find(member=>member.id===b1.id);
    assert.equal(nicknamed.nickname,"Mèo");
    assert.equal(nicknamed.username,bobName);
    let groupPhoto = await nativeFetch(base+groupPath+"/group/avatar",{method:"PUT",headers:{Authorization:"Bearer "+a1.token},body:photo});
    assert.equal(groupPhoto.status,204);
    const groupAvatar = (await b1.request("/threads")).find(room=>room.id===group.id).avatar;
    groupPhoto = await nativeFetch(base+"/group-avatars/"+groupAvatar,{headers:{Authorization:"Bearer "+b1.token}});
    assert.equal(groupPhoto.status,200);
    assert.deepEqual(Buffer.from(await groupPhoto.arrayBuffer()),photo);
    assert.equal((await nativeFetch(base+"/group-avatars/"+groupAvatar,{headers:{Authorization:"Bearer "+recovered.token}})).status,404);
    await assert.rejects(b1.request(groupPath+"/group/avatar",{method:"DELETE"}),{status:403});
    await a1.request(groupPath+"/group/avatar",{method:"DELETE"});
    assert.equal((await b1.request("/threads")).find(room=>room.id===group.id).avatar,undefined);
    await b1.request(groupPath+"/members/"+b1.id+"/nickname",{method:"PUT",body:JSON.stringify({nickname:""})});
    assert.equal((await a1.request(groupPath+"/members")).find(member=>member.id===b1.id).nickname,undefined);
    const identityAudit = (await b1.request(groupPath+"/activity")).items;
    assert.equal(identityAudit.filter(item=>item.text.includes("đổi tên nhóm")).length,1);
    assert.ok(identityAudit.some(item=>item.text.includes("đổi ảnh đại diện nhóm")));
    const reply = await b1.request(groupPath+"/messages",{method:"POST",body:JSON.stringify({
      message_id:crypto.randomUUID(),content:`@{${aliceName}} đã nhận`,reply_to:groupMessage.id
    })});
    assert.equal(reply.reply_to,groupMessage.id);
    assert.equal((await eventFor(eventsA2,reply.id)).reply_to,groupMessage.id);
    assert.equal((await a1.request(groupPath+"/messages")).messages.find(m=>m.id===reply.id).reply_to,groupMessage.id);
    await assert.rejects(b1.request(groupPath+"/messages",{method:"POST",body:JSON.stringify({
      message_id:crypto.randomUUID(),content:"Tin khác nhóm", reply_to:sent.id
    })}),{status:400});
    const directReply = await a1.client.send(ab,"encrypted reply",[],replied.id);
    assert.equal(directReply.reply_to,replied.id);
    assert.equal((await b1.client.receive(ba,directReply)).plaintext,"encrypted reply");
    const editPath="/threads/"+thread.id+"/messages/"+directReply.id+"/text";
    const sealed=await a1.client.sealEdit(ab,directReply,"Chỉnh sửa cá nhân");
    await a1.request(editPath,put({content:sealed,revision:0}));
    const editedCopy=(await b1.request("/threads/"+thread.id+"/messages")).messages.find(m=>m.id===directReply.id);
    assert.equal(editedCopy.revision,1);
    assert.equal((await b1.client.receive(ba,editedCopy)).plaintext,"Chỉnh sửa cá nhân");
    await b1.request("/threads/"+thread.id+"/received",put({seq:directReply.seq}));
    assert.equal((await a1.request("/threads/"+thread.id+"/interactions")).delivered_seq,directReply.seq);
    assert.ok((await a1.request("/calls/history")).some(row=>row.thread_id===thread.id && row.outgoing));
    await assert.rejects(b1.request(groupPath+"/pins/"+reply.id,{method:"PUT"}),{status:403});
    for(let retry=0;retry<2;retry++) await a1.request(groupPath+"/pins/"+reply.id,{method:"PUT"});
    assert.equal((await b1.request(groupPath+"/pins")).filter(p=>p.id===reply.id).length,1);
    await a1.request(groupPath+"/pins/"+reply.id,{method:"DELETE"});
    assert.deepEqual(await b1.request(groupPath+"/pins"),[]);
    assert.ok((await a1.request("/chat/notifications")).mentions.some(m=>m.seq===reply.seq && m.thread_id===group.id));
    await assert.rejects(a1.request(groupPath+"/mute",{method:"PUT",body:JSON.stringify({muted:true,minutes:25})}),{status:400});
    for (const minutes of [30,60,480]) {
      await a1.request(groupPath+"/mute",{method:"PUT",body:JSON.stringify({muted:true,minutes})});
      const preferences = await a2.request("/chat/notifications");
      assert.ok(preferences.muted.includes(group.id));
      const until = Date.parse(preferences.mute_until[group.id]);
      assert.ok(Math.abs(until-Date.now()-minutes*60000)<5000);
    }
    await a1.request(groupPath+"/mute",{method:"PUT",body:JSON.stringify({muted:true})});
    const muted = await a2.request("/chat/notifications");
    assert.ok(muted.muted.includes(group.id));
    assert.equal(muted.mute_until[group.id],undefined);
    assert.ok(!muted.mentions.some(m=>m.thread_id===group.id));
    assert.ok((await a1.request("/threads")).find(t=>t.id===group.id).unread_count>0);
    await a1.request(groupPath+"/mute",{method:"PUT",body:JSON.stringify({muted:false})});
    assert.ok((await a1.request("/chat/notifications")).mentions.some(m=>m.thread_id===group.id));
    assert.equal(await a1.request(groupPath+"/group-calls/active"), null);
    await assert.rejects(recovered.request(groupPath+"/group-calls/active"), {status:404});
    const room = await a1.request(groupPath+"/group-calls", {method:"POST", body:JSON.stringify({mediaType:"audio"})});
    assert.equal((await b1.request(groupPath+"/group-calls/active")).id, room.id);
    const roomPath = "/group-calls/"+room.id;
    const aDevice = {"X-Device-ID":crypto.randomUUID()}, bDevice = {"X-Device-ID":crypto.randomUUID()};
    const aSession = (await a1.request(roomPath+"/join",{method:"POST",headers:aDevice})).self_session_id;
    let bSession = (await b1.request(roomPath+"/join",{method:"POST",headers:bDevice})).self_session_id;
    await a1.request(roomPath+"/ready",{method:"POST",headers:aDevice,body:JSON.stringify({sessionId:aSession})});
    await b1.request(roomPath+"/ready",{method:"POST",headers:bDevice,body:JSON.stringify({sessionId:bSession})});
    await a1.request(roomPath+"/signal",{method:"POST",headers:aDevice,body:JSON.stringify({
      type:"group-call.reconnect",sourceSessionId:aSession,targetSessionId:bSession,payload:{}
    })});
    await callEventFor(eventsB,"group-call.reconnect",room.id);
    assert.equal((await a1.request(roomPath)).participants.length,2);
    const extra = [];
    for (let index=0;index<5;index++) {
      const guest = await login(await register("guest_"+index));
      await a1.request("/contacts/"+guest.id+"/friend",{method:"POST"});
      await guest.request("/contacts/"+a1.id+"/accept-friend",{method:"POST"});
      await a1.request(groupPath+"/members",{method:"POST",body:JSON.stringify({user_id:guest.id})});
      const headers = {"X-Device-ID":crypto.randomUUID()};
      if (index === 4) {
        await assert.rejects(guest.request(roomPath+"/join",{method:"POST",headers}),{status:409});
        break;
      }
      const {self_session_id} = await guest.request(roomPath+"/join",{method:"POST",headers});
      const body = JSON.stringify({sessionId:self_session_id});
      await guest.request(roomPath+"/ready",{method:"POST",headers,body});
      extra.push({guest,headers,body});
      if (index === 1 || index === 3) assert.equal((await a1.request(roomPath)).participants.length,index + 3);
    }
    for (const {guest,headers,body} of extra) await guest.request(roomPath+"/leave",{method:"POST",headers,body});
    await b1.request(roomPath+"/leave",{method:"POST",headers:bDevice,body:JSON.stringify({sessionId:bSession})});
    const replacement = (await b1.request(roomPath+"/join",{method:"POST",headers:bDevice})).self_session_id;
    assert.notEqual(replacement,bSession);
    bSession = replacement;
    await b1.request(roomPath+"/ready",{method:"POST",headers:bDevice,body:JSON.stringify({sessionId:bSession})});
    await a1.request(roomPath+"/leave",{method:"POST",headers:aDevice,body:JSON.stringify({sessionId:aSession})});
    assert.equal((await b1.request(groupPath+"/group-calls/active")).id,room.id);
    const left = await b1.request(roomPath+"/leave",{method:"POST",headers:bDevice,body:JSON.stringify({sessionId:bSession})});
    assert.equal(left.status,"ended");
    assert.ok((await b1.request(groupPath+"/messages")).messages.some(m=>m.content==="Cuộc gọi nhóm đã kết thúc"));
    await assert.rejects(b1.request(roomPath+"/join",{method:"POST",headers:bDevice}),{status:409});
    assert.equal(await b1.request(groupPath+"/group-calls/active"), null);
    const hosted = await a1.request(groupPath+"/group-calls",{method:"POST",body:JSON.stringify({mediaType:"audio"})});
    const endHosted = "/group-calls/"+hosted.id+"/end";
    await assert.rejects(b1.request(endHosted,{method:"POST"}),{status:403});
    assert.equal((await a1.request(endHosted,{method:"POST"})).status,"ended");
    await assert.rejects(b1.request(groupPath+"/group",{method:"DELETE"}),{status:403});
    await a1.request(groupPath+"/members",{method:"POST",body:JSON.stringify({user_id:offlineID})});
    await a1.request(groupPath+"/admin/"+b1.id,{method:"POST"});
    const audit = await b1.request(groupPath+"/activity");
    assert.ok(audit.items.some(item=>item.text.includes("chuyển quyền quản trị")));
    assert.ok(audit.items.some(item=>item.text.includes("đã thêm")));
    const members=await b1.request(groupPath+"/members");
    assert.equal(members.find(m=>m.id===b1.id).role,"admin");
    assert.equal(members.find(m=>m.id===a1.id).role,"member");
    await assert.rejects(a1.request(groupPath+"/group",{method:"DELETE"}),{status:403});
    await recovered.request(groupPath+"/history",{method:"DELETE"});
    assert.ok((await recovered.request(groupPath+"/members")).some(member=>member.id===recovered.id));
    assert.ok(!(await recovered.request("/threads")).some(room=>room.id===group.id));
    const ending=await b1.request(groupPath+"/group-calls",{method:"POST",body:JSON.stringify({mediaType:"audio"})});
    await b1.request(groupPath+"/group",{method:"DELETE"});
    await callEventFor(eventsA2,"group-call.ended",ending.id);
    for(const account of [b1,a1,recovered]) assert.ok(!(await account.request("/threads")).some(t=>t.id===group.id));
    const directPath = "/threads/"+thread.id;
    const saved = directPath+"/saved";
    await a1.request(saved+"/"+directReply.id,{method:"PUT"});
    await a1.request(saved+"/"+directReply.id,{method:"PUT"});
    assert.deepEqual((await a2.request(saved)).map(item=>item.id),[directReply.id]);
    assert.deepEqual(await b1.request(saved),[]);
    await a2.request(saved+"/"+directReply.id,{method:"DELETE"});
    assert.deepEqual(await a1.request(saved),[]);
    const file = new TextEncoder().encode("Saved attachment fixture");
    const key = await crypto.subtle.generateKey({name:"AES-GCM",length:256},true,["encrypt","decrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({name:"AES-GCM",iv},key,file);
    const form = new FormData();
    form.append("file",new Blob([encrypted]),"attachment.bin");
    const uploadFile = await nativeFetch(base+directPath+"/attachments",{
      method:"POST",headers:{Authorization:"Bearer "+a1.token},body:form
    });
    assert.ok(uploadFile.ok);
    const {attachmentId} = await uploadFile.json();
    const fileMessage = await a1.client.send(ab,JSON.stringify({
      version:1,type:"attachment",text:"",attachments:[{
        algorithm:"AES-256-GCM",attachmentId,key:Buffer.from(await crypto.subtle.exportKey("raw",key)).toString("base64"),
        iv:Buffer.from(iv).toString("base64"),name:"fixture.txt",mimeType:"text/plain",sizeBytes:file.byteLength
      }]
    }),[attachmentId]);
    await a1.request(saved+"/"+fileMessage.id,{method:"PUT"});
    assert.deepEqual((await a2.request(saved)).map(item=>item.id),[fileMessage.id]);
    const historyCopy = (await a2.request(directPath+"/messages?limit=100")).messages.find(item=>item.id===fileMessage.id);
    const descriptor = JSON.parse((await a2.client.receive(ab,historyCopy)).plaintext).attachments[0];
    const fileResponse = await nativeFetch(base+"/attachments/"+descriptor.attachmentId+"/content",{
      headers:{Authorization:"Bearer "+a2.token}
    });
    assert.equal(fileResponse.status,200);
    const keyCopy = await crypto.subtle.importKey("raw",Buffer.from(descriptor.key,"base64"),"AES-GCM",false,["decrypt"]);
    const originalFile = await crypto.subtle.decrypt({name:"AES-GCM",iv:Buffer.from(descriptor.iv,"base64")},keyCopy,await fileResponse.arrayBuffer());
    assert.deepEqual(new Uint8Array(originalFile),file);
    const cleared = await a1.request(directPath+"/history",{method:"DELETE"});
    assert.ok(cleared.cleared_through > 0);
    assert.equal((await a2.request("/chat/notifications")).cleared[thread.id],cleared.cleared_through);
    assert.ok(!(await a2.request("/threads")).some(room=>room.id===thread.id));
    assert.equal((await a2.request(directPath+"/messages")).messages.length,0);
    assert.deepEqual(await a2.request(saved),[]);
    assert.ok((await b1.request(directPath+"/messages")).messages.length>0);
    const reopened = await a1.request("/threads/direct",{method:"POST",body:JSON.stringify({peer_id:b1.id})});
    assert.equal(reopened.id,thread.id);
    assert.equal(reopened.last_message,null);
    const afterClear = await b1.client.send(ba,"Tin mới sau khi dọn lịch sử");
    const visible = (await a1.request(directPath+"/messages")).messages;
    assert.deepEqual(visible.map(message=>message.id),[afterClear.id]);
    const shown = (await a1.request("/threads")).find(room=>room.id===thread.id);
    assert.equal(shown.unread_count,1);
    assert.equal(shown.cleared_through,cleared.cleared_through);
    await b1.request("/contacts/"+a1.id+"/remove-friend",{method:"POST"});
    const formerFriend = (await a1.request("/users")).find(person=>person.id===b1.id);
    assert.equal(formerFriend.contact,"none");
    assert.equal(formerFriend.inbox,"accepted");
    assert.equal(JSON.stringify(calls).includes(password), false);
    assert.equal(calls.some((item) => item.body?.includes('"vault_key"')), false);
  } finally {
    for (const socket of sockets) socket.close();
    await Promise.all(clients.map((client) => client.close()));
  }
});

test("recall sync consumes all pages despite a newer socket event",async()=>{
  const changes=Array.from({length:250},(_,i)=>({message_id:crypto.randomUUID(),thread_id:T,
    change_seq:i+1,recalled_at:"2026-10-19T10:02:00Z",sender_id:B,type:"message.recalled",recipient_id:A}));
  const ui=frontendFixture(call=>{
    const after=Number(call.url.split("after=")[1]);
    const page=changes.slice(after,after+100);
    return apiResponse({changes:page,next_cursor:page.at(-1)?.change_seq??after});
  });
  ui.socketEvent(changes.at(-1));
  await ui.run("syncRecallChanges()");
  assert.deepEqual(ui.calls.map(c=>c.url),[0,100,200].map(n=>"/message-changes?after="+n));
  assert.equal(ui.run("state.currentCache.recalls.size"),250);
});

test("a failed group reply can retry the original even when its quote was cancelled",async()=>{
  const ui=frontendFixture(call=>ui.calls.length<3?apiResponse({error:"offline"},503):apiResponse(sentMessage(call)));
  ui.run('state.currentCache.replyTo=crypto.randomUUID();contentInput.value="Reply";updateSendButton()');
  await ui.submit();
  ui.nodes.get("cancel-reply").events.click();
  await ui.submit();
  assert.equal(ui.calls[2].raw,ui.calls[0].raw);
  assert.equal(ui.run("state.currentCache.pendingSend"),null);
});

test("definitive attachment conflict frees the composer and allows re-upload",async()=>{
  const ui=frontendFixture(()=>apiResponse({code:"attachment_conflict",error:"expired"},409));
  ui.context.FormData=FormData;
  ui.context.fixtureFile=new File(["abc"],"abc.txt",{type:"text/plain"});
  ui.context.XMLHttpRequest=class {
    handlers={};upload={addEventListener(){}};
    open(){} setRequestHeader(){} addEventListener(n,fn){this.handlers[n]=fn}
    send(){this.status=201;this.response={attachmentId:crypto.randomUUID()};this.handlers.load();this.handlers.loadend()}
  };
  ui.run("selectAttachment(fixtureFile)");
  await ui.submit();
  assert.equal(ui.run("state.currentCache.pendingSend"),null);
  assert.equal(ui.nodes.get("remove-attachment").disabled,false);
  await ui.submit();
  assert.notEqual(ui.calls[0].body.attachment_ids[0],ui.calls[1].body.attachment_ids[0]);
});

test("typing in a newly selected group does not inherit the previous cooldown",()=>{
  const ui=frontendFixture(()=>apiResponse(null,204));
  ui.run("contentInput.value='A'; notifyTyping(state.currentCache)");
  ui.context.next={...ui.context.fixtureThread,id:OFFLINE};
  ui.run("state.currentCache=reconcileThreadSummary(next); state.threadID=next.id; renderThreadHeading(); contentInput.value='B'; notifyTyping(state.currentCache)");
  assert.deepEqual(ui.calls.map(c=>c.url),[T,OFFLINE].map(id=>"/threads/"+id+"/typing"));
});

test("a slow voice load is cancelled when navigating away",async()=>{
  const ui=frontendFixture(()=>apiResponse({})),slow=deferred();
  ui.context.slow=slow;
  ui.context.URL=class extends URL { static createObjectURL(){return "blob:fixture"} };
  const card=ui.run("loadAttachment=()=>slow.promise;voiceMessageCard({},4000)");
  card.isConnected=true;
  const audio=card.children[0];audio.paused=true;
  let plays=0;
  audio.play=async()=>{plays++};
  card.children[1].events.click();
  ui.run("resetConversation()");
  slow.resolve(new Blob(["fixture"]));
  await new Promise(setImmediate);
  assert.equal(plays,0);
});

test("initial history fetches one page and keeps an unread gap until older pages load",async()=>{
  const ui=frontendFixture(()=>apiResponse({messages:Array.from({length:30},(_,i)=>
    sentMessage({body:{message_id:crypto.randomUUID(),content:"page"}},271+i)),next_cursor:271}));
  await ui.run("state.currentCache.messagesLoaded=false;state.currentCache.summary.last_seq=300;loadInitialHistory()");
  assert.equal(ui.calls.length,1);
  assert.equal(ui.run("state.currentCache.messages.size"),30);
  assert.equal(ui.run("state.currentCache.nextCursor"),271);
  assert.equal(ui.run("renderedReadSequence(conversationSnapshot())"),0);
});

test("edits survive delayed duplicate delivery but same-revision conflicts are rejected",()=>{
  const ui=frontendFixture(()=>apiResponse({}));
  ui.context.msg=sentMessage({body:{message_id:crypto.randomUUID(),content:"first"}});
  ui.run('mergeMessages(state.currentCache,[msg]);mergeMessages(state.currentCache,[{...msg,content:"new",revision:1}]);mergeMessages(state.currentCache,[msg])');
  assert.equal(ui.run("state.currentCache.messages.get(1).content"),"new");
  assert.throws(()=>ui.run('mergeMessages(state.currentCache,[{...msg,revision:1}])'));
});

test("outgoing call shows the peer and pagehide ends the attempt",async()=>{
  const ui=frontendFixture(()=>apiResponse({id:OFFLINE,caller_id:A,callee_id:B,caller_name:"alice",status:"ringing",media_type:"audio",thread_id:T}));
  ui.context.navigator={mediaDevices:{getUserMedia:async()=>({getTracks:()=>[],getVideoTracks:()=>[]})}};
  ui.context.MediaStream=class {};
  ui.context.RTCPeerConnection=class {close(){}};
  ui.context.window.MiniHermesCallAPI.paintAvatar=(node,id,name)=>{node.textContent=name;node.dataset.peer=id};
  ui.run(fs.readFileSync(path.join(__dirname,"call-manager.js"),"utf8"));
  ui.windowEvents.DOMContentLoaded();
  ui.context.direct=toB();
  await ui.run("window.MiniHermesCalls.start(direct,'audio')");
  assert.equal(ui.nodes.get("call-waiting-avatar").dataset.peer,B);
  ui.windowEvents.pagehide();
  assert.equal(ui.calls.at(-1).url,"/calls/"+OFFLINE+"/end");
});

test("initials use one normalized Vietnamese character", () => {
  const ui = frontendFixture();
  assert.equal(ui.run('avatarInitial("  đào quốc đại")'), "Đ");
  assert.equal(ui.run('avatarInitial("a\u0306\u0301nh")'), "Ắ");
  ui.run('paintInitial(accountAvatar,fixtureUsers[1].username)');
  assert.equal(ui.nodes.get("account-avatar").textContent, "B");
});

test("poll cards only accept complete single-choice group message templates", () => {
  const ui = frontendFixture();
  ui.context.sample = { kind: "text", content_format: "plaintext", content: "📊 Bình chọn: Đi đâu?\n👍 Huế\n❤️ Đà Lạt" };
  assert.deepEqual(Array.from(ui.run("groupPoll(sample).options")), ["Huế", "Đà Lạt"]);
  assert.equal(ui.run('groupPoll({...sample, content_format:"e2ee_v2"})'), null);
  assert.equal(ui.run('groupPoll({...sample, recalled_at:"today"})'), null);
  assert.equal(ui.run('groupPoll({...sample, content:sample.content.replace("Đà Lạt","Huế")})'), null);
  assert.equal(ui.run('groupPoll({...sample, content:sample.content.split("❤️")[0]})'), null);
});
