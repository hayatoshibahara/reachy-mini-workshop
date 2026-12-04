// 頭とアンテナを動かす（Python 版の python/01_move.py と同じ動き）。
import { type Demo, gotoTarget, headPose } from '../common';

export const demo: Demo = {
    title: '01 頭とアンテナを動かす',
    async run({ robot, log }) {
        // 見上げて首を傾ける
        log('頭部を移動中...');
        await gotoTarget(robot, { head: headPose({ z: 20, roll: 10 }), duration: 1.0 });

        // アンテナを動かす
        log('アンテナを動かしています...');
        await gotoTarget(robot, { antennas: [0.6, -0.6], duration: 0.3 });
        await gotoTarget(robot, { antennas: [-0.6, 0.6], duration: 0.3 });

        // 初期位置に戻す
        await gotoTarget(robot, { head: headPose(), antennas: [0, 0], duration: 1.0 });
        log('初期位置に戻しました！');
    },
};
