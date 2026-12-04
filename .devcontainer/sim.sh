#!/usr/bin/env bash
# コンテナの中でシミュレータ（デーモン）を起動する。tmux の中で動かしたままにする（Ctrl+C で停止）。
#
#   .devcontainer/sim.sh                # シミュレータのカメラも使える（Xvfb の上で MuJoCo のウィンドウを開く）
#   .devcontainer/sim.sh --headless     # カメラを使わないとき（MuJoCo の描画を止める）
#
# コンテナには音声のデバイスがないので、先に PulseAudio の仮想のスピーカー（null sink）を作り、既定の出力と入力にする。
# 入力はそのスピーカーのモニターなので、録音には再生した音だけが入る（何も再生していなければ無音）。
set -euo pipefail
cd "$(dirname "$0")/.."

SINK=virtual_speaker

if ! pactl info > /dev/null 2>&1; then
    # root で動かすと警告が出るが、コンテナの中なので問題ない
    pulseaudio --start --exit-idle-time=-1 2> /dev/null
fi
if ! pactl list short sinks | grep -qw "$SINK"; then
    pactl load-module module-null-sink sink_name="$SINK" sink_properties=device.description=VirtualSpeaker > /dev/null
fi
pactl set-default-sink "$SINK"
pactl set-default-source "$SINK.monitor"

# shellcheck disable=SC1091
source .reachy_mini_env/bin/activate
exec xvfb-run -a reachy-mini-daemon --sim --scene minimal "$@"
