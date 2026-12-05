"""声がした方向に振り向く（音の到来方向 = Direction of Arrival, DoA）。※実機専用

Reachy Mini の頭にはマイクが 4 つ並んだマイクアレイ（ReSpeaker）が入っていて、
同じ音が各マイクに届く時間のわずかな差から、音がどの方向から来たかを推定できる。
デーモンがその値を読み続けているので、このスクリプトは REST API（/api/state/doa）で受け取り、
人が話している（speech_detected）ときだけ、その方向に頭を向ける。
頭を大きく回すと、SDK が自動で胴体も回す（automatic_body_yaw）。

角度の向き（ラジアン）: 0 = ロボットの左、π/2 = 正面（または真後ろ）、π = 右
※ マイクが一列に並ぶ向きの関係で、正面と真後ろは区別できない。

使い方: python python/15_doa.py   （Ctrl+C で終了）
シミュレータにはマイクアレイがないので動かない。実機（Lite は USB で PC に接続、Wireless はネットワーク経由）で検証する。
"""

import sys

sys.stdout.reconfigure(encoding="utf-8")

import math
import time

import requests
from reachy_mini import ReachyMini
from reachy_mini.utils import create_head_pose

POLL_INTERVAL = 0.1  # 10Hz で方向を読む
FIRST_READING_TIMEOUT = 5.0  # この秒数たっても値が来なければ、マイクアレイが使えないとみなす
SPEECH_FRAMES = 3  # 何回続けて「話している」と判定されたら振り向くか（物音で振り向かないように）
MIN_TURN = math.radians(10)  # これより小さい向きの変化では動かない（細かく揺れないように）
RETURN_AFTER = 6.0  # 声がしなくなってから正面に戻るまでの秒数

REAL_ROBOT_ONLY = (
    "このデモは実機専用です。音の方向は、実機の頭に入っているマイクアレイ（ReSpeaker）で推定するため、"
    "シミュレータや PC のマイクでは動きません。実機で検証してください。"
)


def fail(message: str):
    print(f"❌ {message}")
    sys.exit(1)


def read_doa(url: str):
    """(角度[rad], 話しているか) を返す。マイクアレイがないか、まだ値がないときは None。"""
    response = requests.get(url, timeout=2)
    response.raise_for_status()
    data = response.json()
    return None if data is None else (data["angle"], data["speech_detected"])


def wait_first_reading(url: str):
    """最初の値は、読み始めてから少し（〜100ms）遅れて届く。届くまで待つ。"""
    deadline = time.monotonic() + FIRST_READING_TIMEOUT
    while time.monotonic() < deadline:
        if read_doa(url) is not None:
            return
        time.sleep(POLL_INTERVAL)
    fail(
        "マイクアレイ（ReSpeaker）から音の方向を読めませんでした。\n"
        f"   {REAL_ROBOT_ONLY}\n"
        "   実機で動かしているのにこのエラーが出る場合は、次を確認してください。\n"
        "   - Lite: ロボットと PC が USB でつながっているか（デーモンのログに "
        "'No Reachy Mini Audio USB device found!' が出ていないか）\n"
        "   - マイクアレイのファームウェアが 2.1.0 以上か（古いと DoA が読めない）"
    )


def to_head_yaw(angle: float) -> float:
    """DoA の角度（0=左, π/2=正面, π=右）を、頭の向き（yaw, 左が正, 正面が 0）に変換する。"""
    return math.pi / 2 - angle


with ReachyMini(media_backend="no_media") as mini:
    status = mini.client.get_status()
    if status.simulation_enabled or status.mockup_sim_enabled:
        fail(f"シミュレータに接続しています。{REAL_ROBOT_ONLY}")

    doa_url = f"http://{mini.client.host}:{mini.client.port}/api/state/doa"
    try:
        wait_first_reading(doa_url)
    except requests.RequestException as e:
        fail(f"デーモンから音の方向を取得できませんでした（{e}）。\n   {REAL_ROBOT_ONLY}")

    mini.goto_target(head=create_head_pose(), antennas=[0, 0], duration=1.0)
    print("ロボットのまわりで話しかけてください。声のした方を向きます。Ctrl+C で終了します。")

    speech_count = 0
    current_yaw = 0.0
    last_speech = time.monotonic()
    try:
        while True:
            reading = read_doa(doa_url)
            time.sleep(POLL_INTERVAL)
            if reading is None:
                continue
            angle, speaking = reading

            if not speaking:
                speech_count = 0
                if current_yaw != 0.0 and time.monotonic() - last_speech > RETURN_AFTER:
                    print("静かになったので正面に戻ります")
                    mini.goto_target(head=create_head_pose(), antennas=[0, 0], duration=1.5)
                    current_yaw = 0.0
                continue

            speech_count += 1
            last_speech = time.monotonic()
            if speech_count < SPEECH_FRAMES:
                continue

            yaw = to_head_yaw(angle)
            side = "左" if yaw > 0 else "右"
            print(f"声: {math.degrees(angle):5.1f}° → {side}に {abs(math.degrees(yaw)):4.1f}° 向く")
            if abs(yaw - current_yaw) < MIN_TURN:
                continue
            # 振り向くときはアンテナを立てて「気づいた」感じを出す
            mini.goto_target(head=create_head_pose(yaw=yaw, degrees=False), antennas=[0.5, -0.5], duration=0.6)
            current_yaw = yaw
    except KeyboardInterrupt:
        print("\n終了します")
    finally:
        mini.goto_target(head=create_head_pose(), antennas=[0, 0], duration=1.0)
