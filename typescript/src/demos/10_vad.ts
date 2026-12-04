// Silero VAD で、04 で録音した音声から話している部分を取り出す（Python 版の 10_vad.py に当たる）。
import { type Demo, extractSpeech, store } from '../common';

export const demo: Demo = {
    title: '10 話している部分を切り出す（VAD）',
    async run({ log }) {
        const recording = store.recording;
        if (!recording) throw new Error('先に 04 で録音してください');
        const { speech, segments } = await extractSpeech(recording);

        log(`検出された発話区間: ${segments.length} 件`);
        segments.forEach(({ start, end }, i) =>
            log(`  ${i + 1}. ${start.toFixed(2)}s 〜 ${end.toFixed(2)}s （${(end - start).toFixed(2)}秒）`));
        const total = recording.samples.length / recording.sampleRate;
        log(`発話区間だけの音声: ${(speech.samples.length / speech.sampleRate).toFixed(2)}秒（元の録音: ${total.toFixed(2)}秒）`);
    },
};
