# Reachy Mini ワークショップ

Reachy Mini SDK と OpenAI API を使い、「見て・聞いて・話して・動く」ロボットをシミュレータ（と実機）で作るワークショップの資料です。

自分の PC にこのリポジトリをクローンし、このディレクトリで **Claude Code** か **Codex** を起動して、エージェントと一緒に実験を進めます。

お手本のコードは 2 種類あります。まずは Python 版から始めてください。

| | 中身 | 動かし方 |
|---|---|---|
| [Python 版](python/README.md)（`python/`） | Python SDK を使うスクリプト 17 本 | ターミナルで `python python/01_move.py` |
| [TypeScript 版](typescript/README.md)（`typescript/`） | TypeScript SDK を使うブラウザの Web アプリ（デモ 17 個） | `npm run dev` で開いたページのボタン |

どちらも同じシミュレータ（または実機）を動かします。

このほかに、ブラウザ単体で動く [ブラウザシミュレータ](browser-simulator/README.md)（`browser-simulator/`）もあります。MuJoCo シミュレータと同じロボットのモデルを使い、画面のスライダーやボタン、ダンス・エモーションで Reachy Mini を動かして眺められます。デーモンではないので、Python 版・TypeScript 版のお手本からはつなげません。

応用例として、英語初心者向けの英語の先生エージェント [English Teacher](english_teacher/README.md)（`english_teacher/`）もあります。`gpt-live-1.1` で聞きながら話し、カメラで見せた物の英単語を教え、気持ちに合わせて体を動かします。`17_live.py` の「動きと声が順番に起きて遅れる」点を改善しています。

## 資料

- [スライド（Web）](https://hayatoshibahara.github.io/reachy-mini-workshop/) / [PDF](https://hayatoshibahara.github.io/reachy-mini-workshop/workshop.pdf)
- [Python 版: スクリプト一覧と実行方法](python/README.md)
- [TypeScript 版: ブラウザの Web アプリと実行方法](typescript/README.md)
- [ブラウザシミュレータ: 起動方法と使い方](browser-simulator/README.md)
- [English Teacher: 英語の先生エージェントの実行方法と仕組み](english_teacher/README.md)
- [Reachy Mini 公式サイト](https://pollen-robotics.com/reachy-mini/) / [ドキュメント](https://huggingface.co/docs/reachy_mini/v1.15.0/index) / [ライブラリ](https://github.com/hayatoshibahara/reachy-mini-workshop) / [Discord コミュニティ](https://discord.gg/2bAhWfXme9)
- デモ動画（Reachy Mini の四目並べ）: [人 vs ロボ](https://www.youtube.com/watch?v=Y-uu1TkxX8c) / [ロボ vs ロボ](https://www.youtube.com/watch?v=FqgG2AKXuK8)

## 事前に用意するもの

macOS または Windows の PC で進めます。次のものを、それぞれ公式の手順でインストール・用意してください。

| もの | 用途 |
|---|---|
| [Git](https://git-scm.com/downloads) | リポジトリを取得する |
| [Git LFS](https://git-lfs.com) | 3D モデルなどの大きなファイルを取得する（インストール後に `git lfs install`） |
| [uv](https://docs.astral.sh/uv/getting-started/installation/) | Python 3.12 と仮想環境を用意する |
| [Claude Code](https://code.claude.com/docs) または [Codex](https://developers.openai.com/codex/cli) | コーディングエージェント（どちらか 1 つ） |
| OpenAI API キー | 文字起こし・応答・音声合成などのスクリプトで使う。持っていない人は [Google Form（OpenAI API Key 取得申請）](https://docs.google.com/forms/d/e/1FAIpQLSdD2AbDWgN1eCjiYv9IXc7xZj2jsmJAcYBovTTgIqhGlly4nA/viewform) で申請する |

TypeScript 版も試す場合は、さらに [Node.js](https://nodejs.org/)（v22 以上）と、[Hugging Face](https://huggingface.co/) のアカウント・アクセストークン 2 つが必要です（[typescript/README.md](typescript/README.md#前提環境)）。

エディタは [Visual Studio Code](https://code.visualstudio.com/) がおすすめです（なくても進められます）。

## はじめ方

### 1. リポジトリをサブモジュールごとクローンする

```sh
git clone --recurse-submodules https://github.com/hayatoshibahara/reachy-mini-workshop.git
cd reachy-mini-workshop
```

`reachy_mini/` には Reachy Mini SDK（v1.15.1）がサブモジュールとして入ります。`--recurse-submodules` を付け忘れて `reachy_mini/` が空のときは、次を実行します。

```sh
git submodule update --init reachy_mini
```

### 2. このディレクトリでエージェントを起動する

**必ずリポジトリ直下（`reachy-mini-workshop/`）で**起動します。エージェントが `python/`・`typescript/` のお手本と `reachy_mini/` の SDK のソースを読めるようになります。

```sh
claude    # Claude Code の場合
codex     # Codex の場合
```

### 3. セットアップする

エージェントに頼んでも、自分で実行しても構いません。

**エージェントに頼む場合**の例:

> python/README.md の「インストール」の手順で、リポジトリ直下に仮想環境 `.reachy_mini_env` を作って、SDK と追加パッケージを入れて。終わったら `python python/02_gstreamer.py` で確認して。

**自分で実行する場合**は [python/README.md](python/README.md) の「インストール」のとおりです。

```sh
uv venv .reachy_mini_env --seed --python 3.12
source .reachy_mini_env/bin/activate        # 🍎 macOS
.reachy_mini_env\Scripts\activate           # 🪟 Windows

uv pip install -e "./reachy_mini[mujoco]"
uv pip install soundfile python-dotenv openai torch torchaudio pillow
```

OpenAI API キーは、リポジトリ直下の `.env` に自分で書きます（`.gitignore` の対象なので Git には入りません）。キーはエージェントとの会話に貼らないでください。

```sh
OPENAI_API_KEY=sk-proj-xxxxxxxx
```

### 4. シミュレータを起動する

シミュレータは、エージェントとは**別のターミナル**で起動し、起動したままにします（`Ctrl + c` で停止）。

```sh
source .reachy_mini_env/bin/activate        # Windows は .reachy_mini_env\Scripts\activate

# 🍎 macOS
mjpython -m reachy_mini.daemon.app.main --sim --scene minimal

# 🪟 Windows
reachy-mini-daemon --sim --scene minimal
```

MuJoCo のウィンドウにロボットが表示されれば OK です。デーモンの API は http://localhost:8000/docs で確認できます。

### 5. 実験を始める

エージェントに、シミュレータが起動済みであることを伝えて、スクリプトを動かしてもらいます。

> シミュレータは起動済み。`python python/01_move.py` を実行して、何をしているか説明して。

頭が上を向いて傾き、アンテナが動けば成功です。あとは [スクリプト一覧](python/README.md) の `01` から順に、動かす → 読む → 改造する → 試す、を繰り返します。

### 6. TypeScript 版を試す（任意）

Python 版で一通り動かしたら、同じシミュレータを TypeScript 版（ブラウザ）からも動かせます。手順は [typescript/README.md](typescript/README.md) のとおりで、エージェントに頼むこともできます。

> typescript/README.md の手順で `npm install` して。`.env` の `HF_TOKEN` は自分で書いた。

Python 版と違い、Hugging Face の中継サーバーを経由してロボットにつなぐので、トークンを 2 つ用意し、`python typescript/login_daemon.py` でシミュレータにトークン A を渡してから、シミュレータを起動し直します。

### 7. ブラウザシミュレータを試す（任意）

MuJoCo シミュレータとは別に、ブラウザの中だけで動くシミュレータです。uv だけで動き、上の仮想環境やデーモンは要りません。`browser-simulator/` で次を実行します（macOS・Windows 共通）。

```sh
cd browser-simulator
uv run export_web_model.py         # 初回だけ: ロボットのモデルを model/ に書き出す
uv run serve_web.py                # 起動したままにする（Ctrl + c で停止）
```

ブラウザ（Chrome か Edge）で http://127.0.0.1:8090/ を開き、ロボットが表示されれば OK です。上の「会話を始める」で、`python/17_live.py` と同じ会話もできます（`.env` の `OPENAI_API_KEY` を使います）。場面の切り替え、コンソールからの操作、注意点は [browser-simulator/README.md](browser-simulator/README.md) を見てください。ライブラリをインターネット（CDN）から読むので、オフラインでは開けません。

## エージェントへの頼み方

- **お手本のスクリプトを名指しする**: 「`python/14_look_at_object.py` を参考に」と書くと、SDK の使い方を正しく真似してくれます
- **動かし方を伝える**: 「シミュレータは起動済み。`python python/〇〇.py` で試して」
- **確かめ方を決める**: 「画像を保存して確認して」「ログに角度を出して」
- **小さく頼む**: 1 つ動いたら次を頼む。いきなり全部は頼まない
- **エラーはそのまま貼る**: 動かなかったら、ターミナルの出力やログをそのまま渡す
- **新しいファイルは `python/` に作ってもらう**: 「`python/18_my_agent.py` として作って」のように番号と名前を指定すると、`common.py` をそのまま使えます
- **TypeScript 版では `typescript/src/demos/` に作ってもらう**: 「`typescript/src/demos/01_move.ts` を参考に、`18_my_demo.ts` として作って」と頼むと、画面にボタンが自動で増えます

頼み方の例:

| やりたいこと | 頼み方の例 |
|---|---|
| 会話中に顔を目で追う | 「`13_face_follow.py` を参考に、`17_live.py` の会話中も顔を目で追うようにして」 |
| 「〇〇を見て」に応える | 「`14_look_at_object.py` の処理を `look_at_object` ツールにして、`16_conversation.py` の tools に加えて」 |
| 自作のダンス | 「`set_target` で sin 波を送り、頭とアンテナを 50Hz で動かすスクリプトを作って」 |
| SDK を調べる | 「`reachy_mini/src` を読んで、アンテナの角度を取得する方法を教えて」 |

ほかのお題は、スライドの Day 2 を見てください。

> [!NOTE]
### 8. 英語の先生エージェントを試す（任意）

Python 版の `17_live.py` まで動かしたら、その応用の英語の先生エージェントを試せます。シミュレータ（または実機）を起動したまま、リポジトリ直下で実行します（`.env` の `OPENAI_API_KEY` を使います）。

```sh
python english_teacher/teacher.py
```

先生のあいさつから授業が始まるので、英語で話しかけます。物をカメラに見せて "What's this?" と聞くと、英単語を教えてくれます。仕組みと調整のしかたは [english_teacher/README.md](english_teacher/README.md) を見てください。

> `reachy_mini/` の中には SDK 開発用の `AGENTS.md` / `CLAUDE.md` があり、「JS アプリを作る」「`reachy-mini-app-assistant` でアプリを作る」といった指示が書かれています。このワークショップでは、それには従わず `python/` のスクリプトや `typescript/src/demos/` のデモをお手本にして進めます。エージェントがアプリの雛形を作ろうとしたら、「`python/` のスクリプトと同じ形で作って」（TypeScript 版なら「`typescript/src/demos/` に足して」）と伝えてください。

## ディレクトリ構成

```
reachy-mini-workshop/
├── python/          # Python 版: お手本のスクリプト（01〜17）と共通ヘルパー common.py
├── typescript/      # TypeScript 版: ブラウザで動く Web アプリ（src/demos/ にデモ 01〜17）
├── browser-simulator/ # ブラウザの中だけで動くシミュレータ（model/ は export_web_model.py で書き出す）
├── english_teacher/ # 応用例: gpt-live-1.1 で話す英語の先生エージェント
├── reachy_mini/     # Reachy Mini SDK（サブモジュール、v1.15.1）
├── slides/          # ワークショップのスライド（Marp、`npm run dev` でプレビュー）
├── .github/         # スライドを GitHub Pages にデプロイするワークフロー
├── asset/           # 画像など
├── .devcontainer/   # 主催者用の開発コンテナ（参加者は使わない）
├── .env             # OpenAI API キーと、TypeScript 版の HF_TOKEN（自分で作る）
└── .reachy_mini_env # Python の仮想環境（セットアップで作る）
```

## 実機につなぐ

ワークショップで使う実機は **Reachy Mini Lite**（PC と USB の有線でつなぐ）です。スクリプトは書き換えずに、つなぐ先を変えるだけで実機でも動きます。TypeScript 版も、ロボットが Hugging Face にログインしていれば、同じ画面から中継サーバー経由でつながります。

- **Reachy Mini Lite**: シミュレータを止め、ロボットを USB で PC につないで `reachy-mini-daemon` を起動する
- **Reachy Mini（Wireless）**: シミュレータを止め、ロボットを PC と同じ Wi-Fi につなぐ（デーモンはロボット本体で動いている）

## つまずいたら

[python/README.md の「トラブルシューティング」](python/README.md#トラブルシューティング)、[typescript/README.md の「トラブルシューティング」](typescript/README.md#トラブルシューティング)、スライドの「つまずいたら」を見てください。それでも解決しないときは、エラーをそのままエージェントに貼って相談しましょう。
