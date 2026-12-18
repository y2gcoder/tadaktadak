// 옷장(#116)에서 고르는 캐릭터 색. 화면과 Worker가 함께 쓴다.
// 색마다 밝은·어두운 두 단계이고, 내 캐릭터의 모자·목도리와 내 양말이 같은 두 단계를 쓴다.
// 순서는 옷장 견본 격자의 순서다(색상환 차례, 마지막 줄은 무채색 쪽). 저장 값은 키이고, 마이그레이션 0013의 check와 같아야 한다.
export const HERO_COLORS = {
  rose: { name: "장미", tint: ["#ce666c", "#9d4657"] },
  red: { name: "빨강", tint: ["#d4504a", "#9c3340"] },
  coral: { name: "산호", tint: ["#e8836a", "#b0554c"] },
  pink: { name: "분홍", tint: ["#e895a6", "#b2637a"] },
  berry: { name: "산딸기", tint: ["#b8486e", "#7f2f52"] },
  orange: { name: "주황", tint: ["#e07c3e", "#a8522f"] },
  gold: { name: "금빛", tint: ["#dfa364", "#a56e52"] },
  mustard: { name: "겨자", tint: ["#d6b04a", "#9c7a34"] },
  lemon: { name: "레몬", tint: ["#ecd772", "#b5a04c"] },
  lime: { name: "연두", tint: ["#a6c25a", "#6f8a3c"] },
  green: { name: "초록", tint: ["#5e9c5a", "#3f6e3d"] },
  pine: { name: "솔잎", tint: ["#3f7d5c", "#285741"] },
  mint: { name: "민트", tint: ["#82c4a4", "#54907a"] },
  teal: { name: "청록", tint: ["#6a9c99", "#417883"] },
  aqua: { name: "물빛", tint: ["#6cbccc", "#43889c"] },
  sky: { name: "하늘", tint: ["#7894a6", "#536e86"] },
  blue: { name: "파랑", tint: ["#5079c0", "#34548c"] },
  navy: { name: "남색", tint: ["#4a5a94", "#2f3a68"] },
  lavender: { name: "라벤더", tint: ["#a69ad8", "#7468a8"] },
  violet: { name: "보라", tint: ["#8a5cb0", "#5e3d82"] },
  plum: { name: "자두", tint: ["#aa88ab", "#755d8d"] },
  brown: { name: "갈색", tint: ["#9b6a4e", "#6c4638"] },
  gray: { name: "회색", tint: ["#9a9aa4", "#686876"] },
  charcoal: { name: "먹색", tint: ["#5c5466", "#3c3646"] },
} as const satisfies Record<string, { name: string; tint: readonly [string, string] }>;

export type HeroColor = keyof typeof HERO_COLORS;
export const HERO_COLOR_IDS = Object.keys(HERO_COLORS) as HeroColor[];

// 색을 고르지 않은 참여자는 선반 순서(참여자 순서)대로 이 색을 쓴다. 옷장이 생기기 전의 양말 색 그대로다.
export const DEFAULT_COLORS: readonly HeroColor[] = ["rose", "teal", "gold", "plum", "green", "sky"];

export function isHeroColor(value: unknown): value is HeroColor {
  return typeof value === "string" && Object.hasOwn(HERO_COLORS, value);
}

// 참여자가 고른 색, 없으면 선반 자리의 기본 색.
export function colorOf(color: HeroColor | null, slot: number): HeroColor {
  return color ?? DEFAULT_COLORS[slot % DEFAULT_COLORS.length]!;
}

// 참여자 목록(방 상태의 순서, 선반에 다 걸지 못한 사람까지 전체)에서 그 사람의 자리로 기본 색과 입은 색을 정한다.
// 캐릭터·기본 견본·양말·트리 장식이 모두 이 함수를 써서 같은 사람은 어디서나 같은 색이다. 목록에 없으면 null.
export function colorsFor(
  participants: ReadonlyArray<{ id: string; color: HeroColor | null }>,
  participantId: string,
): { fallback: HeroColor; worn: HeroColor } | null {
  const index = participants.findIndex(({ id }) => id === participantId);
  if (index === -1) return null;
  const fallback = colorOf(null, index);
  return { fallback, worn: participants[index]!.color ?? fallback };
}
