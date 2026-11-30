// 방을 만들거나 입장 코드로 새 참여자가 된 직후라는 표시. 입장 화면이 navigate의 history state로 넘기고,
// 방 화면의 개인 코드 카드가 읽어 "개인 코드를 받았어요" 안내를 보여 준다. 재입장과 재방문에는 붙이지 않는다.
export const FRESH_ENTRY = { freshEntry: true } as const;

export function isFreshEntry(state: unknown = history.state): boolean {
  return typeof state === "object" && state !== null && (state as { freshEntry?: unknown }).freshEntry === true;
}
