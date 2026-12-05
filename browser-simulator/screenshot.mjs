// ブラウザー版のページをヘッドレスの Chromium で開き、読み込み後と、コンソールの reachy から動かした後の画面を
// result/ に撮る。GPU のないコンテナでも撮れるよう、WebGL は SwiftShader（ソフトウェア）で描く。
//
// 使い方（browser-simulator/ で）:
//   npm ci && npx playwright install --with-deps chromium   # Chromium は playwright の版に合ったものが入る
//   uv run serve_web.py &   # 別の端末でもよい
//   node screenshot.mjs   # 8090 以外のポートなら BASE_URL=http://127.0.0.1:8091 node screenshot.mjs
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8090"; // サーバーを別のポートで立てたときは BASE_URL で渡す
const out = new URL("result/", import.meta.url);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const logs = [];
page.on("console", (m) => logs.push(`${m.type()}: ${m.text()}`));
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));

await page.goto(`${base}/`, { waitUntil: "load" });
await page.waitForFunction(() => {
  const s = document.getElementById("status");
  return s.textContent.startsWith("動作中") || s.classList.contains("warn");
}, null, { timeout: 90000 });
await page.waitForTimeout(2500); // 物理が落ち着くのを待つ
console.log("status:", await page.textContent("#status"));
await page.screenshot({ path: fileURLToPath(new URL("init.png", out)) });

// 最後の 1 つは届かない姿勢（kinematics.test.mjs の 2 つ目）。false が返り、警告が出るはず
const results = await page.evaluate(() => [
  reachy.setHeadPose({ z: 10, roll: 15, yaw: 30 }),
  reachy.setAntennas(60, -60),
  reachy.setHeadPose({ z: 20, roll: 10 }),
]);
console.log("calls:", results, "status:", await page.textContent("#status"));
await page.waitForTimeout(2500);
await page.screenshot({ path: fileURLToPath(new URL("moved.png", out)) });

if (logs.length) console.log(logs.join("\n"));
await browser.close();
