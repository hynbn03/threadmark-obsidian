"use strict";
const {Notice,loadMathJax,renderMath,finishRenderMath,loadMermaid}=require("obsidian");
const {action,choice,strip}=require("./ui");
const B=require("./blocks");
const {EditorView,highlightActiveLine,lineNumbers,keymap}=require("@codemirror/view");
const {Compartment,EditorState}=require("@codemirror/state");
const {history,historyKeymap,defaultKeymap,indentMore,indentLess}=require("@codemirror/commands");
const {syntaxHighlighting,StreamLanguage,HighlightStyle,bracketMatching,foldGutter,indentOnInput}=require("@codemirror/language");
const {search,searchKeymap,openSearchPanel,highlightSelectionMatches}=require("@codemirror/search");
const {tags}=require("@lezer/highlight");
const syntax=HighlightStyle.define([
  {tag:[tags.keyword,tags.operatorKeyword,tags.bool,tags.null],color:"var(--code-keyword)"},
  {tag:[tags.string,tags.special(tags.string)],color:"var(--code-string)"},
  {tag:[tags.number,tags.literal],color:"var(--code-value)"},
  {tag:tags.comment,color:"var(--code-comment)",fontStyle:"italic"},
  {tag:[tags.function(tags.variableName),tags.propertyName],color:"var(--code-function)"},
  {tag:[tags.typeName,tags.tagName,tags.className],color:"var(--code-tag)"}
]);
const languages={"":"Text",javascript:"JavaScript",typescript:"TypeScript",jsx:"JSX",tsx:"TSX",json:"JSON",python:"Python",sql:"SQL",html:"HTML",css:"CSS",yaml:"YAML",xml:"XML",bash:"Bash",r:"R",c:"C",cpp:"C++",java:"Java",csharp:"C#",rust:"Rust",go:"Go",latex:"LaTeX"};
function grammar(lang){
  const mode=lang.toLowerCase().split(/\s/)[0];
  switch(mode){
    case "js":case "javascript":case "ts":case "typescript":case "jsx":case "tsx":
      return require("@codemirror/lang-javascript").javascript({typescript:mode.startsWith("t"),jsx:mode.endsWith("x")});
    case "json":return require("@codemirror/lang-json").json();
    case "py":case "python":return require("@codemirror/lang-python").python();
    case "sql":return require("@codemirror/lang-sql").sql();
  }
  const loaders={
    latex:()=>require("@codemirror/legacy-modes/mode/stex").stexMath,
    html:()=>require("@codemirror/legacy-modes/mode/xml").html,
    xml:()=>require("@codemirror/legacy-modes/mode/xml").xml,
    css:()=>require("@codemirror/legacy-modes/mode/css").css,
    yaml:()=>require("@codemirror/legacy-modes/mode/yaml").yaml,
    bash:()=>require("@codemirror/legacy-modes/mode/shell").shell,
    r:()=>require("@codemirror/legacy-modes/mode/r").r,
    rust:()=>require("@codemirror/legacy-modes/mode/rust").rust,
    go:()=>require("@codemirror/legacy-modes/mode/go").go,
  };
  const parser=Object.hasOwn(loaders,mode)?loaders[mode]():mode?require("@codemirror/legacy-modes/mode/clike")[mode]:null;
  return parser?.token?StreamLanguage.define(parser):[];
}
const diagrams={
  flow:["흐름도","flowchart LR\n  A[Start] --> B{Ready?}\n  B -->|Yes| C[Finish]\n  B -->|No| D[Review]\n  D --> B"],
  sequence:["시퀀스","sequenceDiagram\n  Alice->>Bob: Request\n  Bob-->>Alice: Response"],
  mind:["마인드맵","mindmap\n  root((Topic))\n    Ideas\n      A\n      B\n    Plan"],
  state:["상태도","stateDiagram-v2\n  [*] --> Draft\n  Draft --> Ready\n  Ready --> [*]"]
};
const formulae=[["분수","\\frac{#}{b}"],["근호","\\sqrt{#}"],["거듭제곱","{#}^{2}"],["아래첨자","{#}_{i}"],["적분","\\int_{a}^{b} #\\,dx"],["합","\\sum_{i=1}^{n} #_i"],["극한","\\lim_{x\\to 0} #"],["행렬","\\begin{bmatrix}# & b \\\\ c & d\\end{bmatrix}"],["정렬","\\begin{aligned}# &= b \\\\ c &= d\\end{aligned}"]];
let serial=0;
function sourceEditor(ctx){
  const {editor,tools,preview,kind,block,refresh}=ctx;
  const math=kind==="math",diagram=kind==="diagram",code=kind==="code";
  const lang=block.lang||"";
  const choices={...languages};
  if(!Object.hasOwn(choices,lang))Object.defineProperty(choices,lang,{value:lang,enumerable:true});
  const mode=diagram?null:math?choice(tools,"수식 배치",{display:"독립 수식",inline:"본문 수식"},block.inline?"inline":"display"):choice(tools,"언어",choices,lang);
  const syntaxMode=new Compartment(),wrap=new Compartment(),lock=new Compartment();
  const editable=enabled=>[EditorView.editable.of(enabled),EditorState.readOnly.of(!enabled)];
  const parent=editor.createDiv("rs-b-code");
  const info=editor.createDiv("rs-b-meta");
  let locked=false,wrapped=true,release=()=>{};
  const fmt=code?action(tools,"braces","JSON 정렬",()=>{
    try{
      const raw=view.state.doc.toString();JSON.parse(raw);
      // Keep number literals, key order and even duplicate keys intact.
      let out="",pad=0,quoted=false,escaped=false;
      for(const ch of raw){
        if(quoted){out+=ch;if(!escaped&&ch==='"')quoted=false;escaped=!escaped&&ch==="\\";continue;}
        if(ch==='"')quoted=true;
        if(/\s/.test(ch))continue;
        if(ch==="}"||ch==="]")out+="\n"+"  ".repeat(--pad);
        out+=ch;
        if(ch===":")out+=" ";
        if(ch==="{"||ch==="["){if(++pad>80)throw Error("JSON");}
        if("{[,".includes(ch))out+="\n"+"  ".repeat(pad);
        if(out.length>B.maxSize)throw Error("JSON");
      }
      replace(out);
    }catch{new Notice("JSON 형식과 크기를 확인하세요.");}
  },"JSON"):null;
  const language=()=>diagram?[]:grammar(math?"latex":mode.value);
  const view=new EditorView({parent,root:editor.ownerDocument,doc:block.source||(!block.kind&&diagram?diagrams.flow[1]:""),
    extensions:[history(),lineNumbers(),highlightActiveLine(),foldGutter(),bracketMatching(),indentOnInput(),
      search({top:true}),highlightSelectionMatches(),syntaxHighlighting(syntax),syntaxMode.of(language()),wrap.of(EditorView.lineWrapping),
      lock.of(editable(true)),keymap.of([...historyKeymap,...searchKeymap,...defaultKeymap]),
      EditorView.contentAttributes.of({"aria-label":math?"LaTeX":diagram?"Mermaid":"코드",spellcheck:"false"}),
      EditorView.updateListener.of(update=>{if(update.docChanged)refresh();if(update.docChanged||update.selectionSet)status();})]});
  function status(){
    const {doc,selection}=view.state,line=doc.lineAt(selection.main.head);
    info.setText("Ln "+line.number+"   Col "+(selection.main.head-line.from+1)+"   ·   "+doc.lines+" / "+doc.length);
  }
  status();
  function replace(insert){
    view.dispatch({changes:{from:0,to:view.state.doc.length,insert},selection:{anchor:insert.length}});
    view.focus();
  }
  if(mode)mode.onchange=()=>{view.dispatch({effects:syntaxMode.reconfigure(language())});refresh();};
  action(tools,"search","찾기 및 바꾸기",()=>openSearchPanel(view));
  const wrapButton=action(tools,"wrap-text","줄 바꿈",()=>{
    wrapped=!wrapped;wrapButton.ariaPressed=String(wrapped);
    view.dispatch({effects:wrap.reconfigure(wrapped?EditorView.lineWrapping:[])});
  });wrapButton.ariaPressed="true";
  action(tools,"copy","원문 복사",()=>navigator.clipboard.writeText(view.state.doc.toString()).catch(()=>new Notice("복사 실패")));
  if(code){
    const indent=action(tools,"indent-increase","들여쓰기",()=>indentMore(view));
    const outdent=action(tools,"indent-decrease","내어쓰기",()=>indentLess(view));
    const read=action(tools,"book-open","읽기 전용",()=>{
      locked=!locked;read.ariaPressed=String(locked);fmt.disabled=indent.disabled=outdent.disabled=locked;
      view.dispatch({effects:lock.reconfigure(editable(!locked))});
    },"읽기");
    preview.hidden=true;
  }else{
    const bar=strip(editor,"rs-b-snippets");
    editor.prepend(bar);
    if(math)for(const [title,template] of formulae)action(bar,"",title,()=>{
      const {from,to}=view.state.selection.main,selected=view.state.sliceDoc(from,to)||"x";
      const start=from+template.indexOf("#");
      view.dispatch({changes:{from,to,insert:template.replace("#",()=>selected)},selection:{anchor:start,head:start+selected.length}});
      view.focus();
    },title);
    else{
      const steps=editor.createDiv("rs-b-steps");
      steps.hidden=true;
      bar.after(steps);
      const input=steps.createEl("textarea",{attr:{"aria-label":"단계 목록",rows:"4",placeholder:"출발\n도착"}});
      const flow=strip(steps,"rs-b-bar");
      const direction=choice(flow,"방향",{LR:"가로",TD:"세로"},"LR");
      const build=action(flow,"workflow","단계 연결",()=>{
        try{
          replace(B.steps(input.value,direction.value));
          steps.hidden=true;wizard.ariaPressed="false";
        }catch(e){new Notice(e.message);}
      },"단계 연결");
      const wizard=action(bar,"list-ordered","목록 변환",()=>{
        steps.hidden=!steps.hidden;wizard.ariaPressed=String(!steps.hidden);
        if(steps.hidden)return;
        const raw=view.state.doc.toString();
        const labels=Array.from(raw.matchAll(/S\d+\["([^"]+)"\]/g),m=>m[1]);
        if(labels.length&&["LR","TD"].some(dir=>{
          try{return B.steps(labels.join("\n"),dir)===raw;}catch{return false;}
        })){
          input.value=labels.join("\n");direction.value=raw.startsWith("flowchart TD")?"TD":"LR";
        }else if(!input.value&&!block.kind)input.value=block.source;
        input.focus();
      },"목록 변환");
      if(!block.kind&&block.source.includes("\n")&&!/^\s*(?:flowchart|graph|mindmap|sequenceDiagram|stateDiagram)/.test(block.source)){
        wizard.click();
        build.click();
      }
      for(const [title,source] of Object.values(diagrams))action(bar,"",title,()=>replace(source),title);
      action(bar,"undo-2","실행 취소",()=>require("@codemirror/commands").undo(view));
    }
  }
  function source(){
    const raw=view.state.doc.toString();
    if(!raw.trim()||raw.length>B.maxSize)throw Error("내용을 입력하거나 길이를 확인하세요.");
    if(math)return B.mathSource(raw,mode.value==="inline",block.single&&!block.inline);
    if(code&&mode.value==="threadmark-chart")throw Error("그래프 편집기를 사용하세요.");
    return (block.indent||"")+B.fence(diagram?"mermaid":mode.value,raw,block.mark);
  }
  return {source,focus:()=>view.focus(),inline:()=>math&&mode.value==="inline",dispose(){view.destroy();release();},
    async render(current){
      release();preview.empty();
      if(fmt)fmt.hidden=mode.value!=="json";
      source();
      const raw=view.state.doc.toString();
      if(code){
        if(mode.value==="json")try{JSON.parse(raw);}catch(e){throw Error(e.message);}
        return;
      }
      const cleanup=await renderSource(preview,{kind,source:raw,inline:mode?.value==="inline"},current);
      if(current())release=cleanup||(()=>{});
      else cleanup?.();
    }};
}
async function renderSource(preview,{kind,source:raw,inline},current){
  if(raw.length>12000)throw Error("미리보기 크기를 초과했습니다.");
  if(kind==="math"){
    if(/\\(?:require|href|includegraphics|html|style|class|cssId|def|newcommand|renewcommand|gdef|let)\b/i.test(raw))throw Error("외부 참조와 사용자 정의 명령은 미리 보지 않습니다.");
    await loadMathJax();
    if(!current())return;
    const el=renderMath(raw,!inline);
    preview.append(el);await finishRenderMath();
  }else{
    if(/%%\{|^\s*---|(?:click|href|callback|linkStyle)\b|<\w|https?:|javascript:|data:|@\{/im.test(raw))throw Error("외부 참조와 사용자 정의 명령은 미리 보지 않습니다.");
    const mermaid=await loadMermaid();
    if(!current())return;
    const host=preview.ownerDocument.body.createDiv("rs-b-ghost");
    try{
      const {svg}=await mermaid.render("rsMermaid"+Date.now()+"x"+(++serial),raw,host);
      if(!current())return;
      const url=URL.createObjectURL(new Blob([svg],{type:"image/svg+xml"}));
      preview.createEl("img",{cls:"rs-b-diagram",attr:{src:url,alt:"Mermaid"}});
      return ()=>URL.revokeObjectURL(url);
    }finally{host.remove();}
  }
}
module.exports={sourceEditor,renderSource};
