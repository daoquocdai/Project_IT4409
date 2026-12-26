// Requires a disposable stack with demo accounts, never a production database.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("change password preserves vault and revokes old HTTP and WebSocket sessions", { skip: !process.env.CHANGE_PASSWORD_TEST_API || !process.env.CHANGE_PASSWORD_TEST_WS, timeout: 120000 }, async () => {
  const base = process.env.CHANGE_PASSWORD_TEST_API.replace(/\/$/, "");
  const wsBase = process.env.CHANGE_PASSWORD_TEST_WS;
  const nativeFetch = globalThis.fetch;
  globalThis.crypto ||= require("node:crypto").webcrypto;
  globalThis.isSecureContext = true;
  globalThis.fetch = async (url, options) => {
    if (url === "/e2ee.wasm") { const data=fs.readFileSync(path.join(__dirname,"e2ee.wasm")); return {ok:true,arrayBuffer:async()=>data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength)}; }
    return nativeFetch(url,options);
  };
  require("./wasm_exec.js"); require("./e2ee-wasm.js"); require("./e2ee.js");
  const wrap = require("./vault-key-wrap.js");
  const request = async (url, method="GET", body, bearer) => {
    const headers={};if(body!==undefined)headers["Content-Type"]="application/json";if(bearer)headers.Authorization="Bearer "+bearer;
    const r=await nativeFetch(base+url,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
    return {status:r.status,body:await r.json().catch(()=>({}))};
  };
  const username="phi hoàng", oldPassword="12345678", nextPassword="Test password change 2026!";
  const params=await request("/auth/params?username="+encodeURIComponent(username));assert.equal(params.status,200);
  const oldCredential=await MiniHermesE2EEClient.deriveCredentials(username,oldPassword,params.body.kdf);
  const oldLogin=await request("/auth/login","POST",{username,auth_credential:oldCredential.auth_credential});assert.equal(oldLogin.status,200);
  const oldToken=oldLogin.body.access_token,userID=oldLogin.body.user_id;
  const runtime=await MiniHermesWASM.load();
  const account=await request("/e2ee/account","GET",undefined,oldToken);assert.equal(account.status,200);
  const oldOpened=runtime.call("openAccount",{username,kdf:account.body.kdf,vault_key:oldCredential.vault_key,public_bundle:account.body.public_bundle,encrypted_vault:account.body.account_vault});
  const activeTicket=await request("/auth/ws-ticket","POST",{},oldToken), staleTicket=await request("/auth/ws-ticket","POST",{},oldToken);assert.equal(activeTicket.status,200);assert.equal(staleTicket.status,200);
  const openSocket = (ticket) => new Promise((resolve,reject)=>{const socket=new WebSocket(wsBase+"?ticket="+encodeURIComponent(ticket));const timer=setTimeout(()=>reject(new Error("socket timeout")),4000);socket.addEventListener("open",()=>{clearTimeout(timer);resolve(socket)},{once:true});socket.addEventListener("error",()=>{clearTimeout(timer);reject(new Error("socket rejected"))},{once:true})});
  const socket=await openSocket(activeTicket.body.ticket);
  const closed=new Promise(resolve=>socket.addEventListener("close",resolve,{once:true}));
  const nextCredential=await MiniHermesE2EEClient.deriveCredentials(username,nextPassword,params.body.kdf);
  const wrapper=await wrap.wrap(userID,nextCredential.vault_key,oldCredential.vault_key);
  const changed=await request("/account/password","PUT",{current_credential:oldCredential.auth_credential,new_credential:nextCredential.auth_credential,wrapped_vault_key:wrapper},oldToken);assert.equal(changed.status,200);
  assert.equal((await request("/users","GET",undefined,oldToken)).status,401);
  await Promise.race([closed,new Promise((_,reject)=>setTimeout(()=>reject(new Error("old socket remained open")),8000))]);
  await assert.rejects(openSocket(staleTicket.body.ticket));
  assert.equal((await request("/auth/login","POST",{username,auth_credential:oldCredential.auth_credential})).status,401);
  const newLogin=await request("/auth/login","POST",{username,auth_credential:nextCredential.auth_credential});assert.equal(newLogin.status,200);
  const restoredKey=await wrap.unwrap(userID,nextCredential.vault_key,newLogin.body.wrapped_vault_key);assert.equal(restoredKey,oldCredential.vault_key);
  const restored=await request("/e2ee/account","GET",undefined,newLogin.body.access_token);assert.equal(restored.status,200);
  const opened=runtime.call("openAccount",{username,kdf:restored.body.kdf,vault_key:restoredKey,public_bundle:restored.body.public_bundle,encrypted_vault:restored.body.account_vault});
  assert.equal(opened.fingerprint,oldOpened.fingerprint);assert.deepEqual(restored.body.account_vault,account.body.account_vault);
  const freshTicket=await request("/auth/ws-ticket","POST",{},newLogin.body.access_token);assert.equal(freshTicket.status,200);
  const fresh=await openSocket(freshTicket.body.ticket);fresh.close();
});
