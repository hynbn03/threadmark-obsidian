import { Notice } from "obsidian";
import { UNCATEGORIZED_AREA } from "./config.mjs";
import { missingDailyDate } from "./source.mjs";
import { PlannedTaskModal } from "./dialogs.mjs";
import { defaultArea, initialArea, timelineArea } from "./area-defaults.mjs";
import { normalizeAreaKey, applyAreaStyle } from "./areas.mjs";
import { ensureTimelineLayer } from "./dom.mjs";
import { normalizeRenderedText } from "./text.mjs";
import { parseTimeRangeToMinutes, formatMinutes, formatTimeRange, minutesToTimelineY } from "./time.mjs";

export const draftActions = {
  startTimelineCreatePreview(tasks, event) {
    this.clearTimedSelection();
    this.clearTimelineDraftPreview();
    const layer = ensureTimelineLayer(tasks);
    const geometry = this.getTimelineGeometry(tasks);
    const { timelineCreateSnapMinutes: snap, defaultTaskMinutes } = this.settings;
    const view = this.ownTimelines.get(tasks);
    const from = (view?.profile?.start ?? 0) * 60;
    const until = (view?.profile?.end ?? 24) * 60;
    const duration = Math.min(defaultTaskMinutes, until - from);
    const startMinutes = Math.max(from, Math.min(this.getPointerMinutes(tasks, event, snap), until - duration));
    if (duration < defaultTaskMinutes) new Notice("기본 소요 시간이 표시 범위보다 길어 미리보기를 범위에 맞췄습니다.");
    const inferred = view
      ? timelineArea(this, this.settings.areaFromHeading && view.dailyPath(view.date, true))
      : defaultArea(this, this.getActiveMarkdownEditor());
    const draft = this.createTimelineDraftPreview({
      area: initialArea(this, inferred), pointerX: event.clientX, tasks, geometry, layer,
      startMinutes, endMinutes: startMinutes + duration,
    });
    this.timelinePointerState = { draft, mode: "create", pointerId: event.pointerId, startClientY: event.clientY };
    this.renderTimelineDraftPreview(draft);
  },

  updateTimelineCreatePreview(event) {
    const state = this.timelinePointerState;
    const { draft } = state;
    if (!state.dragStarted && Math.abs(event.clientY - state.startClientY) <= 5) return;
    state.dragStarted = true;
    const at = this.getPointerMinutes(draft.tasks, event, this.settings.timelineCreateSnapMinutes);
    const until = (this.ownTimelines.get(draft.tasks)?.profile?.end ?? 24) * 60;
    const end = Math.min(until, Math.max(at, draft.startMinutes + this.settings.timelineMinBlockMinutes));
    if (draft.endMinutes === end) return;
    draft.endMinutes = end;
    this.renderTimelineDraftPreview(draft);
  },

  finishTimelineCreatePreview({ draft }) {
    const { startMinutes, endMinutes, tasks } = draft;
    const view = this.ownTimelines.get(tasks);
    if (view) return view.createTask(draft);

    const editor = this.getActiveMarkdownEditor();
    if (!editor) {
      this.clearTimelineDraftPreview(draft);
      new Notice("task를 추가할 Daily Note 편집기를 먼저 열어주세요.");
      return;
    }

    const date = this.getActiveDailyDate();
    if (!date) {
      this.clearTimelineDraftPreview(draft);
      new Notice(missingDailyDate);
      return;
    }

    this.timelineDraftPreview = draft;
    new PlannedTaskModal(this.app, this, editor, date, {
      area: draft.area,
      onClose: ({ submitted }) => {
        if (!submitted) {
          this.clearTimelineDraftPreview(draft);
        }
      },
      onPreviewChange: (data) => this.updateTimelineDraftFromModal(draft, data),
      onInserted: (data) => {
        this.pendingCreatedTaskSelection = {
          area: normalizeAreaKey(data.area),
          timeRange: data.timeRange,
          title: normalizeRenderedText(data.title),
        };
        window.setTimeout(() => this.clearTimelineDraftPreview(draft), 1800);
      },
      insertMode: "auto-time",
      timeRange: formatTimeRange(startMinutes, endMinutes),
      withTime: true,
    }).open();
  },

  createTimelineDraftPreview(options) {
    const { layer, area, title = "새 task" } = options;
    const wrapper = layer.createDiv({ cls: "dpc-draft-selection" });
    const preview = wrapper.createDiv({ cls: "dpc-create-preview dpc-draft-preview" });
    const meta = preview.createDiv({ cls: "dpc-draft-meta" });
    const areaBadge = meta.createDiv({ cls: "dpc-area-badge", text: area });
    const range = meta.createDiv({ cls: "dpc-create-preview-range" });
    const titleEl = preview.createDiv({ cls: "dpc-draft-title", text: title });
    const draft = { ...options, areaBadge, preview, range, title, titleEl, wrapper };
    this.attachTimeGuides(draft, wrapper);
    applyAreaStyle(this, draft.area, [draft.wrapper, draft.preview]);
    return draft;
  },

  renderTimelineDraftPreview(draft) {
    const top = minutesToTimelineY(draft.startMinutes, draft.geometry);
    const bottom = minutesToTimelineY(draft.endMinutes, draft.geometry);
    draft.preview.style.top = `${top}px`;
    draft.preview.style.height = `${Math.max(8, bottom - top)}px`;
    draft.range.textContent = formatTimeRange(draft.startMinutes, draft.endMinutes);
    draft.titleEl.textContent = draft.title || "새 task";
    draft.areaBadge.textContent = draft.area || UNCATEGORIZED_AREA;
    const view = this.ownTimelines.get(draft.tasks);
    const drop = view?.preview({ id: "draft" }, draft.startMinutes, draft.endMinutes, draft.pointerX);
    if (drop) {
      draft.preview.style.left = drop.left + 2 + "px";
      draft.preview.style.width = Math.max(0, drop.width - 4) + "px";
      draft.preview.style.right = "auto";
      draft.preview.classList.toggle("dpc-short", bottom - top < 72);
    }
    this.positionTimeGuides(draft, draft.startMinutes, draft.endMinutes, top, bottom, drop?.left ?? 28, 80);
  },

  updateTimelineDraftFromModal(draft, data) {
    if (!draft?.wrapper?.isConnected) {
      return;
    }

    draft.area = data.area || draft.area || UNCATEGORIZED_AREA;
    draft.title = data.title || "새 task";
    const timeRange = parseTimeRangeToMinutes(data.timeRange);
    if (timeRange) {
      draft.startMinutes = timeRange.start;
      draft.endMinutes = Math.max(timeRange.end, timeRange.start + 5);
    }
    applyAreaStyle(this, draft.area, [draft.wrapper, draft.preview]);
    this.renderTimelineDraftPreview(draft);
  },

  clearTimelineDraftPreview(draft = this.timelineDraftPreview) {
    if (!draft) {
      return;
    }
    draft.wrapper?.remove();
    if (this.timelineDraftPreview === draft) {
      this.timelineDraftPreview = null;
    }
  },

  showTimelineCursorGuide(tasks, event, snapMinutes) {
    if (!this.settings.timelineInteractionGuides) {
      return;
    }

    const layer = ensureTimelineLayer(tasks);
    const oldGuide = layer.querySelector(".dpc-idle-cursor-guide");
    oldGuide?.remove();
    const geometry = this.getTimelineGeometry(tasks);
    const minutes = this.getPointerMinutes(tasks, event, snapMinutes);
    const guide = layer.createDiv({ cls: "dpc-time-guide dpc-idle-cursor-guide" });
    this.positionGuideLine(guide, minutesToTimelineY(minutes, geometry), formatMinutes(minutes));
    window.setTimeout(() => guide.remove(), 900);
  },
};
