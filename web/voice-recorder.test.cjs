const test = require("node:test");
const assert = require("node:assert/strict");
require("./voice-recorder.js");
let closed, files, errors, mic;
class MockRecorder {
  constructor() { this.state = "inactive"; this.mimeType = "audio/webm"; }
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    queueMicrotask(() => {
      this.ondataavailable({data: new Blob(["sound"])});
      this.onstop();
    });
  }
}
function prepare() {
  closed = 0;
  files = []; errors = [];
  mic = { getTracks: () => [{stop: () => closed++}] };
  globalThis.MediaRecorder = MockRecorder;
  Object.defineProperty(globalThis, "navigator", {configurable:true, value:{mediaDevices:{getUserMedia:async () => mic}}});
  return new VoiceRecorder(() => {}, f => files.push(f), e => errors.push(e));
}
test("stop collects the final chunk once and releases the microphone", async () => {
  const r = prepare();
  await r.start(); await r.start();
  r.stop(); r.stop();
  await Promise.resolve();
  assert.equal(r.state, "idle");
  assert.equal(closed, 1);
  assert.equal(files.length, 1);
  assert.equal(await files[0].text(), "sound");
  assert.equal(files[0].type, "audio/webm");
});
test("cancel drops an in-flight recording", async () => {
  const r = prepare();
  await r.start(); r.cancel();
  await Promise.resolve();
  assert.equal(files.length, 0);
  assert.equal(closed, 1);
});
test("switching conversations before permission resolves discards late stream", async () => {
  const r = prepare();
  const pending = r.start(); r.cancel(); await pending;
  assert.equal(closed, 1);
  assert.equal(r.state, "idle");
  assert.equal(files.length, 0);
});
test("denied microphone returns to idle", async () => {
  const r = prepare();
  navigator.mediaDevices.getUserMedia = async () => { throw Error("denied"); };
  await r.start();
  assert.equal(errors.length, 1);
  assert.equal(r.state, "idle");
});
test("constructor failure closes the granted stream", async () => {
  const r = prepare();
  globalThis.MediaRecorder = class {constructor(){throw Error("unsupported");}};
  await r.start();
  assert.equal(errors.length, 1);
  assert.equal(closed, 1);
});
