"""「アヒルを見て」と頼むと、カメラ画像から LLM が物の位置を探し、ロボットがそちらを向く。

シミュレータの minimal シーンには、りんご・アヒル・クロワッサンが置いてある。
ロボットの頭のカメラ（シミュレータ内の視点）で撮影し、LLM に「その物は画像のどこにあるか」を
0〜1 の座標で答えさせ、その画素の方向に頭を向ける（mini.look_at_image() と同じ計算）。
LLM が答える位置はずれることがあるので、向いたあとにもう一度撮って位置を確かめ、
画像の中央に来るまで（最大 MAX_ROUNDS 回）向きを直す。

使い方: python script/14_look_at_object.py [指示]   （指示を省略すると、入力を待つ）
  例: python script/14_look_at_object.py アヒルを見て

シミュレータのカメラを使うので、ローカルでは mjpython でシミュレータを（--headless なしで）起動しておく。
Codespaces では README の手順で REACHY_MINI_CAMERA=sim にして起動し直す。
"""

import base64
import json
import math
import sys
from io import BytesIO

import numpy as np
from PIL import Image, ImageDraw
from reachy_mini import ReachyMini
from reachy_mini.utils import create_head_pose
from reachy_mini.vision.look_at import look_at_image_pose

from common import ROOT, get_client, get_frame

# 画像の中の位置を答える精度はモデルで大きく違う。シミュレータの画像で試したときの誤差（画像の幅に対する割合）は
# gpt-5-nano: 0.07〜0.16、gpt-5.4-nano: 0.09〜0.17、gpt-5.6-luna: 0.01 前後。小さいモデルに変えて比べてみるのも面白い
LOCATE_MODEL = "gpt-5.6-luna"
MAX_ROUNDS = 3
CENTER_TOLERANCE = 0.08  # 画像の中央から ±8% 以内なら「見ている」とみなす（LLM の位置の誤差もこのくらい）
DEBUG_IMAGE = ROOT / "look_target.jpg"
SIM_FOVY = 80  # シミュレータの eye_camera の縦の画角（度）

LOCATE_INSTRUCTIONS = """\
あなたはロボットの目です。カメラ画像とユーザーの指示を受け取り、指示された物が画像のどこにあるかを答えます。
- target: 指示された物の名前（例: アヒル）
- found: 画像にその物が写っていれば true
- x, y: その物の中心の位置。画像の左上を (0, 0)、右下を (1, 1) とした割合で答える
- message: ユーザーへの短い一言（見つからないときは、代わりに何が見えるかを伝える）
"""

LOCATE_SCHEMA = {
    "type": "object",
    "properties": {
        "target": {"type": "string"},
        "found": {"type": "boolean"},
        "x": {"type": "number"},
        "y": {"type": "number"},
        "message": {"type": "string"},
    },
    "required": ["target", "found", "x", "y", "message"],
    "additionalProperties": False,
}


def to_data_url(frame) -> str:
    buf = BytesIO()
    Image.fromarray(frame[:, :, ::-1]).save(buf, format="JPEG")  # BGR -> RGB
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def locate(client, frame, instruction: str) -> dict:
    """カメラ画像の中から、指示された物の位置を LLM に答えさせる。"""
    response = client.responses.create(
        model=LOCATE_MODEL,
        instructions=LOCATE_INSTRUCTIONS,
        input=[
            {
                "role": "user",
                "content": [
                    {"type": "input_text", "text": instruction},
                    {"type": "input_image", "image_url": to_data_url(frame), "detail": "high"},
                ],
            }
        ],
        # Structured Outputs: 決めた形の JSON で必ず答えさせる
        text={"format": {"type": "json_schema", "name": "located_object", "schema": LOCATE_SCHEMA, "strict": True}},
    )
    return json.loads(response.output_text)


def save_debug_image(frame, result: dict):
    """LLM が答えた位置に印を付けて保存する（どれくらいずれているかを目で確かめる用）。"""
    image = Image.fromarray(frame[:, :, ::-1])
    h, w = frame.shape[:2]
    u, v = result["x"] * w, result["y"] * h
    draw = ImageDraw.Draw(image)
    draw.ellipse([u - 20, v - 20, u + 20, v + 20], outline=(255, 0, 0), width=4)
    draw.line([w / 2 - 15, h / 2, w / 2 + 15, h / 2], fill=(0, 255, 0), width=2)  # 画像の中央
    draw.line([w / 2, h / 2 - 15, w / 2, h / 2 + 15], fill=(0, 255, 0), width=2)
    image.save(DEBUG_IMAGE)


def camera_matrix(mini):
    """カメラの内部パラメータ（焦点距離と画像の中心）を返す。

    SDK のシミュレータ用の値（MujocoCameraSpecs.K）は画角 約 53 度として計算されているが、
    MuJoCo の eye_camera は縦の画角 80 度で描画している（reachy_mini.xml の fovy="80"）。
    そのまま mini.look_at_image() を使うと、毎回必要な角度の 6 割ほどしか回らないので、
    シミュレータのときは fovy から計算し直す。実機では SDK の値（キャリブレーション済み）を使う。
    """
    camera = mini.media.camera
    if camera.camera_specs.name != "mujoco":
        return camera.K, camera.D
    w, h = camera.resolution
    f = (h / 2) / math.tan(math.radians(SIM_FOVY) / 2)
    return np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]]), np.zeros(5)


def head_pose_toward_pixel(mini, u: float, v: float):
    """画像の (u, v) の方向を向く頭の姿勢を返す（mini.look_at_image() と同じ計算を、正しい画角で行う）。

    向きは左右（yaw）と上下（pitch）だけで表し、首を傾けない（ロールなし）ので、地平線が水平のまま保たれる。
    """
    K, D = camera_matrix(mini)
    pose = look_at_image_pose(u, v, K, D, mini.get_current_head_pose(), mini.T_head_cam)
    dx, dy, dz = pose[:3, 0]  # 頭の正面（x 軸）の向き
    yaw = math.atan2(dy, dx)  # 左が正
    pitch = math.atan2(-dz, math.hypot(dx, dy))  # 下が正
    return create_head_pose(pitch=pitch, yaw=yaw, degrees=False)


def look_at(mini, client, instruction: str):
    for round_ in range(1, MAX_ROUNDS + 1):
        frame = get_frame(mini)
        if frame is None:
            print("❌ カメラ画像を取得できませんでした")
            return

        result = locate(client, frame, instruction)
        save_debug_image(frame, result)
        if not result["found"]:
            print(f"Reachy Mini: {result['message']}")
            return

        x, y = result["x"], result["y"]
        print(f"  [{round_} 回目] {result['target']} の位置: x={x:.2f}, y={y:.2f}（印を付けた画像: {DEBUG_IMAGE.name}）")
        if abs(x - 0.5) < CENTER_TOLERANCE and abs(y - 0.5) < CENTER_TOLERANCE:
            break  # もう画像の中央に見えている

        h, w = frame.shape[:2]
        mini.goto_target(head=head_pose_toward_pixel(mini, x * w, y * h), duration=1.0)

    print(f"Reachy Mini: {result['message']}")


client = get_client()
instruction = " ".join(sys.argv[1:])

with ReachyMini(media_backend="default") as mini:
    if instruction:
        look_at(mini, client, instruction)
    else:
        print("見てほしい物を指示してください（例: アヒルを見て / りんごはどこ？）。空のまま Enter で終了。")
        while instruction := input("\n> ").strip():
            look_at(mini, client, instruction)
        mini.goto_target(head=create_head_pose(), duration=1.0)
