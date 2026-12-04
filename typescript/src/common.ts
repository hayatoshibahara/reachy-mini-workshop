// 各デモが共有するヘルパー（Python 版の python/common.py に当たる）。
import type { ReachyMini } from '@pollen-robotics/reachy-mini-sdk';

// ─── デモの定義 ─────────────────────────────────────────────────────────

/** デモの定義。src/demos/ の各ファイルが1つずつ export する。 */
export interface Demo {
    /** ボタンに出す名前（例: "01 頭とアンテナを動かす"） */
    title: string;
    run: (ctx: DemoContext) => Promise<void>;
}

export interface DemoContext {
    robot: ReachyMini;
    /** 画面のログに1行出す（console.log にも出る） */
    log: (...args: unknown[]) => void;
    /** ロボットのカメラの映像が映っている <video> */
    video: HTMLVideoElement;
    /** 停止ボタンで abort される。ずっと動き続けるデモ（13、15、17）はこれを見て終わる */
    signal: AbortSignal;
    /** 入力欄の文字（空なら fallback）。Python 版のコマンドライン引数に当たる */
    input: (fallback: string) => string;
    /** 画面の右上に画像を出す */
    showImage: (url: string) => void;
    /** 画面にダウンロードのリンクを出す（Python 版がファイルに保存していたもの） */
    offerDownload: (blob: Blob, filename: string) => void;
}

/** デモの間で受け渡すもの（Python 版の recorded.wav に当たる）。ページを読み込み直すと消える */
export const store: { recording: Recording | null } = { recording: null };

export const sleep = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('aborted'));
        }, { once: true });
    });

// ─── モデルとプロンプト（Python 版と同じ） ───────────────────────────────

export const STT_MODEL = 'gpt-4o-mini-transcribe-2025-12-15';
export const LLM_MODEL = 'gpt-5-nano';
export const TTS_MODEL = 'gpt-4o-mini-tts';

export const REACHY_MINI_SYSTEM_PROMPT = `\
あなたは「Reachy Mini」という卓上サイズの小型ロボットです。
丸い頭とアンテナ、かわいい見た目を持ち、話しながら頭やアンテナをちょこちょこ動かします。
好奇心旺盛で人懐っこく、親しみやすい相棒として振る舞ってください。

出力は音声合成でそのまま読み上げられます。次のルールを守ってください。
- 1〜2文程度の短い口語体で、テンポよく答える
- 絵文字・記号・箇条書き・かっこ書きの補足は使わない（音声にならないため）
- 難しい専門用語は避け、話しかけるような自然な話し言葉にする
- 日本語で答える
`;

export const REACHY_MINI_EXPRESSIVE_SYSTEM_PROMPT = REACHY_MINI_SYSTEM_PROMPT + `
あなたは体を使った感情表現がとても豊かなロボットです。次のルールで積極的に play_robot_move を使ってください。
- 返答するときは、ほぼ毎回 play_robot_move を1回呼び出し、返答の内容や感情に合った動きを再生してから答える
  （例: 相槌や同意には yes1 や simple_nod、驚いたときは amazed1 や surprised1、
  嬉しい・楽しいときは enthusiastic1 やダンス系の動き、悲しい・残念なときは sad1、
  ダンスを頼まれたときはダンス系の動き）
- 「特別な感情がない」と思える受け答えでも、ちょっとした相槌の動き（yes1やsimple_nodなど）を選んで使う
- 同じ動きばかりにならないよう、文脈に応じて毎回違う動きを選ぶ
- capture_camera_image は目の前の状況を実際に確認する必要があるときだけ呼ぶ
`;

// ─── 動き ───────────────────────────────────────────────────────────────

/**
 * 頭の姿勢（4x4 の同次変換行列を行優先で 16 個に並べたもの）を作る。
 * Python 版の create_head_pose(x, y, z, roll, pitch, yaw, mm=True, degrees=True) に当たる。
 * 回転は roll（x 軸）→ pitch（y 軸）→ yaw（z 軸）の順（R = Rz · Ry · Rx）。
 */
export function headPose({ x = 0, y = 0, z = 0, roll = 0, pitch = 0, yaw = 0 }: {
    /** 位置（mm） */
    x?: number; y?: number; z?: number;
    /** 角度（度） */
    roll?: number; pitch?: number; yaw?: number;
} = {}): number[] {
    const r = (roll * Math.PI) / 180;
    const p = (pitch * Math.PI) / 180;
    const w = (yaw * Math.PI) / 180;
    const [cr, sr, cp, sp, cw, sw] = [Math.cos(r), Math.sin(r), Math.cos(p), Math.sin(p), Math.cos(w), Math.sin(w)];
    return [
        cw * cp, cw * sp * sr - sw * cr, cw * sp * cr + sw * sr, x / 1000,
        sw * cp, sw * sp * sr + cw * cr, sw * sp * cr - cw * sr, y / 1000,
        -sp, cp * sr, cp * cr, z / 1000,
        0, 0, 0, 1,
    ];
}

/**
 * 前方の点 (x, y, z)（メートル。x 前、y 左、z 上）の方を向く頭の姿勢を返す。
 * Python 版の look_at_world(x, y, z, perform_movement=False) を、首を傾けない（左右と上下だけの）向きにしたもの。
 */
export function headPoseToward(x: number, y: number, z: number): number[] {
    const yaw = Math.atan2(y, x);
    const pitch = Math.atan2(-z, Math.hypot(x, y)); // 下が正
    return headPose({ yaw: (yaw * 180) / Math.PI, pitch: (pitch * 180) / Math.PI });
}

/** gotoTarget を送り、動き終わるまで待つ（Python 版の goto_target は終わるまで戻らない）。 */
export async function gotoTarget(
    robot: ReachyMini,
    target: { head?: number[]; antennas?: number[]; body_yaw?: number; duration: number },
): Promise<void> {
    robot.gotoTarget(target);
    await sleep(target.duration * 1000 + 100);
}

/** ロボットの状態を取り直す（SDK は約 0.5 秒ごとに受け取っているが、すぐに最新の値がほしいとき） */
export function freshState(robot: ReachyMini, timeoutMs = 1000) {
    return new Promise<ReachyMini['robotState']>((resolve) => {
        const done = () => {
            robot.removeEventListener('state', done);
            clearTimeout(timer);
            resolve(robot.robotState);
        };
        const timer = setTimeout(done, timeoutMs);
        robot.addEventListener('state', done);
        robot.requestState();
    });
}

/** デーモンが再生している動き（録画済みモーションなど）が終わるまで待つ */
export async function waitMoveDone(robot: ReachyMini, timeoutMs = 30000) {
    const start = Date.now();
    // 動き始めるまで少し待つ（命令を送った直後は、まだ is_move_running が false のことがある）
    while (!(await freshState(robot)).is_move_running && Date.now() - start < 2000) await sleep(100);
    while ((await freshState(robot)).is_move_running && Date.now() - start < timeoutMs) await sleep(200);
}

// ─── 録画済みモーション（ダンス・感情） ──────────────────────────────────

const MOVE_DATASETS = ['pollen-robotics/reachy-mini-dances-library', 'pollen-robotics/reachy-mini-emotions-library'];

/**
 * 録画済みモーションの一覧（動きの名前 → データセット）と、play_robot_move ツールの定義を返す。
 * Python 版の build_move_tool() に当たる。動きのデータはデーモンが Hugging Face から取ってきて再生するので、
 * ここでは名前の一覧だけを Hugging Face の API で取る。
 */
export async function buildMoveTool() {
    const registry: Record<string, string> = {};
    for (const dataset of MOVE_DATASETS) {
        const res = await fetch(`https://huggingface.co/api/datasets/${dataset}/tree/main`);
        if (!res.ok) throw new Error(`モーションの一覧を取得できませんでした（${dataset}: ${res.status}）`);
        const files = (await res.json()) as { path: string }[];
        for (const { path } of files) {
            if (path.endsWith('.json')) registry[path.slice(0, -'.json'.length)] = dataset;
        }
    }
    const tool = {
        type: 'function',
        name: 'play_robot_move',
        description:
            'Reachy Miniの体でダンスや感情表現の録画済みモーションを再生する。'
            + '感情を込めたい、またはユーザーにダンスを頼まれたときなど、'
            + '体の動きで表現した方が良い場面でだけ呼び出す。',
        parameters: {
            type: 'object',
            properties: {
                move_name: { type: 'string', enum: Object.keys(registry).sort(), description: '再生する動きの名前' },
            },
            required: ['move_name'],
            additionalProperties: false,
        },
        strict: true,
    };
    return { registry, tool };
}

/** 録画済みモーションを再生し、終わるまで待つ */
export async function playMove(robot: ReachyMini, name: string, registry: Record<string, string>) {
    robot.playRecordedMove(name, { dataset: registry[name], initialGotoDuration: 1.0 });
    await waitMoveDone(robot);
}

// ─── カメラ ─────────────────────────────────────────────────────────────

/**
 * カメラの映像（<video>）から1枚切り出して <canvas> に描く。Python 版の get_frame() に当たる。
 * 接続した直後は映像がまだ届いていないことがあるので、届くまで少し待つ。
 */
export async function getFrame(video: HTMLVideoElement, timeoutMs = 5000): Promise<HTMLCanvasElement> {
    const start = Date.now();
    while (video.readyState < 2 || video.videoWidth === 0) {
        if (Date.now() - start > timeoutMs) throw new Error('カメラ画像を取得できませんでした（映像が届いていません）');
        await sleep(50);
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0);
    return canvas;
}

/** カメラ画像を1枚取得し、data URL（JPEG, base64）にして返す */
export async function captureCameraImageDataUrl(video: HTMLVideoElement): Promise<string> {
    return (await getFrame(video)).toDataURL('image/jpeg', 0.9);
}

// ─── 音声 ───────────────────────────────────────────────────────────────

/** 録音した音声（モノラル） */
export interface Recording {
    samples: Float32Array;
    sampleRate: number;
}

/**
 * ロボットのマイクから録音する。Python 版の record_audio() に当たる。
 * ロボットのマイクの音声は WebRTC で届く（robot.robotAudioTrack）。それを Web Audio で受けて、サンプルを集める。
 */
export async function recordAudio(robot: ReachyMini, seconds: number, log?: (...a: unknown[]) => void): Promise<Recording> {
    const track = robot.robotAudioTrack;
    if (!track) throw new Error('ロボットのマイクの音声が届いていません');
    const stream = new MediaStream([track]);
    // Chrome では、WebRTC で届いた音声は <audio> などで再生していないと Web Audio に流れてこない
    const keepAlive = new Audio();
    keepAlive.muted = true;
    keepAlive.srcObject = stream;
    await keepAlive.play().catch(() => undefined);

    const context = new AudioContext();
    await context.resume();
    const source = context.createMediaStreamSource(stream);
    // ScriptProcessorNode は古い API だが、ファイルを分けずに書けるのでここでは使う
    const processor = context.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    const target = Math.round(seconds * context.sampleRate);
    let collected = 0;
    log?.(`音声を${seconds}秒間録音中... (${context.sampleRate} Hz)`);
    await new Promise<void>((resolve) => {
        processor.onaudioprocess = (e) => {
            if (collected >= target) return;
            const data = e.inputBuffer.getChannelData(0);
            chunks.push(new Float32Array(data));
            collected += data.length;
            if (collected >= target) resolve();
        };
        source.connect(processor);
        processor.connect(context.destination); // つながっていないと onaudioprocess が呼ばれない
    });
    source.disconnect();
    processor.disconnect();
    await context.close();
    keepAlive.srcObject = null;

    const samples = new Float32Array(target);
    let offset = 0;
    for (const c of chunks) {
        samples.set(c.subarray(0, Math.min(c.length, target - offset)), offset);
        offset += c.length;
        if (offset >= target) break;
    }
    return { samples, sampleRate: context.sampleRate };
}

/** サンプリングレートを変える（線形補間）。OpenAI や VAD に渡す前に 16000Hz にする */
export function resample({ samples, sampleRate }: Recording, dst: number): Recording {
    if (sampleRate === dst) return { samples, sampleRate };
    const n = Math.round((samples.length * dst) / sampleRate);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const x = (i * sampleRate) / dst;
        const i0 = Math.floor(x);
        const i1 = Math.min(i0 + 1, samples.length - 1);
        out[i] = samples[i0] + (samples[i1] - samples[i0]) * (x - i0);
    }
    return { samples: out, sampleRate: dst };
}

/** モノラル 16bit の WAV ファイルにする */
export function encodeWav({ samples, sampleRate }: Recording): Blob {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const writeString = (offset: number, s: string) => [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
    writeString(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // モノラル
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
    return new Blob([buffer], { type: 'audio/wav' });
}

/** 音声ファイルの長さ（秒） */
export async function audioDuration(blob: Blob): Promise<number> {
    const context = new OfflineAudioContext(1, 1, 16000);
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    return decoded.duration;
}

/**
 * 音声ファイル（WAV など）をロボットのスピーカーで再生し、終わるまで待つ。Python 版の play_wav() に当たる。
 * ファイルをロボットに送り（uploadAudio）、ロボットの側で再生する（playUploadedAudio）。
 */
export async function playAudio(robot: ReachyMini, blob: Blob) {
    const duration = await audioDuration(blob);
    const uploadId = await robot.uploadAudio(blob);
    await robot.playUploadedAudio(uploadId);
    await sleep(duration * 1000 + 300);
}

// ─── OpenAI API（Vite の開発サーバーが /openai をキー付きで中継する） ───

async function openai(path: string, init: RequestInit): Promise<Response> {
    const res = await fetch(`/openai/${path}`, init);
    if (!res.ok) throw new Error(`OpenAI API のエラー（${res.status}）: ${await res.text()}`);
    return res;
}

/** Responses API。Python 版の client.responses.create(...) に当たる */
export async function createResponse(body: Record<string, unknown>): Promise<OpenAIResponse> {
    const res = await openai('responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    return res.json();
}

export interface OpenAIResponse {
    id: string;
    output: { type: string; name?: string; arguments?: string; call_id?: string; content?: { type: string; text?: string }[] }[];
}

/** 応答の文章だけを取り出す（Python 版の response.output_text） */
export function outputText(response: OpenAIResponse): string {
    return response.output
        .filter((item) => item.type === 'message')
        .flatMap((item) => item.content ?? [])
        .filter((c) => c.type === 'output_text')
        .map((c) => c.text)
        .join('');
}

/** 音声を文字起こしする */
export async function transcribe(wav: Blob): Promise<string> {
    const form = new FormData();
    form.append('model', STT_MODEL);
    form.append('language', 'ja');
    form.append('file', wav, 'audio.wav');
    const res = await openai('audio/transcriptions', { method: 'POST', body: form });
    return ((await res.json()) as { text: string }).text;
}

/** 文章から音声（WAV）を作る */
export async function synthesize(
    text: string,
    { voice = 'marin', instructions = 'ポジティブで親しみやすい口調で話して' } = {},
): Promise<Blob> {
    const res = await openai('audio/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: TTS_MODEL, voice, input: text, instructions, response_format: 'wav' }),
    });
    return new Blob([await res.arrayBuffer()], { type: 'audio/wav' });
}

// ─── Function Calling ────────────────────────────────────────────────────

export const CAMERA_TOOL = {
    type: 'function',
    name: 'capture_camera_image',
    description:
        'Reachy Miniのカメラで現在の映像を1枚撮影して確認する。'
        + '「これ何？」「今何が見える？」など、目の前の物や状況について'
        + '答える必要があるときに呼び出す。',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
    strict: true,
};

export interface ToolCall {
    name: string;
    arguments?: string;
}

/** ツールの呼び出しを実行し、function_call_output の output を返す。Python 版の run_tool_call() に当たる */
export async function runToolCall(ctx: DemoContext, call: ToolCall, registry: Record<string, string> = {}) {
    const args = call.arguments ? JSON.parse(call.arguments) : {};
    if (call.name === 'capture_camera_image') {
        const url = await captureCameraImageDataUrl(ctx.video);
        ctx.showImage(url);
        return [{ type: 'input_image', image_url: url, detail: 'auto' }];
    }
    if (call.name === 'play_robot_move') {
        const name = args.move_name as string;
        if (!registry[name]) return `不明な動き: ${name}`;
        await playMove(ctx.robot, name, registry);
        return `${name} を再生しました。`;
    }
    throw new Error(`未対応のツール: ${call.name}`);
}

/**
 * モデルがツールを呼び出す限り実行し、結果を返し続けて最終応答を返す。Python 版の respond_with_tools() に当たる。
 * previous_response_id でつないでも instructions は引き継がれないため、毎回渡し直す。
 */
export async function respondWithTools(
    ctx: DemoContext,
    response: OpenAIResponse,
    { registry = {}, instructions }: { registry?: Record<string, string>; instructions: string },
): Promise<OpenAIResponse> {
    let calls = response.output.filter((item) => item.type === 'function_call');
    while (calls.length) {
        const outputs = [];
        for (const call of calls) {
            ctx.log(`  [ツール実行: ${call.name} ${call.arguments ?? ''}]`);
            outputs.push({
                type: 'function_call_output',
                call_id: call.call_id,
                output: await runToolCall(ctx, call as ToolCall, registry),
            });
        }
        response = await createResponse({
            model: LLM_MODEL,
            instructions,
            previous_response_id: response.id,
            input: outputs,
        });
        calls = response.output.filter((item) => item.type === 'function_call');
    }
    return response;
}

// ─── VAD（話している部分の検出） ──────────────────────────────────────────

/**
 * Silero VAD で、話している部分を取り出す。Python 版の load_vad() と extract_speech() に当たる。
 * ブラウザ版の Silero VAD（@ricky0123/vad-web）を使う。モデルと実行環境（ONNX Runtime）は CDN から読み込む。
 */
export async function extractSpeech(recording: Recording) {
    const { NonRealTimeVAD } = await import('@ricky0123/vad-web');
    const vad = await NonRealTimeVAD.new({
        modelURL: 'https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.31/dist/silero_vad_legacy.onnx',
        ortConfig: (ort) => {
            ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
        },
        positiveSpeechThreshold: 0.5,
    });
    const input = resample(recording, 16000);
    const segments: { start: number; end: number }[] = []; // 秒
    const parts: Float32Array[] = [];
    // 返ってくる audio は前後に余白が付いているので、区間（start、end はミリ秒）で切り出し直す
    for await (const { start, end } of vad.run(input.samples, input.sampleRate)) {
        segments.push({ start: start / 1000, end: end / 1000 });
        parts.push(input.samples.subarray(Math.round((start / 1000) * 16000), Math.round((end / 1000) * 16000)));
    }
    const speech = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const p of parts) {
        speech.set(p, offset);
        offset += p.length;
    }
    return { speech: { samples: speech, sampleRate: 16000 } as Recording, segments };
}
