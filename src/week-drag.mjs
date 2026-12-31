import { ensureTimelineLayer } from "./dom.mjs";
import { layoutDay, placeCard } from "./layout.mjs";
import { shiftBounds, timeLabel, formatMinutes, snapDeltaMinutesValue } from "./time.mjs";

// A different column changes the date only. Within a column the pointer
// offset, including any scroll since pointerdown, determines the time delta.
export class GroupDrag {
  constructor(entry, event, selected) {
    const { view, shell } = entry;
    this.view = view;
    this.mode = view.lanes ? "week-drag" : "move-pending";
    this.entry = entry;
    if (selected) view.plugin.focusTimelineElement(shell);
    else view.plugin.selectPlannerCard(entry.block);
    this.group = selected || [entry];
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.grid = view.grid ?? view.tasks;
    this.top = this.grid.getBoundingClientRect().top;
    this.bounds = shiftBounds(this.group);
    this.ghosts = [];
    this.win = shell.ownerDocument.defaultView;
  }

  clearPreview() {
    for (const el of this.ghosts) el.remove();
    this.ghosts = [];
    if (this.lane?.header) {
      const { header, tasks, allDay } = this.lane;
      for (const el of [header, tasks, allDay]) el.classList.remove("is-drop");
    }
  }

  dispose() {
    if (this.frame != null) this.win.cancelAnimationFrame(this.frame);
    this.clearPreview();
    this.view.contentEl.classList.remove("is-dragging");
    this.win.document.body.classList.remove("dpc-timeline-dragging");
  }

  target(event) {
    const { clientX: x, clientY: y } = event;
    const { scroller, lanes, axis } = this.view;
    if (!lanes) return this.view;
    const rect = scroller.getBoundingClientRect();
    const left = axis.getBoundingClientRect().right;
    const inside = x >= left && x < rect.right && y >= rect.top && y < rect.bottom;
    const lane = inside ? [...lanes.values()].find(({ tasks }) => {
      const bounds = tasks.getBoundingClientRect();
      return x >= bounds.left && x < bounds.right;
    }) : null;

    if (this.frame != null) this.win.cancelAnimationFrame(this.frame);
    const edge = x < left + 20 ? -8 : x > rect.right - 20 ? 8 : 0;
    if (inside && edge && event.type !== "pointerup") {
      this.frame = this.win.requestAnimationFrame(() => {
        const before = scroller.scrollLeft;
        scroller.scrollLeft += edge;
        if (before !== scroller.scrollLeft) this.update(event);
      });
    }
    return lane;
  }

  update(event) {
    const { view, group, entry } = this;
    const dy = event.clientY - this.startY + this.top - this.grid.getBoundingClientRect().top;
    if (!this.dragging) {
      if (Math.hypot(view.lanes ? event.clientX - this.startX : 0, dy) < 5) return;
      this.dragging = true;
      if (view.lanes) view.contentEl.classList.add("is-dragging");
      else {
        this.mode = "move";
        this.win.document.body.classList.add("dpc-timeline-dragging");
      }
    }
    const lane = this.target(event);
    const cross = lane && lane.date !== entry.item.date;
    const delta = !lane || cross || !this.bounds ? 0 : Math.max(this.bounds.min, Math.min(this.bounds.max,
      snapDeltaMinutesValue(dy / view.zoom, view.plugin.settings.timelineResizeSnapMinutes)));
    if (this.lane === lane && this.delta === delta) return;
    this.clearPreview();
    this.lane = lane;
    this.delta = delta;
    if (!lane || (!cross && !delta)) return;

    if (cross) for (const el of [lane.header, lane.tasks, lane.allDay]) el.classList.add("is-drop");
    const targets = new Map();
    for (const { item } of group) {
      if (item.start === null) continue;
      const day = cross ? lane.date : item.date;
      if (!targets.has(day)) targets.set(day, new Map());
      targets.get(day).set(item.id, { ...item, start: item.start + delta, end: item.end + delta });
    }
    for (const [date, moved] of targets) {
      const host = view.lanes ? view.lanes.get(date).tasks : ensureTimelineLayer(view.tasks);
      const rows = view.timed.filter(row => row.date === date && !moved.has(row.id)).concat([...moved.values()]);
      const suffix = view.lanes ? "" : " · " + (delta > 0 ? "+" : "") + delta + "분";
      for (const row of view.lanes ? layoutDay(rows) : view.geometry(rows)) {
        if (!moved.has(row.id)) continue;
        const ghost = host.createDiv({ cls: "dpc-group-ghost", text: formatMinutes(row.start) + suffix });
        placeCard(ghost, row, view.zoom);
        this.ghosts.push(ghost);
      }
    }
  }

  finish() {
    this.dispose();
    const { view, entry, group, lane, delta } = this;
    if (group.some(row => !row.shell.isConnected)) return;
    if (!this.dragging && !view.lanes) return view.plugin.selectTimelineBlock(entry.block);
    if (!lane) return;
    if (lane.date !== entry.item.date) return view.tools.moveDate(entry, lane.date);
    if (delta) return view.plugin.shiftPlannerBlocks(group, delta);
  }
}
