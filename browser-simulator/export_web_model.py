# /// script
# requires-python = ">=3.10"
# dependencies = ["huggingface_hub", "certifi"]
# ///
"""ブラウザー版のシミュレーションが読むモデルの一式と、ダンス・エモーションの動きを model/ に書き出す。

使い方（このディレクトリで。macOS・Windows・Linux で同じ）:

    uv run export_web_model.py

reachy-mini はインストールしない。インストールすると、OS によってはシステムのライブラリ（cairo など）が要って
失敗するが、書き出しにはパッケージの中のファイルしか使わないため。PyPI の reachy-mini 1.15.1 の wheel
（Python だけでできていて、中身は zip）を取り、sha256 を確かめてから、zip のまま中のファイルを読む。
パッケージのコードは実行しない。daemon の --sim と同じファイルなので、見た目と物理がそろう。
（公式のリポジトリの STL は Git LFS のポインタで中身がないので、PyPI のパッケージから取る）

書き出すもの（model/ は git に入れない。メッシュはハードウェアの設計ファイルで CC BY-NC-SA）:

- scene.xml、reachy_mini.xml、scenes/minimal.xml: daemon の --scene empty と --scene minimal の場面
- scenes/*.xml: このディレクトリの scenes/ の場面（四目並べ、ロボット対ロボット）
- assets/: 上の XML の file="..." から読まれるメッシュとテクスチャ
- kinematics_data.json: 逆運動学の定数（AnalyticalKinematics が読むものと同じ）
- sounds/: 起動と停止の音（daemon の wake_up と goto_sleep が鳴らす WAV）
- moves/、moves.json: Pollen の Hugging Face のデータセット（Apache-2.0）のダンスとエモーション。
  SDK の RecordedMoves と同じく snapshot_download で取る。版は commit hash で固定する（main は動くので）。
  公開のデータセットなので、トークンは送らない（手元に古いトークンが残っていると 401 で失敗するため）
- manifest.json: MuJoCo の仮想ファイルシステムに書くファイルの一覧
"""

import hashlib
import json
import re
import shutil
import ssl
import tempfile
import urllib.request
import zipfile
from pathlib import Path

import certifi
from huggingface_hub import snapshot_download

HERE = Path(__file__).resolve().parent
WEB_MODEL_DIR = HERE / "model"
SCENES_DIR = HERE / "scenes"

REACHY_MINI_VERSION = "1.15.1"
WHEEL_URL = (
    "https://files.pythonhosted.org/packages/5f/f0/28e6d5ceed90a6d487fa8516d23f97a69be6be465c8ed25ad7cadb873d55/"
    "reachy_mini-1.15.1-py3-none-any.whl"
)
WHEEL_SHA256 = "b15f1a6a4d3963f1c4403792e834c495e2d9fe3c4c3b09838d5b99ce8d5e9351"

# wheel の中の場所（zip の中のパスは OS によらず / で区切る）
PACKAGE_ROOT = "reachy_mini/"
MJCF_DIR = PACKAGE_ROOT + "descriptions/reachy_mini/mjcf/"

# reachy_mini/motion/recorded_move.py の SOUND_EXTENSIONS（1.15.1）。同じ名前の音を、この順で探す
SOUND_EXTENSIONS = (".wav", ".mp3", ".ogg", ".oga", ".opus", ".flac", ".m4a", ".aac")

# daemon の --sim の場面。scene.xml は --scene empty（ロボットと床）、scenes/minimal.xml は --scene minimal
# （机、リンゴ、クロワッサン、アヒル）。ディレクトリの並びは元のまま写す（minimal.xml は ../reachy_mini.xml と ../assets を読む）
XML_FILES = ["scene.xml", "reachy_mini.xml", "scenes/minimal.xml"]

SYSTEM_SOUNDS = ["wake_up.wav", "go_sleep.wav"]

# ライブラリの名前（画面の表示と moves/ の下のディレクトリ）→ データセットと版（2026-12-02 の main）
MOVE_LIBRARIES = {
    "dances": ("pollen-robotics/reachy-mini-dances-library", "3564295e72d41c1271f46bf5540a3fcad9d5f669"),
    "emotions": ("pollen-robotics/reachy-mini-emotions-library", "1e0cb80386adcd85b79bebe2e1c4fa7959a1a3f6"),
}


def download_wheel(dest: Path) -> Path:
    """wheel を取り、sha256 が合わなければ止まる"""
    path = dest / WHEEL_URL.rsplit("/", 1)[1]
    print(f"reachy-mini {REACHY_MINI_VERSION} の wheel を取得しています...")
    # 証明書は certifi のものを使う（macOS の Python は、OS の証明書を読めないことがある）
    context = ssl.create_default_context(cafile=certifi.where())
    with urllib.request.urlopen(WHEEL_URL, context=context) as res, path.open("wb") as f:
        shutil.copyfileobj(res, f)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != WHEEL_SHA256:
        raise SystemExit(f"wheel の sha256 が合いません: {digest}（期待する値は {WHEEL_SHA256}）")
    return path


def export_moves() -> dict[str, object]:
    """ダンスとエモーションを moves/ に写し、画面の選択肢に使う一覧を返す（ページは押されたときに 1 つずつ取る）"""
    index: dict[str, object] = {}
    for library, (repo, revision) in MOVE_LIBRARIES.items():
        local = Path(snapshot_download(repo, repo_type="dataset", revision=revision, token=False))
        out = WEB_MODEL_DIR / "moves" / library
        out.mkdir(parents=True)
        moves = []
        # RecordedMoves.process と同じく、直下と data/ の下の *.json が動き
        for move_path in sorted([*local.glob("*.json"), *local.glob("data/*.json")]):
            move = json.loads(move_path.read_text(encoding="utf-8"))
            shutil.copy(move_path, out / move_path.name)
            sound = next((move_path.with_suffix(ext) for ext in SOUND_EXTENSIONS
                          if move_path.with_suffix(ext).exists()), None)
            if sound is not None:
                shutil.copy(sound, out / sound.name)
            times = move["time"]
            moves.append({
                "name": move_path.stem,
                "description": move.get("description", ""),
                # RecordedMove.duration と同じ式（len(trajectory) * dt、dt = (最後 - 最初) / len）
                "duration": len(move["set_target_data"]) * (times[-1] - times[0]) / len(times),
                "sound": sound.name if sound is not None else None,
            })
        index[library] = {"repo": repo, "revision": revision, "moves": moves}
        print(f"{library}: {len(moves)} moves, {sum(m['sound'] is not None for m in moves)} with sound")
    return index


def export_package_files(wheel: zipfile.ZipFile) -> list[str]:
    """wheel の中のモデル、逆運動学の定数、起動と停止の音を写し、manifest のファイルの一覧を返す"""

    def copy(member: str, dest: Path) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(wheel.read(member))

    manifest = []
    for name in XML_FILES:
        copy(MJCF_DIR + name, WEB_MODEL_DIR / name)
        manifest.append(name)

    # このディレクトリの場面（四目並べ、ロボット対ロボット）。読むファイル（机のメッシュとテクスチャ）は
    # minimal.xml と同じなので、下の assets の写しで足りる
    for scene in sorted(SCENES_DIR.glob("*.xml")):
        shutil.copy(scene, WEB_MODEL_DIR / "scenes" / scene.name)
        manifest.append(f"scenes/{scene.name}")

    # XML の file="..." から読まれるファイルだけを assets/ の下に写す（.part は Onshape の情報で要らない）。
    # reachy_mini.xml は STL、minimal.xml は物体の OBJ と PNG のテクスチャ（Poly Haven の素材、*.blend/ の下）
    referenced = set()
    for name in ["reachy_mini.xml", "scenes/minimal.xml"]:
        xml = wheel.read(MJCF_DIR + name).decode("utf-8")
        referenced |= set(re.findall(r'file="([^"]+\.(?:stl|obj|png))"', xml))
    for asset in sorted(referenced):
        # 衝突用のメッシュは assets/collision/coarse/ の下にある
        copy(MJCF_DIR + "assets/" + asset, WEB_MODEL_DIR / "assets" / asset)
        manifest.append(f"assets/{asset}")

    copy(PACKAGE_ROOT + "assets/kinematics_data.json", WEB_MODEL_DIR / "kinematics_data.json")

    # MuJoCo は読まないので manifest には入れず、ページが鳴らすときに取る
    for name in SYSTEM_SOUNDS:
        copy(PACKAGE_ROOT + "assets/" + name, WEB_MODEL_DIR / "sounds" / name)

    return manifest


def main() -> None:
    if WEB_MODEL_DIR.exists():
        shutil.rmtree(WEB_MODEL_DIR)
    (WEB_MODEL_DIR / "assets").mkdir(parents=True)

    with tempfile.TemporaryDirectory() as tmp:
        with zipfile.ZipFile(download_wheel(Path(tmp))) as wheel:
            manifest = export_package_files(wheel)

    (WEB_MODEL_DIR / "manifest.json").write_text(
        json.dumps({"reachy_mini": REACHY_MINI_VERSION, "files": manifest}, indent=2), encoding="utf-8", newline="\n"
    )
    (WEB_MODEL_DIR / "moves.json").write_text(
        json.dumps(export_moves(), indent=2, ensure_ascii=False), encoding="utf-8", newline="\n"
    )
    print(f"{len(manifest)} files -> {WEB_MODEL_DIR}")


if __name__ == "__main__":
    main()
