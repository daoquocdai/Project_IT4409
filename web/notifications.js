// Browser notifications for messages that arrive while nobody is looking at the
// page. They never contain message text: the operating system stores and shows
// them outside the encrypted chat.
const notificationToggle = document.querySelector("#notification-toggle");
const notificationSettingKey = "mini-hermes.notifications";
const notificationSeenKey = "mini-hermes.notification-seen";

function notificationsOn() {
  try { return Notification.permission === "granted" && localStorage.getItem(notificationSettingKey) === "on"; }
  catch (_) { return false; }
}

function renderNotificationToggle() {
  notificationToggle.hidden = !("Notification" in window);
  if (notificationToggle.hidden) return;
  const blocked = Notification.permission === "denied";
  notificationToggle.disabled = blocked;
  notificationToggle.textContent = blocked ? "Thông báo đang bị trình duyệt chặn"
    : notificationsOn() ? "Tắt thông báo tin nhắn" : "Bật thông báo tin nhắn";
}

function notifyMessage(message) {
  if (message.kind !== "text" || message.sender_id === state.currentUserID || !notificationsOn()) return;
  if (document.visibilityState === "visible" && document.hasFocus()) {
    // Tell background tabs of this browser that the message is on screen already.
    localStorage.setItem(notificationSeenKey, message.message_id);
    return;
  }
  const sessionVersion = state.sessionVersion, sessionID = state.sessionID;
  setTimeout(() => {
    const cache = state.threads.get(message.thread_id);
    if (!currentSessionMatches(sessionVersion, sessionID) || cache?.recalls.has(message.message_id) ||
        localStorage.getItem(notificationSeenKey) === message.message_id) return;
    const thread = cache?.summary;
    const sender = displayName(message.sender_id);
    let notification;
    try {
      // The tag makes several open tabs share one notification.
      notification = new Notification(thread ? threadTitle(thread) : "Mini Hermes", { tag: message.message_id,
        body: thread?.kind === "group" ? `${sender} đã gửi một tin nhắn.` : "Bạn có tin nhắn mới." });
    } catch (_) { return; } // Some mobile browsers only allow this from a service worker.
    notification.onclick = () => {
      notification.close();
      window.focus();
      if (currentSessionMatches(sessionVersion, sessionID)) void openThread(message.thread_id);
    };
  }, 500);
}

notificationToggle.addEventListener("click", async () => {
  const enable = !notificationsOn();
  if (enable && Notification.permission !== "granted") await Notification.requestPermission();
  try { localStorage.setItem(notificationSettingKey, enable ? "on" : "off"); } catch (_) { /* Stays off. */ }
  renderNotificationToggle();
});
renderNotificationToggle();
