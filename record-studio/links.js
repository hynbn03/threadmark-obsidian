// A live TFile identifies a rename within this session. ctime is only a
// conservative warning across restarts, not a permanent file identifier.
const bound = Symbol("observed source");
const current = (vault,path) => {
  const f=path && vault.getAbstractFileByPath(path);
  return f?.extension && f.path===path ? f : null;
};
function stamp(row) {
  if(!row.fields.$origin) return {};
  try {
    const [created,line]=JSON.parse(row.fields.$origin);
    if(Number.isFinite(created) && typeof line==="string") {
      const value=decodeURIComponent(line);
      if(!value || /^(?:\[\[[^\[\]\r\n]+\]\]|\[[^\r\n]*\]\([^\r\n]+\))$/.test(value))
        return {created,line:value};
    }
  } catch {}
  return {invalid:true};
}
function movedSource(vault,row) {
  const seen=row[bound];
  return seen && seen.path!==row.source && current(vault,seen.path)===seen ? seen : null;
}
function inspect(vault,row) {
  if(!row.source) return "";
  if(row.path===row.source) return "자기 참조";
  const file=current(vault,row.source), seen=row[bound];
  if(movedSource(vault,row)) return "출처 이동";
  if(!file) return "출처 없음";
  const id=stamp(row);
  if(id.invalid || (id.created && id.created!==file.stat?.ctime) || (bound in row && seen!==file))
    return "출처 확인 필요";
  return "";
}
function observe(vault,row,old) {
  if(!row.source) return row;
  const same=old && old.source===row.source && old.created===row.created &&
    old.fields.$origin===row.fields.$origin && bound in old;
  const file=same ? old[bound] : current(vault,row.source);
  const next=bound in row ? row : {...row,[bound]:file};
  const issue=inspect(vault,next);
  return next.sourceIssue===issue ? next : {...next,sourceIssue:issue};
}
function linkFor(app,file,from="기록실/새 기록.md",fragment="") {
  if(!file || current(app.vault,file.path)!==file || /[#|\[\]\r\n]/.test(file.path))
    throw Error("링크 대상을 확인하세요. 파일 경로에 #, |, 대괄호를 사용할 수 없습니다.");
  const link=app.fileManager.generateMarkdownLink(file,from,fragment).replace(/^!/,"");
  // Do not let another file with the same basename redirect a short wikilink.
  if(!link.startsWith("[[")) return link;
  const path=file.path.replace(/\.md$/i,"");
  const resolved=app.metadataCache?.getFirstLinkpathDest(path,from);
  if(resolved && resolved!==file) throw Error("동명 파일이 있습니다. 경로를 확인하세요.");
  return "[["+path+fragment+"]]";
}
function attach(row,file,line="") {
  if(!file?.extension || row.path===file.path) throw Error("다른 출처를 선택하세요.");
  const fields={...row.fields,$origin:JSON.stringify([file.stat?.ctime||0,encodeURIComponent(line)])};
  return {...row,fields,source:file.path,[bound]:file,sourceIssue:"",body:line||row.body};
}
function sourceBody(row) {
  const old=stamp(row).line;
  const owned=old && row.body.split(/\r?\n/,1)[0]===old;
  const body=owned ? row.body.slice(old.length).replace(/^\r?\n/,"") : row.body;
  return {owned,body};
}
// Read only the original generated link, never an arbitrary link in the text.
function sourceAnchor(row) {
  const line=stamp(row).line;
  const id=line?.match(/#(?:\^|%5[Ee])([A-Za-z0-9-]+)(?:\]\]|\))$/)?.[1];
  return id ? "^"+id : null;
}
function rebind(row,file,line="") {
  const fields={...row.fields};
  const {owned,body}=sourceBody(row);
  delete fields.$task;
  delete fields.$origin;
  const clean={...row,fields,body,source:"",sourceIssue:""};
  delete clean[bound];
  if(!file) return clean;
  // Preserve clips and arbitrary prose. Replace only a still-owned first line.
  const replacement=owned ? line : "";
  const next=attach(clean,file,replacement);
  if(replacement && body) next.body+="\n"+body;
  return next;
}
function checkLinks(vault,row,refs) {
  if(row.source && inspect(vault,row)) throw Error("출처가 변경됐습니다. 출처를 다시 지정하거나 해제하세요.");
  for(const [link,{path,file}] of refs || []) {
    if(row.body.includes(link) && current(vault,path)!==file)
      throw Error("연결한 노트가 변경됐습니다. 본문 링크를 다시 선택하세요: "+path);
  }
}
function snapshot(editor,file) {
  return {path:file.path,text:editor.getValue(),start:{...editor.getCursor("from")},pos:{...editor.getCursor("to")}};
}
function sameEditor(app,editor,file,before) {
  const active=app.workspace.activeEditor;
  if(app.workspace.getActiveFile()!==file || (active?.editor && active.editor!==editor) ||
     current(app.vault,before.path)!==file)return false;
  const cursor=editor.getCursor("to"),start=editor.getCursor("from");
  return start.line===before.start.line && start.ch===before.start.ch &&
    cursor.line===before.pos.line && cursor.ch===before.pos.ch && editor.getValue()===before.text;
}
function insertionLine(app,editor,file,before) {
  if(!sameEditor(app,editor,file,before))throw Error("노트 또는 커서 위치가 바뀌었습니다. 다시 선택하세요.");
  const {text,pos}=before;
  const lines=text.replace(/^\ufeff/,"").split(/\r?\n/);
  if(/^---\s*$/.test(lines[0]) && !lines.slice(1,pos.line).some(s=>/^(?:---|\.\.\.)\s*$/.test(s)))
    throw Error("속성 영역이 아닌 본문에 커서를 놓으세요.");
  let fence;
  for(const line of lines.slice(0,pos.line+1)) {
    const match=line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/);
    if(!match) continue;
    if(!fence) fence=match[1];
    else if(match[1].startsWith(fence) && !match[2].trim()) fence=null;
  }
  if(fence || /^ {0,3}(\x60{3,}|~{3,})/.test(lines[pos.line])) throw Error("코드 블록 밖에 커서를 놓으세요.");
  const prefix=lines[pos.line].slice(0,pos.ch);
  if(prefix.endsWith("!") || prefix.lastIndexOf("[[")>prefix.lastIndexOf("]]") ||
    (prefix.match(/\x60+/g)||[]).length%2)
    throw Error("코드나 링크 안이 아닌 일반 본문에 커서를 놓으세요.");
  return lines[pos.line];
}
function insertAt(app,editor,file,before,target,link) {
  const {path,pos}=before;
  const line=insertionLine(app,editor,file,before);
  if(current(app.vault,target.path)!==target || file===target)
    throw Error("노트 또는 커서 위치가 바뀌었습니다. 다시 선택하세요.");
  if(line.includes(link) || app.metadataCache?.getFileCache(file)?.links?.some(l=>
    l.position.start.line===pos.line && line.includes(l.original) &&
    app.metadataCache.getFirstLinkpathDest(l.link.split("#")[0],path)===target))
    throw Error("이 줄에는 이미 기록 링크가 있습니다.");
  editor.replaceRange(link,pos);
}
module.exports={sourceBody,sourceAnchor,movedSource,current,inspect,observe,linkFor,attach,rebind,checkLinks,snapshot,sameEditor,insertAt,insertionLine};
