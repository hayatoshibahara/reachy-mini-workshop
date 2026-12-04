# .devcontainer

reachy-mini-workshop の開発コンテナ（主催者用）。参加者は macOS / Windows の PC で進めるので使わない（[README.md](../README.md)）。

Ubuntu 24.04、GPU、GStreamer と WebRTC のプラグイン（gst-plugins-rs）、MuJoCo の描画（EGL、Xvfb）、仮想の音声デバイス（PulseAudio）、Node・Python・uv（mise）、Google Chrome（Marp でスライドを書き出す用）、`claude`・`codex` が入っている。各機で1つ常駐させ、手元の VS Code からホストに Remote-SSH で入り、Dev Containers で開いて使う。~/madsoft/.devcontainer と同じ方式で、他のコンテナと同じ機に並べて動かせる。

- `Dockerfile`: イメージの定義。
- `compose.yaml`: コンテナの起動の設定（GPU、マウント、named volume、restart policy）。
- `devcontainer.json`: VS Code（Dev Containers）から上のコンテナを開くための設定。拡張機能と、作ったあとに1回走るコマンドだけを書く。
- `sim.sh`: コンテナの中でシミュレータを起動する（仮想の音声デバイスを用意してから）。
- `check.sh`、`check_sdk.py`: `python/` のスクリプトをシミュレータで一通り確かめる。

## 仕組み

開発コンテナは各機で1つ常駐する。PC の起動と同時に起動し、VS Code を閉じても止まらない（`compose.yaml` の `restart: unless-stopped` と、`devcontainer.json` の `shutdownAction: none`）。

- 手元の VS Code は Remote-SSH でホストに入り、ホストの VS Code のサーバーから Dev Containers が `docker exec` でコンテナに入る。
- Dev Containers は、ホストで `docker compose up -d` したコンテナを、compose のプロジェクト名（`name: reachy-mini-workshop`）とサービス名（`dev`）で見つけ、作り直さずにつなぐ。
- 環境変数（`compose.yaml` の `environment:`、Dockerfile の `ENV`）は、`docker exec` で始まるプロセス（VS Code の端末、tmux）にそのまま入る。

認証情報とキャッシュは named volume（`reachy-mini-workshop-*`）に置く。コンテナを作り直しても残る。

| volume | コンテナのパス | 中身 |
| --- | --- | --- |
| `reachy-mini-workshop-claude` | `/root/.claude` | Claude Code のログインと会話（`CLAUDE_CONFIG_DIR` で `.claude.json` もここ） |
| `reachy-mini-workshop-codex` | `/root/.codex` | Codex のログイン |
| `reachy-mini-workshop-vscode-server` | `/root/.vscode-server` | VS Code のサーバーと拡張機能 |
| `reachy-mini-workshop-huggingface` | `/root/.cache/huggingface` | SDK の顔検出のモデルなど |
| `reachy-mini-workshop-torch` | `/root/.cache/torch` | Silero VAD（`torch.hub`） |
| `reachy-mini-workshop-uv` | `/root/.cache/uv` | uv のキャッシュ |

## ホストの準備（各機で1回）

madsoft のコンテナを動かしている機では済んでいるので飛ばしてよい。

```bash
# ログインしなくても rootless docker とコンテナが起動するようにする
systemctl --user enable docker && sudo loginctl enable-linger "$USER"
# docker CLI を rootless の daemon に向ける。~/.docker/config.json に残るので、シェルの設定を読まない Dev Containers からも効く
docker context use rootless
```

- NVIDIA ドライバと NVIDIA Container Toolkit を入れ、`/etc/nvidia-container-runtime/config.toml` に `[nvidia-container-cli] no-cgroups = true` を設定する（rootless で GPU を使うため）。
- ホストで OpenSSH が動いていて、手元から鍵で入れることを確かめる。
- `~/.gitconfig`（`user.name` と `user.email`）を置く。ないとコンテナが起動しない。

## コンテナを作る（各機で1回）

```bash
# ホストで
git clone --recurse-submodules git@github.com:hayatoshibahara/reachy-mini-workshop ~/reachy-mini-workshop
cd ~/reachy-mini-workshop/.devcontainer
docker compose up -d --build
```

初回のビルドは、WebRTC のプラグインを Rust でビルドするので数分かかる。ここで作らずに、VS Code の「Reopen in Container」から作っても同じコンテナになる。

## 入り方

- VS Code: Remote-SSH でホスト（例: `ubuntu4`）に接続し、`~/reachy-mini-workshop` を開く。「Reopen in Container」でコンテナに入る。初回だけ `postCreateCommand` が GPU・GStreamer と各ツールの版を表示する。次からは「最近開いた項目」から直接開ける。
- 端末: ホストに `ssh ubuntu4` で入り、`docker exec -it reachy-mini-workshop tmux new -A -s main`。シミュレータのデーモンのように動かし続けるものは tmux の中で回す（`Ctrl-b d` で抜けても動き続ける）。

## 入ってから（1回）

```bash
claude        # ログイン。volume に残る
codex login
```

スクリプト用の仮想環境は、参加者と同じ手順（[python/README.md](../python/README.md) の「インストール」）で、リポジトリ直下に `.reachy_mini_env` を作る（Linux なので `source .reachy_mini_env/bin/activate`）。`.vscode/settings.json` がこの環境の Python を指している。OpenAI API キーは、同じくリポジトリ直下の `.env` に書く。

## シミュレータを動かす

端末（tmux）で `.devcontainer/sim.sh` を起動したままにする（`Ctrl + c` で停止）。仮想環境は中で有効にする。

```bash
# シミュレータのカメラも使う（06_camera.py、11_camera_tool.py、14_look_at_object.py、check.sh）
.devcontainer/sim.sh

# カメラを使わないとき（MuJoCo の描画を止める）
.devcontainer/sim.sh --headless
```

`sim.sh` がしていること:

- **仮想の音声デバイス**: コンテナには音声のデバイスがない。そのままだとデーモンのメディアのパイプラインが起動に失敗し、`media_backend="default"` のスクリプトは、音声を使わないもの（`01`、`06` など）まで接続の時点で止まる。そこで PulseAudio の null sink（`virtual_speaker`）を作り、既定の出力にする。入力はそのモニターなので、録音には再生した音だけが入る（何も再生していなければ無音）。
- **Xvfb**: `--headless` なしではデーモンが MuJoCo のウィンドウを開くので、Xvfb の上で動かす（`--headless` だとカメラの描画も止まる）。カメラの画像は `MUJOCO_GL=egl`（compose.yaml）で GPU に描く。

デーモンの API はポート 8000。VS Code のポート転送で手元から `http://localhost:8000/docs` を開ける。

## スクリプトを一通り確かめる

`sim.sh` を（`--headless` なしで）起動した状態で、別の端末から実行する。SDK を更新したときや、スクリプトを直したときに使う。

```bash
.devcontainer/check.sh
```

- `01`〜`06`、`10` を実行し、`13`〜`17` で SDK を使う部分（顔検出、モーションのツール、画素の方を向く計算、DoA のエンドポイント、録音しながらの再生）を `check_sdk.py` で確かめる。
- OpenAI API キー（`.env` か環境変数 `OPENAI_API_KEY`）があれば、`07`〜`09`、`11`、`12`、`14` も実行する。`403 ... does not have access to model` は、キーのプロジェクトでそのモデルが許可されていない（OpenAI の Project settings → Limits で許可する）。
- 確かめられないもの: `13` の PC のカメラ、`15` の実機のマイクアレイ（シミュレータでは DoA の値がない）、`16` と `17` の会話（対話型）。これらは手元の macOS / Windows や実機で確かめる。

## スライドの書き出し

```bash
npx @marp-team/marp-cli slides/workshop.md --pdf --allow-local-files
```

## 止め方と設定の反映

- 止める: `docker compose stop`（次に PC を起動しても上がらない）。起動: `docker compose start`。
- `Dockerfile` や `compose.yaml` を変えたら `docker compose up -d --build`（または「Dev Containers: Rebuild Container」）。コンテナが作り直される（tmux のセッションも消える）。volume は残るので、ログインはし直さなくてよい。
- `devcontainer.json` だけを変えたときは、コンテナを作り直さなくてよい（`postCreateCommand` は作り直したときだけ走る）。
