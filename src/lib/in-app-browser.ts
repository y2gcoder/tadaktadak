// 카카오톡 인앱 브라우저인지 사용자 에이전트로 짐작한다. 안내 문구를 보여 줄지 정하는 데만 쓰고,
// 쿠키 유지나 메뉴 동작을 보장하는 근거로 쓰지 않는다(앱 버전·기기마다 다르고 실기기로 따로 확인한다).
export type KakaoInApp = { platform: "ios" | "android" | "other" } | null;

export function detectKakaoInApp(userAgent: string): KakaoInApp {
  if (!/\bKAKAOTALK\b/i.test(userAgent)) return null;
  if (/\b(iPhone|iPad|iPod)\b/.test(userAgent)) return { platform: "ios" };
  if (/\bAndroid\b/.test(userAgent)) return { platform: "android" };
  return { platform: "other" };
}

export function kakaoInApp(): KakaoInApp {
  return typeof navigator === "undefined" ? null : detectKakaoInApp(navigator.userAgent);
}
