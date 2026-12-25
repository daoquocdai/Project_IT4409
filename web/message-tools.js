// Conversation actions share the existing session, membership and encryption checks.
window.HermesTools = (() => {
  const byID = (id) => document.getElementById(id);
  const dialog = byID("message-tools"),
    body = byID("message-tools-body");
  const choices = ["👍", "❤️", "😂", "😮", "😢", "🔥"];
  let generation = 0;
  function node(tag, text = "", cls = "") {
    const element = document.createElement(tag);
    element.className = cls;
    element.textContent = text;
    return element;
  }
  function button(text, run, cls = "") {
    const element = node("button", text, cls);
    element.type = "button";
    element.onclick = async () => {
      if (element.disabled) return;
      element.disabled = true;
      try {
        await run(element);
      } catch (err) {
        showError(err);
      } finally {
        element.disabled = false;
      }
    };
    return element;
  }
  function open(title, kind) {
    dialog.dataset.kind = kind;
    byID("message-tools-title").textContent = title;
    body.replaceChildren();
    if (!dialog.open) dialog.showModal();
    return ++generation;
  }
  byID("close-message-tools").onclick = () => dialog.close();
  dialog.addEventListener("close", () => {
    if (!dialog.open) {
      generation++;
      body.replaceChildren();
    }
  });
  function closePreview() {
    if (dialog.open && dialog.dataset.kind === "preview") dialog.close();
  }
  function preview(url, name) {
    open(name, "preview");
    const image = node("img");
    image.src = url;
    image.alt = name;
    image.onclick = () => image.classList.toggle("zoomed");
    body.append(image);
  }
  const put = (path, value) =>
    apiRequest(path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value),
    });
  function received(cache, messages) {
    if (cache.summary?.kind !== "direct") return;
    for (const message of messages)
      if (message.sender_id !== state.currentUserID && !message.recalled_at) {
        cache.receiptTarget = Math.max(cache.receiptTarget || 0, Number(message.seq));
      }
    if (!cache.receiptTarget || cache.receiptTarget <= (cache.receiptSent || 0) || cache.receiptTimer) return;
    const snapshot = cacheSnapshot(cache);
    cache.receiptTimer = setTimeout(async () => {
      cache.receiptTimer = null;
      if (!membershipSnapshotMatches(snapshot)) return;
      const seq = cache.receiptTarget;
      try {
        await put("/threads/" + cache.threadID + "/received", { seq });
        cache.receiptSent = Math.max(cache.receiptSent || 0, seq);
      } catch {
        /* A later refresh retries the receipt. */
      }
    }, 250);
  }
  function refresh(cache) {
    if (!cache.active || !cache.messages.size) return;
    received(cache, []);
    const snapshot = cacheSnapshot(cache);
    clearTimeout(cache.interactionTimer);
    const version = (cache.interactionVersion = (cache.interactionVersion || 0) + 1);
    cache.interactionTimer = setTimeout(async () => {
      if (!membershipSnapshotMatches(snapshot)) return;
      try {
        let first = Infinity;
        for (const seq of cache.messages.keys()) first = Math.min(first, seq);
        if (!Number.isFinite(first)) return;
        const data = await apiRequest("/threads/" + cache.threadID + "/interactions?from=" + first);
        if (!membershipSnapshotMatches(snapshot) || version !== cache.interactionVersion) return;
        const updates = [],
          reactions = new Map();
        for (const entry of data.items || []) {
          const msg = replyOriginal(cache, entry.id);
          if (!msg || msg.recalled_at || cache.recalls.has(entry.id)) continue;
          if (entry.reactions?.length) reactions.set(entry.id, entry.reactions);
          if (entry.revision > (msg.revision || 0)) {
            updates.push({ ...msg, content: entry.content, revision: entry.revision });
            if (cache.summary.last_message?.seq === msg.seq) cache.summary.last_message.content = entry.content;
          }
        }
        const changed =
          updates.length ||
          data.delivered_seq !== cache.peerDeliveredSeq ||
          JSON.stringify([...(cache.reactions || [])]) !== JSON.stringify([...reactions]);
        cache.reactions = reactions;
        cache.peerDeliveredSeq = data.delivered_seq;
        if (updates.length) {
          mergeMessages(cache, updates);
          renderPeerList();
          if (cache === state.currentCache) renderPinnedBanner(cache);
        }
        if (changed && cache === state.currentCache) renderMessages("preserve");
      } catch (error) {
        if (membershipSnapshotMatches(snapshot) && error.status !== 404)
          console.warn("Đồng bộ tương tác", error.message);
      }
    }, 120);
  }
  async function react(cache, msg, emoji) {
    if (!canUseThread(cache) || cache.recalls.has(msg.id)) return;
    const mine = cache.reactions?.get(msg.id)?.find((row) => row.mine);
    await put("/threads/" + cache.threadID + "/messages/" + msg.id + "/reaction", {
      emoji: mine?.emoji === emoji ? "" : emoji,
    });
    if (state.threads.get(cache.threadID) === cache) refresh(cache);
  }
  function reactions(item, cache, msg) {
    const rows = cache.reactions?.get(msg.id);
    if (!rows?.length) return;
    const bar = node("div", "", "reaction-strip");
    for (const emoji of choices) {
      const hits = rows.filter((row) => row.emoji === emoji);
      if (!hits.length) continue;
      const chip = button(emoji + " " + hits.length, () => react(cache, msg, emoji));
      chip.setAttribute("aria-pressed", String(hits.some((row) => row.mine)));
      bar.append(chip);
    }
    item.append(bar);
  }
  function actions(action, cache, msg, sent, media) {
    const direct = cache.summary.kind === "direct";
    if (direct && !canSendE2EE(cache)) return;
    action("Thả cảm xúc", () => {
      const version = open("Thả cảm xúc", "react");
      const row = node("div", "", "emoji-row");
      for (const emoji of choices) {
        const chip = button(emoji, async () => {
          await react(cache, msg, emoji);
          if (version === generation) dialog.close();
        });
        chip.setAttribute(
          "aria-pressed",
          String(Boolean(cache.reactions?.get(msg.id)?.some((r) => r.mine && r.emoji === emoji))),
        );
        row.append(chip);
      }
      body.append(row);
    });
    if (media || !searchableMessageText(cache, msg)) return;
    if (sent) action("Chỉnh sửa", () => edit(cache, msg));
    action("Chuyển tiếp", () => forward(cache, msg));
  }
  function edit(cache, msg) {
    const version = open("Chỉnh sửa tin nhắn", "edit"),
      snapshot = conversationSnapshot();
    const text = node("textarea");
    text.setAttribute("aria-label", "Nội dung tin nhắn");
    text.value = searchableMessageText(cache, msg);
    const save = button(
      "Lưu thay đổi",
      async () => {
        const value = text.value.trim();
        if (!validGroupContent(value)) throw new Error(groupContentValidationMessage);
        const content =
          cache.summary.kind === "direct"
            ? await state.e2ee.sealEdit(cache.summary, msg, value)
            : encodeGroupMentions(value, cache);
        if (!currentConversationMatches(snapshot) || version !== generation || cache.recalls.has(msg.id)) return;
        try {
          await put("/threads/" + cache.threadID + "/messages/" + msg.id + "/text", {
            revision: msg.revision || 0,
            content,
          });
          if (generation === version) dialog.close();
        } finally {
          if (membershipSnapshotMatches(snapshot)) refresh(cache);
        }
      },
      "primary",
    );
    body.append(text, save);
    text.focus();
  }
  function forward(source, msg) {
    const version = open("Chuyển tiếp tin nhắn", "forward");
    const snapshot = conversationSnapshot(),
      original = searchableMessageText(source, msg);
    const filter = node("input");
    filter.placeholder = "Tìm cuộc trò chuyện";
    filter.type = "search";
    const list = node("div", "", "tool-options");
    body.append(node("p", original, "tool-quote"), filter, list);
    const targets = [...state.threads.values()].filter(
      (c) => c !== source && (canSendE2EE(c) || canSendPlaintext(c)),
    );
    function render() {
      list.replaceChildren();
      for (const cache of targets) {
        const name = threadTitle(cache.summary);
        if (!name.toLocaleLowerCase().includes(filter.value.trim().toLocaleLowerCase())) continue;
        const direct = cache.summary.kind === "direct";
        const option = button(name, () => {
          body.replaceChildren(
            node("p", original, "tool-quote"),
            node("p", "Gửi đến " + name + (direct ? " · Mã hóa đầu cuối" : " · Nhóm, không mã hóa đầu cuối")),
          );
          const id = crypto.randomUUID();
          let queued = "";
          body.append(
            button(
              "Gửi",
              async () => {
                if (
                  generation !== version ||
                  !currentConversationMatches(snapshot) ||
                  !membershipSnapshotMatches(snapshot) ||
                  source.recalls.has(msg.id) ||
                  replyOriginal(source, msg.id)?.content !== msg.content
                )
                  throw new Error("Tin gốc đã thay đổi.");
                if (!canUseThread(cache)) throw new Error("Cuộc trò chuyện không còn khả dụng.");
                const message = direct
                  ? queued
                    ? await state.e2ee.retry(queued)
                    : await state.e2ee.send(cache.summary, original, [], "", (key) => {
                        queued = key;
                      })
                  : await sendMessageWithRetry(cacheSnapshot(cache), id, original);
                if (!membershipSnapshotMatches(snapshot)) return;
                if (!acceptMessage(message).conflict) updateThreadFromMessage(message);
                if (version === generation) dialog.close();
                showNotice("Đã chuyển tiếp đến " + name);
              },
              "primary",
            ),
          );
        });
        list.append(option);
      }
      if (!list.childElementCount) list.append(node("p", "Không có cuộc trò chuyện phù hợp."));
    }
    filter.oninput = render;
    render();
    filter.focus();
  }
  byID("call-log-button").onclick = async () => {
    const version = open("Lịch sử cuộc gọi", "calls");
    body.append(node("p", "Đang tải…"));
    try {
      const rows = await apiRequest("/calls/history");
      if (version !== generation) return;
      const filter = node("select"),
        list = node("div", "", "tool-options");
      filter.setAttribute("aria-label", "Loại cuộc gọi");
      for (const label of ["Tất cả", "Gọi nhỡ", "Gọi đi", "Gọi đến", "Gọi nhóm"])
        filter.append(node("option", label));
      function render() {
        list.replaceChildren();
        for (const entry of rows || []) {
          const cache = state.threads.get(entry.thread_id),
            thread = cache?.summary;
          if (!thread || !cache.active) continue;
          const group = thread.kind === "group";
          if (filter.selectedIndex === 1 && (entry.reason !== "missed" || entry.outgoing)) continue;
          if (filter.selectedIndex === 2 && (group || !entry.outgoing)) continue;
          if (filter.selectedIndex === 3 && (group || entry.outgoing)) continue;
          if (filter.selectedIndex === 4 && !group) continue;
          const row = node("div", "", "call-log-row"),
            copy = node("div");
          copy.append(
            node("strong", threadTitle(thread)),
            node("small", (group ? "" : entry.outgoing ? "Gọi đi · " : "Gọi đến · ") + entry.content),
            node("small", new Date(entry.at).toLocaleString("vi-VN")),
          );
          row.append(copy);
          if (group || canCallBack(thread))
            row.append(
              button("Gọi lại", async () => {
                dialog.close();
                await openThread(thread.id);
                if (state.currentCache === cache)
                  await window.MiniHermesGroupCalls.start(thread, entry.media, state.currentUserID);
              }),
            );
          list.append(row);
        }
        if (!list.childElementCount) list.append(node("p", "Chưa có cuộc gọi."));
      }
      filter.onchange = render;
      body.replaceChildren(filter, list);
      render();
    } catch (error) {
      if (version === generation) body.replaceChildren(node("p", errorMessage(error)));
    }
  };
  const theme = byID("toggle-theme"),
    alerts = byID("desktop-alerts");
  function paintTheme(dark) {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    theme.textContent = dark ? "Giao diện sáng" : "Giao diện tối";
  }
  try {
    paintTheme(localStorage.getItem("hermes.theme") === "dark");
  } catch {
    paintTheme(false);
  }
  theme.onclick = () => {
    paintTheme(document.documentElement.dataset.theme !== "dark");
    try {
      localStorage.setItem("hermes.theme", document.documentElement.dataset.theme);
    } catch {}
  };
  let enabled = false;
  alerts.hidden = !("Notification" in window);
  alerts.onclick = async () => {
    if (enabled) enabled = false;
    else enabled = (await Notification.requestPermission()) === "granted";
    alerts.textContent = enabled ? "Tắt thông báo trên máy" : "Bật thông báo trên máy";
    if (!enabled && Notification.permission !== "granted")
      showNotice("Hãy cho phép thông báo trong cài đặt trình duyệt.");
  };
  function notify(cache, event) {
    if (
      !enabled ||
      !document.hidden ||
      event.sender_id === state.currentUserID ||
      event.kind !== "text" ||
      !cache.active ||
      isThreadMuted(cache.threadID) ||
      cache.recalls.has(event.message_id)
    )
      return;
    try {
      const notice = new Notification("Mini Hermes", { body: "Bạn có tin nhắn mới.", tag: cache.threadID });
      notice.onclick = () => {
        window.focus();
        if (state.threads.get(cache.threadID) === cache) void openThread(cache.threadID);
        notice.close();
      };
    } catch {
      /* Mobile browsers may require a service worker. */
    }
  }
  function reset() {
    if (dialog.open) dialog.close();
    enabled = false;
    alerts.textContent = "Bật thông báo trên máy";
  }
  return { actions, reactions, refresh, received, notify, preview, closePreview, reset };
})();
