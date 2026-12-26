const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function fixture(duplicate, profileName="existing") {
  const el=()=>({value:"",type:"password",textContent:"Gửi",hidden:false,disabled:false,events:{},addEventListener(name,fn){this.events[name]=fn},setAttribute(){},removeAttribute(){},focus(){}});
  const names=["register-form","register-button","notice","error","register-username-help","verify-form","verify-error","verify-button","resend-button","restart-button"];
  const nodes=Object.fromEntries(names.map(n=>[n,el()]));const form=nodes["register-form"],verify=nodes["verify-form"];
  form.elements={username:el(),email:el(),password:el()};verify.elements={code:el(),password:el()};
  form.querySelector=()=>el();verify.reset=()=>{for(const x of Object.values(verify.elements))x.value=""};
  const calls=[];let location="";const uid="11111111-1111-4111-8111-111111111111";
  const token="x."+Buffer.from(JSON.stringify({sub:uid})).toString("base64url")+".x";
  const fetch=async(url,options)=>{const body=JSON.parse(options.body);calls.push({url,body});let result={};
    if(url==="/auth/register")result={verification_id:"challenge"};
    else if(url==="/auth/registration-profiles")result={profiles:[{username:profileName,kdf:{}}]};
    else if(url==="/auth/registration-password-check")result={duplicate};
    else if(url==="/auth/login")result={access_token:token,user_id:uid};
    return {ok:true,json:async()=>result};};
  const context=vm.createContext({document:{body:{dataset:{authPage:"register"}},querySelector:s=>nodes[s.slice(1)]||el()},URLSearchParams,location:{search:"",replace:v=>{location=v}},atob,fetch,sessionStorage:{setItem(){}},
    MiniHermesWASM:{load:async()=>{}},MiniHermesE2EEClient:{normalizeUsername:s=>s.trim().toLowerCase(),validKey:()=>true,createAccount:async()=>({auth_credential:"new-derived",kdf:{},public_bundle:{},account_vault:{},vault_key:"key"}),deriveCredentials:async(user)=>({auth_credential:user==="new-user"?"new-derived":"other-derived"})}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,"auth.js"),"utf8"),context);
  return {nodes,form,verify,calls,get location(){return location}};
}

test("shared Gmail password advisory stops registration and does not send plaintext",async()=>{
  const f=fixture(true);f.form.elements.username.value="new-user";f.form.elements.email.value="shared@gmail.com";f.form.elements.password.value="secret password";
  await f.form.events.submit({preventDefault(){}});f.verify.elements.code.value="123456";f.verify.elements.password.value="secret password";
  await f.verify.events.submit({preventDefault(){}});
  assert.equal(f.calls.some(c=>c.url==="/auth/verify-email"),false);assert.match(f.nodes.error.textContent,/nhập mật khẩu khác/);
  assert.equal(f.calls.some(c=>JSON.stringify(c.body).includes("secret password")),false);
});

test("advisory includes usernames that match JavaScript prototype properties",async()=>{
  const f=fixture(false,"__proto__");f.form.elements.username.value="new-user";f.form.elements.email.value="shared@gmail.com";f.form.elements.password.value="another password";
  await f.form.events.submit({preventDefault(){}});f.verify.elements.code.value="123456";f.verify.elements.password.value="another password";
  await f.verify.events.submit({preventDefault(){}});
  const check=f.calls.find(c=>c.url==="/auth/registration-password-check");assert.equal(Object.hasOwn(check.body.candidates,"__proto__"),true);assert.equal(check.body.candidates.__proto__,"other-derived");
});

test("shared Gmail with a different password completes registration",async()=>{
  const f=fixture(false);f.form.elements.username.value="new-user";f.form.elements.email.value="shared@gmail.com";f.form.elements.password.value="another password";
  await f.form.events.submit({preventDefault(){}});f.verify.elements.code.value="123456";f.verify.elements.password.value="another password";
  await f.verify.events.submit({preventDefault(){}});
  assert.equal(f.calls.some(c=>c.url==="/auth/verify-email"),true);assert.equal(f.location,"/app");
});
