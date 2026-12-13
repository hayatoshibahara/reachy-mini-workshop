"""英語初心者向けの「英語の先生」Reachy Mini（gpt-live-1.1 の全二重会話）。

python/17_live.py をもとに、遅延を減らして体での表現を増やした版。17 との違い:

1. 感情のジェスチャーを「ツール呼び出し」ではなく Decisions トリガーで決める
   17 は音声モデル → 裏側のモデル（delegation）→ play_robot_move → 再生が終わるまで待つ、の順で、
   動きが声より何秒も遅れ、その間は続きの声も止まっていた。
   ここでは Live セッションの triggers に「今の発話に合うジェスチャーは？」という質問を登録しておく。
   サーバーが書き起こしを見ながら並行して判定し（decision.event）、届いた瞬間に動き始める。
   声の生成は一切待たない。さらに "Great job!" などのキーワードでも即座に動く（API 待ちゼロ）。
2. 体の制御を 1 本のループ（body.py）にまとめた
   待機中は呼吸、相手が話すと首をかしげて耳を傾ける、感情はなめらかに混ぜて再生、話している間は
   Head Wobbling。動きどうしがぶつからず、音声の処理を止めない。
3. 割り込み（barge-in）で、スピーカーにたまった声を捨てる
   学習者が話し始めて、モデルが声の生成を止めたら、再生待ちの音声をすぐ消す。
4. カメラだけを裏側のモデルに渡す（delegation）
   「What's this?」で物を見せると、カメラで撮って何が写っているかを答え、単語を教えてくれる。
   画像の取得は別スレッドで行い、イベントの処理を止めない。

使い方（リポジトリ直下で、デーモンを起動した状態で）:
    python english_teacher/teacher.py
    python english_teacher/teacher.py --no-triggers   # トリガーが使えないときは、キーワードだけで動く
Ctrl+C で終了。
"""

import sys

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

import argparse
import asyncio
import base64
import os
import re
import time
from io import BytesIO
from pathlib import Path

import numpy as np
from openai import AsyncOpenAI
from reachy_mini import ReachyMini

from body import Body, load_moves
from prompts import CAMERA_TOOL, OPENING_CUE, TEACHER_INSTRUCTIONS, TRIGGERS, VISION_INSTRUCTIONS

ROOT = Path(__file__).resolve().parent.parent

LIVE_MODEL = "gpt-live-1.1"
VISION_MODEL = "gpt-6-luna"  # カメラ担当（delegation）のモデル
VOICE = "marin"
LIVE_RATE = 16000  # Live API の WebSocket は 16000 / 24000Hz のモノラル 16bit PCM
MIN_CONFIDENCE = 0.45  # Decisions の答えをどのくらい信じたら動くか
BARGE_IN_FLUSH = True

# ロボット自身の発話に、これが出てきたらすぐ動く（API を待たない、いちばん速い経路）
KEYWORD_GESTURES = [
    (re.compile(r"\b(great job|good job|well done|perfect|excellent|fantastic|awesome)\b", re.I), "praise"),
    (re.compile(r"\b(hello|hi there|nice to meet you|welcome|goodbye|bye|see you)\b", re.I), "greeting"),
    (re.compile(r"\b(ha ?ha|hehe|so funny)\b", re.I), "laugh"),
    (re.compile(r"\b(wow|whoa|really\?|amazing)\b", re.I), "surprised"),
    (re.compile(r"\b(hmm+|let me think|let me see)\b", re.I), "thinking"),
    (re.compile(r"\b(oh no|i'm sorry|too bad)\b", re.I), "sympathy"),
    (re.compile(r"\b(yay|hooray|let's dance)\b", re.I), "excited"),
    (re.compile(r"\b(say it with me|try again|you can do it|don't worry)\b", re.I), "encourage"),
    (re.compile(r"\b(yes|that's right|correct|exactly)\b", re.I), "agree"),
]


# ---------------- 音声の変換 ----------------

def resample(x: np.ndarray, src: int, dst: int) -> np.ndarray:
    if src == dst or len(x) == 0:
        return x.astype(np.float32)
    n = int(round(len(x) * dst / src))
    return np.interp(np.linspace(0, len(x), n, endpoint=False), np.arange(len(x)), x).astype(np.float32)


def to_pcm16_b64(mono: np.ndarray, sr: int) -> str:
    pcm = (np.clip(resample(mono, sr, LIVE_RATE), -1.0, 1.0) * 32767).astype("<i2")
    return base64.b64encode(pcm.tobytes()).decode("ascii")


def from_pcm16_b64(delta: str, sr: int) -> np.ndarray:
    pcm = np.frombuffer(base64.b64decode(delta), dtype="<i2")
    return resample(pcm.astype(np.float32) / 32768.0, LIVE_RATE, sr)


# ---------------- カメラ ----------------

def capture_jpeg_data_url(mini, timeout: float = 3.0) -> str | None:
    """カメラ画像を 1 枚撮って data URL にする（time.sleep で待つので、別スレッドで呼ぶ）。"""
    from PIL import Image

    deadline = time.monotonic() + timeout
    frame = mini.media.get_frame()
    while frame is None and time.monotonic() < deadline:
        time.sleep(0.05)
        frame = mini.media.get_frame()
    if frame is None:
        return None
    image = Image.fromarray(frame[:, :, ::-1])  # BGR -> RGB
    image.thumbnail((768, 768))  # 小さくして送る量と処理時間を減らす
    buf = BytesIO()
    image.save(buf, format="JPEG", quality=85)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


async def run_camera_tool(mini, body: Body):
    body.look_down_until = time.monotonic() + 2.5
    url = await asyncio.to_thread(capture_jpeg_data_url, mini)
    if url is None:
        return "The camera image is not available right now. Tell the learner you cannot see it."
    return [{"type": "input_image", "image_url": url, "detail": "auto"}]


# ---------------- 表示 ----------------

class Transcript:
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


# ---------------- セッション ----------------

class TeacherSession:
    def __init__(self, mini, body: Body, use_triggers: bool, vision_model: str, voice: str, fast_vision: bool = True):
        self.mini = mini
        self.fast_vision = fast_vision
        self.body = body
        self.use_triggers = use_triggers
        self.vision_model = vision_model
        self.voice = voice
        self.transcript = Transcript()
        self.out_sr = mini.media.get_output_audio_samplerate()
        self.in_sr = mini.media.get_input_audio_samplerate()
        self.last_out_audio = 0.0  # 最後に声が届いた時刻
        self.last_in_text = 0.0  # 最後に学習者の書き起こしが届いた時刻
        self.robot_buf = ""  # このターンの先生の発話（キーワード用）
        self.kw_pos = 0
        self.started = asyncio.Event()
        self.startup_error: str | None = None

    def session_config(self) -> dict:
        config = {
            "model": LIVE_MODEL,
            "instructions": TEACHER_INSTRUCTIONS,
            "audio": {"format": {"type": "audio/pcm", "rate": LIVE_RATE}, "output": {"voice": self.voice}},
            "delegation": {
                "type": "responses",
                "responses": {
                    "model": self.vision_model,
                    "instructions": VISION_INSTRUCTIONS,
                    "tools": [CAMERA_TOOL],
                },
            },
        }
        if self.fast_vision:  # 考える量を減らして、カメラの答えを速く返す
            config["delegation"]["responses"]["reasoning"] = {"effort": "none"}  # gpt-6-luna は minimal に非対応
        if self.use_triggers:
            config["triggers"] = TRIGGERS
        return config

    # ---- マイク → Live API ----

    async def stream_microphone(self, conn):
        await self.started.wait()
        noise_floor = 0.01
        while True:
            samples = self.mini.media.get_audio_sample()
            if samples is None:
                await asyncio.sleep(0.005)
                continue
            mono = samples.mean(axis=1) if samples.ndim == 2 else samples
            await conn.session.input_audio.append(audio=to_pcm16_b64(mono, self.in_sr))

            # 声の大きさで「話しかけられた」をすぐ体に伝える（書き起こしを待たない）。
            # ロボットが話している間は、自分の声を拾うので使わない
            rms = float(np.sqrt(np.mean(mono**2))) if len(mono) else 0.0
            now = time.monotonic()
            robot_quiet = now > self.body.speaking_until + 0.3
            if robot_quiet and rms < noise_floor * 2:
                noise_floor = 0.98 * noise_floor + 0.02 * max(rms, 1e-4)
            if robot_quiet and rms > max(0.015, noise_floor * 4):
                self.body.listening_until = now + 0.8

    # ---- 割り込み: モデルが声を止めたら、スピーカーにたまった声も捨てる ----

    async def barge_in_watchdog(self):
        audio = getattr(self.mini.media, "audio", None)
        clear = getattr(audio, "clear_player", None)
        if not BARGE_IN_FLUSH or clear is None:
            return
        while True:
            await asyncio.sleep(0.05)
            now = time.monotonic()
            queued = self.body.speaking_until - now
            interrupted = self.last_in_text > self.last_out_audio and now - self.last_out_audio > 0.3
            if queued > 0.4 and interrupted:
                clear()
                self.body.speaking_until = now
                self.transcript.note("割り込まれたので、話すのをやめました")

    # ---- Live API のイベント ----

    def on_output_audio(self, delta: str):
        samples = from_pcm16_b64(delta, self.out_sr)
        self.mini.media.push_audio_sample(samples)
        now = time.monotonic()
        self.last_out_audio = now
        self.body.speaking_until = max(self.body.speaking_until, now) + len(samples) / self.out_sr

    def on_robot_text(self, delta: str):
        self.transcript.write("Teacher", delta)
        # キーワードで即座にジェスチャー。単語が 2 つの delta にまたがっても拾えるよう、ターンの文字列をためて探す。
        # 前回までに見た位置（kw_pos）より後ろで終わる一致だけを使い、同じ言葉で何度も動かない
        self.robot_buf += delta
        hits = []
        for pattern, gesture in KEYWORD_GESTURES:
            for m in pattern.finditer(self.robot_buf, max(0, self.kw_pos - 30)):
                if m.end() > self.kw_pos:
                    hits.append((m.end(), gesture))
        self.kw_pos = len(self.robot_buf)
        for _, gesture in sorted(hits, reverse=True):  # いちばん新しい言葉を優先
            if self.body.gesture(gesture):
                break

    def on_learner_text(self, delta: str):
        self.transcript.write("You", delta)
        now = time.monotonic()
        self.last_in_text = now
        self.body.listening_until = now + 1.2
        self.robot_buf, self.kw_pos = "", 0  # 先生の次のターンは、新しく探し直す

    def on_decision(self, event):
        decision = event.event.decision
        robot_turn = event.source_event_type == "session.output_transcript.delta"
        for answer in decision.answers:
            if answer.type != "choice" or answer.choice in ("none", False):
                continue
            if answer.confidence < MIN_CONFIDENCE:
                continue
            # 学習者の発話へのリアクションは、ロボットが話していないときだけ
            if not robot_turn and time.monotonic() < self.body.speaking_until:
                continue
            name = self.body.gesture(str(answer.choice))
            if name:
                who = "先生の気持ち" if robot_turn else "聞き手の反応"
                self.transcript.note(f"{who}: {answer.choice} → {name}（{answer.confidence:.2f}）")

    async def handle_events(self, conn):
        pending: dict[str, asyncio.Task] = {}

        async for event in conn:
            kind = event.type

            if kind == "session.started":
                print(f"接続しました（session: {event.session.id}）。英語で話しかけてみてください。Ctrl+C で終了。")
                self.started.set()
                # 先生から授業を始めてもらう
                await conn.session.commentary.append(content=OPENING_CUE, delegation_id=None)

            elif kind == "session.output_audio.delta":
                self.on_output_audio(event.delta)

            elif kind == "session.output_transcript.delta":
                self.on_robot_text(event.delta)

            elif kind == "session.input_transcript.delta":
                self.on_learner_text(event.delta)

            elif kind == "decision.event":
                if event.event.type == "decision.completed":
                    self.on_decision(event)

            elif kind == "session.delegation.created":
                self.transcript.note("カメラで見ています…")
                self.body.look_down_until = time.monotonic() + 4.0
                self.body.gesture("look", force=True)

            elif kind == "response.event":
                nested = event.event
                ntype = nested.get("type")
                item = nested.get("item") or {}
                if ntype == "response.output_item.done" and item.get("type") == "function_call":
                    if item.get("name") == "capture_camera_image":
                        pending[item["call_id"]] = asyncio.create_task(run_camera_tool(self.mini, self.body))
                    else:
                        pending[item["call_id"]] = asyncio.create_task(asyncio.sleep(0, f"Unknown tool {item.get('name')}"))
                elif ntype in ("response.completed", "response.incomplete", "response.failed") and pending:
                    for call_id, task in pending.items():
                        try:
                            output = await task
                        except Exception as e:  # 失敗も結果として返さないと、続きが生成されない
                            output = f"Failed: {e}"
                        await conn.response.item.create(
                            item={"type": "function_call_output", "call_id": call_id, "output": output}
                        )
                    pending.clear()
                    await conn.response.create()

            elif kind == "error":
                message = f"{event.error.code} {event.error.message}"
                self.transcript.note(f"エラー: {message}")
                if not self.started.is_set():
                    self.startup_error = message  # 設定が受け付けられなかった。main() で設定を減らして接続し直す
                    return
                elif self.use_triggers and "trigger" in message.lower():
                    # 途中でトリガーが使えなくなったら外して、キーワードだけで続ける
                    self.use_triggers = False
                    await conn.session.update(session={"triggers": []})

            elif kind == "session.closed":
                print(f"\nセッション終了（{event.reason}）")
                return

    async def run(self, client: AsyncOpenAI):
        async with client.live.connect() as conn:
            await conn.session.start(session=self.session_config())
            tasks = [
                asyncio.create_task(self.stream_microphone(conn)),
                asyncio.create_task(self.barge_in_watchdog()),
            ]
            try:
                await self.handle_events(conn)
            except asyncio.CancelledError:
                await conn.session.close()
                raise
            finally:
                for t in tasks:
                    t.cancel()


def load_api_key() -> str:
    from dotenv import load_dotenv

    load_dotenv(ROOT / ".env")
    key = os.getenv("OPENAI_API_KEY")
    assert key, "OPENAI_API_KEY が設定されていません。リポジトリ直下に `.env` を作成してください。"
    return key


async def main(mini, args):
    print("モーションを読み込み中...")
    body = Body(mini, load_moves())
    client = AsyncOpenAI(api_key=load_api_key())

    mini.enable_wobbling()  # スピーカーの声に合わせて頭が揺れる（body が送る姿勢に足し合わされる）
    mini.media.start_recording()
    mini.media.start_playing()
    body_task = asyncio.create_task(body.run())
    try:
        session = TeacherSession(mini, body, not args.no_triggers, args.vision_model, args.voice)
        await session.run(client)
        if session.startup_error:
            print("\n設定を減らして接続し直します（トリガーなし。ジェスチャーはキーワードで動きます）。")
            session = TeacherSession(mini, body, False, args.vision_model, args.voice, fast_vision=False)
            await session.run(client)
    finally:
        body_task.cancel()
        mini.media.stop_recording()
        mini.media.stop_playing()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Reachy Mini English teacher (gpt-live-1.1)")
    parser.add_argument("--no-triggers", action="store_true", help="Decisions トリガーを使わず、キーワードだけでジェスチャーする")
    parser.add_argument("--vision-model", default=VISION_MODEL, help="カメラ担当の Responses モデル")
    parser.add_argument("--voice", default=VOICE)
    args = parser.parse_args()

    with ReachyMini(media_backend="default") as mini:
        try:
            asyncio.run(main(mini, args))
        except KeyboardInterrupt:
            print("\n終了しました。See you next time!")
        except Exception as e:
            if "401" in str(e):
                print("\nOpenAI API キーが無効か期限切れです（HTTP 401）。`.env` の OPENAI_API_KEY を更新してください。")
            else:
                raise
        finally:
            Body(mini, {}).rest()
