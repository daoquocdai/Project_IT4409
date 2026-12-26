(() => {
  "use strict";
  const dialog = document.querySelector("#change-password-dialog");
  const form = document.querySelector("#change-password-form");
  const error = document.querySelector("#change-password-error");
  const hint = document.querySelector("#change-password-hint");
  const submit = document.querySelector("#change-password-submit");
  const close = document.querySelector("#change-password-close");
  const cancel = document.querySelector("#change-password-cancel");
  const current = form.elements.current, next = form.elements.newPassword, confirm = form.elements.confirm;
  let busy = false;
  function showErrorText(text) { error.textContent = text; error.hidden = !text; }
  function validate() {
    const length = Array.from(next.value).length;
    const valid = length >= 8 && new TextEncoder().encode(next.value).length <= 1024 && !next.value.includes("\0");
    hint.textContent = !next.value ? "Mật khẩu mới cần ít nhất 8 ký tự và khác mật khẩu hiện tại." :
      !valid ? "Mật khẩu mới cần ít nhất 8 ký tự hợp lệ." : next.value === current.value ? "Mật khẩu mới cần khác mật khẩu hiện tại." :
      confirm.value && confirm.value !== next.value ? "Hai mật khẩu mới chưa khớp." : "Mật khẩu mới hợp lệ.";
    return valid && next.value !== current.value && next.value === confirm.value;
  }
  for (const input of [current, next, confirm]) input.addEventListener("input", validate);
  for (const button of form.querySelectorAll("[data-toggle]")) button.addEventListener("click", () => {
    const input = document.getElementById(button.dataset.toggle); const visible = input.type === "password";
    input.type = visible ? "text" : "password"; button.textContent = visible ? "Ẩn" : "Hiện";
    button.setAttribute("aria-pressed", String(visible));
  });
  function resetForm() { form.reset(); for (const input of [current,next,confirm]) input.type="password";for (const b of form.querySelectorAll("[data-toggle]")) { b.textContent="Hiện"; b.setAttribute("aria-pressed","false"); } showErrorText("");validate(); }
  document.querySelector("#change-password-open").addEventListener("click", () => { resetForm(); if (!dialog.open) dialog.showModal(); current.focus(); });
  for (const button of [close,cancel]) button.addEventListener("click", () => { if (!busy) dialog.close(); });
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  dialog.addEventListener("close", () => { if (!busy) resetForm(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault(); if (busy) return; showErrorText("");
    if (!validate()) { showErrorText("Vui lòng kiểm tra mật khẩu mới và xác nhận."); return; }
    if (!state.e2ee?.canRead() || !MiniHermesE2EEClient.validKey(state.vaultKey)) { showErrorText("Không thể mở khóa E2EE hiện tại. Không thể đổi mật khẩu mà vẫn giữ dữ liệu mã hóa."); return; }
    busy=true;submit.disabled=true;cancel.disabled=true;close.disabled=true;submit.textContent="Đang đổi…";
    const version=state.sessionVersion, token=state.token, userID=state.currentUserID, username=state.currentUsername, stableKey=state.vaultKey;
    let sent = false;
    try {
      const params = await apiRequest("/auth/params?username="+encodeURIComponent(username), {}, false);
      if (params.username !== username) throw new Error("Hồ sơ tài khoản không khớp.");
      const oldCredential = await MiniHermesE2EEClient.deriveCredentials(username,current.value,params.kdf);
      const newCredential = await MiniHermesE2EEClient.deriveCredentials(username,next.value,params.kdf);
      const wrapper = await MiniHermesVaultKeyWrap.wrap(userID,newCredential.vault_key,stableKey);
      if (await MiniHermesVaultKeyWrap.unwrap(userID,newCredential.vault_key,wrapper) !== stableKey) throw new Error("Không thể xác minh bản bọc khóa.");
      if (!currentSessionMatches(version,token) || state.vaultKey !== stableKey) throw new Error("Phiên đăng nhập đã thay đổi.");
      sent=true;
      await apiRequest("/account/password", {method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({current_credential:oldCredential.auth_credential,new_credential:newCredential.auth_credential,wrapped_vault_key:wrapper})});
      resetForm();clearSession();location.replace("/login?password_changed=1");
    } catch (e) {
      const detail=e?.details?.error;
      showErrorText(detail === "invalid current credential" ? "Mật khẩu hiện tại không đúng." :
        e?.status === 429 ? "Quá nhiều lần thử. Vui lòng chờ rồi thử lại." :
        e?.status === 409 ? "Mật khẩu vừa thay đổi từ thiết bị khác. Hãy đăng nhập lại." :
        sent && e?.status === undefined ? "Không xác nhận được kết quả. Hãy thử đăng nhập bằng mật khẩu mới trước khi thử lại." :
        e?.message || "Chưa thể đổi mật khẩu. Vui lòng thử lại.");
    } finally { busy=false;submit.disabled=false;cancel.disabled=false;close.disabled=false;submit.textContent="Đổi mật khẩu"; }
  });
})();
