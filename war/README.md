# 전세계 전시상황 뷰어

주소: https://readmalone.github.io/war/

빌드 없이 그대로 올리는 정적 사이트예요.

- `index.html`, `style.css`, `app.js`: 화면
- `data/wars.json`: 전쟁 데이터 (이 파일만 고치면 지도가 바뀜)
- `vendor/`: d3, topojson-client, world-atlas 110m 지도 (ISC 라이선스)

## 데이터 형식 (`data/wars.json`)

- `updatedAt`: 마지막으로 확인한 날짜 (YYYY-MM-DD)
- `countries`: ISO 3166 숫자 코드(3자리, world-atlas의 id) → `{ name: 한국어 이름, at: [경도, 위도] }` (선·아이콘이 붙는 위치)
- `wars[]`
  - `type`: `interstate`(나라 vs 나라, `sides: [id, id]`) 또는 `civil`(내전, `country: id`)
  - `since`: 시작 연도, `status`: `active`(교전 중) / `lull`(간헐적 교전) / `ceasefire`(불안한 휴전) / `armistice`(정전: 교전은 없지만 평화협정 없음, 예: 한국전쟁. 전쟁 수 집계에서 빠짐)
  - `name`, `summary`(1~2문장, 해요체), `source`(근거 기사 URL)

- `nuclear`: 핵보유국 `{ source, asOf, states: [{ id, name, warheads, at, note? }] }` (SIPRI 연감 기준, 매년 6월쯤 새 연감이 나오면 숫자 갱신)

## 업데이트 규칙

1. 뉴스로 각 전쟁의 현재 상태를 확인하고 `status`, `summary`, `source`를 고친다.
2. 끝난 전쟁(평화협정 후 1개월 이상 교전 없음)은 지운다(단 `armistice` 항목은 평화협정이 맺어질 때까지 유지). 새 전쟁(나라 간 무력 충돌, 또는 사망자가 연 1,000명 이상인 내전)은 추가한다.
3. `updatedAt`을 오늘 날짜로 바꾼다.
4. `node -e "JSON.parse(require('fs').readFileSync('war/data/wars.json'))"`로 형식을 확인한다.
