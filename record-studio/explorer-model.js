const { pathMatcher } = require("./model");

const order = new Intl.Collator("ko", { numeric:true });
const byName = (a,b) => order.compare(a.name,b.name) || order.compare(a.path,b.path);
const folder = entry => Array.isArray(entry?.children);
const isFile = entry => entry && !folder(entry);

function files(vault, mode, path, query, pins) {
  if (query.trim()) return vault.getFiles().filter(pathMatcher(query)).sort(byName);
  if (mode === "pins") return [...new Set(pins)]
    .map(key => vault.getAbstractFileByPath(key)).filter(isFile);
  if (mode === "recent") return [...vault.getFiles()]
    .sort((a,b) => b.stat.mtime - a.stat.mtime || byName(a,b));
  const parent = path === "/" ? vault.getRoot() : vault.getAbstractFileByPath(path);
  return folder(parent) ? [...parent.children].sort((a,b) =>
    Number(folder(b)) - Number(folder(a)) || byName(a,b)) : null;
}

function neighbors(vault, links, path, records=[]) {
  const rows = new Map();
  function add(key, direction, count) {
    if (key === path || !(count > 0)) return;
    const file = vault.getAbstractFileByPath(key);
    if (!isFile(file)) return;
    if (!rows.has(key)) rows.set(key,{file,incoming:0,outgoing:0});
    rows.get(key)[direction] = Math.max(count,rows.get(key)[direction]);
  }
  for (const [key,count] of Object.entries(links[path] || {})) add(key,"outgoing",count);
  for (const key in links) add(key,"incoming",links[key][path]);
  for (const r of records) {
    if(!r.source || r.sourceIssue) continue;
    if(r.path===path) add(r.source,"outgoing",1);
    if(r.source===path) add(r.path,"incoming",1);
  }
  return [...rows.values()].sort((a,b) => byName(a.file,b.file));
}

function pageOf(rows, page, size = 40) {
  const pages = Math.max(1,Math.ceil(rows.length / size));
  const index = Math.max(0,Math.min(page,pages-1));
  return {index,pages,items:rows.slice(index*size,(index+1)*size)};
}

module.exports = { files, folder, neighbors, pageOf };
