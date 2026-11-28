"""PC のカメラに映った顔を、ロボットが首を動かして目で追う（API キー不要）。

シミュレータのカメラは 3D の景色を映すので、人の顔は映らない。そこでこのスクリプトは
PC のカメラ（Web カメラ）を直接開き、SDK の顔検出（YuNet）で顔を見つけ、
「PC のカメラ ＝ ロボットの目」とみなしてその方向に頭を向ける。

使い方: python script/13_face_follow.py   （Ctrl+C で終了）
macOS では、初回に「ターミナル（または VS Code）がカメラにアクセスしようとしています」と出るので許可する。

参考: 実機や Codespaces（ブラウザのカメラをロボットのカメラとして使う設定）では、
ロボットのカメラに顔が映るので、デーモン側の顔トラッキング mini.start_head_tracking() でも同じことができる。
"""

import math
import platform
import time

import gi
import numpy as np
from reachy_mini import ReachyMini
from reachy_mini.utils import create_head_pose
from reachy_mini.vision.face_detector import FaceDetector

gi.require_version("Gst", "1.0")
gi.require_version("GstApp", "1.0")
from gi.repository import Gst, GstApp  # noqa: E402, F401  GstApp は try_pull_sample() に必要

WIDTH, HEIGHT = 640, 360
H_FOV = math.radians(60)  # PC のカメラの水平画角（だいたい 60〜70 度）
V_FOV = 2 * math.atan(math.tan(H_FOV / 2) * HEIGHT / WIDTH)
SMOOTHING = 0.3  # 0〜1。小さいほどゆっくり追う（カクつきを抑える）
LOST_SECONDS = 2.0  # 顔を見失ってから正面に戻るまでの時間


def open_webcam():
    """GStreamer で PC のカメラを開き、BGR の画像を取り出せる appsink を返す。"""
    source = "avfvideosrc" if platform.system() == "Darwin" else "autovideosrc"
    pipeline = Gst.parse_launch(
        f"{source} ! videoconvert ! videoscale "
        f"! video/x-raw,format=BGR,width={WIDTH},height={HEIGHT} "
        "! appsink name=sink drop=true max-buffers=1 sync=false"
    )
    pipeline.set_state(Gst.State.PLAYING)
    return pipeline, pipeline.get_by_name("sink")


def read_frame(appsink):
    sample = appsink.try_pull_sample(Gst.SECOND // 5)
    if sample is None:
        return None
    buf = sample.get_buffer()
    ok, info = buf.map(Gst.MapFlags.READ)
    if not ok:
        return None
    try:
        return np.frombuffer(info.data, dtype=np.uint8).reshape(HEIGHT, WIDTH, 3).copy()
    finally:
        buf.unmap(info)


def face_direction(face):
    """顔（鼻の位置）が、カメラの正面からどちらにあるかを (左方向, 上方向) で返す。

    画像の左に映った人は、ロボットから見て左にいる（カメラと人が向かい合っているため）。
    look_at_world の座標系（x 前、y 左、z 上）で、前方 1m の平面上の点として表す。
    """
    nx, ny = face.nose[0] / WIDTH, face.nose[1] / HEIGHT
    y = (0.5 - nx) * 2 * math.tan(H_FOV / 2)
    z = (0.5 - ny) * 2 * math.tan(V_FOV / 2)
    return y, z


Gst.init(None)
detector = FaceDetector()  # 初回は Hugging Face からモデルをダウンロードする
pipeline, appsink = open_webcam()

with ReachyMini(media_backend="no_media") as mini:
    mini.goto_target(head=create_head_pose(), antennas=[0, 0], duration=1.0)
    print("顔を探しています... Ctrl+C で終了します。")

    aim_y, aim_z = 0.0, 0.0
    last_seen = 0.0
    tracking = False
    try:
        while True:
            frame = read_frame(appsink)
            if frame is None:
                continue

            faces = detector.detect(frame)
            if faces:
                # いちばん大きく映っている（近い）顔を追う。bbox は (x, y, 幅, 高さ)
                face = max(faces, key=lambda f: f.bbox[2] * f.bbox[3])
                target_y, target_z = face_direction(face)
                last_seen = time.monotonic()
                if not tracking:
                    print("見つけた！")
                    tracking = True
            elif time.monotonic() - last_seen > LOST_SECONDS:
                target_y, target_z = 0.0, 0.0  # 見失ったら正面に戻る
                if tracking:
                    print("見失いました。")
                    tracking = False
            else:
                continue  # 一瞬見失っただけなら、今の向きのまま待つ

            aim_y += SMOOTHING * (target_y - aim_y)
            aim_z += SMOOTHING * (target_z - aim_z)
            head = mini.look_at_world(1.0, aim_y, aim_z, perform_movement=False)
            # 顔を見つけている間はアンテナを立てて「注目している」感じを出す
            antennas = [0.4, -0.4] if tracking else [0.0, 0.0]
            mini.set_target(head=head, antennas=antennas)
    except KeyboardInterrupt:
        print("\n終了します")
    finally:
        pipeline.set_state(Gst.State.NULL)
        mini.goto_target(head=create_head_pose(), antennas=[0, 0], duration=1.0)
