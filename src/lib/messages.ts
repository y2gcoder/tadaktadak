import { ApiFailure } from "./api";
import { ROOM_PARTICIPANT_LIMIT } from "../../shared/rooms";

// API 실패를 사람이 읽을 문장으로 바꾼다. field는 어느 입력란에 붙일지다(form이면 양식 전체).
export type FailureMessage = { field: "code" | "name" | "personalCode" | "form"; text: string };

export function describeFailure(error: unknown): FailureMessage {
  if (!(error instanceof ApiFailure)) return { field: "form", text: "알 수 없는 문제가 생겼어요. 다시 시도해 주세요." };
  switch (error.code) {
    case "invalid_code":
      return { field: "code", text: "입장 코드는 숫자 8자리예요." };
    case "code_not_found":
      return { field: "code", text: "이 코드로 열리는 방이 없어요. 코드를 다시 확인해 주세요." };
    case "room_full":
      return { field: "form", text: `방장 포함 ${ROOM_PARTICIPANT_LIMIT}명이 모두 들어와서 방이 가득 찼어요.` };
    case "invalid_personal_code":
      return { field: "personalCode", text: "개인 코드는 영문과 숫자 12자리예요." };
    case "personal_code_not_found":
      return { field: "personalCode", text: "맞는 개인 코드를 찾지 못했어요. 코드를 다시 확인해 주세요." };
    case "personal_code_conflict":
      return {
        field: "form",
        text: "이 브라우저는 그 방에 이미 다른 이름으로 들어와 있어요. 지금 연결은 그대로 두었어요. 이 개인 코드는 다른 브라우저에서 넣어 주세요.",
      };
    case "invalid_name":
      return { field: "name", text: "이름은 1~12자로 적어 주세요." };
    case "too_many_attempts": {
      const minutes = Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60));
      return { field: "form", text: `시도가 너무 많아요. ${minutes}분 뒤에 다시 시도해 주세요.` };
    }
    case "network":
      return { field: "form", text: "서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요." };
    default:
      return { field: "form", text: "잠시 후 다시 시도해 주세요." };
  }
}
