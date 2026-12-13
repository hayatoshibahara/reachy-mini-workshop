# English Teacher（英語の先生 Reachy Mini）

英語初心者向けの「英語の先生」エージェントです。`gpt-live-1.1` の全二重会話で、聞きながら話し、
カメラで見せた物の単語を教え、気持ちに合わせて体を動かします。

## 実行

デーモン（シミュレータまたは実機）を起動し、リポジトリ直下で仮想環境を有効化してから実行します。
`.env` に `OPENAI_API_KEY` が必要です。

```sh
python english_teacher/teacher.py
python english_teacher/teacher.py --no-triggers   # Decisions トリガーなし（キーワードだけで動く）
```

先生があいさつから始めます。英語で話しかけてください（「わからない」と言えば日本語で助けてくれます）。
物をカメラに見せて "What's this?" と聞くと、写っている物の英単語を教えてくれます。

## 17_live.py からの改善点（遅延対策）

| | 17_live.py | このスクリプト |
|---|---|---|
| 感情の動き | 音声モデル → 裏側のモデル → `play_robot_move` → 再生が終わるまで待つ | Live セッションの **Decisions トリガー**が書き起こしを見て並行に判定し、届いた瞬間に動く。声は待たない |
| 即時の反応 | なし | "Great job!" "Wow" などの**キーワード**で API を待たずに動く |
| 体の制御 | ツールごとに `async_play_move` | **50Hz の制御ループ 1 本**（[body.py](body.py)）。呼吸・耳を傾ける・感情モーションをなめらかに混ぜる |
| 聞いているとき | 動かない | マイクの音量で即座に首をかしげ、アンテナを動かす |
| 割り込み | スピーカーにたまった声が流れ続ける | モデルが声を止めたら、再生待ちの音声を捨てる |
| カメラ | 動きと同じ裏側のモデル | カメラだけを裏側のモデルに渡し（`reasoning: minimal`）、撮影は別スレッド |

## ファイル

- [teacher.py](teacher.py): Live セッション、音声の入出力、イベント処理
- [body.py](body.py): モーションコントローラ（idle / listening / ジェスチャー）とジェスチャー → モーションの対応表
- [prompts.py](prompts.py): 先生のプロンプト、カメラ担当のプロンプト、ジェスチャーを選ぶ Decisions の質問

## 調整のヒント

- ジェスチャーの種類と使うモーション: `body.py` の `GESTURES`
- 反応のしやすさ: `teacher.py` の `MIN_CONFIDENCE`、`body.py` の `PREEMPT_AFTER` と `MAX_MOVE_SECONDS`
- 教え方（レベル、日本語の使い方、活動）: `prompts.py` の `TEACHER_INSTRUCTIONS`
