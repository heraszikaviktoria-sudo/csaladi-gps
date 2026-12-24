// Real map (OpenStreetMap data via OpenFreeMap, Esri satellite) inside a WebView.
// Needs no API key, so it works on Android without Google Maps.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView as RNWebView } from 'react-native-webview';

// The library's class typings don't match React 19's JSX types; the runtime API is unchanged.
type WebViewHandle = { injectJavaScript: (js: string) => void };
const WebView = RNWebView as unknown as React.ComponentType<Record<string, unknown> & { ref?: React.Ref<WebViewHandle> }>;

export type MapPerson = {
  id: string;
  name: string;
  color: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  avatar: string | null;
  me: boolean;
};

export type MapPlace = { id: string; name: string; lat: number; lng: number; radius: number };

type Props = { people: MapPerson[]; places: MapPlace[]; accent: string; light: boolean; onToggleLight: () => void; height: number };

const MAPLIBRE = 'https://unpkg.com/maplibre-gl@5.24.2/dist';
const FALLBACK = 'https://heraszikaviktoria-sudo.github.io/csaladi-gps/vendor';

// Inside this template a backslash must be doubled: a single one disappears from the page's script.
function html(accent: string, light: boolean) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<link rel="stylesheet" href="${MAPLIBRE}/maplibre-gl.css" onerror="this.onerror=null;this.href='${FALLBACK}/maplibre-gl.css'">
<script src="${MAPLIBRE}/maplibre-gl.js" onerror="void 0"></script>
<style>
html,body,#map{margin:0;height:100%;background:${light ? '#F2EFEA' : '#0B0B0C'}}
.pin{width:40px;height:40px;border-radius:20px;border:3px solid #fff;display:flex;align-items:center;justify-content:center;
 color:#fff;font:800 16px system-ui;box-shadow:0 4px 12px rgba(0,0,0,.5);background-size:cover;background-position:center}
.pin.me{border-color:${accent}}
.lbl{position:absolute;top:42px;left:50%;transform:translateX(-50%);white-space:nowrap;background:rgba(14,12,11,.8);
 color:#fff;font:700 12px system-ui;padding:2px 8px;border-radius:10px}
.pinwrap{z-index:1}
.place{z-index:0;pointer-events:none;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:3px 9px;border-radius:11px;
 background:${light ? 'rgba(255,255,255,.92)' : 'rgba(14,12,11,.88)'};color:${light ? '#1C1917' : '#fff'};border:1px solid ${accent};font:700 12px system-ui}
#map.far .place{display:none}
#ctl{position:absolute;right:10px;top:10px;display:flex;flex-direction:column;gap:8px}
#ctl button{width:44px;height:44px;border-radius:14px;border:1px solid rgba(255,255,255,.2);background:rgba(20,16,14,.7);
 color:#fff;font:800 13px system-ui;backdrop-filter:blur(10px)}
#ctl button.on{background:${accent}}
#msg{position:absolute;left:12px;right:12px;bottom:12px;display:none;background:rgba(14,12,11,.88);color:#fff;
 font:600 14px system-ui;padding:10px 12px;border-radius:12px;text-align:center}
#msg small{display:block;margin-top:4px;color:#bbb;font:400 11px system-ui;word-break:break-word}
</style></head><body><div id="map"></div><div id="msg"></div>
<div id="ctl"><button id="mode">${light ? 'Sötét' : 'Világ.'}</button><button id="sat">Műh.</button><button id="d3">3D</button><button id="fit">◎</button></div>
<script>
var STREET='https://tiles.openfreemap.org/styles/${light ? 'liberty' : 'dark'}';
var SAT={version:8,sources:{s:{type:'raster',tiles:['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],tileSize:256,maxzoom:19,attribution:'Esri'}},layers:[{id:'s',type:'raster',source:'s'}]};
var map=null,markers={},people=[],places=[],placeMarkers=[],sat=false,d3=false,fitted=false,ready=false;
// Visible problem report: tells the family what is wrong, and the small line helps fixing it from a screenshot.
function say(text,detail){var m=document.getElementById('msg');m.innerHTML='';m.appendChild(document.createTextNode(text));
 if(detail){var d=document.createElement('small');d.textContent=String(detail).slice(0,200);m.appendChild(d);}m.style.display='block';}
function hush(){document.getElementById('msg').style.display='none';}
window.onerror=function(msg,src,line){say('A térkép hibába futott.',msg+' @'+line+' · '+navigator.userAgent.replace(/^.*Chrome\\//,'Chrome '));};
function webgl(){try{var c=document.createElement('canvas');return !!(c.getContext('webgl2')||c.getContext('webgl'));}catch(e){return false;}}
function add3d(){if(!map||sat||!map.getSource('openmaptiles')||map.getLayer('b3d'))return;
 map.addLayer({id:'b3d',type:'fill-extrusion',source:'openmaptiles','source-layer':'building',minzoom:14,
 paint:{'fill-extrusion-color':'${light ? '#D8D3CB' : '#3A2A22'}','fill-extrusion-height':['coalesce',['get','render_height'],8],
 'fill-extrusion-base':['coalesce',['get','render_min_height'],0],'fill-extrusion-opacity':.85}});}
document.getElementById('sat').onclick=function(){if(!map)return;sat=!sat;this.classList.toggle('on',sat);map.setStyle(sat?SAT:STREET,{diff:false});};
document.getElementById('d3').onclick=function(){if(!map)return;d3=!d3;this.classList.toggle('on',d3);
 if(d3){add3d();map.easeTo({pitch:60,zoom:Math.max(map.getZoom(),16)});}else{if(map.getLayer('b3d'))map.removeLayer('b3d');map.easeTo({pitch:0});}};
document.getElementById('mode').onclick=function(){if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage('mode');};
document.getElementById('fit').onclick=function(){fit(true);};
function fit(force){if(!map||!people.length)return;if(fitted&&!force)return;fitted=true;
 if(people.length===1){map.easeTo({center:[people[0].lng,people[0].lat],zoom:16});return;}
 var b=new maplibregl.LngLatBounds();people.forEach(function(p){b.extend([p.lng,p.lat]);});
 map.fitBounds(b,{padding:70,maxZoom:16});}
function draw(){if(!map)return;var seen={};
 people.forEach(function(p){seen[p.id]=1;var m=markers[p.id];
  if(!m){var el=document.createElement('div');el.className='pinwrap';
   el.innerHTML='<div class="pin"></div><div class="lbl"></div>';m=markers[p.id]=new maplibregl.Marker({element:el}).setLngLat([p.lng,p.lat]).addTo(map);}
  var el=m.getElement(),pin=el.firstChild;pin.className='pin'+(p.me?' me':'');
  pin.style.backgroundColor=p.color;pin.style.backgroundImage=p.avatar?'url('+p.avatar+')':'';
  pin.textContent=p.avatar?'':p.name.slice(0,1).toUpperCase();el.lastChild.textContent=p.me?'Én':p.name;
  m.setLngLat([p.lng,p.lat]);});
 Object.keys(markers).forEach(function(k){if(!seen[k]){markers[k].remove();delete markers[k];}});
 fit(false);}
window.setPeople=function(list){people=list;draw();};
// saved places: a circle with the name above its centre (the family's own names are below their pins)
function circle(p){var a=[],i,t,k=111320;for(i=0;i<=48;i++){t=i/48*2*Math.PI;a.push([p.lng+p.radius*Math.cos(t)/(k*Math.cos(p.lat*Math.PI/180)),p.lat+p.radius*Math.sin(t)/k]);}return a;}
function drawCircles(){if(!map||!ready)return;
 var data={type:'FeatureCollection',features:places.map(function(p){return {type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[circle(p)]}};})};
 if(map.getSource('places')){map.getSource('places').setData(data);return;}
 map.addSource('places',{type:'geojson',data:data});
 map.addLayer({id:'places-fill',type:'fill',source:'places',paint:{'fill-color':'${accent}','fill-opacity':.14}});
 map.addLayer({id:'places-line',type:'line',source:'places',paint:{'line-color':'${accent}','line-width':2,'line-dasharray':[2,2]}});}
function drawPlaces(){if(!map)return;placeMarkers.forEach(function(m){m.remove();});
 placeMarkers=places.map(function(p){var el=document.createElement('div');el.className='place';el.textContent=p.name;
  return new maplibregl.Marker({element:el,anchor:'bottom',offset:[0,-26]}).setLngLat([p.lng,p.lat]).addTo(map);});
 drawCircles();}
window.setPlaces=function(list){places=list;drawPlaces();};
function far(){document.getElementById('map').classList.toggle('far',map.getZoom()<11);}
function start(){
 if(!window.maplibregl){say('A térkép nem töltődött be. Ellenőrizd az internetet.','maplibre-gl.js');return;}
 if(!webgl()){say('Ez a telefon nem tud 3D-s térképet rajzolni. Frissítsd az „Android System WebView” alkalmazást a Play Áruházban.','WebGL nem érhető el · '+navigator.userAgent.replace(/^.*Chrome\\//,'Chrome '));return;}
 try{map=new maplibregl.Map({container:'map',style:STREET,center:[19.04,47.5],zoom:11,attributionControl:{compact:true}});}
 catch(e){say('A térkép nem indult el.',(e&&e.message)+' · '+navigator.userAgent.replace(/^.*Chrome\\//,'Chrome '));return;}
 map.on('style.load',function(){ready=true;hush();if(d3)add3d();drawCircles();});
 map.on('zoom',far);far();
 map.on('error',function(e){var t=(e&&e.error&&e.error.message)||'';if(!map.isStyleLoaded()&&t.indexOf('/styles/')>=0)say('A térkép nem töltődött be. Ellenőrizd az internetet.',e&&e.error&&e.error.message);});
 setTimeout(function(){if(!ready)say('A térkép lassan töltődik. Ellenőrizd az internetet.','style timeout');},20000);
 window.__map=map;draw();drawPlaces();}
// map library: unpkg first, the app's own copy on GitHub Pages if that fails
if(window.maplibregl)start();else{var s=document.createElement('script');s.src='${FALLBACK}/maplibre-gl.js';s.onload=start;s.onerror=start;document.head.appendChild(s);}
</script></body></html>`;
}

export default function FamilyMap({ people, places, accent, light, onToggleLight, height }: Props) {
  const ref = useRef<WebViewHandle>(null);
  // Android may kill the WebView's renderer in the background; a new key reloads the map.
  const [reloads, setReloads] = useState(0);
  const source = useMemo(() => ({ html: html(accent, light), baseUrl: 'https://localhost/' }), [accent, light]);
  const payload = JSON.stringify(people);
  const placesPayload = JSON.stringify(places);

  useEffect(() => {
    ref.current?.injectJavaScript(`window.setPeople && window.setPeople(${payload}); true;`);
  }, [payload]);
  useEffect(() => {
    ref.current?.injectJavaScript(`window.setPlaces && window.setPlaces(${placesPayload}); true;`);
  }, [placesPayload]);

  return (
    <View style={[styles.wrap, { height, backgroundColor: light ? '#F2EFEA' : '#0B0B0C' }]}>
      <WebView
        key={reloads}
        ref={ref}
        source={source}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        onRenderProcessGone={() => setReloads((n) => n + 1)}
        onMessage={(e: { nativeEvent: { data: string } }) => { if (e.nativeEvent.data === 'mode') onToggleLight(); }}
        onLoadEnd={() => ref.current?.injectJavaScript(`window.setPeople && window.setPeople(${payload}); window.setPlaces && window.setPlaces(${placesPayload}); true;`)}
        style={[styles.web, { backgroundColor: light ? '#F2EFEA' : '#0B0B0C' }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', overflow: 'hidden' },
  web: { flex: 1 },
});
