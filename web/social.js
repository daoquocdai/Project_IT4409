const contactsDialog = document.querySelector("#contacts-dialog");
const contactsList = document.querySelector("#contacts-list");
const contactSearch = document.querySelector("#contact-search");
let onlineUsers = null;
let presenceRevision = -1;

function updatePresence(event) {
  if (!event) {
    if (!onlineUsers) return;
    onlineUsers = null;
    presenceRevision = -1;
  } else if (event.type === "presence.snapshot" && Array.isArray(event.online_user_ids)) {
    onlineUsers = new Set(event.online_user_ids);
    presenceRevision = event.revision;
  } else if (onlineUsers && event.revision > presenceRevision && typeof event.user_id === "string") {
    if (event.online) onlineUsers.add(event.user_id);
    else onlineUsers.delete(event.user_id);
    presenceRevision = event.revision;
  } else return;
  for (const node of document.querySelectorAll("[data-presence-user]")) {
    showPresence(node,node.dataset.presenceUser);
  }
}

function showPresence(node, id) {
  node.dataset.presenceUser = id || "";
  const friend = peerByID(id)?.contact === "friends";
  node.hidden = !friend || !onlineUsers || (!node.dataset.presenceLabel && !onlineUsers.has(id));
  const online = friend && onlineUsers?.has(id);
  node.classList.toggle("presence-online", Boolean(online));
  const label = online ? "Đang hoạt động" : "Ngoại tuyến";
  node.setAttribute("aria-label", label);
  node.title = label;
  if (node.dataset.presenceLabel) node.textContent = label;
}

function unavailable(person) {
  return ["blocked", "missing", "deleted"].includes(person?.contact);
}

function socialNotice(person) {
  if (!person) return "";
  switch (person.contact) {
    case "blocked": return "Bạn đã chặn người dùng này.";
    case "missing": return "Người dùng không tồn tại.";
    case "deleted": return "Tài khoản này đã xóa. Bạn không thể nhắn tin.";
  }
  if (person.inbox === "incoming") return "Tin nhắn từ người lạ. Chấp nhận để trả lời.";
  if (person.inbox === "outgoing") return `Đang chờ chấp nhận · Đã gửi ${person.sent}/5 tin nhắn.`;
  if (person.inbox === "none" && person.contact !== "friends") return "Bạn có thể gửi tối đa 5 tin trước khi được chấp nhận.";
  return "";
}

function socialCanSend(thread) {
  const p = peerByID(thread?.peer?.id);
  return Boolean(p && !unavailable(p) && p.inbox !== "incoming" && !(p.inbox === "outgoing" && p.sent >= 5));
}

async function refreshContacts(afterMutation = false) {
  if (afterMutation && state.usersRequest) await state.usersRequest.promise;
  await loadUsers();
  renderThreadHeading();
  renderContacts();
}

function contactButton(label, action, person) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.dataset.action = action;
  btn.textContent = label;
  btn.addEventListener("click", async () => {
    const { sessionVersion, token } = state;
    btn.disabled = true;
    try {
      if (action === "block" && !await confirmAction({
        title: "Chặn " + person.username + "?",
        detail: "Bạn có thể bỏ chặn người này trong Danh bạ.",
        label: "Chặn", danger: true
      })) return;
      if (action === "remove-friend" && !await confirmAction({
        title: "Xóa bạn bè?", detail: "Bạn vẫn có thể xem và tiếp tục cuộc trò chuyện đã được chấp nhận.",
        label: "Xóa bạn", danger: true
      })) return;
      if (!currentSessionMatches(sessionVersion, token)) return;
      await apiRequest(`/contacts/${person.id}/${action}`, {method:"POST"});
      if (currentSessionMatches(sessionVersion, token)) await refreshContacts(true);
    } catch (error) { showError(error.message); }
    finally { btn.disabled = false; }
  });
  return btn;
}

function contactActions(box, p, includeBlock) {
  if (!p || p.contact === "missing" || p.contact === "deleted") return;
  if (p.contact === "blocked") {
    box.append(contactButton("Bỏ chặn", "unblock", p));
    return;
  }
  if (p.inbox === "incoming") box.append(contactButton("Chấp nhận tin nhắn", "accept-message", p));
  if (p.contact === "incoming") box.append(contactButton("Chấp nhận kết bạn", "accept-friend", p));
  if (p.contact === "outgoing") box.append(contactButton("Thu hồi lời mời", "cancel-friend", p));
  if (p.contact === "none") box.append(contactButton("Kết bạn", "friend", p));
  if (p.contact === "friends") box.append(contactButton("Xóa bạn", "remove-friend", p));
  if (includeBlock) box.append(contactButton("Chặn", "block", p));
}

let contactView = "friends";
const contactTabs = document.querySelector("#contact-tabs");
const invitationNotice = document.querySelector("#invitation-notice");

function renderInvitationNotice(users) {
  const pending = users.filter(p => p.contact === "incoming");
  const sender = pending[0]?.username;
  const message = pending.length > 1 ? sender + " và " + (pending.length-1) + " người khác đã gửi lời mời kết bạn." :
    sender ? sender + " đã gửi lời mời kết bạn." : "";
  if (invitationNotice.textContent !== message) invitationNotice.textContent = message;
  invitationNotice.hidden = !message;
}

function openContacts(view) {
  contactView = view;
  contactSearch.value = "";
  if (!contactsDialog.open) contactsDialog.showModal();
  renderContacts();
  refreshContacts().catch(showError);
}

invitationNotice.addEventListener("click", () => openContacts("incoming"));
contactTabs.addEventListener("click", event => {
  const button = event.target.closest("button[data-view]");
  if (button) { contactView = button.dataset.view; renderContacts(); }
});

function renderContacts() {
  if (!contactsDialog.open) return;
  contactsList.replaceChildren();
  const query = contactSearch.value.trim().toLocaleLowerCase("vi");
  const users = state.users.filter(p => p.id !== state.currentUserID && p.contact === contactView && p.username.includes(query));
  for (const button of contactTabs.querySelectorAll("button")) {
    if (button.dataset.view === "incoming") {
      const count = state.users.filter(person => person.contact === "incoming").length;
      button.textContent = count ? "Lời mời đến · " + count : "Lời mời đến";
    }
    const selected = button.dataset.view === contactView;
    button.setAttribute("aria-pressed", String(selected));
    if (selected) document.querySelector("#contact-view-title").textContent = button.textContent;
  }
  contactsList.classList.toggle("directory-empty", users.length === 0);
  for (const p of users) {
    const row = document.createElement("div");
    row.className = "contact-row";
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    paintInitial(avatar, p.username, p.avatar);
    const label = document.createElement("span");
    label.className = "contact-name";
    label.textContent = p.username;
    const description = {friends:"Bạn bè", incoming:"Lời mời kết bạn", outgoing:"Đã gửi lời mời", blocked:"Đã chặn"}[p.contact];
    if (description) {
      const detail = document.createElement("small");
      detail.textContent = description;
      label.append(detail);
    }
    if (p.contact === "friends") {
      const presence = document.createElement("small");
      presence.className = "presence";
      presence.dataset.presenceLabel = "true";
      showPresence(presence,p.id);
      label.append(presence);
    }
    const actions = document.createElement("div");
    actions.className = "contact-actions";
    if (p.contact === "friends") {
      const chat = document.createElement("button");
      chat.type = "button";
      chat.dataset.action = "message";
      chat.textContent = "Nhắn tin";
      chat.addEventListener("click", () => {
        contactsDialog.close();
        void openDirect(p.id);
      });
      actions.append(chat);
    }
    contactActions(actions,p,true);
    row.append(avatar,label,actions);
    contactsList.append(row);
  }
  if (!users.length) contactsList.textContent = query ? "Không tìm thấy tên phù hợp." : {friends:"Chưa có bạn bè. Chọn Tìm bạn để gửi lời mời.", incoming:"Chưa có lời mời mới.", outgoing:"Bạn chưa gửi lời mời nào.", none:"Không còn tài khoản để kết bạn.", blocked:"Bạn chưa chặn ai."}[contactView];
}

function renderSocialHeader(thread) {
  const p = peerByID(thread.peer?.id);
  showPresence(document.querySelector("#chat-presence"),p?.id);
  const panel = document.querySelector("#contact-status");
  panel.replaceChildren();
  const notice = socialNotice(p);
  panel.hidden = !notice;
  const incoming = p?.inbox === "incoming" && !unavailable(p);
  panel.dataset.locked = String(Boolean(p && !socialCanSend(thread)));
  if (notice) {
    panel.append(document.createTextNode(notice));
    if (incoming) {
      const actions = document.createElement("div");
      actions.append(contactButton("Chặn","block",p), contactButton("Chấp nhận tin nhắn","accept-message",p));
      panel.append(document.createTextNode(" Chấp nhận tin nhắn không đồng nghĩa với kết bạn."), actions);
    } else if (p.contact === "blocked") contactActions(panel,p,false);
  }
  for (const id of ["call-button","video-call-button"]) document.getElementById(id).disabled = unavailable(p);
}

document.querySelector("#contacts-open").addEventListener("click", () => {
  openContacts(state.users.some(p => p.contact === "incoming") ? "incoming" : state.users.some(p => p.contact === "friends") ? "friends" : "none");
});
document.querySelector("#contacts-close").addEventListener("click", () => contactsDialog.close());
contactSearch.addEventListener("input",renderContacts);

const deleteDialog = document.querySelector("#delete-account-dialog");
const deleteForm = document.querySelector("#delete-account-form");
const deletePassword = document.querySelector("#delete-account-password");
const deleteError = document.querySelector("#delete-account-error");
const deleteSubmit = document.querySelector("#delete-account-submit");
let deletingAccount = false;
document.querySelector("#delete-account").addEventListener("click", () => {
  deleteForm.reset(); deletePassword.type = "password"; deleteError.hidden = true;
  deleteDialog.showModal(); deletePassword.focus();
});
for (const id of ["#delete-account-close", "#delete-account-cancel"]) document.querySelector(id).addEventListener("click", () => { if (!deletingAccount) deleteDialog.close(); });
deleteDialog.addEventListener("cancel", event => { if (deletingAccount) event.preventDefault(); });
deleteDialog.addEventListener("close", () => { if (!deletingAccount) deleteForm.reset(); });
document.querySelector("#delete-account-show").addEventListener("click", event => {
  const visible = deletePassword.type === "password"; deletePassword.type = visible ? "text" : "password"; event.currentTarget.textContent = visible ? "Ẩn" : "Hiện";
});
deleteForm.addEventListener("submit", async event => {
  event.preventDefault(); if (deletingAccount) return;
  const { sessionVersion, token, currentUsername } = state;
  deleteError.hidden = true; deletingAccount = true; deleteSubmit.disabled = true;
  try {
    if ([...deletePassword.value].length < 8) throw new Error("Mật khẩu hiện tại không đúng.");
    const params = await apiRequest("/auth/params?username=" + encodeURIComponent(currentUsername), {}, false);
    if (params.username !== currentUsername) throw new Error("Hồ sơ tài khoản không khớp.");
    const credential = await MiniHermesE2EEClient.deriveCredentials(currentUsername, deletePassword.value, params.kdf);
    deletePassword.value = "";
    if (!currentSessionMatches(sessionVersion, token)) throw new Error("Phiên đăng nhập đã thay đổi.");
    await apiRequest("/account", {method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({current_credential:credential.auth_credential})});
    deleteDialog.close(); clearSession(); location.replace("/login?deleted=1");
  } catch (error) {
    deleteError.textContent = error?.details?.error === "invalid current credential" ? "Mật khẩu hiện tại không đúng." :
      error?.status === 429 ? "Bạn đã thử quá nhiều lần. Vui lòng thử lại sau 1 giờ." :
      error?.status ? "Chưa thể xóa tài khoản. Vui lòng thử lại." : error?.message || "Chưa thể xóa tài khoản. Vui lòng thử lại.";
    deleteError.hidden = false;
  } finally { deletingAccount = false; deleteSubmit.disabled = false; }
});

setInterval(() => {
  if (state.token && !document.hidden) refreshContacts().catch(showError);
}, 60000);
