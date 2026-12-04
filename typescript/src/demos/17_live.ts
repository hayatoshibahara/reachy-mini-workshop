// gpt-live-1.1 を使った全二重（full duplex）の会話デモ（Python 版の 17_live.py に当たる）。停止ボタンで終わる。
//
// 16 は「録音 → VAD → 文字起こし → 応答生成 → 音声合成」を順番に呼ぶカスケード型で、
// ロボットが話している間は聞けず、こちらも決められた秒数しか話せない。
// このデモはロボットのマイクの音声を Live API に流し続け、返ってきた音声をそのままロボットのスピーカーに流す。
// 聞きながら話せるので、相槌や割り込みもモデルが扱う。
//
// Python 版は WebSocket で音声のサンプルを送り合うが、ブラウザでは WebRTC で Live API につなぐ。
//   ロボットのマイク（WebRTC で届く音声トラック）→ そのまま Live API に送る
//   Live API の声（WebRTC で届く音声トラック）  → そのままロボットに送る（robot.setOutgoingAudioTrack）
// イベント（書き起こし、ツールの呼び出し）は、Live API とのデータチャネルで Python 版と同じ形でやり取りする。
//
// ダンスやカメラなどのツールは、音声モデルではなく裏側の Responses モデル（delegation）が担当する。
import { CAMERA_TOOL, type Demo, LLM_MODEL, REACHY_MINI_EXPRESSIVE_SYSTEM_PROMPT, buildMoveTool, runToolCall, sleep } from '../common';

// TODO: 13〜15 のデモを、この会話の中でも使えるようにする
// - 顔のトラッキング（13_face_follow.ts）: 会話中は話し相手の顔を目で追う
// - 物を見る（14_look_at_object.ts）: 「アヒルを見て」に応えるツール（look_at_object）として、delegation の tools に加える
// - 音の到来方向（15_doa.ts）: 話しかけられた方向に振り向く（実機のみ）

const LIVE_MODEL = 'gpt-live-1.1';

// 音声モデル（フロント）への指示。話し方・割り込み・いつ仕事を渡すかを書く（Python 版と同じ）
const LIVE_INSTRUCTIONS = `\
あなたは「Reachy Mini」という卓上サイズの小型ロボットです。
丸い頭とアンテナ、かわいい見た目を持ち、好奇心旺盛で人懐っこい相棒として日本語で話します。

# 話し方
- 1〜2文の短い話し言葉で、テンポよく返す
- 相手が話している間は、ときどき短い相槌を入れてよい

# 割り込み
- 相手が話し始めたら、自分の発話はすぐ切り上げて聞く側に回る

# 仕事を渡すとき（delegation）
- 体を動かす（踊る・うなずく・感情を表す）とき、カメラで目の前を見るときは、必ず仕事を渡す
- 嬉しい・驚いたなど感情が動いた場面でも、仕事を渡して体で表現する
- 仕事を渡したら、結果を待つ間は短く「ちょっと見てみるね」などと伝える
`;

/** 全二重なので、あなたとロボットの書き起こしが交互に流れてくる。話者が変わったら行を変える */
class Transcript {
    private speaker: string | null = null;
    private line = '';
    constructor(private log: (s: string) => void) {}
    write(speaker: string, text: string) {
        if (speaker !== this.speaker) this.flush(speaker);
        this.line += text;
    }
    note(text: string) {
        this.flush(null);
        this.log(`  [${text}]`);
    }
    flush(next: string | null = null) {
        if (this.speaker && this.line) this.log(`${this.speaker}: ${this.line}`);
        this.speaker = next;
        this.line = '';
    }
}

export const demo: Demo = {
    title: '17 全二重の会話（gpt-live-1.1）',
    async run(ctx) {
        const { robot, log, signal } = ctx;
        const { registry, tool } = await buildMoveTool();
        const mic = robot.robotAudioTrack;
        if (!mic) throw new Error('ロボットのマイクの音声が届いていません');

        const pc = new RTCPeerConnection();
        pc.addTrack(mic);
        // Live API の声が届いたら、そのままロボットのスピーカーに流す
        const voiceArrived = new Promise<void>((resolve) => {
            pc.ontrack = (e) => {
                void robot.setOutgoingAudioTrack(e.track);
                resolve();
            };
        });
        const dc = pc.createDataChannel('oai-events');
        const send = (event: Record<string, unknown>) => dc.send(JSON.stringify(event));

        await pc.setLocalDescription(await pc.createOffer());
        const res = await fetch('/openai/live/sessions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                session: {
                    model: LIVE_MODEL,
                    instructions: LIVE_INSTRUCTIONS,
                    audio: { output: { voice: 'marin' } },
                    delegation: {
                        type: 'responses',
                        responses: { model: LLM_MODEL, instructions: REACHY_MINI_EXPRESSIVE_SYSTEM_PROMPT, tools: [CAMERA_TOOL, tool] },
                    },
                },
                transport: { type: 'webrtc', sdp: pc.localDescription!.sdp },
            }),
        });
        if (!res.ok) throw new Error(`Live API に接続できませんでした（${res.status}）: ${await res.text()}`);
        const created = await res.json();
        await pc.setRemoteDescription({ type: 'answer', sdp: created.transport.sdp });

        const transcript = new Transcript(log);
        // 裏側の Responses モデルが呼んだ関数。応答（response.completed）が終わったら結果をまとめて返す
        const pending = new Map<string, Promise<unknown>>();
        let closed = false;

        dc.onmessage = async (message) => {
            const event = JSON.parse(message.data);
            switch (event.type) {
                case 'session.started':
                    log(`接続しました（session: ${event.session?.id ?? created.session.id}）。話しかけてください。停止ボタンで終了します。`);
                    break;
                case 'session.input_transcript.delta':
                    transcript.write('あなた', event.delta);
                    break;
                case 'session.output_transcript.delta':
                    transcript.write('Reachy Mini', event.delta);
                    break;
                case 'session.delegation.created':
                    transcript.note('裏側のモデルに仕事を渡しました');
                    break;
                case 'response.event': {
                    const nested = event.event ?? {};
                    const item = nested.item ?? {};
                    if (nested.type === 'response.output_item.done' && item.type === 'function_call') {
                        transcript.note(`ツール実行: ${item.name} ${item.arguments ?? ''}`);
                        // 動きの再生は数秒かかるので、待たずに音声の処理を続ける
                        pending.set(item.call_id, runToolCall(ctx, { name: item.name, arguments: item.arguments }, registry));
                    } else if (['response.completed', 'response.incomplete', 'response.failed'].includes(nested.type) && pending.size) {
                        for (const [callId, task] of pending) {
                            let output: unknown;
                            try {
                                output = await task;
                            } catch (e) { // 失敗も結果として返さないと、続きが生成されない
                                output = `失敗しました: ${e instanceof Error ? e.message : e}`;
                            }
                            // output は文字列か、カメラ画像（input_image）のリスト
                            send({ type: 'response.item.create', item: { type: 'function_call_output', call_id: callId, output } });
                        }
                        pending.clear();
                        send({ type: 'response.create' });
                    }
                    break;
                }
                case 'error':
                    transcript.note(`エラー: ${event.error?.code} ${event.error?.message}`);
                    break;
                case 'session.closed':
                    transcript.flush();
                    log(`セッション終了（${event.reason}）`);
                    closed = true;
                    break;
            }
        };

        try {
            await Promise.race([voiceArrived, sleep(10000).then(() => { throw new Error('Live API の音声が届きません'); })]);
            while (!signal.aborted && !closed) await sleep(200);
        } finally {
            transcript.flush();
            if (dc.readyState === 'open') send({ type: 'session.close' });
            await sleep(300);
            pc.close();
            await robot.setOutgoingAudioTrack(null);
        }
    },
};
