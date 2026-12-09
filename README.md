# FF Value Hunter v1.1

산업 → 저평가 우량기업 → **Loopera's Advice Evidence Gate** → 선택기업 상세검증 순으로 후보를 좁히는 개인용 가치투자 연구 도구입니다.

> 자동 매수/매도 기능은 없으며 주문 API를 사용하지 않습니다.

## AI STOCK RADAR 추가 탭

상단 **FF Value Hunter / AI STOCK RADAR** 탭으로 기존 가치투자 분석과 새 테마·수급 분석을 전환합니다. 기존 KIS 인증·토큰 캐시·호출 간격·재시도와 `APP_ACCESS_KEY`를 재사용하며 Worker 배포 구성을 유지합니다. 별도 Python 서버나 DB를 설치할 필요가 없습니다.

- **전체시장 옥석 가리기:** KIS 전체 목록과 사전 집계한 NAVER 확정 분기 재무를 자동으로 불러옵니다. 성장·부채·유보율·ROE 등 빠른 조건을 즉시 적용하고, 추린 기업의 가격·수급만 기존 KIS로 60기업씩 갱신합니다. 단계별 진행률(%)·중지·이어보기를 지원합니다.
- 기본 테마 8개 / 종목 25개: 첨부 `stock_radar.zip`의 CSV를 초기 구성으로 사용합니다. 수동 분류이므로 실제 사업 연관성 확인이 필요합니다.
- 테마·수급 스캔: 등록 테마, KIS 거래대금 상위 최대 30종목, 두 범위 합집합, 관심 종목. 이 스캔은 전수검색이 아니며 1회 최대 80종목입니다.
- 시장지수, 테마 순위, 선도·수급 초기·후발·위험 관찰 분류, 완료 일봉 캔들, 이동평균, RSI/MACD, 외국인·기관·개인 일별 수급을 계산합니다.
- 수급 30 + 거래 25 + 기술 25 + 테마 20 − 위험감점으로 독립적인 레이더 점수를 계산합니다. 기존 FF 가치점수와 다르며 기업·뉴스 점수는 포함하지 않습니다. 필수 자료 부족 시 부분 분석으로 표시합니다.
- 관심 종목, 테마 CSV 가져오기/내보내기, 필터·정렬·결과 CSV, 다크/라이트 모드, 모바일 화면, FF 기업 상세검증 연결을 제공합니다.
- **전문가 3인 분석은 기존 API로 바로 사용합니다.** 기존 KIS 키로 수급·차트·기업의 세 관점 규칙 분석을 실행하며 추가 OpenAI 설정이 필요하지 않습니다. 기업 관점은 KIS 연간 실적, 기존 DART 연결과 위험 뉴스 조회를 사용하고 누락 자료는 판단을 보류합니다. 각 해석에 실제 근거를 붙이며 화면에 **KIS 데이터 · 규칙 기반 분석**으로 표시합니다.
- `OPENAI_API_KEY`, `OPENAI_MODEL`, `APP_ACCESS_KEY`가 이미 설정된 환경은 연결된 OpenAI 모델을 재사용해 역할별 생성형 AI 해석을 제공합니다. 설정이 없거나 일부만 설정된 경우에도 KIS 규칙 분석은 사용할 수 있습니다. 유료 AI 호출 오류는 숨기지 않으며 임의로 생성한 결과로 대체하지 않습니다.
- 백테스트: 실제 KIS 수정주가 일봉, 전일 MA20/60·거래량 신호 → 다음 거래일 시가 체결, 왕복 비용과 최대 낙폭. 최근 최대 약 200일 중 준비 구간 61일 이후를 검증하는 단일 종목 가격·거래량 전략입니다.
- 자동 재스캔은 브라우저가 열려 있을 때만 실행합니다. 서버 예약 작업·텔레그램 발송·영구 DB·다중 기기 동기화·과거 테마/수급 패널 백테스트는 이번 추가 탭에 포함하지 않습니다.

전체 사용 방법·점수 산식·제한은 [레이더 사용 안내](public/radar-guide.html), 구현 및 검증 기록은 [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md)를 참고하세요.

### 코스피·코스닥 전체시장 기업 선별

**AI STOCK RADAR → 전체시장 선별**을 열면 전체 재무자료가 자동으로 표시됩니다. 기본은 **최근 분기·정확히 이어지는 최근 4분기 합계·최근 확정 연간의 영업이익과 순이익이 모두 양수**인 기업입니다. **내 성향 · 성장+재무**, **재무 튼튼**, **3회 연속 성장**으로 바로 좁힙니다. **선별 기업 시세·수급 확인**으로 우선 60기업을 KIS로 갱신하고 **다음 60기업 더 확인**으로 이어갑니다. 전환 기업은 흑자 확인 기준을 **분기 영업흑자만 · 연간 적자 포함**으로 바꿔 별도로 비교합니다.

- 확인 점수는 성장 30·재무 안정 25(부채 12·유보 8·ROE 5)·52주 최저가 근접 25·외국인 수급 15·분기/4분기/연간 흑자 검증 5입니다. 확보한 근거만 가점하고 **확인율·미확인 항목·기준 시점**을 함께 표시합니다. 누락 항목을 제외해 100점으로 환산하지 않습니다. 흑자 검증 자료가 빠지면 해당 확인율도 채우지 않습니다.
- 거래정지·관리·정리매매·스팩·우선주·음수 부채비율은 기본 제외합니다. **재무 조건 확인**과 시세·수급까지 확보한 **핵심 조건 확인**을 구분하며 미확인을 통과시키지 않습니다.
- 흑자 기준·시장·2/3회 동반 성장·부채·유보율·ROE·영업이익률·시가총액·최저가 대비 상승률·외국인 1/5/20일 순매수·확인율·양수 PER/PBR 상한을 조합합니다. 필터와 정렬은 추가 호출 없이 즉시 적용되며 선택 지표가 없는 기업은 제외합니다. 가격·수급 조건은 KIS 확인 범위에만 적용됩니다.
- 가격은 **52주 최저가 → 현재가 → 최고가**로 표시하고 **최저가 대비 상승률=(현재가÷최저가−1)×100**만 표시합니다. 가까운 쪽 가격의 10% 이내이면 해당 끝 가격과 현재가를 더 굵게 표시합니다. 정렬·저가 필터·가격 가점도 최저가 대비 상승률을 사용합니다.
- **PER·PBR**은 기존 KIS 현재가 응답의 `per/pbr/eps/bps`를 재사용하며 추가 요청하지 않습니다. 조회 전에는 NAVER의 확정 분기 기준 배수를 시점을 붙여 표시합니다. 음수 PER 또는 KIS 음수 EPS, 비양수 배수·자본 값은 낮은 배수 필터에서 제외합니다. NAVER의 개별 분기 EPS와 누적 이익 기준 PER을 혼동하지 않습니다. 양수 PER 10배 이하·PBR 1배 이하는 강조하되 저평가 확정으로 표시하지 않습니다.
- 표 제목의 **PER·PBR·ROE·영업이익률**을 누를 때마다 오름차순/내림차순으로 바뀝니다. 위쪽 정렬 지표·방향 선택과 동기화하며 미확인 값과 해석 불가 배수는 양쪽 방향 모두 마지막에 표시합니다. ROE 옆에 최근 분기 영업이익률을 독립 열로 표시합니다. 위쪽 가로 스크롤바, 표의 글자·빈 곳을 잡아 끄는 마우스 이동, 키보드·터치 스크롤을 지원합니다. 버튼·링크는 원래대로 작동합니다.
- **연간 매출액 성장**과 **연간 영업이익 성장(흑자)**을 따로 선택하거나 함께 적용합니다. 최근 2개년은 1회, 최근 3개년은 2회 증가 비교이며 같은 결산월의 연속된 확정 연간 실적만 사용합니다. 예상치·누락 연도·동일 값은 통과시키지 않고 영업이익은 비교 연도 모두 양수여야 합니다. **연간 매출·이익 연속 성장** 버튼은 3개년 동반 성장과 기본 흑자 검증을 한 번에 적용합니다. 표에 실제 연도별 금액(억원)을 표시하며 이미 집계한 자료로 즉시 선별하므로 추가 KIS 요청은 없습니다.
- `/api/screener/discovery`는 배포 자료를 한 번에 반환하며 종목별 외부 요청을 하지 않습니다. 재무가 준비된 기업의 `/enrich`는 **KIS 가격·수급 2회**만 요청합니다. 시세·수급 서버/브라우저 재사용은 5분이며 미확인 재무를 조회 완료로 간주해 6시간 숨기지 않습니다.
- 진행률은 이번 조회 처리 수/대상 수 기준이며 자료 확인율과 구분합니다. 연결 장애나 중지 시 실제 비율을 유지합니다. 공개 자료가 없는 기업은 개별 공개 재무 및 기존 KIS 재무 경로로 보완하고 실제 실패 사유를 표시합니다.

모든 조건을 동시에 적용하려면 **직접 조건 설정 · 전체 정밀 검색(선택)**을 펼칩니다. 이 화면은 다음 기준으로 동작합니다.

- 기본 조건은 매출액·영업이익 모두 **직전 분기 대비 3회 연속 증가**, 유보율 **1,000% 이상**, 부채비율 **150% 이하**, 최근 분기 영업흑자입니다. 모든 조건은 변경할 수 있으며 2회 연속 증가와 전년 동기 대비 비교도 지원합니다. QoQ 3회 비교에는 개별 4개 분기가 필요합니다.
- NAVER 공개 분기 표의 `isConsensus=N`인 확정 분기만 사전 집계합니다. 이미 개별 분기인 값은 차감하지 않습니다. KIS 손익으로 보완할 때는 공식 `bsop_prti` 필드와 결산월로 누적 값을 환산합니다. 출처·실적 분기·금액 단위를 표시하고 비교 금액이 없으면 통과시키지 않습니다.
- KRX 키가 있으면 두 시장의 전체 주권 일별 목록을 사용하고, 조회할 수 없는 시장은 KIS 종목 마스터로 보완합니다. 둘 다 실패하면 배포에 포함된 **공식 KIS 실제 종목 목록**을 사용하며 출처·기준일·상장 변동 미반영 가능성을 표시합니다. 기존 앱에서 지원하는 숫자 6자리 종목을 대상으로 하며 우선주가 포함될 수 있고 KIS 마스터의 ETF/ETN 등 비주권 분류는 제외합니다. 최신 목록 확보 여부와 실적 조회 성공은 구별합니다.
- 사전 재무로 탈락한 기업의 시세·수급 호출을 생략합니다. 개별 재무 보완 캐시는 6시간, 시세·수급은 5분입니다. KIS 요청 시작 간격은 200ms, 동시 통신은 최대 4개이며 실계정 소요 시간은 검증하지 않았습니다.
- 처음 2종목부터 연결·재무 응답을 확인합니다. 인증·발급 제한·연속 재무 조회 실패가 발생하면 전체 검색을 중단하고 실패 단계·KIS 오류 코드·HTTP 상태를 표시합니다. 실패 행을 재무 확인 수에 넣지 않으며 오류/자료 부족을 조건 미충족으로 처리하지 않습니다. 토큰은 키별로 분리하고 만료 응답 시 한 번 갱신합니다. 발급 제한 응답 후 60초 동안 추가 발급을 막습니다.
- 상세 검색의 기본 정렬은 **52주 최저가 대비 상승률이 낮은 순**이고 같으면 외국인 순매수가 많은 순입니다. 외국인·유보율·부채비율 순서로 바꿀 수 있습니다. 당일을 제외한 완료 1·5·20거래일 잠정 순매수 수량(주)을 사용하며 기업별 기준일을 표시합니다. 상세 검색은 지정한 조건만 적용하므로 상단 기본 옥석 가리기의 연간 흑자 기준과 구분합니다.
- 52주 값이 없으면 250거래일·연중 고저가로 대체하지 않습니다. 재무 조건을 충족해도 시세·수급이 누락되면 빈 값으로 남기고 정렬의 마지막에 배치합니다.
- 목록·자료·필터는 브라우저 IndexedDB에 저장해 중지 후 재개할 수 있습니다. 조건 변경은 저장 자료에 즉시 적용하고, 완화한 조건에서 추가 자료가 필요한 기업은 검색 버튼으로 이어서 수집합니다. 결과는 100개씩 표시하며 검색 결과 전체를 CSV로 내보냅니다. 최신 시세가 필요하면 **통과 기업 시세·수급 갱신**을 누릅니다.

배포 자료는 `src/data/stock-universe.json`과 `src/data/market-financials.json`입니다. **2026-12-09 수집한 KIS 목록**은 코스피 908·코스닥 1,766 = **2,674종목**이며 **2026-12-10(KST) 재무 수집 기준** 우선주·스팩을 제외한 2,558기업 중 **2,554기업**의 공개 연간·분기 재무를 확보했습니다. 2개년 이상 연간 이력은 2,553기업, 3개년 이력은 2,546기업이며 미제공 4기업은 누락으로 기록합니다. 분기·최근 4분기·연간 영업/순이익 흑자 검증을 통과한 기본 후보는 **876기업**, 성장 2회·유보율 1,000%·부채 150%까지 적용한 재무 후보는 **103기업**입니다. 기본 흑자 검증과 최근 3개년 매출 증가를 함께 만족한 기업은 480개, 영업이익 증가 기업은 283개, 둘 다 증가한 기업은 218개입니다. 가격·수급 통과 수와 다릅니다.

`.github/workflows/refresh-market-data.yml`이 평일 한국시간 08:30에 목록과 재무를 수집·검사·커밋합니다. 최초 실행은 GitHub Actions 탭에서 수동으로도 가능합니다. 수집 실패가 10%를 넘거나 자료 범위가 75% 미만, 연간 실적이 70% 미만, 2개년 이상 연간 이력이 60% 미만이면 기존 자료를 보존합니다. 스냅샷 버전 3은 가장 최근 연간 실적뿐 아니라 공개 표의 확정 연간 이력 전체를 저장합니다. 7일 넘은 사전 재무는 새 선별에서 제외하고 개별 조회로 보완합니다. 공개 제공처 장애가 없음을 보장하는 기능은 아닙니다. 수동 갱신은 다음과 같습니다.

```powershell
npm run universe:update
npm run financials:update
```

### 로컬 실행 / 검증

```powershell
npm ci
Copy-Item .dev.vars.example .dev.vars # 최초 1회만. 기존 .dev.vars가 있으면 복사하지 마세요.
# .dev.vars에 기존 KIS_APP_KEY / KIS_APP_SECRET / APP_ACCESS_KEY 설정
npm run dev
# 표시된 로컬 주소에서 /#radar 접속
```

```powershell
npm test
npm run test:browser # 기본은 설치된 Microsoft Edge. PLAYWRIGHT_CHANNEL로 변경 가능
npm run dry-run
```

`npm run deploy`는 기존 Cloudflare Worker 배포 명령입니다. 새 바인딩·DB·스케줄 등록은 필요하지 않습니다. 로컬 검증과 실제 배포는 별개이며 현재 작업에서 인증이 필요한 실계정 API 연결·운영 배포를 수행하지 않았습니다. API 키는 `.dev.vars` 또는 Cloudflare Secrets에만 입력하고 Git에 올리지 마세요.

### 확인한 공식 API 자료

- [KIS 투자자 수급 필드](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_investor/chk_inquire_investor.py)
- [KIS 일봉·수정주가·최대 100행 응답](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_daily_itemchartprice/inquire_daily_itemchartprice.py)
- [KIS 거래량/거래금액 순위](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/volume_rank/volume_rank.py)
- [KIS 시장지수](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_index_price/inquire_index_price.py)
- [KIS 분기 손익: 연단위 누적 및 영업이익 필드](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/finance_income_statement/chk_finance_income_statement.py)
- [KIS 재무비율: 유보율·부채비율](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/finance_financial_ratio/chk_finance_financial_ratio.py)
- [KIS 현재가: 52주 고저가·결산월](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_price/chk_inquire_price.py)
- [KIS 공식 코스피 마스터 파서·다운로드 경로](https://github.com/koreainvestment/open-trading-api/blob/main/stocks_info/kis_kospi_code_mst.py)
- [KIS 공식 코스닥 마스터 파서·다운로드 경로](https://github.com/koreainvestment/open-trading-api/blob/main/stocks_info/kis_kosdaq_code_mst.py)
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses)

## v1.1 보완 사항

- **섹터 목록 확대:** 종목 마스터와 사전 매핑되는 섹터만 남기던 제한을 제거했습니다. KIS의 KOSPI/KOSDAQ 업종 목록을 먼저 넓게 표시하고 구성기업은 섹터 선택 시 검증합니다.
- **섹터 전환 안정화:** 건설 분석 후 제조 등 다른 섹터로 이동할 때 이전 분석 결과나 버튼 상태가 남지 않도록 실행 토큰을 분리했습니다.
- **KIS 종목 마스터 403 대응:** 선택한 시장의 마스터만 조회하고, 마스터 CDN이 403을 반환하면 KIS 업종코드 기반 구성종목 조회로 폴백합니다. KOSPI 분석이 KOSDAQ 마스터 오류 때문에 중단되지 않습니다.
- **관련주 혼입 방지:** 종목 마스터 정확매핑이 성공한 경우에는 폴백 결과를 섞지 않습니다. KRX 데이터가 있으면 실제 KOSPI/KOSDAQ 시장도 재검증합니다.
- **가독성 개선:** 나눔바른고딕 웹폰트를 기본 적용하고 카드·표·Evidence Gate·상세분석 글자 크기를 키웠습니다. 서울남산체/KT&G 상상체는 설치된 환경에서 폴백 후보로 사용합니다.
- **STEP 4 리서치 바로가기:** 선택 종목 기준 한경 컨센서스, 네이버 증권사 리포트, FnGuide Company Guide, DART 공시 바로가기를 추가했습니다.
- **불필요한 Cloudflare 문제해결 안내 제거:** 하단의 고정된 Variables/Secrets/Deploy 설명 블록을 삭제했습니다.

## v1.1 핵심: STEP 3 Loopera's Advice

STEP 2의 높은 FF 점수를 그대로 믿지 않고, 상위 후보를 한 번 더 **가설 → 반대가설 → 회계원문 → Train/Test 안정성 → 독립 증거 → Research Memory** 순으로 검증합니다.

Loopera 공개 문서의 연구 원칙(Hypothesis-driven, Evidence-gated, Research Memory, competing mechanisms, invalidation conditions)을 참고한 **독립 구현**입니다. Loopera 소스코드나 비공개 파라미터를 복사하지 않습니다.

### Evidence Gates

1. **데이터·Coverage**: 분기/연간/Value/수급/공시/회계 원문 데이터가 충분한지
2. **정보시점**: 현재 공개된 정보만 사용하는지. 과거 point-in-time 재구성은 별도 백테스트 전까지 완전 통과로 간주하지 않음
3. **회계정의·현금**: OpenDART 전체재무제표와 대조하고 영업현금흐름/영업이익 등 현금전환을 확인
4. **경제적 논리**: 실적 성장, 영업이익률, 저평가, 수급, 안정성, 산업 파도가 서로 같은 방향을 지지하는지
5. **Train→Test 안정성**: 과거 구간의 성장 패턴이 최근 4분기에서도 유지되는지, 단일 분기 스파이크인지
6. **독립 증거**: Quality/Value/Accumulation/실적-가격 괴리/현금흐름/리스크가 서로 다른 축에서 지지하는지

`독립 증거` Gate는 현재 **Incremental Residual IC의 대체값이 아닙니다.** 실제 Rank IC, Neutralized IC, Incremental Residual IC, Sharpe, MDD, Walk-forward, 독립 OOS 성과는 과거 시점별 cross-sectional panel DB를 구축한 뒤에만 계산할 수 있으므로 v1.1에서는 임의로 만들지 않습니다.

### Research Contract

각 후보에 다음을 같이 표시합니다.

- Primary hypothesis
- 경제적 메커니즘
- 지지 증거
- 반대 증거 / competing mechanisms
- 다음 분기에서 가설이 깨지는 invalidation conditions
- 회계 원문 확인 결과

### Research Memory

Evidence Gate 결과는 브라우저 `localStorage`에 최대 30개까지 저장합니다. 같은 회사를 다시 검토할 때 과거 판단과 비교하기 위한 연구 기록이며, 검증된 수익률 데이터베이스를 의미하지 않습니다.

## 기존 FF 점수 구조

### Quality
- 최근 분기 성장·일관성 50
- 연간 성장 15
- 부채비율/유보율 15
- ROE/영업이익률 10
- 연간·분기 흑자 지속성 10
- 한 분기 일회성 급증 최대 -8

최근 분기는 과거 `Train`과 최근 4분기 `Test`로 나누며 TTM 매출/영업이익 성장, 전년동기 증가 비율, 영업이익률 기울기를 같이 봅니다.

### Value
- 기계적 참고 적정가 대비 할인
- 52주 최저~최고 위치
- 동일 섹터 PER/PBR 상대순위
- PBR/ROE 상대순위
- Earnings Yield
- TTM 실적 성장 + 1년 주가 하락의 Fundamental-Price Divergence

낮은 시가총액 자체는 저평가 점수로 사용하지 않습니다.

### Accumulation
- 외국인 5/20/30일 누적순매수
- 기관 5/20/30일 누적순매수
- 외국인/기관 동반 순매수
- 외국인 보유비율 증가
- 가격 횡보 중 누적매수
- 상승 중 거래량 감소 + 수급 양호
- 거래량 점진 증가
- 고거래량 긴 윗꼬리/약한 종가 반복은 분배 가능성 경고

### Risk penalty
OpenDART 최근 공시를 우선 확인하고 뉴스 제목은 낮은 가중치 보조신호로만 사용합니다.

- 횡령/배임, 감사의견거절, 상장폐지, 회생절차, 영업정지
- 감자
- 유상증자
- CB/BW/EB
- 최대주주 변경/경영권 분쟁
- 주요 소송/과징금

## 최종 STEP 2 점수

```text
FF = Quality 40% + Value 40% + Accumulation 20% - Risk penalty
```

증권사 목표가는 상위후보에서 최대 +2점 보조자료로만 사용합니다.

## DART 회계 원문 대조

Loopera's Advice 실행 시 종목코드 → DART 고유번호를 자동 매핑하고, 사용 가능한 최신 정기보고서의 전체재무제표를 조회합니다.

가능할 때 다음을 대조합니다.
- 매출액
- 영업이익
- 당기순이익
- 영업활동현금흐름
- 재고자산
- 매출채권
- 현금및현금성자산
- 자산/부채/자본총계
- CFO / 영업이익
- CFO / 순이익

KIS 분기 데이터와 DART 원문은 연결/별도, 누적/개별분기 기준이 다를 수 있어 완전히 같은 숫자라고 가정하지 않습니다.

## 데이터 역할

- **KRX**: 전체시장/종목 기본 시장데이터
- **KIS**: 산업지수, 가격, 분기·연간 실적, 재무비율, 외국인·기관, 거래량
- **OpenDART**: 위험공시, 기업고유번호, 최신 회계 원문 대조
- **ECOS**: 거시환경 보조
- **Google News RSS**: 위험 키워드 보조(오탐 가능, 낮은 가중치)

## 필요한 Cloudflare Secrets

```text
APP_ACCESS_KEY
DART_API_KEY
KIS_APP_KEY
KIS_APP_SECRET
KRX_AUTH_KEY
ECOS_API_KEY
```

v1.1 추가 API Key는 없습니다.

## 배포

1. ZIP 압축 해제
2. 기존 GitHub 저장소 파일 전체 교체
3. Commit / Push
4. Cloudflare Workers 배포 확인
5. 기존 Secret 유지
6. `섹터 불러오기 → 상승 흐름 분석 → 섹터 선택 → 저평가 우량주 분석 → Loopera's Advice → STEP 4 상세검증`

`.gitattributes`가 JS/HTML/CSS/JSON/MD 파일을 LF 줄바꿈으로 고정합니다.

## Loopera 라이선스 주의

Loopera 저장소의 현재 LICENSE는 Business Source License 1.1이며 Additional Use Grant가 없는 형태입니다. v1.1은 해당 코드를 제품에 포함하지 않고 공개 README에서 설명한 연구 방법론을 참고해 독립적으로 작성했습니다. 서비스/프로덕션에서 Loopera 코드를 직접 재사용하려면 원 라이선스를 별도로 검토해야 합니다.

## 해석 주의

- Evidence Gate 점수는 수익 보장이나 매수 추천이 아닙니다.
- 낮은 PBR/PER/52주 저가 근접만으로 저평가라고 판단하지 않습니다.
- 거래량/수급은 특정 주체의 의도를 확정하는 증거가 아닙니다.
- 뉴스 제목 기반 위험감지는 오탐 가능성이 있습니다.
- 실제 미래 예측력을 주장하려면 point-in-time 패널, survivorship-bias 통제, 업종/시총 중립화, train/validation/test, walk-forward 및 독립 OOS 검증이 추가되어야 합니다.
