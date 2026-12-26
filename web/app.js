const sessionTokenKey = "mini-hermes.access-token";
const sessionUsernameKey = "mini-hermes.username";
const sessionVaultKey = "mini-hermes.vault-key.v2";
const sessionVaultUserKey = "mini-hermes.vault-user.v2";
const messagePageLimit = 30;
const threadSummaryDebounceMs = 750;
const websocketConnectTimeoutMs = 10000;
const websocketHeartbeatTimeoutMs = 15000;
const websocketResumeGraceMs = 5000;
const historyBottomTolerance = 4; 
const pendingSendMismatchMessage = "Tin trước chưa được xác nhận. Chọn Thử lại để gửi nguyên bản hoặc Bỏ chờ để tiếp tục soạn.";
const groupContentValidationMessage = "Tin nhắn cần có từ 1 đến 1000 ký tự Unicode sau khi bỏ khoảng trắng đầu/cuối và không chứa NUL.";

const authView = document.querySelector("#auth-view");
const chatView = document.querySelector("#chat-view");
const registerForm = document.querySelector("#register-form");
const loginForm = document.querySelector("#login-form");
const registerButton = document.querySelector("#register-button");
const loginButton = document.querySelector("#login-button");
const logoutButton = document.querySelector("#logout-button");
const currentUsername = document.querySelector("#current-username");
const peerList = document.querySelector("#peer-list");
const directThreadList = document.querySelector("#direct-thread-list");
const groupThreadList = document.querySelector("#group-thread-list");
const newDirectSection = document.querySelector("#new-direct-section");
const refreshUsersButton = document.querySelector("#refresh-users-button");
const peerName = document.querySelector("#peer-name");
const threadStatus = document.querySelector("#thread-status");
const historyElement = document.querySelector("#history");
const messageForm = document.querySelector("#message-form");
const contentInput = document.querySelector("#content");
const sendLabel = document.querySelector("#send-label");
const sendButton = document.querySelector("#send-button");
const voiceRecordButton = document.querySelector("#voice-record-button");
const voiceRecording = document.querySelector("#voice-recording");
const voiceRecordingDuration = document.querySelector("#voice-recording-duration");
const voiceCancelButton = document.querySelector("#voice-cancel-button");
const voiceStopButton = document.querySelector("#voice-stop-button");
const voicePreview = document.querySelector("#voice-preview");
const voicePreviewPlayer = document.querySelector("#voice-preview-player");
const voicePreviewDuration = document.querySelector("#voice-preview-duration");
const voiceDiscardButton = document.querySelector("#voice-discard-button");
const voiceSendButton = document.querySelector("#voice-send-button");
const emojiWrapper = document.querySelector("#emoji-wrapper");
const emojiToggle = document.querySelector("#emoji-toggle");
const emojiPicker = document.querySelector("#emoji-picker");
const attachmentButton = document.querySelector("#attachment-button");
const attachmentInput = document.querySelector("#attachment-input");
const attachmentDraft = document.querySelector("#attachment-draft");
const attachmentName = document.querySelector("#attachment-name");
const draftFiles = document.querySelector("#draft-files");
const attachmentSize = document.querySelector("#attachment-size");
const removeAttachmentButton = document.querySelector("#remove-attachment");
const loadOlderButton = document.querySelector("#load-older-button");
const noticeElement = document.querySelector("#notice");
const errorElement = document.querySelector("#error");
const groupForm = document.querySelector("#group-form");
const groupUsers = document.querySelector("#group-users");
const createGroupButton = document.querySelector("#create-group-button");
const recoverGroupButton = document.querySelector("#recover-group-button");
const membersButton = document.querySelector("#more-button");
const membersPanel = document.querySelector("#members-panel");
const memberList = document.querySelector("#member-list");
const addMemberForm = document.querySelector("#add-member-form");
const addMemberDialog = document.querySelector("#add-member-dialog");
const openAddMember = document.querySelector("#open-add-member");
const inviteSearch = document.querySelector("#group-invite-search");
const inviteList = document.querySelector("#group-invite-list");
let inviteSelection = "";
const addMemberButton = document.querySelector("#add-member-button");
const leaveButton = document.querySelector("#leave-button");
const e2eePanel = document.querySelector("#e2ee-panel");
const e2eeStatus = document.querySelector("#e2ee-status");
const e2eePending = document.querySelector("#e2ee-pending");
const e2eePendingInfo = document.querySelector("#e2ee-pending-info");
const e2eePendingList = document.querySelector("#e2ee-pending-list");
const e2eeDecryptRetry = document.querySelector("#e2ee-decrypt-retry");
const emptyConversation = document.querySelector("#empty-conversation");
const activeConversation = document.querySelector("#active-conversation");
const conversationAvatar = document.querySelector("#conversation-avatar");
const accountAvatar = document.querySelector("#account-avatar");
const conversationSearch = document.querySelector("#conversation-search");
const conversationFilters = document.querySelector("#conversation-filters");
const newConversationButton = document.querySelector("#new-conversation-button");
const emptyNewConversation = document.querySelector("#empty-new-conversation");
const composeDialog = document.querySelector("#new-conversation-dialog");
const closeComposeDialog = document.querySelector("#close-compose-dialog");
const directTab = document.querySelector("#direct-tab");
const groupTab = document.querySelector("#group-tab");
const directComposePanel = document.querySelector("#direct-compose-panel");
const peopleSearch = document.querySelector("#people-search");
const groupUserSearch = document.querySelector("#group-user-search");
const selectedMembers = document.querySelector("#selected-members");
const callButton = document.querySelector("#call-button");
const videoCallButton = document.querySelector("#video-call-button");

const closeInfoButton = document.querySelector("#close-info-button");
const groupManagement = document.querySelector("#group-management");
const infoAvatar = document.querySelector("#info-avatar");
const infoTitle = document.querySelector("#info-title");
const infoDescription = document.querySelector("#info-description");
const newMessagesButton = document.querySelector("#new-messages-button");
const backToListButton = document.querySelector("#back-to-list-button");
const emojis = ["🙂", "😀", "😂", "🥰", "😍", "😎", "🥹", "😭", "😡", "🤔", "👍", "👎", "❤️", "🔥", "🎉", "👏", "🙏", "💯"];
const emojiOnlyPattern = /^(?:(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)(?:\s*))+$/u;
const maximumAttachmentBytes = 20 * 1024 * 1024;
const maximumVoiceBytes = 5 * 1024 * 1024;
const previewImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const wideChat = window.matchMedia?.("(min-width: 1280px)");
let keepInfoOpen = false;
const compactChat = window.matchMedia?.("(max-width: 767px)");
let selectedAttachmentFile = null;
const attachmentObjectURLs = new Set();
let playingVoice = null;
let playbackGeneration = 0;
function stopVoicePlayback() {
  playbackGeneration++;
  playingVoice?.pause();
  playingVoice = null;
}
let voiceDraft = null;
let voicePreviewURL = null;
let voiceState = "idle";
let voiceTimer = null;
let voiceRecorder = null;
let voicePreviewPlayButton = null;
let voicePreviewProgress = null;
const e2eeLabels = {
  initializing: "Đang chuẩn bị chat...", ready: "Đã mã hóa đầu cuối.",
  error: "Chưa thể mở cuộc trò chuyện. Vui lòng đăng nhập lại.",
};

const state = {
  token: "", sessionVersion: 0, sessionAbort: new AbortController(),
  currentUserID: "", currentUsername: "", users: [], usersRequest: null,
  // One entry per thread: summary, permissions, messages, drafts and requests.
  threads: new Map(), directRequestsByPeer: new Map(),
  threadID: "", currentCache: null, conversationVersion: 0,
  readFrame: null, readSerial: 0,
  membershipSerial: 0, threadListRequest: null, threadListDirty: false,
  threadListCatchup: false, threadSummaryTimer: null, groupCreation: null,
  socket: null, socketConnecting: false, socketGeneration: 0,
  socketTicketAbort: null, socketHealthTimer: null, socketLastActivityAt: 0,
  socketSummaryStale: false, reconnectTimer: null, reconnectDelay: 1000,
  recallCursor: 0, recallSyncedThrough: 0, recallSyncRequest: null,
  e2ee: null, vaultKey: "", authBusy: false,
  conversationFilter: "all", conversationSearch: "",
};

const toastStack = document.querySelector("#toast-stack");
const confirmationDialog = document.querySelector("#app-confirmation");
const confirmButton = document.querySelector("#confirmation-accept");
const toastTimers = new Map();
let settleConfirmation = null;

function placeToasts() {
  const host = document.activeElement?.closest?.("dialog[open]") ||
    document.querySelector("dialog[open]") || document.body;
  if (host && toastStack.parentElement !== host) host.append(toastStack);
}
document.addEventListener("close", () => {
  if (toastStack.parentElement?.tagName === "DIALOG" && !toastStack.parentElement.open) placeToasts();
}, true);

function showToast(element, message, action = null) {
  clearTimeout(toastTimers.get(element));
  toastTimers.delete(element);
  element.textContent = message;
  element.classList.toggle("toast-with-action", Boolean(action));
  if (action) {
    const label = document.createElement("span");
    label.textContent = message;
    element.replaceChildren(label, action);
  }
  element.hidden = !message;
  if (!message) return;
  placeToasts();
  toastTimers.set(element, setTimeout(() => {
    element.hidden = true;
    element.textContent = "";
    toastTimers.delete(element);
  }, 3000));
}

function showNotice(message) {
  showToast(noticeElement, message);
}

function confirmAction({ title, detail, label, danger = false }) {
  if (settleConfirmation) return Promise.resolve(false);
  document.querySelector("#confirmation-title").textContent = title;
  document.querySelector("#confirmation-detail").textContent = detail;
  confirmButton.textContent = label;
  confirmButton.classList.toggle("confirmation-danger", danger);
  return new Promise(resolve => {
    settleConfirmation = resolve;
    confirmationDialog.showModal();
  });
}

function finishConfirmation(accepted) {
  if (!settleConfirmation) return;
  const resolve = settleConfirmation;
  settleConfirmation = null;
  if (confirmationDialog.open) confirmationDialog.close();
  resolve(accepted);
}
confirmButton.addEventListener("click", () => finishConfirmation(true));
document.querySelector("#confirmation-cancel").addEventListener("click", () => finishConfirmation(false));
confirmationDialog.addEventListener("cancel", event => {
  event.preventDefault();
  finishConfirmation(false);
});
confirmationDialog.addEventListener("close", () => {
  if (!confirmationDialog.open) finishConfirmation(false);
});
function errorMessage(error) {
  switch (error?.details?.error) {
    case "Tin được trả lời không còn khả dụng.": return error.details.error;
    case "Chỉ có thể thêm bạn bè hoặc người đã chấp nhận tin nhắn.": return error.details.error;
    case "Tài khoản này đã xóa. Bạn không thể nhắn tin.":
    case "Người dùng không tồn tại.":
    case "Bạn đã chặn người dùng này.":
    case "Bạn đã gửi đủ 5 tin nhắn. Hãy chờ người nhận chấp nhận.":
    case "Hãy chấp nhận tin nhắn trước khi trả lời.": return error.details.error;
    case "invalid username or password": return "Tên tài khoản hoặc mật khẩu không đúng.";
    case "username already exists": return "Tên tài khoản đã được sử dụng.";
    case "user not found": return "Không tìm thấy tài khoản.";
    case "username must contain between 1 and 50 Unicode characters and cannot contain NUL":
      return "Tên tài khoản cần có từ 1 đến 50 ký tự hợp lệ.";
    case "group name must contain between 1 and 100 Unicode characters and cannot contain NUL":
      return "Tên nhóm cần có từ 1 đến 100 ký tự hợp lệ.";
    case "a group supports at most 100 active members": return "Nhóm chỉ có thể có tối đa 100 thành viên.";
  }
  switch (error?.status) {
    case 400: return "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.";
    case 401: return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
    case 403: return "Bạn không có quyền thực hiện thao tác này.";
    case 404: return "Không tìm thấy dữ liệu cần tải.";
    case 409: return "Chưa thể thực hiện thao tác này. Vui lòng tải lại cuộc trò chuyện và thử lại.";
    case 413: return "Nội dung quá dài. Vui lòng rút ngắn rồi thử lại.";
  }
  return "Chưa thể hoàn tất thao tác. Vui lòng thử lại.";
}
function showError(message) {
  if (typeof message !== "string") message = errorMessage(message);
  showToast(errorElement, message);
}
function canUseThread(cache) {
  return Boolean(cache?.summary && cache.active && !cache.permissionsPending);
}
function hasEncryptedMessages(cache) {
  if (!cache) return false;
  for (const messages of [cache.messages, cache.eventMessages]) {
    for (const message of messages.values()) {
      if (message.content_format === "e2ee_v2") return true;
    }
  }
  return false;
}
function canSendPlaintext(cache) {
  return canUseThread(cache) && cache.summary.kind === "group" && !hasEncryptedMessages(cache);
}
function canSendE2EE(cache) {
  return canUseThread(cache) && socialCanSend(cache.summary) && !cache.payloadConflict && cache.summary.kind === "direct" && Boolean(state.e2ee?.canSend(cache.summary));
}
function renderE2EEPanel() {
  const local = state.e2ee?.snapshot() || { status: "initializing", pending: [] };
  e2eePanel.hidden = local.status === "ready" && local.pending.length === 0;
  e2eeStatus.hidden = local.status === "ready";
  e2eeStatus.dataset.status = local.status;
  e2eeStatus.textContent = e2eeLabels[local.status] || e2eeLabels.error;
  e2eePending.hidden = local.pending.length === 0;
  e2eePendingInfo.textContent = `${local.pending.length} tin chưa được xác nhận.`;
  e2eePendingList.replaceChildren();
  for (const item of local.pending) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    const thread = state.threads.get(item.thread_id)?.summary;
    button.textContent = `Gửi lại · ${thread ? threadTitle(thread) : "Chat 1-1"}`;
    button.disabled = !state.e2ee?.canRead();
    button.addEventListener("click", () => runE2EEAction((client) => retryE2EE(client, item.message_id)));
    e2eePendingList.append(button);
  }
  renderPeerList();
}
async function startE2EE() {
  const sessionVersion = state.sessionVersion, token = state.token, userID = state.currentUserID;
  if (!currentSessionMatches(sessionVersion, token) || !state.users.some((user) => user.id === userID) || state.e2ee) return;
  const current = () => currentSessionMatches(sessionVersion, token) && state.currentUserID === userID;
  const client = MiniHermesE2EEClient.create({ apiURL: location.origin, userID, current,
    username: state.currentUsername, vaultKey: state.vaultKey,
    request: async (path, options) => {
      if (!current()) throw new Error("Phiên E2EE đã thay đổi.");
      const response = await apiRequest(path, options);
      if (!current()) throw new Error("Phiên E2EE đã thay đổi.");
      return response;
    },
    onChange: () => {
      if (!current() || state.e2ee !== client) return;
      renderE2EEPanel();
      renderThreadHeading();
      if (client.canRead()) for (const cache of state.threads.values()) processE2EEMessages(cache);
    },
  });
  state.e2ee = client;
  renderE2EEPanel();
  await client.start();
}
function updateSendButton() {
  if (!contentInput.value && contentInput.style) contentInput.style.height = "";
  const cache = state.currentCache;
  renderReplyDraft(cache);
  renderComposerDelivery(cache);
  const pending = cache?.pendingSend;
  const encrypted = cache?.summary?.kind === "direct";
  const allowed = encrypted ? canSendE2EE(cache) : canSendPlaintext(cache);
  const busy = Boolean(pending?.inFlight) || Boolean(cache?.e2eeSending);
  const recording = ["requesting", "recording", "stopping", "cancelling"].includes(voiceState);
  const hasVoice = Boolean(voiceDraft);
  const hasTextOrFile = Boolean(contentInput.value.trim() || selectedAttachmentFile);
  const label = busy ? "Đang gửi…" : !encrypted && pending ? "Gửi lại" : "Gửi";
  sendLabel.textContent = label;
  sendButton.title = busy ? label : label + " (Enter)";
  sendButton.setAttribute("aria-label", busy ? label : label + " tin nhắn");
  sendButton.setAttribute("aria-busy", String(busy));
  sendButton.hidden = recording || hasVoice;
  sendButton.disabled = !allowed || busy || !hasTextOrFile || recording || hasVoice ||
    Boolean(pending && (pending.content !== contentInput.value || (pending.file || null) !== selectedAttachmentFile));
  voiceRecordButton.hidden = hasTextOrFile || recording || hasVoice;
  voiceRecordButton.disabled = !allowed || busy || Boolean(pending);
  voiceRecordButton.title = encrypted ? "Ghi âm tin nhắn thoại" : "Ghi âm cho nhóm · không mã hóa đầu cuối";
  contentInput.disabled = !allowed || recording || hasVoice;
  document.querySelector("#composer-more").disabled = !allowed || busy || Boolean(pending);
  const pollButton = document.querySelector("#create-poll");
  pollButton.hidden = cache?.summary?.kind !== "group" || hasTextOrFile || recording || hasVoice;
  pollButton.disabled = !allowed || busy || Boolean(pending);
  mentionMember.hidden = cache?.summary?.kind !== "group" || recording || hasVoice;
  mentionMember.disabled = !canSendPlaintext(cache) || busy || Boolean(pending);
  emojiToggle.disabled = contentInput.disabled;
  attachmentButton.disabled = !allowed || busy || recording || hasVoice || Boolean(pending);
  removeAttachmentButton.disabled = busy || Boolean(pending?.file);
  for (const button of draftFiles.querySelectorAll("button")) button.disabled = removeAttachmentButton.disabled;
  if (emojiToggle.disabled) closeEmojiPicker();
  // HTML maxlength counts UTF-16 units; group validation counts Unicode points.
  if (encrypted) contentInput.maxLength = 2000;
  else contentInput.removeAttribute("maxlength");
  voiceRecording.hidden = !recording;
  voicePreview.hidden = !hasVoice;
  voiceCancelButton.disabled = voiceState === "stopping";
  voiceStopButton.disabled = voiceState !== "recording";
  voiceDiscardButton.disabled = busy;
  voiceSendButton.disabled = !allowed || busy || !hasVoice;
}
function validGroupContent(content) {
  // Match Go strings.TrimSpace (U+0085 is whitespace, U+FEFF is not).
  const trimmed = content.replace(/^[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g, "");
  const length = [...trimmed].length;
  return length >= 1 && length <= 1000 && !trimmed.includes("\u0000");
}
function isEmojiOnly(content) {
  return emojiOnlyPattern.test(content.trim());
}
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}
function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
function safeAttachmentName(name) {
  const normalized = String(name || "attachment").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return [...(normalized || "attachment")].slice(0, 180).join("");
}
async function encryptAttachment(file) {
  if (!(file instanceof Blob) || file.size <= 0) throw new Error("Tệp phải lớn hơn 0 byte.");
  if (file.size > maximumAttachmentBytes) throw new Error("Tệp không được vượt quá 20 MiB.");
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, await file.arrayBuffer());
  const rawKey = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  return { blob: new Blob([encrypted], { type: "application/octet-stream" }), descriptor: {
    version: 1, algorithm: "AES-256-GCM", key: bytesToBase64(rawKey), iv: bytesToBase64(iv),
    name: safeAttachmentName(file.name), mimeType: file.type || "application/octet-stream", sizeBytes: file.size,
  } };
}
function parseAttachmentMessage(value, group = false) {
  try {
    const parsed = JSON.parse(value);
    const groupAttachment = parsed?.type === "group_attachment" || parsed?.type === "group_voice";
    if (parsed?.type === "group_voice") parsed.type="voice";
    if (parsed?.version !== 1 || (group ? !groupAttachment : groupAttachment || !["attachment", "voice"].includes(parsed.type)) ||
        typeof parsed.text !== "string" ||
        !Array.isArray(parsed.attachments) || parsed.attachments.length < 1 || parsed.attachments.length > 5) return null;
    if (parsed.type === "voice" && (parsed.attachments.length !== 1 || !Number.isSafeInteger(parsed.durationMs) || parsed.durationMs < 0 || parsed.durationMs > 300_000)) return null;
    for (const item of parsed.attachments) {
      if (typeof item?.attachmentId !== "string" ||
          typeof item.name !== "string" || typeof item.mimeType !== "string" ||
          !Number.isSafeInteger(item.sizeBytes) || item.sizeBytes <= 0 || item.sizeBytes > maximumAttachmentBytes) return null;
      if (groupAttachment) {
        if (item.algorithm !== "none" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.attachmentId)) return null;
        item.name = safeAttachmentName(item.name);
      } else if (item.algorithm !== "AES-256-GCM" || typeof item.key !== "string" || base64ToBytes(item.key).length !== 32 ||
          typeof item.iv !== "string" || base64ToBytes(item.iv).length !== 12) return null;
      if (parsed.type === "voice" && (!item.mimeType.startsWith("audio/") || item.sizeBytes > maximumVoiceBytes)) return null;
    }
    return parsed;
  } catch { return null; }
}
function filesIn(selection) { return Array.isArray(selection) ? selection : [selection]; }
function groupAttachmentContent(text, selection, ids) {
  const attachments = filesIn(selection).map((file,i) => ({
    attachmentId:Array.isArray(ids) ? ids[i] : ids, algorithm:"none", name:safeAttachmentName(file.name),
    mimeType:previewImageTypes.has(file.type) ? file.type : "application/octet-stream", sizeBytes:file.size
  }));
  return JSON.stringify({version:1,type:"group_attachment",text,attachments});
}
function formatDuration(durationMs) {
  const seconds = Math.max(0, Math.round(Number(durationMs || 0) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
function resetVoiceComposer() {
  // Ignore delayed permission and recorder events after switching accounts or threads.
  const previous = voiceRecorder;
  voiceRecorder = null;
  if (previous && voiceState !== "idle") previous.cancel();
  voiceState = "idle";
  clearVoiceDraft();
}
function clearVoiceDraft() {
  if (state.currentCache?.delivery?.voice) state.currentCache.delivery = null;
  if (voiceTimer !== null) window.clearInterval(voiceTimer);
  voiceTimer = null;
  voicePreviewPlayer.pause();
  voicePreviewPlayer.removeAttribute("src");
  voicePreviewPlayer.load();
  if (voicePreviewURL) URL.revokeObjectURL(voicePreviewURL);
  voicePreviewURL = null;
  voiceDraft = null;
  updateSendButton();
}
function displayVoicePreview(recording, origin) {
  clearVoiceDraft();
  if (recording.blob.size > maximumVoiceBytes) {
    showError("Bản ghi âm vượt quá 5 MiB. Hãy ghi âm ngắn hơn rồi thử lại.");
    return;
  }
  const extension = recording.mimeType.includes("mp4") ? "m4a" : recording.mimeType.includes("ogg") ? "ogg" : "webm";
  voiceDraft = { ...recording, origin, file: new File([recording.blob], `voice-message.${extension}`, { type: recording.mimeType }), prepared: null };
  voicePreviewURL = URL.createObjectURL(recording.blob);
  voicePreviewPlayer.src = voicePreviewURL;
  voicePreviewDuration.textContent = formatDuration(recording.durationMs);
  if (voicePreviewProgress) voicePreviewProgress.value = "0";
  showError("");
  updateSendButton();
}
function updateVoiceState(nextState) {
  voiceState = nextState;
  if (voiceTimer !== null) window.clearInterval(voiceTimer);
  voiceTimer = null;
  if (nextState === "recording") {
    const startedAt = voiceRecorder.startedAt;
    voiceTimer = window.setInterval(() => {
      voiceRecordingDuration.textContent = formatDuration(Math.min(300_000, performance.now() - startedAt));
    }, 250);
  }
  if (nextState === "requesting") voiceRecordingDuration.textContent = "00:00";
  updateSendButton();
}
function initializeVoiceRecorder() {
  enhanceVoiceComposer();
  if (!window.MiniHermesVoiceRecorder) return;
  const origin = cacheSnapshot(state.currentCache);
  const recorder = new window.MiniHermesVoiceRecorder({
    onState(next) {
      if (voiceRecorder === recorder) updateVoiceState(next);
    },
    onReady(recording) {
      if (voiceRecorder === recorder && origin.cache === state.currentCache && membershipSnapshotMatches(origin)) {
        displayVoicePreview(recording, origin);
      }
    },
    onError(error) {
      if (voiceRecorder === recorder) showError(error instanceof Error ? error.message : "Không thể ghi âm.");
    },
  });
  voiceRecorder = recorder;
}
function voiceIcon(pathData, extra = null) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true"); svg.setAttribute("viewBox", "0 0 24 24");
  const element = document.createElementNS("http://www.w3.org/2000/svg", extra ? "rect" : "path");
  if (extra) Object.entries(extra).forEach(([name, value]) => element.setAttribute(name, value));
  else element.setAttribute("d", pathData);
  svg.append(element);
  return svg;
}
function enhanceVoiceComposer() {
  if (voicePreviewPlayButton) return;
  voiceCancelButton.className = "voice-icon-button voice-cancel";
  voiceCancelButton.setAttribute("aria-label", "Hủy bản ghi");
  voiceCancelButton.replaceChildren(voiceIcon("M3 6h18M9 6V4h6v2M7 6l1 15h8l1-15M10 10v7M14 10v7"));
  voiceStopButton.className = "voice-icon-button voice-stop";
  voiceStopButton.setAttribute("aria-label", "Dừng ghi âm");
  voiceStopButton.replaceChildren(voiceIcon("", { x: "7", y: "7", width: "10", height: "10", rx: "1" }));
  const label = voiceRecording.querySelector("span:not(.voice-recording-dot)");
  if (label) label.className = "voice-recording-label";
  const wave = document.createElement("span"); wave.className = "voice-wave"; wave.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 5; index += 1) wave.append(document.createElement("i"));
  voiceRecordingDuration.before(wave);
  voiceDiscardButton.className = "voice-icon-button voice-cancel";
  voiceDiscardButton.setAttribute("aria-label", "Xóa bản ghi");
  voiceDiscardButton.replaceChildren(voiceIcon("M3 6h18M9 6V4h6v2M7 6l1 15h8l1-15M10 10v7M14 10v7"));
  voicePreviewPlayer.controls = false;
  voicePreviewPlayButton = document.createElement("button");
  voicePreviewPlayButton.type = "button"; voicePreviewPlayButton.className = "voice-icon-button voice-play";
  voicePreviewPlayButton.setAttribute("aria-label", "Phát bản ghi"); voicePreviewPlayButton.append(voiceIcon("m9 6 9 6-9 6Z"));
  voicePreviewProgress = document.createElement("input");
  voicePreviewProgress.className = "voice-progress"; voicePreviewProgress.type = "range"; voicePreviewProgress.min = "0"; voicePreviewProgress.max = "1000"; voicePreviewProgress.value = "0"; voicePreviewProgress.setAttribute("aria-label", "Tiến trình bản ghi");
  voicePreviewPlayer.after(voicePreviewPlayButton, voicePreviewProgress);
  voicePreviewPlayButton.addEventListener("click", () => {
    if (voicePreviewPlayer.paused) void voicePreviewPlayer.play(); else voicePreviewPlayer.pause();
  });
  voicePreviewPlayer.addEventListener("play", () => { voicePreviewPlayButton.replaceChildren(voiceIcon("M8 6v12M16 6v12")); voicePreviewPlayButton.setAttribute("aria-label", "Dừng nghe bản ghi"); });
  voicePreviewPlayer.addEventListener("pause", () => { voicePreviewPlayButton.replaceChildren(voiceIcon("m9 6 9 6-9 6Z")); voicePreviewPlayButton.setAttribute("aria-label", "Phát bản ghi"); });
  voicePreviewPlayer.addEventListener("timeupdate", () => {
    if (Number.isFinite(voicePreviewPlayer.duration) && voicePreviewPlayer.duration > 0) {
      voicePreviewProgress.value = String(Math.round(voicePreviewPlayer.currentTime / voicePreviewPlayer.duration * 1000));
      voicePreviewDuration.textContent = `${formatDuration(voicePreviewPlayer.currentTime * 1000)} / ${formatDuration(voicePreviewPlayer.duration * 1000)}`;
    }
  });
  voicePreviewProgress.addEventListener("input", () => {
    if (Number.isFinite(voicePreviewPlayer.duration)) voicePreviewPlayer.currentTime = Number(voicePreviewProgress.value) / 1000 * voicePreviewPlayer.duration;
  });
}
function clearSelectedAttachment() {
  selectedAttachmentFile = null;
  attachmentInput.value = "";
  attachmentDraft.hidden = true;
  draftFiles.replaceChildren();
  draftFiles.hidden = true;
  attachmentName.textContent = "";
  attachmentSize.textContent = "";
}
function revokeAttachmentURLs() {
  albumObserver?.disconnect();
  window.HermesTools?.closePreview();
  stopVoicePlayback();
  for (const url of attachmentObjectURLs) URL.revokeObjectURL(url);
  attachmentObjectURLs.clear();
}
function closeEmojiPicker({ restoreFocus = false } = {}) {
  emojiPicker.hidden = true;
  emojiToggle.setAttribute("aria-expanded", "false");
  if (restoreFocus && !contentInput.disabled) contentInput.focus();
}
function renderThreadHeading() {
  const cache = state.currentCache;
  const thread = cache?.summary;
  renderTypingStatus();
  emptyConversation.hidden = Boolean(thread);
  activeConversation.hidden = !thread;
  if (!thread) {
    membersPanel.hidden = true;
    return;
  }
  peerName.textContent = thread ? threadTitle(thread) : "Chọn cuộc trò chuyện";
  renderThreadColor(cache);
  paintInitial(conversationAvatar, threadTitle(thread), thread.kind === "direct" ? peerByID(thread.peer?.id)?.avatar : "");
  const group = thread?.kind === "group";
  threadStatus.dataset.ready = String(!group && state.e2ee?.snapshot().status === "ready");
  threadStatus.textContent = group
    ? !cache.active ? "Bạn không còn trong nhóm này."
      : cache.permissionsPending ? "Đang cập nhật nhóm..."
      : `${thread.member_count} thành viên`
    : thread?.kind === "direct" || hasEncryptedMessages(cache)
      ? e2eeLabels[state.e2ee?.snapshot().status] || e2eeLabels.initializing
      : "";
  renderSocialHeader(thread);
  renderPinnedBanner(cache);
  membersButton.hidden = !cache.active;
  peerName.disabled = !cache.active;
  if (threadSearch && !searchIsCurrent(threadSearch)) closeThreadSearch();
  if (!cache.active) {
    if (memberDialog.open) memberDialog.close();
    if (addMemberDialog.open) addMemberDialog.close();
    membersPanel.hidden = true;
  }
  e2eeDecryptRetry.hidden = !cache || ![...cache.decryptedViews.values()].some((view) => view.status === "error");
  e2eeDecryptRetry.disabled = !state.e2ee?.canRead();
  updateSendButton();
  membersButton.setAttribute("aria-expanded",String(!membersPanel.hidden));
  if (!membersPanel.hidden) renderConversationInfo(cache);
}
function decodeSubject(token) {
  try {
    const normalized = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="))).sub || "";
  } catch { return ""; }
}
async function readResponse(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || "Yêu cầu không thành công.");
    error.status = response.status;
    error.details = body; // Preserve committed thread/message IDs and seq on 503.
    throw error;
  }
  return body;
}
async function apiRequest(path, options = {}, authenticated = true) {
  const requestToken = state.token;
  const requestSessionVersion = state.sessionVersion;
  const headers = new Headers(options.headers || {});
  if (authenticated) headers.set("Authorization", `Bearer ${requestToken}`);
  const signal = options.signal
    ? AbortSignal.any([state.sessionAbort.signal, options.signal]) : state.sessionAbort.signal;
  const response = await fetch(path, { ...options, headers, signal });
  if (authenticated && response.status === 401 &&
      currentSessionMatches(requestSessionVersion, requestToken)) {
    clearSession();
    if (location.pathname === "/app" && typeof location.replace === "function") location.replace("/login");
    else showError("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
    throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
  }
  return readResponse(response);
}
async function sendMessageWithRetry(snapshot, messageID, content, replyTo, attachmentID) {
  const request = { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message_id: messageID, content, ...(replyTo ? { reply_to: replyTo } : {}),
      ...(attachmentID ? { attachment_ids:Array.isArray(attachmentID) ? attachmentID : [attachmentID] } : {}) }) };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!canSendPlaintext(snapshot.cache)) {
      if (!snapshot.cache?.summary) scheduleThreadSummaryRefresh();
      throw new Error("Chưa thể gửi vào cuộc trò chuyện này.");
    }
    try { return await apiRequest(`/threads/${snapshot.threadID}/messages`, request); }
    catch (error) {
      if (attempt === 1 || (error.status !== undefined && error.status < 500) ||
          !cacheSnapshotMatches(snapshot) || !canSendPlaintext(snapshot.cache)) throw error;
    }
  }
}
function resetConversation() {
  mentionSuggestions.hidden = true;
  closeThreadSearch();
  revokeAttachmentURLs();
  clearSelectedAttachment();
  resetVoiceComposer();
  state.threadID = "";
  state.currentCache = null;
  state.conversationVersion += 1;
  peerName.textContent = "Chọn cuộc trò chuyện";
  threadStatus.textContent = "";
  historyElement.replaceChildren();
  const empty = document.createElement("p");
  empty.className = "empty";
  empty.textContent = "Chọn tài khoản hoặc nhóm để bắt đầu chat.";
  historyElement.append(empty);
  contentInput.value = "";
  membersPanel.hidden = true;
  emptyConversation.hidden = false;
  activeConversation.hidden = true;
  membersButton.hidden = true;
  updateSendButton();
  loadOlderButton.hidden = true;
}
function clearSession() {
  window.HermesTools?.reset();
  window.MiniHermesCalls?.shutdown?.();
  window.MiniHermesGroupCalls?.shutdown?.();
  finishConfirmation(false);
  showNotice("");
  showError("");
  resetConversationTools();
  if (memberDialog.open) memberDialog.close();
  if (addMemberDialog.open) addMemberDialog.close();

  renderInvitationNotice([]);
  resetVoiceComposer();
  const previousE2EE = state.e2ee;
  state.e2ee = null;
  if (previousE2EE) void previousE2EE.close();
  stopWebSocket();
  state.sessionAbort.abort();
  clearAvatarCache();
  state.sessionAbort = new AbortController();
  try {
    for (const key of [sessionTokenKey, sessionUsernameKey, sessionVaultKey, sessionVaultUserKey]) sessionStorage.removeItem(key);
  } catch (_) { /* Browser storage is an optional session cache. */ }
  state.sessionVersion += 1;
  state.token = "";
  state.vaultKey = "";
  state.currentUserID = "";
  state.currentUsername = "";
  state.users = [];
  state.usersRequest = null;
  refreshUsersButton.disabled = false;
  state.threads = new Map();
  state.directRequestsByPeer = new Map();
  state.threadListRequest = null;
  state.threadListDirty = false;
  state.threadListCatchup = false;
  state.recallCursor = state.recallSyncedThrough = 0;
  state.recallSyncRequest = null;
  state.membershipSerial = 0;
  state.groupCreation = null;
  if (state.readFrame !== null) cancelAnimationFrame(state.readFrame);
  state.readFrame = null;
  state.readSerial = 0;
  createGroupButton.disabled = false;
  recoverGroupButton.hidden = true;
  groupForm.reset();
  if (state.threadSummaryTimer !== null) clearTimeout(state.threadSummaryTimer);
  state.threadSummaryTimer = null;
  resetConversation();
  // Authentication has dedicated pages. Never reveal the legacy auth fixture
  // while /app is clearing a session or redirecting after logout/expiry.
  if (authView) authView.hidden = true;
  chatView.hidden = true;
  logoutButton.hidden = true;
  currentUsername.textContent = "";
  peerList.replaceChildren();
  directThreadList.replaceChildren();
  groupThreadList.replaceChildren();
  newDirectSection.hidden = true;
  groupUsers.replaceChildren();
  e2eePanel.hidden = true;
  e2eePending.hidden = true;
  e2eePendingInfo.textContent = "";
  e2eePendingList.replaceChildren();
}
function showChatView() {
  if (authView) authView.hidden = true;
  chatView.hidden = false;
  logoutButton.hidden = false;
  currentUsername.textContent = state.currentUsername;
  paintInitial(accountAvatar, state.currentUsername, peerByID(state.currentUserID)?.avatar);

}
function currentSessionMatches(sessionVersion, token) {
  return sessionVersion === state.sessionVersion && token === state.token && Boolean(token);
}
function conversationSnapshot() {
  return { ...cacheSnapshot(state.currentCache), version: state.conversationVersion };
}
function newThreadCache(threadID) {
  return { threadID, clearedThrough: -1, summary: null, active: false, permissionsPending: false,
    membershipEpoch: 0, members: null, membersDirty: true, membersRequest: null,
    memberMutation: null, eventMessages: new Map(), summaryBaseSeq: 0,
    messages: new Map(), messageIDs: new Map(), messagesLoaded: false,
    syncedSeq: 0, nextCursor: null, lastReadSeq: 0, peerLastReadSeq: 0,
    initialHistoryRequest: null, catchupRequest: null, catchupTargetSeq: 0,
    olderRequest: null, readRequest: null, pendingReadSeq: 0,
    replyTo: "", pins: [], pendingSend: null, draftContent: "", preparedAttachment: null, decryptedViews: new Map(), decryptJobs: new Map(), animatedMessageIDs: new Set(), recalls: new Map(),
    payloadConflict: false, e2eeSending: false, delivery: null };
}
function cacheForThread(threadID) {
  if (!state.threads.has(threadID)) state.threads.set(threadID, newThreadCache(threadID));
  return state.threads.get(threadID);
}
function cacheSnapshot(cache) {
  return { sessionVersion: state.sessionVersion, token: state.token,
    threadID: cache?.threadID || "", cache, membershipEpoch: cache?.membershipEpoch };
}
function cacheSnapshotMatches(snapshot) {
  return currentSessionMatches(snapshot.sessionVersion, snapshot.token) &&
    state.threads.get(snapshot.threadID) === snapshot.cache;
}
function currentConversationMatches(snapshot) {
  return cacheSnapshotMatches(snapshot) && snapshot.version === state.conversationVersion &&
    snapshot.threadID === state.threadID && snapshot.cache === state.currentCache;
}
function membershipSnapshotMatches(snapshot) {
  return cacheSnapshotMatches(snapshot) && snapshot.membershipEpoch === snapshot.cache.membershipEpoch;
}
function peerByID(id) { return state.users.find((user) => user.id === id); }
function threadTitle(thread) { return thread.kind === "group" ? thread.name : peerByID(thread.peer?.id)?.username || thread.peer?.username || "Chat 1-1"; }
function avatarInitial(value) {
  const first = Array.from(String(value || "").trim().normalize("NFC"))[0];
  return first?.toLocaleUpperCase("vi-VN") || "H";
}
const avatarCache = new Map();
function clearAvatarCache() {
  for (const entry of avatarCache.values()) if (entry.url) URL.revokeObjectURL(entry.url);
  avatarCache.clear();
}
function pruneAvatarCache(users) {
  const active = new Set(users.map(user => user.avatar).filter(Boolean));
  for (const [version, entry] of avatarCache) if (!active.has(version)) {
    if (entry.url) URL.revokeObjectURL(entry.url);
    avatarCache.delete(version);
  }
}
function paintInitial(node, name, avatarVersion = "") {
  node.textContent = avatarInitial(name);
  // A stable palette makes similar names easier to distinguish across views.
  let tone = 0;
  for (const ch of String(name || "").trim().normalize("NFC").toLocaleLowerCase("vi-VN")) {
    tone = (tone * 47 + ch.codePointAt(0)) % 7;
  }
  node.dataset.tone = String(tone);
  const version = typeof avatarVersion === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(avatarVersion) ? avatarVersion : "";
  node.dataset.avatarVersion = version;
  if (!version || !state.token) return;
  const sessionVersion = state.sessionVersion, token = state.token;
  let entry = avatarCache.get(version);
  if (!entry) {
    entry = { url:null, promise:null };
    avatarCache.set(version, entry);
    entry.promise = fetch("/avatars/" + encodeURIComponent(version), {headers:{Authorization:`Bearer ${token}`},signal:state.sessionAbort.signal})
      .then(response => { if (!response.ok) throw new Error("avatar unavailable"); return response.blob(); })
      .then(blob => {
        if (!currentSessionMatches(sessionVersion, token) || avatarCache.get(version) !== entry || !["image/jpeg","image/png"].includes(blob.type)) return null;
        entry.url = URL.createObjectURL(blob);
        return entry.url;
      }).catch(() => { if (avatarCache.get(version) === entry) avatarCache.delete(version); return null; });
  }
  entry.promise.then(url => {
    if (!url || !currentSessionMatches(sessionVersion, token) || node.dataset.avatarVersion !== version || avatarCache.get(version) !== entry) return;
    const image = document.createElement("img"); image.src = url; image.alt = ""; node.replaceChildren(image);
  });
}
function threadTimestamp(thread) {
  return new Date(thread.last_message?.created_at || thread.created_at || 0).getTime();
}
function compactTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  return date.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
}
function threadPreview(thread) {
  if (!thread.last_message) return thread.kind === "group" ? `${thread.member_count} thành viên` : "Bắt đầu trò chuyện";
  if (thread.last_message.recalled_at) return "Tin nhắn đã được thu hồi";
  if (thread.kind === "direct") return "Tin nhắn được mã hóa đầu cuối";
  const poll = groupPoll(thread.last_message);
  if (poll) return "Bình chọn · " + displayMentions(poll.question);
  const attachment = parseAttachmentMessage(thread.last_message.content,true);
  if (attachment?.type==="voice") return "Tin nhắn thoại · "+formatDuration(attachment.durationMs);
  if (attachment) return attachment.text ? displayMentions(attachment.text) : "Tệp · " + attachment.attachments[0].name;
  return displayMentions(thread.last_message.content || "Tin nhắn mới");
}
function directThreadForPeer(peerID) {
  return [...state.threads.values()].find((cache) => cache.summary?.kind === "direct" &&
    cache.summary.peer?.id === peerID);
}
function personOption(user) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "person-option";
  button.dataset.name = user.username.toLocaleLowerCase("vi-VN");
  const avatar = document.createElement("span");
  avatar.className = "avatar";
  paintInitial(avatar, user.username, user.avatar);
  const label = document.createElement("span");
  label.textContent = user.username;
  button.append(avatar, label);
  button.disabled = !state.e2ee?.canRead();
  button.addEventListener("click", () => openDirect(user.id));
  return button;
}

function renderPeerList() {
  renderNotificationBadge();
  const requests = [...state.threads.values()].filter(cache => {
    const peer = peerByID(cache.summary?.peer?.id);
    return cache.active && !historyWasCleared(cache) && !unavailable(peer) && peer?.inbox === "incoming";
  }).length;
  document.querySelector("#requests-filter").textContent = requests ? `Người lạ (${requests})` : "Người lạ";
  directThreadList.replaceChildren();
  groupThreadList.replaceChildren();
  const query = state.conversationSearch.toLocaleLowerCase("vi-VN");
  const caches = [...state.threads.values()].filter((cache) => {
    const thread = cache.summary;
    if (!thread || historyWasCleared(cache)) return false;
    const archived = Boolean(threadPreference(thread.id)?.archived);
    if ((state.conversationFilter === "archived") !== archived) return false;
    const person = peerByID(thread.peer?.id);
    const pending = person?.inbox === "incoming" && !unavailable(person);
    if (state.conversationFilter !== "archived" && (state.conversationFilter === "requests") !== pending) return false;
    if (state.conversationFilter === "group" && thread.kind !== "group") return false;
    if (state.conversationFilter === "unread" && Number(thread.unread_count || 0) < 1) return false;
    return !query || threadTitle(thread).toLocaleLowerCase("vi-VN").includes(query) ||
      (thread.kind === "group" && threadPreview(thread).toLocaleLowerCase("vi-VN").includes(query));
  }).sort((left, right) => {
    const pinTime = cache => Date.parse(threadPreference(cache.threadID)?.pinned_at) || 0;
    return pinTime(right) - pinTime(left) || threadTimestamp(right.summary) - threadTimestamp(left.summary);
  });
  for (const cache of caches) {
    const thread = cache.summary;
    const button = document.createElement("button");
    button.type = "button";
    const unread = cache.active ? Number(thread.unread_count || 0) : 0;
    button.className = `conversation-item${thread.id === state.threadID ? " active" : ""}${unread ? " unread" : ""}`;
    const avatar = document.createElement("span"); avatar.className = `avatar ${thread.kind === "group" ? "avatar-group" : ""}`; paintInitial(avatar, threadTitle(thread), thread.kind === "direct" ? peerByID(thread.peer?.id)?.avatar : "");

    const copy = document.createElement("span"); copy.className = "conversation-copy";
    const top = document.createElement("span"); top.className = "conversation-top";
    const name = document.createElement("strong"); name.textContent = threadTitle(thread);
    const time = document.createElement("time"); time.textContent = compactTime(thread.last_message?.created_at || thread.created_at);
    const preview = document.createElement("span"); preview.className = "conversation-preview"; preview.textContent = cache.active ? threadPreview(thread) : "Bạn đã rời nhóm · Xem lịch sử";
    const identity = document.createElement("span");
    identity.className = "conversation-name";
    identity.append(name);
    if (thread.kind === "direct" && peerByID(thread.peer?.id)?.contact === "friends") {
      const indicator = document.createElement("span");
      indicator.className = "presence conversation-presence";
      showPresence(indicator,thread.peer.id);
      identity.append(indicator);
    }
    if (threadPreference(thread.id)?.pinned_at) {
      const pin = document.createElement("span");
      pin.className = "conversation-muted";
      pin.title = "Đã ghim cuộc trò chuyện";
      pin.setAttribute("role","img");
      pin.setAttribute("aria-label","Đã ghim");
      pin.append(voiceIcon("M16 3l5 5-3 1-3 5 1 3H8l-5 4 4-5v-8l3 1 5-3z"));
      identity.append(pin);
    }
    if (isThreadMuted(thread.id)) {
      const indicator = document.createElement("span");
      indicator.className = "conversation-muted";
      indicator.setAttribute("role", "img");
      indicator.setAttribute("aria-label", "Đã tắt thông báo");
      indicator.title = muteDescription(thread.id);
      indicator.append(voiceIcon("M9 19h6m3-3h3c-2-2-3-4-3-8a6 6 0 0 0-9-5M6 7v1c0 4-1 6-3 8h11M3 3l18 18"));
      identity.append(indicator);
    }
    top.append(identity, time); copy.append(top, preview); button.append(avatar, copy);
    if (unread > 0) {
      const badge = document.createElement("span");
      badge.className = "unread-badge";
      badge.textContent = unread > 99 ? "99+" : String(unread);
      badge.setAttribute("aria-label", `${unread} tin chưa đọc`);
      button.append(badge);
    }
    button.addEventListener("click", () => openThread(thread.id));
    const entry = document.createElement("div");
    entry.className = "conversation-entry";
    entry.classList.toggle("active", thread.id === state.threadID);
    const actions = document.createElement("button");
    actions.type = "button";
    actions.className = "conversation-entry-more icon-button";
    actions.textContent = "⋯";
    actions.setAttribute("aria-label", "Tùy chọn cuộc trò chuyện " + threadTitle(thread));
    actions.setAttribute("aria-haspopup", "dialog");
    actions.addEventListener("click", () => openThreadOptions(cache));
    entry.append(button, actions);
    directThreadList.append(entry);
  }
  const newPeers = state.users.filter(user => !unavailable(user) && user.id !== state.currentUserID)
    .sort((a,b) => Number(b.contact === "friends") - Number(a.contact === "friends"));
  if (query && state.conversationFilter === "all") {
    const existing = new Set([...state.threads.values()].map(cache => cache.summary?.peer?.id));
    const matches = newPeers.filter(user => !existing.has(user.id) && user.username.toLocaleLowerCase("vi-VN").includes(query));
    if (matches.length) {
      const heading = document.createElement("h2");
      heading.className = "people-heading";
      heading.textContent = "Tài khoản";
      directThreadList.append(heading);
      for (const user of matches) directThreadList.append(personOption(user));
    }
  }
  if (!directThreadList.children.length) {
    const empty = document.createElement("p");
    empty.className = "conversation-list-empty";
    const emptyLabels = {
      archived: "Chưa có đoạn chat lưu trữ.",
      unread: "Bạn đã đọc hết tin nhắn.",
      requests: "Không có tin nhắn từ người lạ.",
      group: "Bạn chưa tham gia nhóm nào."
    };
    empty.textContent = query ? "Không tìm thấy cuộc trò chuyện phù hợp." :
      emptyLabels[state.conversationFilter] || "Chưa có cuộc trò chuyện nào.";
    directThreadList.append(empty);
    if (!query && state.conversationFilter === "all") {
      const start = document.createElement("div");
      start.className = "start-options";
      for (const [title, action] of [["Tìm bạn", () => openContacts("none")], ["Tạo nhóm", () => openComposeDialog("group")]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = title;
        button.addEventListener("click", action);
        start.append(button);
      }
      directThreadList.append(start);
    }
  }
  peerList.replaceChildren();
  newDirectSection.hidden = newPeers.length === 0;
  const peopleQuery = peopleSearch.value.trim().toLocaleLowerCase("vi-VN");
  for (const user of newPeers) {
    const button = personOption(user);
    button.hidden = !button.dataset.name.includes(peopleQuery);
    peerList.append(button);
  }
  document.querySelector("#people-empty").hidden = [...peerList.children].some(button => !button.hidden);
}
async function loadUsers() {
  if (state.usersRequest) return state.usersRequest.promise;
  const sessionVersion = state.sessionVersion, token = state.token;
  const request = {};
  state.usersRequest = request;
  refreshUsersButton.disabled = true;
  request.promise = (async () => {
    try {
      const users = await apiRequest("/users");
      if (!currentSessionMatches(sessionVersion, token)) return;
      if (state.users.length && JSON.stringify(users) === JSON.stringify(state.users)) return;
      const me = users.find((user) => user.id === state.currentUserID);
      if (!me) { clearSession(); throw new Error("Tài khoản không còn tồn tại."); }
      const selected = new Set([...groupUsers.querySelectorAll('input:checked')].map((input) => input.value));
      pruneAvatarCache(users);
      state.users = users;

      state.currentUsername = me.username;
      currentUsername.textContent = me.username;
      paintInitial(accountAvatar, me.username, me.avatar);

      renderInvitationNotice(users);
      renderNotificationBadge();
      const invites = users.filter(p => p.contact === "incoming").length;
      const contacts = document.querySelector("#contacts-open");
      contacts.title = invites ? "Danh bạ và lời mời (" + invites + ")" : "Danh bạ và lời mời";
      contacts.setAttribute("aria-label", contacts.title);
      groupUsers.replaceChildren();
      for (const user of users.filter((user) => eligibleGroupContact(user) && user.id !== state.currentUserID)) {
        const label = document.createElement("label");
        label.dataset.name = user.username.toLocaleLowerCase("vi-VN");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox"; checkbox.value = user.id; checkbox.checked = selected.has(user.id);
        const name = document.createElement("span"); name.textContent = user.username;
        label.hidden = !label.dataset.name.includes(groupUserSearch.value.trim().toLocaleLowerCase("vi-VN"));
        label.append(checkbox, name); groupUsers.append(label);
      }
      renderSelectedMembers();
      renderPeerList();
      if (state.currentCache) renderMembers(state.currentCache);
    } finally {
      if (state.usersRequest === request) {
        state.usersRequest = null;
        refreshUsersButton.disabled = false;
      }
    }
  })();
  return request.promise;
}
function receivedMessage(message) {
  return message.sender_id !== state.currentUserID;
}
function reconcileThreadSummary(thread) {
  const cache = cacheForThread(thread.id);
  applyThreadClearance(cache,thread.cleared_through);
  const old = cache.summary;
  const rejoined = old && thread.kind === "group" && Number(old.joined_seq) !== Number(thread.joined_seq);
  if (rejoined) {
    cache.lastSearch = null;
    cache.membershipEpoch += 1;
    cache.lastReadSeq = Number(thread.last_read_seq || 0);
    cache.pendingReadSeq = 0;
    cache.readRequest = null;
    cache.members = null;
    cache.membersDirty = true;
  } else if (cache.lastReadSeq > Number(thread.last_read_seq || 0)) {
    // An older summary cannot undo a PUT that already completed.
    if (cache.lastReadSeq < Number(thread.last_seq || 0)) {
      scheduleThreadSummaryRefresh();
      return cache;
    }
    thread.unread_count = 0;
  }
  cache.lastReadSeq = Math.max(cache.lastReadSeq, Number(thread.last_read_seq || 0));
  thread.last_read_seq = cache.lastReadSeq;
  cache.peerLastReadSeq = thread.kind === "direct"
    ? Math.max(cache.peerLastReadSeq, Number(thread.peer_last_read_seq || 0)) : 0;
  cache.summaryBaseSeq = Number(thread.last_seq || 0);
  for (const [seq, message] of cache.eventMessages) {
    if (seq <= cache.summaryBaseSeq) cache.eventMessages.delete(seq);
    else {
      thread.last_seq = Math.max(Number(thread.last_seq || 0), seq);
      if (receivedMessage(message) && seq > cache.lastReadSeq) thread.unread_count += 1;
    }
  }
  cache.summary = thread;
  cache.active = true;
  cache.permissionsPending = false;
  processE2EEMessages(cache);
  return cache;
}
function deactivateGroup(cache) {
  window.MiniHermesGroupCalls?.closeThread?.(cache.threadID);
  if (cache.active) cache.membershipEpoch += 1;
  cache.active = false;
  cache.permissionsPending = false;
  cache.pendingReadSeq = 0;
  cache.members = null;
  if (cache.summary) cache.summary.unread_count = 0;
}
function updateThreadFromMessage(message) {
  const cache = cacheForThread(message.thread_id);
  const recalledAt = cache.recalls.get(message.id || message.message_id);
  if (recalledAt) message = { ...message, content: "", recalled_at: recalledAt };
  if (!cache.summary || (message.content_format === "e2ee_v2" && cache.summary.kind !== "direct")) {
    scheduleThreadSummaryRefresh();
  }
  const seq = Number(message.seq);
  if (!Number.isSafeInteger(seq) || seq <= 0 || seq <= cache.clearedThrough || seq <= cache.summaryBaseSeq || cache.eventMessages.has(seq)) return;
  cache.eventMessages.set(seq, message);
  const thread = cache.summary;
  if (!thread) scheduleThreadSummaryRefresh();
  else {
    thread.last_seq = Math.max(Number(thread.last_seq || 0), seq);
    if (!thread.last_message || seq >= Number(thread.last_message.seq || 0)) {
      thread.last_message = { seq, sender_id: message.sender_id, content: message.content,
        recalled_at: message.recalled_at || null, created_at: message.created_at };
    }
    if (cache.active && receivedMessage(message) && seq > cache.lastReadSeq) thread.unread_count += 1;
  }
  if (message.kind === "system") {
    state.membershipSerial += 1;
    cache.permissionsPending = true;
    cache.membersDirty = true;
    if (state.threadListRequest) state.threadListDirty = true;
    scheduleThreadSummaryRefresh();
    if (state.currentCache === cache) renderThreadHeading();
  }
  renderPeerList();
}
function acceptMessage(message) {
  const cache = cacheForThread(message.thread_id);
  let changed;
  try { changed = mergeMessages(cache, [message]); }
  catch { return { cache, changed: false, conflict: true }; }
  if (cache.messagesLoaded && changed) {
    const seq = Number(message.seq);
    if (seq > cache.syncedSeq + 1) void catchUpConversation(cache, seq);
    else while (cache.messages.has(cache.syncedSeq + 1)) cache.syncedSeq += 1;
  }
  return { cache, changed };
}
function scheduleThreadSummaryRefresh() {
  if (state.threadSummaryTimer !== null) return;
  const sessionVersion = state.sessionVersion, token = state.token;
  state.threadSummaryTimer = setTimeout(() => {
    state.threadSummaryTimer = null;
    if (currentSessionMatches(sessionVersion, token)) void loadThreads();
  }, threadSummaryDebounceMs);
}
async function loadThreads(catchUpCached = false) {
  if (!state.token) return;
  state.threadListCatchup ||= catchUpCached;
  if (state.threadSummaryTimer !== null) clearTimeout(state.threadSummaryTimer);
  state.threadSummaryTimer = null;
  if (state.threadListRequest) {
    state.threadListDirty = true;
    return state.threadListRequest.promise;
  }
  const sessionVersion = state.sessionVersion, token = state.token;
  const request = {};
  state.threadListRequest = request;
  request.promise = (async () => {
    try {
      do {
        state.threadListDirty = false;
        const serial = state.membershipSerial;
        const readSerial = state.readSerial;
        const threads = await apiRequest("/threads");
        // Classify an incoming first message before displaying its conversation.
        if (threads.some(t => t.kind === "direct" && t.last_message?.sender_id &&
            t.last_message.sender_id !== state.currentUserID &&
            !["accepted","incoming"].includes(peerByID(t.peer?.id)?.inbox))) await loadUsers();
        if (!currentSessionMatches(sessionVersion, token)) return;
        // Membership/read changes after GET began invalidate its permissions/counts.
        if (serial !== state.membershipSerial || readSerial !== state.readSerial) {
          state.threadListDirty = true;
          continue;
        }
        const activeIDs = new Set(threads.map((thread) => thread.id));
        for (const thread of threads) {
          const cache = reconcileThreadSummary(thread);
          if (cache.messagesLoaded && (state.threadListCatchup || cache.syncedSeq < Number(thread.last_seq))) {
            void catchUpConversation(cache, Number(thread.last_seq));
          }
        }
        for (const cache of state.threads.values()) {
          if (cache.summary?.kind === "group" && !activeIDs.has(cache.threadID) && !historyWasCleared(cache)) {
            const wasActive = cache.active;
            deactivateGroup(cache);
            // Also recover the removal/leave notice if it happened while offline.
            if (wasActive && cache.messagesLoaded) void catchUpConversation(cache);
          }
        }
        renderPeerList();

        renderThreadHeading();
        const cache = state.currentCache;
        if (cache?.messagesLoaded) renderMessages("preserve");
        if (cache?.summary?.kind === "group" && cache.active && cache.membersDirty && (!membersPanel.hidden || Boolean(cache.members))) {
          void loadMembers(cache);
        }
        state.threadListCatchup = false;
      } while (state.threadListDirty && currentSessionMatches(sessionVersion, token));
    } catch (error) {
      if (currentSessionMatches(sessionVersion, token)) showError(error);
    } finally {
      if (state.threadListRequest === request) state.threadListRequest = null;
    }
  })();
  return request.promise;
}

function displayName(userID, cache = state.currentCache) {
  if (cache?.summary?.kind === "group") {
    const nickname = cache.members?.find(member => member.id === userID)?.nickname;
    if (nickname) return nickname;
  }
  if (userID === state.currentUserID) {
    return state.currentUsername;
  }
  return peerByID(userID)?.username || "Người dùng";
}

function mergeMessages(cache, messages) {
  try {
    const mergeable = [];
    for (const raw of messages) {
      if (Number(raw.seq) <= cache.clearedThrough) continue;
      const message = { ...raw };
      const id = message.id || message.message_id;
      if (message.thread_id !== cache.threadID || [...state.threads.values()].some((other) =>
        other !== cache && other.messageIDs.has(id))) {
        throw new Error("UUID message xuất hiện với thread khác; giữ nguyên nội dung và khóa đã lưu.");
      }
      const recalledAt = message.recalled_at || cache.recalls.get(id);
      if (recalledAt) {
        cache.recalls.set(id, recalledAt);
        message.recalled_at = recalledAt;
        message.content = "";
        const existingSeq = cache.messageIDs.get(id);
        const existing = existingSeq === undefined ? null : cache.messages.get(existingSeq);
        if (existing) {
          existing.recalled_at = recalledAt;
          existing.content = "";
          cache.decryptedViews.delete(id);
          continue;
        }
      }
      mergeable.push(message);
    }
    const edited = mergeable.filter(m => (m.revision || 0) > (cache.messages.get(Number(m.seq))?.revision || 0));
    const changed = MiniHermesRealtime.merge(cache.messages, cache.messageIDs, mergeable);
    for (const message of edited) {
      cache.decryptedViews.delete(message.id);
      cache.decryptJobs.delete(message.id);
    }
    processE2EEMessages(cache);
    if (changed) window.HermesTools?.received(cache,mergeable);
    return changed;
  } catch (error) {
    cache.payloadConflict = true;
    if (state.currentCache === cache) {
      showError(error);
      renderMessages("preserve");
    }
    throw error;
  }
}

function processE2EEMessages(cache, retryErrors = false) {
  const client = state.e2ee;
  for (const message of cache.messages.values()) {
    if (message.kind !== "text") continue;
    if (message.recalled_at || cache.recalls.has(message.id)) {
      cache.decryptedViews.delete(message.id);
      continue;
    }
    if (message.content_format !== "e2ee_v2" && cache.summary?.kind !== "direct") continue;
    if (!cache.summary?.peer?.id) {
      cache.decryptedViews.set(message.id, { status: "pending" });
      scheduleThreadSummaryRefresh();
      continue;
    }
    if (!client?.canRead()) {
      cache.decryptedViews.set(message.id, { status: "pending" });
      continue;
    }
    if (cache.payloadConflict || cache.decryptJobs.has(message.id)) continue;
    const previous = cache.decryptedViews.get(message.id);
    if (previous?.status === "ready" || (previous?.status === "error" && !retryErrors)) continue;
    const snapshot = cacheSnapshot(cache);
    cache.decryptedViews.set(message.id, { status: "pending" });
    const job = client.receive(cache.summary, message).then((view) => {
      if (!membershipSnapshotMatches(snapshot) || state.e2ee !== client || cache.payloadConflict || cache.recalls.has(message.id) || cache.decryptJobs.get(message.id) !== job) return;
      cache.decryptedViews.set(message.id, view);
      if (state.currentCache === cache && cache.messagesLoaded) renderMessages("new");
    }).catch(() => {
      if (membershipSnapshotMatches(snapshot) && state.e2ee === client) {
        if (cache.decryptJobs.get(message.id) !== job || cache.recalls.has(message.id)) return;
        cache.decryptedViews.set(message.id, { status: "error", error: "Không thể khôi phục khóa hoặc giải mã tin nhắn. Hãy thử lại." });
        if (state.currentCache === cache && cache.messagesLoaded) renderMessages("preserve");
      }
    }).finally(() => { if (cache.decryptJobs.get(message.id) === job) cache.decryptJobs.delete(message.id); });
    cache.decryptJobs.set(message.id, job);
  }
}

function sortedMessages(cache) {
  return [...cache.messages.values()].sort((left, right) => left.seq - right.seq);
}

function highestMessageSeq(cache) {
  let highest = 0;
  for (const seq of cache.messages.keys()) {
    highest = Math.max(highest, seq);
  }
  return highest;
}

function atConversationBottom() {
  return historyElement.scrollHeight - historyElement.scrollTop - historyElement.clientHeight <= historyBottomTolerance;
}

async function loadAttachment(descriptor) {
  const token = state.token, sessionVersion = state.sessionVersion;
  const response = await fetch(`/attachments/${encodeURIComponent(descriptor.attachmentId)}/content`, {
    headers: { Authorization: `Bearer ${token}` }, signal: state.sessionAbort.signal,
  });
  if (response.status === 401 && currentSessionMatches(sessionVersion, token)) {
    clearSession();
    if (typeof location.replace === "function") location.replace("/login");
    throw new Error("Phiên đăng nhập đã hết hạn.");
  }
  if (!response.ok) throw new Error(response.status === 403 ? "Bạn không có quyền tải tệp này." : "Không tải được tệp đính kèm.");
  if (!currentSessionMatches(sessionVersion,token)) throw new Error("Phiên đăng nhập đã thay đổi.");
  if (descriptor.algorithm === "none") {
    const blob = await response.blob();
    if (blob.size !== descriptor.sizeBytes) throw new Error("Kích thước tệp không khớp.");
    const type = previewImageTypes.has(descriptor.mimeType) || /^audio\/(webm|ogg|mp4)(;|$)/.test(descriptor.mimeType)
      ? descriptor.mimeType : "application/octet-stream";
    return blob.slice(0,blob.size,type);
  }
  const ciphertext = await response.arrayBuffer();
  if (ciphertext.byteLength !== descriptor.sizeBytes + 16) throw new Error("Kích thước tệp mã hóa không hợp lệ.");
  const key = await crypto.subtle.importKey("raw", base64ToBytes(descriptor.key), { name: "AES-GCM" }, false, ["decrypt"]);
  let plaintext;
  try {
    plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(descriptor.iv), tagLength: 128 }, key, ciphertext);
  } catch {
    throw new Error("Không thể giải mã tệp; dữ liệu hoặc khóa không hợp lệ.");
  }
  if (plaintext.byteLength !== descriptor.sizeBytes) throw new Error("Tệp giải mã không đúng kích thước.");
  return new Blob([plaintext], { type: descriptor.mimeType });
}

async function saveAttachmentToDevice(descriptor, button) {
  if (button.disabled) return;
  const {token, sessionVersion} = state;
  button.disabled = true;
  button.setAttribute("aria-busy","true");
  try {
    const blob = await loadAttachment(descriptor);
    if (!currentSessionMatches(sessionVersion,token)) return;
    const url = URL.createObjectURL(blob);
    setTimeout(() => URL.revokeObjectURL(url),30000);
    const link = document.createElement("a");
    link.href = url;
    link.download = safeAttachmentName(descriptor.name).replace(/[\\/]/g,"_");
    document.body.append(link);
    try { link.click(); } finally { link.remove(); }
  } catch (error) {
    if (currentSessionMatches(sessionVersion,token)) showError(error.message || "Không tải được tệp về thiết bị.");
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

// Automatically preview small album images only as they enter the chat viewport.
// Keep large files and metered connections on explicit download.
const albumObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    albumObserver.unobserve(entry.target);
    if (entry.target.isConnected) void entry.target.previewAlbumImage?.();
  }
}, {root: historyElement}) : null;

function attachmentCard(descriptor, album = false) {
  const button = document.createElement("button");
  const canPreview = previewImageTypes.has(descriptor.mimeType);
  const action = canPreview ? "Xem ảnh" : "Lưu tệp về máy";
  button.type = "button";
  button.className = "attachment-card";
  button.setAttribute("aria-label", `${action} ${descriptor.name}, ${formatBytes(descriptor.sizeBytes)}`);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true"); svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5");
  svg.append(path); button.append(svg);
  const copy = document.createElement("span");
  const name = document.createElement("strong"); name.textContent = descriptor.name;
  const size = document.createElement("small"); size.textContent = `${formatBytes(descriptor.sizeBytes)} · ${action}`;
  copy.append(name, size); button.append(copy);
  if (!canPreview) {
    button.addEventListener("click",() => void saveAttachmentToDevice(descriptor,button));
    return button;
  }

  const card = document.createElement("div");
  card.className = "attachment-image-card";
  const save = document.createElement("button");
  save.type = "button";
  save.className = "attachment-save-button";
  save.textContent = "Lưu ảnh về máy";
  save.addEventListener("click",() => void saveAttachmentToDevice(descriptor,save));
  card.append(button,save);
  let image = null;
  button.setAttribute("aria-expanded","false");
  async function reveal(preload = false) {
    if (button.disabled) return;
    if (preload && image) return;
    if (image && window.HermesTools) { window.HermesTools.preview(image.src,descriptor.name); return; }
    if (image) {
      image.hidden = !image.hidden;
      button.setAttribute("aria-expanded",String(!image.hidden));
      size.textContent = `${formatBytes(descriptor.sizeBytes)} · ${image.hidden ? action : "Ẩn ảnh"}`;
      return;
    }
    button.disabled = true; size.textContent = `${formatBytes(descriptor.sizeBytes)} · Đang tải…`;
    const snapshot = conversationSnapshot();
    try {
      const blob = await loadAttachment(descriptor);
      if (!currentConversationMatches(snapshot) || !button.isConnected) return;
      const url = URL.createObjectURL(blob);
      attachmentObjectURLs.add(url);
      image = document.createElement("img");
      image.className = "attachment-image"; image.src = url; image.alt = descriptor.name; image.decoding = "async";
      if (album) {
        button.prepend(image);
        button.classList.add("has-preview");
        button.title = descriptor.name;
        image.addEventListener("error", () => {
          button.classList.remove("has-preview");
          attachmentObjectURLs.delete(url);
          URL.revokeObjectURL(url);
          image.remove();
          image = null;
          size.textContent = "Không thể xem trước";
          button.setAttribute("aria-expanded","false");
        }, {once:true});
      } else {
        button.before(image);
        image.addEventListener("click",()=>window.HermesTools?.preview(image.src,descriptor.name));
      }
      button.setAttribute("aria-expanded","true");
      size.textContent = `${formatBytes(descriptor.sizeBytes)} · Ẩn ảnh`;
    } catch (error) {
      size.textContent = `${formatBytes(descriptor.sizeBytes)} · Thử lại`;
      if (!preload && currentConversationMatches(snapshot)) showError(error.message || "Không mở được tệp đính kèm.");
    } finally {
      button.disabled = false;
    }
  }
  button.addEventListener("click", () => reveal());
  if (album && albumObserver && descriptor.sizeBytes <= 2 * 1024 * 1024 && !navigator.connection?.saveData) {
    button.previewAlbumImage = () => reveal(true);
  }
  return card;
}

function voiceMessageCard(descriptor, durationMs) {
  const wrapper = document.createElement("div");
  wrapper.className = "voice-message";
  const audio = document.createElement("audio");
  audio.preload = "none";
  const play = document.createElement("button"); play.type = "button"; play.className = "voice-icon-button voice-play";
  play.setAttribute("aria-label", "Phát tin nhắn thoại"); play.append(voiceIcon("m9 6 9 6-9 6Z"));
  const progress = document.createElement("input"); progress.className = "voice-progress"; progress.type = "range"; progress.min = "0"; progress.max = "1000"; progress.value = "0"; progress.setAttribute("aria-label", "Tiến trình tin nhắn thoại");
  const label = document.createElement("small");
  label.textContent = formatDuration(durationMs);
  const speed = document.createElement("button"); speed.type = "button"; speed.className = "voice-speed"; speed.textContent = "1×"; speed.setAttribute("aria-label", "Tốc độ phát 1 lần");
  wrapper.append(audio, play, progress, label, speed);
  let loaded = false;
  const loadAndPlay = async () => {
    stopVoicePlayback();
    const generation = playbackGeneration, snapshot = conversationSnapshot();
    playingVoice = audio;
    try {
      if (loaded) { await audio.play(); return; }
      label.textContent = "Đang tải…";
      const blob = await loadAttachment(descriptor);
      if (generation !== playbackGeneration || !currentConversationMatches(snapshot) ||
          !membershipSnapshotMatches(snapshot) || !wrapper.isConnected) return;
      const url = URL.createObjectURL(blob);
      attachmentObjectURLs.add(url);
      audio.src = url;
      loaded = true;
      label.textContent = formatDuration(durationMs);
      await audio.play();
    } catch (error) {
      if (generation !== playbackGeneration || !currentConversationMatches(snapshot)) return;
      label.textContent = "Thử lại";
      showError(error instanceof Error ? error.message : "Không thể phát tin nhắn thoại.");
    }
  };
  play.addEventListener("click", () => { if (audio.paused) void loadAndPlay(); else audio.pause(); });
  audio.addEventListener("play", () => { play.replaceChildren(voiceIcon("M8 6v12M16 6v12")); play.setAttribute("aria-label", "Dừng tin nhắn thoại"); });
  audio.addEventListener("pause", () => { play.replaceChildren(voiceIcon("m9 6 9 6-9 6Z")); play.setAttribute("aria-label", "Phát tin nhắn thoại"); });
  audio.addEventListener("timeupdate", () => {
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
    progress.value = String(Math.round(audio.currentTime / audio.duration * 1000));
  });
  progress.addEventListener("input", () => { if (Number.isFinite(audio.duration)) audio.currentTime = Number(progress.value) / 1000 * audio.duration; });
  speed.addEventListener("click", () => {
    const next = audio.playbackRate === 1 ? 1.5 : audio.playbackRate === 1.5 ? 2 : 1;
    audio.playbackRate = next; speed.textContent = `${String(next).replace(".", ",")}×`; speed.setAttribute("aria-label", `Tốc độ phát ${next} lần`);
  });
  return wrapper;
}

function applyRecall(change, render = true) {
  const messageID = change.message_id || change.id;
  const threadID = change.thread_id;
  if (!messageID || !threadID || !change.recalled_at) return;
  const cache = cacheForThread(threadID);
  cache.recalls.set(messageID, change.recalled_at);
  const seq = cache.messageIDs.get(messageID);
  const message = seq === undefined ? null : cache.messages.get(seq);
  if (message) {
    message.recalled_at = change.recalled_at;
    message.content = "";
    cache.decryptedViews.delete(messageID);
  }
  if (cache.summary?.last_message && message && Number(cache.summary.last_message.seq) === Number(message.seq)) {
    cache.summary.last_message.content = "";
    cache.summary.last_message.recalled_at = change.recalled_at;
  }
  const changeSeq = Number(change.change_seq || 0);
  if (Number.isSafeInteger(changeSeq)) state.recallCursor = Math.max(state.recallCursor, changeSeq);
  if (state.currentCache === cache) window.HermesTools?.closePreview();
  renderPeerList();
  if (render && state.currentCache === cache && cache.messagesLoaded) renderMessages("preserve");
  if (!message || !cache.summary) scheduleThreadSummaryRefresh();
}

async function recallMessage(message, button) {
  if (!message?.id || message.sender_id !== state.currentUserID || message.recalled_at) return;
  const snapshot = conversationSnapshot();
  const confirmed = await confirmAction({
    title: "Thu hồi tin nhắn?",
    detail: "Những người trong cuộc trò chuyện sẽ không còn xem được nội dung và tệp đính kèm.",
    label: "Thu hồi", danger: true
  });
  if (!confirmed || !currentConversationMatches(snapshot) || snapshot.cache.recalls.has(message.id)) return;
  button.disabled = true;
  try {
    const result = await apiRequest(`/messages/${encodeURIComponent(message.id)}/recall`, { method: "POST" });
    applyRecall(result);
  } catch (error) {
    button.disabled = false;
    showError(error);
  }
}

async function syncRecallChanges() {
  if (!state.token) return;
  if (state.recallSyncRequest) return state.recallSyncRequest;
  const version = state.sessionVersion, token = state.token;
  const request = (async () => {
    try {
      while (currentSessionMatches(version, token)) {
        // A live event can arrive before an older page. Only completed REST pages advance this cursor.
        const after = state.recallSyncedThrough;
        const page = await apiRequest(`/message-changes?after=${after}`);
        if (!currentSessionMatches(version, token)) return;
        const changes = Array.isArray(page.changes) ? page.changes : [];
        const next = Number(page.next_cursor);
        if (!changes.length) break;
        if (!Number.isSafeInteger(next) || next <= after) throw new Error("Mốc đồng bộ thu hồi không hợp lệ.");
        for (const change of changes) applyRecall(change, false);
        state.recallSyncedThrough = next;
        if (changes.length < 100) break;
      }
      if (state.currentCache?.messagesLoaded) renderMessages("preserve");
    } catch (error) {
      if (currentSessionMatches(version, token)) showError(error);
    } finally {
      if (state.recallSyncRequest === request) state.recallSyncRequest = null;
    }
  })();
  state.recallSyncRequest = request;
  return request;
}

function missedCallMedia(cache, message) {
  if (cache.summary?.kind !== "direct" || message.kind !== "system") return null;
  // Match the two canonical history messages written by the call service, including older calls.
  if (message.content === "Cuộc gọi thoại nhỡ") return "audio";
  if (message.content === "Cuộc gọi video nhỡ") return "video";
  return null;
}

function canCallBack(thread) {
  return Boolean(state.token && thread?.kind === "direct" && thread.peer?.id && !unavailable(peerByID(thread.peer.id)));
}

function callBackButton(thread, mediaType) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "call-back-button";
  button.textContent = "Gọi lại";
  button.disabled = !canCallBack(thread);
  button.setAttribute("aria-label", mediaType === "video" ? "Gọi lại bằng video" : "Gọi thoại lại");
  button.addEventListener("click", () => {
    if (canCallBack(thread)) void window.MiniHermesCalls?.start(thread, mediaType);
  });
  return button;
}

function showMissedCallNotice(call) {
  const peerID = call.isCaller ? call.callee_id : call.caller_id;
  const thread = state.threads.get(call.thread_id)?.summary ||
    { id:call.thread_id, kind:"direct", peer:{id:peerID, username:peerByID(peerID)?.username || (call.isCaller ? "" : call.caller_name)} };
  const message = call.isCaller ? "Cuộc gọi không được trả lời." : "Bạn có cuộc gọi nhỡ từ " + threadTitle(thread) + ".";
  showToast(errorElement, message, callBackButton(thread,call.media_type === "video" ? "video" : "audio"));
}

function renderMissedCall(item, cache, message, mediaType) {
  item.classList.add("missed-call-card");
  const icon = document.createElement("span");
  icon.className = "missed-call-icon";
  icon.setAttribute("aria-hidden","true");
  icon.append(voiceIcon(mediaType === "video" ? "M3 6h12v12H3zM15 10l6-4v12l-6-4" :
    "M4 4h4l2 5-3 2a15 15 0 0 0 6 6l2-3 5 2v4c-8 2-18-8-16-16z"));
  const copy = document.createElement("span");
  copy.className = "missed-call-copy";
  const title = document.createElement("strong");
  title.textContent = mediaType === "video" ? "Cuộc gọi video nhỡ" : "Cuộc gọi thoại nhỡ";
  const detail = document.createElement("small");
  const time = new Date(message.created_at).toLocaleTimeString("vi-VN", {hour:"2-digit", minute:"2-digit"});
  detail.textContent = (message.sender_id === state.currentUserID ? "Không có người trả lời" : "Bạn đã bỏ lỡ cuộc gọi") + (time ? " · " + time : "");
  copy.append(title,detail);
  item.append(icon,copy,callBackButton(cache.summary,mediaType));
}

function renderMessages(scrollMode = "preserve") {
  const cache = state.currentCache;
  if (!cache) return;
  const previousHeight = historyElement.scrollHeight;
  const previousTop = historyElement.scrollTop;
  const wasAtBottom = atConversationBottom();
  const messages = sortedMessages(cache);

  // Preserve live players, focus and open menus when a different row changes.
  const oldRows = new Map(), ordered = [];
  for (const el of historyElement.children) if (el.rowID) oldRows.set(el.rowID,el);
  const active = canUseThread(cache);
  const readable = state.e2ee?.canRead();
  const maySend = cache.summary?.kind === "direct" ? canSendE2EE(cache) : canSendPlaintext(cache);
  const day = new Date().toDateString();
  if (messages.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Chưa có tin nhắn nào.";
    ordered.push(empty);
  } else {
    let previousDate = "", previousSender = "", previousKind = "";
    let unreadDivider = false;
    for (const message of messages) {
      const sent = message.sender_id === state.currentUserID;
      const created = new Date(message.created_at);
      const dateKey = created.toLocaleDateString("vi-VN");
      if (dateKey !== previousDate) {
        const divider = document.createElement("div");
        divider.className = "date-divider";
        divider.textContent = created.toDateString() === day ? "Hôm nay" : dateKey;
        ordered.push(divider);
        previousDate = dateKey; previousSender = ""; previousKind = "";
      }
      if (!unreadDivider && !sent && message.seq > cache.lastReadSeq && cache.summary?.unread_count > 0) {
        const line = document.createElement("div");
        line.className = "unread-divider";
        line.textContent = "Tin nhắn chưa đọc";
        ordered.push(line);
        unreadDivider = true;
      }
      const old = oldRows.get(message.id);
      const view = cache.decryptedViews.get(message.id);
      const quote = message.reply_to && replyOriginal(cache,message.reply_to);
      const stamp = JSON.stringify([cache.threadID,cache.membershipEpoch,message.revision, message.recalled_at,cache.recalls.has(message.id),
        view?.status,cache.payloadConflict,readable,active,maySend,cache.summary?.role,cache.searchHighlightSeq===message.seq,
        previousSender,previousKind,displayName(message.sender_id),cache.reactions?.get(message.id),
        quote?.revision,quote?.recalled_at,quote?.id,quote && cache.decryptedViews.get(quote.id)?.status,
        quote && displayName(quote.sender_id)]);
      const receipt = sent && message.kind==="text" && !message.recalled_at && !cache.recalls.has(message.id)
        ? cache.summary?.kind==="direct" && message.seq<=cache.peerLastReadSeq ? " · Đã xem"
          : message.seq<=cache.peerDeliveredSeq ? " · Đã nhận" : " · Đã gửi" : "";
      if (old && old.rowStamp === stamp && message.kind==="text") {
        old.receiptLabel.textContent=old.timeText+receipt;
        ordered.push(old);
        previousSender=message.sender_id;
        previousKind=message.kind;
        if (view?.status==="ready") view.rendered=true;
        continue;
      }
      const item = document.createElement("article");
      item.rowID=message.id;
      item.rowStamp=stamp;
      item.className = `message ${message.kind === "system" ? "system" : sent ? "sent" : "received"}`;
      if (message.kind === "text" && previousKind === "text" && previousSender === message.sender_id) item.classList.add("continued");
      item.dataset.seq = String(message.seq);
      if (cache.searchHighlightSeq === message.seq) {
        item.classList.add("search-highlight");
        item.tabIndex = -1;
      }
      item.dataset.kind = message.kind;
      if (cache.summary?.kind === "group" && !sent && message.kind === "text") item.classList.add("from-member");

      const missedCallType = missedCallMedia(cache, message);
      if (missedCallType) {
        renderMissedCall(item, cache, message, missedCallType);
        ordered.push(item);
        previousKind = message.kind;
        previousSender = "";
        continue;
      }

      if (message.kind === "system" && cache.summary?.kind === "group") {
        item.classList.add("group-activity-message");
        const label = document.createElement("p");
        label.textContent = message.content;
        const time = document.createElement("time");
        time.dateTime = message.created_at;
        time.textContent = created.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
        item.append(label, time);
        ordered.push(item);
        previousKind = message.kind;
        previousSender = "";
        continue;
      }

      const content = document.createElement("p");
      const recalled = Boolean(message.recalled_at || cache.recalls.has(message.id));
      const encrypted = !recalled && message.kind === "text" && (message.content_format === "e2ee_v2" || cache.summary?.kind === "direct");
      const cryptoState = !encrypted ? "plaintext" : cache.payloadConflict ? "error"
        : state.e2ee?.canRead() ? view?.status || "pending" : "pending";
      item.dataset.cryptoState = cryptoState;
      if (encrypted) item.classList.add(cryptoState === "error" ? "crypto-error" : cryptoState === "ready" ? "crypto-ready" : "crypto-pending");
      const decryptedContent = recalled ? (sent ? "Bạn đã thu hồi một tin nhắn" : "Tin nhắn đã được thu hồi") : !encrypted ? message.content : cryptoState === "ready" ? view.plaintext
        : cryptoState === "error" ? "Không thể đọc tin nhắn. Hãy thử lại."
        : "Đang tải tin nhắn...";
      const attachmentMessage = !recalled && message.kind === "text" && (!encrypted || cryptoState === "ready")
        ? parseAttachmentMessage(decryptedContent,!encrypted && cache.summary?.kind === "group") : null;
      const renderedContent = attachmentMessage ? attachmentMessage.text : decryptedContent;
      content.textContent = cache.summary?.kind === "group" ? displayMentions(renderedContent) : renderedContent;
      if (recalled) item.classList.add("recalled");
      if (message.kind === "text" && (!encrypted || cryptoState === "ready") && isEmojiOnly(renderedContent)) {
        content.classList.add("emoji-message");
        if ((scrollMode === "new" || scrollMode === "bottom") && !cache.animatedMessageIDs.has(message.id)) {
          content.classList.add("emoji-message-new");
        }
      }
      cache.animatedMessageIDs.add(message.id);

      const meta = document.createElement("small");
      const time = created.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
      item.receiptLabel=meta;
      item.timeText=time+(message.revision && !recalled ? " · Đã sửa" : "");
      meta.textContent=item.timeText+receipt;
      if (cache.summary?.kind === "group" && !sent && message.kind === "text" &&
          (previousSender !== message.sender_id || previousKind !== "text")) {
        const sender = document.createElement("strong");
        sender.className = "message-sender";
        sender.textContent = displayName(message.sender_id);
        const badge = document.createElement("span");
        badge.className = "avatar sender-initial";
        badge.setAttribute("aria-hidden", "true");
        paintInitial(badge, sender.textContent, peerByID(message.sender_id)?.avatar);
        item.append(badge, sender);
      }
      if (!recalled && message.reply_to) item.append(replyQuote(cache,message.reply_to));
      const poll = !recalled && !encrypted && !attachmentMessage && window.HermesTools?.pollCard(cache, message);
      if (poll) item.append(poll);
      else if (!attachmentMessage || renderedContent) item.append(content);
      if (attachmentMessage) {
        const files = attachmentMessage.attachments;
        const album = files.length > 1 && files.every(file => previewImageTypes.has(file.mimeType));
        const container = album ? document.createElement("div") : item;
        if (album) {
          container.className = "photo-album";
          item.append(container);
        }
        for (const attachment of files) {
          container.append(attachmentMessage.type === "voice"
            ? voiceMessageCard(attachment, attachmentMessage.durationMs) : attachmentCard(attachment, album));
        }
      }
      if (!recalled && !poll) window.HermesTools?.reactions(item,cache,message);
      item.append(meta);
      if (message.kind === "text" && !recalled && canUseThread(cache)) {
        item.append(messageActions(cache,message,sent,attachmentMessage));
      }
      ordered.push(item);
      if (encrypted && cryptoState === "ready") view.rendered = true;
      previousSender = message.sender_id; previousKind = message.kind;
    }
  }

  albumObserver?.disconnect();
  if (historyElement.insertBefore) {
    const keep = new Set(ordered);
    for (const el of [...historyElement.children]) {
      if (keep.has(el)) continue;
      if (playingVoice && el.contains(playingVoice)) stopVoicePlayback();
      for (const media of el.querySelectorAll("audio,img")) {
        if (attachmentObjectURLs.delete(media.src)) URL.revokeObjectURL(media.src);
      }
      el.remove();
    }
    let next=historyElement.firstChild;
    for (const el of ordered) {
      if (next===el) next=next.nextSibling;
      else historyElement.insertBefore(el,next);
    }
  } else historyElement.replaceChildren(...ordered);
  if (albumObserver) {
    for (const button of historyElement.querySelectorAll(".photo-album .attachment-card:not(.has-preview)")) {
      if (button.previewAlbumImage) albumObserver.observe(button);
    }
  }
  if (scrollMode === "initial" || scrollMode === "bottom" || (scrollMode === "new" && wasAtBottom)) {
    historyElement.scrollTop = historyElement.scrollHeight;
  } else if (scrollMode === "older") {
    historyElement.scrollTop = previousTop + historyElement.scrollHeight - previousHeight;
  } else {
    historyElement.scrollTop = previousTop;
  }
  newMessagesButton.hidden = !(scrollMode === "new" && !wasAtBottom);
  loadOlderButton.hidden = cache.nextCursor === null;
  loadOlderButton.disabled = !cache.messagesLoaded || cache.nextCursor === null || Boolean(cache.olderRequest);
  scheduleSearchRefresh();
  refreshSharedContent(cache);
  renderThreadHeading();
  scheduleReadMarker();
}

function pageURL(threadID, beforeSeq = null) {
  const params = new URLSearchParams({ limit: String(messagePageLimit) });
  if (beforeSeq !== null) {
    params.set("before_seq", String(beforeSeq));
  }
  return `/threads/${threadID}/messages?${params}`;
}

async function loadInitialHistory(cache = state.currentCache) {
  if (!cache || !state.token || cache.messagesLoaded) return;
  if (cache.initialHistoryRequest) return cache.initialHistoryRequest.promise;
  const snapshot = cacheSnapshot(cache);
  const request = {};
  cache.initialHistoryRequest = request;
  request.promise = (async () => {
    try {
      const page = await apiRequest(pageURL(snapshot.threadID));
      if (!membershipSnapshotMatches(snapshot)) return;
      const messages = Array.isArray(page.messages) ? page.messages : [];
      mergeMessages(cache, messages);
      cache.nextCursor = page.next_cursor ?? null;
      cache.syncedSeq = messages.reduce((max, message) => Math.max(max, Number(message.seq)), Math.max(0,cache.clearedThrough));
      cache.messagesLoaded = true;
      window.HermesTools?.refresh(cache);
      if (state.currentCache === cache) renderMessages("initial");
      const target = Math.max(highestMessageSeq(cache), Number(cache.summary?.last_seq || 0));
      if (target > cache.syncedSeq) await catchUpConversation(cache, target);
    } catch (error) {
      if (membershipSnapshotMatches(snapshot) && state.currentCache === cache) showError(error);
    } finally {
      if (cache.initialHistoryRequest === request) cache.initialHistoryRequest = null;
    }
  })();
  return request.promise;
}

async function catchUpConversation(cache = state.currentCache, targetSeq = 0) {
  if (!cache || state.threads.get(cache.threadID) !== cache || !cache.messagesLoaded || !state.token) return;
  if (cache.catchupRequest) {
    cache.catchupTargetSeq = Math.max(cache.catchupTargetSeq, targetSeq);
    return cache.catchupRequest.promise;
  }
  const snapshot = cacheSnapshot(cache);
  const request = {};
  cache.catchupRequest = request;
  request.promise = (async () => {
    const baseline = cache.syncedSeq;
    let completed = false;
    try {
      const maxSeq = await MiniHermesRealtime.fetchThroughBoundary(
        async (beforeSeq) => {
          const page = await apiRequest(pageURL(snapshot.threadID, beforeSeq));
          if (!membershipSnapshotMatches(snapshot)) throw new Error("session or membership changed");
          return page;
        }, baseline,
        (messages) => mergeMessages(cache, messages),
      );
      if (!membershipSnapshotMatches(snapshot)) return;
      cache.syncedSeq = Math.max(cache.syncedSeq, maxSeq);
      completed = true;
      if (state.currentCache === cache) renderMessages("new");
    } catch (error) {
      if (membershipSnapshotMatches(snapshot) && state.currentCache === cache) showError(error);
    } finally {
      if (cache.catchupRequest !== request) return;
      cache.catchupRequest = null;
      const nextTarget = cache.catchupTargetSeq;
      cache.catchupTargetSeq = 0;
      // Only a newer event received during this fetch can cause one more pass.
      // The same inaccessible target must never keep a group in a sync loop.
      if (completed && nextTarget > cache.syncedSeq && nextTarget > targetSeq && membershipSnapshotMatches(snapshot)) {
        void catchUpConversation(cache, nextTarget);
      }
    }
  })();
  return request.promise;
}

async function syncCurrentConversation() {
  const cache = state.currentCache;
  if (!cache) {
    return;
  }
  if (!cache.messagesLoaded) {
    await loadInitialHistory(cache);
  } else {
    await catchUpConversation(cache);
  }
}

function stopWebSocket(resetBackoff = true) {
  updatePresence(null);
  clearTypingStatus();
  state.socketGeneration += 1;
  state.socketTicketAbort?.abort();
  state.socketTicketAbort = null;
  clearSocketHealthTimer();
  if (state.reconnectTimer !== null) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
  const socket = state.socket;
  state.socket = null;
  state.socketConnecting = false;
  state.socketLastActivityAt = 0;
  if (resetBackoff) {
    state.reconnectDelay = 1000;
    state.socketSummaryStale = false;
  }
  if (socket) {
    socket.close(1000, "session ended");
  }
}

function clearSocketHealthTimer() {
  if (state.socketHealthTimer !== null) {
    clearTimeout(state.socketHealthTimer);
    state.socketHealthTimer = null;
  }
}

function armSocketTimeout(generation, sessionVersion, token, delay) {
  clearSocketHealthTimer();
  const timer = setTimeout(() => {
    if (state.socketHealthTimer !== timer) {
      return;
    }
    state.socketHealthTimer = null;
    if (generation === state.socketGeneration && currentSessionMatches(sessionVersion, token) &&
        !(document.visibilityState === "hidden" && state.socket?.readyState === WebSocket.OPEN)) {
      restartWebSocket();
    }
  }, delay);
  state.socketHealthTimer = timer;
}

function restartWebSocket(immediate = false) {
  if (!state.token) {
    return;
  }
  stopWebSocket(false);
  state.socketSummaryStale = true;
  if (immediate) {
    void connectWebSocket();
  } else {
    scheduleReconnect(state.socketGeneration, state.sessionVersion, state.token);
  }
}

function ensureWebSocket() {
  if (!state.token || (state.socketConnecting && !state.socket)) {
    return;
  }
  if (!state.socket) {
    if (state.reconnectTimer !== null) {
      return;
    }
    void connectWebSocket();
    return;
  }
  if (state.socket.readyState === 0 && state.socketConnecting) {
    return;
  }
  if (state.socket.readyState === WebSocket.OPEN) {
    // Background tabs can delay both timers and onmessage callbacks. Give a queued
    // heartbeat a chance to arrive before declaring an apparently open socket dead.
    const stale = Date.now() - state.socketLastActivityAt >= websocketHeartbeatTimeoutMs;
    armSocketTimeout(state.socketGeneration, state.sessionVersion, state.token,
      stale ? websocketResumeGraceMs : websocketHeartbeatTimeoutMs);
  } else {
    restartWebSocket();
  }
}

function scheduleReconnect(generation, sessionVersion, token) {
  if (generation !== state.socketGeneration || !currentSessionMatches(sessionVersion, token) ||
      state.reconnectTimer !== null) {
    return;
  }
  const delay = state.reconnectDelay;
  state.reconnectDelay = Math.min(delay * 2, 30000);
  const timer = setTimeout(() => {
    if (state.reconnectTimer !== timer) {
      return;
    }
    state.reconnectTimer = null;
    if (generation === state.socketGeneration && currentSessionMatches(sessionVersion, token)) {
      void connectWebSocket();
    }
  }, delay);
  state.reconnectTimer = timer;
}

function handleSocketMessage(data) {
  let event;
  try {
    event = JSON.parse(data);
  } catch {
    return;
  }
  if (!event || typeof event !== "object") return;
  if (event.type === "presence.snapshot" || event.type === "presence.changed") {
    updatePresence(event);
    return;
  }
  if (event.type === "contacts.changed" && event.recipient_id === state.currentUserID) {
    void refreshContacts(true).catch(showError);
    return;
  }
  if (event.type === "thread.interactions" && event.recipient_id === state.currentUserID) {
    const cache = state.threads.get(event.thread_id);
    if (cache?.messagesLoaded) window.HermesTools?.refresh(cache);
    return;
  }
  if (event.type === "thread.typing") {
    receiveTypingStatus(event);
    return;
  }
  if (event.type?.startsWith("call.")) {
    window.MiniHermesCalls?.handleEvent(event);
    if (event.type === "call.ended") {
      const cache = state.threads.get(event.thread_id);
      if (cache?.messagesLoaded) void catchUpConversation(cache);
      scheduleThreadSummaryRefresh();
    }
    return;
  }
  if (event.type?.startsWith("group-call.")) {
    window.MiniHermesGroupCalls?.handleEvent(event);
    if (event.type === "group-call.ended") {
      const cache = state.threads.get(event.thread_id);
      if (cache?.messagesLoaded) void catchUpConversation(cache);
      scheduleThreadSummaryRefresh();
    }
    return;
  }
  if (event.type === "message.recalled") {
    if (event.recipient_id === state.currentUserID) applyRecall(event);
    return;
  }
  if (event.type === "thread.updated") {
    if (event.recipient_id === state.currentUserID &&
        [event.thread_id, event.recipient_id].every((id) => typeof id === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) &&
          id !== "00000000-0000-0000-0000-000000000000")) {
      scheduleThreadSummaryRefresh();
    }
    return;
  }
  const seq = Number(event.seq);
  if (event.type !== "message.created" || event.recipient_id !== state.currentUserID ||
      typeof event.message_id !== "string" || typeof event.thread_id !== "string" ||
      !Number.isSafeInteger(seq) || seq <= 0) {
    return;
  }
  if (seq <= cacheForThread(event.thread_id).clearedThrough) return;
  clearTypingStatus(event);
  const { cache, changed, conflict } = acceptMessage(event);
  if (!conflict) updateThreadFromMessage(event);
  if (changed && !conflict) window.HermesTools?.notify(cache,event);
  if (state.currentCache === cache) renderThreadHeading();
  if (state.currentCache === cache && cache.messagesLoaded && changed) {
    renderMessages("new");
  }
}

async function connectWebSocket() {
  if (!state.token || state.socket || state.socketConnecting) {
    return;
  }
  const sessionVersion = state.sessionVersion;
  const token = state.token;
  const generation = state.socketGeneration;
  const ticketAbort = new AbortController();
  state.socketTicketAbort = ticketAbort;
  state.socketConnecting = true;
  armSocketTimeout(generation, sessionVersion, token, websocketConnectTimeoutMs);
  try {
    const response = await apiRequest("/auth/ws-ticket", { method: "POST", signal: ticketAbort.signal });
    if (state.socketTicketAbort === ticketAbort) {
      state.socketTicketAbort = null;
    }
    if (generation !== state.socketGeneration || !currentSessionMatches(sessionVersion, token)) {
      return;
    }
    const url = new URL(response.ws_url);
    if (url.protocol !== "ws:" && url.protocol !== "wss:") {
      throw new Error("Địa chỉ WebSocket không hợp lệ.");
    }
    url.searchParams.set("ticket", response.ticket);
    const socket = new WebSocket(url.toString());
    state.socket = socket;
    socket.onopen = () => {
      if (generation !== state.socketGeneration || state.socket !== socket ||
          !currentSessionMatches(sessionVersion, token)) {
        socket.close();
        return;
      }
      state.socketConnecting = false;
      state.socketLastActivityAt = Date.now();
      if (document.visibilityState === "visible") {
        armSocketTimeout(generation, sessionVersion, token, websocketHeartbeatTimeoutMs);
      } else {
        clearSocketHealthTimer();
      }
      showError("");
      void window.MiniHermesCalls?.reconcile();
      void window.MiniHermesGroupCalls?.reconcile();
      void syncRecallChanges();
      if (state.currentCache) window.HermesTools?.refresh(state.currentCache);
      if (state.socketSummaryStale) {
        state.socketSummaryStale = false;
        void loadThreads(true);
        if (state.currentCache && !state.currentCache.messagesLoaded) {
          void loadInitialHistory(state.currentCache);
        }
      } else {
        // The first socket may open after the initial REST page was fetched.
        void syncCurrentConversation();
      }
      void flushReadMarker();
    };
    socket.onmessage = (message) => {
      if (generation === state.socketGeneration && state.socket === socket &&
          currentSessionMatches(sessionVersion, token)) {
        state.socketLastActivityAt = Date.now();
        if (document.visibilityState === "visible") {
          armSocketTimeout(generation, sessionVersion, token, websocketHeartbeatTimeoutMs);
        } else {
          clearSocketHealthTimer();
        }
        handleSocketMessage(message.data);
        if (generation === state.socketGeneration && state.socket === socket) state.reconnectDelay = 1000;
      }
    };
    socket.onerror = () => socket.close();
    socket.onclose = () => {
      if (generation !== state.socketGeneration || state.socket !== socket ||
          !currentSessionMatches(sessionVersion, token)) {
        return;
      }
      clearSocketHealthTimer();
      state.socket = null;
      updatePresence(null);
      clearTypingStatus();
      state.socketConnecting = false;
      state.socketSummaryStale = true;
      scheduleReconnect(generation, sessionVersion, token);
    };
  } catch (error) {
    if (state.socketTicketAbort === ticketAbort) {
      state.socketTicketAbort = null;
    }
    if (generation === state.socketGeneration && currentSessionMatches(sessionVersion, token)) {
      clearSocketHealthTimer();
      state.socketConnecting = false;
      state.socketSummaryStale = true;
      showError(error);
      scheduleReconnect(generation, sessionVersion, token);
    }
  }
}

function loadOlderMessages() {
  const cache = state.currentCache;
  if (!cache?.messagesLoaded || cache.nextCursor === null) return Promise.resolve(false);
  if (cache.olderRequest) return cache.olderRequest.promise;
  const snapshot = cacheSnapshot(cache);
  const request = { beforeSeq: cache.nextCursor };
  cache.olderRequest = request;
  loadOlderButton.disabled = true;

  request.promise = (async () => {
    try {
      const page = await apiRequest(pageURL(snapshot.threadID, request.beforeSeq));
      if (!membershipSnapshotMatches(snapshot)) return false;
      mergeMessages(cache, Array.isArray(page.messages) ? page.messages : []);
      const cursor = Number(page.next_cursor);
      cache.nextCursor = cursor > 0 && cursor < Number(request.beforeSeq) ? cursor : null;
      if (state.currentCache === cache) {
        window.HermesTools?.refresh(cache);
        renderMessages("older");
        showError("");
      }
      return true;
    } catch (error) {
      if (membershipSnapshotMatches(snapshot) && state.currentCache === cache && !threadSearchDialog.open) showError(error);
      return false;
    } finally {
      if (cache.olderRequest === request) {
        cache.olderRequest = null;
        if (state.currentCache === cache) {
          loadOlderButton.hidden = cache.nextCursor === null;
          loadOlderButton.disabled = cache.nextCursor === null;
        }
      }
    }
  })();
  return request.promise;
}

function renderedReadSequence(snapshot) {
  const cache = snapshot.cache;
  if (
    !currentConversationMatches(snapshot) ||
    !membershipSnapshotMatches(snapshot) ||
    document.visibilityState !== "visible" ||
    (threadSearchDialog.open || conversationToolsDialog.open) ||
    chatView.hidden ||
    !cache.messagesLoaded || !canUseThread(cache) || cache.payloadConflict || !atConversationBottom()
  ) {
    return 0;
  }
  // Do not advance past a gap of unread messages that has not been loaded.
  if (cache.nextCursor != null && cache.nextCursor > Math.max(cache.lastReadSeq,cache.clearedThrough,Number(cache.summary.joined_seq || 1)-1)+1) return 0;
  if (cache.summary.kind === "direct") {
    if (!state.e2ee?.canRead()) return 0;
    // System and recalled messages are already safely rendered as local UI text.
    // Only a visible direct text ciphertext must finish decrypting before its
    // sequence can advance the read marker.
    for (const message of cache.messages.values()) {
      if (message.kind !== "text" || message.recalled_at || cache.recalls.has(message.id)) continue;
      const view = cache.decryptedViews.get(message.id);
      if (message.content_format !== "e2ee_v2" || view?.status !== "ready" || !view.rendered) return 0;
    }
  } else if (!canSendPlaintext(cache)) return 0;
  const latest = historyElement.querySelector(".message:last-child");
  if (!latest) return 0;
  const historyRect = historyElement.getBoundingClientRect();
  const messageRect = latest.getBoundingClientRect();
  const visibleTop = Math.max(0, historyRect.top);
  const visibleBottom = Math.min(window.innerHeight, historyRect.bottom);
  if (messageRect.bottom <= visibleTop || messageRect.top >= visibleBottom ||
      messageRect.bottom > visibleBottom + historyBottomTolerance ||
      messageRect.right <= 0 || messageRect.left >= window.innerWidth) return 0;
  const seq = Number(latest.dataset.seq);
  return Number.isSafeInteger(seq) && seq <= cache.syncedSeq && seq >= Number(cache.summary.joined_seq || 1) ? seq : 0;
}

function markConversationRead(snapshot = conversationSnapshot()) {
  const seq = renderedReadSequence(snapshot);
  if (seq <= (snapshot.cache?.lastReadSeq || 0)) return;
  snapshot.cache.pendingReadSeq = Math.max(snapshot.cache.pendingReadSeq, seq);
  void flushReadMarker(snapshot);
}

function scheduleReadMarker() {
  if (state.readFrame !== null) cancelAnimationFrame(state.readFrame);
  const snapshot = conversationSnapshot();
  state.readFrame = requestAnimationFrame(() => {
    state.readFrame = null;
    markConversationRead(snapshot);
  });
}

async function sendE2EEFromForm(retryID = "") {
  const cache = state.currentCache, client = state.e2ee;
  if (!canSendE2EE(cache) || cache.e2eeSending) return;
  const snapshot = conversationSnapshot();
  const content = contentInput.value;
  const replyTo = cache.replyTo;
  const file = selectedAttachmentFile;
  const draftRevision = cache.draftRevision;
  const previous = cache.delivery?.attemptedDraft;
  if (!retryID && cache.delivery?.messageID && previous?.draftRevision === draftRevision &&
      previous?.content === content && previous?.file === file && previous?.replyTo === replyTo) {
    retryID = cache.delivery.messageID;
  }
  const attemptedDraft = retryID ? cache.delivery?.attemptedDraft : {content,file,replyTo,draftRevision};
  let messageID = retryID;
  if (!retryID && !content.trim() && !file) { showError("Hãy nhập tin nhắn hoặc chọn một tệp."); return; }
  cache.draftContent = content;
  cache.e2eeSending = true;
  cache.delivery = {text:"Đang gửi…"};
  updateSendButton();
  showError("");
  try {
    let plaintext = content, attachmentIDs = [];
    if (file && !retryID) {
      let prepared = cache.preparedAttachment;
      if (!prepared || prepared.file !== file || prepared.text !== content) {
        setComposerDelivery(cache,{text:"Đang chuẩn bị tệp…",upload:true});
        const attachments=[];
        for (const selected of filesIn(file)) {
          const encrypted = await encryptAttachment(selected);
          if (!membershipSnapshotMatches(snapshot)) return;
          const uploaded = await uploadComposerAttachment(snapshot,encrypted.blob,"attachment.bin");
          if (!membershipSnapshotMatches(snapshot)) return;
          attachments.push({...encrypted.descriptor,attachmentId:uploaded.attachmentId});
        }
        plaintext = JSON.stringify({ version:1,type:"attachment",text:content.trim(),attachments });
        if ([...plaintext].length > 1000) throw new Error("Hãy rút ngắn chú thích hoặc chia tệp thành nhiều tin.");
        prepared = {file,text:content,plaintext,attachmentIDs:attachments.map(a=>a.attachmentId)};
        cache.preparedAttachment = prepared;
      }
      plaintext = prepared.plaintext;
      attachmentIDs = prepared.attachmentIDs;
    }
    setComposerDelivery(cache,{text:"Đang gửi…"});
    const message = retryID ? (replyOriginal(cache,retryID) || await client.retry(retryID)) :
      await client.send(structuredClone(cache.summary), plaintext, attachmentIDs, replyTo, id => { messageID = id; });
    if (!membershipSnapshotMatches(snapshot) || state.e2ee !== client) return;
    cache.delivery = null;
    const accepted = acceptMessage(message);
    if (!accepted.conflict) updateThreadFromMessage(message);
    const unchangedDraft = attemptedDraft && cache.draftRevision === attemptedDraft.draftRevision &&
      cache.draftContent === attemptedDraft.content && cache.replyTo === attemptedDraft.replyTo &&
      (state.currentCache !== cache || selectedAttachmentFile === attemptedDraft.file);
    if (unchangedDraft) {
      cache.draftContent = "";
      cache.preparedAttachment = null;
      if (cache.replyTo === replyTo) cache.replyTo = "";
    }
    if (state.currentCache === cache) {
      if (unchangedDraft && contentInput.value === content) contentInput.value = "";
      if (unchangedDraft && selectedAttachmentFile === file) clearSelectedAttachment();
      renderMessages(currentConversationMatches(snapshot) ? "bottom" : "new");
    }
  } catch (error) {
    if (membershipSnapshotMatches(snapshot) && state.currentCache === cache && state.e2ee === client) {
      cache.delivery = {text:errorMessage(error),retry:true,messageID,attemptedDraft};
    }
  } finally {
    cache.e2eeSending = false;
    if (cache === state.currentCache && cache.summary?.kind === "direct" && peerByID(cache.summary.peer?.id)?.inbox !== "accepted") void refreshContacts().catch(showError);
    if (state.e2ee === client) renderE2EEPanel();
    if (currentConversationMatches(snapshot)) {
      updateSendButton();
      if (!contentInput.disabled && (document.activeElement === document.body || document.activeElement === sendButton)) {
        contentInput.focus({ preventScroll: true });
      }
    } else if (state.currentCache === cache) updateSendButton();
  }
}

async function sendVoiceDraft() {
  const cache = state.currentCache, client = state.e2ee, draft = voiceDraft;
  const group=canSendPlaintext(cache);
  if (!draft || (!group && !canSendE2EE(cache)) || cache.e2eeSending || cache.pendingSend) return;
  if (!draft.origin || draft.origin.cache !== cache || !membershipSnapshotMatches(draft.origin)) {
    clearVoiceDraft();
    return;
  }
  const replyTo = cache.replyTo;
  const snapshot = conversationSnapshot();
  cache.e2eeSending = true;
  cache.delivery = {text:"Đang gửi…"};
  updateSendButton();
  showError("");
  try {
    let prepared = draft.prepared;
    if (!prepared) {
      setComposerDelivery(cache,{text:"Đang chuẩn bị bản ghi…",upload:true});
      const encrypted = group ? {blob:draft.file,descriptor:{algorithm:"none",name:draft.file.name,
        sizeBytes:draft.file.size,mimeType:draft.file.type}} : await encryptAttachment(draft.file);
      if (!membershipSnapshotMatches(snapshot)) return;
      const uploaded = await uploadComposerAttachment(snapshot,encrypted.blob,"voice-message.bin");
      encrypted.descriptor.attachmentId = uploaded.attachmentId;
      const plaintext = JSON.stringify({ version: 1, type:group ? "group_voice" : "voice", text: "", durationMs: Math.round(draft.durationMs), attachments: [encrypted.descriptor] });
      if ([...plaintext].length > 1000) throw new Error("Thông tin tin nhắn thoại quá dài để gửi an toàn.");
      prepared = { plaintext, attachmentIDs: [uploaded.attachmentId], replyTo };
      draft.prepared = prepared;
    }
    setComposerDelivery(cache,{text:"Đang gửi…"});
    const message = group
      ? await sendMessageWithRetry(snapshot, draft.messageID ||= crypto.randomUUID(),prepared.plaintext,prepared.replyTo,prepared.attachmentIDs)
      : draft.messageID ? (replyOriginal(cache,draft.messageID) || await client.retry(draft.messageID)) :
      await client.send(structuredClone(cache.summary), prepared.plaintext, prepared.attachmentIDs, replyTo,
        id => { draft.messageID = id; });
    if (!membershipSnapshotMatches(snapshot) || state.e2ee !== client) return;
    cache.delivery = null;
    const accepted = acceptMessage(message);
    if (!accepted.conflict) updateThreadFromMessage(message);
    if (cache.replyTo === replyTo) cache.replyTo = "";
    if (voiceDraft === draft) clearVoiceDraft();
    if (state.currentCache === cache) renderMessages(currentConversationMatches(snapshot) ? "bottom" : "new");
  } catch (error) {
    if (membershipSnapshotMatches(snapshot) && state.currentCache === cache && state.e2ee === client) {
      if (group && [400,409,413].includes(error.status)) { draft.prepared=null; draft.messageID=""; }
      cache.delivery = {text:errorMessage(error),retry:true,voice:true};
    }
  } finally {
    cache.e2eeSending = false;
    if (cache === state.currentCache && cache.summary?.kind === "direct" && peerByID(cache.summary.peer?.id)?.inbox !== "accepted") void refreshContacts().catch(showError);
    if (state.e2ee === client) renderE2EEPanel();
    if (state.currentCache === cache) updateSendButton();
  }
}

async function runE2EEAction(work) {
  const client = state.e2ee;
  if (!client) return;
  const sessionVersion = state.sessionVersion, token = state.token;
  showError("");
  try { await work(client); }
  catch (error) { if (currentSessionMatches(sessionVersion, token)) showError(error); }
  finally {
    if (currentSessionMatches(sessionVersion, token) && state.e2ee === client) {
      renderE2EEPanel();
      renderThreadHeading();
      for (const cache of state.threads.values()) processE2EEMessages(cache);
    }
  }
}

async function retryE2EE(client, messageID) {
  const message = await client.retry(messageID);
  if (state.e2ee !== client || !state.token) return;
  const accepted = acceptMessage(message);
  if (!accepted.conflict) updateThreadFromMessage(message);
  if (state.currentCache === accepted.cache) renderMessages("new");
}

e2eeDecryptRetry.addEventListener("click", () => {
  if (state.currentCache) processE2EEMessages(state.currentCache, true);
});

async function flushReadMarker(snapshot = conversationSnapshot()) {
  const cache = snapshot.cache;
  const renderedSeq = renderedReadSequence(snapshot);
  if (!renderedSeq || cache.readRequest || cache.pendingReadSeq <= cache.lastReadSeq) {
    return;
  }

  const target = Math.min(cache.pendingReadSeq, renderedSeq);
  if (target <= cache.lastReadSeq) return;
  cache.pendingReadSeq = 0;
  const request = { ...snapshot, target };
  let completed = false;
  cache.readRequest = request;
  try {
    const response = await apiRequest(`/threads/${snapshot.threadID}/read`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ last_read_seq: target }),
    });
    if (!membershipSnapshotMatches(snapshot) || !canUseThread(cache)) return;

    const previousReadSeq = cache.lastReadSeq;
    cache.lastReadSeq = Math.max(cache.lastReadSeq, Number(response.last_read_seq || 0));
    if (cache.lastReadSeq > previousReadSeq) {
      state.readSerial += 1;
      cache.summary.last_read_seq = cache.lastReadSeq;
      const lastSeq = Number(cache.summary.last_seq);
      const lastSeqKnown = cache.summary.last_seq != null && Number.isSafeInteger(lastSeq) && lastSeq >= 0;
      if (lastSeqKnown && cache.lastReadSeq >= lastSeq) cache.summary.unread_count = 0;
      renderPeerList();
      // Existing GETs must not restore a marker from before this PUT.
      if (state.threadListRequest) state.threadListDirty = true;
      // Decide from the state AFTER the PUT, including events received in flight.
      // PostgreSQL recounts remaining/unknown unread, including unloaded pages.
      const unread = Number(cache.summary.unread_count);
      const unreadKnown = cache.summary.unread_count != null && Number.isSafeInteger(unread) && unread >= 0;
      if (!lastSeqKnown || !unreadKnown || unread > 0 || cache.lastReadSeq > target) void loadThreads();
    }
    completed = true;
  } catch (error) {
    if (membershipSnapshotMatches(snapshot) && canUseThread(cache)) {
      // PUT may have committed despite a lost response; retrying a monotonic marker is safe.
      cache.pendingReadSeq = Math.max(cache.pendingReadSeq, target);
    }
    if (cacheSnapshotMatches(snapshot) && error.status === 403) void loadThreads();
    if (currentConversationMatches(snapshot)) showError(error);
  } finally {
    if (cache.readRequest === request) {
      cache.readRequest = null;
    }
    if (completed && membershipSnapshotMatches(snapshot) && currentConversationMatches(snapshot)) {
      markConversationRead(snapshot);
    } else if (completed && membershipSnapshotMatches(snapshot) && state.currentCache === cache) {
      markConversationRead();
    }
  }
}

async function openThread(threadID) {
  const cache = state.threads.get(threadID);
  if (!cache?.summary) return;
  closeThreadSearch();
  mentionSuggestions.hidden = true;
  if (conversationToolsDialog.open) conversationToolsDialog.close();
  if (groupIdentityDialog.open) groupIdentityDialog.close();
  cache.searchHighlightSeq = null;
  const previousFocus = document.activeElement;
  if (state.currentCache) state.currentCache.draftContent = contentInput.value;
  if (state.threadID !== threadID || state.currentCache !== cache) {
    resetVoiceComposer();
    clearSelectedAttachment();
    revokeAttachmentURLs();
  }
  state.conversationVersion += 1;
  state.threadID = threadID;
  state.currentCache = cache;
  chatView.hidden = false;
  contentInput.value = cache.draftContent;
  fitComposer();
  if (cache.pendingSend?.file && !selectedAttachmentFile) {
    selectedAttachmentFile = cache.pendingSend.file;
    renderAttachmentDraft(selectedAttachmentFile);
  }
  membersPanel.hidden = !wideChat?.matches || !keepInfoOpen;
  memberSearch.value = "";
  if (composeDialog.open) composeDialog.close();
  renderPeerList();
  renderThreadHeading();
  if (compactChat?.matches) backToListButton.focus({ preventScroll:true });
  if (!compactChat?.matches && !contentInput.disabled) contentInput.focus({ preventScroll: true });
  showError("");
  if (cache.messagesLoaded) {
    window.HermesTools?.refresh(cache);
    renderMessages("initial");
  }
  else {
    showHistoryLoading(cache);
    loadOlderButton.hidden = true;
    await loadInitialHistory(cache);
    if (state.currentCache === cache && !cache.messagesLoaded) showHistoryRetry(cache);
  }
  if (state.currentCache === cache) {
    void window.MiniHermesGroupCalls?.observeThread(cache.summary, state.currentUserID);
    void refreshPins(cache);
    if (cache.summary.kind === "group" && (!cache.members || cache.membersDirty)) void loadMembers(cache);
    void flushReadMarker();
    if (!compactChat?.matches && !contentInput.disabled && (document.activeElement === previousFocus || document.activeElement === document.body)) {
      contentInput.focus({ preventScroll: true });
    }
  }
}

async function openDirect(peerID) {
  const cached = directThreadForPeer(peerID);
  if (cached) return openThread(cached.threadID);
  if (!state.e2ee?.canRead()) {
    showError("Đang chuẩn bị cuộc trò chuyện. Vui lòng đợi một chút.");
    return;
  }
  if (state.currentCache) state.currentCache.draftContent = contentInput.value;
  resetVoiceComposer();
  const version = ++state.conversationVersion;
  const sessionVersion = state.sessionVersion, token = state.token;
  state.currentCache = null;
  state.threadID = "";
  renderThreadHeading();
  try {
    let request = state.directRequestsByPeer.get(peerID);
    if (!request) {
      request = apiRequest("/threads/direct", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ peer_id: peerID }) });
      state.directRequestsByPeer.set(peerID, request);
      void request.finally(() => {
        if (state.directRequestsByPeer.get(peerID) === request) state.directRequestsByPeer.delete(peerID);
      }).catch(() => {});
    }
    const thread = await request;
    if (!currentSessionMatches(sessionVersion, token)) return;
    reconcileThreadSummary(thread);
    renderPeerList();
    if (composeDialog.open) composeDialog.close();
    if (version === state.conversationVersion) await openThread(thread.id);
  } catch (error) {
    if (version === state.conversationVersion && currentSessionMatches(sessionVersion, token)) showError(error);
  }
}

function eligibleGroupContact(user) {
  return !unavailable(user) && (user.contact === "friends" || user.inbox === "accepted");
}

const openThreadSearchButton = document.querySelector("#open-thread-search");
const threadSearchDialog = document.querySelector("#thread-search-dialog");
const threadSearchQuery = document.querySelector("#thread-search-query");
const clearThreadSearchButton = document.querySelector("#clear-thread-search");
const threadSearchStatus = document.querySelector("#thread-search-status");
const threadSearchResults = document.querySelector("#thread-search-results");
const threadSearchMore = document.querySelector("#thread-search-more");
const threadSearchExpand = document.querySelector("#thread-search-expand");
const searchPageBudget = 3;
const searchResultPageSize = 20;
let threadSearch = null;

function clearThreadSearch() {
  clearTimeout(threadSearch?.refreshTimer);
  threadSearch = null;
  threadSearchQuery.value = "";
  threadSearchResults.replaceChildren();
  threadSearchStatus.textContent = "";
}

function closeThreadSearch() {
  if (threadSearchDialog.open) threadSearchDialog.close();
  if (threadSearch) clearThreadSearch();
}

function searchIsCurrent(search) {
  return threadSearchDialog.open && threadSearch === search &&
    currentConversationMatches(search.snapshot) && membershipSnapshotMatches(search.snapshot) &&
    canUseThread(search.snapshot.cache);
}

function searchPattern(query) {
  return query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu") : null;
}

function searchableMessageText(cache, message) {
  if (message.kind !== "text" || message.recalled_at || cache.recalls.has(message.id)) return "";
  const encrypted = cache.summary.kind === "direct" || message.content_format === "e2ee_v2";
  let text = message.content;
  if (encrypted) {
    const view = cache.decryptedViews.get(message.id);
    if (cache.payloadConflict || !state.e2ee?.canRead() || view?.status !== "ready") return "";
    text = view.plaintext;
  }
  const attachment = parseAttachmentMessage(text,!encrypted && cache.summary.kind === "group");
  return attachment ? attachment.text : encrypted ? text || "" : displayMentions(text || "");
}

const searchSender = document.querySelector("#search-sender");
const searchKind = document.querySelector("#search-kind");
const searchFrom = document.querySelector("#search-from");
const searchTo = document.querySelector("#search-to");

function activeSearch(search) {
  return Boolean(search.query || searchSender.value || searchKind.value || searchFrom.value || searchTo.value);
}

function localSearchDay(date) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
}

function matchSearchMessage(cache, message, pattern) {
  if (message.kind !== "text" || message.recalled_at || cache.recalls.has(message.id)) return null;
  if ((cache.summary.kind === "direct" || message.content_format === "e2ee_v2") &&
      (cache.payloadConflict || !state.e2ee?.canRead() || cache.decryptedViews.get(message.id)?.status !== "ready")) return null;
  if (searchSender.value && message.sender_id !== searchSender.value) return null;
  if (searchFrom.value || searchTo.value) {
    const day = localSearchDay(new Date(message.created_at));
    if ((searchFrom.value && day < searchFrom.value) || (searchTo.value && day > searchTo.value)) return null;
  }
  const shared = messageSharedContent(cache,message);
  const items = searchKind.value ? shared.filter(item=>item.kind===searchKind.value) : shared;
  if (searchKind.value && !items.length) return null;
  const candidates = [searchableMessageText(cache,message),...items.map(item=>item.title)].filter(Boolean);
  if (!pattern) return {message,content:candidates[0] || "Tin nhắn đính kèm",match:null,items};
  for (const content of candidates) {
    const match = content.match(pattern);
    if (match) return {message,content,match,items};
  }
  return null;
}

function matchingMessages(cache, pattern) {
  return sortedMessages(cache).reverse().map(message=>matchSearchMessage(cache,message,pattern)).filter(Boolean);
}

function refreshSearchSenders(cache) {
  const selected = searchSender.value;
  const ids = new Set([...cache.messages.values()].map(message=>message.sender_id));
  for (const member of cache.members || []) ids.add(member.id);
  if (cache.summary.peer?.id) ids.add(cache.summary.peer.id);
  if (state.currentUserID) ids.add(state.currentUserID);
  ids.delete(undefined);
  const choices = [["","Tất cả"],...[...ids].map(id=>[id,id===state.currentUserID ? "Bạn" : displayName(id,cache)])];
  const options = choices.map(([id,label]) => {
    const option=document.createElement("option");
    option.value=id;option.textContent=label;
    return option;
  });
  searchSender.replaceChildren(...options);
  searchSender.value = ids.has(selected) ? selected : "";
}

function showSearchMessage(search, message) {
  if (!searchIsCurrent(search)) return;
  const cache = search.snapshot.cache;
  const latest = cache.messages.get(message.seq);
  if (!latest || latest.id !== message.id || !matchSearchMessage(cache, latest, searchPattern(search.query))) {
    renderThreadSearch();
    return;
  }
  // Restore only this thread's filters when returning from a result.
  cache.lastSearch = {
    query:search.query, sender:searchSender.value, kind:searchKind.value,
    from:searchFrom.value, to:searchTo.value, limit:search.limit,
    scroll:document.querySelector("#thread-search-body").scrollTop
  };
  closeThreadSearch();
  membersPanel.hidden = true;
  cache.searchHighlightSeq = message.seq;
  renderMessages("preserve");
  const item = [...historyElement.children].find(row => Number(row.dataset.seq) === message.seq);
  item?.focus({ preventScroll: true });
  item?.scrollIntoView({ block: "center" });
}

function searchResultRow(search, result, dayLabel) {
  const { message, content, match, items } = result;
  const item = document.createElement("li");
  if (dayLabel) {
    const day = document.createElement("p");
    day.className = "thread-search-date";
    day.textContent = dayLabel;
    item.append(day);
  }
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.searchMessage = message.id;
  const meta = document.createElement("span");
  meta.className = "thread-search-meta";
  const author = document.createElement("strong");
  author.textContent = message.sender_id === state.currentUserID ? "Bạn" : displayName(message.sender_id);
  const time = document.createElement("time");
  time.dateTime = message.created_at;
  time.textContent = new Date(message.created_at).toLocaleString("vi-VN", {
    hour: "2-digit", minute: "2-digit"
  });
  meta.append(author, time);

  const snippet = document.createElement("span");
  snippet.className = "thread-search-snippet";
  if (match) {
    const start = Math.max(0, match.index - 38);
    const matchEnd = match.index + match[0].length;
    const end = Math.min(content.length, matchEnd + 72);
    const marked = document.createElement("mark");
    marked.textContent = match[0];
    snippet.append((start ? "…" : "") + content.slice(start, match.index), marked,
      content.slice(matchEnd, end) + (end < content.length ? "…" : ""));
  } else snippet.textContent = content.slice(0,140);
  const sender = peerByID(message.sender_id);
  const avatar = document.createElement("span");
  avatar.className = "avatar";
  avatar.setAttribute("aria-hidden", "true");
  paintInitial(avatar, sender?.username || author.textContent, sender?.avatar);

  const copy = document.createElement("span");
  copy.className = "thread-search-copy";
  copy.append(meta, snippet);
  if (items.length) {
    const shared = document.createElement("small");
    shared.className = "search-content-preview";
    shared.textContent = items.slice(0,2).map(item=>item.title).join(" · ");
    copy.append(shared);
  }
  const arrow = document.createElement("span");
  arrow.className = "thread-search-arrow";
  arrow.textContent = "›";
  arrow.setAttribute("aria-hidden", "true");
  button.append(avatar, copy, arrow);
  button.addEventListener("click", () => showSearchMessage(search, message));
  item.append(button);
  return item;
}

function renderThreadSearch() {
  const search = threadSearch;
  if (!search || !searchIsCurrent(search)) return;
  const cache = search.snapshot.cache;
  const pattern = searchPattern(search.query);
  refreshSearchSenders(cache);
  const active = activeSearch(search);
  const invalidDates = searchFrom.value && searchTo.value && searchFrom.value > searchTo.value;
  const matches = active && !invalidDates ? matchingMessages(cache, pattern) : [];
  const focused = document.activeElement?.dataset.searchMessage;
  threadSearchResults.replaceChildren();
  let lastDay = "";
  for (const result of matches.slice(0, search.limit)) {
    const date = new Date(result.message.created_at);
    const day = date.toLocaleDateString("vi-VN", { day: "numeric", month: "long", year: "numeric" });
    const row = searchResultRow(search, result, day === lastDay ? "" : day);
    lastDay = day;
    threadSearchResults.append(row);
    if (focused === result.message.id) row.lastElementChild.focus();
  }
  clearThreadSearchButton.hidden = !threadSearchQuery.value;
  const empty = matches.length === 0;
  document.querySelector("#thread-search-body").classList.toggle("is-empty", empty);
  document.querySelector("#thread-search-empty").hidden = !empty;
  threadSearchResults.hidden = empty;
  const incomplete = !cache.messagesLoaded || cache.nextCursor !== null;
  const encrypted = cache.summary.kind === "direct";
  const decrypting = encrypted && cache.decryptJobs.size > 0;
  const unreadable = encrypted && (!state.e2ee?.canRead() || cache.payloadConflict ||
    [...cache.decryptedViews.values()].some(view => view.status !== "ready"));
  threadSearchMore.hidden = !active || Boolean(invalidDates) || !incomplete;
  threadSearchMore.disabled = search.scanning;
  threadSearchExpand.hidden = matches.length <= search.limit;
  document.querySelector("#thread-search-actions").hidden = threadSearchExpand.hidden && threadSearchMore.hidden;
  threadSearchStatus.textContent = (invalidDates ? "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc." : search.error) ||
    (!active ? "Nhập từ khóa hoặc chọn bộ lọc."
      : search.scanning ? "Đang tìm trong tin nhắn cũ…"
      : decrypting ? "Đang giải mã tin nhắn để tìm kiếm…"
      : (matches.length ? `${matches.length} kết quả` : "Không tìm thấy tin nhắn phù hợp.") +
        (incomplete ? " · Còn tin cũ chưa tìm." : "") +
        (unreadable ? " Một số tin mã hóa chưa đọc được." : ""));
}

function scheduleSearchRefresh() {
  const search = threadSearch;
  if (!search || search.refreshTimer != null) return;
  search.refreshTimer = setTimeout(() => {
    search.refreshTimer = null;
    if (searchIsCurrent(search)) renderThreadSearch();
  }, 90);
}

async function scanOlderForSearch() {
  const search = threadSearch;
  if (!search || !activeSearch(search) || search.scanning || !searchIsCurrent(search) ||
      (searchFrom.value && searchTo.value && searchFrom.value > searchTo.value)) return;
  const cache = search.snapshot.cache;
  const pattern = searchPattern(search.query);
  const previousCount = matchingMessages(cache, pattern).length;
  search.scanning = true;
  search.error = "";
  renderThreadSearch();
  try {
    if (!cache.messagesLoaded) await loadInitialHistory(cache);
    if (!searchIsCurrent(search)) return;
    if (!cache.messagesLoaded) {
      search.error = "Chưa tải được lịch sử. Hãy thử tìm lại.";
      return;
    }
    for (let i = 0; i < searchPageBudget && cache.nextCursor !== null; i++) {
      if (!await loadOlderMessages()) {
        search.error = "Chưa tải được tin cũ. Hãy thử lại.";
        break;
      }
      if (!searchIsCurrent(search)) return;
      await Promise.allSettled(cache.decryptJobs.values());
      if (!searchIsCurrent(search) || matchingMessages(cache, pattern).length > previousCount) break;
    }
  } finally {
    search.scanning = false;
    if (searchIsCurrent(search)) renderThreadSearch();
  }
}

openThreadSearchButton.addEventListener("click", () => {
  const snapshot = conversationSnapshot();
  if (!canUseThread(snapshot.cache) || threadSearchDialog.open) return;
  clearThreadSearch();
  const previous = snapshot.cache.lastSearch;
  snapshot.cache.lastSearch = null;
  refreshSearchSenders(snapshot.cache);
  searchSender.value = previous?.sender || "";
  searchKind.value = previous?.kind || "";
  searchFrom.value = previous?.from || "";
  searchTo.value = previous?.to || "";
  threadSearchQuery.value = previous?.query || "";
  threadSearch = { snapshot, query: threadSearchQuery.value, limit: previous?.limit || searchResultPageSize, scanning: false, error: "", refreshTimer: null };
  const thread = snapshot.cache.summary;
  const title = threadTitle(thread);
  document.querySelector("#thread-search-name").textContent = title;
  const avatar = document.querySelector("#thread-search-avatar");
  paintInitial(avatar, title, thread.kind === "direct" ? peerByID(thread.peer?.id)?.avatar : "");

  threadSearchDialog.showModal();
  renderThreadSearch();
  document.querySelector("#thread-search-body").scrollTop = previous?.scroll || 0;
});
document.querySelector("#close-thread-search").addEventListener("click", closeThreadSearch);
threadSearchQuery.addEventListener("keydown", event => {
  if (event.key === "Escape" && !event.isComposing) {
    event.preventDefault();
    closeThreadSearch();
  }
});
threadSearchDialog.addEventListener("close", () => {
  if (!threadSearchDialog.open) clearThreadSearch();
});
function updateThreadSearchQuery() {
  if (!threadSearch) return;
  clearTimeout(threadSearch.refreshTimer);
  threadSearch = { snapshot: threadSearch.snapshot, query: threadSearchQuery.value.trim(), limit: searchResultPageSize,
    scanning: false, error: "", refreshTimer: null };
  document.querySelector("#thread-search-body").scrollTop = 0;
  renderThreadSearch();
}
threadSearchQuery.addEventListener("input", updateThreadSearchQuery);
for (const filter of [searchSender,searchKind,searchFrom,searchTo]) filter.addEventListener("change",updateThreadSearchQuery);
clearThreadSearchButton.addEventListener("click", () => {
  threadSearchQuery.value = "";
  threadSearchQuery.focus();
  updateThreadSearchQuery();
});
document.querySelector("#thread-search-form").addEventListener("submit", event => {
  event.preventDefault();
  void scanOlderForSearch();
});
threadSearchMore.addEventListener("click", () => void scanOlderForSearch());
threadSearchExpand.addEventListener("click", () => {
  if (!threadSearch) return;
  threadSearch.limit += searchResultPageSize;
  renderThreadSearch();
});

const memberSearch = document.querySelector("#member-search");
const memberDialog = document.querySelector("#member-actions");
const memberChoices = document.querySelector("#member-action-choices");
const memberConfirmation = document.querySelector("#member-confirm-message");
const memberConfirm = document.querySelector("#member-confirm");
const memberCancel = document.querySelector("#member-cancel");
let selectedMember = null;

function memberRole(member) {
  return member.role === "admin" ? "Quản trị viên" : "Thành viên";
}

function openMemberActions(cache, member) {
  selectedMember = { cache, id: member.id, name: member.username, action: "" };
  document.querySelector("#selected-member-name").textContent = member.nickname || member.username;
  document.querySelector("#selected-member-role").textContent = memberRole(member);
  const avatar = document.querySelector("#selected-member-avatar");
  paintInitial(avatar, member.username, peerByID(member.id)?.avatar);

  memberChoices.hidden = false;
  memberConfirm.hidden = true;
  memberConfirmation.hidden = true;
  memberCancel.textContent = "Đóng";
  memberDialog.showModal();
}

function confirmMemberAction(action) {
  if (!selectedMember) return;
  selectedMember.action = action;
  const transfer = action === "transfer";
  memberChoices.hidden = true;
  memberConfirmation.hidden = false;
  memberConfirmation.textContent = transfer
    ? `Chuyển quyền quản trị cho ${selectedMember.name}? Bạn sẽ trở thành thành viên thường.`
    : `Xóa ${selectedMember.name} khỏi nhóm? Người này sẽ không thể gửi thêm tin nhắn trong nhóm.`;
  memberCancel.textContent = "Hủy";
  memberConfirm.textContent = transfer ? "Chuyển quyền" : "Xóa khỏi nhóm";
  memberConfirm.classList.toggle("member-destructive", !transfer);
  memberConfirm.hidden = false;
  memberCancel.focus();
}

document.querySelector("#member-transfer").addEventListener("click", () => confirmMemberAction("transfer"));
document.querySelector("#member-remove").addEventListener("click", () => confirmMemberAction("remove"));
memberCancel.addEventListener("click", () => memberDialog.close());
memberConfirm.addEventListener("click", () => {
  const selection = selectedMember;
  memberDialog.close();
  if (selection?.action && selection.cache === state.currentCache &&
      selection.cache.members?.some(member => member.id === selection.id)) {
    void changeMembership(selection.cache, selection.action, selection.id);
  }
});
memberDialog.addEventListener("close", () => {
  if (selectedMember?.cache === state.currentCache && !membersPanel.hidden) {
    const trigger = [...memberList.querySelectorAll("button[data-member]")].find(button => button.dataset.member === selectedMember.id);
    (trigger || memberSearch).focus();
  }
  selectedMember = null;
});
memberSearch.addEventListener("input", () => {
  if (state.currentCache) renderMembers(state.currentCache);
});

function renderMembers(cache) {
  if (state.currentCache !== cache || membersPanel.hidden || cache.summary.kind !== "group") return;
  const query = memberSearch.value.trim().toLocaleLowerCase("vi-VN");
  const members = cache.members || [];
  const matches = members.filter(member => [member.username,member.nickname || ""].some(name => name.toLocaleLowerCase("vi-VN").includes(query)));
  const admin = canUseThread(cache) && cache.summary.role === "admin";
  if (memberDialog.open && (!admin || !members.some(member => member.id === selectedMember?.id))) memberDialog.close();
  document.querySelector("#member-count").textContent = cache.members ? String(members.length) : "";
  const empty = document.querySelector("#member-empty");
  empty.hidden = matches.length !== 0;
  empty.textContent = cache.members ? "Không tìm thấy thành viên phù hợp." : "Danh sách thành viên chưa sẵn sàng.";
  const focusedMember = document.activeElement?.dataset.member;
  memberList.replaceChildren();
  for (const member of matches) {
    const item = document.createElement("li");
    const canManage = admin && member.id !== state.currentUserID;
    const row = document.createElement(canManage ? "button" : "div");
    row.className = "group-member-row";
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    paintInitial(avatar, member.username, peerByID(member.id)?.avatar);

    const label = document.createElement("span");
    label.className = "group-member-name";
    const name = member.nickname || member.username;
    label.textContent = member.id === state.currentUserID ? `${name} (Bạn)` : name;
    const role = document.createElement("small");
    role.textContent = member.nickname ? `${member.username} · ${memberRole(member)}` : memberRole(member);
    label.append(role);
    row.append(avatar, label);
    if (canManage) {
      row.type = "button";
      row.dataset.member = member.id;
      row.disabled = Boolean(cache.memberMutation);
      row.setAttribute("aria-label", "Quản lý " + member.username);
      row.setAttribute("aria-haspopup", "dialog");
      row.addEventListener("click", () => openMemberActions(cache, member));
      const dots = document.createElement("span");
      dots.className = "group-member-trigger";
      dots.textContent = "⋯";
      dots.setAttribute("aria-hidden", "true");
      row.append(dots);
    }
    item.append(row);
    memberList.append(item);
    if (focusedMember === member.id && canManage && !row.disabled) row.focus();
  }
  const dissolve = document.querySelector("#dissolve-group");
  dissolve.hidden = !admin;
  dissolve.disabled = Boolean(cache.memberMutation);
  openAddMember.hidden = !admin;
  openAddMember.disabled = !cache.members || Boolean(cache.memberMutation);
  if (addMemberDialog.open) {
    if (!admin) addMemberDialog.close();
    else renderInviteOptions(cache);
  }
  leaveButton.disabled = !canUseThread(cache) || Boolean(cache.memberMutation);
}
function renderConversationInfo(cache = state.currentCache) {
  if (!cache?.summary || membersPanel.hidden) return;
  const thread = cache.summary;
  const title = threadTitle(thread);
  const person = peerByID(thread.peer?.id);
  paintInitial(infoAvatar, title, thread.kind === "direct" ? person?.avatar : "");

  const actions = document.querySelector("#info-contact-actions");
  actions.replaceChildren();
  contactActions(actions,person,true);
  infoTitle.textContent = title;
  infoDescription.textContent = thread.kind === "group"
    ? `${thread.member_count} thành viên · ${thread.role === "admin" ? "Bạn là quản trị viên" : "Bạn là thành viên"}`
    : "Tin nhắn và tệp được mã hóa đầu cuối";
  openThreadSearchButton.disabled = !canUseThread(cache);
  renderConversationTools(cache);
  groupManagement.hidden = thread.kind !== "group";
  document.querySelector("#group-danger-actions").hidden = groupManagement.hidden;
  if (thread.kind === "group") renderMembers(cache);
}
async function loadMembers(cache = state.currentCache) {
  if (!cache?.active || cache.summary?.kind !== "group") return;
  if (cache.membersRequest) return cache.membersRequest;
  const snapshot = cacheSnapshot(cache), serial = state.membershipSerial;
  const request = (async () => {
    try {
      const members = await apiRequest(`/threads/${cache.threadID}/members`);
      if (!membershipSnapshotMatches(snapshot) || !cache.active || serial !== state.membershipSerial) return;
      const nicknames = (list) => JSON.stringify((list || []).filter(member => member.nickname)
        .map(member => [member.id,member.nickname]));
      const namesChanged = nicknames(cache.members) !== nicknames(members);
      cache.members = members;
      cache.membersDirty = false;
      if (namesChanged && state.currentCache === cache && cache.messagesLoaded) renderMessages("preserve");
      renderMembers(cache);
    } catch (error) {
      if (!cacheSnapshotMatches(snapshot)) return;
      if (error.status === 403) void loadThreads();
      if (state.currentCache === cache) showError(error);
    } finally {
      if (cache.membersRequest === request) cache.membersRequest = null;
      if (cacheSnapshotMatches(snapshot) && cache.active && cache.membersDirty &&
          (serial !== state.membershipSerial || !membershipSnapshotMatches(snapshot)) &&
          state.currentCache === cache) {
        void loadMembers(cache);
      }
    }
  })();
  cache.membersRequest = request;
  return request;
}
async function changeMembership(cache, action, userID = "") {
  if (!canUseThread(cache) || cache.memberMutation || (action !== "leave" && cache.summary.role !== "admin")) return;
  const snapshot = cacheSnapshot(cache);
  const request = {};
  cache.memberMutation = request;
  renderMembers(cache);
  const path = action === "transfer" ? `/threads/${cache.threadID}/admin/${userID}`
    : action === "dissolve" ? `/threads/${cache.threadID}/group`
    : action === "leave" ? `/threads/${cache.threadID}/leave`
    : `/threads/${cache.threadID}/members${action === "remove" ? `/${userID}` : ""}`;
  try {
    const message = await apiRequest(path, { method: ["remove","dissolve"].includes(action) ? "DELETE" : "POST",
      headers: { "Content-Type": "application/json" },
      ...(action === "add" ? { body: JSON.stringify({ user_id: userID }) } : {}) });
    if (!cacheSnapshotMatches(snapshot)) return;
    const accepted = acceptMessage(message);
    if (!accepted.conflict) updateThreadFromMessage(message);
    if (state.currentCache === cache) renderMessages("new");
  } catch (error) {
    if (!cacheSnapshotMatches(snapshot)) return;
    if (error.status === 503 && error.details?.thread_id) {
      showNotice("Thay đổi đã được lưu. Đang cập nhật nhóm...");
      void catchUpConversation(cache, Number(error.details.seq || 0));
    } else if (state.currentCache === cache) showError(error);
  } finally {
    if (cache.memberMutation === request) cache.memberMutation = null;
    if (cacheSnapshotMatches(snapshot)) {
      state.membershipSerial += 1;
      cache.permissionsPending = true;
      cache.membersDirty = true;
      state.threadListDirty = true;
      if (state.currentCache === cache) { renderThreadHeading(); renderMembers(cache); }
      await loadThreads();
      if (cacheSnapshotMatches(snapshot) && cache.active && state.currentCache === cache && !membersPanel.hidden) await loadMembers(cache);
    }
  }
}
async function recoverCreatedGroup(creation) {
  const sessionVersion = state.sessionVersion, token = state.token;
  await loadThreads();
  if (!currentSessionMatches(sessionVersion, token) || state.groupCreation !== creation) return;
  if (creation.threadID && state.threads.get(creation.threadID)?.active) {
    state.groupCreation = null;
    createGroupButton.disabled = false;
    recoverGroupButton.hidden = true;
    groupForm.reset();
    if (creation.conversationVersion === state.conversationVersion) await openThread(creation.threadID);
    if (currentSessionMatches(sessionVersion, token)) showNotice("Đã mở nhóm.");
  } else {
    showNotice(creation.threadID
      ? "Nhóm đã được lưu. Bấm Mở lại nhóm đã tạo để thử lại."
      : "Chưa xác nhận kết quả tạo nhóm. Hãy kiểm tra danh sách nhóm trước khi tải lại trang và tạo nhóm khác.");
    recoverGroupButton.hidden = false;
  }
}

function openComposeDialog(mode = "direct") {
  setComposeMode(mode);
  if (!composeDialog.open) composeDialog.showModal();
  requestAnimationFrame(() => (mode === "group" ? groupForm.elements.name : peopleSearch).focus());
}
function setComposeMode(mode) {
  const group = mode === "group";
  directTab.setAttribute("aria-selected", String(!group));
  groupTab.setAttribute("aria-selected", String(group));
  directComposePanel.hidden = group;
  groupForm.hidden = !group;
}
function renderSelectedMembers() {
  selectedMembers.replaceChildren();
  const checked = groupUsers.querySelectorAll("input:checked");
  document.querySelector("#group-total").textContent = (checked.length + 1) + "/100 · gồm cả bạn";
  for (const option of groupUsers.querySelectorAll("input")) option.disabled = !option.checked && checked.length >= 99;
  for (const checkbox of checked) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "member-chip";
    chip.textContent = `${checkbox.nextElementSibling?.textContent || "Thành viên"} ×`;
    chip.setAttribute("aria-label", `Bỏ chọn ${checkbox.nextElementSibling?.textContent || "thành viên"}`);
    chip.addEventListener("click", () => { checkbox.checked = false; renderSelectedMembers(); });
    selectedMembers.append(chip);
  }
}

newConversationButton.addEventListener("click", () => openComposeDialog("direct"));
emptyNewConversation.addEventListener("click", () => openComposeDialog("direct"));
closeComposeDialog.addEventListener("click", () => composeDialog.close());
directTab.addEventListener("click", () => setComposeMode("direct"));
groupTab.addEventListener("click", () => setComposeMode("group"));
composeDialog.addEventListener("click", (event) => {
  if (event.target === composeDialog) composeDialog.close();
});
wideChat?.addEventListener?.("change", () => {
  membersPanel.hidden = !wideChat.matches || !keepInfoOpen || !state.currentCache?.active;
  renderThreadHeading();
});
compactChat?.addEventListener?.("change", event => {
  if (!event.matches && state.token && logoutButton.hidden === false) chatView.hidden = false;
});
document.querySelector("#nav-chats").addEventListener("click", () => {
  conversationSearch.value = state.conversationSearch = "";
  conversationFilters.querySelector('[data-filter="all"]').click();
  conversationSearch.focus();
});
conversationSearch.addEventListener("input", () => {
  state.conversationSearch = conversationSearch.value.trim();
  renderPeerList();
});
conversationFilters.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-filter]");
  if (!button) return;
  state.conversationFilter = button.dataset.filter;
  for (const item of conversationFilters.querySelectorAll("button")) {
    const active = item === button;
    item.classList.toggle("active", active);
    item.setAttribute("aria-pressed", String(active));
  }
  renderPeerList();
});
for (const [search, list] of [[peopleSearch, peerList], [conversationSearch, directThreadList]]) {
  search.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.repeat) return;
    event.preventDefault();
    list.querySelector(".person-option:not([hidden]):enabled, .conversation-item:not([hidden]):enabled")?.click();
  });
}
peopleSearch.addEventListener("input", () => {
  const query = peopleSearch.value.trim().toLocaleLowerCase("vi-VN");
  for (const option of peerList.querySelectorAll(".person-option")) option.hidden = Boolean(query) && !option.dataset.name.includes(query);
  document.querySelector("#people-empty").hidden = Boolean(peerList.querySelector(".person-option:not([hidden])"));
});
groupUserSearch.addEventListener("input", () => {
  const query = groupUserSearch.value.trim().toLocaleLowerCase("vi-VN");
  for (const option of groupUsers.querySelectorAll("label")) option.hidden = Boolean(query) && !option.dataset.name.includes(query);
});
groupUsers.addEventListener("change", renderSelectedMembers);
function closeConversationInfo() {
  if (wideChat?.matches) keepInfoOpen = false;
  membersPanel.hidden = true;
  membersButton.setAttribute("aria-expanded","false");
  membersButton.focus();
}
closeInfoButton.addEventListener("click", closeConversationInfo);
membersPanel.addEventListener("keydown", event => {
  if (event.key === "Escape") closeConversationInfo();
});
callButton.addEventListener("click", () => window.MiniHermesGroupCalls?.start(state.currentCache?.summary, "audio", state.currentUserID));
videoCallButton.addEventListener("click", () => window.MiniHermesGroupCalls?.start(state.currentCache?.summary, "video", state.currentUserID));
newMessagesButton.addEventListener("click", () => {
  historyElement.scrollTop = historyElement.scrollHeight;
  newMessagesButton.hidden = true;
  scheduleReadMarker();
});
backToListButton.addEventListener("click", () => {
  resetVoiceComposer();
  membersPanel.hidden = true;
  chatView.hidden = true;
  directThreadList.querySelector(".conversation-item.active")?.focus({preventScroll:true});
});

groupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.groupCreation || !state.token) return;
  const sessionVersion = state.sessionVersion, token = state.token;
  const creation = { threadID: "", conversationVersion: state.conversationVersion };
  state.groupCreation = creation;
  createGroupButton.disabled = true;
  showError(""); showNotice("");
  const memberIDs = [...groupUsers.querySelectorAll("input:checked")].map((input) => input.value);
  try {
    const thread = await apiRequest("/threads/group", { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: groupForm.elements.name.value, member_ids: memberIDs }) });
    if (!currentSessionMatches(sessionVersion, token)) return;
    state.membershipSerial += 1;
    reconcileThreadSummary(thread);
    state.groupCreation = null;
    createGroupButton.disabled = false;
    groupForm.reset();
    renderSelectedMembers();
    renderPeerList();
    if (composeDialog.open) composeDialog.close();
    if (creation.conversationVersion === state.conversationVersion) await openThread(thread.id);
  } catch (error) {
    if (!currentSessionMatches(sessionVersion, token)) return;
    if (error.status === undefined || error.status >= 500) {
      creation.threadID = error.details?.thread_id || "";
      state.membershipSerial += 1;
      state.threadListDirty = true;
      await recoverCreatedGroup(creation);
    } else {
      state.groupCreation = null;
      createGroupButton.disabled = false;
      showError(error);
    }
  }
});
recoverGroupButton.addEventListener("click", () => {
  if (state.groupCreation) {
    state.groupCreation.conversationVersion = state.conversationVersion;
    void recoverCreatedGroup(state.groupCreation);
  }
});
peerName.addEventListener("click", () => membersButton.click());
membersButton.addEventListener("click", () => {
  const cache = state.currentCache;
  if (!cache?.active) return;
  membersPanel.hidden = !membersPanel.hidden;
  if (wideChat?.matches) keepInfoOpen = !membersPanel.hidden;
  membersButton.setAttribute("aria-expanded",String(!membersPanel.hidden));
  if (!membersPanel.hidden) memberSearch.value = "";
  if (!membersPanel.hidden) {
    renderConversationInfo(cache);
    closeInfoButton.focus();
    if (cache.summary?.kind === "group" && (!cache.members || cache.membersDirty)) void loadMembers(cache);
  }
});
function renderInviteOptions(cache) {
  const query = inviteSearch.value.trim().toLocaleLowerCase("vi-VN");
  const members = new Set((cache.members || []).map(member => member.id));
  const people = state.users.filter(user => user.id !== state.currentUserID && eligibleGroupContact(user) &&
    !members.has(user.id) && user.username.toLocaleLowerCase("vi-VN").includes(query));
  if (!people.some(user => user.id === inviteSelection)) inviteSelection = "";
  const focusedUser = document.activeElement?.dataset.invitee;
  inviteList.replaceChildren();
  addMemberButton.disabled = !inviteSelection;
  for (const user of people) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "invite-option group-member-row";
    row.dataset.invitee = user.id;
    row.setAttribute("aria-pressed", String(user.id === inviteSelection));
    const avatar = document.createElement("span");
    avatar.className = "avatar"; paintInitial(avatar, user.username, user.avatar);

    const label = document.createElement("span");
    label.className = "group-member-name"; label.textContent = user.username;
    const check = document.createElement("span");
    check.className = "invite-check";
    check.textContent = "✓";
    check.setAttribute("aria-hidden", "true");
    row.append(avatar, label, check);
    row.addEventListener("click", () => {
      inviteSelection = user.id;
      for (const option of inviteList.children) {
        option.setAttribute("aria-pressed", String(option === row));
      }
      addMemberButton.disabled = false;
    });
    inviteList.append(row);
    if (focusedUser === user.id) row.focus();
  }
  const hint = document.querySelector("#group-invite-hint");
  hint.hidden = people.length > 0;
  hint.textContent = query ? "Không tìm thấy liên hệ phù hợp." : "Chưa có liên hệ nào đủ điều kiện để thêm.";
}

openAddMember.addEventListener("click", () => {
  const cache = state.currentCache;
  if (!canUseThread(cache) || cache.summary.role !== "admin" || !cache.members || cache.memberMutation) return;
  inviteSelection = "";
  inviteSearch.value = "";
  renderInviteOptions(cache);
  addMemberDialog.showModal();
});
inviteSearch.addEventListener("input", () => renderInviteOptions(state.currentCache));
document.querySelector("#cancel-add-member").addEventListener("click", () => addMemberDialog.close());
addMemberForm.addEventListener("submit", event => {
  event.preventDefault();
  if (!inviteSelection || addMemberButton.disabled || !state.currentCache) return;
  addMemberDialog.close();
  void changeMembership(state.currentCache, "add", inviteSelection);
});
document.querySelector("#dissolve-group").addEventListener("click", async () => {
  const snapshot = conversationSnapshot();
  if (!canUseThread(snapshot.cache) || snapshot.cache.summary.role !== "admin") return;
  const confirmed = await confirmAction({
    title: "Giải tán nhóm?",
    detail: `Tất cả thành viên của nhóm “${threadTitle(snapshot.cache.summary)}” sẽ rời nhóm và không thể gửi thêm tin nhắn.`,
    label: "Giải tán nhóm", danger: true
  });
  if (confirmed && currentConversationMatches(snapshot)) void changeMembership(snapshot.cache, "dissolve");
});
leaveButton.addEventListener("click", () => {
  if (state.currentCache) void changeMembership(state.currentCache, "leave");
});

function setAuthBusy(busy) {
  state.authBusy = busy;
  registerButton.disabled = busy;
  loginButton.disabled = busy;
}
function readSessionValue(key) {
  try { return sessionStorage.getItem(key) || ""; } catch (_) { return ""; }
}
function cacheSession() {
  try {
    sessionStorage.setItem(sessionTokenKey, state.token);
    sessionStorage.setItem(sessionUsernameKey, state.currentUsername);
    sessionStorage.setItem(sessionVaultKey, state.vaultKey);
    sessionStorage.setItem(sessionVaultUserKey, state.currentUserID);
  } catch (_) { /* A fresh login can always restore account and epoch keys from the server. */ }
}
async function restoreAuthenticatedSession() {
  const version = state.sessionVersion, token = state.token;
  await loadUsers();
  if (!currentSessionMatches(version, token)) return;
  let e2eeWarning = "";
  try { await startE2EE(); }
  catch (_) { e2eeWarning = "Không thể mở khóa mã hóa. Tin nhắn E2EE có thể không đọc hoặc gửi được; hãy giữ thiết bị còn đăng nhập và mật khẩu cũ nếu có."; }
  if (!currentSessionMatches(version, token)) return;
  cacheSession();
  showChatView();
  showNotice(e2eeWarning);
  await loadThreads();
  await refreshNotifications();
  if (currentSessionMatches(version, token)) void connectWebSocket();
}
async function finishLogin(username, credential, expectedVersion) {
  const response = await apiRequest("/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, auth_credential: credential.auth_credential }),
  }, false);
  if (expectedVersion !== state.sessionVersion) return;
  const userID = decodeSubject(response.access_token);
  if (!userID || response.user_id !== userID || !MiniHermesE2EEClient.validKey(credential.vault_key)) {
    throw new Error("Thông tin đăng nhập không hợp lệ.");
  }
  if (response.wrapped_vault_key) {
    try { credential = { ...credential, vault_key: await MiniHermesVaultKeyWrap.unwrap(userID, credential.vault_key, response.wrapped_vault_key) }; }
    catch (_) { /* The old vault may be inaccessible following a Gmail reset. */ }
  }
  clearSession();
  state.token = response.access_token;
  state.currentUserID = userID;
  state.currentUsername = username;
  state.vaultKey = credential.vault_key;
  const version = state.sessionVersion, token = state.token;
  try { await restoreAuthenticatedSession(); }
  catch (error) {
    if (currentSessionMatches(version, token)) {
      clearSession();
      showError(error);
    }
  }
}

registerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.authBusy) return;
  const version = state.sessionVersion;
  const username = MiniHermesE2EEClient.normalizeUsername(registerForm.elements.username.value);
  const password = registerForm.elements.password.value;
  setAuthBusy(true);
  showError(""); showNotice("Đang tạo tài khoản...");
  try {
    const account = await MiniHermesE2EEClient.createAccount(username, password);
    if (version !== state.sessionVersion) return;
    await apiRequest("/auth/register", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, auth_credential: account.auth_credential, kdf: account.kdf,
        public_bundle: account.public_bundle, account_vault: account.account_vault }),
    }, false);
    if (version !== state.sessionVersion) return;
    registerForm.reset();
    loginForm.elements.username.value = username;
    showNotice("Tài khoản đã được tạo. Đang đăng nhập...");
    await finishLogin(username, account, version);
  } catch (error) {
    if (version === state.sessionVersion) showError(error);
  } finally {
    registerForm.elements.password.value = "";
    setAuthBusy(false);
  }
});

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.authBusy) return;
  const version = state.sessionVersion;
  const username = MiniHermesE2EEClient.normalizeUsername(loginForm.elements.username.value);
  const password = loginForm.elements.password.value;
  setAuthBusy(true);
  showError(""); showNotice("Đang đăng nhập...");
  try {
    const params = await apiRequest("/auth/params?username=" + encodeURIComponent(username), {}, false);
    if (version !== state.sessionVersion) return;
    if (params.username !== username) throw new Error("Hồ sơ đăng nhập không khớp tài khoản.");
    const credential = await MiniHermesE2EEClient.deriveCredentials(username, password, params.kdf);
    if (version !== state.sessionVersion) return;
    await finishLogin(username, credential, version);
    if (state.currentUsername === username && state.e2ee?.canRead()) loginForm.reset();
  } catch (error) {
    if (version === state.sessionVersion) showError(error);
  } finally {
    loginForm.elements.password.value = "";
    setAuthBusy(false);
  }
});

messageForm.addEventListener("submit", submitComposer);
async function submitComposer(event, retryOriginal = false) {
  event.preventDefault();
  if (!compactChat?.matches && !contentInput.disabled) contentInput.focus({ preventScroll: true });
  if (state.currentCache?.summary?.kind === "direct") {
    await sendE2EEFromForm();
    return;
  }
  if (!canSendPlaintext(state.currentCache)) {
    if (!state.currentCache?.summary) scheduleThreadSummaryRefresh();
    return;
  }
  const snapshot = conversationSnapshot();
  const cache = snapshot.cache;
  if (cache.pendingSend?.inFlight) {
    return;
  }
  let pending = cache.pendingSend;
  const content = retryOriginal && pending ? pending.content : contentInput.value;
  const file = retryOriginal && pending ? pending.file : selectedAttachmentFile;
  if (pending && !retryOriginal && (content !== pending.content || file !== (pending.file || null))) {
    showError(pendingSendMismatchMessage);
    return;
  }
  if (!pending) {
    const wireContent = encodeGroupMentions(content,cache);
    const payload = file ? groupAttachmentContent(wireContent,file,"00000000-0000-0000-0000-000000000000") : wireContent;
    if (!validGroupContent(payload) || (file && content.includes("\u0000"))) {
      showError(file ? "Nội dung kèm tệp quá dài hoặc chứa ký tự không hợp lệ." : groupContentValidationMessage);
      return;
    }
    pending = { messageID: crypto.randomUUID(), content, wireContent, replyTo: cache.replyTo, file, inFlight: false };
    cache.pendingSend = pending;
  }
  cache.draftContent = contentInput.value;
  pending.inFlight = true;
  const draftRevision = cache.draftRevision;
  cache.delivery = {text:"Đang gửi…"};
  updateSendButton();
  showError("");
  let sendingMessage = false;
  try {
    if (pending.file && !pending.attachmentID) {
      const ids=[];
      for (const file of filesIn(pending.file)) {
        const uploaded = await uploadComposerAttachment(snapshot,file,"attachment.bin");
        if (!membershipSnapshotMatches(snapshot) || !canSendPlaintext(cache)) return;
        ids.push(uploaded.attachmentId);
      }
      pending.wireContent = groupAttachmentContent(pending.wireContent,pending.file,ids);
      pending.attachmentID = ids;
      setComposerDelivery(cache,{text:"Đang gửi…"});
    }
    sendingMessage = true;
    const message = await sendMessageWithRetry(snapshot, pending.messageID, pending.wireContent ?? pending.content, pending.replyTo, pending.attachmentID);
    if (!membershipSnapshotMatches(snapshot)) {
      return;
    }
    cache.delivery = null;
    if (cache.pendingSend === pending) {
      cache.pendingSend = null;
    }
    if (cache.replyTo === pending.replyTo) cache.replyTo = "";
    if (cache.draftRevision === draftRevision && cache.draftContent === pending.content) {
      cache.draftContent = "";
    }
    const accepted = acceptMessage(message);
    if (!accepted.conflict) updateThreadFromMessage(message);
    if (state.currentCache === cache) {
      if (pending.file && selectedAttachmentFile === pending.file) clearSelectedAttachment();
      if (cache.draftRevision === draftRevision && contentInput.value === pending.content) {
        contentInput.value = "";
      } else {
        cache.draftContent = contentInput.value;
        showNotice("Tin trước đã gửi; nội dung đã sửa vẫn ở ô nhập. Bấm Gửi để gửi thành tin mới.");
      }
      renderMessages(currentConversationMatches(snapshot) ? "bottom" : "new");
    }
  } catch (error) {
    if (!cacheSnapshotMatches(snapshot)) return;
    const rejected = !sendingMessage || error.status === 400 || error.status === 413 ||
      ["attachment_conflict","message_id_conflict","format_conflict"].includes(error.details?.code);
    cache.delivery = !sendingMessage ? {text:errorMessage(error),retry:true} :
      rejected ? null : {text:"Tin nhắn chưa được xác nhận.",retry:true};
    if (rejected && cache.pendingSend === pending) cache.pendingSend = null;
    if (cacheSnapshotMatches(snapshot) && error.status === 403) void loadThreads();
    if (cacheSnapshotMatches(snapshot) && state.currentCache === cache) {
      showError(rejected ? errorMessage(error) : contentInput.value === pending.content
        ? `${errorMessage(error)} Tin chưa được xác nhận; bấm Gửi lại với nội dung cũ.`
        : pendingSendMismatchMessage);
    }
  } finally {
    pending.inFlight = false;
    if (cacheSnapshotMatches(snapshot) && state.currentCache === cache) {
      updateSendButton();
      if (!compactChat?.matches && currentConversationMatches(snapshot) && !contentInput.disabled &&
          (document.activeElement === document.body || document.activeElement === sendButton)) {
        contentInput.focus({ preventScroll: true });
      }
    }
  }
}

contentInput.addEventListener("blur", event => {
  if (!mentionSuggestions.contains(event.relatedTarget)) mentionSuggestions.hidden = true;
});
function fitComposer() {
  if (!contentInput.style) return;
  contentInput.style.height = "auto";
  if (contentInput.value) contentInput.style.height = Math.min(contentInput.scrollHeight, 144) + "px";
}
contentInput.addEventListener("input", (event) => {
  updateMentionSuggestions();
  fitComposer();
  const cache = state.currentCache;
  if (!cache) return;
  cache.draftContent = contentInput.value;
  cache.draftRevision = (cache.draftRevision || 0) + 1;
  if (event?.isTrusted) notifyTyping(cache);
  if (cache.pendingSend && contentInput.value !== cache.pendingSend.content) {
    showError(pendingSendMismatchMessage);
  } else if (errorElement.textContent === pendingSendMismatchMessage) {
    showError("");
  } else if (errorElement.textContent === groupContentValidationMessage && validGroupContent(contentInput.value)) {
    showError("");
  }
  updateSendButton();
});
contentInput.addEventListener("keydown", (event) => {
  if (event.key === "Escape") mentionSuggestions.hidden = true;
  if (event.key === "ArrowDown" && !mentionSuggestions.hidden && mentionSuggestions.firstElementChild) {
    event.preventDefault();
    mentionSuggestions.firstElementChild.focus();
    return;
  }
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    if (!event.repeat && !sendButton.disabled) messageForm.requestSubmit(sendButton);
  }
});

for (const emoji of emojis) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = emoji;
  button.setAttribute("aria-label", `Chèn ${emoji}`);
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", () => {
    contentInput.setRangeText(emoji, contentInput.selectionStart, contentInput.selectionEnd, "end");
    contentInput.dispatchEvent(new Event("input", { bubbles: true }));
    closeEmojiPicker({ restoreFocus: true });
  });
  emojiPicker.append(button);
}
emojiToggle.addEventListener("click", () => {
  const opening = emojiPicker.hidden;
  emojiPicker.hidden = !opening;
  emojiToggle.setAttribute("aria-expanded", String(opening));
  if (opening) emojiPicker.querySelector("button")?.focus();
});
document.addEventListener("click", (event) => {
  if (!emojiWrapper.contains(event.target)) closeEmojiPicker();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.isComposing && voiceState !== "idle") {
    event.preventDefault();
    voiceRecorder?.cancel();
  } else if (event.key === "Escape" && !emojiPicker.hidden) {
    event.preventDefault();
    closeEmojiPicker({ restoreFocus: true });
  }
});

attachmentButton.addEventListener("click", () => {
  attachmentInput.click();
});
attachmentInput.addEventListener("change", () => selectFiles(attachmentInput.files));
contentInput.addEventListener("paste", (event) => {
  const files=event.clipboardData?.files;
  if (!files?.length || attachmentButton.disabled) return;
  event.preventDefault();
  selectFiles(files);
});
for (const type of ["dragover","dragleave","drop"]) {
  activeConversation.addEventListener(type,event=>{
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    messageForm.classList.toggle("is-dragging",type==="dragover" && !attachmentButton.disabled);
    if (type==="drop") selectFiles(event.dataTransfer.files);
  });
}
function selectFiles(files) {
  if (!files?.length) return;
  selectAttachment(files.length===1 ? files[0] : Array.from(files));
}
function selectAttachment(file) {
  if (!file || attachmentButton.disabled) return;
  const files=filesIn(file);
  const limit=state.currentCache?.summary?.kind==="direct" ? 3 : 5;
  if (files.length>limit) { showError("Mỗi lần chọn tối đa "+limit+" tệp.");return; }
  if (files.some(f=>f.size<=0 || f.size>maximumAttachmentBytes)) {
    showError("Mỗi tệp phải lớn hơn 0 byte và không vượt quá 20 MiB.");
    return;
  }
  clearSelectedAttachment();
  selectedAttachmentFile = file;
  renderAttachmentDraft(file);
  showError("");
  updateSendButton();
  if (!compactChat?.matches) contentInput.focus();
}
function renderAttachmentDraft(file) {
  const files=filesIn(file), size=files.reduce((n,f)=>n+f.size,0);
  attachmentName.textContent=files.length===1?safeAttachmentName(files[0].name):files.length+" tệp";
  attachmentName.title=files.map(f=>safeAttachmentName(f.name)).join(", ");
  draftFiles.replaceChildren();
  draftFiles.hidden = files.length < 2;
  if (files.length > 1) files.forEach((entry,index) => {
    const remove = document.createElement("button");
    const name = safeAttachmentName(entry.name);
    remove.type = "button";
    remove.setAttribute("aria-label", "Bỏ tệp " + name);
    remove.textContent = name + " · " + formatBytes(entry.size) + " ×";
    remove.addEventListener("click", () => {
      if (removeAttachmentButton.disabled || selectedAttachmentFile !== file) return;
      selectFiles(files.filter((_,i) => i !== index));
      (draftFiles.children[index] || draftFiles.lastElementChild || removeAttachmentButton).focus();
    });
    draftFiles.append(remove);
  });
  attachmentSize.textContent = formatBytes(size) + (state.currentCache?.summary?.kind === "direct"
    ? " · Mã hóa đầu cuối" : " · Chia sẻ với nhóm");
  attachmentDraft.hidden = false;
}
removeAttachmentButton.addEventListener("click", () => {
  clearSelectedAttachment();
  updateSendButton();
  if (compactChat?.matches) document.querySelector("#composer-more").focus({ preventScroll:true });
  else contentInput.focus();
});

voiceRecordButton.addEventListener("click", () => {
  if (voiceState !== "idle" || voiceDraft || state.currentCache?.pendingSend ||
      (!canSendE2EE(state.currentCache) && !canSendPlaintext(state.currentCache))) return;
  initializeVoiceRecorder();
  if (!voiceRecorder) { showError("Không thể khởi tạo chức năng ghi âm."); return; }
  void voiceRecorder.start();
});
voiceStopButton.addEventListener("click", () => voiceRecorder?.stop());
voiceCancelButton.addEventListener("click", () => voiceRecorder?.cancel());
voiceDiscardButton.addEventListener("click", () => clearVoiceDraft());
voiceSendButton.addEventListener("click", () => void sendVoiceDraft());
window.addEventListener("pagehide", () => {
  resetVoiceComposer();
});

refreshUsersButton.addEventListener("click", async () => {
  if (!state.token || state.usersRequest) return;
  const sessionVersion = state.sessionVersion, token = state.token;
  try {
    await loadUsers();
  } catch (error) {
    if (currentSessionMatches(sessionVersion, token)) showError(error);
  }
});

logoutButton.addEventListener("click", () => {
  clearSession();
  if (typeof location.assign === "function") location.assign("/login?logged_out=1");
});

loadOlderButton.addEventListener("click", loadOlderMessages);

historyElement.addEventListener("scroll", () => {
  scheduleReadMarker();
  if (atConversationBottom()) newMessagesButton.hidden = true;
});
window.addEventListener("scroll", scheduleReadMarker);
window.addEventListener("resize", scheduleReadMarker);
if (compactChat && window.visualViewport) {
  const viewport = window.visualViewport;
  const updateChatHeight = () => {
    const style = document.documentElement.style;
    if (compactChat.matches && viewport.scale === 1) {
      style.setProperty("--chat-viewport-height", `${Math.round(viewport.height)}px`);
    } else {
      style.removeProperty("--chat-viewport-height");
    }
  };
  viewport.addEventListener("resize",updateChatHeight);
  compactChat.addEventListener("change",updateChatHeight);
  updateChatHeight();
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") {
    if (voiceState === "recording") voiceRecorder?.stop();
    else if (voiceState === "requesting") voiceRecorder?.cancel();
    if (state.socket?.readyState === WebSocket.OPEN) {
      clearSocketHealthTimer();
    }
    return;
  }
  if (!state.token) {
    return;
  }
  const snapshot = conversationSnapshot();
  markConversationRead(snapshot);
  void flushReadMarker(snapshot);
  ensureWebSocket();
});

window.addEventListener("online", () => {
  if (!state.token) {
    return;
  }
  ensureWebSocket();
});

state.token = readSessionValue(sessionTokenKey);
state.currentUserID = decodeSubject(state.token);
state.currentUsername = readSessionValue(sessionUsernameKey);
state.vaultKey = readSessionValue(sessionVaultKey);
if (state.token && state.currentUserID === readSessionValue(sessionVaultUserKey) &&
    MiniHermesE2EEClient.validKey(state.vaultKey)) {
  state.sessionVersion += 1;
  const version = state.sessionVersion, token = state.token;
  setAuthBusy(true);
  showNotice("Đang khôi phục phiên đăng nhập...");
  void restoreAuthenticatedSession().catch((error) => {
    if (currentSessionMatches(version, token)) { clearSession(); showError(error); }
  }).finally(() => setAuthBusy(false));
} else {
  clearSession();
  if (location.pathname === "/app" && typeof location.replace === "function") location.replace("/login");
}
