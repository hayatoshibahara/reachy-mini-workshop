// ロボット対ロボット（duel.html）をヘッドレスの Chromium で開き、対局が進むかを確かめて、画面を result/ に撮る。
// 実際に OpenAI（手と台詞と声）を呼ぶ。呼ぶのは、あいさつと最初の MOVES 手ぶんだけ（そこで閉じる）。
// 記録（手、台詞、0.5 秒ごとの 2 台の動きと胴の yaw）は result/duel-check.json。
//
// 使い方（browser-simulator/ で。screenshot.mjs と同じく、先に npm ci と npx playwright install chromium）:
//   uv run serve_web.py を起動しておく（.env の OPENAI_API_KEY を使う）
//   node duel-check.mjs
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";

const MOVES = 2;
const base = process.env.BASE_URL ?? "http://127.0.0.1:8090"; // サーバーを別のポートで立てたときは BASE_URL で渡す
const out = new URL("result/", import.meta.url);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  // 音の自動再生の制限を外す（ボタンはクリックで押すが、念のため）。WebGL は SwiftShader（screenshot.mjs と同じ）
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const logs = [];
page.on("console", (m) => { if (m.type() !== "log") logs.push(`${m.type()}: ${m.text()}`); });
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));

await page.goto(`${base}/duel.html`, { waitUntil: "load" });
await page.waitForFunction(() => window.duel, null, { timeout: 90000 });
await page.waitForTimeout(2000);
await page.screenshot({ path: fileURLToPath(new URL("duel-init.png", out)) });

// 0.5 秒ごとに、字幕と、2 台の再生中の動きと胴の yaw（rad）を記録する（聞く側が話す側を向いているかを見る）
await page.evaluate(() => {
  const { robots } = duel;
  window.trace = [];
  const t0 = performance.now();
  setInterval(() => {
    const sub = document.getElementById("subtitle");
    trace.push([((performance.now() - t0) / 1000).toFixed(1), sub.hidden ? "-" : sub.textContent.slice(0, 8),
      ...["red", "yellow"].map((k) => `${k}:${robots[k].player.current?.name ?? "-"}:${robots[k].sim.presentBodyYaw().toFixed(2)}`)].join(" "));
  }, 500);
});
const t0 = Date.now();
await page.click("#duel-toggle");
// 最初の MOVES 手と、その掛け合いが終わるまで待つ（1 手 30 秒ほどの見込み）
await page.waitForFunction((n) => duel.game.moves.length >= n && !duel.match.thinking && document.getElementById("subtitle").hidden === false,
  MOVES, { timeout: 240000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: fileURLToPath(new URL("duel-talking.png", out)) });
await page.waitForFunction((n) => duel.match.history.length >= 2 * n + 2 && document.getElementById("subtitle").hidden, MOVES, { timeout: 120000 })
  .catch(() => {});

const summary = await page.evaluate(() => ({
  moves: duel.game.moves,
  board: duel.game.toText(),
  lines: duel.match.history,
  notes: [...document.querySelectorAll("#duel-log .note")].map((p) => p.textContent),
  state: duel.match.state,
}));
summary.seconds = Math.round((Date.now() - t0) / 1000);
summary.trace = await page.evaluate(() => trace);
summary.recordedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
writeFileSync(new URL("duel-check.json", out), JSON.stringify(summary, null, 1) + "\n");
console.log(JSON.stringify({ ...summary, trace: `${summary.trace.length} 行` }, null, 1));
await page.click("#c4-reset"); // 進行を止める（これ以上 API を呼ばない）
if (logs.length) console.log(logs.join("\n"));
await browser.close();
