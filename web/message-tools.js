// Conversation actions share the existing session, membership and encryption checks.
window.HermesTools = (() => {
  const byID = (id) => document.getElementById(id);
  const dialog = byID("message-tools"),
    body = byID("message-tools-body");
  const choices = ["👍", "❤️", "😂", "😮", "😢", "🔥"];
  // Reuse the same actions, permissions and file input in narrow conversations.
  const more = byID("composer-more");
  const actionsPanel = byID("composer-actions");
  function collapseActions() {
    more.setAttribute("aria-expanded", "false");
  }
  more.addEventListener("click", () => {
    const expand = more.getAttribute("aria-expanded") !== "true";
    more.setAttribute("aria-expanded", String(expand));
    if (expand) actionsPanel.querySelector("button:enabled:not([hidden])")?.focus();
  });
  document.addEventListener("click", event => {
    if (!more.contains(event.target)) collapseActions();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && more.getAttribute("aria-expanded") === "true") {
      collapseActions();
      more.focus();
    }
  });
  actionsPanel.addEventListener("focusout", event => {
    if (event.relatedTarget && event.relatedTarget !== more && !actionsPanel.contains(event.relatedTarget)) collapseActions();
  });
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
  byID("create-poll").onclick = () => {
    const snapshot = conversationSnapshot();
    if (!canSendPlaintext(snapshot.cache)) return;
    open("Tạo bình chọn", "poll");
    const form = node("form", "", "poll-form");
    const fields = ["Câu hỏi", "Lựa chọn 1", "Lựa chọn 2", "Lựa chọn 3 (tùy chọn)", "Lựa chọn 4 (tùy chọn)"]
      .map((title, i) => {
        const input = node("input");
        input.setAttribute("aria-label", title);
        input.placeholder = title;
        input.required = i < 3;
        input.maxLength = i ? 110 : 180;
        return input;
      });
    const error = node("small");
    error.setAttribute("role", "alert");
    const submit = node("button", "Gửi bình chọn", "primary");
    const add = node("button", "＋ Thêm lựa chọn", "add-option");
    add.type = "button";
    add.onclick = () => {
      const next = fields.find(input => input.hidden);
      if (!next) return;
      next.hidden = false;
      next.focus();
      add.hidden = !fields.some(input => input.hidden);
    };
    fields.slice(3).forEach(input => input.hidden = true);
    form.append(...fields, add, node("small", "Mỗi thành viên chọn một phương án. Nhấn lại để hủy lựa chọn."), error, submit);
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!currentConversationMatches(snapshot) || !membershipSnapshotMatches(snapshot) ||
          !canSendPlaintext(snapshot.cache) || byID("create-poll").disabled || byID("create-poll").hidden) {
        error.textContent = "Cuộc trò chuyện đã thay đổi. Vui lòng mở lại.";
        return;
      }
      const [question, ...answers] = fields.map(input => input.value.trim());
      const options = answers.filter(Boolean);
      if (!question || !answers[0] || !answers[1] || new Set(options).size !== options.length) {
        error.textContent = "Nhập câu hỏi và ít nhất hai lựa chọn khác nhau.";
        return;
      }
      const lines = options.map((label, i) => pollMarks[i] + " " + label);
      contentInput.value = ["📊 Bình chọn: " + question, ...lines].join("\n");
      contentInput.dispatchEvent(new Event("input", { bubbles: true }));
      dialog.close();
      messageForm.requestSubmit(sendButton);
    };
    body.append(form);
    fields[0].focus();
  };

  function pollCard(cache, msg) {
    if (cache.summary.kind !== "group") return null;
    const poll = groupPoll(msg);
    if (!poll) return null;
    const votes = cache.reactions?.get(msg.id) || [];
    const total = votes.filter(v => pollMarks.slice(0, poll.options.length).includes(v.emoji)).length;
    const card = node("div", "", "poll-card");
    card.append(node("b", "Bình chọn"), node("strong", displayMentions(poll.question)));
    poll.options.forEach((option, index) => {
      const emoji = pollMarks[index];
      const rows = votes.filter(v => v.emoji === emoji);
      const choice = button("", () => react(cache, msg, emoji), "poll-choice");
      choice.disabled = !canUseThread(cache);
      choice.setAttribute("aria-pressed", String(rows.some(v => v.mine)));
      choice.style.setProperty("--fill", (100 * rows.length / (total || 1)) + "%");
      choice.append(node("span", displayMentions(option)), node("b", String(rows.length)));
      card.append(choice);
    });
    card.append(node("small", total + " người đã bình chọn"));
    return card;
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
    if (!direct && groupPoll(msg)) return;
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
          const missed = !entry.outgoing && entry.reason === "missed";
          if (missed) row.classList.add("missed");
          copy.append(
            node("strong", threadTitle(thread)),
            node("small", [group ? "Gọi nhóm" : missed ? "Gọi nhỡ" : entry.outgoing ? "Gọi đi" : "Gọi đến",
              entry.media === "video" ? "Video" : "Thoại", entry.content].filter(Boolean).join(" · ")),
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
  const alerts = byID("desktop-alerts");
  const account = document.querySelector(".account-menu");
  document.addEventListener("click", (event) => {
    if (!account.contains(event.target) || event.target.closest("button,a")) account.open = false;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && account.open) {
      account.open = false;
      account.querySelector("summary").focus();
    }
  });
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
  return { actions, pollCard, reactions, refresh, received, notify, preview, closePreview, reset };
})();
