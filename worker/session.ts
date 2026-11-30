import { randomToken, sha256Hex } from "./http.ts";
import { isSessionExpired, SESSION_MAX_AGE_SECONDS } from "./session-expiry.ts";

const COOKIE_NAME = "tadak_session";

// token은 이 요청의 쿠키 원문이다. 메모리에서만 쓰고(개인 코드 상자의 키, worker/personal-code.ts) 저장하거나 응답에 넣지 않는다.
export type Session = { id: string; token: string };
type SessionInsert = (condition?: { sql: string; bindings: string[] }) => D1PreparedStatement;

// 쿠키의 토큰으로 서버에 저장된 세션을 찾는다. 토큰이 없거나 모르는 값이거나 유효기간(쿠키 Max-Age와 같다)이 지났으면
// 세션이 없는 것으로 본다. 쿠키 만료는 브라우저가 지키는 것이라 서버에서 다시 확인한다.
export async function readSession(db: D1Database, request: Request, nowMs = Date.now()): Promise<Session | null> {
  const token = readCookie(request, COOKIE_NAME);
  if (!token) return null;
  const row = await db
    .prepare("select id, created_at from browser_sessions where token_hash = ?")
    .bind(await sha256Hex(token))
    .first<{ id: string; created_at: string }>();
  if (!row || isSessionExpired(row.created_at, nowMs)) return null;
  return { id: row.id, token };
}

// existing(readSession 결과)이 없으면 새 세션을 만들 준비를 한다. insert는 호출한 쪽이 방·참여자 쓰기와 같은 batch(트랜잭션)로 실행하고,
// 성공한 응답에만 cookie를 붙인다.
export async function prepareSession(
  db: D1Database,
  request: Request,
  existing: Session | null,
  now: string,
): Promise<{ session: Session; insert?: SessionInsert; cookie?: string }> {
  if (existing) return { session: existing };

  const token = randomToken(32);
  const id = crypto.randomUUID();
  const hash = await sha256Hex(token);
  // 조건부 입장에서는 연결을 만들 수 있을 때만 새 세션을 같은 트랜잭션에 저장한다.
  const insert: SessionInsert = (condition) => db
    .prepare(`insert into browser_sessions (id, token_hash, created_at) select ?, ?, ?
              ${condition ? `where exists (${condition.sql})` : ""}`)
    .bind(id, hash, now, ...(condition?.bindings ?? []));
  return { session: { id, token }, insert, cookie: sessionCookie(request, token) };
}

function sessionCookie(request: Request, token: string): string {
  const parts = [`${COOKIE_NAME}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${SESSION_MAX_AGE_SECONDS}`];
  // 로컬 http(휴대폰에서 LAN 주소로 여는 경우 포함)에서도 쿠키가 저장되도록 https일 때만 Secure를 붙인다.
  if (new URL(request.url).protocol === "https:") parts.push("Secure");
  return parts.join("; ");
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const pair of header.split(";")) {
    const index = pair.indexOf("=");
    if (index === -1) continue;
    if (pair.slice(0, index).trim() === name) return pair.slice(index + 1).trim() || null;
  }
  return null;
}
