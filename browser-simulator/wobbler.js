// 話している声に合わせて、頭を小さく揺らす（SDK の Head Wobbling）。
//
// 移植元（Apache-2.0）: reachy-mini 1.15.1 の reachy_mini/motion/speech_tapper.py の SwayRollRT（定数と計算はそのまま）と、
// reachy_mini/motion/head_wobbler.py の HeadWobbler。公式の会話アプリ（reachy_mini_conversation_app）から移されたもの。
// - 50 ms ごとに、直近 20 ms の音量（dBFS）を測る
// - 声が出ているか（VAD）を、しきい値 2 つ（-35 dB で始まり、-45 dB で終わる）と、立ち上がり・離れの時間で決める
// - 声が出ている間だけ、周波数の違う 6 つのゆっくりした波（pitch 2.2 Hz、yaw 0.6 Hz など）を、音量に比例した大きさで足す。
//   pitch（うなずく向き）がいちばん速く、話しながら頷いているように見える
// 出力は [x, y, z（m）, roll, pitch, yaw（rad）]。sim.js が目標の姿勢に重ねる（daemon の set_speech_offsets）。
//
// SDK は再生する PCM を受け取り、スピーカーから出る時刻に合わせて揺れを予約する。ブラウザー版は、再生している音声
// （WebRTC で届いた会話のモデルの声）を Web Audio の AnalyserNode で横から測るので、測った時刻がそのまま出る時刻になる。

const FRAME_MS = 20;
const HOP_MS = 50;

const SWAY_MASTER = 1.5;
const SENS_DB_OFFSET = 4.0;
const VAD_DB_ON = -35.0;
const VAD_DB_OFF = -45.0;
const VAD_ATTACK_MS = 40;
const VAD_RELEASE_MS = 250;
const ENV_FOLLOW_GAIN = 0.65;

const SWAY_F_PITCH = 2.2, SWAY_A_PITCH_DEG = 4.5;
const SWAY_F_YAW = 0.6, SWAY_A_YAW_DEG = 7.5;
const SWAY_F_ROLL = 1.3, SWAY_A_ROLL_DEG = 2.25;
const SWAY_F_X = 0.35, SWAY_A_X_MM = 4.5;
const SWAY_F_Y = 0.45, SWAY_A_Y_MM = 3.75;
const SWAY_F_Z = 0.25, SWAY_A_Z_MM = 2.25;

const SWAY_DB_LOW = -46.0;
const SWAY_DB_HIGH = -18.0;
const LOUDNESS_GAMMA = 0.9;
const SWAY_ATTACK_MS = 50;
const SWAY_RELEASE_MS = 250;

// Python の int(a / b) と同じく、0 の向きに切り捨てる
const ATTACK_FR = Math.max(1, Math.trunc(VAD_ATTACK_MS / HOP_MS));
const RELEASE_FR = Math.max(1, Math.trunc(VAD_RELEASE_MS / HOP_MS));
const SWAY_ATTACK_FR = Math.max(1, Math.trunc(SWAY_ATTACK_MS / HOP_MS));
const SWAY_RELEASE_FR = Math.max(1, Math.trunc(SWAY_RELEASE_MS / HOP_MS));

const rad = (deg) => (deg * Math.PI) / 180;

function rmsDbfs(x) {
  let sum = 0;
  for (const v of x) sum += v * v;
  const rms = Math.sqrt(sum / x.length + 1e-12);
  return 20 * Math.log10(rms + 1e-12);
}

function loudnessGain(db) {
  const t = Math.min(1, Math.max(0, (db + SENS_DB_OFFSET - SWAY_DB_LOW) / (SWAY_DB_HIGH - SWAY_DB_LOW)));
  return t ** LOUDNESS_GAMMA;
}

/** 音声から揺れを作る（speech_tapper.py の SwayRollRT）。波の位相は Python と同じ乱数の種から作れないので、引数で渡す */
export class SwayRollRT {
  constructor(sampleRate, phases = [0.5, 1.7, 2.9, 4.1, 5.3, 0.9]) {
    this.sampleRate = sampleRate;
    this.frame = Math.trunc((sampleRate * FRAME_MS) / 1000);
    this.hop = Math.trunc((sampleRate * HOP_MS) / 1000);
    [this.phasePitch, this.phaseYaw, this.phaseRoll, this.phaseX, this.phaseY, this.phaseZ] = phases;
    this.reset();
  }

  reset() {
    this.carry = new Float32Array(0);
    this.vadOn = false;
    this.vadAbove = 0;
    this.vadBelow = 0;
    this.swayEnv = 0;
    this.swayUp = 0;
    this.swayDown = 0;
    this.t = 0;
  }

  /** PCM（float32、モノラル）を流し込み、50 ms ごとの揺れを返す（Python の feed と同じ区切り）。検査で使う */
  feed(pcm) {
    const all = new Float32Array(this.carry.length + pcm.length);
    all.set(this.carry);
    all.set(pcm, this.carry.length);
    const out = [];
    let pos = 0;
    for (; pos + this.hop <= all.length; pos += this.hop) {
      // 1 区切り（50 ms）のうち、最後の 20 ms の音量で決める
      out.push(this.step(all.subarray(pos + this.hop - this.frame, pos + this.hop)));
    }
    this.carry = all.slice(pos);
    return out;
  }

  /** 直近 20 ms の音（frame）から、次の 50 ms の揺れを 1 つ作る */
  step(frame) {
    const db = rmsDbfs(frame);

    // 声が出ているか。しきい値を 2 つにして、境目でぱたぱた切り替わらないようにする
    if (db >= VAD_DB_ON) {
      this.vadAbove++;
      this.vadBelow = 0;
      if (!this.vadOn && this.vadAbove >= ATTACK_FR) this.vadOn = true;
    } else if (db <= VAD_DB_OFF) {
      this.vadBelow++;
      this.vadAbove = 0;
      if (this.vadOn && this.vadBelow >= RELEASE_FR) this.vadOn = false;
    }

    if (this.vadOn) {
      this.swayUp = Math.min(SWAY_ATTACK_FR, this.swayUp + 1);
      this.swayDown = 0;
    } else {
      this.swayDown = Math.min(SWAY_RELEASE_FR, this.swayDown + 1);
      this.swayUp = 0;
    }
    const up = this.swayUp / SWAY_ATTACK_FR;
    const down = 1 - this.swayDown / SWAY_RELEASE_FR;
    const target = this.vadOn ? up : down;
    this.swayEnv = Math.min(1, Math.max(0, this.swayEnv + ENV_FOLLOW_GAIN * (target - this.swayEnv)));

    const a = loudnessGain(db) * SWAY_MASTER * this.swayEnv;
    this.t += HOP_MS / 1000;
    const wave = (f, phase) => Math.sin(2 * Math.PI * f * this.t + phase);
    return {
      pitchRad: rad(SWAY_A_PITCH_DEG) * a * wave(SWAY_F_PITCH, this.phasePitch),
      yawRad: rad(SWAY_A_YAW_DEG) * a * wave(SWAY_F_YAW, this.phaseYaw),
      rollRad: rad(SWAY_A_ROLL_DEG) * a * wave(SWAY_F_ROLL, this.phaseRoll),
      xMm: SWAY_A_X_MM * a * wave(SWAY_F_X, this.phaseX),
      yMm: SWAY_A_Y_MM * a * wave(SWAY_F_Y, this.phaseY),
      zMm: SWAY_A_Z_MM * a * wave(SWAY_F_Z, this.phaseZ),
    };
  }
}

/** 再生中の音声（MediaStream）を 50 ms ごとに測り、揺れを onOffsets に渡す（head_wobbler.py の HeadWobbler） */
export class HeadWobbler {
  /** @param onOffsets ([x, y, z（m）, roll, pitch, yaw（rad）]) => void */
  constructor(audioContext, onOffsets) {
    this.ctx = audioContext;
    this.onOffsets = onOffsets;
    this.timer = null;
  }

  start(stream) {
    this.stop();
    this.source = this.ctx.createMediaStreamSource(stream);
    // 測るだけで、スピーカーにはつながない（音は <audio> が鳴らす）
    this.analyser = new AnalyserNode(this.ctx, { fftSize: 2048 });
    this.source.connect(this.analyser);
    this.sway = new SwayRollRT(this.ctx.sampleRate);
    const buf = new Float32Array(this.analyser.fftSize);
    this.timer = setInterval(() => {
      this.analyser.getFloatTimeDomainData(buf);
      const h = this.sway.step(buf.subarray(buf.length - this.sway.frame));
      this.onOffsets([h.xMm / 1000, h.yMm / 1000, h.zMm / 1000, h.rollRad, h.pitchRad, h.yawRad]);
    }, HOP_MS);
  }

  /** 揺れを止め、頭を揺れのない姿勢に戻す */
  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.source?.disconnect();
    this.source = null;
    this.onOffsets([0, 0, 0, 0, 0, 0]);
  }
}
