import { button, dropdown, formActions } from "./controls.mjs";
import { PlannerView } from "./standalone.mjs";
import { timelineOpener } from "./entry.mjs";
import { Modal, Notice } from "obsidian";
import { shiftDate, isValidPlannerDate } from "./tasks.mjs";
import { dayPicker } from "./repeat-dialog.mjs";
import { weekday, weekdays } from "./repeats.mjs";
import { formatMinutes } from "./time.mjs";
import { addFinder } from "./availability.mjs";

const WEEK = "daily-planner-custom-week";
const short = date => date.slice(5).replace("-", ".");
const workdays = [0, 1, 2, 3, 4];
const presets = {
  full: { name: "전체", days: [...workdays, 5, 6], start: 0, end: 24 },
  weekdays: { name: "평일", days: workdays, start: 0, end: 24 },
  class: { name: "수업", days: workdays, start: 9, end: 18 },
  custom: { name: "직접 설정", days: workdays, start: 8, end: 20 },
};

function weekDates(date) {
  const offset = weekday(date);
  return Array.from({ length: 7 }, (_, i) => shiftDate(date, i - offset));
}

export function registerWeek(plugin) {
  plugin.registerView(WEEK, leaf => new WeekView(leaf, plugin));
  plugin.openWeek = timelineOpener(plugin, WEEK).open;
  plugin.addCommand({ id: "open-week", name: "주간 타임라인 열기", callback: () => plugin.openWeek() });
}

class WeekView extends PlannerView {
  getViewType() { return WEEK; }
  getDisplayText() { return "주간 타임라인"; }
  getIcon() { return "columns-3"; }
  showsDate(date) { return this.lanes?.has(date); }
  getState() { return { date: this.date }; }
  async setState(state) {
    if (isValidPlannerDate(state?.date)) {
      if (this.lanes && !this.closed) this.go(state.date);
      else this.date = state.date;
    }
  }

  async onOpen() {
    const root = this.prepare();
    root.addClass("dpc-week");
    this.lanes = new Map();
    const toolbar = root.createDiv({ cls: "dpc-week-toolbar" });
    this.addNavigation(toolbar, true);
    const controls = toolbar.createDiv({ cls: "dpc-week-controls" });
    const options = this.inboxHost = controls.createDiv({ cls: "dpc-week-options" });
    this.preset = dropdown(options, "시간표 표시 프리셋", Object.entries(presets).map(([key, p]) => [key, p.name]));
    this.preset.value = Object.hasOwn(presets, this.plugin.settings.weekPreset) ? this.plugin.settings.weekPreset : "full";
    this.preset.onchange = () => {
      if (this.preset.value === "custom") {
        this.preset.value = this.presetId;
        this.customize();
      } else this.setPreset(this.preset.value);
    };
    addFinder(this, options);
    this.addQuickMenu(options);
    this.status = controls.createDiv({ cls: "dpc-week-status" });
    this.attachTools(controls, this.status);
    this.scroller = root.createDiv({ cls: "planner-timeline-scroller" });
    const board = this.board = this.scroller.createDiv({ cls: "dpc-week-board" });
    const top = board.createDiv({ cls: "dpc-week-top" });
    this.head = top.createDiv({ cls: "dpc-week-row dpc-week-head" });
    this.days = top.createDiv({ cls: "dpc-week-row dpc-week-days" });
    this.windowEl = board.createDiv({ cls: "dpc-week-window" });
    this.grid = this.windowEl.createDiv({ cls: "dpc-week-row dpc-week-grid" });
    this.toggle = button(this.head, "chevrons-up-down", "종일 작업 접기/펼치기", () => this.toggleDays(this.days.hidden));
    this.toggle.setAttribute("aria-expanded", "true");
    this.days.createSpan({ cls: "dpc-week-gutter", text: "종일" });
    this.axis = this.grid.createDiv({ cls: "dpc-week-gutter" });
    this.start();
  }

  setPreset(id, custom) {
    this.preset.value = id;
    this.plugin.settings.weekPreset = id;
    if (custom) this.plugin.settings.weekCustom = custom;
    this.go(this.date, true);
    return this.plugin.saveSettings();
  }

  customize() {
    const modal = new Modal(this.plugin.app);
    modal.setTitle("시간표 표시 범위");
    modal.modalEl.addClass("dpc-repeat-modal");
    const form = modal.contentEl.createEl("form", { cls: "dpc-repeat-form" });
    const profile = this.plugin.settings.weekCustom || this.profile;
    const picker = dayPicker(form, profile.days);
    const hour = (label, min, value) => {
      const choices = Array.from({ length: 24 }, (_, i) => [min + i, formatMinutes((min + i) * 60)]);
      const select = dropdown(form.createEl("label", { text: label }), label, choices);
      select.value = String(value);
      return select;
    };
    const start = hour("시작 시각", 0, profile.start);
    const end = hour("종료 시각", 1, profile.end);
    const actions = form.createDiv({ cls: "dpc-wide dpc-repeat-actions" });
    formActions(actions, modal, "적용");
    form.onsubmit = event => {
      event.preventDefault();
      const days = picker.selected();
      if (!days.length || +start.value >= +end.value) return new Notice("요일과 표시할 시간 범위를 확인하세요.");
      this.setPreset("custom", { days, start: +start.value, end: +end.value });
      modal.close();
    };
    modal.open();
  }

  async onClose() {
    for (const lane of this.lanes.values()) this.plugin.ownTimelines.delete(lane.tasks);
    this.lanes.clear();
    await super.onClose();
  }

  toggleDays(open) {
    this.days.hidden = !open;
    this.toggle.setAttribute("aria-expanded", String(open));
  }
  get allDayVisible() { return !this.days.hidden; }
  revealAllDay() { this.toggleDays(true); }

  focusDate(date) {
    if (!this.lanes.has(date)) return;
    if (this.date !== date) this.tools.changeDate(this.date, date);
    this.date = this.input.value = date;
    this.inbox?.invalidate();
    for (const lane of this.lanes.values()) {
      lane.header.setAttribute("aria-pressed", String(date === lane.date));
    }
    if (!this.tools.search) this.tools.input.placeholder = short(date) + " 빠른 추가";
  }

  go(date, applying = false) {
    if (!isValidPlannerDate(date)) date = this.date;
    const week = weekDates(date);
    let profile = this.preset.value === "custom" ? this.plugin.settings.weekCustom || presets.custom : presets[this.preset.value];
    if (!profile.days.includes(weekday(date))) {
      if (!applying && this.profile) {
        // An explicit jump to a hidden day must not redirect quick-add to a different note.
        this.preset.value = "full";
        profile = presets.full;
      } else {
        const target = weekday(date);
        date = week[profile.days.reduce((a, b) => Math.abs(target - a) < Math.abs(target - b) ? a : b)];
      }
    }
    this.profile = profile;
    this.presetId = this.preset.value;
    this.preset.title = profile.days.map(i => weekdays[i]).join("·") + " " +
      formatMinutes(profile.start * 60) + " - " + formatMinutes(profile.end * 60);
    const dates = profile.days.map(i => week[i]);
    this.board.style.setProperty("--dpc-day-count", dates.length);
    if (applying || !this.lanes.has(date) || this.lanes.size !== dates.length) {
      this.releaseInteractions();
      for (const lane of this.lanes.values()) {
        this.plugin.ownTimelines.delete(lane.tasks);
        lane.header.remove();
        lane.allDay.remove();
        lane.tasks.remove();
      }
      this.lanes.clear();
      this.drawnZoom = null;
      this.clock = null;
      const [year, month, day] = dates[0].split("-").map(Number);
      const [endYear, endMonth, endDay] = dates.at(-1).split("-").map(Number);
      this.range.textContent = month + "월 " + day + "일" + (dates.length === 1 ? "" : " – " +
        (month === endMonth ? "" : endMonth + "월 ") + endDay + "일");
      this.range.title = year + "." + short(dates[0]) + " – " + endYear + "." + short(dates.at(-1));
      dates.forEach((day, i) => {
        const header = this.head.createEl("button", { cls: "dpc-week-day", attr: { "aria-label": day, title: day } });
        header.dataset.weekday = String(profile.days[i]);
        header.createSpan({ text: weekdays[profile.days[i]] });
        header.createEl("strong", { text: String(Number(day.slice(-2))) });
        const count = header.createEl("small");
        const load = header.createEl("em", { cls: "dpc-load" });
        const meter = header.createDiv({ cls: "dpc-meter" });
        header.onclick = () => this.focusDate(day);
        const allDay = this.days.createDiv({ cls: "unscheduled-task-container" });
        const tasks = this.grid.createDiv({ cls: "tasks" });
        for (const el of [tasks, allDay, header]) el.dataset.date = day;
        this.plugin.ownTimelines.set(tasks, this);
        this.lanes.set(day, { date: day, header, count, load, meter, allDay, tasks });
      });
    }
    this.focusDate(date);
    this.needsPosition = true;
    this.render();
  }

  track({ count, header, date }, { allDay, timed }) {
    const size = allDay.length + timed.length;
    const label = size ? String(size) : "";
    if (count.textContent !== label) {
      count.textContent = label;
      header.setAttribute("aria-label", date + ", 작업 " + size + "개");
    }
    const peak = timed.reduce((n, item) => Math.max(n, item.columns), 1);
    return "minmax(0, " + Math.min(2, 1 + (peak - 1) * 0.6) + "fr)";
  }

  updateSummary(count, failed, hidden, tracks) {
    const widths = tracks.join(" ");
    if (this.tracks !== widths) {
      this.tracks = widths;
      this.board.style.setProperty("--dpc-days", widths);
    }
    this.toggle.hidden = !count;
    this.days.classList.toggle("is-empty", !count);
    return "일정 " + this.timed.length + "  ·  종일 " + count +
      (hidden ? "  ·  시간 밖 " + hidden : "") + (failed ? "  ·  읽기 실패 " + failed : "");
  }

  positionWhenVisible() {
    if (!this.needsPosition || !this.plugin.indexReady || this.closed || !this.scroller.clientHeight) return;
    const earliest = this.timed.reduce((start, item) => Math.min(start, item.start), Infinity);
    const minute = Number.isFinite(earliest) ? earliest : this.plugin.settings.timelineStartHour * 60;
    this.scroller.scrollTop = Math.max(0, minute - 20 - this.profile.start * 60) * this.zoom;
    const header = this.lanes.get(this.date).header.getBoundingClientRect();
    const left = this.axis.getBoundingClientRect().right;
    const right = this.scroller.getBoundingClientRect().left + this.scroller.clientWidth;
    if (header.left < left) this.scroller.scrollLeft += header.left - left;
    else if (header.right > right) this.scroller.scrollLeft += header.right - right;
    this.needsPosition = false;
  }

  clockHost(current) {
    for (const lane of this.lanes.values()) {
      lane.header.classList.toggle("is-today", lane.date === current);
      lane.tasks.classList.toggle("is-today", lane.date === current);
    }
    return this.lanes.get(current)?.tasks;
  }
}
