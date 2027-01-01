import { MarkdownView, Notice } from "obsidian";
import { consume, rangesOverlap, getPlannerBlockTimeRange, getPlannerBlockShell } from "./dom.mjs";
import { blockedInsertion, canExtract, canInsertMarkdown, getPlannerListParent, hasPlannerHeadingBetween, subtreeEnd, getIndentWidth } from "./source.mjs";
import { clampMinutes, formatMinutes, formatTimeRange, replaceOrPrependTimeRange, resizeLimits, snapMinutesValue, snapDeltaMinutesValue, shiftTimeRange, minutesToTimelineY, timelineYToMinutes, inferTimelineZoomLevel } from "./time.mjs";

function gridDeltaY(state, event) {
  const gridTop = (state.selection ?? state.draft).tasks.getBoundingClientRect().top ?? 0;
  return event.clientY - state.startClientY + (state.startGridTop ?? gridTop) - gridTop;
}

// The preview follows key repeats, but only confirmation writes a history entry.
function keyboardHandle(plugin, entry, target, handle, boundary) {
  const startSide = boundary === "start";
  const { tools } = entry.view;
  handle.setAttribute("role", "slider");
  handle.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown ArrowLeft ArrowRight Home End Enter Escape");
  handle.title = startSide ? "시작 시간 조절" : "끝 시간 조절";
  handle.addEventListener("blur", () => {
    if (plugin.timelineSelection === target && !plugin.timelinePointerState) plugin.renderTimelineSelection();
  });
  handle.addEventListener("keydown", event => {
    if (plugin.timelineSelection !== target || plugin.timelinePointerState || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const { key } = event;
    const value = Number(handle.value);
    if (key === "Escape" || key === "Enter" || key === " ") {
      consume(event);
      const start = startSide ? value : target.startMinutes;
      const end = startSide ? target.endMinutes : value;
      plugin.focusTimelineElement(entry.shell);
      if (key !== "Escape" && (start !== target.startMinutes || end !== target.endMinutes)) {
        tools.changeTime(entry, start, end);
      }
      return;
    }
    const step = Number(plugin.settings.timelineResizeSnapMinutes) || 5;
    const delta = { ArrowUp: -step, ArrowDown: step, ArrowLeft: -step, ArrowRight: step, Home: -1440, End: 1440 }[key];
    if (!delta) return;
    consume(event);
    const next = Math.max(Number(handle.getAttribute("aria-valuemin")), Math.min(Number(handle.getAttribute("aria-valuemax")), value + delta));
    plugin.renderTimelineSelection(startSide ? next : target.startMinutes, startSide ? target.endMinutes : next);
    handle.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });
}

export const dragActions = {
  attachTimeGuides(target, container, edit) {
    const boundaryGuide = (boundary, label) => {
      const guide = container.createDiv({ cls: `dpc-time-guide dpc-boundary-guide dpc-boundary-${boundary}` });
      const handle = guide.createEl("button", {
        cls: "dpc-time-guide-handle", attr: { "aria-label": label, type: "button" },
      });
      const entry = edit && this.ownBlocks.get(target.block);
      if (entry) keyboardHandle(this, entry, target, handle, boundary);
      guide.createDiv({ cls: "dpc-time-guide-label" });
      handle.addEventListener("pointerdown", event => {
        if (this.timelinePointerState || event.button !== 0 ||
            (edit ? this.timelineSelection !== target : !container.isConnected)) return;
        consume(event);
        if (event.isTrusted) handle.setPointerCapture?.(event.pointerId);
        this.timelinePointerState = {
          pointerId: event.pointerId, boundary, startClientY: event.clientY,
          startGridTop: target.tasks.getBoundingClientRect().top,
          startStart: target.startMinutes, startEnd: target.endMinutes,
          ...(edit ? { mode: "resize", selection: target } : { mode: "draft-resize", draft: target }),
        };
      });
      return guide;
    };
    target.startGuide = boundaryGuide("start", "시작 시간 조절");
    target.endGuide = boundaryGuide("end", "끝 시간 조절");
    const button = target.editButton = container.createEl("button", {
      cls: "dpc-time-edit-button", text: "속성", attr: { type: "button" },
    });
    if (edit) {
      button.addEventListener("pointerdown", consume);
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        edit();
      });
    } else {
      button.disabled = true;
      button.classList.add("is-disabled");
    }
  },

  positionTimeGuides(target, start, end, top, bottom, left, editLeft) {
    const offset = px => typeof left === "string" ? `max(0px, ${left} - ${px}px)` : Math.max(0, left - px) + "px";
    const place = (guide, axis, y, minutes) => {
      const label = formatMinutes(minutes);
      this.positionGuideLine(guide, y, label);
      if (axis) this.positionGuideLine(axis, y, label);
      guide.querySelector(".dpc-time-guide-label").style.left = offset(48);
      const handle = guide.querySelector(".dpc-time-guide-handle");
      handle.style.left = offset(38);
      if (handle.getAttribute("role") === "slider") {
        const [min, max] = resizeLimits(guide === target.startGuide ? "start" : "end",
          target.startMinutes, target.endMinutes, Math.max(5, Number(this.settings.timelineResizeSnapMinutes) || 5),
          this.ownTimelines.get(target.tasks)?.profile);
        handle.setAttribute("aria-valuemin", String(min));
        handle.setAttribute("aria-valuemax", String(max));
        if (handle.value !== String(minutes)) {
          handle.value = String(minutes);
          handle.setAttribute("aria-valuenow", handle.value);
          handle.setAttribute("aria-valuetext", label);
        }
      }
    };
    place(target.startGuide, target.axisLabels?.firstElementChild, top, start);
    place(target.endGuide, target.axisLabels?.lastElementChild, bottom, end);
    target.editButton.style.top = Math.max(0, top - 2) + "px";
    target.editButton.style.left = typeof editLeft === "string" ? editLeft : Math.max(0, editLeft) + "px";
  },

  renderTimelineSelection(nextStart, nextEnd, nextLeft, nextWidth) {
    const selection = this.timelineSelection;
    if (!selection) {
      return;
    }

    const start = nextStart ?? selection.startMinutes;
    const end = nextEnd ?? selection.endMinutes;
    // Owned cards and guides share a containing grid. Reuse its percentages
    // instead of forcing layout after writing the new card positions.
    const relative = nextLeft == null && nextWidth == null && this.ownBlocks.has(selection.block);
    const shellRect = !relative && selection.shell.getBoundingClientRect();
    const tasksRect = !relative && selection.tasks.getBoundingClientRect();
    const left = relative ? selection.shell.style.left : Math.max(0, shellRect.left - tasksRect.left);
    const width = relative ? `max(24px, ${selection.shell.style.width})` : Math.max(24, shellRect.width);
    const originalTop = minutesToTimelineY(selection.startMinutes, selection.geometry);
    const originalBottom = minutesToTimelineY(selection.endMinutes, selection.geometry);
    const previewTop = minutesToTimelineY(start, selection.geometry);
    const previewBottom = minutesToTimelineY(end, selection.geometry);

    [selection.original, selection.preview].forEach((el) => {
      el.style.left = relative ? left : `${el === selection.preview ? nextLeft ?? left : left}px`;
      el.style.width = relative ? width : `${el === selection.preview ? nextWidth ?? width : width}px`;
      el.style.right = "auto";
    });

    selection.original.style.top = `${originalTop}px`;
    selection.original.style.height = `${Math.max(6, originalBottom - originalTop)}px`;
    selection.preview.style.top = `${previewTop}px`;
    selection.preview.style.height = `${Math.max(6, previewBottom - previewTop)}px`;
    selection.preview.textContent =
      start === selection.startMinutes && end === selection.endMinutes && nextLeft === undefined
        ? ""
        : formatTimeRange(start, end);

    const guideLeft = nextLeft ?? left;
    this.positionTimeGuides(selection, start, end, previewTop, previewBottom, guideLeft,
      relative ? `max(0px, min(100% - 48px, ${left} + ${width} + 6px))`
        : Math.min(tasksRect.width - 48, guideLeft + (nextWidth ?? width) + 6));
  },

  updateTimelineResizePreview(event) {
    const state = this.timelinePointerState;
    const { draft, selection, startStart, startEnd, boundary } = state;
    const snap = this.settings.timelineResizeSnapMinutes;
    const profile = this.ownTimelines.get((draft ?? selection).tasks)?.profile;
    const [min, max] = resizeLimits(boundary, startStart, startEnd, draft ? 5 : Math.max(5, Number(snap) || 5), profile);
    const base = boundary === "start" ? startStart : startEnd;
    const zoom = (draft ?? selection).geometry.zoomLevel;
    const at = Math.max(min, Math.min(max, clampMinutes(base + snapDeltaMinutesValue(gridDeltaY(state, event) / zoom, snap))));
    state.nextStart = boundary === "start" ? at : startStart;
    state.nextEnd = boundary === "end" ? at : startEnd;
    if (!draft) return this.renderTimelineSelection(state.nextStart, state.nextEnd);
    draft.startMinutes = state.nextStart;
    draft.endMinutes = state.nextEnd;
    this.renderTimelineDraftPreview(draft);
  },

  async finishTimelineResizePreview({ selection, nextStart, nextEnd }) {
    if ((nextStart !== selection.startMinutes || nextEnd !== selection.endMinutes) &&
        await this.updatePlannerBlockTime(selection.block, nextStart, nextEnd)) {
      selection.startMinutes = nextStart;
      selection.endMinutes = nextEnd;
      this.schedulePlannerTimelineRefresh();
    }
    this.renderTimelineSelection();
  },

  updateTimelineMovePreview(event) {
    const state = this.timelinePointerState;
    const owned = this.ownBlocks.get(state.selection.block);
    const canMove = owned ? this.settings.layoutMode === "manual" : this.settings.timelineHorizontalReorder;
    const horizontal = canMove ? event.clientX - state.startClientX : 0;
    const vertical = gridDeltaY(state, event);
    if (state.mode === "move-pending") {
      if (Math.hypot(horizontal, vertical) < 5) return;
      state.mode = "move";
      document.body.classList.add("dpc-timeline-dragging");
    }
    const delta = snapDeltaMinutesValue(vertical / state.geometry.zoomLevel, Number(this.settings.timelineResizeSnapMinutes) || 5);
    const { start, end } = shiftTimeRange(state.startStart, state.startEnd, delta);
    const across = Math.abs(horizontal) >= 5;
    const x = across || (owned && !canMove) ? event.clientX : undefined;
    if (owned && state.nextStart === start && state.pointerX === x && state.drop) return;
    state.pointerX = x;
    state.nextStart = start;
    state.nextEnd = end;
    state.drop = owned ? owned.view.preview(owned.item, start, end, x)
      : across ? this.getTimelineHorizontalDrop(state, x, start, end) : null;
    this.renderTimelineSelection(start, end, state.drop?.left, state.drop?.width);
  },

  async finishTimelineMovePreview(state) {
    document.body.classList.remove("dpc-timeline-dragging");
    const { selection, nextStart, nextEnd, drop } = state;
    if (state.mode !== "move") return this.renderTimelineSelection();
    const changed = nextStart !== state.startStart || nextEnd !== state.startEnd;
    const owned = this.ownBlocks.get(selection.block);
    if (owned) {
      const pins = owned.view.laneChanges(owned.item, drop);
      const ok = changed
        ? await this.updatePlannerBlockTime(selection.block, nextStart, nextEnd, pins)
        : await this.history.commit([], "열 변경", { pins });
      if (!ok) return this.renderTimelineSelection();
      if (drop?.anchor) owned.view.anchor = drop.anchor;
      return owned.view.requestRender();
    }
    const range = changed && formatTimeRange(nextStart, nextEnd);
    const result = (range || drop) && await this.writeDrop(selection.block, drop, range);
    if (!result) return this.renderTimelineSelection();
    selection.startMinutes = nextStart;
    selection.endMinutes = nextEnd;
    this.renderTimelineSelection(undefined, undefined, result === "reordered" ? drop.left : undefined);
    this.requestPlannerTimelineRefreshBurst();
  },

  // Resolve both ends against the same snapshots. A vertical move is still
  // valid when a horizontal reorder is impossible across files.
  async writeDrop(block, drop, range, pins) {
    const options = { scanVault: true, snapshots: new Map() };
    const source = await this.resolvePlannerBlockSource(block, options);
    if (!source) {
      new Notice("카드의 원문을 확정할 수 없어 이동하지 않았습니다.");
      return false;
    }
    const line = range ? replaceOrPrependTimeRange(source.originalLine, range) : source.originalLine;
    if (drop) {
      const target = await this.resolvePlannerBlockSource(drop.block, options);
      if (target?.file.path === source.file.path) {
        if (await this.moveTaskBlockWithinFile(source, target, drop.before, line)) return "reordered";
      } else if (!range) new Notice("원문이 확인된 같은 파일의 작업끼리만 순서를 바꿀 수 있습니다.");
    }
    return !!range && this.replacePlannerLine(source, line, pins);
  },

  updatePlannerBlockTime(block, start, end, pins) {
    return this.writeDrop(block, null, formatTimeRange(start, end), pins);
  },

  getTimelineHorizontalDrop({ selection, startStart, startEnd }, x, start, end) {
    const { tasks, shell } = selection;
    const source = shell.getBoundingClientRect();
    const sameTime = start === startStart && end === startEnd;
    if (sameTime && x >= source.left && x <= source.right) return null;

    let best;
    for (const block of tasks.querySelectorAll(".rendered-markdown")) {
      const other = getPlannerBlockShell(block);
      if (other === shell) continue;
      const range = getPlannerBlockTimeRange(block) || this.getPlannerBlockTimeRangeFromGeometry(block, tasks);
      if (!range || !rangesOverlap(start, end, range.start, range.end)) continue;
      const { left, top, width } = other.getBoundingClientRect();
      const center = left + width / 2;
      const distance = Math.abs(x - center);
      if (!best || distance < best.distance || (distance === best.distance &&
          (left < best.left || (left === best.left && top < best.top)))) {
        best = { block, distance, left, top, before: sameTime ? left < source.left : x < center };
      }
    }
    if (!best) return null;
    return { block: best.block, before: best.before, left: Math.max(0, best.left - tasks.getBoundingClientRect().left) };
  },

  async moveTaskBlockWithinFile(source, target, before, replacement = source.originalLine) {
    if (source.file.path !== target.file.path || source.snapshot !== target.snapshot) {
      return false;
    }
    const { lines, taskLines } = source.snapshot;
    if (!taskLines.has(source.line) || !taskLines.has(target.line) || source.line === target.line) {
      return false;
    }
    if (
        getIndentWidth(source.originalLine) !== getIndentWidth(target.originalLine) ||
        getPlannerListParent(lines, source.line) !== getPlannerListParent(lines, target.line) ||
        hasPlannerHeadingBetween(lines, source.line, target.line)
    ) {
      new Notice("같은 목록의 동급 작업끼리만 순서를 바꿀 수 있습니다.");
      return false;
    }
    return this.updatePlannerFile(source.file, source.snapshot, (nextLines) => {
      const end = subtreeEnd(lines, source.line);
      let index = before ? target.line : subtreeEnd(lines, target.line);
      if (!canExtract(lines, source.line, end) || (!before && !canInsertMarkdown(lines, index))) {
        new Notice(blockedInsertion);
        return null;
      }
      // Keep loose-list separators between siblings, not at the head or tail of the list.
      let from = source.line, to = end;
      if (index > end) {
        while (to < index && !lines[to].trim()) to++;
      } else {
        while (from > index && !lines[from - 1].trim()) from--;
      }
      if (index >= from && index <= to) {
        if (replacement === source.originalLine) {
          return null;
        }
        nextLines[source.line] = replacement;
        return nextLines;
      }
      const moved = lines.slice(source.line, end);
      moved[0] = replacement;
      const gap = from < source.line ? lines.slice(from, source.line) : lines.slice(end, to);
      nextLines.splice(from, to - from);
      if (index > to) index -= to - from;
      nextLines.splice(index, 0, ...(before ? moved.concat(gap) : gap.concat(moved)));
      return nextLines;
    });
  },

  getPointerMinutes(tasks, event, snapMinutes) {
    const geometry = this.getTimelineGeometry(tasks);
    const rect = tasks.getBoundingClientRect();
    const rawY = event.clientY - rect.top;
    const minutes = timelineYToMinutes(rawY, geometry);
    return snapMinutesValue(minutes, Number(snapMinutes) || 5);
  },

  getTimelineGeometry(tasks) {
    const view = this.ownTimelines.get(tasks);
    if (view) return { startHour: 0, startMinutes: 0, zoomLevel: view.zoom };
    const dayPlannerSettings = this.getDayPlannerSettings();
    const hour = Number(dayPlannerSettings?.startHour ?? this.settings.timelineStartHour);
    const startHour = Number.isInteger(hour) && hour >= 0 && hour < 24 ? hour : 6;
    const zoomLevel =
      Number(dayPlannerSettings?.zoomLevel) ||
      inferTimelineZoomLevel(tasks, startHour) ||
      2;

    return {
      startHour,
      startMinutes: startHour * 60,
      zoomLevel,
    };
  },

  getActiveMarkdownEditor() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    return view?.editor || null;
  },

  positionGuideLine(guide, top, label) {
    guide.style.top = `${Math.max(0, top)}px`;
    const labelEl = guide.querySelector(".dpc-time-guide-label") || guide.createDiv({ cls: "dpc-time-guide-label" });
    labelEl.textContent = label;
  },

  clearTimelinePointerState(state = this.timelinePointerState) {
    if (!state || state !== this.timelinePointerState) return;
    if (state.group) state.dispose();
    else if (state.mode === "create") this.clearTimelineDraftPreview(state.draft);
    else if (state.mode === "draft-resize") {
      state.draft.startMinutes = state.startStart;
      state.draft.endMinutes = state.startEnd;
      this.renderTimelineDraftPreview(state.draft);
    } else if (state.mode === "all-day-reorder") this.clearDayDrag(state);
    else if (state.mode === "move") document.body.classList.remove("dpc-timeline-dragging");
    state.box?.remove();
    this.releaseTimelinePointer();
  },

  releaseTimelinePointer() {
    this.timelinePointerState?.stopScroll?.();
    this.timelinePointerState = null;
    for (const view of this.plannerViews) view.resumeRender();
  },

  clearTimelineSelection() {
    if (!this.timelineSelection) {
      return;
    }

    this.timelineSelection.shell?.classList.remove("dpc-time-block-selected");
    this.timelineSelection.selection?.remove();
    this.timelineSelection.axisLabels?.remove();
    this.timelineSelection = null;
  },

  clearTimelineMultiSelection() {
    this.timelineSelectedBlocks?.forEach((shell) => {
      shell.classList?.remove("dpc-time-block-multi-selected");
    });
    this.timelineSelectedBlocks = new Set();
  },
};
