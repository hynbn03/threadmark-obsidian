function coordinates(text) {
  const parts=String(text||"").trim().split(/\s*[,;]\s*/);
  if(parts.length!==2 || !parts.every(p=>/^[+-]?\d+(?:\.\d+)?$/.test(p))) return null;
  const [lat,lng]=parts.map(Number);
  return Math.abs(lat)<=90 && Math.abs(lng)<=180 ? [lat,lng] : null;
}

const transport={walk:"도보",car:"자동차",transit:"대중교통",bike:"자전거"};
const kakao="https://map.kakao.com/link/";
const naver="https://map.naver.com/p/";
const google="https://www.google.com/maps/";
const pair=geo=>geo.map(n=>n.toFixed(7).replace(/\.?0+$/,"")).join(",");
const named=(name,point)=>encodeURIComponent(name)+","+pair(point);

// Naver's desktop directions URL uses Web Mercator metres, unlike its point links.
function projected(name,[lat,lng]) {
  const rad=Math.PI/180;
  if(Math.abs(lat)>85.05112878)return "";
  const x=6378137*lng*rad,y=6378137*Math.asinh(Math.tan(lat*rad));
  return [x.toFixed(4),y.toFixed(4),encodeURIComponent(name),"","SIMPLE_POI"].join(",");
}

const providers={
  kakao:{
    label:"카카오맵",
    map:(geo,text)=>kakao+(geo?"map/"+pair(geo):"search/"+encodeURIComponent(text)),
    directions(from,to,mode) {
      const end=named("도착",to);
      if(!from)return kakao+"to/"+end;
      const method={walk:"walk",car:"car",transit:"traffic",bike:"bicycle"}[mode];
      return kakao+"by/"+method+"/"+named("출발",from)+"/"+end;
    }
  },
  naver:{
    label:"네이버 지도",
    map:(geo,text)=>naver+(geo?"entry/place?"+new URLSearchParams({lng:geo[1],lat:geo[0],title:"위치"}):"search/"+encodeURIComponent(text)),
    directions(from,to,mode) {
      const a=from?projected("출발",from):"-",b=projected("도착",to);
      return a&&b?naver+"directions/"+a+"/"+b+"/-/"+mode:"";
    }
  },
  google:{
    label:"Google 지도",
    map:(geo,text)=>google+"search/?"+new URLSearchParams({api:"1",query:geo?pair(geo):text}),
    directions(from,to,mode) {
      const params=new URLSearchParams({api:"1",destination:pair(to)});
      if(from) {
        params.set("origin",pair(from));
        params.set("travelmode",{walk:"walking",car:"driving",bike:"bicycling",transit:"transit"}[mode]);
      }
      return google+"dir/?"+params;
    }
  }
};

function searchUrl(id,text) {
  if(!Object.hasOwn(providers,id) || typeof text!=="string")return "";
  const value=text.trim();
  if(!value || value.length>500 || value==="." || value===".." || /:\/\/|[\r\n]/.test(value)) return "";
  try {return providers[id].map(coordinates(value),value);}
  catch {return "";}
}

function valid(geo) {
  return Array.isArray(geo) && geo.length===2 && Number.isFinite(geo[0]) && Number.isFinite(geo[1])
    && Math.abs(geo[0])<=90 && Math.abs(geo[1])<=180;
}
function directionsUrl(id,from,to,mode="walk") {
  if(!Object.hasOwn(providers,id) || !Object.hasOwn(transport,mode) || !valid(to))return "";
  if(from!==null && (!valid(from) || pair(from)===pair(to)))return "";
  return providers[id].directions(from,to,mode);
}

module.exports={providers,transport,coordinates,searchUrl,directionsUrl};
