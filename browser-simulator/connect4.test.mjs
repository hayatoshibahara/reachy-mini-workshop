// connect4.js のルールの検査。使い方（browser-simulator/ で）: node --test connect4.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { ConnectFour, HUMAN, ROBOT, RED, YELLOW } from "./connect4.js";

/** 人とロボットが交互に、columns の列に置く */
function play(columns) {
  const g = new ConnectFour();
  columns.forEach((c, i) => g.drop(i % 2 === 0 ? HUMAN : ROBOT, c));
  return g;
}

test("駒は列の下から積もり、手番が交代する", () => {
  const g = play([4, 4]);
  assert.deepEqual(g.moves.map((m) => [m.column, m.row]), [[4, 1], [4, 2]]);
  assert.equal(g.turn, HUMAN);
});

test("横・縦・斜めの 4 つ並びで勝つ", () => {
  assert.equal(play([1, 1, 2, 2, 3, 3, 4]).winner, HUMAN); // 横
  assert.equal(play([1, 2, 1, 2, 1, 2, 1]).winner, HUMAN); // 縦
  // 斜め（右上がり）: 人が (1,1) (2,2) (3,3) (4,4)
  assert.equal(play([1, 2, 2, 3, 3, 4, 3, 4, 4, 7, 4]).winner, HUMAN);
  // 斜め（右下がり）: ロボットが (4,1) (3,2) (2,3) (1,4)
  const g = play([7, 4, 3, 3, 2, 2, 1, 2, 1, 1, 6, 1]);
  assert.equal(g.winner, ROBOT);
  assert.equal(g.line.length, 4);
});

test("置けない手は理由つきで断り、盤面を変えない", () => {
  const g = play([1, 1, 1, 1, 1, 1]);
  assert.throws(() => g.drop(HUMAN, 1), /いっぱい/);
  assert.throws(() => g.drop(HUMAN, 8), /1〜7/);
  assert.throws(() => g.drop(ROBOT, 2), /人の番/);
  assert.equal(g.moves.length, 6);
  assert.deepEqual(g.legalColumns(), [2, 3, 4, 5, 6, 7]);
});

test("盤が埋まって 4 つ並びがなければ引き分け", () => {
  // 目標の盤（下の段から）。行を 2 種類交互に積むと、横・縦・斜めのどこにも 4 つ並びができない
  const target = ["XXOOXXO", "OOXXOOX", "XXOOXXO", "OOXXOOX", "XXOOXXO", "OOXXOOX"];
  // 手番の印が、次に積もる段の目標と合う列を選んで置く順を、行き詰まったら戻って探す（後ろの列は交互に積む必要がある）
  const heights = Array(7).fill(0);
  const order = [];
  const search = (mark) => {
    if (order.length === 42) return true;
    for (let c = 0; c < 7; c++) {
      if (heights[c] === 6 || target[heights[c]][c] !== mark) continue;
      heights[c]++; order.push(c + 1);
      if (search(mark === "X" ? "O" : "X")) return true;
      heights[c]--; order.pop();
    }
    return false;
  };
  assert.ok(search("X"));
  const g = new ConnectFour();
  for (const c of order) g.drop(g.turn, c);
  assert.equal(g.winner, "draw", g.toText());
});

test("会話のモデルに渡す盤面の図", () => {
  const g = play([4, 3]);
  assert.equal(g.toText().split("\n").at(-2), ". . O X . . .");
  assert.match(g.describe(), /手番: 人/);
});

test("ロボット対ロボット: どちらから見ても、自分が O、相手が X", () => {
  const g = play([4, 3]); // 赤が 4 列目、黄が 3 列目
  assert.equal(g.describeFor(RED).split("\n").at(-3), ". . X O . . .");
  assert.match(g.describeFor(RED), /手番: あなた。/);
  assert.equal(g.describeFor(YELLOW).split("\n").at(-3), ". . O X . . .");
  assert.match(g.describeFor(YELLOW), /手番: 相手。/);
  const won = play([1, 2, 1, 2, 1, 2, 1]); // 赤が 1 列目に縦 4 つ
  assert.match(won.describeFor(RED), /結果: あなたの勝ち/);
  assert.match(won.describeFor(YELLOW), /結果: 相手の勝ち/);
});
