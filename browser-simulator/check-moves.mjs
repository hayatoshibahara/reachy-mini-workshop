// ダンス・エモーションの再生と音を、ヘッドレスの Chromium で確かめる。結果は result/moves-check.json と画面の PNG。
//   1. エモーションの音（85 個の Ogg/Opus）を、ブラウザーの Web Audio で全部デコードし、長さを動きの長さと比べる
//   2. ダンス 1 つとエモーション 1 つを、ページのボタンと同じ経路（reachy.playMove）で実時間で再生し、
//      フレーム数、頭が届かないフレーム数、音の出力の手前で測った音量（RMS の最大）を記録する
//   3. 起動（reachy.wakeUp）と停止（reachy.gotoSleep）を、ページのボタンと同じ経路で走らせ、鳴った音（wake_up.wav、
//      go_sleep.wav）と音量、かかった時間、終わったときの頭の姿勢を記録する。眠りの姿勢で起動の途中の画面も撮る
// ヘッドレスなのでスピーカーには出ない。確かめられるのは「デコードでき、再生の経路に音の信号が流れること」まで。
//
// 使い方（browser-simulator/ で、サーバーを立てたまま。screenshot.mjs と同じ）: node check-moves.mjs
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8090"; // サーバーを別のポートで立てたときは BASE_URL で渡す
const out = new URL("result/", import.meta.url);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  // 自動再生の制限を外す（人がボタンを押す代わり）。WebGL は SwiftShader で描く
  args: ["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const logs = [];
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") logs.push(`${m.type()}: ${m.text()}`); });
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));

await page.goto(`${base}/`, { waitUntil: "load" });
await page.waitForFunction(() => document.getElementById("status").textContent.startsWith("動作中"), null, { timeout: 120000 });

// 1. 全部の音をデコードして、長さを比べる
const decode = await page.evaluate(async () => {
  const index = await (await fetch("./model/moves.json")).json();
  const ctx = new OfflineAudioContext(1, 1, 48000); // デコードだけに使う
  const rows = [];
  for (const m of index.emotions.moves.filter((x) => x.sound)) {
    try {
      const bytes = await (await fetch(`./model/moves/emotions/${m.sound}`)).arrayBuffer();
      const buf = await ctx.decodeAudioData(bytes);
      rows.push({ name: m.name, move: m.duration, sound: buf.duration, channels: buf.numberOfChannels, rate: buf.sampleRate });
    } catch (e) {
      rows.push({ name: m.name, move: m.duration, error: String(e) });
    }
  }
  return rows;
});
const failed = decode.filter((r) => r.error);
const diffs = decode.filter((r) => !r.error).map((r) => r.sound - r.move);
console.log(`decode: ${decode.length - failed.length} / ${decode.length} ok`);
console.log(`音の長さ − 動きの長さ（秒）: 最小 ${Math.min(...diffs).toFixed(3)}、最大 ${Math.max(...diffs).toFixed(3)}`);

// 3. の前に、読み込んだ直後（眠りの姿勢）の頭の姿勢を取っておく
const headPose = () => page.evaluate(() => {
  const { pos } = window.__sim.headPose();
  return { pos_mm: pos.map((v) => +(v * 1000).toFixed(1)) };
});

// 2. 実時間で再生（エモーションは途中で画面を撮る）
const plays = [];
for (const [library, name] of [["dances", "chicken_peck"], ["emotions", "amazed1"]]) {
  const pending = page.evaluate(([l, n]) => reachy.playMove(l, n), [library, name]);
  if (library === "emotions") {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: fileURLToPath(new URL("move-emotion.png", out)) });
  }
  const stats = await pending;
  stats.status = await page.textContent("#status");
  plays.push(stats);
  console.log(JSON.stringify(stats));
}

// 3. 起動と停止。1 回目の起動は眠りの姿勢からではなく、2. の再生のあとの姿勢から。
// 停止 → 起動（眠りの姿勢から） → もう一度の起動（起きているので何もしない、音もない）の順に走らせる
const power = [];
for (const action of ["gotoSleep", "wakeUp", "wakeUp"]) {
  const before = await headPose();
  const t0 = Date.now();
  const pending = page.evaluate((a) => reachy[a](), action);
  if (action === "wakeUp" && power.length === 1) {
    await page.waitForTimeout(700);
    await page.screenshot({ path: fileURLToPath(new URL("wake-up.png", out)) });
  }
  const ok = await pending;
  await page.waitForTimeout(600); // 音量を測る間（50 ms ごと）を少し待つ
  const row = { action, ok, seconds: (Date.now() - t0) / 1000, before, after: await headPose(),
    sounds: await page.evaluate(() => reachy.soundsPlayed), status: await page.textContent("#status") };
  power.push(row);
  console.log(JSON.stringify(row));
}

writeFileSync(new URL("moves-check.json", out), JSON.stringify({ decode, plays, power, logs }, null, 2));
if (logs.length) console.log(logs.join("\n"));
await browser.close();
