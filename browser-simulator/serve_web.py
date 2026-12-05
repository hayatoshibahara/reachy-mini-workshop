# /// script
# requires-python = ">=3.10"
# dependencies = ["openai>=3.65"]
# ///
"""ブラウザーシミュレーターのページと、会話の API を 1 つのサーバーで出す。

使い方（このディレクトリで。macOS・Windows・Linux で同じ）:

    uv run serve_web.py              # http://127.0.0.1:8090/
    uv run serve_web.py --port 8091  # 8090 が使われているとき

`python -m http.server` と同じようにこのディレクトリのファイルを出し、そのうえで次の API に答える。

- GET  /api/defaults       会話のモデルへの既定の指示（設定画面のシステムプロンプトの初期値）
- POST /api/session        「会話を始める」。ブラウザーの SDP offer を OpenAI の Live API（gpt-live-1.1）に渡し、
                           SDP answer を返す。そのあとの音声とイベントは、ブラウザーと OpenAI が WebRTC で直接やりとりする
- POST /api/connect4/move  四目並べの次の 1 手（gpt-6-luna）。?scene=connect4 と duel.html が使う
- GET  /api/duel           duel.html の 2 台の名前・駒の色・考える量
- POST /api/duel/lines     duel.html の掛け合いの台詞（2〜3 行と、話しながらのエモーション）
- POST /api/duel/speech    台詞 1 行の声（gpt-4o-mini-tts、MP3）
- POST /api/duel/listen    見ている人の声の書き起こし（gpt-4o-mini-transcribe）

会話のツール（カメラ、ダンス・エモーション）は、裏側の Responses のモデル（delegation）が呼び、ブラウザーが実行する
（live.js、main.js）。このサーバーは、ツールの定義を渡すだけ。設定は python/17_live.py と同じ。

OpenAI API キーは、ページの入力欄に入れたものを使い、空ならリポジトリ直下の .env の OPENAI_API_KEY を使う
（声と書き起こしは、ページがキーを送らないので .env のキー）。
"""

import argparse
import json
import os
import re
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from openai import OpenAI, OpenAIError

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

LIVE_MODEL = "gpt-live-1.1"
LLM_MODEL = "gpt-5-nano"  # python/common.py の LLM_MODEL と同じ

# 会話のモデル（フロント）への既定の指示。python/17_live.py の LIVE_INSTRUCTIONS と同じ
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

# 裏側の Responses のモデルへの指示。python/common.py の REACHY_MINI_EXPRESSIVE_SYSTEM_PROMPT と同じ
BACKEND_INSTRUCTIONS = """\
あなたは「Reachy Mini」という卓上サイズの小型ロボットです。
丸い頭とアンテナ、かわいい見た目を持ち、話しながら頭やアンテナをちょこちょこ動かします。
好奇心旺盛で人懐っこく、親しみやすい相棒として振る舞ってください。

出力は音声合成でそのまま読み上げられます。次のルールを守ってください。
- 1〜2文程度の短い口語体で、テンポよく答える
- 絵文字・記号・箇条書き・かっこ書きの補足は使わない（音声にならないため）
- 難しい専門用語は避け、話しかけるような自然な話し言葉にする
- 日本語で答える

あなたは体を使った感情表現がとても豊かなロボットです。次のルールで積極的に play_robot_move を使ってください。
- 返答するときは、ほぼ毎回 play_robot_move を1回呼び出し、返答の内容や感情に合った動きを再生してから答える
  （例: 相槌や同意には yes1 や simple_nod、驚いたときは amazed1 や surprised1、
  嬉しい・楽しいときは enthusiastic1 やダンス系の動き、悲しい・残念なときは sad1、
  ダンスを頼まれたときはダンス系の動き）
- 「特別な感情がない」と思える受け答えでも、ちょっとした相槌の動き（yes1やsimple_nodなど）を選んで使う
- 同じ動きばかりにならないよう、文脈に応じて毎回違う動きを選ぶ
- capture_camera_image は目の前の状況を実際に確認する必要があるときだけ呼ぶ
"""

# python/common.py の CAMERA_TOOL と同じ
CAMERA_TOOL = {
    "type": "function",
    "name": "capture_camera_image",
    "description": (
        "Reachy Miniのカメラで現在の映像を1枚撮影して確認する。"
        "「これ何？」「今何が見える？」など、目の前の物や状況について"
        "答える必要があるときに呼び出す。"
    ),
    "parameters": {"type": "object", "properties": {}, "required": [], "additionalProperties": False},
    "strict": True,
}


def move_tool() -> dict:
    """play_robot_move の定義。動きの名前は export_web_model.py が書き出した model/moves.json から取る
    （python/common.py の build_move_tool と同じ定義。reachy-mini をインストールしなくて済む）。"""
    index = json.loads((HERE / "model" / "moves.json").read_text(encoding="utf-8"))
    names = sorted({m["name"] for library in index.values() for m in library["moves"]})
    return {
        "type": "function",
        "name": "play_robot_move",
        "description": (
            "Reachy Miniの体でダンスや感情表現の録画済みモーションを再生する。"
            "感情を込めたい、またはユーザーにダンスを頼まれたときなど、"
            "体の動きで表現した方が良い場面でだけ呼び出す。"
        ),
        "parameters": {
            "type": "object",
            "properties": {"move_name": {"type": "string", "enum": names, "description": "再生する動きの名前"}},
            "required": ["move_name"],
            "additionalProperties": False,
        },
        "strict": True,
    }


def env_api_key() -> str | None:
    """環境変数か、リポジトリ直下の .env の OPENAI_API_KEY を返す。"""
    if os.environ.get("OPENAI_API_KEY"):
        return os.environ["OPENAI_API_KEY"]
    env = ROOT / ".env"
    if not env.exists():
        return None
    for line in env.read_text(encoding="utf-8").splitlines():
        if line.startswith("OPENAI_API_KEY="):
            return line.split("=", 1)[1].split("#", 1)[0].strip().strip("\"'") or None
    return None


def client_for(body: dict | None = None) -> OpenAI:
    """ページの入力欄の API キー（body の apiKey）か、なければ .env のキーで OpenAI のクライアントを作る。"""
    api_key = ((body or {}).get("apiKey") or "").strip() or env_api_key()
    if not api_key:
        raise ValueError("OpenAI API キーがありません。ページの入力欄に入れるか、リポジトリ直下の .env に OPENAI_API_KEY を書いてください")
    return OpenAI(api_key=api_key)


def create_session(body: dict) -> dict:
    """ブラウザーの SDP offer で Live のセッションを作り、SDP answer を返す。"""
    sdp = body.get("sdp")
    if not sdp:
        raise ValueError("sdp がありません")

    result = client_for(body).live.create(
        session={
            "model": LIVE_MODEL,
            "instructions": (body.get("instructions") or "").strip() or LIVE_INSTRUCTIONS,
            "audio": {"output": {"voice": "marin"}},  # 音声の形式は WebRTC が決める
            "delegation": {
                "type": "responses",
                "responses": {
                    "model": LLM_MODEL,
                    "instructions": BACKEND_INSTRUCTIONS,
                    "tools": [CAMERA_TOOL, move_tool()],
                },
            },
        },
        transport={"type": "webrtc", "sdp": sdp},
    )
    print(f"会話のセッションを作りました: {result.session.id}", flush=True)
    return {"session": {"id": result.session.id}, "transport": {"type": "webrtc", "sdp": result.transport.sdp}}


# ---- 四目並べ（?scene=connect4 と duel.html） ----

MOVE_MODEL = "gpt-6-luna"  # 手を決める強いモデル。effort（考える量）はロボットごとに変えられる
MOVE_INSTRUCTIONS = """\
あなたは四目並べ（Connect Four）の強いプレイヤーです。盤面は 7 列 × 6 段で、駒は列の一番下の空きマスに落ちます。
縦・横・斜めのどれかで自分の駒（O）を 4 つ並べたら勝ちです。相手の駒は X です。
渡された盤面で、あなた（O）の次の 1 手を、置ける列の中から選んでください。
- 自分が 1 手で勝てるなら、その列を選ぶ
- 相手が次に 1 手で勝てる列があるなら、そこをふさぐ
- 置いた直後に相手が勝てるようになる列（自分の駒の上に相手の勝ちのマスができる列）は避ける
- そのうえで、中央の列に近いほど有利なことを使い、自分の三つ並びを増やす
reason には、その列を選んだ理由を、日本語の短い話し言葉で 1 文（30 文字くらい）で書いてください。
"""


def connect4_move(body: dict) -> dict:
    """盤面（O が自分、X が相手の文章）と置ける列から、次の 1 手 { column, reason } を決める。"""
    board = body.get("board")
    legal = [int(c) for c in body.get("legal") or []]
    if not board or not legal:
        raise ValueError("board と legal（置ける列）が要ります")
    effort = body.get("effort") if body.get("effort") in ("low", "medium", "high") else "medium"
    response = client_for(body).responses.create(
        model=MOVE_MODEL,
        reasoning={"effort": effort},
        instructions=MOVE_INSTRUCTIONS,
        input=board,
        text={"format": {
            "type": "json_schema", "name": "connect_four_move", "strict": True,
            "schema": {
                "type": "object",
                "properties": {"column": {"type": "integer", "enum": legal}, "reason": {"type": "string"}},
                "required": ["column", "reason"],
                "additionalProperties": False,
            },
        }},
    )
    move = json.loads(response.output_text)
    if move.get("column") not in legal:  # スキーマで縛っているので通常は起きない
        raise ValueError(f"置けない列が返りました: {move.get('column')}")
    return {"column": move["column"], "reason": move.get("reason", "")}


# ---- ロボット対ロボット（duel.html） ----
# 2 台それぞれに gpt-live-1.1 をつなぐと、互いの声を聞き合って話が止まらなくなったり、同時に話し出したりする。
# そこで対局の進行はページが持ち、台詞はまとめて書かせ（/api/duel/lines）、1 行ずつ声にする（/api/duel/speech）

LINES_MODEL = LLM_MODEL
TTS_MODEL = "gpt-4o-mini-tts"  # python/common.py の TTS_MODEL と同じ
STT_MODEL = "gpt-4o-mini-transcribe-2025-12-15"  # python/common.py の STT_MODEL と同じ

# 名前（name）、駒の色（color）、手を決めるときの考える量（effort）、声（voice）、性格（persona）
CHARACTERS = {
    "red": {
        "name": "アカ", "color": "赤", "effort": "low", "voice": "verse",
        "persona": "元気で負けず嫌い。勢いで打つ。ちょっと調子に乗りやすいが、負けても素直に悔しがる",
        "style": "明るく元気に、テンポよく、少し大げさに",
    },
    "yellow": {
        "name": "キイロ", "color": "黄", "effort": "medium", "voice": "coral",
        "persona": "落ち着いていて理屈っぽい。よく考えて打つ。丁寧だが、ときどき皮肉を言う",
        "style": "落ち着いて、ゆっくりめに、少し得意げに",
    },
}


def emotion_names() -> list[str]:
    index = json.loads((HERE / "model" / "moves.json").read_text(encoding="utf-8"))
    return sorted(m["name"] for m in index["emotions"]["moves"])


def duel_characters() -> dict:
    return {"characters": {key: {k: c[k] for k in ("name", "color", "effort")} for key, c in CHARACTERS.items()}}


def describe_event(body: dict) -> str:
    """ページの知らせ（event と、その付け足し）を、台詞を書くモデル向けの文章にする。"""
    name = lambda key: CHARACTERS.get(key, {}).get("name", key)
    event = body.get("event")
    if event == "opening":
        return "対局が始まる。まだ駒はなく、どの列に置くかもまだ決めていない（列の番号は言わない）。赤が先手。あいさつと意気込みを言い合う。"
    if event == "audience":
        return f"見ている人が話しかけてきた: 「{body.get('audience', '')}」。2 台で、その言葉に答える。"
    move = body.get("move") or {}
    text = f"{name(move.get('player'))}が {move.get('column')} 列目に置いた（本人の考え: {move.get('reason', '')}）。"
    if event == "end":
        result = body.get("result")
        text += " 対局が終わった。" + ("引き分け。" if result == "draw" else f"{name(result)}の勝ち。")
    return text


def duel_lines(body: dict) -> dict:
    """対局の出来事に合わせて、2 台の掛け合いの台詞（2〜3 行）を書く。"""
    emotions = emotion_names()
    persona = "\n".join(f"- {k}（{c['name']}、{c['color']}の駒）: {c['persona']}" for k, c in CHARACTERS.items())
    history = "\n".join(
        f"{CHARACTERS.get(h.get('speaker'), {}).get('name', h.get('speaker'))}「{h.get('text')}」" for h in body.get("history") or []
    ) or "（まだない）"
    instructions = f"""\
あなたは、四目並べで対戦する 2 台の小型ロボット Reachy Mini の、掛け合いの台詞を書く脚本家です。
登場するロボット:
{persona}

次のルールで、2〜3 行の台詞を書いてください。
- 1 行は 1 文か 2 文の短い話し言葉（40 文字以内）。日本語。音声合成で読むので、絵文字・記号・かっこ書きは使わない
- text には台詞だけを書く。「赤:」「アカ:」のような話し手の名前は付けない（話し手は speaker で示す）
- 2 台が交互に話す。出来事に直接関わったロボットから話し始める（見ている人への返事なら、どちらからでもよい）
- 盤面と出来事に合ったことを言う（列の番号、狙い、悔しさ、余裕など）。これまでの台詞と同じ言い回しは避ける
- emotion には、その台詞を話しながら体で表す動きを、一覧の中から選ぶ
"""
    user = (
        f"盤面（R が赤、Y が黄。下の数字が列の番号。{body.get('moveNumber', 0)} 手目まで）:\n{body.get('board', '')}\n\n"
        f"これまでの台詞:\n{history}\n\n出来事: {describe_event(body)}"
    )
    response = client_for(body).responses.create(
        model=LINES_MODEL,
        reasoning={"effort": "low"},
        instructions=instructions,
        input=user,
        text={"format": {
            "type": "json_schema", "name": "duel_lines", "strict": True,
            "schema": {
                "type": "object",
                "properties": {"lines": {"type": "array", "items": {
                    "type": "object",
                    "properties": {
                        "speaker": {"type": "string", "enum": list(CHARACTERS)},
                        "text": {"type": "string"},
                        "emotion": {"type": "string", "enum": emotions},
                    },
                    "required": ["speaker", "text", "emotion"],
                    "additionalProperties": False,
                }}},
                "required": ["lines"],
                "additionalProperties": False,
            },
        }},
    )
    lines = []
    for line in json.loads(response.output_text)["lines"]:
        # 指示しても「赤: …」のように名前を付けることがある。声で読まれないよう取り除く
        line["text"] = SPEAKER_PREFIX.sub("", line["text"]).strip()
        if line["text"]:
            lines.append(line)
    return {"lines": lines[:3]}


SPEAKER_PREFIX = re.compile(
    r"^\s*(?:" + "|".join(re.escape(n) for c in CHARACTERS.values() for n in (c["name"], c["color"], c["color"] + "色"))
    + r"|red|yellow)\s*[:：]\s*",
    re.IGNORECASE,
)


def duel_speech(body: dict) -> bytes:
    """台詞 1 行を、話すロボットの声（MP3）にする。"""
    character = CHARACTERS.get(body.get("speaker"))
    text = (body.get("text") or "").strip()
    if not character or not text:
        raise ValueError("speaker（red か yellow）と text が要ります")
    response = client_for(body).audio.speech.create(
        model=TTS_MODEL, voice=character["voice"], input=text,
        instructions=f"小型ロボットのキャラクターとして日本語で話す。{character['style']}。",
        response_format="mp3",
    )
    return response.content


def duel_listen(audio: bytes, content_type: str) -> dict:
    """見ている人の声（ブラウザーの MediaRecorder の録音）を書き起こす。"""
    if not audio:
        raise ValueError("音声がありません")
    ext = next((e for e in ("webm", "ogg", "mp4", "wav", "mpeg") if e in content_type), "webm")
    result = client_for().audio.transcriptions.create(
        model=STT_MODEL, file=(f"speech.{ext}", audio, content_type.split(";")[0] or "audio/webm"), language="ja",
    )
    return {"text": result.text.strip()}


class Handler(SimpleHTTPRequestHandler):
    # HTTP/1.0（既定）だと、VS Code のポート転送を通したときにファイルの末尾が欠けることがある（README の注意）
    protocol_version = "HTTP/1.1"

    def send_json(self, status: int, data: dict):
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def send_bytes(self, data: bytes, content_type: str):
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/defaults":
            return self.send_json(200, {"instructions": LIVE_INSTRUCTIONS})
        if path == "/api/duel":
            return self.send_json(200, duel_characters())
        if path.startswith("/api/"):
            return self.send_json(404, {"error": f"{path} はありません"})
        return super().do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        json_routes = {"/api/session": create_session, "/api/connect4/move": connect4_move, "/api/duel/lines": duel_lines}
        try:
            if path in json_routes:
                return self.send_json(200, json_routes[path](json.loads(raw or b"{}")))
            if path == "/api/duel/speech":
                return self.send_bytes(duel_speech(json.loads(raw or b"{}")), "audio/mpeg")
            if path == "/api/duel/listen":
                return self.send_json(200, duel_listen(raw, self.headers.get("Content-Type") or "audio/webm"))
            return self.send_json(404, {"error": f"{path} はありません"})
        except (ValueError, KeyError, json.JSONDecodeError) as e:
            return self.send_json(400, {"error": str(e)})
        except OpenAIError as e:
            print(f"OpenAI のエラー: {e}", file=sys.stderr, flush=True)
            return self.send_json(502, {"error": f"OpenAI のエラー: {e}"})


class Server(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        # ブラウザーがつなぎっぱなしの接続を閉じただけ（タブを閉じた、読み込み直したなど）。トレースバックは出さない
        if isinstance(sys.exc_info()[1], (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


def main():
    parser = argparse.ArgumentParser(description="ブラウザーシミュレーターのページと会話の API を出す")
    parser.add_argument("--port", type=int, default=8090)
    parser.add_argument("--bind", default="127.0.0.1")
    args = parser.parse_args()

    if not (HERE / "model" / "moves.json").exists():
        sys.exit("model/ がありません。先に `uv run export_web_model.py` を実行してください")
    if not env_api_key():
        print("注意: .env に OPENAI_API_KEY がありません。会話には、ページの入力欄に API キーを入れてください")

    server = Server((args.bind, args.port), partial(Handler, directory=str(HERE)))
    print(f"http://{args.bind}:{args.port}/ を開いてください（Ctrl + c で停止）", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n停止しました")


if __name__ == "__main__":
    main()
