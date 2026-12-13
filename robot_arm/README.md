# Robot Arm（ロボットアームの相棒 Reachy Mini）

Reachy Mini と日本語で話しながら、となりの SO-101 ロボットアームに仕事を頼むデモです。
「前の木箱を持ち上げて」と頼むと、Reachy Mini がツールとしてアームを動かし、作業の様子を実況しながら応援します。

[english_teacher](../english_teacher/README.md) と同じ作りで、体の動き（[body.py](../english_teacher/body.py)）はそのまま使っています。

## しくみ

```
あなた ──声──▶ Reachy Mini（gpt-live-1.1）
                  │ アームの仕事を渡す（delegation）
                  ▼
              裏側のモデル（gpt-6-luna）── start_arm_task / get_arm_status / stop_arm_task
                  │ すぐ返る（作業はバックグラウンド）
                  ▼
              アーム担当の Claude（Agent SDK + Sonnet）── look / move_joints / set_gripper …
                  │ 途中経過・つかめた速報・結果
                  ▼
              commentary として Live セッションへ ──▶ Reachy Mini が実況して応援する
```

- アームの作業は数分かかるので、裏側のモデルのツールは作業を始めたらすぐ返ります。その間も会話を続けられます。
- アーム担当の Claude が書く途中経過は、15 秒以上の間隔をあけて Reachy Mini に伝えます（しゃべりっぱなしにならないように）。
- グリッパーが何かをはさんだ瞬間と、作業の終わりは、すぐ伝えて体でも喜びます。
- 作業中、Reachy Mini はアームの方を見つめ、アンテナを立てて集中します。
- アームの制御（可動範囲・速度の制限、カメラ、Claude に渡すツール、過去の実行で分かったコツ）は [python/so101.py](../python/so101.py) にあり、[python/18_so101_box_lift.py](../python/18_so101_box_lift.py) と共有しています。

## 実行

前提:
- `reachy-mini-daemon` を起動しておく（実機）。SO-101 もつないでいると、デーモンがシリアルポートを 2 つ見つけて止まるので、
  Reachy Mini のポートを指定する（例: `reachy-mini-daemon --serialport COM3`。SO-101 は COM4）
- `.env` に `OPENAI_API_KEY`（Reachy Mini の会話に使う）
- アーム担当の Claude は、この PC の Claude Code のログイン（サブスクリプション）で動く。API キーは不要
- SO-101 はキャリブレーション済み（[python/README.md](../python/README.md) の「SO-101 アームで箱を持ち上げる」を参照）

```sh
python robot_arm/assistant.py
python robot_arm/assistant.py --arm-yaw 30   # 作業中に見つめる向きを、アームの方へ合わせる（度、左が正）
```

Reachy Mini があいさつしてきたら、「前の木箱を持ち上げて」と話しかけてください。
「いまどうなってる？」で様子を聞けて、「ストップ」でアームを止めて休止姿勢に戻せます。
Ctrl+C で終了すると、アームは休止姿勢に戻ってからトルクを切ります。

## 調整のヒント

- 見つめる向き: `--arm-yaw` / `--arm-pitch`
- 実況の頻度: [assistant.py](assistant.py) の `PROGRESS_INTERVAL`
- 話し方、いつアームに頼むか: [prompts.py](prompts.py) の `LIVE_INSTRUCTIONS`
- アームの操作のコツ: [python/so101.py](../python/so101.py) の `SYSTEM_PROMPT`
- 作業 1 回の上限: `--budget`（API 料金換算の目安、既定 3 USD）
