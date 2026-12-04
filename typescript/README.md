# TypeScript 版

Reachy Mini の [TypeScript SDK](https://www.npmjs.com/package/@pollen-robotics/reachy-mini-sdk)（`@pollen-robotics/reachy-mini-sdk`）と OpenAI API を、シミュレータ（または実機）で試すための Web アプリです。[Python 版](../python/README.md)と同じことを、ブラウザから行います。

## Python 版との違い

TypeScript SDK はブラウザ専用で、Python 版のようにターミナルでスクリプトを実行する形ではありません。Vite の開発サーバーで Web アプリを開き、ボタンでデモを実行します。

ロボットへのつなぎ方も違います。

| | Python 版 | TypeScript 版 |
|---|---|---|
| つなぎ方 | 手元のデーモン（`localhost:8000`）に直接つなぐ | Hugging Face の中継サーバーを経由し、WebRTC でつなぐ |
| 必要なもの | なし | Hugging Face のアカウントとトークン 2 つ、インターネット接続 |
| カメラの映像・音声 | SDK が GStreamer で受け取る | ブラウザが WebRTC で受け取る（`<video>` に映る） |

## 前提環境

[Python 版のインストール](../python/README.md#インストール)を済ませておきます（シミュレータは Python 版と同じものを使います）。そのうえで、次を用意します。

- [Node.js](https://nodejs.org/)（v22 以上）
- [Hugging Face](https://huggingface.co/) のアカウント
- Hugging Face の**アクセストークンを 2 つ**（[Settings → Access Tokens](https://huggingface.co/settings/tokens) で作る。Read 権限で十分）
  - トークン A: シミュレータ（デーモン）用
  - トークン B: Web アプリ（ブラウザ）用

> [!IMPORTANT]
> **2 つのトークンは必ず別のものにします。** 中継サーバーはトークン 1 つにつき接続を 1 つしか持てないので、同じトークンを使うと、デーモンとブラウザが互いの接続を上書きしてつながりません。

## インストール

リポジトリ直下で実行します。

```sh
cd typescript
npm install
```

リポジトリ直下の `.env`（Python 版と同じファイル）に、トークン B を追記します。

```sh
OPENAI_API_KEY=sk-proj-xxxxxxxx
HF_TOKEN=hf_xxxxxxxx        # トークン B（Web アプリ用）
```

デーモンに、トークン A でログインします（初回だけ）。シミュレータを起動した状態で（下の「1. シミュレータを起動」）、別のターミナルで仮想環境を有効にし、リポジトリ直下で次を実行して、聞かれたらトークン A を貼り付けます（画面には表示されません）。

```sh
python typescript/login_daemon.py
```

「✅ 〇〇としてログインしました」と出たら、シミュレータを起動し直します（デーモンは起動したときにだけ中継サーバーに登録するため）。トークンはデーモンが保存するので、次からはこの手順は要りません。

> [!NOTE]
> `hf auth login` でログインしても、シミュレータは中継サーバーに登録されません。SDK v1.15.1 のデーモンは、`hf auth login` で保存したトークンを読まないためです（読むのは Wireless 版の実機だけ）。

## 実行

ターミナルを 2 つ使います。

### 1. シミュレータを起動

Python 版と同じです（[Python 版の「シミュレータを起動」](../python/README.md#1-シミュレータを起動)）。デーモンは起動したときにだけ中継サーバーに登録するので、`login_daemon.py` でログインした直後は、シミュレータを起動し直します。ログに `Remote access enabled as 'reachy_mini'` と出れば登録できています（`No HF token found, central signaling relay disabled` と出たら、ログインできていません）。

```sh
# 🍎 macOS
mjpython -m reachy_mini.daemon.app.main --sim --scene minimal

# 🪟 Windows
reachy-mini-daemon --sim --scene minimal
```

### 2. Web アプリを起動

```sh
cd typescript
npm run dev
```

ブラウザで http://localhost:5173 を開き、「ロボットにつなぐ」を押します。シミュレータのカメラの映像が映り、「接続中: reachy_mini」と表示されれば OK です。左のボタンでデモを実行します（`01` から順に）。

入力欄は Python 版のコマンドライン引数の代わりです（空ならデモの既定の文を使います）。ずっと動き続けるデモ（`13`、`15`、`17`）は、停止ボタン（Python 版の Ctrl+C）で終わります。

| デモ | 内容 | 備考 |
|---|---|---|
| `01_move.ts` | 頭とアンテナを動かす | |
| `02_connection.ts` | WebRTC の接続と、カメラの映像・マイクの音声が届いているかを確かめる | Python 版の `02`（GStreamer）の代わり |
| `03_devices.ts` | ロボットの音量を確かめて 100% にし、カメラの解像度を表示 | |
| `04_record.ts` | 5 秒録音して検証する（録音は `05`、`07`、`08`、`10` で使う） | |
| `05_play.ts` | 録音をロボットのスピーカーで再生 | 先に `04` |
| `06_camera.ts` | カメラで 1 枚撮影し、画像の情報を表示 | |
| `07_transcribe.ts` | 録音を文字起こし | 先に `04`、API キー |
| `08_response.ts` | 文字起こしして回答を生成（入力欄に文字を入れると、その文に答える） | 先に `04`（入力するなら不要）、API キー |
| `09_tts.ts` | 音声を生成して再生 | API キー |
| `10_vad.ts` | 録音から発話区間を抽出（ブラウザ版の Silero VAD） | 先に `04` |
| `11_camera_tool.ts` | カメラを使う Function Calling | API キー |
| `12_move_tool.ts` | ダンス・感情の動きを使う Function Calling | API キー |
| `13_face_follow.ts` | PC のカメラに映った顔を目で追う（MediaPipe の顔検出） | PC のカメラ |
| `14_look_at_object.ts` | 「アヒルを見て」で、シミュレータ内の物の方を向く | API キー |
| `15_doa.ts` | 声がした方向に振り向く | **実機専用**（マイクアレイ） |
| `16_conversation.ts` | 会話デモ（3 ターン、各 4 秒録音） | API キー |
| `17_live.ts` | gpt-live-1.1 の全二重の会話デモ（WebRTC で Live API につなぐ） | API キー |

Python 版との違い:

- 録音したもの（Python 版の `recorded.wav`）は、ページの中に持っておきます。ダウンロードのリンクも出ます。ページを読み込み直すと消えます。
- 音声の再生は、音声ファイルをロボットに送ってロボットの側で鳴らします（`uploadAudio` と `playUploadedAudio`）。
- `16`、`17` の Head Wobbling（話している間の頭の揺れ）は、TypeScript SDK からは有効にできないので入っていません。
- 顔検出（`13`）と VAD（`10`、`16`）のモデルは、CDN から読み込みます（インターネット接続が必要です）。

## 構成

```
typescript/
├── index.html        # 画面（接続ボタン、デモのボタン、カメラの映像、ログ）
├── src/
│   ├── main.ts       # ロボットにつなぎ、src/demos/ のデモをボタンにして並べる
│   ├── common.ts     # 各デモが共有するヘルパー（Python 版の common.py に当たる）
│   └── demos/        # デモを1つずつ置く（01_move.ts など）
├── vite.config.ts    # .env を読む設定と、OpenAI API への中継
└── login_daemon.py   # シミュレータ（デーモン）にトークン A を渡す（初回だけ）
```

- **デモを足す:** `src/demos/` に `NN_名前.ts` を作り、`demo`（`title` と `run`）を export すると、ボタンが自動で増えます。エージェントには「`typescript/src/demos/01_move.ts` を参考に、`18_my_demo.ts` として〇〇するデモを作って」と頼みます。
- **OpenAI API キーはブラウザに渡しません。** ブラウザからは `/openai/...` に要求を送り、Vite の開発サーバーがキーを付けて OpenAI に中継します（`vite.config.ts`）。
- **Hugging Face のトークン（`HF_TOKEN`）はブラウザに渡ります。** 手元の開発サーバーで使う前提です。`npm run build` で作ったファイルを公開しないでください。

## トラブルシューティング

| 症状 | 原因と対処 |
|---|---|
| 「ロボットが使用中です。待っています」が続く、`No reachable robots` | 前のセッションが残っている（ページを閉じた直後は数秒かかる）。ほかのタブで開いていないか確かめる。シミュレータが中継サーバーに登録されていない場合は、`python typescript/login_daemon.py` のあとにシミュレータを起動し直す |
| 「接続しています...」のまま進まない、接続がすぐ切れる | デーモンとブラウザで同じトークンを使っている。`.env` の `HF_TOKEN` を、`login_daemon.py` で渡したトークン A とは別のトークンにし、`npm run dev` を起動し直す |
| つなぐロボットを選ぶボタンが出る | 同じ Hugging Face アカウントのロボット（別の PC のシミュレータや実機）がほかにも登録されている。MuJoCo のロボットが動く方を選ぶ。使わないものは止める |
| ページは開くのにボタンを押しても何も起きない、古い画面のまま | 5173 番ポートを別の開発サーバーが使っていて、Vite が別のポート（5174 など）で起動している。`npm run dev` の出力の `Local:` の URL を開く |
| `.env に HF_TOKEN を書いてください` と出る | リポジトリ直下の `.env` に `HF_TOKEN` を書き、`npm run dev` を起動し直す |
| 映像が映らない | シミュレータを `--headless` 付きで起動しているとカメラが動かない。`--headless` なしで起動する |
| `14` で「アヒルは見つかりません」 | ダンスなどを繰り返すうちに、机の上の物がロボットに当たって落ちることがある（物理シミュレーションのため）。シミュレータを起動し直すと元に戻る |
| `13` で顔を見つけない | ブラウザにカメラの使用を許可したか確かめる（アドレスバーのカメラのアイコン） |
