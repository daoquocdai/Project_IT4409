(function () {
  const api = window.MiniHermesCallAPI;
  const peers = new Map();
  const videoProfiles = {
    normal: { maxBitrate:420000, maxFramerate:16, scaleResolutionDownBy:1 },
    shared: { maxBitrate:250000, maxFramerate:14, scaleResolutionDownBy:1 },
    low: { maxBitrate:100000, maxFramerate:9, scaleResolutionDownBy:2 },
  };
  let currentCall = null, localStream = null, currentThread = null, selfUserID = "", serial = Promise.resolve(), joining = null;
  let heartbeatTimer = null, heartbeatPending = false, starting = false;
  let qualityTimer = null, speaker, sharing;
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
    if (starting) return;
    starting = true;
    try { const room = await api.groupCreate(thread.id, mediaType); setCard(room); await join(room); }
    catch (error) { showError(error.message); }
    finally { starting = false; }
  }
  async function join(room) {
    if (currentCall || joining) return;
    const attempt = { id: room.id };
    joining = attempt;
    ui.panel.hidden = false; ui.title.textContent = currentThread?.name || "Cuộc gọi nhóm"; ui.status.textContent = "Đang xin quyền thiết bị…";
    ui.network.hidden = true;
    ui.endAll.hidden = true;
    ui.camera.hidden = room.media_type !== "video";
    ui.mic.disabled = ui.camera.disabled = true;
    speaker.reset();
    try {
      const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      const video = room.media_type === "video" ? (api.videoConstraints?.(480,270,16) || {}) : false;
      if (ui.waitingAvatar) api.paintAvatar?.(ui.waitingAvatar,room.created_by,room.creator_name);
      api.paintAvatar?.($("group-blurred-avatar"),room.created_by,room.creator_name);
      ui.panel.classList.toggle("waiting-for-group",room.media_type === "video");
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
      sharing?.attach(localStream.getVideoTracks().length ? currentCall : null);
      ui.camera.hidden = !localStream.getVideoTracks().length;
      for (const [button,label] of [[ui.mic,"Tắt mic"],[ui.camera,"Tắt camera"]]) {
        button.disabled = false;
        button.setAttribute("aria-pressed","false");
        button.textContent = label;
      }
      const ready = await api.groupReady(room.id, currentCall.selfSessionId);
      if (joining === attempt) {
        applySnapshot(ready);
        heartbeatTimer = setInterval(refreshMembership,30000);
        if (room.media_type === "video") qualityTimer = setInterval(sampleVideoQuality,3000);
      }
    } catch (error) {
      if (joining !== attempt) return;
      void leave();
      showError(error.message === "group call is full" ? "Cuộc gọi nhóm đã đủ 6 người." : `Không thể tham gia cuộc gọi: ${error.message}`);
    } finally {
      if (joining === attempt) joining = null;
    }
  }
  async function refreshMembership() {
    const call = currentCall;
    if (!call || joining || heartbeatPending) return;
    heartbeatPending = true;
    try {
      const snapshot = await api.groupReady(call.id,call.selfSessionId);
      if (currentCall?.selfSessionId === call.selfSessionId) applySnapshot(snapshot);
    } catch (error) {
      if ([403,404,409].includes(error.status) && currentCall?.selfSessionId === call.selfSessionId) cleanup();
    } finally {
      heartbeatPending = false;
    }
  }
  function participant(sessionID) { return currentCall?.participants?.find((item) => item.session_id === sessionID); }
  function mountTile(sessionID, name, own = false) {
    let tile = ui.grid.querySelector(`[data-session-id="${CSS.escape(sessionID)}"]`); if (tile) return tile;
    tile = document.createElement("article"); tile.className = "group-call-tile"; tile.dataset.sessionId = sessionID;
    const media = document.createElement("video"); media.autoplay = true; media.playsInline = true; media.muted = true;
    const avatar = document.createElement("span"); avatar.className = "group-call-avatar";
    api.paintAvatar?.(avatar,participant(sessionID)?.user_id,name);
    const label = document.createElement("strong"); label.textContent = own ? `${name || "Bạn"} (Bạn)` : name || "Thành viên";
    const status = document.createElement("small"); status.textContent = own ? "Đã kết nối" : "Đang kết nối…";
    tile.append(media, avatar, label, status); ui.grid.append(tile); return tile;
  }
  function mountSelf() { const me = participant(currentCall.selfSessionId); const tile = mountTile(currentCall.selfSessionId, me?.name || "Bạn", true); tile.querySelector("video").srcObject = localStream; tile.classList.toggle("has-video", localStream.getVideoTracks().length > 0); }
  function ensurePeer(remoteID) {
    if (peers.has(remoteID)) return peers.get(remoteID);
    const pc = new RTCPeerConnection({ iceServers: currentCall.ice_servers || [{ urls: ["stun:stun.l.google.com:19302"] }] });
    const state = {
      pc, remoteID, pendingIce: [], queue: Promise.resolve(), offerStarted: false, offerID: "",
      closed: false, restartTimer:null, retries:0, videoSender:null, mediaQueue:Promise.resolve(),
      lowQuality:false,
      weakSamples:0, healthySamples:0, sampling:false, appliedProfile:"",
      lastReconnectRequest:0, lastRequestedRestart:0
    };
    const remoteVideo = new MediaStream(), remoteAudio = new MediaStream();
    const tile = mountTile(remoteID, participant(remoteID)?.name);
    const video = tile.querySelector("video"), audio = document.createElement("audio");
    video.srcObject = remoteVideo;
    audio.srcObject = remoteAudio;
    audio.autoplay = true;
    tile.append(audio);
    pc.ontrack = ({ track }) => {
      if (state.closed) return;
      if (track.kind === "audio") {
        remoteAudio.addTrack(track);
        speaker.play(audio);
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
        syncOutgoingVideo(state);
      } else if (["disconnected","failed"].includes(pc.connectionState)) recoverPeer(state);
      renderCount();
    };
    for (const track of localStream.getTracks()) {
      const sender = pc.addTrack(track,localStream);
      if (track.kind === "video") state.videoSender = sender;
    }
    if (currentCall.media_type === "video" && !localStream.getVideoTracks().length) {
      pc.addTransceiver("video", { direction:"recvonly" });
    }
    peers.set(remoteID, state);
    syncOutgoingVideo(state);
    return state;
  }

  function syncOutgoingVideo(state) {
    if (!state.videoSender || state.closed) return;
    state.mediaQueue = state.mediaQueue.then(async () => {
      if (state.closed) return;
      const camera = localStream?.getVideoTracks()[0];
      const track = sharing?.track() || (camera?.enabled ? camera : null);
      const sender = state.videoSender;
      if (sender.track !== track) {
        await sender.replaceTrack(track);
        state.appliedProfile = "";
      }
      if (!track || state.closed) return;
      const profile = state.lowQuality ? "low" : peers.size >= 3 ? "shared" : "normal";
      if (state.appliedProfile === profile) return;
      const parameters = sender.getParameters();
      if (!parameters.encodings?.length) return;
      for (const encoding of parameters.encodings) Object.assign(encoding,videoProfiles[profile]);
      await sender.setParameters(parameters);
      state.appliedProfile = profile;
    }).catch(error => {
      if (!state.closed && error.name !== "InvalidStateError") console.debug("Group video settings:",error.message);
    });
  }

  async function samplePeerQuality(state) {
    if (state.sampling || state.closed || state.pc.connectionState !== "connected" || !state.videoSender?.track) return;
    state.sampling = true;
    try {
      const stats = await state.pc.getStats();
      if (state.closed) return;
      const reports = [...stats.values()];
      const transport = reports.find(report => report.type === "transport" && report.selectedCandidatePairId);
      const pair = stats.get(transport?.selectedCandidatePairId) ||
        reports.find(report => report.type === "candidate-pair" && report.nominated && report.state === "succeeded");
      const bitrate = pair?.availableOutgoingBitrate, delay = pair?.currentRoundTripTime;
      const video = reports.find(report => report.type === "outbound-rtp" && report.kind === "video");
      const loss = stats.get(video?.remoteId)?.fractionLost;
      if (![bitrate,delay,loss].some(Number.isFinite)) return;
      const weak = bitrate < 220000 || delay > 0.45 || loss > 0.08;
      state.weakSamples = weak ? state.weakSamples + 1 : 0;
      const healthy = !weak && !(bitrate < 450000) && !(delay > 0.25) && !(loss > 0.04);
      state.healthySamples = healthy ? state.healthySamples + 1 : 0;
      if (state.weakSamples >= 2) state.lowQuality = true;
      if (state.healthySamples >= 4) state.lowQuality = false;
      syncOutgoingVideo(state);
    } catch (_) {
      // Some browsers do not expose all metrics or the peer may have just closed.
    } finally {
      state.sampling = false;
    }
  }

  async function sampleVideoQuality() {
    const owner = currentCall?.selfSessionId;
    if (!owner) return;
    await Promise.all([...peers.values()].map(samplePeerQuality));
    if (currentCall?.selfSessionId === owner) renderCount();
  }

  function enqueue(remoteID, task) {
    const state = ensurePeer(remoteID);
    state.queue = state.queue.then(() => !state.closed && task(state)).catch(error => {
      if (!state.closed) { console.error("Group peer signaling failed",error); scheduleRestart(remoteID); }
    });
    return state.queue;
  }
  function recoverPeer(state) {
    if (!currentCall || state.closed || navigator.onLine === false) return;
    const {id,selfSessionId} = currentCall;
    if (selfSessionId < state.remoteID) {
      scheduleRestart(state.remoteID);
    } else if (Date.now() - state.lastReconnectRequest >= 10000) {
      state.lastReconnectRequest = Date.now();
      void api.groupSignal(id,"group-call.reconnect",selfSessionId,state.remoteID,{}).catch(() => {
        state.lastReconnectRequest = 0;
      });
    }
  }

  function scheduleRestart(remoteID, requested = false) {
    const state = peers.get(remoteID);
    if (!currentCall || navigator.onLine === false || currentCall.selfSessionId >= remoteID ||
        !state || state.restartTimer !== null || state.retries >= 3) return;
    state.restartTimer = setTimeout(async () => {
      state.restartTimer = null;
      if (state.closed || navigator.onLine === false || (!requested && state.pc.connectionState === "connected")) return;
      state.retries += 1;
      await startPeer(remoteID,true);
      if (!state.closed && state.pc.connectionState !== "connected") scheduleRestart(remoteID);
    }, requested ? 500 : 6000 * (state.retries + 1));
  }
  function startPeer(remoteID, restart = false) {
    if (!currentCall || currentCall.selfSessionId >= remoteID) return;
    const state = ensurePeer(remoteID);
    if (state.offerStarted && !restart) return;
    state.offerStarted = true;
    return enqueue(remoteID, async ({ pc }) => {
      await state.mediaQueue;
      if (state.closed) return;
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
    for (const id of [...peers.keys()]) if (!readyIDs.has(id)) removePeer(id);
    for (const state of peers.values()) syncOutgoingVideo(state);
    renderCount();
    setCard(currentCall);
  }
  function renderCount() {
    const count = (currentCall?.participants || []).filter((p) => p.status === "ready").length;
    ui.status.textContent = count <= 1 ? "Đang chờ thành viên khác…" : `${count}/6 người trong cuộc gọi`;
    const connections = [...peers.values()];
    const recovering = connections.some(({pc}) => ["disconnected","failed"].includes(pc.connectionState));
    const reduced = connections.some(state => state.lowQuality && state.videoSender?.track);
    const notice = navigator.onLine === false ? "Mất mạng. Đang chờ kết nối lại…" :
      recovering ? "Đang kết nối lại với thành viên…" :
      reduced ? "Mạng yếu · Đã giảm chất lượng video" : "";
    ui.network.hidden = !notice;
    if (ui.network.textContent !== notice) ui.network.textContent = notice;
    ui.panel.classList.toggle("waiting-for-group",currentCall?.media_type === "video" && count <= 1);
    ui.endAll.hidden = currentCall?.created_by !== selfUserID;
  }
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
    if (event.type === "group-call.reconnect") {
      const state = peers.get(remoteID);
      if (!state || call.selfSessionId >= remoteID || Date.now() - state.lastRequestedRestart < 10000) return;
      state.lastRequestedRestart = Date.now();
      scheduleRestart(remoteID,true);
      return;
    }
    // A slow answer request for one participant must not pause the other peers.
    void enqueue(remoteID, async state => {
      const {pc} = state;
      if (event.type === "group-call.offer") {
        await state.mediaQueue;
        if (state.closed) return;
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
    if (["group-call.offer", "group-call.answer", "group-call.ice", "group-call.reconnect"].includes(event.type)) return signal(event);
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
          if (state.pc.connectionState !== "connected") { state.retries = 0; recoverPeer(state); }
        }
      }
    } catch (error) {
      if ([403,404].includes(error.status) && currentCall?.selfSessionId === call.selfSessionId) cleanup();
    }
  }
  function cleanup(refreshCard = true) {
    joining = null;
    sharing?.attach(null);
    clearInterval(heartbeatTimer);
    clearInterval(qualityTimer);
    heartbeatTimer = qualityTimer = null;
    for (const id of [...peers.keys()]) removePeer(id);
    localStream?.getTracks().forEach(track => track.stop());
    localStream = currentCall = null;
    ui.grid?.replaceChildren();
    speaker?.reset();
    if (ui.panel) ui.panel.hidden = true;
    setCard(null);
    if (refreshCard && currentThread?.kind === "group") void observeThread(currentThread,selfUserID);
  }
  async function leave() {
    const call = currentCall;
    cleanup(false);
    if (!call) return;
    try {
      const latest = await api.groupLeave(call.id,call.selfSessionId);
      if (!currentCall && currentThread?.id === call.thread_id) setCard(latest);
    } catch (_) {}
  }
  async function endAll() {
    const call = currentCall;
    if (!call || call.created_by !== selfUserID) return;
    const accepted = await confirmAction({
      title: "Kết thúc cuộc gọi cho tất cả?",
      detail: "Mọi người sẽ rời phòng gọi. Nếu chỉ muốn rời phòng, hãy chọn Hủy rồi Rời cuộc gọi.",
      label: "Kết thúc cho tất cả", danger: true
    });
    if (!accepted || currentCall?.id !== call.id || currentCall?.selfSessionId !== call.selfSessionId ||
        currentCall?.created_by !== selfUserID) return;
    try {
      await api.groupEnd(call.id);
      if (currentCall?.selfSessionId === call.selfSessionId) cleanup();
    } catch (error) {
      showError(error.message);
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    Object.assign(ui, { card: $("group-call-card"), cardText: $("group-call-card-text"), join: $("join-group-call"), panel: $("group-call-panel"), grid: $("group-call-grid"), title: $("group-call-title"), status: $("group-call-status"), mic: $("group-mic-btn"), camera: $("group-camera-btn"), leave: $("leave-group-call-btn"), endAll: $("end-group-call-btn") });
    ui.waitingAvatar = $("group-waiting-avatar");
    ui.network = $("group-call-network");
    speaker = api.createSpeakerControl($("group-speaker-btn"),() => ui.grid.querySelectorAll("audio"));
    sharing = api.screenControl?.($("group-share-screen"), track => {
      if (!currentCall) return;
      ui.camera.disabled = Boolean(track);
      const tile = mountTile(currentCall.selfSessionId);
      tile.querySelector("video").srcObject = track ? new MediaStream([track]) : localStream;
      tile.classList.toggle("has-video",Boolean(track || localStream.getVideoTracks()[0]?.enabled));
      for (const state of peers.values()) syncOutgoingVideo(state);
    });
    ui.mic.onclick = () => { const track = localStream?.getAudioTracks()[0]; if (track) { track.enabled = !track.enabled; ui.mic.setAttribute("aria-pressed", String(!track.enabled)); ui.mic.textContent = track.enabled ? "Tắt mic" : "Bật mic"; } };
    ui.camera.onclick = () => {
      const track = localStream?.getVideoTracks()[0];
      if (!track) return;
      track.enabled = !track.enabled;
      ui.grid.querySelector(`[data-session-id="${CSS.escape(currentCall.selfSessionId)}"]`)?.classList.toggle("has-video",track.enabled);
      ui.camera.setAttribute("aria-pressed", String(!track.enabled));
      ui.camera.textContent = track.enabled ? "Tắt camera" : "Bật camera";
      for (const state of peers.values()) syncOutgoingVideo(state);
    };
    ui.leave.onclick = () => void leave(); ui.endAll.onclick = () => void endAll(); $("minimize-group-call-btn").onclick = () => { ui.panel.hidden = true; setCard(currentCall); };
  });
  window.addEventListener("pagehide",() => {
    const call = currentCall;
    cleanup(false);
    if (call) void api.groupLeave(call.id,call.selfSessionId).catch(() => {});
  });
  window.addEventListener("offline",() => { if (currentCall) renderCount(); });
  window.addEventListener("online",() => {
    if (!currentCall) return;
    renderCount();
    void refreshMembership();
    void reconcile();
  });
  document.addEventListener("visibilitychange",() => {
    if (document.visibilityState === "visible") void refreshMembership();
  });
  window.MiniHermesGroupCalls = { start, observeThread, reconcile, shutdown: leave,
    closeThread(id) {
      if (currentCall?.thread_id === id || (joining && currentThread?.id === id)) cleanup(false);
      if (currentThread?.id === id) setCard(null);
    }, handleEvent: (event) => { serial = serial.then(() => handle(event)).catch(console.error); } };
})();
