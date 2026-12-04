import assert from "node:assert/strict";
import { test } from "node:test";
import { detectKakaoInApp } from "../src/lib/in-app-browser.ts";

// 합성 사용자 에이전트. 실제 카카오톡 버전별 문자열은 실기기에서 따로 확인한다.
const ios = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.9.0";
const android = "Mozilla/5.0 (Linux; Android 15; SM-S921N Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 KAKAOTALK 10.9.0";
const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

test("카카오톡 인앱 브라우저와 플랫폼을 사용자 에이전트로 짐작한다", () => {
  assert.deepEqual(detectKakaoInApp(ios), { platform: "ios" });
  assert.deepEqual(detectKakaoInApp(android), { platform: "android" });
  assert.deepEqual(detectKakaoInApp("Mozilla/5.0 (Macintosh) KAKAOTALK"), { platform: "other" });
});

test("일반 브라우저와 비슷한 낱말은 카카오톡으로 보지 않는다", () => {
  assert.equal(detectKakaoInApp(safari), null);
  assert.equal(detectKakaoInApp("Mozilla/5.0 KAKAOTALKER"), null);
  assert.equal(detectKakaoInApp(""), null);
});
