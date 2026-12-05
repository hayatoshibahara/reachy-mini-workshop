---
marp: true
theme: default
paginate: true
size: 16:9
lang: ja
title: Reachy Mini ワークショップ
style: |
  section {
    font-family: "Hiragino Sans", "Noto Sans JP", "Yu Gothic", sans-serif;
    font-size: 26px;
    padding: 56px 72px;
    color: #1f2933;
  }
  h1 { font-size: 44px; color: #0b3d63; }
  h2 { font-size: 34px; color: #0b3d63; border-bottom: 3px solid #f0a500; padding-bottom: 6px; }
  h3 { font-size: 26px; color: #0b3d63; margin-bottom: 4px; }
  code { font-size: 0.85em; }
  pre { font-size: 18px; line-height: 1.45; }
  table { font-size: 21px; }
  th { background: #0b3d63; color: #fff; }
  strong { color: #b35c00; }
  .small { font-size: 20px; color: #52606d; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; }
  .steps { display: grid; grid-template-columns: repeat(4, 1fr); gap: 18px; margin-top: 28px; }
  .step { border-top: 6px solid #f0a500; background: #f0f4f8; border-radius: 10px; padding: 18px 18px 22px; }
  .step .num { font-size: 40px; font-weight: bold; color: #f0a500; line-height: 1; }
  .step .title { font-size: 28px; font-weight: bold; color: #0b3d63; margin: 8px 0 10px; }
  .step .body { font-size: 20px; line-height: 1.55; }
  .days { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; margin-top: 20px; }
  .day { border-left: 8px solid #0b3d63; background: #f0f4f8; border-radius: 8px; padding: 16px 24px; }
  .day .date { font-size: 22px; color: #b35c00; font-weight: bold; }
  .day .title { font-size: 30px; font-weight: bold; color: #0b3d63; margin: 4px 0 8px; }
  .day ul { margin: 0; padding-left: 1.1em; font-size: 22px; }
  .flow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 14px 0; }
  .box { border: 2px solid #0b3d63; border-radius: 10px; padding: 8px 14px; background: #f0f4f8; font-size: 21px; text-align: center; line-height: 1.3; }
  .box.accent { border-color: #f0a500; background: #fff7e6; }
  .box .sub { display: block; font-size: 15px; color: #52606d; }
  .arrow { color: #f0a500; font-size: 26px; font-weight: bold; }
  .note { font-size: 18px; color: #52606d; margin-left: 6px; }
  .corner { position: absolute; right: 64px; bottom: 56px; }
  section.lead { justify-content: center; text-align: left; }
  section.lead h1 { font-size: 56px; }
  section.chapter { background: #0b3d63; color: #fff; justify-content: center; }
  section.chapter h1 { color: #fff; font-size: 50px; }
  section.chapter p { color: #d9e2ec; }
  footer { color: #9aa5b1; }
footer: Reachy Mini ワークショップ
---

<!-- _class: lead -->
<!-- _paginate: false -->
<!-- _footer: "" -->

# Reachy Mini ワークショップ

シミュレータと実機で「見て・聞いて・話して・動く」ロボットを作る

---

## 2 日間の流れ

<div class="days">
<div class="day">
<div class="date">Day 1　12/6（日）</div>
<div class="title">Reachy Mini を動かす</div>
<ul>
<li>Reachy Mini の開発環境をインストール</li>
<li>スクリプトをシミュレータで動かして検証</li>
<li>実機でテスト（実機は 1 台のみ）</li>
</ul>
</div>
<div class="day">
<div class="date">Day 2　12/13（日）</div>
<div class="title">オリジナルのエージェントを作る</div>
<ul>
<li>スクリプトをお手本に、エージェントで機能を足す</li>
<li>シミュレータと実機で試す</li>
<li>作ったものを発表する</li>
</ul>
</div>
</div>

---

## ゴール

- 自分の PC で **Reachy Mini のシミュレータ**を動かせる
- スクリプトを動かしながら、ロボットを動かす・聞く・話す・見るしくみが分かる
- 同じスクリプトが**実機**でも動くことを確かめる
- **コーディングエージェント**と一緒に、自分だけのロボットのエージェントを作って発表する

---

## Reachy Mini とは

- 人とロボットのやり取りのために作られた、表情豊かな**オープンソースの卓上ロボット**
- Pollen Robotics が開発（2025 年に Hugging Face が買収）
- 頭（6 自由度）・胴体の回転・2 本のアンテナを動かせる
- カメラ・マイク（4 つのマイクを並べたマイクアレイ）・スピーカーを内蔵

| | Reachy Mini Lite | Reachy Mini（Wireless） |
|---|---|---|
| 価格 | $399 | $499 |
| 動かし方 | PC と USB でつなぐ | 本体の Raspberry Pi CM4 で動く（バッテリー・Wi-Fi 付き） |

<p class="small">ワークショップで使う実機は <b>Reachy Mini Lite</b>（PC と USB の有線でつなぐ）<br>
<a href="https://pollen-robotics.com/reachy-mini/">公式サイト</a> ・ <a href="https://huggingface.co/docs/reachy_mini/v1.15.0/index">ドキュメント</a> ・ <a href="https://github.com/hayatoshibahara/reachy-mini-workshop">ライブラリ</a> ・ <a href="https://discord.gg/2bAhWfXme9">Discord コミュニティ</a></p>

---

## デモ動画：Reachy Mini の四目並べ

- [人 vs ロボ](https://www.youtube.com/watch?v=Y-uu1TkxX8c)
- [ロボ vs ロボ](https://www.youtube.com/watch?v=FqgG2AKXuK8)

---

## 進め方

<div class="steps">
<div class="step">
<div class="num">1</div>
<div class="title">動かす</div>
<div class="body">シミュレータを起動して、スクリプトを順に実行する</div>
</div>
<div class="step">
<div class="num">2</div>
<div class="title">読む</div>
<div class="body">動いたスクリプトのコードを開いて、何をしているかを見る</div>
</div>
<div class="step">
<div class="num">3</div>
<div class="title">改造する</div>
<div class="body">エージェントに「このスクリプトを参考に〇〇して」と頼んで、機能を足す</div>
</div>
<div class="step">
<div class="num">4</div>
<div class="title">試す</div>
<div class="body">シミュレータと実機で動かして確かめ、うまくいかなければ直してもらう</div>
</div>
</div>

---

## シミュレーションでできること・実機が必要なこと

<div class="cols">
<div>

### シミュレーションでできる
- 頭・アンテナ・胴体を動かす
- ダンスや感情表現のモーション再生
- 録音・再生（**PC のマイクとスピーカー**）
- カメラ画像の取得（シミュレータ内の視点 / PC のカメラ）
- LLM との会話、ツール呼び出し

</div>
<div>

### 実機が必要
- 手で動かして動きを教える（脱力）
- 音がどの方向から来たかの推定（**Direction of Arrival**。マイクアレイが必要）
- 傾きのセンサー（IMU、Wireless のみ）
- 実機のカメラやマイクの癖、実際の速さ・遅れ

</div>
</div>

<p class="small">AI でロボットを動かすソフトウェアは、シミュレーションで最後まで作れる。実機に接続し直せば同じコードが動く。</p>

---

## 全体のしくみ

<div class="flow">
<div class="box">OpenAI API<span class="sub">文字起こし・応答・音声合成</span></div>
<span class="arrow">⇄</span>
<div class="box accent">スクリプト（SDK）<span class="sub">python python/01_move.py</span></div>
<span class="arrow">⇄</span>
<div class="box">デーモン<span class="sub">localhost:8000</span></div>
<span class="arrow">⇄</span>
<div class="box">シミュレータ<span class="sub">または実機</span></div>
</div>

- **デーモン**がロボット（シミュレータ or 実機）を動かし、スクリプトは **SDK** 経由で命令を送る
- 実機でもスクリプトは同じ。つなぐ先が変わるだけ
- シミュレータでは、マイク・スピーカーは PC のものを使う

<div class="corner">

![w:300](images/mujoco.png)

</div>

---

<!-- _class: chapter -->
<!-- _footer: "" -->

# Day 1　セットアップ

Reachy Mini の開発環境を自分の PC に用意する

---

## 事前に用意するもの

| ツール | 用途 | 公式のインストール手順 |
|---|---|---|
| Git / Git LFS | リポジトリと 3D モデルなどの大きなファイルを取得する | [git-scm.com](https://git-scm.com/downloads) / [git-lfs.com](https://git-lfs.com) |
| uv | Python と仮想環境を用意する | [docs.astral.sh/uv](https://docs.astral.sh/uv/getting-started/installation/) |
| Claude Code / Codex | コーディングエージェント（どちらか 1 つ） | [code.claude.com](https://code.claude.com/docs) / [Codex CLI](https://developers.openai.com/codex/cli) |

```sh
# macOS（Homebrew を使う場合）
brew install git git-lfs && git lfs install
curl -LsSf https://astral.sh/uv/install.sh | sh

# Windows（Git for Windows をインストール。Git LFS も同梱されている）
git lfs install
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

<p class="small">インストール後はターミナルを開き直し、<code>git --version</code> と <code>uv --version</code> で確認します。</p>

---

## Reachy Mini SDK のインストール

リポジトリ直下で実行します。

```sh
# Reachy Mini SDK（v1.15.1）はサブモジュールとして reachy_mini/ に入る
git clone --recurse-submodules https://github.com/hayatoshibahara/reachy-mini-workshop.git
cd reachy-mini-workshop

# Python 3.12 の仮想環境を作って有効化
uv venv .reachy_mini_env --seed --python 3.12
source .reachy_mini_env/bin/activate        # macOS
.reachy_mini_env\Scripts\activate           # Windows

# SDK と、スクリプトが使うパッケージ
uv pip install -e "./reachy_mini[mujoco]"
uv pip install soundfile python-dotenv openai torch torchaudio pillow
```

<p class="small"><code>reachy_mini/</code> が空のときは <code>git submodule update --init reachy_mini</code>。この手順はエージェントに頼んでも構いません。</p>

---

## コーディングエージェントを起動する

**必ずリポジトリ直下（`reachy-mini-workshop/`）で**起動します。

```sh
claude    # Claude Code の場合
codex     # Codex の場合
```

- エージェントが `python/` のお手本と `reachy_mini/` の SDK のソースを両方読める
- セットアップも頼める
  「python/README.md の手順で `.reachy_mini_env` を作って SDK を入れて。終わったら `python python/02_gstreamer.py` で確認して」

<p class="small">注意：<code>reachy_mini/</code> の中の <code>AGENTS.md</code> / <code>CLAUDE.md</code> は SDK 開発用です。エージェントがアプリの雛形や JS アプリを作ろうとしたら、「<code>python/</code> のスクリプトと同じ形で作って」と伝えます。</p>

---

## OpenAI API キー

キーを持っていない人は [Google Form（OpenAI API Key 取得申請）](https://docs.google.com/forms/d/e/1FAIpQLSdD2AbDWgN1eCjiYv9IXc7xZj2jsmJAcYBovTTgIqhGlly4nA/viewform) で申請してください。

リポジトリ直下に `.env` を**自分で**作ります（Git には入りません）。キーはエージェントとの会話に貼らないでください。

```sh
OPENAI_API_KEY=sk-proj-xxxxxxxx
```

使うモデル

| 用途 | モデル | スクリプト |
|---|---|---|
| 応答・ツール呼び出し | `gpt-5-nano` | 08, 11, 12, 16 |
| 文字起こし / 音声合成 | `gpt-4o-mini-transcribe` / `gpt-4o-mini-tts` | 07, 09, 16 |
| 画像の中の位置 | `gpt-5.6-luna` | 14 |
| 全二重の音声会話 | `gpt-live-1.1` | 17 |

---

## シミュレータを起動する

シミュレータは、エージェントとは**別のターミナル**で起動したままにします。

<div class="cols">
<div>

### ターミナル 1：シミュレータ
```sh
source .reachy_mini_env/bin/activate
# macOS
mjpython -m reachy_mini.daemon.app.main \
  --sim --scene minimal
# Windows
reachy-mini-daemon --sim --scene minimal
```
MuJoCo のウィンドウにロボットが出れば OK（API は http://localhost:8000/docs）

</div>
<div>

### ターミナル 2：エージェント
「シミュレータは起動済み。`python python/01_move.py` を実行して、何をしているか説明して」

自分で実行してもよい
```sh
source .reachy_mini_env/bin/activate
python python/01_move.py
```
頭が上を向いて傾き、アンテナが動けば成功

</div>
</div>

---

## つまずいたら

| 症状 | 原因と対処 |
|---|---|
| シミュレータがすぐ止まる（`address already in use`） | ポート 8000 を別のアプリが使っている。`lsof -i :8000` で探して止める |
| 録音が無音になる（macOS） | システム設定 → プライバシーとセキュリティ → マイクで、ターミナルや VS Code を許可し直す |
| `(.reachy_mini_env) (base)` と二重に表示される | Conda と競合している。`conda deactivate` |
| `ModuleNotFoundError` | 仮想環境を有効化して `uv pip install <パッケージ>` |
| `403 model_not_found` | API キーのプロジェクトでそのモデルが使えない |

---

<!-- _class: chapter -->
<!-- _footer: "" -->

# スクリプトで検証する

01 から順に。動いたらコードを開いて読む

---

## スクリプトの地図

<div class="cols">
<div>

| スクリプト | やること |
|---|---|
| `01_move` | 頭とアンテナを動かす |
| `02_gstreamer` | GStreamer を確かめる |
| `03_devices` | マイク・スピーカー・カメラを確かめる |
| `04_record` | 録音する |
| `05_play` | 再生する |
| `06_camera` | 撮影する |
| `07_transcribe` | 文字起こし |
| `08_response` | 応答を生成する |
| `09_tts` | 音声合成 |

</div>
<div>

| スクリプト | やること |
|---|---|
| `10_vad` | 話している部分を切り出す |
| `11_camera_tool` | LLM がカメラを使う |
| `12_move_tool` | LLM がダンスを選ぶ |
| `13_face_follow` | 顔を目で追う |
| `14_look_at_object` | 「アヒルを見て」 |
| `15_doa` | 声の方を向く（実機） |
| `16_conversation` | 会話デモ（カスケード型） |
| `17_live` | 全二重の会話 |

</div>
</div>

<p class="small">共通の処理は python/common.py にまとまっています。</p>

---

## 01 動かす

```python
from reachy_mini import ReachyMini
from reachy_mini.utils import create_head_pose

with ReachyMini() as mini:
    # 1 秒かけて、少し上を向いて首を傾ける
    mini.goto_target(
        head=create_head_pose(z=20, roll=10, mm=True, degrees=True),
        duration=1.0,
    )
    # アンテナを左右に振る（ラジアン）
    mini.goto_target(antennas=[0.6, -0.6], duration=0.3)
    mini.goto_target(antennas=[-0.6, 0.6], duration=0.3)
```

- `goto_target`：目標の姿勢へ、指定した秒数でなめらかに動く
- `set_target`：目標をすぐに設定する（毎秒何十回も送って細かく動かすとき）

---

## 02 GStreamer を確かめる

```sh
python python/02_gstreamer.py
```

- **GStreamer**：音声や映像を流れ作業（パイプライン）で処理するライブラリ
- SDK はマイク・スピーカー・カメラの入出力を GStreamer で扱っている
- このスクリプトは、SDK が使うプラグインがそろっているかを一覧で確認する

| プラグインの例 | 役割 |
|---|---|
| `webrtcdsp` | エコーキャンセル（スピーカーの音をマイクから消す） |
| `appsink` / `appsrc` | GStreamer と Python（numpy）の間で音や画像を受け渡す |
| `unixfdsink` / `unixfdsrc` | デーモンとスクリプトの間でカメラ映像を共有する |

すべて ✅ なら OK。❌ があれば SDK のインストールからやり直す

---

## 03 デバイスを確かめる

```sh
python python/03_devices.py
```

- PC につながっている**マイク・スピーカー・カメラの一覧**を表示する
- ロボットがどのデバイスを使っているかを表示する
  - シミュレータでは PC のマイク・スピーカーを使い、カメラはシミュレータ内の視点（MuJoCo）
- スピーカーとマイクの**音量を 100% に設定**する
- カメラの解像度とフレームレートの一覧（シミュレータは 1280×720）

```python
from reachy_mini.media.device_detection import gst_monitor_devices
for d in gst_monitor_devices("Audio/Source"):   # マイクの一覧
    print(d.index, d.display_name)
```

---

## 04 録音する

```sh
python python/04_record.py      # 5 秒録音して recorded.wav に保存
```

```python
mini.media.start_recording()
in_sr = mini.media.get_input_audio_samplerate()     # 16000 Hz
while collected < target_samples:
    samples = mini.media.get_audio_sample()         # float32, (サンプル数, チャンネル数)
    ...
mini.media.stop_recording()
```

- マイクの音を少しずつ取り出してつなげる
- 録音できたかを、音の大きさ（ピーク・RMS）で判定する
  - ✅ 音声が録れています / ❌ 完全な無音 / ⚠️ ほぼ無音・音が割れている
- 無音なら、OS のマイクの許可を確認する

---

## 05 再生する

```sh
python python/05_play.py        # 先に 04 で録音しておく
```

```python
mini.media.play_sound("/path/to/recorded.wav")
# play_sound はすぐ戻ってくるので、再生が終わるまで待つ
time.sleep(audio_duration_seconds("recorded.wav") + 0.3)
```

- 録音した声を、ロボットのスピーカー（シミュレータでは PC のスピーカー）から再生する
- `play_sound` は再生の完了を待たない。続けて録音などをするときは、長さの分だけ待つ
- 実機では、頭の中のスピーカーから声が出る

---

## 06 撮影する

```sh
python python/06_camera.py
```

```python
frame = mini.media.get_frame()     # numpy 配列, (高さ, 幅, 3)
rgb = frame[:, :, ::-1]            # 色の順番は BGR。表示や保存のときは RGB に並べ替える
```

- ロボットの頭のカメラで 1 枚撮影し、`camera.jpg` に保存して、そのパスと画像の大きさや明るさを表示する
- シミュレータでは、ロボットの目線から見た 3D の景色が写る
- 接続した直後は、まだ画像が届いておらず `None` になることがある
  → `python/common.py` の `get_frame()` は、届くまで少し待ってから返す

---

## 07 文字起こし

```sh
python python/07_transcribe.py      # 先に 04 で録音しておく
```

```python
with open("recorded.wav", "rb") as f:
    transcript = client.audio.transcriptions.create(
        model="gpt-4o-mini-transcribe-2025-12-15",
        file=f,
        language="ja",          # 日本語だと伝えると精度が上がる
    )
print(transcript.text)
```

- 録音した声を OpenAI API に送り、文字にする（Speech to Text）
- ここから先は `.env` の API キーが必要

---

## 08 応答を生成する

```sh
python python/08_response.py                  # recorded.wav を文字起こしして答える
python python/08_response.py 今日の天気は？      # 文字を直接渡すこともできる
```

```python
response = client.responses.create(
    model="gpt-5-nano",
    instructions=REACHY_MINI_SYSTEM_PROMPT,   # ロボットの性格と話し方のルール
    input=text,
)
print(response.output_text)
```

- システムプロンプトで「卓上ロボットの Reachy Mini」として振る舞わせる
- 返事は読み上げられるので「1〜2 文で短く」「絵文字・箇条書きは使わない」と指示する

---

## 09 音声合成

```sh
python python/09_tts.py こんにちは、僕は Reachy Mini です
```

```python
with client.audio.speech.with_streaming_response.create(
    model="gpt-4o-mini-tts",
    voice="marin",                                   # 声の種類
    input=text,
    instructions="ポジティブで親しみやすい口調で話して",  # 話し方の指示
    response_format="wav",
) as tts:
    tts.stream_to_file("response.wav")
mini.media.play_sound("response.wav")
```

- 文字を声にして、ロボットのスピーカーから再生する（Text to Speech）
- 声は `marin`・`cedar` などから選べる。話し方も言葉で指示できる

---

## 10 話している部分を切り出す（VAD）

```sh
python python/10_vad.py         # 先に 04 で録音しておく
```

```python
model, utils = torch.hub.load("snakers4/silero-vad", "silero_vad")
get_speech_timestamps = utils[0]
timestamps = get_speech_timestamps(torch.from_numpy(mono), model, sampling_rate=16000)
# → [{"start": 8000, "end": 40000}, ...]  話している区間（サンプル番号）
```

- **VAD**（Voice Activity Detection）：録音の中から、人が話している区間を見つける
- Silero VAD は PC の CPU で動く（API キー不要、初回だけモデルをダウンロード）
- 無音を切り捨ててから文字起こしに送ると、速く・安く・正確になる

---

## 11 LLM がカメラを使う

```sh
python python/11_camera_tool.py 今カメラに何が見えるか教えて
```

<div class="flow">
<div class="box">「何が見える？」</div><span class="arrow">▶</span>
<div class="box accent">LLM<span class="sub">capture_camera_image を呼ぶ</span></div><span class="arrow">▶</span>
<div class="box">スクリプトが撮影<span class="sub">get_frame()</span></div><span class="arrow">▶</span>
<div class="box accent">LLM<span class="sub">画像を見て答える</span></div>
</div>

- **Function Calling**：LLM に「使える道具」（ツール）の説明を渡すと、必要なときに LLM 自身が呼び出す
- 「何が見える？」と聞かれたときだけ撮影する。関係ない質問ではカメラを使わない
- 撮影した画像は、ツールの結果（`function_call_output`）として LLM に返す
- 結果を返すときも `instructions` を渡し直す（`previous_response_id` では引き継がれない）

---

## 12 LLM がダンスを選ぶ

```sh
python python/12_move_tool.py 元気な感じで踊ってみて
```

```python
dances = RecordedMoves("pollen-robotics/reachy-mini-dances-library")
emotions = RecordedMoves("pollen-robotics/reachy-mini-emotions-library")
tool = {"type": "function", "name": "play_robot_move",
        "parameters": {..., "move_name": {"enum": [ダンスと感情の名前の一覧]}}}
...
await mini.async_play_move(registry.get(move_name))
```

- Hugging Face にある**ダンスと感情表現のモーション集**を読み込む
- 動きの名前の一覧をツールに渡し、場面に合う動きを LLM に選ばせる
- 「踊って」「うれしい！」などに、体の動きで応える

---

## 13 顔を目で追う

```sh
python python/13_face_follow.py     # API キー不要。Ctrl+C で終了
```

<div class="flow">
<div class="box">PC のカメラ</div><span class="arrow">▶</span>
<div class="box">顔を検出<span class="sub">YuNet（SDK に同梱）</span></div><span class="arrow">▶</span>
<div class="box">顔の方向を計算</div><span class="arrow">▶</span>
<div class="box accent">頭を向ける<span class="sub">set_target を毎秒約 30 回</span></div>
</div>

- シミュレータのカメラには人の顔が写らないので、**PC のカメラ**をロボットの目の代わりにする
- 顔を見つけている間はアンテナを立てる。見失って 2 秒たつと正面に戻る
- 実機では、ロボットのカメラで顔を追う `mini.start_head_tracking()` も使える

---

## 14 「アヒルを見て」

<div class="cols">
<div>

```sh
python python/14_look_at_object.py アヒルを見て
```

1. ロボットの頭のカメラで撮影
2. LLM が物の位置を **0〜1 の座標**で答える（Structured Outputs）
3. その方向に頭を向ける
4. もう一度撮って、中央に来るまで直す

| モデル | 位置の誤差 |
|---|---|
| `gpt-5-nano` | 0.07〜0.16 |
| `gpt-5.6-luna` | 約 0.01 |

</div>
<div>

![w:520](images/look_at_apple.jpg)

<p class="small">りんごを向いたあと。赤丸が LLM の答えた位置、緑の十字が画像の中央。</p>

</div>
</div>

---

## 15 声の方を向く（実機専用）

```sh
python python/15_doa.py     # Ctrl+C で終了
```

- **Direction of Arrival（DoA）**：同じ音が 4 つのマイクに届く時間のわずかな差から、音の来た方向を推定する
- デーモンが読み続けている値を、REST API（`/api/state/doa`）で受け取る
- 「話している」と 3 回続けて判定されたときだけ、その方向に振り向く（物音では動かない）

| 角度 | 0 | π/2 | π |
|---|---|---|---|
| 音の方向 | 左 | 正面（または真後ろ） | 右 |

<p class="small">シミュレータにはマイクアレイがないため、実行すると「このデモは実機専用です」と表示して終了します。</p>

---

## 16 会話デモ（カスケード型）

ここまでの部品をすべてつなげた、締めのデモです。

<div class="flow">
<div class="box">録音<span class="sub">4 秒</span></div><span class="arrow">▶</span>
<div class="box">VAD</div><span class="arrow">▶</span>
<div class="box">文字起こし</div><span class="arrow">▶</span>
<div class="box accent">応答<span class="sub">ダンス・カメラも使う</span></div><span class="arrow">▶</span>
<div class="box">音声合成</div><span class="arrow">▶</span>
<div class="box">再生</div><span class="arrow">↺</span>
<span class="note">3 ターン繰り返す</span>
</div>

- 返事のたびに、ダンスや相槌の動きを LLM が選ぶ
- 再生中の声に合わせて頭が揺れる（Head Wobbling）
- 弱点：決まった秒数しか話せない、ロボットが話している間は聞けない

---

## 17 全二重の会話（gpt-live-1.1）

マイクの音を流し続け、返ってきた声をそのまま再生します。

<div class="flow">
<div class="box">マイク</div><span class="arrow">⇢</span>
<div class="box accent">gpt-live-1.1<span class="sub">聞きながら話す</span></div><span class="arrow">⇢</span>
<div class="box">スピーカー</div>
<span class="note">音声を流し続け、届いた声をすぐ再生</span>
</div>

<div class="flow">
<div class="box accent">gpt-live-1.1</div><span class="arrow">▶</span>
<div class="box">Responses モデル<span class="sub">仕事を渡す（delegation）</span></div><span class="arrow">▶</span>
<div class="box">スクリプト<span class="sub">ダンス・カメラを実行</span></div>
</div>

- 相槌や割り込みを、音声モデルが自分で扱う
- 体を動かす・カメラを見るといった判断は、裏側の Responses モデルに任せる

---

## カスケード型と全二重の比較

| | 16 カスケード型 | 17 全二重（gpt-live-1.1） |
|---|---|---|
| 話す長さ | 決まった秒数（4 秒） | 自由 |
| ロボットが話している間 | 聞けない | 聞ける（割り込める） |
| 応答の速さ | 4 つの API を順に待つ | 話し終わるとすぐ |
| しくみの見えやすさ | 部品ごとに分かれていて追いやすい | 1 つの接続の中で完結する |
| 料金 | 呼び出しごと | 会話している時間（約 $0.05/分）＋裏側のモデル |

---

## 実機につなぐ

<div class="cols">
<div>

### Reachy Mini Lite
1. シミュレータを止める（`Ctrl + c`）
2. ロボットを USB で PC につなぐ
3. ターミナル 1 でデーモンを起動
   ```sh
   reachy-mini-daemon
   ```
4. 確認：http://localhost:8000/docs

</div>
<div>

### Reachy Mini（Wireless）
1. シミュレータを止める
2. ロボットの電源を入れ、PC と同じ Wi-Fi につなぐ
3. デーモンはロボット本体で動いている
4. 確認：http://reachy-mini.local:8000/docs

</div>
</div>

<p class="small">ワークショップの実機は Reachy Mini Lite（左の手順）。スクリプトは書き換えなくてよい。SDK が手元のデーモンか、ネットワーク上のロボットかを自動で見つけてつなぐ。</p>

---

## 実機で試すこと

実機は **1 台のみ**です。

| スクリプト | 実機で確かめること |
|---|---|
| `01_move` | 実際の動きの速さ・なめらかさ |
| `04_record` → `05_play` | ロボットのマイクで録音し、頭のスピーカーから再生 |
| `06_camera`, `14_look_at_object` | ロボットのカメラで撮影し、机の上の物の方を向く |
| `16_conversation`, `17_live` | ロボットと声で会話する |

<p class="small">シミュレータとの違い（遅れ・音の拾い方・カメラの写り）をメモしておくと、Day 2 のエージェント作りに役立ちます。</p>

---

<!-- _class: chapter -->
<!-- _footer: "" -->

# Day 2　オリジナルのエージェントを作る

スクリプトを「お手本」にして、エージェントと一緒に作る

---

## エージェントに頼むときのコツ

- **お手本のスクリプトを名指しする**
  「`14_look_at_object.py` を参考に」と書くと、SDK の使い方を正しく真似してくれる
- **動かし方を伝える**
  「シミュレータは起動済み。`python python/〇〇.py` で試して」
- **確かめ方を決める**
  「画像を保存して確認して」「ログに角度を出して」
- **小さく頼む**
  1 つ動いたら次を頼む。いきなり全部は頼まない
- **新しいファイルは `python/` に作ってもらう**
  「`python/18_my_agent.py` として作って」と頼むと `common.py` をそのまま使える
- 動かなかったら、**エラーやログをそのまま貼る**
- SDK のことは「`reachy_mini/src` を読んで調べて」と頼める

---

## お題 1：会話デモに 13〜15 を組み込む

`16_conversation.py` と `17_live.py` の冒頭に TODO として書いてあります。

| お題 | 頼み方の例 |
|---|---|
| 話し相手の顔を目で追う | 「`13_face_follow.py` を参考に、`17_live.py` の会話中も顔を目で追うようにして」 |
| 「〇〇を見て」に応える | 「`14_look_at_object.py` の処理を `look_at_object` ツールにして、`16_conversation.py` の tools に加えて」 |
| 話しかけられた方を向く（実機） | 「`15_doa.py` を参考に、話しかけられた方向に振り向いてから聞くようにして」 |

---

## お題 2：相手を見て反応する・一緒に遊ぶ

- **笑顔やポーズに反応する**：カメラで相手の表情やポーズを見て、笑顔なら喜ぶ、ピースならアンテナを振る、など体で応える
- **チェス対決**：ロボットとチェスを指し、戦況で反応が変わる。優勢なら得意げに踊り、劣勢なら悲しそうにうつむく
- **あっち向いてホイ**：ロボットが首を振り、カメラで相手の顔の向きを判定する

<p class="small">ヒント：「見る」は 11・14、「反応する」は 12（ダンスと感情表現のモーション集）がお手本になります。</p>

---

## お題 3：機能を足す

- **Web 検索**：`17_live.py` の delegation の tools に `{"type": "web_search"}` を足して、天気やニュースに答える
- **振り付けを作らせる**：「悲しいけど最後は元気になるダンス」を LLM に JSON で作らせて踊る
- **自作のダンス**：`set_target` で sin 波を送り、頭とアンテナを 50Hz で動かす
- **モデルを比べる**：`14_look_at_object.py` のモデルを変えて、位置の精度を比べる
- **福岡市の観光用ロボット**：ローカルに保存した Markdown の観光情報をエージェントに読ませて、質問に答える

---

## 発表

作ったエージェントを、1 人ずつ紹介します。

1. **何を作ったか**：どんな場面で、ロボットが何をしてくれるのか
2. **デモ**：シミュレータか実機で動かして見せる
3. **工夫したこと・苦労したこと**：エージェントにどう頼んだか、どこでつまずいたか
4. **次にやりたいこと**

作った作品は **GitHub で共有**します。

<p class="small">うまく動かなかった部分も立派な発表のネタです。何を試して、何が分かったかを話してください。</p>

---

## さらに先へ

- 応答の遅れを減らす（カスケード型の最適化、全二重への置き換え）
- ローカルの LLM（Ollama など）だけで動かす
- [Reachy Mini Conversation App](https://github.com/pollen-robotics/reachy_mini_conversation_app) を読んでみる
- ロボットアーム（SO-101）と組み合わせて、物に触れられるようにする
- 実機の Reachy Mini とブラウザ上のゲームで対戦（四目並べ：[人 vs ロボ](https://www.youtube.com/watch?v=Y-uu1TkxX8c) / [ロボ vs ロボ](https://www.youtube.com/watch?v=FqgG2AKXuK8)）

---

<!-- _class: lead -->
<!-- _footer: "" -->

# まとめ

- シミュレータだけで「見て・聞いて・話して・動く」ロボットが作れる
- スクリプトを動かし、読み、エージェントと改造する
- 実機につなげば、同じコードがそのまま動く

<br>

<p class="small">リポジトリ: github.com/hayatoshibahara/reachy-mini-workshop<br>
Discord コミュニティ: discord.gg/2bAhWfXme9</p>

---

<!-- _class: chapter -->
<!-- _footer: "" -->

# 付録　ブラウザシミュレータ

ブラウザ単体で Reachy Mini のシミュレーションを動かす

---

## ブラウザシミュレータとは

<div class="cols">
<div>

- **ブラウザ単体で動く**：物理（MuJoCo の WebAssembly 版）も描画（three.js）もブラウザの中。仮想環境やデーモンは不要
- MuJoCo シミュレータと**同じロボットのモデル**（`reachy-mini` 1.15.1）
- 逆運動学・ダンス・起動と停止は、公式デーモンの処理を移したもの
- `browser-simulator/` にある

</div>
<div>

![w:460](images/browser-simulator.jpg)

<p class="small">デーモンではないので、<code>python/</code> のスクリプトや SDK からはつなげない。操作は画面と、ブラウザのコンソールの <code>reachy</code> から</p>

</div>
</div>

---

<style scoped>table { font-size: 18px; }</style>

## 含まれるデモ

| デモ | 内容 | 必要なもの |
|---|---|---|
| 場面 | 机と物体（`minimal`）、床だけ（`empty`）、四目並べの盤（`connect4`） | なし |
| 操作 | スライダーで頭・胴・アンテナ。コンソールの `reachy.setHeadPose()` など | なし |
| ダンス・エモーション | ダンス 19 個、エモーション 87 個（85 個は音つき）を再生 | なし |
| 起動と停止 | デーモンと同じ動きと音（`wake_up` / `goto_sleep`） | なし |
| カメラ・マイク | ロボットの頭のカメラの映像、PC の Web カメラ・マイク | なし |
| 会話 | gpt-live-1.1 と話し、ロボットがカメラを見たり踊ったりする | API サーバー |
| 四目並べ | 人と Reachy Mini が対戦。会話中なら手の理由を話す | API サーバー |
| ロボット対ロボット | 2 台が四目並べで対戦し、声で掛け合う（`duel.html`） | API サーバー |

<p class="small">「なし」のデモは静的なサーバーだけで動く。API サーバー（OpenAI などにつなぐ）はまだ入っていない</p>

---

## ブラウザシミュレータの起動

<div class="cols">
<div>

```sh
cd browser-simulator

# 初回だけ：ロボットのモデルを model/ に書き出す
uv run export_web_model.py

# 起動したままにする（Ctrl + c で停止）
uv run python -m http.server 8090 \
  --bind 127.0.0.1 --protocol HTTP/1.1
```

Chrome か Edge で http://127.0.0.1:8090/ を開き、ロボットが出れば OK

<p class="small">macOS・Windows 共通。uv だけで動く。ライブラリは CDN から読むので、インターネットが要る</p>

</div>
<div>

![w:520](images/browser-simulator-duel.jpg)

<p class="small">ロボット対ロボット（<code>duel.html</code>）。場面は右上の歯車から切り替える</p>

</div>
</div>
