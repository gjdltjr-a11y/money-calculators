# 머니계산소 (MoneyCalc) — 무료 계산기 사이트

애드센스 신청이 가능한 수준의 정적 계산기 사이트입니다. 빌드 도구 없이 HTML·CSS·JS만으로 동작하고, 서버·데이터베이스가 필요 없습니다.

- 파일 위치: `downloads/web-tools/money-calculators/`
- 구성: 계산기 3종(중개보수·취득세 / 대출 상환 / 예금·적금) + 소개·개인정보·문의·404
- 언어: 한국어 기본, 우측 상단 `KO / EN` 버튼으로 전체 페이지 영어 전환
- 기준: 2026년 현행 법령 요율 (아래 표)

## 1. 폴더 구조

```
money-calculators/
├── index.html            계산기 3종 + 요율표·해설·FAQ
├── about.html            사이트 소개, 계산 기준·출처, 면책 고지
├── privacy.html          개인정보처리방침 + 쿠키/구글 광고 안내
├── contact.html          문의 안내 (이메일)
├── 404.html              없는 주소 안내
├── robots.txt            전체 허용 + sitemap 위치
├── sitemap.xml           페이지 4개
├── site.config.json      주소·문의 메일·AdSense 값 (빌드 입력)
├── build.py              위 값을 sitemap/canonical/config.js/ads.txt 에 반영
└── assets/
    ├── css/styles.css    라이트·다크 모드, 반응형 카드 UI
    └── js/
        ├── calc-core.js  계산 로직 (UI와 분리, 순수 함수)
        ├── calculators.js 화면 연결·입력 포맷·상환 일정 표
        ├── i18n.js       영어 사전 + 전환 로직
        ├── site.js       언어 저장, 문의 주소, AdSense 로더
        └── config.js     build.py 가 생성 (직접 고쳐도 됨)
```

## 2. 배포 (GitHub Pages 기준)

1. 저장소를 만들고 이 폴더의 파일을 그대로 올립니다. (예: `money-calculators`)
2. GitHub → Settings → Pages → Source: `Deploy from a branch`, Branch: `main` / `/ (root)`
3. 주소가 나오면(예: `https://아이디.github.io/money-calculators/`) 값을 반영해 다시 빌드합니다.

```bash
cd money-calculators
python3 build.py --base-url https://아이디.github.io/money-calculators --email 문의주소@example.com
```

`build.py`가 하는 일: `sitemap.xml`·`robots.txt`·`assets/js/config.js` 재생성, 각 페이지 `canonical` 절대 주소 반영, `contact.html`의 문의 주소 교체, AdSense ID가 있으면 `ads.txt` 생성.

> 커스텀 도메인을 붙이면 `--base-url https://도메인` 으로 다시 빌드하고, 저장소 루트에 `CNAME` 파일을 추가하세요.

## 3. AdSense 붙이기

1. AdSense에서 사이트를 추가하고 게시자 ID(`ca-pub-` + 16자리)를 받습니다.
2. 광고 단위를 만들고 슬롯 ID를 확인합니다.
3. 빌드할 때 값을 넣습니다.

```bash
python3 build.py --adsense ca-pub-1234567890123456 \
                 --slot-top 1111111111 --slot-mid 2222222222 --slot-bottom 3333333333
```

게시자 ID가 비어 있으면 광고 스크립트를 **요청하지 않고**, 광고 자리에는 "광고 영역" 안내만 표시됩니다(승인 전 빈 광고 오류가 나지 않게 한 처리). ID를 넣으면 `site.js`가 `adsbygoogle.js`를 불러와 슬롯을 채웁니다.

승인 전 확인할 것:
- 문의 주소가 실제 수신되는 메일인지 (`site.config.json`의 `contactEmail`)
- `about.html`·`privacy.html`·`contact.html` 내용이 실제 운영자 기준인지
- 사이트맵이 Search Console에 제출됐는지

## 4. 계산 기준

| 계산기 | 근거 | 값 |
|---|---|---|
| 중개보수 | 공인중개사법 시행규칙 제20조·별표1 (2021.10.19 개정) | 매매 0.6~0.7%, 임대차 0.5~0.6%, 구간별 한도액 |
| 취득세 | 지방세법 제11조①8, 제13조의2, 제151조 / 농특세법 제4·5조 | 1~3%, 중과 8%·12%, 지방교육세 10%·0.4%, 농특세 0.2%·0.6%·1.0% |
| 생애최초 감면 | 지방세특례제한법 제36조의3 (2028.12.31까지) | 200만 원 / 300만 원 공제 |
| 대출 | 원리금균등·원금균등·만기일시 공식 | 월 상환액, 총이자, 상환 일정 |
| 예금·적금 | 소득세법 제129조 + 지방세법 제103조의3 | 15.4% (14% + 1.4%) |

요율을 고칠 때는 **두 곳**을 함께 고칩니다.
- 계산 로직: `assets/js/calc-core.js` 의 `SALE_TABLE` / `LEASE_TABLE` / `housingBaseRate()`
- 안내 표: `index.html` 의 요율표·`about.html` 의 기준 표

## 5. 검증

```bash
cd downloads/web-tools
python3 verification/run_tests.py     # 계산 로직 85건 (법령 표와 대조)
python3 verification/run_ui_test.py   # 화면 배선 50건 (입력→결과, 탭·토글)
python3 verification/run_i18n_test.py # 언어 전환 16건
python3 verification/check_site.py    # 구조·링크·id·i18n 사전 185건
```

`quickjs` 가 필요합니다: `pip3 install quickjs`
(계산 엔진은 브라우저와 같은 JavaScript로 실행해 검증합니다. 실제 브라우저 없이 돌아갑니다.)

## 6. 손보기 좋은 곳

- 색·간격: `styles.css` 상단 `:root` 변수 (다크 모드는 `prefers-color-scheme`)
- 문구: 한국어는 HTML 원문, 영어는 `i18n.js`의 `EN` 객체. `data-i18n` 키가 같아야 연결됩니다.
- 광고 위치: 각 페이지의 `.ad-slot[data-ad-slot]` — `top`/`mid`/`bottom` 키로 슬롯을 지정합니다.
- 기본 입력값: 각 페이지의 `input value` (예: 매매 5억, 대출 3억·4%·30년)
