// 모든 방의 카드 전송 마감과 열람 시작 시각(한국 시간 2026-12-25 00:00).
export const CARDS_OPEN_AT = "2026-12-24T15:00:00.000Z";
export const CARD_BODY_MAX_LENGTH = 500;

export type SendCardRequest = {
  cardId: string;
  recipientId: string;
  body: string;
};

export type SendCardResponse = { id: string };

export function normalizeCardBody(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const body = value.replace(/\r\n?/g, "\n").trim();
  if (!body || body.length > CARD_BODY_MAX_LENGTH * 2 || [...body].length > CARD_BODY_MAX_LENGTH) return null;
  if (/[\p{Cc}\p{Cs}]/u.test(body.replace(/[\n\t]/g, ""))) return null;
  return body;
}
