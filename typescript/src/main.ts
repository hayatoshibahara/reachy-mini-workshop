// ページの骨組み: ロボットにつなぎ、src/demos/ のデモをボタンにして並べる。
import { type AutoConnectRobotChoice, ReachyMini } from '@pollen-robotics/reachy-mini-sdk';
import { type Demo, type DemoContext, sleep } from './common';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $<HTMLDivElement>('status');
const logEl = $<HTMLPreElement>('log');
const video = $<HTMLVideoElement>('video');
const image = $<HTMLImageElement>('image');
const input = $<HTMLInputElement>('input');
const downloads = $<HTMLDivElement>('downloads');
const connectButton = $<HTMLButtonElement>('connect');
const robotsEl = $<HTMLDivElement>('robots');
const stopButton = $<HTMLButtonElement>('stop');
const demosEl = $<HTMLDivElement>('demos');

function log(...args: unknown[]) {
    const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    logEl.textContent += line + '\n';
    logEl.scrollTop = logEl.scrollHeight;
    console.log(...args);
}

// src/demos/*.ts を番号順に読み込む。ファイルを足すとボタンが増える
const modules = import.meta.glob<{ demo: Demo }>('./demos/*.ts', { eager: true });
const demos = Object.keys(modules).sort().map((path) => modules[path].demo);

const robot = new ReachyMini({ appName: 'reachy-mini-workshop' });
robot.attachVideo(video);
robot.addEventListener('sessionStopped', () => (statusEl.textContent = '切断されました'));
robot.addEventListener('error', (e) => log('⚠️', String((e as CustomEvent).detail?.error ?? e)));

let controller: AbortController | null = null;

const ctx: DemoContext = {
    robot,
    log,
    video,
    get signal() {
        return controller?.signal ?? new AbortController().signal;
    },
    input: (fallback) => input.value.trim() || fallback,
    showImage: (url) => (image.src = url),
    offerDownload: (blob, filename) => {
        downloads.querySelector(`[download="${filename}"]`)?.remove();
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        link.textContent = `⬇ ${filename}`;
        downloads.append(link);
    },
};

/** デモを1つ実行する。終わるか、停止ボタンが押されるまで待つ */
async function runDemo(demo: Demo) {
    controller = new AbortController();
    buttons.forEach((b) => (b.disabled = true));
    stopButton.disabled = false;
    log(`\n=== ${demo.title}`);
    try {
        await demo.run(ctx);
        log(controller.signal.aborted ? '■ 停止しました' : '✅ 終了');
    } catch (e) {
        if (controller.signal.aborted) log('■ 停止しました');
        else log('❌', e instanceof Error ? e.message : String(e));
    } finally {
        controller = null;
        stopButton.disabled = true;
        buttons.forEach((b) => (b.disabled = false));
    }
}

const buttons = demos.map((demo) => {
    const button = document.createElement('button');
    button.textContent = demo.title;
    button.disabled = true;
    button.onclick = () => runDemo(demo);
    demosEl.append(button);
    return button;
});
stopButton.onclick = () => controller?.abort();

/**
 * ロボットを起こす。前のセッションが終わると、デーモンはロボットを寝かせる（goto_sleep）。
 * シミュレータではモーターが有効のままなので、SDK の ensureAwake() は「起きている」と判断して何もしない。
 * そこで毎回 wakeUp() で起こす。寝かせる動きの途中だと失敗するので、その動きを止めてからやり直す
 */
async function wakeUpRobot() {
    for (let attempt = 1; ; attempt++) {
        try {
            await robot.wakeUp();
            return;
        } catch (e) {
            const running = e instanceof Error && e.message.includes('already running');
            if (!running || attempt >= 5) throw e;
            robot.stopMove();
            await sleep(500);
        }
    }
}

/**
 * 同じ Hugging Face アカウントのロボットが複数あるとき（シミュレータと実機など）、つなぐ先をボタンで選ぶ。
 * 1台だけなら SDK が自動で選ぶので、これは呼ばれない
 */
function pickRobot(robots: AutoConnectRobotChoice[]): Promise<string | null> {
    statusEl.textContent = 'つなぐロボットを選んでください';
    return new Promise((resolve) => {
        const choose = (id: string | null) => {
            robotsEl.replaceChildren();
            resolve(id);
        };
        const choices = robots.map((r) => {
            const button = document.createElement('button');
            const seen = r.lastSeenAgeSeconds == null ? '' : `、${Math.round(r.lastSeenAgeSeconds)} 秒前に確認`;
            button.textContent = `→ ${r.name ?? '(名前なし)'}（${r.id.slice(0, 8)}${seen}）`;
            button.onclick = () => choose(r.id);
            return button;
        });
        const cancel = document.createElement('button');
        cancel.textContent = 'やめる';
        cancel.onclick = () => choose(null);
        robotsEl.replaceChildren(...choices, cancel);
    });
}

async function connect() {
    const token = import.meta.env.HF_TOKEN as string | undefined;
    if (!token) {
        log('❌ リポジトリ直下の .env に HF_TOKEN を書いてください（Hugging Face のアクセストークン）');
        return;
    }
    connectButton.disabled = true;
    statusEl.textContent = '接続しています...';
    try {
        // Hugging Face の中継サーバーにつなぎ、ロボット（シミュレータ）が1台だけなら自動で、複数なら pickRobot で選んで WebRTC のセッションを始める。
        // 前のセッションが終わった直後は、数秒ほどロボットが「使用中」で見つからないので、少し待ってやり直す
        let robotName: string | null = null;
        for (let attempt = 1; ; attempt++) {
            try {
                ({ robotName } = await robot.autoConnect({ token, wakeOnConnect: false, pickRobot }));
                break;
            } catch (e) {
                const busy = e instanceof Error && e.message.includes('No reachable robots');
                if (!busy || attempt >= 10) throw e;
                statusEl.textContent = `ロボットが使用中です。待っています（${attempt}/10）...`;
                await sleep(3000);
            }
        }
        await wakeUpRobot();
        statusEl.textContent = `接続中: ${robotName ?? 'robot'}`;
        log(`ロボット「${robotName}」に接続しました！`);
        buttons.forEach((b) => (b.disabled = false));
    } catch (e) {
        statusEl.textContent = '接続できませんでした';
        log('❌', e instanceof Error ? e.message : String(e));
        connectButton.disabled = false;
    }
}

connectButton.onclick = connect;
// ページを閉じたらセッションを終える（終えないと、しばらくロボットが「使用中」のまま残り、次につなげない）
window.addEventListener('pagehide', () => void robot.stopSession());

// 自動テスト用: ?autoconnect で読み込み時につなぐ。コンソールから robot とデモを触れるようにする
if (new URLSearchParams(location.search).has('autoconnect')) connect();
Object.assign(window, {
    robot,
    /** デモを番号（"01" など）で実行する。text を渡すと入力欄に入れてから実行する */
    runDemo: async (prefix: string, text = '') => {
        const demo = demos.find((d) => d.title.startsWith(prefix));
        if (!demo) throw new Error(`デモがありません: ${prefix}`);
        input.value = text;
        await runDemo(demo);
    },
    stopDemo: () => controller?.abort(),
});
