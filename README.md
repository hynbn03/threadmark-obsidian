# Threadmark for Obsidian

**[설치 ZIP 다운로드 · Download Threadmark 1.8.2](https://github.com/hynbn03/threadmark-obsidian/releases/download/v1.8.2/Threadmark-1.8.2.zip)** · [All releases](https://github.com/hynbn03/threadmark-obsidian/releases)

노트에 적어 둔 할 일을 일간·주간 시간표로 옮기고, 같은 날의 기록을 함께 찾아보세요. 두 플러그인 중 필요한 것만 설치해도 됩니다.

Schedule tasks from your Markdown notes and find related records by date. Install either plugin on its own, or use both together.

| Plugin | 용도 · Use | 설치 폴더 · Folder |
| --- | --- | --- |
| **Threadmark Timeline** | 일간·주간 일정, 미배정 작업, 반복 일정 · Plan your day or week, schedule unassigned tasks and manage recurring events. | `daily-planner-custom` |
| **Record Studio** (기록실) | 메모, 양식, 장소, 여러 노트 비교 · Capture notes, save places and compare details across records. | `record-studio` |

[한국어 설치 안내](#한국어) · [한국어 설명서](suite/guide.ko.md) · [변경 내역](suite/release.ko.md)

[Install in English](#english) · [User guide](suite/guide.en.md) · [Changelog](suite/release.en.md)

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
- **기록실:** **빠른 메모**로 전시 이름을 저장한 뒤 **기록실 열기**에서 검색해 날짜와 장소를 추가하세요.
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
- **Record Studio:** Save the exhibition name as a quick note. Run **Open Record Studio**, search for the note and add a date and place.
- **Both:** Run **Timeline Events & Records** to see the day's schedule alongside your notes.

Both plugins follow Obsidian's language, with English as the fallback. Change **Language · 언어** in either plugin and restart to override it for this vault on this device. Korean natural-language entry and initial consonant shortcuts are available in Korean.

Rescheduling a note task edits the source Markdown. External calendars are read-only. Online maps, address searches, directions and remote calendar feeds contact their providers. Do not include private calendar URLs or coordinates in issue reports.

## 화면 예시 · Screenshots

| Record Studio | Threadmark Timeline |
| --- | --- |
| ![기록실 시작 가이드](docs/record-studio.png) | ![Timeline getting started](docs/timeline.png) |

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
