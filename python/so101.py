"""SO-101 アームを Claude（Agent SDK）に操作させるための部品。

python/18_so101_box_lift.py（コマンドで動かすデモ）と robot_arm/（Reachy Mini が声で頼むデモ）が共有する。
- Arm:          SO-101 フォロワー。可動範囲の制限、速度制限、なめらかな補間、終了時に休止姿勢へ戻す
- Camera:       OpenCV のカメラ。裏のスレッドで読み続け、頼んだ時刻より後の画像を返す
- SYSTEM_PROMPT: アームを操作する Claude への指示と、過去の実行で分かったコツ
- build_tools:  Claude に渡すツール（look, move_joints, set_gripper など）の MCP サーバーを作る
- run_agent:    Claude Agent SDK でエージェントを実行する
"""

import asyncio
import base64
import math
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent

MODEL = "claude-sonnet-5-5"
LOOP_HZ = 50  # アームに目標位置を送る頻度
MAX_SPEED_DEG_S = 40.0  # 関節の最大速度（度/秒）
MAX_STEP_DEG = 60.0  # 1 回の move_joints で 1 関節が動ける最大量（度）
LIMIT_MARGIN_DEG = 2.0  # キャリブレーションの可動範囲の端から、これだけ内側までしか動かさない
JOINTS = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll"]

DEFAULT_TASK = (
    "頭上カメラに映っている木の箱をグリッパーでつかんで、机から 5cm ほど持ち上げてください。"
    "持ち上げたら 2 秒ほどそのまま保ち、元の場所にそっと下ろして放し、最後に go_rest で休止姿勢に戻ってください。"
)


# ---------------------------------------------------------------------------
# アーム
# ---------------------------------------------------------------------------


def _locked(method):
    """アームのシリアル通信を、一度に 1 つのスレッドからだけ使うようにする。"""

    def wrapper(self, *args, **kwargs):
        with self._lock:
            return method(self, *args, **kwargs)

    wrapper.__doc__ = method.__doc__
    return wrapper


class Arm:
    """SO-101 フォロワーアーム。安全のための制限とゆっくりした補間を担当する。

    read / move / move_raw_rest はスレッドロックで守っている。作業を途中で止めたとき、
    まだ動いている move と、休止姿勢へ戻す処理が同時にシリアルを使わないようにするため。
    """

    def __init__(self, port: str, robot_id: str):
        from lerobot.robots.so_follower import SO101Follower, SO101FollowerConfig

        self.robot = SO101Follower(SO101FollowerConfig(port=port, id=robot_id))
        self.bus = self.robot.bus
        if not self.robot.calibration:
            raise RuntimeError(
                f"キャリブレーションのファイルがありません: {self.robot.calibration_fpath}\n"
                f"先に lerobot-calibrate --robot.type=so101_follower --robot.port={port} --robot.id={robot_id} を実行してください。"
            )
        self.limits = self._compute_limits()
        self.rest_pose: dict[str, float] = {}
        self.torque_on = False
        self._lock = threading.RLock()

    def _compute_limits(self) -> dict[str, tuple[float, float]]:
        """キャリブレーションの可動範囲（ステップ数）を、角度（度）の上限と下限に直す。"""
        limits = {}
        for name in JOINTS:
            cal = self.robot.calibration[name]
            mid = (cal.range_min + cal.range_max) / 2
            lo = (cal.range_min - mid) * 360 / 4095
            hi = (cal.range_max - mid) * 360 / 4095
            limits[name] = (lo + LIMIT_MARGIN_DEG, hi - LIMIT_MARGIN_DEG)
        limits["gripper"] = (0.0, 100.0)
        return limits

    def connect_passive(self):
        """トルクをかけずに接続する（--check 用）。"""
        self.bus.connect()
        if not self.bus.is_calibrated:
            raise RuntimeError("モーターの設定がキャリブレーションのファイルと一致しません。lerobot-calibrate をやり直してください。")

    def connect(self):
        """接続してトルクを入れる。入れた瞬間に跳ねないよう、目標位置をいまの位置に合わせてから入れる。"""
        self.connect_passive()
        # シリアル通信はまれにデータが化ける（Checksum error）ので、数回まで試す
        for attempt in range(1, 4):
            try:
                present = self.bus.sync_read("Present_Position", num_retry=2)
                self.rest_pose = dict(present)
                self.bus.sync_write("Goal_Position", present, num_retry=2)
                self.robot.configure()  # PID とグリッパーの電流制限を書き込み、最後にトルクを入れる
                break
            except ConnectionError as e:
                if attempt == 3:
                    raise
                print(f"[arm] 通信エラーのため再試行します（{attempt}/3）: {e}")
                time.sleep(0.2)
        self.torque_on = True

    @_locked
    def read(self) -> dict[str, float]:
        return self.bus.sync_read("Present_Position", num_retry=2)

    @_locked
    def move(self, targets: dict[str, float], duration: float | None = None) -> dict[str, Any]:
        """targets（度、グリッパーは 0〜100）へなめらかに動かす。制限した内容と結果を返す。"""
        start = self.read()
        goal = dict(start)
        notes = []
        for name, value in targets.items():
            lo, hi = self.limits[name]
            clipped = min(hi, max(lo, value))
            delta = clipped - start[name]
            if abs(delta) > MAX_STEP_DEG:
                clipped = start[name] + math.copysign(MAX_STEP_DEG, delta)
                notes.append(f"{name}: 1 回で動かせるのは {MAX_STEP_DEG:.0f}° までなので {clipped:.1f}° で止めた")
            elif clipped != value:
                notes.append(f"{name}: 可動範囲 [{lo:.1f}, {hi:.1f}] の外なので {clipped:.1f}° に制限した")
            goal[name] = clipped

        biggest = max(abs(goal[n] - start[n]) for n in goal)
        min_duration = biggest / MAX_SPEED_DEG_S
        duration = max(0.4, min_duration, duration or 0.0)

        steps = max(1, int(duration * LOOP_HZ))
        t0 = time.perf_counter()
        for i in range(1, steps + 1):
            s = i / steps
            s = s * s * s * (10 - 15 * s + 6 * s * s)  # minimum jerk（始めと終わりがなめらか）
            self.bus.sync_write("Goal_Position", {n: start[n] + (goal[n] - start[n]) * s for n in goal}, num_retry=2)
            next_t = t0 + i / LOOP_HZ
            time.sleep(max(0.0, next_t - time.perf_counter()))
        time.sleep(0.3)  # 止まるのを待つ

        actual = self.read()
        lagging = {n: round(goal[n] - actual[n], 1) for n in goal if abs(goal[n] - actual[n]) > 5.0}
        return {"goal": goal, "actual": actual, "notes": notes, "lagging": lagging, "duration": duration}

    def shutdown(self):
        """ゆっくり起動時の姿勢に戻してからトルクを切る。"""
        if not self.bus.is_connected:
            return
        try:
            if self.torque_on and self.rest_pose:
                print("\n[arm] 起動時の姿勢に戻しています…")
                self.move_raw_rest()
        finally:
            self.bus.disconnect(disable_torque=True)
            self.torque_on = False

    @_locked
    def move_raw_rest(self):
        """休止姿勢へ戻す。休止姿勢は可動範囲の端に近いことがあるので、余白の制限をかけずに送る。"""
        start = self.read()
        biggest = max(abs(self.rest_pose[n] - start[n]) for n in self.rest_pose)
        duration = max(1.0, biggest / (MAX_SPEED_DEG_S * 0.75))
        steps = int(duration * LOOP_HZ)
        for i in range(1, steps + 1):
            s = i / steps
            s = s * s * s * (10 - 15 * s + 6 * s * s)
            self.bus.sync_write(
                "Goal_Position",
                {n: start[n] + (self.rest_pose[n] - start[n]) * s for n in self.rest_pose},
                num_retry=2,
            )
            time.sleep(1 / LOOP_HZ)
        time.sleep(0.5)


# ---------------------------------------------------------------------------
# カメラ
# ---------------------------------------------------------------------------


class Camera:
    """OpenCV（Windows では DirectShow）のカメラ。2 つの使い方がある。

    常に開いておく（既定）:
        DirectShow はフレームをため込むので、撮るときに読むと動く前の古い画像が返ることがある。
        そこで裏のスレッドで読み続けて最新の 1 枚だけを持っておき、capture() では
        「呼ばれた時刻より後に届いた画像」を待って返す。1 回 約 0.1 秒。
    撮るたびに開く（on_demand=True）:
        USB の帯域が足りず、カメラを 2 台同時に開けないときに使う（Reachy Mini の実機のカメラが
        同じ USB コントローラで映像を流していると起きる）。開いて数枚読み、最後の 1 枚を返して閉じる。1 回 約 2 秒。
    """

    def __init__(self, index: int, name: str, on_demand: bool = False):
        self.index = index
        self.name = name
        self.on_demand = on_demand
        self.cap = None
        self._thread = None
        if on_demand:
            self.capture()  # 開けるかどうかだけ確かめる
            return
        self.cap = self._open()
        self._frame: np.ndarray | None = None
        self._stamp = 0.0
        self._cond = threading.Condition()
        self._running = True
        self._thread = threading.Thread(target=self._read_loop, daemon=True)
        self._thread.start()
        time.sleep(1.0)  # 自動露出が落ち着くまで待つ

    def _open(self):
        backend = cv2.CAP_DSHOW if sys.platform == "win32" else cv2.CAP_ANY
        cap = cv2.VideoCapture(self.index, backend)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        if not cap.isOpened():
            cap.release()
            raise RuntimeError(
                f"{self.name} カメラ（OpenCV 番号 {self.index}）を開けません。lerobot-find-cameras opencv で番号を確認してください。\n"
                "Reachy Mini の実機をつなぐと、そのカメラが番号に入って、ほかのカメラの番号がずれます"
                "（つながないとき: 手首 1・頭上 2、つないだとき: 手首 2・頭上 3）。"
            )
        return cap

    def _read_loop(self):
        while self._running:
            ok, frame = self.cap.read()
            if not ok or frame is None:
                time.sleep(0.01)
                continue
            with self._cond:
                self._frame, self._stamp = frame, time.monotonic()
                self._cond.notify_all()

    def capture(self, timeout: float = 2.0) -> np.ndarray:
        if self.on_demand:
            return self._capture_on_demand()
        # 呼ばれてから 0.1 秒以上あとに届いた画像を使う（読み途中だった古い画像を避ける）
        wanted = time.monotonic() + 0.1
        with self._cond:
            ok = self._cond.wait_for(lambda: self._stamp >= wanted, timeout=timeout)
            if not ok or self._frame is None:
                raise RuntimeError(f"{self.name} カメラの画像を取得できませんでした。")
            return self._frame.copy()

    def _capture_on_demand(self) -> np.ndarray:
        cap = self._open()
        try:
            frame = None
            for _ in range(8):  # 開いた直後の数枚は、暗かったり古かったりするので捨てる
                ok, f = cap.read()
                if ok and f is not None:
                    frame = f
        finally:
            cap.release()
        if frame is None:
            raise RuntimeError(f"{self.name} カメラの画像を取得できませんでした。")
        return frame

    def close(self):
        if self._thread is not None:
            self._running = False
            self._thread.join(timeout=1.0)
        if self.cap is not None:
            self.cap.release()


def open_cameras(top_index: int, wrist_index: int) -> tuple[Camera, Camera]:
    """頭上カメラと手首カメラを開く。2 台同時に開けなければ、撮るたびに開く方式に切り替える。"""
    top = Camera(top_index, "top")
    try:
        wrist = Camera(wrist_index, "wrist")
        return top, wrist
    except RuntimeError:
        top.close()
    # 1 台ずつなら開けるか確かめる。開けなければ、番号が違うので Camera のエラーをそのまま出す
    wrist = Camera(wrist_index, "wrist", on_demand=True)
    top = Camera(top_index, "top", on_demand=True)
    print(
        "[camera] 2 台同時には開けなかったので（USB の帯域不足）、撮るたびに 1 台ずつ開きます（1 回 約 2 秒）。\n"
        "         速くするには、カメラか Reachy Mini を、別の USB コントローラのポートに挿し替えてください。"
    )
    return top, wrist


def draw_grid(frame: np.ndarray, step: int = 80) -> np.ndarray:
    """位置を言葉で伝えやすいよう、薄いグリッドと座標を描き込む。"""
    out = frame.copy()
    h, w = out.shape[:2]
    for x in range(step, w, step):
        cv2.line(out, (x, 0), (x, h), (255, 255, 255), 1)
        cv2.putText(out, str(x), (x + 2, 12), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (255, 255, 255), 1)
    for y in range(step, h, step):
        cv2.line(out, (0, y), (w, y), (255, 255, 255), 1)
        cv2.putText(out, str(y), (2, y - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (255, 255, 255), 1)
    return cv2.addWeighted(out, 0.35, frame, 0.65, 0)


def to_image_block(frame: np.ndarray) -> dict[str, str]:
    ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
    assert ok
    return {"type": "image", "data": base64.b64encode(buf.tobytes()).decode("ascii"), "mimeType": "image/jpeg"}


# ---------------------------------------------------------------------------
# Claude に渡すツール
# ---------------------------------------------------------------------------

SYSTEM_PROMPT = """\
あなたは机の上の SO-101 ロボットアーム（5 軸 + グリッパー）を、カメラ画像だけを頼りに操作するエージェントです。
学習済みの動きはありません。「少し動かす → カメラで確かめる」を繰り返して、目標の物に近づいてください。

# カメラ
- 頭上カメラ (top): 机全体を真上から斜めに見下ろす。アーム、ノート PC、Reachy Mini（白い卓上ロボット）が映る。
  位置を言いやすいよう、80px ごとに薄いグリッドと座標を描き込んである。
- 手首カメラ (wrist): グリッパーの付け根に付いていて、グリッパーの先端（白い 2 本の爪）とその先を映す。
  物がグリッパーの爪の間の中央に来て、大きく映っていれば、つかめる距離。

# 関節（単位は度、グリッパーだけ 0〜100）
すべて 0° がキャリブレーションのときの中間姿勢です（上腕がほぼ真上、前腕が前へ水平、手首はまっすぐ）。
- shoulder_pan: 台座ごと左右に旋回する
- shoulder_lift: 上腕を前後に倒す。起動時の休止姿勢では約 -105°（後ろに倒れて折りたたまれている）
- elbow_flex: 肘の曲げ。休止姿勢では約 +97°（前腕を折りたたんでいる）
- wrist_flex: 手首を上下に曲げる。休止姿勢では約 +78°
- wrist_roll: 手首をひねる（グリッパーの向きを回す）
- gripper: 0 がほぼ閉じ、100 が全開

# 過去の実行で確かめたこと（2026-12-13、台座の右手前にあった 4cm 角の木の箱をつかんで持ち上げられた）
物の位置が変わると角度も変わるので、ここの数値は出発点の目安として使い、必ずカメラで確かめながら調整してください。
- shoulder_pan: プラスで、頭上カメラの画像の右側（台座の右手前）へ旋回する。左へ 15° 振ると、手首カメラの中で物は右上へ動いた。
- 手首を下向きにする: lift -22, elbow 10 のとき、wrist_flex 約 92° で爪がほぼ真下を向いた。
- wrist_roll を -86〜-90° にすると、爪が左右に開き、箱を横からはさみやすい。
- 爪先を真下に向けたまま机へ下げる: lift +4, elbow +5, wrist_flex -8（相対）で約 2cm 下がった。この組み合わせを 1 回ずつ確かめながら繰り返す。
- shoulder_lift と elbow_flex を同じ向きに少し動かしても、手首の角度と打ち消し合って、ほとんど動かないことがある。
  そのときは wrist_flex を単独で 10° ほど動かして、効き方を確かめる。
- つかめた姿勢（目安）: shoulder_pan 約 26, shoulder_lift 約 -33, elbow_flex 約 75〜84, wrist_flex 約 21〜26, wrist_roll 約 -90。
  上の位置から、爪を全開（100）にして少しずつ下げ、固定爪が箱の側面のすぐ外に来たところで閉じた。
- 1 回目に閉じたときは当たりが浅かった。もう一度 set_gripper(0) で閉じ直すと、両方の爪が側面にしっかり当たった
  （箱をはさむと gripper は 0 まで閉じきらず、20〜40 で止まる）。
- 持ち上げる: elbow_flex -10〜-12, wrist_flex +8〜+10（相対）を、duration_s=2 でゆっくり動かした。
  手首カメラの中で箱の位置と大きさが変わらなければ、一緒に持ち上がっている。
- 放したあとは、箱を引っかけないよう、来た経路を逆にたどって上へ抜けてから go_rest する。
- はさむときに箱が爪に沿ってずれ、置き直した位置が約 2cm ずれ、向きが 30° ほど回った。
  ずれを減らすには、閉じる前に爪の間の中央に箱が来るよう、pan と wrist_roll を合わせる。
- そのときは 72 ターンかかった（ただし、当時は動いた直後の画像が古くて撮り直しが多かった。いまは直してある）。

まだ確かめていない関節の向きは、最初に 1 関節ずつ 10〜15° だけ動かし、カメラで確かめてから大きく動かしてください。
確かめた向きは、短くメモとして書き残しながら進めてください。

# ツールの使い方
- move_joints は指定した関節だけを動かします。relative=true で現在値からの差分、false で絶対角度です。
  可動範囲外や、1 回 60° を超える量は自動で制限されます。結果の lagging は、目標に届かなかった関節です
  （机や物に当たっている可能性があるので、その方向へさらに押し込まないこと）。
- move_joints と set_gripper は、動いた後のカメラ画像も一緒に返します。画像が要らないときは capture=false。
- set_gripper で閉じたとき、grasped=true なら爪の間に何かをはさんでいます。
- 迷ったら go_ready（全関節 0°）で見通しの良い姿勢に戻ってやり直せます。

# 安全
- 机に強く押し付けない。グリッパーを机の面に近づけるときは 5° 刻みで、画像を見ながら下げる。
- 人の手や Reachy Mini、ノート PC にぶつかりそうなら止めて、別の経路を考える。
- 30 回試してもうまくいかないときは、無理をせず go_rest で休止姿勢に戻り、何が難しかったかを報告する。

途中経過は、何を見て、次に何をするかを 1〜2 文の日本語で短く書いてください。最後に結果を日本語で報告してください。
"""


def build_tools(
    arm: Arm,
    top: Camera,
    wrist: Camera,
    mini=None,
    on_event: Callable[[str, dict[str, Any]], None] | None = None,
):
    """Claude に渡すツールの MCP サーバーを作る。

    mini を渡すと、Reachy Mini を動かすツール（reachy_look, reachy_express）も加える。
    on_event を渡すと、ツールの出来事を ("grasp", {"grasped": bool}) のように知らせる
    （Reachy Mini の会話アプリが、つかめた瞬間に喜ぶのに使う）。
    """
    from claude_agent_sdk import ToolAnnotations, create_sdk_mcp_server, tool

    lock = asyncio.Lock()  # アームとカメラは一度に 1 つのツールからだけ使う

    def emit(kind: str, **data):
        if on_event is not None:
            try:
                on_event(kind, data)
            except Exception as e:  # 知らせる側の失敗で、アームの作業を止めない
                print(f"[so101] on_event でエラー: {e}")

    def snapshot_blocks() -> list[dict]:
        return [
            {"type": "text", "text": "頭上カメラ (top):"},
            to_image_block(draw_grid(top.capture())),
            {"type": "text", "text": "手首カメラ (wrist):"},
            to_image_block(wrist.capture()),
        ]

    def fmt_state(pos: dict[str, float]) -> str:
        return ", ".join(f"{n}={pos[n]:.1f}" for n in JOINTS + ["gripper"])

    def text(t: str) -> dict:
        return {"type": "text", "text": t}

    @tool(
        "look",
        "頭上カメラと手首カメラの画像を 1 枚ずつ撮って見る。",
        {"type": "object", "properties": {}, "required": []},
        annotations=ToolAnnotations(readOnlyHint=True),
    )
    async def look(args: dict[str, Any]) -> dict[str, Any]:
        async with lock:
            blocks = await asyncio.to_thread(snapshot_blocks)
        return {"content": blocks}

    @tool(
        "get_arm_state",
        "関節角度（度）とグリッパーの開き具合（0〜100）、各関節の可動範囲を読む。",
        {"type": "object", "properties": {}, "required": []},
        annotations=ToolAnnotations(readOnlyHint=True),
    )
    async def get_arm_state(args: dict[str, Any]) -> dict[str, Any]:
        async with lock:
            pos = await asyncio.to_thread(arm.read)
        limits = ", ".join(f"{n}=[{lo:.0f}, {hi:.0f}]" for n, (lo, hi) in arm.limits.items())
        return {"content": [text(f"現在値: {fmt_state(pos)}\n可動範囲: {limits}")]}

    joint_props = {
        name: {"type": "number", "description": f"{name} の目標（度）。relative=true なら差分。"} for name in JOINTS
    }

    @tool(
        "move_joints",
        "指定した関節だけを、ゆっくり目標角度まで動かす。動いた後の関節角度とカメラ画像を返す。",
        {
            "type": "object",
            "properties": {
                **joint_props,
                "relative": {"type": "boolean", "description": "true なら現在値からの差分として扱う（既定 true）"},
                "duration_s": {"type": "number", "description": "かける時間（秒）。省略すると速度制限から自動で決める"},
                "capture": {"type": "boolean", "description": "動いた後にカメラ画像を返すか（既定 true）"},
            },
            "required": [],
        },
    )
    async def move_joints(args: dict[str, Any]) -> dict[str, Any]:
        relative = args.get("relative", True)
        async with lock:
            current = await asyncio.to_thread(arm.read)
            targets = {
                n: (current[n] + float(args[n]) if relative else float(args[n])) for n in JOINTS if n in args
            }
            if not targets:
                return {"content": [text("動かす関節が指定されていません。")], "is_error": True}
            result = await asyncio.to_thread(arm.move, targets, args.get("duration_s"))
            blocks = [text(_move_report(result))]
            if args.get("capture", True):
                blocks += await asyncio.to_thread(snapshot_blocks)
        return {"content": blocks}

    def _move_report(result: dict[str, Any]) -> str:
        lines = [f"現在値: {fmt_state(result['actual'])}"]
        lines += result["notes"]
        if result["lagging"]:
            lines.append(f"目標に届かなかった関節（目標 - 実際）: {result['lagging']}  ※何かに当たっている可能性")
        return "\n".join(lines)

    @tool(
        "set_gripper",
        "グリッパーを開閉する（0=ほぼ閉じ、100=全開）。閉じたときは、何かをはさんだかを grasped で返す。",
        {
            "type": "object",
            "properties": {
                "opening": {"type": "number", "description": "0〜100"},
                "capture": {"type": "boolean", "description": "動いた後にカメラ画像を返すか（既定 true）"},
            },
            "required": ["opening"],
        },
    )
    async def set_gripper(args: dict[str, Any]) -> dict[str, Any]:
        opening = float(args["opening"])
        async with lock:
            result = await asyncio.to_thread(arm.move, {"gripper": opening}, 0.8)
            actual = result["actual"]["gripper"]
            # 閉じる指令なのに、目標より 8 以上開いたままなら何かをはさんでいる
            grasped = opening < 30 and actual - opening > 8
            emit("grasp" if opening < 30 else "release", grasped=grasped, opening=actual)
            blocks = [text(f"gripper: 目標 {opening:.0f} → 実際 {actual:.1f}, grasped={str(grasped).lower()}")]
            if args.get("capture", True):
                blocks += await asyncio.to_thread(snapshot_blocks)
        return {"content": blocks}

    @tool(
        "go_ready",
        "全関節 0°（上腕が真上、前腕が前へ水平）の見通しの良い姿勢へ移る。グリッパーの開き具合は変えない。",
        {"type": "object", "properties": {}, "required": []},
    )
    async def go_ready(args: dict[str, Any]) -> dict[str, Any]:
        async with lock:
            # 休止姿勢からだと 1 回 60° の制限にかかるので、届くまで最大 3 回に分けて動かす
            for _ in range(3):
                result = await asyncio.to_thread(arm.move, {n: 0.0 for n in JOINTS})
                if all(abs(result["actual"][n]) < 3 for n in JOINTS):
                    break
            blocks = [text(_move_report(result))] + await asyncio.to_thread(snapshot_blocks)
        return {"content": blocks}

    @tool(
        "go_rest",
        "起動したときの休止姿勢（折りたたんだ姿勢）へ戻る。作業の最後に使う。",
        {"type": "object", "properties": {}, "required": []},
    )
    async def go_rest(args: dict[str, Any]) -> dict[str, Any]:
        async with lock:
            await asyncio.to_thread(arm.move_raw_rest)
            pos = await asyncio.to_thread(arm.read)
        emit("rest")
        return {"content": [text(f"休止姿勢に戻りました。現在値: {fmt_state(pos)}")]}

    tools = [look, get_arm_state, move_joints, set_gripper, go_ready, go_rest]

    if mini is not None:
        from reachy_mini.utils import create_head_pose

        @tool(
            "reachy_look",
            "Reachy Mini の頭を向ける。yaw は左右（左が正）、pitch は上下（下が正）、どちらも度。",
            {
                "type": "object",
                "properties": {
                    "yaw_deg": {"type": "number", "description": "-60〜60"},
                    "pitch_deg": {"type": "number", "description": "-25〜25"},
                },
                "required": ["yaw_deg", "pitch_deg"],
            },
        )
        async def reachy_look(args: dict[str, Any]) -> dict[str, Any]:
            yaw = max(-60.0, min(60.0, float(args["yaw_deg"])))
            pitch = max(-25.0, min(25.0, float(args["pitch_deg"])))
            pose = create_head_pose(yaw=yaw, pitch=pitch, degrees=True)
            await asyncio.to_thread(mini.goto_target, head=pose, duration=0.8)
            return {"content": [text(f"Reachy Mini の頭を yaw={yaw:.0f}°, pitch={pitch:.0f}° に向けました。")]}

        @tool(
            "reachy_express",
            "Reachy Mini のアンテナと頭で気持ちを表す。作業の節目（開始、つかめた、持ち上げた、失敗）で使う。",
            {
                "type": "object",
                "properties": {"emotion": {"type": "string", "enum": ["thinking", "happy", "sad", "cheer"]}},
                "required": ["emotion"],
            },
        )
        async def reachy_express(args: dict[str, Any]) -> dict[str, Any]:
            emotion = args["emotion"]
            await asyncio.to_thread(_express, mini, emotion)
            return {"content": [text(f"Reachy Mini が {emotion} を表しました。")]}

        tools += [reachy_look, reachy_express]

    return create_sdk_mcp_server(name="arm", version="1.0.0", tools=tools)


def _express(mini, emotion: str):
    if emotion == "thinking":
        mini.goto_target(antennas=[0.4, 0.9], duration=0.5)
    elif emotion == "sad":
        mini.goto_target(antennas=[-1.2, 1.2], duration=0.8)
    else:  # happy / cheer: アンテナをぱたぱた
        for _ in range(3 if emotion == "cheer" else 2):
            mini.goto_target(antennas=[0.7, -0.7], duration=0.2)
            mini.goto_target(antennas=[-0.7, 0.7], duration=0.2)
        mini.goto_target(antennas=[0, 0], duration=0.3)


# ---------------------------------------------------------------------------
# エージェントの実行
# ---------------------------------------------------------------------------


async def run_agent(
    task: str,
    server,
    with_reachy: bool,
    max_budget_usd: float,
    on_text: Callable[[str], None] | None = None,
    on_tool: Callable[[str, dict[str, Any]], None] | None = None,
    quiet: bool = False,
) -> dict[str, Any]:
    """Claude Agent SDK でアームのエージェントを最後まで実行し、結果を返す。

    on_text には Claude の途中経過の文章が、on_tool には呼んだツールの名前と引数が届く。
    quiet=True なら画面に表示しない（呼び出し側が表示する）。
    """
    from claude_agent_sdk import (
        AssistantMessage,
        ClaudeAgentOptions,
        ResultMessage,
        TextBlock,
        ToolUseBlock,
        query,
    )

    system_prompt = SYSTEM_PROMPT
    if with_reachy:
        system_prompt += (
            "\n# Reachy Mini\n頭上カメラに映っている白い卓上ロボットが Reachy Mini です。あなたの相棒として、"
            "作業の最初に reachy_look でアームの方を向かせ、節目で reachy_express を使って気持ちを表してください。\n"
        )

    options = ClaudeAgentOptions(
        model=MODEL,
        system_prompt=system_prompt,
        tools=[],  # Claude Code 組み込みのツール（ファイル操作やシェル）は渡さない
        mcp_servers={"arm": server},
        allowed_tools=["mcp__arm__*"],
        setting_sources=[],  # ユーザーやプロジェクトの Claude Code 設定を読み込まない
        effort="medium",
        max_turns=120,
        max_budget_usd=max_budget_usd,
        cwd=str(ROOT),
        env={"ENABLE_TOOL_SEARCH": "false"},  # ツールが少ないので、最初から全部見せる
    )

    outcome: dict[str, Any] = {"subtype": "unknown", "result": "", "turns": 0, "cost": None}
    async for message in query(prompt=task, options=options):
        if isinstance(message, AssistantMessage):
            for block in message.content:
                if isinstance(block, TextBlock) and block.text.strip():
                    if not quiet:
                        print(f"\n🤖 {block.text.strip()}")
                    if on_text is not None:
                        on_text(block.text.strip())
                elif isinstance(block, ToolUseBlock):
                    name = block.name.removeprefix("mcp__arm__")
                    if not quiet:
                        params = ", ".join(f"{k}={v}" for k, v in block.input.items())
                        print(f"  🔧 {name}({params})")
                    if on_tool is not None:
                        on_tool(name, dict(block.input))
        elif isinstance(message, ResultMessage):
            outcome = {
                "subtype": message.subtype,
                "result": message.result or "",
                "turns": message.num_turns,
                "cost": message.total_cost_usd,
            }
            if not quiet:
                cost = f"${message.total_cost_usd:.3f}" if message.total_cost_usd is not None else "不明"
                print(f"\n=== 終了: {message.subtype}（ターン数 {message.num_turns}、API 料金換算の目安 {cost}）===")
    return outcome
