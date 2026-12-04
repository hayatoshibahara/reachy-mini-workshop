# .devcontainer

reachy-mini-workshop の開発コンテナ（主催者用）。参加者は macOS / Windows の PC で進めるので使わない（[README.md](../README.md)）。

Ubuntu 24.04、GPU、GStreamer と WebRTC のプラグイン（gst-plugins-rs）、MuJoCo の描画（EGL、Xvfb）、Node・Python・uv（mise）、Google Chrome（Marp でスライドを書き出す用）、`claude`・`codex` が入っている。各機で1つ常駐させ、手元の VS Code からホストに Remote-SSH で入り、Dev Containers で開いて使う。~/madsoft/.devcontainer と同じ方式で、他のコンテナと同じ機に並べて動かせる。

- `Dockerfile`: イメージの定義。
- `compose.yaml`: コンテナの起動の設定（GPU、マウント、named volume、restart policy）。
- `devcontainer.json`: VS Code（Dev Containers）から上のコンテナを開くための設定。拡張機能と、作ったあとに1回走るコマンドだけを書く。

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

スクリプト用の仮想環境は、参加者と同じ手順（[script/README.md](../script/README.md) の「インストール」）で、リポジトリ直下に `.reachy_mini_env` を作る（Linux なので `source .reachy_mini_env/bin/activate`）。`.vscode/settings.json` がこの環境の Python を指している。OpenAI API キーは、同じくリポジトリ直下の `.env` に書く。

## シミュレータを動かす

仮想環境を有効にした端末（tmux）で、どちらかを起動したままにする。

```bash
# カメラを使わないとき（MuJoCo の描画を止める）
reachy-mini-daemon --sim --scene minimal --headless

# シミュレータのカメラを使うとき（06_camera.py、11_camera_tool.py、14_look_at_object.py）
# --headless だとカメラの描画が止まる。--headless なしでは MuJoCo のウィンドウを開くので、Xvfb の上で動かす。
# カメラの画像は MUJOCO_GL=egl（compose.yaml）で GPU に描く
xvfb-run -a reachy-mini-daemon --sim --scene minimal
```

デーモンの API はポート 8000。VS Code のポート転送で手元から `http://localhost:8000/docs` を開ける。

このコンテナには音声とカメラのデバイスがない（ホストのデバイスもつないでいない）。マイク・スピーカー・PC のカメラを使うスクリプト（`04`、`05`、`09`、`13`、`15`〜`17` など）は、手元の macOS / Windows で確かめる。

## スライドの書き出し

```bash
npx @marp-team/marp-cli slides/workshop.md --pdf --allow-local-files
```

## 止め方と設定の反映

- 止める: `docker compose stop`（次に PC を起動しても上がらない）。起動: `docker compose start`。
- `Dockerfile` や `compose.yaml` を変えたら `docker compose up -d --build`（または「Dev Containers: Rebuild Container」）。コンテナが作り直される（tmux のセッションも消える）。volume は残るので、ログインはし直さなくてよい。
- `devcontainer.json` だけを変えたときは、コンテナを作り直さなくてよい（`postCreateCommand` は作り直したときだけ走る）。
