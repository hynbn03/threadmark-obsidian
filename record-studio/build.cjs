const { build, buildSync, transformSync } = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
const {gzipSync}=require("node:zlib");
const {packAtlas}=require("./map-assets");
const engine=buildSync({
  absWorkingDir:__dirname,stdin:{contents:'export {default} from "maplibre-gl"',resolveDir:__dirname},
  platform:"browser",format:"esm",target:"es2020",bundle:true,minify:true,write:false
}).outputFiles[0].contents;
const atlas=packAtlas(require("world-atlas/countries-50m.json"));
const edition=process.env.THREADMARK_SUITE ? require("../suite/edition.cjs")("studio") : null;
const sourceCSS=["../src/clock-field.css","studio.css","builder.css","doc-sheet.css","explorer.css","planner.css","atlas.css","stats.css","sheet.css","block.css","insight.css"].map(
  file=>fs.readFileSync(path.join(__dirname,file),"utf8")
).join("\n");
fs.writeFileSync(edition?.output("styles.css") || path.join(__dirname,"styles.css"),
  transformSync(edition ? edition.styles(sourceCSS) : sourceCSS,{loader:"css",minify:true,charset:"utf8",target:"chrome116"}).code);
const blockLibraries=Object.keys(require("./package-lock.json").packages)
  .map(k=>k.slice("node_modules/".length))
  .filter(id=>/^(@codemirror\/|@lezer\/|@kurkle\/|@marijn\/|chart\.js$|crelt$|papaparse$|style-mod$|w3c-keyname$)/.test(id));
const options={
  absWorkingDir: __dirname, entryPoints:[edition?.entry || "index.js"], format:"cjs", bundle:true,
  platform:"browser", external:["obsidian"], target:"es2020", charset:"utf8", minify:true,
  alias:{"maplibre-gl":"./map-engine.js"},
  define:{...edition?.define,__RS_ENGINE:JSON.stringify(gzipSync(engine,{level:9}).toString("base64")),
    __RS_ATLAS:JSON.stringify(atlas)},
  outfile:edition?.output("main.js") || "main.js", banner:{ js:"// Generated with node record-studio/build.cjs" },
  footer:{js:["leaflet","topojson-client","world-atlas","@maplibre/maplibre-gl-leaflet","maplibre-gl","diff",...blockLibraries].map(id=>
    "/* "+id+"\n"+fs.readFileSync(path.join(__dirname,"node_modules",id,id==="maplibre-gl"?"LICENSE.txt":id==="chart.js"?"LICENSE.md":"LICENSE"),"utf8")+"\n*/").join("\n")}
};
if(edition) build({...options,plugins:[edition.translator]}).catch(()=>{process.exitCode=1;});
else {
  buildSync(options);
  require("./maintenance.cjs").sync();
}
