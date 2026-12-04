// 「アヒルを見て」と言うと、カメラ画像の中からその物を探して、その方を向く（Python 版の 14_look_at_object.py に当たる）。
//
// 1. カメラで1枚撮影し、LLM に「指示された物は画像のどこにあるか」を JSON で答えさせる（Structured Outputs）
// 2. 答えた位置（画像の中の割合）の方向に、頭を向ける
// LLM が答える位置はずれることがあるので、向いたあとにもう一度撮影して確かめ、まだ中央になければ向き直す。
// 入力欄に指示を入れて実行する（空なら「アヒルを見て」）。
import { type Demo, createResponse, freshState, getFrame, gotoTarget, headPose, outputText } from '../common';

// 画像の中の位置を答える精度はモデルで大きく違う（Python 版のコメントを参照）。小さいモデルに変えて比べてみるのも面白い
const LOCATE_MODEL = 'gpt-5.6-luna';
const MAX_ROUNDS = 3;
const CENTER_TOLERANCE = 0.08; // 画像の中央から ±8% 以内なら「見ている」とみなす（LLM の位置の誤差もこのくらい）
// カメラの縦の画角（度）。シミュレータの eye_camera は 80 度（reachy_mini.xml の fovy="80"）。
// 実機（Wireless のカメラ）はおよそ 66 度。ずれていても、向いたあとに確かめて向き直すので、だいたい合えば動く
const CAMERA_VFOV_DEG = 80;

const LOCATE_INSTRUCTIONS = `\
あなたはロボットの目です。カメラ画像とユーザーの指示を受け取り、指示された物が画像のどこにあるかを答えます。
- target: 指示された物の名前（例: アヒル）
- found: 画像にその物が写っていれば true
- x, y: その物の中心の位置。画像の左上を (0, 0)、右下を (1, 1) とした割合で答える
- message: ユーザーへの短い一言（見つからないときは、代わりに何が見えるかを伝える）
`;

const LOCATE_SCHEMA = {
    type: 'object',
    properties: {
        target: { type: 'string' },
        found: { type: 'boolean' },
        x: { type: 'number' },
        y: { type: 'number' },
        message: { type: 'string' },
    },
    required: ['target', 'found', 'x', 'y', 'message'],
    additionalProperties: false,
};

interface Located { target: string; found: boolean; x: number; y: number; message: string }

/** カメラ画像の中から、指示された物の位置を LLM に答えさせる */
async function locate(imageUrl: string, instruction: string): Promise<Located> {
    const response = await createResponse({
        model: LOCATE_MODEL,
        instructions: LOCATE_INSTRUCTIONS,
        input: [{
            role: 'user',
            content: [
                { type: 'input_text', text: instruction },
                { type: 'input_image', image_url: imageUrl, detail: 'high' },
            ],
        }],
        // Structured Outputs: 決めた形の JSON で必ず答えさせる
        text: { format: { type: 'json_schema', name: 'located_object', schema: LOCATE_SCHEMA, strict: true } },
    });
    return JSON.parse(outputText(response));
}

/** LLM が答えた位置に印を付けた画像を返す（どれくらいずれているかを目で確かめる用） */
function markedImage(canvas: HTMLCanvasElement, result: Located): string {
    const g = canvas.getContext('2d')!;
    const { width: w, height: h } = canvas;
    g.lineWidth = 4;
    g.strokeStyle = 'red';
    g.beginPath();
    g.arc(result.x * w, result.y * h, 20, 0, 2 * Math.PI);
    g.stroke();
    g.lineWidth = 2;
    g.strokeStyle = 'lime'; // 画像の中央
    g.beginPath();
    g.moveTo(w / 2 - 15, h / 2); g.lineTo(w / 2 + 15, h / 2);
    g.moveTo(w / 2, h / 2 - 15); g.lineTo(w / 2, h / 2 + 15);
    g.stroke();
    return canvas.toDataURL('image/jpeg');
}

/**
 * 画像の (u, v) の方向を向く頭の姿勢を返す（Python 版の head_pose_toward_pixel() と同じ計算）。
 * 向きは左右（yaw）と上下（pitch）だけで表し、首を傾けない（ロールなし）ので、地平線が水平のまま保たれる。
 */
function headPoseTowardPixel(u: number, v: number, width: number, height: number, head: number[]): number[] {
    // 画素 → カメラの座標系での向き（x 右、y 下、z 前）。歪みは無視する
    const f = height / 2 / Math.tan(((CAMERA_VFOV_DEG / 2) * Math.PI) / 180);
    const xc = (u - width / 2) / f;
    const yc = (v - height / 2) / f;
    // カメラ → 頭の座標系（x 前、y 左、z 上）。SDK の DEFAULT_HEAD_TO_CAMERA_TRANSFORM の回転と同じ
    const rh = [1, -xc, -yc];
    // 頭 → 世界の座標系。head は今の頭の姿勢（4x4 を行優先で 16 個）
    const r = [0, 1, 2].map((i) => head[i * 4] * rh[0] + head[i * 4 + 1] * rh[1] + head[i * 4 + 2] * rh[2]);
    const yaw = Math.atan2(r[1], r[0]); // 左が正
    const pitch = Math.atan2(-r[2], Math.hypot(r[0], r[1])); // 下が正
    return headPose({ yaw: (yaw * 180) / Math.PI, pitch: (pitch * 180) / Math.PI });
}

export const demo: Demo = {
    title: '14 「アヒルを見て」',
    async run({ robot, log, video, input, showImage }) {
        const instruction = input('アヒルを見て');
        log(`あなた: ${instruction}`);
        let result: Located | null = null;
        for (let round = 1; round <= MAX_ROUNDS; round++) {
            const canvas = await getFrame(video);
            result = await locate(canvas.toDataURL('image/jpeg', 0.9), instruction);
            showImage(markedImage(canvas, result));
            if (!result.found) break;

            log(`  [${round} 回目] ${result.target} の位置: x=${result.x.toFixed(2)}, y=${result.y.toFixed(2)}（印を付けた画像を右上に表示）`);
            if (Math.abs(result.x - 0.5) < CENTER_TOLERANCE && Math.abs(result.y - 0.5) < CENTER_TOLERANCE) break; // もう中央に見えている

            const head = (await freshState(robot)).head;
            if (!head) throw new Error('頭の姿勢を取得できませんでした');
            const pose = headPoseTowardPixel(result.x * canvas.width, result.y * canvas.height, canvas.width, canvas.height, head);
            await gotoTarget(robot, { head: pose, duration: 1.0 });
            await new Promise((r) => setTimeout(r, 300)); // 映像が新しい向きに追いつくのを待つ
        }
        log(`Reachy Mini: ${result?.message}`);
    },
};
