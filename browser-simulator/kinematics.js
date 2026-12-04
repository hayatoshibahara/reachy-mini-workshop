// Reachy Mini の頭の姿勢 → モーターの角度（逆運動学、IK）。
//
// 移植元（どちらも Apache-2.0）:
// - reachy_mini_rust_kinematics（pollen-robotics、main 870d313、2026-11-14）の src/lib.rs の
//   Kinematics::inverse_kinematics と inverse_kinematics_safe
// - reachy-mini 1.15.1 の reachy_mini/kinematics/analytical_kinematics.py の AnalyticalKinematics.ik と
//   reachy_mini/utils/__init__.py の create_head_pose
//
// daemon の --sim はこの IK の答えを MuJoCo の ctrl[0..6]（胴の yaw + Stewart のモーター 6 個）に入れる。
// ブラウザー版も同じ形にして、物理は MuJoCo に任せる（頭は 6 本の棒の閉じたリンクで、equality の connect で閉じている）。
//
// 行列は 4x4 を行優先の配列の配列 [[...], ...] で持つ（Python の numpy と同じ並び）。

const DEG = Math.PI / 180;

function matmul(a, b) {
  const c = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++)
      for (let k = 0; k < 4; k++) c[i][j] += a[i][k] * b[k][j];
  return c;
}

function rotZ(angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [[c, -s, 0, 0], [s, c, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
}

function translation(x, y, z) {
  return [[1, 0, 0, x], [0, 1, 0, y], [0, 0, 1, z], [0, 0, 0, 1]];
}

function wrapAngle(angle) {
  return angle - 2 * Math.PI * Math.floor((angle + Math.PI) / (2 * Math.PI));
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * SDK の create_head_pose(x, y, z, roll, pitch, yaw, mm=True, degrees=True) と同じ姿勢の行列。
 * 回転は scipy の from_euler("xyz")（小文字 = 固定軸）なので、Rz(yaw)·Ry(pitch)·Rx(roll) の順にかかる。
 */
export function createHeadPose({ x = 0, y = 0, z = 0, roll = 0, pitch = 0, yaw = 0 } = {}) {
  const [cr, sr] = [Math.cos(roll * DEG), Math.sin(roll * DEG)];
  const [cp, sp] = [Math.cos(pitch * DEG), Math.sin(pitch * DEG)];
  const [cy, sy] = [Math.cos(yaw * DEG), Math.sin(yaw * DEG)];
  return [
    [cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr, x / 1000],
    [sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr, y / 1000],
    [-sp, cp * sr, cp * cr, z / 1000],
    [0, 0, 0, 1],
  ];
}

export class Kinematics {
  /** @param data reachy-mini の assets/kinematics_data.json の中身 */
  constructor(data) {
    this.rs = data.motor_arm_length;
    this.rp = data.rod_length;
    this.headZOffset = data.head_z_offset;
    // Python は add_branch に inv(T_motor_world) を渡し、Rust はそれをまた逆行列にして使う。
    // 二度の逆行列は元に戻るだけなので、ここでは T_motor_world をそのまま持つ
    this.branches = data.motors.map((m) => ({
      tMotorWorld: m.T_motor_world,
      branch: translation(...m.branch_position),
      solution: m.solution ? 1 : -1,
    }));
  }

  /** Rust の inverse_kinematics。届かない姿勢では NaN を返す（Rust も同じで、daemon が弾く） */
  stewartJoints(tWorldPlatform, bodyYaw) {
    const target = matmul(rotZ(-bodyYaw), tWorldPlatform);
    const { rs, rp } = this;
    return this.branches.map(({ tMotorWorld, branch, solution }) => {
      const m = matmul(matmul(tMotorWorld, target), branch);
      const [px, py, pz] = [m[0][3], m[1][3], m[2][3]];
      // 棒の先が、半径 rs の腕の円と、半径 rp の球の交わりにある条件を解いた閉じた式（Rust のまま）
      const x = px ** 2 + 2 * px * rs + py ** 2 + pz ** 2 - rp ** 2 + rs ** 2;
      const y = 2 * py * rs + solution * Math.sqrt(
        -(px ** 4) - 2 * px ** 2 * py ** 2 - 2 * px ** 2 * pz ** 2 + 2 * px ** 2 * rp ** 2 + 2 * px ** 2 * rs ** 2
        - py ** 4 - 2 * py ** 2 * pz ** 2 + 2 * py ** 2 * rp ** 2 + 2 * py ** 2 * rs ** 2
        - pz ** 4 + 2 * pz ** 2 * rp ** 2 - 2 * pz ** 2 * rs ** 2
        - rp ** 4 + 2 * rp ** 2 * rs ** 2 - rs ** 4,
      );
      return wrapAngle(2 * Math.atan2(y, x));
    });
  }

  /**
   * AnalyticalKinematics.ik（automatic_body_yaw=True、daemon の既定）。
   * 頭と胴の yaw の差を 65° 以内、胴の yaw を 160° 以内に収める（機構の限界）。
   * @returns [胴の yaw, stewart_1..6]（ラジアン）
   */
  ik(pose, bodyYaw = 0) {
    const p = pose.map((row) => row.slice());
    p[2][3] += this.headZOffset;

    let target = -bodyYaw;
    const currentYaw = Math.atan2(p[0][1], p[0][0]);
    target = currentYaw + clamp(target - currentYaw, -65 * DEG, 65 * DEG);
    target = clamp(target, -160 * DEG, 160 * DEG);
    target = -target;

    return [target, ...this.stewartJoints(p, target)];
  }
}
