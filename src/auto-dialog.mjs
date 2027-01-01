import { shiftDate } from "./tasks.mjs";
import { currentInboxItem } from "./source.mjs";
import { button, dropdown } from "./controls.mjs";
import { Modal, setIcon } from "obsidian";
import { autoPlan, availabilityIssue, levels } from "./auto-plan.mjs";
import { formatMinutes, taskLength } from "./time.mjs";
import { clockMinutes, durationChoices, durationLabel, timeField } from "./time-field.mjs";

function scheduleKey(result) {
  return JSON.stringify(result.rows.map(({ item, date, start, end }) => [item.key, date, start, end]));
}

export class AutoDialog extends Modal {
  constructor(box) {
    super(box.plugin.app);
    this.box = box;
    this.view = box.view;
    this.items = [...box.selected.values()];
    this.overrides = new Map();
    this.lengths = new Map();
    this.dates = [...(this.view.lanes?.keys() ?? [this.view.date])];
    this.day = this.view.date;
  }

  onOpen() {
    this.modalEl.addClass("dpc-auto-modal");
    this.setTitle("자동 배정 미리보기");
    const { view, dates } = this;
    const root = this.contentEl;
    const controls = root.createDiv({ cls: "dpc-auto-controls" });
    const period = dates[0].slice(5) + " ~ " + dates.at(-1).slice(5);
    if (dates.length > 1) {
      this.rangeSelect = dropdown(controls, "배정 날짜 범위", [["week", "주간 · " + period], ["day", "선택일 · " + this.day]]);
    } else controls.createEl("strong", { text: this.day });
    const range = controls.createDiv({ cls: "dpc-auto-range" });
    const time = (title, hour) => timeField(range, title, formatMinutes(hour % 24 * 60), this);
    const min = view.profile?.start ?? 0, max = view.profile?.end ?? 24;
    const start = Math.max(9, min, Number(view.plugin.settings.timelineStartHour));
    this.from = time("시작 시각", start < max ? start : min);
    setIcon(range.createSpan(), "arrow-right");
    this.until = time("종료 시각", start < 18 && max > 18 ? 18 : max);
    this.buffer = dropdown(controls, "일정 사이 최소 여유 시간",
      [0, 5, 10, 15, 20, 30, 45, 60].map(value => [value, value ? "여유 " + value + "분" : "여유 없음"]));
    controls.onchange = () => this.draw();
    this.editor = root.createDiv({ cls: "dpc-auto-editor" });
    this.editor.hidden = true;
    this.scope.register([], "Escape", () => {
      if (this.editor.hidden) return;
      this.finishLength(true);
      return false;
    });
    this.notice = root.createDiv({ cls: "dpc-auto-note", attr: { role: "status" } });
    this.list = root.createDiv({ cls: "dpc-auto-list" });
    const actions = root.createDiv({ cls: "dpc-auto-actions" });
    this.summary = actions.createSpan({ attr: { role: "status" } });
    button(actions, "refresh-cw", "빈 시간 다시 찾기", () => this.draw());
    actions.createEl("button", { text: "취소" }).onclick = () => this.close();
    this.confirm = actions.createEl("button", { cls: "mod-cta" });
    this.confirm.onclick = () => this.save();
    this.draw();
  }

  onClose() {
    this.box.dialog = null;
  }

  editLength(row, name) {
    const { item, length } = row;
    if (this.editKey === item.key) return this.finishLength(false);
    const { editor } = this;
    this.editKey = item.key;
    this.previousLength = length;
    editor.empty();
    editor.hidden = false;
    const head = editor.createDiv();
    head.createEl("strong", { text: name, attr: { title: name } });
    const base = item.start == null ? this.view.plugin.settings.defaultTaskMinutes : taskLength(item);
    button(head, "rotate-ccw", "기본값 복원: " + durationLabel(base), () => change(base));
    const done = button(head, "check", "소요 시간 적용", () => this.finishLength(false));
    const change = (minutes, typing) => {
      done.disabled = !minutes;
      update(minutes, typing, !minutes);
      if (minutes) this.lengths.set(item.key, minutes);
      if (typing) this.draw();
      else this.finishLength(false);
    };
    const { input, update } = durationChoices(editor, this.view.plugin.settings.durationPresets, change);
    this.lengthInput = input;
    update(length);
    input.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && !done.disabled) this.finishLength(false);
    });
    this.draw();
    input.focus();
  }

  finishLength(cancel) {
    const key = this.editKey;
    if (cancel) this.lengths.set(key, this.previousLength);
    this.editKey = this.lengthInput = null;
    this.editor.hidden = true;
    this.editor.empty();
    this.draw("", key, true);
  }

  propose() {
    const { view, items } = this;
    const { settings, index } = view.plugin;
    const dates = this.rangeSelect?.value === "day" ? [this.day] : this.dates;
    if (view.closed || dates.some(date => !view.showsDate(date))) throw Error("표시 날짜가 바뀌었습니다. 작업함에서 다시 선택하세요.");

    if (items.some(item => !currentInboxItem(index, item))) {
      throw Error("원문이 바뀌었습니다. 작업함에서 다시 선택하세요.");
    }
    const from = clockMinutes(this.from.value);
    const end = clockMinutes(this.until.value);
    const until = end === 0 ? 1440 : end;
    if (from == null || until == null || from >= until || from < (view.profile?.start ?? 0) * 60 ||
        until > (view.profile?.end ?? 24) * 60) throw Error("표시 시간 안에서 시작과 종료를 지정하세요. 종료 00:00은 자정입니다.");
    const buffer = Number(this.buffer.value);
    const checked = new Set(dates);
    const days = dates.map(date => {
      const events = view.schedule(date);
      // A break can straddle midnight even when neither task does.
      for (const offset of [-1, 1]) {
        if (buffer <= (offset < 0 ? from : 1440 - until)) continue;
        const adjacent = shiftDate(date, offset);
        checked.add(adjacent);
        for (const {start, end} of view.schedule(adjacent)) {
          if (start != null) events.push({start: start + offset * 1440, end: end + offset * 1440});
        }
      }
      return { date, events };
    });
    const issue = availabilityIssue(view.plugin, [...checked]);
    if (issue) throw Error(issue);
    return autoPlan(items, days, { from, until, snap: Number(settings.timelineCreateSnapMinutes) || 10,
      duration: settings.defaultTaskMinutes, overrides: this.overrides, lengths: this.lengths, buffer });
  }

  draw(message = "", focusKey, focusLength = false) {
    const scroll = this.list.scrollTop;
    this.confirm.disabled = true;
    this.confirm.textContent = "배정 확정";
    this.summary.textContent = "";
    this.preview = null;
    this.list.inert = this.lengthInput?.getAttribute("aria-invalid") === "true";
    if (this.list.inert) {
      this.notice.textContent = "소요 시간은 1~1440분 사이의 정수로 입력하세요.";
      return;
    }
    this.list.empty();
    try {
      this.preview = this.propose();
    } catch (error) {
      this.notice.textContent = error.message;
      return;
    }
    const { rows, left } = this.preview;
    const minutes = rows.reduce((sum, row) => sum + row.length, 0);
    this.summary.textContent = [durationLabel(minutes), left.length && left.length + "개 남음"].filter(Boolean).join(" · ");
    this.confirm.disabled = !rows.length;
    this.confirm.textContent = rows.length ? rows.length + "개 확정" : "배정 확정";
    this.notice.textContent = message || (rows.some(row => row.due && row.date > row.due) ?
      "마감일을 넘기는 작업이 있습니다." : "");
    let last, focus;
    for (const row of [...rows, ...left]) {
      const { item, priority, due, date, start, end, reason } = row;
      const group = date || "미배정";
      if (group !== last && (!date || this.rangeSelect?.value === "week")) this.list.createEl("h4", { text: group });
      last = group;
      const line = this.list.createDiv({ cls: "dpc-auto-row" });
      const times = line.createDiv({ cls: "dpc-auto-time" });
      times.createEl("strong", { text: date ? formatMinutes(start) : row.length + "분" });
      if (date) times.createEl("small", { text: formatMinutes(end) });
      const info = line.createDiv();
      const name = item.title || item.area || "제목 없는 작업";
      info.createEl("strong", { text: name });
      const note = item.path.replace(/\.md$/i, "");
      info.title = item.path + ":" + (item.line + 1);
      const meta = info.createEl("small", { text: [reason, due && "마감 " + due,
        item.date && item.date !== date && "예정 " + item.date, note !== item.date ? note : item.area].filter(Boolean).join(" · ") });
      if (due && date > due) meta.addClass("is-late");
      const options = line.createDiv({ cls: "dpc-auto-options" });
      const length = options.createEl("button", { cls: "dpc-auto-length", text: row.length + "분",
        attr: { type: "button", title: "소요 시간 변경", "aria-label": name + " 소요 시간 변경: " + durationLabel(row.length),
          "aria-expanded": String(item.key === this.editKey) } });
      length.onclick = () => this.editLength(row, name);
      const select = dropdown(options, name + " 이번 배정 우선순위", [...levels.entries(), [-1, "제외"]]);
      select.value = String(priority);
      if (priority >= 0 && priority < 3) select.addClass("is-priority");
      select.onchange = () => {
        this.overrides.set(item.key, Number(select.value));
        this.draw("", item.key);
      };
      if (focusKey === item.key) focus = focusLength ? length : select;
    }
    this.list.scrollTop = scroll;
    focus?.focus();
    focus?.scrollIntoView({ block: "nearest" });
  }

  async save() {
    if (!this.preview || this.confirm.disabled || this.box.saving) return;
    const expected = scheduleKey(this.preview);
    // Check again after the source snapshots have been read, not just when the modal opens.
    const valid = () => {
      if (this.box.dialog !== this) return false;
      try { if (scheduleKey(this.propose()) === expected) return true; } catch { /* draw shows the cause */ }
      this.draw("일정이 변경되었습니다. 새 배정안을 확인하세요.");
      return false;
    };
    if (!valid()) return;
    this.confirm.disabled = true;
    try {
      if (await this.box.assign(this.preview, valid)) this.close();
    } finally {
      this.confirm.disabled = !this.preview?.rows.length;
    }
  }
}
