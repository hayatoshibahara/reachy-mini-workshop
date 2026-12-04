"""スクリプトが SDK を使っている部分のうち、単体では実行できないもの（PC のカメラ、実機、OpenAI API が要る）を確かめる。

.devcontainer/check.sh から呼ぶ。シミュレータ（.devcontainer/sim.sh）を、--headless なしで起動しておく。
"""

import asyncio
import json
import sys
import time
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import numpy as np

SCRIPT_DIR = Path(__file__).resolve().parent.parent / "python"
sys.path.insert(0, str(SCRIPT_DIR))

from reachy_mini import ReachyMini  # noqa: E402
from reachy_mini.vision.face_detector import FaceDetector  # noqa: E402

import common  # noqa: E402


def load_functions(path: Path, stop_at: str) -> dict:
    """スクリプトの、stop_at で始まる行より前（関数の定義まで）だけを読み込む。"""
    lines = path.read_text().splitlines(keepends=True)
    end = next(i for i, line in enumerate(lines) if line.startswith(stop_at))
    namespace = {"__name__": path.stem}
    exec(compile("".join(lines[:end]), str(path), "exec"), namespace)
    return namespace


def check(name: str, fn) -> bool:
    try:
        detail = fn()
    except Exception as e:  # noqa: BLE001
        print(f"❌ {name}: {type(e).__name__}: {e}")
        return False
    print(f"✅ {name}" + (f": {detail}" if detail else ""))
    return True


def main() -> int:
    results = []

    # 13: 顔検出（PC のカメラの代わりに真っ黒な画像を渡す）
    detector = FaceDetector()
    results.append(check("13 FaceDetector", lambda: f"顔 {len(detector.detect(np.zeros((360, 640, 3), np.uint8)))} 個"))

    with ReachyMini(media_backend="default") as mini:
        # 13: 顔の方向を向く計算と、目標の送信
        def follow():
            head = mini.look_at_world(1.0, 0.2, 0.1, perform_movement=False)
            mini.set_target(head=head, antennas=[0.2, -0.2])
            time.sleep(0.5)

        results.append(check("13 look_at_world + set_target", follow))

        # 12 / 16: ダンス・感情のモーションを Function Calling のツールとして再生する
        def move_tool():
            registry, _ = common.build_move_tool()
            name = "yes1" if "yes1" in registry else next(iter(registry))
            call = SimpleNamespace(name="play_robot_move", arguments=json.dumps({"move_name": name}), call_id="check")
            return f"{len(registry)} 個のモーション、{asyncio.run(common.run_tool_call(mini, call, registry))}"

        results.append(check("12 build_move_tool + run_tool_call", move_tool))

        # 14: 画像の (u, v) の方を向く計算（LLM が答える位置の代わりに固定の座標を使う）
        def look_at_pixel():
            if mini.media.camera.camera_specs.name != "mujoco":
                raise RuntimeError("シミュレータのカメラではない")
            fns = load_functions(SCRIPT_DIR / "14_look_at_object.py", "client = get_client()")
            w, h = mini.media.camera.resolution
            pose = fns["head_pose_toward_pixel"](mini, w * 0.7, h * 0.4)
            mini.goto_target(head=pose, duration=0.5)
            mini.goto_target(head=np.eye(4), duration=0.5)

        results.append(check("14 head_pose_toward_pixel", look_at_pixel))

        # 15: デーモンの状態と、DoA のエンドポイント（シミュレータでは値がない）
        def doa():
            status = mini.client.get_status()
            url = f"http://{mini.client.host}:{mini.client.port}/api/state/doa"
            body = urllib.request.urlopen(url, timeout=5).read().decode()
            return f"simulation_enabled={status.simulation_enabled}, doa={body}"

        results.append(check("15 get_status + /api/state/doa", doa))

        # 17: 録音しながらストリーミングで再生する（全二重の会話と同じ使い方）
        def streaming():
            mini.enable_wobbling()
            out_sr = mini.media.get_output_audio_samplerate()
            mini.media.start_recording()
            mini.media.start_playing()
            t = np.arange(out_sr) / out_sr
            mini.media.push_audio_sample((0.2 * np.sin(2 * np.pi * 440 * t)).astype(np.float32))
            n = 0
            deadline = time.monotonic() + 1.5
            while time.monotonic() < deadline:
                samples = mini.media.get_audio_sample()
                if samples is not None:
                    n += len(samples)
                time.sleep(0.02)
            mini.media.stop_recording()
            mini.media.stop_playing()
            if n == 0:
                raise RuntimeError("録音のサンプルが届かない")
            return f"{n} サンプル録音（{mini.media.get_input_audio_samplerate()} Hz）"

        results.append(check("17 push_audio_sample + get_audio_sample", streaming))

    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
