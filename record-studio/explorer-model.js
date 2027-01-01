const { pathMatcher } = require("./model");

const order = new Intl.Collator("ko", { numeric: true });
const byName = (a, b) => order.compare(a.name, b.name) || order.compare(a.path, b.path);
const folder = entry => Array.isArray(entry?.children);
const isFile = entry => entry && !folder(entry);

function compareFiles(a, b, sort = "name", recordsByPath = null) {
  if (sort === "recent") {
    return ((b.stat?.mtime || 0) - (a.stat?.mtime || 0)) || byName(a, b);
  }
  if (sort === "form") {
    const fa = recordsByPath?.get(a.path)?.type || "";
    const fb = recordsByPath?.get(b.path)?.type || "";
    return Number(Boolean(fb)) - Number(Boolean(fa)) || order.compare(fa, fb) || byName(a, b);
  }
  return byName(a, b);
}

function files(vault, mode, path, query, pins, sort = "name", recordsByPath = null) {
  if (query.trim()) {
    return vault.getFiles().filter(pathMatcher(query))
      .sort((a, b) => compareFiles(a, b, sort, recordsByPath));
  }
  if (mode === "pins") {
    return [...new Set(pins)]
      .map(key => vault.getAbstractFileByPath(key)).filter(isFile);
  }
  if (mode === "recent") {
    return [...vault.getFiles()]
      .sort((a, b) => ((b.stat?.mtime || 0) - (a.stat?.mtime || 0)) || byName(a, b));
  }
  const parent = path === "/" ? vault.getRoot() : vault.getAbstractFileByPath(path);
  return folder(parent) ? [...parent.children].sort((a, b) => {
    const df = Number(folder(b)) - Number(folder(a));
    if (df) return df;
    return folder(a) ? byName(a, b) : compareFiles(a, b, sort, recordsByPath);
  }) : null;
}

function allFolders(vault) {
  const result = [];
  const walk = entry => {
    if (!folder(entry)) return;
    for (const child of entry.children) {
      if (!folder(child)) continue;
      if (child.name?.startsWith(".")) continue;
      result.push({ path: child.path, name: child.name });
      walk(child);
    }
  };
  walk(vault.getRoot());
  result.sort((a, b) => order.compare(a.path, b.path));
  return [{ path: "/", name: "보관함 최상위" }, ...result];
}

function displayName(file) {
  if (!file) return "";
  if (folder(file)) return file.name;
  if (file.extension === "md" || /\.md$/i.test(file.name)) {
    return file.name.replace(/\.md$/i, "");
  }
  return file.name;
}

function neighbors(vault, links, path, records = []) {
  const rows = new Map();
  function add(key, direction, count) {
    if (key === path || !(count > 0)) return;
    const file = vault.getAbstractFileByPath(key);
    if (!isFile(file)) return;
    if (!rows.has(key)) rows.set(key, { file, incoming: 0, outgoing: 0 });
    rows.get(key)[direction] = Math.max(count, rows.get(key)[direction]);
  }
  for (const [key, count] of Object.entries(links[path] || {})) add(key, "outgoing", count);
  for (const key in links) add(key, "incoming", links[key][path]);
  for (const r of records) {
    if (!r.source || r.sourceIssue) continue;
    if (r.path === path) add(r.source, "outgoing", 1);
    if (r.source === path) add(r.path, "incoming", 1);
  }
  return [...rows.values()].sort((a, b) => byName(a.file, b.file));
}

function pageOf(rows, page, size = 40) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const index = Math.max(0, Math.min(page, pages - 1));
  return { index, pages, items: rows.slice(index * size, (index + 1) * size) };
}

module.exports = { files, folder, neighbors, pageOf, allFolders, displayName };
