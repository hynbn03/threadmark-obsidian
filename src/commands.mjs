import { Notice } from "obsidian";
import { PlannedTaskModal, SortedPlannerListModal } from "./dialogs.mjs";
import { blockedInsertion, canInsertMarkdown, getPlannerSourceTaskLines, plannerHeadingLines, mergeLineRanges, withoutRanges } from "./source.mjs";
import { convertLine } from "./tasks.mjs";
import { insertTaskLines, replaceChangedEditorLines, collectTopLevelTaskBlocks, compareTaskBlocks, sortedPlannerHeading, renderSortedPlannerSection, markInactive } from "./lists.mjs";

export const commandsActions = {
  convertEditorRange(editor) {
    const from = editor.getCursor("from");
    const to = editor.getCursor("to");
    const end = to.line > from.line && to.ch === 0 ? to.line - 1 : to.line;
    this.convertWholeEditor(editor, from.line, end);
  },

  convertWholeEditor(editor, start = 0, end = Infinity) {
    const date = this.getActiveDailyDate();
    if (!date) return new Notice("Daily note 파일명에서 YYYY-MM-DD 날짜를 찾지 못했습니다.");
    const markers = this.getMarkerTags();
    const original = editor.getValue();
    const lines = original.split("\n");
    let changedCount = 0;
    for (const index of getPlannerSourceTaskLines(lines)) {
      if (index < start || index > end) continue;
      const converted = convertLine(lines[index], date, this.settings, markers);
      if (converted.changed) {
        lines[index] = converted.text;
        changedCount += 1;
      }
    }

    if (changedCount === 0) {
      new Notice("변환할 #today/#timeline task가 없습니다.");
      return;
    }

    replaceChangedEditorLines(editor, original, lines.join("\n"));
    new Notice(`${changedCount}개 task에 scheduled date를 추가했습니다.`);
  },

  handleAutoConvert(editor) {
    if (!this.settings.autoConvertMarkerTags || this.autoConverting || this.history.busy) {
      return;
    }

    const date = this.getActiveDailyDate();
    if (!date) {
      return;
    }

    const cursor = editor.getCursor();
    const line = editor.getLine(cursor.line);
    const converted = convertLine(line, date, this.settings, this.getMarkerTags());
    if (!converted.changed || editor !== this.getActiveMarkdownEditor() ||
        !getPlannerSourceTaskLines(editor.getValue().split("\n")).includes(cursor.line)) {
      return;
    }

    this.autoConverting = true;
    try {
      editor.replaceRange(converted.text, { line: cursor.line, ch: 0 }, { line: cursor.line, ch: line.length });
      const delta = converted.text.length - line.length;
      editor.setCursor({ line: cursor.line, ch: Math.max(0, cursor.ch + delta) });
    } finally {
      window.setTimeout(() => {
        this.autoConverting = false;
      }, 0);
    }
  },

  openTaskModal(editor) {
    const date = this.getActiveDailyDate();
    if (!date) {
      new Notice("Daily note 파일명에서 YYYY-MM-DD 날짜를 찾지 못했습니다.");
      return;
    }

    new PlannedTaskModal(this.app, this, editor, date).open();
  },

  insertTask(editor, taskLine, area, options = {}) {
    const mode = options.mode || this.settings.insertMode || "auto-time";
    if (mode === "auto-time" || mode === "area-heading") {
      const areas = this.settings.areaFromHeading ? this.getAreas() : null;
      const text = editor.getValue();
      const lines = insertTaskLines(text.split("\n"), taskLine, this.settings.todoHeading, areas,
        mode === "area-heading" ? area : undefined);
      if (!lines) {
        new Notice(blockedInsertion);
        return false;
      }
      replaceChangedEditorLines(editor, text, lines.join("\n"));
      this.schedulePlannerTimelineRefresh();
      return;
    }

    if (editor.getSelection()) {
      editor.replaceSelection(taskLine);
      return;
    }

    const cursor = editor.getCursor();
    const currentLine = editor.getLine(cursor.line);
    const prefix = currentLine.slice(0, cursor.ch).trim() ? "\n" : "";
    editor.replaceSelection(prefix + taskLine + "\n");
    this.schedulePlannerTimelineRefresh();
  },

  insertTasksQueryTemplate(editor) {
    const template = [
      "## 오늘 task - 카테고리별",
      "",
      "```tasks",
      "not done",
      "scheduled today",
      'group by function task.tags.filter((tag) => tag.includes("#area/"))',
      "sort by scheduled",
      "short mode",
      "```",
      "",
      "## 마감 임박",
      "",
      "```tasks",
      "not done",
      "due before in 7 days",
      "sort by due",
      "short mode",
      "```",
      "",
    ].join("\n");

    editor.replaceSelection(template);
  },

  sortableTasks(lines) {
    return collectTopLevelTaskBlocks(lines, 0, lines.length, {
      date: this.getActiveDailyDate(), requirePlannerTask: true,
    });
  },

  openSortedPlannerListModal(editor, mode) {
    const original = editor.getValue();
    const blocks = this.sortableTasks(original.split("\n"));
    if (blocks.length === 0) {
      new Notice("정렬할 top-level planner task를 찾지 못했습니다.");
      return;
    }

    new SortedPlannerListModal(this.app, {
      count: blocks.length,
      mode,
      onChoose: (action) => {
        if (editor.getValue() !== original) {
          new Notice("정렬 중 노트가 변경되었습니다. 정렬 명령을 다시 실행하세요.");
          return;
        }
        this.buildSortedPlannerList(editor, mode, action, blocks);
      },
    }).open();
  },

  buildSortedPlannerList(editor, mode, action, sourceBlocks) {
    const original = editor.getValue();
    const lines = original.split("\n");
    const blocks = sourceBlocks || this.sortableTasks(lines);
    if (blocks.length === 0) {
      new Notice("정렬할 task가 없습니다.");
      return;
    }

    const heading = sortedPlannerHeading(mode, this.settings.todoHeading);
    const existing = plannerHeadingLines(lines).findIndex((line) => line.trimEnd() === heading);
    if (existing !== -1) {
      // A generated section can contain new notes or edits. Never delete by heading alone.
      new Notice("같은 정렬 목록이 이미 있습니다. 기존 목록을 확인한 뒤 제목을 바꾸거나 제거하세요.");
      return;
    }
    const sortedBlocks = [...blocks].sort((a, b) => compareTaskBlocks(a, b, mode));
    const generatedSection = renderSortedPlannerSection(
      sortedBlocks,
      mode,
      action,
      this.settings.todoHeading,
    );
    const ranges = mergeLineRanges(blocks);
    const nextLines = action === "replace" ? withoutRanges(lines, ranges) : lines;
    if (action === "keep-new") {
      const tasks = new Set(getPlannerSourceTaskLines(lines));
      for (const { from, to } of ranges) {
        for (let i = from; i < to; i++) if (tasks.has(i)) nextLines[i] = markInactive(lines[i]);
      }
    }

    if (nextLines.at(-1)?.trim()) nextLines.push("");
    if (!canInsertMarkdown(nextLines) || !canInsertMarkdown(generatedSection.split("\n"))) {
      new Notice(blockedInsertion);
      return;
    }
    nextLines.push(generatedSection);
    replaceChangedEditorLines(editor, original, nextLines.join("\n"));
    this.schedulePlannerTimelineRefresh();
    new Notice(`${blocks.length}개 task를 ${mode === "time" ? "시간순" : "카테고리별"}으로 정렬했습니다.`);
  },
};
