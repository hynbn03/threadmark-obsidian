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
const release=process.argv.includes("--release");
const checkBuild=process.argv.includes("--check-build");
function compile(compareDir=""){
  for(const entry of ["build.mjs","record-studio/build.cjs"])
    execFileSync(process.execPath,[entry],{stdio:"inherit",env:{...process.env,
      THREADMARK_SUITE:"1",THREADMARK_COMPARE_DIR:compareDir}});
}

// The desktop report identifies the tested binaries, not the current sources.
// Rebuild separately: a stale source tree must never replace a tested artifact.
function verifyBuild(files){
  const tmp=fs.mkdtempSync(path.resolve("dist","threadmark-verify-"));
  try {
    compile(path.basename(tmp));
    for(const id of ids)for(const name of runtime){
      const key=id+"/"+name;
      assert.ok(fs.readFileSync(path.join(tmp,key)).equals(files[key]),"Source/build mismatch: "+key);
    }
    console.log("Current sources reproduce all six runtime files.");
  } finally {
    for(const id of ids){
      const dir=path.join(tmp,id);
      if(!fs.existsSync(dir))continue;
      for(const name of runtime)fs.rmSync(path.join(dir,name),{force:true});
      fs.rmdirSync(dir);
    }
    fs.rmdirSync(tmp);
  }
}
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
  // Keep the two guides and their release notes navigable offline after renaming.
  const guides={en:"START-HERE.md",ko:"시작하기.md"};
  for(const [lang,name] of Object.entries(guides)){
    const other=lang==="en"?"ko":"en";
    const notes="RELEASE."+lang+".md";
    add(notes,"suite/release."+lang+".md");
    const guide=fs.readFileSync("suite/guide."+lang+".md","utf8")
      .replaceAll("](guide."+other+".md)","]("+guides[other]+")")
      .replaceAll("](release."+lang+".md)","]("+notes+")");
    assert.ok(guide.includes("]("+guides[other]+")") && guide.includes("]("+notes+")"),
      "Missing local navigation in "+name);
    files[name]=new Uint8Array(Buffer.from(guide));
  }
  add("THIRD-PARTY.md","THIRD-PARTY.md");
  for(const [id,name] of Object.entries(licenses))
    add("licenses/"+id+"/"+path.basename(name),"node_modules/"+id+"/"+name);
  const lib="node_modules/ical.js/lib";
  for(const relative of fs.readdirSync(lib,{recursive:true}).sort()){
    const file=path.join(lib,relative);
    if(fs.statSync(file).isFile())add("licenses/ical.js/lib/"+relative.split(path.sep).join("/"),file);
  }
  const heading=lang=>Buffer.from(files["RELEASE."+lang+".md"]).toString("utf8").split(/\r?\n/,1)[0];
  assert.equal(heading("ko"),heading("en"),"release versions differ");
  const version=/^# Threadmark (\d+\.\d+\.\d+)$/.exec(heading("ko"))?.[1];
  assert.ok(version,"missing release version");
  for(const id of ids){
    const manifest=JSON.parse(Buffer.from(files[id+"/manifest.json"]));
    assert.ok(manifest.description.startsWith("Threadmark "+version+" · "),id+" has the wrong suite version");
  }
  if(release || checkBuild){
    execFileSync(process.execPath,["suite/verify.cjs"],{stdio:"inherit"});
    verifyBuild(files);
    if(release)execFileSync(process.execPath,["suite/desktop-report.cjs"],{stdio:"inherit"});
    if(checkBuild)return;
  }
  const archive="dist/Threadmark-"+version+".zip";
  const bytes=zipSync(files,{level:6,mtime:new Date(2027,0,1)});
  if(release && fs.existsSync(archive))
    assert.ok(fs.readFileSync(archive).equals(bytes),"A different archive already exists: "+archive);
  else fs.writeFileSync(archive,bytes,{flag:release?"wx":"w"});
  const entries=unzipSync(fs.readFileSync(archive));
  assert.deepEqual(Object.keys(entries),Object.keys(files));
  for(const [name,bytes] of Object.entries(entries))assert.deepEqual(bytes,files[name]);
  console.log(archive,fs.statSync(archive).size,"bytes verified");
}
const compileOnly=process.argv.includes("--compile-only");
const packageOnly=process.argv.includes("--package-only");
assert.ok(!compileOnly || !(release || checkBuild || packageOnly),"Incompatible build modes");
if(!checkBuild && !release && !packageOnly)compile();
if(!compileOnly)packageEdition();
