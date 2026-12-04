// Reachy Mini のシミュレーション（ブラウザーの中で完結する版）の画面の部分。物理は sim.js。
//
// 描画は MuJoCo の公式のデモ（wasm/demo_app/app.ts、4.0.1）に倣って three.js で行う。
// ただし公式のデモは球や箱などの基本の形しか描かないので、メッシュの geom はモデルの頂点（mesh_vert）から作る。
import loadMujoco from "@mujoco/mujoco";
import { Kinematics } from "./kinematics.js";
import { Simulator, writeModelFiles, SCENES } from "./sim.js";
import { wakeUp, gotoSleep } from "./behaviors.js";
import { MediaInputs } from "./media.js";
import { LiveConversation } from "./live.js";
import { Settings, sceneUrl } from "./settings.js";
import { HeadWobbler } from "./wobbler.js";
import { ConnectFour, HUMAN, ROBOT } from "./connect4.js";
import { ConnectFourBoard2D, ConnectFourModel } from "./connect4-ui.js";
import { Renderer, RobotCamera } from "./renderer.js";
import { fetchModelFile, MovePlayer, PhysicsLoop } from "./player.js";

const statusEl = document.getElementById("status");
function setStatus(text, warn = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("warn", warn);
}

/** 動きの選択肢を作り、再生と停止のボタンをつなぐ */
function bindMoves(player) {
  for (const [library, { moves }] of Object.entries(player.index)) {
    const select = document.getElementById(`${library}-select`);
    for (const m of moves) {
      const option = new Option(`${m.name}（${m.duration.toFixed(1)} 秒${m.sound ? "、音あり" : ""}）`, m.name);
      option.title = m.description;
      select.add(option);
    }
    const describe = () => {
      const m = moves.find((x) => x.name === select.value);
      document.getElementById(`${library}-desc`).textContent = m?.description ?? "";
    };
    select.addEventListener("change", describe);
    describe();
    document.getElementById(`${library}-play`).addEventListener("click", () => {
      player.play(library, select.value).catch((error) => setStatus(`再生できません: ${error.message}`, true));
    });
  }
  document.getElementById("move-stop").addEventListener("click", () => {
    player.stop();
    setStatus("再生を止めました");
  });
  player.onEnd = (stats) => {
    if (stats.name === "goto") return; // 起動・停止の途中の動き。知らせは runScript の側で出す
    const note = stats.unreachable ? `。頭が届かないフレームが ${stats.unreachable} / ${stats.frames}（公式の daemon と同じく、その間は頭の目標を前のままにした）` : "";
    setStatus(`「${stats.name}」の再生が終わりました${note}`, stats.unreachable > 0);
  };
}

/** スライダーと目標をつなぐ。届かない姿勢ではスライダーを前の値に戻して知らせる */
function bindControls(sim, player) {
  const inputs = [...document.querySelectorAll("input[data-key]")];
  const show = (input) => { input.nextElementSibling.textContent = input.value; };
  const setTarget = (patch) => {
    player.stop(); // 手で動かしたら、再生中の動きは止める
    const before = { ...sim.target };
    Object.assign(sim.target, patch);
    if (!sim.applyTarget()) {
      sim.target = before;
      setStatus("その姿勢には届きません（逆運動学が解けない）", true);
      return false;
    }
    setStatus("動作中");
    return true;
  };
  const syncInputs = () => inputs.forEach((input) => { input.value = sim.target[input.dataset.key]; show(input); });

  for (const input of inputs) {
    show(input);
    input.addEventListener("input", () => {
      if (!setTarget({ [input.dataset.key]: Number(input.value) })) syncInputs();
      show(input);
    });
  }
  // 起動・停止。終わったら、スライダーを初めの姿勢の値にそろえる（起動のあと、目標は初めの姿勢なので）
  const initTarget = { x: 0, y: 0, z: 0, roll: 0, pitch: 0, yaw: 0, bodyYaw: 0, rightAntenna: -10, leftAntenna: 10 };
  const wake = async ({ force = false } = {}) => {
    const ok = await player.runScript("起動", (robot) => wakeUp(robot, { force }));
    if (ok) {
      Object.assign(sim.target, initTarget);
      syncInputs();
      setStatus("動作中（起きています）");
    }
    return ok;
  };
  const sleep = async () => {
    const ok = await player.runScript("停止", gotoSleep);
    if (ok) setStatus("動作中（眠っています。「起動」で起こせます）");
    return ok;
  };
  document.getElementById("wake-up").addEventListener("click", () => wake());
  document.getElementById("goto-sleep").addEventListener("click", () => sleep());

  document.getElementById("reset").addEventListener("click", () => {
    setTarget(initTarget);
    syncInputs();
  });

  // ワークショップでコンソールから動かすための入り口。単位は SDK の create_head_pose（mm、度）に合わせる
  window.reachy = {
    /** 例: reachy.setHeadPose({ z: 10, roll: 15 }) */
    setHeadPose: (pose) => { const ok = setTarget(pose); syncInputs(); return ok; },
    /** 例: reachy.setAntennas(30, -30)（右、左。度） */
    setAntennas: (right, left) => { const ok = setTarget({ rightAntenna: right, leftAntenna: left }); syncInputs(); return ok; },
    /** 例: reachy.setBodyYaw(45)（度） */
    setBodyYaw: (deg) => { const ok = setTarget({ bodyYaw: deg }); syncInputs(); return ok; },
    get target() { return { ...sim.target }; },
    /** 例: await reachy.playMove("emotions", "amazed1")。終わると再生の記録（フレーム数、音の長さと音量など）を返す */
    playMove: (library, name) => player.play(library, name),
    stopMove: () => player.stop(),
    /** 例: reachy.listMoves("dances") */
    listMoves: (library) => player.index[library].moves.map((m) => m.name),
    /** 例: await reachy.wakeUp()（SDK の wake_up。音 wake_up.wav）。{ force: true } で起きていても繰り返す */
    wakeUp: wake,
    /** 例: await reachy.gotoSleep()（SDK の goto_sleep。音 go_sleep.wav） */
    gotoSleep: sleep,
    /** 直前の起動・停止で鳴らした音（ファイル、長さ、出力の手前で測った音量の最大） */
    get soundsPlayed() { return player.soundsPlayed ?? []; },
  };
}

/**
 * 四目並べ。人は画面の 2D の盤をクリックして置く。Reachy Mini の手は、サーバー（/api/connect4/move）が強いモデルに
 * 決めさせる（会話の裏側のモデルでは弱かったため。README の経過）。会話中なら、置いた列と理由を会話のモデルに渡して
 * 話させる（LiveConversation.say）。会話していなくても対局できる（手を決めるのに API キーは要る）。
 * ルールは connect4.js、見た目（2D の盤と机の上の 3D の盤）は connect4-ui.js
 */
function bindConnectFour(view, player, scene) {
  const c4 = { conversation: null };
  // 四目並べの場面のときだけ、盤（机の上の模型と画面の 2D の盤）を出す。ほかの場面では、声で頼まれても指さない
  if (scene !== "connect4") {
    c4.takeTurn = async () => "今の場面には四目並べの盤がありません。設定で場面を「四目並べ」にすると対戦できます。";
    c4.onConversationState = () => {};
    return c4;
  }
  document.getElementById("game").hidden = false;
  const game = new ConnectFour();
  const model = new ConnectFourModel(view.scene);
  let thinking = false;
  let error = null;

  const say = (text) => c4.conversation?.say(text);
  /** 体の反応。会話中は動きの音を鳴らさない（会話の声と重ねない。bindConversation の play_robot_move と同じ） */
  const react = (name) => {
    const library = "emotions";
    player.begin(library, name, { sound: c4.conversation?.state !== "live" }).catch((e) => console.warn(e));
  };

  const statusText = () => {
    if (game.winner === "draw") return "引き分けです";
    if (game.winner) return game.winner === HUMAN ? "あなたの勝ちです！" : "Reachy Mini の勝ちです";
    if (error) return `Reachy Mini が手を決められません: ${error}`;
    if (game.turn === HUMAN) return "あなたの番です。列をクリックしてください";
    return thinking ? "Reachy Mini が考えています…" : "Reachy Mini の番です";
  };
  const sync = () => {
    model.sync(game);
    board.sync(game, statusText(), game.turn === HUMAN && !game.over && !thinking);
  };
  const result = () => (game.winner === "draw" ? "引き分け。" : game.winner ? `${game.winner === HUMAN ? "人" : "あなた"}の勝ち。` : "");

  /** Reachy Mini の番を指す。サーバーに手を聞いて置き、{ column, row, reason } を返す（置けなければ null） */
  const robotTurn = async () => {
    if (thinking || game.over || game.turn !== ROBOT) return null;
    thinking = true;
    error = null;
    sync();
    react("thoughtful2"); // 考えている間、上を見て考えるしぐさ
    try {
      const res = await fetch("./api/connect4/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ board: game.describe(), legal: game.legalColumns(), apiKey: document.getElementById("api-key").value.trim() }),
      });
      const move = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(move.error ?? `HTTP ${res.status}`);
      const { row } = game.drop(ROBOT, move.column);
      return { column: move.column, row, reason: move.reason };
    } catch (e) {
      error = e.message;
      return null;
    } finally {
      thinking = false;
      sync();
      if (game.over) react({ [ROBOT]: "success2", [HUMAN]: "sad1", draw: "surprised1" }[game.winner]);
    }
  };

  const board = new ConnectFourBoard2D({
    board: document.getElementById("c4-board"),
    status: document.getElementById("c4-status"),
    reset: document.getElementById("c4-reset"),
  }, {
    onColumn: async (column) => {
      if (thinking || game.over || game.turn !== HUMAN) return;
      game.drop(HUMAN, column);
      sync();
      if (game.over) {
        react({ [HUMAN]: "sad1", draw: "surprised1" }[game.winner]);
        say(`四目並べ: 人が${column}列目に置いた。${result()}結果に反応して、ひとこと話して。`);
        return;
      }
      const move = await robotTurn();
      if (move) {
        say(`四目並べ: 人は${column}列目に置き、あなた（Reachy Mini）は${move.column}列目に置いた。考え: ${move.reason}` +
          ` ${result()}置いた列の番号を言って、考えを短く伝えて。`);
      }
    },
    onReset: () => {
      game.reset();
      error = null;
      sync();
      say("四目並べの新しい対局を始めた。人が先手。ひとこと声をかけて。");
    },
  });

  /** 会話の裏側のモデルが呼ぶツール（人が声で「君の番だよ」と言ったときなど）。列は robotTurn が決める */
  c4.takeTurn = async () => {
    if (game.over) return `対局は終わっています。${result()}\n${game.describe()}`;
    if (game.turn !== ROBOT) return `今は人の番です。\n${game.describe()}`;
    const move = await robotTurn();
    if (!move) return `手を決められませんでした: ${error}`;
    return `${move.column}列目に置きました（下から${move.row}段目）。考え: ${move.reason}\n${game.describe()}`;
  };
  c4.onConversationState = () => sync();
  sync();
  window.reachy.connectFour = { game, takeTurn: c4.takeTurn,
    // 検査用: 画面の列をクリックしたのと同じ（最初の 7 個は一番上の段のマス。どの段を押しても、その列に置く）
    click: (column) => board.el.board.children[column - 1].click() };
  return c4;
}

/**
 * 会話（gpt-live-1.1）の操作と、会話の中で裏側のモデルが呼ぶツール。ツールの名前と引数は、サーバー
 * （src/exp/serve_web.py）の CAMERA_TOOL と move_tool に合わせる
 */
function bindConversation(sim, player, media, settings, c4) {
  const button = document.getElementById("live-toggle");
  const statusEl = document.getElementById("live-status");
  const log = document.getElementById("conversation-log");
  let lastSpeaker = null, lastLine = null;

  const tools = {
    /** カメラの 1 枚を画像として返す。カメラを選んでいなければ、Reachy Mini のカメラにする */
    capture_camera_image: async () => {
      if (media.source === "none") await media.setCameraSource("robot");
      if (media.source === "robot") media.robotCamera.render(); // 描く間隔（40 ms）を待たず、今の姿勢で描く
      return [{ type: "input_image", image_url: media.captureFrame(0.8), detail: "auto" }];
    },
    /**
     * ダンスかエモーションを再生する。参考のリポジトリは再生が終わるまで待って結果を返すが、それだと動き終わってから
     * 話し始め、声と動きが別々に見える。ここでは始まったらすぐ結果を返し、話しながら動くようにする。
     * 動きの音（エモーションの声）は鳴らさない。会話のモデルの声と重なって、2 人が同時にしゃべるように聞こえるため
     */
    play_robot_move: async ({ move_name: name }) => {
      const library = Object.keys(player.index).find((lib) => player.index[lib].moves.some((m) => m.name === name));
      if (!library) return `不明な動き: ${name}`;
      const { duration } = await player.begin(library, name, { sound: false });
      return `${name} の再生を始めました（${duration.toFixed(1)} 秒）。話している間、体が動いています。`;
    },
    /** 四目並べで、Reachy Mini の番を指す（列はサーバーの強いモデルが決める） */
    take_connect_four_turn: () => c4.takeTurn(),
  };

  // 話している声に合わせて頭を揺らす。再生中の動きがあれば、動きの目標に毎回重なる（sim.applyPose）。
  // 動きがないときは、最後の目標に重ね直す
  let wobbler = null;
  const onOffsets = (offsets) => {
    sim.speechOffsets = offsets;
    if (!player.current) sim.reapplySpeechOffsets();
  };

  const conversation = new LiveConversation(tools, {
    onAudioStream: (stream) => {
      if (!stream) { wobbler?.stop(); return; }
      wobbler ??= new HeadWobbler(player.audio, onOffsets);
      wobbler.start(stream);
    },
    onStatus: (text, warn = false) => {
      statusEl.textContent = text;
      statusEl.classList.toggle("warn", warn);
    },
    // 全二重なので、あなたとロボットの書き起こしが交互に少しずつ届く。話す人が変わったら行を変える
    onTranscript: (speaker, text) => {
      if (speaker !== lastSpeaker || !lastLine) {
        const p = document.createElement("p");
        p.append(Object.assign(document.createElement("span"), { className: "speaker", textContent: `${speaker}: ` }));
        lastLine = p.appendChild(document.createTextNode(""));
        log.append(p);
        lastSpeaker = speaker;
      }
      lastLine.appendData(text);
      log.scrollTop = log.scrollHeight;
    },
    onNote: (text) => {
      log.append(Object.assign(document.createElement("p"), { className: "note", textContent: text }));
      lastSpeaker = null;
      log.scrollTop = log.scrollHeight;
    },
    onState: (state) => {
      button.textContent = { idle: "会話を始める", connecting: "接続を止める", live: "会話を終える", closing: "終了中…" }[state];
      button.disabled = state === "closing";
      c4.onConversationState(state);
    },
  });

  button.addEventListener("click", async () => {
    if (conversation.state === "idle") {
      log.replaceChildren();
      lastSpeaker = null;
      // 頭の揺れで声を測る AudioContext を、ボタンを押したこの操作の中で動かしておく（自動再生の制限）
      await player.ensureAudio();
      conversation.start({ apiKey: document.getElementById("api-key").value.trim(), instructions: settings.instructions });
    } else {
      conversation.stop();
    }
  });
  // 場面を変えるとページを読み込み直すので、その前に会話を閉じる（終わりの知らせは待てない）
  settings.onBeforeSceneChange = () => conversation.stop();
  window.reachy.conversation = conversation;
  c4.conversation = conversation;
}

/**
 * data-collapsible の枠の見出しに ▼ のボタンを足し、押すと見出しだけに折りたたむ（もう一度押すと戻す）。
 * 折りたたんだかどうかは、このブラウザーに覚えておく（開き直しても同じ形に。覚えられなくても動く）
 */
function bindCollapsibles() {
  for (const panel of document.querySelectorAll("[data-collapsible]")) {
    const key = `reachy-mini.collapsed.${panel.id}`;
    const title = panel.querySelector(".panel-head h1").textContent;
    const button = Object.assign(document.createElement("button"), { className: "collapse" });
    const set = (collapsed) => {
      panel.classList.toggle("collapsed", collapsed);
      button.textContent = collapsed ? "▶" : "▼";
      button.setAttribute("aria-expanded", String(!collapsed));
      button.setAttribute("aria-label", `${title}を${collapsed ? "広げる" : "たたむ"}`);
      button.title = collapsed ? "広げる" : "たたむ";
    };
    let saved = null;
    try { saved = localStorage.getItem(key); } catch { /* 覚えられなくても動く */ }
    set(saved === "1");
    button.addEventListener("click", () => {
      const collapsed = !panel.classList.contains("collapsed");
      set(collapsed);
      try { localStorage.setItem(key, collapsed ? "1" : "0"); } catch { /* 同上 */ }
    });
    panel.querySelector(".panel-head").append(button);
  }
}

async function main() {
  // 場面は URL の ?scene=empty|minimal|connect4 で選ぶ（既定は机と物体のある minimal）。
  // モデル（約 17 MB）を読み込む前に決める
  const scene = new URLSearchParams(location.search).get("scene") ?? "minimal";
  // ロボット対ロボットは別のページ（2 台を動かすので、このページの 1 台の作りでは開けない）
  if (scene === "duel") {
    location.replace(sceneUrl("duel"));
    return;
  }
  bindCollapsibles();
  const mujoco = await loadMujoco();
  const manifest = await (await fetch("./model/manifest.json", { cache: "no-store" })).json();
  await writeModelFiles(mujoco, manifest, fetchModelFile, {
    onProgress: (done, total) => setStatus(`モデルを読み込み中… ${done} / ${total}`),
  });
  const kin = new Kinematics(await (await fetch("./model/kinematics_data.json")).json());
  if (!(scene in SCENES)) throw new Error(`場面 ${scene} はありません（${Object.keys(SCENES).join("、")}）`);
  const settings = new Settings({
    dialog: document.getElementById("settings"),
    open: document.getElementById("settings-open"),
    prompt: document.getElementById("system-prompt"),
    scene: document.getElementById("scene-select"),
    reset: document.getElementById("settings-default"),
  }, { scene });
  settings.loadDefaults();
  const sim = new Simulator(mujoco, kin, scene);
  window.__sim = sim; // 検査（check-moves.mjs）が頭の姿勢を読むため
  const view = new Renderer(sim, document.getElementById("view"));
  const robotCamera = new RobotCamera(view);
  const media = new MediaInputs(robotCamera, {
    source: document.getElementById("camera-source"),
    preview: document.getElementById("camera-preview"),
    micButton: document.getElementById("mic-toggle"),
    micMeter: document.getElementById("mic-meter"),
  });
  media.onError = (e) => { console.error(e); setStatus(`カメラ・マイクを使えません: ${e.message}`, true); };
  const player = new MovePlayer(sim, await (await fetch("./model/moves.json", { cache: "no-store" })).json(), setStatus);
  bindMoves(player);
  bindControls(sim, player);
  Object.assign(window.reachy, {
    /** 例: await reachy.camera.setSource("robot")（"none" | "robot" | "webcam"）、reachy.camera.captureFrame() */
    camera: {
      setSource: (source) => media.setCameraSource(source),
      getStream: () => media.getCameraStream(),
      captureFrame: (quality) => media.captureFrame(quality),
      get source() { return media.source; },
    },
    /** 例: await reachy.microphone.toggle()、reachy.microphone.level（RMS） */
    microphone: {
      toggle: () => media.toggleMicrophone(),
      getStream: () => media.getMicrophoneStream(),
      get level() { return media.micLevel; },
    },
  });
  const c4 = bindConnectFour(view, player, scene);
  bindConversation(sim, player, media, settings, c4);
  setStatus(`動作中（モデル: reachy-mini ${manifest.reachy_mini}）`);
  // daemon と同じく、落ち着かせたらすぐ起こす。音は、ブラウザーが許すとき（このページで操作があったあとなど）だけ鳴る
  window.reachy.wakeUp();

  let last = performance.now();
  const physics = new PhysicsLoop(sim, [player]);
  const frame = (now) => {
    // タブが裏にあった間の時間をまとめて進めないよう、1 回に進めるのは 0.1 秒まで
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    physics.advance(dt);
    view.update();
    robotCamera.update(now);
    media.update();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

main().catch((error) => {
  console.error(error);
  setStatus(`読み込みに失敗しました: ${error.message ?? error}`, true);
});
