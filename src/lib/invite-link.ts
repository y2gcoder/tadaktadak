import { isRoomCode } from "../../shared/rooms";

const invitePrefix = "#invite=";

export function inviteUrl(code: string): string {
  return new URL(`/${invitePrefix}${code}`, location.origin).href;
}

// 초대 링크는 입장 화면에서만 읽고, 코드 없이 같은 구역으로 돌아올 수 있도록 history 항목의 주소를 바꾼다.
// 코드가 있는 새 항목이나 history state를 만들지 않는다. 빈 문자열은 형식이 잘못된 초대 링크다.
export function consumeInviteCode(): string | null {
  if (!location.hash.startsWith(invitePrefix)) return null;
  const code = location.hash.slice(invitePrefix.length);
  history.replaceState(history.state, "", `/${location.search}#entry-join`);
  return isRoomCode(code) ? code : "";
}
