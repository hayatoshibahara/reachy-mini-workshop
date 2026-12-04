// 起動（wake_up）と停止（goto_sleep）の動きと音。
//
// 移植元（Apache-2.0）: reachy-mini 1.15.1 の reachy_mini/daemon/backend/abstract.py の Backend.wake_up と
// Backend.goto_sleep、定数（INIT_HEAD_POSE、SLEEP_HEAD_POSE など）。daemon は起動するときに wake_up を、
// 止めるときに goto_sleep を呼び、それぞれ wake_up.wav と go_sleep.wav を鳴らす。手順と待ち時間は元のまま写す。
//
// robot は main.js の MovePlayer（goto、wait、playSound、presentHeadPose、isAwakeAtInitPose）。
// goto と wait は、途中で止められたら（スライダーを動かした、別の動きを再生したなど）false を返す。そのときは続きをしない。
import { createHeadPose } from "./kinematics.js";
import { distanceBetweenPoses } from "./moves.js";

export const INIT_HEAD_POSE = createHeadPose();
// 真上だとアンテナが震えやすいので、10° ずらして立てる（abstract.py のコメント）。SDK の向き（右、左）、rad
export const INIT_ANTENNAS = [-0.1745, 0.1745];
// 眠りの姿勢。頭を下げて少し後ろ・下に引いた姿勢で、アンテナは寝かせる
export const SLEEP_HEAD_POSE = [
  [0.911, 0.004, 0.413, -0.021],
  [-0.004, 1.0, -0.001, 0.001],
  [-0.413, -0.001, 0.911, -0.044],
  [0, 0, 0, 1],
];
export const SLEEP_ANTENNAS = [-3.05, 3.05];
// 眠りの姿勢からこの距離（magic-mm）以内なら、もう眠っているとみなす
const SLEEP_POSE_MAGIC_ATOL = 10.0;

/** 起動。初めの姿勢へ動き、音（wake_up.wav）とともに頭を左に 20° 傾けて戻す */
export async function wakeUp(robot, { force = false } = {}) {
  // すでに起きて初めの姿勢にいるなら、何もしない（音も鳴らさない）。force で必ずする
  if (!force && robot.isAwakeAtInitPose()) return true;

  // 遠いほどゆっくり動く（距離 1 magic-mm あたり 20 ms）
  const distance = distanceBetweenPoses(robot.presentHeadPose(), INIT_HEAD_POSE);
  if (!await robot.goto(INIT_HEAD_POSE, INIT_ANTENNAS, distance * 20 / 1000)) return false;
  if (!await robot.wait(0.1)) return false;

  robot.playSound("wake_up.wav"); // 「トゥドゥン」。鳴らしたら待たずに動く

  // 左に 20° 傾け（roll）、戻す
  const pose = createHeadPose({ roll: 20 });
  if (!await robot.goto(pose, null, 0.2)) return false;
  return robot.goto(INIT_HEAD_POSE, null, 0.2);
}

/**
 * 停止。眠りの姿勢へ動き、音（go_sleep.wav）を鳴らす。
 * 初めの姿勢から遠ければ、まず初めの姿勢へ戻ってから眠りの姿勢へ動く。すでに眠りの姿勢なら、音だけ鳴らす
 */
export async function gotoSleep(robot) {
  const head = robot.presentHeadPose();
  const distToSleep = distanceBetweenPoses(head, SLEEP_HEAD_POSE);
  const distToInit = distanceBetweenPoses(head, INIT_HEAD_POSE);
  let sleepTime = 2.0;

  // しきい値は公式が試して決めた値
  if (distToSleep > SLEEP_POSE_MAGIC_ATOL) {
    if (distToInit > 30) {
      if (!await robot.goto(INIT_HEAD_POSE, INIT_ANTENNAS, 1)) return false;
      if (!await robot.wait(0.2)) return false;
    }
    robot.playSound("go_sleep.wav");
    if (!await robot.goto(SLEEP_HEAD_POSE, SLEEP_ANTENNAS, 2)) return false;
  } else {
    // 待たないと音が最後まで鳴らない（abstract.py のコメント）
    robot.playSound("go_sleep.wav");
    sleepTime += 3;
  }
  // daemon はこのあとモーターの力を抜く。ブラウザー版は眠りの姿勢を保つだけ（力を抜いても、この姿勢のまま止まる）
  return robot.wait(sleepTime);
}
