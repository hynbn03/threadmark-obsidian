# Threadmark for Obsidian

**[Download Threadmark 1.8.2 ZIP](https://github.com/hynbn03/threadmark-obsidian/releases/download/v1.8.2/Threadmark-1.8.2.zip)** · [All releases](https://github.com/hynbn03/threadmark-obsidian/releases)

| Language | Install and use | Version history |
| --- | --- | --- |
| English | [Getting started](suite/guide.en.md) | [What's changed](suite/release.en.md) |
| 한국어 | [설치 및 사용 설명서](suite/guide.ko.md) | [버전별 변경 사항](suite/release.ko.md) |

Save a thought today, find it when planning a trip, and give it a place in your week. Threadmark pairs two independent Obsidian plugins. Your notes and tasks live in Markdown.

| Plugin | Start with | Installation folder |
| --- | --- | --- |
| Record Studio · 기록실 | Quick notes, 51 forms, 71 tools, cross-note insights, fitness and health logs, goals, local reminders, reports, calendar, places and routes | `record-studio` |
| Threadmark Timeline | Day and week views, unscheduled tasks, drag to reschedule and undo | `daily-planner-custom` |

**No Day Planner installation required.** Threadmark Timeline is a separate planner, not a release of the third-party Day Planner plugin. It keeps the ID of the previous Daily Planner Custom for compatibility. Its views do not modify Day Planner settings.

## Install

1. Download the **release ZIP**, not the GitHub source archive. Unzip outside your vault.
2. Put either or both plugin folders directly in `<vault>/.obsidian/plugins/`. For upgrades, back up first and replace only main.js, manifest.json and styles.css. Keep data.json.
3. Restart Obsidian and enable the plugins under **Settings → Community plugins**. Run **Getting started** in the command palette.

Both plugins default to the Obsidian interface language (Korean or English fallback). To override, open either settings tab, choose **Language · 언어** and restart Obsidian. Shared per vault on this device. Quick entry supports 24-hour times; natural-language dates are Korean. Records stay in the same `기록실/` folder in both languages.

**Upgrading from 1.0.0?** The plugin version numbers have not changed. Look for **Threadmark 1.8.2** at the start of each plugin description after restarting. This release adds cross-note reports, custom tools, itinerary planning, activity logs and editable charts. It also protects drafts and stops pending edits when the source note has been replaced.

## 한국어

**처음 설치할 때**는 위 설치 ZIP을 볼트 밖에서 풀고 필요한 플러그인 폴더를 볼트의 `.obsidian/plugins/` 아래에 넣으세요. Obsidian을 다시 시작하고 커뮤니티 플러그인에서 켠 뒤 명령 팔레트에서 **시작 가이드**를 실행하세요. **Language · 언어**에서 Obsidian 언어 따르기, 한국어, English를 선택할 수 있습니다.

**기존 사용자**는 초안을 저장하고 볼트를 백업한 뒤 플러그인을 끄세요. 각 폴더의 `main.js`, `manifest.json`, `styles.css`만 교체하고 `data.json`과 노트는 그대로 두세요. 개별 플러그인 버전은 1.0.0 배포 당시와 같으므로 재시작 후 두 설명의 첫머리에서 **Threadmark 1.8.2**를 확인하세요.

이번 버전에는 여러 노트를 비교하는 리포트, 사용자 도구, 여행 동선, 활동 기록과 그래프 편집기가 추가됐습니다. 초안 복구를 보강하고, 편집 중 원문이 다른 파일로 교체되면 이전 작업이 새 파일에 적용되지 않도록 했습니다.

| Record Studio | Threadmark Timeline |
| --- | --- |
| ![기록실 시작 가이드](docs/record-studio.png) | ![Timeline getting started](docs/timeline.png) |

## Data and network

Scheduling edits local Markdown. Calendar feeds are read-only. Online map layers, address lookups, directions and remote calendar feeds contact their providers when used. Keep calendar URLs, note contents and personal coordinates out of issue reports. See [third-party notices](THIRD-PARTY.md).

## Build from source

Use Node.js 24 and npm. Run from the repository root:

```sh
npm ci
npm ci --prefix record-studio
npm test
npm run build
```

The release ZIP is created in `dist/`. The manifest versions identify the individual plugin engines. The tag identifies the suite. The build compiles the English catalogues alongside the Korean source strings. Runtime input, storage tokens and Markdown are not passed through a translation service. Verify a new string in `suite/strings` before building. The offline checks cover form structure, saved notes, travel schedules and language selection.

**Verification / 검증 범위:** Windows Obsidian Desktop 1.16.2, 81 scenarios in a synthetic vault. Physical mobile devices, cross-device sync and live online services were not verified. 합성 볼트에서 실앱 시나리오 81개를 검증했습니다. 모바일 실기기, 기기 간 동기화, 실제 외부 서비스는 검증하지 않았습니다.
