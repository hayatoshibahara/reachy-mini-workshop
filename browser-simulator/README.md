# ブラウザーシミュレーター

Reachy Mini のシミュレーションを、ブラウザーの中だけで動かします。MuJoCo の WebAssembly 版（`@mujoco/mujoco` 4.0.1）で物理を計算し、three.js で描画します。

- ロボットのモデル（`reachy_mini.xml` とメッシュ）は、MuJoCo シミュレーター（`reachy-mini-daemon --sim`）と同じもの（`reachy-mini` 1.15.1）を使うので、見た目と物理は同じです
- 頭の逆運動学、ダンス・エモーションの再生、起動・停止の動きと音は、公式のデーモンの処理をそのまま JavaScript に移しています
- ライブラリは CDN から読むので、ビルドや `npm install` は要りません

**MuJoCo シミュレーターとの違い**: これはデーモンではありません。`http://localhost:8000` の API がないので、`python/` のスクリプトや Python の SDK からはつなげません。操作はページの画面と、ブラウザーのコンソールの `reachy` から行います。

## 起動方法

macOS・Windows とも同じです。[uv](https://docs.astral.sh/uv/getting-started/installation/) が入っていれば、ほかには何も要りません。

### 1. モデルを書き出す（初回だけ）

```sh
cd browser-simulator
uv run export_web_model.py
```

`model/` に、ロボットのモデル、場面、ダンス・エモーションの動きと音が書き出されます（258 ファイル）。

<details>
<summary>このスクリプトがしていること</summary>

- PyPI から `reachy-mini` 1.15.1 の wheel を取得し、sha256 を確かめてから、中のモデルのファイルだけを取り出します。`reachy-mini` はインストールしません（OS によってはシステムのライブラリが要って失敗するため）
- ダンスとエモーションは Pollen Robotics の Hugging Face のデータセットから、版を固定して取得します
- 公式の GitHub リポジトリのメッシュ（STL）は Git LFS で、そのままでは中身がないため、PyPI のパッケージから取っています

</details>

### 2. サーバーを起動する

```sh
uv run serve_web.py
```

起動したままにします（`Ctrl + c` で停止）。ページのファイルと、会話・四目並べ・ロボット 2 台の対局の API（`/api/...`）を 1 つのサーバーで出します（`serve_web.py`）。

会話や対局を使うときは、リポジトリ直下の `.env` に `OPENAI_API_KEY` を書いておくか、ページの上の入力欄に API キーを入れます（入力欄が優先です）。会話の設定（`gpt-live-1.1` と、ツールを呼ぶ裏側の `gpt-5-nano`）は `python/17_live.py` と同じです。四目並べの手は `gpt-6-luna`、2 台の掛け合いの台詞は `gpt-5-nano`、声は `gpt-4o-mini-tts`、話しかけた声の書き起こしは `gpt-4o-mini-transcribe` が担当します（どれも OpenAI の API キー 1 つで動きます）。

### 3. ブラウザーで開く

Chrome か Edge で http://127.0.0.1:8090/ を開き（Safari と Firefox はまだ確かめていません）、ロボットが表示され、左の枠のいちばん下が「動作中」になれば OK です。

| URL | 内容 |
|---|---|
| http://127.0.0.1:8090/ | 机とロボット（`--scene minimal` と同じ） |
| http://127.0.0.1:8090/?scene=empty | 床とロボットだけ（`--scene empty` と同じ） |
| http://127.0.0.1:8090/?scene=connect4 | 四目並べの盤 |
| http://127.0.0.1:8090/duel.html | ロボット 2 台の四目並べ（「対局を始める」で、2 台が手を打ちながら声で掛け合う） |

場面は、右上の歯車の設定からも切り替えられます。

## 使い方

- **画面**: 左の枠のスライダーで頭の位置と向き、胴、アンテナを動かします。「起動」「停止」、ダンス・エモーションの「再生」のボタンもあります
- **視点**: ドラッグで回転、Shift（Ctrl、Mac は ⌘ でも）を押しながらドラッグか右ドラッグで移動、ホイールで拡大
- **カメラ・マイク**: 右上の枠で、ロボットの頭のカメラの映像や、PC の Web カメラ・マイクを使えます
- **コンソール**: ブラウザーの開発者ツールのコンソールからも動かせます（単位は SDK の `create_head_pose` と同じ mm と度）

```js
reachy.setHeadPose({ z: 10, roll: 15, yaw: 30 })
reachy.setAntennas(60, -60)                    // 右、左
reachy.setBodyYaw(45)
reachy.listMoves("emotions")
await reachy.playMove("emotions", "amazed1")
reachy.stopMove()
await reachy.wakeUp()                          // 起動（wake_up.wav）
await reachy.gotoSleep()                       // 停止（go_sleep.wav）
await reachy.camera.setSource("robot")         // "webcam" で PC の Web カメラ
reachy.camera.captureFrame()                   // 今の 1 枚（JPEG の data URL）
await reachy.microphone.toggle()
reachy.microphone.level                        // マイクの音量
```

## 注意

- **8090 番のポートが使われていると起動できません。** `uv run serve_web.py --port 8091` のように別の番号で起動し、ブラウザーで開く URL もその番号にします
- **最初の音が鳴らないことがあります。** ブラウザーは、ページを一度も操作していないと音を出させません。開いた直後の起動の音が鳴らなくても問題ありません
- **カメラとマイクは `127.0.0.1`（localhost）か https でだけ使えます。** ほかの PC から IP アドレスで開くと使えません
- **`python -m http.server` でも開けますが、会話・四目並べの手・2 台の対局は動きません**（`/api/...` がないため）。描画・操作・ダンス・エモーション・起動と停止は動きます
- **`model/` は Git に入れません**（`.gitignore`）。ロボットのメッシュはハードウェアの設計ファイルで、ライセンスが CC BY-NC-SA（非営利）のためです。各自の PC で `export_web_model.py` から書き出します

## テスト

公式の Python の値と照らし合わせるテストです。[Node.js](https://nodejs.org/) が要ります（シミュレーターを使うだけなら要りません）。

```sh
npm ci
node --test *.test.mjs
```

## ファイル

| ファイル | 内容 |
|---|---|
| `index.html`、`main.js` | ページと、画面の操作 |
| `kinematics.js` | 頭の逆運動学（公式の `AnalyticalKinematics`） |
| `sim.js` | MuJoCo の物理 |
| `renderer.js` | three.js の描画と、頭のカメラ |
| `player.js` | 物理のループと、動き・音の再生 |
| `moves.js`、`behaviors.js` | ダンス・エモーション、起動と停止 |
| `media.js` | カメラとマイク |
| `live.js`、`wobbler.js` | 会話と、話しながら頷く動き |
| `connect4.js`、`connect4-ui.js` | 四目並べのルールと盤 |
| `duel.html`、`duel.js` | ロボット 2 台の四目並べ |
| `settings.js` | 設定（場面、システムプロンプト） |
| `scenes/` | このシミュレーター独自の場面（四目並べ、2 台の対局）。`export_web_model.py` が `model/scenes/` に写します |
| `export_web_model.py` | `model/` を書き出すスクリプト |
| `serve_web.py` | ページと API（会話、四目並べの手、2 台の対局の台詞・声・書き起こし）を出すサーバー |
| `*.test.mjs`、`*.fixture.json` | テストと、公式の Python で出した期待値 |
| `screenshot.mjs`、`check-*.mjs`、`duel-check.mjs` | ヘッドレスの Chromium でページを開いて確かめるスクリプト（Playwright）。結果は `result/` |
