import { DOUBLE_CLICK_CREATE_MS, DOUBLE_CLICK_CREATE_DISTANCE } from "./config.mjs";
import { plannerMenu, taskMenu } from "./menus.mjs";
import { GroupDrag } from "./week-drag.mjs";
import { finishTypedTask } from "./editor-shortcuts.mjs";
import { consume, getTimelineTasksContainer, getAllDayContainer, getPlannerRenderedBlockFromEvent, shouldOpenCustomContextMenu, plannerRoot, getAreaFromPlannerBlock, isEditableEventTarget, getPlannerBlockShell } from "./dom.mjs";

// One lifecycle per gesture. Pending and active phases share the same handlers.
const gestures = {
  create: ["updateTimelineCreatePreview", "finishTimelineCreatePreview"],
  marquee: ["updateTimelineMarquee", "finishTimelineMarquee"],
  "draft-resize": ["updateTimelineResizePreview"],
  resize: ["updateTimelineResizePreview", "finishTimelineResizePreview"],
  move: ["updateTimelineMovePreview", "finishTimelineMovePreview"],
  "all-day-reorder": ["updateAllDayReorderPreview", "finishAllDayReorder"],
};

export const interactionActions = {
  handlePlannerContextMenu(event) {
    if (this.suppressNextContextMenu) {
      this.suppressNextContextMenu = false;
      consume(event);
      return;
    }

    const block = getPlannerRenderedBlockFromEvent(event);
    if (!block) {
      const tasks = getTimelineTasksContainer(event.target);
      const view = tasks && this.ownTimelines.get(tasks);
      if (view && event.target === tasks) {
        consume(event);
        view.focusDate?.(tasks.dataset.date);
        const snap = Number(this.settings.timelineCreateSnapMinutes) || 10;
        const minute = (event.clientY - tasks.getBoundingClientRect().top) / view.zoom;
        const at = Math.round(minute / snap) * snap;
        const end = (view.profile?.end ?? 24) * 60;
        plannerMenu(view, event, at >= 0 && at + this.settings.defaultTaskMinutes <= end ? at : null);
      }
      return;
    }

    if (!this.ownBlocks.has(block) && !shouldOpenCustomContextMenu(event, block)) {
      return;
    }

    consume(event);

    if (this.settings.timelineInteractionGuides && event.altKey) {
      this.toggleTimelineBlockSelection(block);
      return;
    }

    this.openAreaContextMenu(event, block, getAreaFromPlannerBlock(block));
  },

  async handlePlannerDoubleClick(event) {
    const block = getPlannerRenderedBlockFromEvent(event);
    if (!block || event.target?.closest?.(".dpc-time-guide-handle, .dpc-time-edit-button")) {
      return;
    }

    consume(event);
    await this.revealPlannerBlockSource(block);
  },

  async handlePlannerKeyDown(event) {
    if (event.key === "Enter") return finishTypedTask(this, event);
    if (event.key === "Escape" && this.timelinePointerState) {
      consume(event);
      this.cancelTimelineGesture();
      return;
    }

    if (event.key !== "Delete" || this.timelinePointerState || event.repeat || isEditableEventTarget(event.target) ||
        !event.target?.closest?.(plannerRoot)) {
      return;
    }

    const blocks = this.getSelectedTimelineBlocks();
    if (blocks.length === 0) {
      return;
    }
    // Tab can land on another card or toolbar without changing selection.
    if (event.target.closest(".dpc-standalone") &&
        !blocks.some(block => getPlannerBlockShell(block) === event.target)) return;

    consume(event);
    await this.deletePlannerBlocks(blocks, true);
  },

  openAreaContextMenu(event, block, area) {
    taskMenu(this, event, block, area);
  },

  cancelTimelineGesture() {
    this.lastTimelineBackgroundClick = null;
    const state = this.timelinePointerState;
    if (!state) return;
    this.clearTimelinePointerState(state);
    if (state.previous) {
      this.setTimelineMultiSelection(state.previous.filter(block => block.isConnected));
      this.syncTimelineSelectionMode();
    } else if (state.selection) this.renderTimelineSelection();
  },

  handleTimelinePointerDown(event) {
    if (this.timelinePointerState || !(event.target instanceof Element)) {
      return;
    }

    if (event.target.closest(".dpc-time-guide-handle, .dpc-time-edit-button, .dpc-subtask-toggle, input, button, a")) {
      return;
    }

    const block = getPlannerRenderedBlockFromEvent(event);
    if (block) {
      this.lastTimelineBackgroundClick = null;
      if (event.button !== 0) {
        return;
      }

      consume(event);
      const entry = this.ownBlocks.get(block);
      const multi = event.altKey;
      const group = entry?.view.tools.group(entry);
      if (!multi && (entry?.item.nextEnd || group?.some(row => row.item.nextEnd))) {
        this.selectTimelineBlock(block);
      } else if (!multi && (entry?.view.lanes || group?.every(row => row.item.start !== null))) {
        this.timelinePointerState = new GroupDrag(entry, event, group);
      } else if (getAllDayContainer(block) && !(entry && multi)) {
        this.selectAllDayBlock(block);
        this.timelinePointerState = this.createAllDayReorderPointerState(block, event);
      } else {
        if (multi && (entry || this.settings.timelineInteractionGuides)) {
          this.toggleTimelineBlockSelection(block);
          return;
        }
        this.selectTimelineBlock(block);
        this.timelinePointerState = entry?.view.lanes ? null : this.createTimelineMovePointerState(block, event);
      }
      if (this.timelinePointerState) this.timelinePointerState.pointerId = event.pointerId;
      return;
    }

    const tasks = getTimelineTasksContainer(event.target);
    if (!tasks || event.target !== tasks) return;
    const view = this.ownTimelines.get(tasks);
    const create = this.settings.timelineDoubleClickCreate;
    if (!view && !create) return;
    view?.focusDate?.(tasks.dataset.date);

    consume(event);

    if (event.button !== 0) {
      this.lastTimelineBackgroundClick = null;
      this.clearPlannerSelection();
      this.focusTimelineElement(view?.contentEl);
      return;
    }

    const previous = this.getSelectedTimelineBlocks();
    this.clearAllDaySelection();
    const { clientX, clientY } = event;
    const time = performance.now();
    const prev = this.lastTimelineBackgroundClick;
    if (create && prev?.tasks === tasks && time - prev.time <= DOUBLE_CLICK_CREATE_MS &&
        Math.max(Math.abs(prev.clientX - clientX), Math.abs(prev.clientY - clientY)) <= DOUBLE_CLICK_CREATE_DISTANCE) {
      this.lastTimelineBackgroundClick = null;
      this.startTimelineCreatePreview(tasks, event);
    } else {
      this.lastTimelineBackgroundClick = create ? { tasks, clientX, clientY, time } : null;
      const rect = tasks.getBoundingClientRect();
      this.timelinePointerState = {
        tasks, pointerId: event.pointerId, mode: "marquee-pending",
        originX: clientX - rect.left, originY: clientY - rect.top,
      };
    }
    this.timelinePointerState.previous = previous;
  },

  handleTimelinePointerMove(event) {
    const state = this.timelinePointerState;
    if (!state || (state.pointerId != null && state.pointerId !== event.pointerId)) return;
    consume(event);
    if (state.group) return state.update(event);
    const [update] = gestures[state.mode.replace(/-pending$/, "")];
    this[update](event);
  },

  async handleTimelinePointerUp(event) {
    const state = this.timelinePointerState;
    if (!state) {
      if (event.type !== "pointerup" || event.button !== 2 || event.altKey) return;
      const block = getPlannerRenderedBlockFromEvent(event);
      if (block && !this.ownBlocks.has(block) && shouldOpenCustomContextMenu(event, block)) {
        consume(event);
        this.suppressNextContextMenu = true;
        this.openAreaContextMenu(event, block, getAreaFromPlannerBlock(block));
      }
      return;
    }
    if (state.pointerId != null && state.pointerId !== event.pointerId) return;
    if (event.type === "pointercancel") {
      this.cancelTimelineGesture();
      return;
    }
    // A final pointermove is not guaranteed, even on a short drag.
    this.handleTimelinePointerMove(event);
    this.releaseTimelinePointer();
    if (state.group) return state.finish();
    const [, finish] = gestures[state.mode.replace(/-pending$/, "")];
    if (finish) return this[finish](state, event);
  },
};
