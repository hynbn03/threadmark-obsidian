// TopoJSON arcs already store deltas. Encode signed integers as zigzag varints,
// preserving every point and avoiding a large JS array literal at plugin startup.
function packAtlas(topology) {
  const {objects,arcs,transform,type}=topology;
  const bytes=[],offsets=[0];
  for(const arc of arcs) {
    for(const point of arc)for(const n of point){
      let value=(n<<1)^(n>>31);
      while(value>=128){bytes.push(128|(value&127));value>>>=7;}
      bytes.push(value);
    }
    offsets.push(bytes.length);
  }
  // Coarse bounds are rounded outwards. Coordinates themselves stay lossless.
  const boxes=objects.countries.geometries.map(geometry=>{
    const {coordinates}=require("topojson-client").feature(topology,geometry).geometry;
    const points=coordinates.flat(geometry.type==="Polygon"?1:2);
    let w=180,e=-180,s=90,n=-90;
    for(const [x,y] of points){w=Math.min(w,x);e=Math.max(e,x);s=Math.min(s,y);n=Math.max(n,y);}
    return [Math.floor(w),Math.floor(s),Math.ceil(e),Math.ceil(n)];
  });
  return {type,transform,objects:{countries:objects.countries},offsets,boxes,data:Buffer.from(bytes).toString("base64")};
}

function openAtlas({type,transform,objects,offsets,boxes,data}) {
  const bytes=atob(data),arcs=new Array(offsets.length-1),features=new Map();
  const atlas={type,transform,objects,arcs};
  let pos;
  function read(){
    let byte,value=0,shift=0;
    do{
      byte=bytes.charCodeAt(pos++);
      value|=(byte&127)<<shift;
      shift+=7;
    }while(byte&128);
    return (value>>>1)^-(value&1);
  }
  function load(i){
    if(arcs[i])return;
    const arc=arcs[i]=[];
    for(pos=offsets[i];pos<offsets[i+1];)arc.push([read(),read()]);
  }
  function visible(w,s,e,n){
    const result=[];
    boxes.forEach(([x,y,right,top],i)=>{
      if(right<w || top<s || x>e || y>n)return;
      if(!features.has(i)){
        const geo=objects.countries.geometries[i];
        for(const a of geo.arcs.flat(2))load(a<0?~a:a);
        features.set(i,require("topojson-client").feature(atlas,geo));
      }
      result.push(features.get(i));
    });
    return result;
  }
  return {visible,all(){for(let i=0;i<arcs.length;i++)load(i);return atlas;}};
}
module.exports={packAtlas,openAtlas,unpackAtlas:data=>openAtlas(data).all()};
