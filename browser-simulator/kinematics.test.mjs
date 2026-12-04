// kinematics.js を、reachy-mini 1.15.1 の AnalyticalKinematics（Rust）の値と照らし合わせる。
// 期待値は次で出した（2026-12-02）:
//   uv run python -c "from reachy_mini.kinematics.analytical_kinematics import AnalyticalKinematics; ..."
// 使い方（実験のディレクトリで、先に uv run python -m exp.export_web_model）: node --test web/kinematics.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Kinematics, createHeadPose } from "./kinematics.js";

const data = JSON.parse(readFileSync(new URL("./model/kinematics_data.json", import.meta.url)));
const kin = new Kinematics(data);

const cases = [
  [{}, [0, 0.626547, -0.626543, 0.62654, -0.626536, 0.626537, -0.626539]],
  // 届かない姿勢。Rust も 3 本目が NaN になる
  [{ z: 20, roll: 10 }, [0, 1.467801, NaN, 1.272163, -1.159477, 1.025552, -1.062216]],
  [{ x: 5, y: -8, z: 10, roll: -15, pitch: 12, yaw: 30 }, [0, 0.73721, -0.657167, 1.330969, -1.105746, 1.233224, -0.790266]],
];

for (const [pose, expected] of cases) {
  test(`ik ${JSON.stringify(pose)}`, () => {
    const got = kin.ik(createHeadPose(pose));
    expected.forEach((e, i) => {
      if (Number.isNaN(e)) assert.ok(Number.isNaN(got[i]), `joint ${i}: ${got[i]}`);
      else assert.ok(Math.abs(got[i] - e) < 1e-5, `joint ${i}: ${got[i]} vs ${e}`);
    });
  });
}
