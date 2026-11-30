import { sha256Hex } from "./http";
import type { Session } from "./session";

// 개인 코드를 DB에 두는 두 가지 형태(migrations/0002_personal_codes.sql).
// - 찾는 값: 코드의 해시. 모든 방을 통틀어 고유하고, 재입장 요청의 코드 하나로 참여자와 방을 찾는다.
// - 다시 보여 줄 값: 세션 쿠키 토큰에서 만든 키로 암호화한 상자. 그 브라우저의 쿠키가 있어야 풀린다.

export function personalCodeHash(code: string): Promise<string> {
  return sha256Hex(`tadak-personal-code:v1:${code}`);
}

// 새로 발급한 코드가 이미 쓰인 코드와 겹치면(60비트라 사실상 없다) 고유 인덱스가 막는다. 호출한 쪽은 새 코드로 다시 시도한다.
export function isPersonalCodeCollision(error: unknown): boolean {
  return String(error).includes("participants.personal_code_hash");
}

type BoxOwner = { session: Session; roomId: string; participantId: string };

const BOX_VERSION = "v1";

// 상자는 세션·방·참여자에 묶는다(AES-GCM 추가 인증 데이터). 다른 행으로 옮긴 상자는 풀리지 않는다.
export async function sealPersonalCode(owner: BoxOwner, code: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: boxContext(owner) },
    await boxKey(owner.session, ["encrypt"]),
    new TextEncoder().encode(code),
  );
  return [BOX_VERSION, base64url(iv), base64url(new Uint8Array(sealed))].join(".");
}

// 풀지 못하면(다른 세션의 상자, 손상된 값) null.
export async function openPersonalCode(owner: BoxOwner, box: string): Promise<string | null> {
  const [version, iv, sealed] = box.split(".");
  if (version !== BOX_VERSION || !iv || !sealed) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64url(iv), additionalData: boxContext(owner) },
      await boxKey(owner.session, ["decrypt"]),
      fromBase64url(sealed),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

async function boxKey(session: Session, usages: ("encrypt" | "decrypt")[]): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(session.token), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("tadak-personal-code-box:v1") },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usages,
  );
}

function boxContext({ session, roomId, participantId }: BoxOwner): Uint8Array {
  return new TextEncoder().encode(`${session.id}:${roomId}:${participantId}`);
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(value: string): Uint8Array {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}
