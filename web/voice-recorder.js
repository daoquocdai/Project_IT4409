"use strict";

class VoiceRecorder {
  constructor(onState, onFile, onError) {
    this.onState = onState;
    this.onFile = onFile;
    this.onError = onError;
    this.state = "idle";
    this.generation = 0;
  }
  setState(state) {
    this.state = state;
    this.onState(state);
  }
  async start() {
    if (this.state !== "idle") return;
    const id = ++this.generation;
    this.setState("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (id !== this.generation) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      const recorder = this.recorder = new MediaRecorder(stream);
      const parts = [];
      recorder.ondataavailable = event => {
        if (event.data.size) parts.push(event.data);
      };
      recorder.onerror = () => {
        if (id === this.generation) {
          this.reset();
          this.onError("Không thể ghi âm.");
        }
      };
      recorder.onstop = () => {
        if (id !== this.generation) return;
        const type = recorder.mimeType || parts[0]?.type;
        this.reset();
        if (!parts.length || !type?.startsWith("audio/")) return this.onError("Không có âm thanh hợp lệ.");
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        this.onFile(new File(parts, "voice-" + Date.now() + "." + ext, { type }));
      };
      recorder.start();
      this.timer = setTimeout(() => this.stop(), 120000);
      this.setState("recording");
    } catch {
      if (id !== this.generation) return;
      this.reset();
      this.onError("Không thể mở micro. Hãy kiểm tra quyền ghi âm.");
    }
  }
  stop() {
    if (this.state !== "recording") return;
    this.setState("stopping");
    if (this.recorder.state !== "inactive") this.recorder.stop();
  }
  cancel() { this.reset(); }
  reset() {
    ++this.generation;
    clearTimeout(this.timer);
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = this.recorder = null;
    this.setState("idle");
  }
}
globalThis.VoiceRecorder = VoiceRecorder;
