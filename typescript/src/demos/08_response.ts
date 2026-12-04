// 04 で録音した音声を文字起こしし、Responses API で回答を生成する（Python 版の 08_response.py に当たる）。
// 入力欄に文字を入れると、文字起こしを省いてその文に答える。
import { type Demo, LLM_MODEL, REACHY_MINI_SYSTEM_PROMPT, createResponse, encodeWav, outputText, resample, store, transcribe } from '../common';

export const demo: Demo = {
    title: '08 応答を生成する',
    async run({ log, input }) {
        let text = input('');
        if (!text) {
            if (!store.recording) throw new Error('先に 04 で録音するか、入力欄に文字を入れてください');
            text = await transcribe(encodeWav(resample(store.recording, 16000)));
        }
        log(`あなた: ${text}`);

        const response = await createResponse({ model: LLM_MODEL, instructions: REACHY_MINI_SYSTEM_PROMPT, input: text });
        log(`Reachy Mini: ${outputText(response)}`);
    },
};
