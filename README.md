# Threadmark for Obsidian

**[Download the bilingual ZIP](https://github.com/hynbn03/threadmark-obsidian/releases/latest/download/Threadmark-1.0.0.zip)** · [English walkthrough](suite/guide.en.md) · [한국어 시작 가이드](suite/guide.ko.md)

Save a thought today, find it when planning a trip, and give it a place in your week. Threadmark pairs two independent Obsidian plugins. Your notes and tasks live in Markdown.

| Plugin | Start with | Installation folder |
| --- | --- | --- |
| Record Studio · 기록실 | Quick notes, 41 forms, linked sources, calendar, places and routes | `record-studio` |
| Threadmark Timeline | Day and week views, unscheduled tasks, drag to reschedule and undo | `daily-planner-custom` |

**No Day Planner installation required.** Threadmark Timeline is a separate planner, not a release of the third-party Day Planner plugin. It keeps the ID of the previous Daily Planner Custom for compatibility. Its views do not modify Day Planner settings.

## Install

1. Download the **release ZIP**, not the GitHub source archive. Unzip outside your vault.
2. Put either or both plugin folders directly in `<vault>/.obsidian/plugins/`. For upgrades, back up first and replace only main.js, manifest.json and styles.css. Keep data.json.
3. Restart Obsidian and enable the plugins under **Settings → Community plugins**. Run **Getting started** in the command palette.

Both plugins default to the Obsidian interface language (Korean or English fallback). To override, open either settings tab, choose **Language · 언어** and restart Obsidian. Shared per vault on this device. Quick entry supports 24-hour times; natural-language dates are Korean. Records stay in the same `기록실/` folder in both languages.

## 한국어

릴리스 ZIP에서 필요한 폴더를 볼트의 `.obsidian/plugins/` 아래에 넣고 Obsidian을 다시 시작하세요. 커뮤니티 플러그인에서 켜고 명령 팔레트에서 **시작 가이드**를 실행하세요. **Language · 언어**에서 Obsidian 언어 따르기, 한국어, English를 선택할 수 있습니다. 기존 사용자라면 data.json과 원문을 보존하세요.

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

[English release notes](suite/release.en.md) · [변경 사항](suite/release.ko.md)
