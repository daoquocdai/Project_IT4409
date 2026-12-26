(function () {
  const api = window.MiniHermesCallAPI;
  const ui = {};
  let call = null, peer = null, stream = null, pendingIce = [], serial = Promise.resolve();
  let connectedReported = false, durationTimer = null, connectedAt = 0, disconnectTimer = null;
  let recoveries = 0;
  let speaker, sharing, heartbeatTimer, cameraSender, session = 0;
  let starting = false;
  let ringAudio, ringBuffer, ringSource, ringingCall, ringTimer;
  const byID = (id) => document.getElementById(id);
  const setStatus = (text) => { ui.status.textContent = text; };
  function unlockRingtone() {
    if (!window.AudioContext) return null;
    ringAudio ??= new window.AudioContext();
    if (ringAudio.state !== "running") void ringAudio.resume().catch(() => {});
    return ringAudio;
  }
  function stopRinging() {
    clearTimeout(ringTimer);
    ringingCall = null;
    ringSource?.stop();
    ringSource = null;
  }
  async function startRinging(value) {
    stopRinging();
    const deadline = Date.parse(value.ring_expires_at);
    const remaining = Number.isFinite(deadline) ? Math.min(30000, deadline - Date.now()) : 30000;
    if (remaining <= 0) return;

    ringingCall = value;
    ringTimer = setTimeout(stopRinging, remaining);
    try {
      const context = unlockRingtone();
      if (!context) return;
      // Joseph Sardin, Tone, Ringback Tone #3 (CC0): https://bigsoundbank.com/tone-ringback-tone-3-s1617.html
      ringBuffer ??= fetch("/call-ring.mp3").then((response) => {
        if (!response.ok) throw new Error("Không tải được âm báo cuộc gọi.");
        return response.arrayBuffer();
      }).then((data) => context.decodeAudioData(data)).catch((error) => {
        ringBuffer = null;
        throw error;
      });
      const buffer = await ringBuffer;
      if (ringingCall !== value) return;

      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = value.isCaller ? 750 : 1100;
      gain.gain.setValueAtTime(0,context.currentTime);
      gain.gain.linearRampToValueAtTime(value.isCaller ? 0.14 : 0.35,context.currentTime + 0.04);
      source.connect(filter).connect(gain).connect(context.destination);
      source.onended = () => { filter.disconnect(); gain.disconnect(); };
      source.start();
      ringSource = source;
    } catch (_) {
      if (ringingCall === value) stopRinging();
    }
  }
  // Browsers may suspend playback until the first interaction with this page.
  document.addEventListener("pointerup", unlockRingtone, { passive: true });
  document.addEventListener("keydown", unlockRingtone);
  function shutdown() {
    session++;
    if (call && (call.isCaller || call.acceptedHere)) void finish();
    else if (call) cleanup();
    else stopRinging();
  }
  window.addEventListener("pagehide", shutdown);
  async function heartbeat(owner) {
    if (call !== owner || peer?.connectionState !== "connected") return;
    try { await api.connected(owner.id); }
    catch (error) {
      if (call === owner && [401,403,404,409].includes(error.status)) cleanup();
    }
  }
  function peerName(value) { return value?.peerName || value?.caller_name || "Người dùng Mini Hermes"; }
  function showPanel(value) {
    ui.incoming.hidden = true;
    ui.panel.hidden = false;
    ui.peer.textContent = peerName(value);
    ui.camera.disabled = false;
    ui.camera.hidden = value.media_type !== "video";
    ui.panel.classList.remove("has-remote-video","has-local-video");
    speaker.reset();
    const remoteID = value.isCaller ? value.callee_id : value.caller_id;
    api.paintAvatar(ui.waitingAvatar,remoteID,peerName(value));
    api.paintAvatar(byID("call-blurred-avatar"),remoteID,peerName(value));
  }
  async function prepare(value) {
    showPanel(value); setStatus("Đang xin quyền thiết bị…");
    const media = await navigator.mediaDevices.getUserMedia({
      audio: {echoCancellation:true,noiseSuppression:true},
      video: value.media_type === "video" ? api.videoConstraints() : false
    });
    if (call !== value) { media.getTracks().forEach((track) => track.stop()); throw new Error("Cuộc gọi đã kết thúc."); }
    stream = media;
    ui.local.srcObject = stream;
    ui.panel.classList.toggle("has-local-video",stream.getVideoTracks().length > 0);
    for (const [button,label] of [[ui.camera,"Tắt camera"],[ui.mic,"Tắt mic"]]) {
      button.textContent = label;
      button.setAttribute("aria-pressed","false");
    }
    const config = await api.ice(value.id);
    if (call !== value) throw new Error("Cuộc gọi đã kết thúc.");
    peer = new RTCPeerConnection({ iceServers: config.iceServers || [] });
    stream.getTracks().forEach((track) => {
      const sender = peer.addTrack(track, stream);
      if (track.kind === "video") cameraSender = sender;
    });
    sharing?.attach(cameraSender ? value : null);
    const remote = new MediaStream(); ui.remote.srcObject = remote;
    peer.ontrack = ({track}) => {
      remote.addTrack(track);
      if (track.kind === "video") {
        const update = () => {
          if (call === value) ui.panel.classList.toggle("has-remote-video",
            remote.getVideoTracks().some(video => !video.muted && video.readyState === "live"));
        };
        for (const event of ["mute","unmute","ended"]) track.addEventListener(event,update);
        update();
      }
      if (call === value) speaker.play(ui.remote);
    };
    peer.onicecandidate = ({ candidate }) => { if (candidate && call) void api.signal(call.id, "call.ice", candidate.toJSON()).catch(() => {}); };
    peer.onconnectionstatechange = () => {
      if (!peer || !call) return;
      if (peer.connectionState === "connected") { clearTimeout(disconnectTimer); disconnectTimer = null; recoveries = 0; setStatus("Đã kết nối"); startDuration(); if (!connectedReported) {
        connectedReported = true;
        void heartbeat(value);
        heartbeatTimer = setInterval(()=>void heartbeat(value),30000);
      } }
      else if (peer.connectionState === "connecting") setStatus("Đang kết nối…");
      else if (["disconnected","failed"].includes(peer.connectionState)) scheduleRecovery();
    };
  }
  function scheduleRecovery() {
    if (disconnectTimer !== null || !call || !peer) return;
    const owner = call;
    const connection = peer;
    setStatus("Đang kết nối lại…");
    disconnectTimer = setTimeout(async () => {
      disconnectTimer = null;
      if (call !== owner || peer !== connection || connection.connectionState === "connected") return;
      if (!owner.isCaller || !owner.accepted || recoveries >= 2) { await finish("failed"); return; }
      recoveries += 1;
      try {
        if (connection.signalingState === "have-local-offer") await connection.setLocalDescription({type:"rollback"});
        if (call !== owner || peer !== connection) return;
        await sendOffer(true);
      } catch (_) {}
      if (call === owner && connection.connectionState !== "connected") scheduleRecovery();
    }, owner.isCaller ? 6500 : 24000);
  }
  function startDuration() { if (durationTimer) return; connectedAt = Date.now(); durationTimer = setInterval(() => { const seconds = Math.floor((Date.now()-connectedAt)/1000); ui.duration.textContent = `${String(Math.floor(seconds/60)).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`; },1000); }
  async function sendOffer(restart = false) {
    const connection = peer, owner = call;
    const offer = await connection.createOffer(restart ? {iceRestart:true} : undefined);
    if (peer !== connection || call !== owner) return;
    await connection.setLocalDescription(offer);
    if (peer === connection && call === owner) await api.signal(owner.id,"call.offer",connection.localDescription.toJSON());
  }
  async function receiveOffer(offer) { await peer.setRemoteDescription(offer); await flushIce(); const answer=await peer.createAnswer();await peer.setLocalDescription(answer);await api.signal(call.id,"call.answer",peer.localDescription.toJSON()); }
  function iceMatchesDescription(connection, candidate) {
    return !candidate.usernameFragment || connection.remoteDescription?.sdp.includes("a=ice-ufrag:" + candidate.usernameFragment);
  }
  async function addIce(candidate) {
    try { await peer.addIceCandidate(candidate); }
    catch (error) { if (error.name !== "OperationError") throw error; }
  }
  async function flushIce() {
    const queued = pendingIce;
    pendingIce = [];
    for (const candidate of queued) if (peer && iceMatchesDescription(peer,candidate)) await addIce(candidate);
  }
  function cleanup(){
    sharing?.attach(null);
    cameraSender = null;
    byID("restore-call").hidden = true;
    clearInterval(heartbeatTimer);
    stopRinging();clearInterval(durationTimer);clearTimeout(disconnectTimer);durationTimer=null;disconnectTimer=null;recoveries=0;peer?.close();peer=null;stream?.getTracks().forEach((track)=>track.stop());stream=null;ui.local.srcObject=null;ui.remote.srcObject=null;speaker.reset();ui.panel.hidden=true;ui.incoming.hidden=true;ui.duration.textContent="00:00";pendingIce=[];connectedReported=false;call=null;}
  async function finish(reason=""){const id=call?.id;cleanup();if(id)try{await api.end(id,reason);}catch(_) {}}
  async function reconcile() {
    const observed = call;
    if (!observed) return;
    try {
      const latest = await api.get(observed.id);
      if (call !== observed) return;
      if (latest.status !== "ringing") stopRinging();
      if (latest.status === "ended") {
        cleanup();
        if (latest.end_reason === "missed") showMissedCallNotice(observed);
      } else if (!peer && latest.status !== "ringing") {
        showError("Kết nối cuộc gọi bị gián đoạn. Vui lòng thử lại.");
        await finish("failed");
      }
      if (peer && ["disconnected","failed"].includes(peer.connectionState)) scheduleRecovery();
    } catch (error) {
      if (call === observed && [403,404].includes(error.status)) cleanup();
    }
  }
  async function start(thread, mediaType) {
    if (thread?.kind !== "direct" || starting) return;
    if (call) { setStatus("Bạn đang trong một cuộc gọi."); return; }
    starting = true;
    let outgoing;
    const generation = session;
    try {
      const created = await api.create(thread.id, mediaType);
      if (session !== generation || call) return;
      outgoing = call = { ...created, peerName: thread.peer?.username, isCaller: true };
      if (created.status === "ringing") void startRinging(outgoing);
      outgoing.ready = prepare(outgoing);
      await outgoing.ready;
      if (call === outgoing && !outgoing.accepted) setStatus("Đang đổ chuông…");
    } catch (error) {
      if (outgoing && call !== outgoing) return;
      if (outgoing) await finish("failed");
      showError(error.status === 409 ? "Bạn hoặc người nhận đang có cuộc gọi khác." : error.message);
    } finally {
      starting = false;
    }
  }
  async function accept() {
    const incoming = call;
    if (!incoming || incoming.isCaller || incoming.acceptedHere) return;
    stopRinging();
    incoming.acceptedHere = true;
    try {
      incoming.ready = prepare(incoming);
      await incoming.ready;
      if (call !== incoming) return;
      await api.accept(incoming.id);
      if (call === incoming) setStatus("Đang kết nối…");
    } catch (error) {
      if (call !== incoming) return;
      await finish("failed");
      showError("Không thể nhận cuộc gọi: " + error.message);
    }
  }
  async function handle(event){
    if (event.type === "call.invited") {
      if (event.status && event.status !== "ringing") return;
      if (call) {
        if (call.id !== event.call_id) void api.reject(event.call_id);
        return;
      }
      call = {
        id: event.call_id,
        thread_id: event.thread_id,
        caller_id: event.caller_id,
        callee_id: event.callee_id,
        caller_name: event.caller_name,
        media_type: event.media_type,
        ring_expires_at: event.ring_expires_at,
        isCaller: false,
      };
      ui.title.textContent = peerName(call);
      api.paintAvatar(ui.incomingAvatar,call.caller_id,call.caller_name);
      ui.kind.textContent = call.media_type === "video" ? "Cuộc gọi video" : "Cuộc gọi thoại";
      ui.incoming.hidden = false;
      void startRinging(call);
      return;
    }
    if(!call||event.call_id!==call.id)return;
    if (event.type === "call.accepted" && call.isCaller) {
      const outgoing = call;
      if (outgoing.accepted) return;
      stopRinging();
      outgoing.accepted = true;
      setStatus("Đang kết nối…");
      try {
        await outgoing.ready;
      } catch (error) {
        if (call === outgoing) throw error;
        return;
      }
      if (call === outgoing) await sendOffer();
    }
    else if(event.type==="call.accepted"&&!call.isCaller&&!call.acceptedHere){cleanup()}
    else if(event.type==="call.ended"){const reason=event.end_reason, ended=call;cleanup();if(reason==="rejected")showNotice("Người nhận đã từ chối cuộc gọi.");else if(reason==="missed")showMissedCallNotice(ended)}
    else if(event.type==="call.offer"&&!call.isCaller&&call.acceptedHere)await receiveOffer(event.payload)
    else if(event.type==="call.answer"&&call.isCaller&&peer?.signalingState==="have-local-offer"){await peer.setRemoteDescription(event.payload);await flushIce()}
    else if(event.type==="call.ice"&&(call.isCaller||call.acceptedHere)){if(peer?.remoteDescription&&iceMatchesDescription(peer,event.payload))await addIce(event.payload);else if(pendingIce.length<128)pendingIce.push(event.payload)}
  }
  window.addEventListener("DOMContentLoaded", () => {
    Object.assign(ui,{
      incoming:byID("incoming-call"), title:byID("incoming-call-title"), kind:byID("incoming-call-kind"),
      panel:byID("call-panel"), waitingAvatar:byID("call-waiting-avatar"), incomingAvatar:byID("incoming-call-avatar"),
      status:byID("call-status"), duration:byID("call-duration"), peer:byID("call-peer-name"),
      local:byID("local-video"), remote:byID("remote-media"), mic:byID("mic-btn"), camera:byID("camera-btn")
    });
    speaker = api.createSpeakerControl(byID("speaker-btn"),() => [ui.remote]);
    sharing = api.screenControl?.(byID("share-screen"), track => {
      const owner = call, sender = cameraSender;
      if (!owner || !sender) return;
      const camera = stream.getVideoTracks()[0];
      void sender.replaceTrack(track || camera).catch(() => {
        if (call !== owner) return;
        if (track) sharing.stop();
        showError("Không thể chuyển nguồn hình ảnh.");
      });
      ui.local.srcObject = track ? new MediaStream([track]) : stream;
      ui.camera.disabled = Boolean(track);
      ui.panel.classList.toggle("has-local-video",Boolean(track || camera.enabled));
    });
    byID("minimize-call").onclick = () => {
      ui.panel.hidden = true;
      byID("restore-call").hidden = false;
    };
    byID("restore-call").onclick = () => {
      byID("restore-call").hidden = true;
      if (call) ui.panel.hidden = false;
    };
    byID("accept-call-btn").onclick = () => void accept();
    byID("reject-call-btn").onclick = () => {
      const id = call?.id;
      cleanup();
      if (id) void api.reject(id);
    };
    byID("end-call-btn").onclick = () => void finish();
    ui.mic.onclick = () => {
      const track = stream?.getAudioTracks()[0];
      if (!track) return;
      track.enabled = !track.enabled;
      ui.mic.setAttribute("aria-pressed",String(!track.enabled));
      ui.mic.textContent = track.enabled ? "Tắt mic" : "Bật mic";
    };
    ui.camera.onclick = () => {
      const track = stream?.getVideoTracks()[0];
      if (!track) return;
      track.enabled = !track.enabled;
      ui.camera.setAttribute("aria-pressed",String(!track.enabled));
      ui.camera.textContent = track.enabled ? "Tắt camera" : "Bật camera";
      ui.panel.classList.toggle("has-local-video",track.enabled);
    };
  });
  window.MiniHermesCalls={start,reconcile,shutdown,handleEvent:(event)=>{serial=serial.then(()=>handle(event)).catch((error)=>{console.error(error);void finish("failed")})}};
})();
