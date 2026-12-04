# Reachy Mini ワークショップ

Reachy Mini SDK と OpenAI API を使い、「見て・聞いて・話して・動く」ロボットをシミュレータ（と実機）で作るワークショップの資料です。

自分の PC にこのリポジトリをクローンし、このディレクトリで **Claude Code** か **Codex** を起動して、エージェントと一緒に実験を進めます。

## 資料

- [スライド（Web）](https://hayatoshibahara.github.io/reachy-mini-workshop/) / [PDF](https://hayatoshibahara.github.io/reachy-mini-workshop/workshop.pdf)（原稿は [slides/workshop.md](slides/workshop.md)、Marp。`main` に push すると GitHub Pages に自動で反映されます）
- [スクリプト一覧と実行方法](script/README.md)

## 事前に用意するもの

macOS または Windows の PC で進めます。次のものを、それぞれ公式の手順でインストール・用意してください。

| もの | 用途 |
|---|---|
| [Git](https://git-scm.com/downloads) | リポジトリを取得する |
| [Git LFS](https://git-lfs.com) | 3D モデルなどの大きなファイルを取得する（インストール後に `git lfs install`） |
| [uv](https://docs.astral.sh/uv/getting-started/installation/) | Python 3.12 と仮想環境を用意する |
| [Claude Code](https://code.claude.com/docs) または [Codex](https://developers.openai.com/codex/cli) | コーディングエージェント（どちらか 1 つ） |
| OpenAI API キー | 文字起こし・応答・音声合成などのスクリプトで使う |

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

**必ずリポジトリ直下（`reachy-mini-workshop/`）で**起動します。エージェントが `script/` のお手本と `reachy_mini/` の SDK のソースを両方読めるようになります。

```sh
claude    # Claude Code の場合
codex     # Codex の場合
```

### 3. セットアップする

エージェントに頼んでも、自分で実行しても構いません。

**エージェントに頼む場合**の例:

> script/README.md の「インストール」の手順で、リポジトリ直下に仮想環境 `.reachy_mini_env` を作って、SDK と追加パッケージを入れて。終わったら `python script/02_gstreamer.py` で確認して。

**自分で実行する場合**は [script/README.md](script/README.md) の「インストール」のとおりです。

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

> シミュレータは起動済み。`python script/01_move.py` を実行して、何をしているか説明して。

頭が上を向いて傾き、アンテナが動けば成功です。あとは [スクリプト一覧](script/README.md) の `01` から順に、動かす → 読む → 改造する → 試す、を繰り返します。

## エージェントへの頼み方

- **お手本のスクリプトを名指しする**: 「`script/14_look_at_object.py` を参考に」と書くと、SDK の使い方を正しく真似してくれます
- **動かし方を伝える**: 「シミュレータは起動済み。`python script/〇〇.py` で試して」
- **確かめ方を決める**: 「画像を保存して確認して」「ログに角度を出して」
- **小さく頼む**: 1 つ動いたら次を頼む。いきなり全部は頼まない
- **エラーはそのまま貼る**: 動かなかったら、ターミナルの出力やログをそのまま渡す
- **新しいファイルは `script/` に作ってもらう**: 「`script/18_my_agent.py` として作って」のように番号と名前を指定すると、`common.py` をそのまま使えます

頼み方の例:

| やりたいこと | 頼み方の例 |
|---|---|
| 会話中に顔を目で追う | 「`13_face_follow.py` を参考に、`17_live.py` の会話中も顔を目で追うようにして」 |
| 「〇〇を見て」に応える | 「`14_look_at_object.py` の処理を `look_at_object` ツールにして、`16_conversation.py` の tools に加えて」 |
| 自作のダンス | 「`set_target` で sin 波を送り、頭とアンテナを 50Hz で動かすスクリプトを作って」 |
| SDK を調べる | 「`reachy_mini/src` を読んで、アンテナの角度を取得する方法を教えて」 |

ほかのお題は、スライドの Day 2 を見てください。

> [!NOTE]
> `reachy_mini/` の中には SDK 開発用の `AGENTS.md` / `CLAUDE.md` があり、「JS アプリを作る」「`reachy-mini-app-assistant` でアプリを作る」といった指示が書かれています。このワークショップでは、それには従わず `script/` のスクリプトをお手本にして進めます。エージェントがアプリの雛形を作ろうとしたら、「`script/` のスクリプトと同じ形で作って」と伝えてください。

## ディレクトリ構成

```
reachy-mini-workshop/
├── script/          # お手本のスクリプト（01〜17）と共通ヘルパー common.py
├── reachy_mini/     # Reachy Mini SDK（サブモジュール、v1.15.1）
├── slides/          # ワークショップのスライド（Marp、`npm run dev` でプレビュー）
├── .github/         # スライドを GitHub Pages にデプロイするワークフロー
├── asset/           # 画像など
├── .env             # OpenAI API キー（自分で作る）
└── .reachy_mini_env # Python の仮想環境（セットアップで作る）
```

## 実機につなぐ

スクリプトは書き換えずに、つなぐ先を変えるだけで実機でも動きます。

- **Reachy Mini Lite**: シミュレータを止め、ロボットを USB で PC につないで `reachy-mini-daemon` を起動する
- **Reachy Mini（Wireless）**: シミュレータを止め、ロボットを PC と同じ Wi-Fi につなぐ（デーモンはロボット本体で動いている）

## つまずいたら

[script/README.md の「トラブルシューティング」](script/README.md#トラブルシューティング) とスライドの「つまずいたら」を見てください。それでも解決しないときは、エラーをそのままエージェントに貼って相談しましょう。
