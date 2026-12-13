# reachy-mini-workshop

Reachy Mini のワークショップ用リポジトリ。Python のスクリプトは `python/`（`01`〜`18`）、共通の部品は `python/common.py`。
Reachy Mini SDK はサブモジュール `reachy_mini/`（v1.15.1）。

## 環境（Windows、日本語ロケール）

- 仮想環境はリポジトリ直下の `.reachy_mini_env`（uv、Python 3.12）。パッケージは `uv pip install --python .reachy_mini_env/Scripts/python.exe ...` で入れる。
- コンソールは cp932。スクリプトは冒頭で stdout/stderr を UTF-8 にし直している。lerobot の CLI を動かすときは `PYTHONUTF8=1` を付ける。
- シミュレータは別のターミナルで `reachy-mini-daemon --sim --scene minimal`。

## SO-101 アーム（lerobot）

Claude Agent SDK と Sonnet（`claude-sonnet-5-5`）で、カメラを見ながら SO-101 に物をつかませる。
- `python/so101.py`: 共有の部品（Arm、Camera、Claude に渡すツール、`SYSTEM_PROMPT`、`run_agent`）
- `python/18_so101_box_lift.py`: コマンドで動かすデモ（`--check` はトルクなしの接続確認）
- `robot_arm/assistant.py`: Reachy Mini（gpt-live-1.1）と話して、ツールとしてアームに頼むデモ。english_teacher の body.py を使う
アームを操作するコツは `python/so101.py` の `SYSTEM_PROMPT` にまとめてある。実行してうまくいったことや失敗したことが分かったら、そこへ追記する。

ハードウェア（2026-12-13 時点）:
- `lerobot[feetech]` 0.7.1 と `claude-agent-sdk` を `.reachy_mini_env` に入れてある。
- SO-101 フォロワーは COM4（CH343 の USB シリアル、シリアル番号 5AB9067409）。STS3215 サーボが ID 1〜6、1Mbps。
- Reachy Mini の実機も CH343 で、COM3（シリアル番号 5B7B010648）。SO-101 と見分けがつかず、デーモンの自動検出が
  「Multiple Reachy Mini serial ports found」で止まるので、`reachy-mini-daemon --serialport COM3` のように指定して起動する。
  COM 番号は挿し直すと変わることがある。どちらがどちらかは `Get-PnpDevice -PresentOnly -Class Ports` のシリアル番号で確かめる。
- キャリブレーションは `--robot.id=reachy_arm`。lerobot 0.7 からは `~/.cache/huggingface/lerobot/calibration/robots/so_follower/reachy_arm.json` に保存される（`so101_follower/` ではない）。
- カメラ（OpenCV の番号、DirectShow、640x480）:
  - Reachy Mini の実機をつないでいないとき: 0 = ノート PC の内蔵カメラ（使わない）、1 = 手首カメラ、2 = 頭上カメラ（18 番の既定）
  - Reachy Mini の実機をつないだとき: 1 = Reachy Mini のカメラ（デーモンが使うので開けない）、2 = 手首カメラ、3 = 頭上カメラ（robot_arm の既定）
  手首と頭上は同じ型番の Innomaker なので、挿し直すと入れ替わることがある。`lerobot-find-cameras opencv` の画像で確かめる
  （手首カメラにはグリッパーの白い爪が映り、頭上カメラには机全体が映る）。
- Reachy Mini の実機をつなぐと、デーモンがそのカメラの映像を流し続けるため、USB の帯域が足りなくなり、カメラを 2 台同時に開けない
  （2026-12-13 時点では、全カメラが同じ USB コントローラにつながっていた）。`so101.open_cameras` は、そのとき自動で
  「撮るたびに 1 台ずつ開く」方式（1 回 約 2 秒）に切り替える。速くするには、カメラか Reachy Mini を別の USB コントローラへ挿し替える。
- 認証: `.env` に `ANTHROPIC_API_KEY` は無い。Agent SDK は、この PC の Claude Code のログイン（サブスクリプション）で動く。

lerobot を直接使うときの注意:
- 角度モード（`use_degrees=True`）は、キャリブレーションの可動範囲の外への指令を止めない。範囲内への制限は自分のコードで行う。
- トルクを入れる前に `Goal_Position` をいまの位置に合わせる。そうしないと、前の目標へ跳ねることがある。
- シリアル通信で、まれに `Checksum error` が出る。`num_retry` を付けるか、再試行する。
- 休止姿勢は、だいたい shoulder_pan 0.8, shoulder_lift -104.7, elbow_flex 97.2, wrist_flex 78, wrist_roll -83.8, gripper 1.3。shoulder_lift と elbow_flex は可動範囲の端に近い。
- 実機のアームを動かす前に、ユーザーがそばで見ていることを確かめる。`--check` はトルクをかけずに接続だけ確認する。
