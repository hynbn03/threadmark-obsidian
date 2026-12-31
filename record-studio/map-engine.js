// Built from the pinned local package only. No URL, vault data or downloaded
// script is accepted. The Leaflet adapter imports this module after load().
let pending;
async function start(){
  const bytes=Uint8Array.from(atob(__RS_ENGINE),c=>c.charCodeAt(0));
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const url=URL.createObjectURL(new Blob([await new Response(stream).arrayBuffer()],{type:"text/javascript"}));
  try {
    const gl=await import(url);
    Object.assign(module.exports,gl.default);
  } finally {URL.revokeObjectURL(url);}
}
exports.load=()=>pending??=start().catch(error=>{pending=null;throw error;});
