const test = require("node:test");
const assert = require("node:assert/strict");
globalThis.crypto = require("node:crypto").webcrypto;
const { wrap, unwrap } = require("./vault-key-wrap.js");
const key = (byte) => Buffer.alloc(32, byte).toString("base64");
const user = "11111111-1111-4111-8111-111111111111";

test("wrapped vault key survives a password change and rejects tampering", async () => {
  const wrapped = await wrap(user, key(1), key(2));
  assert.equal(await unwrap(user, key(1), wrapped), key(2));
  await assert.rejects(unwrap(user, key(3), wrapped));
  await assert.rejects(unwrap("22222222-2222-4222-8222-222222222222", key(1), wrapped));
  const bytes = Buffer.from(wrapped.ciphertext, "base64"); bytes[0] ^= 1;
  await assert.rejects(unwrap(user, key(1), { ...wrapped, ciphertext: bytes.toString("base64") }));
  assert.notEqual((await wrap(user, key(1), key(2))).nonce, wrapped.nonce);
});
