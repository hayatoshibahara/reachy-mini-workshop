// テキストから音声を生成し、ロボットのスピーカーで再生する（Python 版の 09_tts.py に当たる）。
import { type Demo, playAudio, synthesize } from '../common';

export const demo: Demo = {
    title: '09 音声合成',
    async run({ robot, log, input, offerDownload }) {
        const text = input('こんにちは、僕はReachy Miniです。よろしくね！');
        // 声の種類（marin と cedar が公式の推奨）
        // alloy ash ballad coral echo fable nova onyx sage shimmer verse marin cedar
        const wav = await synthesize(text, { voice: 'marin', instructions: 'ポジティブで親しみやすい口調で話して' });
        offerDownload(wav, 'response.wav');
        log(`生成しました（${(wav.size / 1024).toFixed(0)} KB）。再生します...`);
        await playAudio(robot, wav);
        log('再生完了');
    },
};
