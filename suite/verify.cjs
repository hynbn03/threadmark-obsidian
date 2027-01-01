"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {createRequire}=require("node:module");
const assert=require("node:assert/strict");
const {translate}=require("./edition.cjs");
const acorn=require("acorn");
const root=path.dirname(__dirname);
const languages=[false,true];
const codeFor=(file,en)=>translate(path.basename(file),fs.readFileSync(file,"utf8"),true,en);
const load=(name,en)=>{
  const file=path.join(root,"record-studio",name+".js");
  const target={exports:{}};
  const code=codeFor(file);
  new Function("module","require","THREADMARK_EN",code)(target,createRequire(file),en);
  return target.exports;
};
for(const dir of ["record-studio","src"]){
  for(const file of fs.readdirSync(path.join(root,dir))){
    if(file==="main.js"||!file.match(/\.m?js$/))continue;
    const raw=fs.readFileSync(path.join(root,dir,file),"utf8");
    const runtime=translate(file,raw,dir==="record-studio");
    acorn.parse(runtime,{ecmaVersion:"latest",sourceType:"module"});
  }
}
const shape=languages.map(en=>{
  const {domainSummary}=load("domain-tools",en);
  const food=domainSummary("tasting",["밀가루 100g\n물 1컵\nsugar 1 cup","50g 밀가루\n2컵 물\n2 cups sugar"]
    .map(ingredients=>({type:"recipe",fields:{ingredients}}))).join("\n");
  for(const expected of ["150g","3컵","3cup"])assert.ok(food.includes(expected),food);
  const a=load("form-definitions",en);
  const forms=[...a.templates,...a.extensions];
  assert.equal(forms.length,51);
  const {profile,profiles}=load("sheet-profiles",en);
  assert.equal(profile("trip-plan").label,en?"Daily itinerary":"세부 동선");
  assert.deepEqual(Object.keys(profiles).sort(),forms.map(t=>t.id).sort());
  const guide=fs.readFileSync(path.join(__dirname,en?"guide.en.md":"guide.ko.md"),"utf8").split(/\r?\n/);
  for(const t of forms){
    const [,label,...columns]=profiles[t.id];
    const line="| "+t.name+" | "+label+" | "+columns.join(" · ")+" |";
    assert.equal(guide.filter(row=>row===line).length,1,"Missing or duplicated guide entry: "+line);
  }
  const alternate=load("sheet-profiles",!en);
  for(const t of forms)assert.equal(profile(t.id).mode,alternate.profile(t.id).mode);
  assert.equal(forms.find(t=>t.id==="memo").name,en?"Quick note":"빠른 메모");
  const {run}=load("lab-tools",en);
  const {presets}=load("lab-kits",en);
  const byType=new Map(forms.map(t=>[t.id,{...t,fields:[...t.fields,...a.specialties[t.id],...a.expert[t.id]]}]));
  for(const lang of languages){
    const wellness=load("wellness",lang);
    const entries=["routine","injection"].map(type=>({type,fields:{day:"2025-01-01",habit:"QA",medicine:"Test",
      actual:"08:00",state:byType.get(type).fields.find(f=>f.key==="state").options[0]}}));
    assert.match(wellness.overview("growth",entries,"2025-01-02").join(),/QA/);
    assert.match(wellness.overview("care",entries,"2025-01-02").join(),/Test/);
    const summary=load("domain-tools",lang).domainSummary;
    const report=(mode,type,fields)=>summary(mode,[{type,title:"TEST",fields}],"2026-06-29").join("\n");
    const options=(type,key)=>byType.get(type).fields.find(f=>f.key===key).options;
    const inventory="home-inventory";
    for(const i of [0,1,4]){
      const text=report("supplies",inventory,{item:"A",quantity:"2","detail-minimum":"5","expert-basis":options(inventory,"expert-basis")[i]});
      assert.match(text,lang?/3 .* short/:/3.* 부족/);
    }
    for(const status of options("activity","status").slice(-2))
      assert.doesNotMatch(report("tasting","activity",{status}),/TEST/);
    for(const status of options("incident","status"))
      assert.ok(report("operations","incident",{status}).includes(status));
    for(const direction of options("loan","direction"))
      assert.match(report("supplies","loan",{direction}),lang?/Borrowed|Lent/:/빌린 물건|빌려준 물건/);
    assert.match(report("operations","handover",{"expert-status":options("handover","expert-status").at(-1),pending:"- [ ] A"}),
      lang?/Handover marked complete/:/미완료 체크 항목의 충돌/);
  }
  assert.equal(presets.length,71);
  assert.equal(new Set(presets.map(t=>t.type)).size,forms.length);
  for(const tool of presets){
    const type=byType.get(tool.type);
    const values=Object.fromEntries(type.fields.map(f=>[f.key,f.type==="date"?"2028-02-29":
      f.type==="number"?"0":f.options?.[0]||"기록 · note"]));
    const rows=[{},values,values].map((fields,i)=>({type:type.id,title:String(i),tags:[],fields}));
    const before=JSON.stringify(rows);
    const result=run(tool,type,rows,"2028-02-29");
    assert.equal(result.total,3);
    assert.equal(JSON.stringify(rows),before);
    assert.ok(result.value==null||Number.isFinite(result.value));
  }
  return forms.map(t=>{
    const fields=[...t.fields,...a.specialties[t.id],...a.expert[t.id]];
    return [t.id,fields.map(f=>{
      if(f.options)assert.equal(new Set(f.options).size,f.options.length,t.id+"."+f.key);
      return [f.key,f.type,f.options?.length];
    })];
  });
});
assert.deepEqual(...shape);
const transit=languages.map(en=>load("transit",en));
const stores=languages.map(en=>load("store",en));
const stops=["A","B"].map((name,i)=>({file:{path:name+".md"},geo:[37,126+i]}));
for(const mode of ["walk","car","bike","transit"]){
  const leg={mode,minutes:40,buffer:2,stay:0,fare:1200,line:"공항 A2"};
  const anchor={day:"2037-03-13",clock:"09:00",arrive:true};
  const tables=transit.map(t=>t.timetable(stops,{legs:[leg]},anchor));
  assert.equal(...tables);
  for(const [i,t] of transit.entries()){
    const {times,anchor:restored}=t.restore(stops,tables[1-i]);
    assert.deepEqual([...times.values()],[leg]);
    assert.deepEqual(restored,anchor);
  }
}
const raw='---\nrecord-studio: 1\ntype: "memo"\ntitle: "기록실 · note"\ncreated: "2026-12-31T01:00:00Z"\nupdated: "2026-12-31T01:00:00Z"\nstarred: false\nsource: ""\nreview: ""\ntags: []\nfields:\n  "detail-kind": "관찰"\n---\n한글 English [[Book]]';
const records=stores.map(s=>s.parse(raw,"기록실/note.md"));
assert.deepEqual(...records);
assert.equal(records[1].raw,raw);
assert.equal(records[1].fields["detail-kind"],"관찰");
const langModule={exports:{}};
let current="ko";
new Function("module","require",fs.readFileSync(path.join(__dirname,"language.cjs"),"utf8"))(langModule,()=>({getLanguage:()=>current}));
const lang=langModule.exports,store=new Map();
const app={loadLocalStorage:k=>store.get(k),saveLocalStorage:(k,v)=>store.set(k,v)};
for(const locale of ["ko","ko-KR","en","fr","ja"]){
  current=locale;
  for(const pref of ["auto","en","ko"]){
    lang.save(app,pref);
    assert.equal(lang.resolve(app),pref==="auto"?!locale.startsWith("ko"):pref==="en");
  }
}
console.log("Verified module syntax, 51 localized schemas, 71 tools per language, record and route round trips, 15 locale combinations.");
