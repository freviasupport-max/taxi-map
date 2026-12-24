// 地図データを前もって作る（GitHub Actions から月1回実行）
// 使い方: node scripts/build-data.mjs
// OpenStreetMap（Overpass API）から取得し、js/builders.js（ページと同じ処理）で整えて data/*.json に保存する。
// 取得に失敗したデータは、前回のファイルをそのまま残す。
import {createRequire} from "node:module";
import {writeFileSync,mkdirSync,existsSync,readFileSync} from "node:fs";
const require=createRequire(import.meta.url);
const B=require("../js/builders.js");
const ENDPOINTS=["https://overpass-api.de/api/interpreter","https://overpass.kumi.systems/api/interpreter"];
const UA="taxi-map-data-builder (GitHub Actions; monthly)";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function overpass(q){
  let last;
  for(let round=0;round<3;round++){
    for(const url of ENDPOINTS){
      try{
        const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded","User-Agent":UA},body:"data="+encodeURIComponent(q),signal:AbortSignal.timeout(180000)});
        if(!r.ok)throw new Error(url+" HTTP "+r.status);
        const j=await r.json();
        if(!Array.isArray(j.elements))throw new Error(url+" 形式が違います");
        return j.elements;
      }catch(e){last=e;console.warn("  再試行:",e.message);await sleep(20000)}
    }
  }
  throw last;
}
// ---- 読み（ふりがな）を辞書で付ける（kuromoji。ワークフローで入れたときだけ使う） ----
// 表示用の y にするのは、ローマ字表記（ys）と読みが一致したものだけ。それ以外は検索用の yk にだけ入れる。
let TOK=null;
async function tokenizer(){
  if(TOK!==null)return TOK;
  try{const k=require("kuromoji");const path=require("node:path");
    const dic=path.join(path.dirname(require.resolve("kuromoji/package.json")),"dict");
    TOK=await new Promise((res,rej)=>k.builder({dicPath:dic}).build((e,t)=>e?rej(e):res(t)));console.log("  読みの辞書を使います");
  }catch(e){console.warn("  読みの辞書が使えないため、ふりがなの追加はしません:",e.message);TOK=false}
  return TOK;
}
// 長音・促音の書き方の違いを無視して比べる（ローマ字は「ō」「ou」「o」の書き分けがまちまちなため）
const relax=s=>String(s||"").replace(/[ーっ]/g,"").replace(/([おこそとのほもよろをごぞどぼぽょ])[うお]/g,"$1").replace(/([うくすつぬふむゆるぐずづぶぷゅ])う/g,"$1").replace(/([えけせてねへめれげぜでべぺ])い/g,"$1");
// 漢字1字でも読みがほぼ決まるもの（方角・数字・前・駅）
const SAFE1=/^[南北東西前駅一二三四五六七八九十〇百]$/;
// 濁点・半濁点を外す（が→か、ぱ→は）
const plain=s=>String(s||"").normalize("NFD").replace(/[\u3099\u309a]/g,"").normalize("NFC");
// 辞書の読み d を、ローマ字の読み r の濁り方に合わせる（伸ばす音は辞書のまま）
function fixVoicing(d,r){
  const a=plain(d),b=plain(r),n=a.length,m=b.length;
  const L=Array.from({length:n+1},()=>new Uint16Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)L[i][j]=a[i]===b[j]?L[i+1][j+1]+1:Math.max(L[i+1][j],L[i][j+1]);
  let i=0,j=0,out="";
  while(i<n){if(j<m&&a[i]===b[j]){out+=r[j];i++;j++}else if(j<m&&L[i+1][j]<L[i][j+1])j++;else{out+=d[i];i++}}
  return out;
}
async function addYomi(list){
  const t=await tokenizer();if(!t)return list;let shown=0,searchOnly=0;
  list.forEach(o=>{if(o.y||!o.n||o.u)return;
    const tk=t.tokenize(o.n);const r=B.kata2hira(tk.map(x=>x.reading&&x.reading!=="*"?x.reading:x.surface_form).join(""));
    if(!/^[\u3041-\u309f]+$/.test(r))return;
    // 読みを決めにくい名前：辞書にない語がある／漢字1字の語が漢字のあとに付く（中村＋橋→はし？ばし？、大手＋町→まち？ちょう？）
    const unknown=tk.some(x=>x.word_type==="UNKNOWN"&&/[\u4e00-\u9fff]/.test(x.surface_form));
    const risky=tk.some((x,i)=>i>0&&/^[\u4e00-\u9fff]$/.test(x.surface_form)&&!SAFE1.test(x.surface_form)&&/[\u4e00-\u9fff]$/.test(tk[i-1].surface_form));
    if(o.ys&&relax(r)===relax(o.ys)){o.y=r;delete o.ys;shown++}
    else if(o.ys&&relax(plain(r))===relax(plain(o.ys))){o.y=fixVoicing(r,o.ys);delete o.ys;shown++}   // 濁る・濁らないだけの違い
    else if(!o.ys&&!unknown&&!risky){o.y=r;shown++}                                                       // ローマ字表記がなく、読みを決めやすい名前
    else{o.yk=r.slice(0,40);searchOnly++}});
  console.log("  読み：表示用 "+shown+"件・検索用 "+searchOnly+"件");
  return list;
}
// ---- 町名の読み（日本郵便「郵便番号データ」UTF-8版。日本郵便は著作権を主張せず、自由に配布してよいとしている） ----
// 交差点名の多くは「町名＋丁目＋南・入口など」なので、町名の部分をこの正式な読みで置きかえる
const KEN_URLS=["https://www.post.japanpost.jp/zipcode/dl/utf/zip/utf_ken_all.zip","https://www.post.japanpost.jp/service/search/zipcode/download/utf/zip/utf_ken_all.zip"];
const KEN_PREF=new Set(["東京都","埼玉県","神奈川県","千葉県"]);
async function kenDict(){
  const {execSync}=await import("node:child_process");
  for(const u of KEN_URLS){try{
    const r=await fetch(u,{headers:{"User-Agent":UA}});if(!r.ok)continue;const buf=Buffer.from(await r.arrayBuffer());if(buf.length<100000)continue;
    writeFileSync("/tmp/ken.zip",buf);const txt=execSync("unzip -p /tmp/ken.zip",{maxBuffer:64*1024*1024}).toString("utf8");
    const M=new Map();let n=0;
    const add=(k,v)=>{if(!k||!v||!/[\u4e00-\u9fff]/.test(k))return;let s2=M.get(k);if(!s2)M.set(k,s2=new Set());s2.add(v)};
    txt.split(/\r?\n/).forEach(line=>{const c=line.split(",").map(x=>x.replace(/^"|"$/g,""));if(c.length<9||!KEN_PREF.has(c[6]))return;
      const clean=x=>String(x).replace(/（.*$|\(.*$/,"").replace(/^大字/,"").replace(/^オオアザ/,"").trim();
      let kn=clean(c[8]),kk=clean(c[5]);if(!kn||/以下に掲載がない場合|の次に番地がくる場合|一円/.test(c[8]))return;
      const hk=B.kata2hira(kk).replace(/\s/g,"");if(!/^[\u3041-\u309fー]+$/.test(hk))return;
      add(kn,hk);n++;
      const ck=B.kata2hira(clean(c[4])),cn=clean(c[7]);if(/^[\u3041-\u309fー]+$/.test(ck)){add(cn,ck);const m=cn.match(/^(.+?)(区|市|町|村)$/),mk=ck.match(/^(.+?)(く|し|まち|ちょう|むら|そん)$/);if(m&&mk)add(m[1],mk[1])}});
    const D=new Map();M.forEach((v,k)=>{if(v.size===1)D.set(k,[...v][0])});   // 同じ漢字で読みが分かれる町名は使わない
    console.log("  郵便番号データ：町名の読み "+D.size+"件（"+n+"行）");return D}catch(e){console.log("  郵便番号データの取得に失敗："+e.message)}}
  return null}
const KSUF=(()=>{const CH=["いっちょうめ","にちょうめ","さんちょうめ","よんちょうめ","ごちょうめ","ろくちょうめ","ななちょうめ","はっちょうめ","きゅうちょうめ","じゅっちょうめ"],a=[];
  [..."一二三四五六七八九十"].forEach((k,i)=>a.push([k+"丁目",CH[i]]));for(let i=1;i<=9;i++)a.push([i+"丁目",CH[i-1]],[String.fromCharCode(0xFF10+i)+"丁目",CH[i-1]]);
  [["交番前","こうばんまえ"],["交番","こうばん"],["駅入口","えきいりぐち"],["駅北口","えききたぐち"],["駅南口","えきみなみぐち"],["駅東口","えきひがしぐち"],["駅西口","えきにしぐち"],["駅前","えきまえ"],
   ["入口","いりぐち"],["北口","きたぐち"],["南口","みなみぐち"],["東口","ひがしぐち"],["西口","にしぐち"],["交差点","こうさてん"],["小学校","しょうがっこう"],["中学校","ちゅうがっこう"],
   ["郵便局","ゆうびんきょく"],["消防署","しょうぼうしょ"],["警察署","けいさつしょ"],["区役所","くやくしょ"],["市役所","しやくしょ"],["公園","こうえん"],["団地","だんち"],["陸橋","りっきょう"],["歩道橋","ほどうきょう"],
   ["中央","ちゅうおう"],["前","まえ"],["南","みなみ"],["北","きた"],["東","ひがし"],["西","にし"]].forEach(x=>a.push(x));
  return a.sort((p,q)=>q[0].length-p[0].length)})();
function kenYomi(n,D,keys){ // 先頭の町名（いちばん長く一致するもの）＋あとは決まった言葉だけ、のときだけ読みを作る
  n=String(n).replace(/\s/g,"");const par=n.match(/[（(]([東西南北])[)）]$/);if(par)n=n.replace(/[（(][東西南北][)）]$/,"");
  for(const k of keys){if(!n.startsWith(k))continue;let rest=n.slice(k.length),tail="";
    while(rest){const s2=KSUF.find(([w])=>rest.startsWith(w));if(!s2)break;tail+=s2[1];rest=rest.slice(s2[0].length)}
    if(rest)continue;if(k.length<2&&!tail)continue;
    return D.get(k)+tail+(par?"（"+{"東":"ひがし","西":"にし","南":"みなみ","北":"きた"}[par[1]]+"）":"")}
  return null}
async function kenFix(list){
  const D=await kenDict();if(!D)return list;const keys=[...D.keys()].filter(k=>k.length>=2).sort((a,b)=>b.length-a.length);let fixed=0,added=0;
  list.forEach(o=>{if(!o.n||o.u)return;const r=kenYomi(o.n,D,keys);if(!r)return;
    if(o.y&&o.y!==r){if(!o.ys)o.ys=o.y;fixed++}else if(!o.y)added++;o.y=r.slice(0,40);delete o.yk});
  console.log("  町名の正式な読みで：直した "+fixed+"件・新しく付けた "+added+"件");return list}
mkdirSync("data",{recursive:true});
const save=(name,obj)=>{writeFileSync("data/"+name+".json",JSON.stringify(obj));console.log("  保存: data/"+name+".json");};
const counts={};let ok=0;
const jobs=[
  ["ics",  async()=>{ // ランプのつながりから正確な出入口を作る（範囲が広いので4つに分けて取得してからまとめる）
    const [S,W,N,E]=B.RAMP_BB,my=(S+N)/2,mx=(W+E)/2;const m=new Map();
    for(const bb of [[S,W,my,mx],[S,mx,my,E],[my,W,N,mx],[my,mx,N,E]]){(await overpass(B.rampQuery(bb))).forEach(e=>m.set(e.type+e.id,e));await sleep(10000)}
    const d=B.buildRamps([...m.values()]);if(d.length>80)return {v:2,d};
    console.warn("  ランプからの作成が少ないため、従来の方法で作ります");
    const d1=B.buildICs(await overpass(B.QUERIES.ics));return d1.length>20?{d:d1}:null}],
  ["rail", async()=>{const d=B.buildRail(await overpass(B.QUERIES.rail));if(d.stations.length)await addYomi(d.stations);return d.stations.length>200?d:null}],
  ["areas",async()=>{const d=B.buildAreas(await overpass(B.QUERIES.areas()));return d.length===B.AREA_LIST.length?{d}:null}],
  ["sai",  async()=>{const d=B.buildSai(await overpass(B.QUERIES.sai()));return d.length>20?{d}:null}],
  ["fuel", async()=>{const d=B.buildPoi(await overpass(B.QUERIES.fuel),"fuel");return d.length>20?{d}:null}],
  ["taxi", async()=>{const d=B.buildPoi(await overpass(B.QUERIES.taxi),"taxi");return d.length>20?{d}:null}],
  ["spots",async()=>{const d=B.buildSpots(await overpass(B.QUERIES.spots));return d.length>100?{d}:null}],
  ["corp", async()=>{const d=B.buildCorp(await overpass(B.QUERIES.corp));return d.length>200?{d}:null}],
  ["turns", async()=>{const a=B.buildTurnRestr(await overpass(B.QUERIES.turns));let b=[];try{b=B.buildTurnLanes(await overpass(B.QUERIES.lanes))}catch(e){console.log("右折レーン：取得できませんでした",e.message)}
    console.log("右折：右折できない所 "+a.length+"件・右折専用レーン "+b.length+"件");const d=[...a,...b];return d.length>20?{d}:null}],
  ["nostop",async()=>{const d=B.buildNoStop(await overpass(B.QUERIES.nostop));console.log("終日駐停車禁止："+d.length+"本");return {d}}],
  ["hotels",async()=>{const d=B.buildHotels(await overpass(B.QUERIES.hotels));return d.length>50?{d}:null}],
  ["xing", async()=>{ // 範囲が広いので4つに分けて取得し、最後にまとめて整える
    const [S,W,N,E]=B.XING_BB,my=(S+N)/2,mx=(W+E)/2;let els=[];
    for(const bb of [[S,W,my,mx],[S,mx,my,E],[my,W,N,mx],[my,mx,N,E]]){els=els.concat(await overpass(B.xingQuery(bb,170)));await sleep(10000)}
    const d=await kenFix(await addYomi(B.buildXing(els)));return d.length>1000?{d}:null}],
  ["toll", async()=>{const d=B.buildToll(await overpass(B.QUERIES.toll));return d.length>300?{d}:null}],
  ["roads", async()=>{const d=B.buildRoads(await overpass(B.QUERIES.roads));return d.length>500?{d}:null}],
  ["toilets",async()=>{const d=(await overpass(B.QUERIES.toilets)).map(B.cleanToilet).filter(Boolean);return d.length>100?{bb:B.TOILET_BB,d}:null}],
];
for(const [name,fn] of jobs){
  console.log("取得中:",name);
  try{
    const obj=await fn();
    if(!obj){console.warn("  件数が少なすぎるため保存しません（前回のファイルを残します）");continue}
    save(name,obj);ok++;
    counts[name]=Array.isArray(obj.d)?obj.d.length:obj.stations?obj.stations.length:0;
  }catch(e){console.warn("  失敗（前回のファイルを残します）:",e.message)}
  await sleep(10000); // Overpass API に負担をかけないよう間をあける
}
if(ok){
  const jst=new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
  const prev=existsSync("data/meta.json")?JSON.parse(readFileSync("data/meta.json","utf8")):{};
  save("meta",{updated:jst,counts:{...(prev.counts||{}),...counts},source:"© OpenStreetMap contributors (ODbL)"});
}
console.log("完了:",ok,"/",jobs.length);
if(!ok)process.exit(1);
