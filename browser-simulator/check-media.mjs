// 場面（机と物体）、カメラ、マイクを、ヘッドレスの Chromium で確かめる。結果は result/ の PNG・JPEG と media-check.json。
// Web カメラとマイクは、Chromium の偽の装置（--use-fake-device-for-media-stream。色の帯の映像と、周期的なビープ音）で代える。
// 実際のカメラ・マイクで映る・聞こえるかは、手元のブラウザーで確かめる。
//
// 使い方（browser-simulator/ で、サーバーを立てたまま。screenshot.mjs と同じ）: node check-media.mjs
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8090"; // サーバーを別のポートで立てたときは BASE_URL で渡す
const out = new URL("result/", import.meta.url);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  args: [
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", // 偽の装置と、許可のダイアログを出さない
    "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
  ],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ["camera", "microphone"] });
const page = await context.newPage();
const logs = [];
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") logs.push(`${m.type()}: ${m.text()}`); });
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));

await page.goto(`${base}/?scene=minimal`, { waitUntil: "load" });
await page.waitForFunction(() => document.getElementById("status").textContent.startsWith("動作中"), null, { timeout: 120000 });
await page.waitForTimeout(2500);
const result = { status: await page.textContent("#status") };

// data URL の画像の、明るさの平均と、色のばらつき（真っ黒や単色でないか）
const imageStats = (dataUrl) => page.evaluate(async (url) => {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let sum = 0, sum2 = 0;
  for (let i = 0; i < d.length; i += 4) { const y = (d[i] + d[i + 1] + d[i + 2]) / 3; sum += y; sum2 += y * y; }
  const n = d.length / 4, mean = sum / n;
  return { width: img.width, height: img.height, mean, std: Math.sqrt(sum2 / n - mean * mean) };
}, dataUrl);
const save = (dataUrl, name) => writeFileSync(new URL(name, out), Buffer.from(dataUrl.split(",")[1], "base64"));

// 1. Reachy Mini のカメラ: 頭を下げて机の物体を見る（pitch は正で下を向く）
await page.evaluate(() => reachy.camera.setSource("robot"));
await page.evaluate(() => reachy.setHeadPose({ pitch: 25 }));
await page.waitForTimeout(2500);
await page.screenshot({ path: fileURLToPath(new URL("scene-minimal.png", out)) });
const robotFrame = await page.evaluate(() => reachy.camera.captureFrame());
save(robotFrame, "robot-camera.jpg");
result.robotCamera = { ...(await imageStats(robotFrame)), tracks: await page.evaluate(() => reachy.camera.getStream().getVideoTracks().length) };

// 2. Web カメラ（偽の装置）
await page.evaluate(() => reachy.camera.setSource("webcam"));
await page.waitForTimeout(1500);
const webcamFrame = await page.evaluate(() => reachy.camera.captureFrame());
save(webcamFrame, "webcam.jpg");
result.webcam = { ...(await imageStats(webcamFrame)), tracks: await page.evaluate(() => reachy.camera.getStream().getVideoTracks().length) };

// 3. マイク（偽の装置のビープ音）: 2 秒のあいだの音量の最大
await page.evaluate(() => reachy.microphone.toggle());
result.microphone = await page.evaluate(async () => {
  let max = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < 2000) {
    max = Math.max(max, reachy.microphone.level);
    await new Promise((r) => setTimeout(r, 50));
  }
  const track = reachy.microphone.getStream().getAudioTracks()[0];
  return { maxRms: max, label: track.label, settings: track.getSettings() };
});
result.logs = logs;

console.log(JSON.stringify(result, null, 2));
writeFileSync(new URL("media-check.json", out), JSON.stringify(result, null, 2));
await browser.close();
