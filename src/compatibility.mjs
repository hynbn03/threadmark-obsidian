import { legacyViews, legacyRoot, legacyElements } from "./dom.mjs";
import { standaloneOnly } from "./config.mjs";
import { formatLocalDate } from "./tasks.mjs";
import { formatMinutes, minutesToTimelineY } from "./time.mjs";

export const compatibilityActions = {
  getDayPlannerPlugin() {
    if (standaloneOnly) return null;
    const plugins = this.app.plugins?.plugins || {};
    return (
      plugins["obsidian-day-planner"] ||
      plugins["day-planner"] ||
      plugins["daily-planner"] ||
      null
    );
  },

  getDayPlannerSettings() {
    return this.getDayPlannerPlugin()?.settings || null;
  },

  schedulePlannerNowAutoScroll(reason = "activation") {
    if (!this.settings.limitNowAutoScrollToActivation) {
      return;
    }

    if (Date.now() < this.nowAutoScrollSuppressedUntil) {
      return;
    }

    this.disableNativeDayPlannerNowAutoScroll();
    if (this.nowAutoScrollTimer) {
      window.clearTimeout(this.nowAutoScrollTimer);
    }
    this.nowAutoScrollTimer = window.setTimeout(() => {
      this.nowAutoScrollTimer = null;
      this.scrollVisiblePlannerTimelineToNow(reason);
    }, 350);
  },

  schedulePlannerNowAutoScrollForLeaf(leaf, reason = "active-leaf-change") {
    if (!this.settings.limitNowAutoScrollToActivation) {
      return;
    }

    window.setTimeout(() => {
      if (Date.now() < this.nowAutoScrollSuppressedUntil) {
        return;
      }

      const viewType = leaf?.view?.getViewType?.() || "";
      const container = leaf?.view?.containerEl || null;
      const isPlannerLeaf = legacyViews.includes(viewType) || container?.querySelector?.(legacyRoot);
      if (isPlannerLeaf) {
        this.schedulePlannerNowAutoScroll(reason);
      }
    }, 120);
  },

  clearNowAutoScrollTimer() {
    if (this.nowAutoScrollTimer) {
      window.clearTimeout(this.nowAutoScrollTimer);
      this.nowAutoScrollTimer = null;
    }
  },

  suppressNowAutoScroll(duration = 1400) {
    this.nowAutoScrollSuppressedUntil = Math.max(
      this.nowAutoScrollSuppressedUntil || 0,
      Date.now() + duration,
    );
    this.clearNowAutoScrollTimer();
  },

  disableNativeDayPlannerNowAutoScroll() {
    const settings = this.getDayPlannerSettings();
    if (!settings || typeof settings !== "object") {
      return [];
    }

    const changedKeys = [];
    Object.keys(settings).forEach((key) => {
      if (
        typeof settings[key] === "boolean" &&
        settings[key] &&
        /auto.*scroll.*now|scroll.*now|now.*scroll|autoScroll|auto.*now/i.test(key)
      ) {
        settings[key] = false;
        changedKeys.push(key);
      }
    });
    return changedKeys;
  },

  scrollVisiblePlannerTimelineToNow(reason = "activation") {
    const activeDate = this.getActiveDailyDate();
    const today = formatLocalDate(new Date());
    if (activeDate && activeDate !== today) {
      return;
    }

    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const timestamp = Date.now();
    if (timestamp - this.lastNowAutoScrollAt < 1000) {
      return;
    }
    this.lastNowAutoScrollAt = timestamp;

    legacyElements(".tasks")
      .forEach((tasks) => {
        const geometry = this.getTimelineGeometry(tasks);
        const top = Math.max(0, minutesToTimelineY(nowMinutes, geometry));
        const scroller =
          tasks.closest(".planner-timeline-scroller") ||
          tasks.closest(".search-results-scroller") ||
          tasks.closest(".view-content") ||
          tasks.parentElement;
        if (!scroller) {
          return;
        }

        const nextScrollTop = Math.max(0, top - scroller.clientHeight * 0.35);
        scroller.scrollTo?.({ top: nextScrollTop, behavior: "auto" });
        if (typeof scroller.scrollTop === "number") {
          scroller.scrollTop = nextScrollTop;
        }
      });

    console.debug?.(
      `[Daily Planner Custom] now auto-scroll on ${reason}: ${formatMinutes(nowMinutes)}`,
    );
  },

  scheduleEnhancePlanner() {
    if (this.enhanceTimer) return;

    this.enhanceTimer = window.setTimeout(() => {
      this.enhanceTimer = null;
      this.enhancePlannerBlocks();
    }, 32);
  },

  schedulePlannerTimelineRefresh({ skipCommand = false } = {}, immediate = false) {
    if (this.app.plugins && !this.getDayPlannerPlugin()) return;
    this.suppressNowAutoScroll();
    if (immediate) {
      this.clearPlannerRefreshTimers({ keepCommand: true });
      this.refreshPlannerTimeline({ executePlannerCommand: false });
    } else if (!this.plannerRefreshTimer) {
      this.plannerRefreshTimer = window.setTimeout(() => {
        this.plannerRefreshTimer = null;
        this.requestPlannerTimelineRefreshBurst({ skipCommand: true });
      }, 25);
    }
    if (!skipCommand) {
      const mode = this.settings.timelineRefreshMode;
      this.schedulePlannerCommandRefresh(mode === "fast" ? 180 : mode === "sync" ? 80 : 480);
    }
  },

  requestPlannerTimelineRefreshBurst(options) {
    this.schedulePlannerTimelineRefresh(options, true);
  },

  clearPlannerRefreshTimers({ keepCommand = false } = {}) {
    if (this.plannerRefreshTimer) {
      window.clearTimeout(this.plannerRefreshTimer);
      this.plannerRefreshTimer = null;
    }
    if (!keepCommand && this.plannerRefreshCommandTimer) {
      window.clearTimeout(this.plannerRefreshCommandTimer);
      this.plannerRefreshCommandTimer = null;
      this.plannerRefreshCommandAt = null;
    }
  },

  schedulePlannerCommandRefresh(delay = 320) {
    const at = Date.now() + delay;
    if (this.plannerRefreshCommandTimer) {
      if (this.plannerRefreshCommandAt <= at) {
        return;
      }
      window.clearTimeout(this.plannerRefreshCommandTimer);
    }
    this.plannerRefreshCommandAt = at;
    this.plannerRefreshCommandTimer = window.setTimeout(() => {
      this.plannerRefreshCommandTimer = null;
      this.plannerRefreshCommandAt = null;
      this.refreshPlannerTimeline({ executePlannerCommand: true });
      this.scheduleEnhancePlanner();
    }, Math.max(0, Number(delay) || 0));
  },

  refreshPlannerTimeline(options = {}) {
    this.enhancePlannerBlocks();

    if (!options.executePlannerCommand) {
      return;
    }

    const refreshCommand = this.getDayPlannerRefreshCommandId();
    if (refreshCommand) {
      try {
        this.app.commands.executeCommandById(refreshCommand);
      } catch {
        // Some planner builds do not expose a refresh command.
      }
    }
  },

  getDayPlannerRefreshCommandId() {
    if (standaloneOnly) return null;
    const commands = this.app.commands?.commands || {};
    const candidates = Object.entries(commands)
      .filter(([id, command]) => {
        if (!/^(?:obsidian-day-planner|day-planner|daily-planner):/.test(id)) {
          return false;
        }
        const text = `${id} ${command?.name || ""}`;
        return !/debug|show|open|jump|clock|cancel|tracker|sort|reorder/i.test(text);
      })
      .map(([id, command]) => ({
        id,
        text: `${id} ${command?.name || ""}`,
      }));

    return (
      candidates.find((command) => command.id === "obsidian-day-planner:re-sync")?.id ||
      candidates.find((command) => /re[-_ ]?sync|sync tasks/i.test(command.text))?.id ||
      candidates.find((command) => /refresh|reload|rerender/i.test(command.text))?.id ||
      null
    );
  },
};
