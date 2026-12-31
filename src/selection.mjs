import { getTimelineTasksContainer, getAllDayContainer, getAllDayDropTarget, ensureTimelineLayer, measureTimelineBlocks, rectsIntersect, getPlannerBlockTimeRange, getPlannerBlockShell } from "./dom.mjs";
import { clampMinutes, timelineYToMinutes } from "./time.mjs";

export const selectionActions = {
  updateTimelineMarquee(event) {
    const state = this.timelinePointerState;
    const { tasks, originX, originY } = state;
    const view = this.ownTimelines.get(tasks);
    const rect = tasks.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    if (!state.box && Math.hypot(x - originX, y - originY) < 6) return;

    // Use the pressed lane's coordinates even when the week scrolls sideways.
    const { clientLeft, clientTop } = tasks;
    const area = {
      left: Math.max(view?.grid ? -Infinity : 0, Math.min(originX, x)), right: Math.max(originX, x),
      top: Math.max(0, Math.min(originY, y)), bottom: Math.max(originY, y),
    };
    // Standalone renders wait for pointer release; legacy views can change mid-drag.
    if (!view || !state.boxes || rect.width !== state.width || rect.height !== state.height) {
      state.boxes = measureTimelineBlocks(view?.grid ?? tasks, rect);
      state.width = rect.width;
      state.height = rect.height;
    }
    if (!state.box) {
      this.lastTimelineBackgroundClick = null;
      state.mode = "marquee";
      state.box = ensureTimelineLayer(tasks).createDiv({ cls: "dpc-marquee-box" });
      this.clearTimedSelection();
      if (view) {
        state.counter = state.box.createSpan({ cls: "dpc-count", text: "0" });
        const scroll = () => this.updateTimelineMarquee(state.point);
        view.scroller.addEventListener("scroll", scroll);
        state.stopScroll = () => view.scroller.removeEventListener("scroll", scroll);
      }
    }
    state.point = { clientX: event.clientX, clientY: event.clientY };
    Object.assign(state.box.style, {
      left: area.left - clientLeft + "px", top: area.top - clientTop + "px",
      width: area.right - area.left + "px", height: area.bottom - area.top + "px",
    });
    const hits = state.boxes.filter(box => rectsIntersect(area, box));
    const selected = this.timelineSelectedBlocks;
    // Swapping in the action toolbar can move the grid beneath the pointer.
    if (state.counter) {
      const badge = state.counter;
      badge.hidden = !hits.length || area.right - area.left < 44 || area.bottom - area.top < 25;
      badge.style.top = y < originY ? "3px" : "calc(100% - 20px)";
      badge.style.left = x < originX ? "3px" : "calc(100% - 40px)";
      if (hits.length !== selected.size) badge.firstChild.data = String(hits.length);
    }
    if (hits.length !== selected.size || hits.some(box => !selected.has(box.shell))) {
      this.paintSelection(new Set(hits.map(box => box.shell)));
    }
  },

  finishTimelineMarquee({ box, tasks }, event) {
    if (box) {
      box.remove();
      this.focusTimelineElement(this.timelineSelectedBlocks.values().next().value);
      this.syncTimelineSelectionMode();
    } else {
      this.clearTimedSelection();
      this.showTimelineCursorGuide(tasks, event, this.settings.timelineCreateSnapMinutes);
    }
    // Pointerdown prevents native focus changes. Release the old card's shortcuts too.
    if (!this.timelineSelectedBlocks.size) this.focusTimelineElement(this.ownTimelines.get(tasks)?.contentEl);
  },

  toggleTimelineBlockSelection(block, keyboard = false) {
    const shell = getPlannerBlockShell(block);
    const view = this.ownBlocks.get(block)?.view;
    const selected = new Set([...this.timelineSelectedBlocks, this.allDaySelectedShell]
      .filter(el => el?.isConnected && (!view || view.contentEl.contains(el))));
    if (!selected.delete(shell)) selected.add(shell);
    this.markSelection(selected, shell);
    this.syncTimelineSelectionMode();
    if (!selected.size && !keyboard) this.focusTimelineElement(view?.contentEl);
  },

  selectPlannerCard(block) {
    if (this.ownBlocks.get(block)?.item.start === null) this.selectAllDayBlock(block);
    else this.selectTimelineBlock(block);
  },

  selectTimelineBlock(block) {
    this.clearAllDaySelection();
    if (this.timelineSelection?.block === block) return this.focusTimelineElement(this.timelineSelection.shell);
    this.showBlockTimeGuides(block);
  },

  selectAllDayBlock(block) {
    this.clearPlannerSelection();

    const shell = getPlannerBlockShell(block);
    shell.classList.add("dpc-all-day-selected");
    this.allDaySelectedShell = shell;
    this.focusTimelineElement(shell);
    const entry = this.ownBlocks.get(block);
    if (entry) entry.view.tools.showActions(entry);
  },

  clearPlannerSelection() {
    this.clearTimedSelection();
    this.clearAllDaySelection();
  },

  clearTimedSelection() {
    this.clearTimelineSelection();
    this.clearTimelineMultiSelection();
  },

  clearAllDaySelection() {
    this.allDaySelectedShell?.classList?.remove("dpc-all-day-selected");
    this.allDaySelectedShell = null;
  },

  createAllDayReorderPointerState(block, event) {
    const container = getAllDayContainer(block);
    const shell = getPlannerBlockShell(block);
    return container && shell ? {
      block, container, shell, mode: "all-day-reorder-pending", startClientY: event.clientY,
    } : null;
  },

  updateAllDayReorderPreview(event) {
    const state = this.timelinePointerState;
    const { shell, container, drop } = state;
    if (state.mode === "all-day-reorder-pending") {
      if (Math.abs(event.clientY - state.startClientY) < 5) return;
      state.mode = "all-day-reorder";
      shell.classList.add("dpc-all-day-dragging");
      shell.ownerDocument.body.classList.add("dpc-all-day-card-dragging");
    }
    const next = getAllDayDropTarget(container, event.clientY, shell);
    if (drop?.targetShell === next?.targetShell && drop?.before === next?.before) return;
    drop?.targetShell?.classList.remove("dpc-all-day-drop-before", "dpc-all-day-drop-after");
    next?.targetShell?.classList.add(next.before ? "dpc-all-day-drop-before" : "dpc-all-day-drop-after");
    state.drop = next;
  },

  clearDayDrag({ shell, drop }) {
    shell.classList.remove("dpc-all-day-dragging");
    shell.ownerDocument.body.classList.remove("dpc-all-day-card-dragging");
    drop?.targetShell?.classList.remove("dpc-all-day-drop-before", "dpc-all-day-drop-after");
  },

  async finishAllDayReorder(state) {
    this.clearDayDrag(state);
    if (state.drop && await this.reorderAllDayBlock(state.block, state.drop)) this.requestPlannerTimelineRefreshBurst();
  },

  async reorderAllDayBlock(block, { targetShell, before }) {
    if (!targetShell) return false;
    const target = targetShell.querySelector(".rendered-markdown") || targetShell;
    return await this.writeDrop(block, { block: target, before }) === "reordered";
  },

  createTimelineMovePointerState(block, event) {
    const selection = this.timelineSelection;
    if (selection?.shell !== getPlannerBlockShell(block)) return null;
    return {
      block, selection, geometry: selection.geometry, mode: "move-pending",
      startClientX: event.clientX, startClientY: event.clientY,
      startGridTop: selection.tasks.getBoundingClientRect().top,
      startEnd: selection.endMinutes, startStart: selection.startMinutes,
    };
  },

  markSelection(next, preferred) {
    this.clearAllDaySelection();
    this.clearTimelineSelection();
    this.paintSelection(next);
    this.focusTimelineElement(next.has(preferred) ? preferred : next.values().next().value);
  },

  paintSelection(next) {
    const previous = this.timelineSelectedBlocks;
    const cls = "dpc-time-block-multi-selected";
    for (const el of previous) if (!next.has(el)) el.classList.remove(cls);
    for (const el of next) if (!previous.has(el)) el.classList.add(cls);
    this.timelineSelectedBlocks = next;
  },

  setTimelineMultiSelection(blocks) {
    this.markSelection(new Set(blocks.map(getPlannerBlockShell)));
    const entry = this.ownBlocks.get(blocks[0]);
    if (entry) entry.view.tools.showActions(entry);
  },

  syncTimelineSelectionMode() {
    const selected = this.timelineSelectedBlocks;
    const first = selected.values().next().value;
    if (!first) {
      for (const view of this.plannerViews) view.tools?.showActions(null);
      return;
    }
    const block = first.querySelector(".rendered-markdown") || first;
    const entry = this.ownBlocks.get(block);
    if (selected.size === 1) {
      if (entry?.item.start === null) this.selectAllDayBlock(block);
      else this.showBlockTimeGuides(block);
    } else if (entry) {
      const { tools } = entry.view;
      tools.showActions(selected.has(tools.target?.shell) ? tools.target : entry);
    }
  },

  showBlockTimeGuides(block) {
    const tasks = getTimelineTasksContainer(block);
    if (!tasks) return;
    const entry = this.ownBlocks.get(block);
    const timeRange = entry?.item || getPlannerBlockTimeRange(block) || this.getPlannerBlockTimeRangeFromGeometry(block, tasks);
    const shell = getPlannerBlockShell(block);
    this.markSelection(new Set([shell]));
    if (entry?.item.nextEnd) return entry.view.tools.showActions(entry);
    if (!timeRange) return;
    const layer = ensureTimelineLayer(tasks);
    const geometry = this.getTimelineGeometry(tasks);
    const selection = layer.createDiv({ cls: "dpc-selected-time-guides" });
    const original = selection.createDiv({ cls: "dpc-resize-original" });
    const preview = selection.createDiv({ cls: "dpc-resize-preview" });
    const axis = this.ownTimelines.get(tasks)?.axis;
    const axisLabels = axis?.createDiv({ cls: "dpc-week-boundaries" });
    if (axisLabels) {
      axisLabels.createDiv({ cls: "dpc-time-guide" });
      axisLabels.createDiv({ cls: "dpc-time-guide" });
    }


    shell.classList.add("dpc-time-block-selected");
    this.timelineSelection = {
      axisLabels, block, geometry, layer, original, preview, selection, shell, tasks,
      startMinutes: timeRange.start, endMinutes: timeRange.end,
    };
    this.attachTimeGuides(this.timelineSelection, selection, () => this.openPlannerBlockEditModal(block));
    this.renderTimelineSelection();
    if (entry) entry.view.tools.showActions(entry);
  },

  focusTimelineElement(element) {
    if (!(element instanceof HTMLElement)) {
      return;
    }
    if (!element.hasAttribute("tabindex")) {
      element.setAttribute("tabindex", "-1");
    }
    element.focus?.({ preventScroll: true });
  },

  getPlannerBlockTimeRangeFromGeometry(block, tasks) {
    const shell = getPlannerBlockShell(block);
    const blockRect = shell.getBoundingClientRect();
    const tasksRect = tasks.getBoundingClientRect();
    if (!blockRect.height) {
      return null;
    }

    const geometry = this.getTimelineGeometry(tasks);
    const start = timelineYToMinutes(blockRect.top - tasksRect.top, geometry);
    const end = timelineYToMinutes(blockRect.bottom - tasksRect.top, geometry);
    return {
      start: clampMinutes(Math.round(start)),
      end: clampMinutes(Math.round(end)),
    };
  },
};
