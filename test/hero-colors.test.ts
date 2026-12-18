import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { colorOf, colorsFor, DEFAULT_COLORS, HERO_COLOR_IDS, HERO_COLORS, isHeroColor, type HeroColor } from "../shared/hero-colors.ts";
import { paletteFor } from "../src/features/decorations/sprites.ts";

test("옷장 색은 24가지이고, 이름과 두 단계 색이 서로 겹치지 않는다", () => {
  assert.equal(HERO_COLOR_IDS.length, 24);
  const names = HERO_COLOR_IDS.map((id) => HERO_COLORS[id].name);
  assert.equal(new Set(names).size, 24, "견본 이름(화면 읽기 프로그램이 읽는다)이 겹치지 않는다");
  const tints = HERO_COLOR_IDS.flatMap((id) => HERO_COLORS[id].tint);
  for (const hex of tints) assert.match(hex, /^#[0-9a-f]{6}$/);
  assert.equal(new Set(tints).size, 48);
});

test("고르지 않은 참여자는 옷장 이전의 선반 순서 색을 그대로 쓴다", () => {
  const before = [
    ["#ce666c", "#9d4657"], ["#6a9c99", "#417883"], ["#dfa364", "#a56e52"],
    ["#aa88ab", "#755d8d"], ["#5e9c5a", "#3f6e3d"], ["#7894a6", "#536e86"],
  ];
  assert.deepEqual(DEFAULT_COLORS.map((id) => HERO_COLORS[id].tint), before);
  assert.deepEqual(Array.from({ length: 6 }, (_, slot) => colorOf(null, slot)), DEFAULT_COLORS);
  assert.equal(colorOf("navy", 0), "navy", "고른 색이 자리 색보다 먼저다");
});

test("저장할 수 있는 값은 24색의 키뿐이고, 마이그레이션의 check 목록과 같다", () => {
  for (const id of HERO_COLOR_IDS) assert.ok(isHeroColor(id));
  for (const value of ["", "ROSE", "toString", "__proto__", "#ce666c", 3, null]) assert.equal(isHeroColor(value), false, String(value));
  const sql = readFileSync(new URL("../migrations/0013_participant_colors.sql", import.meta.url), "utf8");
  const listed = [...sql.slice(sql.indexOf("in (")).matchAll(/'([a-z]+)'/g)].map(([, id]) => id);
  assert.deepEqual(listed, HERO_COLOR_IDS);
});

test("6명을 넘은 방에서도 캐릭터·기본 견본과 장식이 전체 참여자 순서로 같은 기본 색을 쓴다", () => {
  const participants = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, color: null as HeroColor | null }));
  const eighth = colorsFor(participants, "p7");
  assert.deepEqual(eighth, { fallback: "teal", worn: "teal" }, "여덟째는 둘째와 같은 순환 자리(청록)");
  const [fill, shade] = HERO_COLORS.teal.tint;
  assert.deepEqual(paletteFor("p7", participants), { fill, shade }, "장식도 같은 색");
  participants[7]!.color = "navy";
  assert.deepEqual(colorsFor(participants, "p7"), { fallback: "teal", worn: "navy" });
  assert.equal(colorsFor(participants, "nobody"), null);
});
