# Threadmark for Obsidian

**기록실**에 자료를 모으고 **타임라인**에서 노트 속 할 일을 일정으로 옮기세요. 둘 중 하나만 설치해도 됩니다.

Collect notes in **Record Studio** and schedule Markdown tasks in **Threadmark Timeline**. Use either plugin on its own or both side by side.

**[설치 ZIP · Download 1.8.2](https://github.com/hynbn03/threadmark-obsidian/releases/download/v1.8.2/Threadmark-1.8.2.zip)** · [설치 방법](#한국어) · [Install](#english) · [한국어 설명서](suite/guide.ko.md) · [English guide](suite/guide.en.md)

![Obsidian 왼쪽에 메모·논문·여행지 등 다섯 가지 기록, 오른쪽에 일간 일정이 열린 모습 · Record Studio beside the daily timeline](docs/overview.png)

*Obsidian 1.16.2에서 예시 노트로 촬영했습니다. · Captured in Obsidian 1.16.2 using sample notes.*

[주간 일정과 자동 배정](#threadmark-timeline) · [기록과 여행 동선](#record-studio) · [그래프와 통계](#charts-and-reports)

## Threadmark Timeline

**한 주를 한눈에.** 맨 위에는 종일 작업이, 아래에는 시간대별 일정이 보입니다. 카드를 다른 날로 끌면 예정일만 바꾸거나 하위 목록까지 다른 데일리 노트로 옮길 수 있습니다.

**Plan the week.** All-day tasks sit above timed blocks. Drag a card to another day and choose whether to update just the date or move the task and its subtasks to that day's note.

![월요일부터 일요일까지 업무·연구·운동·개인 일정이 색으로 구분된 주간 타임라인 · Weekly schedule with color-coded categories](docs/week.png)

**전시 준비에 쓸 90분을 찾는다면?** 여러 노트에서 할 일을 모아 선택하세요. 아래 예시에서는 우선순위가 높은 인터뷰 읽기를 오전 회의 직후에 배정하고, 나머지 두 건은 점심 뒤에 제안합니다. 확정 전에 시각과 소요 시간을 확인할 수 있습니다.

**Find 90 minutes for a gallery visit.** Select three tasks in the inbox. The preview puts the high-priority interview reading after the morning meeting and the other two tasks after lunch. Review the proposed times before applying them.

| 미배정 작업함 · Inbox | 자동 배정 미리보기 · Scheduling preview |
| --- | --- |
| ![전시 준비로 검색해 인터뷰 읽기, 관람권 예매, 길 찾기를 선택한 화면 · Three selected tasks](docs/inbox.png) | ![선택한 작업을 오전 10시, 오후 1시, 1시 30분에 각각 30분씩 배정하는 제안 · Three proposed 30-minute slots](docs/auto-schedule.png) |

## Record Studio

**기록한 장소를 일정으로.** ‘해변의 작은 책방’에 방문 날짜와 시각, 이동 방법을 적습니다. 타임라인을 함께 켜면 **플래너 일정과 기록**에서 그날의 다른 일정과 연결된 기록을 함께 확인할 수 있습니다.

**From a saved place to a plan.** Add a visit date, time and directions to a bookstore note. With both plugins enabled, open **Timeline Events & Records** to see the linked visit alongside that day's tasks.

| 여행지 기록 · Place record | 일정과 기록 · Linked tasks |
| --- | --- |
| ![강릉 책방의 방문 시각, 기억할 점, 도보 이동 방법을 입력한 기록 편집창 · Editing a bookstore visit](docs/record-editor.png) | ![같은 책방 기록과 오전 10시 30분 방문 일정 · The linked bookstore visit at 10:30](docs/linked-day.png) |

**날짜로 보고, 장소로 보기.** 달력에서 날짜를 눌러 기록과 읽기 전용 외부 일정을 확인하세요. 지도에서는 방문 순서를 바꿔 지점 사이의 직선거리를 비교할 수 있습니다.

**Browse by date or place.** Pick a day to see records and read-only calendar events. Reorder map stops to compare straight-line distances, not driving distances.

| 월간 달력 · Monthly calendar | 여행 동선 · Itinerary |
| --- | --- |
| ![선택한 날짜에 강릉 사진전과 독립서점 탐방이 표시된 달력 · Events and records on May 15](docs/calendar.png) | ![서울시청, 서울광장, 덕수궁을 잇는 지도와 방문 순서 · Three stops in Seoul](docs/route.png) |

Map: [OpenFreeMap](https://openfreemap.org/) · [OpenMapTiles](https://openmaptiles.org/) · © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)

## Charts and reports

**표에서 그래프로.** 훈련과 회복에 쓴 시간을 요일별로 입력하면 두 선을 미리 볼 수 있습니다. 그래프의 점을 누르면 해당 값을 입력한 셀로 돌아갑니다.

**Edit the data behind a chart.** Compare training and recovery time by weekday. Select a point in the preview to jump back to its source cell.

![주간 운동 시간 표와 훈련·회복 두 계열의 꺾은선 그래프 · Weekly training and recovery chart with editable data](docs/chart-editor.png)

<details>
<summary><strong>시간 계획과 분석 더 보기 · Find free time and review time by category</strong></summary>

45분짜리 빈 시간을 찾거나, 날짜와 분류별로 계획한 시간을 비교하세요. 시간 통계에서는 일정이 겹치는 구간을 한 번만 센 합계도 확인할 수 있습니다.

Find an open 45-minute slot or compare planned time by day and category. The report also shows the total with overlapping time counted only once.

| 빈 시간 찾기 · Free slots | 분류별 시간 · Time by category |
| --- | --- |
| ![45분을 선택한 뒤 날짜별로 가능한 시각을 보여주는 목록 · Available 45-minute slots](docs/free-time.png) | ![학습, 음악, 운동의 계획 시간과 중복을 제외한 시간 합계 · Planned time by area and without overlap](docs/time-report.png) |

</details>

## 설치 폴더 · Plugin folders

| 설치 이름 · Plugin | ZIP 안의 폴더 · Folder in the ZIP |
| --- | --- |
| Threadmark Timeline | `daily-planner-custom` |
| Record Studio (기록실) | `record-studio` |

[버전별 변경 내역](suite/release.ko.md) · [Changelog](suite/release.en.md) · [All releases](https://github.com/hynbn03/threadmark-obsidian/releases)

## 한국어

**Day Planner와 Tasks는 필요 없습니다.** Threadmark Timeline은 기존 Daily Planner Custom의 설정과 단축키를 유지하기 위해 예전 폴더 이름을 사용합니다. 별개의 플러그인인 Day Planner 폴더에 설치하지 마세요.

### 설치와 업데이트

1. 위 **Threadmark-1.8.2.zip**을 볼트 밖에서 풉니다. GitHub의 `Source code` 압축 파일은 설치용이 아닙니다.
2. **새로 설치할 때**는 필요한 플러그인 폴더를 볼트의 `.obsidian/plugins/` 바로 아래에 넣으세요. 예: `.obsidian/plugins/daily-planner-custom/manifest.json`.
3. **업데이트할 때**는 초안을 저장하고 `.obsidian`을 포함해 볼트를 백업한 뒤 해당 플러그인을 끄세요. 각 폴더의 `main.js`, `manifest.json`, `styles.css`만 교체합니다. **`data.json`은 보존하세요.**
4. Obsidian을 다시 시작하고 **설정 → 커뮤니티 플러그인**에서 **Threadmark Timeline** 또는 **Record Studio**를 켜세요. 명령 팔레트에서 **시작 가이드**를 실행합니다.

설치 목록의 개별 버전은 Timeline **0.34.1**, Record Studio **0.19.0**입니다. 묶음 버전은 플러그인 설명 첫머리의 **Threadmark 1.8.2**로 확인하세요.

### 처음 써 보기

- **타임라인:** 설정의 **일반**에서 데일리 노트 폴더를 먼저 확인하세요. 노트에 `- [ ] 전시 예매`를 적고 **타임라인 열기 → 미배정 작업함**에서 원하는 시간대로 끌어 놓으세요.
- **기록실:** **빠른 메모**로 전시 이름을 저장한 뒤 **기록실 열기**에서 검색해 날짜와 장소를 추가하세요. 상단 책 아이콘이나 명령 팔레트의 **사용법과 양식 문법 가이드**에서 항목 유형, JSON 양식 문법, 검색·연결 규칙을 바로 확인할 수 있습니다.
- **함께 사용:** 두 플러그인을 켜면 **플래너 일정과 기록**에서 같은 날의 일정과 기록을 함께 볼 수 있습니다.

기본 언어는 Obsidian 설정을 따릅니다. 한쪽의 **Language · 언어**를 바꾸고 재시작하면 이 기기의 같은 볼트에서 두 플러그인에 적용됩니다.

작업을 옮기면 원본 Markdown이 바뀝니다. 외부 캘린더는 읽기 전용입니다. 온라인 지도, 주소 검색, 길찾기 및 원격 캘린더 구독은 해당 제공자에 요청을 보냅니다.

## English

**Neither Day Planner nor Tasks is required.** Threadmark Timeline keeps the former Daily Planner Custom folder ID to preserve settings and hotkeys. Day Planner is a separate plugin. Do not install Threadmark in its folder.

### Install or update

1. Extract **Threadmark-1.8.2.zip** outside your vault. GitHub's **Source code** archives are not installers.
2. **New installation:** Put one or both folders directly inside `.obsidian/plugins/` in your vault. For example, Record Studio's manifest belongs at `.obsidian/plugins/record-studio/manifest.json`.
3. **Updating:** Save drafts, back up your vault including `.obsidian`, then disable the plugins you are updating. Replace only `main.js`, `manifest.json` and `styles.css` in each folder. **Keep your existing `data.json`.**
4. Restart Obsidian. Enable **Threadmark Timeline** or **Record Studio** under **Settings → Community plugins**. Open the command palette and run **Getting started**.

The individual versions are Timeline **0.34.1** and Record Studio **0.19.0**. Check the start of each plugin description for the bundle version, **Threadmark 1.8.2**.

### Try it

- **Timeline:** Check your daily notes folder under **General**. Write `- [ ] Book tickets` in a note. Run **Open timeline**, then drag the task from the **Unscheduled Task Inbox** into a time slot.
- **Record Studio:** Save the exhibition name as a quick note. Run **Open Record Studio**, search for the note and add a date and place. Click the book icon in the header or run **Forms & syntax guide** anytime for field types, JSON pack syntax, and search rules.
- **Both:** Run **Timeline Events & Records** to see the day's schedule alongside your notes.

Both plugins follow Obsidian's language, with English as the fallback. Change **Language · 언어** in either plugin and restart to override it for this vault on this device. Korean natural-language entry and initial consonant shortcuts are available in Korean.

Rescheduling a note task edits the source Markdown. External calendars are read-only. Online maps, address searches, directions and remote calendar feeds contact their providers. Do not include private calendar URLs or coordinates in issue reports.

<details>
<summary>두 플러그인의 시작 가이드 · In-app guides</summary>

| Record Studio | Threadmark Timeline |
| --- | --- |
| ![기록실 시작 가이드](docs/record-studio.png) | ![Timeline getting started](docs/timeline.png) |

</details>

## 공개 소스 빌드 · Build the public release

GitHub 저장소 루트에서 실행하세요. 아래 명령은 설치 ZIP을 직접 만들 때만 필요합니다.

Run these commands from the GitHub checkout with Node.js 24 and npm. Skip this step if you downloaded the installer.

```sh
npm ci
npm ci --prefix record-studio
npm test
npm run build
```

Output: `dist/Threadmark-1.8.2.zip` · [제3자 라이선스 · Third-party notices](THIRD-PARTY.md)

**검증 범위:** Windows용 Obsidian 1.16.2의 테스트 볼트에서 81개 시나리오를 확인했습니다. 모바일 실기기, 기기 간 동기화 및 실제 외부 서비스는 검증하지 않았습니다.

**Verification:** 81 scenarios in a test vault on Obsidian 1.16.2 for Windows. Physical mobile devices, cross-device sync and live external services were not tested.
