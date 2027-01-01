const {strip,action}=require("./ui");
const {streets}=require("./streets");
const {pinGroups}=require("./journey");

let land;
function offlineLayer(L,map){
  land??=require("./map-assets").openAtlas(__RS_ATLAS);
  const outline=L.featureGroup().addTo(map),drawn=new Map();
  const style={color:"#739da1",weight:.9,fillColor:"#d5e3d8",fillOpacity:1};
  function update(){
    if(!map.hasLayer(outline))return;
    const b=map.getBounds().pad(.3);
    const visible=new Set(land.visible(b.getWest(),b.getSouth(),b.getEast(),b.getNorth()));
    for(const [feature,layer] of drawn)if(!visible.has(feature)){
      outline.removeLayer(layer);
      drawn.delete(feature);
    }
    for(const feature of visible)if(!drawn.has(feature)){
      const layer=L.geoJSON(feature,{interactive:false,style}).addTo(outline);
      layer.bringToBack();
      drawn.set(feature,layer);
    }
  }
  map.on("moveend",update);
  outline.on("add",update);
  update();
  return outline;
}
// Natural Earth contains no street data. Draw real parallels and meridians
// at close range so panning a small area still has a spatial reference.
function graticule(L,map,frame){
  const grid=L.polyline([],{interactive:false,className:"rs-graticule",weight:.7,opacity:.23,color:"#527b80"}).addTo(map);
  const update=()=>{
    if(frame.hasClass("is-detail") || map.getZoom()<8){grid.setLatLngs([]);return;}
    const b=map.getBounds(),lines=[];
    const west=b.getWest(),east=b.getEast(),south=b.getSouth(),north=b.getNorth();
    const step=360*72/map.options.crs.scale(map.getZoom());
    const unit=10**Math.floor(Math.log10(step));
    const gap=unit*[1,2,5,10].find(n=>unit*n>=step);
    for(let i=Math.ceil(west/gap);i*gap<=east;i++)lines.push([[south,i*gap],[north,i*gap]]);
    for(let j=Math.ceil(south/gap);j*gap<=north;j++)lines.push([[j*gap,west],[j*gap,east]]);
    grid.setLatLngs(lines);
  };
  map.on("moveend",update);
  return update;
}

// Lay out the visible labels against pins, controls and one another. Leaflet
// translates marker icons, so offsets here are relative to each icon's border.
function labelPins(map,pins,current,currentPin,detail){
  const {x:w,y:h}=map.getSize();
  const taken=[[w-114,0,w,48],[0,h-(w<266?38:24),w,h]];
  const candidates=[];
  for(const {pin,first,shared,label} of pins){
    const active=pin===currentPin;
    label.hidden=true;
    const {x,y}=map.latLngToContainerPoint(pin.getLatLng());
    const [a,b]=pin.options.icon.options.iconSize.map(n=>n/2);
    if(x<-a || x>w+a || y<-b || y>h+b)continue;
    taken.push([x-a-4,y-b-4,x+a+4,y+b+4]);
    if((shared || detail) && !active)continue;
    const name=active?current.title:first.title;
    if(name)candidates.push({x,y,a,b,label,name,active});
  }
  // Reserve a conservative width without making a synchronous layout read per label.
  const limit=Math.min(8,Math.ceil(w*h/13000));
  let placed=0;
  for(const {x,y,a,b,label,name} of candidates.sort((a,b)=>Number(b.active)-Number(a.active))){
    const width=Math.min(126,12+[...name.slice(0,20)].length*13);
    for(const [l,t] of [[x+a+7,y-10],[x-a-width-7,y-10],[x-width/2,y+b+6],[x-width/2,y-b-26]]){
      const r=l+width,bottom=t+20;
      if(l<5 || r>w-5 || t<4 || bottom>h-4 || taken.some(([u,v,s,e])=>r>u && l<s && bottom>v && t<e))continue;
      label.setText(name);
      label.style.left=l-x+a-2+"px";
      label.style.top=t-y+b-2+"px";
      label.style.maxWidth=width+"px";
      label.hidden=false;
      taken.push([l-3,t-3,r+3,bottom+3]);
      placed++;
      break;
    }
    if(placed>=limit)break;
  }
}

function drawMap(parent,entries,select,pick,session={}) {
  const L=require("leaflet");
  const frame=parent.createDiv("rs-map-frame");
  const canvas=frame.createDiv({cls:"rs-atlas",attr:{"aria-label":"오프라인 지도",role:"region"}});
  const map=L.map(canvas,{attributionControl:false,zoomControl:false,preferCanvas:true,minZoom:1,maxZoom:19,
    zoomAnimation:false,markerZoomAnimation:false,fadeAnimation:false,scrollWheelZoom:false,inertia:false});
  const detail=()=>frame.hasClass("is-detail");
  const layer=L.layerGroup().addTo(map);
  const markers=L.layerGroup().addTo(map);
  const controls=strip(frame,"rs-map-controls");
  let bounds,count=0,regroup,current,manual=false;
  // Only the live layer owns markers. Filtered-out entries must not retain
  // old Leaflet listeners or detached DOM through a previous marker.
  const labels=[],pins=new Map();
  const arrange=()=>labelPins(map,labels,current,pins.get(current),detail());
  map.on("moveend",arrange);
  const fit=()=>{
    manual=false;
    if(bounds.isValid())map.fitBounds(bounds,{paddingTopLeft:[32,62],paddingBottomRight:[32,44],
      maxZoom:count>1?19:detail()?17:10,animate:false});
    else if(!map.getZoom())map.setView([36.2,127.6],6,{animate:false});
  };
  const plus=action(controls,"plus","지도 확대",()=>{manual=true;map.zoomIn(1,{animate:false});});
  const minus=action(controls,"minus","지도 축소",()=>{manual=true;map.zoomOut(1,{animate:false});});
  action(controls,"scan","전체 위치 보기",()=>{
    if(!bounds.isValid())map.setView([36.2,127.6],6,{animate:false});
    fit();
  });
  map.on("dragstart boxzoomstart",()=>manual=true);
  const choose=pos=>{
    const {lat,lng}=pos.wrap();
    pick([lat,lng]);
  };
  canvas.addEventListener("keydown",e=>{
    if(e.target!==canvas)return;
    if(/^(Arrow|[+=_-])/.test(e.key))manual=true;
    if(e.key!=="Enter" || !pick || session.mode==="route" || e.isComposing || e.keyCode===229 ||
        e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)return;
    e.preventDefault();e.stopPropagation();
    if(!e.repeat)choose(map.getCenter());
  });
  map.on("zoomend",()=>{
    plus.disabled=map.getZoom()===map.getMaxZoom();
    minus.disabled=map.getZoom()===map.getMinZoom();
    regroup?.();
  });
  if(pick)map.on("click",e=>choose(e.latlng));
  function mark(item){
    current=item;
    markers.eachLayer(pin=>{
      const active=pins.get(item)===pin,el=pin.getElement();
      el.classList.toggle("is-current",active);
      el.ariaPressed=String(active);
      pin.setZIndexOffset(active?500:0);
    });
    arrange();
  }
  function update(items,{route=false,connect=route,origin=null,keepView=false,selected=null}={}) {
    if(pick && session.mode!=="route"){
      canvas.setAttribute("aria-keyshortcuts","Enter");
      canvas.setAttribute("aria-description","방향키로 이동하고 Enter로 지도 중심을 선택합니다.");
    }else{
      canvas.removeAttribute("aria-keyshortcuts");
      canvas.removeAttribute("aria-description");
    }
    regroup=null;
    labels.length=0;
    layer.clearLayers();
    bounds=L.latLngBounds([]);
    const points=new Map();
    let number=0;
    for(const entry of items) {
      if(!entry.geo)continue;
      const id=entry.geo.join(",");
      if(!points.has(id))points.set(id,[]);
      points.get(id).push(entry);
      bounds.extend(entry.geo);
      entry.number=route?entry.order:++number;
    }
    count=points.size;
    if(origin) {
      bounds.extend(origin);
      if(session.mode==="near")L.circle(origin,{radius:session.radius,color:"#10675e",weight:1.5,
        dashArray:"4 5",fillOpacity:.045,interactive:false}).addTo(layer);
      L.circleMarker(origin,{radius:18,color:"#aa5125",weight:2,fillOpacity:.12,interactive:false}).addTo(layer);
    }
    if(connect && items.length>1) {
      const path=items.map(item=>item.geo);
      L.polyline(path,{color:"#fff",weight:6,opacity:.9,interactive:false}).addTo(layer);
      L.polyline(path,{color:"#156a77",weight:3,dashArray:"6 5",interactive:false}).addTo(layer);
    }
    if(!keepView || !map.getZoom())fit();
    current=selected;
    const width=24+String(items.length).length*8;
    function paint(){
      labels.length=0;
      pins.clear();
      markers.clearLayers();
      const groups=pinGroups(points.values(),geo=>map.project(geo),width+4,34);
      for(const group of groups){
        const first=group[0];
        const shared=group.length>1;
        const distinct=shared && group.some(item=>item.geo[0]!==first.geo[0] || item.geo[1]!==first.geo[1]);
        const expand=distinct && map.getZoom()<map.getMaxZoom();
        const label=shared?group.length+"건":String(first.number);
        const title=expand?"가까운 기록 "+label+" 확대":shared?"겹친 기록 "+label+" · 다음 기록 보기":first.number+". "+first.title;
        const iconSize=shared?[width,28]:[Math.max(26,10+label.length*8),26];
        const icon=L.divIcon({className:"rs-map-marker"+(shared?" rs-bundle":""),html:label,iconSize});
        const pin=L.marker(first.geo,{icon,title,keyboard:!!select,riseOnHover:true,interactive:!!select}).addTo(markers);
        for(const item of group)pins.set(item,pin);
        if(!select)continue;
        const el=pin.getElement();
        el.ariaLabel=title;
        const caption=el.createSpan({cls:"rs-pin-label",attr:{"aria-hidden":"true"}});
        labels.push({pin,first,shared,label:caption});
        const activate=()=>{
          if(expand){
            manual=true;
            const box=L.latLngBounds(group.map(item=>item.geo));
            const zoom=Math.max(map.getZoom()+1,map.getBoundsZoom(box,false,[80,120]));
            map.setView(box.getCenter(),Math.min(map.getMaxZoom(),zoom),{animate:false});
            pins.get(first)?.getElement()?.focus({preventScroll:true});
          }else select(group[(group.indexOf(current)+1)%group.length]);
        };
        pin.on("click",activate);
        el.onkeydown=e=>{
          if(e.key!=="Enter" && e.key!==" ")return;
          e.preventDefault();e.stopPropagation();
          if(!e.repeat)activate();
        };
      }
      if(select)mark(current);
    }
    if(count>1)regroup=paint;
    paint();
  }
  update(entries);
  // Leaflet's shared Canvas renderer needs bounds before a separate path is attached.
  const outline=offlineLayer(L,map);
  const drawGrid=graticule(L,map,frame);
  drawGrid();
  if(session.camera){
    manual=true;
    map.setView(session.camera.center,session.camera.zoom,{animate:false});
  }
  L.control.scale({imperial:false,maxWidth:70}).addTo(map);
  frame.createSpan({cls:"rs-credit",text:"Natural Earth · 오프라인"});
  const removeLayer=streets(frame,canvas,map,outline,()=>{if(!manual)fit();drawGrid();arrange();});
  const observer=new ResizeObserver(()=>{
    map.invalidateSize({animate:false});
    if(!manual)fit();
    drawGrid();
    arrange();
  });
  observer.observe(canvas);
  return {
    update,
    highlight(item) {
      manual=true;
      const zoom=pins.get(item)?.getElement()?.hasClass("rs-bundle")?map.getMaxZoom():detail()?Math.max(17,map.getZoom()):map.getZoom();
      map.setView(item.geo,zoom,{animate:false});
      mark(item);
    },
    destroy(){
      session.camera=manual?{center:map.getCenter(),zoom:map.getZoom()}:null;
      observer.disconnect();removeLayer();map.remove();
      pins.clear();labels.length=0;regroup=null;
    }
  };
}
module.exports={drawMap};
