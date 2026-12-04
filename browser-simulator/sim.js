// Reachy Mini のシミュレーションの物理の部分（DOM を使わない）。ブラウザーの main.js と、Node の検査（sim.test.mjs）の両方から使う。
//
// 流れは daemon の --sim（reachy-mini 1.15.1 の daemon/backend/mujoco/backend.py）と同じ:
//   1. MJCF（scene.xml）を読み、眠りの姿勢で物理を落ち着かせる
//   2. 頭の目標の姿勢を IK でモーターの角度にし、ctrl[0..6] に入れる。アンテナは符号を反転して ctrl[7..8] に入れる
//   3. MuJoCo の位置制御のアクチュエーターが、物理で目標に向かって動く
import { createHeadPose } from "./kinematics.js";

const DEG = Math.PI / 180;

// daemon の abstract.py の値（reachy-mini 1.15.1）
const SLEEP_HEAD_JOINT_POSITIONS = [0, -0.9848156658225817, 1.2624661884298831, -0.24390294527381684,
  0.20555342557667577, -1.2363885150358267, 1.0032234352772091];
const SLEEP_ANTENNAS = [-3.05, 3.05]; // SDK の向き（右、左）


/**
 * manifest.json に書いたモデルの一式を、WASM の仮想ファイルシステム（MEMFS）の /model に置く。
 * readBytes(path) は model/ からの相対パスのファイルの中身（Uint8Array）を返す関数（ブラウザーは fetch、Node は fs）
 */
export async function writeModelFiles(mujoco, manifest, readBytes, { concurrency = 4, onProgress } = {}) {
  // 51 個（約 17 MB）を一度に取りに行くと、リモートの経路（VS Code のポート転送など）で転送が途中で切れることがある。
  // 同時に取る数を絞る
  const queue = [...manifest.files];
  let done = 0;
  const worker = async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      const full = `/model/${path}`;
      mujoco.FS.mkdirTree(full.slice(0, full.lastIndexOf("/")));
      mujoco.FS.writeFile(full, await readBytes(path));
      onProgress?.(++done, manifest.files.length);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}

// 場面の名前 → MJCF。empty と minimal は daemon の --scene と同じファイル（minimal は机、リンゴ、クロワッサン、アヒル）。
// connect4 はこの実験の場面で、ロボットと机だけ（src/exp/scenes/connect4.xml）。四目並べの盤はページが描く。
// duel はロボット 2 台（接頭辞 red/ と yellow/）が机を挟んで向かい合う場面（src/exp/scenes/duel.xml。web/duel.html が使う）
export const SCENES = {
  empty: "/model/scene.xml",
  minimal: "/model/scenes/minimal.xml",
  connect4: "/model/scenes/connect4.xml",
  duel: "/model/scenes/duel.xml",
};

/**
 * ロボット 1 台ぶんの操作と、物理の世界（model と data）。
 * 2 台の場面（duel）では、1 台目を普通に作り、2 台目は { prefix, world: 1 台目 } で同じ model と data を使って作る。
 * 物理を進める step() は、どれか 1 台からだけ呼ぶ（世界は 1 つなので）
 */
export class Simulator {
  /**
   * @param prefix ロボットの名前の接頭辞（duel.xml の <attach prefix="red/">）。1 台の場面は ""
   * @param world 物理の世界を共有するほかの Simulator
   */
  constructor(mujoco, kin, scene = "minimal", { prefix = "", world = null } = {}) {
    this.mujoco = mujoco;
    this.kin = kin;
    this.scene = scene;
    this.prefix = prefix;
    this.model = world?.model ?? mujoco.MjModel.from_xml_path(SCENES[scene]);
    this.data = world?.data ?? new mujoco.MjData(this.model);

    // アクチュエーターの名前は関節の名前と同じ（reachy_mini.xml の <actuator>）
    this.actuatorJoints = ["yaw_body", "stewart_1", "stewart_2", "stewart_3", "stewart_4", "stewart_5",
      "stewart_6", "right_antenna", "left_antenna"];
    this.qposAddr = this.actuatorJoints.map((name) => {
      const joint = this.model.jnt(prefix + name); // Python の model.jnt(name) と同じ名前の参照
      const addr = Number(joint.qposadr[0] ?? joint.qposadr);
      joint.delete();
      return addr;
    });
    // ctrl の番号。1 台なら 0〜8 だが、2 台目は 9〜17 になるので、名前から引く
    this.ctrlAddr = this.actuatorJoints.map((name) => {
      const actuator = this.model.actuator(prefix + name);
      const id = actuator.id;
      actuator.delete();
      return id;
    });
    // 台座（reachy_mini.xml の根の body）。頭の姿勢を、世界ではなくロボットから見た座標で返すのに使う
    const base = this.model.body(`${prefix}body_foot_3dprint`);
    this.baseId = base.id;
    base.delete();

    // 最後に ctrl に入れた頭の姿勢とアンテナ（SDK の向き）。起動の「すでに起きているか」の判定に使う（abstract.py の
    // is_awake_at_init_pose は、測った姿勢ではなく指令した目標で判定する）。眠っている間は null
    this.commanded = { head: null, antennas: null, bodyYaw: 0 };
    // 話している声に合わせた頭の揺れ（wobbler.js）。[x, y, z（m）, roll, pitch, yaw（rad）]。daemon の set_speech_offsets
    this.speechOffsets = [0, 0, 0, 0, 0, 0];
    this.target = { x: 0, y: 0, z: 0, roll: 0, pitch: 0, yaw: 0, bodyYaw: 0, rightAntenna: -10, leftAntenna: 10 };
    this.settle();
  }

  /** backend.py と同じ手順: 眠りの姿勢に置き、名前のない geom（ロボット自身）の衝突を切って落ち着かせてから戻す */
  settle() {
    const { mujoco, model, data } = this;
    const sleep = [...SLEEP_HEAD_JOINT_POSITIONS, -SLEEP_ANTENNAS[0], -SLEEP_ANTENNAS[1]];
    this.qposAddr.forEach((addr, i) => { data.qpos[addr] = sleep[i]; });
    this.ctrlAddr.forEach((addr, i) => { data.ctrl[addr] = sleep[i]; });

    const disabled = [];
    for (let i = 0; i < model.ngeom; i++) {
      const geom = model.geom(i);
      if (model.geom_contype[i] !== 0 && geom.name === "") {
        disabled.push(i);
        model.geom_contype[i] = 0;
      }
      geom.delete();
    }
    mujoco.mj_forward(model, data);
    for (let i = 0; i < 100; i++) mujoco.mj_step(model, data);
    for (const i of disabled) { model.geom_contype[i] = 1; model.geom_conaffinity[i] = 1; }
    for (let i = 0; i < 100; i++) mujoco.mj_step(model, data);
    // daemon はこのあと wake_up で起こす（音つき）。ブラウザーは利用者が押すまで音を出せないので、
    // ここでは眠りの姿勢のまま止め、main.js が起こす（音はブラウザーが許すときだけ）
  }

  /** スライダーの目標（mm、度）を ctrl に入れる。頭が届かない姿勢なら false を返す */
  applyTarget() {
    const t = this.target;
    return this.applyPose(createHeadPose(t), [t.rightAntenna * DEG, t.leftAntenna * DEG], t.bodyYaw * DEG);
  }

  /**
   * 頭の姿勢（4x4）、アンテナ（[右, 左]、rad）、胴の yaw（rad）を ctrl に入れる。記録された動きの再生もここを通す。
   * daemon と同じく、頭の IK が解けない（届かない）ときは頭と胴の ctrl を前のままにして false を返す。
   * アンテナは頭とは別に入れる（backend.py でも、アンテナの目標は IK の成否と関係なく ctrl に入る）
   */
  applyPose(head, antennas, bodyYaw) {
    // MuJoCo のアンテナの関節は SDK と向きが逆（backend.py の ctrl[-2:] = -antennas）
    this.data.ctrl[this.ctrlAddr[7]] = -antennas[0];
    this.data.ctrl[this.ctrlAddr[8]] = -antennas[1];
    this.commanded.antennas = [...antennas];
    const joints = this.kin.ik(this.withSpeechOffsets(head), bodyYaw);
    if (joints.some(Number.isNaN)) return false;
    joints.forEach((v, i) => { this.data.ctrl[this.ctrlAddr[i]] = v; });
    this.commanded.head = head;
    this.commanded.bodyYaw = bodyYaw;
    return true;
  }

  /**
   * 話している声の揺れを、目標の姿勢に重ねる（daemon の update_target_head_joints_from_ik と compose_world_offset）。
   * 位置は世界の座標で足し、向きは世界の軸での回転を左から掛ける（頭はその場で回り、目標の位置は動かない）
   */
  withSpeechOffsets(head) {
    const [x, y, z, roll, pitch, yaw] = this.speechOffsets;
    if (!x && !y && !z && !roll && !pitch && !yaw) return head;
    const off = createHeadPose({ x: x * 1000, y: y * 1000, z: z * 1000, roll: roll / DEG, pitch: pitch / DEG, yaw: yaw / DEG });
    const r = [0, 1, 2].map((i) => [0, 1, 2].map((j) => off[i][0] * head[0][j] + off[i][1] * head[1][j] + off[i][2] * head[2][j]));
    return [[...r[0], head[0][3] + off[0][3]], [...r[1], head[1][3] + off[1][3]], [...r[2], head[2][3] + off[2][3]], [0, 0, 0, 1]];
  }

  /**
   * 揺れだけが変わったときに、最後の目標に揺れを重ね直す。daemon は制御のループで毎回この計算をするので、
   * 目標が止まっていても揺れる。ブラウザー版は目標を入れたときしか IK を解かないので、揺れのたびに呼ぶ
   */
  reapplySpeechOffsets() {
    if (!this.commanded.head) return;
    const joints = this.kin.ik(this.withSpeechOffsets(this.commanded.head), this.commanded.bodyYaw);
    // 揺れを重ねると届かないときは、前の角度のまま（daemon も IK のエラーで、その回の目標を捨てる）
    if (!joints.some(Number.isNaN)) joints.forEach((v, i) => { this.data.ctrl[this.ctrlAddr[i]] = v; });
  }

  /** 今の頭の姿勢を 4x4 で（headPose と同じもの）。goto_target は、ここから動き始める */
  presentHeadPose() {
    const { pos, rot } = this.headPose();
    return [[rot[0], rot[1], rot[2], pos[0]], [rot[3], rot[4], rot[5], pos[1]], [rot[6], rot[7], rot[8], pos[2]], [0, 0, 0, 1]];
  }

  /** 今のアンテナの角度（SDK の向き、[右, 左]、rad）。MuJoCo の関節とは符号が逆（backend.py と同じ） */
  presentAntennas() {
    return [-this.data.qpos[this.qposAddr[7]], -this.data.qpos[this.qposAddr[8]]];
  }

  /** 今の胴の yaw（rad） */
  presentBodyYaw() {
    return this.data.qpos[this.qposAddr[0]];
  }

  /**
   * 今の頭の姿勢。backend.py の get_mj_present_head_pose と同じく、site "head" の位置と向きから
   * head_z_offset（0.177 m）を引く。戻り値は { pos: [x, y, z]（m）, rot: 3x3 を行優先で 9 個 }。
   * 座標はロボットの台座から見たもの（IK と同じ座標）。1 台の場面は台座が原点なので、世界の座標と同じ
   */
  headPose() {
    const site = this.model.site(`${this.prefix}head`);
    const id = site.id;
    site.delete();
    const d = this.data, b = this.baseId;
    const p = d.site_xpos.slice(3 * id, 3 * id + 3), r = d.site_xmat.slice(9 * id, 9 * id + 9);
    const bp = d.xpos.slice(3 * b, 3 * b + 3), br = d.xmat.slice(9 * b, 9 * b + 9);
    // 台座の回転 B（行優先）で、世界の値を台座の座標に直す: pos = Bᵀ (p - bp)、rot = Bᵀ R
    const bt = (i, j) => br[3 * j + i];
    const pos = [0, 1, 2].map((i) => [0, 1, 2].reduce((sum, k) => sum + bt(i, k) * (p[k] - bp[k]), 0));
    pos[2] -= this.kin.headZOffset;
    const rot = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) rot.push([0, 1, 2].reduce((sum, k) => sum + bt(i, k) * r[3 * k + j], 0));
    return { pos, rot };
  }

  /** 実時間に合わせて物理を進める（公式のデモと同じく、1 フレームぶんの時間だけ mj_step を回す） */
  step(seconds) {
    const start = Number(this.data.time);
    while (Number(this.data.time) - start < seconds) this.mujoco.mj_step(this.model, this.data);
  }
}
