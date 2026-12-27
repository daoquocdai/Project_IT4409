// Client-side controller for /login and /register pages.
// Derives E2EE credentials via WASM, authenticates against /auth/*, and redirects to /app.
(() => {
  "use strict";

  const tokenKey = "mini-hermes.access-token";
  const usernameKey = "mini-hermes.username";
  const vaultKey = "mini-hermes.vault-key.v2"; 
  const vaultUserKey = "mini-hermes.vault-user.v2";
  const page = document.body.dataset.authPage;
  const form = document.querySelector(page === "register" ? "#register-form" : "#login-form");
  const button = document.querySelector(page === "register" ? "#register-button" : "#login-button");
  const notice = document.querySelector("#notice");
  const error = document.querySelector("#error");
  const passwordToggle = form.querySelector(".password-toggle");
  const submitLabel = button.textContent;
  let pendingRegistration = null;
  let pendingLogin = null;
  function revealPassword(visible) {
    form.elements.password.type = visible ? "text" : "password";
    passwordToggle.setAttribute("aria-pressed", String(visible));
    passwordToggle.title = visible ? "Ẩn mật khẩu" : "Hiện mật khẩu";
  }
  passwordToggle.addEventListener("click", () => revealPassword(form.elements.password.type === "password"));
  if (page === "register") {
    form.elements.username.addEventListener("blur", () => {
      const name = form.elements.username.value.trim().toLowerCase();
      document.querySelector("#register-username-help").textContent = name
        ? "Tên đăng nhập sau khi chuyển thành chữ thường là " + name
        : "Từ 1–50 ký tự, tên được chuẩn hóa thành chữ thường.";
    });
  }

  function decodeSubject(token) {
    try {
      const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "="))).sub || "";
    } catch (_) { return ""; }
  }
  function show(element, message) {
    element.textContent = message;
    element.hidden = !message;
  }
  function friendlyError(value) {
    const detail = value?.details?.error;
    if (detail === "invalid username or password" || value?.status === 401) return "Tên tài khoản hoặc mật khẩu không đúng.";
    if (detail === "username already exists") return "Tên tài khoản đã được sử dụng.";
    if (detail === "user not found") return "Tên tài khoản hoặc mật khẩu không đúng.";
    if (detail === "username cannot be a Gmail address") return "Tên tài khoản không được là địa chỉ Gmail. Hãy chọn một tên khác.";
    if (detail === "invalid Gmail address") return "Vui lòng nhập địa chỉ Gmail hợp lệ, ví dụ ten@gmail.com.";
    if (detail === "email verification is not configured") return "Máy chủ chưa được cấu hình gửi Gmail nên chưa thể gửi mã xác thực. Vui lòng báo quản trị viên.";
    if (detail === "could not send verification email") return "Chưa gửi được mã tới Gmail này. Hãy kiểm tra địa chỉ và thử lại sau ít phút.";
    if (detail === "invalid or expired code") return "Mã không đúng hoặc đã hết hạn.";
    if (detail === "verification expired") return "Mã đã hết hạn. Hãy bắt đầu lại để nhận mã mới.";
    if (detail === "try again later") return "Vui lòng chờ đủ 60 giây trước khi gửi lại mã.";
    if (detail === "too many requests") return "Gmail này đã yêu cầu quá nhiều mã. Vui lòng thử lại sau 1 giờ.";
    if (detail === "too many login attempts") return "Bạn đã thử đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút.";
    if (value?.status === 413) return "Thông tin quá dài. Vui lòng rút ngắn rồi thử lại.";
    if (value?.status === 429) return "Bạn đã yêu cầu quá nhiều lần. Vui lòng chờ rồi thử lại.";
    if (value?.status >= 500) return "Máy chủ đang bận. Vui lòng thử lại sau.";
    return value?.message || "Chưa thể hoàn tất. Vui lòng kiểm tra thông tin và thử lại.";
  }
  async function request(path, options = {}) {
    const response = await fetch(path, options);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const failure = new Error(body.error || "Yêu cầu không thành công.");
      failure.status = response.status;
      failure.details = body;
      throw failure;
    }
    return body;
  }
  const postJSON = (path, data) => request(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  // Matches the server's one-minute wait between two codes.
  function resendControl(resendButton) {
    const label = resendButton.textContent;
    let timer = 0;
    function stop() {
      clearInterval(timer);
      resendButton.disabled = false;
      resendButton.textContent = label;
    }
    function wait() {
      stop();
      const until = Date.now() + 60000;
      const tick = () => {
        const seconds = Math.ceil((until - Date.now()) / 1000);
        if (seconds <= 0) return stop();
        resendButton.disabled = true;
        resendButton.textContent = "Gửi lại mã sau " + seconds + " giây";
      };
      timer = setInterval(tick, 1000);
      tick();
    }
    return { stop, wait };
  }
  // Persists the verified JWT and E2EE vault key in sessionStorage for /app.
  function saveSession(response, username, credential) {
    const userID = decodeSubject(response.access_token);
    if (!userID || response.user_id !== userID || !MiniHermesE2EEClient.validKey(credential.vault_key)) {
      throw new Error("Thông tin đăng nhập không hợp lệ.");
    }
    sessionStorage.setItem(tokenKey, response.access_token);
    sessionStorage.setItem(usernameKey, username);
    sessionStorage.setItem(vaultKey, credential.vault_key);
    sessionStorage.setItem(vaultUserKey, userID);
  }
  async function login(username, credential) {
    const response = await request("/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, auth_credential: credential.auth_credential }),
    });
    if (response.wrapped_vault_key) {
      try { credential = { ...credential, vault_key: await MiniHermesVaultKeyWrap.unwrap(response.user_id, credential.vault_key, response.wrapped_vault_key) }; }
      catch (_) { /* A Gmail reset may leave the old E2EE vault inaccessible. */ }
    }
    saveSession(response, username, credential);
  }
  // Ensures the Go WASM crypto module and E2EE client helper are ready before submitting.
  async function waitForCrypto() {
    if (!globalThis.MiniHermesWASM) throw new Error("Không thể tải bộ mã hóa. Hãy tải lại trang.");
    await MiniHermesWASM.load();
    if (!globalThis.MiniHermesE2EEClient) throw new Error("Không thể khởi tạo bộ mã hóa.");
  }


  const query = new URLSearchParams(location.search);
  if (query.get("logged_out") === "1") show(notice, "Bạn đã đăng xuất an toàn.");
  if (query.get("password_reset") === "1") show(notice, "Đã đặt lại mật khẩu. Khóa mã hóa cũ không được khôi phục bằng mật khẩu mới.");
  if (query.get("password_changed") === "1") show(notice, "Đã đổi mật khẩu. Vui lòng đăng nhập lại.");
  if (query.get("deleted") === "1") show(notice, "Tài khoản đã bị xóa vĩnh viễn.");

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = page === "register" ? "Đang tạo tài khoản…" : "Đang xác minh…";
    revealPassword(false);
    button.setAttribute("aria-busy", "true");
    show(error, "");
    show(notice, page === "register" ? "Đang tạo khóa mã hóa và tài khoản..." : "Đang xác minh tài khoản...");
    const usernameInput = form.elements.username;
    const passwordInput = form.elements.password;
    let created = false;
    usernameInput.removeAttribute("aria-invalid");
    try {
      const name = usernameInput.value;
      const password = passwordInput.value;
      await waitForCrypto();
      const username = MiniHermesE2EEClient.normalizeUsername(name);
      if (page === "register") {
        const account = await MiniHermesE2EEClient.createAccount(username, password);
        const response = await request("/auth/register", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: form.elements.email.value.trim(), registration: { username, auth_credential: account.auth_credential, kdf: account.kdf,
            public_bundle: account.public_bundle, account_vault: account.account_vault } }),
        });
        pendingRegistration = { id: response.verification_id, username, account };
        passwordInput.value = "";
        form.hidden = true;
        document.querySelector("#verify-form").hidden = false;
        resend.wait();
        show(notice, "Đã gửi mã xác thực đến " + form.elements.email.value.trim() + ". Hãy kiểm tra cả thư rác.");
        document.querySelector("#verify-code").focus();
        return;
      } else {
        let params;
        try { params = await request("/auth/params?username=" + encodeURIComponent(username)); }
        catch (failure) {
          // Accounts created before Gmail names were refused still sign in by name.
          if (![400, 404].includes(failure.status) || !/^[^\s@]+@gmail\.com$/.test(username)) throw failure;
          await startEmailLogin(username, password);
          return;
        }
        if (params.username !== username) throw new Error("Hồ sơ đăng nhập không khớp tài khoản.");
        const credential = await MiniHermesE2EEClient.deriveCredentials(username, password, params.kdf);
        await login(username, credential);
      }
      location.replace("/app");
    } catch (failure) {
      passwordInput.value = "";
      show(notice, "");
      const duplicate = failure?.details?.error === "username already exists";
      show(error, created ? "Đã tạo tài khoản. Hãy chọn Đăng nhập bên dưới để tiếp tục." : friendlyError(failure));
      if (duplicate) usernameInput.setAttribute("aria-invalid", "true");
      (created ? document.querySelector(".auth-switch a") : duplicate ? usernameInput : passwordInput).focus();
    } finally {
      button.disabled = false;
      button.textContent = submitLabel;
      button.removeAttribute("aria-busy");
    }
  });
  const resend = resendControl(document.querySelector(page === "register" ? "#resend-button" : "#email-login-resend"));
  // The browser needs the username to derive the keys, and the server lists the
  // accounts of a Gmail address only after the mailed code has been checked.
  let startEmailLogin = null;
  if (page === "login") {
    const codeForm = document.querySelector("#email-login-form");
    const codeError = document.querySelector("#email-login-error");
    const codeButton = document.querySelector("#email-login-button");
    const picker = document.querySelector("#account-picker");
    const choices = document.querySelector("#account-choices");
    const resendButton = document.querySelector("#email-login-resend");
    function backToLogin(username, message) {
      pendingLogin = null;
      resend.stop();
      codeForm.reset(); codeForm.hidden = true; picker.hidden = true; choices.replaceChildren(); form.hidden = false;
      form.elements.username.value = username;
      form.elements.password.value = "";
      show(notice, ""); show(codeError, ""); show(error, message);
      (username ? form.elements.password : form.elements.username).focus();
    }
    startEmailLogin = async (email, password) => {
      const response = await postJSON("/auth/email-login", { email });
      pendingLogin = { id: response.verification_id, email, password };
      form.elements.password.value = "";
      form.hidden = true;
      codeForm.hidden = false;
      show(codeError, "");
      show(notice, "Nếu Gmail này đã đăng ký tài khoản, mã xác thực sẽ được gửi đến " + email + ". Hãy kiểm tra cả thư rác.");
      resend.wait();
      codeForm.elements.code.focus();
    };
    async function signIn(account, password) {
      show(notice, "Đang đăng nhập tài khoản " + account.username + "...");
      try {
        const credential = await MiniHermesE2EEClient.deriveCredentials(account.username, password, account.kdf);
        await login(account.username, credential);
        pendingLogin = null;
        location.replace("/app");
      } catch (failure) {
        // The username is known now, so another try does not need another code.
        backToLogin(account.username, failure.status === 401
          ? "Mật khẩu của tài khoản " + account.username + " không đúng. Hãy nhập lại mật khẩu." : friendlyError(failure));
      }
    }
    codeForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!pendingLogin || codeButton.disabled) return;
      const { id, email, password } = pendingLogin;
      codeButton.disabled = true;
      show(codeError, "");
      try {
        const { accounts } = await postJSON("/auth/verify-email-login", { verification_id: id, code: codeForm.elements.code.value });
        if (!accounts?.length) { backToLogin("", "Không có tài khoản nào dùng Gmail " + email + "."); return; }
        if (accounts.length === 1) { await signIn(accounts[0], password); return; }
        resend.stop();
        codeForm.hidden = true;
        picker.hidden = false;
        show(notice, "");
        for (const account of accounts) {
          const choice = document.createElement("button");
          choice.type = "button";
          choice.className = "button button-ghost auth-submit";
          choice.textContent = account.username;
          choice.addEventListener("click", async () => {
            for (const other of choices.children) other.disabled = true;
            await signIn(account, password);
          });
          choices.append(choice);
        }
        choices.children[0].focus();
      } catch (failure) {
        show(codeError, friendlyError(failure));
      } finally { codeButton.disabled = false; }
    });
    resendButton.addEventListener("click", async () => {
      if (!pendingLogin) return;
      resendButton.disabled = true;
      show(codeError, "");
      try {
        await postJSON("/auth/resend-email-login", { verification_id: pendingLogin.id });
        resend.wait();
        show(notice, "Nếu Gmail này đã đăng ký tài khoản, mã mới sẽ được gửi. Thời hạn ban đầu không thay đổi.");
      } catch (failure) { resend.stop(); show(codeError, friendlyError(failure)); }
    });
    for (const id of ["#email-login-back", "#account-picker-back"]) {
      document.querySelector(id).addEventListener("click", () => backToLogin("", ""));
    }
  }
  if (page === "register") {
    const verifyForm = document.querySelector("#verify-form");
    const verifyError = document.querySelector("#verify-error");
    verifyForm.addEventListener("submit", async (event) => {
      event.preventDefault(); if (!pendingRegistration) return;
      const submit = document.querySelector("#verify-button"); submit.disabled = true; show(verifyError, "");
      let created = false;
      try {
        const password = verifyForm.elements.password.value;
        const derived = await MiniHermesE2EEClient.deriveCredentials(pendingRegistration.username, password, pendingRegistration.account.kdf);
        if (derived.auth_credential !== pendingRegistration.account.auth_credential) throw Object.assign(new Error("Mật khẩu nhập lại không khớp mật khẩu đăng ký."), {passwordMismatch:true});
        const verification = {verification_id:pendingRegistration.id, code:verifyForm.elements.code.value};
        const profileResult = await request("/auth/registration-profiles", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(verification)});
        if (!Array.isArray(profileResult.profiles)) throw new Error("Không thể kiểm tra mật khẩu. Vui lòng thử lại.");
        if (profileResult.profiles.length) {
          const candidates = Object.create(null);
          for (const profile of profileResult.profiles) candidates[profile.username] = (await MiniHermesE2EEClient.deriveCredentials(profile.username,password,profile.kdf)).auth_credential;
          const check = await request("/auth/registration-password-check", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...verification,candidates})});
          if (check.duplicate) {
            pendingRegistration=null; resend.stop(); verifyForm.reset(); verifyForm.hidden=true; form.hidden=false;
            show(notice, ""); show(error, "Mật khẩu đã được dùng với Gmail này. Vui lòng nhập mật khẩu khác và đăng ký lại.");
            form.elements.password.focus(); return;
          }
        }
        await request("/auth/verify-email", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({verification_id:pendingRegistration.id, code:verifyForm.elements.code.value}) });
        created = true;
        await login(pendingRegistration.username, pendingRegistration.account);
        pendingRegistration = null; location.replace("/app");
      } catch (failure) {
        show(verifyError, created ? "Đã tạo tài khoản. Hãy quay lại trang đăng nhập." : failure.passwordMismatch ? failure.message : failure.status === 400 ? "Mã không đúng hoặc đã hết hạn. Hãy thử lại hoặc đăng ký lại." : friendlyError(failure));
      } finally { verifyForm.elements.password.value = ""; submit.disabled = false; }
    });
    const resendButton = document.querySelector("#resend-button");
    resendButton.addEventListener("click", async () => {
      if (!pendingRegistration) return; resendButton.disabled=true; show(verifyError, "");
      try {
        await postJSON("/auth/resend-otp", {verification_id:pendingRegistration.id});
        resend.wait(); show(notice,"Đã gửi mã mới. Thời hạn 5 phút ban đầu không thay đổi.");
      } catch (failure) { resend.stop(); show(verifyError,friendlyError(failure)); }
    });
    document.querySelector("#restart-button").addEventListener("click", () => { pendingRegistration=null;resend.stop();verifyForm.reset();verifyForm.hidden=true;form.hidden=false;show(notice,"");show(verifyError,"");form.elements.username.focus(); });
  }
})();
