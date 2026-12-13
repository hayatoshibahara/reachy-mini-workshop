"""ロボットアームの相棒 Reachy Mini（gpt-live-1.1 の全二重会話 + Claude Agent SDK のアーム操作）。

english_teacher/teacher.py と同じ作りで、Reachy Mini と日本語で話す。
「前の木箱を持ち上げて」と頼むと、Reachy Mini がツールとして SO-101 アームを動かし、作業の様子を実況しながら応援する。

しくみ:
1. 音声モデル（gpt-live-1.1）が、アームの仕事を裏側の Responses モデル（delegation）に渡す
2. 裏側のモデルが start_arm_task を呼ぶ。ここで Claude Agent SDK（Sonnet）のアーム操作エージェントを
   バックグラウンドで動かし始め、結果は待たずにすぐ返す（作業は数分かかるので、その間も会話を続けられる）
3. アームのエージェントの途中経過（Claude が書く文章）を、commentary として Live セッションに流す。
   Reachy Mini はそれを自分の言葉で実況し、「がんばれ！」と応援する
4. つかめた瞬間（グリッパーが何かをはさんだ）や作業の終わりは、すぐ速報として流し、体でも喜ぶ
5. 作業中、Reachy Mini はアームの方を見つめる（body.py の基本の姿勢に足し合わせる）

アームの部品（制限・補間・カメラ・Claude に渡すツール・コツ入りのシステムプロンプト）は python/so101.py にある。

使い方（リポジトリ直下で、reachy-mini-daemon を起動した状態で）:
    python robot_arm/assistant.py
    python robot_arm/assistant.py --arm-yaw 30     # Reachy Mini から見たアームの向き（度、左が正）
Ctrl+C で終了（アームは休止姿勢に戻ってからトルクを切る）。
"""

import sys

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

import argparse
import asyncio
import base64
import math
import os
import re
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
# 末尾に足す（先頭に足すと、english_teacher/prompts.py がこのフォルダの prompts.py より先に見つかってしまう）
sys.path.append(str(ROOT / "python"))  # so101.py（アームの部品）
sys.path.append(str(ROOT / "english_teacher"))  # body.py（体の制御ループ）

from openai import AsyncOpenAI
from reachy_mini import ReachyMini
from reachy_mini.utils import create_head_pose
from reachy_mini.utils.interpolation import linear_pose_interpolation

import so101
from body import Body, load_moves
from prompts import (
    ARM_TOOLS,
    BACKEND_INSTRUCTIONS,
    LIVE_INSTRUCTIONS,
    MILESTONE_CUE,
    OPENING_CUE,
    PROGRESS_CUE,
    RESULT_CUE,
)

LIVE_MODEL = "gpt-live-1.1"
BACKEND_MODEL = "gpt-6-luna"  # アームのツールを呼ぶ裏側のモデル（gpt-5-nano は提供終了）
VOICE = "marin"
LIVE_RATE = 16000  # Live API の WebSocket は 16000 / 24000Hz のモノラル 16bit PCM
BARGE_IN_FLUSH = True
PROGRESS_INTERVAL = 15.0  # 途中経過を Reachy Mini に伝える最短の間隔（秒）。しゃべりっぱなしにならないように

# Reachy Mini 自身の発話に、これが出てきたらすぐ動く（API を待たない、いちばん速い経路）
KEYWORD_GESTURES = [
    (re.compile(r"やった|できた|成功|すごい|やったね"), "excited"),
    (re.compile(r"がんばれ|頑張れ|ファイト|いけ"), "encourage"),
    (re.compile(r"こんにちは|はじめまして|ようこそ|またね|バイバイ"), "greeting"),
    (re.compile(r"うーん|むずかしい|難しい|どうかな"), "thinking"),
    (re.compile(r"ざんねん|残念|ごめん|おしい|惜しい"), "sympathy"),
    (re.compile(r"わあ|えっ|おお|びっくり"), "surprised"),
    (re.compile(r"まかせて|任せて|オッケー|いいよ|わかった"), "agree"),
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


# ---------------- 体: アームを見つめる動きを足す ----------------

class ArmBody(Body):
    """english_teacher の Body に「作業中はアームの方を見つめる」を足したもの。"""

    def __init__(self, mini, moves, arm_yaw: float, arm_pitch: float):
        super().__init__(mini, moves)
        self.watching = False  # アームが作業中なら True
        self.arm_yaw = arm_yaw
        self.arm_pitch = arm_pitch
        self._watch = 0.0

    def _base_pose(self, now: float, dt: float):
        head, ant, yaw = super()._base_pose(now, dt)
        k = 1 - math.exp(-dt / 0.5)
        self._watch += ((1.0 if self.watching else 0.0) - self._watch) * k
        # 相手が話しかけてきたら、半分くらい相手の方に戻る
        w = self._watch * (1 - 0.5 * self._listen)
        if w < 0.01:
            return head, ant, yaw
        focus = math.sin(now * 2 * math.pi / 3.0)  # 見守りながら、ゆっくり首を動かす
        target = create_head_pose(
            pitch=self.arm_pitch + 2.0 * focus,
            yaw=self.arm_yaw + 3.0 * focus,
            roll=4.0 * math.sin(now * 2 * math.pi / 5.0),
            degrees=True,
        )
        head = linear_pose_interpolation(head, target, w)
        twitch = 0.15 * math.sin(now * 2 * math.pi * 2.5)  # 集中してアンテナをぴくぴく
        ant = ant + (np.array([0.45 + twitch, -0.45 - twitch]) - ant) * w
        return head, ant, yaw


# ---------------- アームの作業（Claude Agent SDK） ----------------

class ArmJob:
    """アームの作業を 1 つずつバックグラウンドで動かし、途中経過を Live セッションに流す。"""

    def __init__(self, args, body: ArmBody):
        self.args = args
        self.body = body
        self.arm = so101.Arm(args.port, args.id)
        self.top, self.wrist = so101.open_cameras(args.top, args.wrist)
        self.connected = False
        self.task: asyncio.Task | None = None
        self.instruction = ""
        self.started_at = 0.0
        self.log: list[str] = []
        self.last_result = ""
        self.conn = None  # Live セッションの接続（途中経過を流す先）
        self.notify = None  # 画面に出す関数（Transcript.note）
        self._last_progress = 0.0
        self._pending_progress = ""

    @property
    def running(self) -> bool:
        return self.task is not None and not self.task.done()

    # ---- 裏側のモデルが呼ぶツール ----

    async def start(self, instruction: str) -> str:
        if self.running:
            return f"アームはまだ作業中です（{self.instruction}）。終わるまで待つか、止めてから頼んでください。"
        if not self.connected:
            await asyncio.to_thread(self.arm.connect)  # トルクを入れる（初回だけ）
            self.connected = True
        self.instruction = instruction
        self.started_at = time.monotonic()
        self.log = []
        self.last_result = ""
        self._last_progress = time.monotonic()  # 始めてすぐは実況しない（「まかせて」と話している最中なので）
        self.task = asyncio.create_task(self._run(instruction))
        return "アームが作業を始めました。数分かかります。途中経過は届きしだい伝えます。"

    def status(self) -> str:
        recent = " / ".join(self.log[-4:]) or "まだ途中経過はありません"
        if self.running:
            elapsed = time.monotonic() - self.started_at
            return f"作業中（{elapsed:.0f} 秒経過、指示: {self.instruction}）。最近の途中経過: {recent}"
        if self.last_result:
            return f"作業は終わっています。結果: {self.last_result}"
        return "アームは待機中です。まだ作業を頼まれていません。"

    async def stop(self) -> str:
        if not self.running:
            return "アームは作業していません。"
        self.task.cancel()
        try:
            await self.task
        except (asyncio.CancelledError, Exception):
            pass
        await asyncio.to_thread(self.arm.move_raw_rest)  # 動いている途中の move が終わってから戻る（Arm のロック）
        self.last_result = "途中で止めて、休止姿勢に戻しました。"
        return self.last_result

    # ---- 作業の本体 ----

    async def _run(self, instruction: str):
        self.body.watching = True
        self.body.gesture("thinking", force=True)
        server = so101.build_tools(self.arm, self.top, self.wrist, on_event=self._on_event)
        try:
            outcome = await so101.run_agent(
                instruction,
                server,
                with_reachy=False,  # Reachy Mini の体はこのアプリ（body.py）が動かす
                max_budget_usd=self.args.budget,
                on_text=self._on_text,
                on_tool=self._on_tool,
                quiet=True,
            )
            ok = outcome["subtype"] == "success"
            summary = outcome["result"].strip() or ("作業が終わりました。" if ok else "うまくいきませんでした。")
            self.last_result = summary[:600]
            cost = f"${outcome['cost']:.2f}" if outcome["cost"] is not None else "不明"
            self._note(f"アームの作業が終わりました（{outcome['subtype']}、{outcome['turns']} ターン、API 料金換算の目安 {cost}）")
            self.body.gesture("praise" if ok else "sympathy", force=True)
            await self._say(RESULT_CUE + self.last_result)
        except asyncio.CancelledError:
            self._note("アームの作業を止めました")
            raise
        except Exception as e:
            self.last_result = f"エラーで止まりました: {e}"
            self._note(self.last_result)
            self.body.gesture("sympathy", force=True)
            await self._say(RESULT_CUE + "アームがエラーで止まってしまいました。")
        finally:
            self.body.watching = False

    def _on_text(self, text: str):
        """Claude（アーム担当）の途中経過。間隔をあけて、Reachy Mini に実況してもらう。"""
        self.log.append(text)
        self._note(f"アーム: {text}")
        self._pending_progress = text
        if time.monotonic() - self._last_progress >= PROGRESS_INTERVAL:
            self._last_progress = time.monotonic()
            self._pending_progress = ""
            asyncio.get_running_loop().create_task(self._say(PROGRESS_CUE + text))

    def _on_tool(self, name: str, params: dict):
        if name in ("look", "get_arm_state"):
            return
        args = ", ".join(f"{k}={v}" for k, v in params.items() if k != "capture")
        self._note(f"アーム: {name}({args})")

    def _on_event(self, kind: str, data: dict):
        """つかめた瞬間は、間隔に関係なくすぐ伝えて喜ぶ。"""
        if kind == "grasp" and data.get("grasped"):
            self.body.gesture("excited", force=True)
            self._last_progress = time.monotonic()
            asyncio.get_running_loop().create_task(self._say(MILESTONE_CUE + "グリッパーで箱をはさめました！これから持ち上げます。"))

    async def _say(self, content: str):
        if self.conn is None:
            return
        try:
            await self.conn.session.commentary.append(content=content, delegation_id=None)
        except Exception as e:
            self._note(f"途中経過を送れませんでした: {e}")

    def _note(self, text: str):
        if self.notify is not None:
            self.notify(text)
        else:
            print(f"  [{text}]")

    def close(self):
        self.arm.shutdown()  # 休止姿勢に戻してからトルクを切る
        self.top.close()
        self.wrist.close()


# ---------------- 表示 ----------------

LOG_PATH = ROOT / "robot_arm" / "session.log"  # 画面と同じ内容を、時刻つきでファイルにも残す（あとで原因を調べるため）


class Transcript:
    def __init__(self):
        self.speaker = None
        self.log = open(LOG_PATH, "a", encoding="utf-8")
        self.log.write(f"\n===== {time.strftime('%Y-%m-%d %H:%M:%S')} 開始 =====\n")

    def _stamp(self) -> str:
        return time.strftime("%H:%M:%S")

    def write(self, speaker: str, text: str):
        if speaker != self.speaker:
            print(f"\n{speaker}: ", end="")
            self.log.write(f"\n{self._stamp()} {speaker}: ")
            self.speaker = speaker
        print(text, end="", flush=True)
        self.log.write(text)
        self.log.flush()

    def note(self, text: str):
        print(f"\n  [{text}]", end="", flush=True)
        self.debug(text)
        self.speaker = None

    def debug(self, text: str):
        """ファイルにだけ書く（画面には出さない細かい出来事）。"""
        self.log.write(f"\n{self._stamp()}   [{text}]")
        self.log.flush()


# ---------------- セッション ----------------

class ArmSession:
    def __init__(self, mini, body: ArmBody, job: ArmJob, backend_model: str, voice: str, fast_backend: bool = True):
        self.mini = mini
        self.body = body
        self.job = job
        self.backend_model = backend_model
        self.voice = voice
        self.fast_backend = fast_backend
        self.transcript = Transcript()
        job.notify = self.transcript.note
        self.out_sr = mini.media.get_output_audio_samplerate()
        self.in_sr = mini.media.get_input_audio_samplerate()
        self.last_out_audio = 0.0
        self.last_in_text = 0.0
        self.robot_buf = ""
        self.kw_pos = 0
        self.started = asyncio.Event()
        self.startup_error: str | None = None

    def session_config(self) -> dict:
        config = {
            "model": LIVE_MODEL,
            "instructions": LIVE_INSTRUCTIONS,
            "audio": {"format": {"type": "audio/pcm", "rate": LIVE_RATE}, "output": {"voice": self.voice}},
            "delegation": {
                "type": "responses",
                "responses": {
                    "model": self.backend_model,
                    "instructions": BACKEND_INSTRUCTIONS,
                    "tools": ARM_TOOLS,
                },
            },
        }
        if self.fast_backend:  # 考えずにツールを呼ぶ（gpt-6-luna は minimal ではなく none。どちらでも 1〜2 秒でツールを選べた）
            config["delegation"]["responses"]["reasoning"] = {"effort": "none"}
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

            # 声の大きさで「話しかけられた」をすぐ体に伝える（ロボットが話している間は使わない）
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

    # ---- Live API のイベント ----

    def on_output_audio(self, delta: str):
        samples = from_pcm16_b64(delta, self.out_sr)
        self.mini.media.push_audio_sample(samples)
        now = time.monotonic()
        self.last_out_audio = now
        self.body.speaking_until = max(self.body.speaking_until, now) + len(samples) / self.out_sr

    def on_robot_text(self, delta: str):
        self.transcript.write("Reachy", delta)
        self.robot_buf += delta
        hits = []
        for pattern, gesture in KEYWORD_GESTURES:
            for m in pattern.finditer(self.robot_buf, max(0, self.kw_pos - 10)):
                if m.end() > self.kw_pos:
                    hits.append((m.end(), gesture))
        self.kw_pos = len(self.robot_buf)
        for _, gesture in sorted(hits, reverse=True):  # いちばん新しい言葉を優先
            if self.body.gesture(gesture):
                break

    def on_user_text(self, delta: str):
        self.transcript.write("You", delta)
        now = time.monotonic()
        self.last_in_text = now
        self.body.listening_until = now + 1.2
        self.robot_buf, self.kw_pos = "", 0

    async def run_tool(self, name: str, arguments: str) -> str:
        import json

        self.transcript.debug(f"ツール呼び出し: {name} {arguments}")
        args = json.loads(arguments or "{}")
        if name == "start_arm_task":
            self.transcript.note(f"アームに頼みます: {args.get('instruction', '')}")
            return await self.job.start(args.get("instruction", ""))
        if name == "get_arm_status":
            return self.job.status()
        if name == "stop_arm_task":
            self.transcript.note("アームを止めます")
            return await self.job.stop()
        return f"Unknown tool {name}"

    async def handle_events(self, conn):
        pending: dict[str, asyncio.Task] = {}

        async for event in conn:
            kind = event.type

            if kind == "session.started":
                print(f"接続しました（session: {event.session.id}）。話しかけてみてください。Ctrl+C で終了。")
                self.started.set()
                self.job.conn = conn
                await conn.session.commentary.append(content=OPENING_CUE, delegation_id=None)

            elif kind == "session.output_audio.delta":
                self.on_output_audio(event.delta)

            elif kind == "session.output_transcript.delta":
                self.on_robot_text(event.delta)

            elif kind == "session.input_transcript.delta":
                self.on_user_text(event.delta)

            elif kind == "session.delegation.created":
                self.transcript.debug(f"仕事を渡しました（{event.delegation.target}）")
                self.body.gesture("agree", force=True)

            elif kind == "response.event":
                nested = event.event
                ntype = nested.get("type")
                item = nested.get("item") or {}
                if ntype == "response.output_item.done" and item.get("type") == "function_call":
                    pending[item["call_id"]] = asyncio.create_task(self.run_tool(item.get("name"), item.get("arguments")))
                elif ntype in ("response.completed", "response.incomplete", "response.failed") and not pending:
                    resp = nested.get("response") or {}
                    self.transcript.debug(f"裏側のモデル: {ntype}（ツールなし） {resp.get('error') or resp.get('status_details') or ''}")
                elif ntype in ("response.completed", "response.incomplete", "response.failed") and pending:
                    for call_id, task in pending.items():
                        try:
                            output = await task
                        except Exception as e:  # 失敗も結果として返さないと、続きが生成されない
                            output = f"Failed: {e}"
                        self.transcript.debug(f"ツールの結果: {output}")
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
                # 仕事を渡した先でエラーになったら、成功したふりをしないよう Reachy Mini に伝える
                await conn.session.commentary.append(
                    content=f"【エラー: アームに頼めませんでした（{event.error.message[:120]}）。うまくいかなかったことを正直に短く伝えてください】",
                    delegation_id=None,
                )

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
                self.job.conn = None
                for t in tasks:
                    t.cancel()


def load_api_key() -> str:
    from dotenv import load_dotenv

    load_dotenv(ROOT / ".env")
    key = os.getenv("OPENAI_API_KEY")
    assert key, "OPENAI_API_KEY が設定されていません。リポジトリ直下に `.env` を作成してください。"
    return key


async def main(mini, args, state: dict):
    print("モーションを読み込み中...")
    body = ArmBody(mini, load_moves(), args.arm_yaw, args.arm_pitch)
    client = AsyncOpenAI(api_key=load_api_key())
    print("アームとカメラに接続中...")
    job = ArmJob(args, body)
    state["job"] = job  # アームの後片付けは、asyncio の外（__main__）で確実に行う

    mini.enable_wobbling()  # スピーカーの声に合わせて頭が揺れる
    mini.media.start_recording()
    mini.media.start_playing()
    body_task = asyncio.create_task(body.run())
    try:
        session = ArmSession(mini, body, job, args.backend_model, args.voice)
        await session.run(client)
        if session.startup_error:
            print("\n設定を減らして接続し直します（裏側のモデルの reasoning 設定なし）。")
            session = ArmSession(mini, body, job, args.backend_model, args.voice, fast_backend=False)
            await session.run(client)
    finally:
        body_task.cancel()
        mini.media.stop_recording()
        mini.media.stop_playing()
        if job.running:  # Ctrl+C のときは asyncio.run がこのタスクも取り消して、終わるのを待つ
            job.task.cancel()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="ロボットアームの相棒 Reachy Mini（gpt-live-1.1 + Claude Agent SDK）")
    parser.add_argument("--port", default="COM4", help="SO-101 のシリアルポート")
    parser.add_argument("--id", default="reachy_arm", help="lerobot-calibrate で付けた robot.id")
    parser.add_argument("--top", type=int, default=3, help="頭上カメラの OpenCV 番号（Reachy Mini のカメラが 1 番に入るので、つながないときより 1 つ後ろ）")
    parser.add_argument("--wrist", type=int, default=2, help="手首カメラの OpenCV 番号（同上）")
    parser.add_argument("--budget", type=float, default=3.0, help="アームの作業 1 回の上限（API 料金換算の目安、USD）")
    parser.add_argument("--arm-yaw", type=float, default=0.0, help="作業中に見つめる向き（度、左が正）")
    parser.add_argument("--arm-pitch", type=float, default=15.0, help="作業中に見つめる向き（度、下が正）")
    parser.add_argument("--backend-model", default=BACKEND_MODEL, help="アームのツールを呼ぶ Responses モデル")
    parser.add_argument("--voice", default=VOICE)
    args = parser.parse_args()

    state: dict = {}
    with ReachyMini(media_backend="default") as mini:
        try:
            asyncio.run(main(mini, args, state))
        except KeyboardInterrupt:
            print("\n終了しました。またね！")
        except Exception as e:
            if "401" in str(e):
                print("\nOpenAI API キーが無効か期限切れです（HTTP 401）。`.env` の OPENAI_API_KEY を更新してください。")
            else:
                raise
        finally:
            if "job" in state:
                state["job"].close()  # アームを休止姿勢に戻してからトルクを切り、カメラを閉じる
            Body(mini, {}).rest()
