// PC のカメラに映った顔を、ロボットが首を動かして目で追う（Python 版の 13_face_follow.py に当たる。API キー不要）。
//
// シミュレータのカメラは 3D の景色を映すので、人の顔は映らない。そこでこのデモは
// ブラウザで PC のカメラ（Web カメラ）を開き、MediaPipe の顔検出で顔を見つけ、
// 「PC のカメラ ＝ ロボットの目」とみなしてその方向に頭を向ける。停止ボタンで終わる。
// 初回はブラウザがカメラの使用許可を求めるので「許可」を選ぶ。
//
// 参考: 実機ではロボットのカメラに顔が映るので、デーモン側の顔トラッキング robot.startHeadTracking() でも同じことができる。
import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import { type Demo, gotoTarget, headPose, headPoseToward, sleep } from '../common';

const H_FOV = (60 * Math.PI) / 180; // PC のカメラの水平画角（だいたい 60〜70 度）
const SMOOTHING = 0.3; // 0〜1。小さいほどゆっくり追う（カクつきを抑える）
const LOST_SECONDS = 2.0; // 顔を見失ってから正面に戻るまでの時間
const INTERVAL_MS = 66; // 約 15 回/秒で顔を探す

export const demo: Demo = {
    title: '13 顔を目で追う（PC のカメラ）',
    async run({ robot, log, signal }) {
        // 顔検出のモデル（BlazeFace）と実行環境（WASM）は CDN から読み込む
        const vision = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm');
        const detector = await FaceDetector.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
            },
            runningMode: 'VIDEO',
        });

        const webcam = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 } });
        const video = document.createElement('video');
        video.muted = true;
        video.srcObject = webcam;
        await video.play();
        const vFov = 2 * Math.atan((Math.tan(H_FOV / 2) * video.videoHeight) / video.videoWidth);

        await gotoTarget(robot, { head: headPose(), antennas: [0, 0], duration: 1.0 });
        log('顔を探しています... 停止ボタンで終了します。');

        let aimY = 0, aimZ = 0, lastSeen = 0, tracking = false;
        try {
            while (!signal.aborted) {
                await sleep(INTERVAL_MS);
                const faces = detector.detectForVideo(video, performance.now()).detections;
                let targetY: number, targetZ: number;
                if (faces.length) {
                    // いちばん大きく映っている（近い）顔を追う
                    const face = faces.reduce((a, b) =>
                        (a.boundingBox!.width * a.boundingBox!.height >= b.boundingBox!.width * b.boundingBox!.height ? a : b));
                    // 鼻の位置（keypoints[2]、0〜1 の割合）が、カメラの正面からどちらにあるか。
                    // 画像の左に映った人は、ロボットから見て左にいる（カメラと人が向かい合っているため）。
                    // look_at_world の座標系（x 前、y 左、z 上）で、前方 1m の平面上の点として表す
                    const nose = face.keypoints[2];
                    targetY = (0.5 - nose.x) * 2 * Math.tan(H_FOV / 2);
                    targetZ = (0.5 - nose.y) * 2 * Math.tan(vFov / 2);
                    lastSeen = performance.now();
                    if (!tracking) log('見つけた！');
                    tracking = true;
                } else if (performance.now() - lastSeen > LOST_SECONDS * 1000) {
                    targetY = 0; // 見失ったら正面に戻る
                    targetZ = 0;
                    if (tracking) log('見失いました。');
                    tracking = false;
                } else {
                    continue; // 一瞬見失っただけなら、今の向きのまま待つ
                }
                aimY += SMOOTHING * (targetY - aimY);
                aimZ += SMOOTHING * (targetZ - aimZ);
                // 顔を見つけている間はアンテナを立てて「注目している」感じを出す
                robot.setTarget({ head: headPoseToward(1.0, aimY, aimZ), antennas: tracking ? [0.4, -0.4] : [0, 0] });
            }
        } finally {
            webcam.getTracks().forEach((t) => t.stop());
            detector.close();
            await gotoTarget(robot, { head: headPose(), antennas: [0, 0], duration: 1.0 });
        }
    },
};
