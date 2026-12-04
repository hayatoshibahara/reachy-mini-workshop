#!/usr/bin/env bash
# python/ のスクリプトを、コンテナの中のシミュレータで一通り実行して確かめる。
# 先に別の端末（tmux）で .devcontainer/sim.sh を（--headless なしで）起動しておく。
#
#   .devcontainer/check.sh
#
# OpenAI API キー（環境変数 OPENAI_API_KEY か、リポジトリ直下の .env）があれば、API を使うスクリプトも実行する。
# 確かめられないもの: 13 の PC のカメラ、15 の実機のマイクアレイ、16 と 17 の会話（対話型）。
# 13〜17 で SDK を使う部分は check_sdk.py で確かめる。
set -uo pipefail
cd "$(dirname "$0")/.."

# shellcheck disable=SC1091
source .reachy_mini_env/bin/activate
export PYTHONUNBUFFERED=1

if ! curl -sf http://localhost:8000/api/daemon/status > /dev/null; then
    echo "デーモンにつながりません。別の端末で .devcontainer/sim.sh を起動してください。"
    exit 1
fi

LOG_DIR=$(mktemp -d)
passed=()
failed=()

run() {
    local name=$1
    shift
    local log="$LOG_DIR/$name.log"
    printf '%-28s' "$name"
    if timeout 300 "$@" > "$log" 2>&1; then
        echo "✅"
        passed+=("$name")
    else
        echo "❌（ログ: $log）"
        tail -5 "$log" | sed 's/^/    /'
        failed+=("$name")
    fi
}

run 01_move python python/01_move.py
run 02_gstreamer python python/02_gstreamer.py
run 03_devices python python/03_devices.py
run 04_record python python/04_record.py
run 05_play python python/05_play.py
run 06_camera python python/06_camera.py
run 10_vad python python/10_vad.py
run check_sdk python .devcontainer/check_sdk.py

if [[ -n "${OPENAI_API_KEY:-}" ]] || grep -qs '^OPENAI_API_KEY=.' .env; then
    run 07_transcribe python python/07_transcribe.py
    run 08_response python python/08_response.py "こんにちは、自己紹介して"
    run 09_tts python python/09_tts.py
    run 11_camera_tool python python/11_camera_tool.py
    run 12_move_tool python python/12_move_tool.py "うなずいて"
    run 14_look_at_object python python/14_look_at_object.py "アヒルを見て"
else
    echo "OpenAI API キーがないので、07〜09、11、12、14 は飛ばしました。"
fi

echo
echo "成功 ${#passed[@]} / 失敗 ${#failed[@]}（ログ: $LOG_DIR）"
[[ ${#failed[@]} -eq 0 ]]
