"""シミュレータ（デーモン）に Hugging Face のトークン A を渡し、中継サーバーに登録できるようにする。

SDK v1.15.1 のデーモンは、`hf auth login` で保存したトークンを読まない（読むのは Wireless 版の実機だけ）。
そこでデーモンの API（/api/hf-auth/save-token）にトークンを渡す。デーモンはこれを自分のファイルに保存するので、
一度渡せば次からは要らない。渡したあとはシミュレータを起動し直す（中継サーバーには起動したときにつなぐため）。

    python typescript/login_daemon.py      # シミュレータを起動した状態で、リポジトリ直下から実行する
"""

import getpass
import json
import urllib.error
import urllib.request
from pathlib import Path

DAEMON = "http://localhost:8000/api/hf-auth"
ROOT = Path(__file__).resolve().parent.parent


def env_hf_token() -> str | None:
    """リポジトリ直下の .env の HF_TOKEN（Web アプリ用のトークン B）を返す。"""
    env = ROOT / ".env"
    if not env.exists():
        return None
    for line in env.read_text(encoding="utf-8").splitlines():
        if line.startswith("HF_TOKEN="):
            return line.split("=", 1)[1].split("#", 1)[0].strip().strip("\"'")
    return None


token = getpass.getpass("トークン A（シミュレータ用。.env の HF_TOKEN とは別のもの）を貼り付けて Enter: ").strip()
if not token:
    raise SystemExit("トークンが空です。")
if token == env_hf_token():
    raise SystemExit(
        "❌ .env の HF_TOKEN と同じトークンです。同じトークンを使うと、デーモンとブラウザが互いの接続を上書きしてつながりません。"
        "別のトークンを作って渡してください。"
    )

request = urllib.request.Request(
    f"{DAEMON}/save-token",
    data=json.dumps({"token": token}).encode(),
    headers={"Content-Type": "application/json"},
)
try:
    result = json.loads(urllib.request.urlopen(request).read())
except urllib.error.HTTPError as e:
    # トークンが正しくないと、デーモンは 400 と理由（detail）を返す
    detail = json.loads(e.read() or b"{}").get("detail", e.reason)
    raise SystemExit(f"❌ ログインできませんでした: {detail}")
except urllib.error.URLError as e:
    raise SystemExit(f"❌ デーモンにつながりません（{e.reason}）。先にシミュレータを起動してください。")

print(f"✅ {result.get('username')} としてログインしました。シミュレータを起動し直してください（Ctrl + c で止めて、もう一度起動）。")
