"use strict";
const {protectedSpans}=require("../src/task-text.mjs");
// Offsets always refer to the supplied source. Never serialize the rest of a note.
const maxSize=240000, maxRows=200, maxCols=16;
const ticks="\x60";
const types=["bar","line","doughnut","radar","horizontal","stacked","scatter"];
const colors=["lagoon","orchard","ink"];
const raster=/\.(?:png|jpe?g|gif|webp|avif|bmp)$/i;
const fresh=()=>({v:1,kind:"bar",title:"",unit:"",palette:"lagoon",legend:true,zero:true,grid:[["항목","값"],["A",""],["B",""]]});
const validGrid=(g,min=2)=>Array.isArray(g)&&g.length>=min&&g.length<=maxRows+1&&g[0]?.length>0&&g[0].length<=maxCols&&
  g.every(r=>Array.isArray(r)&&r.length===g[0].length&&r.every(x=>typeof x==="string"&&!/[\r\n\0]/.test(x)))&&JSON.stringify(g).length<=maxSize;
function chart(source){
  try{
    if(source.length>maxSize)return;
    const c=JSON.parse(source);
    if(c?.v===1&&types.includes(c.kind)&&colors.includes(c.palette)&&typeof c.legend==="boolean"&&typeof c.zero==="boolean"&&
      typeof c.title==="string"&&typeof c.unit==="string"&&validGrid(c.grid)&&
      Object.keys(c).every(k=>["v","kind","palette","title","unit","legend","zero","grid","hidden","trend"].includes(k))&&
      (!Object.hasOwn(c,"trend")||["linear","mean3","mean5"].includes(c.trend)&&
        (c.kind==="line"||c.kind==="scatter"&&c.trend==="linear"))&&
      (!Object.hasOwn(c,"hidden")||Array.isArray(c.hidden)&&c.hidden.length<maxCols&&
        c.hidden.every(i=>Number.isInteger(i)&&i>0&&i<c.grid[0].length)))return c;
  }catch{}
}
const visibleColumns=c=>c.grid[0].map((_,i)=>i).filter(i=>!c.hidden?.includes(i));
function plotted(c){
  if(!c.hidden?.length)return c.grid;
  const cols=visibleColumns(c);
  return c.grid.map(r=>cols.map(i=>r[i]));
}
function numeric(value){
  const x=value.trim();
  return !x?null:/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(x)&&Number.isFinite(+x)?+x:NaN;
}
function series(c,[header,...rows]=plotted(c),fits=[]){
  const fail=(message,row,col)=>{throw Object.assign(Error(message),{cell:[row+1,visibleColumns(c)[col]]});};
  if(c.kind==="scatter"){
    const invalid=rows.findIndex(r=>!Number.isFinite(numeric(r[0])));
    if(invalid>=0)fail("산점도의 첫 열에는 X축 숫자가 필요합니다.",invalid,0);
  }
  const values=header.slice(1).map((_,i)=>rows.map(r=>numeric(r[i+1])));
  if(!values.length)throw Error("그래프에 표시할 값 열이 없습니다.");
  values.forEach((s,i)=>{
    const bad=s.findIndex(Number.isNaN);
    if(bad>=0||!s.some(Number.isFinite))fail("각 값 열에는 숫자를 입력하세요. 빈 셀은 누락값으로 둡니다.",Math.max(bad,0),i+1);
    if(c.kind==="doughnut"){
      const negative=s.findIndex(x=>x<0);
      if(negative>=0||!s.some(x=>x>0))fail("도넛은 음수 없이 양수 값이 필요합니다.",Math.max(negative,0),i+1);
    }
  });
  if(c.kind==="radar"&&rows.length<3)throw Error("레이더에는 항목이 세 개 이상 필요합니다.");
  if(c.trend){
    const xs=rows.map((r,i)=>c.kind==="scatter"?+r[0]:i+1);
    for(const ys of values){
      const line=c.trend==="linear"?fit(xs,ys):{points:derive(ys,c.trend)};
      if(!line?.points.some(Number.isFinite)||line.points.some(x=>x!=null&&!Number.isFinite(x)))
        throw Error("추세선을 계산할 데이터가 부족합니다.");
      fits.push(line);
    }
  }
  return values;
}
function derive(values,method){
  let total=0;
  return values.map((v,i)=>{
    if(!Number.isFinite(v))return null;
    if(method==="total")return total+=v;
    if(method==="delta"||method==="percent"){
      const last=values[i-1];
      return last==null||method==="percent"&&last===0?null:method==="delta"?v-last:(v-last)*100/last;
    }
    const n=method==="mean3"?3:5;
    if(i<n-1)return null;
    const range=values.slice(i+1-n,i+1);
    return range.every(Number.isFinite)?range.reduce((a,b)=>a+b/n,0):null;
  });
}
// Center before taking products. Missing pairs do not enter the fit.
function fit(xs,ys){
  let x=0,y=0,xx=0,xy=0,yy=0,n=0;
  ys.forEach((v,i)=>{
    if(!Number.isFinite(v)||!Number.isFinite(xs[i]))return;
    const dx=xs[i]-x,dy=v-y;
    n++;x+=dx/n;y+=dy/n;
    xx+=dx*(xs[i]-x);xy+=dx*(v-y);yy+=dy*(v-y);
  });
  if(n<2||!(xx>0)||![xx,xy,yy].every(Number.isFinite))return;
  const slope=xy/xx;
  const points=xs.map(t=>y+slope*(t-x));
  if(!points.every(Number.isFinite))return;
  return {points,slope,r2:yy>0?Math.min(1,(xy/xx)*(xy/yy)):null};
}
function importGrid(text,partial=false){
  if(!text||text.length>maxSize)throw Error("가져올 데이터가 없거나 너무 큽니다.");
  const {data,errors}=require("papaparse").parse(text,{delimitersToGuess:["\t",",",";"],skipEmptyLines:true,preview:maxRows+2});
  if(errors.length||!validGrid(data,partial?1:2))throw Error("머리글 포함 최대 201행, 16열입니다. 열 수와 셀 안의 줄바꿈을 확인하세요.");
  return data;
}
const divider=/^:?-+:?$/;
function tableLine(line){
  if(!line.includes("|"))return false;
  if(/^\s*\|/.test(line))return true;
  let start=0;
  for(const span of protectedSpans(line)){
    if(/(?<!\\)\|/.test(line.slice(start,span.start)))return true;
    start=span.end;
  }
  return /(?<!\\)\|/.test(line.slice(start));
}
function cells(line){
  if(!line.includes("|"))return;
  const parts=line.trim().replace(/^\|/,"").split(/(?<!\\)\|/);
  if(parts.at(-1)==="")parts.pop();
  return parts.map(s=>s.trim().replace(/\\\|/g,"|"));
}
function table(grid,align=[]){
  if(grid.some(r=>r.some(s=>s.endsWith("\\")||s.includes("\\|"))))throw Error("셀 끝의 역슬래시나 이스케이프를 확인하세요.");
  const row=r=>"| "+r.map(s=>s.trim().replaceAll("|","\\|")).join(" | ")+" |";
  return [row(grid[0]),row(grid[0].map((_,i)=>align[i]||"---")),...grid.slice(1).map(row)].join("\n");
}
function fence(lang,source,mark=ticks){
  const char=mark[0];
  const runs=source.match(char===ticks?/\x60+/g:/~+/g)||[];
  const delimiter=char.repeat(runs.reduce((n,s)=>Math.max(n,s.length+1),Math.max(3,mark.length)));
  return delimiter+lang+"\n"+source+"\n"+delimiter;
}
const figureId=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
function figure(source){
  if(source.length>maxSize)return null;
  try{
    const f=JSON.parse(source);
    if(f?.v!==1||Object.keys(f).length!==5||typeof f.id!=="string"||!figureId.test(f.id)||
      typeof f.embed!=="string"||!f.embed.startsWith("![")||/[\r\n\0]/.test(f.embed)||
      typeof f.caption!=="string"||f.caption.length>300||!Array.isArray(f.marks)||f.marks.length>24)return null;
    const [b]=scan(f.embed,false).found;
    if(b?.kind!=="image"||b.from||b.to!==f.embed.length||/[\r\n\0]/.test(b.path))return null;
    for(const a of f.marks){
      if(!a||Object.keys(a).length!==5||typeof a.text!=="string"||a.text.length>150||
        ![a.x,a.y,a.w,a.h].every(Number.isFinite)||a.x<0||a.y<0||a.w<=0||a.h<=0||
        a.x+a.w>1.000001||a.y+a.h>1.000001)return null;
    }
    return {...b,figure:f};
  }catch{return null;}
}
// A closing delimiter starts after an even number of backslashes, including zero.
function mathEnd(line,start,mark){
  for(let i=line.indexOf(mark,start);i>=0;i=line.indexOf(mark,i+1)){
    let j=i;
    while(j>start&&line[j-1]==="\\")j--;
    if(!((i-j)%2))return i;
  }
  return -1;
}
function mathSource(raw,inline,single){
  const mark=inline?"$":"$$",compact=inline||single&&!raw.includes("\n");
  if(inline&&(/[\r\n]/.test(raw)||raw!==raw.trim())||
      (compact?mathEnd(raw+mark,0,mark)!==raw.length:mathEnd(raw,0,mark)!==-1))
    throw Error("수식 구분 기호와 줄바꿈을 확인하세요.");
  return compact?mark+raw+mark:"$$\n"+raw+"\n$$";
}
function scan(text,properties=true){
  const found=[],protectedRanges=[],lines=text.split("\n"),starts=[];
  let offset=0;
  for(const line of lines){starts.push(offset);offset+=line.length+1;}
  const end=i=>starts[i]+lines[i].length;
  const add=(i,j,data)=>found.push({from:starts[i],to:end(j),...data});
  let comment;
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    let prefix=0;
    if(comment){
      const stop=line.indexOf(comment.close);
      if(stop<0)continue;
      prefix=stop+comment.close.length;
      protectedRanges.push([comment.from,starts[i]+prefix]);
      comment=null;
    }
    if(properties&&i===0&&line.trim()==="---"){
      while(++i<lines.length&&!/^(---|\.\.\.)\s*$/.test(lines[i])){}
      protectedRanges.push([0,starts[i+1]??text.length+1]);
      continue;
    }
    const m=/^( {0,3})(\x60{3,}|~{3,})(.*)$/.exec(line);
    if(m||line.trim()==="$$"){
      const close=m?new RegExp("^ {0,3}"+m[2][0]+"{"+m[2].length+",}\\s*$"): /^\s*\$\$\s*$/;
      let j=i+1;
      while(j<lines.length&&!close.test(lines[j]))j++;
      if(j===lines.length){protectedRanges.push([starts[i],text.length+1]);break;}
      const source=lines.slice(i+1,j).join("\n"),lang=m?.[3].trim()||"";
      const kind=!m?"math":lang==="mermaid"?"diagram":lang==="threadmark-chart"?"chart":"code";
      const image=lang==="threadmark-figure"&&figure(source);
      if(image){image.from=starts[i];image.to=end(j);found.push(image);}
      else add(i,j,{kind,source,lang,mark:m?.[2],indent:m?.[1]||""});
      i=j;continue;
    }
    if(!prefix&&lines[i+1]?.includes("|")&&tableLine(line)){
      const align=cells(lines[i+1]);
      if(align.length&&align.every(x=>divider.test(x))){
        const grid=[cells(line)];
        let j=i+2;
        while(j<lines.length&&!/^\s*(?:\x60{3}|~~~)/.test(lines[j])&&tableLine(lines[j]))grid.push(cells(lines[j++]));
        add(i,j-1,{kind:"table",align,grid,invalid:grid[0].length!==align.length||!validGrid(grid)});
        i=j-1;continue;
      }
    }
    if(!/[$\x60\[]|%%|<!--|:\/\/|www\./i.test(line))continue;
    const tail=line.slice(prefix),base=starts[i]+prefix,spans=protectedSpans(tail);
    const inline=/\\.|!\[\[([^\[\]|\n]+)(?:\|(\d+(?:x\d+)?))?\]\]|!\[([^\[\]\n]*)\]\((<[^>]+>|[^\s)]+)\)|\$\$?/g;
    let hit,p=0;
    while((hit=inline.exec(tail))){
      const raw=hit[0],from=base+hit.index;
      while(spans[p]?.end<=hit.index)p++;
      const span=spans[p];
      if(span&&hit.index>=span.start){inline.lastIndex=span.end;continue;}
      if(raw[0]==="\\")continue;
      if(raw[0]==="$"){
        const stop=mathEnd(tail,inline.lastIndex,raw);
        if(stop<0)continue;
        const source=tail.slice(inline.lastIndex,stop);
        if(!source.trim()||raw==="$"&&(/^\s|\s$/.test(source)||/\d/.test(tail[stop+1])))continue;
        // P[x][y] looks like a reference link but belongs to the enclosing math.
        let next=p;
        while(spans[next]?.end<=stop&&!spans[next].comment)next++;
        if(spans[next]?.start<=stop)continue;
        while(p<next)spans[p++].owned=true;
        inline.lastIndex=stop+raw.length;
        found.push({from,to:base+inline.lastIndex,kind:"math",source,inline:raw==="$",single:true});
        continue;
      }
      // Only an entire image owns its link. Never edit a truncated nested destination.
      if(span?.start!==hit.index+1||span.end!==inline.lastIndex)continue;
      let path=hit[1]||hit[4].replace(/^<|>$/g,""),alt=hit[3]||"";
      if(!hit[1])try{path=decodeURIComponent(path);}catch{continue;}
      if(raster.test(path)&&!path.includes(":")&&!path.startsWith("//")){
        span.owned=true;
        const size=alt.match(/(?:^|\|)(\d+(?:x\d+)?)$/);
        found.push({from,to:from+raw.length,kind:"image",path,width:hit[2]||size?.[1]||"",alt:size?alt.slice(0,size.index):alt,md:!!hit[4],href:hit[4]});
      }
    }
    for(const span of spans){
      if(span.open)comment={from:base+span.start,close:span.open};
      else if(!span.owned)protectedRanges.push([base+span.start,base+span.end]);
    }
  }
  if(comment)protectedRanges.push([comment.from,text.length+1]);
  return {found,protectedRanges};
}
function target(text,from,to=from,properties=true){
  const {found,protectedRanges}=scan(text,properties);
  if(protectedRanges.some(([a,b])=>from<b&&(to>a||from===a)))throw Error("속성·주석·링크·코드 또는 닫히지 않은 블록 밖을 선택하세요.");
  const current=found.find(b=>b.from<=from&&to<=b.to);
  if(current)return current;
  if(found.some(b=>from<b.to&&to>b.from))throw Error("여러 자료에 걸친 선택입니다. 하나만 선택하세요.");
  return {from,to,source:text.slice(from,to)};
}
function splice(text,block,value,standalone){
  const left=text.slice(0,block.from),right=text.slice(block.to);
  const gap=s=>!s||s.endsWith("\n\n")?"":s.endsWith("\n")?"\n":"\n\n";
  const insert=standalone?[gap(left),value,gap(right.slice(0,2).split("").reverse().join(""))].join(""):value;
  return {text:left+insert+right,insert,end:left.length+insert.length};
}
function worksheet(type,fields){
  const {decode,columns}=require("./sheets"),p=require("./sheet-profiles").profile(type);
  const rows=decode(fields.$steps,type)?.filter(r=>r.title?.trim()&&!r.skip&&r.kind!=="day");
  if(!rows?.length)return;
  const keys=columns(p.mode).map((label,i)=>({label,key:i?"b":"a"})).filter(({key})=>rows.some(r=>r[key]));
  const pace=p.mode==="pace";
  const grid=[[p.title,...keys.map(k=>pace&&k.key==="b"?"기록(초)":k.label)]];
  for(const r of rows)grid.push([r.title,...keys.map(({key})=>{
    const v=r[key]||"";
    if(pace&&key==="b"&&/^\d+:\d\d$/.test(v)){
      const [min,s]=v.split(":");return String(+min*60+Number(s));
    }
    return v;
  })]);
  if(!keys.length)grid.forEach((r,i)=>r.push(i?String(+!!rows[i-1].done):"완료"));
  return validGrid(grid)?grid:null;
}
function steps(text,direction="LR"){
  const labels=text.split(/\r?\n/).map(s=>s.trim().replace(/^(?:[-+*]|\d+[.)])\s+/,"")).filter(Boolean);
  if(!["LR","TD"].includes(direction)||labels.length<2||labels.length>60||labels.some(x=>x.length>100||/["<>%&\x60#\\]/.test(x)))
    throw Error("한 줄에 한 단계씩 2~60줄을 입력하세요. 특수 문자는 제외하세요.");
  return "flowchart "+direction+"\n  "+labels.map((x,i)=>'S'+i+'["'+x+'"]').join(" --> ");
}
module.exports={maxSize,maxRows,maxCols,types,colors,raster,fresh,validGrid,chart,series,plotted,visibleColumns,importGrid,table,fence,scan,target,splice,worksheet,steps,figure,figureId,numeric,derive,fit,mathSource};
