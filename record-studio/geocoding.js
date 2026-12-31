const {coordinates}=require("./atlas-model");

function candidates(data) {
  if(!Array.isArray(data?.features)) throw Error("Invalid search response");
  const results=[],seen=new Set();
  const plain=s=>typeof s==="string"?s.trim().slice(0,100):"";
  for(const f of data.features.slice(0,10)) {
    const pair=f?.geometry?.coordinates;
    if(f?.geometry?.type!=="Point" || !Array.isArray(pair) || pair.length!==2 ||
       !pair.every(Number.isFinite) || Math.abs(pair[1])>90 || Math.abs(pair[0])>180) continue;
    // GeoJSON uses longitude first; the Markdown field uses latitude first.
    const geo=[pair[1],pair[0]].map(n=>Number(n.toFixed(7)));
    const format=geo.map(n=>n.toFixed(7).replace(/\.?0+$/,"")).join(", ");
    if(seen.has(format) || !coordinates(format)) continue;
    const p=f.properties||{};
    const name=plain(p.name);
    const address=[...new Set([p.country,p.state,p.city,p.district,p.street,p.housenumber].map(plain)
      .filter(v=>v && v!==name))].join(" ");
    if(!name && !address) continue;
    seen.add(format);
    results.push({name:name||address,detail:name && address || format,format});
    if(results.length===5)break;
  }
  return results;
}

async function lookup(text,signal) {
  const query=text.trim();
  if(!query || query.length>200 || /:\/\/|[\r\n]/.test(query)) throw Error("Invalid query");
  const url=new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q",query);
  url.searchParams.set("limit","5");
  const response=await fetch(url,{signal,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",cache:"no-store"});
  if(!response.ok)throw Error("Search failed");
  return candidates(await response.json());
}
module.exports={lookup,candidates};
