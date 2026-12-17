// 양말의 밝은·어두운 색. 선반 순서(참여자 순서)대로 쓰고, 내 캐릭터의 모자와 목도리는 내 양말 색이다.
export const TINTS = {
  rose: ["#ce666c", "#9d4657"],
  teal: ["#6a9c99", "#417883"],
  gold: ["#dfa364", "#a56e52"],
  plum: ["#aa88ab", "#755d8d"],
  green: ["#5e9c5a", "#3f6e3d"],
  sky: ["#7894a6", "#536e86"],
} as const;
export type HeroTint = keyof typeof TINTS;
export const STOCKING_TINTS = Object.keys(TINTS) as HeroTint[];
