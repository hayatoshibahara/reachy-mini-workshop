// 04 で録音した音声を、ロボットのスピーカーで再生する（Python 版の 05_play.py に当たる）。
import { type Demo, encodeWav, playAudio, store } from '../common';

export const demo: Demo = {
    title: '05 録音を再生する',
    async run({ robot, log }) {
        const recording = store.recording;
        if (!recording) throw new Error('先に 04 で録音してください');
        log(`再生中... (${(recording.samples.length / recording.sampleRate).toFixed(1)}s, ${recording.sampleRate} Hz)`);
        await playAudio(robot, encodeWav(recording));
        log('再生完了');
    },
};
