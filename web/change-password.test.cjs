const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function fixture(changeResponse = async () => ({})) {
  const el = () => ({ value:"", type:"password", textContent:"", hidden:false, disabled:false, open:false, events:{}, dataset:{},
    addEventListener(name,fn){this.events[name]=fn}, setAttribute(){}, focus(){}, showModal(){this.open=true}, close(){this.open=false} });
  const nodes = Object.fromEntries(["change-password-dialog","change-password-form","change-password-error","change-password-hint","change-password-submit","change-password-close","change-password-cancel","change-password-open","change-current","change-new","change-confirm"].map(id=>[id,el()]));
  const form=nodes["change-password-form"];
  form.elements={current:nodes["change-current"],newPassword:nodes["change-new"],confirm:nodes["change-confirm"]};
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
  return {nodes,form,calls,get cleared(){return cleared},get destination(){return destination},submit:()=>form.events.submit({preventDefault(){}})};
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

test("wrong current password shows an error and keeps the session",async()=>{
  const f=fixture(async()=>{throw Object.assign(new Error("bad"),{status:400,details:{error:"invalid current credential"}})});
  f.form.elements.current.value="Old password!";f.form.elements.newPassword.value="New password!";f.form.elements.confirm.value="New password!";
  await f.submit();assert.equal(f.cleared,false);assert.match(f.nodes["change-password-error"].textContent,/không đúng/);
});
