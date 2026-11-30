import assert from "node:assert/strict";
import { test } from "node:test";
import { clampToTree, isDecorationKind, isOnTree, readPosition, TREE_BOUNDS, treeHalfWidth } from "../shared/decorations.ts";
import { paletteFor, PARTICIPANT_PALETTES, SPRITE_SIZE, SPRITES, UNKNOWN_PALETTE } from "../src/features/decorations/sprites.ts";

test("트리 꼭짓점 아래 가운데 줄과 밑동 양 끝은 트리 위", () => {
  assert.equal(isOnTree(TREE_BOUNDS.apexX, TREE_BOUNDS.topY + 2), true);
  const half = treeHalfWidth(TREE_BOUNDS.bottomY);
  assert.equal(isOnTree(TREE_BOUNDS.apexX - half, TREE_BOUNDS.bottomY), true);
  assert.equal(isOnTree(TREE_BOUNDS.apexX + half, TREE_BOUNDS.bottomY), true);
});

test("트리 밖(옆 벽, 별 위, 밑동 아래, 그림 밖)은 받지 않는다", () => {
  const half = treeHalfWidth(TREE_BOUNDS.bottomY);
  assert.equal(isOnTree(TREE_BOUNDS.apexX + half + 1, TREE_BOUNDS.bottomY), false);
  assert.equal(isOnTree(TREE_BOUNDS.apexX + 10, 50), false);
  assert.equal(isOnTree(TREE_BOUNDS.apexX, TREE_BOUNDS.topY - 1), false);
  assert.equal(isOnTree(TREE_BOUNDS.apexX, TREE_BOUNDS.bottomY + 1), false);
  assert.equal(isOnTree(30, 120), false);
  assert.equal(isOnTree(-1, -1), false);
});

test("정수가 아닌 좌표는 받지 않는다", () => {
  assert.equal(isOnTree(100.5, 80), false);
  assert.equal(isOnTree(Number.NaN, 80), false);
  assert.equal(readPosition({ x: "100", y: 80 }), null);
  assert.equal(readPosition({ x: 100 }), null);
  assert.deepEqual(readPosition({ x: 100, y: 80, participantId: "someone" }), { x: 100, y: 80 });
});

test("트리 밖 좌표는 가장 가까운 트리 안 좌표로 당긴다", () => {
  for (const [x, y] of [
    [0, 0],
    [127, 143],
    [60, 90],
    [126, 70],
    [100.4, 41.2],
  ] as const) {
    const p = clampToTree(x, y);
    assert.equal(isOnTree(p.x, p.y), true, `${x},${y} → ${p.x},${p.y}`);
  }
  assert.deepEqual(clampToTree(100, 80), { x: 100, y: 80 });
});

test("트리 영역 전체가 DB의 그림 범위(0~127, 0~143) 안이다", () => {
  for (let y = TREE_BOUNDS.topY; y <= TREE_BOUNDS.bottomY; y++) {
    const half = treeHalfWidth(y);
    assert.ok(half >= 0, `y=${y}`);
    assert.ok(TREE_BOUNDS.apexX - half >= SPRITE_SIZE && TREE_BOUNDS.apexX + half <= 127 - 3, `y=${y}`);
  }
});

test("장식 종류는 정해 둔 네 가지뿐", () => {
  for (const kind of ["ball", "star", "bell", "heart"]) assert.equal(isDecorationKind(kind), true);
  for (const kind of ["Ball", "", "candy", null, 1]) assert.equal(isDecorationKind(kind), false);
});

test("장식 그림은 7×7 안에 있고 테두리로 둘러싸인다", () => {
  for (const [kind, pixels] of Object.entries(SPRITES)) {
    assert.ok(pixels.length > 0, kind);
    assert.ok(pixels.every((p) => p.x >= 0 && p.x < SPRITE_SIZE && p.y >= 0 && p.y < SPRITE_SIZE), kind);
    assert.ok(pixels.some((p) => p.tone === "outline"), kind);
  }
});

test("장식 색은 참여자 순서의 양말 색, 모르는 참여자는 중립색", () => {
  const ids = ["a", "b", "c", "d", "e"];
  assert.equal(paletteFor("a", ids), PARTICIPANT_PALETTES[0]);
  assert.equal(paletteFor("d", ids), PARTICIPANT_PALETTES[3]);
  assert.equal(paletteFor("e", ids), PARTICIPANT_PALETTES[0]);
  assert.equal(paletteFor("z", ids), UNKNOWN_PALETTE);
});
