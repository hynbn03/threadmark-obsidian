const {Notice}=require("obsidian");
const {action,strip}=require("./ui");

function credit(root,text,href) {
  root.createEl("a",{text,attr:{href,target:"_blank",rel:"noopener noreferrer"}});
}

function streets(frame,canvas,map,outline,fit) {
  const bar=strip(frame,"rs-layer");
  const button=action(bar,"layers","상세 지도",toggle,"상세 지도");
  const status=bar.createSpan({attr:{role:"status"}});
  const credits=frame.createDiv("rs-map-source");
  credit(credits,"OpenFreeMap","https://openfreemap.org/");
  credit(credits,"© OpenMapTiles","https://www.openmaptiles.org/");
  credit(credits,"© OpenStreetMap","https://www.openstreetmap.org/copyright");
  let layer,timer,disposed=false;
  function display(online) {
    button.ariaPressed=String(online);
    canvas.ariaBusy=String(online);
    credits.hidden=!online;
    canvas.ariaLabel=online?"상세 지도":"오프라인 지도";
    status.setText(online?"불러오는 중…":"OpenFreeMap에 지도 영역 전송");
    frame.toggleClass("is-detail",online);
  }
  display(false);
  function remove() {
    clearTimeout(timer);
    const old=layer;
    layer=null;
    if(old?.getMaplibreMap()) map.removeLayer(old);
  }
  function offline(error) {
    remove();
    outline.addTo(map).bringToBack();
    display(false);
    fit();
    if(error) new Notice("상세 지도를 열지 못해 기본 지도로 돌아왔습니다. 인터넷 연결과 WebGL 지원을 확인하세요.");
  }
  async function toggle() {
    if(layer)return offline(false);
    button.disabled=true;
    button.ariaPressed="true";
    canvas.ariaBusy="true";
    status.setText("불러오는 중…");
    try {await require("./map-engine").load();}
    catch(error){
      console.error("[record-studio] MapLibre",error);
      if(!disposed)offline(true);
      return;
    } finally {button.disabled=false;}
    if(disposed)return;
    const {maplibreGL}=require("@maplibre/maplibre-gl-leaflet");
    const current=layer=maplibreGL({
      style:"https://tiles.openfreemap.org/styles/liberty",
      transformRequest(url) {
        if(new URL(url).origin!=="https://tiles.openfreemap.org")throw Error("Unexpected map resource");
        return {url,credentials:"omit"};
      }
    });
    try {
      display(true);
      map.removeLayer(outline);
      fit();
      current.addTo(map);
      const gl=current.getMaplibreMap();
      timer=setTimeout(()=>{if(layer===current)offline(true);},20000);
      gl.once("load",()=>{
        if(layer!==current)return;
        clearTimeout(timer);
        canvas.ariaBusy="false";
        status.setText("OpenFreeMap 연결됨");
      });
      gl.on("error",()=>{
        if(layer!==current)return;
        if(!gl.getSource("openmaptiles")) {
          queueMicrotask(()=>{if(layer===current)offline(true);});
        } else status.setText("지도 일부를 불러오지 못했습니다");
      });
    } catch {
      // A failed WebGL constructor leaves an uninitialised adapter on Leaflet.
      if(!current.getMaplibreMap()) {
        current.onRemove=()=>current.getContainer()?.remove();
        map.removeLayer(current);
      }
      offline(true);
    }
  }
  return ()=>{disposed=true;remove();};
}
module.exports={streets,credit};
