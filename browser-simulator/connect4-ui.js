// 四目並べの見た目。画面の 2D の盤（人がクリックで指す）と、机の上の 3D の盤（three.js で描くだけ。物理には入れない）。
// どちらも ConnectFour（connect4.js）の盤面を写すだけで、ルールは持たない。指したあとに sync() を呼んでそろえる。
import * as THREE from "three";
import { COLS, ROWS, HUMAN, ROBOT } from "./connect4.js";

const COLORS = { [HUMAN]: "#d93a3a", [ROBOT]: "#f2c230" }; // 赤（人）と黄（Reachy Mini）

/** 画面の 2D の盤。列をクリックすると onColumn(列の番号、1 始まり) を呼ぶ */
export class ConnectFourBoard2D {
  /** @param el { board（div）, status（p）, reset（ボタン） } */
  constructor(el, { onColumn, onReset }) {
    this.el = el;
    this.cells = [];
    // 上の段から並べる（画面の上が盤の上）。クリックはどの段でも、その列に置く
    for (let r = ROWS - 1; r >= 0; r--) {
      for (let c = 0; c < COLS; c++) {
        const cell = document.createElement("button");
        cell.className = "c4-cell";
        cell.setAttribute("aria-label", `${c + 1} 列目に置く`);
        cell.addEventListener("click", () => onColumn(c + 1));
        el.board.append(cell);
        this.cells[r] ??= [];
        this.cells[r][c] = cell;
      }
    }
    el.reset.addEventListener("click", onReset);
  }

  /** 盤面と、下の一行（手番や結果）をそろえる。canClick は人が今置けるか */
  sync(game, statusText, canClick) {
    const win = new Set(game.line.map(([r, c]) => `${r},${c}`));
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const cell = this.cells[r][c];
        const owner = game.cells[r][c];
        cell.style.setProperty("--disc", owner ? COLORS[owner] : "transparent");
        cell.classList.toggle("filled", !!owner);
        cell.classList.toggle("win", win.has(`${r},${c}`));
        cell.disabled = !canClick || game.cells[ROWS - 1][c] !== null;
      }
    }
    this.el.status.textContent = statusText;
  }
}

// 机の上の盤の置き場所と大きさ（m）。ロボットは原点で +x を向き、机の天板は z ≈ 0（minimal の場面。empty の場面は床が z = 0）。
// ロボットと机の物体（x = 0.6）のあいだに、ロボットの方を向けて立てる。1 列目は、画面の既定の視点（+x の側から見る）で左（-y）
const BOARD_X = 0.38;
const CELL = 0.034;
const DISC_R = 0.0135;
const DISC_T = 0.008;
const BOTTOM = 0.025; // 一番下の段の駒の中心の高さ

/** 机の上の 3D の盤。枠（青）と駒（円柱）だけの簡単な模型。ロボットの頭のカメラにも写る */
export class ConnectFourModel {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);
    const frame = new THREE.MeshStandardMaterial({ color: 0x2456c9, roughness: 0.5 });
    const width = COLS * CELL, height = ROWS * CELL;
    const box = (sx, sy, sz, x, y, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), frame);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
    };
    const yOf = (c) => -width / 2 + CELL * (c + 0.5);
    const zOf = (r) => BOTTOM + CELL * r;
    // 列の仕切り（8 本）、下の桟、足。駒が見えるように、板ではなく格子にする
    for (let c = 0; c <= COLS; c++) box(0.012, 0.004, height + 0.01, BOARD_X, -width / 2 + CELL * c, BOTTOM - CELL / 2 + height / 2);
    box(0.012, width + 0.004, 0.006, BOARD_X, 0, BOTTOM - CELL / 2);
    for (const y of [-width / 2 - 0.01, width / 2 + 0.01]) box(0.08, 0.012, 0.006, BOARD_X, y, 0.003);

    // 駒は 42 個を先に作っておき、置かれたものだけ見せる
    this.discs = [];
    const geometry = new THREE.CylinderGeometry(DISC_R, DISC_R, DISC_T, 32);
    for (let r = 0; r < ROWS; r++) {
      this.discs[r] = [];
      for (let c = 0; c < COLS; c++) {
        const disc = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ roughness: 0.4 }));
        disc.rotation.z = Math.PI / 2; // 円柱の軸（y）を x に向け、ロボットに面を見せる
        disc.position.set(BOARD_X, yOf(c), zOf(r));
        disc.castShadow = true;
        disc.visible = false;
        this.group.add(disc);
        this.discs[r][c] = disc;
      }
    }
  }

  sync(game) {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const owner = game.cells[r][c];
        this.discs[r][c].visible = !!owner;
        if (owner) this.discs[r][c].material.color.set(COLORS[owner]);
      }
    }
  }
}
