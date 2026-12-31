"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {execFileSync}=require("node:child_process");
const {zipSync,unzipSync}=require("fflate");
const assert=require("node:assert/strict");
process.chdir(path.dirname(__dirname));

const licenses={
  "ical.js":"LICENSE","@date-fns/tz":"LICENSE.md","vanilla-picker":"LICENSE.md","ko-chrono":"LICENSE",
  "pretendard":"dist/LICENSE.txt"
};
const runtime=["main.js","styles.css","manifest.json"];
const ids=["daily-planner-custom","record-studio"];
function packageEdition(){
  const dir="dist/threadmark";
  const files={};
  const add=(name,file)=>{files[name]=new Uint8Array(fs.readFileSync(file));};
  for(const id of ids){
    for(const name of runtime) add(id+"/"+name,dir+"/"+id+"/"+name);
    const manifest=JSON.parse(Buffer.from(files[id+"/manifest.json"]));
    assert.equal(manifest.id,id);
    execFileSync(process.execPath,["--check",dir+"/"+id+"/main.js"]);
  }
  add("START-HERE.md","suite/guide.en.md");
  add("시작하기.md","suite/guide.ko.md");
  for(const lang of ["en","ko"])add("RELEASE."+lang+".md","suite/release."+lang+".md");
  add("THIRD-PARTY.md","THIRD-PARTY.md");
  for(const [id,name] of Object.entries(licenses))
    add("licenses/"+id+"/"+path.basename(name),"node_modules/"+id+"/"+name);
  const lib="node_modules/ical.js/lib";
  for(const relative of fs.readdirSync(lib,{recursive:true}).sort()){
    const file=path.join(lib,relative);
    if(fs.statSync(file).isFile())add("licenses/ical.js/lib/"+relative.split(path.sep).join("/"),file);
  }
  const archive="dist/Threadmark-1.0.0.zip";
  fs.writeFileSync(archive,zipSync(files,{level:6,mtime:new Date(2026,11,31)}));
  const entries=unzipSync(fs.readFileSync(archive));
  assert.deepEqual(Object.keys(entries),Object.keys(files));
  for(const [name,bytes] of Object.entries(entries))assert.deepEqual(bytes,files[name]);
  console.log(archive,fs.statSync(archive).size,"bytes verified");
}
if(!process.argv.includes("--package-only"))
  for(const entry of ["build.mjs","record-studio/build.cjs"])
    execFileSync(process.execPath,[entry],{stdio:"inherit",env:{...process.env,THREADMARK_SUITE:"1"}});
if(!process.argv.includes("--compile-only"))packageEdition();
