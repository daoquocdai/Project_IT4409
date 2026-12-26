(() => {
  "use strict";
  const button = document.querySelector("#change-avatar-open");
  const input = document.querySelector("#avatar-file");
  button.addEventListener("click", () => { if (!button.disabled && state.token) input.click(); });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file || !state.token) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) { showError("Vui lòng chọn ảnh JPEG hoặc PNG."); return; }
    if (file.size === 0 || file.size > 2 * 1024 * 1024) { showError("Ảnh cần có dung lượng tối đa 2 MB."); return; }
    const version = state.sessionVersion, token = state.token;
    button.disabled = true; button.textContent = "Đang cập nhật…";
    try {
      await apiRequest("/account/avatar", {method:"PUT",headers:{"Content-Type":file.type},body:file});
      if (!currentSessionMatches(version,token)) return;
      // An earlier directory request may have started before the upload completed.
      if (state.usersRequest) await state.usersRequest.promise;
      if (!currentSessionMatches(version,token)) return;
      await loadUsers();
      if (!currentSessionMatches(version,token)) return;
      renderThreadHeading(); renderContacts();
      showNotice("Đã cập nhật ảnh đại diện.");
    } catch (error) {
      if (currentSessionMatches(version,token)) showError(error);
    } finally {
      button.disabled = false; button.textContent = "Đổi ảnh đại diện";
    }
  });
})();
