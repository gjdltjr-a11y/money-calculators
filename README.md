# 머니계산소 (MoneyCalc) — 무료 계산기 사이트

빌드 도구 없이 HTML·CSS·JS만으로 동작하는 정적 계산기 사이트입니다. 서버·데이터베이스가 필요 없고, 입력한 값은 브라우저 밖으로 나가지 않습니다. GitHub Pages에 그대로 올릴 수 있습니다.

- 배포 주소: `https://gjdltjr-a11y.github.io/money-calculators/`
- 계산기 6종: 중개보수·취득세 / 대출 상환 / 예금·적금 / 전세대출 이자·전월세 전환 / 부가세 / 월급 실수령액·연말정산
- 언어: 한국어 기본, 계산기 허브(index)·소개·개인정보·문의·404는 우측 상단 `KO / EN` 전환 지원. 신규 계산기 페이지(jeonse·vat·salary)는 한국어 전용입니다.
- 기준: 2026년 현행 법령·고시 요율 (아래 표)

## 1. 파일 구조

```
money-calculators/
├── index.html            계산기 허브 — 중개보수·취득세 / 대출 / 예금 + 신규 계산기 바로가기
├── jeonse.html           전세대출 이자·전월세 전환 계산기
├── vat.html              부가가치세 예상 납부세액 계산기 (일반·간이과세)
├── salary.html           월급 실수령액·2026 연말정산 환급 계산기
├── about.html            사이트 소개, 계산 기준·출처, 면책 고지
├── privacy.html          개인정보처리방침 + 쿠키/구글 광고 안내
├── contact.html          문의 안내 (이메일)
├── 404.html              없는 주소 안내
├── free/checklist.html   무료 체크리스트 '2027년, 돈 새는 곳 12곳' (A4 인쇄용 리드 마그넷)
├── robots.txt            전체 허용 + sitemap 위치
├── sitemap.xml           페이지 7개
├── site.config.json      주소·문의 메일·AdSense·제휴 슬롯 값 (빌드 입력)
├── build.py              위 값을 sitemap/canonical/config.js/ads.txt 에 반영
└── assets/
    ├── css/styles.css    라이트·다크 모드, 반응형 카드 UI, 제휴 슬롯
    └── js/
        ├── calc-core.js  계산 로직 (UI와 분리, 순수 함수)
        ├── calculators.js 화면 연결·입력 포맷·비교 표
        ├── i18n.js       영어 사전 + 전환 로직 (허브·안내 페이지)
        ├── site.js       언어 저장, 문의 주소, AdSense 로더, 제휴 슬롯, 무료 체크리스트 신청 폼
        └── config.js     build.py 가 생성 (직접 고쳐도 됨)
```

## 2. 배포 (GitHub Pages)

1. 저장소에 이 폴더의 파일을 그대로 올립니다.
2. GitHub → Settings → Pages → Source: `Deploy from a branch`, Branch: `main` / `/ (root)`
3. 주소가 나오면 값을 반영해 다시 빌드합니다.

```bash
python3 build.py --base-url https://아이디.github.io/money-calculators --email 문의주소@example.com
```

`build.py`가 하는 일: `sitemap.xml`·`robots.txt`·`assets/js/config.js` 재생성, 각 페이지 `canonical` 절대 주소 반영, `contact.html`의 문의 주소 교체, AdSense ID가 있으면 `ads.txt` 생성.

## 3. 광고·제휴 자리

- **AdSense**: `build.py --adsense ca-pub-… --slot-top … --slot-mid … --slot-bottom …`. 게시자 ID가 비어 있으면 광고 스크립트를 요청하지 않고 **빈 광고 자리를 숨깁니다**(자리 구조는 HTML에 그대로 남아 있어, ID를 넣으면 바로 표시됩니다).
- **제휴 배너**: 각 페이지의 `.affiliate-slot[data-affiliate="jeonse|vat|salary|home"]`. `site.config.json`의 `affiliateSlots`에 값을 넣으면 표시되고, 없으면 자리가 보이지 않습니다.

```json
"affiliateSlots": {
  "salary": { "href": "https://...", "label": "제휴 배너 문구", "note": "광고·제휴 고지" }
}
```

- **운영자 자료 블록**: 각 페이지 하단 `.promo` — 크티 연말정산 엑셀(`121664`), 크몽 전세 체크리스트(`#904837`), 정부동산 상담(`010-3077-1015`). 크몽 상품이 승인되어 공개 주소(`https://kmong.com/gig/904837`)가 열리면 링크를 프로필에서 상품 주소로 바꾸세요.

## 4. 계산 기준 (2026년)

| 계산기 | 근거 | 값 |
|---|---|---|
| 중개보수 | 공인중개사법 시행규칙 제20조·별표1 (2021.10.19 개정) | 매매 0.6~0.7%, 임대차 0.5~0.6%, 구간별 한도액, 주택 외 0.9% 이내 |
| 취득세 | 지방세법 제11조①8, 제13조의2, 제151조 / 농특세법 제4·5조 | 1~3%, 중과 8%·12%, 지방교육세 10%·0.4%, 농특세 0.2%·0.6%·1.0% |
| 생애최초 감면 | 지방세특례제한법 제36조의3 (2028.12.31까지) | 200만 원 / 300만 원 공제 |
| 대출 | 원리금균등·원금균등·만기일시 공식 | 월 상환액, 총이자, 상환 일정 |
| 예금·적금 | 소득세법 제129조 + 지방세법 제103조의3 | 15.4% (14% + 1.4%) |
| 전세대출 | 만기일시 이자 = 원금 × 금리 ÷ 12, 보증료 별도 | 보증료율은 입력값 (보통 연 0.05~0.2%) |
| 전월세 전환 | 주택임대차보호법 제7조의2 | 상한 = 기준금리 + 2%p (2026.11.26 기준금리 3.25% → 5.25%) |
| 부가세 | 부가가치세법 제63조, 시행령 제111조②, 제69조① | 일반 10% / 간이 업종별 부가율 15·20·25·30·40%, 매입 공제 0.5%, 4,800만 원 미만 면제 |
| 4대보험 | 2026년 요율 | 국민연금 4.75%, 건강보험 3.595%, 장기요양 건보료의 13.14%, 고용보험 0.9% |
| 근로소득세 | 소득세법 제47·50·55·59조의4 | 근로소득공제 70·40·15·5·2%, 기본세율 6~45%, 인적공제 150만 원 |

요율을 고칠 때는 **두 곳**을 함께 고칩니다.
- 계산 로직: `assets/js/calc-core.js`의 `SALE_TABLE` / `LEASE_TABLE` / `INSURANCE_2026` / `SIMPLE_VAT_SECTORS`
- 안내 표: 각 페이지의 요율표와 `about.html`의 기준 표

## 5. 손보기 좋은 곳

- 색·간격: `styles.css` 상단 `:root` 변수 (다크 모드는 `prefers-color-scheme`)
- 문구: 한국어는 HTML 원문, 영어는 `i18n.js`의 `EN` 객체. `data-i18n` 키가 같아야 연결됩니다.
- 기본 입력값: 각 페이지의 `input value`
- 새 계산기 추가: `calc-core.js`에 순수 함수 → `calculators.js`에 `init…()` → HTML 폼/결과 → `build.py`의 `PAGES`에 파일 추가

## 6. 광고 (AdSense)

- 게시자 ID `ca-pub-4944560262568059` (계정 gjdltjr888@gmail.com, 사이트 `gjdltjr-a11y.github.io` — 애드센스는 하위 경로를 사이트로 등록할 수 없어 사용자 사이트 루트 저장소 `gjdltjr-a11y.github.io`의 허브 페이지가 확인·심사 대상입니다).
- `build.py --adsense ca-pub-…` 가 모든 페이지 `<head>`에 `google-adsense-account` 메타 태그와 로더 스니펫을 넣고, `ads.txt`(`google.com, pub-…, DIRECT, f08c47fec0942fa0`)를 만듭니다. 호스트 루트 `https://gjdltjr-a11y.github.io/ads.txt`는 사용자 사이트 저장소에 별도로 있습니다.
- 승인 후 광고 단위 ID를 받으면: `python3 build.py --slot-top 1234567890 --slot-mid … --slot-bottom …` → `assets/js/config.js`의 `adsenseSlots`에 반영되고 `.ad-slot[data-ad-slot]` 자리에 자동 삽입됩니다. 슬롯 ID가 비어 있는 자리는 `site.js`가 숨김 처리합니다.
- 승인 전에는 광고 단위 생성 메뉴가 잠겨 있습니다. 승인 뒤 애드센스에서 자동 광고(Auto ads)를 켜는 것만으로도 게재가 시작됩니다.

## 7. Pro 업셀 섹션과 무료 체크리스트 신청 (2026-12-14 추가)

계산기 페이지마다 계산기 아래에 두 블록이 붙습니다. `index.html`·`jeonse.html`·`vat.html`·`salary.html`에서 `id="pro"`(Pro 업셀), `id="lead"`(무료 체크리스트 배너)로 찾으면 됩니다.

### 7-1. Pro 업셀 (`section#pro`)
- 계산기별로 2~3개 상품 카드를 직접 넣었습니다. 상품을 바꾸려면 `article.pro-card` 안의 제목·설명·가격·링크만 고치면 됩니다.
- 현재 연결: 크티 `121664`(연말정산 14,900원) · `121431`(가계도·목표 트래커 14,900원) · `122199`(부가세·종소세 14,900원) · `121432`(견적서 17,900원) · `122807`(주담대 DSR 4,900원) · `123057`(해외주식 양도세 9,900원), 스마트스토어 `13945258887`(자취방·전세사기 키트 9,900원).
- 크몽 `#904837`(전세 체크리스트)은 승인 대기라 실제 주소가 404여서 링크하지 않았습니다. 승인되면 카드로 추가하세요.

### 7-2. 무료 체크리스트 신청 (`section#lead` → `free/checklist.html`)
- 방문자가 이메일을 넣으면 페이지를 떠나지 않고 **구글 폼 응답 주소로 바로 POST**됩니다(hidden iframe `name="leadSink"`). 신청 직후 화면에 '무료 체크리스트 열기' 버튼이 나타납니다.
- 폼: `머니계산소 무료 체크리스트 신청` (소유: gjdltjr888@gmail.com)
  - 응답 주소: `https://docs.google.com/forms/d/e/1FAIpQLSdYQomQnLBYPuulYB_djLlIN4XHbj2onW8tuYqEizEYwhVx0w/formResponse`
  - 열람 주소: 같은 경로의 `viewform` (폼이 안 열릴 때 대체 링크)
  - 필드: `entry.122923834` = 이메일, `entry.1592496` = 동의합니다
  - 응답은 구글 시트 `머니계산소 무료 체크리스트 신청 (자동 응답)(응답)`에 쌓입니다.
- 폼 질문을 바꾸면 `entry.` 번호가 달라집니다. 새 번호는 열람 주소 HTML의 `FB_PUBLIC_LOAD_DATA_`에서 확인해 4개 페이지의 `name="entry.…"` 값을 함께 바꾸세요.
- 신청 폼 동작 코드는 `assets/js/site.js`의 `initLeadForm()`입니다(이메일 형식·동의 체크 검사 후 화면 전환).

### 7-3. 무료 체크리스트 페이지
- `free/checklist.html`은 12개 영역 점검표 + 세금 달력 + 계산기 링크로 구성된 인쇄용 페이지입니다. 브라우저 인쇄 시 A4 2장으로 나오도록 인쇄용 CSS(`@media print`, 2단)가 들어 있습니다.
- 누구나 열람할 수 있고 `sitemap.xml`에 포함되어 검색 유입용 랜딩 페이지 역할도 합니다.
