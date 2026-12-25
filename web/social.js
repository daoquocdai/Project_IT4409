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

const avatarImages = new Map();

function clearAvatarCache(visible = new Set()) {
  for (const [version, promise] of avatarImages) {
    if (visible.has(version)) continue;
    avatarImages.delete(version);
    promise.then(url => { if (url) URL.revokeObjectURL(url); });
  }
}

function displayAvatar(node, person) {
  const version = person?.avatar;
  node.dataset.avatarVersion = version || "";
  node.classList.toggle("has-photo", Boolean(version));
  if (!version) { node.style.backgroundImage = ""; return; }
  if (!avatarImages.has(version)) {
    const url = (person.groupAvatar ? "/group-avatars/" : "/avatars/") + encodeURIComponent(version);
    const request = fetch(url, {
      headers:{Authorization:"Bearer "+state.token}, signal:state.sessionAbort.signal
    }).then(async response => response.ok ? URL.createObjectURL(await response.blob()) : null)
      .catch(() => null);
    avatarImages.set(version,request);
  }
  avatarImages.get(version).then(url => {
    if (node.dataset.avatarVersion !== version) return;
    node.style.backgroundImage = url ? `url("${url}")` : "";
    if (url) node.textContent = "";
  });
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
    avatar.textContent = avatarInitial(p.username);
    displayAvatar(avatar,p);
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
  if (notice) {
    panel.append(document.createTextNode(notice));
    if (p.contact === "blocked" || (p.inbox === "incoming" && !unavailable(p))) contactActions(panel,p,false);
  }
  displayAvatar(conversationAvatar,threadAvatar(thread));
  for (const id of ["call-button","video-call-button"]) document.getElementById(id).disabled = unavailable(p);
}

document.querySelector("#contacts-open").addEventListener("click", () => {
  openContacts(state.users.some(p => p.contact === "incoming") ? "incoming" : state.users.some(p => p.contact === "friends") ? "friends" : "none");
});
document.querySelector("#contacts-close").addEventListener("click", () => contactsDialog.close());
contactSearch.addEventListener("input",renderContacts);

const photoInput = document.querySelector("#profile-photo");
document.querySelector("#choose-photo").addEventListener("click",() => photoInput.click());
photoInput.addEventListener("change",async () => {
  const photo = photoInput.files[0];
  if (!photo) return;
  try {
    if (photo.size > 2 * 1024 * 1024) throw new Error("Chọn ảnh JPEG hoặc PNG tối đa 2 MB.");
    await apiRequest("/account/avatar",{method:"PUT",body:photo});
    await refreshContacts(true);
  } catch(error) { showError(error.message); }
  finally { photoInput.value = ""; }
});
document.querySelector("#delete-account").addEventListener("click",async () => {
  const { sessionVersion, token } = state;
  const confirmed = await confirmAction({
    title: "Xóa tài khoản?",
    detail: "Bạn có thể đăng nhập lại trong 30 ngày để hủy yêu cầu. Sau thời hạn này, tài khoản sẽ bị xóa vĩnh viễn.",
    label: "Xóa tài khoản", danger: true
  });
  if (!confirmed || !currentSessionMatches(sessionVersion, token)) return;
  try {
    await apiRequest("/account",{method:"DELETE"});
    clearSession();
    location.replace("/login");
  } catch(error) { showError(error.message); }
});

setInterval(() => {
  if (state.token && !document.hidden) refreshContacts().catch(showError);
}, 60000);
