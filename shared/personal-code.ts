// 개인 재입장 코드의 형식. 화면과 Worker가 같은 규칙을 쓴다.
// 방 입장 코드(숫자 8자리, 방 전체가 공유)와 헷갈리지 않도록 영문·숫자 12자리를 4자리씩 끊어 쓴다: "7K3M-Q9XA-2WTD".
// 글자는 Crockford Base32(헷갈리는 I, L, O, U 제외)라 한 글자가 5비트, 코드 하나가 60비트다.
// 이 파일은 다른 모듈을 가져오지 않아 node --test로 바로 시험한다(test/personal-code.test.ts).

export const PERSONAL_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const PERSONAL_CODE_LENGTH = 12;

// 붙여넣거나 손으로 친 값을 정규형(대문자 12자, 구분자 없음)으로 바꾼다. 맞지 않으면 null.
// 소문자, 공백·하이픈, 헷갈리기 쉬운 O→0, I·L→1은 받아 준다.
export function normalizePersonalCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (code.length !== PERSONAL_CODE_LENGTH) return null;
  for (const ch of code) if (!PERSONAL_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

// 정규형을 보여 주는 형태("XXXX-XXXX-XXXX")로 바꾼다.
export function formatPersonalCode(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

// 입력란에서 치는 동안 쓰는 형태. 글자가 아닌 것은 지우고 4자리마다 하이픈을 넣는다.
export function formatPersonalCodeInput(input: string): string {
  const raw = input.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, PERSONAL_CODE_LENGTH);
  return formatPersonalCode(raw);
}

// 암호학적 난수로 코드를 만든다. 바이트 % 32는 256이 32의 배수라 치우침이 없다.
export function issuePersonalCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(PERSONAL_CODE_LENGTH));
  return [...bytes].map((b) => PERSONAL_CODE_ALPHABET[b % 32]).join("");
}
