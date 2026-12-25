const conversationToolsDialog = document.querySelector("#conversation-tools-dialog");
const toolsList = document.querySelector("#conversation-tools-list");
const toolsStatus = document.querySelector("#conversation-tools-status");
const toolsSearch = document.querySelector("#conversation-tools-search");
const toolsMore = document.querySelector("#conversation-tools-more");
const notificationCount = document.querySelector("#notification-count");
let toolView = null;
let notifications = { muted: [], mute_until: {}, mentions: [] };
let notificationRequest = null;
let threadPreferences = new Map();
const typingStatus = document.querySelector("#typing-status");
const typingUsers = new Map();
let typingThread = "", typingTimer = null, nextTypingSignal = 0;

function renderTypingStatus() {
  clearTimeout(typingTimer);
  const cache = state.currentCache;
  const thread = cache?.active ? cache.threadID : "";
  if (thread !== typingThread) {
    typingUsers.clear();
    typingThread = thread;
  }
  const now = Date.now();
  for (const [id, expires] of typingUsers) {
    if (expires <= now || unavailable(peerByID(id))) typingUsers.delete(id);
  }
  const names = [...typingUsers.keys()].map(id =>
    cache.members?.find(member => member.id === id)?.nickname || displayName(id));
  typingStatus.hidden = !names.length;
  const label = names.length > 2 ? `${names.length} người đang nhập…` :
    names.length ? `${names.join(", ")} đang nhập…` : "";
  if (typingStatus.textContent !== label) typingStatus.textContent = label;
  if (names.length) {
    typingTimer = setTimeout(renderTypingStatus,Math.max(0,Math.min(...typingUsers.values()) - now));
  }
}

function receiveTypingStatus(event) {
  if (event.recipient_id !== state.currentUserID || event.sender_id === state.currentUserID ||
      event.thread_id !== typingThread || !typingThread || typeof event.sender_id !== "string") return;
  const cache = state.currentCache;
  if (!cache?.active || cache.threadID !== event.thread_id) return;
  if (cache.summary.kind === "direct" && cache.summary.peer?.id !== event.sender_id) return;
  const expires = Number(event.expires_at), now = Date.now();
  if (!Number.isSafeInteger(expires) || expires <= now) return;
  const until = Math.min(expires,now + 6000);
  if (until <= (typingUsers.get(event.sender_id) || 0)) return;
  typingUsers.set(event.sender_id,until);
  renderTypingStatus();
}

function clearTypingStatus(event = null) {
  if (!event) {
    typingUsers.clear();
    nextTypingSignal = 0;
  } else if (event.thread_id !== typingThread || !typingUsers.delete(event.sender_id)) return;
  renderTypingStatus();
}

function notifyTyping(cache) {
  if (document.visibilityState === "hidden" || !contentInput.value.trim() || Date.now() < nextTypingSignal) return;
  if (cache.summary?.kind === "direct") {
    const peer = peerByID(cache.summary.peer?.id);
    if (!canSendE2EE(cache) || (peer?.contact !== "friends" && peer?.inbox !== "accepted")) return;
  } else if (!canSendPlaintext(cache)) return;
  nextTypingSignal = Date.now() + 2400;
  void apiRequest(`/threads/${cache.threadID}/typing`, { method:"POST" }).catch(() => {});
}

function threadPreference(id) { return threadPreferences.get(id); }

async function saveThreadPreference(cache, field, enabled) {
  if (cache.preferenceRequest) return;
  const snapshot = cacheSnapshot(cache);
  cache.preferenceRequest = true;
  try {
    const preference = await apiRequest(`/threads/${cache.threadID}/preferences`, {
      method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({[field]:enabled})
    });
    await notificationRequest;
    if (!cacheSnapshotMatches(snapshot)) return;
    threadPreferences.set(cache.threadID,preference);
    if (toolView?.cache === cache) conversationToolsDialog.close();
    renderPeerList();
    if (state.currentCache === cache) renderThreadColor(cache);
    if (field === "color") { showNotice("Đã đổi màu đoạn chat."); return; }
    showNotice(field === "pinned" ? (enabled ? "Đã ghim đoạn chat." : "Đã bỏ ghim đoạn chat.") :
      (enabled ? "Đã lưu trữ đoạn chat." : "Đã đưa đoạn chat về danh sách chính."));
  } catch(error) {
    if(cacheSnapshotMatches(snapshot)) showToolsStatus(error.message);
  } finally {cache.preferenceRequest=false;}
}
let muteExpiryTimer = null;

function historyWasCleared(cache) {
  return cache.clearedThrough >= 0 && Number(cache.summary?.last_seq || 0) <= cache.clearedThrough;
}

function applyThreadClearance(cache, raw) {
  if (!Number.isSafeInteger(raw) || raw < 0 || raw <= cache.clearedThrough) return false;
  cache.clearedThrough = raw;
  cache.membershipEpoch += 1;
  cache.syncedSeq = Math.max(cache.syncedSeq, raw);
  for (const [seq,message] of cache.messages) {
    if (seq > raw) continue;
    cache.messages.delete(seq);
    cache.messageIDs.delete(message.id);
    cache.decryptedViews.delete(message.id);
    cache.recalls.delete(message.id);
    cache.animatedMessageIDs.delete(message.id);
  }
  for (const seq of cache.eventMessages.keys()) {
    if (seq <= raw) cache.eventMessages.delete(seq);
  }
  cache.decryptJobs.clear();
  cache.pins = cache.pins.filter(pin => pin.seq > raw);
  if (cache.nextCursor !== null && cache.nextCursor <= raw+1) cache.nextCursor = null;
  cache.pendingSend = null;
  cache.delivery = null;
  cache.replyTo = "";
  cache.preparedAttachment = null;
  cache.draftContent = "";
  cache.initialHistoryRequest = null;
  cache.catchupRequest = null;
  cache.olderRequest = null;
  cache.readRequest = null;
  cache.pendingReadSeq = 0;
  if (cache.summary?.last_message?.seq <= raw) cache.summary.last_message = null;
  if (cache.summary && historyWasCleared(cache)) cache.summary.unread_count = 0;
  if (state.currentCache === cache) {
    revokeAttachmentURLs();
    contentInput.value = "";
    if (cache.messagesLoaded) renderMessages("preserve");
  }
  return true;
}

function isThreadMuted(id) {
  if (!notifications.muted.includes(id)) return false;
  const until = notifications.mute_until?.[id];
  return !until || Date.parse(until) > Date.now();
}

function muteDescription(id) {
  if (!isThreadMuted(id)) return "";
  const until = notifications.mute_until?.[id];
  return until ? "Đã tắt đến " + new Date(until).toLocaleString("vi-VN",{dateStyle:"short",timeStyle:"short"}) :
    "Đã tắt đến khi bật lại";
}

function scheduleMuteExpiry() {
  clearTimeout(muteExpiryTimer);
  const now = Date.now();
  const next = Math.min(...Object.values(notifications.mute_until || {}).map(Date.parse).filter(at => at > now));
  if (!Number.isFinite(next)) return;
  muteExpiryTimer = setTimeout(() => {
    renderPeerList();
    if (state.currentCache) renderConversationTools(state.currentCache);
    void refreshNotifications();
    scheduleMuteExpiry();
  }, next-now+50);
}

function displayMentions(text) {
  return text.replace(/@\{([^{}\n]+)\}/g, "@$1");
}

function encodeGroupMentions(content, cache) {
  const names = cache.members?.map(member => member.username)
    .filter(name => name && !/[{}\n]/.test(name))
    .sort((a,b) => b.length - a.length);
  if (!names?.length) return content;
  const choices = names.map(name => searchPattern(name).source).join("|");
  const pattern = new RegExp(`(^|\\s)@(${choices})(?=$|[\\s,.;:!?])`, "giu");
  return content.replace(pattern, (_, space, name) => space + "@{" + name + "}");
}

function resetConversationTools() {
  if (conversationToolsDialog.open) conversationToolsDialog.close();
  if (groupIdentityDialog.open) groupIdentityDialog.close();
  toolView = null;
  notifications = { muted: [], mute_until: {}, mentions: [] };
  notificationRequest = null;
  threadPreferences.clear();
  clearTimeout(muteExpiryTimer);
  notificationCount.hidden = true;
  document.querySelector("#pinned-banner").hidden = true;
  toolsList.replaceChildren();
}

function showHistoryLoading(cache) {
  if (state.currentCache !== cache) return;
  const label = document.createElement("p");
  label.className = "history-state";
  label.setAttribute("role","status");
  label.textContent = "Đang tải tin nhắn…";
  historyElement.replaceChildren(label);
}

function showHistoryRetry(cache) {
  const item = document.createElement("div");
  item.className = "history-state";
  const detail = document.createElement("p");
  detail.textContent = "Chưa tải được lịch sử tin nhắn.";
  const retry = document.createElement("button");
  retry.type = "button"; retry.textContent = "Thử lại";
  retry.addEventListener("click", async () => {
    if (state.currentCache !== cache) return;
    showHistoryLoading(cache);
    await loadInitialHistory(cache);
    if (state.currentCache === cache && !cache.messagesLoaded) showHistoryRetry(cache);
  });
  item.append(detail, retry);
  historyElement.replaceChildren(item);
}

function replyOriginal(cache,id) {
  return cache.messages.get(cache.messageIDs.get(id));
}

function quoteSummary(cache, message) {
  if (!message) return "Tin nhắn gốc";
  if (message.recalled_at || cache.recalls.has(message.id)) return "Tin nhắn đã thu hồi";
  const encrypted = message.content_format === "e2ee_v2" || cache.summary.kind === "direct";
  const text = encrypted ? searchableMessageText(cache,message) : displayMentions(message.content || "");
  return text || (encrypted && !state.e2ee?.canRead() ? "Tin nhắn mã hóa" : "Tệp hoặc tin nhắn thoại");
}

async function jumpToMessage(cache, id, seq = 0) {
  if (state.currentCache !== cache) return;
  const snapshot = conversationSnapshot();
  membersPanel.hidden = true;
  let message = id ? replyOriginal(cache,id) : cache.messages.get(seq);
  if (!cache.messagesLoaded) await loadInitialHistory(cache);
  message ||= id ? replyOriginal(cache,id) : cache.messages.get(seq);
  if (!message && cache.nextCursor !== null) showNotice("Đang tải tin nhắn cũ…");
  while (!message && cache.nextCursor !== null && currentConversationMatches(snapshot) && membershipSnapshotMatches(snapshot)) {
    if (!await loadOlderMessages()) break;
    message = id ? replyOriginal(cache,id) : cache.messages.get(seq);
  }
  if (!currentConversationMatches(snapshot) || !membershipSnapshotMatches(snapshot)) return;
  if (!message) { showNotice("Không tìm thấy tin nhắn trong lịch sử bạn có quyền xem."); return; }
  showNotice("");
  cache.searchHighlightSeq = message.seq;
  renderMessages("preserve");
  const row = [...historyElement.children].find(node => Number(node.dataset.seq) === message.seq);
  row?.focus({preventScroll:true});
  row?.scrollIntoView({block:"center"});
}

function replyQuote(cache, id) {
  const message = replyOriginal(cache,id);
  const quote = document.createElement("button");
  quote.type = "button";
  quote.className = "message-quote";
  const author = document.createElement("strong");
  author.textContent = message ? displayName(message.sender_id) : "Tin được trả lời";
  const preview = document.createElement("span");
  preview.textContent = quoteSummary(cache,message);
  quote.append(author,preview);
  quote.addEventListener("click",()=>void jumpToMessage(cache,id));
  return quote;
}

function renderReplyDraft(cache) {
  const draft = document.querySelector("#reply-draft");
  draft.hidden = !cache?.replyTo;
  if (draft.hidden) return;
  const original = replyOriginal(cache,cache.replyTo);
  document.querySelector("#reply-draft-label").textContent = original ? "Đang trả lời " + displayName(original.sender_id) : "Đang trả lời tin nhắn";
  document.querySelector("#reply-draft-text").textContent = quoteSummary(cache,original);
}
document.querySelector("#cancel-reply").addEventListener("click",()=>{
  if (!state.currentCache) return;
  state.currentCache.replyTo = "";
  renderReplyDraft(state.currentCache);
  contentInput.focus();
});

function canPin(cache) {
  return canUseThread(cache) && (cache.summary.kind === "direct"
    ? !unavailable(peerByID(cache.summary.peer?.id)) : cache.summary.role === "admin");
}

function messageActions(cache,message,sent) {
  const menu = document.createElement("details");
  menu.className = "message-menu";
  const summary = document.createElement("summary");
  summary.textContent = "⋯";
  summary.setAttribute("aria-label","Tùy chọn tin nhắn");
  const panel = document.createElement("div");
  const action = (label,run) => {
    const button = document.createElement("button");
    button.type = "button"; button.textContent = label;
    button.addEventListener("click",() => { menu.open = false; void run(button); });
    panel.append(button);
    return button;
  };
  action("Trả lời",() => {
    cache.replyTo = message.id;
    renderReplyDraft(cache);
    contentInput.focus();
  }).disabled = cache.e2eeSending || Boolean(cache.pendingSend) ||
    (cache.summary.kind === "direct" ? !canSendE2EE(cache) : !canSendPlaintext(cache));
  if (cache.active) {
    const button = action(savedMessageLabel(cache,message.id),() => {
      const remove = cache.savedMessages?.some(item => item.id === message.id) || false;
      return toggleSavedMessage(cache,message.id,remove);
    });
    menu.addEventListener("toggle",() => { button.textContent = savedMessageLabel(cache,message.id); });
  }
  if (canPin(cache)) {
    const pinned = cache.pins.some(item => item.id === message.id);
    const pinButton = action(pinned ? "Bỏ ghim" : "Ghim tin nhắn",() => {
      return setMessagePin(cache,message.id,!cache.pins.some(item => item.id === message.id));
    });
    menu.addEventListener("toggle",() => {
      pinButton.textContent = cache.pins.some(item => item.id === message.id) ? "Bỏ ghim" : "Ghim tin nhắn";
    });
  }
  if (sent) action("Thu hồi",button => recallMessage(message,button)).className = "message-action-danger";
  menu.append(summary,panel);
  menu.addEventListener("toggle", () => {
    if (!menu.open) return;
    const anchor = summary.getBoundingClientRect();
    const viewport = historyElement.getBoundingClientRect();
    const below = viewport.bottom - anchor.bottom;
    const above = anchor.top - viewport.top;
    menu.dataset.placement = below < panel.offsetHeight && above > below ? "above" : "below";
  });
  return menu;
}

function renderPinnedBanner(cache) {
  const pin = cache.pins.find(item => !cache.recalls.has(item.id));
  const banner = document.querySelector("#pinned-banner");
  banner.hidden = !pin || !cache.active;
  if (banner.hidden) return;
  const jump = document.querySelector("#jump-pinned");
  jump.textContent = "Tin ghim · " + quoteSummary(cache,replyOriginal(cache,pin.id));
  jump.onclick = () => void jumpToMessage(cache,pin.id,pin.seq);
}

async function refreshPins(cache, showFailure = false) {
  if (!canUseThread(cache) || cache.pinRequest) return cache.pinRequest;
  const snapshot = cacheSnapshot(cache);
  cache.pinRequest = apiRequest(`/threads/${cache.threadID}/pins`).then(pins => {
    if (!membershipSnapshotMatches(snapshot) || !Array.isArray(pins)) return;
    cache.pins = pins;
    if (state.currentCache === cache) {
      renderPinnedBanner(cache);
      if (toolView?.kind === "pins" && toolView.cache === cache) renderPinList(cache);
    }
  }).catch(error => {
    if (showFailure && toolView?.kind === "pins" && toolView.cache === cache) showToolsStatus(error.message);
  }).finally(() => { cache.pinRequest = null; });
  return cache.pinRequest;
}

async function setMessagePin(cache,id,pin) {
  if (!canPin(cache) || cache.pinMutation) return;
  const snapshot = cacheSnapshot(cache);
  cache.pinMutation = true;
  try {
    await apiRequest(`/threads/${cache.threadID}/pins/${id}`,{method:pin ? "PUT" : "DELETE"});
    if (!membershipSnapshotMatches(snapshot)) return;
    await cache.pinRequest;
    await refreshPins(cache, true);
    if (state.currentCache === cache) {
      renderMessages("preserve");
      showNotice(pin ? "Đã ghim tin nhắn." : "Đã bỏ ghim tin nhắn.");
    }
  } catch(error) {
    if (state.currentCache === cache) {
      if (conversationToolsDialog.open) showToolsStatus(error.message);
      else showError(error.message);
    }
  } finally {cache.pinMutation = false;}
}

function showToolsStatus(text) {
  toolsStatus.textContent = text;
  toolsStatus.hidden = !text;
}

function openTools(kind, title, cache = null) {
  toolView = {kind, cache, cursor:0, busy:false};
  toolsList.replaceChildren();
  toolsSearch.hidden = kind !== "mention";
  sharedTabs.hidden = kind !== "shared";
  toolsSearch.value = "";
  document.querySelector("#conversation-tools-footer").hidden = true;
  showToolsStatus("");
  if (!conversationToolsDialog.open) conversationToolsDialog.showModal();
  document.querySelector("#conversation-tools-title").textContent = title;
  return toolView;
}
document.querySelector("#close-conversation-tools").addEventListener("click",()=>conversationToolsDialog.close());
conversationToolsDialog.addEventListener("close", () => {
  if (!conversationToolsDialog.open) {toolView = null;toolsList.replaceChildren();}
});

function toolRow(title, detail, run) {
  const li = document.createElement("li");
  const row = run ? document.createElement("button") : document.createElement("div");
  row.className = "conversation-tool-row";
  const heading = document.createElement("strong");heading.textContent = title;
  row.append(heading);
  if (detail) {
    const text = document.createElement("small");text.textContent = detail;
    row.append(text);
  }
  if (run) {
    row.type = "button";
    row.addEventListener("click",run);
  }
  li.append(row);
  return li;
}

function renderPinList(cache) {
  const pins = cache.pins.filter(pin=>!cache.recalls.has(pin.id));
  toolsList.replaceChildren();
  showToolsStatus(pins.length ? "" : "Chưa có tin nhắn được ghim.");
  for (const pin of pins) {
    const row = toolRow(displayName(pin.sender_id), quoteSummary(cache,replyOriginal(cache,pin.id)), () => {
      conversationToolsDialog.close();
      void jumpToMessage(cache,pin.id,pin.seq);
    });
    if (canPin(cache)) {
      const button = document.createElement("button");button.type = "button";button.textContent = "Bỏ ghim";
      button.className = "tool-row-action";
      button.addEventListener("click",()=>void setMessagePin(cache,pin.id,false));
      row.append(button);
    }
    toolsList.append(row);
  }
}

function openPinList() {
  const cache = state.currentCache;
  if (!canUseThread(cache)) return;
  openTools("pins","Tin nhắn đã ghim",cache);
  renderPinList(cache);
  void refreshPins(cache,true);
}
document.querySelector("#show-pins").addEventListener("click",openPinList);
document.querySelector("#show-pins-banner").addEventListener("click",openPinList);

async function loadSavedMessages(cache) {
  cache.savedRequest ??= apiRequest(`/threads/${cache.threadID}/saved`).finally(() => {
    cache.savedRequest = null;
  });
  const snapshot = cacheSnapshot(cache);
  const items = await cache.savedRequest;
  if (!membershipSnapshotMatches(snapshot)) return false;
  cache.savedMessages = Array.isArray(items) ? items : [];
  return true;
}

function savedMessageLabel(cache, id) {
  return cache.savedMessages?.some(item => item.id === id) ? "Bỏ lưu tin nhắn" : "Lưu tin nhắn";
}

async function toggleSavedMessage(cache, id, remove = null) {
  if (!cache.active || cache.savedMutation) return;
  const snapshot = cacheSnapshot(cache);
  cache.savedMutation = true;
  try {
    if (!cache.savedMessages && !await loadSavedMessages(cache)) return;
    const deleting = remove ?? cache.savedMessages.some(item => item.id === id);
    await apiRequest(`/threads/${cache.threadID}/saved/${id}`, {method: deleting ? "DELETE" : "PUT"});
    if (!membershipSnapshotMatches(snapshot) || !await loadSavedMessages(cache)) return;
    if (toolView?.kind === "saved" && toolView.cache === cache) renderSavedMessages(cache);
    if (state.currentCache === cache) showNotice(deleting ? "Đã bỏ lưu tin nhắn." : "Đã lưu tin nhắn.");
  } catch (error) {
    if (membershipSnapshotMatches(snapshot)) showError(error.message);
  } finally {
    cache.savedMutation = false;
  }
}

function renderSavedMessages(cache) {
  const items = cache.savedMessages.filter(item => !cache.recalls.has(item.id) && item.seq > cache.clearedThrough);
  toolsList.replaceChildren();
  showToolsStatus(items.length ? "" : "Chưa có tin nhắn đã lưu.");
  for (const item of items) {
    const message = replyOriginal(cache,item.id);
    const view = cache.decryptedViews.get(item.id);
    const media = parseAttachmentMessage(view?.status === "ready" ? view.plaintext : message?.content);
    const preview = media?.type === "voice" ? "Tin nhắn thoại" : media?.attachments.map(file => file.name).join(", ");
    const row = toolRow(displayName(item.sender_id), preview || quoteSummary(cache,message), () => {
      conversationToolsDialog.close();
      void jumpToMessage(cache,item.id,item.seq);
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "tool-row-action";
    remove.textContent = "Bỏ lưu";
    remove.addEventListener("click",() => void toggleSavedMessage(cache,item.id,true));
    row.append(remove);
    toolsList.append(row);
  }
}

async function openSavedMessages(cache) {
  if (state.currentCache !== cache || !cache?.active) return;
  const view = openTools("saved","Tin nhắn đã lưu",cache);
  showToolsStatus("Đang tải…");
  try {
    if (await loadSavedMessages(cache) && toolView === view) renderSavedMessages(cache);
  } catch (error) {
    if (toolView === view) showToolsStatus(error.message);
  }
}

function renderThreadColor(cache) {
  activeConversation.dataset.chatColor = threadPreference(cache?.threadID)?.color || "blue";
}

function openThreadColors(cache) {
  if (!cache?.active) return;
  openTools("colors","Màu đoạn chat",cache);
  const selected = threadPreference(cache.threadID)?.color || "blue";
  const colors = {blue:"Xanh dương", violet:"Tím", teal:"Xanh ngọc", rose:"Hồng", slate:"Xám xanh"};
  for (const [color, label] of Object.entries(colors)) {
    const row = toolRow(label,color === selected ? "Đang dùng" : "",() => void saveThreadPreference(cache,"color",color));
    row.dataset.chatColor = color;
    row.classList.add("chat-color-option");
    toolsList.append(row);
  }
}

document.querySelector("#show-saved-messages").addEventListener("click",() => void openSavedMessages(state.currentCache));
document.querySelector("#select-chat-color").addEventListener("click",() => openThreadColors(state.currentCache));

function notificationItems() {
  const muted = new Set(notifications.muted.filter(isThreadMuted));
  const items = state.users.filter(person => person.contact === "incoming").map(person => ({
    title: person.username, detail: "Lời mời kết bạn", open: () => openContacts("incoming")
  }));
  for (const cache of state.threads.values()) {
    const peer = peerByID(cache.summary?.peer?.id);
    if (!cache.active || historyWasCleared(cache) || muted.has(cache.threadID) || peer?.inbox !== "incoming" || unavailable(peer)) continue;
    items.push({title:peer.username,detail:"Tin nhắn từ người lạ",open:()=>openThread(cache.threadID)});
  }
  for (const mention of notifications.mentions) {
    const cache = state.threads.get(mention.thread_id);
    if (muted.has(mention.thread_id) || !cache?.active || mention.seq <= Math.max(cache.lastReadSeq,cache.clearedThrough)) continue;
    items.push({title:mention.thread_name,detail:displayName(mention.sender_id,cache) + " đã nhắc bạn", open:async () => {
      await openThread(mention.thread_id);
      if (state.currentCache?.threadID === mention.thread_id) await jumpToMessage(state.currentCache,"",mention.seq);
    }});
  }
  return items;
}

function renderNotificationBadge() {
  const items = notificationItems();
  notificationCount.textContent = items.length > 99 ? "99+" : String(items.length);
  notificationCount.hidden = !items.length;
  if (toolView?.kind !== "notifications" || !conversationToolsDialog.open) return;
  toolsList.replaceChildren();
  showToolsStatus(items.length ? "" : "Bạn không có thông báo mới.");
  for (const item of items) toolsList.append(toolRow(item.title,item.detail,() => {
    conversationToolsDialog.close();
    void item.open();
  }));
}

async function refreshNotifications(showFailure = false) {
  if (!state.token || notificationRequest) return notificationRequest;
  const {sessionVersion,token} = state;
  const request = apiRequest("/chat/notifications").then(data => {
    if (!currentSessionMatches(sessionVersion,token)) return;
    if (!Array.isArray(data.muted) || !Array.isArray(data.mentions)) return;
    const muteChanged = JSON.stringify(notifications.muted) !== JSON.stringify(data.muted) ||
      JSON.stringify(notifications.mute_until) !== JSON.stringify(data.mute_until);
    const preferences = new Map((data.preferences || []).map(item=>[item.thread_id,item]));
    const organizationChanged = JSON.stringify([...threadPreferences.values()]) !== JSON.stringify([...preferences.values()]);
    threadPreferences = preferences;
    renderThreadColor(state.currentCache);
    notifications = data;
    let cleared = false;
    for (const [id,through] of Object.entries(data.cleared || {})) {
      const cache = cacheForThread(id);
      if (!applyThreadClearance(cache,through)) continue;
      if (state.currentCache === cache && historyWasCleared(cache)) resetConversation();
      cleared = true;
    }
    if (cleared || muteChanged || organizationChanged) renderPeerList();
    else renderNotificationBadge();
    scheduleMuteExpiry();
    if (state.currentCache) renderConversationTools(state.currentCache);
  }).catch(error=>{
    if (showFailure && toolView?.kind === "notifications") showToolsStatus(error.message);
  }).finally(()=>{ if(notificationRequest===request) notificationRequest=null; });
  notificationRequest = request;
  return request;
}

document.querySelector("#open-notifications").addEventListener("click",async () => {
  if (!state.token) return;
  openTools("notifications","Thông báo");
  renderNotificationBadge();
  await refreshNotifications(true);
});
const muteButton = document.querySelector("#toggle-thread-mute");
muteButton.addEventListener("click", () => openMuteOptions(state.currentCache));
document.querySelector("#clear-thread-history").addEventListener("click", () => void clearThreadHistory(state.currentCache));

function openThreadOptions(cache) {
  if (!cache?.summary || !state.token) return;
  openTools("thread-options",threadTitle(cache.summary),cache);
  if (cache.active) {
    toolsList.append(toolRow(isThreadMuted(cache.threadID) ? "Tùy chọn thông báo" : "Tắt thông báo",
      muteDescription(cache.threadID),() => openMuteOptions(cache)));
    toolsList.append(toolRow("Màu đoạn chat","Chỉ hiển thị với bạn",() => openThreadColors(cache)));
    if (cache === state.currentCache) {
      toolsList.append(toolRow("Tin nhắn đã lưu","",() => void openSavedMessages(cache)));
    }
  }
  const preference = threadPreference(cache.threadID);
  const pinned = Boolean(preference?.pinned_at), archived = Boolean(preference?.archived);
  toolsList.append(toolRow(pinned ? "Bỏ ghim đoạn chat" : "Ghim đoạn chat","",()=>void saveThreadPreference(cache,"pinned",!pinned)));
  toolsList.append(toolRow(archived ? "Đưa về danh sách chính" : "Lưu trữ đoạn chat","",()=>void saveThreadPreference(cache,"archived",!archived)));
  const clear = toolRow("Xóa đoạn chat","Chỉ xóa lịch sử khỏi tài khoản của bạn",() => void clearThreadHistory(cache));
  clear.className = "thread-option-danger";
  toolsList.append(clear);
}

function openMuteOptions(cache) {
  if (!cache?.active || cache.muteMutation) return;
  openTools("thread-mute","Tắt thông báo",cache);
  showToolsStatus(muteDescription(cache.threadID) || threadTitle(cache.summary));
  if (isThreadMuted(cache.threadID)) {
    toolsList.append(toolRow("Bật lại thông báo","",() => void setThreadMuted(cache,false)));
  }
  for (const [label,minutes] of [["30 phút",30],["1 giờ",60],["8 giờ",480],["Đến khi bật lại",null]]) {
    toolsList.append(toolRow(label,"",() => void setThreadMuted(cache,true,minutes)));
  }
}

async function setThreadMuted(cache, muted, minutes = null) {
  if (cache.muteMutation || !state.token) return;
  const snapshot = cacheSnapshot(cache);
  cache.muteMutation = true;
  try {
    await apiRequest(`/threads/${cache.threadID}/mute`,{
      method:"PUT", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({muted,...(minutes === null ? {} : {minutes})})
    });
    await notificationRequest;
    if (!cacheSnapshotMatches(snapshot)) return;
    notifications.muted = notifications.muted.filter(id => id !== cache.threadID);
    notifications.mute_until ||= {};
    delete notifications.mute_until[cache.threadID];
    if (muted) {
      notifications.muted.push(cache.threadID);
      if (minutes !== null) notifications.mute_until[cache.threadID] = new Date(Date.now() + minutes*60000).toISOString();
    }
    if (toolView?.kind === "thread-mute" && toolView.cache === cache) conversationToolsDialog.close();
    renderPeerList();
    scheduleMuteExpiry();
    void refreshNotifications();
    showNotice(muted ? (muteDescription(cache.threadID) + ".") : "Đã bật thông báo cuộc trò chuyện.");
  } catch(error) {
    if (cacheSnapshotMatches(snapshot)) showError(error.message);
  } finally {
    cache.muteMutation = false;
    if (state.currentCache) renderConversationTools(state.currentCache);
  }
}

async function clearThreadHistory(cache) {
  if (!cache?.summary || !state.token || cache.clearing) return;
  const snapshot = cacheSnapshot(cache);
  const confirmed = await confirmAction({
    title: "Xóa đoạn chat?",
    detail: "Lịch sử hiện tại của cuộc trò chuyện sẽ bị xóa khỏi tài khoản của bạn. Đoạn chat xuất hiện lại khi có tin mới. Người khác vẫn thấy lịch sử của họ.",
    label: "Xóa đoạn chat", danger: true
  });
  if (!confirmed || !cacheSnapshotMatches(snapshot) || cache.clearing) return;
  cache.clearing = true;
  try {
    const result = await apiRequest(`/threads/${cache.threadID}/history`,{method:"DELETE"});
    if (!cacheSnapshotMatches(snapshot)) return;
    state.membershipSerial += 1;
    applyThreadClearance(cache,result.cleared_through);
    threadPreferences.delete(cache.threadID);
    state.e2ee?.discardThreadPending?.(cache.threadID);
    if (toolView?.cache === cache && conversationToolsDialog.open) conversationToolsDialog.close();
    if (state.currentCache === cache && historyWasCleared(cache)) resetConversation();
    renderPeerList();
    void loadThreads();
    showNotice("Đã xóa đoạn chat khỏi tài khoản của bạn.");
  } catch(error) {
    if (cacheSnapshotMatches(snapshot)) showError(error.message);
  } finally { cache.clearing = false; }
}

const groupActivity = document.querySelector("#show-group-activity");
const mentionMember = document.querySelector("#mention-member");

function renderConversationTools(cache) {
  const enabled = canUseThread(cache);
  const group = cache.summary?.kind === "group";
  muteButton.textContent = muteDescription(cache.threadID) || "Tắt thông báo";
  muteButton.disabled = !enabled || Boolean(cache.muteMutation);
  renderPinnedBanner(cache);
  renderGroupIdentityControls(cache);
  document.querySelector("#show-pins").disabled = !enabled;
  groupActivity.hidden = !group;
  groupActivity.disabled = !enabled;
  mentionMember.hidden = !group;
  mentionMember.disabled = !canSendPlaintext(cache);
  if (toolView?.cache && !["thread-options","thread-mute"].includes(toolView.kind) && (!enabled || cache !== toolView.cache) && conversationToolsDialog.open) conversationToolsDialog.close();
}

async function loadGroupActivity(view) {
  if (view.busy) return;
  view.busy = true;
  showToolsStatus("Đang tải nhật ký…");
  toolsMore.textContent = "Xem thêm";
  toolsMore.disabled = true;
  try {
    const suffix = view.cursor ? "?before=" + view.cursor : "";
    const page = await apiRequest(`/threads/${view.cache.threadID}/activity${suffix}`);
    if (toolView !== view || !conversationToolsDialog.open) return;
    for (const item of page.items) {
      toolsList.append(toolRow(item.text,new Date(item.at).toLocaleString("vi-VN")));
    }
    view.cursor = page.next;
    document.querySelector("#conversation-tools-footer").hidden = !view.cursor;
    showToolsStatus(toolsList.children.length ? "" : "Chưa có hoạt động nhóm.");
  } catch(error) {
    if (toolView === view) {
      showToolsStatus(error.message);
      document.querySelector("#conversation-tools-footer").hidden = false;
      toolsMore.textContent = "Thử lại";
    }
  } finally { view.busy = false; toolsMore.disabled = false; }
}
groupActivity.addEventListener("click",()=>{
  const cache = state.currentCache;
  if (!canUseThread(cache) || cache.summary.kind !== "group") return;
  const view = openTools("activity","Nhật ký nhóm",cache);
  toolsMore.textContent = "Xem thêm";
  void loadGroupActivity(view);
});
toolsMore.addEventListener("click",()=>{
  if(toolView?.kind === "activity") void loadGroupActivity(toolView);
  if(toolView?.kind === "shared") void loadSharedContent(toolView);
});

function renderMentionList(view) {
  const query = toolsSearch.value.trim().toLocaleLowerCase("vi");
  const list = (view.cache.members || []).filter(member => member.id !== state.currentUserID &&
    !unavailable(peerByID(member.id)) && [member.username, member.nickname || ""].some(name => name.toLocaleLowerCase("vi").includes(query)));
  toolsList.replaceChildren();
  showToolsStatus(list.length ? "" : "Chưa có thành viên phù hợp.");
  for (const member of list) {
    toolsList.append(toolRow(member.nickname || member.username, member.nickname ? member.username : "",()=>{
      if (state.currentCache !== view.cache || !canSendPlaintext(view.cache)) return;
      const text = `@${member.username} `;
      const start = contentInput.selectionStart ?? contentInput.value.length;
      const end = contentInput.selectionEnd ?? start;
      const separator = start > 0 && !/\s/.test(contentInput.value[start-1]) ? " " : "";
      contentInput.setRangeText(separator + text,start,end,"end");
      contentInput.dispatchEvent(new Event("input",{bubbles:true}));
      conversationToolsDialog.close();
      contentInput.focus();
    }));
  }
}
mentionMember.addEventListener("click",async ()=>{
  const cache = state.currentCache;
  if (!canSendPlaintext(cache)) return;
  const view = openTools("mention","Nhắc thành viên",cache);
  toolsSearch.focus();
  if (!cache.members || cache.membersDirty) {
    showToolsStatus("Đang tải thành viên…");
    await loadMembers(cache);
  }
  if (toolView === view && conversationToolsDialog.open) renderMentionList(view);
});
toolsSearch.addEventListener("input",()=>{if(toolView?.kind === "mention") renderMentionList(toolView);});
setInterval(()=>{
  if (!state.token || document.hidden) return;
  void refreshNotifications();
  if (state.currentCache?.active) void refreshPins(state.currentCache);
},8000);

const groupIdentityDialog = document.querySelector("#group-identity-dialog");
const groupIdentityForm = document.querySelector("#group-identity-form");
const groupIdentityLabel = document.querySelector("#group-identity-label");
const groupIdentityFile = document.querySelector("#group-identity-file");
const groupIdentityPreview = document.querySelector("#group-identity-preview");
const groupIdentityError = document.querySelector("#group-identity-error");
const groupIdentitySave = document.querySelector("#save-group-identity");
const groupIdentityRemovePhoto = document.querySelector("#remove-group-avatar");
let groupIdentityEdit = null;
let groupIdentityPreviewURL = "";

function threadAvatar(thread) {
  return thread?.kind === "group" ? {avatar:thread.avatar, groupAvatar:true} : peerByID(thread?.peer?.id);
}

function refreshAvatarCache() {
  const visible = new Set(state.users.map(person => person.avatar).filter(Boolean));
  for (const cache of state.threads.values()) {
    if (cache.active && cache.summary?.avatar) visible.add(cache.summary.avatar);
  }
  clearAvatarCache(visible);
}

function renderGroupIdentityControls(cache) {
  const group = canUseThread(cache) && cache.summary.kind === "group";
  const admin = group && cache.summary.role === "admin";
  document.querySelector("#edit-group-name").hidden = !admin;
  document.querySelector("#edit-group-avatar").hidden = !admin;
  document.querySelector("#edit-own-nickname").hidden = !group;
}

function showIdentityError(message) {
  groupIdentityError.textContent = message;
  groupIdentityError.hidden = !message;
}

function releaseIdentityPreview() {
  if (groupIdentityPreviewURL) URL.revokeObjectURL(groupIdentityPreviewURL);
  groupIdentityPreviewURL = "";
  groupIdentityPreview.removeAttribute("src");
  groupIdentityPreview.hidden = true;
  document.querySelector("#group-identity-current-avatar").hidden = false;
}

function openGroupIdentity(cache, kind, member = null) {
  if (!canUseThread(cache) || cache.summary.kind !== "group") return;
  const ownNickname = kind === "nickname" && member?.id === state.currentUserID;
  if (!ownNickname && cache.summary.role !== "admin") return;
  groupIdentityEdit = { cache, kind, member, busy:false };
  const photo = kind === "avatar";
  groupIdentityFile.value = "";
  releaseIdentityPreview();
  showIdentityError("");
  document.querySelector("#group-identity-title").textContent =
    photo ? "Ảnh đại diện nhóm" : kind === "name" ? "Đổi tên nhóm" : ownNickname ? "Biệt danh của tôi" : "Biệt danh của " + member.username;
  document.querySelector("#group-identity-label-field").hidden = photo;
  document.querySelector("#group-identity-photo-field").hidden = !photo;
  document.querySelector("#group-identity-label-title").textContent = kind === "name" ? "Tên nhóm" : "Biệt danh";
  document.querySelector("#group-identity-hint").textContent = kind === "nickname"
    ? "Biệt danh chỉ hiển thị trong nhóm này. Để trống để xóa biệt danh." : "";
  groupIdentityLabel.value = photo ? "" : kind === "name" ? cache.summary.name : member.nickname || "";
  groupIdentityLabel.required = kind === "name";
  groupIdentityLabel.maxLength = kind === "name" ? 100 : 50;
  groupIdentitySave.disabled = photo;
  groupIdentitySave.textContent = photo ? "Lưu ảnh" : "Lưu thay đổi";
  groupIdentityRemovePhoto.hidden = !photo || !cache.summary.avatar;
  groupIdentityRemovePhoto.disabled = false;
  if (photo) {
    const avatar = document.querySelector("#group-identity-current-avatar");
    avatar.textContent = avatarInitial(cache.summary.name);
    displayAvatar(avatar,threadAvatar(cache.summary));
  }
  groupIdentityDialog.showModal();
  (photo ? groupIdentityFile : groupIdentityLabel).focus();
}

async function saveGroupIdentity(removePhoto = false) {
  const edit = groupIdentityEdit;
  if (!edit || edit.busy || state.currentCache !== edit.cache || !canUseThread(edit.cache)) return;
  const {cache,kind,member} = edit;
  const snapshot = conversationSnapshot();
  const base = `/threads/${cache.threadID}`;
  let path, options;
  if (kind === "avatar") {
    const photo = groupIdentityFile.files[0];
    if (!removePhoto && (!photo || photo.size > 2*1024*1024)) {
      showIdentityError("Chọn ảnh JPEG hoặc PNG tối đa 2 MB.");
      return;
    }
    path = base + "/group/avatar";
    options = removePhoto ? {method:"DELETE"} : {method:"PUT",body:photo};
  } else {
    const field = kind === "name" ? "name" : "nickname";
    path = kind === "name" ? base + "/group/name" : base + "/members/" + member.id + "/nickname";
    options = {method:"PUT",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({[field]:groupIdentityLabel.value.trim()})};
  }
  edit.busy = true;
  groupIdentitySave.disabled = true;
  groupIdentityRemovePhoto.disabled = true;
  showIdentityError("");
  try {
    await apiRequest(path,options);
  } catch(error) {
    if (groupIdentityEdit === edit) showIdentityError(error.message);
    return;
  } finally {
    edit.busy = false;
    if (groupIdentityEdit === edit) {
      groupIdentitySave.disabled = kind === "avatar" && !groupIdentityFile.files[0];
      groupIdentityRemovePhoto.disabled = false;
    }
  }
  if (groupIdentityEdit === edit) groupIdentityDialog.close();
  if (!currentSessionMatches(snapshot.sessionVersion,snapshot.token)) return;
  if (kind === "nickname") {
    cache.membersDirty = true;
    await cache.membersRequest;
    if (cacheSnapshotMatches(snapshot)) await loadMembers(cache);
  } else {
    await loadThreads();
  }
  if (currentConversationMatches(snapshot)) showNotice("Đã lưu thay đổi.");
}

document.querySelector("#edit-group-name").addEventListener("click",()=>openGroupIdentity(state.currentCache,"name"));
document.querySelector("#edit-group-avatar").addEventListener("click",()=>openGroupIdentity(state.currentCache,"avatar"));
document.querySelector("#edit-own-nickname").addEventListener("click",async ()=>{
  const cache = state.currentCache;
  if (!canUseThread(cache)) return;
  if (!cache.members || cache.membersDirty) await loadMembers(cache);
  if (state.currentCache !== cache || !canUseThread(cache)) return;
  const member = cache.members?.find(person => person.id === state.currentUserID);
  if (member) openGroupIdentity(cache,"nickname",member);
  else showError("Chưa tải được thông tin thành viên.");
});
document.querySelector("#member-nickname").addEventListener("click",()=>{
  if (!selectedMember || selectedMember.cache !== state.currentCache) return;
  const { cache,id } = selectedMember;
  const member = cache.members?.find(person=>person.id===id);
  if (!member) return;
  memberDialog.close();
  openGroupIdentity(cache,"nickname",member);
});
document.querySelector("#close-group-identity").addEventListener("click",()=>groupIdentityDialog.close());
groupIdentityDialog.addEventListener("close",()=>{
  if (!groupIdentityDialog.open) {
    groupIdentityEdit = null;
    groupIdentityFile.value = "";
    releaseIdentityPreview();
  }
});
groupIdentityFile.addEventListener("change",()=>{
  const photo = groupIdentityFile.files[0];
  releaseIdentityPreview();
  const valid = photo && photo.size <= 2*1024*1024 && (!photo.type || ["image/jpeg","image/png"].includes(photo.type));
  groupIdentitySave.disabled = !valid;
  showIdentityError(photo && !valid ? "Chọn ảnh JPEG hoặc PNG tối đa 2 MB." : "");
  if (valid) {
    groupIdentityPreviewURL = URL.createObjectURL(photo);
    groupIdentityPreview.src = groupIdentityPreviewURL;
    groupIdentityPreview.hidden = false;
    document.querySelector("#group-identity-current-avatar").hidden = true;
  }
});
groupIdentityRemovePhoto.addEventListener("click",()=>void saveGroupIdentity(true));
groupIdentityForm.addEventListener("submit",event=>{
  event.preventDefault();
  void saveGroupIdentity();
});

function messageSharedContent(cache,message) {
  if (message.kind !== "text" || message.recalled_at || cache.recalls.has(message.id)) return [];
  const direct = cache.summary.kind === "direct" || message.content_format === "e2ee_v2";
  const view = direct ? cache.decryptedViews.get(message.id) : null;
  if (direct && (cache.payloadConflict || !state.e2ee?.canRead() || view?.status !== "ready")) return [];
  const content = direct ? view.plaintext : message.content;
  const attachment = parseAttachmentMessage(content);
  const files = (attachment?.attachments || []).map(file => ({
    kind:previewImageTypes.has(file.mimeType) ? "image" : "file", title:file.name, file
  }));
  const links = (attachment ? attachment.text : content || "").match(/https?:\/\/[^\s<>"']+/gi) || [];
  for (const raw of new Set(links)) {
    try {
      const url = new URL(raw.replace(/[.,;!?]+$/,""));
      if (url.protocol === "https:" || url.protocol === "http:") files.push({kind:"link",title:url.href,url:url.href});
    } catch {}
  }
  return files;
}

const sharedTabs = document.querySelector("#shared-content-tabs");
const toolsFooter = document.querySelector("#conversation-tools-footer");
let sharedRefreshTimer = null;

function renderSharedContent(view) {
  for (const button of sharedTabs.querySelectorAll("button")) {
    button.setAttribute("aria-pressed",String(button.dataset.shared === view.tab));
  }
  const matches = [];
  for (const message of sortedMessages(view.cache).reverse()) {
    for (const item of messageSharedContent(view.cache,message)) {
      if (item.kind === view.tab) matches.push({message,item});
    }
  }
  const count = matches.length;
  const visible = matches.slice(0,view.limit);
  const signature = JSON.stringify(visible.map(({message,item})=>[message.id,item.file?.attachmentId || item.url]));
  if (view.signature !== signature) {
    view.signature = signature;
    toolsList.replaceChildren();
    for (const {message,item} of visible) {
      const row = document.createElement("li");
      row.className = "shared-content-row";
      const info = document.createElement("small");
      info.textContent = displayName(message.sender_id,view.cache) + " · " + new Date(message.created_at).toLocaleString("vi-VN");
      const go = document.createElement("button");
      go.type = "button"; go.className = "tool-row-action"; go.textContent = "Tin gốc";
      go.addEventListener("click",() => {
        conversationToolsDialog.close();
        void jumpToMessage(view.cache,message.id,message.seq);
      });
      if (item.file) row.append(attachmentCard(item.file));
      else {
        const link = document.createElement("a");
        link.href = item.url; link.textContent = item.title; link.target = "_blank"; link.rel = "noopener noreferrer";
        row.append(link);
      }
      row.append(info,go);
      toolsList.append(row);
    }
  }
  const older = !view.cache.messagesLoaded || view.cache.nextCursor !== null;
  toolsMore.disabled = Boolean(view.busy);
  toolsMore.textContent = count > view.limit ? "Xem thêm" : "Tải tin cũ";
  toolsFooter.hidden = count <= view.limit && !older;
  showToolsStatus(view.error || (view.busy ? "Đang tải lịch sử…" : count ? `${count} mục đã tìm thấy` :
    view.cache.decryptJobs.size ? "Đang giải mã nội dung…" : "Chưa có nội dung phù hợp trong lịch sử đã tải."));
  view.moreVisible = count > view.limit;
}

function refreshSharedContent(cache) {
  const view = toolView;
  if (view?.kind !== "shared" || view.cache !== cache || sharedRefreshTimer !== null) return;
  sharedRefreshTimer = setTimeout(() => {
    sharedRefreshTimer = null;
    if (toolView === view && conversationToolsDialog.open && canUseThread(cache)) renderSharedContent(view);
  },120);
}

async function loadSharedContent(view) {
  if (view.busy) return;
  if (view.moreVisible) {view.limit+=24;renderSharedContent(view);return;}
  view.busy=true;
  view.error="";
  renderSharedContent(view);
  try {
    if (!view.cache.messagesLoaded) {
      await loadInitialHistory(view.cache);
      if (!view.cache.messagesLoaded) view.error = "Chưa tải được lịch sử. Hãy thử lại.";
    }
    else if (!await loadOlderMessages()) view.error="Chưa tải được tin cũ. Hãy thử lại.";
  } finally {
    view.busy=false;
    if(toolView===view && conversationToolsDialog.open) renderSharedContent(view);
  }
}

document.querySelector("#open-shared-content").addEventListener("click",()=>{
  const cache=state.currentCache;
  if(!canUseThread(cache))return;
  const view=openTools("shared","Ảnh, tệp và liên kết",cache);
  view.tab="image";
  view.limit=24;
  renderSharedContent(view);
});
sharedTabs.addEventListener("click",event=>{
  const tab=event.target.closest("button[data-shared]");
  if(toolView?.kind!=="shared" || !tab)return;
  toolView.tab=tab.dataset.shared;
  toolView.limit=24;
  renderSharedContent(toolView);
});

const composerStatus = document.querySelector("#composer-status");
const composerProgress = document.querySelector("#composer-progress");
const composerRetry = document.querySelector("#composer-retry");

function renderComposerDelivery(cache) {
  const delivery = cache?.delivery;
  composerStatus.hidden = !delivery;
  if (!delivery) return;
  document.querySelector("#composer-status-text").textContent = delivery.text;
  composerProgress.hidden = !delivery.upload;
  if (delivery.percent === undefined) composerProgress.removeAttribute("value");
  else composerProgress.value = delivery.percent;
  composerRetry.hidden = !delivery.retry;
  composerStatus.classList.toggle("delivery-error",Boolean(delivery.retry));
}

function setComposerDelivery(cache, delivery) {
  cache.delivery = delivery;
  if (cache === state.currentCache) renderComposerDelivery(cache);
}
composerRetry.addEventListener("click",()=>{
  if (state.currentCache?.delivery?.voice) void sendVoiceDraft();
  else if (state.currentCache?.delivery?.messageID) void sendE2EEFromForm(state.currentCache.delivery.messageID);
  else messageForm.requestSubmit();
});

function uploadComposerAttachment(snapshot, blob, fileName) {
  const cache = snapshot.cache;
  const data = new FormData();
  data.append("file",blob,fileName);
  const signal = state.sessionAbort.signal;
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    const abort=()=>xhr.abort();
    xhr.open("POST",`/threads/${encodeURIComponent(cache.threadID)}/attachments`);
    xhr.setRequestHeader("Authorization","Bearer "+snapshot.token);
    xhr.responseType="json";
    xhr.timeout=120000;
    xhr.upload.addEventListener("progress",event=>{
      if (!membershipSnapshotMatches(snapshot)) return;
      const percent = event.lengthComputable ? Math.floor(event.loaded/event.total*100) : undefined;
      setComposerDelivery(cache,{upload:true,percent,text:percent === undefined ? "Đang tải tệp…" :
        percent === 100 ? "Máy chủ đang lưu tệp…" : `Đang tải tệp · ${percent}%`});
    });
    xhr.addEventListener("load",()=>{
      if (xhr.status >= 200 && xhr.status < 300 && xhr.response?.attachmentId) resolve(xhr.response);
      else {
        const error=new Error(xhr.response?.error || "Chưa tải được tệp.");
        error.status=xhr.status;
        if (xhr.status === 401 && currentSessionMatches(snapshot.sessionVersion,snapshot.token)) {
          clearSession();
          if(typeof location.replace==="function") location.replace("/login");
        }
        reject(error);
      }
    });
    for (const event of ["error","timeout","abort"]) xhr.addEventListener(event,()=>reject(new Error("Tải tệp bị gián đoạn.")));
    xhr.addEventListener("loadend",()=>signal.removeEventListener("abort",abort),{once:true});
    if (signal.aborted) {reject(new Error("Phiên gửi đã kết thúc."));return;}
    signal.addEventListener("abort",abort,{once:true});
    setComposerDelivery(cache,{upload:true,text:"Đang tải tệp…"});
    xhr.send(data);
  });
}

const mentionSuggestions = document.querySelector("#mention-suggestions");
function updateMentionSuggestions() {
  const cache = state.currentCache;
  const end = contentInput.selectionStart;
  const match = Number.isInteger(end) && contentInput.value.slice(0,end).match(/(?:^|\s)@([^@\n{}]{0,40})$/u);
  mentionSuggestions.replaceChildren();
  mentionSuggestions.hidden = true;
  if (!match || !canSendPlaintext(cache) || !cache.members?.length) return;
  const query = match[1].toLocaleLowerCase("vi");
  const people = cache.members.filter(member=>member.id !== state.currentUserID &&
    !unavailable(peerByID(member.id)) && [member.username, member.nickname || ""].some(name=>name.toLocaleLowerCase("vi").startsWith(query))).slice(0,6);
  if (!people.length) return;
  const start = end-match[1].length-1;
  for (const member of people) {
    const option=document.createElement("button");
    option.type="button";
    option.textContent=member.nickname || member.username;
    option.addEventListener("click",()=>{
      if (state.currentCache !== cache) return;
      contentInput.setRangeText(`@${member.username} `,start,end,"end");
      mentionSuggestions.hidden=true;
      contentInput.dispatchEvent(new Event("input",{bubbles:true}));
      mentionSuggestions.hidden=true;
      contentInput.focus();
    });
    mentionSuggestions.append(option);
  }
  mentionSuggestions.hidden=false;
}
mentionSuggestions.addEventListener("focusout",event=>{
  if (event.relatedTarget !== contentInput && !mentionSuggestions.contains(event.relatedTarget)) mentionSuggestions.hidden = true;
});
