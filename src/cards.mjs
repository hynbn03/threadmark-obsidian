import { UNCATEGORIZED_AREA, TASK_LINE_PATTERN } from "./config.mjs";
import { normalizeAreaKey, applyAreaStyle } from "./areas.mjs";
import { legacyElements, labelControl, getAllDayContainer, ensureTimelineLayer, getPlannerBlockLine, getPlannerBlockSourcePathCandidates, getOriginalFirstLineText, getPlannerBlockShell } from "./dom.mjs";
import { normalizeRenderedText } from "./text.mjs";
import { normalizeDuplicateTitle, parsePlannerSummary } from "./tasks.mjs";
import { parseTimeRangeToMinutes, formatMinutes, minutesToTimelineY, nextIntervalMinute } from "./time.mjs";

// Render into the card's document, including detached Obsidian windows.
function renderSummary(firstLine, { area, time, dueDate, title }, item, settings) {
  const line = firstLine.createDiv({ cls: "dpc-clean-line" });
  if (item?.nextEnd) time = formatMinutes(item.start) + " - " + formatMinutes(item.end);
  const position = settings.timelineShowTimeInBlock && time && (settings.timelineTimePosition || "meta");
  const blockTime = () => line.createDiv({ cls: "dpc-card-block-time dpc-card-block-time-" + position, text: time });
  if (position === "top") blockTime();
  if (area || position === "meta" || dueDate) {
    const meta = line.createDiv({ cls: "dpc-card-meta" });
    if (area) meta.createSpan({ cls: "dpc-area-badge", text: area });
    if (position === "meta") {
      const [start, end] = time.split(" - ");
      const badge = meta.createSpan({ cls: "dpc-time-badge", text: start });
      if (end) badge.createSpan({ cls: "dpc-range-end", text: " - " + end });
    }
    if (dueDate) {
      const due = meta.createSpan({ cls: "dpc-due-badge" });
      due.title = "마감 " + dueDate;
      if (item?.start === null && item.date?.slice(0, 4) === dueDate.slice(0, 4)) {
        due.setAttribute("aria-label", due.title);
        due.createSpan({ text: "마감", cls: "dpc-due-label" });
        due.append(dueDate.slice(5).replace("-", "."));
      } else due.textContent = due.title;
    }
  }
  const name = line.createDiv({ cls: "dpc-card-title" });
  if (item?.nextEnd) name.createSpan({ cls: "dpc-overnight", text: item.sourceDate ? "전날부터" : "다음 날까지" });
  const inline = () => name.createSpan({ cls: "dpc-card-inline-time dpc-card-inline-time-" + position, text: time });
  if (position === "prefix") inline();
  name.append(title || area || "제목 없음");
  if (position === "suffix") inline();
  if (position === "bottom") blockTime();
  if (position === "edges") {
    const range = parseTimeRangeToMinutes(time);
    const edge = line.createDiv({ cls: "dpc-card-edge-time" });
    edge.createSpan({ cls: "dpc-card-edge-start", text: range ? formatMinutes(range.start) : time });
    edge.createSpan({ cls: "dpc-card-edge-end", text: range ? formatMinutes(range.end) : "" });
  }
}

export const cardsActions = {
  enhancePlannerBlocks() {
    if (!this.settings.addAllDaySubtaskToggle) {
      document
        .querySelectorAll(".dpc-subtask-toggle")
        .forEach((button) => button.remove());
    }

    const allDayBlocks = legacyElements(".unscheduled-task-container .rendered-markdown");

    if (this.settings.addAllDaySubtaskToggle) {
      allDayBlocks.forEach((block) => this.addAllDaySubtaskToggle(block));
    }

    this.resetDuplicateNestedAllDayBlocks(allDayBlocks);
    if (this.settings.hideDuplicateNestedAllDayTasks) {
      this.hideDuplicateNestedAllDayBlocks(allDayBlocks);
    }

    if (this.settings.polishTimeline) {
      this.enhanceCleanSummaries();
    } else {
      document.querySelectorAll(".dpc-clean-line").forEach((el) => el.remove());
      document
        .querySelectorAll(".rendered-markdown.dpc-cleaned")
        .forEach((el) => {
          el.classList.remove("dpc-cleaned");
          el.querySelector(".first-line-wrapper")?.removeAttribute("data-dpc-clean-source");
        });
    }

    this.renderTimelineAxisOverlays();
  },

  renderTimelineAxisOverlays(targets) {
    const value = Number(this.settings.timelineAxisMinorMinutes);
    const interval = Number.isInteger(value) && value >= 5 && value <= 60 ? value : 0;
    const timelines = targets ?? legacyElements(".tasks");
    timelines.forEach((tasks) => {
      const layer = ensureTimelineLayer(tasks);
      const geometry = this.getTimelineGeometry(tasks);
      const key = [interval, geometry.startMinutes, geometry.zoomLevel].join(":");
      if (layer.dataset.dpcAxisKey === key) return;
      layer.dataset.dpcAxisKey = key;
      layer.querySelectorAll(".dpc-axis-line, .dpc-axis-label").forEach((el) => el.remove());
      if (!interval) {
        return;
      }

      const endMinutes = 24 * 60;
      for (
        let minutes = nextIntervalMinute(geometry.startMinutes, interval);
        minutes <= endMinutes;
        minutes += interval
      ) {
        const top = minutesToTimelineY(minutes, geometry);
        const kind = minutes % 60 === 0 ? "is-hour" : minutes % 30 === 0 ? "is-half-hour" : "is-quarter-hour";
        layer.createDiv({ cls: "dpc-axis-line " + kind }).style.top = top + "px";
        if (kind !== "is-hour") {
          layer.createDiv({ cls: "dpc-axis-label " + kind, text: formatMinutes(minutes) }).style.top = top + "px";
        }
      }
    });
  },

  addAllDaySubtaskToggle(block) {
    const nested = block.querySelector(".lines-after-first-wrapper");
    const firstLine = block.querySelector(".first-line-wrapper");
    if (!nested || !firstLine || firstLine.querySelector(".dpc-subtask-toggle")) {
      return;
    }

    const button = document.createElement("button");
    button.type = "button";
    button.className = "dpc-subtask-toggle";
    if (this.ownBlocks.has(block)) button.tabIndex = -1;
    const showState = expanded => {
      button.textContent = expanded ? "-" : "+";
      labelControl(button, expanded ? "하위 task 접기" : "하위 task 펼치기");
      button.setAttribute("aria-expanded", String(expanded));
    };
    showState(block.classList.contains("dpc-subtasks-expanded"));

    const stop = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    button.addEventListener("pointerdown", stop);
    button.addEventListener("pointerup", stop);
    button.addEventListener("click", (event) => {
      stop(event);
      const expanded = block.classList.toggle("dpc-subtasks-expanded");
      const owned = this.ownBlocks.get(block);
      if (owned) {
        if (expanded) owned.view.expanded.add(owned.item.id);
        else owned.view.expanded.delete(owned.item.id);
      }
      showState(expanded);
    });

    firstLine.prepend(button);
  },

  resetDuplicateNestedAllDayBlocks(allDayBlocks) {
    allDayBlocks.forEach((block) => {
      getPlannerBlockShell(block).classList.remove("dpc-hidden-duplicate-nested");
    });
  },

  hideDuplicateNestedAllDayBlocks(allDayBlocks) {
    const byContainer = new Map();
    const identity = (block, line, text) => {
      const paths = getPlannerBlockSourcePathCandidates(block);
      const title = normalizeRenderedText(text).replace(TASK_LINE_PATTERN, "");
      if (!title || paths.length > 1 || line === null) return null;
      return JSON.stringify([paths[0] || "", line, title]);
    };

    allDayBlocks.forEach((block) => {
      if (this.ownBlocks.has(block)) return;
      const nested = block.querySelector(".lines-after-first-wrapper");
      const container = getAllDayContainer(block);
      if (!nested || !container) return;
      if (!byContainer.has(container)) byContainer.set(container, new Set());
      nested.querySelectorAll("li").forEach((item) => {
        const value = item.dataset?.line;
        if (!/^\d+$/.test(value || "")) return;
        const clone = item.cloneNode(true);
        clone.querySelectorAll("ul, ol, input, .dpc-clean-line").forEach((el) => el.remove());
        const key = identity(block, Number(value), clone.textContent || "");
        if (key) byContainer.get(container).add(key);
      });
    });

    allDayBlocks.forEach((block) => {
      const nested = byContainer.get(getAllDayContainer(block));
      if (!nested || block.querySelector(".lines-after-first-wrapper")) return;
      const firstLine = block.querySelector(".first-line-wrapper");
      if (!firstLine) return;
      const key = identity(block, getPlannerBlockLine(block), getOriginalFirstLineText(firstLine));
      if (key && nested.has(key)) {
        getPlannerBlockShell(block).classList.add("dpc-hidden-duplicate-nested");
      }
    });
  },

  enhanceCleanSummaries(targets) {
    const blocks = targets ?? legacyElements(".rendered-markdown");

    blocks.forEach((block) => {
      const firstLine = block.querySelector(".first-line-wrapper");
      if (!firstLine) {
        return;
      }

      const item = this.ownBlocks.get(block)?.item;
      const rawText = item?.raw ?? getOriginalFirstLineText(firstLine);
      const summary = item?.summary ? { ...item.summary } : parsePlannerSummary(rawText);
      if (item) {
        summary.title = summary.title.replace(/(?:^|\s)\^[\w-]+$/, "");
        const start = summary.title.match(/^([0-9]{1,2}:[0-9]{2})\s+/);
        if (start && item.start !== null && !summary.time) {
          summary.time = start[1];
          summary.title = summary.title.slice(start[0].length);
        }
      }
      const hasTaskSource = TASK_LINE_PATTERN.test(rawText) || getPlannerBlockLine(block) !== null;
      if (!summary.title && !summary.area && !summary.time && !hasTaskSource) {
        return;
      }

      this.applyAreaVisuals(block, summary.area || UNCATEGORIZED_AREA);

      const existingCleanLine = firstLine.querySelector(".dpc-clean-line");
      const cacheKey = [
        rawText,
        this.settings.areaStyles,
        this.settings.areaAppearances,
        this.settings.areaEmphases,
        this.settings.timelineShowTimeInBlock,
        this.settings.timelineTimePosition,
      ].join("|");
      if (existingCleanLine && firstLine.dataset.dpcCleanSource === cacheKey) {
        block.classList.add("dpc-cleaned");
        this.maybeSelectPendingCreatedTask(block, summary);
        return;
      }

      existingCleanLine?.remove();
      firstLine.dataset.dpcCleanSource = cacheKey;

      renderSummary(firstLine, summary, item, this.settings);
      block.classList.add("dpc-cleaned");
      this.maybeSelectPendingCreatedTask(block, summary);
    });
  },

  maybeSelectPendingCreatedTask(block, summary) {
    const pending = this.pendingCreatedTaskSelection;
    if (!pending) {
      return;
    }

    const sameTime = !pending.timeRange || pending.timeRange === summary.time;
    const sameArea = !pending.area || pending.area === normalizeAreaKey(summary.area);
    const sameTitle =
      !pending.title ||
      normalizeDuplicateTitle(pending.title) === normalizeDuplicateTitle(summary.title);

    if (!sameTime || !sameArea || !sameTitle) {
      return;
    }

    this.pendingCreatedTaskSelection = null;
    this.clearTimelineDraftPreview();
    this.selectTimelineBlock(block);
  },

  applyAreaVisuals(block, area) {
    const resolvedArea = area || UNCATEGORIZED_AREA;
    const targets = [block, getPlannerBlockShell(block)];
    applyAreaStyle(this, resolvedArea, targets);
    targets.forEach(el => {
      el.dataset.dpcArea = resolvedArea;
      el.classList.add("dpc-context-enabled");
    });
  },
};
