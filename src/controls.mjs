import { Notice, setIcon } from "obsidian";
import { AREA_APPEARANCE_OPTIONS, AREA_EMPHASIS_OPTIONS, UNCATEGORIZED_AREA } from "./config.mjs";
import { normalizeAreaKey, getPickerLibrary, normalizeCssColor, normalizeHexColor, updatePluginAreaOption } from "./areas.mjs";

export function dropdown(parent, label, choices, cls = "dropdown") {
  const el = parent.createEl("select", { cls, attr: { "aria-label": label } });
  for (const [value, text] of choices) el.createEl("option", { value: String(value), text });
  return el;
}

export function formActions(parent, modal, text) {
  parent.createEl("button", { text: "취소", attr: { type: "button" } }).onclick = () => modal.close();
  return parent.createEl("button", { text, cls: "mod-cta", attr: { type: "submit" } });
}

export function button(parent, icon, label, action, title = label) {
  const el = parent.createEl("button", {
    cls: "clickable-icon", attr: { type: "button", "aria-label": label, title },
  });
  setIcon(el, icon);
  el.addEventListener("click", action);
  return el;
}

// Both editors use the same allowed styles and persist per-area overrides.
export function areaStyleOptions(plugin, area) {
  const fields = [];
  if (normalizeAreaKey(area) !== UNCATEGORIZED_AREA) {
    fields.push({ key: "areaAppearances", name: "배지 외형", choices: AREA_APPEARANCE_OPTIONS,
      value: plugin.getAreaAppearanceFor(area), data: "dpcAppearance", desc: "이 area 카드에만 적용됩니다." });
  }
  fields.push({ key: "areaEmphases", name: "강조", choices: AREA_EMPHASIS_OPTIONS,
    value: plugin.getAreaEmphasisFor(area), data: "dpcEmphasis",
    desc: "카드 테두리, 배경, 그림자 강조를 이 area에만 적용합니다." });
  return fields;
}

// The settings panel uses a popup; the property dialog supplies its own palette host.
export function areaColorField(row, plugin, area, color, changed, palette) {
  const swatch = row.createEl("button", {
    cls: "dpc-area-color-swatch",
    attr: { type: "button", "aria-label": area + (palette ? " 색상 변경" : " 색상 선택") },
  });
  swatch.style.setProperty("--dpc-row-color", color);
  row.createDiv({ cls: "dpc-area-color-name", text: palette ? "색상" : area });
  const input = row.createEl("input", {
    cls: "dpc-area-color-input",
    attr: { type: "text", "aria-label": area + " 색상 코드", spellcheck: "false", value: color },
  });
  const native = row.createEl("input", {
    cls: "dpc-native-color-input",
    attr: { type: "color", value: normalizeHexColor(color) || "#00bcd4", tabindex: "-1" },
  });

  let picker;
  function close() {
    const current = picker;
    picker = null;
    try { current?.destroy(); } catch { /* Already detached by Obsidian. */ }
  }
  async function save(value) {
    const next = normalizeCssColor(value);
    if (!next) {
      input.value = color;
      return new Notice("색상은 #00BCD4 같은 hex 또는 유효한 CSS 색상으로 입력하세요.");
    }
    color = input.value = next;
    swatch.style.setProperty("--dpc-row-color", next);
    if (palette) changed(next);
    await updatePluginAreaOption(plugin, "areaStyles", area, next);
    if (!palette) changed(next);
  }

  input.onchange = () => save(input.value);
  input.onkeydown = event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    return save(input.value);
  };
  native.oninput = () => save(native.value);
  swatch.onclick = () => {
    if (picker) return close();
    const Picker = getPickerLibrary();
    if (!Picker) return native.click();
    picker = new Picker({
      parent: palette || swatch, popup: palette ? false : "bottom", color,
      alpha: false, editor: true, editorFormat: "hex", cancelButton: true,
      onDone: value => {
        if (palette) close();
        return save(value.hex || value.rgbaString);
      },
      onClose: palette ? undefined : close,
    });
    if (!palette) return picker.show();
    const cancel = palette.querySelector(".picker_cancel button");
    if (cancel) {
      cancel.textContent = "취소";
      cancel.addEventListener("click", close);
    }
    const apply = palette.querySelector(".picker_done button");
    if (apply) apply.textContent = "적용";
  };
  return close;
}
