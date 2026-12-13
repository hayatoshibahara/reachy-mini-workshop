"""Claude（Agent SDK + Sonnet）が 2 台のカメラを見ながら SO-101 アームを動かし、木の箱を持ち上げるデモ。

Claude には次のツールだけを渡す（ファイル操作やシェルなど Claude Code 組み込みのツールは渡さない）。
- look:            頭上カメラと手首カメラの画像を撮って見る
- get_arm_state:   関節角度とグリッパーの開き具合を読む
- move_joints:     関節を動かす（可動範囲で制限し、ゆっくり補間して動かす）
- set_gripper:     グリッパーを開閉し、何かをつかんだかを返す
- go_ready / go_rest: 決まった姿勢に戻る
- reachy_*:        （--reachy を付けたときだけ）Reachy Mini の頭とアンテナで反応する

学習済みの方策は使わず、Claude が画像を見て「少し動かす → 見る」を繰り返して箱に近づく。

前提:
- SO-101 のキャリブレーション済み（lerobot-calibrate --robot.id=reachy_arm）
- 認証: この PC の Claude Code のログイン（サブスクリプションの範囲で動く。API キーは不要）。
  .env に ANTHROPIC_API_KEY を書いた場合は、そちらの従量課金が優先される
- --reachy を付けるときは、別のターミナルで reachy-mini-daemon を起動しておく

使い方:
  python python/18_so101_box_lift.py --check          # Claude を使わずに、カメラとアームの接続だけ確認（トルクはかけない）
  python python/18_so101_box_lift.py                  # 箱を持ち上げる
  python python/18_so101_box_lift.py --reachy         # Reachy Mini も一緒に反応する
  python python/18_so101_box_lift.py "赤いブロックを持ち上げて"   # 指示を変える
"""

import sys

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

import argparse
import asyncio

import cv2

from so101 import DEFAULT_TASK, ROOT, Arm, Camera, build_tools, draw_grid, open_cameras, run_agent


def check(arm: Arm, top: Camera, wrist: Camera):
    """Claude を使わずに接続だけ確認する。トルクはかけない。"""
    arm.connect_passive()
    pos = arm.read()
    print("関節角度:", ", ".join(f"{n}={v:.1f}" for n, v in pos.items()))
    print("可動範囲:", ", ".join(f"{n}=[{lo:.0f}, {hi:.0f}]" for n, (lo, hi) in arm.limits.items()))
    for cam in (top, wrist):
        path = ROOT / f"so101_{cam.name}.jpg"
        frame = cam.capture()
        cv2.imwrite(str(path), draw_grid(frame) if cam.name == "top" else frame)
        print(f"{cam.name} カメラ: {frame.shape[1]}x{frame.shape[0]} → {path.name} に保存")
    arm.bus.disconnect(disable_torque=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("task", nargs="*", help="Claude への指示（省略すると木の箱を持ち上げる）")
    parser.add_argument("--port", default="COM4", help="SO-101 のシリアルポート")
    parser.add_argument("--id", default="reachy_arm", help="lerobot-calibrate で付けた robot.id")
    parser.add_argument("--top", type=int, default=2, help="頭上カメラの OpenCV 番号")
    parser.add_argument("--wrist", type=int, default=1, help="手首カメラの OpenCV 番号")
    parser.add_argument("--reachy", action="store_true", help="Reachy Mini も一緒に反応させる（daemon の起動が必要）")
    parser.add_argument("--budget", type=float, default=3.0, help="1 回の実行の上限。API 料金に換算した目安の金額（USD）で、超えると止まる")
    parser.add_argument("--check", action="store_true", help="Claude を使わず、カメラとアームの接続だけ確認する")
    args = parser.parse_args()

    from dotenv import load_dotenv

    load_dotenv(ROOT / ".env")  # ANTHROPIC_API_KEY があればそれを使う。なければ Claude Code のログイン（サブスクリプション）

    task = " ".join(args.task) or DEFAULT_TASK
    arm = Arm(args.port, args.id)
    top, wrist = open_cameras(args.top, args.wrist)

    mini = None
    try:
        if args.check:
            check(arm, top, wrist)
            return

        if args.reachy:
            from reachy_mini import ReachyMini

            mini = ReachyMini(media_backend="no_media")

        arm.connect()
        print(f"アームに接続しました。Ctrl+C で止めると、ゆっくり休止姿勢に戻ってからトルクを切ります。\n指示: {task}")
        server = build_tools(arm, top, wrist, mini)
        try:
            asyncio.run(run_agent(task, server, args.reachy, args.budget))
        except KeyboardInterrupt:
            print("\n中断しました。")
    finally:
        arm.shutdown()
        top.close()
        wrist.close()
        if mini is not None:
            mini.__exit__(None, None, None)


if __name__ == "__main__":
    main()
