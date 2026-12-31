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
  const a=load("form-definitions",en);
  const forms=[...a.templates,...a.extensions];
  assert.equal(forms.length,41);
  assert.equal(forms.find(t=>t.id==="memo").name,en?"Quick note":"빠른 메모");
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
console.log("Verified module syntax, 41 localized schemas, record and route round trips, 15 locale combinations.");
