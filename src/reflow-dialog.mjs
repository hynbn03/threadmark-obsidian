import { Modal, Notice, setIcon } from "obsidian";
import { availabilityIssue, reflow } from "./auto-plan.mjs";
import { button, dropdown } from "./controls.mjs";
import { BLOCK_ID_PATTERN } from "./config.mjs";
import { formatLocalDate } from "./tasks.mjs";
import { clockMinutes, timeField } from "./time-field.mjs";
import { formatMinutes, timeLabel, replaceOrPrependTimeRange } from "./time.mjs";

export class ReflowDialog extends Modal {
  constructor(view, date) {
    super(view.plugin.app);
    this.view = view;
    this.date = date;
    this.pinned = new Set();
    this.min = (view.profile?.start ?? 0) * 60;
    this.max = (view.profile?.end ?? 24) * 60;
  }

  onOpen() {
    this.setTitle("일정 자동 재배치");
    this.modalEl.addClass("dpc-auto-modal", "dpc-reflow");
    const root = this.contentEl;
    const controls = root.createDiv({ cls: "dpc-auto-controls" });
    controls.createEl("strong", { text: this.date });
    const range = controls.createDiv({ cls: "dpc-auto-range" });
    const first = this.view.schedule(this.date).reduce((t, e) =>
      e.start == null || e.start < this.min || e.start >= this.max ? t : Math.min(t, e.start), this.max);
    const now = new Date();
    const start = this.date === formatLocalDate(now) ? Math.max(this.min, now.getHours() * 60 + now.getMinutes()) : first;
    this.from = timeField(range, "재배치 시작", formatMinutes(start >= this.max ? this.min : start), this);
    setIcon(range.createSpan(), "arrow-right");
    this.until = timeField(range, "재배치 종료", formatMinutes(this.max), this, { allowDayEnd: true });
    this.mode = dropdown(controls, "배치 방식", [["delay", "뒤로만 이동"], ["compact", "빈틈 채우기"]]);
    controls.onchange = () => this.draw();
    this.notice = root.createDiv({ cls: "dpc-auto-note", attr: { role: "status" } });
    this.list = root.createDiv({ cls: "dpc-auto-list" });
    const actions = root.createDiv({ cls: "dpc-auto-actions" });
    this.summary = actions.createSpan({ attr: { role: "status" } });
    button(actions, "refresh-cw", "재배치 다시 계산", () => this.draw());
    actions.createEl("button", { text: "취소" }).onclick = () => this.close();
    this.confirm = actions.createEl("button", { cls: "mod-cta" });
    this.confirm.onclick = () => this.save();
    this.draw();
  }

  propose() {
    const { view, date, pinned, min, max } = this;
    if (view.closed || !view.showsDate(date) || (view.profile?.start ?? 0) * 60 !== min ||
        (view.profile?.end ?? 24) * 60 !== max) throw Error("표시 범위가 바뀌었습니다. 다시 열어 주세요.");
    if (date < formatLocalDate(new Date())) throw Error("지난 날짜입니다. 오늘 이후의 날짜를 선택하세요.");
    const from = clockMinutes(this.from.value), until = clockMinutes(this.until.value, true);
    if (from == null || until == null || from >= until || from < min || until > max)
      throw Error("표시 범위 안에서 시작과 종료 시각을 확인하세요.");
    const events = view.schedule(date);
    const issue = availabilityIssue(view.plugin, [date]);
    if (issue) throw Error(issue);
    if (events.some(e => e.start == null && (e.external || e.series))) throw Error("외부 또는 반복 종일 일정이 있는 날입니다.");
    return reflow(events, { date, from, until, min, max, pinned, compact: this.mode.value === "compact",
      snap: Number(view.plugin.settings.timelineResizeSnapMinutes) || 5 });
  }

  draw(message = "", focus) {
    const scroll = this.list.scrollTop;
    this.list.empty();
    this.summary.textContent = "";
    this.confirm.disabled = true;
    this.confirm.textContent = "재배치 적용";
    this.plan = null;
    try { this.plan = this.propose(); }
    catch (error) { this.notice.textContent = error.message; return; }
    const { rows, changes, blocked } = this.plan;
    let target;
    for (const row of rows) {
      const { item, reason, locked, missing } = row;
      const title = (item.summary?.title || item.title || "").replace(BLOCK_ID_PATTERN, "") || "제목 없는 작업";
      const line = this.list.createDiv({ cls: "dpc-flow-row" });
      const info = line.createDiv();
      info.createEl("strong", { text: title });
      if (item.path) info.createEl("small", { text: item.path.replace(/\.md$/i, "") });
      const times = line.createDiv();
      times.createSpan({ text: timeLabel(item) });
      if (missing || item.start !== row.start) {
        setIcon(times.createSpan(), "arrow-right");
        times.createEl("strong", { text: missing ? "시간 부족" : timeLabel(row),
          cls: missing ? "is-missing" : "is-changed" });
      }
      if (reason) line.createEl("small", { text: reason });
      else {
        const pin = button(line, "pin", title + " 이번 재배치 고정", () => {
          if (locked) this.pinned.delete(item.id);
          else this.pinned.add(item.id);
          this.draw("", item.id);
        }, locked ? "고정 해제" : "원래 시간에 고정");
        pin.setAttribute("aria-pressed", String(locked));
        pin.createSpan({ text: locked ? "고정됨" : "고정" });
        if (focus === item.id) target = pin;
      }
    }
    this.list.scrollTop = scroll;
    target?.focus();
    this.notice.textContent = message || (blocked ? "시간이 부족합니다. 시작·종료 시각이나 배치 방식을 조정하세요." :
      !rows.length ? "시간이 지정된 일정이 없습니다." : "");
    this.summary.textContent = "변경 " + changes.length + "개 · 고정 " + rows.filter(r => r.locked).length + "개";
    this.confirm.disabled = blocked || !changes.length;
    if (!this.confirm.disabled) this.confirm.textContent = changes.length + "개 적용";
  }

  async save() {
    if (this.saving || this.confirm.disabled || !this.plan) return;
    const { changes } = this.plan;
    const key = plan => JSON.stringify(plan.rows.map(({ item, start, end, locked, missing }) =>
      [item.id, item.raw, item.line, item.start, item.end, start, end, locked, missing]));
    const expected = key(this.plan);
    const valid = () => {
      if (this.closed) return false;
      try { if (key(this.propose()) === expected) return true; } catch { /* draw reports the error */ }
      this.draw("일정이 변경되었습니다. 새 미리보기를 확인하세요.");
      return false;
    };
    if (!valid()) return;
    this.saving = this.contentEl.inert = true;
    try {
      const ranges = new Map(changes.map(row => [row.item, timeLabel(row)]));
      const ok = await this.view.plugin.changePlannerBlocks(changes,
        item => replaceOrPrependTimeRange(item.raw, ranges.get(item)), "일정 자동 재배치", null, valid);
      if (ok) {
        this.close();
        new Notice(changes.length + "개 일정을 재배치했습니다.");
      }
    } finally {
      this.saving = this.contentEl.inert = false;
    }
  }

  onClose() { this.closed = true; }
}
