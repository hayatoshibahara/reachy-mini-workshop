// moves.js を、reachy-mini 1.15.1 の RecordedMove.evaluate の値（moves.fixture.json）と照らし合わせ、
// 全部の動きを 50 Hz でたどって、逆運動学が解けない（届かない）フレームの数が Python と同じかを見る。
// moves.fixture.json は src/exp/moves_fixture.py で作った（2026-12-02）
// 使い方（実験のディレクトリで、先に uv run python -m exp.export_web_model）: node --test web/moves.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RecordedMove, GotoMove, distanceBetweenPoses } from "./moves.js";
import { Kinematics } from "./kinematics.js";

const model = new URL("./model/", import.meta.url);
const load = (path) => JSON.parse(readFileSync(new URL(path, model)));
const fixture = JSON.parse(readFileSync(new URL("./moves.fixture.json", import.meta.url)));

for (const [key, { duration, samples }] of Object.entries(fixture).filter(([k]) => !k.startsWith("_"))) {
  test(`evaluate ${key}`, () => {
    const move = new RecordedMove(load(`moves/${key}.json`));
    assert.ok(Math.abs(move.duration - duration) < 1e-9);
    for (const s of samples) {
      const got = move.evaluate(s.t);
      s.head.flat().forEach((v, i) => assert.ok(Math.abs(got.head.flat()[i] - v) < 1e-6, `t=${s.t} head[${i}]`));
      s.antennas.forEach((v, i) => assert.ok(Math.abs(got.antennas[i] - v) < 1e-6, `t=${s.t} antennas`));
      assert.ok(Math.abs(got.bodyYaw - s.bodyYaw) < 1e-6, `t=${s.t} bodyYaw`);
    }
  });
}

test("全部の動きで、逆運動学が解けないフレームの数が Python と同じ", () => {
  // Pollen の記録には、今の逆運動学（AnalyticalKinematics）では届かない姿勢を含むものがある。
  // 公式の daemon も、そのフレームでは「head pose not achievable」を記録して前の目標のままにする（abstract.py の
  // update_target_head_joints_from_ik）。main.js も同じにするので、届かないフレームの数が Python と一致すればよい
  const kin = new Kinematics(load("kinematics_data.json"));
  const index = load("moves.json");
  const report = [];
  for (const [library, { moves }] of Object.entries(index)) {
    for (const { name } of moves) {
      const move = new RecordedMove(load(`moves/${library}/${name}.json`));
      let frames = 0, unreachable = 0;
      // Python の evaluate は最後の記録の時刻で例外を投げるので、その手前まで
      for (let i = 0; i * 0.02 < move.timestamps.at(-1); i++) {
        const { head, bodyYaw } = move.evaluate(i * 0.02);
        frames++;
        if (kin.ik(head, bodyYaw).some(Number.isNaN)) unreachable++;
      }
      assert.deepEqual([unreachable, frames], fixture._unreachable[`${library}/${name}`], `${library}/${name}`);
      if (unreachable) report.push(`${library}/${name}: ${unreachable}/${frames}`);
    }
  }
  console.log(`届かないフレームがある動き（${report.length} / ${Object.keys(fixture._unreachable).length}）:\n${report.join("\n")}`);
});

// goto_target（起動と停止の動きもこれ）の補間を、GotoMove.evaluate の値と照らし合わせる
for (const [name, { start, target, distance, samples }] of Object.entries(fixture._goto)) {
  test(`GotoMove ${name}`, () => {
    assert.ok(Math.abs(distanceBetweenPoses(start.head, target.head) - distance) < 1e-6, `distance`);
    for (const s of samples) {
      const move = new GotoMove({
        startHead: start.head, targetHead: target.head, startAntennas: start.antennas, targetAntennas: target.antennas,
        startBodyYaw: start.bodyYaw, targetBodyYaw: target.bodyYaw, duration: s.duration, method: s.method,
      });
      const got = move.evaluate(s.t);
      const where = `${s.method} t=${s.t}`;
      s.head.flat().forEach((v, i) => assert.ok(Math.abs(got.head.flat()[i] - v) < 1e-6, `${where} head[${i}] ${got.head.flat()[i]} vs ${v}`));
      s.antennas.forEach((v, i) => assert.ok(Math.abs(got.antennas[i] - v) < 1e-6, `${where} antennas`));
      assert.ok(Math.abs(got.bodyYaw - s.bodyYaw) < 1e-6, `${where} bodyYaw`);
    }
  });
}
