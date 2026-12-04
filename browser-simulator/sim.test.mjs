// sim.js を Node で回し、頭が目標の姿勢に動くかを確かめる（描画は確かめない）。
// MuJoCo の WASM 版は npm の @mujoco/mujoco（package.json の devDependencies で版を固定）。
// 使い方（実験のディレクトリで、先に uv run python -m exp.export_web_model と、web/ で npm ci）:
//   node --test web/sim.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import loadMujoco from "@mujoco/mujoco";
import { Kinematics } from "./kinematics.js";
import { Simulator, writeModelFiles } from "./sim.js";

const modelDir = new URL("./model/", import.meta.url);
const mujoco = await loadMujoco();
const manifest = JSON.parse(readFileSync(new URL("manifest.json", modelDir)));
await writeModelFiles(mujoco, manifest, async (path) => new Uint8Array(readFileSync(new URL(path, modelDir))));
const kin = new Kinematics(JSON.parse(readFileSync(new URL("kinematics_data.json", modelDir))));
const sim = new Simulator(mujoco, kin);

// 3x3 の回転行列（行優先）から、SDK と同じ固定軸 xyz のオイラー角（度）。ジンバルロックの近くは扱わない
function eulerXYZ(r) {
  const DEG = 180 / Math.PI;
  return {
    roll: Math.atan2(r[7], r[8]) * DEG,
    pitch: Math.asin(-r[6]) * DEG,
    yaw: Math.atan2(r[3], r[0]) * DEG,
  };
}

test("初期の姿勢で、頭はほぼ原点で水平", () => {
  // 読み込んだ直後は眠りの姿勢（main.js の「起動」で起こす）。ここでは初期の姿勢を目標に入れて確かめる
  assert.ok(sim.applyTarget());
  sim.step(2.0);
  const { pos, rot } = sim.headPose();
  const e = eulerXYZ(rot);
  console.log("init", pos.map((v) => (v * 1000).toFixed(1)), e);
  pos.forEach((v) => assert.ok(Math.abs(v) < 0.003, `pos ${pos}`)); // 3 mm 以内
  Object.values(e).forEach((v) => assert.ok(Math.abs(v) < 3, `euler ${JSON.stringify(e)}`)); // 3° 以内
});

test("目標の姿勢（z=10 mm、roll=15°、yaw=30°）に動く", () => {
  Object.assign(sim.target, { z: 10, roll: 15, yaw: 30 });
  assert.ok(sim.applyTarget());
  sim.step(2.0);
  const { pos, rot } = sim.headPose();
  const e = eulerXYZ(rot);
  console.log("moved", pos.map((v) => (v * 1000).toFixed(1)), e);
  assert.ok(Math.abs(pos[2] - 0.010) < 0.003, `z ${pos[2]}`);
  assert.ok(Math.abs(e.roll - 15) < 3, `roll ${e.roll}`);
  assert.ok(Math.abs(e.yaw - 30) < 3, `yaw ${e.yaw}`);
});

test("届かない姿勢は弾き、ctrl を変えない", () => {
  const before = Array.from(sim.data.ctrl);
  Object.assign(sim.target, { z: 20, roll: 10, yaw: 0 });
  assert.equal(sim.applyTarget(), false);
  assert.deepEqual(Array.from(sim.data.ctrl), before);
});

test("minimal の場面: 物体が机の上に載ったまま落ちない", () => {
  const scene = new Simulator(mujoco, kin, "minimal");
  scene.step(3.0);
  for (const name of ["apple", "croissant", "duck"]) {
    const body = scene.model.body(name);
    const z = scene.data.xpos[3 * body.id + 2];
    body.delete();
    console.log(name, "z =", z.toFixed(3));
    // 机の天板は z = 0 付近（minimal.xml の table_top_collision）。床は z = -0.8
    assert.ok(z > -0.05 && z < 0.1, `${name} z=${z}`);
  }
});

test("connect4 の場面: 机はあり、机の上の物体はない", () => {
  const scene = new Simulator(mujoco, kin, "connect4");
  const names = Array.from({ length: scene.model.nbody }, (_, i) => {
    const body = scene.model.body(i);
    const name = body.name;
    body.delete();
    return name;
  });
  assert.ok(names.includes("table"), names.join(","));
  for (const name of ["apple", "croissant", "duck"]) assert.ok(!names.includes(name), name);
  scene.applyTarget();
  scene.step(1.0); // 読み込んで物理が回ること
});

test("duel の場面: 2 台がそれぞれ自分の座標で目標に動き、互いの ctrl を触らない", () => {
  const red = new Simulator(mujoco, kin, "duel", { prefix: "red/" });
  const yellow = new Simulator(mujoco, kin, "duel", { prefix: "yellow/", world: red });
  assert.deepEqual(red.ctrlAddr, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(yellow.ctrlAddr, [9, 10, 11, 12, 13, 14, 15, 16, 17]);

  // red は正面、yellow は yaw 30° と z 10 mm。yellow の目標を入れても red の ctrl は変わらない
  assert.ok(red.applyTarget());
  const redCtrl = Array.from(red.data.ctrl.slice(0, 9));
  Object.assign(yellow.target, { z: 10, yaw: 30 });
  assert.ok(yellow.applyTarget());
  assert.deepEqual(Array.from(red.data.ctrl.slice(0, 9)), redCtrl);
  red.step(2.0); // 世界は 1 つなので、1 台からだけ進める

  for (const [sim, want] of [[red, { z: 0, yaw: 0 }], [yellow, { z: 0.010, yaw: 30 }]]) {
    const { pos, rot } = sim.headPose();
    const e = eulerXYZ(rot);
    console.log(sim.prefix, pos.map((v) => (v * 1000).toFixed(1)), e);
    assert.ok(Math.abs(pos[2] - want.z) < 0.003, `${sim.prefix} z ${pos[2]}`);
    assert.ok(Math.abs(pos[0]) < 0.003 && Math.abs(pos[1]) < 0.003, `${sim.prefix} pos ${pos}`);
    assert.ok(Math.abs(e.yaw - want.yaw) < 3, `${sim.prefix} yaw ${e.yaw}`);
  }

  // yellow は盤の右（x = 0.71）にいる。頭の位置はロボットの座標なので、台座がどこにあっても原点付近になる（上で確かめた）
  const site = yellow.model.site("yellow/head");
  const x = yellow.data.site_xpos[3 * site.id];
  site.delete();
  assert.ok(Math.abs(x - 0.71) < 0.05, `yellow x ${x}`);
});
