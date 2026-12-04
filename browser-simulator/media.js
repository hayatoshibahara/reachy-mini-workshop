// カメラとマイクの入力。ワークショップのアプリ（コンソールや、あとで足すコード）が、実機と同じ感覚で使えるようにする。
//
// - カメラ: 次のどちらかを選ぶ
//   - Reachy Mini のカメラ: シミュレーションの頭のカメラ（MJCF の eye_camera）の映像。daemon の --sim も、
//     このカメラを描いた画像をロボットのカメラとしてアプリに渡す（backend.py の rendering_loop）
//   - Web カメラ: ブラウザーの getUserMedia。手元の PC のカメラを、ロボットのカメラの代わりに使う
// - マイク: ブラウザーの getUserMedia。daemon の --sim も音声の入力はシステムの既定のマイクを使う
//   （公式の Simulation の文書）ので、ブラウザーのマイクはそれに当たる
//
// getUserMedia は安全な文脈（https か localhost）でしか使えない。VS Code のポート転送の http://127.0.0.1 は localhost なので使える

export class MediaInputs {
  /**
   * @param robotCamera RobotCamera（main.js）。canvas にシミュレーションの頭のカメラを描く
   * @param el 画面の要素 { source（select）, preview（div）, micButton, micMeter }
   */
  constructor(robotCamera, el) {
    this.robotCamera = robotCamera;
    this.el = el;
    this.source = "none";
    this.webcamStream = null;
    this.micStream = null;
    this.micAnalyser = null;
    this.micLevel = 0;
    this.video = Object.assign(document.createElement("video"), { muted: true, playsInline: true, autoplay: true });

    el.source.addEventListener("change", () => this.setCameraSource(el.source.value).catch((e) => this.onError(e)));
    el.micButton.addEventListener("click", () => this.toggleMicrophone().catch((e) => this.onError(e)));
    this.onError = (e) => console.error(e);
  }

  /** "none" | "robot" | "webcam" */
  async setCameraSource(source) {
    this.stopWebcam();
    this.robotCamera.enabled = source === "robot";
    this.el.preview.replaceChildren();
    if (source === "robot") {
      this.el.preview.append(this.robotCamera.canvas);
    } else if (source === "webcam") {
      this.webcamStream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
      this.video.srcObject = this.webcamStream;
      await this.video.play();
      this.el.preview.append(this.video);
    }
    this.source = source;
    this.el.source.value = source;
  }

  stopWebcam() {
    this.webcamStream?.getTracks().forEach((t) => t.stop());
    this.webcamStream = null;
    this.video.srcObject = null;
  }

  /** 今のカメラの MediaStream（映像のトラック）。Reachy Mini のカメラは canvas から 25 fps で作る */
  getCameraStream() {
    if (this.source === "robot") return this.robotCamera.canvas.captureStream(25);
    if (this.source === "webcam") return this.webcamStream;
    return null;
  }

  /** 今のカメラの 1 枚を JPEG の data URL で返す（LLM に画像を渡すときなどに使う） */
  captureFrame(quality = 0.9) {
    const src = this.source === "robot" ? this.robotCamera.canvas : this.source === "webcam" ? this.video : null;
    if (!src) throw new Error("カメラが選ばれていません");
    const w = src.videoWidth ?? src.width, h = src.videoHeight ?? src.height;
    const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
    canvas.getContext("2d").drawImage(src, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", quality);
  }

  async toggleMicrophone() {
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
      this.micAnalyser = null;
      this.micLevel = 0;
      this.el.micButton.textContent = "マイクを使う";
      this.el.micMeter.value = 0;
      return;
    }
    this.micStream = await navigator.mediaDevices.getUserMedia({
      // 実機はマイクアレイ（XMOS）でエコーを消し、シミュレーションは GStreamer の webrtcdsp で消す（公式の文書）。
      // ブラウザーでは同じ役目の echoCancellation を使う
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    const ctx = new AudioContext();
    this.micAnalyser = new AnalyserNode(ctx, { fftSize: 2048 });
    ctx.createMediaStreamSource(this.micStream).connect(this.micAnalyser); // 測るだけで、スピーカーにはつながない
    this.el.micButton.textContent = "マイクを止める";
  }

  getMicrophoneStream() {
    return this.micStream;
  }

  /** 画面のフレームごとに呼ぶ。マイクの音量（RMS）をメーターに出す */
  update() {
    if (!this.micAnalyser) return;
    const buf = new Float32Array(this.micAnalyser.fftSize);
    this.micAnalyser.getFloatTimeDomainData(buf);
    this.micLevel = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
    // 話し声の RMS はおおむね 0.01〜0.2。見やすいよう、対数で 0〜1 に広げる
    this.el.micMeter.value = Math.max(0, Math.min(1, 1 + Math.log10(this.micLevel + 1e-6) / 2.5));
  }
}
