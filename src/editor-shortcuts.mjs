import { EditorSuggest, Notice } from "obsidian";
import { plannerMarkdownLines } from "./source.mjs";
import { completions, expandShortcut, shortcutTrigger, taskPrefix } from "./shortcuts.mjs";
import { hasTag, toAreaTag } from "./tasks.mjs";
import { defaultArea, explicitArea, rememberArea } from "./area-defaults.mjs";
import { TASK_LINE_PATTERN, UNCATEGORIZED_AREA } from "./config.mjs";
import { normalizeAreaKey } from "./areas.mjs";

function isMarkdown(editor, cursor) {
  const lines = editor.getRange({ line: 0, ch: 0 }, cursor).split("\n");
  for (const n of plannerMarkdownLines(lines)) {
    if (n === cursor.line) return true;
  }
  return false;
}

// Let Obsidian handle Enter (including IME and suggestion acceptance) first.
export function finishTypedTask(plugin, event) {
  if ((!plugin.settings.areaFromHeading && !plugin.settings.rememberArea) ||
      event.isComposing || event.keyCode === 229 || event.repeat || event.shiftKey ||
      event.ctrlKey || event.altKey || event.metaKey || !event.target?.closest?.(".markdown-source-view")) return;
  const editor = plugin.getActiveMarkdownEditor();
  if (!editor || editor.somethingSelected() || editor.listSelections().length !== 1) return;
  const cursor = editor.getCursor();
  const line = editor.getLine(cursor.line);
  const prefix = line.match(TASK_LINE_PATTERN)?.[0];
  if (!prefix || cursor.ch !== line.length || !hasTag(line, "#task") ||
      !/^[ \t]*[-*+]\s+\[ \]/.test(prefix) || !isMarkdown(editor, cursor)) return;
  const count = editor.lineCount();
  window.setTimeout(() => {
    if (plugin.getActiveMarkdownEditor() !== editor || editor.lineCount() !== count + 1 ||
        editor.getCursor().line !== cursor.line + 1 || editor.getLine(cursor.line) !== line) return;
    const existing = explicitArea(line);
    const area = existing || defaultArea(plugin, editor, cursor.line);
    if (!existing && area && area !== UNCATEGORIZED_AREA) {
      const ch = prefix.length + (line.slice(prefix.length).match(/^#task(?=\s|$)/)?.[0].length || 0);
      const tag = toAreaTag(area);
      editor.replaceRange(ch === prefix.length ? tag + " " : " " + tag, { line: cursor.line, ch });
    }
    rememberArea(plugin, area);
  }, 0);
}

export function registerShortcuts(plugin) {
  plugin.addCommand({
    id: "make-task-at-cursor",
    name: "현재 줄을 작업으로 만들기",
    editorCallback(editor) {
      const cursor = editor.getCursor();
      const line = editor.getLine(cursor.line);
      const { offset, insert, body } = taskPrefix(line);
      if (editor.somethingSelected() || !isMarkdown(editor, { line: cursor.line, ch: line.length }) ||
          /^(?:#{1,6}\s|>|(?:\d+[.)])\s|---$|\||%%|<!--|!\[\[)/.test(body)) {
        new Notice("일반 문장이나 목록 한 줄에 커서를 놓아 주세요.");
        return;
      }
      const existing = explicitArea(line);
      const area = existing || defaultArea(plugin, editor);
      const addArea = !existing && area && area !== UNCATEGORIZED_AREA;
      const text = insert + (addArea ? toAreaTag(area) + " " : "");
      if (!text) return;
      editor.replaceRange(text, { line: cursor.line, ch: offset });
      editor.setCursor({ line: cursor.line, ch: Math.max(cursor.ch, offset) + text.length });
      rememberArea(plugin, area);
    },
  });

  class TaskSuggest extends EditorSuggest {
    onTrigger(cursor, editor) {
      if (!plugin.settings.taskShortcuts || editor.somethingSelected()) return null;
      const line = editor.getLine(cursor.line);
      const token = shortcutTrigger(line, cursor.ch);
      if (!token || !isMarkdown(editor, cursor)) return null;
      if (!completions(line, plugin.settings, token.query).length) return null;
      return { start: { line: cursor.line, ch: token.start }, end: cursor, query: token.query };
    }

    getSuggestions({ editor, start, query }) {
      const line = editor.getLine(start.line);
      const items = completions(line, plugin.settings, query);
      if (query || explicitArea(line)) return items;
      const area = defaultArea(plugin, editor, start.line);
      if (!area || area === UNCATEGORIZED_AREA) return items;
      const index = items.findIndex(item => item.area === normalizeAreaKey(area));
      const preferred = index < 0 ? { area, shortcut: "" } : items.splice(index, 1)[0];
      items.unshift({ ...preferred, preferred: true });
      return items;
    }

    renderSuggestion({ area, shortcut, preferred }, el) {
      el.addClass("dpc-task-suggestion");
      const swatch = el.createSpan();
      swatch.style.backgroundColor = plugin.getAreaColor(area || "미분류");
      el.createSpan({ text: area || "작업" });
      el.createEl("small", { text: area ? toAreaTag(area) : "#task" });
      el.createEl("kbd", { text: preferred ? "추천" : ";" + shortcut });
    }

    selectSuggestion({ area }) {
      if (!this.context) return;
      const { editor, start, end, query } = this.context;
      const line = editor.getLine(start.line);
      const cursor = editor.getCursor();
      const trigger = this.onTrigger(cursor, editor);
      if (!trigger || cursor.line !== end.line || cursor.ch !== end.ch ||
          trigger.start.ch !== start.ch || trigger.query !== query ||
          !this.getSuggestions(this.context).some(item => item.area === area)) return;
      const edit = expandShortcut(line, start.ch, end.ch, area);
      editor.replaceRange(edit.text, { line: start.line, ch: edit.offset }, end);
      editor.setCursor({ line: start.line, ch: edit.cursor });
      rememberArea(plugin, explicitArea(line) || area);
    }
  }
  plugin.registerEditorSuggest(new TaskSuggest(plugin.app));
}
