const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function fixture(changeResponse = async () => ({})) {
  const el = () => ({ value:"", type:"password", textContent:"", hidden:false, disabled:false, open:false, events:{}, dataset:{},
    addEventListener(name,fn){this.events[name]=fn}, setAttribute(){}, focus(){}, showModal(){this.open=true}, close(){this.open=false} });
  const nodes = Object.fromEntries(["change-password-dialog","change-password-form","change-password-error","change-password-hint","change-password-submit","change-password-close","change-password-cancel","change-password-open","change-current","change-new","change-confirm","change-recovery-field","change-recovery"].map(id=>[id,el()]));
  const form=nodes["change-password-form"];
  form.elements={current:nodes["change-current"],newPassword:nodes["change-new"],confirm:nodes["change-confirm"],recovery:nodes["change-recovery"]};
  form.querySelectorAll=()=>[];form.reset=()=>{for(const input of Object.values(form.elements)) input.value=""};
  const calls=[];let cleared=false, destination="";
  const state={sessionVersion:1,token:"session",currentUserID:"11111111-1111-4111-8111-111111111111",currentUsername:"alice",vaultKey:"stable-key",e2ee:{canRead:()=>true}};
  const context=vm.createContext({document:{querySelector:s=>nodes[s.slice(1)],getElementById:id=>nodes[id]},state,TextEncoder,
    MiniHermesE2EEClient:{validKey:()=>true,deriveCredentials:async(_u,p)=>({auth_credential:"derived-"+p,vault_key:"derived-key-"+p})},
    MiniHermesVaultKeyWrap:{wrap:async()=>({version:1,nonce:"nonce",ciphertext:"cipher"}),unwrap:async()=>"stable-key"},
    currentSessionMatches:(v,t)=>v===state.sessionVersion&&t===state.token,
    apiRequest:async (url,options)=>{calls.push({url,options});if(url.startsWith("/auth/params"))return {username:"alice",kdf:{}};return changeResponse(url,options)},
    clearSession:()=>{cleared=true},location:{replace:value=>{destination=value}}});
  vm.runInContext(fs.readFileSync(require("node:path").join(__dirname,"change-password.js"),"utf8"),context);
  return {nodes,form,calls,state,context,get cleared(){return cleared},get destination(){return destination},submit:()=>form.events.submit({preventDefault(){}})};
}

test("password change UI validates passwords and sends only derived credentials",async()=>{
  const f=fixture();const {current,newPassword,confirm}=f.form.elements;
  current.value="Old password!";newPassword.value="short";confirm.value="short";await f.submit();assert.equal(f.calls.length,0);
  newPassword.value="Old password!";confirm.value=newPassword.value;await f.submit();assert.equal(f.calls.length,0);
  newPassword.value="New password!";confirm.value="different";await f.submit();assert.equal(f.calls.length,0);
  confirm.value=newPassword.value;await f.submit();assert.equal(f.calls.length,2);
  const sent=JSON.parse(f.calls[1].options.body);assert.equal(f.calls[1].url,"/account/password");
  assert.equal(sent.current_credential,"derived-Old password!");assert.equal(sent.new_credential,"derived-New password!");
  assert.equal(sent.current_password,undefined);assert.equal(sent.new_password,undefined);
  assert.equal(f.cleared,true);assert.equal(f.destination,"/login?password_changed=1");
});

test("requires the previous encryption password when the vault is locked",async()=>{
  const f=fixture(); f.state.e2ee.canRead=()=>false;
  f.form.elements.current.value="Current password!";f.form.elements.newPassword.value="New password!";f.form.elements.confirm.value="New password!";
  await f.submit(); assert.equal(f.calls.length,0);assert.equal(f.nodes["change-recovery-field"].hidden,false);assert.equal(f.cleared,false);
});

test("never changes password if the old encryption key cannot open the vault",async()=>{
  const f=fixture();f.state.e2ee.canRead=()=>false;
  f.context.MiniHermesWASM={load:async()=>({call:()=>{throw new Error("decrypt failed")}})};
  f.context.apiRequest=async(url,options)=>{f.calls.push({url,options});if(url.startsWith("/auth/params"))return {username:"alice",kdf:{}};if(url==="/auth/login")return {user_id:f.state.currentUserID};if(url==="/e2ee/account")return {user_id:f.state.currentUserID,username:"alice",kdf:{},public_bundle:{},account_vault:{}};throw new Error("unexpected password update")};
  f.form.elements.current.value="Current password!";f.form.elements.newPassword.value="New password!";f.form.elements.confirm.value="New password!";f.form.elements.recovery.value="Incorrect previous password";
  await f.submit();assert.equal(f.cleared,false);assert.equal(f.calls.some(c=>c.url==="/account/password"),false);assert.match(f.nodes["change-password-error"].textContent,/không mở được/);
});

test("locked vault reports an incorrect current password without changing session",async()=>{
  const f=fixture();f.state.e2ee.canRead=()=>false;
  f.context.apiRequest=async(url,options)=>{f.calls.push({url,options});if(url.startsWith("/auth/params"))return {username:"alice",kdf:{}};throw Object.assign(new Error("bad"),{status:401,details:{error:"invalid username or password"}})};
  f.form.elements.current.value="Incorrect password!";f.form.elements.newPassword.value="New password!";f.form.elements.confirm.value="New password!";f.form.elements.recovery.value="Previous password!";
  await f.submit();assert.equal(f.cleared,false);assert.equal(f.calls.some(c=>c.url==="/account/password"),false);assert.match(f.nodes["change-password-error"].textContent,/Mật khẩu hiện tại không đúng/);
});

test("recovers the existing vault key before changing the password",async()=>{
  const f=fixture();f.state.e2ee.canRead=()=>false;
  f.context.MiniHermesWASM={load:async()=>({call:(_method,input)=>{if(input.vault_key!=="derived-key-Previous password!")throw new Error("decrypt failed");return {account:{}}}})};
  let wrappedKey="";
  f.context.MiniHermesVaultKeyWrap={wrap:async(_id,_key,stable)=>{wrappedKey=stable;return {version:1}},unwrap:async()=>wrappedKey};
  f.context.apiRequest=async(url,options)=>{f.calls.push({url,options});if(url.startsWith("/auth/params"))return {username:"alice",kdf:{}};if(url==="/auth/login")return {user_id:f.state.currentUserID};if(url==="/e2ee/account")return {user_id:f.state.currentUserID,username:"alice",kdf:{},public_bundle:{},account_vault:{}};return {}};
  f.form.elements.current.value="Current password!";f.form.elements.newPassword.value="New password!";f.form.elements.confirm.value="New password!";f.form.elements.recovery.value="Previous password!";
  await f.submit();assert.equal(wrappedKey,"derived-key-Previous password!");assert.equal(f.cleared,true);assert.equal(f.calls.at(-1).url,"/account/password");assert.equal(f.calls.some(c=>JSON.stringify(c.options||{}).includes("Previous password!")),false);
});

test("recovered vault remains decryptable with a real E2EE key and new password",{skip:!fs.existsSync(require("node:path").join(__dirname,"e2ee.wasm")) || !fs.existsSync(require("node:path").join(__dirname,"wasm_exec.js"))},async()=>{
  const path=require("node:path");
  globalThis.crypto ||= require("node:crypto").webcrypto;
  globalThis.isSecureContext=true;
  globalThis.fetch=async(url)=>{assert.equal(url,"/e2ee.wasm");const data=fs.readFileSync(path.join(__dirname,"e2ee.wasm"));return {ok:true,arrayBuffer:async()=>data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength)}};
  require("./wasm_exec.js");require("./e2ee-wasm.js");require("./e2ee.js");
  const wrapper=require("./vault-key-wrap.js");
  const account=await globalThis.MiniHermesE2EEClient.createAccount("alice","Prior encryption password!");
  const f=fixture();f.state.e2ee.canRead=()=>false;f.context.MiniHermesE2EEClient=globalThis.MiniHermesE2EEClient;f.context.MiniHermesVaultKeyWrap=wrapper;f.context.MiniHermesWASM=globalThis.MiniHermesWASM;
  let saved;
  f.context.apiRequest=async(url,options)=>{f.calls.push({url,options});if(url.startsWith("/auth/params"))return {username:"alice",kdf:account.kdf};if(url==="/auth/login")return {user_id:f.state.currentUserID};if(url==="/e2ee/account")return {user_id:f.state.currentUserID,username:"alice",kdf:account.kdf,public_bundle:account.public_bundle,account_vault:account.account_vault};saved=JSON.parse(options.body);return {}};
  f.form.elements.current.value="Current login password!";f.form.elements.newPassword.value="New login password!";f.form.elements.confirm.value="New login password!";f.form.elements.recovery.value="Prior encryption password!";
  await f.submit();assert.equal(f.cleared,true);assert.ok(saved?.wrapped_vault_key);
  const derived=await globalThis.MiniHermesE2EEClient.deriveCredentials("alice","New login password!",account.kdf);
  const opened=await wrapper.unwrap(f.state.currentUserID,derived.vault_key,saved.wrapped_vault_key);
  assert.equal(opened,account.vault_key);
  const runtime=await globalThis.MiniHermesWASM.load();
  assert.ok(runtime.call("openAccount",{username:"alice",kdf:account.kdf,vault_key:opened,public_bundle:account.public_bundle,encrypted_vault:account.account_vault}).account);
  // Also handle a prior password change, where the original vault key is wrapped.
  const earlier=await globalThis.MiniHermesE2EEClient.deriveCredentials("alice","Previously changed password!",account.kdf);
  const oldWrapper=await wrapper.wrap(f.state.currentUserID,earlier.vault_key,account.vault_key);
  const second=fixture();second.state.e2ee.canRead=()=>false;second.context.MiniHermesE2EEClient=globalThis.MiniHermesE2EEClient;second.context.MiniHermesVaultKeyWrap=wrapper;second.context.MiniHermesWASM=globalThis.MiniHermesWASM;
  let secondSaved;
  second.context.apiRequest=async(url,options)=>{if(url.startsWith("/auth/params"))return {username:"alice",kdf:account.kdf};if(url==="/auth/login")return {user_id:second.state.currentUserID,wrapped_vault_key:oldWrapper};if(url==="/e2ee/account")return {user_id:second.state.currentUserID,username:"alice",kdf:account.kdf,public_bundle:account.public_bundle,account_vault:account.account_vault};secondSaved=JSON.parse(options.body);return {}};
  second.form.elements.current.value="Reset login password!";second.form.elements.newPassword.value="Another login password!";second.form.elements.confirm.value="Another login password!";second.form.elements.recovery.value="Previously changed password!";
  await second.submit();assert.equal(second.cleared,true);
  const secondDerived=await globalThis.MiniHermesE2EEClient.deriveCredentials("alice","Another login password!",account.kdf);
  assert.equal(await wrapper.unwrap(second.state.currentUserID,secondDerived.vault_key,secondSaved.wrapped_vault_key),account.vault_key);
});

test("wrong current password shows an error and keeps the session",async()=>{
  const f=fixture(async()=>{throw Object.assign(new Error("bad"),{status:400,details:{error:"invalid current credential"}})});
  f.form.elements.current.value="Old password!";f.form.elements.newPassword.value="New password!";f.form.elements.confirm.value="New password!";
  await f.submit();assert.equal(f.cleared,false);assert.match(f.nodes["change-password-error"].textContent,/không đúng/);
});
