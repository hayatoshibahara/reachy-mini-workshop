// 四目並べ（7 列 × 6 段。駒は列の下から積もる）のルール。画面にも three.js にも頼らない（Node の検査 connect4.test.mjs でも使う）。
//
// 座標は列の番号（左から 1〜7）だけ。駒は落ちるので、列を決めれば段は決まる。会話で Reachy Mini が「3 列目」と言えば足りる。
// 段は下から 1〜6 と数える。盤は cells[段][列]（0 始まり、段 0 が一番下）。

export const COLS = 7;
export const ROWS = 6;
export const HUMAN = "human"; // 赤。先に指す
export const ROBOT = "robot"; // 黄
// ロボット対ロボット（duel.js）での呼び名。先手の赤を HUMAN の側、後手の黄を ROBOT の側に当てる（ルールは同じ）
export const RED = HUMAN;
export const YELLOW = ROBOT;

export class ConnectFour {
  constructor() {
    this.reset();
  }

  reset() {
    this.cells = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    this.turn = HUMAN;
    this.moves = []; // [{ player, column（1 始まり）, row（1 始まり） }]
    this.winner = null; // HUMAN | ROBOT | "draw" | null
    this.line = []; // 勝ったときの 4 つの [段, 列]（0 始まり）
  }

  get over() {
    return this.winner !== null;
  }

  /** 置ける列（1 始まり） */
  legalColumns() {
    if (this.over) return [];
    return [...Array(COLS).keys()].filter((c) => this.cells[ROWS - 1][c] === null).map((c) => c + 1);
  }

  /**
   * player が column（1 始まり）に置く。置けないときは理由つきの Error を投げる（会話のモデルに、そのまま返して指し直させる）。
   * 戻り値は { column, row }（どちらも 1 始まり）
   */
  drop(player, column) {
    if (this.over) throw new Error("対局は終わっています");
    if (player !== this.turn) throw new Error(`今は${this.turn === HUMAN ? "人" : "Reachy Mini"}の番です`);
    if (!Number.isInteger(column) || column < 1 || column > COLS) throw new Error(`列は 1〜${COLS} です（${column}）`);
    const c = column - 1;
    const r = this.cells.findIndex((row) => row[c] === null);
    if (r < 0) throw new Error(`${column} 列目はいっぱいです`);
    this.cells[r][c] = player;
    this.moves.push({ player, column, row: r + 1 });
    this.line = this.findLine(r, c);
    if (this.line.length) this.winner = player;
    else if (this.moves.length === ROWS * COLS) this.winner = "draw";
    else this.turn = player === HUMAN ? ROBOT : HUMAN;
    return { column, row: r + 1 };
  }

  /** 今置いた駒（段 r、列 c）を通る 4 つ並びを探す。横、縦、斜め 2 方向 */
  findLine(r, c) {
    const player = this.cells[r][c];
    for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const line = [[r, c]];
      for (const sign of [1, -1]) {
        for (let k = 1; ; k++) {
          const rr = r + sign * k * dr, cc = c + sign * k * dc;
          if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS || this.cells[rr][cc] !== player) break;
          line.push([rr, cc]);
        }
      }
      if (line.length >= 4) return line;
    }
    return [];
  }

  /**
   * 会話のモデルに渡す盤面の文字の図。上の段から順に書き、最後に列の番号を付ける。
   * 既定は赤（人）が X、黄（Reachy Mini）が O。空きは「.」
   */
  toText(mark = { [HUMAN]: "X", [ROBOT]: "O" }) {
    const rows = [];
    for (let r = ROWS - 1; r >= 0; r--) rows.push(this.cells[r].map((v) => mark[v] ?? ".").join(" "));
    rows.push([...Array(COLS).keys()].map((c) => c + 1).join(" "));
    return rows.join("\n");
  }

  /** 会話のモデルに渡す今の状況（盤面、手番、置ける列、結果） */
  describe() {
    const lines = ["四目並べの盤面（X が人、O があなた。下の数字が列の番号）:", this.toText()];
    if (this.winner === "draw") lines.push("結果: 引き分け");
    else if (this.winner) lines.push(`結果: ${this.winner === HUMAN ? "人" : "あなた（Reachy Mini）"}の勝ち`);
    else lines.push(`手番: ${this.turn === HUMAN ? "人" : "あなた"}。置ける列: ${this.legalColumns().join(", ")}`);
    return lines.join("\n");
  }

  /**
   * me（RED か YELLOW）から見た盤面。自分が O、相手が X（サーバーの手を決める指示と同じ約束）。
   * ロボット対ロボットで、手を決めるサーバー（/api/connect4/move）にそのまま渡す
   */
  describeFor(me) {
    const other = me === RED ? YELLOW : RED;
    const lines = ["四目並べの盤面（X が相手、O があなた。下の数字が列の番号）:", this.toText({ [me]: "O", [other]: "X" })];
    if (this.winner === "draw") lines.push("結果: 引き分け");
    else if (this.winner) lines.push(`結果: ${this.winner === me ? "あなた" : "相手"}の勝ち`);
    else lines.push(`手番: ${this.turn === me ? "あなた" : "相手"}。置ける列: ${this.legalColumns().join(", ")}`);
    return lines.join("\n");
  }
}
