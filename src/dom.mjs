import { UNCATEGORIZED_AREA, standaloneOnly } from "./config.mjs";
import { uniqueBy, normalizeRenderedText } from "./text.mjs";
import { parsePlannerSummary } from "./tasks.mjs";
import { parseTimeRangeToMinutes } from "./time.mjs";

export const legacyViews = standaloneOnly ? [] : ["planner-timeline", "planner-weekly"];
const legacySelectors = legacyViews.map(type => '[data-type="' + type + '"]').join(", ") || ":not(*)";
export const legacyRoot = ":is(" + legacySelectors + ")";
export const plannerRoot = ":is(" + legacySelectors + ", .dpc-standalone)";
export const legacyElements = selector => document.querySelectorAll(legacyRoot + " " + selector);

export function labelControl(el, text) {
  el.title = text;
  el.setAttribute("aria-label", text);
}

export function getTimelineTasksContainer(el) {
  return el?.closest?.(plannerRoot + " .tasks") ?? null;
}

export function getAllDayContainer(el) {
  return el.closest(plannerRoot + " .unscheduled-task-container");
}

export function getAllDayDropTarget(container, clientY, sourceShell) {
  const seen = new Set([sourceShell]);
  let last = null;
  for (const el of container.querySelectorAll(".padding, .content")) {
    const shell = getPlannerBlockShell(el);
    if (seen.has(shell) || shell.classList.contains("dpc-hidden-duplicate-nested") ||
        !shell.querySelector(".rendered-markdown")) continue;
    seen.add(shell);
    const { top, height } = shell.getBoundingClientRect();
    if (clientY < top + height / 2) return { before: true, targetShell: shell };
    last = shell;
  }
  return last && { before: false, targetShell: last };
}

export function ensureTimelineLayer(tasks) {
  return tasks.querySelector(":scope > .dpc-timeline-layer") ?? tasks.createDiv({ cls: "dpc-timeline-layer" });
}

export function measureTimelineBlocks(root, origin) {
  const boxes = [];
  for (const block of root.querySelectorAll(".rendered-markdown")) {
    const shell = getPlannerBlockShell(block);
    if (shell.classList.contains("dpc-hidden-duplicate-nested")) continue;
    const rect = shell.getBoundingClientRect();
    boxes.push({ shell, left: rect.left - origin.left, right: rect.right - origin.left,
      top: rect.top - origin.top, bottom: rect.bottom - origin.top });
  }
  return boxes;
}

export function rectsIntersect(a, b) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

export function rangesOverlap(startA, endA, startB, endB) {
  return startA < endB && endA > startB;
}

export function getPlannerRenderedBlockFromEvent({ target }) {
  if (!(target instanceof Element)) return null;
  const rendered = target.closest(plannerRoot + " .rendered-markdown");
  if (rendered) return rendered;
  const shell = target.closest(plannerRoot + " :is(.padding,.content)");
  return shell?.querySelector(".rendered-markdown") ?? shell;
}

export function shouldOpenCustomContextMenu({ target }, block) {
  if (!block || target.closest(".dpc-subtask-toggle, .dpc-time-guide-handle, .dpc-time-edit-button")) return false;
  if (target.closest(".dpc-area-badge, .dpc-time-badge, .dpc-due-badge, .dpc-card-title, .dpc-card-meta, a.tag, a.internal-link, a.external-link")) return true;
  const line = target.closest(".first-line-wrapper");
  return !!(line && block.contains(line) && target !== line && target !== block &&
    !target.matches(".rendered-markdown,.content,.padding") && normalizeRenderedText(target.textContent));
}

export function getAreaFromPlannerBlock(block) {
  const area = getPlannerBlockShell(block).dataset.dpcArea || block.dataset.dpcArea;
  if (area) return area;
  const line = block.querySelector(".first-line-wrapper");
  return (line && parsePlannerSummary(getOriginalFirstLineText(line)).area) || UNCATEGORIZED_AREA;
}

export function getPlannerBlockTimeRange(block) {
  const line = block.querySelector(".first-line-wrapper");
  return line && parseTimeRangeToMinutes(getOriginalFirstLineText(line));
}

export function getPlannerBlockLine(block) {
  const firstLine = block.querySelector(".first-line-wrapper");
  const value = block.dataset?.line ?? getPlannerBlockShell(block).dataset?.line ??
    firstLine?.dataset?.line ?? firstLine?.querySelector("[data-line]")?.dataset?.line;
  const line = Number(value);
  return /^\d+$/.test(String(value ?? "")) && Number.isSafeInteger(line) ? line : null;
}

export function dedupePlannerBlocks(blocks) {
  return uniqueBy(blocks || [], getPlannerBlockShell);
}

export function getPlannerBlockSourcePathCandidates(block) {
  const shell = getPlannerBlockShell(block);
  const firstLine = block.querySelector(".first-line-wrapper");
  const roots = [block, shell, firstLine].filter(Boolean);
  const attributeNames = [
    "data-path",
    "data-file",
    "data-file-path",
    "data-source",
    "data-source-path",
    "data-task-path",
  ];
  // Links rendered inside a task point to its content, not its source.
  return Array.from(new Set(roots.flatMap((root) =>
    attributeNames.map((name) => root.getAttribute?.(name)).filter(Boolean),
  )));
}

export function isEditableEventTarget(target) {
  if (!(target instanceof Element)) {
    return false;
  }
  return Boolean(
    target.closest(
      "input, textarea, select, [contenteditable='true'], .cm-editor, .markdown-source-view, .markdown-preview-view",
    ),
  );
}

export function getOriginalFirstLineText(firstLine) {
  const clone = firstLine.cloneNode(true);
  clone
    .querySelectorAll(".dpc-clean-line, .dpc-subtask-toggle")
    .forEach((el) => el.remove());
  return normalizeRenderedText(clone.textContent || "");
}

export function getPlannerBlockShell(block) {
  return block.closest(".padding") || block.closest(".content") || block;
}

export function consume(event) {
  event.preventDefault();
  event.stopPropagation?.();
  event.stopImmediatePropagation?.();
}

export function listen(target, handlers, capture = true) {
  const entries = Object.entries(handlers);
  for (const [type, callback] of entries) target.addEventListener(type, callback, capture);
  return () => {
    for (const [type, callback] of entries) target.removeEventListener(type, callback, capture);
  };
}
