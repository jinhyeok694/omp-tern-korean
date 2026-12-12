# omp-tern-korean

[omp](https://github.com/can1357/oh-my-pi)(oh-my-pi)의 화면 문구를 자연스러운 한국어로 바꾸는 플러그인입니다. [Tern](https://stencil.so/tern) 안에서는 Tern의 한국어 화면에 맞춰 omp 화면까지 한국어로 그리고, Pretendard 글꼴을 씁니다. 설치한 뒤에는 손댈 일이 없도록 만들었습니다. omp가 업데이트되어도 대부분의 번역이 그대로 동작하고, 새로 추가된 번역은 하루에 한 번 자동으로 받아 옵니다.

*Korean localization for the omp coding agent, with the Pretendard font for the Tern terminal.*

## 설치

```sh
omp plugin marketplace add jinhyeok694/omp-tern-korean
omp plugin install omp-tern-korean@omp-tern-korean
```

omp를 다시 시작하면 바로 적용됩니다. Tern 안에서 omp를 실행하면 Tern 쪽 플러그인(`ko-kr`, Pretendard 글꼴)도 자동으로 연결됩니다. Tern 쪽만 따로 쓰려면 다음 명령으로 설치합니다.

```sh
tern plugin install github.com/jinhyeok694/omp-tern-korean/tern-plugin
```

기존 설치를 업그레이드하려면 다음 두 명령을 실행한 뒤 **omp를 다시 시작**하십시오. `/ko update`는 번역표만 갱신하므로 확장 로드 오류는 고치지 못합니다.

```sh
omp plugin marketplace update omp-tern-korean
omp plugin install omp-tern-korean@omp-tern-korean --force
```

| 환경 | 권장 버전 |
|---|---|
| omp 19.2 이상 | 플러그인 0.4.0 (Windows에서 omp 19.5.1, Tern 0.9.53 기준) |
| omp 19.0~19.1 | omp를 19.2 이상으로 올린 뒤 설치 |
| omp 18.x | [이전 릴리스 0.2.1](https://github.com/jinhyeok694/omp-tern-korean/releases/tag/v0.2.1) |
| Tern 자체 한국어 UI와 글꼴 전환 | Tern 0.9.43 이상 권장 |

Tern의 메뉴, 팔레트, 설정 같은 Tern 자체 화면은 Tern이 직접 한국어로 표시합니다(시스템 언어가 한국어이거나 팔레트의 `언어 변경…`에서 한국어를 고른 경우). 이 플러그인은 그 안에서 실행되는 omp의 화면을 한국어로 바꿉니다.

## 무엇이 바뀌나

| 화면 | Tern 안의 omp | 일반 터미널의 omp |
|---|---|---|
| 입력창 안내문, 상태 줄, 단축키 창, 모델 선택 창, 각종 대화상자와 알림 | ✓ | – |
| `/settings`의 항목 이름과 설명 | ✓ | ✓ |
| 슬래시 명령 설명 | ✓ | ✓ |
| 대화 내용, 코드, 도구 출력, 입력한 글 | 바꾸지 않음 | 바꾸지 않음 |
| omp가 만드는 세션 제목, 자리 비운 뒤 요약 | 한국어로 요청 | 한국어로 요청 |
| Tern 화면 글꼴 | Pretendard (설치되어 있을 때) | – |

- **대화 내용은 건드리지 않습니다.** 모델이 쓴 글, 코드, 도구 출력, 입력창에 쓴 글은 그대로 둡니다. 화면에 표시할 때만 바꾸고, 세션 기록이나 일반 대화 요청을 번역하지 않습니다.
- **문장은 줄 단위로 번역합니다.** omp는 한 줄을 여러 조각(색이 다른 글자, 단축키 칸, 아이콘, 숫자)으로 나눠 보냅니다. 플러그인은 조각을 이어 한 문장으로 번역한 뒤 원래 조각으로 다시 나누므로, 단축키나 숫자가 한국어 어순에 맞는 자리로 옮겨 갑니다(`Press esc to clear the search` → `검색을 지우려면 esc 키를 누르십시오`). 영어 날짜는 `11월 7일 (토)`처럼 바꿉니다.
- **줄은 띄어쓰기에서 바뀝니다.** Tern은 한글을 음절마다 끊을 수 있어서 긴 문장이 `작업 줄` / `의 세션`처럼 낱말 가운데서 줄이 바뀝니다. 플러그인은 번역한 낱말의 글자 사이에 보이지 않는 단어 연결 문자(U+2060)를 넣어, 영어처럼 띄어쓰기에서만 줄이 바뀌게 합니다. 줄보다 긴 낱말은 그래도 나눠서 칸 밖으로 튀어나가지 않습니다.
- **영어로 두는 것:** 도구 이름(`Read`, `Bash`), 역할 이름(`default`, `slow`, `smol`), 모델 이름, 슬래시 명령, 설정 키, 단축키처럼 사용자가 그대로 입력하는 값은 영어로 둡니다.
- **세션 제목과 요약:** omp가 첫 응답에서 갈라 만드는 세션 제목과, 자리를 비웠다 돌아왔을 때 보여 주는 요약을 한국어로 써 달라고 모델에게 요청합니다. 그 요청에만 한 줄을 더하고, 대화와 다른 요청은 건드리지 않습니다. 전용 모델로 넘어가는 경우나 `/rename` 등 별도 경로로 제목을 다시 만들 때는 이 요청이 적용되지 않을 수 있습니다.
- **글꼴:** Tern 화면의 UI 글꼴을 [Pretendard](https://github.com/orioncactus/pretendard)로 바꿉니다(Pretendard, Pretendard Variable, Pretendard GOV, Pretendard JP 중 설치된 것). Tern 플러그인은 글꼴 파일을 불러올 수 없어서 시스템에 설치되어 있어야 하고, 없으면 원래 글꼴로 그립니다. 터미널 격자와 코드에 쓰는 고정폭 글꼴은 바꾸지 않습니다. 팔레트의 `Pretendard 글꼴 켜기/끄기`로 끌 수 있습니다. 이 명령의 이름은 Tern의 언어를 따릅니다. 한국어 팔레트에서는 좁은 창에서도 단축키 안내가 글자 단위로 쪼개지지 않도록 묶음별로 줄을 바꿉니다.

## 사용

| 명령 | 하는 일 |
|---|---|
| `/ko` | 번역 상태, 카탈로그 revision, 업데이트와 Tern 연결 상태를 보여 줍니다 |
| `/ko on`, `/ko off`, `Ctrl+Alt+K` | 번역을 켜고 끕니다 |
| `/ko update` | 새 번역을 바로 받습니다 |

## 업데이트

- **번역:** 하루에 한 번 이 저장소의 `catalog/ko.json`을 받습니다(`If-None-Match`로 바뀐 경우에만 내려받습니다). 받은 번역표의 `revision`이 플러그인에 들어 있는 것보다 높을 때만 씁니다. 저장 위치는 `~/.omp/agent/cache/omp-tern-korean/`입니다.
- **코드:** omp 설정 `marketplace.autoUpdate: auto`를 켜 두면 omp가 시작할 때 플러그인도 업그레이드합니다. Tern 쪽은 omp의 버전별 플러그인 폴더가 아니라 `~/.omp/agent/cache/omp-tern-korean/tern-plugin/`에 복사해 연결하고 omp가 시작할 때마다 그 복사본을 새로 고칩니다. 그래서 업그레이드해도 다시 연결할 필요가 없고, Windows에서 Tern이 잡고 있는 폴더 때문에 업그레이드가 실패하지도 않습니다.

## 환경 변수

| 변수 | 뜻 |
|---|---|
| `OMP_KO_UPDATE=0` | 번역 자동 업데이트를 끕니다 |
| `OMP_KO_CATALOG_URL` | 번역표를 받을 주소를 바꿉니다 |
| `OMP_KO_TERN=0` | Tern 쪽 플러그인을 자동으로 연결하지 않습니다 |
| `OMP_KO_PROMPTS=0` | 세션 제목과 요약을 한국어로 요청하지 않습니다 |
| `OMP_KO_CAPTURE=<파일>` | 번역이 없는 화면 문구를 모아 JSON 배열로 씁니다(번역표를 만들 때) |
| `OMP_KO_DUMP=<파일>` | omp가 Tern에 보낸 원본 화면 프레임을 기록합니다(디버깅용) |

## 한계

- **텍스트 화면:** 일반 터미널뿐 아니라 Tern에서 `TERN_TSP=0`(omp 19.5.1 이상), `PI_TUI_NATIVE=0`으로 실행하거나 네이티브 연결에 실패한 경우에도 설정 항목과 내장 슬래시 명령 설명만 번역합니다. `/ko`에서 실제 렌더링 상태를 확인하십시오. 켜기·끄기는 새로 그리는 문구부터 반영됩니다.
- **`omp --help`와 하위 명령 출력:** 확장이 불러와지기 전에 출력되므로 영어로 나옵니다.
- **복사한 글자:** Tern 화면에서 번역된 문구를 복사하면 낱말 안의 단어 연결 문자(U+2060)도 함께 복사됩니다. 보이지 않고 대부분의 프로그램이 무시하지만, 글자 수를 세거나 그대로 검색하면 차이가 날 수 있습니다.
- **영어 낱말을 끼워 넣는 문장:** omp가 실행 중에 영어 낱말을 넣어 만드는 문장(예: `Failed to {0} server`의 `enable`)은 그 낱말이 번역표에 없으면 영어로 남습니다.
- **동작 방식:** omp에는 공식 번역 기능이 없어서, omp가 Tern에 보내는 화면 데이터(Tern Surface Protocol)를 omp 내부의 `TspConnection.prototype.send`에서 받아 바꿉니다. 이 지점이 없어도 확장이 로드되면 설정과 슬래시 명령 설명 번역을 시도합니다. omp 자체가 확장 로드를 거부할 때는 위 업그레이드 절차를 따르십시오.

**진단 정보 주의:** `OMP_KO_DUMP`와 `OMP_KO_CAPTURE` 파일, 화면 캡처에는 대화, 코드, 경로, 입력값, 인증 정보가 포함될 수 있습니다. 개인 계정으로 수집하지 말고 격리된 환경에서만 사용한 뒤 삭제하십시오. [문제 제보](https://github.com/jinhyeok694/omp-tern-korean/issues/new/choose)에는 민감한 내용을 가린 화면과 버전 정보만 올려 주십시오.

## 번역에 참여하기

번역 원칙은 [`catalog/STYLE.md`](catalog/STYLE.md), 용어는 [`catalog/glossary.json`](catalog/glossary.json)에 있습니다. [Bun](https://bun.sh)이 필요합니다. Bun이 없으면 `BUN_BE_BUN=1 omp`를 `bun` 대신 쓸 수 있습니다.

```sh
bun install
bun scripts/extract-omp.ts           # 최신 omp에서 화면 문구를 뽑아 catalog/source.json에 씁니다
bun scripts/catalog.ts coverage      # 번역이 없는 문구를 셉니다
bun scripts/catalog.ts slice --count 4 --out work   # 번역할 문구를 나눕니다
bun scripts/catalog.ts check work/slice-01.out.json # 번역을 검사합니다
bun scripts/catalog.ts merge work/*.out.json        # catalog/ko.json에 합치고 revision을 올립니다
bun scripts/residual.ts frames.log --out work/residual.json  # 기록한 화면에서 영어로 남은 줄을 찾습니다
bun test
```

- 번역 파일 형식은 `{ "translations": { "<영어>": "<한국어>" }, "keep": ["<원문 유지>"], "skip": ["<비 UI>"] }`입니다. 명령·제품명처럼 화면에 원문으로 남길 항목은 `keep`, 내부 식별자 등 화면에 나오지 않는 항목은 `skip`으로 구분합니다. `coverage`는 두 종류 모두 번역률 분모에서 뺍니다.
- `{0}`, `{1}`은 단축키, 아이콘, 숫자, 코드, 실행 중에 채워지는 값의 자리입니다. 한국어 어순에 맞게 옮겨도 되지만, `catalog/source.json`에서 `contexts`가 `row`인 문구는 단축키가 따로 그려지는 칸이라 원문 순서를 지켜야 합니다(`check`가 검사합니다).
- 화면을 직접 확인하려면 `OMP_KO_DUMP=frames.log`로 omp를 Tern에서 실행해 여러 화면을 연 뒤 `scripts/residual.ts`를 돌립니다(기록은 한 줄에 `동사<TAB>본문` 하나입니다). 영어로 남은 줄, 한국어와 영어 구절이 섞인 줄, 조각으로 번역된 줄을 세고, `--out`으로 숫자를 `{n}`으로 바꾼 번역 후보를 씁니다. 일부러 영어로 두는 줄은 `scripts/residual-allow.json`에 넣습니다.
- 줄바꿈과 튀어나감은 `scripts/layout-audit.ts`로 찾습니다. 헤드리스 Tern(`tern serve --control <소켓 경로> --out 폴더`, TCP 포트가 아닌 절대 경로의 소켓을 지정합니다)에서 omp를 이 플러그인과 함께, 또 플러그인 없이 실행하고 각각 `capture --control <소켓 경로> --out 폴더 --size 1280,800 --full`로 화면을 담은 뒤 `compare 한국어폴더 영어폴더`를 돌리면, 영어보다 줄이 늘어난 한국어(`wrap`)와 상자 밖으로 나간 한국어(`overflow`)를 요소 종류별로 묶어 보여 줍니다. 같은 크기끼리 비교하며 좁은 창(`520,760`)과 큰 창(`1920,1080`)에서도 확인합니다. 실행은 [감사 도구 상단의 명령](scripts/layout-audit.ts)을 그대로 따르십시오. 계정이 없는 임시 홈과 전용 `agent/models.yml`, `127.0.0.1:1`만 가리키는 모델, `--offline`이 필요합니다. 창 크기별로 새 출력 폴더를 쓰고, 세션이 끝나면 캡처와 원본 프레임을 삭제하십시오. 헤드리스 Tern은 영어로 시작하므로 `tern ctl --control <소켓 경로> locale ko`로 Tern 화면을 한국어로 바꿉니다.
- 번역표를 바꾸면 `revision`을 올려야 합니다(`merge`가 올려 주고, 직접 고쳤다면 `bun scripts/catalog.ts bump`). CI가 검사합니다.
- GitHub Actions가 새 omp 문구를 추출해 변경이 있을 때 자동 PR 한 건을 갱신합니다. 번역은 자동 생성 브랜치가 아닌 별도 브랜치에서 작업하십시오.

## 라이선스

[MIT](LICENSE). 번역의 원문인 omp의 화면 문구는 [oh-my-pi](https://github.com/can1357/oh-my-pi)(MIT)에서 가져왔습니다.
