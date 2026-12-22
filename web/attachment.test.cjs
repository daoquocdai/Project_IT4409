const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const webcrypto = require("node:crypto").webcrypto;

// Run the browser helpers against an in-memory attachment endpoint.
const source = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
function section(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, start);
  return source.slice(first, last);
}
function client() {
  const ctx = vm.createContext({
    Blob, File, crypto: webcrypto, atob, btoa, maximumAttachmentBytes: 20 * 1024 * 1024,
    state: {token: "fixture", sessionVersion: 1, sessionAbort: new AbortController()},
    fetch: async () => ({ok:true, status:200, arrayBuffer: async () => ctx.bytes})
  });
  vm.runInContext(section("function bytesToBase64(", "function clearSelectedAttachment(") +
    section("async function downloadAndDecryptAttachment(", "function attachmentCard("), ctx);
  return ctx;
}
test("an encrypted attachment round-trips through the message descriptor", async () => {
  const c = client();
  const {blob, descriptor} = await c.encryptAttachment(new File(["sample"], "notes.txt",{type:"text/plain"}));
  c.bytes = await blob.arrayBuffer();
  assert.equal(blob.size, 6 + 16);
  descriptor.attachmentId = "file-id";
  const message = c.parseAttachmentMessage(JSON.stringify({version:1,type:"attachment",text:"",attachments:[descriptor]}));
  const result = await c.downloadAndDecryptAttachment(message.attachments[0]);
  assert.equal(await result.text(), "sample");
  assert.equal(result.type, "text/plain");
});
test("empty attachments are rejected before upload", async () => {
  await assert.rejects(client().encryptAttachment(new File([], "empty")));
});
test("incomplete downloads are rejected", async () => {
  const c = client();
  const {blob,descriptor} = await c.encryptAttachment(new File(["sample"], "test.txt"));
  c.bytes = await blob.slice(0, -1).arrayBuffer();
  await assert.rejects(c.downloadAndDecryptAttachment(descriptor), /kích thước/i);
});
