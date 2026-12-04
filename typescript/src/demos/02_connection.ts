// 接続とメディアの状態を確かめる（Python 版の 02_gstreamer.py に当たる）。
// Python 版は GStreamer のプラグインを確かめるが、ブラウザでは GStreamer を使わない。
// 代わりに、WebRTC の接続と、カメラの映像・マイクの音声が届いているかを確かめる。
import type { Demo } from '../common';

export const demo: Demo = {
    title: '02 接続とメディアの状態を確かめる',
    async run({ robot, log }) {
        log(`SDK のバージョン      : ${robot.sdkVersion}`);
        log(`デーモンのバージョン  : ${(await robot.getVersion()) ?? '(取得できず)'}`);
        log(`接続の状態            : ${robot.state}`);

        const pc = robot.peerConnection;
        if (!pc) throw new Error('WebRTC の接続がありません');
        log(`WebRTC の接続         : ${pc.connectionState}（ICE: ${pc.iceConnectionState}）`);

        // どの経路でつながっているか（host: 同じネットワーク、srflx: NAT 越し、relay: TURN サーバー経由）
        const stats = await pc.getStats();
        stats.forEach((s) => {
            if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') {
                const local = stats.get(s.localCandidateId);
                const remote = stats.get(s.remoteCandidateId);
                log(`経路                  : ${local?.candidateType} → ${remote?.candidateType}（往復 ${Math.round((s.currentRoundTripTime ?? 0) * 1000)} ms）`);
            }
        });

        const receivers = pc.getReceivers().map((r) => r.track);
        const videoTrack = receivers.find((t) => t.kind === 'video');
        const settings = videoTrack?.getSettings();
        log(`${videoTrack?.readyState === 'live' ? '✅' : '❌'} カメラの映像       : ${settings?.width ?? '?'}x${settings?.height ?? '?'}`);
        const audio = robot.robotAudioTrack;
        log(`${audio?.readyState === 'live' ? '✅' : '❌'} マイクの音声       : ${audio ? audio.label || 'あり' : 'なし'}`);
        log(`${robot.micSupported ? '✅' : '❌'} スピーカーへの音声 : ${robot.micSupported ? 'ブラウザからロボットのスピーカーに音を送れる' : '送れない'}`);
    },
};
