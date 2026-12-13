"""ロボットの体を動かす「モーションコントローラ」。

17_live.py では「ツール呼び出し → 動きを最後まで再生 → 結果を返す → 続きを話す」が順番に起きるため、
動きと声がずれたり、動きが終わるまで会話が止まったりした。

ここでは体の制御を 1 本のループ（50Hz）にまとめ、ほかの処理はすべて「お願い」を置くだけにする。
- 何もしていないとき: ゆっくり呼吸するように頭とアンテナを揺らす（idle）
- 相手が話しているとき: 首をかしげて耳を傾ける（listening）
- 感情のジェスチャー: 録画済みモーションを、今の姿勢からなめらかに混ぜて再生する（途中で別の感情に切り替えも可）
- 話している間の頭の揺れは SDK の Head Wobbling が、ここで送る姿勢に足し合わせてくれる

set_target を呼ぶのはこのループだけなので、動きどうしがぶつからず、音声の処理も一切待たされない。
"""

import asyncio
import math
import random
import time

import numpy as np
from reachy_mini.utils import create_head_pose
from reachy_mini.utils.interpolation import linear_pose_interpolation

CONTROL_HZ = 50
FADE_IN = 0.35  # 今の姿勢からモーションへ混ぜ込む時間（秒）
FADE_OUT = 0.5  # モーションの終わりに、基本の姿勢へ戻す時間（秒）
MAX_MOVE_SECONDS = 4.5  # 長いモーションは途中で切り上げる（会話のテンポを優先）
PREEMPT_AFTER = 1.2  # 再生中のモーションも、これだけ経てば別の感情に切り替えてよい（秒）

# ジェスチャー（意味）→ 候補のモーション。毎回ランダムに選び、同じ動きの連続を避ける
GESTURES: dict[str, list[str]] = {
    "greeting": ["welcoming1", "welcoming2", "cheerful1"],
    "praise": ["success1", "success2", "proud1", "proud2", "proud3", "enthusiastic1", "enthusiastic2"],
    "laugh": ["laughing1", "laughing2"],
    "agree": ["yes1", "yeah_nod", "simple_nod", "uh_huh_tilt"],
    "question": ["inquiring1", "inquiring2", "inquiring3", "head_tilt_roll"],
    "thinking": ["thoughtful1", "thoughtful2", "attentive1"],
    "surprised": ["amazed1", "surprised1", "surprised2"],
    "encourage": ["helpful1", "helpful2", "understanding1", "understanding2", "cheerful1"],
    "correction": ["oops1", "oops2", "uh_huh_tilt", "inquiring2"],
    "sympathy": ["understanding1", "understanding2", "calming1"],
    "excited": ["enthusiastic1", "enthusiastic2", "electric1", "dance1"],
    "dance": ["dance1", "groovy_sway_and_roll", "side_to_side_sway", "jackson_square", "chicken_peck", "polyrhythm_combo"],
    "listen_nod": ["simple_nod", "uh_huh_tilt", "yeah_nod"],
    "look": ["attentive1", "curious1", "inquiring1"],
}


def load_moves():
    """録画済みモーション（ダンス・感情）を読み込み、{名前: Move} を返す。初回は Hugging Face からダウンロードする。"""
    from reachy_mini.motion.recorded_move import RecordedMoves

    moves = {}
    for lib in ("pollen-robotics/reachy-mini-dances-library", "pollen-robotics/reachy-mini-emotions-library"):
        library = RecordedMoves(lib)
        for name in library.list_moves():
            moves[name] = library.get(name)
    return moves


def _lerp(a, b, w):
    return a + (b - a) * w


def _smooth(w: float) -> float:
    """0〜1 をなめらか（最初と最後がゆっくり）にする。"""
    w = min(max(w, 0.0), 1.0)
    return w * w * (3 - 2 * w)


class Body:
    def __init__(self, mini, moves):
        self.mini = mini
        self.moves = moves
        self.gestures = {g: [m for m in names if m in moves] for g, names in GESTURES.items()}

        # 再生中のモーション
        self.move = None
        self.move_name = ""
        self.move_t0 = 0.0
        self.move_len = 0.0
        self.from_head = create_head_pose()
        self.from_ant = np.zeros(2)
        self.from_yaw = 0.0
        self.last_move_end = 0.0
        self.last_name = ""

        # 状態（外から更新される）
        self.listening_until = 0.0  # 相手が話している（と思われる）時刻まで
        self.speaking_until = 0.0  # ロボットの声がスピーカーから出終わる時刻
        self.look_down_until = 0.0  # カメラで手元を見ている時刻まで

        # 状態をなめらかに切り替えるための、0〜1 の重み
        self._listen = 0.0
        self._look = 0.0

        # 最後に送った姿勢（次のモーションをここから混ぜ始める）
        self.cur_head = create_head_pose()
        self.cur_ant = np.zeros(2)
        self.cur_yaw = 0.0

    # ---- 外から呼ぶ API（すべて即座に戻る） ----

    def gesture(self, kind: str, *, force: bool = False) -> str | None:
        """意味（praise, agree など）を指定してジェスチャーを始める。始めたモーション名を返す。"""
        candidates = self.gestures.get(kind) or []
        if not candidates:
            return None
        now = time.monotonic()
        if self.move is not None and not force:
            if now - self.move_t0 < PREEMPT_AFTER:
                return None  # 始まったばかりのモーションは邪魔しない
            if kind in GESTURE_OF.get(self.move_name, ()):
                return None  # 同じ意味の動きを続けて上書きしない
        if self.move is None and not force and now - self.last_move_end < 0.4:
            return None
        choices = [m for m in candidates if m != self.last_name] or candidates
        name = random.choice(choices)
        self.play(name)
        return name

    def play(self, name: str):
        move = self.moves[name]
        self.move = move
        self.move_name = name
        self.last_name = name
        self.move_t0 = time.monotonic()
        self.move_len = min(move.duration - 0.02, MAX_MOVE_SECONDS)
        self.from_head = self.cur_head.copy()
        self.from_ant = self.cur_ant.copy()
        self.from_yaw = self.cur_yaw

    @property
    def busy(self) -> bool:
        return self.move is not None

    # ---- 制御ループ ----

    def _base_pose(self, now: float, dt: float):
        """モーションを再生していないときの姿勢（呼吸 + 耳を傾ける + 手元を見る）。"""
        k = 1 - math.exp(-dt / 0.25)
        self._listen += ((1.0 if now < self.listening_until else 0.0) - self._listen) * k
        self._look += ((1.0 if now < self.look_down_until else 0.0) - self._look) * k

        breath = math.sin(now * 2 * math.pi / 4.0)  # 4 秒周期の呼吸
        sway = math.sin(now * 2 * math.pi / 7.0)
        L, Lk = self._listen, self._look

        pitch = 1.5 * breath - 4.0 * L + 14.0 * Lk  # 度。正で下を向く。聞くときは少し上（相手の顔）、見るときは下（手元）
        roll = 1.0 * sway + 9.0 * L  # 聞くときは首をかしげる
        yaw = 2.0 * sway * (1 - L)
        z = 3.0 * breath + 4.0 * L  # mm。聞くときは少し伸び上がる
        head = create_head_pose(z=z, roll=roll, pitch=pitch, yaw=yaw, mm=True, degrees=True)

        wiggle = math.sin(now * 2 * math.pi * 1.6)  # 聞いているときはアンテナをぴょこぴょこ
        a = 0.12 * sway + 0.25 * L * wiggle
        antennas = np.array([a + 0.35 * L, -a - 0.35 * L])
        return head, antennas, 0.0

    async def run(self):
        period = 1.0 / CONTROL_HZ
        last = time.monotonic()
        while True:
            now = time.monotonic()
            dt, last = now - last, now
            try:
                self._step(now, dt)
            except Exception as e:  # 体の制御が止まらないように、1 フレームの失敗は無視する
                print(f"\n  [body] {e}", end="")
            await asyncio.sleep(max(0.0, period - (time.monotonic() - now)))

    def _step(self, now: float, dt: float):
        base_head, base_ant, base_yaw = self._base_pose(now, dt)
        head, ant, yaw = base_head, base_ant, base_yaw

        if self.move is not None:
            t = now - self.move_t0
            if t >= self.move_len:
                self.move = None
                self.last_move_end = now
            else:
                m_head, m_ant, m_yaw = self.move.evaluate(t)
                m_ant = np.asarray(m_ant, dtype=float)
                m_yaw = float(m_yaw or 0.0)
                w_out = _smooth((self.move_len - t) / FADE_OUT)  # 終わりに向けて基本の姿勢へ
                target_head = linear_pose_interpolation(base_head, m_head, w_out)
                target_ant = _lerp(base_ant, m_ant, w_out)
                target_yaw = _lerp(base_yaw, m_yaw, w_out)
                w_in = _smooth(t / FADE_IN)  # 始めは直前の姿勢から
                head = linear_pose_interpolation(self.from_head, target_head, w_in)
                ant = _lerp(self.from_ant, target_ant, w_in)
                yaw = _lerp(self.from_yaw, target_yaw, w_in)

        self.cur_head, self.cur_ant, self.cur_yaw = head, ant, yaw
        self.mini.set_target(head=head, antennas=list(ant), body_yaw=yaw)

    def rest(self):
        self.mini.goto_target(head=create_head_pose(), antennas=[0.0, 0.0], body_yaw=0.0, duration=1.0)


# モーション名 → それを含むジェスチャー（同じ意味の上書きを避けるため）
GESTURE_OF: dict[str, set[str]] = {}
for _g, _names in GESTURES.items():
    for _n in _names:
        GESTURE_OF.setdefault(_n, set()).add(_g)
