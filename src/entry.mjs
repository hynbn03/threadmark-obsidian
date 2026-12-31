import { labelControl } from "./dom.mjs";
import { Notice, setIcon } from "obsidian";
import { formatLocalDate, isValidPlannerDate, parseEditableTask, parsePlannerSummary } from "./tasks.mjs";
import { formatMinutes } from "./time.mjs";
import { defaultArea } from "./area-defaults.mjs";
import { areaChoices } from "./shortcuts.mjs";
import { UNCATEGORIZED_AREA, standaloneOnly } from "./config.mjs";

function currentNote(workspace) {
  const active = workspace.activeLeaf?.view;
  if (active?.getViewType?.() === "markdown") return active.file;
  // A focused sidebar can keep getActiveFile() pointing at the previous note.
  const leaves = workspace.getLeavesOfType?.("markdown") || [];
  if (leaves.length === 1 && leaves[0].view.containerEl?.getClientRects().length) {
    return leaves[0].view.file;
  }
  return workspace.getActiveFile();
}

export const dailyFolder = plugin => plugin.settings.dailyFolder.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");

export function dailyDate(plugin, file = currentNote(plugin.app.workspace)) {
  if (!plugin.settings.followDailyNote || !file || file.extension !== "md") return null;
  const folder = dailyFolder(plugin);
  if (folder && file.path !== folder + "/" + file.basename + ".md") return null;
  return isValidPlannerDate(file.basename) ? file.basename : null;
}

export function todayLabel(rows, minute) {
  let current, next, count = 0;
  for (const item of rows) {
    if (item.start === null || item.end <= minute) continue;
    if (item.start <= minute) {
      count++;
      if (!current || item.end < current.end) current = item;
    } else if (!next || item.start < next.start) next = item;
  }
  const title = item => (item.summary ?? parsePlannerSummary(item.raw)).title || "제목 없음";
  const parts = [];
  if (current) {
    const others = count > 1 ? ` 외 ${count - 1}건` : "";
    parts.push(`지금 ${title(current)}${others} · ${current.end + (current.sourceDate ? 0 : current.nextEnd || 0) - minute}분 남음`);
  }
  if (next) parts.push(`다음 ${formatMinutes(next.start)} ${title(next)}`);
  return parts.join("  |  ") || "오늘 일정";
}

function registerStatus(plugin) {
  if (!plugin.addStatusBarItem) return;
  const status = plugin.addStatusBarItem();
  status.addClass("dpc-today-status");
  const button = status.createEl("button", { attr: { type: "button" } });
  setIcon(button.createSpan(), "calendar-clock");
  const label = button.createSpan();
  button.onclick = () => plugin.openTimeline(formatLocalDate(new Date()), true);
  plugin.updateTimelineStatus = () => {
    status.hidden = !plugin.settings.showTimelineStatus;
    if (status.hidden) return;
    const now = new Date();
    const text = plugin.indexReady
      ? todayLabel(plugin.index.byDay.get(formatLocalDate(now)) || [], now.getHours() * 60 + now.getMinutes())
      : "일정 불러오는 중";
    if (label.textContent === text) return;
    label.textContent = text;
    labelControl(button, "오늘 타임라인 열기: " + text);
  };
  plugin.updateTimelineStatus();
  plugin.registerInterval(window.setInterval(plugin.updateTimelineStatus, 15000));
}

function welcome(plugin) {
  if (standaloneOnly) {
    plugin.saveData(plugin.settings).catch(error => console.warn("Threadmark Timeline: welcome", error));
    return;
  }
  const message = document.createDocumentFragment();
  const body = document.createElement("div");
  message.append(body);
  body.createEl("strong", { text: "Daily Planner Custom" });
  body.createDiv({ text: "왼쪽 리본의 달력·시계 아이콘으로 타임라인을 열고 닫을 수 있습니다." });
  const open = body.createEl("button", { text: "타임라인 열기", cls: "mod-cta" });
  const notice = new Notice(message, 15000);
  open.onclick = () => {
    notice.hide();
    plugin.openTimeline();
  };
  plugin.register(() => notice.hide());
  // New installations have no data file until the first settings write.
  plugin.saveData(plugin.settings).catch(error => console.warn("Daily Planner Custom: welcome", error));
}

function registerAreaCommands(plugin) {
  const registered = new Map();
  plugin.syncAreaCommands = () => {
    const areas = new Set(areaChoices(plugin.settings).map(item => item.area));
    areas.add(UNCATEGORIZED_AREA);
    for (const [area, id] of registered) {
      if (areas.has(area)) continue;
      plugin.removeCommand?.(id);
      registered.delete(area);
    }
    for (const area of areas) {
      if (registered.has(area)) continue;
      // Hotkeys belong to the full category, not its position or editable alias.
      const id = "quick-area-" + Array.from(area === UNCATEGORIZED_AREA ? "미분류" : area, ch => ch.codePointAt(0).toString(16)).join("-");
      plugin.addCommand({
        id, name: "빠른 추가: " + area,
        callback: async () => {
          const active = plugin.app.workspace.activeLeaf?.view;
          const view = plugin.plannerViews.has(active) ? active : (await plugin.openTimeline()).view;
          if (registered.has(area)) view.tools?.focusArea(area);
        },
      });
      registered.set(area, id);
    }
    for (const view of plugin.plannerViews) {
      if (!view.tools) continue;
      for (const [date, area] of view.tools.commandAreas) {
        if (!areas.has(area)) view.tools.commandAreas.delete(date);
      }
      view.tools.refreshPreview();
    }
  };
  plugin.syncAreaCommands();
}

// Multiple commands may arrive while Obsidian is still opening the same view.
export function timelineOpener(plugin, type, sidebar = false) {
  const { workspace } = plugin.app;
  const existing = () => workspace.getLeavesOfType(type)[0];
  let opening, stopped = false;
  plugin.register(() => { stopped = true; });
  async function reveal() {
    const current = existing();
    const leaf = current || (sidebar && workspace.getRightLeaf(false)) || workspace.getLeaf("tab");
    if (!current) await leaf.setViewState({ type, active: true });
    await workspace.revealLeaf(leaf);
    return leaf;
  }
  async function open(date = dailyDate(plugin), reposition = false) {
    opening ??= reveal().finally(() => { opening = null; });
    const leaf = await opening;
    const { view } = leaf;
    if (!stopped && plugin.plannerViews.has(view)) {
      if (date && (date !== view.date || reposition)) view.go(date);
      if (sidebar) view.positionWhenVisible();
    }
    return leaf;
  }
  return { open, existing, busy: () => Boolean(opening), stopped: () => stopped };
}

export function registerEntry(plugin, viewType, firstInstall) {
  const { workspace } = plugin.app;
  const timeline = timelineOpener(plugin, viewType, true);
  registerStatus(plugin);

  let lastNote;
  plugin.syncDailyNote = (file = currentNote(workspace)) => {
    lastNote = file?.path;
    const date = dailyDate(plugin, file);
    if (!date || plugin.timelinePointerState || plugin.timelineDraftPreview) return;
    for (const view of plugin.plannerViews) {
      if (!view.lanes && view.date !== date) view.go(date);
    }
  };
  plugin.registerEvent(workspace.on("file-open", file => plugin.syncDailyNote(file)));
  plugin.registerEvent(workspace.on("layout-change", () => {
    if (!plugin.settings.followDailyNote || !plugin.plannerViews.size) return;
    const file = currentNote(workspace);
    if (file && file.path !== lastNote) plugin.syncDailyNote(file);
  }));

  plugin.openTimeline = timeline.open;
  const toggle = () => {
    if (timeline.busy()) return;
    const leaf = timeline.existing();
    const view = leaf?.view;
    const visible = plugin.plannerViews.has(view) && view.contentEl.getClientRects().length &&
      view.contentEl.clientWidth > 0;
    if (!visible) return plugin.openTimeline();
    const root = leaf.getRoot();
    if (root === workspace.rightSplit || root === workspace.leftSplit) {
      if (root.collapsed) return plugin.openTimeline();
      root.collapse();
    } else if (view.tools.hasDraft()) {
      new Notice("작성 중인 빠른 추가를 마친 뒤 탭을 닫아 주세요.");
    } else {
      leaf.detach();
    }
  };
  plugin.addRibbonIcon("calendar-clock", "타임라인 열기/닫기", toggle);
  plugin.addCommand({ id: "toggle-timeline", name: "타임라인 열기/닫기", callback: toggle });
  plugin.addCommand({ id: "open-timeline", name: "타임라인 열기", callback: () => plugin.openTimeline() });
  registerAreaCommands(plugin);
  for (const search of [false, true]) {
    plugin.addCommand({
      id: search ? "find-card" : "quick-add",
      name: search ? "타임라인에서 작업 찾기" : "타임라인 빠른 추가",
      callback: async () => {
        const leaf = await plugin.openTimeline();
        leaf.view.tools?.focus(search);
      },
    });
  }
  plugin.registerEvent(workspace.on("editor-menu", (menu, editor, info) => {
    const text = editor.getSelection().trim().replace(/\s*\r?\n\s*/g, " ");
    if (!text) return;
    const date = dailyDate(plugin, info?.file);
    menu.addItem(item => item.setTitle("선택한 텍스트로 일정 추가").setIcon("calendar-plus")
      .onClick(async () => {
        const { values, spans } = parseEditableTask(text, plugin.settings);
        if ((plugin.settings.areaFromHeading || plugin.settings.rememberArea) && !spans.some(span => span.key === "area")) {
          values.area = defaultArea(plugin, editor, editor.getCursor?.("from").line);
        }
        const leaf = await plugin.openTimeline(date);
        leaf.view.createTask(null, values);
      }));
  }));
  workspace.onLayoutReady?.(() => {
    if (timeline.stopped()) return;
    plugin.syncDailyNote();
    if (plugin.settings.openTimelineOnStartup) plugin.openTimeline();
    if (firstInstall) welcome(plugin);
  });
}
