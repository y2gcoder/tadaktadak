# 첫 버전의 웹 기술 스택과 호스팅

타닥타닥 첫 버전은 소수가 휴대폰으로 방에 들어와 함께 꾸미고, 정해 둔 시각에 카드를 여는 웹앱이다. 화면은 React + Vite + TypeScript로 만들고, 정적 자산과 API는 하나의 Cloudflare Worker로 배포하며, 방과 참여자, 장식, 카드는 D1(SQLite)에 저장한다. 스택을 정할 때는 방을 다시 열 때 상태를 읽는 흐름을 기준으로 삼았다. 이후 합의한 몇 초 내 장식 갱신에는 Worker API를 주기적으로 조회하는 방식이 후보가 된다. [Cloudflare React + Vite 가이드](https://developers.cloudflare.com/workers/framework-guides/web-apps/react/) · [D1 문서](https://developers.cloudflare.com/d1/)

## 검토한 대안

- **Next.js와 vinext**는 서버 렌더링을 활용하는 화면에 이점이 있다. 추후 검색에 노출할 소개 페이지는 본문을 담은 정적 HTML로 제공할 수 있고, 비공개 거실은 브라우저에서 그린다.
- **Supabase Postgres**는 계정 로그인이나 관리형 실시간 구독이 필요해질 때 다시 검토한다. 기존 데이터를 옮길 경우 SQLite와 PostgreSQL의 자료형 및 SQL 차이를 반영해야 한다.
- **Cloudflare Durable Objects와 PartyKit**은 같은 방을 열어 둔 사람에게 장식을 즉시 보여 주거나 접속 상태를 공유할 때 다시 검토한다.

## 구현에 미치는 영향

Worker가 방 접근 권한을 확인하고, 공개 시각이 지난 뒤 열람 권한이 있는 요청에만 카드 본문을 반환한다.
