// 会話デモ（録音 → VAD → 文字起こし → Responses API → 音声合成）を複数ターン繰り返す（Python 版の 16_conversation.py に当たる）。
//
// 感情表現豊かなシステムプロンプトを使い、返答に合わせてダンスや感情の動きを再生する。
// （Python 版の Head Wobbling（喋っている間の頭の揺れ）は、TypeScript SDK からは有効にできない）
import {
    CAMERA_TOOL, type Demo, LLM_MODEL, REACHY_MINI_EXPRESSIVE_SYSTEM_PROMPT, buildMoveTool, createResponse,
    encodeWav, extractSpeech, outputText, playAudio, recordAudio, respondWithTools, synthesize, transcribe,
} from '../common';

// TODO: 13〜15 のデモを、この会話の中でも使えるようにする
// - 顔のトラッキング（13_face_follow.ts）: 会話中は話し相手の顔を目で追う
// - 物を見る（14_look_at_object.ts）: 「アヒルを見て」に応えるツール（look_at_object）として、tools に加える
// - 音の到来方向（15_doa.ts）: 話しかけられた方向に振り向いてから聞く（実機のみ）

const N_TURNS = 3;
const RECORD_SECONDS = 4;

export const demo: Demo = {
    title: '16 会話デモ（3 ターン）',
    async run(ctx) {
        const { robot, log, signal } = ctx;
        const { registry, tool } = await buildMoveTool();
        let previousResponseId: string | null = null;

        for (let turn = 1; turn <= N_TURNS && !signal.aborted; turn++) {
            log(`\n=== ターン ${turn}/${N_TURNS} ===`);

            // 1. 録音
            log(`${RECORD_SECONDS}秒間、話しかけてください...`);
            const recording = await recordAudio(robot, RECORD_SECONDS);

            // 2. VAD で発話区間だけ抽出
            const { speech, segments } = await extractSpeech(recording);
            if (!segments.length) {
                log('発話が検出されませんでした。このターンはスキップします。');
                continue;
            }

            // 3. 文字起こし
            const text = await transcribe(encodeWav(speech));
            log(`あなた: ${text}`);

            // 4. Responses API（previous_response_id で過去の会話を積み上げる）
            let response = await createResponse({
                model: LLM_MODEL,
                instructions: REACHY_MINI_EXPRESSIVE_SYSTEM_PROMPT,
                input: text,
                previous_response_id: previousResponseId,
                tools: [CAMERA_TOOL, tool],
            });
            response = await respondWithTools(ctx, response, { registry, instructions: REACHY_MINI_EXPRESSIVE_SYSTEM_PROMPT });
            previousResponseId = response.id;
            const reply = outputText(response);
            log(`Reachy Mini: ${reply}`);

            // 5. 音声合成 + 再生
            const wav = await synthesize(reply, {
                voice: 'marin',
                instructions: '明るく元気に、少し早口で話してください。ささやくような優しいトーンで。',
            });
            await playAudio(robot, wav);
        }
        log('\nデモ終了');
    },
};
