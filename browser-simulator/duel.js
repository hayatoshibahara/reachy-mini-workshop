// ロボット対ロボットの四目並べ（duel.html）。Reachy Mini 2 台（赤色と黄色）が自動で対戦し、手を打つたびに掛け合いをする。
//
// 1 手の流れ（Match.playGame）:
//   1. 番のロボットが考えるしぐさ（thoughtful など）をしている間に、サーバーの /api/connect4/move（gpt-6-luna）が手を決める。
//      ゆっくり進めるため、手が早く決まっても PACE.minThink 秒は考える
//   2. 駒を落とし、置いたロボットがその駒の方を見る
//   3. /api/duel/lines が掛け合いの台詞（2〜3 行）を書き、/api/duel/speech（gpt-4o-mini-tts）が 1 行ずつ声にする。
//      話す側はエモーションを音なしで再生しながら話し、声に合わせて頭が揺れる（wobbler.js）。聞く側は話す側を見る
//   4. 掛け合いを話している間に、次の手を先に聞いておく（待ち時間を短くするため）
// 見ている人も話しかけられる（PushToTalk）。押している間だけ録音し、離すと /api/duel/listen（gpt-4o-mini-transcribe）が書き起こす。
// 話している間、2 台は見ている人（画面の視点）の方を向き、今の 1 行を話し終えたら待つ。書き起こしが届いたら、
// 次の区切り（Match.gate）で、2 台がその発言に答える掛け合いを挟んでから、対局に戻る
// 2 つの gpt-live-1.1 をつなぐ形にしなかった理由は、serve_web.py の「ロボット対ロボット」の説明。
import loadMujoco from "@mujoco/mujoco";
import { Kinematics, createHeadPose } from "./kinematics.js";
import { Simulator, writeModelFiles } from "./sim.js";
import { GotoMove } from "./moves.js";
import { wakeUp, INIT_ANTENNAS } from "./behaviors.js";
import { HeadWobbler } from "./wobbler.js";
import { ConnectFour, RED, YELLOW } from "./connect4.js";
import { ConnectFourBoard2D, ConnectFourModel } from "./connect4-ui.js";
import { Renderer } from "./renderer.js";
import { fetchModelFile, MovePlayer, PhysicsLoop } from "./player.js";
import { Settings } from "./settings.js";

const DEG = Math.PI / 180;

// 間の取り方（秒）。見ている人が声の掛け合いを追えるよう、わざとゆっくり進める
const PACE = {
  minThink: 3, // 考えるしぐさの最短
  afterDrop: 1.2, // 駒を置いてから話し始めるまで
  betweenLines: 0.5, // 台詞と台詞の間
  betweenTurns: 1.5, // 掛け合いが終わってから、次の番が考え始めるまで
  nextGame: 8, // 「続けて次の対局」のとき、終局から次の対局まで
};
const THINKING = ["thoughtful2", "inquiring2", "thoughtful1"]; // 考えている間に繰り返す動き（emotions）
const KEYS = { [RED]: "red", [YELLOW]: "yellow" };
const PAN = { red: -0.6, yellow: 0.6 }; // 声の左右。画面で赤は左、黄は右にいる
// サーバー（serve_web.py の GET /api/duel）から取れないとき（http.server で開いたなど）の名前
const FALLBACK_CHARACTERS = { red: { name: "赤色", color: "赤", effort: "low" }, yellow: { name: "黄色", color: "黄", effort: "medium" } };

// 盤の模型（connect4-ui.js）は x = 0.38 に、面を +x に向けて作られる。z 軸まわりに -90° 回して面を -y（見ている人）に向け、
// 盤の中心が (0.38, 0.05) に来るように動かす（duel.xml の 2 台の間）。回すと、1 列目は見ている人から見て左になる
const BOARD_ROTATION_Z = -Math.PI / 2;
const BOARD_POSITION = [0.38, 0.05 + 0.38, 0];

const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** 進行を途中でやめた（「新しい対局」を押した）ことを表す。エラーとしては出さない */
class Cancelled extends Error {}

/** ロボット 1 台。胴と頭を向ける、考えるしぐさ、話す（声、エモーション、頭の揺れ） */
class DuelRobot {
  constructor(key, sim, player) {
    this.key = key;
    this.sim = sim;
    this.player = player;
  }

  /**
   * 声の出口（左右の定位）と、頭の揺れの測り口を作る。AudioContext はブラウザーの決まりで、ボタンを押した操作の中で作る。
   * 揺れは声の出口をずっと測り、声が出ている間だけ揺れる（wobbler.js の VAD）
   */
  attachAudio(ctx) {
    this.ctx = ctx;
    this.player.audio = ctx; // 2 台で 1 つの AudioContext を使う（動きの時計もそろう）
    this.voice = new StereoPannerNode(ctx, { pan: PAN[this.key] });
    this.voice.connect(ctx.destination);
    const tap = ctx.createMediaStreamDestination();
    this.voice.connect(tap);
    this.wobbler = new HeadWobbler(ctx, (offsets) => {
      this.sim.speechOffsets = offsets;
      if (!this.player.current) this.sim.reapplySpeechOffsets();
    });
    this.wobbler.start(tap.stream);
  }

  /** 頭の位置（世界の座標、m） */
  headWorld() {
    const site = this.sim.model.site(`${this.sim.prefix}head`);
    const id = site.id;
    site.delete();
    return Array.from(this.sim.data.site_xpos.slice(3 * id, 3 * id + 3));
  }

  /**
   * 世界の点 p（m）の方を向く。左右は胴の yaw と頭の yaw を同じだけ回し（頭の姿勢はロボットの台座の座標なので、
   * 胴だけ回すと頭は前を向いたまま残る）、上下は頭の pitch で向く。動き終わると resolve
   */
  lookAt(p, duration = 0.8) {
    const { sim, player } = this;
    const d = sim.data, b = sim.baseId;
    const bp = d.xpos.slice(3 * b, 3 * b + 3), br = d.xmat.slice(9 * b, 9 * b + 9);
    const v = [p[0] - bp[0], p[1] - bp[1], p[2] - bp[2]];
    const local = [0, 1, 2].map((i) => br[i] * v[0] + br[3 + i] * v[1] + br[6 + i] * v[2]); // 台座の座標に直す（Bᵀ v）
    const yaw = Math.atan2(local[1], local[0]);
    const head = this.headWorld();
    // 下を向くのが pitch の正。届かない姿勢にならないよう、上下は ±25° までにする
    const pitch = Math.max(-25, Math.min(25, Math.atan2(head[2] - p[2], Math.hypot(local[0], local[1])) / DEG));
    player.stop();
    const move = new GotoMove({
      startHead: sim.presentHeadPose(), targetHead: createHeadPose({ yaw: yaw / DEG, pitch }),
      startAntennas: sim.presentAntennas(), targetAntennas: INIT_ANTENNAS,
      startBodyYaw: sim.presentBodyYaw(), targetBodyYaw: yaw,
      duration,
    });
    return player.start(move, { name: "goto" });
  }

  /** promise が片づくまで、考えるしぐさを繰り返す。片づいたら、しぐさを止めて promise の結果を返す */
  think(promise) {
    let done = false;
    (async () => {
      for (let i = 0; !done; i++) {
        await this.player.play("emotions", THINKING[i % THINKING.length], { sound: false }).catch(() => { done = true; });
      }
    })();
    return promise.finally(() => {
      done = true;
      this.player.stop();
    });
  }

  /** 台詞を 1 行話す。エモーションは音なしで始めて待たない（話しながら動く）。声がなければ、字幕を読める時間だけ待つ */
  async say(line, audio) {
    this.player.begin("emotions", line.emotion, { sound: false }).catch((e) => console.warn(e));
    if (!audio) {
      await sleep(Math.max(2, line.text.length * 0.15));
      return;
    }
    const source = new AudioBufferSourceNode(this.ctx, { buffer: audio });
    source.connect(this.voice);
    await new Promise((resolve) => {
      source.onended = resolve;
      source.start();
    });
  }
}

/** 対局の進行。開始・一時停止・再開・新しい対局を受け、1 手ずつ進める */
class Match {
  constructor({ robots, game, model, board, ui, characters }) {
    Object.assign(this, { robots, game, model, board, ui, characters });
    this.state = "idle"; // idle | running | paused
    this.run = 0; // 「新しい対局」で増やす。古い進行は gate() で止まる
    this.history = []; // これまでの台詞（台詞を書くモデルに、言い回しを繰り返させないため）
    this.pending = null; // 先に聞いておいた次の手
    this.thinking = null; // 考えているロボットの key
    this.error = null;
    this.speechWarned = false;
    this.listening = false; // 見ている人が話している（書き起こしが届くまで）。区切りで待つ
    this.audience = []; // まだ答えていない、見ている人の発言
    this.answering = false;
  }

  name(key) {
    return this.characters[key].name;
  }

  statusText() {
    const { game } = this;
    if (game.winner === "draw") return "引き分けです";
    if (game.winner) return `${this.name(KEYS[game.winner])}の勝ちです`;
    if (this.error) return `止まりました: ${this.error}`;
    const turn = this.name(KEYS[game.turn]);
    if (this.thinking) return `${turn}が考えています…`;
    if (this.state === "idle") return game.moves.length ? "「再開」で続きを指します" : "「対局を始める」で始まります";
    return `${turn}の番です`;
  }

  sync() {
    this.model.sync(this.game);
    this.board.sync(this.game, this.statusText(), false);
    this.ui.onState(this.state, this.game);
  }

  /**
   * 進行の区切り。一時停止か、見ている人が話している間は待つ。「新しい対局」で進行が入れ替わっていたら Cancelled を投げる。
   * 見ている人の発言がたまっていれば、ここで答えてから進む
   */
  async gate(run) {
    while ((this.state === "paused" || this.listening) && run === this.run) {
      await new Promise((resolve) => { this.resume = resolve; });
    }
    if (run !== this.run) throw new Cancelled();
    if (this.audience.length && !this.answering) await this.answerAudience(run);
  }

  /** 見ている人が話し始めた。2 台がこちらを向き、今の 1 行を話し終えたら待つ */
  startListening() {
    this.listening = true;
    for (const robot of Object.values(this.robots)) robot.lookAt(this.ui.viewer(), 0.5);
  }

  /** 話し終えた（text は書き起こし。取れなければ null）。待っている進行を動かす */
  finishListening(text) {
    if (text && this.state === "running") {
      this.audience.push(text);
      this.ui.human(text);
    }
    this.listening = false;
    this.resume?.();
  }

  /** たまった発言に、1 つずつ 2 台で答える（掛け合いの中の gate から呼ばれても、重ねて答えない） */
  async answerAudience(run) {
    this.answering = true;
    try {
      while (this.audience.length) {
        const text = this.audience.shift();
        const lines = await this.requestLines("audience", { audience: text });
        this.history.push({ speaker: "human", text });
        await this.perform(lines, run);
      }
    } finally {
      this.answering = false;
    }
  }

  async post(path, body) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, apiKey: this.ui.apiKey() }),
    });
    if (!res.ok) {
      const result = await res.json().catch(() => ({}));
      throw new Error(result.error ?? `HTTP ${res.status}`);
    }
    return res;
  }

  /** player（RED か YELLOW）の手を、サーバーの強いモデルに決めさせる。ネットワークの失敗などは 1 回だけ聞き直す */
  async requestMove(player) {
    const body = { board: this.game.describeFor(player), legal: this.game.legalColumns(), effort: this.characters[KEYS[player]].effort };
    for (let attempt = 1; ; attempt++) {
      try {
        return await (await this.post("./api/connect4/move", body)).json();
      } catch (error) {
        if (attempt >= 2) throw error;
        await sleep(3);
      }
    }
  }

  /** 掛け合いの台詞。書けなかったら、掛け合いなしで対局を続ける（会話の欄に知らせる） */
  async requestLines(event, extra = {}) {
    try {
      const board = this.game.toText({ [RED]: "R", [YELLOW]: "Y" });
      const res = await this.post("./api/duel/lines", {
        event, board, moveNumber: this.game.moves.length, history: this.history.slice(-10), ...extra,
      });
      return (await res.json()).lines;
    } catch (error) {
      this.ui.note(`台詞を書けませんでした: ${error.message}`);
      return [];
    }
  }

  /** 台詞 1 行の声（AudioBuffer）。作れなければ null（字幕だけで進める。知らせは 1 回だけ） */
  async speech(line) {
    try {
      const res = await fetch("./api/duel/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ speaker: line.speaker, text: line.text }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`);
      return await this.robots.red.ctx.decodeAudioData(await res.arrayBuffer());
    } catch (error) {
      if (!this.speechWarned) this.ui.note(`声を出せません（字幕だけで進めます）: ${error.message}`);
      this.speechWarned = true;
      return null;
    }
  }

  /** 台詞を順に話す。声は全部の行ぶん先に頼んでおき、1 行ずつ鳴らす */
  async perform(lines, run) {
    const audios = lines.map((line) => this.speech(line));
    for (const [i, line] of lines.entries()) {
      await this.gate(run);
      const speaker = this.robots[line.speaker];
      const listener = this.robots[line.speaker === "red" ? "yellow" : "red"];
      listener.lookAt(speaker.headWorld(), 0.6);
      const audio = await audios[i];
      this.ui.subtitle(line.speaker, this.name(line.speaker), line.text);
      await speaker.say(line, audio);
      this.history.push({ speaker: line.speaker, text: line.text });
      await sleep(PACE.betweenLines);
    }
    this.ui.subtitle(null);
  }

  /** 今の対局を、終わるまで（か止められるまで）進める。途中からでも続けられる */
  async playGame(run) {
    const { game } = this;
    if (!game.moves.length) await this.perform(await this.requestLines("opening"), run);
    while (!game.over) {
      await this.gate(run);
      const me = game.turn;
      const key = KEYS[me];
      const robot = this.robots[key];
      const movePromise = this.pending ?? this.requestMove(me);
      this.pending = null;
      this.thinking = key;
      this.sync();
      let move;
      try {
        [move] = await robot.think(Promise.all([movePromise, sleep(PACE.minThink)]));
      } finally {
        this.thinking = null;
      }
      await this.gate(run);
      const { row } = game.drop(me, move.column);
      this.ui.note(`${this.name(key)}: ${move.column}列目（${move.reason}）`);
      this.sync();
      await this.ui.dropDisc(row, move.column);
      robot.lookAt(this.ui.discWorld(row, move.column), 0.7);
      await sleep(PACE.afterDrop);
      // 待つ間に「新しい対局」が押されていたら、ここで止める（古い盤面の次の手を、新しい対局に残さない）
      await this.gate(run);
      // 掛け合いの間に、次の手を先に聞いておく（失敗はその手番で知らせる）
      if (!game.over) {
        this.pending = this.requestMove(game.turn);
        this.pending.catch(() => {});
      }
      const result = game.winner === "draw" ? "draw" : game.winner ? KEYS[game.winner] : null;
      const lines = await this.requestLines(game.over ? "end" : "move", {
        move: { player: key, column: move.column, reason: move.reason }, result,
      });
      await this.perform(lines, run);
      await sleep(PACE.betweenTurns);
    }
  }

  /** 「対局を始める」「再開」。終局後に「続けて次の対局」が入っていれば、次の対局へ進む */
  async start() {
    if (this.state === "paused") {
      this.state = "running";
      this.resume?.();
      this.sync();
      return;
    }
    if (this.state !== "idle") return;
    const run = ++this.run;
    this.state = "running";
    this.error = null;
    this.sync();
    try {
      for (;;) {
        if (this.game.over) this.reset({ keepRun: true });
        await this.playGame(run);
        await this.gate(run); // 終局の掛け合いの間に話しかけられていたら、ここで答える
        this.sync();
        if (!this.ui.autoNext()) break;
        await sleep(PACE.nextGame);
        await this.gate(run);
      }
    } catch (error) {
      if (!(error instanceof Cancelled)) {
        console.error(error);
        this.error = error.message;
        this.ui.note(`止まりました: ${error.message}`);
      }
    } finally {
      if (run === this.run) {
        this.state = "idle";
        this.ui.subtitle(null);
        this.sync();
      }
    }
  }

  pause() {
    if (this.state !== "running") return;
    this.state = "paused";
    this.sync();
  }

  /** 新しい対局。進行中なら止める（今話している 1 行は最後まで鳴る） */
  reset({ keepRun = false } = {}) {
    if (!keepRun) {
      this.run++;
      this.state = "idle";
      this.resume?.();
    }
    this.game.reset();
    this.audience = [];
    this.pending = null;
    this.error = null;
    this.history = [];
    this.ui.subtitle(null);
    this.sync();
  }
}

/**
 * 押している間だけ録音して、離したら書き起こす（プッシュ・トゥ・トーク）。ずっと聞き続けないのは、スピーカーから出る
 * ロボットの声をマイクが拾い、ロボットの台詞を見ている人の発言と取り違えないようにするため
 */
class PushToTalk {
  static MAX_SECONDS = 20; // これより長く押していたら、そこで止めて送る
  static MIN_SECONDS = 0.4; // これより短いのは押し間違いとみなし、送らない

  /** @param on { start(), text(書き起こし | null), error(message) } */
  constructor(on) {
    this.on = on;
    this.recorder = null;
  }

  async start() {
    if (this.recorder || this.starting) return;
    this.starting = (async () => {
      // エコー除去: スピーカーから出ているロボットの声を、なるべく録らないように（ヘッドセットがいちばん確実）
      this.stream ??= await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const chunks = [];
      // 32 kbps: 声には足りる。20 秒で 80 KB ほどで、サーバーの上限（1 MB）に収まる
      const recorder = new MediaRecorder(this.stream, { audioBitsPerSecond: 32000 });
      recorder.addEventListener("dataavailable", (e) => chunks.push(e.data));
      recorder.start();
      this.recorder = recorder;
      this.chunks = chunks;
      this.t0 = performance.now();
      this.timer = setTimeout(() => this.stop(), PushToTalk.MAX_SECONDS * 1000);
      this.on.start();
    })();
    try {
      await this.starting;
    } catch (error) {
      this.on.error(`マイクを使えません: ${error.message}`);
    } finally {
      this.starting = null;
    }
  }

  async stop() {
    await this.starting; // 押してすぐ離したときも、録音が始まってから止める
    const recorder = this.recorder;
    if (!recorder) return;
    this.recorder = null;
    clearTimeout(this.timer);
    await new Promise((resolve) => {
      recorder.addEventListener("stop", resolve, { once: true });
      recorder.stop();
    });
    if ((performance.now() - this.t0) / 1000 < PushToTalk.MIN_SECONDS) {
      this.on.text(null);
      return;
    }
    const blob = new Blob(this.chunks, { type: recorder.mimeType });
    try {
      const res = await fetch("./api/duel/listen", { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error ?? `HTTP ${res.status}`);
      this.on.text(result.text || null);
    } catch (error) {
      this.on.error(`聞き取れませんでした: ${error.message}`);
      this.on.text(null);
    }
  }
}

/** 画面の部品（ボタン、会話の欄、字幕、名札、駒を落とす動き）。Match からは ui として使う */
function bindUi(view, model, robots, characters) {
  const $ = (id) => document.getElementById(id);
  const log = $("duel-log");
  const subtitle = $("subtitle");
  const labels = { red: $("label-red"), yellow: $("label-yellow") };
  for (const [key, el] of Object.entries(labels)) el.textContent = characters[key].name;

  const append = (className, children) => {
    const p = Object.assign(document.createElement("p"), { className });
    p.append(...children);
    log.append(p);
    log.scrollTop = log.scrollHeight;
  };

  // 駒を落とす動き。模型は sync() で駒をすぐ見せるので、その駒を上から落とし直す
  const drops = [];
  const ui = {
    apiKey: () => $("api-key").value.trim(),
    autoNext: () => $("auto-next").checked,
    note: (text) => append("note", [text]),
    subtitle: (key, name, text) => {
      subtitle.hidden = !key;
      for (const [k, el] of Object.entries(labels)) el.classList.toggle("speaking", k === key);
      if (!key) return;
      subtitle.className = key;
      subtitle.replaceChildren(Object.assign(document.createElement("span"), { className: "speaker", textContent: `${name}: ` }), text);
      append(`line ${key}`, [Object.assign(document.createElement("span"), { className: "speaker", textContent: `${name}: ` }), text]);
    },
    onState: () => {},
    /** 見ている人の発言を、字幕と記録に出す */
    human: (text) => {
      for (const el of Object.values(labels)) el.classList.remove("speaking");
      subtitle.hidden = false;
      subtitle.className = "human";
      subtitle.replaceChildren(Object.assign(document.createElement("span"), { className: "speaker", textContent: "あなた: " }), text);
      append("line human", [Object.assign(document.createElement("span"), { className: "speaker", textContent: "あなた: " }), text]);
    },
    /** 見ている人の位置（画面の視点）。話しかけられたとき、2 台がこちらを向く */
    viewer: () => view.camera.position.toArray(),
    /** row、column（1 始まり）の駒の、世界の座標での中心 */
    discWorld: (row, column) => {
      model.group.updateMatrixWorld(true);
      const p = model.discs[row - 1][column - 1].getWorldPosition(model.group.position.clone());
      return [p.x, p.y, p.z];
    },
    dropDisc: (row, column) => new Promise((resolve) => {
      const disc = model.discs[row - 1][column - 1];
      drops.push({ disc, z: disc.position.z, from: disc.position.z + 0.22, t0: performance.now(), resolve });
    }),
  };

  /** 毎フレーム: 駒を落とす動きと、名札（頭の上に出す） */
  const update = (now) => {
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      const t = Math.min(1, (now - d.t0) / 450);
      d.disc.position.z = d.from + (d.z - d.from) * t * t; // 重力で落ちるように、だんだん速く
      if (t >= 1) {
        drops.splice(i, 1);
        d.resolve();
      }
    }
    const rect = view.renderer.domElement.getBoundingClientRect();
    for (const [key, el] of Object.entries(labels)) {
      const [x, y, z] = robots[key].headWorld();
      const v = view.camera.position.clone().set(x, y, z + 0.09).project(view.camera);
      el.style.transform = `translate(-50%, -100%) translate(${(v.x + 1) / 2 * rect.width}px, ${(1 - v.y) / 2 * rect.height}px)`;
    }
  };
  return { ui, update };
}

/** 「話しかける」ボタンと Space キー（押している間だけ録音） */
function bindTalk(button, match, ui) {
  const label = button.textContent;
  const ptt = new PushToTalk({
    start: () => {
      button.classList.add("on");
      button.textContent = "聞いています…（離すと送る）";
      match.startListening();
    },
    text: (text) => {
      button.classList.remove("on");
      button.textContent = label;
      match.finishListening(text);
    },
    error: (message) => ui.note(message),
  });
  const begin = () => {
    if (button.disabled) return;
    ptt.start();
  };
  const end = async () => {
    if (!ptt.recorder && !ptt.starting) return;
    button.textContent = "書き起こし中…";
    await ptt.stop();
  };
  button.addEventListener("pointerdown", (e) => { e.preventDefault(); begin(); });
  button.addEventListener("pointerup", end);
  button.addEventListener("pointerleave", end);
  // Space キーでも話せる。入力欄で打っているときと、押しっぱなしの繰り返しは除く
  const typing = (e) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
  window.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || typing(e)) return;
    e.preventDefault(); // フォーカスのあるボタンを押してしまわないように
    if (!e.repeat) begin();
  });
  window.addEventListener("keyup", (e) => {
    if (e.code !== "Space" || typing(e)) return;
    e.preventDefault();
    end();
  });
}

async function main() {
  // 右上の設定から、ほかの場面（index.html）に移れる。会話がないので、システムプロンプトの欄は出さない
  const settings = new Settings({
    dialog: document.getElementById("settings"),
    open: document.getElementById("settings-open"),
    scene: document.getElementById("scene-select"),
  }, { scene: "duel" });
  const status = document.getElementById("load-status");
  const mujoco = await loadMujoco();
  const manifest = await (await fetch("./model/manifest.json", { cache: "no-store" })).json();
  await writeModelFiles(mujoco, manifest, fetchModelFile, {
    onProgress: (done, total) => { status.textContent = `モデルを読み込み中… ${done} / ${total}`; },
  });
  const kin = new Kinematics(await (await fetch("./model/kinematics_data.json")).json());
  const red = new Simulator(mujoco, kin, "duel", { prefix: "red/" });
  const yellow = new Simulator(mujoco, kin, "duel", { prefix: "yellow/", world: red });
  // 見ている人の視点: 盤の正面（-y の側）の少し上から。右に盤面と掛け合いの欄（幅 300 px）があるので、注視点を盤（x = 0.38）より
  // 右にずらし、2 台と盤が欄の左に収まるようにする（1280×800 で確かめた）
  const view = new Renderer(red, document.getElementById("view"), { distance: 0.95, azimuth: 90, elevation: -14, lookat: [0.54, 0.05, 0.11] });
  const model = new ConnectFourModel(view.scene);
  model.group.rotation.z = BOARD_ROTATION_Z;
  model.group.position.set(...BOARD_POSITION);

  const index = await (await fetch("./model/moves.json", { cache: "no-store" })).json();
  const robots = {
    red: new DuelRobot("red", red, new MovePlayer(red, index)),
    yellow: new DuelRobot("yellow", yellow, new MovePlayer(yellow, index)),
  };
  const characters = await fetch("./api/duel").then((r) => (r.ok ? r.json() : null)).then((r) => r?.characters)
    .catch(() => null) ?? FALLBACK_CHARACTERS;

  const { ui, update } = bindUi(view, model, robots, characters);
  const game = new ConnectFour();
  const board = new ConnectFourBoard2D({
    board: document.getElementById("c4-board"),
    status: document.getElementById("c4-status"),
    reset: document.getElementById("c4-reset"),
  }, { onColumn: () => {}, onReset: () => match.reset() });
  const match = new Match({ robots, game, model, board, ui, characters });
  settings.onBeforeSceneChange = () => match.reset(); // 移る前に進行を止める（これ以上 API を呼ばない）

  const button = document.getElementById("duel-toggle");
  const talk = document.getElementById("talk");
  ui.onState = (state) => {
    button.textContent = { idle: game.moves.length && !game.over ? "再開" : "対局を始める", running: "一時停止", paused: "再開" }[state];
    talk.disabled = state !== "running"; // 対局の進行が答えるので、進んでいる間だけ話しかけられる
  };
  bindTalk(talk, match, ui);
  let awake = false;
  button.addEventListener("click", async () => {
    if (match.state === "running") { match.pause(); return; }
    if (!awake) {
      // 音（声、起動の音）は、ボタンを押したこの操作の中で作った AudioContext でだけ鳴らせる
      const ctx = new AudioContext();
      robots.red.attachAudio(ctx);
      robots.yellow.attachAudio(ctx);
      awake = true;
      button.disabled = true;
      await robots.red.player.runScript("起動", (r) => wakeUp(r));
      await robots.yellow.player.runScript("起動", (r) => wakeUp(r));
      button.disabled = false;
    }
    match.start();
  });
  match.sync();
  status.textContent = "";

  // 検査（duel-check.mjs）とコンソールから使う入り口
  window.duel = { match, game, robots, characters };

  let last = performance.now();
  const physics = new PhysicsLoop(red, [robots.red.player, robots.yellow.player]);
  const frame = (now) => {
    const dt = Math.min((now - last) / 1000, 0.1); // タブが裏にあった間の時間をまとめて進めない
    last = now;
    physics.advance(dt);
    update(now);
    view.update();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

main().catch((error) => {
  console.error(error);
  const status = document.getElementById("load-status");
  status.textContent = `読み込みに失敗しました: ${error.message ?? error}`;
  status.classList.add("warn");
});
