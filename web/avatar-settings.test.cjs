const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function fixture() {
  const events = {};
  const button = { disabled: false, textContent: '', addEventListener: (name, fn) => { events['button:' + name] = fn; } };
  const input = { files: [], value: '', click() { this.clicked = true; }, addEventListener: (name, fn) => { events['input:' + name] = fn; } };
  const calls = [];
  const state = { token: 'session-token', sessionVersion: 1, usersRequest: null };
  const context = {
    document: { querySelector: (selector) => selector === '#change-avatar-open' ? button : input },
    state,
    currentSessionMatches: (version, token) => state.sessionVersion === version && state.token === token,
    apiRequest: async (...args) => calls.push(['api', ...args]),
    loadUsers: async () => calls.push(['loadUsers']),
    renderThreadHeading: () => calls.push(['heading']),
    renderContacts: () => calls.push(['contacts']),
    showError: (value) => calls.push(['error', value]),
    showNotice: (value) => calls.push(['notice', value]),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'avatar-settings.js'), 'utf8'), context);
  return { events, button, input, calls, state };
}

test('uploads a valid image and reloads profile data', async () => {
  const f = fixture();
  const file = { type: 'image/png', size: 1024 };
  f.events['button:click']();
  assert.equal(f.input.clicked, true);
  f.input.files = [file];
  await f.events['input:change']();
  assert.equal(f.calls[0][1], '/account/avatar');
  assert.equal(f.calls[0][2].method, 'PUT');
  assert.equal(f.calls[0][2].headers['Content-Type'], 'image/png');
  assert.equal(f.calls[0][2].body, file);
  assert.deepEqual(f.calls.slice(1).map(call => call[0]), ['loadUsers', 'heading', 'contacts', 'notice']);
  assert.equal(f.button.disabled, false);
});

test('rejects unsupported and oversized files without uploading', async () => {
  const f = fixture();
  f.input.files = [{ type: 'image/gif', size: 100 }];
  await f.events['input:change']();
  f.input.files = [{ type: 'image/jpeg', size: 2 * 1024 * 1024 + 1 }];
  await f.events['input:change']();
  assert.deepEqual(f.calls.map(call => call[0]), ['error', 'error']);
});

test('does not refresh an expired session after upload', async () => {
  const f = fixture();
  f.input.files = [{ type: 'image/jpeg', size: 100 }];
  f.state.usersRequest = { promise: Promise.resolve().then(() => { f.state.token = ''; }) };
  await f.events['input:change']();
  assert.deepEqual(f.calls.map(call => call[0]), ['api']);
});

test('loads avatars with authentication and ignores an outdated response', async () => {
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const implementation = source.slice(source.indexOf('function avatarInitial('), source.indexOf('function threadTimestamp('));
  const pending = [];
  const revoked = [];
  const state = { token: 'session-token', sessionVersion: 1, sessionAbort: new AbortController() };
  const context = vm.createContext({ state, URL: { createObjectURL: () => 'blob:current', revokeObjectURL: (url) => revoked.push(url) },
    currentSessionMatches: (version, token) => version === state.sessionVersion && token === state.token,
    document: { createElement: () => ({}) },
    fetch: (url, options) => new Promise(resolve => pending.push({ url, options, resolve })) });
  vm.runInContext(implementation, context);
  const node = { textContent: '', dataset: {}, replaceChildren(image) { this.image = image; } };
  context.node = node;
  vm.runInContext("paintInitial(node, 'An', '11111111-1111-4111-8111-111111111111')", context);
  vm.runInContext("paintInitial(node, 'An', '22222222-2222-4222-8222-222222222222')", context);
  assert.equal(pending[0].options.headers.Authorization, 'Bearer session-token');
  pending[0].resolve({ ok: true, blob: async () => ({ type: 'image/png' }) });
  await new Promise(setImmediate);
  assert.equal(node.image, undefined);
  pending[1].resolve({ ok: true, blob: async () => ({ type: 'image/jpeg' }) });
  await new Promise(setImmediate);
  assert.equal(node.image.src, 'blob:current');
  vm.runInContext('clearAvatarCache()', context);
  assert.equal(revoked.length, 2);
});
