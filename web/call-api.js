(function () {
  const tokenKey = "mini-hermes.access-token";
  const groupDeviceKey = "mini-hermes.group-call-device";
  function groupDeviceID() { let value = sessionStorage.getItem(groupDeviceKey); if (!value) { value = crypto.randomUUID(); sessionStorage.setItem(groupDeviceKey, value); } return value; }
  function videoConstraints(width = 640,height = 360,frameRate = 24) {
    const portrait = window.matchMedia("(pointer: coarse) and (max-width: 640px) and (orientation: portrait)").matches;
    return {
      facingMode:{ideal:"user"}, width:{ideal:portrait ? height : width},
      height:{ideal:portrait ? width : height}, frameRate:{ideal:frameRate,max:30},
      aspectRatio:{ideal:portrait ? 9 / 16 : 16 / 9}
    };
  }
  function paintAvatar(node,userID,name) {
    if (!node) return;
    node.textContent = avatarInitial(name || "Mini Hermes");
    node.style.backgroundImage = "";
    displayAvatar(node,peerByID(userID));
  }
  function createSpeakerControl(button, getMedia) {
    let muted = false, playbackBlocked = false, revision = 0;
    function render() {
      button.textContent = muted || playbackBlocked ? "Bật loa" : "Tắt loa";
      button.classList.toggle("is-muted",muted || playbackBlocked);
    }
    function play(media) {
      const playback = revision;
      media.muted = muted;
      void media.play().catch(() => {
        if (playback !== revision || muted) return;
        playbackBlocked = true;
        render();
      });
    }
    button.onclick = () => {
      muted = !muted && !playbackBlocked;
      playbackBlocked = false;
      revision += 1;
      for (const media of getMedia()) {
        media.muted = muted;
        if (!muted && media.srcObject?.getAudioTracks().length) play(media);
      }
      render();
    };
    return {
      play,
      reset() {
        muted = playbackBlocked = false;
        revision += 1;
        for (const media of getMedia()) media.muted = false;
        render();
      }
    };
  }
  async function request(path, options = {}) {
    const headers = new Headers(options.headers || {});
    headers.set("Authorization", `Bearer ${sessionStorage.getItem(tokenKey) || ""}`);
    if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const response = await fetch(path, { ...options, headers });
    if (response.status === 204) return null;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { const error = new Error(body.error || "Không thể thực hiện cuộc gọi."); error.status = response.status; throw error; }
    return body;
  }
  // Only replace a negotiated video track. No display capture until the user clicks.
  function screenControl(button, onChange) {
    let owner = null, display = null, generation = 0;
    function stop() {
      generation++;
      const old = display;
      display = null;
      button.disabled = false;
      button.textContent = "Chia sẻ màn hình";
      old?.getTracks().forEach(track => track.stop());
      if (old && owner) onChange(null);
    }
    button.onclick = async () => {
      if (display) { stop(); return; }
      if (!owner || button.disabled) return;
      const attempt = ++generation;
      button.disabled = true;
      try {
        const media = await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
        if (attempt !== generation) { media.getTracks().forEach(t=>t.stop()); return; }
        display = media;
        const track = media.getVideoTracks()[0];
        track.onended = () => { if (display === media) stop(); };
        button.textContent = "Dừng chia sẻ";
        onChange(track);
      } catch (error) {
        if (attempt === generation && error.name !== "NotAllowedError") showError("Không thể chia sẻ màn hình.");
      } finally { if (attempt === generation) button.disabled = false; }
    };
    return {
      attach(value) {
        owner = null;
        stop();
        owner = value;
        button.hidden = !value || !navigator.mediaDevices?.getDisplayMedia;
      },
      track: () => display?.getVideoTracks()[0] || null,
      stop
    };
  }
  window.MiniHermesCallAPI = {
    screenControl,
    videoConstraints,
    paintAvatar,
    createSpeakerControl,
    create: (threadID, mediaType) => request(`/threads/${threadID}/calls`, { method: "POST", body: JSON.stringify({ mediaType, clientRequestId: crypto.randomUUID() }) }),
    get: (id) => request(`/calls/${id}`),
    accept: (id) => request(`/calls/${id}/accept`, { method: "POST" }),
    reject: (id) => request(`/calls/${id}/reject`, { method: "POST" }),
    end: (id, reason = "") => request(`/calls/${id}/end`, { method: "POST", keepalive:true, body: JSON.stringify({ reason }) }),
    connected: (id) => request(`/calls/${id}/connected`, { method: "POST" }),
    ice: (id) => request(`/calls/${id}/ice-config`),
    signal: (id, type, payload) => request(`/calls/${id}/signal`, { method: "POST", body: JSON.stringify({ type, payload }) }),
    groupCreate: (threadID, mediaType) => request(`/threads/${threadID}/group-calls`, { method: "POST", body: JSON.stringify({ mediaType }) }),
    groupActive: (threadID) => request(`/threads/${threadID}/group-calls/active`),
    groupGet: (id) => request(`/group-calls/${id}`),
    groupJoin: (id) => request(`/group-calls/${id}/join`, { method: "POST", headers: { "X-Device-ID": groupDeviceID() } }),
    groupReady: (id, sessionId) => request(`/group-calls/${id}/ready`, { method: "POST", headers: { "X-Device-ID": groupDeviceID() }, body: JSON.stringify({ sessionId }) }),
    groupLeave: (id, sessionId) => request(`/group-calls/${id}/leave`, { method: "POST", keepalive:true, headers: { "X-Device-ID": groupDeviceID() }, body: JSON.stringify({ sessionId }) }),
    groupEnd: (id) => request(`/group-calls/${id}/end`, { method: "POST" }),
    groupSignal: (id, type, sourceSessionId, targetSessionId, payload) => request(`/group-calls/${id}/signal`, { method: "POST", headers: { "X-Device-ID": groupDeviceID() }, body: JSON.stringify({ type, sourceSessionId, targetSessionId, payload }) }),
  };
})();
