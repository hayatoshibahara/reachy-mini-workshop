// 音量とカメラの確認、音量の設定（Python 版の 03_devices.py に当たる）。
// Python 版は PC のデバイスを GStreamer で一覧するが、ブラウザからはロボットの側のデバイスは見えない。
// ロボットの音量（デーモンに聞く）と、届いているカメラの映像の大きさを確かめる。
import { type Demo, getFrame } from '../common';

export const demo: Demo = {
    title: '03 音量とカメラを確かめる',
    async run({ robot, log, video }) {
        log('=== 現在のオーディオ音量 ===');
        log(`スピーカー : ${await robot.getVolume()}%`);
        log(`マイク     : ${await robot.getMicrophoneVolume()}%`);

        log('\n=== スピーカーとマイクの音量を100%に設定 ===');
        log(`スピーカー : ${(await robot.setVolume(100)) ?? '✗ 設定失敗'}%`);
        log(`マイク     : ${(await robot.setMicrophoneVolume(100)) ?? '✗ 設定失敗'}%`);

        log('\n=== カメラの映像 ===');
        const frame = await getFrame(video);
        log(`解像度 : ${frame.width}x${frame.height}`);
        log('（シミュレータは MuJoCo のカメラ。実機はロボットの頭のカメラ）');
    },
};
