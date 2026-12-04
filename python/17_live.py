"""gpt-live-1.1 を使った全二重（full duplex）の会話デモ。

16_conversation.py は「録音 → VAD → STT → 応答生成 → TTS」を順番に呼ぶカスケード型で、
ロボットが話している間は聞けず、こちらも決められた秒数しか話せない。
このスクリプトはマイク音声を Live API（v1/live/sessions）へ流し続け、返ってきた音声を
そのまま再生する。聞きながら話せるので、相槌や割り込みもモデルが扱う。

ダンスやカメラなどのツールは、音声モデルではなく裏側の Responses モデル（delegation）が担当する。
音声モデルが「これは調べる・動く必要がある」と判断すると Responses モデルに仕事を渡し、
Responses モデルが呼んだ関数（play_robot_move / capture_camera_image）をこのスクリプトが実行する。

使い方: python python/17_live.py   （Ctrl+C で終了）
ロボット自身の声は、エコーキャンセル（シミュレータでは PC 側のソフトウェア、実機ではマイクアレイ）で取り除かれる。
"""

import asyncio
import base64
from types import SimpleNamespace

import numpy as np
from openai import AsyncOpenAI
from reachy_mini import ReachyMini

from common import (
    CAMERA_TOOL,
    LLM_MODEL,
    REACHY_MINI_EXPRESSIVE_SYSTEM_PROMPT,
    build_move_tool,
    get_client,
    run_tool_call,
)

# TODO: 13〜15 のデモを、この会話の中でも使えるようにする
# - 顔のトラッキング（13_face_follow.py）: 会話中は話し相手の顔を目で追う（音声の処理と並行して動かす）
# - 物を見る（14_look_at_object.py）: 「アヒルを見て」に応えるツール（look_at_object）として、delegation の tools に加える
# - 音の到来方向（15_doa.py）: 話しかけられた方向に振り向く（実機のみ）

LIVE_MODEL = "gpt-live-1.1"
# Live API の WebSocket は 16000Hz / 24000Hz のモノラル 16bit PCM。Reachy Mini の音声は 16000Hz
LIVE_RATE = 16000

# 音声モデル（フロント）への指示。話し方・割り込み・いつ仕事を渡すかを書く
LIVE_INSTRUCTIONS = """\
あなたは「Reachy Mini」という卓上サイズの小型ロボットです。
丸い頭とアンテナ、かわいい見た目を持ち、好奇心旺盛で人懐っこい相棒として日本語で話します。

# 話し方
- 1〜2文の短い話し言葉で、テンポよく返す
- 相手が話している間は、ときどき短い相槌を入れてよい

# 割り込み
- 相手が話し始めたら、自分の発話はすぐ切り上げて聞く側に回る

# 仕事を渡すとき（delegation）
- 体を動かす（踊る・うなずく・感情を表す）とき、カメラで目の前を見るときは、必ず仕事を渡す
- 嬉しい・驚いたなど感情が動いた場面でも、仕事を渡して体で表現する
- 仕事を渡したら、結果を待つ間は短く「ちょっと見てみるね」などと伝える
"""

# 裏側の Responses モデルへの指示。16 と同じく、ほぼ毎回体で表現させる
BACKEND_INSTRUCTIONS = REACHY_MINI_EXPRESSIVE_SYSTEM_PROMPT


def to_pcm16_b64(samples: np.ndarray, sr: int) -> str:
    """Reachy Mini のマイク音声（float32, (N, ch)）を Live API 用のモノラル 16bit PCM にする。"""
    mono = samples.mean(axis=1) if samples.ndim == 2 else samples
    mono = resample(mono, sr, LIVE_RATE)
    pcm = (np.clip(mono, -1.0, 1.0) * 32767).astype("<i2")
    return base64.b64encode(pcm.tobytes()).decode("ascii")


def from_pcm16_b64(delta: str, sr: int) -> np.ndarray:
    """Live API の音声（base64 の 16bit PCM）を、再生用の float32 モノラルにする。"""
    pcm = np.frombuffer(base64.b64decode(delta), dtype="<i2")
    return resample(pcm.astype(np.float32) / 32768.0, LIVE_RATE, sr)


def resample(x: np.ndarray, src: int, dst: int) -> np.ndarray:
    if src == dst or len(x) == 0:
        return x.astype(np.float32)
    n = int(round(len(x) * dst / src))
    return np.interp(np.linspace(0, len(x), n, endpoint=False), np.arange(len(x)), x).astype(np.float32)


async def stream_microphone(mini, conn, started: asyncio.Event):
    """マイク音声を取り続け、Live API に送り続ける（ロボットが話している間も止めない）。"""
    await started.wait()
    in_sr = mini.media.get_input_audio_samplerate()
    while True:
        samples = mini.media.get_audio_sample()
        if samples is None:
            await asyncio.sleep(0.01)
            continue
        await conn.session.input_audio.append(audio=to_pcm16_b64(samples, in_sr))


class Transcript:
    """全二重なので、あなたとロボットの書き起こしが交互に流れてくる。話者が変わったら改行する。"""

    def __init__(self):
        self.speaker = None

    def write(self, speaker: str, text: str):
        if speaker != self.speaker:
            print(f"\n{speaker}: ", end="")
            self.speaker = speaker
        print(text, end="", flush=True)

    def note(self, text: str):
        print(f"\n  [{text}]", end="", flush=True)
        self.speaker = None


async def handle_events(mini, conn, registry, started: asyncio.Event):
    out_sr = mini.media.get_output_audio_samplerate()
    transcript = Transcript()
    # 裏側の Responses モデルが呼んだ関数。応答（response.completed）が終わったら結果をまとめて返す
    pending: dict[str, asyncio.Task] = {}

    async for event in conn:
        if event.type == "session.started":
            print(f"接続しました（session: {event.session.id}）。話しかけてください。Ctrl+C で終了します。")
            started.set()

        elif event.type == "session.output_audio.delta":
            # 届いた順に流し込む。Head Wobbling はこの再生音に合わせて頭を揺らす
            mini.media.push_audio_sample(from_pcm16_b64(event.delta, out_sr))

        elif event.type == "session.input_transcript.delta":
            transcript.write("あなた", event.delta)

        elif event.type == "session.output_transcript.delta":
            transcript.write("Reachy Mini", event.delta)

        elif event.type == "session.delegation.created":
            transcript.note("裏側のモデルに仕事を渡しました")

        elif event.type == "response.event":
            nested = event.event
            kind = nested.get("type")
            item = nested.get("item") or {}

            if kind == "response.output_item.done" and item.get("type") == "function_call":
                call = SimpleNamespace(name=item["name"], arguments=item.get("arguments"))
                transcript.note(f"ツール実行: {item['name']} {item.get('arguments') or ''}")
                # 動きの再生は数秒かかるので、待たずに音声の処理を続ける
                pending[item["call_id"]] = asyncio.create_task(run_tool_call(mini, call, registry))

            elif kind in ("response.completed", "response.incomplete", "response.failed") and pending:
                for call_id, task in pending.items():
                    try:
                        output = await task
                    except Exception as e:  # 失敗も結果として返さないと、続きが生成されない
                        output = f"失敗しました: {e}"
                    # output は文字列か、カメラ画像（input_image）のリスト
                    await conn.response.item.create(
                        item={"type": "function_call_output", "call_id": call_id, "output": output}
                    )
                pending.clear()
                await conn.response.create()

        elif event.type == "error":
            transcript.note(f"エラー: {event.error.code} {event.error.message}")

        elif event.type == "session.closed":
            print(f"\nセッション終了（{event.reason}）")
            return


async def main(mini):
    registry, play_move_tool = build_move_tool()
    client = AsyncOpenAI(api_key=get_client().api_key)

    mini.enable_wobbling()
    mini.media.start_recording()
    mini.media.start_playing()

    async with client.live.connect() as conn:
        await conn.session.start(
            session={
                "model": LIVE_MODEL,
                "instructions": LIVE_INSTRUCTIONS,
                "audio": {
                    "format": {"type": "audio/pcm", "rate": LIVE_RATE},
                    "output": {"voice": "marin"},
                },
                "delegation": {
                    "type": "responses",
                    "responses": {
                        "model": LLM_MODEL,
                        "instructions": BACKEND_INSTRUCTIONS,
                        "tools": [CAMERA_TOOL, play_move_tool],
                    },
                },
            }
        )

        started = asyncio.Event()
        mic = asyncio.create_task(stream_microphone(mini, conn, started))
        try:
            await handle_events(mini, conn, registry, started)
        except asyncio.CancelledError:
            await conn.session.close()
        finally:
            mic.cancel()
            mini.media.stop_recording()
            mini.media.stop_playing()


with ReachyMini(media_backend="default") as mini:
    try:
        asyncio.run(main(mini))
    except KeyboardInterrupt:
        print("\n終了しました")
