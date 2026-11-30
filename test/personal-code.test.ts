import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatPersonalCode,
  formatPersonalCodeInput,
  issuePersonalCode,
  normalizePersonalCode,
  PERSONAL_CODE_ALPHABET,
  PERSONAL_CODE_LENGTH,
} from "../shared/personal-code.ts";
import { isRoomCode } from "../shared/rooms.ts";

test("발급한 개인 코드는 정해진 글자 12자이고 그대로 정규형이다", () => {
  for (let i = 0; i < 200; i++) {
    const code = issuePersonalCode();
    assert.equal(code.length, PERSONAL_CODE_LENGTH);
    assert.ok([...code].every((ch) => PERSONAL_CODE_ALPHABET.includes(ch)), "알파벳 밖 글자");
    assert.equal(normalizePersonalCode(code), code);
    assert.equal(normalizePersonalCode(formatPersonalCode(code)), code);
  }
});

test("개인 코드와 방 입장 코드는 서로의 형식으로 받아들여지지 않는다", () => {
  const code = issuePersonalCode();
  assert.equal(isRoomCode(code), false);
  assert.equal(isRoomCode(formatPersonalCode(code)), false);
  assert.equal(normalizePersonalCode("12345678"), null);
});

test("소문자·공백·하이픈과 헷갈리는 O, I, L을 받아 준다", () => {
  assert.equal(normalizePersonalCode("7k3m-q9xa-2wtd"), "7K3MQ9XA2WTD");
  assert.equal(normalizePersonalCode(" 7K3M Q9XA 2WTD "), "7K3MQ9XA2WTD");
  assert.equal(normalizePersonalCode("OOOO-IIII-LLLL"), "000011111111");
});

test("길이가 다르거나 쓰지 않는 글자(U, 기호)가 있으면 거절한다", () => {
  for (const bad of ["", "7K3M-Q9XA-2WT", "7K3M-Q9XA-2WTDX", "7K3M-Q9XA-2WTU", "7K3M_Q9XA_2WTD", "7K3M-Q9XA-2WT!", 123, null, undefined]) {
    assert.equal(normalizePersonalCode(bad), null, String(bad));
  }
});

test("보여 주는 형태와 입력 중 형태는 4자리마다 하이픈", () => {
  assert.equal(formatPersonalCode("7K3MQ9XA2WTD"), "7K3M-Q9XA-2WTD");
  assert.equal(formatPersonalCodeInput("7k3mq9"), "7K3M-Q9");
  assert.equal(formatPersonalCodeInput("7K3M-Q9XA-2WTD-EXTRA"), "7K3M-Q9XA-2WTD");
});
