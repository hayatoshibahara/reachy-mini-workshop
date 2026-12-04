// gpt-live-1.1 とのリアルタイムの会話（全二重。聞きながら話せる）。
//
// つなぎ方は OpenAI の GPT-Live の WebRTC の手引き（developers.openai.com の voice-webrtc?api=live、2026-12-02 に確認）の
// ブラウザーの例のまま:
//   1. マイクのトラックを RTCPeerConnection に足し、イベント用の data channel（名前は oai-events）を作る
//   2. SDP offer を作り、ICE の候補が集まるのを待ってから、サーバー（src/exp/serve_web.py）の /api/session に送る
//   3. 返ってきた SDP answer を当てる。data channel に session.started が来たら会話できる
//   4. 終えるときは session.close を送り、session.closed が来てから片づける
// 音声は WebRTC のメディア（マイク → OpenAI、OpenAI → <audio>）で流れ、data channel には流れない。
//
// ツール（カメラ、動き）は、会話のモデルではなく裏側の Responses のモデルが呼ぶ（delegation）。呼ばれた関数は
// data channel の response.event の中の response.output_item.done で届く。ブラウザーで実行し、応答が終わったら
// 結果を response.item.create で返して response.create で続けさせる。参考にした hayatoshibahara/reachy-mini-workshop の
// script/17_live.py の handle_events と同じ順。

const ICE_TIMEOUT_MS = 10_000;
const CLOSE_TIMEOUT_MS = 15_000;

export class LiveConversation {
  /**
   * @param tools 関数の名前 → (引数のオブジェクト) => Promise<結果>。結果は文字列か、Responses の入力の部品の配列（画像など）
   * @param ui { onStatus(text, warn), onTranscript(speaker, text), onNote(text), onState("idle" | "connecting" | "live" | "closing"),
   *   onAudioStream(MediaStream | null)（ロボットの声。頭を揺らすのに使う。終わると null） }
   */
  constructor(tools, ui) {
    this.tools = tools;
    this.ui = ui;
    this.audio = new Audio();
    this.audio.autoplay = true;
    this.state = "idle";
  }

  setState(state) {
    this.state = state;
    this.ui.onState(state);
  }

  /** 会話を始める。apiKey が空ならサーバーのキーを使う。instructions はシステムプロンプト（会話のモデルへの指示） */
  async start({ apiKey, instructions }) {
    if (this.state !== "idle") return;
    this.setState("connecting");
    this.finalized = false;
    this.pending = new Map(); // call_id → 実行中の関数（Promise）
    this.ui.onStatus("接続中…");
    try {
      const peer = new RTCPeerConnection();
      this.peer = peer;
      peer.addEventListener("track", (event) => {
        this.audio.srcObject = new MediaStream([event.track]);
        this.ui.onAudioStream?.(this.audio.srcObject);
        this.audio.play().catch(() => this.ui.onStatus("ブラウザーが音を止めています。ページを一度クリックしてください", true));
      });
      // エコー除去: スピーカーから出たロボットの声を、マイクがまた拾わないように（ヘッドホンがいちばん確実）
      this.microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      for (const track of this.microphone.getAudioTracks()) peer.addTrack(track, this.microphone);

      // SDP offer を作る前に data channel を作る（offer に data channel が入るように）
      this.events = peer.createDataChannel("oai-events");
      this.events.addEventListener("message", ({ data }) => this.handleEvent(JSON.parse(data)));
      this.events.addEventListener("close", (event) => {
        if (event.target !== this.events) return;
        if (!this.finalized) {
          this.ui.onStatus("会話が途中で切れました", true);
          this.cleanup();
        }
      });

      await peer.setLocalDescription(await peer.createOffer());
      await waitForIceGathering(peer);
      const response = await fetch("./api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sdp: peer.localDescription.sdp, apiKey, instructions }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`);
      await peer.setRemoteDescription({ type: "answer", sdp: result.transport.sdp });
      // HTTP の要求でセッションは始まっている。data channel で session.start は送らない
    } catch (error) {
      this.ui.onStatus(`会話を始められません: ${error.message ?? error}`, true);
      this.cleanup();
    }
  }

  /** 会話を終える。片づけは session.closed を受けてから（終わるまでの使用量が届くように） */
  stop() {
    if (this.state === "connecting") { this.cleanup(); return; }
    if (this.state !== "live" || this.events?.readyState !== "open") return;
    this.setState("closing");
    this.ui.onStatus("会話を終えています…");
    this.send({ type: "session.close" });
    this.closeTimer = setTimeout(() => {
      this.ui.onStatus("終わりの知らせ（session.closed）が来ないまま閉じました", true);
      this.cleanup();
    }, CLOSE_TIMEOUT_MS);
  }

  cleanup() {
    clearTimeout(this.closeTimer);
    this.microphone?.getTracks().forEach((track) => track.stop());
    const events = this.events;
    this.events = undefined;
    events?.close();
    this.peer?.close();
    this.audio.srcObject = null;
    this.ui.onAudioStream?.(null);
    this.setState("idle");
  }

  send(event) {
    this.events?.send(JSON.stringify(event));
  }

  /**
   * 画面での出来事（四目並べで置いた、など）を、会話のモデルに話させる。session.commentary.append（delegation_id: null）は、
   * 公式の手引きの「Steer the live conversation」にある、アプリから会話のモデルに話す材料を渡す方法。
   * 渡した文をそのまま読むのではなく、会話のモデルが自分の言葉で伝える。500 トークンまで。会話中でなければ false
   */
  say(text) {
    if (this.state !== "live") return false;
    this.send({ type: "session.commentary.append", delegation_id: null, content: text });
    return true;
  }

  handleEvent(event) {
    switch (event.type) {
      case "session.started":
        this.setState("live");
        this.ui.onStatus("会話中です。話しかけてください");
        break;
      case "session.input_transcript.delta":
        this.ui.onTranscript("あなた", event.delta);
        break;
      case "session.output_transcript.delta":
        this.ui.onTranscript("Reachy Mini", event.delta);
        break;
      case "session.delegation.created":
        this.ui.onNote("裏側のモデルに仕事を渡しました");
        break;
      case "response.event":
        this.handleResponseEvent(event.event);
        break;
      case "error":
        // 公式の手引き: エラーはセッションの終わりではなく、扱うべき出来事として受ける
        console.error("Live error", event.error);
        this.ui.onNote(`エラー: ${event.error?.code} ${event.error?.message}`);
        break;
      case "session.closed":
        this.finalized = true;
        console.log("Live session closed", event.reason, event.usage);
        this.ui.onStatus("会話を終えました");
        this.cleanup();
        break;
      default:
        break;
    }
  }

  /** 裏側の Responses のモデルのイベント。関数の呼び出しを集めて実行し、応答が終わったら結果を返す */
  handleResponseEvent(nested) {
    const item = nested.item ?? {};
    if (nested.type === "response.output_item.done" && item.type === "function_call") {
      const args = item.arguments ? JSON.parse(item.arguments) : {};
      this.ui.onNote(`ツール: ${item.name} ${item.arguments ?? ""}`);
      // 動きの再生は数秒かかるので、待たずに次のイベントを受ける
      const tool = this.tools[item.name];
      const run = tool ? tool(args) : Promise.reject(new Error(`未対応のツール: ${item.name}`));
      this.pending.set(item.call_id, run);
    } else if (["response.completed", "response.incomplete", "response.failed"].includes(nested.type) && this.pending.size) {
      this.returnToolResults();
    }
  }

  async returnToolResults() {
    const pending = [...this.pending];
    this.pending.clear();
    for (const [callId, run] of pending) {
      let output;
      try {
        output = await run;
      } catch (error) {
        output = `失敗しました: ${error.message ?? error}`; // 失敗も返さないと、続きが生成されない
      }
      this.send({ type: "response.item.create", item: { type: "function_call_output", call_id: callId, output } });
    }
    // 結果を足しただけでは裏側のモデルは再開しない。全部返してから response.create で続けさせる
    this.send({ type: "response.create" });
  }
}

/** ICE の候補が集まりきるのを待つ（SDP offer に候補を全部入れて、1 回の HTTP でつなぐため） */
function waitForIceGathering(peer) {
  if (peer.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onState = () => {
      if (peer.iceGatheringState !== "complete") return;
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange", onState);
      resolve();
    };
    const timer = setTimeout(() => {
      peer.removeEventListener("icegatheringstatechange", onState);
      reject(new Error("ICE の候補を集めきれませんでした"));
    }, ICE_TIMEOUT_MS);
    peer.addEventListener("icegatheringstatechange", onState);
  });
}
