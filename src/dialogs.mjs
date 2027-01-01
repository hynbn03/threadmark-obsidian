import { areaStyleOptions, areaColorField, dropdown, formActions } from "./controls.mjs";
import { Modal, MarkdownRenderer, Notice, Setting, setIcon } from "obsidian";
import { UNCATEGORIZED_AREA, TIME_RANGE_CAPTURE_PATTERN } from "./config.mjs";
import { clockEnd, formatMinutes, formatTimeRange } from "./time.mjs";
import { clockMinutes, durationField, timeField } from "./time-field.mjs";
import { face } from "./clock-field.mjs";
import { pastedRange } from "./clock.mjs";
import { blockedInsertion } from "./source.mjs";
import { openComment } from "./task-text.mjs";
import { defaultArea, explicitArea, initialArea, rememberArea, withoutArea } from "./area-defaults.mjs";
import { updatePluginAreaOption, normalizeAreaKey, applyAreaStyle } from "./areas.mjs";
import { buildTaskLine, shiftDate, isValidTimeRange, isValidPlannerDate } from "./tasks.mjs";

export class MoveDateModal extends Modal {
  constructor(entries, targetDate) {
    const view = entries[0].view;
    super(view.plugin.app);
    this.view = view;
    this.entries = entries.filter(({item}) => !item.sourceDate ||
      !entries.some(e => !e.item.sourceDate && e.item.path === item.path && e.item.line === item.line));
    this.from = this.entries[0].item.sourceDate || this.entries[0].item.date;
    this.targetDate = targetDate;
  }

  onOpen() {
    const { contentEl, from, entries } = this;
    this.modalEl.addClass("dpc-move-date");
    this.setTitle(entries.length + "개 작업 날짜 이동");
    const timed = entries.filter(row => row.item.start !== null);
    const counts = [timed.length && "시간 지정 " + timed.length, entries.length > timed.length &&
      "종일 " + (entries.length - timed.length)].filter(Boolean);
    const dates = new Set(entries.map(({item}) => item.sourceDate || item.date));
    contentEl.createDiv({ cls: "dpc-move-summary", text: [dates.size > 1 ? dates.size + "일 선택" : from, ...counts].join(" · ") });
    const form = contentEl.createEl("form");
    const label = form.createEl("label", { text: "이동할 날짜" });
    const input = label.createEl("input", { attr: { type: "date", required: "", min: "0001-01-01", max: "9999-12-31" } });
    const presets = form.createDiv({ cls: "dpc-move-presets" });
    const modes = form.createDiv({ cls: "dpc-move-modes", attr: { role: "group", "aria-label": "이동 방식" } });
    const schedule = modes.createEl("button", { text: "예정일만 변경", attr: { type: "button" } });
    const transfer = modes.createEl("button", { text: "원문도 이동", attr: { type: "button" } });
    const detail = form.createDiv({ cls: "dpc-move-detail", attr: { role: "status" } });
    let relocate = false;
    let path;
    const actions = form.createDiv({ cls: "modal-button-container" });
    const submit = formActions(actions, this, "이동");
    const setSaving = busy => {
      this.saving = busy;
      for (const el of form.elements) el.disabled = busy;
      update();
    };
    const update = () => {
      const valid = isValidPlannerDate(input.value) && (dates.size > 1 || input.value !== from);
      path = valid && relocate ? this.view.dailyPath(input.value, true) : null;
      submit.disabled = this.saving || !valid || (relocate && !path);
      schedule.setAttribute("aria-pressed", String(!relocate));
      transfer.setAttribute("aria-pressed", String(relocate));
      detail.textContent = !valid ? "다른 날짜를 선택하세요." :
        !relocate ? "원문은 기존 노트에 남습니다." :
        !path ? "설정에서 데일리 노트 폴더를 확인하세요." :
        (this.view.plugin.app.vault.getAbstractFileByPath(path) ? "대상: " : "새 노트: ") +
        path + " · 하위 목록 포함";
      submit.textContent = relocate ? "원문 이동" : "이동";
      for (const button of presets.children) button.setAttribute("aria-pressed", String(button.value === input.value));
    };
    schedule.onclick = () => { relocate = false; update(); };
    transfer.onclick = () => { relocate = true; update(); };
    for (const [days, text] of [[-1, "전날"], [1, "다음 날"], [7, "일주일 뒤"]]) {
      const value = shiftDate(from, days);
      const button = presets.createEl("button", { text, attr: { type: "button", value, title: value } });
      button.onclick = () => { input.value = value; update(); };
      if (days === 1) input.value = value;
    }
    if (this.targetDate) input.value = this.targetDate;
    input.oninput = input.onchange = update;
    update();
    form.onsubmit = async event => {
      event.preventDefault();
      const previewPath = path;
      update();
      if (submit.disabled || path !== previewPath) return;
      setSaving(true);
      try {
        const moving = entries.filter(({item}) => (item.sourceDate || item.date) !== input.value);
        const move = await this.view.plugin.movePlannerDate(moving, input.value, relocate);
        if (!move) return;
        this.close();
        this.view.showDateMove(move);
        new Notice(moving.length + "개 작업을 " + move.to + "로 옮겼습니다.");
      } finally {
        setSaving(false);
      }
    };
  }
}

export class UpdateLogModal extends Modal {
  constructor(app, plugin, markdown) {
    super(app);
    this.plugin = plugin;
    this.markdown = markdown;
  }

  async onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("dpc-log-modal");
    contentEl.createEl("h2", { text: "Daily Planner Custom 업데이트 로그" });

    const body = contentEl.createDiv({ cls: "dpc-log-body" });
    if (MarkdownRenderer?.render) {
      await MarkdownRenderer.render(this.app, this.markdown, body, "", this.plugin);
    } else {
      body.createEl("pre", { text: this.markdown });
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}

export class DayPlannerDebugModal extends Modal {
  constructor(app, plugin, report, info) {
    super(app);
    this.plugin = plugin;
    this.report = report;
    this.info = info;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("dpc-debug-modal");
    contentEl.createEl("h2", { text: "Day Planner refresh debug" });
    contentEl.createEl("p", {
      text: "Use this report to find command IDs, settings keys, and internal refresh-like methods exposed by Day Planner.",
    });

    const body = contentEl.createEl("pre", { cls: "dpc-debug-body" });
    body.createEl("code", { text: this.report });

    new Setting(contentEl)
      .addButton((button) =>
        button.setButtonText("Copy report").onClick(async () => {
          await navigator.clipboard?.writeText(this.report);
          new Notice("Debug report copied.");
        }),
      )
      .addButton((button) =>
        button.setButtonText("Run refresh burst").onClick(() => {
          this.plugin.requestPlannerTimelineRefreshBurst();
          new Notice("Refresh burst sent.");
        }),
      )
      .addButton((button) =>
        button.setButtonText("Log to console").onClick(() => {
          console.log("[Daily Planner Custom] Day Planner refresh debug", this.info);
          new Notice("Debug info logged to console.");
        }),
      );
  }

  onClose() {
    this.contentEl.empty();
  }
}

export class AreaStyleModal extends Modal {
  constructor(app, plugin, area) {
    super(app);
    this.plugin = plugin;
    this.area = area;
    this.color = plugin.getAreaColor(area);
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("dpc-area-style-modal");
    contentEl.createEl("h2", { text: `${this.area} 속성` });

    const preview = contentEl.createDiv({ cls: "dpc-area-style-preview" });
    applyAreaStyle(this.plugin, this.area, [preview], this.color);
    if (normalizeAreaKey(this.area) !== UNCATEGORIZED_AREA) {
      preview.createDiv({ cls: "dpc-area-badge", text: this.area });
    }
    preview.createDiv({ cls: "dpc-card-title", text: "09:00 - 10:00 자료 정리" });

    const colorRow = contentEl.createDiv({ cls: "dpc-modal-color-row" });
    const palette = contentEl.createDiv({ cls: "dpc-modal-palette" });
    this.closePicker = areaColorField(colorRow, this.plugin, this.area, this.color, color => {
      this.color = color;
      applyAreaStyle(this.plugin, this.area, [preview], color);
    }, palette);

    for (const { name, desc, key, choices, value, data } of areaStyleOptions(this.plugin, this.area)) {
      const label = this.area === UNCATEGORIZED_AREA ? "미분류 강조" : name;
      new Setting(contentEl).setName(label).setDesc(desc).addDropdown(control =>
        control.addOptions(choices).setValue(value).onChange(async next => {
          await updatePluginAreaOption(this.plugin, key, this.area, next);
          preview.dataset[data] = next;
        }));
    }
    new Setting(contentEl).addButton(button => button.setButtonText("닫기").setCta().onClick(() => this.close()));
  }

  onClose() {
    this.closePicker?.();
    this.contentEl.empty();
  }
}

export class PlannedTaskModal extends Modal {
  constructor(app, plugin, editor, date, options = {}) {
    super(app);
    this.plugin = plugin;
    this.editor = editor;
    this.date = date;
    this.options = options;
    this.submitted = false;
    this.area = options.area || initialArea(plugin, defaultArea(plugin, editor));
    this.title = options.title || "";
    this.topic = options.topic || "";
    this.withTime = Boolean(options.withTime || options.timeRange);
    this.timeRange = options.timeRange || "";
    this.dueDate = options.dueDate || "";
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("dpc-task-modal");
    this.setTitle(this.options.modeTitle || "작업 추가");
    contentEl.onkeydown = event => {
      if (event.defaultPrevented || event.key !== "Enter" || event.isComposing || event.keyCode === 229 ||
          event.target.tagName !== "INPUT" || event.target.type !== "text") return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) this.submit();
    };
    if (this.options.destination) contentEl.createDiv({ cls: "dpc-destination", text: this.options.destination });

    const field = (parent, name, icon) => {
      const label = parent.createEl("label", { cls: "dpc-field" });
      const caption = label.createSpan();
      if (icon) setIcon(caption.createSpan(), icon);
      caption.createSpan({ text: name });
      return label;
    };
    const input = (parent, name, value, placeholder, type = "text") => {
      const el = parent.createEl("input", { attr: { type, placeholder, "aria-label": name } });
      el.value = value;
      return el;
    };
    const title = input(field(contentEl, "제목"), "작업 제목", this.title, "작업 제목");
    title.classList.add("dpc-task-name");
    title.oninput = () => {
      this.title = title.value.trim();
      this.notifyPreviewChange();
    };
    if (!this.title) window.setTimeout(() => title.focus(), 0);

    const tags = contentEl.createDiv({ cls: "dpc-tag-fields" });
    const category = field(tags, "카테고리", "layers");
    const wrap = category.createSpan({ cls: "dpc-area-select" });
    const swatch = wrap.createSpan();
    const areas = new Set([...this.plugin.getAreas(), this.area, UNCATEGORIZED_AREA]);
    const select = dropdown(wrap, "카테고리", areas.entries());
    select.value = this.area;
    swatch.style.backgroundColor = this.plugin.getAreaColor(this.area);
    select.onchange = () => {
      this.area = select.value;
      swatch.style.backgroundColor = this.plugin.getAreaColor(this.area);
      this.notifyPreviewChange();
    };
    const topic = input(field(tags, "주제 태그", "hash"), "주제 태그", this.topic, "선택 사항");
    topic.oninput = () => {
      this.topic = topic.value.trim();
      this.notifyPreviewChange();
    };

    const schedule = contentEl.createDiv({ cls: "dpc-schedule" });
    const clock = new Setting(schedule).setName("시간 지정");
    const icon = clock.nameEl.createSpan();
    setIcon(icon, "clock");
    clock.nameEl.prepend(icon);
    const range = schedule.createDiv({ cls: "dpc-clock-fields" });
    const parts = this.timeRange.match(TIME_RANGE_CAPTURE_PATTERN);
    const time = (caption, value, allowDayEnd = false) => {
      const box = range.createDiv({ cls: "dpc-field" });
      box.createSpan({ text: caption });
      return timeField(box, caption + " 시간", value, this, { allowDayEnd });
    };
    const start = time("시작", parts?.[1] || this.timeRange);
    setIcon(range.createSpan(), "arrow-right");
    const end = time("종료", parts?.[2] || "", true);
    // Retain the last complete duration through partial typing and midnight overflow.
    const { defaultTaskMinutes, durationPresets } = this.plugin.settings;
    let length = end.value ? null : defaultTaskMinutes;
    let overflow = false;
    let invalidLength = false;
    const showDuration = durationField(clock.nameEl, schedule, durationPresets, (minutes, typing = false) => {
      length = minutes;
      invalidLength = minutes === null;
      end.value = "";
      overflow = false;
      sync(start, typing);
    });
    const warning = schedule.createDiv({ cls: "dpc-clock-warning", attr: { role: "status" } });
    const updateDuration = (changed, typing = false) => {
      const from = clockMinutes(start.value);
      if (changed === start && from !== null && length !== null) {
        overflow = length === 1440 && from !== 0;
        end.setClock(overflow ? "" : formatMinutes(clockEnd(from + length)));
      } else if (changed === end) {
        overflow = false;
        invalidLength = false;
        if (from === null) length = null;
      }
      const until = clockMinutes(end.value, true);
      const valid = from !== null && until !== null && until !== from;
      if (changed) this.timeRange = valid ? formatTimeRange(from, until) : "";
      if (valid) length = until - from + (until < from ? 1440 : 0);
      range.hidden = !this.withTime;
      warning.classList.toggle("is-next-day", valid && until < from);
      warning.textContent = !this.withTime ? "" : invalidLength ? "소요 시간은 1~1440분 사이의 정수로 입력하세요."
        : overflow ? "하루 일정은 자정부터 다음 자정까지 지정하세요."
        : valid && until < from ? "다음 날 " + face(until) + " 종료"
        : from !== null && until !== null && !valid ? "시작과 종료 시각이 같습니다." : "";
      start.setAttribute("aria-invalid", String(Boolean(start.value) && from === null));
      end.setAttribute("aria-invalid", String(overflow || Boolean(end.value) && (until === null || from !== null && !valid)));
      showDuration(this.withTime, valid || overflow || !end.value ? length : null, typing, invalidLength || overflow);
    };
    clock.addToggle(toggle => {
      toggle.toggleEl.setAttribute("aria-label", "시간 지정");
      toggle.setValue(this.withTime).onChange(value => {
        this.withTime = value;
        updateDuration();
        this.notifyPreviewChange();
      });
    });
    const sync = (el, typing = false) => {
      const previous = this.timeRange;
      updateDuration(el, typing);
      if (previous !== this.timeRange) this.notifyPreviewChange();
    };
    const pasteRange = text => {
      const match = pastedRange(text);
      if (!match) return false;
      start.setClock(formatMinutes(match[0]));
      end.setClock(formatMinutes(match[1]));
      sync(end);
      return true;
    };
    for (const el of [start, end]) {
      // Read the full range before the single-clock maxlength truncates it.
      el.onpaste = event => {
        const text = event.clipboardData?.getData("text/plain") || "";
        if (pasteRange(text)) event.preventDefault();
        else if (text.length > el.maxLength || /[\r\n]/.test(text)) {
          event.preventDefault();
          new Notice("시작과 종료 시각을 확인하세요. 예: 오후 11:00 - 오전 1:00");
        }
      };
      el.oninput = () => { if (!pasteRange(el.value)) sync(el); };
      el.onchange = () => sync(el);
    }
    updateDuration();

    const due = input(field(contentEl, "마감일", "calendar-days"), "마감일", this.dueDate, "", "date");
    due.oninput = () => {
      this.dueDate = due.value;
      this.notifyPreviewChange();
    };

    new Setting(contentEl)
      .addButton((button) => {
        button.setButtonText("취소").onClick(() => this.close());
      })
      .addButton((button) => {
        button
          .setButtonText(this.options.submitLabel || "추가")
          .setCta()
          .onClick(() => this.submit());
      });

    this.notifyPreviewChange();
  }

  getValue() {
    const inline = explicitArea(this.title);
    return {
      area: inline || this.area,
      dueDate: this.dueDate,
      timeRange: this.withTime ? this.timeRange : "",
      title: inline ? withoutArea(this.title) : this.title,
      topic: this.topic,
    };
  }

  notifyPreviewChange() {
    this.options.onPreviewChange?.(this.getValue());
  }

  async submit() {
    if (this.saving || this.submitted) return;
    const values = this.getValue();
    if (!values.title) {
      new Notice("task 제목을 입력하세요.");
      return;
    }

    if (this.withTime && !isValidTimeRange(this.timeRange)) {
      new Notice("시작과 종료 시각을 확인하세요. 예: 오후 11:00 - 오전 1:00");
      return;
    }

    if (this.dueDate && !isValidPlannerDate(this.dueDate)) {
      new Notice("마감일은 YYYY-MM-DD 형식으로 입력하세요.");
      return;
    }

    const taskLine = buildTaskLine({
      ...values,
      dueMarker: this.plugin.settings.dueMarker,
      scheduledDate: this.date,
      scheduledMarker: this.plugin.settings.scheduledMarker,
    });
    if (openComment(taskLine)) {
      new Notice(blockedInsertion);
      return;
    }

    this.saving = true;
    try {
      const handled = await this.options.onSubmit?.({ ...values, taskLine });
      if (handled === false) return;
      if (handled !== true) {
        const inserted = this.plugin.insertTask(this.editor, taskLine, values.area, {
          mode: this.options.insertMode,
        });
        if (inserted === false) return;
        this.options.onInserted?.(values);
      }
      this.submitted = true;
      if (!this.options.editing || values.area !== this.options.area) rememberArea(this.plugin, values.area);
      this.close();
    } catch (error) {
      console.error("Daily Planner Custom: task save failed", error);
      new Notice("작업을 저장하지 못했습니다. 원문을 확인해 주세요.");
    } finally {
      this.saving = false;
    }
  }

  onClose() {
    this.options.onClose?.({ submitted: this.submitted });
  }
}

export class SortedPlannerListModal extends Modal {
  constructor(app, options) {
    super(app);
    this.options = options;
  }

  onOpen() {
    const { contentEl } = this;
    const modeName = this.options.mode === "time" ? "시간순" : "카테고리별";
    contentEl.empty();
    contentEl.createEl("h2", { text: `${modeName} 자동 정렬` });
    contentEl.createEl("p", {
      text: `상위 작업 ${this.options.count}개를 하위 목록과 함께 정렬합니다. 두 목록을 남기면 블록 ID는 기존 목록에만 유지됩니다.`,
    });

    for (const [key, label, desc] of [
      ["replace", "정렬 목록으로 교체", "기존 작업을 노트 끝으로 옮겨 한 목록만 남깁니다."],
      ["keep-new", "정렬 목록만 반영", "기존 작업에서 #task를 빼고 비활성 주석을 추가합니다."],
      ["keep-original", "기존 목록만 반영", "기존 작업은 그대로 두고 정렬된 사본에만 비활성 주석을 추가합니다."],
    ]) {
      new Setting(contentEl).setName(label).setDesc(desc).addButton(button => {
        if (key === "replace") button.setCta();
        button.setButtonText("선택").onClick(() => {
          this.options.onChoose?.(key);
          this.close();
        });
      });
    }
    new Setting(contentEl).addButton(button => button.setButtonText("취소").onClick(() => this.close()));
  }
}
