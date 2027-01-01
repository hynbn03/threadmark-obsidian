import { areaStyleOptions, areaColorField, button as iconButton, dropdown } from "./controls.mjs";
import { Notice, PluginSettingTab, Setting } from "obsidian";
import { calendarSettings } from "./calendar-settings.mjs";
import { durationLabel } from "./time-field.mjs";
import { areaChoices, initialKey, matchingAreas } from "./shortcuts.mjs";
import { DEFAULT_SETTINGS, AREA_EMPHASIS_OPTIONS, UNCATEGORIZED_AREA, TIME_POSITION_OPTIONS, durationMinutes, standaloneOnly } from "./config.mjs";
import { updatePluginAreaOption, serializeAreaOptions, configuredAreas, normalizeAreaKey } from "./areas.mjs";

export class DailyPlannerCustomSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.pickers = [];
  }

  showWarning() {
    if (!this.warning) return;
    this.warning.hidden = !this.plugin.settingsWarning;
    this.warning.setText(this.plugin.settingsWarning || "");
  }

  display() {
    const { containerEl } = this;
    this.destroyPickers();
    containerEl.empty();
    containerEl.addClass("dpc-settings");

    const header = containerEl.createDiv({ cls: "dpc-settings-header" });
    header.createEl("h2", { text: "Daily Planner Custom" });
    for (const [icon, title, open] of [
      ["calendar-clock", "일간 타임라인 열기", () => this.plugin.openTimeline()],
      ["columns-3", "주간 타임라인 열기", () => this.plugin.openWeek()],
      ["history", "업데이트 로그", () => this.plugin.openUpdateLog()],
    ]) {
      iconButton(header, icon, title, () => {
        if (icon !== "history") this.app.setting?.close();
        open();
      });
    }
    this.warning = containerEl.createDiv({ cls: "dpc-settings-warning", attr: { role: "status" } });
    this.showWarning();
    const nav = containerEl.createDiv({ cls: "dpc-settings-nav", attr: { role: "group", "aria-label": "설정 분류" } });
    const sections = new Map();
    const select = name => {
      this.category = name;
      for (const [key, { button, panel }] of sections) {
        panel.hidden = key !== name;
        button.setAttribute("aria-pressed", String(!panel.hidden));
      }
    };
    for (const name of ["일반", "타임라인", "캘린더", "분류와 색상", "자동화", "고급"]) {
      const button = nav.createEl("button", { text: name });
      const panel = containerEl.createDiv({ cls: "dpc-settings-panel" });
      button.onclick = () => select(name);
      sections.set(name, { button, panel });
    }
    select(this.category || "일반");
    const calendars = sections.get("캘린더").panel;
    new Setting(calendars).setName("자체 반복 일정").setDesc("수업·근무 등 반복 일정과 날짜별 예외를 관리합니다.")
      .addButton(b => b.setButtonText("관리").onClick(() => { this.app.setting?.close(); this.plugin.manageRepeats(); }))
      .addButton(b => b.setButtonText("추가").setCta().onClick(() => { this.app.setting?.close(); this.plugin.openRepeat(); }));
    calendarSettings(this.plugin, createSettingsSection(calendars, "읽기 전용 캘린더",
      "일간·주간에 표시합니다. 원본에 쓰지 않으며 시작 시와 30분마다 새로고침합니다."));
    const { plugin } = this;
    const save = (key, after) => async value => {
      plugin.settings[key] = typeof DEFAULT_SETTINGS[key] === "number" ? Number(value) : value;
      if (key === "followDailyNote" && value) plugin.syncDailyNote();
      if (key === "rememberArea" && !value) plugin.settings.lastArea = "";
      if (key === "taskShortcuts") aliasRows.hidden = !value;
      await plugin.saveSettings();
      after?.(value);
    };
    const options = (key, choices) => control => control.addOptions(choices)
      .setValue(String(plugin.settings[key])).onChange(save(key));
    const fields = (panel, rows) => {
      let item;
      for (const [key, title, desc, choices, after] of rows) {
        item = new Setting(panel).setName(title);
        if (desc) item.setDesc(desc);
        if (choices && typeof choices === "object") item.addDropdown(options(key, choices));
        else if (typeof DEFAULT_SETTINGS[key] === "boolean") {
          item.addToggle(toggle => toggle.setValue(plugin.settings[key]).onChange(save(key, after)));
        } else {
          const change = save(key);
          item.addText(text => {
            if (choices) text.setPlaceholder(choices);
            text.setValue(plugin.settings[key]).onChange(value =>
              change(key === "todoHeading" ? value.trim() || DEFAULT_SETTINGS[key] : value));
          });
        }
      }
      return item;
    };
    const minutes = (...values) => Object.fromEntries(values.map(n => [n, n + "분"]));

    const general = sections.get("일반").panel;
    const local = createSettingsSection(general, "독립 타임라인");
    plugin.threadmarkLanguage?.(local);
    fields(local, [
      ["openTimelineOnStartup", "시작할 때 타임라인 열기", "볼트를 열 때 타임라인을 표시합니다. 꺼도 Obsidian의 기존 창 배치는 유지됩니다."],
      ["followDailyNote", "데일리 노트 날짜 연동", "YYYY-MM-DD 노트를 열면 타임라인도 같은 날짜로 이동합니다. 끄면 직접 선택한 날짜를 유지합니다."],
      ["showTimelineStatus", "상태 표시줄에 오늘 일정 표시", "지금 진행 중인 작업과 다음 일정을 표시합니다. 누르면 오늘의 타임라인이 열립니다."],
      ["dailyFolder", "데일리 노트 폴더", "새 작업을 저장할 기존 폴더입니다. 비워 두면 날짜가 일치하는 노트를 찾고, 없으면 볼트 최상단에 만듭니다.", "Notes/Daily"],
      ["timelineZoom", "시간 눈금 높이", "", { "1": "60 px", "1.6": "96 px", "2": "120 px", "3": "180 px" }],
    ]);
    const allDay = createSettingsSection(general, "종일 작업");
    fields(allDay, [
      ["hideAllDaySubtasks", "하위 작업 숨기기", "종일 카드의 하위 목록을 처음에는 접어 둡니다."],
      ["addAllDaySubtaskToggle", "펼치기 버튼 표시", "카드마다 하위 목록을 펼치거나 접을 수 있습니다."],
      ["hideDuplicateNestedAllDayTasks", "중복 카드 숨기기", "Day Planner에서 부모 카드에 포함된 작업을 별도 카드로 표시하지 않습니다."],
    ]);

    const timeline = sections.get("타임라인").panel;
    durationSettings(plugin, createSettingsSection(timeline, "작업 시간"));
    const cards = createSettingsSection(timeline, "카드와 시간 조절");
    fields(cards, [
      ["polishTimeline", "카드 내용 간소화", "작업 태그와 예정일을 숨기고 제목, 시간, 분류를 표시합니다."],
      ["timelineDoubleClickCreate", "더블클릭으로 작업 추가", "빈 시간대를 더블클릭한 뒤 아래로 끌어 길이를 정합니다."],
      ["timelineCreateSnapMinutes", "시작 시간 간격", "새 작업의 시작 시간을 이 간격에 맞춥니다.", minutes(5, 10, 15, 30)],
      ["timelineMinBlockMinutes", "드래그 최소 길이", "더블클릭한 채 아래로 끌어 길이를 정할 때만 적용합니다.", minutes(30, 45, 60, 90)],
      ["timelineResizeSnapMinutes", "이동·크기 조절 간격", "선택한 타임 블록의 시작/끝 선을 드래그할 때 맞춰지는 간격입니다.", minutes(5, 10, 15)],
    ]);

    const times = createSettingsSection(timeline, "시간 표시");
    fields(times, [
      ["timelineInteractionGuides", "시작·종료 시간 안내선", "좌클릭 선택, 생성/조절 중 시작과 끝 시간을 얇은 선과 라벨로 표시합니다."],
      ["timelineAxisMinorMinutes", "시간축 보조선", "1시간 선은 굵게, 30분/15분 선은 더 옅게 표시합니다.", { 0: "사용 안 함", 60: "1시간", ...minutes(30, 15) }],
      ["timelineShowTimeInBlock", "블록 시간 표시", "타임 블록 안에 시간 범위를 함께 보여줍니다.", null, () => this.display()],
    ])
      .addDropdown(options("timelineTimePosition", TIME_POSITION_OPTIONS));
    fields(times, [
      ["limitNowAutoScrollToActivation", "열 때 현재 시간으로 이동", "오늘 타임라인을 열거나 다시 활성화할 때 현재 시간으로 스크롤합니다.", null,
        enabled => { if (enabled) plugin.schedulePlannerNowAutoScroll("settings-enabled"); }],
    ]);

    const advanced = createSettingsSection(sections.get("고급").panel, standaloneOnly ? "원문 편집 방식" : "Day Planner 연동 및 원문 편집");
    if (!standaloneOnly) fields(advanced, [
      ["timelineRefreshMode", "새로 고침 방식", "화면을 먼저 갱신한 뒤 Day Planner에 동기화를 요청하는 속도입니다.", { fast: "빠르게", balanced: "균형", sync: "즉시 동기화" }],
      ["timelineHorizontalReorder", "가로 드래그로 순서 변경", "Day Planner에서 겹친 작업을 좌우로 끌면 같은 원본 파일의 같은 단계에 있는 작업 순서가 바뀝니다."],
    ]);
    fields(advanced, [
      ["plannerEditMode", "원문 편집 방식", "자동 모드는 현재 편집기의 실행 취소를 유지하고, 다른 노트는 열지 않고 수정합니다.", { auto: "자동", fast: "다른 노트 바로 수정", editor: "항상 편집기에서 열기" }],
      ["sourceSearchMode", "원문 검색 범위", "볼트 전체에서 검색할 때는 일치하는 작업이 하나인 경우에만 수정합니다.", { vault: "볼트 전체", candidates: "확인된 원본 파일만", none: "줄 정보만" }],
    ]);

    const categories = sections.get("분류와 색상").panel;
    const names = createSettingsSection(categories, "작업 분류");
    new Setting(names).setName("분류 목록").setDesc("쉼표로 구분합니다. 기존 노트의 태그는 바뀌지 않습니다.")
      .addText(text => text.setValue(this.plugin.settings.areas).onChange(async value => {
        this.plugin.settings.areas = value;
        this.destroyPickers();
        areaSection.querySelector(".dpc-area-palette")?.remove();
        this.renderAreaPalette(areaSection);
        this.renderShortcuts(aliasRows);
        await this.plugin.saveSettings();
      }));
    fields(names, [
      ["useFirstArea", "첫 분류를 추가창 기본값으로 사용", "헤딩 자동 분류와 최근 분류 기억이 모두 꺼져 있을 때 적용합니다. 끄면 미분류로 시작합니다."],
    ]);
    const areaSection = createSettingsSection(categories, "분류별 카드 스타일");
    fields(areaSection, [
      ["highlightAreaTags", "분류 태그 강조", "Day Planner 카드 안의 #area/... 태그를 작은 배지처럼 보이게 합니다."],
      ["bulkAreaEmphasis", "강조 일괄 적용", "선택한 강조 방식을 모든 카테고리와 미분류에 한 번에 적용합니다.", AREA_EMPHASIS_OPTIONS],
    ])
      .addButton(button => button.setButtonText("모두 적용").onClick(async () => {
        const areas = configuredAreas(plugin);
        const values = areas.map(area => [normalizeAreaKey(area), plugin.settings.bulkAreaEmphasis]);
        plugin.settings.areaEmphases = serializeAreaOptions(new Map(values), areas);
        await plugin.saveSettings();
        this.display();
      }));

    new Setting(areaSection).setName("색상과 배지").setDesc("색상 견본, 색상 코드, 배지 모양, 강조 방식 순입니다.")
      .addButton(button => button.setButtonText("기본값").onClick(async () => {
        for (const key of ["areaStyles", "areaAppearances", "areaEmphases", "bulkAreaEmphasis"]) {
          plugin.settings[key] = DEFAULT_SETTINGS[key];
        }
        await plugin.saveSettings();
        this.display();
      }));
    this.renderAreaPalette(areaSection);

    const shortcuts = createSettingsSection(sections.get("자동화").panel, "간편 입력");
    fields(shortcuts, [
      ["naturalQuickInput", "한국어 자연어 입력", "빠른 추가에서 날짜와 시간을 읽습니다. 예: 내일 오후 세 시 반에 초안 작성"],
      ["areaFromHeading", "헤딩 기반 자동 분류", "커서 위의 상위 제목이 카테고리와 일치하면 사용합니다. 직접 선택한 분류가 우선합니다."],
      ["rememberArea", "최근 분류 기억", "직접 지정한 분류와 일치하는 헤딩이 없으면 마지막으로 사용한 분류를 적용합니다. 끄면 기억한 분류를 지웁니다."],
    ]);
    new Setting(shortcuts).setName("분류별 단축키")
      .setDesc("Obsidian 설정 → 단축키에서 ‘Daily Planner Custom: 빠른 추가:’를 검색해 분류마다 키를 지정하세요.");
    fields(shortcuts, [
      ["taskShortcuts", "작업·분류 약어", "노트 줄 앞에 ;를 입력하면 작업과 분류를 제안합니다. 빠른 추가에서도 ; 다음에 분류 초성이나 약어를 입력할 수 있습니다."],
    ]);
    const aliasRows = shortcuts.createDiv();
    aliasRows.hidden = !this.plugin.settings.taskShortcuts;
    this.renderShortcuts(aliasRows);

    const automationSection = createSettingsSection(
      sections.get("자동화").panel,
      "입력 자동화",
      "데일리 노트에서 예정일을 붙이고 작업을 삽입하는 방식을 정합니다.",
    );

    fields(automationSection, [
      ["autoConvertMarkerTags", "자동 변환", "표시 태그가 있는 작업에 노트 날짜를 예정일로 추가합니다. 원문을 자동으로 수정합니다."],
      ["removeMarkerTags", "변환 후 표시 태그 제거", "예정일을 추가한 뒤 변환에 사용한 태그를 지웁니다."],
      ["markerTags", "표시 태그", "쉼표로 구분합니다."],
      ["insertMode", "작업 삽입 위치", "", { "auto-time": "할 일 섹션에 시간순 삽입", cursor: "현재 커서", "area-heading": "할 일 아래 카테고리별" }],
      ["todoHeading", "할 일 섹션 제목"],
    ]);
  }

  renderShortcuts(containerEl) {
    containerEl.empty();
    const settings = this.plugin.settings;
    const fields = new Map();
    const refresh = () => {
      for (const { area, shortcut } of areaChoices(settings)) {
        const row = fields.get(area);
        const matches = matchingAreas(settings, shortcut);
        const conflict = matches.length !== 1 || matches[0].area !== area;
        row.setDesc(";" + shortcut + (conflict ? " · 다른 분류와 중복" : ""));
        row.descEl.classList.toggle("dpc-duplicate-key", conflict);
      }
    };
    containerEl.createEl("p", { cls: "dpc-settings-section-description",
      text: "세미콜론을 빼고 초성이나 별칭을 입력하세요. 비우면 이름의 초성을 사용합니다." });
    for (const { area, custom } of areaChoices(settings)) {
      const row = new Setting(containerEl).setName(area);
      fields.set(area, row);
      row.addText(text => {
        text.inputEl.setAttribute("aria-label", area + " 약어");
        text.setPlaceholder(initialKey(area)).setValue(custom).onChange(value => {
          const key = value.replace(/[;\s]/g, "");
          if (key !== value) text.setValue(key);
          const next = { ...settings.areaShortcuts, [area]: key };
          if (!key) delete next[area];
          settings.areaShortcuts = next;
          refresh();
          return this.plugin.saveSettings();
        });
      });
    }
    refresh();
  }

  renderAreaPalette(containerEl) {
    const palette = containerEl.createDiv({ cls: "dpc-area-palette" });
    for (const area of configuredAreas(this.plugin)) {
      this.renderAreaColorRow(palette, area, this.plugin.getAreaColor(area));
    }
  }

  renderAreaColorRow(containerEl, area, color) {
    const isUncategorized = normalizeAreaKey(area) === UNCATEGORIZED_AREA;
    const row = containerEl.createDiv({ cls: "dpc-area-color-row" });
    this.pickers.push(areaColorField(row, this.plugin, area, color, () => this.display()));

    if (isUncategorized) row.createDiv({ cls: "dpc-area-row-static", text: "미분류 전용" });
    for (const { name, key, choices, value } of areaStyleOptions(this.plugin, area)) {
      const el = dropdown(row, area + " " + name, Object.entries(choices), "dpc-area-select");
      el.value = value;
      el.onchange = async () => {
        await updatePluginAreaOption(this.plugin, key, area, el.value);
        this.display();
      };
    }
  }

  hide() {
    this.plugin.calendars.onStatus = null;
    this.destroyPickers();
  }

  destroyPickers() {
    for (const close of this.pickers.splice(0)) close();
  }
}

function durationSettings(plugin, section) {
  const settings = plugin.settings;
  const presets = settings.durationPresets;
  const field = (name, desc) => {
    const row = new Setting(section).setName(name);
    if (desc) row.setDesc(desc);
    const box = row.controlEl.createEl("label", { cls: "dpc-minutes-box" });
    const input = box.createEl("input", { attr: {
      type: "text", inputmode: "numeric", autocomplete: "off", "aria-label": name + " (분)",
    } });
    box.createSpan({ text: "분" });
    input.onfocus = () => input.select();
    return { input, controls: row.controlEl };
  };
  const { input: base } = field("새 작업 기본 소요 시간", "종료 시간을 생략하거나 시간 없는 작업을 배정할 때 사용합니다.");
  base.value = settings.defaultTaskMinutes;
  const { input: extra, controls } = field("소요 시간 프리셋");
  extra.placeholder = "추가";
  const list = section.createDiv({ cls: "dpc-presets", attr: { role: "list", "aria-label": "프리셋 순서" } });
  const validate = input => {
    const minutes = durationMinutes(input.value);
    if (minutes === null) new Notice("1~1440 사이의 분을 정수로 입력하세요.");
    return minutes;
  };
  base.onchange = () => {
    const minutes = validate(base);
    base.value = minutes ?? settings.defaultTaskMinutes;
    if (minutes === null || minutes === settings.defaultTaskMinutes) return;
    settings.defaultTaskMinutes = minutes;
    for (const row of list.children) row.classList.toggle("is-default", Number(row.dataset.minutes) === minutes);
    return plugin.saveSettings();
  };
  const add = () => {
    const minutes = validate(extra);
    if (minutes !== null && !presets.includes(minutes)) {
      presets.push(minutes);
      extra.value = "";
      draw();
      plugin.saveSettings();
    } else if (minutes !== null) {
      new Notice(durationLabel(minutes) + " 프리셋이 이미 있습니다.");
    }
    extra.focus();
    extra.select();
  };
  iconButton(controls, "plus", "프리셋 추가", add);
  for (const input of [base, extra]) {
    input.onkeydown = e => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      if (input === base) input.blur();
      else if (!e.repeat) add();
    };
  }
  function draw() {
    list.empty();
    presets.forEach((minutes, i) => {
      const name = durationLabel(minutes);
      const row = list.createDiv({ cls: "dpc-preset", attr: { role: "listitem", "data-minutes": String(minutes) } });
      row.classList.toggle("is-default", minutes === settings.defaultTaskMinutes);
      row.createSpan({ text: String(i + 1), cls: "dpc-preset-index" });
      row.createSpan({ text: name });
      row.createSpan({ text: "기본", cls: "dpc-preset-default" });
      const actions = row.createDiv();
      const change = offset => {
        presets.splice(i, 1);
        if (offset) presets.splice(i + offset, 0, minutes);
        draw();
        const target = list.children[Math.min(i + offset, presets.length - 1)];
        const buttons = target?.querySelectorAll("button");
        const next = buttons?.[offset < 0 ? 0 : offset > 0 ? 1 : 2];
        (next?.disabled ? target.querySelector("button:enabled") : next || extra).focus();
        return plugin.saveSettings();
      };
      iconButton(actions, "chevron-up", name + " 위로 이동", () => change(-1)).disabled = i === 0;
      iconButton(actions, "chevron-down", name + " 아래로 이동", () => change(1)).disabled = i === presets.length - 1;
      iconButton(actions, "x", name + " 삭제", () => change(0));
    });
  }
  draw();
}

export function createSettingsSection(containerEl, title, description) {
  const section = containerEl.createDiv({ cls: "dpc-settings-section" });
  section.createDiv({
    cls: "dpc-settings-section-summary",
    text: title,
  });
  if (description) {
    section.createEl("p", {
      cls: "dpc-settings-section-description",
      text: description,
    });
  }
  return section;
}
