export function formatRefreshDebugReport(info) {
  const { dom } = info;
  const named = item => `${item.id} | ${item.name || "(no name)"}`;
  const section = (title, items, format = String) => [
    "", "## " + title, ...(items.length ? items.map(item => "- " + format(item)) : ["- (none)"]),
  ];
  const counts = (label, items) => [`- ${label}: ${items.length}`, ...items.map(item => "  - " + item)];
  return [
    "# Day Planner refresh debug", "",
    `Generated: ${info.generatedAt}`,
    `Active file: ${info.activeFile || "(none)"}`,
    `Active date: ${info.activeDate || "(none)"}`,
    `Selected planner plugin: ${info.selectedPlannerPlugin || "(none)"}`,
    ...section("Planner-like plugins", info.plannerPluginEntries, p => named(p) + " | " + (p.version || "(no version)")),
    ...section("Candidate commands", info.candidateCommands, named),
    ...section("Candidate settings", info.candidateSettings),
    ...section("Candidate function paths", info.functionPaths),
    "", "## DOM snapshot",
    ...counts("timeline views", dom.timelineViews),
    ...counts("task containers", dom.taskContainers),
    `- rendered blocks: ${dom.renderedBlocks}`,
    `- all-day blocks: ${dom.allDayBlocks}`,
    "", "## Console experiments",
    '- Run one command candidate with: app.commands.executeCommandById("COMMAND_ID")',
    "- If a function path looks promising, inspect the object from the logged debug info.",
  ].join("\n");
}

export function collectDebugFunctionPaths(root, options = {}) {
  const maxDepth = Number(options.maxDepth) || 2;
  const pattern = options.pattern || /refresh|reload|render|update/i;
  const paths = [];
  const seen = new WeakSet();

  const visit = (value, path, depth) => {
    if (!value || (typeof value !== "object" && typeof value !== "function")) {
      return;
    }
    if (seen.has(value) || depth > maxDepth) {
      return;
    }
    seen.add(value);

    const keys = new Set();
    let proto = value;
    for (let level = 0; proto && level < 3; level += 1) {
      Object.getOwnPropertyNames(proto).forEach((key) => keys.add(key));
      proto = Object.getPrototypeOf(proto);
    }

    Array.from(keys)
      .sort()
      .forEach((key) => {
        if (
          key === "constructor" ||
          key === "__proto__" ||
          key === "prototype" ||
          key === "caller" ||
          key === "callee" ||
          key === "arguments"
        ) {
          return;
        }

        if (path === "plugin" && key === "app") {
          return;
        }

        let child;
        try {
          child = value[key];
        } catch {
          return;
        }

        const childPath = path ? `${path}.${key}` : key;
        if (typeof child === "function") {
          if (pattern.test(childPath)) {
            paths.push(childPath);
          }
          return;
        }

        if (
          child &&
          typeof child === "object" &&
          depth < maxDepth &&
          /view|store|state|setting|timeline|planner|api|workspace|scroll|refresh|render|plugin/i.test(
            childPath,
          )
        ) {
          visit(child, childPath, depth + 1);
        }
      });
  };

  visit(root, "plugin", 0);
  return Array.from(new Set(paths)).slice(0, 120);
}

export function describeDebugValue(value) {
  if (value === null) {
    return "null";
  }
  if (value === undefined) {
    return "undefined";
  }
  if (typeof value === "string") {
    return JSON.stringify(value.length > 80 ? `${value.slice(0, 77)}...` : value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.length} items]`;
  }
  if (typeof value === "object") {
    return `{${Object.keys(value).slice(0, 5).join(", ")}}`;
  }
  return typeof value;
}

export function describeDebugElement(el) {
  if (!(el instanceof Element)) {
    return "(not an element)";
  }
  const rect = el.getBoundingClientRect();
  const classes = Array.from(el.classList || []).join(".");
  return `${el.tagName.toLowerCase()}${classes ? `.${classes}` : ""} ${Math.round(rect.width)}x${Math.round(rect.height)} scrollTop=${Math.round(el.scrollTop || 0)}`;
}
