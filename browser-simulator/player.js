// ダンス・エモーションの再生（MovePlayer）と、物理を進めるループ（PhysicsLoop）。main.js（1 台）と duel.js（2 台）が使う。
import { RecordedMove, GotoMove } from "./moves.js";
import { INIT_HEAD_POSE, INIT_ANTENNAS } from "./behaviors.js";

/**
 * model/ のファイルを 1 つ取る。途中で切れた STL を MuJoCo に渡すと、どのファイルが悪いのか分かりにくいエラーになるので、
 * ステータスと大きさ（Content-Length）を確かめ、だめなら取り直す。3 回だめならファイル名つきで止める
 */
export async function fetchModelFile(path) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      // 途中で切れたものがブラウザーのキャッシュに残っていても使わないよう、毎回取り直す
      const res = await fetch(`./model/${path}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const expected = Number(res.headers.get("Content-Length"));
      // 経路で圧縮されると Content-Length は圧縮後の大きさになるので、圧縮されていないときだけ比べる
      if (expected && !res.headers.get("Content-Encoding") && bytes.length !== expected) {
        throw new Error(`${bytes.length} / ${expected} バイトで途切れた`);
      }
      return bytes;
    } catch (error) {
      lastError = error;
      console.warn(`model/${path} の取得に失敗（${attempt} 回目）:`, error);
    }
  }
  throw new Error(`model/${path} を取得できません（${lastError.message}）`);
}

/**
 * ダンス・エモーションの再生。公式の play_move（daemon の abstract.py）と同じく:
 * - 最初の姿勢への goto はしない（SDK の play_move の既定 initial_goto_duration=0）
 * - 音は動きと同時に始める（audio_lead_s=0）
 * - 経過時間 t の姿勢を evaluate して目標にする。daemon と同じ 100 Hz で、画面のフレームとは切り離す
 *   （画面が遅い PC でも動きが粗くならないよう、1 フレームぶんの物理を 10 ms ずつに分けて、そのたびに目標を入れる）
 * - 頭が届かないフレームは、頭の目標を前のままにする（daemon の「head pose not achievable」）
 * 時計は Web Audio の currentTime を使う。音の再生と同じ時計なので、動きと音がずれない
 */
export class MovePlayer {
  /** @param onStatus (text, warn) => void。再生の状態を画面に出す */
  constructor(sim, index, onStatus = () => {}) {
    this.onStatus = onStatus;
    this.sim = sim;
    this.index = index; // model/moves.json
    this.audio = null; // AudioContext。ブラウザーの決まりで、利用者の操作（ボタン）のあとに作る
    this.current = null;
    this.onEnd = () => {};
    this.script = null; // 走っている起動・停止の手順（runScript）
    this.alive = () => false;
  }

  /**
   * AudioContext を用意する。ブラウザーの自動再生の制限で、ページで利用者が一度も操作していないと動き出さない
   * （resume の Promise が操作まで解決しない）。読み込んだ直後の起動はそのときなので、少しだけ待って先へ進む。
   * 動き出さなかったときは、音を鳴らさず（playSound）、動きの時計も画面の時計にする（start）
   */
  async ensureAudio() {
    this.audio ??= new AudioContext();
    await Promise.race([this.audio.resume(), new Promise((resolve) => setTimeout(resolve, 100))]);
  }

  audioRunning() {
    return this.audio?.state === "running";
  }

  /** 再生して、終わるのを待つ。終わると再生の記録を返す */
  async play(library, name, options) {
    return (await this.begin(library, name, options)).finished;
  }

  /**
   * 再生を始め、始まったところで { duration, finished } を返す（finished は終わると再生の記録で解決する）。
   * sound: false なら動きの音を鳴らさない（会話の声と重ねないため。bindConversation）
   */
  async begin(library, name, { sound = true } = {}) {
    this.stop();
    await this.ensureAudio();
    const entry = this.index[library].moves.find((m) => m.name === name);
    if (!entry) throw new Error(`${library}/${name} がありません`);
    const move = new RecordedMove(JSON.parse(new TextDecoder().decode(await fetchModelFile(`moves/${library}/${name}.json`))));

    let source = null, analyser = null, soundDuration = null;
    if (entry.sound && sound) {
      const buffer = await this.audio.decodeAudioData((await fetchModelFile(`moves/${library}/${entry.sound}`)).buffer);
      soundDuration = buffer.duration;
      source = new AudioBufferSourceNode(this.audio, { buffer });
      // 音が本当に出ているかを確かめるため、出力の手前で音量（RMS）を測る（検査の screenshot.mjs が読む）
      analyser = new AnalyserNode(this.audio, { fftSize: 2048 });
      source.connect(analyser).connect(this.audio.destination);
    }
    this.onStatus(`「${name}」を再生中…${entry.sound && sound ? "（音あり）" : ""}`);
    const t0 = this.audio.currentTime + 0.05; // 音を確実に頭から鳴らすため、少し先の時刻にそろえて始める
    source?.start(t0);
    // Promise をそのまま返すと await で終わりまで待ってしまうので、オブジェクトに包む
    return { duration: move.duration, finished: this.start(move, { library, name, source, analyser, t0, soundDuration }) };
  }

  /** 動きを始める。終わるか止められると、再生の記録で解決する Promise を返す */
  start(move, { library = null, name, source = null, analyser = null, t0 = null, soundDuration = null }) {
    // 時計は、音が出せるなら Web Audio（音とずれない）、出せないなら画面の時計（止まった Web Audio の時計では動きが進まない）。
    // 動きの途中で時計を変えないよう、始めたときに決めて持つ
    const clock = this.audioRunning() ? () => this.audio.currentTime : () => performance.now() / 1000;
    this.current = {
      library, name, move, source, analyser, t0: t0 ?? clock(), clock,
      stats: { library, name, duration: move.duration, soundDuration, frames: 0, unreachable: 0, maxRms: 0 },
    };
    return new Promise((resolve) => { this.current.resolve = resolve; });
  }

  stop() {
    // 起動・停止の手順の途中なら、続きもしない（behaviors.js は goto と wait が false を返したら止まる）
    this.script = null;
    if (!this.current) return;
    const { source, resolve, stats } = this.current;
    try { source?.stop(); } catch { /* まだ始まっていない */ }
    this.current = null;
    stats.stopped = true;
    resolve(stats);
  }

  // ---- 起動（wake_up）と停止（goto_sleep）。behaviors.js が使う robot の口 ----

  /** 起動か停止の手順を走らせる。別の操作で止められたら false で終わる */
  async runScript(name, behavior) {
    this.stop();
    await this.ensureAudio();
    const script = {};
    this.script = script;
    // 止められたかどうかは、this.script が自分のままかで見る（stop() や次の runScript で入れ替わる）
    this.alive = () => this.script === script;
    this.soundsPlayed = [];
    this.onStatus(`${name}中…`);
    const ok = await behavior(this);
    if (this.alive()) this.script = null;
    return ok;
  }

  /** goto_target。daemon と同じく、今の姿勢から始め、胴の yaw は省くと 0 に戻す（abstract.py の body_yaw=0.0） */
  async goto(head, antennas, duration, bodyYaw = 0) {
    if (!this.alive()) return false;
    const move = new GotoMove({
      startHead: this.sim.presentHeadPose(), targetHead: head,
      startAntennas: this.sim.presentAntennas(), targetAntennas: antennas,
      startBodyYaw: this.sim.presentBodyYaw(), targetBodyYaw: bodyYaw,
      duration,
    });
    const stats = await this.start(move, { name: "goto" });
    return !stats.stopped && this.alive();
  }

  /** asyncio.sleep。待つ間も、最後の目標をそのまま保つ */
  async wait(seconds) {
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    return this.alive();
  }

  /** model/sounds/ の音を、今すぐ鳴らす（daemon の play_sound と同じく、鳴り終わるのを待たない） */
  playSound(file) {
    // 自動再生の制限で音を出せないときは、鳴らさない（後で操作があったときに、遅れて鳴りださないように）
    if (!this.audioRunning()) {
      this.soundsPlayed.push({ file, skipped: "autoplay" });
      return;
    }
    const start = async () => {
      this.sounds ??= new Map();
      if (!this.sounds.has(file)) {
        this.sounds.set(file, await this.audio.decodeAudioData((await fetchModelFile(`sounds/${file}`)).buffer));
      }
      const source = new AudioBufferSourceNode(this.audio, { buffer: this.sounds.get(file) });
      // 音が本当に出ているかを検査（check-moves.mjs）で確かめられるよう、出力の手前で音量を測る
      const analyser = new AnalyserNode(this.audio, { fftSize: 2048 });
      source.connect(analyser).connect(this.audio.destination);
      source.start();
      const record = { file, duration: source.buffer.duration, maxRms: 0 };
      this.soundsPlayed.push(record);
      const buf = new Float32Array(analyser.fftSize);
      const measure = () => {
        analyser.getFloatTimeDomainData(buf);
        record.maxRms = Math.max(record.maxRms, Math.sqrt(buf.reduce((sum, v) => sum + v * v, 0) / buf.length));
      };
      const timer = setInterval(measure, 50);
      source.onended = () => clearInterval(timer);
    };
    start().catch((error) => this.onStatus(`音を鳴らせません（${file}）: ${error.message}`, true));
  }

  presentHeadPose() {
    return this.sim.presentHeadPose();
  }

  /** abstract.py の is_awake_at_init_pose。指令した目標が初めの姿勢（許す差は INIT_TARGET_ATOL = 0.01）か */
  isAwakeAtInitPose() {
    const { head, antennas } = this.sim.commanded;
    if (!head || !antennas) return false;
    const close = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1e-2 + 1e-5 * Math.abs(b[i])); // np.allclose
    return close(head.flat(), INIT_HEAD_POSE.flat()) && close(antennas, INIT_ANTENNAS);
  }

  /** 再生の時計（Web Audio）の今の時刻。再生していなければ null */
  now() {
    return this.current ? this.current.clock() : null;
  }

  /** 再生中なら、時計の時刻 clock（秒）の姿勢を目標にする */
  updateAt(clock) {
    const c = this.current;
    if (!c) return;
    const t = clock - c.t0;
    if (t < 0) return;
    if (t >= c.move.end) {
      this.current = null;
      this.onEnd(c.stats);
      c.resolve(c.stats);
      return;
    }
    const { head, antennas, bodyYaw } = c.move.evaluate(t);
    c.stats.frames++;
    if (!this.sim.applyPose(head, antennas, bodyYaw)) c.stats.unreachable++;
    if (c.analyser && clock >= c.clock() - 1e-6) { // 音量は、そのフレームの最後の小分けのときだけ測る
      const buf = new Float32Array(c.analyser.fftSize);
      c.analyser.getFloatTimeDomainData(buf);
      const rms = Math.sqrt(buf.reduce((sum, v) => sum + v * v, 0) / buf.length);
      c.stats.maxRms = Math.max(c.stats.maxRms, rms);
    }
  }
}

/**
 * 物理を 1 フレームぶん進める。10 ms ずつに分け、再生中の動きがあれば、そのたびに目標を入れる（daemon の play_move の 100 Hz）。
 * 1 台（main.js）でも 2 台（duel.js）でも同じ。世界は 1 つなので、物理は sim から 1 回だけ進める
 */
export class PhysicsLoop {
  constructor(sim, players) {
    this.sim = sim;
    this.players = players;
    this.lastClocks = players.map(() => null);
  }

  advance(dt) {
    const clocks = this.players.map((p) => p.now());
    const froms = clocks.map((clock, i) => this.lastClocks[i] ?? clock);
    // 画面が遅く物理の時間を 0.1 秒で打ち切ったときも、目標は時計の進みぶんを 100 Hz で入れる
    const span = Math.max(dt, ...clocks.map((clock, i) => (clock !== null ? clock - froms[i] : 0)));
    const n = Math.max(1, Math.ceil(span / 0.01));
    for (let k = 1; k <= n; k++) {
      this.players.forEach((p, i) => {
        if (clocks[i] !== null) p.updateAt(froms[i] + (clocks[i] - froms[i]) * (k / n));
      });
      this.sim.step(dt / n);
    }
    this.lastClocks = this.players.map((p) => p.now());
  }
}
