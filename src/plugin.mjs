import { listen, legacyRoot, legacyElements } from "./dom.mjs";
import { commaList } from "./text.mjs";
import { Notice, Plugin } from "obsidian";
import { openSettingsStore } from "./settings-store.mjs";
import { isValidPlannerDate } from "./tasks.mjs";
import { plannerSettings, AREA_APPEARANCES, AREA_EMPHASES, UNCATEGORIZED_AREA, DATE_PATTERN, standaloneOnly } from "./config.mjs";
import { UpdateLogModal, DayPlannerDebugModal } from "./dialogs.mjs";
import { DailyPlannerCustomSettingTab } from "./settings.mjs";
import { parseAreaOptions, normalizeAreaKey, normalizeAreaAppearance, generateAreaColor } from "./areas.mjs";
import { formatRefreshDebugReport, collectDebugFunctionPaths, describeDebugValue, describeDebugElement } from "./debug.mjs";
import { interactionActions } from "./interaction.mjs";
import { draftActions } from "./draft.mjs";
import { selectionActions } from "./selection.mjs";
import { dragActions } from "./drag.mjs";
import { compatibilityActions } from "./compatibility.mjs";
import { editingActions } from "./editing.mjs";
import { commandsActions } from "./commands.mjs";
import { cardsActions } from "./cards.mjs";

import CHANGELOG from "../CHANGELOG.md";
import { registerPlanner } from "./standalone.mjs";
import { registerWeek } from "./week.mjs";
import { registerShortcuts } from "./editor-shortcuts.mjs";
import { Calendars } from "./calendars.mjs";
import { registerRepeats } from "./repeat-dialog.mjs";
import { timeField } from "./time-field.mjs";
import plannerFont from "pretendard/dist/web/variable/woff2/PretendardVariable.woff2";

// Each Obsidian pop-out has its own FontFaceSet. Let the browser load the face on first use.
function registerPlannerFont(plugin) {
  const { workspace } = plugin.app;
  const faces = new Map();
  function attach(doc) {
    if (!doc?.fonts || !doc.defaultView?.FontFace || faces.has(doc)) return;
    const face = new doc.defaultView.FontFace("DPC Pretendard", `url("${plannerFont}") format("woff2")`,
      { weight: "100 900", display: "swap" });
    doc.fonts.add(face);
    faces.set(doc, face);
  }
  function detach(doc) {
    if (faces.has(doc)) doc.fonts.delete(faces.get(doc));
    faces.delete(doc);
  }
  attach(document);
  workspace.iterateAllLeaves?.(leaf => attach(leaf.containerEl?.ownerDocument));
  plugin.registerEvent(workspace.on("window-open", (_, win) => attach(win.document)));
  plugin.registerEvent(workspace.on("window-close", (_, win) => detach(win.document)));
  plugin.register(() => faces.forEach((_, doc) => detach(doc)));
}

export class DailyPlannerCustomPlugin extends Plugin {
  async onload() {
    this.settingsStore = await openSettingsStore(this, message => {
      this.settingsWarning = message;
      this.settingsTab?.showWarning();
      if (message) new Notice(message, 10000);
    });
    this.settings = plannerSettings(this.settingsStore.initial);
    if (this.settingsStore.readOnly) this.settings.autoConvertMarkerTags = false;
    this.timeField = timeField;
    registerPlannerFont(this);
    this.settings.timelineMinBlockMinutes = Math.max(
      30,
      Number(this.settings.timelineMinBlockMinutes) || 30,
    );
    this.autoConverting = false;
    this.enhanceTimer = null;
    this.timelinePointerState = null;
    this.timelineSelection = null;
    this.timelineSelectedBlocks = new Set();
    this.timelineDraftPreview = null;
    this.allDaySelectedShell = null;
    this.allDayDropIndicator = null;
    this.lastTimelineBackgroundClick = null;
    this.plannerRefreshTimer = null;
    this.plannerRefreshCommandTimer = null;
    this.plannerRefreshCommandAt = null;
    this.nowAutoScrollTimer = null;
    this.lastNowAutoScrollAt = 0;
    this.nowAutoScrollSuppressedUntil = 0;
    this.suppressNextContextMenu = false;
    registerPlanner(this, this.settingsStore.firstInstall);
    registerWeek(this);
    registerRepeats(this);
    if (!Array.isArray(this.settings.calendars)) this.settings.calendars = [];
    this.calendars = new Calendars(this);
    this.calendars.start();
    registerShortcuts(this);

    this.applyBodyClasses();
    this.register(() => this.applyBodyClasses(false));

    const editorCommand = (id, name, run) => this.addCommand({ id, name, editorCallback: editor => run.call(this, editor) });
    editorCommand("convert-marker-tags-current-line-or-selection", "Convert #today/#timeline to scheduled date", this.convertEditorRange);
    editorCommand("convert-marker-tags-current-note", "Convert #today/#timeline in current note", this.convertWholeEditor);
    editorCommand("insert-planner-task", "Insert planned task", this.openTaskModal);
    editorCommand("insert-tasks-query-template", "Insert Tasks query template", this.insertTasksQueryTemplate);
    for (const mode of ["time", "area"]) {
      editorCommand(`build-${mode}-sorted-planner-list`, `Build ${mode}-sorted planner task list`,
        editor => this.openSortedPlannerListModal(editor, mode));
    }
    this.addCommand({ id: "open-update-log", name: "Open update log", callback: () => this.openUpdateLog() });
    if (!standaloneOnly) this.addCommand({ id: "debug-day-planner-refresh-routes", name: "Debug Day Planner refresh routes",
      callback: () => this.openDayPlannerRefreshDebugReport() });

    const { workspace } = this.app;
    this.registerEvent(workspace.on("active-leaf-change", leaf =>
      this.schedulePlannerNowAutoScrollForLeaf(leaf, "active-leaf-change")));
    workspace.onLayoutReady?.(() => this.schedulePlannerNowAutoScroll("layout-ready"));

    this.observer = new MutationObserver((records) => {
      if (records.some(({ target, addedNodes }) => {
        const el = target.nodeType === 1 ? target : target.parentElement;
        if (el?.closest(".dpc-timeline-layer, .dpc-clean-line")) return false;
        if (el?.closest(legacyRoot)) return true;
        return Array.from(addedNodes).some((node) =>
          node.matches?.(legacyRoot) || node.querySelector?.(legacyRoot));
      })) this.scheduleEnhancePlanner();
    });
    if (!standaloneOnly) this.observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    this.register(() => {
      this.observer.disconnect();
      window.clearTimeout(this.enhanceTimer);
      document.querySelectorAll(".dpc-timeline-layer, .dpc-clean-line, .dpc-subtask-toggle").forEach((el) => el.remove());
      this.clearAllDaySelection();
    });
    this.scheduleEnhancePlanner();

    this.register(listen(document, {
      contextmenu: this.handlePlannerContextMenu.bind(this),
      dblclick: this.handlePlannerDoubleClick.bind(this),
      keydown: this.handlePlannerKeyDown.bind(this),
      pointerdown: this.handleTimelinePointerDown.bind(this),
      pointermove: this.handleTimelinePointerMove.bind(this),
      pointerup: this.handleTimelinePointerUp.bind(this),
      pointercancel: this.handleTimelinePointerUp.bind(this),
    }));
    // A window switch can swallow pointerup. Child focus changes are not a cancellation.
    this.register(listen(window, { blur: () => this.cancelTimelineGesture() }, false));
    this.register(() => {
      this.clearTimedSelection();
      this.clearTimelinePointerState();
      this.clearTimelineDraftPreview();
      this.clearPlannerRefreshTimers();
      this.clearNowAutoScrollTimer();
    });

    this.settingsTab = new DailyPlannerCustomSettingTab(this.app, this);
    this.addSettingTab(this.settingsTab);
  }

  persistSettings() {
    return this.settingsStore.save(this.settings);
  }

  async saveSettings() {
    this.syncAreaCommands?.();
    this.updateTimelineStatus?.();
    for (const view of this.plannerViews) view.requestRender();
    try { await this.persistSettings(); }
    catch { return false; }
    this.applyBodyClasses();
    this.scheduleEnhancePlanner();
    return true;
  }

  applyBodyClasses(enabled = true) {
    const flags = enabled ? this.settings : {};
    document.body.classList.toggle("dpc-hide-all-day-subtasks", !!flags.hideAllDaySubtasks);
    document.body.classList.toggle("dpc-highlight-area-tags", !!flags.highlightAreaTags);
    document.body.classList.toggle("dpc-polish-timeline", !!flags.polishTimeline);
  }

  getActiveDailyDate() {
    const file = this.app.workspace.getActiveFile();
    const day = file?.basename.match(DATE_PATTERN)?.[0] ?? file?.path.match(DATE_PATTERN)?.[0];
    return isValidPlannerDate(day) ? day : null;
  }

  getMarkerTags() {
    return commaList(this.settings.markerTags).map(tag => tag.startsWith("#") ? tag : "#" + tag);
  }

  getAreas() {
    return commaList(this.settings.areas);
  }

  // Only cache the read path. The settings editor mutates its own maps before saving.
  areaOptions(key, allowed) {
    const text = this.settings[key];
    this.areaCache ??= new Map();
    let entry = this.areaCache.get(key);
    if (!entry || entry.text !== text) {
      entry = { text, values: parseAreaOptions(text, allowed) };
      this.areaCache.set(key, entry);
    }
    return entry.values;
  }

  getAreaColor(area) {
    const key = normalizeAreaKey(area);
    return this.areaOptions("areaStyles").get(key) || generateAreaColor(key);
  }

  getAreaAppearanceFor(area) {
    const key = normalizeAreaKey(area);
    if (key === UNCATEGORIZED_AREA) return "none";
    return this.areaOptions("areaAppearances", AREA_APPEARANCES).get(key) || normalizeAreaAppearance(this.settings.areaAppearance);
  }

  getAreaEmphasisFor(area) {
    return this.areaOptions("areaEmphases", AREA_EMPHASES).get(normalizeAreaKey(area)) || "line";
  }

  openUpdateLog() {
    new UpdateLogModal(this.app, this, typeof CHANGELOG === "function" ? CHANGELOG() : CHANGELOG).open();
  }

  openDayPlannerRefreshDebugReport() {
    const info = this.collectDayPlannerRefreshDebugInfo();
    const report = formatRefreshDebugReport(info);
    console.group?.("[Daily Planner Custom] Day Planner refresh debug");
    console.log(info);
    console.log(report);
    console.groupEnd?.();
    new DayPlannerDebugModal(this.app, this, report, info).open();
  }

  collectDayPlannerRefreshDebugInfo() {
    const plugins = this.app.plugins?.plugins || {};
    const commands = this.app.commands?.commands || {};
    const plannerPlugin = this.getDayPlannerPlugin();
    const plannerPluginEntries = Object.entries(plugins)
      .filter(([id, plugin]) =>
        id !== this.manifest.id &&
        /day[-_ ]?planner|daily[-_ ]?planner|planner/i.test(
          `${id} ${plugin?.manifest?.name || ""}`,
        ),
      )
      .map(([id, plugin]) => ({
        id,
        name: plugin?.manifest?.name || "",
        version: plugin?.manifest?.version || "",
        enabled: Boolean(plugin),
      }));
    const candidateCommands = Object.entries(commands)
      .filter(([id, command]) =>
        !id.startsWith(`${this.manifest.id}:`) &&
        /day[-_ ]?planner|daily[-_ ]?planner|planner|timeline|refresh|reload|rerender|render|scroll|now/i.test(
          `${id} ${command?.name || ""}`,
        ),
      )
      .map(([id, command]) => ({
        id,
        name: command?.name || "",
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
    const settings = plannerPlugin?.settings || null;
    const settingsKeys = settings ? Object.keys(settings).sort() : [];
    const candidateSettings = settingsKeys
      .filter((key) =>
        /auto.*scroll|scroll.*now|now|refresh|reload|render|rerender|timeline|startHour|zoom/i.test(
          key,
        ),
      )
      .map((key) => `${key}: ${describeDebugValue(settings[key])}`);
    const functionPaths = collectDebugFunctionPaths(plannerPlugin, {
      maxDepth: 3,
      pattern: /refresh|reload|render|rerender|update|timeline|scroll|now|rebuild|invalidate/i,
    });

    return {
      activeDate: this.getActiveDailyDate(),
      activeFile: this.app.workspace.getActiveFile()?.path || "",
      candidateCommands,
      candidateSettings,
      dom: {
        allDayBlocks: legacyElements(".unscheduled-task-container .rendered-markdown").length,
        renderedBlocks: legacyElements(".rendered-markdown").length,
        taskContainers: Array.from(legacyElements(".tasks"), describeDebugElement),
        timelineViews: Array.from(document.querySelectorAll(legacyRoot), describeDebugElement),
      },
      functionPaths,
      generatedAt: new Date().toISOString(),
      plannerPluginEntries,
      selectedPlannerPlugin: plannerPlugin?.manifest?.id || plannerPlugin?.manifest?.name || "",
      settingsKeys,
    };
  }
}

Object.assign(DailyPlannerCustomPlugin.prototype,
  interactionActions,
  draftActions,
  selectionActions,
  dragActions,
  compatibilityActions,
  editingActions,
  commandsActions,
  cardsActions,
);
