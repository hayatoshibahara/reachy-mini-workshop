// 音声を録音して検証する（Python 版の 04_record.py に当たる）。
// 録音した音声は 05、07、08、10 で使う（Python 版の recorded.wav の代わりにページの中に持っておく）。
import { type Demo, encodeWav, recordAudio, store } from '../common';

const RECORD_SECONDS = 5;
const toDb = (v: number) => (v > 0 ? `${(20 * Math.log10(v)).toFixed(1)}` : '-inf');

export const demo: Demo = {
    title: '04 録音する（5 秒）',
    async run({ robot, log, offerDownload }) {
        const recording = await recordAudio(robot, RECORD_SECONDS, log);
        const x = recording.samples;
        log(`Recorded audio: ${x.length} samples at ${recording.sampleRate} Hz, 1ch`);

        let peak = 0, sum = 0, nonZero = 0, bad = false;
        for (const v of x) {
            if (!Number.isFinite(v)) bad = true;
            peak = Math.max(peak, Math.abs(v));
            sum += v * v;
            if (v !== 0) nonZero++;
        }
        const rms = Math.sqrt(sum / x.length);
        log(`長さ         : ${(x.length / recording.sampleRate).toFixed(2)} 秒`);
        log(`ピーク       : ${peak.toFixed(6)}  (${toDb(peak)} dBFS)`);
        log(`RMS          : ${rms.toFixed(6)}  (${toDb(rms)} dBFS)`);
        log(`非ゼロ比率   : ${((nonZero / x.length) * 100).toFixed(1)}%`);

        if (bad) log('❌ NaN / Inf が含まれています');
        else if (peak === 0) log('❌ 完全な無音（全サンプルが厳密に 0）→ マイクからデータが届いていません');
        else if (peak < 1e-3) log('⚠️  ほぼ無音（-60 dBFS 未満）→ ゲイン不足か別デバイスの可能性');
        else if (peak >= 1.0) log('⚠️  クリップしています（音が割れます）');
        else log('✅ 音声が録れています');

        store.recording = recording;
        offerDownload(encodeWav(recording), 'recorded.wav');
        log('録音を保存しました（05、07、08、10 で使います。上のリンクからダウンロードもできます）');
    },
};
