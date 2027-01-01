import { Notice } from "obsidian";

const reverse = row => ({ ...row, before: row.after, after: row.before });

// Keep untouched line endings, including mixed LF/CRLF files. History retains exact text.
function serialize(before, lines) {
  if (!before.includes("\r\n")) return lines.join("\n");
  const breaks = before.match(/\r?\n/g);
  if (!breaks.includes("\n")) return lines.join("\r\n");
  const old = before.split(/\r?\n/);
  let i = old.length, j = lines.length;
  while (i && j && old[i - 1] === lines[j - 1]) { i--; j--; }
  return lines.map((line, n) => n ? (breaks[n - 1 + (n >= j ? i - j : 0)] ?? breaks[0]) + line : line).join("");
}

// One session-wide history: a gesture can span several editors and closed files.
export class PlannerHistory {
  constructor(plugin) {
    this.plugin = plugin;
    this.past = [];
    this.future = [];
    for (const [redo, name] of [[false, "실행 취소"], [true, "다시 실행"]]) {
      plugin.addCommand({
        id: redo ? "timeline-redo" : "timeline-undo",
        name: "타임라인: " + name,
        callback: () => this.replay(redo),
      });
    }
  }

  refresh() {
    for (const view of this.plugin.plannerViews) {
      view.resumeRender();
      view.tools?.refreshHistory();
    }
  }

  async run(action) {
    if (this.busy) {
      new Notice("앞선 변경을 저장 중입니다. 잠시 후 다시 시도하세요.");
      return false;
    }
    this.busy = true;
    try {
      return await action();
    } catch (error) {
      if (error.settingsNotSaved) return false;
      console.error("Daily Planner Custom: history", error);
      new Notice("저장을 완료하지 못했습니다. 원문을 확인하세요.");
      return false;
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  async submit(step, afterInsert) {
    const ok = step.series ? await this.applySeries(step.series)
      : await this.apply(step.files, step.pins, false, !step.move);
    if (!ok) return false;
    // A new task's ID is known only after indexing. Keep the insertion even
    // if the optional placement fails, and never attach pins to an older edit.
    if (afterInsert) {
      try {
        const pins = afterInsert();
        if (pins?.length && await this.apply([], pins)) step.pins = pins;
      } catch (error) {
        console.error("Daily Planner Custom: column save failed", error);
        new Notice("작업은 저장했지만 열 위치를 저장하지 못했습니다.");
      }
    }
    this.future.length = 0;
    this.past.push(step);
    if (this.past.length > 50) this.past.shift();
    return true;
  }

  commit(changes, label = "작업 수정", { move, pins = [], afterInsert } = {}) {
    return this.run(() => {
      const files = [];
      for (const { file, path = file.path, snapshot, transform } of changes) {
        const before = snapshot.text ?? "";
        const lines = transform(snapshot.lines.slice());
        if (!lines) return false;
        const after = serialize(before, lines);
        if (before !== after) files.push({ file, path, before, after });
      }
      return (!files.length && !pins.length) || this.submit({ files, label, move, pins }, afterInsert);
    });
  }

  changeSeries(before, after, label) {
    return this.run(() => this.submit({ label, files: [], series: { before, after } }));
  }

  async applySeries({ before, after }) {
    const p = this.plugin;
    const list = p.settings.repeatingEvents;
    const index = list.findIndex(row => row.id === (before || after).id);
    if ((list[index] ?? null) !== before) {
      new Notice("일정이 변경되었습니다. 다시 열어 확인하세요.");
      return false;
    }
    const next = list.slice();
    if (index === -1) next.push(after);
    else if (after) next[index] = after;
    else next.splice(index, 1);
    p.settings.repeatingEvents = next;
    try {
      await p.persistSettings();
    } catch (error) {
      p.settings.repeatingEvents = list;
      throw error;
    }
    p.calendars?.invalidate?.();
    for (const view of p.plannerViews) view.requestRender();
    return true;
  }

  replay(redo = false) {
    const from = redo ? this.future : this.past;
    const step = from.at(-1);
    if (!step || this.plugin.timelinePointerState) return false;
    return this.run(async () => {
      const direction = redo ? row => row : reverse;
      const writes = step.files.map(direction);
      if (!redo && step.move?.destination) writes.reverse();
      if (step.series) {
        if (!await this.applySeries(direction(step.series))) return false;
      } else if (!await this.apply(writes, step.pins?.map(direction), true)) return false;
      from.pop();
      (redo ? this.past : this.future).push(step);
      if (!step.series) this.plugin.schedulePlannerTimelineRefresh();
      for (const view of this.plugin.plannerViews) {
        if (step.move && view.contentEl.contains(view.contentEl.ownerDocument.activeElement)) {
          view.showDateMove(step.move, redo);
        }
        view.tools.live.textContent = step.label + (redo ? " 다시 실행" : " 실행 취소");
      }
      return true;
    });
  }

  async apply(writes, pins = [], replay = false, allowOpen = true) {
    const p = this.plugin;
    const original = p.settings.columnPins;
    const stale = () => {
      new Notice("원문이나 열 위치가 변경되어 작업을 중단했습니다. 변경 내용을 확인하세요.");
      p.schedulePlannerTimelineRefresh();
      return false;
    };
    if (pins.some(row => original[row.id] !== row.before)) return stale();
    for (const row of writes) {
      if (!row.file) {
        if (replay || p.app.vault.getAbstractFileByPath(row.path)) return stale();
        continue;
      }
      if (p.app.vault.getAbstractFileByPath(row.path) !== row.file) return stale();
      if (replay || writes.length > 1) {
        if (await p.readPlannerText(row.file) !== row.before) return stale();
      }
    }

    // Check again inside each actual write. Roll back only our own unchanged output.
    const applied = [];
    const conflict = Error("Source changed during batch");
    try {
      for (const row of writes) {
        if (!row.file) {
          // Never overwrite or delete a note created concurrently. As with quick
          // add, undo restores an empty note for a newly created destination.
          row.file = await p.app.vault.create(row.path, row.after);
          applied.push(row);
          p.index.update(row.file, row.after);
          continue;
        }
        if (!await p.writePlannerFile(row, allowOpen && !replay && writes.length === 1)) {
          if (!applied.length) return stale();
          throw conflict;
        }
        applied.push(row);
      }
      if (pins.length) {
        const next = { ...original };
        for (const { id, after } of pins) {
          if (after === undefined) delete next[id];
          else next[id] = after;
        }
        p.settings.columnPins = next;
        await p.persistSettings();
        for (const view of p.plannerViews) view.requestRender();
      }
      return true;
    } catch (error) {
      if (pins.length) p.settings.columnPins = original;
      let restored = true;
      for (const row of applied.reverse()) {
        try {
          if (!await p.writePlannerFile(reverse(row), false)) restored = false;
        } catch { restored = false; }
      }
      if (!restored) new Notice("일부 변경을 복구하지 못했습니다. 관련 노트를 확인하세요.", 10000);
      if (error === conflict) return stale();
      throw error;
    }
  }
}
