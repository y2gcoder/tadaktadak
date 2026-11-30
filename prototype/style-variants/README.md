# 스타일 시안 (버리는 코드)

2026-11-30에 같은 장면(입장 코드 → 방 → 잠긴 편지)을 세 스타일로 그려 비교했다. 결과는 **B 픽셀 게임**이다(`docs/00-brief.md`의 "스타일").

- A 터미널 ASCII: 호박색 CRT, 명령어로 방을 돌아다닌다.
- B 픽셀 게임: 캔버스 112×96 거실, RPG 대화창, 양말 편지함, 트리 장식 달기.
- C 픽셀 틀 + 문자 타일: 로그라이크 지도, 편지 쓰기와 공개 시각 선택.

이 코드는 테스트도 오류 처리도 없는 시안이다. 본 구현에 옮기지 말고 다시 쓴다.

## 열어 보기

```sh
python3 -I build.py <Galmuri woff2 폴더>   # style-variants.html 생성
```

`template.html`은 Artifact 페이지 형식(문서 골격 없음)이다. 브라우저에서 바로 열려면 `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`를 앞에 붙인다. 시안 전환은 `#a`, `#b`, `#c`.
