// wobbler.js の SwayRollRT を、公式の speech_tapper.py の値（wobbler.fixture.json）と照らし合わせる。
// wobbler.fixture.json は src/exp/wobble_fixture.py で作った（2026-12-02）
// 使い方（browser-simulator/ で）: node --test wobbler.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SwayRollRT } from "./wobbler.js";

const fixture = JSON.parse(readFileSync(new URL("./wobbler.fixture.json", import.meta.url)));

/** wobble_fixture.py の signal() と同じ合成の信号 */
function signal({ rate, segments }) {
  const pcm = new Float32Array(4 * rate);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate;
    const seg = segments.find(([s, e]) => t >= s && t < e);
    pcm[i] = seg ? seg[2] * Math.sin(2 * Math.PI * 200 * t) : 0;
  }
  return pcm;
}

test("SwayRollRT の揺れが Python と同じ", () => {
  const rt = new SwayRollRT(fixture.rate, fixture.phases);
  const pcm = signal(fixture);
  const out = [];
  for (let i = 0; i < pcm.length; i += 1234) out.push(...rt.feed(pcm.subarray(i, i + 1234)));
  assert.equal(out.length, fixture.hops.length);
  const keys = { pitchRad: "pitch_rad", yawRad: "yaw_rad", rollRad: "roll_rad", xMm: "x_mm", yMm: "y_mm", zMm: "z_mm" };
  out.forEach((h, i) => {
    for (const [js, py] of Object.entries(keys)) {
      assert.ok(Math.abs(h[js] - fixture.hops[i][py]) < 1e-5, `hop ${i} ${js}: ${h[js]} vs ${fixture.hops[i][py]}`);
    }
  });
  // 黙っている区間（1.4〜1.9 秒の終わりごろ、3.6 秒以降の終わりごろ）では、揺れが 0 に戻っている
  assert.ok(Math.abs(out.at(-1).pitchRad) < 1e-12); // -0 のこともある
});
