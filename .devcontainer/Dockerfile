# syntax=docker/dockerfile:1
# reachy-mini-workshop の開発コンテナ。スクリプトとスライドの作業、シミュレータでの動作確認をこのコンテナで行う。
# ~/hayatoshibahara-website/.devcontainer/Dockerfile（~/madsoft/.devcontainer を最小限に絞ったもの）を元にしている。
#
# 参加者は macOS / Windows の手元の PC で進める（README.md）。このコンテナは主催者がホストで使うためのもので、
# Linux で SDK を動かすのに要るもの（GStreamer、WebRTC のプラグイン、PyGObject のビルドに要るもの）を足している。
# GPU のドライバ側のライブラリ（EGL を含む）は、NVIDIA Container Toolkit がホストから入れる（compose.yaml）

# ---- WebRTC のプラグイン（gst-plugins-rs）のビルド --------------------------------
# Linux では webrtcsink / webrtcbin 系のプラグインが apt で入らないので、Rust でビルドする。
# 手順は SDK の文書（reachy_mini/docs/source/SDK/gstreamer-installation.md）のまま
FROM ubuntu:24.04 AS gst-plugins-rs

RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        build-essential ca-certificates curl git pkg-config libssl-dev \
        libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev libgstreamer-plugins-bad1.0-dev \
    && rm -rf /var/lib/apt/lists/*

RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
ENV PATH=/root/.cargo/bin:$PATH
RUN cargo install cargo-c --locked

# 0.14.5 は webrtcsink のデッドロック修正を含む（SDK の文書と同じ版）
ARG GST_PLUGINS_RS_VERSION=0.14.5
RUN git clone --depth 1 --branch ${GST_PLUGINS_RS_VERSION} \
        https://gitlab.freedesktop.org/gstreamer/gst-plugins-rs.git /src
WORKDIR /src
# libdir を固定し、アーキテクチャ（x86_64-linux-gnu など）の付かないパスにする
RUN cargo cinstall -p gst-plugin-webrtc --release \
        --prefix=/opt/gst-plugins-rs --libdir=/opt/gst-plugins-rs/lib

# ---- 開発コンテナ ----------------------------------------------------------------
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        git \
        # asset/ などの大きなファイル（README.md の前提環境と同じ）
        git-lfs \
        # git の SSH リモート用。鍵は手元の SSH エージェントを使う（Dev Containers がコンテナに転送する）
        openssh-client \
        # 端末のセッションを、VS Code を閉じたり接続が切れたりしても残すため
        tmux \
        wget \
        build-essential \
    && rm -rf /var/lib/apt/lists/*

# GStreamer と、PyGObject（SDK が Linux で使う。pip / uv がソースからビルドする）のビルドに要るもの。
# 一覧は SDK の文書（GStreamer のインストール、Ubuntu/Debian 向け）に、gst-inspect-1.0 などの道具を足したもの。
# Ubuntu 24.04 の GStreamer は 1.24 で、SDK が求める版を満たす
RUN apt-get update && apt-get install -y --no-install-recommends \
        libgstreamer-plugins-bad1.0-dev \
        libgstreamer-plugins-base1.0-dev \
        libgstreamer1.0-dev \
        libglib2.0-dev \
        libssl-dev \
        libgirepository1.0-dev \
        libcairo2-dev \
        libportaudio2 \
        libnice10 \
        gstreamer1.0-tools \
        gstreamer1.0-plugins-base \
        gstreamer1.0-plugins-good \
        gstreamer1.0-plugins-bad \
        gstreamer1.0-alsa \
        gstreamer1.0-nice \
        alsa-utils \
    && rm -rf /var/lib/apt/lists/*

# 仮想の音声デバイス。コンテナには音声のデバイスがなく、そのままだとデーモンのメディアのパイプラインが起動に失敗し、
# media_backend="default" のスクリプトは音声を使わないもの（01、06 など）まで接続で止まる。
# PulseAudio の null sink を既定の出力と入力にして動かす（.devcontainer/sim.sh）
RUN apt-get update && apt-get install -y --no-install-recommends \
        pulseaudio \
        pulseaudio-utils \
        gstreamer1.0-pulseaudio \
    && rm -rf /var/lib/apt/lists/*

COPY --from=gst-plugins-rs /opt/gst-plugins-rs /opt/gst-plugins-rs
ENV GST_PLUGIN_PATH=/opt/gst-plugins-rs/lib

# MuJoCo の描画。シミュレータのカメラ（mujoco.Renderer）は MUJOCO_GL=egl で GPU に描く（compose.yaml）。
# デーモンを --headless なしで動かすと MuJoCo のウィンドウ（GLFW）を開くので、Xvfb の上で動かす（README.md）
RUN apt-get update && apt-get install -y --no-install-recommends \
        libegl1 \
        libgl1 \
        libglfw3 \
        xvfb \
        xauth \
    && rm -rf /var/lib/apt/lists/*

# Google Chrome と日本語・絵文字のフォント: Marp でスライド（slides/workshop.md）を PDF や画像に書き出すため。
# Ubuntu 24.04 の chromium は snap 版で、コンテナでは動かないので、公式の .deb を入れる
RUN wget -q https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb -O /tmp/chrome.deb \
    && apt-get update && apt-get install -y --no-install-recommends \
        /tmp/chrome.deb \
        fonts-noto-cjk \
        fonts-noto-color-emoji \
    && rm -rf /tmp/chrome.deb /var/lib/apt/lists/*

# mise: Node と Python、uv の版を一元管理する。
# スクリプト用の仮想環境（.reachy_mini_env）は、参加者と同じ手順（python/README.md）で uv が作る
ENV PATH=/root/.local/bin:/root/.local/share/mise/shims:$PATH
RUN curl -fsSL https://mise.run | sh
RUN mise use --global node@24 python@3.12 uv@latest

# pnpm と AI CLI
ENV PNPM_HOME="/usr/local/pnpm"
ENV PATH="$PNPM_HOME/bin:$PATH"
RUN wget -qO- https://get.pnpm.io/install.sh | env ENV="$HOME/.bashrc" SHELL="$(which bash)" bash -
RUN pnpm install --global @openai/codex \
    && pnpm install --global --allow-build=@anthropic-ai/claude-code @anthropic-ai/claude-code \
    && pnpm store prune \
    && mkdir --parents /root/.codex /root/.claude

# パスは devcontainer の慣例（/workspaces/<フォルダ名>）。compose.yaml のバインドマウントの target と同じ
WORKDIR /workspaces/reachy-mini-workshop

# tmux のホイールで履歴を遡れるようにする。各人が ~/.tmux.conf で上書きできるよう /etc に置く
RUN echo 'set -g mouse on' > /etc/tmux.conf
