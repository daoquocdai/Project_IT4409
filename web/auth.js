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
  if (query.get("deletion") === "1") show(notice, "Đã yêu cầu xóa tài khoản. Đăng nhập lại trong 30 ngày để hủy yêu cầu.");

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
        show(notice, "Đã gửi mã xác thực. Vui lòng kiểm tra Gmail.");
        document.querySelector("#verify-code").focus();
        return;
      } else {
        const params = await request("/auth/params?username=" + encodeURIComponent(username));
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
  if (page === "register") {
    const verifyForm = document.querySelector("#verify-form");
    const verifyError = document.querySelector("#verify-error");
    verifyForm.addEventListener("submit", async (event) => {
      event.preventDefault(); if (!pendingRegistration) return;
      const submit = document.querySelector("#verify-button"); submit.disabled = true; show(verifyError, "");
      let created = false;
      try {
        await request("/auth/verify-email", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({verification_id:pendingRegistration.id, code:verifyForm.elements.code.value}) });
        created = true;
        await login(pendingRegistration.username, pendingRegistration.account);
        pendingRegistration = null; location.replace("/app");
      } catch (failure) {
        show(verifyError, created ? "Đã tạo tài khoản. Hãy quay lại trang đăng nhập." : failure.status === 400 ? "Mã không đúng hoặc đã hết hạn. Hãy thử lại hoặc đăng ký lại." : friendlyError(failure));
      } finally { submit.disabled = false; }
    });
    document.querySelector("#resend-button").addEventListener("click", async (event) => {
      if (!pendingRegistration) return; event.currentTarget.disabled=true; show(verifyError, "");
      try { await request("/auth/resend-otp", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({verification_id:pendingRegistration.id})}); show(notice,"Đã gửi lại mã. Thời hạn ban đầu không thay đổi."); }
      catch (failure) { show(verifyError,friendlyError(failure)); } finally { event.currentTarget.disabled=false; }
    });
    document.querySelector("#restart-button").addEventListener("click", () => { pendingRegistration=null;verifyForm.reset();verifyForm.hidden=true;form.hidden=false;show(notice,"");show(verifyError,"");form.elements.username.focus(); });
  }
})();
