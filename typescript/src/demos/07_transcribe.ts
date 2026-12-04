// 04 で録音した音声を文字起こしする（Python 版の 07_transcribe.py に当たる）。
import { type Demo, encodeWav, resample, store, transcribe } from '../common';

export const demo: Demo = {
    title: '07 文字起こし',
    async run({ log }) {
        if (!store.recording) throw new Error('先に 04 で録音してください');
        log(await transcribe(encodeWav(resample(store.recording, 16000))));
    },
};
