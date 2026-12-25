(function () {
  const api = window.MiniHermesCallAPI;
  const peers = new Map();
  let currentCall = null, localStream = null, currentThread = null, selfUserID = "", serial = Promise.resolve(), joining = null;
  const ui = {};
  const $ = (id) => document.getElementById(id);

  function setCard(call) {
    if (!ui.card) return;
    const relevant = call && currentThread?.kind === "group" && call.thread_id === currentThread.id && call.status === "open";
    ui.card.hidden = !relevant;
    if (relevant) {
      const count = (call.participants || []).length;
      ui.cardText.textContent = `${count} người đang tham gia · ${call.media_type === "video" ? "Gọi video" : "Gọi thoại"}`;
      ui.join.textContent = currentCall?.id === call.id ? "Quay lại cuộc gọi" : "Tham gia";
      ui.join.onclick = () => currentCall?.id === call.id ? (ui.panel.hidden = false) : void join(call);
    }
  }
  async function observeThread(thread, userID) {
    currentThread = thread || null; selfUserID = userID || selfUserID;
    if (!thread || thread.kind !== "group") { setCard(null); return; }
    try {
      const active = await api.groupActive(thread.id);
      if (currentThread?.id === thread.id) setCard(active);
    } catch (error) { if (error.status === 404 && currentThread?.id === thread.id) setCard(null); }
  }
  async function start(thread, mediaType, userID) {
    if (!thread || thread.kind !== "group") return window.MiniHermesCalls?.start(thread, mediaType);
    selfUserID = userID || selfUserID;
    if (currentCall || joining) { ui.panel.hidden = false; return; }
    try { const room = await api.groupCreate(thread.id, mediaType); setCard(room); await join(room); } catch (error) { showError(error.status === 409 ? "Bạn đang trong cuộc gọi khác hoặc phòng đã đủ 4 người." : error.message); }
  }
  async function join(room) {
    if (currentCall || joining) return;
    const attempt = { id: room.id };
    joining = attempt;
    ui.panel.hidden = false; ui.title.textContent = currentThread?.name || "Cuộc gọi nhóm"; ui.status.textContent = "Đang xin quyền thiết bị…";
    try {
      const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      const video = room.media_type === "video" ? { width: { ideal: 480, max: 640 }, height: { ideal: 270, max: 360 }, frameRate: { ideal: 16, max: 20 } } : false;
      let media;
      try {
        media = await navigator.mediaDevices.getUserMedia({ audio, video });
      } catch (error) {
        if (joining !== attempt || !video || !["NotFoundError","NotReadableError","OverconstrainedError","NotAllowedError"].includes(error.name)) throw error;
        media = await navigator.mediaDevices.getUserMedia({ audio, video:false });
      }
      if (joining !== attempt) { media.getTracks().forEach(track => track.stop()); return; }
      localStream = media;
      const joined = await api.groupJoin(room.id);
      if (joining !== attempt) {
        await api.groupLeave(room.id, joined.self_session_id).catch(() => {});
        return;
      }
      currentCall = { ...joined, selfSessionId: joined.self_session_id };
      mountSelf();
      ui.camera.hidden = !localStream.getVideoTracks().length;
      for (const [button,label] of [[ui.mic,"Mic"],[ui.camera,"Camera"]]) {
        button.setAttribute("aria-pressed","false");
        button.textContent = label;
      }
      const ready = await api.groupReady(room.id, currentCall.selfSessionId);
      if (joining === attempt) applySnapshot(ready);
    } catch (error) {
      if (joining !== attempt) return;
      void leave();
      showError(error.status === 409 ? "Phòng đã đủ 4 người hoặc tài khoản đang gọi trên thiết bị khác." : `Không thể tham gia cuộc gọi: ${error.message}`);
    } finally {
      if (joining === attempt) joining = null;
    }
  }
  function participant(sessionID) { return currentCall?.participants?.find((item) => item.session_id === sessionID); }
  function mountTile(sessionID, name, own = false) {
    let tile = ui.grid.querySelector(`[data-session-id="${CSS.escape(sessionID)}"]`); if (tile) return tile;
    tile = document.createElement("article"); tile.className = "group-call-tile"; tile.dataset.sessionId = sessionID;
    const media = document.createElement("video"); media.autoplay = true; media.playsInline = true; media.muted = true;
    const avatar = document.createElement("span"); avatar.className = "group-call-avatar"; avatar.textContent = (name || "?").trim().charAt(0).toUpperCase();
    const label = document.createElement("strong"); label.textContent = own ? `${name || "Bạn"} (Bạn)` : name || "Thành viên";
    const status = document.createElement("small"); status.textContent = own ? "Đã kết nối" : "Đang kết nối…";
    tile.append(media, avatar, label, status); ui.grid.append(tile); return tile;
  }
  function mountSelf() { const me = participant(currentCall.selfSessionId); const tile = mountTile(currentCall.selfSessionId, me?.name || "Bạn", true); tile.querySelector("video").srcObject = localStream; tile.classList.toggle("has-video", localStream.getVideoTracks().length > 0); }
  function ensurePeer(remoteID) {
    if (peers.has(remoteID)) return peers.get(remoteID);
    const pc = new RTCPeerConnection({ iceServers: currentCall.ice_servers || [{ urls: ["stun:stun.l.google.com:19302"] }] });
    const state = { pc, pendingIce: [], queue: Promise.resolve(), offerStarted: false, offerID: "", closed: false, restartTimer:null, retries:0 };
    const remoteVideo = new MediaStream(), remoteAudio = new MediaStream();
    const tile = mountTile(remoteID, participant(remoteID)?.name);
    const video = tile.querySelector("video"), audio = document.createElement("audio");
    video.srcObject = remoteVideo;
    audio.srcObject = remoteAudio;
    audio.autoplay = true;
    tile.append(audio);
    pc.ontrack = ({ track }) => {
      if (track.kind === "audio") {
        remoteAudio.addTrack(track);
        audio.play().catch(() => { if (!state.closed) ui.resume.hidden = false; });
        return;
      }
      remoteVideo.addTrack(track);
      const updateVideo = () => tile.classList.toggle("has-video",remoteVideo.getVideoTracks().some(video => !video.muted && video.readyState === "live"));
      for (const event of ["mute","unmute","ended"]) track.addEventListener(event,updateVideo);
      updateVideo();
      video.play().catch(() => {});
    };
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && !state.closed && currentCall) {
        void api.groupSignal(currentCall.id, "group-call.ice", currentCall.selfSessionId, remoteID, candidate.toJSON()).catch(() => scheduleRestart(remoteID));
      }
    };
    pc.onconnectionstatechange = () => {
      if (state.closed) return;
      tile.querySelector("small").textContent = ({ connected: "Đã kết nối", connecting: "Đang kết nối…", disconnected: "Đang kết nối lại…", failed: "Kết nối gián đoạn" })[pc.connectionState] || "Đang chuẩn bị…";
      if (pc.connectionState === "connected") {
        clearTimeout(state.restartTimer); state.restartTimer = null; state.retries = 0;
      } else if (["disconnected","failed"].includes(pc.connectionState)) scheduleRestart(remoteID);
    };
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    if (currentCall.media_type === "video" && !localStream.getVideoTracks().length) {
      pc.addTransceiver("video", { direction:"recvonly" });
    }
    peers.set(remoteID, state);
    return state;
  }
  function enqueue(remoteID, task) {
    const state = ensurePeer(remoteID);
    state.queue = state.queue.then(() => !state.closed && task(state)).catch(error => {
      if (!state.closed) { console.error("Group peer signaling failed",error); scheduleRestart(remoteID); }
    });
    return state.queue;
  }
  function scheduleRestart(remoteID) {
    const state = peers.get(remoteID);
    if (!currentCall || currentCall.selfSessionId >= remoteID || !state || state.restartTimer || state.retries >= 3) return;
    state.restartTimer = setTimeout(async () => {
      state.restartTimer = null;
      if (state.closed || state.pc.connectionState === "connected") return;
      state.retries += 1;
      await startPeer(remoteID,true);
      if (!state.closed && state.pc.connectionState !== "connected") scheduleRestart(remoteID);
    }, 6000 * (state.retries + 1));
  }
  function startPeer(remoteID, restart = false) {
    if (!currentCall || currentCall.selfSessionId >= remoteID) return;
    const state = ensurePeer(remoteID);
    if (state.offerStarted && !restart) return;
    state.offerStarted = true;
    return enqueue(remoteID, async ({ pc }) => {
      if (restart && pc.signalingState === "have-local-offer") await pc.setLocalDescription({type:"rollback"});
      if (pc.signalingState !== "stable") return;
      const offer = await pc.createOffer(restart ? {iceRestart:true} : undefined);
      await pc.setLocalDescription(offer);
      state.offerID = crypto.randomUUID();
      if (!state.closed && currentCall) {
        await api.groupSignal(currentCall.id, "group-call.offer", currentCall.selfSessionId, remoteID,
          { ...pc.localDescription.toJSON(), offer_id: state.offerID });
      }
      if (!restart && pc.connectionState !== "connected") scheduleRestart(remoteID);
    });
  }
  async function addIce(state, candidate) {
    try { await state.pc.addIceCandidate(candidate); }
    catch (error) { if (error.name !== "OperationError") throw error; }
  }
  function iceMatchesDescription(state, candidate) {
    return !candidate.usernameFragment || state.pc.remoteDescription?.sdp.includes("a=ice-ufrag:" + candidate.usernameFragment);
  }
  async function flushIce(state) {
    const queued = state.pendingIce;
    state.pendingIce = [];
    for (const candidate of queued) if (!state.closed && iceMatchesDescription(state,candidate)) await addIce(state,candidate);
  }
  function applySnapshot(snapshot) {
    if (!currentCall || snapshot.id !== currentCall.id || Number(snapshot.version) < Number(currentCall.version || 0)) return;
    currentCall = { ...currentCall, ...snapshot, selfSessionId: currentCall.selfSessionId }; const readyIDs = new Set();
    for (const person of currentCall.participants || []) if (person.status === "ready" && person.session_id !== currentCall.selfSessionId) { readyIDs.add(person.session_id); ensurePeer(person.session_id); void startPeer(person.session_id); }
    for (const id of [...peers.keys()]) if (!readyIDs.has(id)) removePeer(id); renderCount(); setCard(currentCall);
  }
  function renderCount() { const count = (currentCall?.participants || []).filter((p) => p.status === "ready").length; ui.status.textContent = count <= 1 ? "Đang chờ thành viên khác…" : `${count} người trong cuộc gọi`; ui.endAll.hidden = currentCall?.created_by !== selfUserID; }
  function removePeer(id) { const state = peers.get(id); if (state) { clearTimeout(state.restartTimer); state.closed = true; state.pc.close(); peers.delete(id); } ui.grid.querySelector(`[data-session-id="${CSS.escape(id)}"]`)?.remove(); }
  async function signal(event) {
    const call = currentCall;
    const remoteID = event.from_session_id;
    if (!call || event.call_id !== call.id || event.target_session_id !== call.selfSessionId) return;
    if (!participant(remoteID) || participant(remoteID).status !== "ready") {
      const latest = await api.groupGet(call.id);
      if (currentCall?.selfSessionId !== call.selfSessionId) return;
      applySnapshot(latest);
      if (participant(remoteID)?.status !== "ready") return;
    }
    // A slow answer request for one participant must not pause the other peers.
    void enqueue(remoteID, async state => {
      const {pc} = state;
      if (event.type === "group-call.offer") {
        await pc.setRemoteDescription(event.payload);
        await flushIce(state);
        await pc.setLocalDescription(await pc.createAnswer());
        if (!state.closed) {
          await api.groupSignal(call.id,"group-call.answer",call.selfSessionId,remoteID,
            { ...pc.localDescription.toJSON(), offer_id: event.payload.offer_id });
        }
      } else if (event.type === "group-call.answer") {
        if (pc.signalingState !== "have-local-offer" || (event.payload.offer_id && event.payload.offer_id !== state.offerID)) return;
        await pc.setRemoteDescription(event.payload);
        await flushIce(state);
      } else if (pc.remoteDescription && iceMatchesDescription(state,event.payload)) await addIce(state,event.payload);
      else if (state.pendingIce.length < 128) state.pendingIce.push(event.payload);
    });
  }
  async function handle(event) {
    if (!event.type?.startsWith("group-call.")) return;
    if (["group-call.offer", "group-call.answer", "group-call.ice"].includes(event.type)) return signal(event);
    const room = { id: event.call_id, thread_id: event.thread_id, ...(event.payload || {}) };
    if (event.type === "group-call.ended") { if (currentCall?.id === room.id) cleanup(); if (currentThread?.id === room.thread_id) setCard(null); return; }
    if (currentCall?.id === room.id) { if (Number(room.version) > Number(currentCall.version || 0) + 1) { try { applySnapshot(await api.groupGet(room.id)); } catch (_) {} } else applySnapshot(room); }
    else if (currentThread?.id === room.thread_id) setCard(room);
  }
  async function reconcile() {
    const call = currentCall;
    if (!call) return;
    try {
      const latest = await api.groupGet(call.id);
      if (currentCall?.selfSessionId !== call.selfSessionId) return;
      if (latest.status === "ended") cleanup();
      else {
        applySnapshot(latest);
        for (const [id, state] of peers) {
          if (state.pc.connectionState !== "connected") { state.retries = 0; scheduleRestart(id); }
        }
      }
    } catch (error) {
      if ([403,404].includes(error.status) && currentCall?.selfSessionId === call.selfSessionId) cleanup();
    }
  }
  function cleanup() { joining = null; for (const id of [...peers.keys()]) removePeer(id); localStream?.getTracks().forEach((track) => track.stop()); localStream = null; currentCall = null; ui.grid?.replaceChildren(); if (ui.panel) ui.panel.hidden = true; if (ui.resume) ui.resume.hidden = true; setCard(null); if (currentThread?.kind === "group") void observeThread(currentThread, selfUserID); }
  async function leave() { const id = currentCall?.id, session = currentCall?.selfSessionId; cleanup(); if (id && session) try { await api.groupLeave(id, session); } catch (_) {} }
  async function endAll() { const id = currentCall?.id; if (!id) return; try { await api.groupEnd(id); cleanup(); } catch (error) { showError(error.message); } }

  window.addEventListener("DOMContentLoaded", () => {
    Object.assign(ui, { card: $("group-call-card"), cardText: $("group-call-card-text"), join: $("join-group-call"), panel: $("group-call-panel"), grid: $("group-call-grid"), title: $("group-call-title"), status: $("group-call-status"), mic: $("group-mic-btn"), camera: $("group-camera-btn"), leave: $("leave-group-call-btn"), endAll: $("end-group-call-btn") });
    ui.resume = $("group-resume-audio");
    ui.resume.onclick = async () => {
      const tracks = [...ui.grid.querySelectorAll("audio")].filter(audio => audio.srcObject?.getAudioTracks().length);
      const results = await Promise.allSettled(tracks.map(audio => audio.play()));
      ui.resume.hidden = !currentCall || results.every(result => result.status === "fulfilled");
    };
    ui.mic.onclick = () => { const track = localStream?.getAudioTracks()[0]; if (track) { track.enabled = !track.enabled; ui.mic.setAttribute("aria-pressed", String(!track.enabled)); ui.mic.textContent = track.enabled ? "Mic" : "Bật mic"; } };
    ui.camera.onclick = () => { const track = localStream?.getVideoTracks()[0]; if (track) { track.enabled = !track.enabled; ui.camera.setAttribute("aria-pressed", String(!track.enabled)); ui.camera.textContent = track.enabled ? "Camera" : "Bật camera"; } };
    ui.leave.onclick = () => void leave(); ui.endAll.onclick = () => void endAll(); $("minimize-group-call-btn").onclick = () => { ui.panel.hidden = true; setCard(currentCall); };
  });
  window.MiniHermesGroupCalls = { start, observeThread, reconcile, handleEvent: (event) => { serial = serial.then(() => handle(event)).catch(console.error); } };
})();
