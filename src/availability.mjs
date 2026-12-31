import { Modal, setIcon } from "obsidian";
import { availabilityIssue, freeWindows, occupied } from "./auto-plan.mjs";
import { button, dropdown } from "./controls.mjs";
import { weekday, weekdays } from "./repeats.mjs";
import { formatLocalDate } from "./tasks.mjs";
import { formatMinutes, formatTimeRange } from "./time.mjs";
import { clockMinutes, durationChoices, durationLabel, timeField } from "./time-field.mjs";

export function addFinder(view, parent) {
  const trigger = button(parent, "calendar-search", "빈 시간 찾기", () => new Finder(view).open());
  trigger.addClass("dpc-find-slot");
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.createSpan({ text: "빈 시간" });
}

export function paintLoad(lane, from, until) {
  const { layout, meter, load } = lane;
  if (layout.range === from + ":" + until) return;
  layout.range = from + ":" + until;
  const { minutes, spans, overlap } = occupied(layout.items, from, until);
  const label = minutes ? durationLabel(minutes) : "0분";
  load.textContent = label;
  load.title = "일정 점유 시간 " + label + (overlap ? " · 겹치는 일정 있음" : "");
  load.classList.toggle("has-overlap", overlap);
  const pos = t => ((t - from) * 100 / (until - from)).toFixed(2) + "%";
  const stops = spans.map(({ start, end }) =>
    "transparent " + pos(start) + ", currentColor " + pos(start) + " " + pos(end) + ", transparent " + pos(end));
  meter.style.backgroundImage = stops.length ? "linear-gradient(to right," + stops.join() + ")" : "";
  meter.title = formatTimeRange(from, until) + " · " + load.title;
}

const dateLabel = date => date.slice(5).replace("-", ".") + " " + weekdays[weekday(date)] + "요일";

class Finder extends Modal {
  constructor(view) {
    super(view.plugin.app);
    this.view = view;
    this.day = view.date;
    this.dates = [...(view.lanes?.keys() ?? [view.date])];
  }

  onOpen() {
    const { view, dates, contentEl: root } = this;
    const { settings } = view.plugin;
    this.modalEl.addClass("dpc-auto-modal", "dpc-finder");
    this.setTitle("빈 시간 찾기");
    const bar = root.createDiv({ cls: "dpc-auto-controls" });
    if (dates.length > 1) {
      this.scopeSelect = dropdown(bar, "찾을 날짜", [["week", "표시된 주간"], ["day", dateLabel(this.day)]]);
    } else bar.createEl("strong", { text: dateLabel(this.day) });
    const range = bar.createDiv({ cls: "dpc-auto-range" });
    this.min = (view.profile?.start ?? 0) * 60;
    this.max = (view.profile?.end ?? 24) * 60;
    const workday = this.max > 540 && this.min < 1080;
    this.from = timeField(range, "시작 시각", formatMinutes(workday ? Math.max(540, this.min) : this.min), this);
    setIcon(range.createSpan(), "arrow-right");
    this.until = timeField(range, "종료 시각", formatMinutes(workday ? Math.min(1080, this.max) : this.max), this, { allowDayEnd: true });
    button(bar, "refresh-cw", "다시 찾기", () => this.draw());
    bar.onchange = () => this.draw();
    const choices = durationChoices(root, settings.durationPresets, (value, typing) => {
      this.length = value;
      choices.update(value, typing, !value);
      this.draw();
    });
    this.length = settings.defaultTaskMinutes;
    choices.update(this.length);
    this.status = root.createDiv({ cls: "dpc-auto-note", attr: { role: "status" } });
    this.list = root.createDiv({ cls: "dpc-free-list" });
    this.draw();
  }

  options() {
    const { view, length } = this;
    const dates = this.scopeSelect?.value === "day" ? [this.day] : this.dates;
    const from = clockMinutes(this.from.value), until = clockMinutes(this.until.value, true);
    if (view.closed || dates.some(d => !view.showsDate(d))) return "날짜가 변경됐습니다. 다시 열어 주세요.";
    if (!length) return "소요 시간을 분 단위로 입력하세요.";
    if (from == null || until == null || from >= until || from < this.min || until > this.max)
      return formatTimeRange(this.min, this.max) + " 안에서 시작과 종료 시각을 확인하세요.";
    if (dates.at(-1) < formatLocalDate(new Date())) return "지난 날짜입니다. 오늘 이후의 날짜를 선택하세요.";
    const days = dates.map(date => ({ date, events: view.schedule(date) }));
    const issue = availabilityIssue(view.plugin, dates);
    if (issue) return issue;
    const snap = Number(view.plugin.settings.timelineCreateSnapMinutes) || 10;
    return freeWindows(days, { from, until, snap }).filter(slot => slot.end - slot.start >= length);
  }

  draw(message = "") {
    this.list.empty();
    const slots = this.options();
    if (typeof slots === "string") {
      this.status.textContent = slots;
      return;
    }
    this.status.textContent = message || (slots.length ? "가능한 구간 " + slots.length + "개" : "이 조건에 맞는 빈 시간이 없습니다.");
    this.list.scrollTop = 0;
    let previous;
    for (const { date, start, end } of slots) {
      if (date !== previous) this.list.createEl("strong", { text: dateLabel(date) });
      previous = date;
      const timeRange = formatTimeRange(start, start + this.length);
      const row = this.list.createEl("button", { attr: {
        type: "button", "aria-label": dateLabel(date) + " " + timeRange + " 작업 추가",
      } });
      row.createSpan({ text: timeRange });
      row.createEl("small", { text: formatMinutes(end) + "까지 비어 있음" });
      setIcon(row.createSpan(), "plus");
      row.onclick = () => {
        const current = this.options();
        if (typeof current === "string" || !current.some(s => s.date === date && s.start === start))
          return this.draw("일정이 변경됐습니다. 시간을 다시 선택하세요.");
        this.close();
        this.view.focusDate?.(date);
        this.view.createTask(null, { timeRange });
      };
    }
  }
}
