"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {tokenizer} = require("acorn");
const base = path.dirname(__dirname);
const read = file => fs.readFileSync(file,"utf8");
const hangul = /[가-힣ㄱ-ㅎㅏ-ㅣ]/;
const forms = Object.assign({}, ...[1,2,3].map(i=>require("./strings/forms"+i+".json")));
const wellness = require("./strings/wellness.json");
const insights = require("./strings/insights.json");
const sheets = require("./strings/sheets.json");
const blocks = require("./strings/blocks.json");
const timeline = require("./strings/timeline.json");
const practice = require("./strings/practice.json");
const library = require("./strings/library.json");
const tools = require("./strings/tools.json");
const stats = {...library,...practice,...tools,...require("./strings/stats.json")};
const specialist = /^(lab|domain-tools|planner|map-|origin|places|calendar|journey|directions|transit|workbench|streets)/;

function literal(file,key,dict) {
  if (key === "ko-KR") return "en-US";
  if (!hangul.test(key)) return key;
  if (key.startsWith("ㄱㄲ") || key==="반" && file==="korean-input.mjs" ||
      key==="기록실/새 기록.md" || key==="기록실" && ["store.js","index.js"].includes(file) ||
      key==="미분류" && ["entry.mjs","areas.mjs"].includes(file) ||
      key===" 자동정렬" || file==="lists.mjs" && ["시간순","카테고리별"].includes(key)) return key;
  if (key==="요일" && ["availability.mjs","standalone.mjs"].includes(file)) return "";
  if (file==="week.mjs" && key==="일") return "";
  if (file==="repeat-dialog.mjs" && key==="일") return " day";
  if (!Object.hasOwn(dict,key) || !dict[key]) throw Error(file+": missing English translation for "+JSON.stringify(key));
  const text=dict[key];
  return file==="config.mjs" ? text.replace("Uncategorized=","미분류=") : text;
}

// Only rewrite author-supplied literal tokens. Never transform runtime strings,
// interpolated expressions, regular expressions, comments or Markdown documents.
function translate(file,source,studio,en) {
  if(file==="legacy-areas.mjs")return "export default {};";
  const dict=!studio ? timeline : /^block/.test(file)?blocks:/^sheet/.test(file)?sheets:file==="reminder-view.js"?{...stats,...wellness}:{...wellness,...(file==="form-definitions.js" ? forms :
    /^(stats|activity|reminder)/.test(file) ? stats : /^lab-(?:tool|kits)/.test(file) ? tools : specialist.test(file) ? practice : library)};
  const start=source.indexOf("// @storage-start"), end=source.indexOf("// @storage-end");
  if ((start>=0 || end>=0) && !(start>=0 && end>start)) throw Error("Invalid storage boundary: "+file);
  let result="", pos=0;
  for(const token of tokenizer(source,{ecmaVersion:"latest",sourceType:"module"})) {
    const type=token.type.label;
    if ((type!=="string" && type!=="template") || token.value==null ||
        (token.start>=start && token.start<end)) continue;
    const key=token.value;
    const branded=text=>text.replaceAll("Daily Planner Custom","Threadmark Timeline")
      .replaceAll("Day Planner","Threadmark Timeline");
    const ko=branded(key);
    const english=branded(literal(file,key,studio&&!Object.hasOwn(dict,key)?insights:dict));
    if (ko===key && english===key) continue;
    const runtime=en==null && english!==ko;
    let code=runtime ? "(THREADMARK_EN?"+JSON.stringify(english)+":"+JSON.stringify(ko)+")" : JSON.stringify(en?english:ko);
    if (type==="template") code=runtime ? "$"+"{"+code+"}" : code.slice(1,-1).replace(/[\x60]|\$\{/g,"\\$&");
    result+=source.slice(pos,token.start)+code;
    pos=token.end;
  }
  return result+source.slice(pos);
}

function edition(kind) {
  const studio=kind==="studio";
  const sourceDir=path.join(base,studio?"record-studio":"src");
  const manifest=require(studio?"../record-studio/manifest.json":"../manifest.json");
  const outputDir=process.env.THREADMARK_COMPARE_DIR || "threadmark";
  if(outputDir!=="threadmark" && !/^threadmark-verify-[a-zA-Z0-9]{6}$/.test(outputDir))
    throw Error("Invalid verification directory");
  const dest=path.join(base,"dist",outputDir,manifest.id);
  fs.mkdirSync(dest,{recursive:true});
  const output=name=>path.join(dest,name);
  const name=studio?"Record Studio":"Threadmark Timeline";
  // Suite releases can update both plugins without renumbering standalone engines.
  const label=read(path.join(__dirname,"release.en.md")).split(/\r?\n/,1)[0].replace(/^# /,"");
  const description=label+" · "+(studio?"Capture notes with forms, places, sources and linked tasks. · 기록실: 양식, 장소, 출처, 작업 연결":
    "Schedule Markdown tasks in day and week views. · 마크다운 작업을 일간·주간 타임라인으로 관리합니다.");
  fs.writeFileSync(output("manifest.json"),JSON.stringify({...manifest,name,description},null,2)+"\n");
  return {
    entry:path.join(__dirname,"bootstrap.cjs"),output,
    define:{THREADMARK_STANDALONE:"true",THREADMARK_STUDIO:String(studio)},
    publicDefaults:{name:"threadmark-worker-defaults",setup(builder){
      builder.onLoad({filter:/legacy-areas\.mjs$/},()=>({contents:translate("legacy-areas.mjs","",false)}));
    }},
    translator:{name:"threadmark",setup(builder){
      const prelude='const THREADMARK_EN=require("threadmark:language").english;\n';
      builder.onResolve({filter:/^threadmark:language$/},()=>({path:path.join(__dirname,"language.cjs")}));
      builder.onResolve({filter:/^threadmark:plugin$/},()=>({path:path.join(sourceDir,studio?"index.js":"main.js")}));
      builder.onLoad({filter:/CHANGELOG\.md$/},()=>{
        const notes=lang=>JSON.stringify(read(path.join(__dirname,"release."+lang+".md")));
        return {contents:prelude+"export default THREADMARK_EN?"+notes("en")+":"+notes("ko"),loader:"js"};
      });
      builder.onLoad({filter:/\.m?js$/},({path:file})=>{
        const sharedClock=file===path.join(base,"src","clock-field.mjs");
        if(path.dirname(file)!==sourceDir&&!sharedClock)return;
        const code=translate(path.basename(file),read(file),studio&&!sharedClock);
        return {contents:(code.includes("THREADMARK_EN")?prelude:"")+code,loader:"js"};
      });
    }},
    styles(css){
      if(!studio) {
        css=css.replace(/\[data-type="planner-(?:timeline|weekly)"\]/g,":not(*)");
        css=css.replaceAll('[aria-label$="완료 처리"]',':is([aria-label$="완료 처리"],[aria-label$="Mark complete"])')
          .replace('" · 겹침"','var(--tm-overlap," · 겹침")').replace('"건"','var(--tm-count,"건")');
        css+='\n.dpc-standalone[data-tm-lang="en"]{--tm-count:"";--tm-overlap:" · overlap"}';
      }
      return css+"\n"+read(path.join(__dirname,"guide.css"));
    }
  };
}
module.exports=edition;
module.exports.translate=translate;
