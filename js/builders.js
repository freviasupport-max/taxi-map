/* タクシー施設マップ：データ作成の共通処理
   ページ（index.html）と、GitHub Actions のデータ作成（scripts/build-data.mjs）の両方で使う。
   ここを直すと、ページ側とデータ作成側の両方の結果が同じように変わる。 */
"use strict";
function km(a,b){const r=Math.PI/180,dLa=(b.lat-a.lat)*r,dLo=(b.lng-a.lng)*r;const h=Math.sin(dLa/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dLo/2)**2;return 12742*Math.asin(Math.sqrt(h))}
function buildICs(els){
  const raw=[];
  els.forEach(e=>{
    const t=e.tags||{};let n=(t["name:ja"]||t.name||"").trim();if(!n)return;
    const lat=e.lat!=null?e.lat:(e.center&&e.center.lat),lng=e.lon!=null?e.lon:(e.center&&e.center.lon);if(lat==null)return;
    if(/JCT|ジャンクション|本線料金所|バスストップ|PA$|SA$|パーキング/.test(n))return;
    let kind=null;
    if(/入口/.test(n))kind="in";else if(/出口/.test(n))kind="out";
    else if(t.barrier==="toll_booth")kind="in";
    else if(t.highway==="motorway_junction")kind="out";
    if(!kind)return;
    n=n.replace(/\s*[\(（].*?[\)）]\s*/g,"").replace(/(入口|出口|料金所|IC|インターチェンジ)$/,"").trim();
    if(!n)return;
    raw.push({n,kind,lat:+lat.toFixed(6),lng:+lng.toFixed(6)});
  });
  // 同じ名前・同じ種類で400m以内は1つにまとめる。入口と出口が近い同名は「both」
  const out=[];
  raw.forEach(r=>{
    const same=out.find(o=>o.n===r.n&&km(o,r)<0.4);
    if(!same){out.push(r);return}
    if(same.kind!==r.kind)same.kind="both";
  });
  return out;
}
const lineBase=n=>n.replace(/[（(][^）)]*[）)]/g,"").split(/[:：]|→|⇒|-{2,}/)[0].replace(/\s+/g," ").trim().slice(0,30);
const okColor=c=>typeof c==="string"&&/^#?[0-9a-fA-F]{6}$|^#?[0-9a-fA-F]{3}$/.test(c)?(c[0]==="#"?c:"#"+c):"";
function buildRail(els){
  const nodes=new Map();els.forEach(e=>{if(e.type==="node")nodes.set(e.id,e)});
  const lines=[],lineIdx=new Map(),stations=[];
  els.forEach(e=>{
    if(e.type!=="relation")return;const t=e.tags||{};const nm=t["name:ja"]||t.name;if(!nm)return;
    const base=lineBase(nm);if(!base)return;
    let li=lineIdx.get(base);if(li==null){li=lines.length;lines.push({n:base,c:okColor(t.colour),s:[]});lineIdx.set(base,li)}
    else if(!lines[li].c&&okColor(t.colour))lines[li].c=okColor(t.colour);
    const seq=[]; // この運行系統の駅の並び（停車順）
    (e.members||[]).forEach(m=>{
      if(m.type!=="node"||!/^stop/.test(m.role||""))return;const nd=nodes.get(m.ref);if(!nd)return;
      const sn=((nd.tags&&(nd.tags["name:ja"]||nd.tags.name))||"").replace(/駅$/,"").trim();if(!sn)return;
      let si=stations.findIndex(x=>x.n===sn&&km(x,{lat:nd.lat,lng:nd.lon})<0.6);
      if(si<0){si=stations.length;stations.push(Object.assign({n:sn.slice(0,30),lat:+nd.lat.toFixed(6),lng:+nd.lon.toFixed(6),l:[]},yomiOf(nd.tags)))}
      if(!stations[si].l.includes(li))stations[si].l.push(li);
      if(seq[seq.length-1]!==si)seq.push(si);
    });
    // 同じ路線で、既にある並び（逆向きも含む）に含まれる並びは足さない。路線ごとに最大6本
    if(seq.length>=2){const L=lines[li].s;const key=seq.join(","),rkey=seq.slice().reverse().join(",");
      if(!L.some(x=>{const k=x.join(",");return k.includes(key)||k.includes(rkey)})){
        for(let i=L.length-1;i>=0;i--){const k=L[i].join(",");if(key.includes(k)||rkey.includes(k))L.splice(i,1)}
        if(L.length<6)L.push(seq)}}
  });
  // 駅のない路線は除く
  const used=new Set(stations.flatMap(s=>s.l));
  const keep=lines.map((L,i)=>used.has(i)?i:-1).filter(i=>i>=0);const remap=new Map(keep.map((o,n)=>[o,n]));
  return {lines:keep.map(i=>lines[i]),stations:stations.map(s=>({...s,l:s.l.map(i=>remap.get(i))}))};
}
const ZONE_COL="#64748b";
const AREA_LIST=[["千代田区","#e11d48"],["中央区","#ea580c"],["港区","#2563eb"],["新宿区","#16a34a"],["渋谷区","#9333ea"],["練馬区","#0891b2"],["杉並区","#ca8a04"],["武蔵野市","#db2777"],
  ["文京区","#65a30d"],["台東区","#c2410c"],["墨田区","#0d9488"],["江東区","#4f46e5"],["品川区","#be123c"],["目黒区","#7c3aed"],["大田区","#0369a1"],["世田谷区","#15803d"],
  ["中野区","#b45309"],["豊島区","#a21caf"],["北区","#0e7490"],["荒川区","#9f1239"],["板橋区","#4d7c0f"],["足立区","#1d4ed8"],["葛飾区","#c026d3"],["江戸川区","#0f766e"],["三鷹市","#f97316"]];
function ringify(ways){
  const segs=ways.map(w=>w.map(p=>[p.lon,p.lat])).filter(w=>w.length>1);const rings=[];
  const same=(a,b)=>Math.abs(a[0]-b[0])<1e-7&&Math.abs(a[1]-b[1])<1e-7;
  while(segs.length){
    let ring=segs.shift();let guard=0;
    while(!same(ring[0],ring[ring.length-1])&&guard++<5000){
      const end=ring[ring.length-1];let k=segs.findIndex(s=>same(s[0],end)||same(s[s.length-1],end));
      if(k<0)break;let sg=segs.splice(k,1)[0];if(!same(sg[0],end))sg=sg.slice().reverse();ring=ring.concat(sg.slice(1));
    }
    if(ring.length>=4&&same(ring[0],ring[ring.length-1]))rings.push(ring);
  }
  return rings;
}
function ringArea(r){let a=0;for(let i=0;i<r.length-1;i++)a+=r[i][0]*r[i+1][1]-r[i+1][0]*r[i][1];return Math.abs(a/2)}
function centroid(r){let x=0,y=0,a=0;for(let i=0;i<r.length-1;i++){const f=r[i][0]*r[i+1][1]-r[i+1][0]*r[i][1];x+=(r[i][0]+r[i+1][0])*f;y+=(r[i][1]+r[i+1][1])*f;a+=f}
  if(!a)return r[0];return [x/(3*a),y/(3*a)]}
/* 線を間引く（ダグラス・ポイカー法。tol は度。0.00006度≒6m） */
function simplifyRing(r,tol){
  if(r.length<8)return r;
  const keep=new Uint8Array(r.length);keep[0]=keep[r.length-1]=1;const st=[[0,r.length-1]];
  while(st.length){const [a,b]=st.pop();let md=0,mi=-1;const [x1,y1]=r[a],[x2,y2]=r[b];const dx=x2-x1,dy=y2-y1,L=dx*dx+dy*dy;
    for(let i=a+1;i<b;i++){const [x,y]=r[i];let d;
      if(L===0)d=(x-x1)**2+(y-y1)**2;else{let t=((x-x1)*dx+(y-y1)*dy)/L;t=Math.max(0,Math.min(1,t));d=(x-x1-t*dx)**2+(y-y1-t*dy)**2}
      if(d>md){md=d;mi=i}}
    if(mi>=0&&md>tol*tol){keep[mi]=1;st.push([a,mi],[mi,b])}}
  return r.filter((_,i)=>keep[i]);
}
function buildAreas(els){
  const out=[];
  els.forEach(e=>{
    if(e.type!=="relation")return;const n=(e.tags&&(e.tags["name:ja"]||e.tags.name))||"";const def=AREA_LIST.find(a=>a[0]===n);if(!def)return;
    const ways=(e.members||[]).filter(m=>m.type==="way"&&m.role!=="inner"&&Array.isArray(m.geometry)).map(m=>m.geometry.filter(p=>isFinite(p.lat)&&isFinite(p.lon)));
    const rings=ringify(ways).map(r=>simplifyRing(r,0.00006).map(p=>[+p[0].toFixed(5),+p[1].toFixed(5)])).filter(r=>r.length>=4);if(!rings.length)return;
    const big=rings.slice().sort((a,b)=>ringArea(b)-ringArea(a))[0];
    out.push({n,col:def[1]||ZONE_COL,main:def[1]?1:0,rings,c:centroid(big).map(v=>+v.toFixed(5))});
  });
  return out;
}
const SAI_CITIES=["川越市","所沢市","狭山市","富士見市","ふじみ野市","朝霞市","新座市","鶴ヶ島市","坂戸市"];
function saiCat(t){
  const n=t.name||"";
  if(t.railway==="station")return "駅";
  if(t.amenity==="hospital")return "病院";
  if(t.amenity==="townhall")return /市役所|市庁舎|役場/.test(n)?"市役所":null;
  if(t.amenity==="police")return /警察署$/.test(n)?"警察署":null;
  if(t.amenity==="fire_station")return /消防署$|消防本部/.test(n)?"消防":null;
  if(t.amenity==="university"||t.amenity==="college")return "大学";
  if(t.tourism==="hotel")return "ホテル";
  if(t.tourism==="museum")return "美術館・博物館";
  if(t.shop==="mall"||t.shop==="department_store")return "商業施設";
  if(t.leisure==="stadium")return "スポーツ";
  if(t.amenity==="theatre"||t.amenity==="arts_centre")return "劇場・ホール";
  return null;
}

/* トイレ：公開されていないもの・有料のものを除いて、表示用の形にする */
function cleanToilet(e){
  const t=e.tags||{};const lat=e.lat!=null?e.lat:(e.center&&e.center.lat),lng=e.lon!=null?e.lon:(e.center&&e.center.lon);if(lat==null)return null;
  if(/^(private|customers|no|delivery)$/.test(t.access||""))return null;
  if(t.fee==="yes"||t.charge)return null;
  return {id:e.type+e.id,lat:+(+lat).toFixed(6),lng:+(+lng).toFixed(6),free:t.fee==="no"?1:0,n:String(t["name:ja"]||t.name||"公衆トイレ").slice(0,30),
    hours:String(t.opening_hours||"").slice(0,60),wheel:String(t.wheelchair||"").slice(0,10),diaper:String(t.changing_table||t.diaper||"").slice(0,10)};
}
/* 埼玉西部の施設：Overpassの結果を表示用の形にする */
function buildSai(els){
  return (els||[]).map(e=>{const t=e.tags||{};const c=saiCat(t);if(!c)return null;
    const lat=e.lat!=null?e.lat:(e.center&&e.center.lat),lng=e.lon!=null?e.lon:(e.center&&e.center.lon);if(lat==null)return null;
    const a=[t["addr:city"],t["addr:quarter"]||t["addr:neighbourhood"],t["addr:block_number"]].filter(Boolean).join("");
    return {n:t["name:ja"]||t.name,c,lat:+(+lat).toFixed(6),lng:+(+lng).toFixed(6),a}}).filter(Boolean);
}
/* Overpass API の問い合わせ文（ページとデータ作成で共通） */
const TOILET_BB=[35.50,139.30,36.02,139.95]; // 南,西,北,東（営業区域＋埼玉西部）
const QUERIES={
  ics:`[out:json][timeout:60];(way[highway=motorway_link][name~"入口|出口"](35.40,139.35,35.95,140.05);node[highway=motorway_junction][name](35.40,139.35,35.95,140.05);node[barrier=toll_booth][name](35.40,139.35,35.95,140.05););out tags center;`,
  rail:`[out:json][timeout:120];rel[route~"^(train|subway|light_rail|monorail)$"](35.40,139.35,35.95,140.05)->.r;.r out body;node(r.r)(35.40,139.35,35.95,140.05);out;`,
  areas:()=>`[out:json][timeout:120];rel[boundary=administrative][admin_level=7][name~"^(${AREA_LIST.map(a=>a[0]).join("|")})$"](35.50,139.50,35.83,139.93);out geom;`,
  sai:()=>`[out:json][timeout:120];area["admin_level"="7"]["name"~"^(${SAI_CITIES.join("|")})$"]->.a;(
nwr(area.a)[amenity~"^(hospital|townhall|police|fire_station|university|college|theatre|arts_centre)$"][name];
node(area.a)[railway=station][name];
nwr(area.a)[tourism~"^(hotel|museum)$"][name];
nwr(area.a)[shop~"^(mall|department_store)$"][name];
nwr(area.a)[leisure=stadium][name];
);out center tags;`,
  toilets:`[out:json][timeout:120];(node[amenity=toilets](${TOILET_BB.join(",")});way[amenity=toilets](${TOILET_BB.join(",")}););out center tags;`,
};
if(typeof module!=="undefined")module.exports={simplifyRing,km,buildICs,buildRail,buildAreas,buildSai,cleanToilet,saiCat,AREA_LIST,SAI_CITIES,QUERIES,TOILET_BB};

/* LPGスタンド・充電スポット・タクシー乗り場：表示用の形にする（kind: "fuel" または "taxi"） */
function buildPoi(els,kind){
  const out=[];
  (els||[]).forEach(e=>{
    const t=e.tags||{};const lat=e.lat!=null?e.lat:(e.center&&e.center.lat),lng=e.lon!=null?e.lon:(e.center&&e.center.lon);if(lat==null)return;
    if(t.access&&/^(private|no|customers)$/.test(t.access)&&kind==="taxi")return;
    let k,n;
    if(kind==="taxi"){k="taxi";n=t["name:ja"]||t.name||"タクシー乗り場"}
    else if(t.amenity==="charging_station"){k="ev";n=t["name:ja"]||t.name||t.operator||t.brand||"充電スポット"}
    else{k="lpg";n=t["name:ja"]||t.name||t.brand||"LPGスタンド"}
    n=String(n).replace(/[\u0000-\u001f]/g,"").trim().slice(0,40);
    const o={k,n,lat:+(+lat).toFixed(6),lng:+(+lng).toFixed(6),h:String(t.opening_hours||"").slice(0,60)};
    if(out.some(x=>x.k===o.k&&x.n===o.n&&km(x,o)<0.03))return;
    out.push(o);
  });
  return out;
}
QUERIES.fuel=`[out:json][timeout:180];(nwr[amenity=fuel]["fuel:lpg"="yes"](${TOILET_BB.join(",")});nwr[amenity=fuel][name~"LPG|ＬＰＧ|オートガス"](${TOILET_BB.join(",")});nwr[amenity=charging_station](${TOILET_BB.join(",")}););out center tags;`;
QUERIES.taxi=`[out:json][timeout:120];nwr[amenity=taxi](${TOILET_BB.join(",")});out center tags;`;
if(typeof module!=="undefined")module.exports.buildPoi=buildPoi;

/* 人が集まる場所（商業施設・映画館・劇場・斎場・病院・大学・公営競技場・テーマパークなど） */
const SPOT_RULES=[
  ["競馬・競艇",t=>/競馬場|競艇|ボートレース|競輪場|オートレース/.test(t.name||"")],
  ["斎場・葬儀場",t=>t.amenity==="funeral_hall"||t.amenity==="crematorium"||/斎場|葬祭|葬儀|セレモニー/.test(t.name||"")],
  ["商業施設",t=>t.shop==="mall"||t.shop==="department_store"],
  ["映画館",t=>t.amenity==="cinema"],
  ["劇場・ホール",t=>t.amenity==="theatre"||t.amenity==="arts_centre"||t.amenity==="events_venue"],
  ["スポーツ",t=>t.leisure==="stadium"],
  ["観光",t=>/^(theme_park|zoo|aquarium)$/.test(t.tourism||"")],
  ["病院",t=>t.amenity==="hospital"],
  ["大学",t=>t.amenity==="university"],
];
function buildSpots(els){
  const out=[];
  (els||[]).forEach(e=>{
    const t=e.tags||{};const n=String(t["name:ja"]||t.name||"").replace(/[\u0000-\u001f]/g,"").trim().slice(0,40);if(!n)return;
    const lat=e.lat!=null?e.lat:(e.center&&e.center.lat),lng=e.lon!=null?e.lon:(e.center&&e.center.lon);if(lat==null)return;
    const r=SPOT_RULES.find(x=>x[1]({...t,name:n}));if(!r)return;
    const o={n,c:r[0],lat:+(+lat).toFixed(6),lng:+(+lng).toFixed(6)};
    if(out.some(x=>x.n===o.n&&km(x,o)<0.3))return;out.push(o);
  });
  return out;
}
QUERIES.spots=`[out:json][timeout:180];(
nwr[shop~"^(mall|department_store)$"][name](${TOILET_BB.join(",")});
nwr[amenity~"^(cinema|theatre|arts_centre|events_venue|funeral_hall|crematorium|hospital|university)$"][name](${TOILET_BB.join(",")});
nwr[leisure=stadium][name](${TOILET_BB.join(",")});
nwr[tourism~"^(theme_park|zoo|aquarium)$"][name](${TOILET_BB.join(",")});
nwr[name~"競馬場|競艇場|ボートレース|競輪場|オートレース場"](${TOILET_BB.join(",")});
);out center tags;`;
if(typeof module!=="undefined")module.exports.buildSpots=buildSpots;
// ---- 会社（OpenStreetMap の office=*）。wikidata が付いたもの（有名企業・本社など）を「大企業」として地図に出す ----
const CORP_BB=[35.52,139.53,35.82,139.93]; // 23区＋武蔵野・三鷹
const CORP_SKIP=/^(political_party|religion|government|diplomatic|vacant|yes)$/;
function corpAddr(t){return [t["addr:province"],t["addr:city"],t["addr:quarter"],t["addr:neighbourhood"],t["addr:block_number"],t["addr:housenumber"]].filter(Boolean).join("").replace(/[\u0000-\u001f]/g,"").slice(0,60)}
function buildCorp(els){
  const out=[];
  (els||[]).forEach(e=>{
    const t=e.tags||{};if(CORP_SKIP.test(t.office||""))return;
    const n=String(t["name:ja"]||t.name||"").replace(/[\u0000-\u001f]/g,"").trim().slice(0,50);if(!n)return;
    const lat=e.lat!=null?e.lat:(e.center&&e.center.lat),lng=e.lon!=null?e.lon:(e.center&&e.center.lon);if(lat==null)return;
    const o={n,lat:+(+lat).toFixed(6),lng:+(+lng).toFixed(6)};
    if(t.wikidata||t["brand:wikidata"]||t["operator:wikidata"])o.b=1;
    const a=corpAddr(t);if(a)o.a=a;
    const same=out.find(x=>x.n===o.n&&km(x,o)<0.1);if(same){if(o.b)same.b=1;return}
    out.push(o);
  });
  return out;
}
QUERIES.corp=`[out:json][timeout:180];(nwr[office][name](${CORP_BB.join(",")}););out center tags;`;
QUERIES.corpBig=`[out:json][timeout:60];(nwr[office][name][wikidata](${CORP_BB.join(",")}););out center tags;`;
if(typeof module!=="undefined")Object.assign(module.exports,{buildCorp,CORP_BB});
// ---- 交差点（信号・交差点の名前と、交わる道路） ----
// r=3：国道・主要道（trunk/primary）どうしが交わる大きな交差点、r=2：主要道に別の道路（secondary/tertiary）が交わる、r=1：その他
// w：交わる道路の名前（主要な順・最大4）。名前のない信号は、名前のある道路が2本以上交わるときだけ「〇〇×△△」として残す（u=1）
const XING_BB=[35.50,139.30,36.02,139.95];
const xingQuery=(bb,to)=>`[out:json][timeout:${to||60}];(node[highway=traffic_signals](${bb.join(",")});node[junction=yes][name](${bb.join(",")}););out qt;way(bn)[highway~"^(trunk|primary|secondary|tertiary|unclassified|residential)$"];out body qt;`;
const XCLS={trunk:4,primary:4,secondary:3,tertiary:2,unclassified:1,residential:1};
function buildXing(els){
  const nodes=[],par=new Map();
  (els||[]).forEach(e=>{
    if(e.type==="node"){const t=e.tags||{};const n=String(t["name:ja"]||t.name||"").replace(/[\u0000-\u001f]/g,"").trim().slice(0,30);
      if(isFinite(e.lat)&&isFinite(e.lon))nodes.push(Object.assign({id:e.id,n,lat:e.lat,lng:e.lon},n?yomiOf(t):{}))}
    else if(e.type==="way"&&Array.isArray(e.nodes)){const t=e.tags||{};
      const nm=String(t["name:ja"]||t.name||"").replace(/[\u0000-\u001f]/g,"").trim().slice(0,20);
      const w={c:t.highway,k:nm||t.ref||("w"+e.id),nm:nm||(t.ref?"国道"+String(t.ref).slice(0,5)+"号":""),cl:XCLS[t.highway]||0};
      e.nodes.forEach(id=>{let a=par.get(id);if(!a)par.set(id,a=[]);a.push(w)})}
  });
  const roadsOf=ids=>{const m=new Map();ids.forEach(id=>(par.get(id)||[]).forEach(w=>{const k=w.nm||w.k;const o=m.get(k);if(!o||o.cl<w.cl)m.set(k,w)}));
    return [...m.values()].sort((a,b)=>b.cl-a.cl)};
  const rank=ids=>{const main=new Set(),sub=new Set();
    ids.forEach(id=>(par.get(id)||[]).forEach(w=>{(w.c==="trunk"||w.c==="primary"?main:sub).add(w.k)}));
    sub.forEach(k=>{if(main.has(k))sub.delete(k)});
    if(main.size>=2)return 3;if(main.size>=1&&sub.size>=1)return 2;if(sub.size>=2)return 2;return 1};
  // 名前のある点：150m以内の同名はまとめる
  const named=[],un=[];
  nodes.forEach(o=>{if(o.n){const same=named.find(x=>x.n===o.n&&km(x,o)<0.15);if(same){same._s.push(o);return}named.push({n:o.n,lat:o.lat,lng:o.lng,_s:[o]})}
    else un.push(o)});
  // 名前のない信号：名前のある道路が2本以上で、そのうち1本は都道クラス以上のときだけ。同じ道路の組み合わせで80m以内はまとめる
  const unc=[];
  un.forEach(o=>{const rs=roadsOf([o.id]).filter(w=>w.nm);if(rs.length<2||rs[0].cl<3)return;
    if(named.some(x=>km(x,o)<0.08))return;
    const key=rs.slice(0,2).map(w=>w.nm).sort().join("×");
    const same=unc.find(x=>x.key===key&&km(x,o)<0.08);if(same){same._s.push(o);return}
    unc.push({key,n:"",lat:o.lat,lng:o.lng,_s:[o]})});
  const avg=(x,k)=>+(x._s.reduce((s,o)=>s+o[k],0)/x._s.length).toFixed(6);
  return named.concat(unc).map(x=>{const ids=x._s.map(o=>o.id);const rs=roadsOf(ids).filter(w=>w.nm).slice(0,4).map(w=>w.nm);
    const o={n:x.n||rs.slice(0,2).join("×"),lat:avg(x,"lat"),lng:avg(x,"lng"),r:rank(ids)};if(rs.length)o.w=rs;if(!x.n)o.u=1;
    const yy=x._s.find(z=>z.y),ys=x._s.find(z=>z.ys);if(yy)o.y=yy.y;else if(ys)o.ys=ys.ys;return o});
}
if(typeof module!=="undefined")Object.assign(module.exports,{buildXing,xingQuery,XING_BB});
// ---- 高速の出入口（ランプのつながりから正確な位置を割り出す） ----
// 入口＝一般道からランプ（motorway_link）が始まる地点、出口＝ランプが一般道に降りきる地点。
// ランプをたどって、どの高速（名前・路線番号）につながるか、行き先（destination）も拾う。
const RAMP_BB=[35.40,139.35,35.95,140.05];
const rampQuery=bb=>`[out:json][timeout:170];(way[highway~"^motorway(_link)?$"](${bb.join(",")});node[barrier=toll_booth][name](${bb.join(",")});node[highway=motorway_junction](${bb.join(",")}););out body geom qt;`;
const cleanNm=v=>String(v||"").replace(/[\u0000-\u001f]/g,"").trim();
const rampBase=n=>cleanNm(n).replace(/\s*[\(（].*?[\)）]\s*/g,"").replace(/(上り|下り|内回り|外回り)?(入口|出口)(料金所)?$|料金所$|(IC|インターチェンジ)$/,"").trim();
const shortRoad=t=>{const n=cleanNm(t["name:ja"]||t.name);const ref=cleanNm(t.ref);
  if(n)return n.replace(/^首都高速道路?/,"首都高").replace(/^首都高速/,"首都高").slice(0,24);return ref?ref.slice(0,10):""};
function buildRamps(els){
  const ways=new Map(),named=[],J=new Map();
  (els||[]).forEach(e=>{
    if(e.type==="way"&&Array.isArray(e.nodes)&&Array.isArray(e.geometry)&&e.nodes.length===e.geometry.length)ways.set(e.id,e);
    else if(e.type==="node"&&isFinite(e.lat)&&isFinite(e.lon)){const t=e.tags||{};if(t.highway==="motorway_junction")J.set(e.id,t);const n=rampBase(t["name:ja"]||t.name);
      if(n&&!/JCT|ジャンクション|本線|PA$|SA$|パーキング|バス/.test(cleanNm(t.name)))named.push({n,lat:e.lat,lng:e.lon,toll:t.barrier==="toll_booth"})}
  });
  const pos=new Map(),MW=new Map(),starts=new Map(),ends=new Map(),links=[];
  ways.forEach(w=>{const t=w.tags||{};w.nodes.forEach((id,i)=>pos.set(id,{lat:w.geometry[i].lat,lng:w.geometry[i].lon}));
    if(t.highway==="motorway"){w.nodes.forEach(id=>{if(!MW.has(id))MW.set(id,t)});return}
    let ns=w.nodes.slice();if(t.oneway==="-1")ns.reverse();
    const L={ns,t};links.push(L);
    (starts.get(ns[0])||starts.set(ns[0],[]).get(ns[0])).push(L);
    (ends.get(ns[ns.length-1])||ends.set(ns[ns.length-1],[]).get(ns[ns.length-1])).push(L)});
  // ランプを一方向にたどって、名前・行き先・つながる高速を集める
  function walk(first,fwd){
    const seen=new Set(),q=first.slice(),info={names:[],dest:new Set(),roads:new Set()};let steps=0,jdest=[];
    // 出口（fwd=false）は、降り口にいちばん近いランプの行き先だけを使う。
    // 上り・下りの出口が途中で合流していると、共通部分の「所沢・さいたま」のような行き先が両方に付いてしまうため。
    let gotNear=false;
    while(q.length&&steps++<60){const L=q.shift();if(seen.has(L))continue;seen.add(L);
      const t=L.t;const nm=rampBase(t["name:ja"]||t.name);if(nm)info.names.push(nm);
      const ds=cleanNm(t["destination:ja"]||t.destination).split(/[;；]/).map(d=>d.trim()).filter(Boolean);
      if(ds.length&&(fwd||!gotNear)){ds.forEach(d=>{if(info.dest.size<3)info.dest.add(d.slice(0,12))});if(!fwd)gotNear=true}
      const nx=fwd?L.ns[L.ns.length-1]:L.ns[0];
      // 出口の分かれ目（motorway_junction）の「行き先」（exit_to）も拾う
      const jt=J.get(nx);if(jt)cleanNm(jt["exit_to:ja"]||jt.exit_to||jt.destination).split(/[;；]/).forEach(d=>{d=d.trim();if(d)jdest.push(d.slice(0,12))});
      if(MW.has(nx)){const r=shortRoad(MW.get(nx));if(r)info.roads.add(r);continue}
      (fwd?starts:ends).get(nx)?.forEach(x=>q.push(x));
      L.ns.forEach(id=>{if(MW.has(id)){const r=shortRoad(MW.get(id));if(r)info.roads.add(r)}});
    }
    if(!info.dest.size)jdest.slice(0,3).forEach(d=>info.dest.add(d));   // ランプに行き先がなければ、分かれ目の行き先を使う
    return info;
  }
  const out=[];
  const add=(id,kind,info)=>{
    if(!info.roads.size)return;               // 高速につながらないランプは除く
    const p=pos.get(id);if(!p)return;
    let n=info.names.find(x=>x)||"";
    if(!n){let best=null,bd=1.2;named.forEach(c=>{const d=km(p,c);if(d<bd){bd=d;best=c}});if(best)n=best.n}
    if(!n)return;
    const o={n:n.slice(0,24),kind,lat:+p.lat.toFixed(6),lng:+p.lng.toFixed(6)};
    const r=[...info.roads][0];if(r)o.r=r;
    if(info.dest.size)o.d=[...info.dest].join("・");
    if(out.some(x=>x.n===o.n&&x.kind===o.kind&&km(x,o)<0.06))return;
    out.push(o)};
  starts.forEach((arr,id)=>{if(MW.has(id)||ends.has(id))return;add(id,"in",walk(arr,true))});
  ends.forEach((arr,id)=>{if(MW.has(id)||starts.has(id))return;add(id,"out",walk(arr,false))});
  return out;
}
if(typeof module!=="undefined")Object.assign(module.exports,{buildRamps,rampQuery,RAMP_BB});
// ---- 高速道路の負担区分（会社の区分表に合わせた色分け） ----
// r＝自腹（首都高の都内側・C2・湾岸線の空港中央〜高谷・外環の大泉〜美女木）
// k＝会社負担（首都高の川口線・三郷線・埼玉の各線・神奈川の各線、東名・中央・関越・東北・常磐・京葉道路などNEXCOの高速）
// g＝区分の決まっていない区間（外環のその他の区間）
const TOLL_BB=[35.40,139.35,35.95,140.05];
const TOLL_NOTE={"川口線":"1,030円","三郷線":"950円"};
function tollClass(t,mid){
  const n=String(t["name:ja"]||t.name||"");const op=String(t.operator||"");
  const shuto=/首都高速/.test(n)||/首都高速道路/.test(op);
  if(shuto){
    if(/湾岸線/.test(n)&&!/神奈川/.test(n))return mid[0]>=139.778&&mid[0]<=139.958?"r":"k";
    if(/川口線|三郷線|埼玉|大宮線|新都心線|神奈川|横羽|狩場|三ツ沢|大黒|横浜/.test(n))return "k";
    return "r";
  }
  if(/外環|外かく環状/.test(n)||t.ref==="C3")return mid[0]>=139.59&&mid[0]<=139.665&&mid[1]>=35.74&&mid[1]<=35.83?"r":"g";
  if(/圏央|C4/.test(n))return "g";
  return "k";
}
function simplifyLine(pts,tol){
  if(pts.length<3)return pts;const keep=new Uint8Array(pts.length);keep[0]=keep[pts.length-1]=1;const st=[[0,pts.length-1]];
  while(st.length){const [i,j]=st.pop();const [ax,ay]=pts[i],[bx,by]=pts[j];const dx=bx-ax,dy=by-ay,L=Math.hypot(dx,dy);let mx=-1,mi=-1;
    for(let k=i+1;k<j;k++){const [px,py]=pts[k];const d=L?Math.abs(dx*(ay-py)-dy*(ax-px))/L:Math.hypot(px-ax,py-ay);if(d>mx){mx=d;mi=k}}
    if(mx>tol){keep[mi]=1;st.push([i,mi],[mi,j])}}
  return pts.filter((p,k)=>keep[k]);
}
function buildToll(els){
  const out=[];
  (els||[]).forEach(e=>{if(e.type!=="way"||!Array.isArray(e.geometry))return;const t=e.tags||{};if(t.highway!=="motorway")return;
    const g=e.geometry.filter(p=>p&&isFinite(p.lat)&&isFinite(p.lon)).map(p=>[p.lon,p.lat]);if(g.length<2)return;
    const mid=g[Math.floor(g.length/2)];const c=tollClass(t,mid);
    const s=simplifyLine(g,0.00005).map(p=>[+p[0].toFixed(5),+p[1].toFixed(5)]);
    const n=String(t["name:ja"]||t.name||t.ref||"").replace(/[\u0000-\u001f]/g,"").slice(0,30);
    const o={c,n,g:s.flat()};const nk=Object.keys(TOLL_NOTE).find(k=>n.includes(k));if(nk&&c==="k")o.p=TOLL_NOTE[nk];
    out.push(o)});
  return out;
}
QUERIES.toll=`[out:json][timeout:170];way[highway=motorway](${TOLL_BB.join(",")});out tags geom qt;`;
if(typeof module!=="undefined")Object.assign(module.exports,{buildToll,tollClass,TOLL_BB});
// ---- 道路名の一覧（検索用）。同じ名前でも離れた場所の道は別々にする ----
// n＝名前、r＝国道番号（trunkのref）、c＝道の格（4国道〜1生活道路）、b＝[南,西,北,東]、p＝[緯度,経度]（代表点）
const ROAD_BB=[35.50,139.30,36.02,139.95];
const RCLS={trunk:4,primary:3,secondary:3,tertiary:2,unclassified:1,residential:1};
QUERIES.roads=`[out:json][timeout:170];way[highway~"^(trunk|primary|secondary|tertiary|unclassified|residential)$"][name](${ROAD_BB.join(",")});out center tags qt;`;
function buildRoads(els){
  const by=new Map();
  (els||[]).forEach(e=>{const t=e.tags||{};const n=String(t["name:ja"]||t.name||"").replace(/[\u0000-\u001f]/g,"").trim().slice(0,30);
    const c=e.center;if(!n||!c||!isFinite(c.lat)||!isFinite(c.lon))return;
    let a=by.get(n);if(!a)by.set(n,a=[]);a.push({lat:c.lat,lng:c.lon,c:RCLS[t.highway]||1,r:t.highway==="trunk"&&t.ref?String(t.ref).slice(0,12):""})});
  const out=[];
  by.forEach((pts,n)=>{
    // 1.5km以内でつながる点を1本の道とみなす
    const left=pts.slice(),groups=[];
    while(left.length){const g=[left.pop()];
      for(let i=0;i<g.length;i++){for(let j=left.length-1;j>=0;j--){if(km(g[i],left[j])<1.5)g.push(left.splice(j,1)[0])}}
      groups.push(g)}
    groups.forEach(g=>{let s=90,w=180,no=-90,e=-180,c=1,r="";
      g.forEach(p=>{s=Math.min(s,p.lat);no=Math.max(no,p.lat);w=Math.min(w,p.lng);e=Math.max(e,p.lng);c=Math.max(c,p.c);if(p.r&&!r)r=p.r});
      const mid={lat:(s+no)/2,lng:(w+e)/2};let best=g[0],bd=1e9;g.forEach(p=>{const d=km(p,mid);if(d<bd){bd=d;best=p}});
      const o={n,c,b:[+s.toFixed(5),+w.toFixed(5),+no.toFixed(5),+e.toFixed(5)],p:[+best.lat.toFixed(5),+best.lng.toFixed(5)]};if(r)o.r=r;
      if(c>=2||g.length>=2)out.push(o)});   // 生活道路の短い1区間だけのものは除く
  });
  return out;
}
if(typeof module!=="undefined")Object.assign(module.exports,{buildRoads,ROAD_BB});
// ---- 読み（ふりがな） ----
// 表示用の y：地図データの「ひらがな／カタカナの読み」の欄だけ（name:ja-Hira・name:ja_kana・name:ja-Hrkt）
// 検索用の ys：上がなければ、ローマ字表記（name:ja-Latn・name:en）をひらがなに直したもの（表示はしない）
const kata2hira=s=>String(s||"").replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-0x60));
const R2H=(()=>{const t={};const add=(r,h)=>{t[r]=h};
  "a:あ,i:い,u:う,e:え,o:お,ka:か,ki:き,ku:く,ke:け,ko:こ,sa:さ,shi:し,si:し,su:す,se:せ,so:そ,ta:た,chi:ち,ti:ち,tsu:つ,tu:つ,te:て,to:と,na:な,ni:に,nu:ぬ,ne:ね,no:の,ha:は,hi:ひ,fu:ふ,hu:ふ,he:へ,ho:ほ,ma:ま,mi:み,mu:む,me:め,mo:も,ya:や,yu:ゆ,yo:よ,ra:ら,ri:り,ru:る,re:れ,ro:ろ,wa:わ,wo:を,ga:が,gi:ぎ,gu:ぐ,ge:げ,go:ご,za:ざ,ji:じ,zi:じ,zu:ず,ze:ぜ,zo:ぞ,da:だ,de:で,do:ど,ba:ば,bi:び,bu:ぶ,be:べ,bo:ぼ,pa:ぱ,pi:ぴ,pu:ぷ,pe:ぺ,po:ぽ,kya:きゃ,kyu:きゅ,kyo:きょ,sha:しゃ,shu:しゅ,sho:しょ,cha:ちゃ,chu:ちゅ,cho:ちょ,nya:にゃ,nyu:にゅ,nyo:にょ,hya:ひゃ,hyu:ひゅ,hyo:ひょ,mya:みゃ,myu:みゅ,myo:みょ,rya:りゃ,ryu:りゅ,ryo:りょ,gya:ぎゃ,gyu:ぎゅ,gyo:ぎょ,ja:じゃ,ju:じゅ,jo:じょ,bya:びゃ,byu:びゅ,byo:びょ,pya:ぴゃ,pyu:ぴゅ,pyo:ぴょ".split(",").forEach(x=>{const [r,h]=x.split(":");add(r,h)});return t})();
function romaji2hira(src){
  let s=String(src||"").toLowerCase().normalize("NFKC")
    .replace(/\b(station|sta\.?|crossing|intersection|street|st\.|avenue|ave\.?|bridge|exit|park|shrine|temple|hospital|university|univ\.?)\b/g," ")
    .replace(/ā/g,"aa").replace(/ī/g,"ii").replace(/ū/g,"uu").replace(/ē/g,"ee").replace(/ō/g,"ou").replace(/[\s\-'’.,]/g," ");
  let out="";
  for(const w of s.split(/\s+/).filter(Boolean)){let i=0;
    while(i<w.length){const c=w[i];
      if(c==="n"&&(i+1===w.length||!/[aiueoy]/.test(w[i+1]))){out+="ん";i++;continue}
      if(i+1<w.length&&c===w[i+1]&&/[bcdfghjkmpqrstvwxyz]/.test(c)){out+="っ";i++;continue}
      if(c==="t"&&w.slice(i,i+3)==="tch"){out+="っ";i++;continue}
      let hit=false;for(const L of [3,2,1]){const k=w.slice(i,i+L);if(R2H[k]){out+=R2H[k];i+=L;hit=true;break}}
      if(!hit)return ""}}
  return out;
}
function yomiOf(t){
  t=t||{};const k=t["name:ja-Hira"]||t["name:ja_kana"]||t["name:ja-Hrkt"]||"";
  const y=kata2hira(String(k||"")).replace(/[\u0000-\u001f]/g,"").replace(/\s+/g,"").slice(0,40);
  if(y&&/^[ぁ-ゟー・]+$/.test(y))return {y};
  const r=romaji2hira(t["name:ja-Latn"]||t["name:ja_rm"]||t["name:en"]||"");
  return r&&r.length>=2?{ys:r.slice(0,40)}:{};
}
if(typeof module!=="undefined")Object.assign(module.exports,{kata2hira,romaji2hira,yomiOf});

// ---- ホテル（OpenStreetMap の tourism=hotel）。観光客・出張客が多い所を選ぶ：有名（wikidata）・チェーン・星3以上・客室80以上 ----
const HOTEL_CHAIN=/hilton|ヒルトン|conrad|コンラッド|marriott|マリオット|ritz|リッツ|courtyard|コートヤード|moxy|モクシー|westin|ウェスティン|sheraton|シェラトン|aloft|アロフト|w tokyo|edition|エディション|hyatt|ハイアット|andaz|アンダーズ|intercontinental|インターコンチネンタル|holiday inn|ホリデイ|crowne|クラウンプラザ|kimpton|キンプトン|ihg|four seasons|フォーシーズンズ|peninsula|ペニンシュラ|mandarin|マンダリン|shangri|シャングリ|aman|アマン|bulgari|ブルガリ|janu|ジャヌ|park hyatt|ibis|イビス|mercure|メルキュール|novotel|ノボテル|sofitel|ソフィテル|pullman|プルマン|swissotel|millennium|ミレニアム|prince|プリンス|okura|オークラ|otani|オータニ|imperial|帝国ホテル|tokyu|東急|mitsui garden|三井ガーデン|sequence|シークエンス|royal park|ロイヤルパーク|the gate|ゲートホテル|gracery|グレイスリー|washington|ワシントン|keio|京王|odakyu|小田急|sotetsu|相鉄|fresa|フレッサ|villa fontaine|ヴィラフォンテーヌ|richmond|リッチモンド|daiwa roynet|ダイワロイネット|dormy|ドーミーイン|apa|アパホテル|toyoko|東横イン|super hotel|スーパーホテル|sunroute|サンルート|mets|メッツ|jr東日本ホテル|nikko|ニッコー|日航|ana |ａｎａ|全日空|unizo|ユニゾ|candeo|カンデオ|monterey|モントレ|remm|レム|hotel gracery|tokyo dome hotel|東京ドームホテル|shiba park|芝パーク|onsen|万葉倶楽部|onyado|御宿|hoshinoya|星のや|omo|ＯＭＯ|citadines|シタディーン|oakwood|オークウッド|mimaru|ミマル|nohga|ノーガ|hulic|ヒューリック|keikyu|京急|tobu|東武|seibu|西武|via inn|ヴィアイン|vessel|ベッセル|resol|リソル|solaria|ソラリア|strings|ストリングス|hotel ryumeikan|龍名館|gajoen|雅叙園|chinzanso|椿山荘|new otani|metropolitan|メトロポリタン|kadoya|ホテルフクラシア|grand|グランド/i;
const HOTEL_SKIP=/ラブホ|レジャーホテル|カプセル|capsule|ホステル|hostel|ゲストハウス|guest ?house|ネットカフェ/i;
function buildHotels(els){
  const out=[];
  (els||[]).forEach(e=>{
    const t=e.tags||{};if(t.love_hotel||t.amenity==="love_hotel"||t.hotel==="love"||t.access==="private")return;
    const n=String(t["name:ja"]||t.name||"").replace(/[\u0000-\u001f]/g,"").trim().slice(0,50);if(!n)return;
    const en=String(t["name:en"]||(t.name&&t.name!==n?t.name:"")||"").replace(/[\u0000-\u001f]/g,"").trim().slice(0,60);
    const all=n+" "+(t.name||"")+" "+en+" "+(t.brand||"")+" "+(t.operator||"");
    if(HOTEL_SKIP.test(all))return;
    const stars=parseFloat(t.stars),rooms=parseInt(t.rooms,10);
    const ok=t.wikidata||t["brand:wikidata"]||t["operator:wikidata"]||t.brand||(stars>=3)||(rooms>=80)||HOTEL_CHAIN.test(all);
    if(!ok)return;
    const lat=e.lat!=null?e.lat:(e.center&&e.center.lat),lng=e.lon!=null?e.lon:(e.center&&e.center.lon);if(lat==null)return;
    const o={n,lat:+(+lat).toFixed(6),lng:+(+lng).toFixed(6)};
    if(en&&en!==n)o.e=en;
    const a=corpAddr(t);if(a)o.a=a;
    if(out.some(x=>(x.n===o.n&&km(x,o)<0.2)||km(x,o)<0.02))return;
    out.push(o);
  });
  return out;
}
QUERIES.hotels=`[out:json][timeout:120];nwr[tourism=hotel][name](${CORP_BB.join(",")});out center tags;`;
if(typeof module!=="undefined")Object.assign(module.exports,{buildHotels,HOTEL_CHAIN});

// ---- 右折：右折禁止（OpenStreetMap の type=restriction）と右折専用レーン（turn:lanes） ----
// 1件 = {lat,lng（交差点の手前）, h（進む向き：北から時計回りの度）, k:"nr"=右折できない / "ln"=右折専用レーン, o:直進のみ等, c:時間などの条件, n:右折レーン数}
function turnBear(a,b){const kx=Math.cos(a.lat*Math.PI/180);return Math.atan2((b.lng-a.lng)*kx,b.lat-a.lat)*180/Math.PI}
function turnBack(v,from,m){ // v から from の方へ m メートル戻った点
  const kx=111320*Math.cos(v.lat*Math.PI/180),ky=110570,dx=(from.lng-v.lng)*kx,dy=(from.lat-v.lat)*ky,d=Math.hypot(dx,dy)||1,mm=Math.min(m,d*0.6);
  return {lat:v.lat+dy/d*mm/ky,lng:v.lng+dx/d*mm/kx}}
function buildTurnRestr(els){
  const N=new Map(),W=new Map(),out=[],seen=new Set();
  (els||[]).forEach(e=>{if(e.type==="node")N.set(e.id,{lat:e.lat,lng:e.lon});else if(e.type==="way")W.set(e.id,e.nodes||[])});
  (els||[]).forEach(e=>{
    if(e.type!=="relation")return;const t=e.tags||{};
    let r=t.restriction||"",c="";
    if(!r&&t["restriction:conditional"]){const m=String(t["restriction:conditional"]).match(/^\s*([a-z_]+)\s*@\s*\(?([^)]*)\)?/);if(m){r=m[1];c=m[2].trim()}}
    if(!/^(no_right_turn|only_straight_on|only_left_turn)$/.test(r))return;
    if(!c&&(t.hour_on||t.day_on))c=[t.day_on&&t.day_off?t.day_on+"-"+t.day_off:t.day_on||"",t.hour_on&&t.hour_off?t.hour_on+"-"+t.hour_off:""].filter(Boolean).join(" ");
    const ms=e.members||[],via=ms.find(m=>m.role==="via"&&m.type==="node"),from=ms.find(m=>m.role==="from"&&m.type==="way");if(!via||!from)return;
    const v=N.get(via.ref),wn=W.get(from.ref);if(!v||!wn)return;const i=wn.indexOf(via.ref);if(i<0)return;
    const nb=N.get(i>0?wn[i-1]:wn[i+1]);if(!nb)return;
    const key=via.ref+"_"+from.ref;if(seen.has(key))return;seen.add(key);
    const p=turnBack(v,nb,14),o={lat:+p.lat.toFixed(6),lng:+p.lng.toFixed(6),h:Math.round(turnBear(nb,v)),k:"nr"};
    if(r!=="no_right_turn")o.o=r==="only_straight_on"?"直進のみ":"左折のみ";
    if(c)o.c=String(c).slice(0,40);
    if(t.except)o.x=String(t.except).slice(0,30);
    out.push(o)});
  return out}
function buildTurnLanes(els){
  const out=[];
  (els||[]).forEach(e=>{
    if(e.type!=="way"||!Array.isArray(e.geometry)||e.geometry.length<2)return;const t=e.tags||{};
    const g=e.geometry.map(q=>({lat:q.lat,lng:q.lon}));
    const use=[];
    const ow=t.oneway==="yes"||t.oneway==="1"||t.junction==="roundabout"?1:t.oneway==="-1"?-1:0;
    if(t["turn:lanes"]&&ow)use.push([t["turn:lanes"],ow===1?g:g.slice().reverse()]);
    if(t["turn:lanes:forward"])use.push([t["turn:lanes:forward"],g]);
    if(t["turn:lanes:backward"])use.push([t["turn:lanes:backward"],g.slice().reverse()]);
    use.forEach(([tl,seq])=>{
      const n=String(tl).split("|").filter(x=>/^(slight_)?right$/.test(x.trim())).length;if(!n)return;
      const v=seq[seq.length-1],pr=seq[seq.length-2],p=turnBack(v,pr,22);
      out.push({lat:+p.lat.toFixed(6),lng:+p.lng.toFixed(6),h:Math.round(turnBear(pr,v)),k:"ln",n})})});
  return out}
QUERIES.turns=`[out:json][timeout:180];rel[type=restriction][~"^restriction(:conditional)?$"~"no_right_turn|only_straight_on|only_left_turn"](${CORP_BB.join(",")});out body;>;out skel qt;`;
QUERIES.lanes=`[out:json][timeout:180];way[highway~"^(trunk|primary|secondary|tertiary)$"][~"^turn:lanes"~"right"](${CORP_BB.join(",")});out tags geom;`;
if(typeof module!=="undefined")Object.assign(module.exports,{buildTurnRestr,buildTurnLanes});

// ---- 終日の駐停車禁止（OpenStreetMapで道路に登録されているもの）----
// s＝どちら側か（b両側・l左・r右）、n＝道路名、g＝座標を平らに並べたもの
const NOSTOP_BB=[35.52,139.53,35.82,139.93];
function nostopSide(t){
  const v=(k)=>String(t[k]||"");const side={};
  ["both","left","right"].forEach(sd=>{
    const cond=t["parking:"+sd+":restriction:conditional"]||t["parking:condition:"+sd+":conditional"]||"";
    const ns=/no_stopping/.test(v("parking:lane:"+sd))||/no_stopping/.test(v("parking:condition:"+sd))||/no_stopping/.test(v("parking:"+sd+":restriction"));
    if(ns&&!cond)side[sd]=1});
  return side.both||(side.left&&side.right)?"b":side.left?"l":side.right?"r":"";
}
function buildNoStop(els){
  const out=[];
  (els||[]).forEach(e=>{if(e.type!=="way"||!Array.isArray(e.geometry))return;const t=e.tags||{};if(!t.highway)return;
    const sd=nostopSide(t);if(!sd)return;
    const g=e.geometry.filter(p=>p&&isFinite(p.lat)&&isFinite(p.lon)).map(p=>[p.lon,p.lat]);if(g.length<2)return;
    const s=simplifyLine(g,0.00002).map(p=>[+p[0].toFixed(5),+p[1].toFixed(5)]);
    const n=String(t["name:ja"]||t.name||"").replace(/[\u0000-\u001f]/g,"").slice(0,30);
    out.push({s:sd,n,g:s.flat()})});
  return out;
}
QUERIES.nostop=`[out:json][timeout:170];(way[highway][~"^parking:(lane:)?(both|left|right)(:restriction)?$"~"no_stopping"](${NOSTOP_BB.join(",")});way[highway][~"^parking:condition:(both|left|right)$"~"no_stopping"](${NOSTOP_BB.join(",")}););out tags geom qt;`;
if(typeof module!=="undefined")Object.assign(module.exports,{buildNoStop,NOSTOP_BB});
