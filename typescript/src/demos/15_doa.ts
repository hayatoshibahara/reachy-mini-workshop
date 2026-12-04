// 声がした方向に振り向く（音の到来方向 = Direction of Arrival, DoA。Python 版の 15_doa.py に当たる）。※実機専用
//
// Reachy Mini の頭にはマイクが 4 つ並んだマイクアレイ（ReSpeaker）が入っていて、
// 同じ音が各マイクに届く時間のわずかな差から、音がどの方向から来たかを推定できる。
// デーモンがその値を読み続けていて、ロボットの状態（robot.robotState.doa）に入って届く。
// 人が話している（speech_detected）ときだけ、その方向に頭を向ける。停止ボタンで終わる。
//
// 角度の向き（ラジアン）: 0 = ロボットの左、π/2 = 正面（または真後ろ）、π = 右
// ※ マイクが一列に並ぶ向きの関係で、正面と真後ろは区別できない。
// シミュレータにはマイクアレイがないので動かない。実機で検証する。
import { type Demo, freshState, gotoTarget, headPose, sleep } from '../common';

const POLL_INTERVAL_MS = 100; // 10Hz で方向を読む
const FIRST_READING_TIMEOUT_MS = 5000; // この時間たっても値が来なければ、マイクアレイが使えないとみなす
const SPEECH_FRAMES = 3; // 何回続けて「話している」と判定されたら振り向くか（物音で振り向かないように）
const MIN_TURN = (10 * Math.PI) / 180; // これより小さい向きの変化では動かない（細かく揺れないように）
const RETURN_AFTER_MS = 6000; // 声がしなくなってから正面に戻るまでの時間

/** DoA の角度（0=左, π/2=正面, π=右）を、頭の向き（yaw, 左が正, 正面が 0）に変換する */
const toHeadYaw = (angle: number) => Math.PI / 2 - angle;
const deg = (rad: number) => (rad * 180) / Math.PI;

export const demo: Demo = {
    title: '15 声の方を向く（実機専用）',
    async run({ robot, log, signal }) {
        // 最初の値は、読み始めてから少し遅れて届く。届くまで待つ
        const start = Date.now();
        while (!(await freshState(robot)).doa) {
            if (Date.now() - start > FIRST_READING_TIMEOUT_MS) {
                throw new Error(
                    'マイクアレイ（ReSpeaker）から音の方向を読めませんでした。\n'
                    + '   このデモは実機専用です。音の方向は、実機の頭に入っているマイクアレイで推定するため、'
                    + 'シミュレータや PC のマイクでは動きません。実機で検証してください。',
                );
            }
            await sleep(POLL_INTERVAL_MS, signal);
        }

        await gotoTarget(robot, { head: headPose(), antennas: [0, 0], duration: 1.0 });
        log('ロボットのまわりで話しかけてください。声のした方を向きます。停止ボタンで終了します。');

        let speechCount = 0, currentYaw = 0, lastSpeech = Date.now();
        try {
            while (!signal.aborted) {
                const doa = (await freshState(robot)).doa;
                await sleep(POLL_INTERVAL_MS);
                if (!doa) continue;

                if (!doa.speech_detected) {
                    speechCount = 0;
                    if (currentYaw !== 0 && Date.now() - lastSpeech > RETURN_AFTER_MS) {
                        log('静かになったので正面に戻ります');
                        await gotoTarget(robot, { head: headPose(), antennas: [0, 0], duration: 1.5 });
                        currentYaw = 0;
                    }
                    continue;
                }

                speechCount++;
                lastSpeech = Date.now();
                if (speechCount < SPEECH_FRAMES) continue;

                const yaw = toHeadYaw(doa.angle);
                log(`声: ${deg(doa.angle).toFixed(1)}° → ${yaw > 0 ? '左' : '右'}に ${Math.abs(deg(yaw)).toFixed(1)}° 向く`);
                if (Math.abs(yaw - currentYaw) < MIN_TURN) continue;
                // 振り向くときはアンテナを立てて「気づいた」感じを出す
                await gotoTarget(robot, { head: headPose({ yaw: deg(yaw) }), antennas: [0.5, -0.5], duration: 0.6 });
                currentYaw = yaw;
            }
        } finally {
            await gotoTarget(robot, { head: headPose(), antennas: [0, 0], duration: 1.0 });
        }
    },
};
