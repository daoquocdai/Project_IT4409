// Online status and typing hints. Both arrive over the WebSocket, live only in
// memory and never touch the message history.
const peerPresence = document.querySelector("#peer-presence");
const typingSendIntervalMs = 3000;
const typingVisibleMs = 5000;

function validUUID(id) {
  return typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) &&
    id !== "00000000-0000-0000-0000-000000000000";
}

function presenceForUser(userID) {
  if (!state.presenceReady || !validUUID(userID)) return "unknown";
  return state.onlineUserIDs.has(userID.toLowerCase()) ? "online" : "offline";
}

function updatePresenceLabel(label, userID) {
  const presence = presenceForUser(userID);
  label.className = `presence presence-${presence}`;
  label.dataset.presenceUserId = userID;
  label.textContent = { online: "Trực tuyến", offline: "Ngoại tuyến", unknown: "Chưa xác định" }[presence];
  label.title = label.textContent;
}

function createPresenceLabel(userID) {
  const label = document.createElement("span");
  updatePresenceLabel(label, userID);
  return label;
}

function renderPeerPresence() {
  const peerID = state.currentCache?.summary?.kind === "direct" ? state.currentCache.summary.peer?.id : "";
  const visible = Boolean(peerID) && !unavailable(peerByID(peerID));
  if (visible) updatePresenceLabel(peerPresence, peerID);
  else {
    peerPresence.textContent = "";
    delete peerPresence.dataset.presenceUserId;
  }
  peerPresence.hidden = !visible;
}

function updatePresenceUI() {
  // Only touch labels: forms, selection, drafts, read position and E2EE stay intact.
  for (const root of [directThreadList, peerList, memberList, contactsList]) {
    for (const label of root.querySelectorAll("[data-presence-user-id]")) {
      updatePresenceLabel(label, label.dataset.presenceUserId);
    }
  }
  renderPeerPresence();
}

function invalidatePresence() {
  state.onlineUserIDs = new Set();
  state.presenceReady = false;
  state.presenceRevision = null;
  updatePresenceUI();
}

function handlePresenceEvent(event) {
  if (!Number.isSafeInteger(event.revision) || event.revision < 0) return;
  if (event.type === "presence.snapshot") {
    if (!Array.isArray(event.online_user_ids) || !event.online_user_ids.every(validUUID) ||
        (state.presenceReady && event.revision <= state.presenceRevision)) return;
    state.onlineUserIDs = new Set(event.online_user_ids.map((id) => id.toLowerCase()));
    state.presenceReady = true;
  } else {
    if (event.type !== "presence.changed" || !validUUID(event.user_id) || typeof event.online !== "boolean" ||
        !state.presenceReady || event.revision <= state.presenceRevision) return;
    if (event.revision !== state.presenceRevision + 1) {
      // A change was missed. Reconnecting is how the gateway sends a full snapshot.
      invalidatePresence();
      restartWebSocket();
      return;
    }
    if (event.online) state.onlineUserIDs.add(event.user_id.toLowerCase());
    else state.onlineUserIDs.delete(event.user_id.toLowerCase());
  }
  state.presenceRevision = event.revision;
  updatePresenceUI();
}

function sendTyping(cache) {
  const allowed = cache?.summary?.kind === "direct" ? canSendE2EE(cache) : canSendPlaintext(cache);
  if (!allowed || Date.now() - cache.typingSentAt < typingSendIntervalMs) return;
  cache.typingSentAt = Date.now();
  // Only a hint: a lost one is replaced by the next keystroke.
  void apiRequest(`/threads/${cache.threadID}/typing`, { method: "POST" }).catch(() => {});
}

function handleTypingEvent(event) {
  const cache = state.threads.get(event.thread_id);
  if (event.recipient_id !== state.currentUserID || !validUUID(event.sender_id) ||
      event.sender_id === state.currentUserID || !cache?.active) return;
  clearTimeout(cache.typing.get(event.sender_id));
  cache.typing.set(event.sender_id, setTimeout(() => stopTyping(cache, event.sender_id), typingVisibleMs));
  if (state.currentCache === cache) renderThreadHeading();
}

function stopTyping(cache, userID) {
  if (!cache.typing.has(userID)) return;
  clearTimeout(cache.typing.get(userID));
  cache.typing.delete(userID);
  if (state.currentCache === cache) renderThreadHeading();
}

function typingText(cache) {
  const names = [...cache.typing.keys()].map(displayName);
  if (!names.length || !cache.active) return "";
  if (cache.summary.kind === "direct") return "Đang nhập…";
  return names.length > 2 ? "Nhiều người đang nhập…" : `${names.join(" và ")} đang nhập…`;
}
