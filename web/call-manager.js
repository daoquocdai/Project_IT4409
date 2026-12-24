(function () {
  const api = window.MiniHermesCallAPI;
  const ui = {};
  let call = null, peer = null, stream = null, pendingIce = [], serial = Promise.resolve();
  let connectedReported = false, durationTimer = null, connectedAt = 0, disconnectTimer = null;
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
      gain.gain.value = value.isCaller ? 0.38 : 0.7;
      source.connect(gain).connect(context.destination);
      source.onended = () => gain.disconnect();
      source.start();
      ringSource = source;
    } catch (_) {
      if (ringingCall === value) stopRinging();
    }
  }
  // Browsers may suspend playback until the first interaction with this page.
  document.addEventListener("pointerup", unlockRingtone, { passive: true });
  document.addEventListener("keydown", unlockRingtone);
  window.addEventListener("pagehide", stopRinging);
  function peerName(value) { return value?.caller_name || value?.peerName || "Người dùng Mini Hermes"; }
  function showPanel(value) { ui.incoming.hidden = true; ui.panel.hidden = false; ui.peer.textContent = peerName(value); ui.camera.hidden = value.media_type !== "video"; }
  async function prepare(value) {
    showPanel(value); setStatus("Đang xin quyền thiết bị…");
    const media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: value.media_type === "video" ? { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } } : false });
    if (call !== value) { media.getTracks().forEach((track) => track.stop()); throw new Error("Cuộc gọi đã kết thúc."); }
    stream = media;
    ui.local.srcObject = stream;
    const config = await api.ice(value.id);
    if (call !== value) throw new Error("Cuộc gọi đã kết thúc.");
    peer = new RTCPeerConnection({ iceServers: config.iceServers || [] });
    stream.getTracks().forEach((track) => peer.addTrack(track, stream));
    const remote = new MediaStream(); ui.remote.srcObject = remote;
    peer.ontrack = ({ track }) => { remote.addTrack(track); ui.remote.play().catch(() => { ui.resume.hidden = false; }); };
    peer.onicecandidate = ({ candidate }) => { if (candidate && call) void api.signal(call.id, "call.ice", candidate.toJSON()); };
    peer.onconnectionstatechange = () => {
      if (!peer || !call) return;
      if (peer.connectionState === "connected") { clearTimeout(disconnectTimer); setStatus("Đã kết nối"); startDuration(); if (!connectedReported) { connectedReported = true; void api.connected(call.id); } }
      else if (peer.connectionState === "connecting") setStatus("Đang kết nối…");
      else if (peer.connectionState === "disconnected") { setStatus("Kết nối gián đoạn…"); disconnectTimer = setTimeout(() => void finish("failed"), 10000); }
      else if (peer.connectionState === "failed") void finish("failed");
    };
  }
  function startDuration() { if (durationTimer) return; connectedAt = Date.now(); durationTimer = setInterval(() => { const seconds = Math.floor((Date.now()-connectedAt)/1000); ui.duration.textContent = `${String(Math.floor(seconds/60)).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`; },1000); }
  async function sendOffer() { const offer = await peer.createOffer(); await peer.setLocalDescription(offer); await api.signal(call.id,"call.offer",peer.localDescription.toJSON()); }
  async function receiveOffer(offer) { await peer.setRemoteDescription(offer); await flushIce(); const answer=await peer.createAnswer();await peer.setLocalDescription(answer);await api.signal(call.id,"call.answer",peer.localDescription.toJSON()); }
  async function flushIce(){while(pendingIce.length&&peer?.remoteDescription)await peer.addIceCandidate(pendingIce.shift());}
  function cleanup(){stopRinging();clearInterval(durationTimer);clearTimeout(disconnectTimer);durationTimer=null;disconnectTimer=null;peer?.close();peer=null;stream?.getTracks().forEach((track)=>track.stop());stream=null;ui.local.srcObject=null;ui.remote.srcObject=null;ui.panel.hidden=true;ui.incoming.hidden=true;ui.duration.textContent="00:00";pendingIce=[];connectedReported=false;call=null;}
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
    } catch (_) {
      if (call === observed) cleanup();
    }
  }
  async function start(thread, mediaType) {
    if (thread?.kind !== "direct" || starting) return;
    if (call) { setStatus("Bạn đang trong một cuộc gọi."); return; }
    starting = true;
    let outgoing;
    try {
      const created = await api.create(thread.id, mediaType);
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
      ui.kind.textContent = call.media_type === "video" ? "Cuộc gọi video" : "Cuộc gọi thoại";
      ui.incoming.hidden = false;
      void startRinging(call);
      return;
    }
    if(!call||event.call_id!==call.id)return;
    if (event.type === "call.accepted" && call.isCaller) {
      const outgoing = call;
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
    else if(event.type==="call.answer"&&call.isCaller){await peer.setRemoteDescription(event.payload);await flushIce()}
    else if(event.type==="call.ice"&&(call.isCaller||call.acceptedHere)){if(peer?.remoteDescription)await peer.addIceCandidate(event.payload);else pendingIce.push(event.payload)}
  }
  window.addEventListener("DOMContentLoaded",()=>{Object.assign(ui,{incoming:byID("incoming-call"),title:byID("incoming-call-title"),kind:byID("incoming-call-kind"),panel:byID("call-panel"),status:byID("call-status"),duration:byID("call-duration"),peer:byID("call-peer-name"),local:byID("local-video"),remote:byID("remote-media"),resume:byID("resume-audio-btn"),mic:byID("mic-btn"),camera:byID("camera-btn")});byID("accept-call-btn").onclick=()=>void accept();byID("reject-call-btn").onclick=()=>{const id=call?.id;cleanup();if(id)void api.reject(id)};byID("end-call-btn").onclick=()=>void finish();ui.mic.onclick=()=>{const track=stream?.getAudioTracks()[0];if(track){track.enabled=!track.enabled;ui.mic.setAttribute("aria-pressed",String(!track.enabled));ui.mic.textContent=track.enabled?"Mic":"Bật mic"}};ui.camera.onclick=()=>{const track=stream?.getVideoTracks()[0];if(track){track.enabled=!track.enabled;ui.camera.setAttribute("aria-pressed",String(!track.enabled));ui.camera.textContent=track.enabled?"Camera":"Bật camera"}};ui.resume.onclick=()=>ui.remote.play().then(()=>ui.resume.hidden=true);});
  window.MiniHermesCalls={start,reconcile,handleEvent:(event)=>{serial=serial.then(()=>handle(event)).catch((error)=>{console.error(error);void finish("failed")})}};
})();
