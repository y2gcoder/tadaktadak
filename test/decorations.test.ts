import assert from "node:assert/strict";
import { test } from "node:test";
import { HERO_COLORS, type HeroColor } from "../shared/hero-colors.ts";
import { clampToTree, isDecorationKind, isOnTree, readPosition, TREE_BOUNDS, treeHalfWidth } from "../shared/decorations.ts";
import {
  MAP_SPRITE_SIZE, MAP_SPRITES, paletteFor, SPRITE_SIZE, SPRITES, UNKNOWN_PALETTE,
} from "../src/features/decorations/sprites.ts";
import { PROPS, TREE_OFFSET } from "../src/features/living-room/game/room-art.ts";
import { MAP_SIZE } from "../src/features/living-room/game/room-map.ts";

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

test("지도 장식 그림은 5×5 안에 있고, 안쪽 칸은 테두리로 둘러싸이며, 네 종류의 실루엣이 모서리 말고도 서로 다르다", () => {
  const inBox = (x: number, y: number) => x >= 0 && x < MAP_SPRITE_SIZE && y >= 0 && y < MAP_SPRITE_SIZE;
  const silhouettes = new Map<string, Set<string>>();
  for (const [kind, pixels] of Object.entries(MAP_SPRITES)) {
    assert.ok(pixels.every((p) => inBox(p.x, p.y)), kind);
    const at = new Map(pixels.map((p) => [`${p.x},${p.y}`, p.tone]));
    for (const p of pixels.filter((p) => p.tone !== "outline")) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (inBox(p.x + dx, p.y + dy)) assert.ok(at.has(`${p.x + dx},${p.y + dy}`), `${kind} ${p.x},${p.y}`);
      }
    }
    silhouettes.set(kind, new Set(at.keys()));
  }
  // 휴대폰에서 한 그림이 12px쯤이라, 모서리 두 칸만 다르면 같은 그림으로 보인다. 어느 두 종류든 다섯 칸 이상 다르다.
  const kinds = [...silhouettes.keys()];
  for (const [i, a] of kinds.entries()) {
    for (const b of kinds.slice(i + 1)) {
      const one = silhouettes.get(a)!, other = silhouettes.get(b)!;
      const differ = [...one].filter((c) => !other.has(c)).length + [...other].filter((c) => !one.has(c)).length;
      assert.ok(differ >= 5, `${a}·${b} ${differ}칸`);
    }
  }
});

test("지도 트리의 어느 장식 자리에 어느 종류를 달아도, 지도 안에 보이는 그림 칸은 모두 트리 그림 위다", () => {
  const tree = new Set<string>();
  for (const [x, y, width, height] of PROPS.find((p) => p.fixture === "tree")!.pixels) {
    for (let dy = 0; dy < height; dy++) for (let dx = 0; dx < width; dx++) tree.add(`${x + dx},${y + dy}`);
  }
  const half = Math.floor(MAP_SPRITE_SIZE / 2);
  for (let y = TREE_BOUNDS.topY; y <= TREE_BOUNDS.bottomY; y++) {
    for (let x = TREE_BOUNDS.apexX - treeHalfWidth(y); x <= TREE_BOUNDS.apexX + treeHalfWidth(y); x++) {
      for (const [kind, pixels] of Object.entries(MAP_SPRITES)) {
        for (const p of pixels) {
          const mapX = x - half + p.x + TREE_OFFSET.x;
          const mapY = y - half + p.y + TREE_OFFSET.y;
          if (mapX >= MAP_SIZE.width) continue;
          assert.ok(tree.has(`${mapX},${mapY}`), `${kind}@${x},${y} 칸 ${p.x},${p.y}`);
        }
      }
    }
  }
});

test("장식 색은 단 사람의 양말 색: 고른 색, 고르지 않았으면 선반 순서의 기본 색, 모르는 참여자는 중립색", () => {
  const people = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, color: null as HeroColor | null }));
  const tint = (fill: string, shade: string) => ({ fill, shade });
  // 고르지 않은 앞 네 사람은 옷장 이전의 장식 색 그대로다. 다섯째·여섯째는 예전에 첫째·둘째 색을 되풀이했지만 이제 자기 양말 색이다.
  assert.deepEqual(people.map(({ id }) => paletteFor(id, people)), [
    tint("#ce666c", "#9d4657"), tint("#6a9c99", "#417883"), tint("#dfa364", "#a56e52"),
    tint("#aa88ab", "#755d8d"), tint("#5e9c5a", "#3f6e3d"), tint("#7894a6", "#536e86"),
  ]);
  const picked = people.map((p) => (p.id === "b" ? { ...p, color: "navy" as const } : p));
  assert.deepEqual(paletteFor("b", picked), tint(...HERO_COLORS.navy.tint));
  assert.deepEqual(paletteFor("a", picked), paletteFor("a", people), "다른 사람의 장식 색은 그대로");
  assert.equal(paletteFor("z", people), UNKNOWN_PALETTE);
});
