// 動きを、時刻 t の姿勢にする。2 種類ある:
// - RecordedMove: 記録された動き（ダンス・エモーション）
// - GotoMove: 今の姿勢から目標の姿勢へ、時間をかけて動く（SDK の goto_target。起動と停止の動きもこれでできている）
//
// 移植元（Apache-2.0）: reachy-mini 1.15.1 の reachy_mini/motion/recorded_move.py の RecordedMove.evaluate、
// reachy_mini/motion/goto.py の GotoMove.evaluate、reachy_mini/utils/interpolation.py の
// linear_pose_interpolation、time_trajectory、distance_between_poses。
// - 頭の位置は線形、頭の向きは「最短の回転」（scipy の回転ベクトルでの補間）。後者は単位四元数の slerp と同じなので、四元数で書く
//
// 姿勢の行列は kinematics.js と同じく 4x4 の行優先の配列の配列。

/** 3x3 の回転行列（4x4 の左上）→ 単位四元数 [w, x, y, z] */
function matToQuat(m) {
  const tr = m[0][0] + m[1][1] + m[2][2];
  let w, x, y, z;
  if (tr > 0) {
    const s = 2 * Math.sqrt(tr + 1);
    w = s / 4; x = (m[2][1] - m[1][2]) / s; y = (m[0][2] - m[2][0]) / s; z = (m[1][0] - m[0][1]) / s;
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = 2 * Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]);
    w = (m[2][1] - m[1][2]) / s; x = s / 4; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s;
  } else if (m[1][1] > m[2][2]) {
    const s = 2 * Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]);
    w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = s / 4; z = (m[1][2] + m[2][1]) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]);
    w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = s / 4;
  }
  const n = Math.hypot(w, x, y, z);
  return [w / n, x / n, y / n, z / n];
}

function quatToMat([w, x, y, z]) {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

/** 最短の回転での補間。q と -q は同じ回転なので、内積が負なら片方を反転して近い側を通る */
function slerp(a, b, t) {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (dot < 0) { b = b.map((v) => -v); dot = -dot; }
  if (dot > 0.9995) {
    // ほぼ同じ向きなら線形で十分（sin がほぼ 0 で割れなくなるのを避ける）
    const q = a.map((v, i) => v + (b[i] - v) * t);
    const n = Math.hypot(...q);
    return q.map((v) => v / n);
  }
  const theta = Math.acos(dot);
  const s = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / s, wb = Math.sin(t * theta) / s;
  return a.map((v, i) => wa * v + wb * b[i]);
}

/** 3x3 の積 */
function mul3(a, b) {
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]));
}

function rotZ(angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}

/**
 * SDK の Rotation.as_euler("xyz")[2]（固定軸 xyz の 3 つ目、z まわりの yaw）。
 * R = Rz(c) Ry(b) Rx(a) なので c = atan2(R[1][0], R[0][0])。ジンバルロック（b = ±90°）では SDK と同じく 0
 */
function yawOf(m) {
  if (Math.abs(m[2][0]) > 1 - 1e-9) return 0;
  return Math.atan2(m[1][0], m[0][0]);
}

/**
 * いちばん近い回転行列（SDK の Rotation.from_matrix。SVD で M = U S Vᵀ とし U Vᵀ を取る、極分解の回転の部分）。
 * 定数の SLEEP_HEAD_POSE は 3 桁に丸めてあり、厳密な回転行列ではないので、補間の前にこれでそろえる。
 * JavaScript には SVD がないので、同じ答えになるニュートン法 X ← (X + X⁻ᵀ) / 2 で求める（行列式が正なら収束する）
 */
function nearestRotation(m) {
  let x = [0, 1, 2].map((i) => [m[i][0], m[i][1], m[i][2]]);
  for (let iter = 0; iter < 20; iter++) {
    // X⁻ᵀ = 余因子行列 / det
    const c = (i, j) => {
      const [r0, r1] = [0, 1, 2].filter((k) => k !== i), [c0, c1] = [0, 1, 2].filter((k) => k !== j);
      return ((i + j) % 2 ? -1 : 1) * (x[r0][c0] * x[r1][c1] - x[r0][c1] * x[r1][c0]);
    };
    const det = x[0][0] * c(0, 0) + x[0][1] * c(0, 1) + x[0][2] * c(0, 2);
    const next = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (x[i][j] + c(i, j) / det) / 2));
    const diff = Math.max(...next.flat().map((v, k) => Math.abs(v - x.flat()[k])));
    x = next;
    if (diff < 1e-15) break;
  }
  return x;
}

/**
 * 2 つの姿勢のあいだを t（0〜1。cartoon の補間では範囲の外にもなる）で補間する。
 * yawAsScalar: yaw（z まわり）だけを角度の値のまま補間し、残りの傾きを最短の回転で補間する。
 * goto_target はこちら。yaw が ±180° をまたぐときに、最短の回転だと頭が後ろを回ってしまうのを避けるため（interpolation.py）
 */
export function linearPoseInterpolation(startPose, targetPose, t, yawAsScalar = false) {
  // Python の R.from_matrix と同じく、向きはいちばん近い回転行列にそろえてから使う（位置はそのまま）
  const start = nearestRotation(startPose), target = nearestRotation(targetPose);
  let r;
  if (yawAsScalar) {
    const ys = yawOf(start), ye = yawOf(target);
    const resStart = mul3(rotZ(-ys), start), resEnd = mul3(rotZ(-ye), target);
    r = mul3(rotZ(ys + (ye - ys) * t), quatToMat(slerp(matToQuat(resStart), matToQuat(resEnd), t)));
  } else {
    r = quatToMat(slerp(matToQuat(start), matToQuat(target), t));
  }
  const p = [0, 1, 2].map((i) => startPose[i][3] + (targetPose[i][3] - startPose[i][3]) * t);
  return [[...r[0], p[0]], [...r[1], p[1]], [...r[2], p[2]], [0, 0, 0, 1]];
}

const lerp = (a, b, t) => a + (b - a) * t;

export class RecordedMove {
  /** @param move データセットの <名前>.json の中身（description、time、set_target_data） */
  constructor(move) {
    this.description = move.description;
    this.timestamps = move.time;
    this.trajectory = move.set_target_data;
    // RecordedMove と同じ式。len × dt なので「最後の記録の時刻 − 最初の時刻」と同じ
    this.dt = (this.timestamps.at(-1) - this.timestamps[0]) / this.timestamps.length;
    this.duration = this.trajectory.length * this.dt;
    // 再生はここで終える。Python の evaluate は最後の記録の時刻を超えると例外を投げる（duration は丸めで少し大きいことがある）
    this.end = this.timestamps.at(-1);
  }

  /**
   * 時刻 t（秒）の姿勢。Python は最後の記録の時刻を超えると例外を投げるが、ここでは最後の記録を返す
   * （画面のフレームの都合で、終わりぎわに少し超えた t で呼ぶことがあるため）
   * @returns { head: 4x4, antennas: [右, 左]（rad）, bodyYaw（rad） }
   */
  evaluate(t) {
    const ts = this.timestamps;
    // bisect_right: t 以下の最後の記録の次
    let lo = 0, hi = ts.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (ts[mid] <= t) lo = mid + 1; else hi = mid; }
    const idxPrev = lo > 0 ? lo - 1 : 0;
    const idxNext = lo < ts.length ? lo : idxPrev;
    const tPrev = ts[idxPrev], tNext = ts[idxNext];
    const alpha = tNext === tPrev ? 0 : (t - tPrev) / (tNext - tPrev);

    const prev = this.trajectory[idxPrev], next = this.trajectory[idxNext];
    return {
      head: linearPoseInterpolation(prev.head, next.head, alpha),
      antennas: prev.antennas.map((a, i) => lerp(a, next.antennas[i], alpha)),
      bodyYaw: lerp(prev.body_yaw ?? 0, next.body_yaw ?? 0, alpha),
    };
  }
}

/** 時間の進み方（interpolation.py の time_trajectory）。t は 0〜1、戻り値は進んだ割合。SDK の既定は minjerk */
export function timeTrajectory(t, method = "minjerk") {
  if (t < 0 || t > 1) throw new Error(`time value is out of range [0,1]: ${t}`);
  switch (method) {
    case "linear": return t;
    case "minjerk": return 10 * t ** 3 - 15 * t ** 4 + 6 * t ** 5;
    case "ease_in_out": return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    case "cartoon": {
      // 行き過ぎて戻る（back easing）。途中で 0〜1 の外に出る
      const c2 = 1.70158 * 1.525;
      return t < 0.5
        ? ((2 * t) ** 2 * ((c2 + 1) * 2 * t - c2)) / 2
        : ((2 * t - 2) ** 2 * ((c2 + 1) * (2 * t - 2) + c2) + 2) / 2;
    }
    default: throw new Error(`Unknown interpolation method: ${method}`);
  }
}

/**
 * 2 つの姿勢の「距離」（interpolation.py の distance_between_poses の 3 つ目）。
 * 位置の差（mm）と向きの差（度）を足したもの（公式も「1 度 ≈ 1 mm」と割り切った単位で、magic-mm と呼ぶ）。
 * 起動と停止で、どこから動くか・どれだけ時間をかけるかを決めるのに使う
 */
export function distanceBetweenPoses(a, b) {
  const translation = Math.hypot(a[0][3] - b[0][3], a[1][3] - b[1][3], a[2][3] - b[2][3]);
  // 回転の差の角度は trace(P Qᵀ) から
  let tr = 0;
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) tr += a[i][k] * b[i][k];
  const angle = Math.acos(Math.min(1, Math.max(-1, (tr - 1) / 2)));
  return translation * 1000 + angle * (180 / Math.PI);
}

/** goto_target の動き（goto.py の GotoMove）。目標を省いた部分（null）は、始めの値のまま */
export class GotoMove {
  constructor({ startHead, targetHead = null, startAntennas, targetAntennas = null, startBodyYaw,
    targetBodyYaw = null, duration, method = "minjerk" }) {
    this.startHead = startHead;
    this.targetHead = targetHead ?? startHead;
    this.startAntennas = startAntennas;
    this.targetAntennas = targetAntennas ?? startAntennas;
    this.startBodyYaw = startBodyYaw;
    this.targetBodyYaw = targetBodyYaw ?? startBodyYaw;
    this.duration = duration;
    this.end = duration; // 再生（main.js の MovePlayer）はこの時刻で終える。daemon の play_move も duration まで
    this.method = method;
  }

  evaluate(t) {
    // Python は 0〜1 の外で例外を投げる。画面のフレームの都合で終わりぎわに少し超えた t で呼ぶことがあるので、端にそろえる
    const s = timeTrajectory(Math.min(1, Math.max(0, t / this.duration)), this.method);
    return {
      head: linearPoseInterpolation(this.startHead, this.targetHead, s, true),
      antennas: this.startAntennas.map((a, i) => lerp(a, this.targetAntennas[i], s)),
      bodyYaw: lerp(this.startBodyYaw, this.targetBodyYaw, s),
    };
  }
}
