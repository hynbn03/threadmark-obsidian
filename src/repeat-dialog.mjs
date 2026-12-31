import { button, dropdown, formActions } from "./controls.mjs";
import { Modal, Notice } from "obsidian";
import { formatLocalDate } from "./tasks.mjs";
import { formatMinutes, timeLabel } from "./time.mjs";
import { clockMinutes, timeField } from "./time-field.mjs";
import { changeOccurrence, occurs, validateRepeat, weekday, weekdays } from "./repeats.mjs";

const frequencies = { DAILY: "일", WEEKLY: "주", MONTHLY: "개월" };

export function dayPicker(root, days) {
  const group = root.createDiv({ cls: "dpc-day-picker", attr: { role: "group", "aria-label": "요일" } });
  const buttons = weekdays.map((name, i) => {
    const el = group.createEl("button", { text: name, attr: { type: "button", "aria-pressed": String(days.includes(i)) } });
    el.onclick = () => el.setAttribute("aria-pressed", String(el.getAttribute("aria-pressed") !== "true"));
    return el;
  });
  return { group, selected: () => buttons.flatMap((el, i) => el.getAttribute("aria-pressed") === "true" ? [i] : []) };
}

export function registerRepeats(plugin) {
  if (!Array.isArray(plugin.settings.repeatingEvents)) plugin.settings.repeatingEvents = [];
  const date = () => plugin.app.workspace.activeLeaf?.view?.date ||
    [...plugin.plannerViews].find(view => view.contentEl.getClientRects().length)?.date || formatLocalDate(new Date());
  plugin.openRepeat = (day = date(), series, origin) => new RepeatDialog(plugin, day, series, origin).open();
  plugin.manageRepeats = (day = date()) => new RepeatList(plugin, day).open();
  plugin.addCommand({ id: "new-repeat", name: "반복 일정 추가", callback: () => plugin.openRepeat() });
  plugin.addCommand({ id: "manage-repeats", name: "반복 일정 관리", callback: () => plugin.manageRepeats() });
}

class RepeatList extends Modal {
  constructor(plugin, date) {
    super(plugin.app);
    this.p = plugin;
    this.date = date;
  }

  onOpen() {
    this.setTitle("반복 일정 관리");
    const root = this.contentEl;
    root.addClass("dpc-repeat-list");
    const open = series => { this.close(); this.p.openRepeat(this.date, series); };
    for (const row of this.p.settings.repeatingEvents) {
      const item = root.createEl("button");
      item.style.setProperty("--event-color", row.color);
      item.createSpan({ text: row.title });
      const days = row.freq === "WEEKLY" ? row.days.map(i => weekdays[i]).join("·") : "";
      const count = Object.keys(row.exceptions).length;
      item.createEl("small", { text: [row.interval + frequencies[row.freq] + "마다", days, timeLabel(row),
        count && "예외 " + count + "건"].filter(Boolean).join("  ") });
      item.onclick = () => open(row);
    }
    root.createEl("button", { cls: "mod-cta", text: "반복 일정 추가" }).onclick = () => open();
  }
}

class RepeatDialog extends Modal {
  constructor(plugin, date, series, origin) {
    super(plugin.app);
    Object.assign(this, { p: plugin, date, series, origin });
  }

  async save(next, label) {
    if (this.saving) return;
    this.saving = true;
    if (await this.p.history.changeSeries(this.series || null, next, label)) {
      this.close();
      new Notice(label + " 완료", 1500);
    }
    this.saving = false;
  }

  confirm(message, action) {
    const modal = new Modal(this.app);
    modal.setTitle(message);
    const actions = modal.contentEl.createDiv({ cls: "modal-button-container" });
    actions.createEl("button", { text: "취소" }).onclick = () => modal.close();
    actions.createEl("button", { text: "확인", cls: "mod-warning" }).onclick = () => {
      modal.close();
      action();
    };
    modal.open();
  }

  onOpen() {
    this.modalEl.addClass("dpc-repeat-modal");
    this.draw(Boolean(this.origin));
  }

  draw(single) {
    const { series, origin } = this;
    const base = series || { date: this.date, title: "", start: 540, end: 600, color: "#428e83",
      freq: "WEEKLY", days: [weekday(this.date)], interval: 1, exceptions: {} };
    const row = single ? base.exceptions[origin] || { ...base, date: origin } : base;
    this.setTitle(series ? "반복 일정 수정" : "반복 일정 추가");
    const root = this.contentEl;
    root.empty();
    if (origin) {
      const scope = root.createDiv({ cls: "dpc-repeat-scope" });
      for (const [isOne, name] of [[true, origin + " 회차만"], [false, "반복 전체"]]) {
        const el = scope.createEl("button", { text: name, attr: { "aria-pressed": String(single === isOne) } });
        el.onclick = () => {
          if (isOne === single) return;
          if (this.dirty) this.confirm("저장하지 않은 입력을 버리고 전환할까요?", () => this.draw(isOne));
          else this.draw(isOne);
        };
      }
    }
    const form = root.createEl("form", { cls: "dpc-repeat-form" });
    this.dirty = false;
    form.oninput = () => { this.dirty = true; };
    const field = (name, label, value, type = "text", wide = false) => {
      const box = form.createEl("label", { text: label, cls: wide ? "dpc-wide" : "" });
      const el = box.createEl("input", { attr: { name, type, "aria-label": label } });
      el.value = value ?? "";
      return el;
    };
    const title = field("title", "일정 이름", row.title, "text", true);
    title.maxLength = 180;
    title.required = true;
    const location = field("location", "장소", row.location, "text", true);
    const date = field("date", single ? "변경 날짜" : "시작일", row.date, "date");
    const until = !single && field("until", "종료일 (선택)", base.until, "date");
    const allDay = field("allDay", "종일", "", "checkbox", !single);
    allDay.checked = row.start === null;
    const clocks = form.createDiv({ cls: "dpc-wide dpc-repeat-clocks" });
    const clock = (name, title, value) => {
      const box = clocks.createDiv();
      box.createSpan({ text: title });
      const input = timeField(box, title, formatMinutes(value % 1440), this);
      input.name = name;
      return input;
    };
    const start = clock("start", "시작", row.start ?? 540);
    const end = clock("end", "종료", row.end ?? 600);
    allDay.onchange = () => { clocks.hidden = allDay.checked; };
    allDay.onchange();
    let interval, freq, picker, color;
    if (!single) {
      interval = field("interval", "반복 간격", base.interval, "number");
      interval.min = 1;
      interval.max = 99;
      freq = dropdown(form.createEl("label", { text: "단위" }), "단위", Object.entries(frequencies));
      freq.name = "freq";
      freq.value = base.freq;
      picker = dayPicker(form, base.days);
      picker.group.addEventListener("click", () => { this.dirty = this.daysChosen = true; });
      date.onchange = () => {
        if (!series && !this.daysChosen) [...picker.group.children].forEach((el, i) =>
          el.setAttribute("aria-pressed", String(i === weekday(date.value))));
      };
      const hint = form.createEl("small", { cls: "dpc-wide", text: "해당 날짜가 없는 달은 건너뜁니다." });
      freq.onchange = () => {
        picker.group.hidden = freq.value !== "WEEKLY";
        hint.hidden = freq.value !== "MONTHLY";
      };
      freq.onchange();
      color = field("color", "카드 색상", base.color, "color", true);
      if (series) this.exceptions(form);
    }
    const actions = form.createDiv({ cls: "dpc-wide dpc-repeat-actions" });
    if (series) {
      const remove = actions.createEl("button", { text: single ? "이 회차 제외" : "전체 삭제", attr: { type: "button" } });
      remove.onclick = () => {
        if (single) this.save(changeOccurrence(series, origin, null), "회차 제외");
        else this.confirm("변경·제외한 회차까지 전체 일정을 삭제할까요?", () => this.save(null, "반복 일정 삭제"));
      };
    }
    formActions(actions, this, series ? "저장" : "추가");
    form.onsubmit = event => {
      event.preventDefault();
      try {
        const values = { title: title.value.trim(), location: location.value.trim(), date: date.value,
          start: allDay.checked ? null : clockMinutes(start.value),
          end: allDay.checked ? null : clockMinutes(end.value) };
        if (!allDay.checked && (values.start == null || values.end == null)) throw Error("시작과 종료 시각을 입력하세요.");
        if (values.end === 0) values.end = 1440;
        if (single) return this.save(changeOccurrence(series, origin, values), "회차 변경");
        const next = { ...base, ...values, id: base.id || crypto.randomUUID(), interval: Number(interval.value),
          freq: freq.value, until: until.value, days: picker.selected(), color: color.value };
        validateRepeat(next);
        const dates = Object.keys(next.exceptions);
        const lost = dates.filter(day => !occurs(next, day));
        if (lost.length) throw Error("새 규칙에서 빠지는 예외를 먼저 복원하세요: " + lost.join(", "));
        if (next.until && next.freq === "WEEKLY" && !occursInFirstWeek(next)) throw Error("반복 기간에 선택한 요일이 없습니다.");
        this.save(next, series ? "반복 일정 수정" : "반복 일정 추가");
      } catch (error) { new Notice(error.message); }
    };
    title.focus();
  }

  exceptions(form) {
    const series = this.series;
    const dates = Object.keys(series.exceptions).sort();
    if (!dates.length) return;
    const list = form.createEl("details", { cls: "dpc-wide dpc-repeat-exceptions" });
    list.createEl("summary", { text: "변경·제외한 회차 " + dates.length + "건" });
    for (const day of dates) {
      const event = series.exceptions[day];
      const line = list.createDiv();
      line.createSpan({ text: day + (event ? " → " + event.date + " " + timeLabel(event) + " " + event.title : " · 제외") });
      button(line, "rotate-ccw", day + " 복원", () => {
        if (this.dirty) return new Notice("수정 중인 내용을 먼저 저장하세요.");
        this.save(changeOccurrence(series, day, undefined), "회차 복원");
      }, "원래 일정 복원");
    }
  }
}

function occursInFirstWeek(row) {
  const day = new Date(row.date + "T12:00:00");
  for (let i = 0; i < 7 * row.interval; i++, day.setDate(day.getDate() + 1)) {
    if (occurs(row, formatLocalDate(day))) return true;
  }
  return false;
}
