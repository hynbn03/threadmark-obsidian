import { MarkdownView, Notice } from "obsidian";
import { TASK_LINE_PATTERN } from "./config.mjs";
import { PlannedTaskModal } from "./dialogs.mjs";
import { getAllDayContainer, getPlannerBlockLine, dedupePlannerBlocks, getPlannerBlockSourcePathCandidates, getOriginalFirstLineText, getPlannerBlockShell } from "./dom.mjs";
import { blockedInsertion, normalizePlannerSourcePath, isMarkdownFile, isBlankPlannerTask, lineMatchesPlannerBlockSource, canonicalPlannerSourceTitle, getPlannerSourceTaskLines, getTaskDeleteRange, mergeLineRanges, withoutRanges, taskFile } from "./source.mjs";
import { parsePlannerSummary, parseEditableTask, getDateFromTaskLine, editTaskFields, hasTag, isValidPlannerDate, rescheduleTask } from "./tasks.mjs";
import { shiftBounds, shiftLimitMessage, parseTimeRangeToMinutes, formatTimeRange, replaceOrPrependTimeRange } from "./time.mjs";
import { replaceChangedEditorLines } from "./lists.mjs";
import { relocationWrites } from "./relocation.mjs";
import { confirmRemoval } from "./menus.mjs";

export const editingActions = {
  async openPlannerBlockEditModal(block) {
    const source = await this.resolvePlannerBlockSource(block, { scanVault: true });
    if (!source) {
      new Notice("카드의 원문을 확정할 수 없어 속성을 열지 않았습니다.");
      return;
    }

    const { originalLine } = source;
    if (!originalLine) {
      new Notice("수정할 task 줄을 찾지 못했습니다.");
      return;
    }

    const fields = parseEditableTask(originalLine, this.settings);
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const item = this.ownBlocks.get(block)?.item;
    new PlannedTaskModal(this.app, this, view?.editor || null, item?.sourceDate || item?.date || this.getActiveDailyDate() || "", {
      ...fields.values,
      modeTitle: "작업 속성",
      editing: true,
      submitLabel: "저장",
      onClose: () => {
        if (this.timelineSelection?.block === block) this.renderTimelineSelection();
      },
      onPreviewChange: (next) => {
        const range = parseTimeRangeToMinutes(next.timeRange);
        if (range && this.timelineSelection?.block === block) {
          this.renderTimelineSelection(range.start, range.end);
        }
      },
      onSubmit: async (next) => {
        const replacement = editTaskFields(originalLine, fields, next, this.settings);
        if (replacement === originalLine) return true;
        if (!await this.replacePlannerLine(source, replacement)) {
          return false;
        }
        const range = parseTimeRangeToMinutes(next.timeRange);
        if (range && this.timelineSelection?.block === block) {
          this.timelineSelection.startMinutes = range.start;
          this.timelineSelection.endMinutes = range.end;
          this.renderTimelineSelection();
        }
        this.schedulePlannerTimelineRefresh();
        return true;
      },
    }).open();
  },

  async revealPlannerBlockSource(block) {
    const source = await this.resolvePlannerBlockSource(block, { scanVault: true });
    if (!source) {
      new Notice("원문이 변경되었거나 일치하는 작업이 여러 개입니다. 카드를 다시 확인하세요.");
      return false;
    }

    const editor = await this.getEditorForFile(source.file, { open: true });
    if (!editor) {
      new Notice("원문 파일을 열지 못했습니다.");
      return false;
    }

    const { line, originalLine } = source;
    if (editor.getLine(line) !== originalLine) {
      new Notice("원문이 바뀌었습니다. 갱신 후 다시 시도하세요.");
      this.schedulePlannerTimelineRefresh();
      return false;
    }
    editor.setCursor({ line, ch: Math.max(0, originalLine.search(/\S/)) });
    editor.scrollIntoView?.({ from: { line, ch: 0 }, to: { line, ch: originalLine.length } }, true);
    editor.focus?.();
    return true;
  },

  async shiftPlannerBlocks(entries, delta) {
    if (!entries.length || !Number.isInteger(delta) || !delta) return false;
    const bounds = shiftBounds(entries);
    if (!bounds || delta < bounds.min || delta > bounds.max) {
      new Notice(bounds ? shiftLimitMessage : "시간이 지정된 작업만 함께 이동할 수 있습니다.");
      return false;
    }
    const ok = await this.changePlannerBlocks(entries, item => replaceOrPrependTimeRange(item.raw,
      formatTimeRange(item.start + delta, item.end + delta)), entries.length + "개 작업 이동");
    if (ok) {
      entries[0].view.tools.live.textContent = entries.length + "개 작업 " + Math.abs(delta) +
        (delta > 0 ? "분 늦춤" : "분 앞당김");
    }
    return ok;
  },

  async movePlannerDate(entries, to, relocate = false) {
    const from = entries[0]?.item.sourceDate || entries[0]?.item.date;
    if (!from || !isValidPlannerDate(to) || from === to || entries.some(row =>
      row.view !== entries[0].view || (row.item.sourceDate || row.item.date) === to || !row.view.showsDate(row.item.date))) return false;
    const move = { from, to, origin: entries[0].item.date, sources: new Map() };
    if (relocate) {
      move.destination = entries[0].view.dailyPath(to);
      if (!move.destination) return false;
    }
    for (const { item } of entries) {
      if (!move.sources.has(item.path)) move.sources.set(item.path, new Set());
      move.sources.get(item.path).add(item.line);
    }
    const action = relocate ? "개 작업 원문 이동" : "개 작업 날짜 이동";
    const ok = await this.changePlannerBlocks(entries, item => rescheduleTask(item.raw, to),
      entries.length + action + " (" + from + " → " + to + ")", move);
    return ok ? move : false;
  },

  async plannerDestination(path, groups) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file && !isMarkdownFile(file)) return null;
    const snapshot = groups?.get(path)?.snapshot ?? (file ? await this.readPlannerSourceSnapshot(file) : { lines: [] });
    return snapshot && { file, path, snapshot };
  },

  // Resolve every selected row against one snapshot per file, before any mutation.
  async plannerGroups(entries, replace) {
    const snapshots = new Map(), groups = new Map();
    let missing = 0;
    for (const { block, item } of entries) {
      const source = block ? await this.resolvePlannerBlockSource(block, { scanVault: !item, snapshots })
        : await this.resolveIndexedTask(item, snapshots);
      if (!source || (item && (item[taskFile] && item[taskFile] !== source.file || source.originalLine !== item.raw ||
          source.file.path !== item.path || source.line !== item.line))) {
        if (replace) {
          new Notice("원문이 바뀐 작업이 있어 변경을 중단했습니다.");
          return null;
        }
        missing++;
        continue;
      }
      const { file, snapshot, line } = source;
      if (!groups.has(file.path)) groups.set(file.path, { file, snapshot, changes: new Map(), blocks: [] });
      const group = groups.get(file.path);
      if (!replace && !group.changes.has(line)) group.blocks.push(block);
      const next = replace ? replace(item) : null;
      if (replace && next === null) {
        new Notice(file.path + "의 " + (line + 1) + "번째 줄에 예정일이 여러 개 있어 이동하지 않았습니다.");
        return null;
      }
      group.changes.set(line, next);
    }
    return { groups, missing };
  },

  async changePlannerBlocks(entries, replace, label, move, validate) {
    const batch = await this.plannerGroups(entries, replace);
    if (!batch) return false;
    const { groups } = batch;
    let writes;
    if (move?.destination) {
      const destination = await this.plannerDestination(move.destination, groups);
      if (!destination) {
        new Notice("대상 데일리 노트를 읽을 수 없어 이동하지 않았습니다.");
        return false;
      }
      try {
        writes = relocationWrites(groups, destination, this.settings.todoHeading, move);
      } catch (error) {
        new Notice(error.message);
        return false;
      }
    } else writes = Array.from(groups.values(), ({ file, snapshot, changes }) => ({
      file, snapshot, transform(lines) {
        for (const [line, text] of changes) lines[line] = text;
        return lines;
      },
    }));
    if (validate && !validate()) return false;
    const ok = await this.history.commit(writes, label, { move });
    if (ok) this.schedulePlannerTimelineRefresh();
    return ok;
  },

  async deletePlannerBlocks(blocks, confirmBulk = false) {
    const uniqueBlocks = dedupePlannerBlocks(blocks);
    if (!uniqueBlocks.length) return;
    const { groups, missing: missingCount } = await this.plannerGroups(uniqueBlocks.map(block => ({ block })));
    if (missingCount && uniqueBlocks.length > 1 && uniqueBlocks.every(block => this.ownBlocks.has(block))) {
      new Notice("원문이 바뀐 작업이 있어 전체 삭제를 중단했습니다.");
      return;
    }
    let deletedCount = 0;
    const deletedBlocks = [];
    const writes = [];
    for (const { file, snapshot, changes, blocks } of groups.values()) {
      const parts = Array.from(changes.keys(), line => getTaskDeleteRange(snapshot.lines, line));
      if (parts.includes(null)) {
        new Notice(blockedInsertion);
        return;
      }
      const ranges = mergeLineRanges(parts);
      if (!ranges.length) continue;
      writes.push({ file, snapshot, transform: lines => withoutRanges(lines, ranges) });
      deletedCount += ranges.reduce((count, range) => count + (range.to - range.from), 0);
      deletedBlocks.push(...blocks);
    }

    if (confirmBulk && deletedCount > 1 && !await confirmRemoval(this, deletedBlocks.length, deletedCount)) return;
    if (writes.length && !await this.history.commit(writes, deletedBlocks.length + "개 작업 삭제")) return;
    const root = this.ownBlocks.get(deletedBlocks[0])?.view.contentEl;
    if (root && deletedBlocks.some(block => getPlannerBlockShell(block) === root.ownerDocument.activeElement)) {
      root.focus({ preventScroll: true });
    }
    this.clearPlannerSelection();
    if (deletedCount > 0) {
      this.removePlannerBlocksFromDom(deletedBlocks);
      this.schedulePlannerTimelineRefresh();
      new Notice(
        missingCount > 0
          ? `${deletedCount}줄을 삭제했습니다. 원문이 불확실하거나 변경된 ${missingCount}개 작업은 남겼습니다.`
          : `${deletedCount}줄을 삭제했습니다.`,
      );
    } else if (missingCount > 0) {
      new Notice("작업의 원문을 확정할 수 없어 삭제하지 않았습니다.");
    }
  },

  removePlannerBlocksFromDom(blocks) {
    dedupePlannerBlocks(blocks).forEach((block) => {
      const shell = getPlannerBlockShell(block);
      if (shell?.isConnected) {
        shell.remove();
      } else if (block?.isConnected) {
        block.remove();
      }
    });
  },

  getSelectedTimelineBlocks() {
    const shells = new Set(this.timelineSelectedBlocks);
    shells.add(this.timelineSelection?.shell);
    shells.add(this.allDaySelectedShell);
    return Array.from(shells)
      .filter(shell => shell?.isConnected)
      .map((shell) => shell.querySelector(".rendered-markdown") || shell.querySelector(".content") || shell)
      .filter((block) => block instanceof Element && block.querySelector(".first-line-wrapper"));
  },

  async resolveIndexedTask(item, snapshots = new Map()) {
    const file = this.app.vault.getAbstractFileByPath(item.path);
    if (!isMarkdownFile(file) || (item[taskFile] && item[taskFile] !== file)) return null;
    if (!snapshots.has(file.path)) snapshots.set(file.path, this.readPlannerSourceSnapshot(file));
    const snapshot = await snapshots.get(file.path);
    if (!snapshot || this.app.vault.getAbstractFileByPath(item.path) !== file ||
        snapshot.lines[item.line] !== item.raw || !snapshot.taskLines.has(item.line)) return null;
    return { file, line: item.line, originalLine: item.raw, snapshot };
  },

  async resolvePlannerBlockSource(block, options = {}) {
    const owned = this.ownBlocks.get(block);
    if (owned) return block.isConnected ? this.resolveIndexedTask(owned.item, options.snapshots) : null;
    const firstLine = block.querySelector(".first-line-wrapper");
    const rawText = firstLine ? getOriginalFirstLineText(firstLine) : "";
    const pathHints = getPlannerBlockSourcePathCandidates(block);
    const resolved = pathHints.map((path) => this.resolveMarkdownFileFromPlannerPath(path));
    if (resolved.some((file) => !file || file.path !== resolved[0].path)) return null;
    const hinted = resolved.slice(0, 1);

    const mode = this.settings.sourceSearchMode || "vault";
    const line = getPlannerBlockLine(block);
    if (!hinted.length && line === null && !TASK_LINE_PATTERN.test(rawText) &&
        !firstLine?.querySelector('input[type="checkbox"], .task-list-item-checkbox')) {
      return null;
    }
    const blank = /^(?:\[\s?\]|\s*)$/.test(rawText) || isBlankPlannerTask(rawText);
    const metadataOnly = mode === "none" || !options.scanVault || blank;
    const snapshots = options.snapshots || new Map();
    const allDay = Boolean(getAllDayContainer(block));
    const rendered = parsePlannerSummary(rawText);
    rendered.title = canonicalPlannerSourceTitle(rendered.title);
    let files = hinted;
    if (!hinted.length && mode === "vault" && !metadataOnly) {
      if (this.indexReady && !this.index.pending.size && !this.index.failed.size) {
        files = Array.from(this.index.byTitle.get(rendered.title) || [],
          path => this.app.vault.getAbstractFileByPath(path));
        if (!files.every(isMarkdownFile)) return null;
      } else {
        files = this.app.vault.getMarkdownFiles();
      }
    }
    rendered.hasTaskTag = hasTag(rawText, "#task");
    const renderedDate = getDateFromTaskLine(rawText);
    let match = null;
    // Keep reads bounded and only retain matching notes across a batch edit.
    const batchSize = 8;
    for (let offset = 0; offset < files.length; offset += batchSize) {
      const batch = files.slice(offset, offset + batchSize);
      const data = await Promise.all(batch.map((file) =>
        snapshots.get(file.path) || this.readPlannerSourceSnapshot(file, !hinted.length)));
      for (let i = 0; i < batch.length; i += 1) {
        const file = batch[i];
        const snapshot = data[i];
        if (!snapshot) return null;
        for (const index of snapshot.taskLines) {
          const originalLine = snapshot.lines[index];
          if (blank ? !isBlankPlannerTask(originalLine) : !lineMatchesPlannerBlockSource(originalLine, rendered, renderedDate, allDay)) {
            continue;
          }
          if (match) return null;
          match = { file, line: index, originalLine, snapshot };
          snapshots.set(file.path, snapshot);
        }
      }
    }
    return metadataOnly && match?.line !== line ? null : match;
  },

  resolveMarkdownFileFromPlannerPath(value) {
    const raw = String(value || "").trim();
    if (!raw) {
      return null;
    }

    const literal = this.app.vault.getAbstractFileByPath(raw);
    if (isMarkdownFile(literal)) return literal;
    const candidates = [];
    try {
      const url = new URL(raw);
      const fileParam = url.searchParams.get("file") || url.searchParams.get("path");
      if (fileParam) {
        candidates.push(fileParam);
      }
      if (url.protocol === "app:" || url.protocol === "file:") {
        candidates.push(url.pathname);
      }
    } catch {
      // Plain Obsidian paths are expected here.
    }

    candidates.push(raw);
    for (const candidate of candidates) {
      const path = normalizePlannerSourcePath(candidate);
      if (!path) {
        continue;
      }
      const exact = this.app.vault.getAbstractFileByPath(path) ||
        (!/\.md$/i.test(path) && this.app.vault.getAbstractFileByPath(`${path}.md`));
      if (isMarkdownFile(exact)) {
        return exact;
      }
    }

    return null;
  },

  async readPlannerText(file, cached = false) {
    const editor = this.findOpenPlannerEditor(file);
    if (editor) return editor.getValue();
    const { vault } = this.app;
    return cached && vault.cachedRead ? vault.cachedRead(file) : vault.read(file);
  },

  async readPlannerSourceSnapshot(file, cached = false) {
    try {
      const text = await this.readPlannerText(file, cached);
      const lines = text.split(/\r?\n/);
      let tasks;
      return { text, lines, get taskLines() { return tasks ??= new Set(getPlannerSourceTaskLines(lines)); } };
    } catch {
      return null;
    }
  },

  replacePlannerLine(source, replacement, pins) {
    const { file, snapshot, line } = source;
    return this.updatePlannerFile(file, snapshot, lines => {
      lines[line] = replacement;
      return lines;
    }, pins?.length ? "시간·열 이동" : undefined, pins);
  },

  updatePlannerFile(file, snapshot, transform, label, pins) {
    return this.history.commit([{ file, snapshot, transform }], label, { pins });
  },

  async writePlannerFile({ file, path, before, after }, allowOpen) {
    const { vault, workspace } = this.app;
    const mode = this.settings.plannerEditMode;
    const open = allowOpen && (mode === "editor" || (mode !== "fast" && workspace.getActiveFile()?.path === path));
    const editor = await this.getEditorForFile(file, { open, focus: false });
    const currentFile = () => file.path === path && vault.getAbstractFileByPath(path) === file;
    if (!currentFile()) return false;
    if (editor) {
      if (editor.getValue() !== before) return false;
      replaceChangedEditorLines(editor, before, after);
      if (editor.getValue() !== after) return false;
    } else if (vault.process) {
      let written = false;
      await vault.process(file, current => {
        written = currentFile() && current === before;
        return written ? after : current;
      });
      if (!written) return false;
    } else {
      if (await vault.read(file) !== before || !currentFile()) return false;
      await vault.modify(file, after);
    }
    this.index.update(file, after);
    return true;
  },

  findOpenPlannerEditor(file) {
    // Reading mode exposes a hidden editor whose changes never reach the note.
    const editable = view => view?.file === file && view.editor && view.getMode?.() !== "preview";
    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (editable(activeView)) return activeView.editor;
    const leaves = this.app.workspace.getLeavesOfType?.("markdown") || [];
    return leaves.find(leaf => editable(leaf.view))?.view.editor || null;
  },

  async getEditorForFile(file, options = {}) {
    if (!file) {
      return null;
    }

    if (options.focus === false) {
      const editor = this.findOpenPlannerEditor(file);
      if (editor || !options.open) {
        return editor;
      }
    }

    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (activeView?.file === file) {
      if (options.focus === false) return null;
      return activeView.editor;
    }

    const leaves = this.app.workspace.getLeavesOfType?.("markdown") || [];
    const existingLeaf = leaves.find((leaf) => leaf.view?.file === file);
    if (existingLeaf?.view?.editor) {
      if (options.focus === false) return null;
      try {
        this.app.workspace.setActiveLeaf(existingLeaf, { focus: true });
      } catch {
        this.app.workspace.setActiveLeaf(existingLeaf, true, true);
      }
      existingLeaf.view.editor.focus?.();
      return existingLeaf.view.editor;
    }

    if (!options.open) {
      return null;
    }

    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { active: true });
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
    const view =
      leaf.view instanceof MarkdownView
        ? leaf.view
        : this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view?.file !== file || (options.focus === false && view.getMode?.() === "preview")) {
      return null;
    }
    view.editor?.focus?.();
    return view.editor || null;
  },
};
