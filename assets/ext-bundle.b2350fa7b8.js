(function(){
"use strict";
// V26.4：图表交互统一
//  1. 手指离开图表后，读数和十字线保留 2 秒再收起（鼠标不受影响）；再次按下会取消收起。
//  2. 画布上的文字统一使用系统字体（字号、字重保持各图原样）。
//  图表库（K 线类）自带手势，不参与；滚动页面时浏览器发出的「取消」立即收起，不延迟。
var HOLD=2000,timers=new Map(),cancelled=new Set(),LWC="#decisionChart,#miningHashChart,#miningDiffChart,#personalChart,#distYAxis";
function chartOf(t){if(!t||!t.closest)return null;var c=t.closest("canvas");if(!c||c.closest(LWC)||c.matches(LWC))return null;return c}
function fire(c,init){["pointerup","pointerleave"].forEach(function(t){var ev=new PointerEvent(t,init||{pointerType:"touch",isPrimary:true});ev.__held=true;c.dispatchEvent(ev)})}
function flush(c){if(!timers.has(c))return;var t=timers.get(c);clearTimeout(t.id);timers.delete(c);fire(c,t.init)}
window.addEventListener("pointerdown",function(e){var c=chartOf(e.target);timers.forEach(function(_,k){if(k!==c)flush(k)});if(c&&timers.has(c)){clearTimeout(timers.get(c).id);timers.delete(c)}},true);
window.addEventListener("pointercancel",function(e){var c=chartOf(e.target);if(!c)return;cancelled.add(e.pointerId);if(timers.has(c)){clearTimeout(timers.get(c).id);timers.delete(c)}},true);
["pointerup","pointerleave"].forEach(function(type){
window.addEventListener(type,function(e){
if(e.pointerType!=="touch"||e.__held)return;var c=chartOf(e.target);if(!c)return;
if(cancelled.has(e.pointerId)){if(type==="pointerleave")cancelled.delete(e.pointerId);return}
e.stopImmediatePropagation();
if(timers.has(c))clearTimeout(timers.get(c).id);
var init={pointerType:"touch",pointerId:e.pointerId,clientX:e.clientX,clientY:e.clientY,isPrimary:true};
timers.set(c,{id:setTimeout(function(){timers.delete(c);fire(c,init)},HOLD),init:init});
},true);
});
var P=window.CanvasRenderingContext2D&&CanvasRenderingContext2D.prototype,d=P&&Object.getOwnPropertyDescriptor(P,"font");
if(d&&d.set&&!P.__fontUnified){P.__fontUnified=true;var STACK='-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Helvetica Neue",system-ui,sans-serif';
Object.defineProperty(P,"font",{configurable:true,get:d.get,set:function(v){if(typeof v==="string")v=v.replace(/(\d+(?:\.\d+)?px)(\s*\/\s*[\d.]+\w*)?\s+.+$/,"$1 "+STACK);d.set.call(this,v)}})}
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.4.1：图表画布上的文字（筹码分布、减半链条等）在英文模式下也走同一份中英对照表
var P=window.CanvasRenderingContext2D&&CanvasRenderingContext2D.prototype;if(!P||P.__i18nPatched)return;P.__i18nPatched=true;
var CJK=/[\u4e00-\u9fff]/,miss=window.__canvasI18nMiss=new Set();
function tx(t){if(window.BTC_LANG!=="en"||typeof t!=="string"||!CJK.test(t)||typeof window.i18nText!=="function")return t;var r=window.i18nText(t);if(CJK.test(r))miss.add(t);return r}
["fillText","strokeText","measureText"].forEach(function(k){var o=P[k];P[k]=function(t){var a=Array.prototype.slice.call(arguments);a[0]=tx(t);return o.apply(this,a)}});
})();

;/*EXT_SEP*/
(function(){
if(window.DIST_READY)return;window.DIST_READY=true;
var DAPI="https://bitview.space/api/urpd";
var DCOHORT="all";
var DCACHE_KEY="btc_dist_v1";
var DPREV_CACHE_KEY="btc_dist_prev_v1";
var DIST_VIEW_KEY="btc_dist_view_v1";
var DIST_DIFF_KEY="btc_dist_diff_v1";
var DIST_PAD_L=46,DIST_PAD_R=12,DIST_PAD_T=26,DIST_PAD_B=34;
var distGeom=null;
var DTTL=6*3600*1000;
var distCacheData=null, distSource="snapshot", distDateInfo=null, distResizeObs=null, distPlotCtx=null;
var distViewMode=readViewMode(), distDiffDays=readDiffDays(), distNeedsFocus=true;
var distPrevMem=readPrevCache(), distPrevInflight={}, distPrevFailed={};
var stats_total=0;
function $(id){return document.getElementById(id)}
var DMoney=typeof floorMoney==="function"?floorMoney:function(n){return n>0?"$"+Math.round(n).toLocaleString("en-US"):"--"};
var DFmtUsdB=typeof fmtUsdB==="function"?fmtUsdB:function(n){if(n==null||!isFinite(n))return"--";return(n>=0?"+":"-")+"$"+Math.round(Math.abs(n)/1e9)+"B"};
var DTry=typeof tryFetch==="function"?tryFetch:function(u,m){return fetch(u).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()})};
function dSet(id,val){var e=$(id);if(e)e.textContent=val}
function dStatus(text,kind){if(typeof markModuleHealth==="function")markModuleHealth("URPD",text,kind,/同步中|加载中/.test(text)?null:distDateInfo);setFresh("freshDist","URPD")}
function dAuto(){progStep&&progStep()}
function nowDateStr(){return new Date().toISOString().slice(0,10)}
function shiftIsoDay(day,deltaDays){
var ms=Date.parse(String(day)+"T00:00:00Z");
if(!isFinite(ms))ms=Date.now();
return new Date(ms-deltaDays*86400000).toISOString().slice(0,10);
}
function readViewMode(){
try{return localStorage.getItem(DIST_VIEW_KEY)==="overview"?"overview":"fine"}catch(e){return"fine"}
}
function writeViewMode(mode){try{localStorage.setItem(DIST_VIEW_KEY,mode)}catch(e){}}
function readDiffDays(){
try{
var v=localStorage.getItem(DIST_DIFF_KEY);
if(v==="0"||v==="1"||v==="7"||v==="30")return +v;
}catch(e){}
return 7;
}
function writeDiffDays(d){try{localStorage.setItem(DIST_DIFF_KEY,String(d))}catch(e){}}
function readPrevCache(){
try{
var c=JSON.parse(localStorage.getItem(DPREV_CACHE_KEY)||"null");
if(c&&typeof c==="object")return c;
}catch(e){}
return {};
}
function writePrevCache(){
try{localStorage.setItem(DPREV_CACHE_KEY,JSON.stringify(distPrevMem))}catch(e){}
}
function cacheRead(){
try{
var c=JSON.parse(localStorage.getItem(DCACHE_KEY));
if(c&&Array.isArray(c.data)&&c.data.length&&c.day&&c.ts)return c;
}catch(e){}
return null;
}
function cacheFresh(c){
return !!(c&&c.ts&&Date.now()-c.ts<DTTL);
}
function cacheWrite(day,buckets){
try{localStorage.setItem(DCACHE_KEY,JSON.stringify({day:day,data:buckets,ts:Date.now()}))}catch(e){}
}
function unpackCompactUrpd(u){
if(!u||!Array.isArray(u.price)||!Array.isArray(u.supply)||!u.price.length)return null;
var out=[],n=Math.min(u.price.length,u.supply.length),i;
for(i=0;i<n;i++){
var pf=+u.price[i]||0;
out.push({
price_floor:pf,
price_ceil:pf+1000,
supply:+u.supply[i]||0,
realized_cap:(u.rc&&u.rc[i]!=null)?+u.rc[i]:null,
unrealized_pnl:(u.pnl&&u.pnl[i]!=null)?+u.pnl[i]:null
});
}
return {day:u.day||nowDateStr(),buckets:out};
}
function normalizeUrpd(j,fallbackDay){
var b=(j&&Array.isArray(j.buckets))?j.buckets:[];
if(!b.length)throw new Error("empty buckets");
var day=(j&&j.date)||fallbackDay||nowDateStr();
return {day:day,buckets:b};
}
function fetchUrpd(day){
var q="?agg=lin1000";
if(day){
return DTry(DAPI+"/"+DCOHORT+"/"+day+q,12000).then(function(j){
return normalizeUrpd(j,day);
});
}
return DTry(DAPI+"/"+DCOHORT+q,12000).then(function(j){
return normalizeUrpd(j,null);
}).catch(function(){
return DTry(DAPI+"/"+DCOHORT+"/dates",12000).then(function(dates){
var useDay=(Array.isArray(dates)&&dates.length&&dates[dates.length-1])||nowDateStr();
return DTry(DAPI+"/"+DCOHORT+"/"+useDay+q,12000).then(function(j){
return normalizeUrpd(j,useDay);
});
});
});
}
function activePrevObj(){
if(!(distDiffDays>0)||!distDateInfo)return null;
var k=String(distDiffDays),rec=distPrevMem&&distPrevMem[k];
if(!rec||!Array.isArray(rec.buckets)||!rec.buckets.length)return null;
if(rec.baseDay===distDateInfo)return rec;
var gap=Math.abs((Date.parse(distDateInfo+"T00:00:00Z")-Date.parse(rec.day+"T00:00:00Z"))/86400000-distDiffDays);
return isFinite(gap)&&gap<=2.5?rec:null;
}
function ensurePrevUrpd(force){
if(!(distDiffDays>0)||!distDateInfo)return Promise.resolve(null);
var k=String(distDiffDays);
if(!force&&activePrevObj())return Promise.resolve(activePrevObj());
if(distPrevInflight[k])return distPrevInflight[k];
delete distPrevFailed[k];
var baseDay=distDateInfo,cands=[shiftIsoDay(baseDay,distDiffDays),shiftIsoDay(baseDay,distDiffDays+1)];
if(distDiffDays>1)cands.push(shiftIsoDay(baseDay,distDiffDays-1));
var tryAt=function(idx){
if(idx>=cands.length)return Promise.reject(new Error("no prev urpd"));
return fetchUrpd(cands[idx]).catch(function(){return tryAt(idx+1)});
};
distPrevInflight[k]=tryAt(0).then(function(res){
delete distPrevInflight[k];
var compact=res.buckets.map(function(x){return{price_floor:+x.price_floor||0,price_ceil:+x.price_ceil||((+x.price_floor||0)+1000),supply:+x.supply||0}});
distPrevMem[k]={baseDay:baseDay,day:res.day,buckets:compact,ts:Date.now()};
writePrevCache();
render();
return distPrevMem[k];
}).catch(function(){
delete distPrevInflight[k];
distPrevFailed[k]=true;
render();
return null;
});
return distPrevInflight[k];
}
function computeStats(buckets,spot){
var total=0,totRC=0,totPnl=0,below=0,above=0,peak=0,peakIdx=-1,i;
for(i=0;i<buckets.length;i++){
var x=buckets[i];
var s=+x.supply||0, pf=+x.price_floor||0;
total+=s;
if(x.realized_cap!=null)totRC+=+x.realized_cap;
if(x.unrealized_pnl!=null)totPnl+=+x.unrealized_pnl;
if(spot>0){if(pf<=spot)below+=s;else above+=s}
if(s>peak){peak=s;peakIdx=i}
}
var realized=total>0?totRC/total:0;
return {
total:total, realized:realized, pnl:totPnl,
belowPct:spot>0&&total>0?below/total*100:0,
abovePct:spot>0&&total>0?above/total*100:0,
peak:peak, peakIdx:peakIdx,
spot:spot
};
}
function distNiceUp(v){
if(!(v>0))return 0;
var e=Math.pow(10,Math.floor(Math.log10(v))),m=v/e;
return (m<=1?1:m<=2?2:m<=2.5?2.5:m<=5?5:10)*e;
}
function distNiceStep(range,want){
var raw=range/Math.max(1,want),e=Math.pow(10,Math.floor(Math.log10(raw))),m=raw/e;
return (m<=1?1:m<=2?2:m<=2.5?2.5:m<=5?5:10)*e;
}
function distNiceStepFine(range,want){
if(!(range>0))return 1;
var raw=range/Math.max(1,want),e=Math.pow(10,Math.floor(Math.log10(raw))),m=raw/e;
var k=m<=1?1:m<=1.25?1.25:m<=1.5?1.5:m<=2?2:m<=2.5?2.5:m<=5?5:10;
return k*e;
}
function distSupplyLabel(v){
if(v>=1e6)return((v/1e6)%1===0?(v/1e6):(v/1e6).toFixed(1))+"M";
if(v>=1e3)return Math.round(v/1e3)+"K";
return Math.round(v).toLocaleString("en-US");
}
function distPriceLabel(v){
if(v>=1e6)return"$"+(v/1e6).toFixed(v%1e6?1:0)+"M";
if(v>=1e3)return"$"+(v/1e3).toFixed(v%1e3?1:0)+"K";
return"$"+Math.round(v);
}
function distBuild(buckets,spot,pw,mode,prevBuckets){
var src=[],prevSrc=[],i,b,f,c,s,hasPrev=Array.isArray(prevBuckets)&&prevBuckets.length>0;
for(i=0;i<buckets.length;i++){
b=buckets[i];f=+b.price_floor||0;s=+b.supply||0;
if(!(f>0)||!(s>0))continue;
c=+b.price_ceil;if(!(c>f))c=f+1000;
src.push({f:f,c:c,s:s});
}
if(hasPrev){
for(i=0;i<prevBuckets.length;i++){
b=prevBuckets[i];f=+b.price_floor||0;s=+b.supply||0;
if(!(f>0)||!(s>0))continue;
c=+b.price_ceil;if(!(c>f))c=f+1000;
prevSrc.push({f:f,c:c,s:s});
}
}
if(!src.length)return null;
var hiRaw=0;
for(i=0;i<src.length;i++)if(src[i].c>hiRaw)hiRaw=src[i].c;
for(i=0;i<prevSrc.length;i++)if(prevSrc[i].c>hiRaw)hiRaw=prevSrc[i].c;
if(spot>0&&spot>hiRaw)hiRaw=spot;
hiRaw*=1.02;
var fine=mode==="fine";
var base=fine?1000:distNiceStep(hiRaw,6);
var hi=Math.ceil(hiRaw/base)*base;
var tick=fine?distNiceStepFine(hi,Math.max(8,Math.round(pw/68))):distNiceStep(hi,6);
if(fine)tick=Math.max(5000,Math.ceil(tick/1000)*1000);
if(!(hi>0)||!(tick>0))return null;
var maxBins=Math.max(20,Math.min(64,Math.round(pw/7))),step=fine?1000:0;
var LADDER=[1000,2000,2500,5000,10000,20000,25000,50000,100000];
if(!fine)for(var li=0;li<LADDER.length;li++){if(Math.ceil(hi/LADDER[li])<=maxBins){step=LADDER[li];break}}
if(!step)step=hi/maxBins;
var n=Math.max(1,Math.round(hi/step));
hi=step*n;
var bins=new Array(n),k;
for(k=0;k<n;k++)bins[k]={lo:k*step,hi:(k+1)*step,supply:0,prevSupply:0,diff:0};
for(i=0;i<src.length;i++){
var w=src[i].c-src[i].f;if(!(w>0))w=1;
var k0=Math.max(0,Math.floor(src[i].f/step)),k1=Math.min(n-1,Math.floor((src[i].c-1e-9)/step));
for(k=k0;k<=k1;k++){
var ov=Math.min(src[i].c,bins[k].hi)-Math.max(src[i].f,bins[k].lo);
if(ov>0)bins[k].supply+=src[i].s*(ov/w);
}
}
if(hasPrev){
for(i=0;i<prevSrc.length;i++){
var pw2=prevSrc[i].c-prevSrc[i].f;if(!(pw2>0))pw2=1;
var pk0=Math.max(0,Math.floor(prevSrc[i].f/step)),pk1=Math.min(n-1,Math.floor((prevSrc[i].c-1e-9)/step));
for(k=pk0;k<=pk1;k++){
var pov=Math.min(prevSrc[i].c,bins[k].hi)-Math.max(prevSrc[i].f,bins[k].lo);
if(pov>0)bins[k].prevSupply+=prevSrc[i].s*(pov/pw2);
}
}
}
var max=0,peak=0,maxInIdx=-1,maxOutIdx=-1;
for(k=0;k<n;k++){
bins[k].diff=bins[k].supply-bins[k].prevSupply;
var topV=hasPrev?Math.max(bins[k].supply,bins[k].prevSupply):bins[k].supply;
if(topV>max)max=topV;
if(bins[k].supply>bins[peak].supply)peak=k;
if(hasPrev){
if(bins[k].diff>0.5&&(maxInIdx<0||bins[k].diff>bins[maxInIdx].diff))maxInIdx=k;
if(bins[k].diff<-0.5&&(maxOutIdx<0||bins[k].diff<bins[maxOutIdx].diff))maxOutIdx=k;
}
}
return {bins:bins,step:step,axisHi:hi,tick:tick,max:max,peak:peak,fine:fine,hasPrev:hasPrev,maxInIdx:maxInIdx,maxOutIdx:maxOutIdx};
}
function distFade(col){
col=String(col||"").trim();
var m=col.replace(/\s/g,"").match(/^#?([0-9a-f]{6})$/i);
if(m){
var v=parseInt(m[1],16);
return"rgba("+((v>>16)&255)+","+((v>>8)&255)+","+(v&255)+",.55)";
}
m=col.match(/^rgba?\(([^)]+)\)$/i);
if(m){
var nums=m[1].match(/-?\d*\.?\d+%?/g);
if(nums&&nums.length>=3){
var ch=function(x){
var n=parseFloat(x);
if(!isFinite(n))return NaN;
if(String(x).indexOf("%")>=0)n=n*2.55;
return Math.max(0,Math.min(255,Math.round(n)));
};
var r=ch(nums[0]),g=ch(nums[1]),b=ch(nums[2]);
if(isFinite(r)&&isFinite(g)&&isFinite(b))return"rgba("+r+","+g+","+b+",.55)";
}
}
return col;
}
function distPeak1k(buckets){
var W=1000,grid={},i,b,f,c,sp,k0,k1,k,ov,wd,key,best=null;
for(i=0;i<buckets.length;i++){
b=buckets[i];f=+b.price_floor||0;sp=+b.supply||0;
if(!(f>0)||!(sp>0))continue;
c=+b.price_ceil;if(!(c>f))c=f+W;
wd=c-f;
k0=Math.floor(f/W);k1=Math.floor((c-1e-9)/W);
for(k=k0;k<=k1;k++){
ov=Math.min(c,(k+1)*W)-Math.max(f,k*W);
if(ov>0)grid[k]=(grid[k]||0)+sp*(ov/wd);
}
}
for(key in grid){if(!best||grid[key]>best.supply)best={lo:+key*W,hi:(+key+1)*W,supply:grid[key]}}
return best;
}
function drawDist(ctx,w,h,buckets,stats,prevObj){
var spot=stats.spot,i;
var fine=distViewMode==="fine";
var padL=DIST_PAD_L,padR=DIST_PAD_R,padT=fine?42:DIST_PAD_T,padB=fine?52:DIST_PAD_B;
var pw=w-padL-padR,ph=h-padT-padB;
if(pw<=0||ph<=0)return;
var prevBuckets=(distDiffDays>0&&prevObj&&prevObj.buckets)?prevObj.buckets:null;
var model=distBuild(buckets,spot,pw,distViewMode,prevBuckets);
distGeom=null;
if(!model||!(model.max>0))return;
var bins=model.bins,n=bins.length,step=model.step,axisHi=model.axisHi,xTick=model.tick,hasPrev=model.hasPrev;
var peakX=null,peakTop=0;
var dpr=window.devicePixelRatio||1;ctx.setTransform(dpr,0,0,dpr,0,0);
ctx.clearRect(0,0,w,h);
ctx.textAlign="left";ctx.textBaseline="alphabetic";ctx.lineWidth=1;ctx.globalAlpha=1;ctx.setLineDash([]);
var cs=getComputedStyle(document.documentElement),isDark=document.documentElement.dataset.theme==="dark";
var cTx2=cs.getPropertyValue("--text-secondary").trim()||"#a1a1a6",cTx3=cs.getPropertyValue("--text-tertiary").trim()||"#85858b";
var cDiv=cs.getPropertyValue("--border-subtle").trim()||"#29292d";
var cGn=cs.getPropertyValue("--market-positive-emphasis").trim()||"#7bd88f",cRd=cs.getPropertyValue("--market-negative").trim()||"#ff5000";
var cBtc=cs.getPropertyValue("--brand-ink").trim()||"#f7931a";
var cKeep=isDark?"#e08a24":"#eb8b26",cAdd=isDark?"#ff4d42":"#e53935",cOut=isDark?"#4ade80":"#1f9d63";
var cOutFill=isDark?"rgba(74,222,128,.09)":"rgba(31,157,99,.07)";
var FONT=cs.getPropertyValue("--sf").trim()||"system-ui";
var xOf=function(p){return padL+Math.max(0,Math.min(1,p/axisHi))*pw};
var yStep=fine?distNiceStepFine(model.max*1.06,10):distNiceStep(distNiceUp(model.max),4);
var yMax=fine?Math.ceil(model.max*1.06/yStep)*yStep:distNiceUp(model.max);
var PEAK_BAND=fine?30:15;
var plotTop=padT+PEAK_BAND,yBase=padT+ph;
var yOf=function(v){return plotTop+(ph-PEAK_BAND)*(1-Math.max(0,v)/yMax)};
ctx.font="11px "+FONT;ctx.textBaseline="middle";ctx.textAlign="right";
for(var gv=yStep;gv<=yMax+1e-6;gv+=yStep){
var gy=yOf(gv);
ctx.strokeStyle=cDiv;ctx.globalAlpha=.55;
ctx.beginPath();ctx.moveTo(padL,gy);ctx.lineTo(padL+pw,gy);ctx.stroke();ctx.globalAlpha=1;
ctx.fillStyle=cTx3;ctx.fillText(distSupplyLabel(gv),padL-7,gy);
}
ctx.strokeStyle=cDiv;ctx.beginPath();ctx.moveTo(padL,yBase);ctx.lineTo(padL+pw,yBase);ctx.stroke();
var slot=pw/n,bw=Math.max(1.5,slot-Math.min(2.2,slot*0.22));
for(i=0;i<n;i++){
var sv=bins[i].supply,pv=bins[i].prevSupply;
if(!(sv>0)&&!(hasPrev&&pv>0))continue;
var bx=padL+slot*i+(slot-bw)/2;
var current=spot>0&&spot>=bins[i].lo&&spot<bins[i].hi;
if(hasPrev){
var baseVal=Math.min(sv,pv);
var bhCur=sv>0?Math.max(1,yBase-yOf(sv)):0,byCur=yBase-bhCur;
var bhBase=baseVal>0?Math.max(1,yBase-yOf(baseVal)):0,byBase=yBase-bhBase;
var baseCol=current?cTx2:cKeep;
if(bhBase>0){
var gb=ctx.createLinearGradient(0,byBase,0,yBase);
gb.addColorStop(0,baseCol);gb.addColorStop(1,distFade(baseCol));
ctx.fillStyle=gb;ctx.globalAlpha=.92;
var rBase=sv>pv?0:Math.min(2.5,bw/2,bhBase);
ctx.beginPath();
if(rBase>0&&ctx.roundRect)ctx.roundRect(bx,byBase,bw,bhBase,[rBase,rBase,0,0]);else ctx.rect(bx,byBase,bw,bhBase);
ctx.fill();ctx.globalAlpha=1;
}
if(sv>pv+0.5){
var ySplit=bhBase>0?byBase:yBase,capH=Math.max(1.5,ySplit-byCur),capY=ySplit-capH;
var rCap=Math.min(2.5,bw/2,capH);
ctx.fillStyle=cAdd;ctx.globalAlpha=.96;
ctx.beginPath();
if(ctx.roundRect)ctx.roundRect(bx,capY,bw,capH,[rCap,rCap,0,0]);else ctx.rect(bx,capY,bw,capH);
ctx.fill();ctx.globalAlpha=1;
}else if(pv>sv+0.5){
var yPrev=yOf(pv),yLow=bhCur>0?byCur:yBase,outH=yLow-yPrev;
if(outH>=1.5){
var gx=bx+0.45,gw=Math.max(1,bw-0.9);
ctx.fillStyle=cOutFill;ctx.fillRect(gx,yPrev,gw,outH);
ctx.strokeStyle=cOut;ctx.lineWidth=1.15;ctx.setLineDash([3,2.5]);
ctx.strokeRect(gx,yPrev,gw,outH);
ctx.setLineDash([]);ctx.lineWidth=1;
}
}
if(current&&bhCur>0){
ctx.strokeStyle=cBtc;ctx.lineWidth=1.25;
ctx.strokeRect(bx+0.4,byCur+0.4,Math.max(1,bw-0.8),Math.max(1,bhCur-0.8));
ctx.lineWidth=1;
}
if(i===model.peak){peakX=bx+bw/2;peakTop=Math.min(byCur,hasPrev?yOf(pv):byCur)}
}else{
var bh=Math.max(1,yBase-yOf(sv));
var by=yBase-bh;
var below=spot>0?bins[i].hi<=spot:true;
var col=current?cTx2:(below?cGn:cRd);
var g=ctx.createLinearGradient(0,by,0,yBase);
g.addColorStop(0,col);g.addColorStop(1,distFade(col));
ctx.fillStyle=g;ctx.globalAlpha=i===model.peak?1:.86;
var rr=Math.min(2.5,bw/2,bh);
ctx.beginPath();
if(ctx.roundRect)ctx.roundRect(bx,by,bw,bh,[rr,rr,0,0]);else ctx.rect(bx,by,bw,bh);
ctx.fill();ctx.globalAlpha=1;
if(current){ctx.strokeStyle=cBtc;ctx.lineWidth=1.2;ctx.stroke();ctx.lineWidth=1}
if(i===model.peak){peakX=bx+bw/2;peakTop=by}
}
}
if(peakX!=null&&bins[model.peak].supply>0&&!fine){
var pk=bins[model.peak],pkCount=Math.round(pk.supply).toLocaleString("en-US")+" BTC";
var pkBelow=spot>0?pk.hi<=spot:true,pkCol=hasPrev?cKeep:(pkBelow?cGn:cRd);
ctx.font="bold 11px "+FONT;ctx.textAlign="center";ctx.textBaseline="alphabetic";
var pkHalf=ctx.measureText(pkCount).width/2;ctx.fillStyle=pkCol;
ctx.fillText(pkCount,Math.max(padL+pkHalf,Math.min(padL+pw-pkHalf,peakX)),Math.max(padT+9,peakTop-5));
}
ctx.font="10px "+FONT;ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillStyle=cTx3;
var xStep=xTick;
for(var xv=xStep;xv<=axisHi+1e-6;xv+=xStep){
var xx=xOf(xv);
ctx.strokeStyle=cDiv;ctx.globalAlpha=.4;
ctx.beginPath();ctx.moveTo(xx,plotTop);ctx.lineTo(xx,yBase);ctx.stroke();ctx.globalAlpha=1;
var lbl=distPriceLabel(xv),half=ctx.measureText(lbl).width/2;
ctx.fillStyle=cTx3;
if(fine){
ctx.save();ctx.translate(xx,yBase+9);ctx.rotate(-Math.PI/4);ctx.textAlign="right";ctx.textBaseline="middle";ctx.fillText(lbl,0,0);ctx.restore();
}else ctx.fillText(lbl,Math.max(half+1,Math.min(w-half-1,xx)),yBase+12);
}
if(spot>0&&spot<=axisHi){
var xp=xOf(spot);
ctx.strokeStyle=cBtc;ctx.lineWidth=1.4;ctx.setLineDash([5,4]);
ctx.beginPath();ctx.moveTo(xp,padT-5);ctx.lineTo(xp,yBase);ctx.stroke();
ctx.setLineDash([]);ctx.lineWidth=1;
var pill="\u73b0\u4ef7 $"+Math.round(spot).toLocaleString("en-US");
ctx.font="bold 11px "+FONT;
var tw=ctx.measureText(pill).width,pX=5,pW=tw+pX*2,pH=15;
var pl=Math.max(padL,Math.min(xp-pW/2,padL+pw-pW)),pt=Math.max(1,padT-5-pH-2);
ctx.fillStyle=cBtc;ctx.globalAlpha=.16;
ctx.beginPath();
if(ctx.roundRect)ctx.roundRect(pl,pt,pW,pH,5);else ctx.rect(pl,pt,pW,pH);
ctx.fill();ctx.globalAlpha=1;
ctx.fillStyle=cBtc;ctx.textAlign="left";ctx.textBaseline="middle";
ctx.fillText(pill,pl+pX,pt+pH/2);
}
ctx.textAlign="left";ctx.textBaseline="alphabetic";
distGeom={padL:padL,padT:padT,pw:pw,ph:ph,plotTop:plotTop,peakBand:PEAK_BAND,yStep:yStep,slot:slot,n:n,bins:bins,step:step,axisHi:axisHi,yMax:yMax,peak:model.peak,mode:distViewMode,spot:spot,hasPrev:hasPrev,prevDay:prevObj?prevObj.day:null,diffDays:distDiffDays,maxInIdx:model.maxInIdx,maxOutIdx:model.maxOutIdx};
}
function drawDistYAxis(){
var axis=$("distYAxis");if(!axis||!distGeom)return;
var rect=axis.getBoundingClientRect(),w=rect.width,h=rect.height,dpr=dprId();if(!(w>0&&h>0))return;
if(axis.width!==Math.round(w*dpr)||axis.height!==Math.round(h*dpr)){axis.width=Math.round(w*dpr);axis.height=Math.round(h*dpr)}
var ctx=axis.getContext("2d"),g=distGeom,cs=getComputedStyle(document.documentElement);
var cTx3=cs.getPropertyValue("--text-tertiary").trim()||"#85858b",cDiv=cs.getPropertyValue("--border-subtle").trim()||"#29292d",FONT=cs.getPropertyValue("--sf").trim()||"system-ui";
ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);ctx.font="11px "+FONT;ctx.textBaseline="middle";ctx.textAlign="right";
var scale=h/(g.padT+g.ph+(g.mode==="fine"?52:34));
for(var v=g.yStep;v<=g.yMax+1e-6;v+=g.yStep){
var y=(g.plotTop+(g.ph-g.peakBand)*(1-v/g.yMax))*scale;
ctx.strokeStyle=cDiv;ctx.globalAlpha=.7;ctx.beginPath();ctx.moveTo(w-5,y);ctx.lineTo(w,y);ctx.stroke();ctx.globalAlpha=1;
ctx.fillStyle=cTx3;ctx.fillText(distSupplyLabel(v),w-8,y);
}
}
function prepareDistStage(buckets,spot,prevObj){
var shell=$("distChartShell"),stage=$("distChartStage");if(!shell||!stage)return null;
var viewport=Math.max(280,shell.clientWidth||shell.getBoundingClientRect().width||280);
var prevB=(distDiffDays>0&&prevObj&&prevObj.buckets)?prevObj.buckets:null;
var probe=distBuild(buckets,spot,Math.max(1,viewport-DIST_PAD_L-DIST_PAD_R),distViewMode,prevB);
var width=viewport;
if(distViewMode==="fine"&&probe)width=Math.max(viewport,Math.ceil(probe.bins.length*7.2+DIST_PAD_L+DIST_PAD_R));
stage.style.width=Math.round(width)+"px";
var meta=$("distBucketMeta"),hint=$("distGestureHint");
if(meta&&probe)meta.innerHTML=distViewMode==="fine"?("<strong>"+probe.bins.length+"</strong> 个真实 $1K 价格档"):("<strong>"+probe.bins.length+"</strong> 个自适应显示档");
if(hint)hint.textContent=distViewMode==="fine"?(width>viewport+2?"已定位现价附近 · 左右滑动查看完整分布":"完整 $1K 分布已在当前宽度展开"):"全景模式会按屏幕宽度合并显示，不改变统计卡口径";
return{shell:shell,stage:stage,probe:probe,viewport:viewport,width:width};
}
function focusDistChart(){
if(!distNeedsFocus||distViewMode!=="fine"||!distGeom)return;
var shell=$("distChartShell");if(!shell)return;
var focusPrice=distGeom.spot>0?distGeom.spot:((distGeom.bins[distGeom.peak].lo+distGeom.bins[distGeom.peak].hi)/2);
var x=distGeom.padL+Math.max(0,Math.min(1,focusPrice/distGeom.axisHi))*distGeom.pw;
shell.scrollLeft=Math.max(0,Math.min(shell.scrollWidth-shell.clientWidth,x-shell.clientWidth*.52));
distNeedsFocus=false;
}
function syncViewButtons(){
var fine=$("distFineBtn"),overview=$("distOverviewBtn"),isFine=distViewMode==="fine";
if(fine){fine.classList.toggle("active",isFine);fine.setAttribute("aria-pressed",isFine?"true":"false")}
if(overview){overview.classList.toggle("active",!isFine);overview.setAttribute("aria-pressed",isFine?"false":"true")}
var diffBox=$("distDiffControls");
if(diffBox){
var btns=diffBox.querySelectorAll("[data-dist-diff]");
for(var i=0;i<btns.length;i++){
var on=(+btns[i].getAttribute("data-dist-diff")===distDiffDays);
btns[i].classList.toggle("active",on);
btns[i].setAttribute("aria-pressed",on?"true":"false");
}
}
}
function setDistView(mode){
mode=mode==="overview"?"overview":"fine";if(mode===distViewMode)return;
distViewMode=mode;writeViewMode(mode);distNeedsFocus=true;hideTip();syncViewButtons();render();
}
function setDistDiff(days){
days=(days===0||days===1||days===7||days===30)?days:7;
if(days===distDiffDays)return;
distDiffDays=days;writeDiffDays(days);hideTip();syncViewButtons();
if(days>0&&distDateInfo&&!activePrevObj())ensurePrevUrpd(false);
render();
}
function syncLegendMode(showDiff){
var leg=$("distLegend");if(!leg)return;
var baseEls=leg.querySelectorAll("[data-legend-base]"),diffEls=leg.querySelectorAll("[data-legend-diff]");
for(var i=0;i<baseEls.length;i++)baseEls[i].hidden=!!showDiff;
for(var j=0;j<diffEls.length;j++)diffEls[j].hidden=!showDiff;
}
function updateDiffSummary(){
var sumEl=$("distDiffSummary");if(!sumEl)return;
if(!(distDiffDays>0)){sumEl.hidden=true;return}
sumEl.hidden=false;
var E=window.BTC_LANG==="en",k=String(distDiffDays);
if(distGeom&&distGeom.hasPrev&&distGeom.bins){
var pDay=(distGeom.prevDay||"").slice(5),parts=[];
if(distGeom.maxInIdx>=0){
var bi=distGeom.bins[distGeom.maxInIdx];
parts.push((E?"Max inflow ":"最大流入 ")+distPriceLabel(bi.lo)+"–"+distPriceLabel(bi.hi)+' <span class="inflow">+'+Math.round(bi.diff).toLocaleString("en-US")+" BTC</span>");
}
if(distGeom.maxOutIdx>=0){
var bo=distGeom.bins[distGeom.maxOutIdx];
parts.push((E?"Max outflow ":"最大移出 ")+distPriceLabel(bo.lo)+"–"+distPriceLabel(bo.hi)+' <span class="outflow">−'+Math.round(Math.abs(bo.diff)).toLocaleString("en-US")+" BTC</span>");
}
if(parts.length){
sumEl.innerHTML=(E?("vs "+pDay+" ("+distDiffDays+"D) · "):("对比 "+pDay+"（近"+distDiffDays+"日）· "))+parts.join(" · ");
}else{
sumEl.textContent=E?("vs "+pDay+" ("+distDiffDays+"D) · No significant bucket shift"):("对比 "+pDay+"（近"+distDiffDays+"日）· 各档无明显变动");
}
}else if(distPrevInflight[k]){
sumEl.textContent=E?("Syncing "+distDiffDays+"D-ago URPD snapshot…"):("正在同步 "+distDiffDays+" 日前筹码快照…");
}else if(distPrevFailed[k]){
sumEl.textContent=E?(distDiffDays+"D comparison snapshot unavailable"):(distDiffDays+" 日前对比快照暂不可用");
}else{
sumEl.textContent=E?"Waiting for comparison snapshot…":"等待对比快照…";
}
}
function render(){
var cvs=$("distChart");if(!cvs)return;
var data=distCacheData;
var spot=(typeof S!=='undefined'&&S.price>0)?S.price:((typeof window.__distSpot!=='undefined'&&window.__distSpot>0)?window.__distSpot:null);
if(!data)return;
var prevObj=activePrevObj();
if(distDiffDays>0&&distDateInfo&&!prevObj&&!distPrevInflight[String(distDiffDays)]&&!distPrevFailed[String(distDiffDays)]){
ensurePrevUrpd(false);
}
syncLegendMode(distDiffDays>0&&!!prevObj);
var stats=computeStats(data,spot);
stats_total=stats.total||0;
window.__costStructureUrpd={day:distDateInfo,spot:spot,realized:stats.realized,profitPct:stats.belowPct,lossPct:stats.abovePct,source:distSource==="live"?"Bitview 实时 URPD":distSource==="cache"?"本机 URPD 缓存":"URPD 快照"};
if(typeof moduleIsReady==="function"&&moduleIsReady("coststate")&&typeof renderCostStructureState==="function")renderCostStructureState();
if(spot>0){
dSet("distSpot",DMoney(spot));
dSet("distProfit",stats.belowPct.toFixed(1)+"%");
dSet("distProfitSup","现价下方 · 获利 "+Math.round(stats.total*stats.belowPct/100).toLocaleString("en-US")+" BTC");
dSet("distLoss",stats.abovePct.toFixed(1)+"%");
dSet("distLossSup","现价上方 · 套牢 "+Math.round(stats.total*stats.abovePct/100).toLocaleString("en-US")+" BTC");
}else{
dSet("distSpot","--");dSet("distProfit","--");dSet("distProfitSup","等待现价");dSet("distLoss","--");dSet("distLossSup","等待现价");
}
dSet("distRealized",DMoney(stats.realized));
dSet("distPnl",DFmtUsdB(stats.pnl));
(function(){var en=window.BTC_LANG==="en",cap=stats.realized*stats.total,r=cap>0&&isFinite(stats.pnl)?stats.pnl/cap*100:NaN;
dSet("distPnlLabel",isFinite(r)?((en?(r>=0?"Avg. gain ":"Avg. loss "):(r>=0?"平均浮盈 ":"平均浮亏 "))+(r>=0?"+":"−")+Math.abs(r).toFixed(1)+"%\n"+(en?"Total cost basis ":"持币总成本 ")+(cap>=1e12?"$"+(cap/1e12).toFixed(2)+"T":"$"+(cap/1e9).toFixed(0)+"B")):(en?"Waiting for data":"等待数据"))})();
var ageTxt="";
if(distDateInfo){var age=Math.max(0,Math.floor((Date.now()-Date.parse(distDateInfo+"T00:00:00Z"))/86400000));if(isFinite(age))ageTxt=" · 距今 "+age+" 天"}
if(distDateInfo)dSet("distSpotDate","数据日 "+distDateInfo);
dSet("distSourceText","数据源 · Bitview URPD · "+distDateInfo+ageTxt+" · $1K 原始分桶");
prepareDistStage(data,spot,prevObj);
var rect=cvs.getBoundingClientRect();if(rect.width===0)return;
var w=rect.width,h=rect.height,dpr=dprId();
var cw=Math.round(w*dpr),ch=Math.round(h*dpr);
if(cvs.width!==cw||cvs.height!==ch){cvs.width=cw;cvs.height=ch}
var ctx=cvs.getContext("2d");distPlotCtx=ctx;
drawDist(ctx,w,h,data,stats,prevObj);
drawDistYAxis();
if(distNeedsFocus)requestAnimationFrame(focusDistChart);
if(distGeom&&distGeom.bins&&distGeom.bins[distGeom.peak]){
var pb=distGeom.bins[distGeom.peak];
var pkShare=stats.total>0?(pb.supply/stats.total*100):0;
dSet("distPeak","图上最高柱 "+distPriceLabel(pb.lo)+"–"+distPriceLabel(pb.hi)+" · "+Math.round(pb.supply).toLocaleString("en-US")+" BTC · 占供应 "+pkShare.toFixed(2)+"%");
}else dSet("distPeak","图上最高柱 --");
updateDiffSummary();
var p1k=distPeak1k(data);
if(p1k){
dSet("distPeak1k",Math.round(p1k.supply).toLocaleString("en-US"));
dSet("distPeak1kSub","$"+Math.round(p1k.lo/1000)+"K–$"+Math.round(p1k.hi/1000)+"K\n"+(window.BTC_LANG==="en"?"Share of supply ":"占供应 ")+(stats.total>0?(p1k.supply/stats.total*100).toFixed(2):"--")+"%");
}else{dSet("distPeak1k","--");dSet("distPeak1kSub","等待数据")}
}
function dprId(){return window.devicePixelRatio||1}
function distAge(day){
if(!day)return 999;
var ts=Date.parse(day+"T00:00:00Z");return isFinite(ts)?Math.max(0,Math.floor((Date.now()-ts)/86400000)):999;
}
function hydrateFromV28(){
if(!window.__sgV28||typeof window.__sgV28.charts!=="function")return Promise.resolve(false);
return window.__sgV28.charts().then(function(ch){
var u=ch&&ch.urpd,cur=unpackCompactUrpd(u);
if(!cur)return false;
distDateInfo=cur.day;distCacheData=cur.buckets;distSource="v28";
cacheWrite(cur.day,cur.buckets);
if(u.prev&&typeof u.prev==="object"){
["1","7","30"].forEach(function(k){
var p=unpackCompactUrpd(u.prev[k]);
if(p)distPrevMem[k]={baseDay:cur.day,day:p.day,buckets:p.buckets,ts:Date.now()};
});
writePrevCache();
}
var age=distAge(cur.day);
dStatus(age>3?"快照较旧":"已同步",age>3?"bad":"good");
render();
return true;
}).catch(function(){return false});
}
function refresh(force){
var cached=cacheRead();
if(!force&&cached&&cacheFresh(cached)){
if(!distCacheData){distDateInfo=cached.day;distCacheData=cached.data;distSource="cache"}
if(distDiffDays>0)ensurePrevUrpd(false);
render();return;
}
dAuto();
var btn=$("distRefreshBtn");if(btn)btn.disabled=true;
dStatus("同步中","warn");
function done(){if(btn)btn.disabled=false}
var pre=force&&window.__sgNet&&typeof window.__sgNet.bust==="function"?window.__sgNet.bust("/api/urpd/all"):Promise.resolve();
return pre.then(function(){
if(!force)return hydrateFromV28();
return false;
}).then(function(usedV28){
if(usedV28){
if(distDiffDays>0&&!activePrevObj())ensurePrevUrpd(false);
done();return;
}
return fetchUrpd().then(function(res){
distDateInfo=res.day;distCacheData=res.buckets;distSource="live";
cacheWrite(res.day,res.buckets);
if(force)distPrevFailed={};
if(distDiffDays>0)ensurePrevUrpd(!!force);
var age=distAge(res.day);
dStatus(age>3?"快照较旧":"已同步",age>3?"bad":"good");
render();done();
});
}).catch(function(){
if(distCacheData&&distCacheData.length){
var age0=distAge(distDateInfo);
dStatus(age0>3?"当前数据较旧":"当前数据保留",age0>3?"bad":"warn");
render();done();return;
}
var c2=cacheRead();
if(c2){
distDateInfo=c2.day;distCacheData=c2.data;distSource="cache";
var age2=distAge(c2.day);
dStatus(age2>3?"缓存较旧":"缓存可用",age2>3?"bad":"warn");
render();done();return;
}
dStatus("数据不可用","bad");
done();
});
}
window.__requestUrpdStructure=function(force){return refresh(!!force)};
function onInit(){
syncViewButtons();
var c=cacheRead();
if(c){
distDateInfo=c.day;distCacheData=c.data;distSource="cache";
var age=distAge(c.day);
dStatus(age>3?"载入旧缓存":"载入缓存",age>3?"bad":"warn");
render();
}else dSet("distSourceText","数据源 · Bitview URPD");
refresh(false);
try{window.addEventListener("themechange",function(){render()})}catch(e){}
}
function bindEvents(){
var btn=$("distRefreshBtn");
if(btn)btn.addEventListener("click",function(){refresh(true)});
var fine=$("distFineBtn"),overview=$("distOverviewBtn");
if(fine)fine.addEventListener("click",function(){setDistView("fine")});
if(overview)overview.addEventListener("click",function(){setDistView("overview")});
var diffBox=$("distDiffControls");
if(diffBox){
diffBox.addEventListener("click",function(ev){
var t=ev.target&&ev.target.closest?ev.target.closest("[data-dist-diff]"):null;
if(t)setDistDiff(+t.getAttribute("data-dist-diff"));
});
}
var shell=$("distChartShell");var cvs=$("distChart");
if(shell&&window.ResizeObserver){distResizeObs=new ResizeObserver(function(){requestAnimationFrame(render)});distResizeObs.observe(shell)}
if(cvs){cvs.addEventListener("pointerdown",onTip,{passive:true});cvs.addEventListener("pointermove",onTip,{passive:true});cvs.addEventListener("pointerleave",hideTip,{passive:true})}
}
function onTip(ev){
var cvs=$("distChart"),tip=$("distTooltip"),shell=$("distChartShell");
if(!cvs||!tip||!distGeom)return;
var g=distGeom,rect=cvs.getBoundingClientRect(),mx=ev.clientX-rect.left;
var idx=Math.floor((mx-g.padL)/g.slot);
if(idx<0||idx>=g.n){hideTip();return}
var b=g.bins[idx];
if(!b||(!(b.supply>0)&&!(g.hasPrev&&b.prevSupply>0))){hideTip();return}
var E=window.BTC_LANG==="en";
var share=stats_total>0?(b.supply/stats_total*100):0;
if(g.hasPrev){
var pDay=(g.prevDay||"").slice(5),df=b.diff,absDf=Math.round(Math.abs(df)).toLocaleString("en-US");
var dfCls=df>0.5?' class="inflow"':(df<-0.5?' class="outflow"':"");
var dfTxt=df>0.5?("+"+absDf+" BTC"):(df<-0.5?("−"+absDf+" BTC"):"0 BTC");
var prevLbl=E?(g.diffDays+"D ago"+(pDay?" ("+pDay+")":"")):(g.diffDays+"日前"+(pDay?" ("+pDay+")":""));
tip.innerHTML="<b>"+distPriceLabel(b.lo)+" – "+distPriceLabel(b.hi)+"</b>"+
"<div><span>"+prevLbl+"</span><strong>"+Math.round(b.prevSupply).toLocaleString("en-US")+" BTC</strong></div>"+
"<div><span>"+(E?"Net change":"期间变动")+"</span><strong"+dfCls+">"+dfTxt+"</strong></div>"+
"<div><span>"+(E?"Current":"当前持仓")+"</span><strong>"+Math.round(b.supply).toLocaleString("en-US")+" BTC ("+share.toFixed(2)+"%)</strong></div>";
}else{
tip.innerHTML="<b>"+distPriceLabel(b.lo)+" – "+distPriceLabel(b.hi)+"</b>"+
"<div><span>"+(E?"Supply":"持有量")+"</span><strong>"+Math.round(b.supply).toLocaleString("en-US")+" BTC</strong></div>"+
"<div><span>"+(E?"Share of supply":"占总供应")+"</span><strong>"+share.toFixed(2)+"%</strong></div>";
}
var tw=tip.offsetWidth||190,th=tip.offsetHeight||90;
var vLeft=shell?shell.scrollLeft+46:0,vRight=shell?shell.scrollLeft+shell.clientWidth-6:rect.width-6;
var left=g.padL+g.slot*(idx+0.5)+12;
if(left+tw>vRight)left=g.padL+g.slot*(idx+0.5)-12-tw;
tip.style.left=Math.max(vLeft,Math.min(Math.max(vLeft,vRight-tw),left))+"px";
var my=ev.clientY-rect.top;
tip.style.top=(my>rect.height-th-18?Math.max(8,my-th-12):my+12)+"px";
tip.classList.add("on");
}
function hideTip(){var tip=$("distTooltip");if(tip)tip.classList.remove("on")}
function startLazy(){
var sec=$("distribution");
if(!sec)return;
if(!("IntersectionObserver" in window)){bindEvents();onInit();return}
var io=new IntersectionObserver(function(entries){
for(var i=0;i<entries.length;i++)if(entries[i].isIntersecting){io.disconnect();sec.dataset.ready="1";bindEvents();onInit();return}
},{rootMargin:"320px 0px"});
io.observe(sec);
}
if(document.readyState==="complete"||document.readyState==="interactive")startLazy();
else document.addEventListener("DOMContentLoaded",startLazy);
})();

;/*EXT_SEP*/
(function(){
"use strict";
var DAY=864e5, STALE_DAYS=3;
var filter="all", selected="", raf=0, expanded=false, vizDays=90, vizHoverId="", vizLines=[], vizBound=false;
var GROUP={
ahr:{label:"AHR999",en:"AHR999",v:"--lad-ahr"},
cost:{label:"链上成本",en:"On-chain Cost",v:"--lad-cost"},
cap:{label:"资本化价格",en:"Capitalized",v:"--lad-cap"},
floor:{label:"底价模型",en:"Floor Model",v:"--lad-floor"},
model:{label:"幂律模型",en:"Power Law",v:"--lad-model"}
};
function el(id){return document.getElementById(id)}
function isEn(){return window.BTC_LANG==="en"}
function money(n){return "$"+Math.round(n).toLocaleString("en-US")}
function short(n){return n>=1e6?"$"+(n/1e6).toFixed(2)+"M":"$"+(n/1e3).toFixed(1)+"K"}
function gap(p,spot){var v=(p/spot-1)*100;return (v>=0?"+":"−")+Math.abs(v).toFixed(1)+"%"}
function ageOf(day){var t=Date.parse(String(day)+"T00:00:00Z");return Number.isFinite(t)?Math.floor((Date.now()-t)/DAY):999}
function safe(fn){try{return fn()}catch(e){return null}}
// 资本化价格：优先用模块已加载的完整历史，其次本机缓存，最后只取最近 7 日的轻量请求
var CAP_KEY="btc_ladder_cap_v1",CAP_TTL=6*3600*1000,capLatest=null,capLoading=false;
function capOk(r){return !!(r&&/^\d{4}-\d{2}-\d{2}$/.test(String(r.day))&&[r.sth,r.lth,r.all].every(function(v){return Number.isFinite(+v)&&+v>0}))}
function capLight(){try{var c=JSON.parse(localStorage.getItem(CAP_KEY)||"null");return c&&capOk(c.row)?c:null}catch(e){return null}}
function capRow(){
var best=null;
function take(r){if(capOk(r)&&(!best||r.day>best.day))best=r}
safe(function(){if(capitalizedValid(capitalizedData))take(capitalizedData.series[capitalizedData.series.length-1])});
safe(function(){var c=capitalizedReadCache();if(c)take(c.data.series[c.data.series.length-1])});
var l=capLight();if(l)take(l.row);
if(capLatest)take(capLatest);
return best;
}
function capFresh(){
var t=0;
safe(function(){var c=capitalizedReadCache();if(c)t=Math.max(t,+c.ts||0)});
var l=capLight();if(l)t=Math.max(t,+l.ts||0);
return t>0&&Date.now()-t<CAP_TTL;
}
function refreshCap(force){
if(capLoading||(!force&&capFresh())||navigator.onLine===false)return;
capLoading=true;
Promise.resolve().then(function(){return tryFetch(bitviewBulkUrl(BITVIEW_CAPITALIZED_SERIES,"-7"),12000)}).then(function(raw){
var d=capitalizedNormalize(raw),r=d&&d.series[d.series.length-1];
if(!capOk(r))return;
capLatest=r;
try{localStorage.setItem(CAP_KEY,JSON.stringify({ts:Date.now(),row:r}))}catch(e){}
queue();
}).catch(function(){}).then(function(){capLoading=false});
}
// Bottoms 周期底部精准榜第 1 名底价线：优先复用同源 core.json / 模块内存 / 本机缓存，空闲时轻量拉近 7 日
var BTM_KEY="btc_ladder_btm1_v1",BTM_TTL=6*3600*1000,btmLatest=null,btmLoading=false;
function btmOk(r){return !!(r&&/^\d{4}-\d{2}-\d{2}$/.test(String(r.day))&&Number.isFinite(+r.price)&&+r.price>0)}
function btmLight(){try{var c=JSON.parse(localStorage.getItem(BTM_KEY)||"null");return c&&btmOk(c.row)?c:null}catch(e){return null}}
function btmRow(){
var best=null;
function take(r){if(btmOk(r)&&(!best||r.day>=best.day))best=r}
var l=btmLight();if(l)take(l.row);
if(btmLatest)take(btmLatest);
safe(function(){if(window.__sgBottomsTop1)take(window.__sgBottomsTop1)});
return best;
}
function btmFresh(){
var l=btmLight();
return !!(l&&+l.ts>0&&Date.now()-(+l.ts)<BTM_TTL);
}
function saveBtm1(r){
if(!btmOk(r))return;
btmLatest=r;window.__sgBottomsTop1=r;
try{localStorage.setItem(BTM_KEY,JSON.stringify({ts:Date.now(),row:r}))}catch(e){}
safe(function(){
var fl=document.querySelector('[data-fold-live="bottoms"]');
if(fl&&!fl.dataset.fromFull){
var E=isEn();
function humanBtmId(id,en){
if(!id||id==="mobile_cost_basis_by_coin_p20")return en?"Mobile P20":"活跃流通 P20";
var M={active_price:["活跃价格","Active Price"],true_market_mean:["真实市场均值","True Market Mean"],realized_price:["实现价格","Realized Price"],balanced_price:["均衡价格","Balanced Price"],delta_price:["Delta 价格","Delta Price"],cvdd:["CVDD 底价","CVDD"],transferred_price:["转移价格","Transferred Price"],vaulted_price:["封存价格","Vaulted Price"],cointime_price:["币时价格","Cointime Price"],rarity_meter:["全局稀有度仪","Rarity Meter"],local_rarity_meter:["局部稀有度仪","Local Rarity"],cycle_rarity_meter:["周期稀有度仪","Cycle Rarity"]};
var rm=/^(.+?)_rarity_p(\d+(?:\.\d+)?)$/.exec(id);
if(rm){var mb=M[rm[1]],bNm=mb?(en?mb[1]:mb[0]):rm[1].replace(/_/g," ");return en?(bNm+" · "+rm[2]+"% Rarity"):(bNm+" · "+rm[2]+"% 稀有线");}
if(M[id])return en?M[id][1]:M[id][0];
var pm=/^(?:(lth|sth)_)?(?:(mobile|awake|unweighted)_)?cost_basis_by_(coin|usd)_p(\d+)$/.exec(id);
if(pm){var pfx=pm[1]?pm[1].toUpperCase()+" ":"";var md=pm[2]==="mobile"?(en?"Mobile ":"活跃流通 "):pm[2]==="awake"?(en?"Awake ":"唤醒加权 "):"";return pfx+md+"P"+pm[4];}
return String(id).replace(/_/g," ").replace(/\b\w/g,function(c){return c.toUpperCase()});
}
var nm=E?(r.nameEn||humanBtmId(r.id,true)):(r.nameZh||humanBtmId(r.id,false));
var wt=Number.isFinite(+r.worst)?(+r.worst).toFixed(2)+"%":"--";
fl.textContent=(E?"Top Model · ":"最佳模型 · ")+money(r.price);
fl.classList.add("live");
}
});
queue();
}
function refreshBtm1(force){
if(btmLoading||(!force&&btmFresh()))return;
btmLoading=true;
var pCore=(window.__sgV28&&typeof window.__sgV28.core==="function")?window.__sgV28.core(!!force):Promise.resolve(null);
pCore.then(function(core){
var bt=core&&core.bottomsTop,t0=bt&&Array.isArray(bt.top)&&bt.top[0];
if(t0&&btmOk({day:bt.day,price:t0.price})){
saveBtm1({day:bt.day,price:+t0.price,id:t0.id||"mobile_cost_basis_by_coin_p20",worst:+t0.worst});
return;
}
if(navigator.onLine===false)return;
return fetch("https://bitview.space/bottoms/ranking.json").then(function(r){return r.ok?r.json():null}).catch(function(){return null}).then(function(rk){
var top=rk&&Array.isArray(rk.ranked)&&rk.ranked[0];
var id=(top&&top.row&&top.row.id)||"mobile_cost_basis_by_coin_p20";
var worst=(top&&Number.isFinite(+top.worst))?+top.worst:4.08;
return tryFetch(bitviewBulkUrl(["date",id],"-7"),12000).then(function(raw){
if(!Array.isArray(raw)||raw.length<2||!raw[0]||!Array.isArray(raw[0].data))return;
var ds=raw[0].data,vs=(raw[1]&&raw[1].data)||[],s0=+raw[0].start||0,s1=+(raw[1]&&raw[1].start)||0;
for(var i=ds.length-1;i>=0;i--){
var d=String(ds[i]||"").slice(0,10),k=s0+i-s1,v=(k>=0&&k<vs.length)?+vs[k]:NaN;
if(/^\d{4}-\d{2}-\d{2}$/.test(d)&&Date.parse(d+"T00:00:00Z")<=Date.now()+86400000&&Number.isFinite(v)&&v>0){
saveBtm1({day:d,price:v,id:id,worst:worst});
break;
}
}
});
});
}).catch(function(){}).then(function(){btmLoading=false});
}
// 只读取页面已有对象；任一来源缺失就跳过，不补造数值。
function collect(){
var out=[],en=isEn();
function add(id,g,name,price,day,desc,calc){
price=+price;
if(Number.isFinite(price)&&price>0)out.push({id:id,g:g,name:name,price:price,day:day||"",desc:desc,calc:!!calc});
}
safe(function(){
var s=S.ahr&&focusAhrSnapshot(S.ahr,focusAhrModel),q=healthQuality("AHR999");
if(!s||!s.prices[0])return;
add("ahr045","ahr",en?"AHR 0.45 Deep Value":"AHR 深度低估线",s.prices[0],q.dataDay,en?"Price where the selected AHR999 model equals 0.45 (deep value threshold).":"首页所选 AHR999 模型等于 0.45 时对应的价格，现价跌破即进入深度低估区。");
add("ahr12","ahr",en?"AHR 1.2 Accum. Top":"AHR 低估区上沿",s.prices[2],q.dataDay,en?"Price where the selected AHR999 model equals 1.2 (upper bound of accumulation zone).":"首页所选 AHR999 模型等于 1.2 时对应的价格，现价低于它即处于长期低估区。");
});
safe(function(){
if(!bitviewOverviewValid(bitviewOverviewData))return;
var o=bitviewOverviewData;
add("active","cost","Active Price",o.active,o.day,en?"Average cost basis of economically active supply.":"仍在交易的活跃资金平均成本，最贴近当下市场的成本线。");
add("tmm","cost","True Market Mean",o.trueMean,o.day,en?"Active-investor capital cost center excluding long-dormant coins.":"剔除长期休眠币后，活跃市场的资本成本中枢。");
add("sth","cost",en?"STH Realized Price":"STH 实现价格",o.sth,o.day,en?"Average on-chain cost basis of short-term holders (<150 days, Bitview).":"持币不足 150 天（Bitview 口径）的短期持有者平均链上成本，常作牛熊分界的观察线。");
});
safe(function(){
var r=capRow();if(!r)return;
add("capsth","cap",en?"STH Capitalized":"STH 资本化价",r.sth,r.day,en?"Short-term holder Capitalized Price (Bitview / BRK).":"短期持有者群体的资本化价格（Bitview / BRK），反映短期筹码的资本成本中枢。");
add("caplth","cap",en?"LTH Capitalized":"LTH 资本化价",r.lth,r.day,en?"Long-term holder Capitalized Price (Bitview / BRK).":"长期持有者群体的资本化价格（Bitview / BRK），反映长期筹码的资本成本中枢。");
add("capall","cap",en?"Market Capitalized":"全市场资本化价",r.all,r.day,en?"Full-market Capitalized Price (Bitview / BRK).":"全市场的资本化价格（Bitview / BRK），反映所有持币者的资本成本中枢。");
});
safe(function(){
var r=Array.isArray(floorRows)&&floorRows[floorRows.length-1];
if(!r)return;
add("c50","cost",en?"C50 Median Cost":"C50 中位成本",r[2],r[0],en?"BTC-weighted median UTXO cost basis.":"全网 UTXO 按 BTC 加权的中位成本，底价带的结构锚。");
add("f5","floor",en?"F5 Stress Floor":"F5 压力底",r[3],r[0],en?"C50 × 5th percentile of historical price-to-cost ratio.":"C50 乘以历史价格/成本比的 5% 分位，常见压力底。");
add("f2","floor",en?"F2 Extreme Floor":"F2 压力底",r[4],r[0],en?"C50 × 2nd percentile of historical price-to-cost ratio.":"C50 乘以历史价格/成本比的 2% 分位，极端压力底。");
});
safe(function(){
if(!bitviewFloorValid(bitviewFloorData))return;
var f=bitviewFloorData;
add("p95","floor","Bedrock p95",f.levels.p95,f.sourceDate,en?"95th-percentile consensus floor across 10 Bitview models.":"Bitview 十组模型共识底价的 95% 分位，近期风险线。");
add("p99","floor","Bedrock p99",f.levels.p99,f.sourceDate,en?"99th-percentile consensus floor across 10 Bitview models.":"十模型共识底价的 99% 分位，核心底部区。");
add("p995","floor","Bedrock p99.5",f.levels.p995,f.sourceDate,en?"99.5th-percentile deep stress floor across 10 Bitview models.":"十模型共识底价的 99.5% 分位，深度压力区。");
});
safe(function(){
var b=btmRow();if(!b)return;
var isP20=!b.id||b.id==="mobile_cost_basis_by_coin_p20";
var subZh=isP20?"活跃流通 P20 实现价":(b.nameZh||b.id),subEn=isP20?"Mobile P20 Realized Price":(b.nameEn||b.id);
var wTxt=Number.isFinite(+b.worst)?(+b.worst).toFixed(2)+"%":"--";
add("btm1","floor",en?"Bottoms #1 Floor":"Bottoms 榜首底价",b.price,b.day,en
?("Ranked #1 closest to Bitcoin cycle bottoms since 2017 in Bitview Bottoms ("+subEn+", worst historical miss "+wTxt+").")
:("Bitview Bottoms 历轮周期底部精准榜第 1 名（"+subZh+"，历轮最差偏离误差仅 "+wTxt+"）。"));
});
safe(function(){
var m=powerModelAt(Math.floor(Date.now()/DAY)*86400),today=statusDay();
add("pl","model",en?"Power Law Support":"幂律支撑",m.support,today,en?"Long-term power-law historical support corridor, advancing daily.":"长期幂律模型的历史底部线，按日期自动前移。",true);
add("fair","model",en?"Power Law Fair Value":"幂律公允价",m.fair,today,en?"Long-term power-law regression fair value.":"长期幂律回归线，代表模型意义上的公允价格。",true);
});
return out;
}
function cluster(levels,spot){
var below=levels.filter(function(l){return l.price<spot&&l.price>=spot*0.6}).sort(function(a,b){return a.price-b.price}),best=null;
below.forEach(function(a){
var inside=below.filter(function(b){return b.price>=a.price&&b.price<=a.price*1.06});
if(inside.length>=3&&(!best||inside.length>best.length))best=inside;
});
return best?{lo:best[0].price,hi:best[best.length-1].price,n:best.length}:null;
}
function staleText(l){return !l.calc&&!!l.day&&ageOf(l.day)>STALE_DAYS}
function getVizPriceSeries(days,spot){
var pts=[];
safe(function(){
if(typeof focusDailyRows==="function"&&typeof focusHistoryRows==="function"){
var dr=focusDailyRows(focusHistoryRows());
if(Array.isArray(dr)&&dr.length>1){
var cut=Math.floor(Date.now()/864e5)*86400 - days*86400;
dr.forEach(function(r){if(r&&r.time>=cut&&Number.isFinite(+r.close)&&+r.close>0)pts.push({t:r.time,p:+r.close})});
}
}
});
if(pts.length<2){
safe(function(){
if(typeof DAILY!=="undefined"&&Array.isArray(DAILY)&&DAILY.length>1){
var slice=DAILY.slice(-days);
slice.forEach(function(r){
var t=Array.isArray(r)?+r[0]:+(r&&r.t||0), p=Array.isArray(r)?+r[1]:+(r&&r.c||r&&r.close||0);
if(Number.isFinite(p)&&p>0)pts.push({t:t,p:p});
});
}
});
}
if(pts.length<2){
safe(function(){
var sp=(typeof S!=="undefined"&&Array.isArray(S.spark30))?S.spark30:[];
var now=Math.floor(Date.now()/864e5)*86400;
sp.filter(function(v){return Number.isFinite(+v)&&+v>0}).forEach(function(v,i,arr){
pts.push({t:now-(arr.length-1-i)*86400,p:+v});
});
});
}
if(spot>0){
var today=Math.floor(Date.now()/864e5)*86400;
if(!pts.length||Math.abs(pts[pts.length-1].p-spot)/spot>0.0005){
pts.push({t:today,p:spot,live:true});
}
}
return pts;
}
function findZones(levels,spot){
var zones=[];
["below","above"].forEach(function(side){
var arr=levels.filter(function(l){return side==="below"?(l.price<spot):(l.price>spot)}).sort(function(a,b){return a.price-b.price});
var i=0;
while(i<arr.length){
var grp=[arr[i]], j=i+1;
while(j<arr.length && arr[j].price<=grp[0].price*1.06){grp.push(arr[j]);j++}
if(grp.length>=2){
zones.push({side:side,lo:grp[0].price,hi:grp[grp.length-1].price,n:grp.length,items:grp});
i=j;
}else{i++}
}
});
return zones;
}
function renderViz(matching,spot,en){
var wrap=el("ladderVizWrap"),cvs=el("ladderVizCanvas"),read=el("ladderVizRead"),leg=el("ladderVizLegend");
if(!wrap||!cvs)return;
var pts=getVizPriceSeries(vizDays,spot);
if(!(spot>0)||pts.length<2||!matching.length){wrap.hidden=true;return}
wrap.hidden=false;
document.querySelectorAll("[data-lad-win]").forEach(function(b){
var d=+b.dataset.ladWin;
b.setAttribute("aria-pressed",String(d===vizDays));
b.textContent=en?(d+"D"):(d+"天");
});
var rect=cvs.parentElement.getBoundingClientRect();
var W=Math.max(240,Math.floor(rect.width||320)), H=192;
var dpr=Math.min(window.devicePixelRatio||1,2);
if(cvs.width!==Math.floor(W*dpr)||cvs.height!==Math.floor(H*dpr)){
cvs.width=Math.floor(W*dpr);cvs.height=Math.floor(H*dpr);
}
var ctx=cvs.getContext("2d");if(!ctx)return;
ctx.setTransform(dpr,0,0,dpr,0,0);
ctx.clearRect(0,0,W,H);
var cs=getComputedStyle(document.documentElement);
var cText=cs.getPropertyValue("--text-primary").trim()||"#18181b";
var cSub=cs.getPropertyValue("--text-tertiary").trim()||"#71717a";
var cGrid=cs.getPropertyValue("--border-subtle").trim()||"rgba(128,128,128,.16)";
var cPos=cs.getPropertyValue("--market-positive").trim()||"#16a34a";
var cNeg=cs.getPropertyValue("--market-negative").trim()||"#dc2626";
var cSpot="#F7931A";
var isDark=document.documentElement.getAttribute("data-theme")==="dark";
var padL=8, padR=66, padT=14, padB=22;
var plotW=W-padL-padR, plotH=H-padT-padB;
// Smart log Y-axis bounds: cover price curve + nearby levels (within 0.62x..1.55x spot) + active/hovered level
var pMin=Infinity, pMax=0;
pts.forEach(function(pt){if(pt.p<pMin)pMin=pt.p;if(pt.p>pMax)pMax=pt.p});
var activeId=vizHoverId||selected;
var nearLvls=matching.filter(function(l){
return (l.price>=spot*0.62&&l.price<=spot*1.55)||l.id===activeId;
});
if(!nearLvls.length)nearLvls=matching.slice().sort(function(a,b){return Math.abs(a.price-spot)-Math.abs(b.price-spot)}).slice(0,4);
nearLvls.forEach(function(l){if(l.price<pMin)pMin=l.price;if(l.price>pMax)pMax=l.price});
pMin=Math.max(100,pMin*0.94); pMax=pMax*1.06;
var logMin=Math.log(pMin), logMax=Math.log(pMax), logSpan=Math.max(0.05,logMax-logMin);
function yOf(p){return padT + plotH * (1 - (Math.log(Math.max(1,p))-logMin)/logSpan)}
function xOf(i){return padL + (pts.length>1?(i/(pts.length-1))*plotW:plotW)}
// Gridlines (4 log ticks)
ctx.font='500 10px -apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif';
ctx.textAlign="left";ctx.textBaseline="middle";
for(var gi=0;gi<4;gi++){
var frac=gi/3;
var tickP=Math.exp(logMin+logSpan*(1-frac));
var gy=padT+plotH*frac;
ctx.strokeStyle=cGrid;ctx.lineWidth=1;ctx.setLineDash([]);
ctx.beginPath();ctx.moveTo(padL,gy);ctx.lineTo(padL+plotW,gy);ctx.stroke();
ctx.fillStyle=cSub;
ctx.fillText(short(tickP),padL+plotW+6,gy);
}
// Confluence Support / Resistance Bands (±3% -> 1.06x window)
var zones=findZones(matching,spot);
zones.forEach(function(z){
if(z.hi<pMin||z.lo>pMax)return;
var y1=Math.max(padT,yOf(z.hi)), y2=Math.min(padT+plotH,yOf(z.lo));
var bh=Math.max(8,y2-y1);
ctx.fillStyle=z.side==="below"
?(isDark?"rgba(34,197,94,0.16)":"rgba(22,163,74,0.11)")
:(isDark?"rgba(239,68,68,0.16)":"rgba(220,38,38,0.10)");
ctx.fillRect(padL,y1,plotW,bh);
ctx.strokeStyle=z.side==="below"
?(isDark?"rgba(74,222,128,0.38)":"rgba(22,163,74,0.32)")
:(isDark?"rgba(248,113,113,0.38)":"rgba(220,38,38,0.30)");
ctx.lineWidth=1;ctx.setLineDash([3,3]);
ctx.beginPath();ctx.moveTo(padL,y1);ctx.lineTo(padL+plotW,y1);ctx.moveTo(padL,y1+bh);ctx.lineTo(padL+plotW,y1+bh);ctx.stroke();
});
// Horizontal reference lines for in-range filtered levels
vizLines=[];
matching.forEach(function(l){
if(l.price<pMin||l.price>pMax)return;
var ly=yOf(l.price);
var col=cs.getPropertyValue(GROUP[l.g].v).trim()||"#64748b";
var isAct=(l.id===activeId);
vizLines.push({id:l.id,l:l,y:ly,col:col});
ctx.strokeStyle=col;
ctx.globalAlpha=isAct?0.95:0.42;
ctx.lineWidth=isAct?1.75:1;
ctx.setLineDash(isAct?[]:[4,4]);
ctx.beginPath();ctx.moveTo(padL,ly);ctx.lineTo(padL+plotW,ly);ctx.stroke();
ctx.globalAlpha=1;
});
ctx.setLineDash([]);
// BTC price area + line
var grad=ctx.createLinearGradient(0,padT,0,padT+plotH);
grad.addColorStop(0,isDark?"rgba(247,147,26,0.22)":"rgba(247,147,26,0.16)");
grad.addColorStop(1,"rgba(247,147,26,0.0)");
ctx.beginPath();
pts.forEach(function(pt,i){
var x=xOf(i), y=Math.max(padT,Math.min(padT+plotH,yOf(pt.p)));
if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
});
ctx.lineTo(xOf(pts.length-1),padT+plotH);ctx.lineTo(xOf(0),padT+plotH);ctx.closePath();
ctx.fillStyle=grad;ctx.fill();
ctx.beginPath();
pts.forEach(function(pt,i){
var x=xOf(i), y=Math.max(padT,Math.min(padT+plotH,yOf(pt.p)));
if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
});
ctx.strokeStyle=isDark?"rgba(255,255,255,0.88)":"rgba(24,24,27,0.85)";
ctx.lineWidth=1.75;ctx.lineJoin="round";ctx.stroke();
// Spot dashed line + orange dot + right pill
var sy=yOf(spot);
ctx.strokeStyle=cSpot;ctx.lineWidth=1.2;ctx.setLineDash([2,3]);
ctx.beginPath();ctx.moveTo(padL,sy);ctx.lineTo(padL+plotW,sy);ctx.stroke();
ctx.setLineDash([]);
var lastX=xOf(pts.length-1);
ctx.fillStyle=cSpot;ctx.beginPath();ctx.arc(lastX,sy,4,0,Math.PI*2);ctx.fill();
ctx.strokeStyle=isDark?"#111827":"#ffffff";ctx.lineWidth=1.5;ctx.stroke();
// Active / hovered level pill on right axis (avoid overlapping spot pill)
var actObj=vizLines.find(function(x){return x.id===activeId});
if(actObj){
var ay=actObj.y;
ctx.fillStyle=actObj.col;
ctx.beginPath();ctx.arc(padL+6,ay,3,0,Math.PI*2);ctx.fill();
var tagTxt=short(actObj.l.price);
var ty=Math.abs(ay-sy)<17?(ay<sy?Math.max(padT+7,sy-18):Math.min(padT+plotH-7,sy+18)):ay;
ctx.fillStyle=actObj.col;
ctx.fillRect(padL+plotW+3,ty-8,padR-5,16);
ctx.fillStyle="#ffffff";ctx.font='600 10px -apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif';
ctx.fillText(tagTxt,padL+plotW+6,ty+0.5);
}
// Spot right pill
ctx.fillStyle=cSpot;
ctx.fillRect(padL+plotW+3,sy-8,padR-5,16);
ctx.fillStyle="#ffffff";ctx.font='700 10px -apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif';
ctx.fillText(short(spot),padL+plotW+6,sy+0.5);
// Date ticks along bottom
if(pts[0].t&&pts[pts.length-1].t){
ctx.fillStyle=cSub;ctx.font='500 10px -apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif';
ctx.textBaseline="bottom";
var fmtD=function(ts){var d=new Date(ts*1000);return (d.getUTCMonth()+1)+"/"+d.getUTCDate()};
ctx.textAlign="left";ctx.fillText(fmtD(pts[0].t),padL,H-3);
ctx.textAlign="center";ctx.fillText(fmtD(pts[Math.floor(pts.length/2)].t),padL+plotW/2,H-3);
ctx.textAlign="right";ctx.fillText(en?"Now":"当前",padL+plotW,H-3);
}
// Update top readout strip
if(read){
var hit=vizLines.find(function(x){return x.id===activeId});
var supZ=zones.find(function(z){return z.side==="below"});
var resZ=zones.find(function(z){return z.side==="above"});
if(vizHoverId&&hit){
read.innerHTML='<b>'+esc(hit.l.name)+'</b> · '+money(hit.l.price)+' ('+gap(hit.l.price,spot)+')';
}else if(supZ){
read.innerHTML='<span class="z-sup">'+(en?"Support cluster ":"密集支撑带 ")+'</span>'+short(supZ.lo)+'–'+short(supZ.hi)+' ('+supZ.n+(en?" models":"模型")+')'+(hit?' · <b>'+esc(hit.l.name)+'</b> '+short(hit.l.price):'');
}else if(resZ){
read.innerHTML='<span class="z-res">'+(en?"Resistance cluster ":"密集压力带 ")+'</span>'+short(resZ.lo)+'–'+short(resZ.hi)+' ('+resZ.n+(en?" models":"模型")+')';
}else if(hit){
read.innerHTML='<b>'+esc(hit.l.name)+'</b> · '+money(hit.l.price)+' ('+gap(hit.l.price,spot)+')';
}else{
read.textContent=en?"Tap or slide chart to inspect levels":"点按或滑动图表查看压力/支撑位";
}
}
// Compact legend
if(leg){
leg.innerHTML=
'<span><i class="ln" style="background:'+(isDark?"rgba(255,255,255,.85)":"#18181b")+'"></i>'+(en?"BTC Price":"BTC 走势")+'</span>'+
'<span><i class="ln" style="background:#F7931A"></i>'+(en?"Spot":"现价")+'</span>'+
'<span><i style="background:'+(isDark?"rgba(34,197,94,.45)":"rgba(22,163,74,.35)")+'"></i>'+(en?"Support zone":"支撑密集带")+'</span>'+
'<span><i style="background:'+(isDark?"rgba(239,68,68,.45)":"rgba(220,38,38,.35)")+'"></i>'+(en?"Resistance zone":"压力密集带")+'</span>';
}
if(!vizBound){
vizBound=true;
var pick=function(clientY){
var r=cvs.getBoundingClientRect(), y=clientY-r.top, best=null, bd=18;
vizLines.forEach(function(it){var d=Math.abs(it.y-y);if(d<bd){bd=d;best=it}});
return best;
};
cvs.addEventListener("pointermove",function(ev){
var h=pick(ev.clientY), nid=h?h.id:"";
if(nid!==vizHoverId){vizHoverId=nid;queue()}
});
cvs.addEventListener("pointerleave",function(){if(vizHoverId){vizHoverId="";queue()}});
cvs.addEventListener("click",function(ev){
var h=pick(ev.clientY);
if(h){selected=h.id;vizHoverId=h.id;queue()}
});
}
}
function render(){
raf=0;
var box=el("homeLadder");
if(!box||box.offsetParent===null)return;
var en=isEn(),spot=+S.price,all=collect(),svg=el("ladderSvg"),rows=el("ladderRows"),empty=el("ladderEmpty"),pin=el("ladderBtmPin"),off=el("ladderOff");
if(svg)svg.innerHTML="";
if(off){off.innerHTML="";off.hidden=true}
document.querySelectorAll("[data-lad-filter]").forEach(function(b){b.setAttribute("aria-pressed",String(b.dataset.ladFilter===filter))});
if(!(spot>0)||!all.length){
empty.textContent=en?"Price levels need a quote and cost data.":"报价与成本数据就绪后显示关键位。";
rows.innerHTML="";empty.hidden=false;
if(pin)pin.hidden=true;
el("ladderLead").textContent=en?"Waiting for spot and cost-basis data.":"等待价格与成本数据。";
el("ladderDetail").innerHTML="";
el("ladderStatus").textContent=en?"Waiting":"等待数据";
var mb0=el("ladderMore");if(mb0)mb0.hidden=true;
return;
}
empty.hidden=true;
var match=function(l){return filter==="all"||l.g===filter};
var matching=all.filter(match);
var total=matching.length,mb=el("ladderMore");
const limit=window.innerWidth>=1600?9:window.innerWidth>=1024?8:5;
var shown=matching.slice();
if(!expanded&&total>limit){
shown=matching.slice().sort(function(a,b){return Math.abs(a.price-spot)-Math.abs(b.price-spot)}).slice(0,limit);
}
if(mb){
mb.hidden=!(total>limit);
var chev=expanded
?'<svg class="lad-chev" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 7.5 6 4l3.5 3.5"/></svg>'
:'<svg class="lad-chev" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>';
mb.innerHTML=(expanded
?(en?"Collapse levels":"收起关键位")
:(en?("Show all "+total+" levels (+"+(total-limit)+")"):("展开其余 "+(total-limit)+" 个关键位")))+chev;
}
// Dynamic Nearest Below & Above summary cards (zero hardcoded values)
var below=all.filter(function(l){return l.price<spot}).sort(function(a,b){return b.price-a.price})[0];
var above=all.filter(function(l){return l.price>spot}).sort(function(a,b){return a.price-b.price})[0];
var nbEl=el("ladNearBelow"),naEl=el("ladNearAbove");
if(nbEl){
nbEl.innerHTML='<small>'+(en?"Nearest Below":"下方最近关键位")+'</small>'+
'<span class="lad-near-name">'+(below?esc(below.name):(en?"None below":"无更低关键位"))+'</span>'+
'<div class="lad-near-val-row"><b class="lad-near-price num">'+(below?money(below.price):"--")+'</b>'+
'<em class="lad-near-pct num">'+(below?gap(below.price,spot):"--")+'</em></div>';
}
if(naEl){
naEl.innerHTML='<small>'+(en?"Nearest Above":"上方最近关键位")+'</small>'+
'<span class="lad-near-name">'+(above?esc(above.name):(en?"None above":"无更高关键位"))+'</span>'+
'<div class="lad-near-val-row"><b class="lad-near-price num">'+(above?money(above.price):"--")+'</b>'+
'<em class="lad-near-pct num">'+(above?gap(above.price,spot):"--")+'</em></div>';
}
var chEl=el("ladderColsHead");
if(chEl){
chEl.innerHTML=en?'<span>Level</span><span>Price</span><span>vs. Spot</span>':'<span>关键位</span><span>价格</span><span>距现价</span>';
}
// Price-ordered vertical list (high -> low), Bitcoin Orange used ONLY for current price
var items=shown.map(function(l){return{l:l,price:l.price}}).concat([{spot:true,price:spot}]).sort(function(a,b){return b.price-a.price});
if(!shown.some(function(l){return l.id===selected})){
selected=((shown.slice().sort(function(a,b){return Math.abs(a.price-spot)-Math.abs(b.price-spot)})[0])||matching[0]||{}).id||"";
}
var html="";
items.forEach(function(it){
if(it.spot){
var spotLbl=S.manualPrice?(en?"Manual Price":"手动试算价"):(en?"Current Price":"当前价格");
html+='<div class="lad-row spot"><span class="lad-name"><i class="lad-dot"></i><b>'+spotLbl+'</b></span><span class="lad-price num">'+money(spot)+'</span><span class="lad-pct num"></span></div>';
return;
}
var l=it.l,col="var("+GROUP[l.g].v+")",st=staleText(l),on=l.id===selected;
var isBtm=l.id==="btm1";
var badge=isBtm?('<span class="lad-btm-tag">'+(en?"#1":"#1 榜首")+'</span>'):"";
var staleTag=st?('<em class="lad-stale-tag" title="'+(en?"Data delayed":"数据滞后")+'">'+(en?"Delayed":"滞后")+'</em>'):"";
html+='<button type="button" class="lad-row'+(isBtm?" is-btm1":"")+'" data-lad-id="'+esc(l.id)+'" aria-pressed="'+on+'" aria-label="'+esc(l.name)+' '+money(l.price)+' '+gap(l.price,spot)+(st?(en?" delayed":" 数据滞后"):"")+'">'+
'<span class="lad-name"><i class="lad-dot" style="--c:'+col+'"></i><b>'+esc(l.name)+'</b>'+badge+staleTag+'</span>'+
'<span class="lad-price num">'+money(l.price)+'</span>'+
'<span class="lad-pct num">'+gap(l.price,spot)+'</span></button>';
});
if(!matching.length)html+='<p class="lad-filter-empty">'+(en?"No levels in this category":"此分类暂无可用关键位")+'</p>';
rows.innerHTML=html;
renderViz(matching,spot,en);
// Keep #ladderBtmPin hidden so no redundant dashed box appears above expand button
if(pin){pin.hidden=true;pin.innerHTML=""}
// Selected level detail (concise: name, model group, core description, data date/timeliness; no duplicate price/pct)
var d=all.find(function(l){return l.id===selected});
if(d){
var a=ageOf(d.day),st2=staleText(d);
var dayTxt=d.calc
?(en?"Model computed by UTC date":"模型按 UTC 日期计算")
:(!d.day?(en?"Date unavailable":"数据日未知"):(st2?(en?("Data "+esc(d.day)+" · "+a+"d lag"):("数据日 "+esc(d.day)+" · 滞后 "+a+" 天")):(en?("Data "+esc(d.day)):("数据日 "+esc(d.day)))));
var jumpBtn=d.id==="btm1"
?('<button type="button" class="lad-jump-link" data-lad-jump="bottomsSec">'+(en?"Cycle Bottoms →":"精准榜 ›")+'</button>')
:('<button type="button" class="lad-jump-link" data-lad-method="1">'+(en?"Model Notes ›":"模型说明 ›")+'</button>');
el("ladderDetail").innerHTML='<div class="dh"><b>'+esc(d.name)+'</b><small>'+(en?GROUP[d.g].en:GROUP[d.g].label)+'</small></div>'+
'<p class="ddesc">'+esc(d.desc)+'</p>'+
'<p class="day num'+(st2?" warn":"")+'"><span>'+dayTxt+'</span>'+jumpBtn+'</p>';
}else el("ladderDetail").innerHTML="";
var staleN=all.filter(staleText).length,status=el("ladderStatus");
var updating=typeof progActive!=="undefined"&&progActive;
status.textContent=en
?(all.length+" levels"+(updating&&staleN?" · updating":staleN?" · "+staleN+" delayed":""))
:(all.length+" 个关键位"+(updating&&staleN?" · 更新中":staleN?" · "+staleN+" 个滞后":""));
status.className="lad-status num"+(staleN&&!updating?" warn":"");
}
function queue(){if(!raf)raf=requestAnimationFrame(render)}
el("homeLadder").addEventListener("click",function(e){
var dmBtn=e.target.closest("[data-lad-method]");
if(dmBtn){var dm=el("ladderMethodDetails");if(dm){dm.open=true;dm.scrollIntoView({behavior:"smooth",block:"nearest"})}return}
var j=e.target.closest("[data-lad-jump]");
if(j){
try{setTab("value")}catch(x){}
setTimeout(function(){
var sec=document.getElementById(j.dataset.ladJump);if(!sec)return;
var fold=sec.closest&&sec.closest("details.module-fold");if(fold)fold.open=true;
if(typeof scrollSectionToAppTop==="function")scrollSectionToAppTop(sec,"smooth");
else sec.scrollIntoView({behavior:"smooth",block:"start"});
},120);
return;
}
var wBtn=e.target.closest("[data-lad-win]");
if(wBtn){vizDays=+wBtn.dataset.ladWin||90;queue();return}
var f=e.target.closest("[data-lad-filter]"),r=e.target.closest("[data-lad-id]");
if(e.target.closest("#ladderMore")){expanded=!expanded;queue();return}
if(f){filter=f.dataset.ladFilter;expanded=false;queue();return}
if(r){selected=r.dataset.ladId;queue()}
});
["renderBitviewOverview","renderBitviewFloor","renderFloorSummary","renderAhr","renderPriceSpark","setTab","setFocusAhrModel","renderCapitalizedPrice"].forEach(function(n){
var orig=window[n];if(typeof orig!=="function")return;
window[n]=function(){var r=orig.apply(this,arguments);queue();return r};
});
window.addEventListener("themechange",queue);
window.addEventListener("resize",queue,{passive:true});
safe(function(){
var c=floorReadCache();
if(c&&floorSource==="snapshot"){floorRows=c.rows;floorStamp=c.stamp||"";floorSource="cache"}
bitviewFloorRestore();
});
function refreshSources(){
if(document.visibilityState==="hidden")return;
safe(function(){refreshBitviewFloor(false)});
safe(function(){refreshFloorModel(false)});
refreshCap(false);
refreshBtm1(false);
}
window.__notifyHomeLadder=queue;
runWhenNetworkIdle(refreshSources,2500,15000);
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible"){refreshSources();queue()}});
queue();
})();

;/*EXT_SEP*/
(function(){
"use strict";
var PLAIN_ZH=["价格低于深度低估线，处在历史少见的低估区间。","价格低于长期估值中枢，处在长期低估区间。","价格高于长期估值中枢，估值进入偏热区间。","价格显著高于长期估值中枢，处在历史高估风险区间。"];
var PLAIN_EN=["Price sits below the 0.45 deep-value threshold.","Price sits inside the 0.45–1.2 long-term accumulation zone.","Price is above 1.2, entering a warm valuation regime.","Price is above 5.0, in historical overvaluation risk territory."];
function el(id){return document.getElementById(id)}
function paint(){
var en=window.BTC_LANG==="en";
var snap=null;try{snap=S.ahr&&focusAhrSnapshot(S.ahr,focusAhrModel)}catch(e){}
var model=el("heroAhrModel"),lineEl=el("heroAhrDeepLine"),gapK=el("heroAhrDeepGapK"),gapEl=el("heroAhrDeepGap");
if(model)model.textContent=focusAhrModel==="classic"?(en?"Classic":"经典"):(en?"Refit":"新拟合");
if(!lineEl||!gapEl)return;
if(!snap){lineEl.textContent="--";gapEl.textContent="--";return}
var line=+snap.prices[0],p=+S.price;
if(line>0){
lineEl.textContent="$"+Math.round(line).toLocaleString("en-US");
}else lineEl.textContent="--";
if(line>0&&p>0){
var v=(line/p-1)*100;
if(gapK)gapK.textContent=en?"Move to deep value":"距深度低估线";
gapEl.textContent=(v>=0?"+":"−")+Math.abs(v).toFixed(1)+"%";
gapEl.style.color=v>=0?"var(--market-positive)":"var(--text-primary)";
}else{gapEl.textContent="--";gapEl.style.color=""}
}
var ZONE_C=["var(--market-positive)","var(--sg-zone-val)","var(--market-caution)","var(--market-negative)"];
var t0=Date.now(),introDone=false,lastP=0,flashT=0;
function aura(){
var snap=null;try{snap=S.ahr&&focusAhrSnapshot(S.ahr,focusAhrModel)}catch(e){}
var hero=el("today"),a=el("heroAura");if(!hero||!a)return snap;
if(snap){hero.style.setProperty("--hero-zone",ZONE_C[snap.zone]);a.classList.add("on")}else a.classList.remove("on");
return snap;
}
function intro(snap){
if(introDone)return;
if(Date.now()-t0>6000||document.visibilityState==="hidden"){introDone=true;return}
if(!snap||!(+S.price>0))return;
introDone=true;
if(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches)return;
var hero=el("today"),cur=el("ahrCur"),lad=el("homeLadder");
hero.classList.add("intro");if(lad)lad.classList.add("intro");
if(cur&&cur.style.left){var target=cur.style.left;cur.style.transition="none";cur.style.left="0%";void cur.offsetWidth;setTimeout(function(){cur.style.transition="";cur.style.left=target},380)}
setTimeout(function(){hero.classList.remove("intro");if(lad)lad.classList.remove("intro")},2800);
}
function flash(){
var p=+S.price,inp=el("bp");if(!(p>0)||!inp)return;
if(lastP&&p!==lastP&&!S.manualPrice&&document.activeElement!==inp){
inp.classList.remove("tick-up","tick-down");void inp.offsetWidth;inp.classList.add(p>lastP?"tick-up":"tick-down");
clearTimeout(flashT);flashT=setTimeout(function(){inp.classList.remove("tick-up","tick-down")},650);
}
lastP=p;
}
function after(kind){try{paint()}catch(e){}try{intro(aura())}catch(e){}if(kind==="price")try{flash()}catch(e){}}
window.renderFocusAhr=(function(orig){return typeof orig==="function"?function(){var r=orig.apply(this,arguments);after("ahr");return r}:orig})(window.renderFocusAhr);
window.renderPriceSpark=(function(orig){return typeof orig==="function"?function(){var r=orig.apply(this,arguments);after("price");return r}:orig})(window.renderPriceSpark);
try{var fb=el("homeFootBuild");if(fb){var bd=BUILD_ID.split("-");fb.innerHTML='<i></i>'+sgLabel()+'<em>· '+bd[1].replace(/(\d{4})(\d{2})(\d{2})/,"$1-$2-$3")+'</em>'}}catch(e){}
// 大屏布局按当前分区切换
function markTab(id){document.documentElement.dataset.tab=id||ACTIVE_TAB||"now"}
window.setTab=(function(orig){return typeof orig==="function"?function(id){var r=orig.apply(this,arguments);try{markTab(ACTIVE_TAB)}catch(e){}return r}:orig})(window.setTab);
try{markTab(ACTIVE_TAB)}catch(e){}
after("init");
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V25.1.12：LTH 筹码集中度 ±10%
// 数据：Bitview / BRK 公开 URPD（cohort=lth，每 $1,000 一档）+ Bitview 日收盘价。
// 每日值 = 成本落在 [收盘价×0.9, 收盘价×1.1] 内的 LTH 供应 / LTH 总供应。只读，不参与评分。
var API="https://bitview.space/api/urpd/lth",Q="?agg=lin1000&weight=raw";
var KEY="btc_lth_chips_v1",TTL=6*3600*1000,DAYS=365,BAND=0.10,CONC=3,NAME="LTH筹码集中";
var state={rows:{},latest:null,ts:0},range=365,loading=false,plot=null,resizeObs=null,lastNote="";
// V26 Beta 23：2013 年起每月一次的长期历史（log50 分档），用于「全部」、历史分位与信号回测
var HKEY="btc_lth_chips_hist_v1",hist={},histLoading=false;
try{var hc=JSON.parse(localStorage.getItem(HKEY)||"null");if(hc&&hc.v===1&&hc.m)hist=hc.m}catch(e){}
function histRows(){return Object.keys(hist).sort().map(function(m){var r=hist[m];return{day:r.day,c:+r.c,p:+r.p}})}
function measureLog(j,price){
var b=j&&Array.isArray(j.buckets)?j.buckets:[],k=Math.pow(10,1/50),lo=price*(1-BAND),hi=price*(1+BAND),tot=0,inb=0;
for(var i=0;i<b.length;i++){var a=+b[i].price_floor,s=+b[i].supply;if(!(s>0))continue;tot+=s;if(!(a>0))continue;var z=a*k,ov=Math.min(hi,z)-Math.max(lo,a);if(ov>0)inb+=s*Math.min(1,ov/(z-a))}
return tot>0?inb/tot*100:null;
}
async function loadHist(list){
if(histLoading||!Array.isArray(list))return;histLoading=true;
try{
var first={},lastDay=list[list.length-1];list.forEach(function(d){var m=d.slice(0,7);if(m>="2013-01"&&!first[m])first[m]=d});
var curM=lastDay.slice(0,7);first[curM]=lastDay;
var todo=Object.keys(first).sort().filter(function(m){return !hist[m]||m===curM&&hist[m].day!==lastDay}).reverse(),fails=0,next=0;
if(window.__lthChipsPre===false&&todo.length>24)todo=todo.slice(0,24);   // V27.10：没有预先算好的文件时，月度历史只补最近 24 个月
var worker=async function(){while(next<todo.length&&fails<6){var m=todo[next++],d=first[m];
try{var j=await getJson(API+"/"+d+"?agg=log50&weight=raw",15000),p=+j.close,c=measureLog(j,p);if(c!=null&&p>0){hist[m]={c:+c.toFixed(3),p:p,day:d};fails=0}}catch(e){fails++}
if(next%10===0){try{localStorage.setItem(HKEY,JSON.stringify({v:1,m:hist}))}catch(e){}render()}}};
await Promise.all([worker(),worker()]);
try{localStorage.setItem(HKEY,JSON.stringify({v:1,m:hist}))}catch(e){}
}finally{histLoading=false;render()}
}
function insight(){
if(!window.BTCInsight)return;var H=histRows().map(function(r){return{day:r.day,value:r.c,price:r.p}});
if(H.length<36){var a=$("lthChipsPos"),b=$("lthChipsSig");if(a)a.innerHTML=H.length?'<p class="ph-note" style="margin:12px 0 0">'+(window.BTC_LANG==="en"?"Building long-term history… ":"正在建立长期历史… ")+H.length+(window.BTC_LANG==="en"?" months":" 个月")+'</p>':"";if(b)b.innerHTML="";return}
BTCInsight.positionCard($("lthChipsPos"),H,{lo:"分散",loEn:"Spread out",hi:"高度集中",hiEn:"Highly concentrated",fmt:function(v){return v.toFixed(1)+"%"},grad:"linear-gradient(90deg,#c3b9fb,#7c6cf0)"});
var R=BTCInsight.rollingEvents(H,{unit:"month",win:48,q:.85,minN:24,gap:3}),T=R.current;
BTCInsight.signalCard($("lthChipsSig"),H,R.events,{unit:"month",baseStart:R.first,abs:true,sampleZh:"每月第一个可用日",sample:"first available day of each month",title:"筹码高度集中之后",titleEn:"After heavy crowding",
rule:"升破此前 48 个月的 85% 分位 · 按月 · 间隔 ≥3 月"+(T!=null?" · 现在 "+T.toFixed(1)+"%":""),ruleEn:"Crosses above the 85th pct of the prior 48 months · monthly · ≥3 months apart"+(T!=null?" · now "+T.toFixed(1)+"%":"")});
}
function $(id){return document.getElementById(id)}
function money(v){return v>0?"$"+Math.round(v).toLocaleString("en-US"):"--"}
function shortMoney(v){return v>=1e3?"$"+(v/1e3).toFixed(1)+"K":money(v)}
function isDay(d){return /^\d{4}-\d{2}-\d{2}$/.test(String(d||""))}
function dayTs(d){var t=Date.parse(String(d)+"T00:00:00Z");return Number.isFinite(t)?t:null}
function ageDays(d){var t=dayTs(d);return t?Math.floor((Date.now()-t)/864e5):999}
function read(){
try{var c=JSON.parse(localStorage.getItem(KEY)||"null");if(c&&c.v===1&&c.rows&&typeof c.rows==="object"){state.rows=c.rows;state.latest=c.latest&&isDay(c.latest.day)&&Array.isArray(c.latest.b)?c.latest:null;state.ts=+c.ts||0}}catch(e){}
}
function write(){
var days=Object.keys(state.rows).sort();if(days.length>DAYS+30)days.slice(0,days.length-DAYS-30).forEach(function(d){delete state.rows[d]});
try{localStorage.setItem(KEY,JSON.stringify({v:1,ts:state.ts,rows:state.rows,latest:state.latest}))}catch(e){}
}
function getJson(url,ms){
var ctl=typeof AbortController==="function"?new AbortController():null,timer=setTimeout(function(){if(ctl)ctl.abort()},ms||12000);
return fetch(url,{cache:"no-store",signal:ctl?ctl.signal:undefined}).then(function(r){if(!r.ok)throw new Error("HTTP "+r.status);return r.json()}).finally(function(){clearTimeout(timer)});
}
// 压缩成 [下沿, 供应]，并推断档宽
function compact(j){
var b=j&&Array.isArray(j.buckets)?j.buckets:[],out=[];
for(var i=0;i<b.length;i++){var pf=+b[i].price_floor,s=+b[i].supply;if(Number.isFinite(pf)&&pf>=0&&s>0)out.push([pf,s])}
out.sort(function(a,c){return a[0]-c[0]});
var w=0;for(var k=1;k<out.length;k++){var d=out[k][0]-out[k-1][0];if(d>0&&(!w||d<w))w=d}
return out.length?{b:out,w:w||1000}:null;
}
function measure(cb,price){
if(!cb||!(price>0))return null;
var lo=price*(1-BAND),hi=price*(1+BAND),w=cb.w,total=0,inBand=0;
for(var i=0;i<cb.b.length;i++){
var a=cb.b[i][0],s=cb.b[i][1],z=a+w;total+=s;
var ov=Math.min(hi,z)-Math.max(lo,a);if(ov>0)inBand+=s*Math.min(1,ov/w);
}
return total>0?{c:inBand/total*100,btc:inBand,total:total,lo:lo,hi:hi}:null;
}
function priceMap(){
return getJson(bitviewBulkUrl(["date","price"],"-"+(DAYS+40)),20000).then(function(raw){
var d=pickSeries(raw,"date",0),p=pickSeries(raw,"price",1),m={};
if(Array.isArray(d)&&Array.isArray(p))for(var i=0;i<Math.min(d.length,p.length);i++)if(isDay(d[i])&&+p[i]>0)m[d[i]]=+p[i];
return m;
});
}
function rowsInRange(){
if(range===0){var hr=histRows();if(hr.length>=12)return hr}
var days=Object.keys(state.rows).sort(),cut=new Date(Date.now()-(range||365)*864e5).toISOString().slice(0,10);
return days.filter(function(d){return d>=cut}).map(function(d){var r=state.rows[d];return{day:d,c:+r.c,p:+r.p}});
}
function setStatus(text,kind,day){
if(typeof markModuleHealth==="function")markModuleHealth(NAME,text,kind,/^(计算中|同步中|加载中)/.test(text)?null:(day?dayTs(day):null));
if(typeof setFresh==="function")setFresh("freshLthChips",NAME);
}
function render(){
var days=Object.keys(state.rows).sort(),last=days.length?days[days.length-1]:null;
// 当前值：最新一天的 LTH 分布 × 实时价格
var spot=+S.price>0?+S.price:(last?+state.rows[last].p:0),cb=state.latest?{b:state.latest.b,w:state.latest.w}:null,m=measure(cb,spot);
if(m){
$("lthChipsNow").textContent=m.c.toFixed(2)+"%";
$("lthChipsNowSub").textContent="数据日 "+state.latest.day+" · "+(+S.price>0?"按实时价":"按收盘价");
$("lthChipsBand").textContent=shortMoney(m.lo)+"–"+shortMoney(m.hi);
$("lthChipsBandSub").textContent="现价 "+money(spot)+" 上下 10%";
$("lthChipsBtc").textContent=m.btc>=1e5?(m.btc/1e6).toFixed(2)+"M BTC":m.btc>=1e3?(m.btc/1e3).toFixed(1)+"K BTC":Math.round(m.btc)+" BTC";
$("lthChipsBtcSub").textContent="占 LTH 总供应 "+(m.total/1e6).toFixed(2)+"M 的 "+m.c.toFixed(1)+"%";
}
if(days.length>1){
var cur=+state.rows[last].c,ref=null,cutDay=new Date(dayTs(last)-30*864e5).toISOString().slice(0,10);
for(var i=days.length-1;i>=0;i--)if(days[i]<=cutDay){ref=+state.rows[days[i]].c;break}
$("lthChips30").textContent=ref==null?"--":((cur-ref>=0?"+":"−")+Math.abs(cur-ref).toFixed(2)+" 点");
var vals=days.map(function(d){return +state.rows[d].c}),below=vals.filter(function(v){return v<=cur}).length;
$("lthChipsRank").textContent="百分点";
}
var age=last?ageDays(last):999,n=days.length;
if(loading)setStatus("计算中 "+n+"/"+DAYS,"warn");
else if(!n)setStatus(lastNote||"等待数据","warn");
else setStatus(age>3?"数据滞后":lastNote==="live"?"实时已同步":"缓存可用",age>3?"bad":(lastNote==="live"||age<=2)?"good":"warn",last);
try{insight()}catch(e){}
$("lthChipsSource").textContent="数据源 · Bitview / BRK · LTH URPD"+(last?" · 数据日 "+last+" · 已算 "+n+" 日":"");
draw();
}
function draw(){
var canvas=$("lthChipsChart"),shell=$("lthChipsChartShell"),empty=$("lthChipsEmpty");if(!canvas||!shell)return;
var rows=rowsInRange().filter(function(r){return r.p>0});
if(rows.length<2){if(empty){empty.hidden=false;empty.textContent=loading?"正在逐日计算 LTH 筹码分布… 已完成 "+Object.keys(state.rows).length+" 日":"历史暂不可用。点按「更新」重试。"}plot=null;return}
if(empty)empty.hidden=true;
var w=Math.max(280,shell.clientWidth),h=Math.max(260,shell.clientHeight),dpr=Math.min(2,window.devicePixelRatio||1);
canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);canvas.style.width=w+"px";canvas.style.height=h+"px";
var ctx=canvas.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
var css=getComputedStyle(document.documentElement),grid=css.getPropertyValue("--border-subtle").trim()||"rgba(127,127,127,.18)",tx3=css.getPropertyValue("--text-tertiary").trim()||"#8e8e93";
var ref=histRows().map(function(r){return r.c});if(ref.length<24)ref=rows.map(function(r){return r.c});ref.sort(function(a,c){return a-c});
var q80=ref[Math.floor(ref.length*.8)],q95=ref[Math.floor(ref.length*.95)],lvl=function(v){return v>=q95?2:v>=q80?1:0};
var COL=["rgba(142,142,150,.5)","#f0a43a","#e5533d"],LINE=["#8e8e96","#f0a43a","#e5533d"],E=window.BTC_LANG==="en";
var x0=8,x1=w-56,pw=x1-x0,y0=10,GAP=12,B=22,PH=Math.round((h-y0-B-GAP)*.6),VH=h-y0-B-GAP-PH,VY=y0+PH+GAP;
var x=function(i){return x0+i/(rows.length-1)*pw};
var pl=Infinity,phh=-Infinity;rows.forEach(function(r){pl=Math.min(pl,r.p);phh=Math.max(phh,r.p)});var lo=Math.log10(pl),hi=Math.log10(phh);if(hi-lo<.1){lo-=.05;hi+=.05}
var yp=function(v){return y0+(1-(Math.log10(v)-lo)/(hi-lo))*PH};
var cmax=0;rows.forEach(function(r){cmax=Math.max(cmax,r.c)});cmax=Math.max(cmax,q95||0)*1.08||1;var yv=function(v){return VY+VH-Math.min(1,v/cmax)*VH};
ctx.font="11px system-ui,-apple-system,sans-serif";ctx.textBaseline="middle";ctx.textAlign="left";
var lastY=1e9;for(var e=Math.floor(lo);e<=Math.ceil(hi);e++)[1,2,5].forEach(function(m){var p=m*Math.pow(10,e),lp=Math.log10(p);if(lp<lo||lp>hi)return;var y=yp(p);if(Math.abs(lastY-y)<22)return;lastY=y;ctx.strokeStyle=grid;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x0,Math.round(y)+.5);ctx.lineTo(x1,Math.round(y)+.5);ctx.stroke();ctx.fillStyle=tx3;ctx.fillText(shortMoney(p),x1+6,y)});
ctx.font="600 10px system-ui,-apple-system,sans-serif";ctx.textBaseline="top";ctx.fillStyle=tx3;ctx.fillText(E?"BTC price":"BTC 价格",x0+2,y0+1);ctx.fillText(E?"LTH supply within ±10% of price":"现价 ±10% 内的 LTH 筹码占比",x0+2,VY-1);
ctx.lineWidth=2;ctx.lineJoin="round";ctx.lineCap="round";
for(var k=1;k<rows.length;k++){ctx.strokeStyle=LINE[lvl(rows[k].c)];ctx.beginPath();ctx.moveTo(x(k-1),yp(rows[k-1].p));ctx.lineTo(x(k),yp(rows[k].p));ctx.stroke()}
var bw=Math.max(1,Math.min(9,pw/rows.length*.7));
rows.forEach(function(r,i){ctx.fillStyle=COL[lvl(r.c)];var yy=yv(r.c);ctx.fillRect(x(i)-bw/2,yy,bw,VY+VH-yy)});
var q95LabelY=-1e9;
if(q95<cmax){var yr=Math.round(yv(q95))+.5;q95LabelY=Math.max(VY+5,Math.min(VY+VH-6,yr));ctx.strokeStyle="#e5533d";ctx.globalAlpha=.6;ctx.setLineDash([3,3]);ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x0,yr);ctx.lineTo(x1,yr);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1;ctx.fillStyle="#e5533d";ctx.textBaseline="middle";ctx.font="10px system-ui,sans-serif";ctx.fillText(q95.toFixed(1)+"%",x1+6,q95LabelY)}
if(Math.abs(q95LabelY-(VY+5))>=14){ctx.fillStyle=tx3;ctx.textBaseline="middle";ctx.font="10px system-ui,sans-serif";ctx.fillText(cmax.toFixed(0)+"%",x1+6,VY+5)}
var tickN=w<430?3:5;ctx.font="11px system-ui,-apple-system,sans-serif";ctx.textBaseline="bottom";for(var t=0;t<tickN;t++){var idx=Math.round(t/(tickN-1)*(rows.length-1));ctx.fillStyle=tx3;ctx.textAlign=t===0?"left":t===tickN-1?"right":"center";ctx.fillText(range===0?rows[idx].day.slice(0,4):rows[idx].day.slice(2,7).replace("-","/"),x(idx),h-4)}
var lastR=rows[rows.length-1];
plot={rows:rows,x0:x0,x1:x1,pw:pw,x:x};
canvas.setAttribute("aria-label",rows[0].day+" 至 "+lastR.day+"，BTC 价格与 LTH 筹码集中度，最新 "+lastR.c.toFixed(2)+"%");
}
function tipAt(ev){
if(!plot)return;var shell=$("lthChipsChartShell"),tip=$("lthChipsTooltip"),rect=shell.getBoundingClientRect(),px=Math.max(plot.x0,Math.min(plot.x1,ev.clientX-rect.left)),i=Math.max(0,Math.min(plot.rows.length-1,Math.round((px-plot.x0)/plot.pw*(plot.rows.length-1)))),r=plot.rows[i],left=Math.max(7,Math.min(shell.clientWidth-192,plot.x(i)+12));
tip.innerHTML="<b>"+r.day+"</b><div><span>集中度</span><strong>"+r.c.toFixed(2)+"%</strong></div><div><span>BTC 收盘</span><strong>"+money(r.p)+"</strong></div><div><span>区间</span><strong>"+shortMoney(r.p*.9)+"–"+shortMoney(r.p*1.1)+"</strong></div>";
tip.style.left=left+"px";tip.style.top="12px";tip.classList.add("on");tip.setAttribute("aria-hidden","false");
}
function hideTip(){var tip=$("lthChipsTooltip");if(tip){tip.classList.remove("on");tip.setAttribute("aria-hidden","true")}}
async function refresh(force){
if(loading)return;
var days=Object.keys(state.rows).sort(),fresh=Date.now()-state.ts<TTL;
if(!force&&fresh&&days.length>=DAYS-5&&state.latest){render();if(Object.keys(hist).length<36)getJson(API+"/dates?weight=raw",12000).then(function(l){if(Array.isArray(l))loadHist(l.filter(isDay).sort())}).catch(function(){});return}
loading=true;render();
var fails=0,done=0,preOk=false;
// V26.3：先读服务器每天预先算好的结果（GitHub Actions 生成），只补缺少的日期
try{
var pre=window.__sgV28?await window.__sgV28.json("./data/lth-chips.json",!!force,8000):await getJson("data/lth-chips.json?d="+new Date().toISOString().slice(0,10),8000);
if(pre&&pre.v===1){preOk=true;
var dd=pre.daily||{};Object.keys(dd).forEach(function(d){if(isDay(d)&&!state.rows[d]&&dd[d]&&+dd[d].p>0)state.rows[d]={c:+dd[d].c,p:+dd[d].p}});
if(pre.latest&&isDay(pre.latest.day)&&Array.isArray(pre.latest.b)&&(!state.latest||state.latest.day<pre.latest.day))state.latest={day:pre.latest.day,b:pre.latest.b,w:+pre.latest.w||1000};
var mm=pre.monthly||{},changed=false;Object.keys(mm).forEach(function(m){var r=mm[m];if(r&&+r.p>0&&(!hist[m]||(r.day&&hist[m].day<r.day))){hist[m]={c:+r.c,p:+r.p,day:r.day};changed=true}});
if(changed){try{localStorage.setItem(HKEY,JSON.stringify({v:1,m:hist}))}catch(e){}}
state.ts=Date.now();write();render();
var latestAge=state.latest?(Date.now()-Date.parse(state.latest.day+"T00:00:00Z"))/864e5:99;
if(!force&&latestAge<=2&&Object.keys(state.rows).length>=DAYS-5&&Object.keys(hist).length>=120){loading=false;render();return}
}
}catch(e){}
try{
var list=await getJson(API+"/dates?weight=raw",12000).catch(function(){return null});
if(!Array.isArray(list)||!list.length)throw new Error("dates");
list=list.filter(isDay).sort();var wanted=list.slice(-DAYS),latestDay=wanted[wanted.length-1];
var prices=await priceMap();
// 最新分布（用于实时值）
if(force||!state.latest||state.latest.day!==latestDay){
var lj=await getJson(API+"/"+latestDay+Q,15000),lc=compact(lj);
if(lc){state.latest={day:latestDay,b:lc.b,w:lc.w};if(prices[latestDay]){var lm=measure(lc,prices[latestDay]);if(lm)state.rows[latestDay]={c:+lm.c.toFixed(4),p:prices[latestDay]}}}
}
var todo=wanted.filter(function(d){return !state.rows[d]&&prices[d]}).reverse();
// V27.10：预先算好的文件读不到（任务没跑 / 网络问题）时，手机只补最近 45 天，不再一次补满一年
if(!preOk&&todo.length>45)todo=todo.slice(0,45);
window.__lthChipsPre=preOk;
var next=0;
var worker=async function(){
while(next<todo.length&&fails<6){
var d=todo[next++];
try{var cb=compact(await getJson(API+"/"+d+Q,15000)),mm=measure(cb,prices[d]);if(mm){state.rows[d]={c:+mm.c.toFixed(4),p:prices[d]};fails=0}}
catch(e){fails++}
if(++done%12===0){write();render()}
}
};
var pool=[];for(var k=0;k<CONC;k++)pool.push(worker());await Promise.all(pool);
state.ts=Date.now();lastNote=fails>=6?"部分历史暂不可用":"live";write();
loadHist(list);
if(force&&typeof ntf==="function")ntf(fails>=6?"LTH 筹码集中度部分更新":"LTH 筹码集中度已更新");
}catch(e){
lastNote=Object.keys(state.rows).length?"缓存可用":"历史暂不可用";
if(force&&typeof ntf==="function")ntf("LTH 筹码集中度暂不可用 · 已保留当前数据");
}finally{loading=false;render()}
}
window.refreshLthChips=function(force){return refresh(!!force)};
window.initLthChips=function(){
var sec=$("lthchips");if(!sec||sec.dataset.ready)return;sec.dataset.ready="1";
read();if(Object.keys(state.rows).length){lastNote="cache";render()}
sec.querySelectorAll("[data-lthchips-range]").forEach(function(btn){btn.addEventListener("click",function(){range=+btn.dataset.lthchipsRange;sec.querySelectorAll("[data-lthchips-range]").forEach(function(x){var on=x===btn;x.classList.toggle("active",on);x.setAttribute("aria-pressed",on?"true":"false")});hideTip();draw()})});
var canvas=$("lthChipsChart");canvas.addEventListener("pointermove",tipAt,{passive:true});canvas.addEventListener("pointerdown",tipAt,{passive:true});canvas.addEventListener("pointerleave",hideTip,{passive:true});
if("ResizeObserver"in window){resizeObs=new ResizeObserver(function(){requestAnimationFrame(draw)});resizeObs.observe($("lthChipsChartShell"))}else window.addEventListener("resize",draw,{passive:true});
window.addEventListener("themechange",draw);
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible"&&sec.dataset.ready)refresh(false)});
// 实时价变化时只重算「当前集中度」
var orig=window.renderPriceSpark;if(typeof orig==="function")window.renderPriceSpark=function(){var r=orig.apply(this,arguments);try{if(state.latest)render()}catch(e){}return r};
refresh(false);
};
if(typeof markModuleHealth==="function")markModuleHealth(NAME,"进入模块后加载","warn",null);
if(typeof lazySection==="function")lazySection("lthchips",window.initLthChips);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V25.1.18：分析页折叠标题显示实时摘要；数据未就绪时保留原说明
var PH=/^(--|—|等待|数据缺失|暂不可用|加载|同步|计算|正在|waiting|loading|unavailable|syncing|calculating|checking|missing|updating)/i;
function txt(id){var e=document.getElementById(id);var t=e?String(e.textContent||"").trim():"";return t&&!PH.test(t)&&!/计算中|Calculating/i.test(t)?t:""}
var RULES={
value:function(){return txt("imSummary")},
zones:function(){var h=txt("ctHeadline"),n=txt("ctNow");return h&&!/计算|暂不可用|Calculating|Unavailable/i.test(h)?h+(n&&/\d/.test(n)?" · "+n:""):""},
cycle:function(){var p=txt("phaseName"),d=txt("phaseDays");return p&&!/识别|建立|Detecting|Building/i.test(p)?p+(d&&/\d/.test(d)?" · "+d:""):""},
trend:function(){var t=txt("decisionDistance"),p=txt("powerPositionText");var a=[];if(t&&/\d/.test(t))a.push("相对 200 日趋势 "+t);if(p&&/\d|上方|下方|中轴|above|below|middle/i.test(p))a.push("幂律"+p.split("·")[0].trim());return a.join(" · ")},
floor:function(){var s=txt("bitFloorState");return s?s.split("·")[0].trim():""},
miner:function(){var p=txt("puellMarket");return p&&/\d/.test(p)?"Puell "+p:""},
fund:function(){var v=txt("fgiValue"),st=txt("fgiState");return v&&/\d/.test(v)?"恐惧贪婪 "+v+(st?" · "+st:""):""},
cost:function(){var v=txt("costBasisSth"),g=txt("costBasisSthGap");return v&&/\d/.test(v)?"STH "+v+(g&&/\d/.test(g)?" · "+g:""):""},
state:function(){var v=txt("costDecisionTitle");return v&&!/正在核对|Checking/i.test(v)?v:""},
lth:function(){var c=txt("lthChipsNow"),p=txt("lthPsilValue");if(c&&/\d/.test(c))return"筹码集中度 "+c;return p&&/\d/.test(p)?"LTH_PSIL "+p:""},
holders:function(){var r=txt("holderDominantRange");return r&&!/^--/.test(r)?"主导迁移 "+r:""},
dist:function(){var v=txt("lossHeroValue"),l=txt("lossHeroLabel");return v&&/\d/.test(v)?(l?l.replace(/供应$/,""):"深度亏损")+" "+v:""}
};
var SRC={value:["imSummary"],zones:["ctHeadline","ctNow"],cycle:["phaseName","phaseDays"],trend:["decisionDistance","powerPositionText"],floor:["bitFloorState"],miner:["puellMarket"],fund:["fgiValue","fgiState"],cost:["costBasisSth","costBasisSthGap"],state:["costDecisionTitle"],lth:["lthChipsNow","lthPsilValue"],holders:["holderDominantRange"],dist:["lossHeroValue","lossHeroLabel"]};
function paint(key){
var el=document.querySelector('small[data-fold-live="'+key+'"]');if(!el)return;
if(el.closest(".chain-card")){el.textContent=el.dataset.foldDefault;el.classList.remove("live");return}
var v="";try{v=RULES[key]()}catch(e){}
el.textContent=v||el.dataset.foldDefault;el.classList.toggle("live",!!v);
}
Object.keys(SRC).forEach(function(key){
paint(key);
if(!("MutationObserver"in window))return;
var mo=new MutationObserver(function(){paint(key)});
SRC[key].forEach(function(id){var e=document.getElementById(id);if(e)mo.observe(e,{childList:true,characterData:true,subtree:true})});
});
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V25.1.23：周期底部 / 顶部探索
// 数据优先级：Bitview / BRK 公开序列 → Coin Metrics 社区接口（仅在 Bitview 未提供时）→ 本站按公开公式计算。
// 只清点经验阈值是否触发，不做预测；缺失的数据显示「暂不可用」，不估算填补。
var BV="https://bitview.space/api/series/bulk",URPD="https://bitview.space/api/urpd/all?agg=lin1000&weight=raw";
var CM="https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=CapMVRVCur,SplyCur,PriceUSD&frequency=1d&start_time=2010-08-01&page_size=10000";
var KEY="btc_cycle_signals_v4",TTL=6*3600*1000,DAYMS=864e5,SPAN="2010-07-18";
var state={hist:null,ts:0,src:{},loading:false,note:""},inited=false;
function $(id){return document.getElementById(id)}
function isDay(d){return /^\d{4}-\d{2}-\d{2}$/.test(String(d||""))}
function dts(d){var t=Date.parse(String(d)+"T00:00:00Z");return Number.isFinite(t)?t:null}
function fmtMoney(v){return v>0?"$"+Math.round(v).toLocaleString("en-US"):"--"}
function getJson(url,ms){
var ctl=typeof AbortController==="function"?new AbortController():null,timer=setTimeout(function(){if(ctl)ctl.abort()},ms||20000);
return fetch(url,{cache:"no-store",signal:ctl?ctl.signal:undefined}).then(function(r){if(!r.ok)throw new Error("HTTP "+r.status);return r.json()}).finally(function(){clearTimeout(timer)});
}
function bulk(series){
var u=new URL(BV);u.searchParams.set("index","day1");u.searchParams.set("series",series.join(","));u.searchParams.set("start",SPAN);
return getJson(u.toString(),25000).then(function(raw){
var d=pickSeries(raw,"date",0);if(!Array.isArray(d)||!d.length)throw new Error("no dates");
var out={date:d};
series.slice(1).forEach(function(n,i){var a=pickSeries(raw,n,i+1);if(!Array.isArray(a)||!a.some(function(v){return +v>0||+v<0}))throw new Error("missing "+n);out[n]=a});
return out;
});
}
function toMap(cols,name){var m={};cols.date.forEach(function(d,i){var v=+cols[name][i];if(isDay(d)&&Number.isFinite(v))m[d]=v});return m}
// ---------- 数据装载 ----------
async function load(){
var src={},maps={};
// 1. Bitview 已验证序列。每个序列单独请求：一次请求的数据点过多时，Bitview 会拒绝整个请求。
var CORE=["price","sth_realized_price","true_market_mean","lth_supply_in_loss_share","lth_sopr_1w","lth_coindays_destroyed_sum_1w"];
var got=await Promise.all(CORE.map(function(n){return bulk(["date",n]).then(function(c){maps[n]=toMap(c,n);return true}).catch(function(){return false})}));
src.core=got.some(Boolean)?"Bitview":null;
// 2. 已实现价格：Bitview → Coin Metrics（MVRV 反推）
var cm=null;
try{var rp=await bulk(["date","realized_price"]);maps.realized=toMap(rp,"realized_price");src.realized="Bitview"}
catch(e){
try{cm=await loadCM();maps.realized=cm.realized;src.realized="Coin Metrics";if(!maps.price){maps.price=cm.price;src.core=src.core||"Coin Metrics"}}catch(e2){}
}
// 3. 流通供应量（用于 MVRV-Z）：Bitview → Coin Metrics → 按出块进度估算
try{var sp=await bulk(["date","circulating_supply"]);maps.supply=toMap(sp,"circulating_supply");src.supply="Bitview"}
catch(e){
try{if(!cm)cm=await loadCM();maps.supply=cm.supply;src.supply="Coin Metrics"}
catch(e2){maps.supply=null;src.supply="按出块进度估算"}
}
// 盈利供应占比（百分数）历史
try{var ps=await bulk(["date","supply_in_profit_share"]);maps.profit=toMap(ps,"supply_in_profit_share");src.profit="Bitview"}catch(e){maps.profit=null}
// 4. Puell Multiple：Bitview → 本站按发行量公式计算
try{var pu=await bulk(["date","puell_multiple"]);maps.puell=toMap(pu,"puell_multiple");src.puell="Bitview"}
catch(e){maps.puell=null;src.puell="本站计算"}
// 价格兜底：本站日线
if(maps.price&&Object.keys(maps.price).length)src.price=src.price||"Bitview";
if(!maps.price||!Object.keys(maps.price).length){
maps.price={};
try{normalizedDaily().forEach(function(r){maps.price[new Date(r.time*1000).toISOString().slice(0,10)]=r.close})}catch(e){}
src.price="本站日线";
}
return {maps:maps,src:src};
}
async function loadCM(){
var j=await getJson(CM,25000),rows=Array.isArray(j&&j.data)?j.data:[],realized={},supply={},price={};
rows.forEach(function(r){
var d=String(r.time||"").slice(0,10),mv=+r.CapMVRVCur,s=+r.SplyCur,p=+r.PriceUSD;
if(!isDay(d))return;
if(p>0)price[d]=p;
if(p>0&&mv>0)realized[d]=p/mv;
if(s>0)supply[d]=s;
});
if(!Object.keys(realized).length)throw new Error("cm empty");
return {realized:realized,supply:supply,price:price};
}
// ---------- 计算 ----------
var HALVINGS=[["2009-01-03",0,50],["2012-11-28",210000,25],["2016-07-09",420000,12.5],["2020-05-11",630000,6.25],["2024-04-20",840000,3.125],["2028-04-15",1050000,1.5625]];
function subsidyOn(d){var s=50;for(var i=0;i<HALVINGS.length;i++)if(d>=HALVINGS[i][0])s=HALVINGS[i][2];return s}
function estSupply(d){
var t=dts(d),h=0;
for(var i=0;i<HALVINGS.length-1;i++){
var a=dts(HALVINGS[i][0]),b=dts(HALVINGS[i+1][0]);
if(t<=b||i===HALVINGS.length-2){h=HALVINGS[i][1]+(t-a)/(b-a)*(HALVINGS[i+1][1]-HALVINGS[i][1]);if(t>b)h=HALVINGS[i+1][1]+(t-b)/DAYMS*144;break}
}
var sup=0,left=Math.max(0,h);
for(var k=0;k<34&&left>0;k++){var n=Math.min(210000,left);sup+=n*50/Math.pow(2,k);left-=n}
return sup;
}
function pctile(arr,p){var a=arr.filter(function(v){return Number.isFinite(v)}).sort(function(x,y){return x-y});if(!a.length)return null;var i=(a.length-1)*p,lo=Math.floor(i),hi=Math.ceil(i);return a[lo]+(a[hi]-a[lo])*(i-lo)}
function episodes(days,flags){
var out=[],lastOn=-1e15;
for(var i=0;i<days.length;i++){if(!flags[i])continue;var t=dts(days[i]);if(t-lastOn>120*DAYMS)out.push(days[i].slice(0,7));lastOn=t}
return out;
}
function streak(flags){var n=0;for(var i=flags.length-1;i>=0&&flags[i];i--)n++;return n}
function build(loaded){
var M=loaded.maps,days=Object.keys(M.price||{}).filter(isDay).sort(),price=days.map(function(d){return M.price[d]});
var col=function(m){return days.map(function(d){return m&&Number.isFinite(m[d])?m[d]:null})};
var rp=col(M.realized),sth=col(M.sth_realized_price),tmm=col(M.true_market_mean),psil=col(M.lth_supply_in_loss_share),lsopr=col(M.lth_sopr_1w),lcdd=col(M.lth_coindays_destroyed_sum_1w);
var supply=days.map(function(d){return M.supply&&M.supply[d]>0?M.supply[d]:estSupply(d)});
// MVRV 与 MVRV-Z（扩展窗口标准差）
var mvrv=days.map(function(d,i){return rp[i]>0?price[i]/rp[i]:null}),z=[],n=0,mean=0,m2=0;
days.forEach(function(d,i){
var mc=price[i]*supply[i];if(!(mc>0)){z.push(null);return}
n++;var dl=mc-mean;mean+=dl/n;m2+=dl*(mc-mean);
var sd=n>30?Math.sqrt(m2/(n-1)):0;
z.push(rp[i]>0&&sd>0?(mc-rp[i]*supply[i])/sd:null);
});
// Puell：Bitview 优先，否则按每日发行价值 / 365 日均值计算
var puell;
if(M.puell)puell=col(M.puell);
else{
var iss=days.map(function(d,i){return price[i]*subsidyOn(d)*144}),sum=0;puell=[];
iss.forEach(function(v,i){sum+=v;if(i>=365)sum-=iss[i-365];puell.push(i>=364?v/(sum/365):null)});
}
// Pi Cycle：111 日均线 / (2 × 350 日均线)
var pi=[],s111=0,s350=0;
price.forEach(function(p,i){s111+=p;s350+=p;if(i>=111)s111-=price[i-111];if(i>=350)s350-=price[i-350];pi.push(i>=349?(s111/111)/(2*s350/350):null)});
// 幂律阻力
var res=days.map(function(d){try{return powerModelAt(dts(d)/1000).resistance}catch(e){return null}});
// AHR999（与首页同一模型与分界）
var ahrMap={};
try{focusAhrHistory(DAILY,typeof focusAhrModel==="string"?focusAhrModel:"refit").forEach(function(r){ahrMap[new Date(r.time*1000).toISOString().slice(0,10)]=r.value})}catch(e){}
var ahr=days.map(function(d){return Number.isFinite(ahrMap[d])?ahrMap[d]:null});
var profit=col(M.profit);if(pctile(profit,.99)>1.5)profit=profit.map(function(v){return v==null?null:v/100});
var psilTop=pctile(psil,.99);if(psilTop!=null&&psilTop>1.5)psil=psil.map(function(v){return v==null?null:v/100});
return {profit:profit,days:days,price:price,rp:rp,sth:sth,tmm:tmm,psil:psil,lsopr:lsopr,lcdd:lcdd,mvrv:mvrv,z:z,puell:puell,pi:pi,res:res,ahr:ahr,src:loaded.src,
psilP90:pctile(psil,.9),cddP95:pctile(lcdd,.95)};
}
function lastIdx(arr){for(var i=arr.length-1;i>=0;i--)if(arr[i]!=null&&Number.isFinite(arr[i]))return i;return -1}
function pctTxt(v){return(v>=0?"+":"−")+Math.abs(v).toFixed(1)+"%"}
// 统一产出一行信号
function sig(o){return o}
function evaluate(H){
var spot=+S.price>0?+S.price:null,B=[],T=[],D=H.days;
function seriesSignal(def){
var i=lastIdx(def.arr);
if(i<0)return {id:def.id,cat:def.cat,name:def.name,thr:def.thrText,state:"na",val:"暂不可用",dist:"数据未取得",close:0,desc:def.desc,hist:[],src:def.src,day:""};
var v=def.live!=null?def.live:def.arr[i],flags=D.map(function(_,k){var x=def.arr[k];return x!=null&&def.test(x,k)});
var on=def.test(v,i,true),close=Math.max(0,Math.min(1,def.close(v))),near=!on&&close>=.85;
return {id:def.id,cat:def.cat,name:def.name,thr:def.thrText,state:on?"on":near?"near":"off",val:def.fmt(v),dist:on?(streak(flags)>1?"已持续 "+streak(flags)+" 天":"已触发"):def.distText(v),close:close,desc:def.desc,hist:episodes(D,flags),src:def.src,day:D[i]};
}
var ip=lastIdx(H.price),p=spot||H.price[ip];
// ---- 底部 ----
B.push(seriesSignal({id:"mvrv",cat:"估值",name:"MVRV 跌破 1",thrText:"MVRV < 1",arr:H.mvrv,live:H.rp[lastIdx(H.rp)]>0&&spot?spot/H.rp[lastIdx(H.rp)]:null,
test:function(x){return x<1},close:function(x){return 1-(x-1)/1.5},fmt:function(x){return x.toFixed(2)},distText:function(x){return "现价需跌 "+Math.abs((1/x-1)*100).toFixed(1)+"%"},
desc:"现价低于全网平均持币成本（已实现价格），全网整体浮亏。历史上集中出现在熊市末段。与 NUPL < 0、MVRV-Z < 0 等价，因此只计一次。",src:H.src.realized||"--"}));
B.push(seriesSignal({id:"sth",cat:"成本",name:"跌破短期持有者成本",thrText:"现价 < STH 实现价格",arr:H.price.map(function(x,k){return H.sth[k]>0?x/H.sth[k]:null}),live:spot&&H.sth[lastIdx(H.sth)]>0?spot/H.sth[lastIdx(H.sth)]:null,
test:function(x){return x<1},close:function(x){return 1-(x-1)/.5},fmt:function(x){return fmtMoney(H.sth[lastIdx(H.sth)])},distText:function(x){return "现价需跌 "+Math.abs((1/x-1)*100).toFixed(1)+"%"},
desc:"现价跌破持币不足 150 天的短期持有者平均成本，新进资金整体浮亏。熊市里常持续数月，牛市回调也可能短暂触发。",src:H.src.core||"--"}));
B.push(seriesSignal({id:"tmm",cat:"成本",name:"跌破活跃市场成本",thrText:"现价 < True Market Mean",arr:H.price.map(function(x,k){return H.tmm[k]>0?x/H.tmm[k]:null}),live:spot&&H.tmm[lastIdx(H.tmm)]>0?spot/H.tmm[lastIdx(H.tmm)]:null,
test:function(x){return x<1},close:function(x){return 1-(x-1)/.5},fmt:function(x){return fmtMoney(H.tmm[lastIdx(H.tmm)])},distText:function(x){return "现价需跌 "+Math.abs((1/x-1)*100).toFixed(1)+"%"},
desc:"现价跌破活跃投资者的资本成本中枢（True Market Mean），比短期持有者成本更深一层。",src:H.src.core||"--"}));
B.push(seriesSignal({id:"psil",cat:"长期持有者",name:"长期筹码大面积浮亏",thrText:"LTH 亏损供应 ≥ 历史 90% 分位",arr:H.psil,
test:function(x){return H.psilP90!=null&&x>=H.psilP90},close:function(x){return H.psilP90?x/H.psilP90:0},fmt:function(x){return (x*100).toFixed(1)+"%"},distText:function(x){return "阈值 "+(H.psilP90*100).toFixed(1)+"%"},
desc:"长期持有者（≥150 天）中处于浮亏的供应占比进入历史前 10% 高位，耐心资金也普遍承压，常见于投降阶段。阈值按全历史分位计算，含事后信息。",src:H.src.core||"--"}));
B.push(seriesSignal({id:"lsopr",cat:"长期持有者",name:"长期持有者亏损卖出",thrText:"LTH SOPR（周）< 1",arr:H.lsopr,
test:function(x){return x<1},close:function(x){return 1-(x-1)/.5},fmt:function(x){return x.toFixed(3)},distText:function(x){return "高于 1 约 "+((x-1)*100).toFixed(1)+"%"},
desc:"长期持有者最近一周卖出的筹码整体亏损，说明连长期资金也在割肉离场。",src:H.src.core||"--"}));
B.push(seriesSignal({id:"puellLow",cat:"矿工",name:"矿工收入枯竭",thrText:"Puell Multiple < 0.5",arr:H.puell,
test:function(x){return x<.5},close:function(x){return 1-(x-.5)/1},fmt:function(x){return x.toFixed(2)},distText:function(x){return "需再降 "+((1-.5/x)*100).toFixed(0)+"%"},
desc:"矿工每日发行收入低于一年均值的一半，弱势矿工被迫出清。"+(H.src.puell==="本站计算"?"Bitview 未提供该序列时按「每日发行价值 ÷ 365 日均值」计算，不含手续费。":""),src:H.src.puell||"--"}));
B.push(seriesSignal({id:"ahrLow",cat:"估值",name:"AHR999 深度低估",thrText:"AHR999 < 0.45",arr:H.ahr,live:(function(){try{var s=focusAhrSnapshot(S.ahr,focusAhrModel);return s?s.value:null}catch(e){return null}})(),
test:function(x){return x<.45},close:function(x){return 1-(x-.45)/.75},fmt:function(x){return x.toFixed(3)},distText:function(x){return "现价需跌 "+((1-Math.sqrt(.45/x))*100).toFixed(1)+"%"},
desc:"AHR999 进入深度低估区，与首页使用同一模型和分界。",src:"本站计算"}));
(function(){
var f=null;try{if(bitviewFloorValid(bitviewFloorData))f=bitviewFloorData}catch(e){}
if(!f||!(p>0)){B.push({id:"bedrock",cat:"底价",name:"触及共识底价",thr:"现价 ≤ Bedrock p95",state:"na",val:"暂不可用",dist:"数据未取得",close:0,desc:"现价触及 Bitview 十模型共识底价的 95% 分位。",hist:[],src:"Bitview",day:""});return}
var lv=+f.levels.p95,on=p<=lv,gap=(lv/p-1)*100;
B.push({id:"bedrock",cat:"底价",name:"触及共识底价",thr:"现价 ≤ Bedrock p95",state:on?"on":gap>-10?"near":"off",val:fmtMoney(lv),dist:on?"已触发":"现价需跌 "+Math.abs(gap).toFixed(1)+"%",close:Math.max(0,Math.min(1,1+gap/40)),desc:"现价触及 Bitview 十模型共识底价的 95% 分位。底价模型只保存最新一天，因此不列历史触发。",hist:null,src:"Bitview",day:f.sourceDate||""});
})();
// ---- 顶部 ----
T.push(seriesSignal({id:"z",cat:"估值",name:"MVRV-Z 过热",thrText:"MVRV-Z > 7",arr:H.z,
test:function(x){return x>7},close:function(x){return x/7},fmt:function(x){return x.toFixed(2)},distText:function(x){return "距 7 还差 "+(7-x).toFixed(2)},
desc:"市值高于已实现市值的幅度超过历史波动的 7 倍，历史上对应主要周期顶部区域。"+(H.src.supply==="按出块进度估算"?"流通量按出块进度估算，误差约千分之几。":"")+"当前 MVRV "+(lastIdx(H.mvrv)>=0?H.mvrv[lastIdx(H.mvrv)].toFixed(2):"--")+"。",src:(H.src.realized||"--")+" · 本站计算"}));
T.push(seriesSignal({id:"ahrHigh",cat:"估值",name:"AHR999 高估风险",thrText:"AHR999 ≥ 5",arr:H.ahr,live:(function(){try{var s=focusAhrSnapshot(S.ahr,focusAhrModel);return s?s.value:null}catch(e){return null}})(),
test:function(x){return x>=5},close:function(x){return x/5},fmt:function(x){return x.toFixed(3)},distText:function(x){return "现价需涨 "+((Math.sqrt(5/x)-1)*100).toFixed(0)+"%"},
desc:"AHR999 进入高估风险区，与首页使用同一模型和分界。",src:"本站计算"}));
T.push(seriesSignal({id:"puellHigh",cat:"矿工",name:"矿工收入暴增",thrText:"Puell Multiple > 4",arr:H.puell,
test:function(x){return x>4},close:function(x){return x/4},fmt:function(x){return x.toFixed(2)},distText:function(x){return "需升至当前 "+(4/x).toFixed(1)+" 倍"},
desc:"矿工每日发行收入达到一年均值的 4 倍以上，历史上出现在牛市狂热期。",src:H.src.puell||"--"}));
T.push(seriesSignal({id:"pi",cat:"价格结构",name:"Pi Cycle 顶部交叉",thrText:"111 日均线 ≥ 2 × 350 日均线",arr:H.pi,
test:function(x){return x>=1},close:function(x){return x},fmt:function(x){return (x*100).toFixed(0)+"%"},distText:function(x){return "差距 "+((1-x)*100).toFixed(0)+"%"},
desc:"短期均线追上长期均线的两倍，代表涨速异常。曾在 2013、2017、2021 年 4 月附近触发，但 2021 年 11 月的高点没有触发。数值为 111 日均线占 2 × 350 日均线的比例。",src:H.src.price+" · 本站计算"}));
T.push(seriesSignal({id:"power",cat:"价格结构",name:"触及幂律阻力",thrText:"现价 ≥ 幂律阻力线",arr:H.price.map(function(x,k){return H.res[k]>0?x/H.res[k]:null}),live:(function(){try{return spot?spot/powerModelAt(Date.now()/1000).resistance:null}catch(e){return null}})(),
test:function(x){return x>=1},close:function(x){return x},fmt:function(x){try{return fmtMoney(powerModelAt(Date.now()/1000).resistance)}catch(e){return "--"}},distText:function(x){return "现价需涨 "+((1/x-1)*100).toFixed(0)+"%"},
desc:"现价触及长期幂律模型的阻力线（与分析页幂律走廊同一模型）。",src:"本站计算"}));
T.push(seriesSignal({id:"cdd",cat:"长期持有者",name:"老筹码集中卖出",thrText:"LTH 周 CDD ≥ 历史 95% 分位",arr:H.lcdd,
test:function(x){return H.cddP95!=null&&x>=H.cddP95},close:function(x){return H.cddP95?x/H.cddP95:0},fmt:function(x){return (x/1e6).toFixed(1)+"M"},distText:function(x){return "阈值 "+(H.cddP95/1e6).toFixed(1)+"M"},
desc:"长期持有者一周内销毁的币天数进入历史前 5% 高位，代表沉睡已久的老筹码集中移动，常见于牛市派发期。阈值按全历史分位计算，含事后信息。",src:H.src.core||"--"}));
if(H.profit&&lastIdx(H.profit)>=0){T.push(seriesSignal({id:"profit",cat:"长期持有者",name:"盈利筹码极端集中",thrText:"盈利供应 > 95%",arr:H.profit,
test:function(x){return x>.95},close:function(x){return x/.95},fmt:function(x){return (x*100).toFixed(1)+"%"},distText:function(x){return "距 95% 还差 "+((.95-x)*100).toFixed(1)+" 点"},
desc:"成本低于现价的流通供应占比超过 95%，几乎所有持币者都在盈利，市场整体获利丰厚。",src:"Bitview"}))}
else (function(){
var share=profitShare(p);
if(share==null){T.push({id:"profit",cat:"长期持有者",name:"盈利筹码极端集中",thr:"盈利供应 > 95%",state:"na",val:"暂不可用",dist:"数据未取得",close:0,desc:"超过 95% 的流通筹码处于盈利。",hist:null,src:"Bitview URPD",day:""});return}
var on=share>.95;
T.push({id:"profit",cat:"长期持有者",name:"盈利筹码极端集中",thr:"盈利供应 > 95%",state:on?"on":share>.9?"near":"off",val:(share*100).toFixed(1)+"%",dist:on?"已触发":"距 95% 还差 "+((.95-share)*100).toFixed(1)+" 点",close:share/.95,desc:"按 Bitview 全网筹码分布（URPD）计算成本低于现价的供应占比。超过 95% 说明几乎所有持币者都在盈利，市场整体获利丰厚。筹码分布只取最新一天，因此不列历史触发。",hist:null,src:"Bitview URPD",day:urpdDay||""});
})();
var ORD={bottom:["估值","成本","底价","长期持有者","矿工"],top:["估值","价格结构","长期持有者","矿工"]};
var sortBy=function(list,ord){return list.map(function(x,i){return[x,i]}).sort(function(a,b){return(ord.indexOf(a[0].cat)-ord.indexOf(b[0].cat))||(a[1]-b[1])}).map(function(x){return x[0]})};
return {bottom:sortBy(B,ORD.bottom),top:sortBy(T,ORD.top)};
}
// 盈利供应占比：读筹码分布模块已缓存的 URPD，没有则单独请求一次
var urpdCache=null,urpdDay="";
function profitShare(p){
if(!(p>0))return null;
var b=urpdCache;
if(!b){try{var c=JSON.parse(localStorage.getItem("btc_dist_v1")||"null");if(c&&Array.isArray(c.data)){b=c.data;urpdDay=c.day||""}}catch(e){}}
if(!b||!b.length)return null;
var rows=b.map(function(x){return[+x.price_floor,+x.supply]}).filter(function(x){return x[0]>=0&&x[1]>0}).sort(function(a,c){return a[0]-c[0]});
var w=0;for(var i=1;i<rows.length;i++){var d=rows[i][0]-rows[i-1][0];if(d>0&&(!w||d<w))w=d}w=w||1000;
var tot=0,prof=0;rows.forEach(function(r){tot+=r[1];var f=Math.max(0,Math.min(1,(p-r[0])/w));prof+=r[1]*f});
return tot>0?prof/tot:null;
}
async function ensureUrpd(){
try{var c=JSON.parse(localStorage.getItem("btc_dist_v1")||"null");if(c&&Array.isArray(c.data)&&c.data.length&&Date.now()-(+c.ts||0)<TTL){urpdCache=c.data;urpdDay=c.day||"";return}}catch(e){}
try{var j=await getJson(URPD,15000);if(j&&Array.isArray(j.buckets)&&j.buckets.length){urpdCache=j.buckets;urpdDay=j.date||""}}catch(e){}
}
// ---------- 渲染 ----------
function esc2(t){return typeof esc==="function"?esc(t):String(t)}
function renderKind(kind,list){
var P=kind==="bottom"?"csBottom":"csTop",on=list.filter(function(x){return x.state==="on"}).length,near=list.filter(function(x){return x.state==="near"}).length,na=list.filter(function(x){return x.state==="na"}).length,valid=list.length-na;
var count=$(P+"Count");count.textContent=on+" / "+valid;count.classList.toggle("on",on>0);
$(P+"CountSub").textContent=(kind==="bottom"?"个底部信号已触发":"个顶部信号已触发")+(near?" · "+near+" 个接近":"")+(na?" · "+na+" 个暂缺数据":"");
$(P+"Heat").innerHTML=list.map(function(x){return '<i class="'+x.state+'"></i>'}).join("");
var html="",lastCat="";
list.forEach(function(x){
if(x.cat!==lastCat){html+='<div class="cs-group">'+esc2(x.cat)+'</div>';lastCat=x.cat}
var hist=x.hist==null?"":'<p class="cs-hist">历史触发：'+(x.hist.length?x.hist.map(function(h){return "<b>"+h+"</b>"}).join(" · "):"在可得数据范围内未触发")+'</p>';
html+='<details class="cs-row" data-id="'+x.id+'" data-state="'+x.state+'"><summary><span class="cs-dot"></span><span class="cs-main"><b>'+esc2(x.name)+'</b><small>'+esc2(x.thr)+'</small></span><span class="cs-val"><b>'+esc2(x.val)+'</b><small>'+esc2(x.dist)+'</small></span></summary>'+
'<div class="cs-body"><div class="cs-bar"><i style="width:'+(Math.max(.03,Math.min(1,x.close))*100).toFixed(0)+'%"></i></div><p>'+esc2(x.desc)+'</p>'+hist+'<p class="cs-src">来源 · '+esc2(x.src)+(x.day?' · 数据日 '+esc2(x.day):'')+'</p></div></details>';
});
var keep={};document.querySelectorAll("#"+P+"List details[open]").forEach(function(d){keep[d.dataset.id]=1});
$(P+"List").innerHTML=html||'<p class="cs-empty">暂无可用数据</p>';
document.querySelectorAll("#"+P+"List details[data-id]").forEach(function(d){if(keep[d.dataset.id])d.open=true});
var live=document.querySelector('small[data-fold-live="'+(kind==="bottom"?"cbottom":"ctop")+'"]');
if(live&&valid){live.textContent=on+" / "+valid+" 已触发"+(near?" · "+near+" 个接近":"");live.classList.add("live")}
}
function badge(day,kind){
var ok=state.hist&&state.hist.days.length,last=ok?state.hist.days[state.hist.days.length-1]:null,age=last?Math.floor((Date.now()-dts(last))/DAYMS):999;
["freshCycleBottom","freshCycleTop"].forEach(function(id){var e=$(id);if(!e)return;
if(state.loading&&!ok){e.textContent="同步中";e.className="fresh-badge warn";return}
if(!ok){e.textContent=state.note||"暂不可用";e.className="fresh-badge bad";return}
e.textContent=(age>3?"滞后 · ":"数据日 · ")+last.slice(5);e.className="fresh-badge "+(age>3?"warn":"good");
});
}
function render(){
if(!state.hist){badge();return}
var r;try{r=evaluate(state.hist)}catch(e){state.note="计算失败";badge();return}
renderKind("bottom",r.bottom);renderKind("top",r.top);badge();
}
// ---------- 刷新与缓存 ----------
function saveCache(){
// 只缓存计算所需的列，数值四舍五入，控制体积
try{
var H=state.hist,r=function(a,k){return a.map(function(v){return v==null?null:+v.toPrecision(k)})};
localStorage.setItem(KEY,JSON.stringify({v:4,ts:state.ts,src:H.src,days:H.days,price:r(H.price,7),rp:r(H.rp,7),sth:r(H.sth,7),tmm:r(H.tmm,7),psil:r(H.psil,5),profit:r(H.profit||[],4),lsopr:r(H.lsopr,5),lcdd:r(H.lcdd,5),z:r(H.z,4),puell:r(H.puell,4),pi:r(H.pi,4),res:r(H.res,6),psilP90:H.psilP90,cddP95:H.cddP95}));
}catch(e){}
}
function readCache(){
try{var c=JSON.parse(localStorage.getItem(KEY)||"null");if(!c||c.v!==4||!Array.isArray(c.days)||!c.days.length)return false;
c.mvrv=c.price.map(function(p,i){return c.rp[i]>0?p/c.rp[i]:null});
var ahrMap={};try{focusAhrHistory(DAILY,focusAhrModel).forEach(function(r){ahrMap[new Date(r.time*1000).toISOString().slice(0,10)]=r.value})}catch(e){}
c.ahr=c.days.map(function(d){return Number.isFinite(ahrMap[d])?ahrMap[d]:null});
state.hist=c;state.ts=+c.ts||0;return true}catch(e){return false}
}
async function refresh(force){
if(state.loading)return;
if(!force&&state.hist&&Date.now()-state.ts<TTL){render();return}
state.loading=true;badge();
try{
var loaded=await load();await ensureUrpd();
var H=build(loaded);
if(!H.days.length)throw new Error("no data");
state.hist=H;state.ts=Date.now();state.note="";saveCache();
if(force&&typeof ntf==="function")ntf("周期底部 / 顶部探索已更新");
}catch(e){
state.note=state.hist?"更新失败，保留已有数据":"暂不可用";
if(force&&typeof ntf==="function")ntf("周期信号暂不可用 · 已保留当前数据");
}finally{state.loading=false;render()}
}
window.refreshCycleSignals=function(force){return refresh(!!force)};
function init(){
if(inited)return;inited=true;
readCache();ensureUrpd().then(render);render();refresh(false);
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")refresh(false)});
var orig=window.renderPriceSpark,tick=0;if(typeof orig==="function")window.renderPriceSpark=function(){var r=orig.apply(this,arguments);if(state.hist&&!tick){tick=setTimeout(function(){tick=0;var sec=$("cycleBottom");if(sec&&sec.offsetParent!==null||$("cycleTop")&&$("cycleTop").offsetParent!==null)try{render()}catch(e){}},1500)}return r};
}
if(typeof lazySection==="function"){lazySection("cycleBottom",init);lazySection("cycleTop",init)}
})();

;/*EXT_SEP*/
(function(){
"use strict";
// 预测市场：让 % 紧跟在数字后面
var ctx=null;
function place(force){if(document.visibilityState==="hidden")return;["spb","spu"].forEach(function(id){
var i=document.getElementById(id);if(!i||i.offsetParent===null)return;var w=i.parentNode,u=w&&w.querySelector(".prob-unit");if(!u)return;
var v=String(i.value||"");if(!v){u.style.display="none";i._sgPV="";return}
var iw=i.offsetWidth;if(!force&&i._sgPV===v&&i._sgPW===iw)return;
i._sgPV=v;i._sgPW=iw;
var cs=getComputedStyle(i);
// V26.9.3：用页面里的隐藏文字测宽（字体、字距、等宽数字都与输入框一致），iPhone 上 % 不再压住数字
if(!ctx){ctx=document.createElement("span");ctx.setAttribute("aria-hidden","true");ctx.style.cssText="position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre";document.body.appendChild(ctx)}
["fontFamily","fontSize","fontWeight","fontStyle","letterSpacing","fontVariantNumeric","fontFeatureSettings","fontStretch"].forEach(function(k){ctx.style[k]=cs[k]});
ctx.textContent=v;
var x=(parseFloat(cs.paddingLeft)||0)+(parseFloat(cs.borderLeftWidth)||0)+ctx.getBoundingClientRect().width+4;
u.style.display="";u.style.left=x+"px";u.style.fontSize=Math.round(parseFloat(cs.fontSize)*.5)+"px";
})}
["spb","spu"].forEach(function(id){var i=document.getElementById(id);if(i)i.addEventListener("input",function(){place(true)})});
var orig=window.sig;if(typeof orig==="function")window.sig=function(){var r=orig.apply(this,arguments);try{place(false)}catch(e){}return r};
setInterval(function(){if(document.visibilityState==="visible")place(false)},2000);place(true);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// AHR999 当前值在历史日线样本中的精确分位（只读刻度与定位指针，动态精度防止四舍五入误导）
var cache={key:"",vals:null,first:0};
function history(model){
var raw=typeof DAILY==="undefined"?null:DAILY,last=raw&&raw.length?raw[raw.length-1]:null,key=model+"|"+(raw?raw.length:0)+"|"+(last?last[0]:0);
if(cache.key===key)return cache;
var rows=[];try{rows=focusAhrHistory(raw,model)}catch(e){}
cache={key:key,vals:rows.map(function(r){return r.value}).sort(function(a,b){return a-b}),first:rows.length?rows[0].time:0};
return cache;
}
function color(p){return p<25?"var(--market-positive)":p<=50?"var(--sg-zone-val)":p<75?"var(--market-caution)":"var(--market-negative)"}
function fmtPct(x,cnt,tot){
if(cnt<=0)return "0.00%";
if(cnt>=tot)return "100.0%";
if(x<1||x>99)return Math.min(99.99,Math.max(0.01,x)).toFixed(2)+"%";
if(Math.abs(x-50)<0.5)return x.toFixed(2)+"%";
return x.toFixed(1)+"%";
}
function paint(){
var box=document.getElementById("ahrPct");if(!box)return;
var en=window.BTC_LANG==="en";
var model=typeof focusAhrModel==="string"?focusAhrModel:"refit",snap=null;
try{snap=focusAhrSnapshot(S.ahr,model)}catch(e){}
var h=history(model);
if(!snap||!(snap.value>0)||!h.vals||h.vals.length<365){box.hidden=true;return}
var n=h.vals.length,v=snap.value;
// le: count of days <= v; lt: count of days < v
var lo=0,hi=n;while(lo<hi){var m=(lo+hi)>>1;if(h.vals[m]<=v)lo=m+1;else hi=m}
var le=lo;
var lo2=0,hi2=n;while(lo2<hi2){var m2=(lo2+hi2)>>1;if(h.vals[m2]<v)lo2=m2+1;else hi2=m2}
var lt=lo2,gt=n-le;
var p=Math.max(0,Math.min(100,le/n*100));
box.hidden=false;box.style.setProperty("--pct-color",color(p));
document.getElementById("ahrPctVal").textContent=fmtPct(p,le,n);
var fill=document.getElementById("ahrPctFill");if(fill)fill.style.width=p.toFixed(2)+"%";
var knob=document.getElementById("ahrPctKnob");if(knob)knob.style.left=p.toFixed(2)+"%";
var year=h.first?new Date(h.first*1000).getUTCFullYear():"";
var note="";
if(le===0){
note=en?"Lower than 100% of historical trading days.":"低于历史全部交易日。";
}else if(lt===n){
note=en?"Higher than 100% of historical trading days.":"高于历史全部交易日。";
}else if(p<=50){
var cheaper=fmtPct(gt/n*100,gt,n);
note=en?("Lower than "+cheaper+" of historical trading days."):("低于历史 "+cheaper+" 的交易日");
}else{
var pricier=fmtPct(lt/n*100,lt,n);
note=en?("Higher than "+pricier+" of historical trading days."):("高于历史 "+pricier+" 的交易日");
}
document.getElementById("ahrPctNote").textContent=note;
var mEl=document.getElementById("ahrPctMethod");
if(mEl){
mEl.textContent=en
?("Historical percentile is based on "+n.toLocaleString("en-US")+" daily closes since "+year+". Historical statistics do not represent future probabilities.")
:("历史分位基于 "+year+" 年以来 "+n.toLocaleString("en-US")+" 个日线收盘样本统计，历史统计不代表未来概率。");
}
}
["renderFocusAhr","renderFocusAhrChart","setFocusAhrModel"].forEach(function(n){
var orig=window[n];if(typeof orig!=="function")return;
window[n]=function(){var r=orig.apply(this,arguments);try{paint()}catch(e){}return r};
});
window.addEventListener("themechange",function(){try{paint()}catch(e){}});
try{paint()}catch(e){}
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.0.11：长期持有者 NUPL 历史图表。数据：Bitview lth_nupl + price（2011 年起），本机缓存 6 小时。
var KEY="btc_bitview_lth_nupl_v1",TTL=6*3600*1000,data=null,range=0,loading=false,hover=-1,inited=false;
function $(id){return document.getElementById(id)}
function css(n,f){var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}
function col(raw,name,idx){try{return pickSeries(raw,name,idx)}catch(e){return null}}
async function series(name){
var raw=await tryFetch(bitviewBulkUrl(["date",name],"2011-01-01"),15000),d=col(raw,"date",0),v=col(raw,name,1);
if(!Array.isArray(d)||!Array.isArray(v))throw new Error("no "+name);
var m={};for(var i=0;i<Math.min(d.length,v.length);i++){var x=+v[i];if(/^\d{4}-\d{2}-\d{2}$/.test(String(d[i]))&&Number.isFinite(x))m[d[i]]=x}
return m;
}
async function load(force){
if(loading)return;var c=null;try{c=JSON.parse(localStorage.getItem(KEY)||"null")}catch(e){}
if(c&&Array.isArray(c.rows)&&c.rows.length){data=c.rows;draw();try{window.__lthNuplRows=data;document.dispatchEvent(new CustomEvent("nupl:data"))}catch(e){}}
if(!force&&c&&Date.now()-c.ts<TTL)return;
loading=true;
try{
var res=await Promise.all([series("lth_nupl"),series("price")]),n=res[0],p=res[1];
var rows=Object.keys(n).filter(function(d){return p[d]>0&&n[d]>-1&&n[d]<1}).sort().map(function(d){return[d,+n[d].toFixed(4),+p[d].toPrecision(7)]});
if(rows.length>100){data=rows;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),rows:rows}))}catch(e){}}
try{window.__lthNuplRows=data;document.dispatchEvent(new CustomEvent("nupl:data"))}catch(e){}
}catch(e){if(!data){var em=$("nuplEmpty");if(em)em.textContent="历史暂不可用。点按「更新」重试。"}}
finally{loading=false;draw()}
}
function view(){if(!data)return[];if(!range)return data;var cut=new Date(Date.now()-range*864e5).toISOString().slice(0,10);return data.filter(function(r){return r[0]>=cut})}
function draw(){
try{if(data&&window.__nuplRows!==data){window.__nuplRows=data;if(window.paintNuplBT)window.paintNuplBT()}}catch(e){}
var cv=$("nuplChart"),shell=$("nuplShell"),em=$("nuplEmpty");if(!cv||!shell)return;
var rows=view();if(rows.length<2){if(em)em.hidden=false;return}if(em)em.hidden=true;
var w=Math.max(260,shell.clientWidth),h=Math.max(200,shell.clientHeight),dpr=Math.min(2,window.devicePixelRatio||1);
cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);var ctx=cv.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
var L=40,R=52,T=10,B=24,PW=w-L-R,PH=h-T-B;
var vals=rows.map(function(r){return r[1]}),lo=Math.min(-.3,Math.floor(Math.min.apply(null,vals)*10)/10),hi=Math.max(.6,Math.ceil(Math.max.apply(null,vals)*10)/10);
var pr=rows.map(function(r){return r[2]}),plo=Math.log10(Math.min.apply(null,pr)),phi=Math.log10(Math.max.apply(null,pr));if(phi-plo<.2){plo-=.1;phi+=.1}
var X=function(i){return L+i/(rows.length-1)*PW},Y=function(v){return T+(1-(v-lo)/(hi-lo))*PH},YP=function(p){return T+(1-(Math.log10(p)-plo)/(phi-plo))*PH};
var tert=css("--text-tertiary","#8a8a93"),grid=css("--border-subtle","rgba(0,0,0,.08)");
ctx.font="11px -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif";ctx.textBaseline="middle";
// 左轴网格
var step=(hi-lo)>1.2?.4:.2;ctx.lineWidth=1;
for(var v=Math.ceil(lo/step)*step;v<=hi+1e-9;v+=step){var y=Math.round(Y(v))+.5;ctx.strokeStyle=grid;ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(L,y);ctx.lineTo(w-R,y);ctx.stroke();ctx.fillStyle=tert;ctx.textAlign="right";ctx.fillText(v.toFixed(1).replace("-","−"),L-6,y)}
// 分界线：0 盈亏线、0.5 利润丰厚
[[0,css("--text-secondary","#666"),.55],[.5,css("--market-positive","#0a9d58"),.6],[-.3,css("--market-negative","#dc4b32"),.6]].forEach(function(t){if(t[0]<lo||t[0]>hi)return;var y=Math.round(Y(t[0]))+.5;ctx.globalAlpha=t[2];ctx.strokeStyle=t[1];ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(L,y);ctx.lineTo(w-R,y);ctx.stroke();ctx.globalAlpha=1});ctx.setLineDash([]);
// 右轴价格刻度
ctx.textAlign="left";var lastY=1e9,fmtP=function(p){return p>=1e3?"$"+(+(p/1e3).toPrecision(3))+"K":"$"+(+p.toPrecision(2))};
for(var k=Math.floor(plo);k<=Math.ceil(phi);k++){[1,3].forEach(function(m){var p=m*Math.pow(10,k),lp=Math.log10(p);if(lp<plo||lp>phi)return;var y=YP(p);if(Math.abs(lastY-y)<14)return;lastY=y;ctx.fillStyle=tert;ctx.fillText(fmtP(p),w-R+6,y)})}
// 价格线
ctx.strokeStyle="rgba(142,142,150,.75)";ctx.lineWidth=1.2;ctx.beginPath();rows.forEach(function(r,i){var x=X(i),y=YP(r[2]);i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.stroke();
// NUPL 线
ctx.strokeStyle="#e8973a";ctx.lineWidth=1.75;ctx.lineJoin="round";ctx.beginPath();rows.forEach(function(r,i){var x=X(i),y=Y(r[1]);i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.stroke();
// 横轴年份
ctx.fillStyle=tert;ctx.textBaseline="alphabetic";[0,.5,1].forEach(function(f){var i=Math.round(f*(rows.length-1));ctx.textAlign=f===0?"left":f===1?"right":"center";ctx.fillText(range&&range<=365?rows[i][0].slice(0,7):rows[i][0].slice(0,4),X(i),h-6)});
// 按住查看
var tip=$("nuplTip");
if(hover>=0&&hover<rows.length){var r=rows[hover],x=X(hover);ctx.strokeStyle=css("--text-primary","#111");ctx.globalAlpha=.35;ctx.beginPath();ctx.moveTo(x,T);ctx.lineTo(x,T+PH);ctx.stroke();ctx.globalAlpha=1;
ctx.fillStyle="#e8973a";ctx.beginPath();ctx.arc(x,Y(r[1]),3.5,0,Math.PI*2);ctx.fill();
tip.innerHTML=r[0]+"<b>NUPL "+r[1].toFixed(3)+"</b>BTC $"+Math.round(r[2]).toLocaleString("en-US");tip.classList.add("on");tip.style.left=Math.max(4,Math.min(w-128,x-60))+"px"}
else if(tip)tip.classList.remove("on");
cv._rows=rows;cv._geom={L:L,PW:PW};
}
function bind(){
var sec=$("lthNupl");if(!sec)return;
sec.querySelectorAll("[data-nupl-range]").forEach(function(b){b.addEventListener("click",function(){range=+b.dataset.nuplRange;sec.querySelectorAll("[data-nupl-range]").forEach(function(x){var on=x===b;x.classList.toggle("active",on);x.setAttribute("aria-pressed",on?"true":"false")});hover=-1;draw()})});
var cv=$("nuplChart");
var move=function(e){var g=cv._geom,rows=cv._rows;if(!g||!rows)return;var rect=cv.getBoundingClientRect(),f=(e.clientX-rect.left-g.L)/g.PW;hover=Math.max(0,Math.min(rows.length-1,Math.round(f*(rows.length-1))));draw()};
cv.addEventListener("pointerdown",move);cv.addEventListener("pointermove",function(e){if(e.pointerType==="mouse"||e.buttons)move(e)});
["pointerup","pointerleave","pointercancel"].forEach(function(t){cv.addEventListener(t,function(){hover=-1;draw()})});
var rt=0;window.addEventListener("resize",function(){clearTimeout(rt);rt=setTimeout(draw,120)},{passive:true});
window.addEventListener("themechange",draw);
}
function init(){if(inited)return;inited=true;bind();load(false)}
window.refreshLthNuplChart=function(){return load(true)};
// 「长期持有者」模块标题栏的「更新」同时更新本图表
if(typeof window.refreshLthPsil==="function"){var _rp=window.refreshLthPsil;window.refreshLthPsil=function(){var r=_rp.apply(this,arguments);if(arguments[0])load(true);return r}}
if(typeof lazySection==="function")lazySection("lthNupl",init);else init();
document.addEventListener("toggle",function(e){if(e.target&&e.target.open&&e.target.querySelector&&e.target.querySelector("#lthNupl"))setTimeout(draw,60)},true);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// 首页独立卡片：比特币减半周期、实时区块 3D 等距可视化与轻量化 iOS Bottom Sheet
var STEP=210000,BLK_CACHE="btc_halving_blocks_v1";
var KNOWN_STARTS={0:"2009-01-03",1:"2012-11-28",2:"2016-07-09",3:"2020-05-11",4:"2024-04-20"};
var blocks=[],coreTip=0,pollTimer=0,secTimer=0,animTimer=0;
var syncState="init",lastSyncTs=0,hasRenderedLive=false,lastRenderedTip={height:0,id:""};
var activeSheet={type:"",blockHeight:0,blockHash:""};
var detailCache={};
function $(id){return document.getElementById(id)}
function isEn(){return window.BTC_LANG==="en"}
function escHtml(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}
function prefersReducedMotion(){
try{return !!(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)}catch(e){return false}
}
function fmtNum(n){return isFinite(n)?Math.round(n).toLocaleString("en-US"):"--"}
function fmtBtc(v,maxDec){
if(!isFinite(v))return "--";
var s=v.toFixed(maxDec==null?4:maxDec).replace(/\.?0+$/,"");
return s===""?"0":s;
}
function subsidyForEpoch(ep){
if(!(ep>=0)||ep>32)return 0;
return 50/Math.pow(2,ep);
}
function eraInfo(tip){
var h=tip>0?tip:840000;
var epoch=Math.max(1,Math.floor(h/STEP));
var start=epoch*STEP;
var target=(epoch+1)*STEP;
return {
epoch:epoch,
start:start,
target:target,
curSub:subsidyForEpoch(epoch),
nxtSub:subsidyForEpoch(epoch+1),
startDate:KNOWN_STARTS[epoch]||""
};
}
function normalizeBlock(b){
if(!b||!(+b.height>0))return null;
var ex=b.extras&&typeof b.extras==="object"?b.extras:{};
var poolName=(ex.pool&&ex.pool.name)?String(ex.pool.name):(b.poolName?String(b.poolName):"");
var totalFees=isFinite(+ex.totalFees)?+ex.totalFees:(isFinite(+b.totalFees)?+b.totalFees:null);
var reward=isFinite(+ex.reward)?+ex.reward:(isFinite(+b.reward)?+b.reward:null);
return {
height:+b.height,
id:b.id?String(b.id):"",
timestamp:isFinite(+b.timestamp)?+b.timestamp:0,
tx_count:isFinite(+b.tx_count)?+b.tx_count:null,
size:isFinite(+b.size)?+b.size:null,
weight:isFinite(+b.weight)?+b.weight:null,
poolName:poolName,
totalFees:totalFees,
reward:reward
};
}
try{
var cached=JSON.parse(localStorage.getItem(BLK_CACHE)||"null");
if(cached&&Array.isArray(cached.blocks)&&cached.blocks.length){
blocks=cached.blocks.map(normalizeBlock).filter(Boolean);
if(isFinite(+cached.ts)&&+cached.ts>0)lastSyncTs=+cached.ts;
}
}catch(e){}
function tipFromState(){
if(coreTip>0)return coreTip;
var inp=$("shv"),days=inp?+inp.value:0,saved=(typeof S!=="undefined"&&S&&S.sigs)?+S.sigs.hb||0:0;
var approx=Math.round(days*144),rem=saved>0&&Math.abs(saved-approx)<=144?saved:approx;
return rem>0?Math.max(0,1050000-rem):0;
}
function elapsedSeconds(ts){
if(!(ts>0))return -1;
var diff=Math.floor(Date.now()/1000-ts);
return diff>=0&&isFinite(diff)?diff:0;
}
function fmtRelativeTime(ts,en){
var sec=elapsedSeconds(ts);
if(sec<0)return en?"Waiting for sync":"等待同步";
var m=Math.floor(sec/60);
if(m<1)return en?"Just mined":"刚刚出块";
if(m<60)return en?(m+"m ago"):(m+" 分钟前出块");
var h=Math.floor(m/60),rm=m%60;
if(en)return rm>0?(h+"h "+rm+"m ago"):(h+"h ago");
return rm>0?(h+" 小时 "+rm+" 分前出块"):(h+" 小时前出块");
}
function fmtHms(sec){
if(!(sec>=0)||!isFinite(sec))return "--:--:--";
var h=Math.floor(sec/3600),m=Math.floor((sec%3600)/60),s=Math.floor(sec%60);
return String(h).padStart(2,"0")+":"+String(m).padStart(2,"0")+":"+String(s).padStart(2,"0");
}
function fmtLocalDateTime(ts){
if(!(ts>0))return "";
var d=new Date(ts*1000);
if(isNaN(d.getTime()))return "";
return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")+" "+
String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")+":"+String(d.getSeconds()).padStart(2,"0");
}
// Native inline isometric 3D SVG cubes (unique IDs, identical geometry, calibrated Light/Dark tokens)
function cubeSvg(kind){
if(kind==="pending"){
return '<svg viewBox="0 0 64 68" fill="none" aria-hidden="true">'+
'<polygon class="sg-pend-fill" points="32,6 56,19 56,47 32,60 8,47 8,19" fill="var(--sg-cube-pend-fill)"/>'+
'<path d="M32 32V60M32 32L8 19M32 32L56 19" stroke="var(--sg-cube-pend-axis)" stroke-width="1.15" stroke-dasharray="3 3" stroke-linecap="round"/>'+
'<polygon points="32,6 56,19 56,47 32,60 8,47 8,19" fill="none" stroke="var(--sg-cube-pend-stroke)" stroke-width="1.4" stroke-dasharray="4 3" stroke-linejoin="round"/>'+
'</svg>';
}
if(kind==="latest"){
return '<svg viewBox="0 0 64 68" fill="none" aria-hidden="true">'+
'<polygon points="32,6 56,19 32,32 8,19" fill="var(--sg-cube-now-top)"/>'+
'<polygon points="8,19 32,32 32,60 8,47" fill="var(--sg-cube-now-left)"/>'+
'<polygon points="56,19 32,32 32,60 56,47" fill="var(--sg-cube-now-right)"/>'+
'<path d="M16 14.67L40 27.67M24 10.33L48 23.33M48 14.67L24 27.67M40 10.33L16 23.33" stroke="var(--sg-cube-now-grid)" stroke-width=".7" stroke-linecap="round"/>'+
'<path d="M16 23.33V51.33M24 27.67V55.67M8 28.33L32 41.33M8 37.67L32 50.67" stroke="var(--sg-cube-now-grid)" stroke-width=".65" stroke-linecap="round"/>'+
'<path d="M40 27.67V55.67M48 23.33V51.33M56 28.33L32 41.33M56 37.67L32 50.67" stroke="var(--sg-cube-now-grid)" stroke-width=".65" stroke-linecap="round"/>'+
'<path d="M32 6L56 19V47L32 60L8 47V19Z" stroke="rgba(255,255,255,.16)" stroke-width=".8" stroke-linejoin="round"/>'+
'</svg>';
}
return '<svg viewBox="0 0 64 68" fill="none" aria-hidden="true">'+
'<polygon points="32,6 56,19 32,32 8,19" fill="var(--sg-cube-prev-top)"/>'+
'<polygon points="8,19 32,32 32,60 8,47" fill="var(--sg-cube-prev-left)"/>'+
'<polygon points="56,19 32,32 32,60 56,47" fill="var(--sg-cube-prev-right)"/>'+
'<path d="M32 6L56 19V47L32 60L8 47V19Z" stroke="var(--sg-cube-prev-edge)" stroke-width=".8" stroke-linejoin="round"/>'+
'</svg>';
}
function applyStaticCopy(){
var en=isEn();
var map={
hhTitle:en?"Bitcoin Halving Cycle":"比特币减半周期",
hhDaysLabel:en?"Est. time to next halving":"预计距离下次减半",
hhDaysUnit:en?"days":"天",
hhRemPre:en?"":"剩余",
hhRemPost:en?"blocks left":"区块",
hhSubLabel:en?"Block Subsidy":"区块补贴",
hhLiveTitle:en?"Live Blocks":"实时区块",
hhSyncHint:en?"Tap block for details":"点击区块查看详情",
teTitle:en?"Tribute to AHR999":"致敬 AHR999",
teSub:en?"Formula · History · Origin of the Name":"指标公式 · 历史轨迹 · 名字由来",
hfSourcesBtn:en?"Data Sources":"数据来源",
hfLogBtn:en?"Changelog":"版本日志",
hfDiscBtn:en?"Disclaimer":"免责声明"
};
Object.keys(map).forEach(function(id){var el=$(id);if(el)el.textContent=map[id]});
var ib=$("hhInfoBtn");if(ib)ib.setAttribute("aria-label",en?"Halving cycle info":"查看减半周期说明");
var te=$("tributeEntry");if(te)te.setAttribute("aria-label",en?"Open AHR999 Tribute Page":"打开致敬 AHR999 专页");
}
function paintSyncStatus(){
var row=$("hhSyncRow"),txt=$("hhSyncText");
if(!row||!txt)return;
var en=isEn();
var stale=lastSyncTs>0&&(Date.now()-lastSyncTs)>90000;
row.classList.remove("is-stale","is-error");
if(syncState==="syncing"){
txt.textContent=en?"mempool.space · Syncing…":"mempool.space · 同步中…";
}else if(syncState==="error"){
row.classList.add("is-error");
txt.textContent=blocks.length
?(en?"mempool.space · Sync unavailable (showing cached)":"mempool.space · 同步暂不可用（保留上次缓存）")
:(en?"mempool.space · Sync unavailable":"mempool.space · 同步暂不可用");
}else if(stale){
row.classList.add("is-stale");
txt.textContent=en?"mempool.space · Data may be delayed":"mempool.space · 数据可能延迟";
}else{
txt.textContent=en?"mempool.space · Syncs every 30s":"mempool.space · 每 30 秒同步";
}
}
function buildStripHtml(tip,animatePendingIn){
var en=isEn();
var latest=blocks.length?blocks[0]:{height:tip};
var prev=blocks.length>1?blocks[1]:{height:tip>0?tip-1:0};
var prevH=prev&&prev.height>0?prev.height:(tip>0?tip-1:0);
var latestH=latest&&latest.height>0?latest.height:tip;
var nextH=latestH>0?latestH+1:0;
var prevHtml='<button type="button" class="sg-blk-btn sg-blk-prev" data-role="prev" data-blk-height="'+prevH+'" aria-label="'+(en?"Inspect previous block #"+prevH:"查看前一区块 #"+prevH)+'">'+
'<span class="sg-blk-cube">'+cubeSvg("prev")+'</span>'+
'<span class="sg-blk-h num">'+(prevH>0?"#"+prevH.toLocaleString("en-US"):"#--")+'</span>'+
'<span class="sg-blk-role">'+(en?"Previous":"前一区块")+'</span>'+
'</button>';
var latestHtml='<button type="button" class="sg-blk-btn sg-blk-latest" data-role="latest" data-blk-height="'+latestH+'" aria-label="'+(en?"Inspect latest block #"+latestH:"查看最新区块 #"+latestH)+'">'+
'<span class="sg-blk-cube">'+cubeSvg("latest")+'</span>'+
'<span class="sg-blk-h num">'+(latestH>0?"#"+latestH.toLocaleString("en-US"):"#--")+'</span>'+
'<span class="sg-blk-role">'+(en?"Latest":"最新区块")+'</span>'+
'</button>';
var pendHtml='<div class="sg-blk-btn sg-blk-pending'+(animatePendingIn?" sg-blk-enter":"")+'" data-role="pending" aria-label="'+(en?"Next pending block":"等待出块")+'">'+
'<span class="sg-blk-cube">'+cubeSvg("pending")+'</span>'+
'<span class="sg-blk-h num">'+(nextH>0?"#"+nextH.toLocaleString("en-US"):"#--")+'</span>'+
'<span class="sg-blk-role">'+(en?"Pending":"等待出块")+'</span>'+
'</div>';
return prevHtml+latestHtml+pendHtml;
}
function renderBlocks(tip,animateShift){
var strip=$("hhStrip");if(!strip)return;
clearTimeout(animTimer);
if(animateShift&&!prefersReducedMotion()&&document.visibilityState==="visible"&&strip.children.length===3){
strip.classList.add("is-shifting");
animTimer=setTimeout(function(){
strip.classList.remove("is-shifting");
strip.innerHTML=buildStripHtml(tip,true);
},380);
}else{
strip.classList.remove("is-shifting");
strip.innerHTML=buildStripHtml(tip,false);
}
}
function paintTimerOnly(){
var lt=$("hhLatestTime");
if(lt){
var ts0=blocks.length&&blocks[0].timestamp?blocks[0].timestamp:0;
lt.textContent=fmtRelativeTime(ts0,isEn());
}
var sheetEl=$("sgSheetElapsed");
if(sheetEl&&activeSheet.type==="block"){
var blk=findBlock(activeSheet.blockHeight,activeSheet.blockHash);
if(blk&&blk.timestamp>0){
sheetEl.textContent=fmtHms(elapsedSeconds(blk.timestamp));
}
}
paintSyncStatus();
}
function paint(triggerAnim){
var box=$("halvingHero");if(!box)return;
applyStaticCopy();
var en=isEn(),fill=$("hhFill"),dot=$("hhDot"),meta=$("hhEndMeta");
box.hidden=false;
var tip=blocks.length?blocks[0].height:tipFromState();
var era=eraInfo(tip);
if(meta)meta.textContent=en?("Epoch "+era.epoch):("第 "+era.epoch+" 轮");
var subCur=$("hhSubCur"),subNxt=$("hhSubNxt");
if(subCur)subCur.textContent=fmtBtc(era.curSub,4);
if(subNxt)subNxt.textContent=fmtBtc(era.nxtSub,4)+" BTC";
var sDate=$("hhStartDate"),sBlk=$("hhStartBlk"),tBlk=$("hhTargetBlk");
if(sDate)sDate.textContent=era.startDate||(en?("Epoch "+era.epoch+" start"):("第 "+era.epoch+" 轮起始"));
if(sBlk)sBlk.textContent="#"+era.start.toLocaleString("en-US");
if(tBlk)tBlk.textContent="#"+era.target.toLocaleString("en-US");
if(!(tip>0)){
$("hhDays").textContent="--";
$("hhPct").textContent="--";
$("hhBlocks").textContent="--";
if($("hhHeight"))$("hhHeight").textContent="--";
$("hhEnd").textContent=en?"Est. --":"预计 --";
if(fill)fill.style.width="0%";
if(dot){dot.style.left="0%";dot.classList.remove("is-ready")}
renderBlocks(0,false);
paintTimerOnly();
return;
}
var rem=Math.max(0,era.target-tip);
var pct=Math.max(0,Math.min(100,(tip-era.start)/STEP*100));
var days=rem/144;
var eta=new Date(Date.now()+rem*600*1000);
var ym=eta.getUTCFullYear()+"-"+String(eta.getUTCMonth()+1).padStart(2,"0");
$("hhDays").textContent=fmtNum(days);
$("hhPct").textContent=pct.toFixed(1)+"%";
$("hhBlocks").textContent=rem.toLocaleString("en-US");
if($("hhHeight"))$("hhHeight").textContent="#"+tip.toLocaleString("en-US");
$("hhEnd").textContent=en?("Est. "+ym):("预计 "+ym);
if(fill)fill.style.width=pct.toFixed(2)+"%";
if(dot){dot.style.left=pct.toFixed(2)+"%";dot.classList.add("is-ready")}
renderBlocks(tip,!!triggerAnim);
paintTimerOnly();
if(blocks.length){
hasRenderedLive=true;
lastRenderedTip={height:blocks[0].height,id:blocks[0].id||""};
}
}
function findBlock(height,hash){
for(var i=0;i<blocks.length;i++){
if(hash&&blocks[i].id===hash)return blocks[i];
if(height&&blocks[i].height===height)return blocks[i];
}
if(hash&&detailCache[hash])return detailCache[hash];
if(height&&detailCache["h:"+height])return detailCache["h:"+height];
return null;
}
// ── Shared iOS Bottom Sheet Controller ──
function openSheet(title,badgeText,badgeOrange,bodyHtml){
var bd=$("sgSheetBackdrop"),sh=$("sgBottomSheet");
if(!bd||!sh)return;
$("sgSheetTitle").textContent=title;
var bg=$("sgSheetBadge");
if(bg){
if(badgeText){
bg.textContent=badgeText;
bg.classList.toggle("is-orange",!!badgeOrange);
bg.hidden=false;
}else{
bg.hidden=true;
}
}
$("sgSheetBody").innerHTML=bodyHtml;
bd.hidden=false;
sh.hidden=false;
requestAnimationFrame(function(){
bd.classList.add("is-open");
sh.classList.add("is-open");
});
}
function closeSheet(){
var bd=$("sgSheetBackdrop"),sh=$("sgBottomSheet");
if(!bd||!sh)return;
activeSheet={type:"",blockHeight:0,blockHash:""};
bd.classList.remove("is-open");
sh.classList.remove("is-open");
sh.style.transform="";
setTimeout(function(){
if(!sh.classList.contains("is-open")){bd.hidden=true;sh.hidden=true}
},300);
}
function renderBlockSheet(blk,roleLabel,isLatest,loading){
var en=isEn(),na=en?"Unavailable":"暂无数据";
var h=blk&&blk.height?blk.height:0;
var hash=blk&&blk.id?blk.id:"";
var shortHash=hash?(hash.slice(0,10)+"…"+hash.slice(-8)):na;
var sub=h>0?subsidyForEpoch(Math.floor(h/STEP)):null;
var feesBtc=(blk&&blk.totalFees!=null)?(blk.totalFees/1e8):null;
var rewBtc=(blk&&blk.reward!=null)?(blk.reward/1e8):((sub!=null&&feesBtc!=null)?(sub+feesBtc):null);
var sizeMb=(blk&&blk.size!=null)?(blk.size/1e6).toFixed(2)+" MB":na;
var weightMwu=(blk&&blk.weight!=null)?(blk.weight/1e6).toFixed(2)+" MWU":na;
var txTxt=(blk&&blk.tx_count!=null)?blk.tx_count.toLocaleString("en-US"):na;
var poolTxt=(blk&&blk.poolName)?escHtml(blk.poolName):na;
var dtTxt=(blk&&blk.timestamp>0)?fmtLocalDateTime(blk.timestamp):na;
var hmsTxt=(blk&&blk.timestamp>0)?fmtHms(elapsedSeconds(blk.timestamp)):na;
function row(k,v,isMuted,extraHtml){
return '<div class="sg-sheet-row"><span class="sg-sheet-k">'+escHtml(k)+'</span><span class="sg-sheet-v'+(isMuted?" is-muted":"")+'">'+v+(extraHtml||"")+'</span></div>';
}
var hashCopyBtn=hash?'<button type="button" class="sg-sheet-copy" data-copy-hash="'+escHtml(hash)+'">'+(en?"Copy":"复制")+'</button>':"";
var html='<div class="sg-sheet-list">'+
row(en?"Block Hash":"区块哈希",'<span class="num">'+escHtml(shortHash)+'</span>',!hash,hashCopyBtn)+
row(en?"Timestamp":"出块时间",'<span class="num">'+escHtml(dtTxt)+'</span>',!(blk&&blk.timestamp>0))+
row(en?"Elapsed":"距今已过",'<span class="num" id="sgSheetElapsed">'+escHtml(hmsTxt)+'</span>',!(blk&&blk.timestamp>0))+
row(en?"Mining Pool":"矿池",poolTxt,!(blk&&blk.poolName))+
row(en?"Transactions":"交易笔数",'<span class="num">'+escHtml(txTxt)+'</span>',!(blk&&blk.tx_count!=null))+
row(en?"Size":"区块大小",'<span class="num">'+escHtml(sizeMb)+'</span>',!(blk&&blk.size!=null))+
row(en?"Weight":"区块权重",'<span class="num">'+escHtml(weightMwu)+'</span>',!(blk&&blk.weight!=null))+
row(en?"Block Subsidy":"区块补贴",'<span class="num">'+(sub!=null?fmtBtc(sub,4)+" BTC":na)+'</span>',sub==null)+
row(en?"Total Fees":"手续费总计",'<span class="num">'+(feesBtc!=null?fmtBtc(feesBtc,4)+" BTC":na)+'</span>',feesBtc==null)+
row(en?"Total Reward":"区块总奖励",'<span class="num">'+(rewBtc!=null?fmtBtc(rewBtc,4)+" BTC":na)+'</span>',rewBtc==null)+
'</div>';
if(loading){
html+='<p class="sg-sheet-p">'+(en?"Loading full block metadata from mempool.space…":"正在从 mempool.space 获取完整区块详情…")+'</p>';
}
if(hash){
html+='<a class="sg-sheet-cta is-orange" href="https://mempool.space/block/'+encodeURIComponent(hash)+'" target="_blank" rel="noopener noreferrer">'+
(en?"View full block on mempool.space ↗":"在 mempool.space 查看完整区块 ↗")+'</a>';
}
openSheet((en?"Block #":"区块 #")+(h>0?h.toLocaleString("en-US"):"--"),roleLabel,isLatest,html);
}
async function openBlockSheetByHeight(height){
if(!(height>0))return;
var blk=findBlock(height,"")||{height:height,id:"",timestamp:0,tx_count:null,size:null,weight:null,poolName:"",totalFees:null,reward:null};
var isLatest=blocks.length&&blocks[0].height===blk.height;
var en=isEn();
var roleLabel=isLatest?(en?"Latest":"最新区块"):(en?"Previous":"前一区块");
activeSheet={type:"block",blockHeight:blk.height,blockHash:blk.id||""};
var needsFetch=!(blk.id&&blk.tx_count!=null&&blk.size!=null&&blk.poolName);
renderBlockSheet(blk,roleLabel,isLatest,needsFetch);
if(needsFetch){
try{
var url=blk.id?("https://mempool.space/api/block/"+encodeURIComponent(blk.id)):"https://mempool.space/api/v1/blocks";
var r=await fetch(url,{cache:"no-store"});
if(!r.ok)throw 0;
var j=await r.json();
var matched=null;
if(Array.isArray(j)){
for(var i=0;i<j.length;i++){if(+j[i].height===blk.height){matched=normalizeBlock(j[i]);break}}
}else if(j&&+j.height===blk.height){
matched=normalizeBlock(j);
}
if(matched){
detailCache["h:"+matched.height]=matched;
if(matched.id)detailCache[matched.id]=matched;
for(var k=0;k<blocks.length;k++){if(blocks[k].height===matched.height)blocks[k]=matched}
if(activeSheet.type==="block"&&activeSheet.blockHeight===matched.height){
activeSheet.blockHash=matched.id||"";
renderBlockSheet(matched,roleLabel,isLatest,false);
}
return;
}
}catch(e){}
if(activeSheet.type==="block"&&activeSheet.blockHeight===blk.height){
renderBlockSheet(blk,roleLabel,isLatest,false);
}
}
}
function openInfoSheet(kind){
var en=isEn();
activeSheet={type:kind,blockHeight:0,blockHash:""};
if(kind==="halving"){
var tip=blocks.length?blocks[0].height:tipFromState();
var era=eraInfo(tip);
var html='<p class="sg-sheet-p">'+(en
?'<b>Triggered by block height, not calendar date:</b> Bitcoin halves its block subsidy every <b>210,000 blocks</b>. Estimated days and target month assume an average 10-minute block interval (144 blocks/day) and fluctuate with network hashrate.'
:'<b>按区块高度触发，而非固定日期：</b>比特币每出块 <b>210,000 个区块</b>触发一次减半。预计剩余天数与预计月份基于平均约 10 分钟出块（144 块/天）推算，会随全网算力与难度变化动态浮动。')+'</p>'+
'<p class="sg-sheet-p">'+(en
?'<b>Block Subsidy vs. Total Block Reward:</b> Block subsidy is the newly issued BTC per block (currently <b>'+fmtBtc(era.curSub,4)+' BTC</b>, halving to <b>'+fmtBtc(era.nxtSub,4)+' BTC</b> at #'+era.target.toLocaleString("en-US")+'). Total block reward equals block subsidy plus transaction fees.'
:'<b>区块补贴与区块总奖励的区别：</b>区块补贴指每个新区块新增发行的比特币（当前第 '+era.epoch+' 轮为 <b>'+fmtBtc(era.curSub,4)+' BTC</b>，将在 #'+era.target.toLocaleString("en-US")+' 降至 <b>'+fmtBtc(era.nxtSub,4)+' BTC</b>）；区块总奖励 = 区块补贴 + 该区块内的链上交易手续费。')+'</p>'+
'<p class="sg-sheet-p">'+(en
?'<b>Live block sync:</b> Block stream is synced from mempool.space every 30 seconds. API sync delays only reflect external data availability, not Bitcoin network health.'
:'<b>实时区块同步：</b>区块信息每 30 秒从 mempool.space 同步一次。若外部接口出现延迟或不可用，仅代表数据源状态，不代表比特币网络本身异常。')+'</p>';
openSheet(en?"Halving Cycle Notes":"比特币减半周期说明",en?("Epoch "+era.epoch):("第 "+era.epoch+" 轮"),false,html);
}else if(kind==="sources"){
var sources=[
["Binance · OKX · Coinbase",en?"Spot BTC price & 24h market feed":"比特币现货行情与实时价格"],
["Bitview",en?"On-chain valuation, SOPR, MVRV & URPD":"链上估值、持币成本与周期指标"],
["mempool.space",en?"Live blocks, height, fees & halving sync":"实时区块、高度、矿池与减半进度"],
["CoinMetrics",en?"Historical daily close & macro series":"历史日线收盘价与长周期序列"],
["Farside",en?"Spot Bitcoin ETF daily net flows":"比特币现货 ETF 每日资金净流入"]
];
var rows=sources.map(function(it){
return '<div class="sg-sheet-row"><span class="sg-sheet-k" style="color:var(--text-primary);font-weight:500">'+escHtml(it[0])+'</span><span class="sg-sheet-v is-muted">'+escHtml(it[1])+'</span></div>';
}).join("");
openSheet(en?"Data Sources":"数据来源","",false,'<div class="sg-sheet-list">'+rows+'</div>');
}else if(kind==="changelog"){
var bid=(typeof BUILD_ID!=="undefined")?BUILD_ID:"2.0";
var blab=(typeof sgLabel==="function")?sgLabel():"V2.5.6";
var bd=bid.indexOf("-")>0?bid.split("-")[1].replace(/(\d{4})(\d{2})(\d{2})/,"$1-$2-$3"):"";
var html='<div class="sg-sheet-list">'+
'<div class="sg-sheet-row"><span class="sg-sheet-k">'+(en?"Current Version":"当前版本")+'</span><span class="sg-sheet-v num">'+escHtml(blab)+'</span></div>'+
'<div class="sg-sheet-row"><span class="sg-sheet-k">'+(en?"Build ID":"构建编号")+'</span><span class="sg-sheet-v num">'+escHtml(bid)+'</span></div>'+
(bd?'<div class="sg-sheet-row"><span class="sg-sheet-k">'+(en?"Build Date":"构建日期")+'</span><span class="sg-sheet-v num">'+escHtml(bd)+'</span></div>':"")+
'</div>'+
'<button type="button" class="sg-sheet-cta" id="sgOpenHealthBtn">'+(en?"Open Data Health & Diagnostics":"查看数据健康与接口诊断")+'</button>';
openSheet(en?"Version & Diagnostics":"版本日志","",false,html);
}else if(kind==="disclaimer"){
var html='<p class="sg-sheet-p">'+(en
?'All indicators, models, and historical backtests on Sats Garden are provided strictly for cycle research and objective reference. Nothing on this site constitutes financial, investment, tax, or legal advice.'
:'本站指标与回测仅供周期研究与客观参考，不构成任何投资建议。')+'</p>'+
'<p class="sg-sheet-p">'+(en
?'On-chain and market figures rely on third-party public APIs and may experience occasional latency or revisions. Please verify critical figures independently.'
:'链上与市场数据来自公开第三方接口，可能存在网络延迟或口径修订，关键数据请以链上原始记录为准。')+'</p>';
openSheet(en?"Disclaimer":"免责声明","",false,html);
}
}
// Event delegation for cubes, info buttons, footer links, copy hash, and health panel
document.addEventListener("click",function(e){
var t=e.target;
if(!t||!t.closest)return;
var blkBtn=t.closest("#homeHalving button.sg-blk-btn[data-blk-height]");
if(blkBtn){
var h=+blkBtn.getAttribute("data-blk-height");
if(h>0)openBlockSheetByHeight(h);
return;
}
var sheetBtn=t.closest("[data-sg-sheet]");
if(sheetBtn){
var kind=sheetBtn.getAttribute("data-sg-sheet");
if(kind)openInfoSheet(kind);
return;
}
var copyBtn=t.closest(".sg-sheet-copy[data-copy-hash]");
if(copyBtn){
var fullHash=copyBtn.getAttribute("data-copy-hash")||"";
if(fullHash){
var done=function(){
copyBtn.textContent=isEn()?"Copied":"已复制";
copyBtn.classList.add("is-copied");
setTimeout(function(){
copyBtn.textContent=isEn()?"Copy":"复制";
copyBtn.classList.remove("is-copied");
},1600);
};
if(navigator.clipboard&&navigator.clipboard.writeText){
navigator.clipboard.writeText(fullHash).then(done).catch(done);
}else{
try{
var ta=document.createElement("textarea");ta.value=fullHash;ta.style.position="fixed";ta.style.opacity="0";
document.body.appendChild(ta);ta.select();document.execCommand("copy");document.body.removeChild(ta);done();
}catch(err){}
}
}
return;
}
if(t.closest("#sgOpenHealthBtn")){
closeSheet();
try{if(typeof openHealthPanel==="function")openHealthPanel()}catch(err){}
return;
}
if(t.closest("#sgSheetClose")||t.id==="sgSheetBackdrop"){
closeSheet();
}
});
document.addEventListener("keydown",function(e){
if(e.key==="Escape"&&activeSheet.type)closeSheet();
});
// Touch swipe-down to dismiss Bottom Sheet
(function(){
var drag=$("sgSheetDrag"),sh=$("sgBottomSheet");
if(!drag||!sh)return;
var startY=0,dy=0,dragging=false;
drag.addEventListener("touchstart",function(e){
if(!e.touches||!e.touches.length)return;
startY=e.touches[0].clientY;dy=0;dragging=true;sh.classList.add("is-dragging");
},{passive:true});
drag.addEventListener("touchmove",function(e){
if(!dragging||!e.touches||!e.touches.length)return;
dy=Math.max(0,e.touches[0].clientY-startY);
sh.style.transform="translate3d(0,"+dy+"px,0)";
},{passive:true});
drag.addEventListener("touchend",function(){
if(!dragging)return;
dragging=false;sh.classList.remove("is-dragging");
if(dy>64)closeSheet();else sh.style.transform="";
},{passive:true});
})();
// ── Polling (unchanged 30s mempool.space cadence, real-block animation guard) ──
async function poll(isResume){
if(document.visibilityState==="hidden")return;
syncState="syncing";
paintSyncStatus();
try{
var r=await fetch("https://mempool.space/api/v1/blocks",{cache:"no-store"});
if(!r.ok)throw new Error("HTTP "+r.status);
var j=await r.json();
if(Array.isArray(j)&&j.length&&+j[0].height>0){
var nextBlocks=j.slice(0,8).map(normalizeBlock).filter(Boolean);
if(nextBlocks.length){
var newTip=nextBlocks[0];
var isRealNew=hasRenderedLive&&!isResume&&lastRenderedTip.height>0&&(
newTip.height>lastRenderedTip.height||
(newTip.height===lastRenderedTip.height&&newTip.id&&lastRenderedTip.id&&newTip.id!==lastRenderedTip.id)
);
blocks=nextBlocks;
lastSyncTs=Date.now();
syncState="ok";
try{localStorage.setItem(BLK_CACHE,JSON.stringify({ts:lastSyncTs,blocks:blocks}))}catch(e){}
paint(isRealNew);
return;
}
}
syncState="error";
paintSyncStatus();
}catch(e){
syncState="error";
paintSyncStatus();
if(!hasRenderedLive)paint(false);
}
}
if(window.__sgV28&&typeof window.__sgV28.core==="function"){
window.__sgV28.core().then(function(c){
var h=c&&c.sync&&+c.sync.height;
if(h>0){coreTip=h;if(!blocks.length)paint(false)}
}).catch(function(){});
}
function startSecTimer(){
clearInterval(secTimer);
if(document.visibilityState==="hidden")return;
secTimer=setInterval(function(){
if(document.visibilityState==="hidden"){clearInterval(secTimer);secTimer=0;return}
paintTimerOnly();
},1000);
}
function start(){
clearInterval(pollTimer);
poll(false);
pollTimer=setInterval(function(){poll(false)},30000);
startSecTimer();
}
document.addEventListener("visibilitychange",function(){
if(document.visibilityState==="hidden"){
clearInterval(secTimer);secTimer=0;
}else{
paintTimerOnly();
startSecTimer();
poll(true);
}
});
window.addEventListener("langchange",function(){paint(false)});
var orig=window.sig;
if(typeof orig==="function"){
window.sig=function(){
var r=orig.apply(this,arguments);
try{if(!blocks.length)paint(false)}catch(e){}
return r;
};
}
try{paint(false)}catch(e){}
setTimeout(start,1200);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.1.3：沉睡 1 年以上的币重新流通量（Revived Supply 1y+）。
// 数据：Bitview utxos_over_1y_old_transfer_volume_sum_24h（持有 ≥365 天的 UTXO 每日被花费量，BTC）。
var COHORT={"1y":{series:"utxos_over_1y_old_transfer_volume_sum_24h",days:365,zh:"1 年",en:"1Y"},"6m":{series:"utxos_over_6m_old_transfer_volume_sum_24h",days:182,zh:"6 个月",en:"6M"}};
var cohort="1y";try{localStorage.setItem("btc_revived_cohort_v1","1y")}catch(e){}
var KEY0="btc_bitview_revived_v3_",TTL=6*3600*1000;
var data=null,range=0,hover=-1,loading=false,inited=false,p95=null,seriesName=null;
function $(id){return document.getElementById(id)}
function css(n,f){var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}
function fmt(v){var a=Math.abs(v);return a>=1e6?(v/1e6).toFixed(2)+"M":a>=1e4?(v/1e3).toFixed(0)+"K":a>=1e3?(v/1e3).toFixed(1)+"K":Math.round(v).toLocaleString("en-US")}
async function fetchSeries(name){
var raw=await tryFetch(bitviewBulkUrl(["date",name],"2011-01-01"),15000),d=pickSeries(raw,"date",0),v=pickSeries(raw,name,1);
if(!Array.isArray(d)||!Array.isArray(v))throw new Error("no "+name);
var m={},vals=[];for(var i=0;i<Math.min(d.length,v.length);i++){var x=+v[i];if(/^\d{4}-\d{2}-\d{2}$/.test(String(d[i]))&&Number.isFinite(x)&&x>=0){m[d[i]]=x;vals.push(x)}}
if(vals.length<100)throw new Error("short "+name);
// 若数值明显是聪（sats），换算成 BTC
vals.sort(function(a,b){return a-b});var med=vals[vals.length>>1];
if(med>2e7)for(var k in m)m[k]=m[k]/1e8;
return m;
}
function labels(){
var C=COHORT[cohort],en=window.BTC_LANG==="en",t=$("revivedTitle"),sub=$("revivedSub"),src=$("revivedSource"),cv=$("revivedChart");
if(t)t.textContent=en?"Revived supply "+C.en+"+":"沉睡 "+C.zh+"以上的币重新流通";
if(sub)sub.textContent=en?"BTC dormant for "+(cohort==="1y"?"1+ year":"6+ months")+" that moved again. Higher = more old coins moving (selling, transfers or wallet clean-up).":"沉睡 "+C.zh+"以上后重新转出的 BTC。越高 = 越多老币重新流通（可能是卖出，也可能是转账或整理钱包）。";
if(src)src.textContent=en?"Bitview · UTXOs held ≥"+C.days+" days · UTC daily":"Bitview · 持有 ≥"+C.days+" 天的 UTXO · 按 UTC 日";
if(cv)cv.setAttribute("aria-label",en?"Revived supply "+C.en+"+ and BTC price history":"沉睡 "+C.zh+"以上的币重新流通量与 BTC 价格历史");
document.querySelectorAll("[data-rv-cohort]").forEach(function(x){var on=x.dataset.rvCohort===cohort;x.classList.toggle("active",on);x.setAttribute("aria-pressed",on?"true":"false")});
}
var memByCohort={},rvReq=0;
async function loadFromOldCoinsJson(force){
var j=window.__sgV28?await window.__sgV28.json("./data/old-coins.json",!!force,9000):await fetch("./data/old-coins.json",{cache:force?"reload":"default"}).then(function(r){if(!r.ok)throw 0;return r.json()});
if(!j)throw new Error("no old-coins.json");
var arr=j&&Array.isArray(j.rows)?j.rows:[];
if(arr.length<300)throw new Error("short old-coins.json");
var rows=[],win=[],sum=0;
for(var i=0;i<arr.length;i++){
var row=arr[i],d=row[0],p=+row[1]||0,cv=row[5]||[],dv=0;
for(var k=0;k<cv.length;k++)dv+=(+cv[k]||0);
win.push(dv);sum+=dv;if(win.length>7)sum-=win.shift();
rows.push([d,+dv.toFixed(2),+sum.toFixed(2),p>0?+p.toPrecision(7):null]);
}
return rows;
}
async function load(force){
if(loading&&!force)return;
var seq=++rvReq,KEY=KEY0+cohort,c=memByCohort[cohort]||null;
if(!c){try{c=JSON.parse(localStorage.getItem(KEY)||"null")}catch(e){}}
data=null;p95=null;labels();
if(c&&Array.isArray(c.rows)&&c.rows.length){data=c.rows;seriesName=c.name;stats();draw()}else{var em0=$("revivedEmpty");if(em0){em0.hidden=false;em0.textContent=window.BTC_LANG==="en"?"Syncing full history…":"正在同步完整历史…"}clearStats();draw()}
if(!force&&c&&Date.now()-c.ts<TTL)return;
loading=true;
try{
var want=cohort,used=COHORT[want].series,rows=null;
// 1y 档优先秒读同源预计算 ./data/old-coins.json（含 2011 至今价格与 12 档 >=1y 转出量），毫秒级出图
if(want==="1y"){
try{
var ocRows=await loadFromOldCoinsJson(force);
if(seq!==rvReq||want!==cohort)return;
rows=ocRows;used="old-coins.json(1y+)";
}catch(_){}
}
if(!rows){
var res=await Promise.all([
fetchSeries(used),
tryFetch(bitviewBulkUrl(["date","price"],"2011-01-01"),20000).catch(function(){return null})
]);
if(want!==cohort)return;
var m=res[0],raw=res[1],price={};
if(raw){var d=pickSeries(raw,"date",0),v=pickSeries(raw,"price",1);for(var j=0;j<Math.min(d.length,v.length);j++)if(+v[j]>0)price[d[j]]=+v[j]}
var days=Object.keys(m).sort();rows=[];var win=[],sum=0;
for(var q=0;q<days.length;q++){var dv=m[days[q]];win.push(dv);sum+=dv;if(win.length>7)sum-=win.shift();rows.push([days[q],+dv.toFixed(2),+sum.toFixed(2),price[days[q]]?+price[days[q]].toPrecision(7):null])}
}
var box={ts:Date.now(),rows:rows,name:used};memByCohort[want]=box;
if(seq!==rvReq||want!==cohort)return;
data=rows;seriesName=used;
try{localStorage.setItem(KEY0+want,JSON.stringify(box))}catch(e){}
stats();
}catch(e){
if(seq===rvReq&&!data){var em=$("revivedEmpty");if(em)em.textContent=window.BTC_LANG==="en"?"Bitview series temporarily unavailable — tap to retry.":"Bitview 暂未提供该序列，稍后自动重试。";var f=$("revivedFresh");if(f){f.textContent=window.BTC_LANG==="en"?"Unavailable":"暂不可用";f.className="fresh-badge warn"}}
}finally{if(seq===rvReq){loading=false;draw()}}
}
function clearStats(){["revivedPct","rvState"].forEach(function(id){var e=$(id);if(e){e.textContent="--";e.style.color=""}});var b=$("rvSig");if(b)b.hidden=true}
var events=[];
function fwd(i,n){var r=data[i],t=data[i+n];return r&&t&&r[3]&&t[3]?t[3]/r[3]-1:null}
function med(a){if(!a.length)return null;var b=a.slice().sort(function(x,y){return x-y}),m=b.length>>1;return b.length%2?b[m]:(b[m-1]+b[m])/2}
function pctTxt(v){return v==null?"--":(v>=0?"+":"−")+Math.abs(v*100).toFixed(1)+"%"}
function cell(id,arr){var e=$(id);if(!e)return;if(!arr.length){e.innerHTML="--";return}var m=med(arr),up=arr.filter(function(x){return x>0}).length/arr.length,E=window.BTC_LANG==="en";
e.innerHTML='<b style="color:'+(m>=0?"var(--market-positive)":"var(--market-negative)")+'">'+pctTxt(m)+'</b><small>'+(E?"up ":"上涨 ")+Math.round(up*100)+'% · n='+arr.length+'</small>'}
function stats(){
if(!data||!data.length)return;
var E=window.BTC_LANG==="en",last=data[data.length-1],n=data.length,s30=0;for(var i=Math.max(0,n-30);i<n;i++)s30+=data[i][1];
// 30 日合计的历史分位（2012 年起）
var hist=[],acc=0,w=[];for(var j=0;j<n;j++){w.push(data[j][1]);acc+=data[j][1];if(w.length>30)acc-=w.shift();if(w.length===30&&data[j][0]>="2012-01-01")hist.push(acc)}
var sorted=hist.slice().sort(function(a,b){return a-b}),lo=0,hi=sorted.length;while(lo<hi){var mid=(lo+hi)>>1;if(sorted[mid]<=s30)lo=mid+1;else hi=mid}
var pct=sorted.length?Math.round(lo/sorted.length*100):null;
var s7=data.filter(function(r){return r[0]>="2012-01-01"&&r[2]>0}).map(function(r){return r[2]}).sort(function(a,b){return a-b});p95=s7.length?s7[Math.floor(s7.length*.95)]:null;
var pe=$("revivedPct");pe.textContent=pct==null?"--":pct+"%";pe.style.color=pct==null?"":pct>=90?"var(--market-negative)":pct>=70?"var(--market-caution)":"";
var fw=(pct==null?0:pct)+"%";$("rvFill").style.width=fw;$("rvKnob").style.left=fw;
$("rvState").textContent=pct==null?"--":pct>=90?(E?"Old coins moving en masse":"老币大规模移动"):pct>=70?(E?"Old coins moving more than usual":"老币移动偏多"):pct<=30?(E?"Old coins staying put":"老币按兵不动"):(E?"Within the usual range":"处于常见范围");
$("rvPosNote").textContent=E?"30-day total "+fmt(s30)+" BTC":"近 30 日 "+fmt(s30)+" BTC";
$("rvDayNote").textContent=E?"Latest day "+fmt(last[1])+" · 7 days "+fmt(last[2])+" BTC":"最近一日 "+fmt(last[1])+" · 7 日 "+fmt(last[2])+" BTC";
// V26.4.5：信号 = 连续 7 个日历日的合计，升破「此前 4 年」的 95% 分位（每天只用当天之前的数据）· 间隔 ≥30 天
events=[];var BI=window.BTCInsight,box=$("rvSig");
if(BI&&BI.rollingEvents){
var byDay=new Map();data.forEach(function(r){byDay.set(r[0],r)});
var rows7=[];data.forEach(function(r){if(r[0]<"2012-01-01"||!(r[3]>0))return;var t=Date.parse(r[0]+"T00:00:00Z"),sum=0,ok=true;
for(var k=0;k<7;k++){var d=new Date(t-k*864e5).toISOString().slice(0,10),x=byDay.get(d);if(!x||typeof x[1]!=="number"||!isFinite(x[1])){ok=false;break}sum+=x[1]}
rows7.push({day:r[0],value:ok?sum:null,price:r[3]})});
var R=BI.rollingEvents(rows7,{unit:"day",win:1461,q:.95,minN:730,gap:30});events=R.events;
var sets=BI.forwardSets(rows7,events,{unit:"day",baseStart:R.first}),H=BI.horizons({unit:"day"});
if(box){box.hidden=events.length<2;
H.forEach(function(h){cell("rvS"+h,sets[h].sig);cell("rvB"+h,sets[h].base)});
var T=R.current,le=events.length?rows7[events[events.length-1]]:null;
$("rvSigRule").textContent=E?"7-day total crosses above the 95th pct of the prior 4 years (only data before that day) · ≥30 days apart"+(T!=null?" · now "+fmt(T)+" BTC":""):"7 日合计升破此前 4 年的 95% 分位（每天只用当天之前的数据）· 间隔 ≥30 天"+(T!=null?" · 现在 "+fmt(T)+" BTC":"");
$("rvSigNote").textContent=le?(BI.verdictText(sets,{unit:"day"},E)+(E?" "+events.length+" signals · latest "+le.day+" · old coins moving can be selling, transfers or wallet clean-up; windows overlap.":"共 "+events.length+" 次 · 最近 "+le.day+" · 老币重新流通可能是卖出，也可能是转账或整理钱包；观察窗口可能重叠。")):"--";}
}
var f=$("revivedFresh");if(f){var age=Math.round((Date.now()-Date.parse(last[0]+"T00:00:00Z"))/864e5);f.textContent=(age>3?(E?"Stale · ":"滞后 · "):(E?"Data date · ":"数据日 · "))+last[0].slice(5);f.className="fresh-badge "+(age>3?"warn":"good")}
}
function view(){if(!data)return[];if(!range)return data;var cut=new Date(Date.now()-range*864e5).toISOString().slice(0,10);return data.filter(function(r){return r[0]>=cut})}
function draw(){
// V26.1.9：上方是 BTC 价格（像普通行情图），下方是「老币卖出量」柱子（像成交量）。
// 柱子与价格线按同一标准着色：灰 = 正常，橙 = 偏多（高于历史 80% 分位），红 = 大量（高于 95% 分位）。
var cv=$("revivedChart"),shell=$("revivedShell"),em=$("revivedEmpty");if(!cv||!shell)return;
var all=view().filter(function(r){return r[3]>0});if(all.length<14){var c0=cv.getContext("2d");if(c0)c0.clearRect(0,0,cv.width,cv.height);if(em)em.hidden=false;return}if(em)em.hidden=true;
var w=Math.max(260,shell.clientWidth),h=Math.max(240,shell.clientHeight),dpr=Math.min(2,window.devicePixelRatio||1);
cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);var ctx=cv.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
// 按范围合并成周（或两周）柱
var step=all.length>2600?14:all.length>220?7:1,bk=[];
for(var i=0;i<all.length;i+=step){var seg=all.slice(i,i+step),sum=0;seg.forEach(function(r){sum+=r[1]});var lastR=seg[seg.length-1];bk.push({day:seg[0][0],end:lastR[0],price:lastR[3],sum:sum,v7:sum*7/seg.length})}
var s7=data.filter(function(r){return r[0]>="2012-01-01"&&r[2]>0}).map(function(r){return r[2]}).sort(function(a,b){return a-b});
var p80=s7.length?s7[Math.floor(s7.length*.8)]:Infinity,P95=s7.length?s7[Math.floor(s7.length*.95)]:Infinity;
var lvl=function(v){return v>=P95?2:v>=p80?1:0},COL=["rgba(142,142,150,.55)","#f0a43a","#e5533d"],LINE=["#8e8e96","#f0a43a","#e5533d"];
var L=8,R=56,T=10,B=22,GAP=12,PW=w-L-R,PH=Math.round((h-T-B-GAP)*.64),VH=h-T-B-GAP-PH,VY=T+PH+GAP;
var X=function(k){return L+(bk.length===1?PW/2:k/(bk.length-1)*PW)};
var pr=bk.map(function(b){return b.price}),plo=Math.log10(Math.min.apply(null,pr)),phi=Math.log10(Math.max.apply(null,pr));if(phi-plo<.15){plo-=.08;phi+=.08}
var YP=function(p){return T+(1-(Math.log10(p)-plo)/(phi-plo))*PH};
var vmax=Math.max.apply(null,bk.map(function(b){return b.v7}))||1,YV=function(v){return VY+VH-Math.min(1,v/vmax)*VH};
var tert=css("--text-tertiary","#8a8a93"),grid=css("--border-subtle","rgba(0,0,0,.08)"),E=window.BTC_LANG==="en";
ctx.font="11px -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif";ctx.textBaseline="middle";ctx.textAlign="left";
// 价格刻度（右侧）
var lastY=1e9,fp=function(p){return p>=1e3?"$"+(+(p/1e3).toPrecision(3))+"K":"$"+(+p.toPrecision(2))};
for(var e=Math.floor(plo);e<=Math.ceil(phi);e++)[1,2,5].forEach(function(m){var p=m*Math.pow(10,e),lp=Math.log10(p);if(lp<plo||lp>phi)return;var y=YP(p);if(Math.abs(lastY-y)<22)return;lastY=y;ctx.strokeStyle=grid;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(L,Math.round(y)+.5);ctx.lineTo(L+PW,Math.round(y)+.5);ctx.stroke();ctx.fillStyle=tert;ctx.fillText(fp(p),L+PW+6,y)});
// 分区标签
ctx.fillStyle=tert;ctx.font="600 10px -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif";ctx.textBaseline="top";
ctx.fillText(E?"BTC price":"BTC 价格",L+2,T+1);ctx.fillText(E?"Old coins moved (per week)":"老币重新流通量（每周）",L+2,VY-1);
// 价格线：按当周老币卖出量着色
ctx.lineWidth=2;ctx.lineJoin="round";ctx.lineCap="round";
for(var k=1;k<bk.length;k++){ctx.strokeStyle=LINE[lvl(bk[k].v7)];ctx.beginPath();ctx.moveTo(X(k-1),YP(bk[k-1].price));ctx.lineTo(X(k),YP(bk[k].price));ctx.stroke()}
// 柱子
var bw=Math.max(1,Math.min(10,PW/bk.length*.72));
bk.forEach(function(b,k){ctx.fillStyle=COL[lvl(b.v7)];var y=YV(b.v7);ctx.fillRect(X(k)-bw/2,y,bw,VY+VH-y)});
// 95% 分位参考线
var p95LabelY=-1e9;
if(P95<vmax){var yr=Math.round(YV(P95))+.5;p95LabelY=Math.max(VY+5,Math.min(VY+VH-6,yr));ctx.strokeStyle="#e5533d";ctx.globalAlpha=.6;ctx.setLineDash([3,3]);ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(L,yr);ctx.lineTo(L+PW,yr);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1;ctx.fillStyle="#e5533d";ctx.textBaseline="middle";ctx.font="10px -apple-system,sans-serif";ctx.fillText(E?"95th pct":"95% 分位",L+PW+6,p95LabelY)}
if(Math.abs(p95LabelY-(VY+5))>=14){ctx.fillStyle=tert;ctx.textBaseline="middle";ctx.font="10px -apple-system,sans-serif";ctx.fillText(fmt(vmax),L+PW+6,VY+5)}
// 时间轴
ctx.font="11px -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif";ctx.textBaseline="alphabetic";ctx.fillStyle=tert;
[0,.5,1].forEach(function(f){var k=Math.round(f*(bk.length-1)),d=bk[k].end;ctx.textAlign=f===0?"left":f===1?"right":"center";ctx.fillText(range&&range<=182?d.slice(5):range&&range<=365?d.slice(0,7):d.slice(0,4),X(k),h-6)});
// 按住查看
var tip=$("revivedTip");
if(hover>=0&&hover<bk.length){var b=bk[hover],x=X(hover),lv=lvl(b.v7);ctx.strokeStyle=css("--text-primary","#111");ctx.globalAlpha=.3;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x,T);ctx.lineTo(x,VY+VH);ctx.stroke();ctx.globalAlpha=1;
ctx.fillStyle=LINE[lv];ctx.beginPath();ctx.arc(x,YP(b.price),4,0,Math.PI*2);ctx.fill();
var lvTxt=E?["Normal","Above usual","Heavy movement"][lv]:["正常","偏多","大量流通"][lv];
tip.innerHTML=(step>1?b.day+" – "+b.end:b.end)+"<b>BTC $"+Math.round(b.price).toLocaleString("en-US")+"</b>"+(E?"Old coins moved ":"老币重新流通 ")+fmt(b.sum)+" BTC<br>"+lvTxt;tip.classList.add("on");tip.style.left=Math.max(4,Math.min(w-150,x-70))+"px"}
else if(tip)tip.classList.remove("on");
cv._rows=bk;cv._geom={L:L,PW:PW};
}
function bind(){
var sec=$("revived1y");if(!sec)return;
sec.querySelectorAll("[data-rv-range]").forEach(function(b){b.addEventListener("click",function(){range=+b.dataset.rvRange;sec.querySelectorAll("[data-rv-range]").forEach(function(x){var on=x===b;x.classList.toggle("active",on);x.setAttribute("aria-pressed",on?"true":"false")});hover=-1;draw()})});
sec.querySelectorAll("[data-rv-cohort]").forEach(function(b){b.addEventListener("click",function(){if(b.dataset.rvCohort===cohort)return;cohort=b.dataset.rvCohort;try{localStorage.setItem("btc_revived_cohort_v1",cohort)}catch(e){}hover=-1;loading=false;load(false)})});
var cv=$("revivedChart");
var move=function(e){var g=cv._geom,rows=cv._rows;if(!g||!rows)return;var rect=cv.getBoundingClientRect(),f=(e.clientX-rect.left-g.L)/g.PW;hover=Math.max(0,Math.min(rows.length-1,Math.round(f*(rows.length-1))));draw()};
cv.addEventListener("pointerdown",move);cv.addEventListener("pointermove",function(e){if(e.pointerType==="mouse"||e.buttons)move(e)});
["pointerup","pointerleave","pointercancel"].forEach(function(t){cv.addEventListener(t,function(){hover=-1;draw()})});
var rt=0;window.addEventListener("resize",function(){clearTimeout(rt);rt=setTimeout(draw,120)},{passive:true});
window.addEventListener("themechange",draw);
}
function init(){if(inited)return;inited=true;bind();load(false)}
if(typeof window.refreshLthPsil==="function"){var _rp=window.refreshLthPsil;window.refreshLthPsil=function(){var r=_rp.apply(this,arguments);if(arguments[0])load(true);return r}}
if(typeof lazySection==="function")lazySection("revived1y",init);else init();
document.addEventListener("toggle",function(e){if(e.target&&e.target.open&&e.target.querySelector&&e.target.querySelector("#revived1y"))setTimeout(draw,60)},true);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.1.6：LTH_PSIL 历史极值。全部按页面已同步的 Bitview 完整历史（2013 年起）计算。
var HALVINGS=["2016-07-09","2020-05-11","2024-04-20"];
var en=function(){return window.BTC_LANG==="en"};
function $(id){return document.getElementById(id)}
function stats(){
var d=typeof lthPsilData!=="undefined"?lthPsilData:null;if(!d||!Array.isArray(d.series)||d.series.length<365)return null;
var S=d.series,last=S[S.length-1],ath=S[0],i;
for(i=1;i<S.length;i++)if(+S[i].value>+ath.value)ath=S[i];
var cut=new Date(Date.parse(last.day+"T00:00:00Z")-365*864e5).toISOString().slice(0,10),y1=null;
for(i=0;i<S.length;i++)if(S[i].day>=cut&&(!y1||+S[i].value>+y1.value))y1=S[i];
var below=0;for(i=0;i<S.length;i++)if(+S[i].value<=+last.value)below++;
var pct=below/S.length*100;
// 每个减半周期内的最高值
var edges=[S[0].day].concat(HALVINGS,["9999-12-31"]),peaks=[];
for(var e=0;e<edges.length-1;e++){var pk=null;for(i=0;i<S.length;i++){var r=S[i];if(r.day>=edges[e]&&r.day<edges[e+1]&&(!pk||+r.value>+pk.value))pk=r}if(pk&&+pk.value>=5)peaks.push(pk)}
return{last:last,ath:ath,y1:y1,pct:pct,peaks:peaks};
}
function paint(){
var st=stats(),box=$("psilHist");if(!box)return;
if(!st){box.hidden=true;return}
box.hidden=false;
var E=en(),cur=+st.last.value,ath=+st.ath.value,p=Math.round(st.pct),y0=lthPsilData.series[0].day.slice(0,4);
$("phPct").textContent=p+"%";$("phPct").style.color=p>=90?"var(--market-caution)":"";
$("phPctNote").textContent=E?"Higher than "+p+"% of days since "+y0:"高于 "+y0+" 年以来 "+p+"% 的日子";
var w=Math.max(0,Math.min(100,cur/ath*100)).toFixed(1)+"%";$("phFill").style.width=w;$("phKnob").style.left=w;
$("phNow").textContent=(E?"Now ":"当前 ")+cur.toFixed(1)+"%";
$("phAth").textContent=(E?"All-time high ":"历史最高 ")+ath.toFixed(1)+"%";
var eras=[["2013","2016"],["2016","2020"],["2020","2024"],["2024",E?"now":"至今"]];
var html=st.peaks.map(function(r,i){var top=r.day===st.ath.day,era=eras[eras.length-st.peaks.length+i]||["",""];
return '<div class="ph-row'+(top?' top':'')+'"><span class="era">'+era[0]+'–'+era[1]+'</span><span class="bar"><i style="width:'+(+r.value/ath*100).toFixed(1)+'%"></i></span><span class="val">'+(+r.value).toFixed(1)+'%</span><span class="when">'+r.day+(top?(E?" · all-time high":" · 历史最高"):"")+'</span></div>'}).join("");
$("phPeaks").innerHTML=html;
var gap=cur-ath,y1=st.y1;
$("phNote").textContent=y1?(E?"1-year high "+(+y1.value).toFixed(1)+"% · "+y1.day.slice(0,7):"近 1 年最高 "+(+y1.value).toFixed(1)+"% · "+y1.day.slice(0,7)):"";
}
function overlay(){
var st=stats(),cv=$("lthPsilChart"),P=typeof lthPsilPlot!=="undefined"?lthPsilPlot:null;if(!st||!cv||!P||!P.rows||P.rows.length<2)return;
var rows=P.rows,maxPct=Math.max(60,Math.ceil(Math.max.apply(null,rows.map(function(r){return +r.value}))/10)*10);
var yPct=function(v){return P.y1-v/maxPct*P.ph},dpr=Math.min(2,window.devicePixelRatio||1),ctx=cv.getContext("2d");ctx.save();ctx.setTransform(dpr,0,0,dpr,0,0);
// 历史最高虚线（全历史口径，即使当前范围看不到那次峰值也画出）
var ya=yPct(+st.ath.value);if(ya>=P.y0-2){ctx.strokeStyle="#f7931a";ctx.globalAlpha=.7;ctx.setLineDash([5,4]);ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(P.x0,Math.round(ya)+.5);ctx.lineTo(P.x1,Math.round(ya)+.5);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1;
}
// 各周期峰值圆点
var idx={};rows.forEach(function(r,i){idx[r.day]=i});
st.peaks.forEach(function(pk){var i=idx[pk.day];if(i==null)return;var xx=P.x(i),yy=yPct(+pk.value);
ctx.fillStyle="#fff";ctx.strokeStyle="#f7931a";ctx.lineWidth=2;ctx.beginPath();ctx.arc(xx,yy,4,0,Math.PI*2);ctx.fill();ctx.stroke();
ctx.font="600 10px system-ui,-apple-system,sans-serif";ctx.fillStyle="#d9800f";ctx.textBaseline="bottom";ctx.textAlign=xx>P.x1-40?"right":xx<P.x0+40?"left":"center";ctx.fillText(pk.day.slice(0,4),xx,yy-6)});
ctx.restore();
}
["renderLthPsilModule","drawLthPsilChart"].forEach(function(n){var o=window[n];if(typeof o!=="function")return;window[n]=function(){var r=o.apply(this,arguments);try{paint();overlay()}catch(e){}return r}});
try{paint();overlay()}catch(e){}
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.3：顶底区间。门槛 = 过去 48 个月的分位（至少 24 个有效月），每月只用当时已知数据。
//  5 类指标先在类内平均，再合成综合分（0–100）：
//   估值利润：MVRV、NUPL、LTH NUPL、Reserve Risk、获利筹码占比、PSIL（取反）
//   短期情绪：STH NUPL；矿工：Puell；老币行为：1 年以上老币月度重新流通；趋势：Pi Cycle（111 日均线 ÷ 350 日均线×2）
//  底部区：综合分 ≤ 25。顶部区：Reserve Risk 分位 ≥ 75；若 Pi Cycle 或老币放量也 ≥ 75，记为「强」。
var KEY="btc_bitview_topbottom_v2",TTL=4*3600*1000,W=48,MIN=24,inited=false,M=null,loading=false;
// V26.4：GitHub 每天预先下载的月度序列（data/monthly.json）；缺失、超过 48 小时或缺组时回到直接请求 Bitview
if(!window.monthlyRaw){var _mp=null;window.monthlyRaw=function(ser){
if(!_mp)_mp=fetch("data/monthly.json?d="+new Date().toISOString().slice(0,10),{cache:"no-store"}).then(function(r){return r.ok?r.json():null}).catch(function(){return null});
return _mp.then(function(j){if(!j||j.v!==1||!j.groups)return null;var age=Date.now()-Date.parse(j.generated);if(!(age<48*3600*1000))return null;return j.groups[ser.join(",")]||null})}}
var SER_A=["date","lth_nupl","lth_supply_in_loss_share","utxos_over_1y_old_transfer_volume_sum_1m","price","nupl","sth_nupl","supply_in_profit_share","reserve_risk"];
var SER_B=["date","mvrv","puell_multiple","price_sma_111d","price_sma_350d_x2"];
// V27.5：顶部证据之一「长期持有者连续减持」需要的月度序列
var SER_C=["date","lth_supply_delta_1m"];
var FAMS=[["value",["mvrv","mnupl","nupl","rrl","sip","psilInv"],"估值利润","Valuation"],["sth",["snupl"],"短期情绪","Short-term"],["miner",["puell"],"矿工","Miners"],["old",["rev"],"老币行为","Old coins"],["trend",["pi"],"趋势","Trend"]];
function $(id){return document.getElementById(id)}
function E(){return window.BTC_LANG==="en"}
function num(v){if(v==null||v==="")return null;v=+v;return Number.isFinite(v)?v:null}
function pt(v){return v==null?"--":(v>=0?"+":"")+(v*100).toFixed(0)+"%"}
var P=null;
function rp(a,i){if(i+1<MIN)return null;var lo=Math.max(0,i-W+1),n=0,c=0;for(var j=lo;j<=i;j++){c++;if(a[j]<=a[i])n++}return n/c*100}
function rpCol(a){var out=[];for(var i=0;i<a.length;i++){if(a[i]==null){out.push(null);continue}var n=0,c=0;for(var j=Math.max(0,i-W+1);j<=i;j++){if(a[j]==null)continue;c++;if(a[j]<=a[i])n++}out.push(c>=MIN?n/c*100:null)}return out}
function prep(){
var col=function(k){return M.map(function(r){return r[k]})};
P={};["mvrv","mnupl","nupl","rrl","sip","psil","snupl","puell","rev","pi"].forEach(function(k){P[k]=rpCol(col(k))});
P.psilInv=P.psil.map(function(v){return v==null?null:100-v});
}
function lthDist(i){var x=M[i]&&M[i].lth;if(x==null||!(x<0))return false;var s3=0;for(var j=Math.max(0,i-2);j<=i;j++)s3+=(M[j].lth||0);return s3<0}
function mvrvDiv(i){var mv=M[i]&&M[i].mvrv;if(mv==null||!(mv>1.5))return false;var hp=0,hm=0;
for(var j=Math.max(0,i-24);j<=i;j++){if(M[j].price>hp)hp=M[j].price;if(j<i&&M[j].mvrv>hm)hm=M[j].mvrv}
return hm>0&&M[i].price>=.85*hp&&mv<=.85*hm}
function evalAt(i){
var fam={},vals=[];
FAMS.forEach(function(f){var xs=f[1].map(function(k){return P[k][i]}).filter(function(v){return v!=null});fam[f[0]]=xs.length?xs.reduce(function(a,b){return a+b},0)/xs.length:null;if(fam[f[0]]!=null)vals.push(fam[f[0]])});
var score=vals.length>=3?vals.reduce(function(a,b){return a+b},0)/vals.length:null;
if(score==null)return null;
var rr=P.rrl[i],pi=P.pi[i],rev=P.rev[i];
// V27.5：顶部区 = 三项证据满足两项
//   ① Reserve Risk 4 年分位 ≥ 75
//   ② 长期持有者连续减持：当月净减持，且近 3 个月合计也是净减持
//   ③ MVRV 背离：价格在近 2 年最高价的 85% 以内，MVRV 却比此前 2 年最高 MVRV 低 15% 以上（且 MVRV > 1.5，处在牛市阶段）
var eRR=rr!=null&&rr>=75,eLTH=lthDist(i),eDIV=mvrvDiv(i),cnt=(eRR?1:0)+(eLTH?1:0)+(eDIV?1:0);
var top=cnt>=2,strong=top&&((pi||0)>=75||(rev||0)>=75);
// V27.8：深度底部——长期持有者亏损供应占比 LTH_PSIL ≥ 42%。2013 年以来只在四次大底出现（2015-01～09、2018-11～2019-03、2022-11～12、2026-06～07），
// 第一次出现的月份之后最多再跌 0%～14%；出现时一定算底部区
var psil=M[i]&&M[i].psil,deep=psil!=null&&psil>=42;
return{score:score,fam:fam,rr:rr,pi:pi,rev:rev,eRR:eRR,eLTH:eLTH,eDIV:eDIV,cnt:cnt,psil:psil,deep:deep,bottom:score<=25.0001||deep,top:top&&!deep,strong:strong,r:M[i]};
}
function fmtClock(ts){
try{var d=new Date(ts||Date.now());return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")}catch(e){return ""}
}
function setFoot(msg){var el=$("ctFootStatus");if(el)el.textContent=msg}
async function fetchCols(ser,start,force){
var url=bitviewBulkUrl(ser,start).replace("index=day1","index=month1");
var raw=null;
if(!force&&start==="2012-01-01"&&window.monthlyRaw){raw=await window.monthlyRaw(ser)}
if(!raw){
raw=force?await fetch(url,{cache:"reload"}).then(function(r){if(!r.ok)throw new Error("http");return r.json()}):await tryFetch(url,15000);
}
var out={};
var cols=ser.map(function(n,i){return pickSeries(raw,n,i)});if(!cols.every(Array.isArray))throw new Error("bad");
for(var i=0;i<cols[0].length;i++){var m=String(cols[0][i]).slice(0,7);if(!/^\d{4}-\d{2}$/.test(m))continue;var o={};ser.forEach(function(n,k){if(k)o[n]=num(cols[k][i])});out[m]=o}
return out;
}
function syncRefreshBtns(busy){
var en=E(),txt=busy?(en?"Syncing…":"更新中…"):(en?"Sync":"更新");
["ctTopRefreshBtn","ctRefreshBtn","imRefreshBtn"].forEach(function(id){var b=$(id);if(b){b.disabled=!!busy;b.textContent=txt}});
}
async function load(force){
if(loading)return;
var en=E();
var c=null;try{c=JSON.parse(localStorage.getItem(KEY)||"null")}catch(e){}
if(!force&&c&&c.rows&&c.rows.length){
M=c.rows;prep();render();
var lastM=M[M.length-1]&&M[M.length-1].m||"";
setFoot((en?"Data · ":"数据日 ")+lastM+(c.ts?((en?" · synced ":" · 同步于 ")+fmtClock(c.ts)):""));
}
if(!force&&c&&Date.now()-c.ts<TTL)return;
loading=true;
syncRefreshBtns(true);
if(force)setFoot(en?"Fetching latest Bitview monthly data…":"正在直连 Bitview 拉取最新月度数据…");
try{
var A=await fetchCols(SER_A,"2012-01-01",!!force),B=await fetchCols(SER_B,"2012-01-01",!!force).catch(function(){return {}}),C=await fetchCols(SER_C,"2012-01-01",!!force).catch(function(){return {}});
var rows=Object.keys(A).sort().map(function(m){var a=A[m],b=B[m]||{};
return{m:m,nupl:a.lth_nupl,psil:a.lth_supply_in_loss_share,rev:a.utxos_over_1y_old_transfer_volume_sum_1m,price:a.price,mnupl:a.nupl,snupl:a.sth_nupl,sip:a.supply_in_profit_share,
rrl:a.reserve_risk>0?Math.log10(a.reserve_risk):null,mvrv:b.mvrv,lth:(C[m]||{}).lth_supply_delta_1m,puell:b.puell_multiple,pi:b.price_sma_111d>0&&b.price_sma_350d_x2>0?b.price_sma_111d/b.price_sma_350d_x2:null}}).filter(function(r){return r.price>0&&r.nupl!=null});
if(rows.length<36)throw new Error("short");
var nowTs=Date.now();
M=rows;prep();try{localStorage.setItem(KEY,JSON.stringify({ts:nowTs,rows:rows}))}catch(e){}
render();
var lm=rows[rows.length-1]&&rows[rows.length-1].m||"";
setFoot((E()?"Data · ":"数据日 ")+lm+(E()?" · updated ":" · 已于 ")+fmtClock(nowTs)+(E()?"":" 更新"));
}catch(e){
if(force)setFoot(E()?"Sync failed — tap Sync to retry":"更新超时，请稍后重试");
if(!M){$("cycleThermo").dataset.unavailable="true";$("ctHeadline").textContent=E()?"Unavailable":"暂不可用";$("ctDetail").textContent=E()?"Bitview monthly history could not be loaded; it will retry.":"Bitview 月度历史暂时无法读取，稍后自动重试。";var f=$("ctFresh");f.textContent=E()?"Unavailable":"暂不可用";f.className="fresh-badge warn"}
}finally{
loading=false;
syncRefreshBtns(false);
}
}
// V26.4：底部仪表 = 100 − 综合分（≥ 75 即综合分 ≤ 25，进入底部区）；顶部仪表 = Reserve Risk 4 年分位（≥ 75 进入顶部区）
function gauge(el,val,on,note,pill,sig){
if(!el)return;var L=216.77,v=Math.max(0,Math.min(100,val==null?0:val));
var at=function(p){var a=(135+2.7*p)*Math.PI/180;return [60+46*Math.cos(a),60+46*Math.sin(a)]};
var arc=el.querySelector(".tbg2-arc"),zone=el.querySelector(".tbg2-zone"),notch=el.querySelector(".tbg2-notch"),knob=el.querySelector(".tbg2-knob");
arc.style.strokeDasharray=(L*v/100).toFixed(1)+" "+L.toFixed(1);
zone.style.strokeDasharray="0 "+(L*.75).toFixed(1)+" "+(L*.25).toFixed(1)+" "+L.toFixed(1);
var n=at(75),k=at(v);notch.setAttribute("cx",n[0].toFixed(1));notch.setAttribute("cy",n[1].toFixed(1));knob.setAttribute("cx",k[0].toFixed(1));knob.setAttribute("cy",k[1].toFixed(1));
knob.style.opacity=val==null?0:1;
el.classList.toggle("on",!!on);el.querySelector(".tbg2-center b").textContent=val==null?"--":Math.round(v);
el.querySelector(".tbg2-center small").textContent=note;el.querySelector(".tbg2-pill").textContent=pill;
var ft=el.querySelector(".tbg2-foot");if(ft){var en=window.BTC_LANG==="en";ft.textContent=(sig?(en?"Signals ":"信号 ")+sig+" · ":"")+(en?ft.dataset.baseEn:ft.dataset.base)}
}
function gauges(v,en){
var b=100-v.score,cnt=function(id){var e=$(id);var t=e?String(e.textContent||"").trim():"";return /\d/.test(t)?t.replace(/\s+/g,""):""};
var bc=cnt("csBottomCount"),tc=cnt("csTopCount");
gauge($("tbgBottom"),b,v.bottom,v.bottom?(en?"in zone":"已进入"):(en?Math.ceil(75-b)+" pts to go":"还差 "+Math.ceil(75-b)+" 分"),v.bottom?(v.deep?(en?"Deep bottom":"深度底部"):(en?"Bottom zone":"底部区")):(en?"Not in zone":"未进入"),bc);
var tv=[8,45,80,100][v.cnt]||0,tg=$("tbgTop");
gauge(tg,tv,v.top,v.top?(en?"in zone":"已进入"):(en?(2-v.cnt)+" more to go":"还差 "+(2-v.cnt)+" 项"),v.top?(v.strong?(en?"Top · strong":"顶部区 · 强"):(en?"Top zone":"顶部区")):(en?"Not in zone":"未进入"),tc);
if(tg){var cb=tg.querySelector(".tbg2-center b");if(cb)cb.textContent=v.cnt+"/3"}
}
function famColor(v){return v==null?"var(--text-tertiary)":v<=25?"var(--market-positive)":v>=75?"var(--market-negative)":v>=60?"var(--market-caution)":"var(--text-secondary)"}
function render(){
if(!M||!P)return;var en=E(),i=M.length-1,v=evalAt(i);if(!v)return;
var st=$("ctStatus");st.className="ct-status"+(v.bottom?" bottom":v.top?" top":"");
delete $("cycleThermo").dataset.unavailable;
$("ctHeadline").textContent=v.bottom?(v.deep?(en?"Bottom zone · deep":"底部区 · 深度"):(en?"Bottom zone":"底部区")):v.top?(v.strong?(en?"Top zone · strong":"顶部区 · 强"):(en?"Top zone":"顶部区")):(en?"Neutral":"中性区间");
$("ctDetail").textContent=v.bottom?(v.deep?(en?"Long-term holders in loss "+Math.round(v.psil)+"% (≥ 42%): seen only at the 2015, 2018, 2022 and 2026 bottoms.":"长期持有者浮亏 "+Math.round(v.psil)+"%（≥ 42%）：只在 2015、2018、2022、2026 年四次大底出现过。"):(en?"Composite ≤ 25. Past bottoms all landed in this zone.":"综合分 ≤ 25。历史底部都出现在这一区间。")):v.top?(en?v.cnt+" of 3 top signals present. Pair with risk control below.":"顶部证据满足 "+v.cnt+" / 3。配合下方风控使用。"):(en?"Neither zone is active this month.":"本月不在底部区，也不在顶部区。");
$("ctNeedle").style.left=Math.max(2,Math.min(98,v.score)).toFixed(1)+"%";
$("ctNow").textContent=(en?"Composite ":"综合分 ")+Math.round(v.score);
$("tbFams").innerHTML=FAMS.map(function(f){var x=v.fam[f[0]];return '<div class="tb-fam"><span>'+(en?f[3]:f[2])+'</span><i><b style="width:'+(x==null?0:x.toFixed(0))+'%;background:'+famColor(x)+'"></b></i><em style="color:'+famColor(x)+'">'+(x==null?"--":Math.round(x))+'</em></div>'}).join("");
var ok=function(b){return b?'<b class="tb-ok">✓</b>':'<b class="tb-no">—</b>'};
$("tbTop").innerHTML='<div class="tb-top-title">'+(en?"Top zone · 2 of 3":"顶部区 · 三项满足两项")+'<small>'+(en?"Strong if Pi Cycle or old coins moving also ≥ 75":"Pi Cycle 或老币放量也 ≥ 75 时为「强」")+'</small></div>'
+'<div class="tb-top-row">'+ok(v.eRR)+'<span>'+(en?"Reserve Risk ≥ 75th pct":"Reserve Risk ≥ 75% 分位")+'</span><em>'+(v.rr==null?"--":Math.round(v.rr)+"%")+'</em></div>'
+'<div class="tb-top-row">'+ok(v.eLTH)+'<span>'+(en?"Long-term holders keep selling":"长期持有者连续减持")+'</span><em>'+(v.r.lth==null?"--":(v.r.lth>=0?"+":"−")+(en?(Math.abs(v.r.lth)/1e3).toFixed(0)+"K":(Math.abs(v.r.lth)/1e4).toFixed(1)+"万"))+'</em></div>'
+'<div class="tb-top-row">'+ok(v.eDIV)+'<span>'+(en?"MVRV lags new highs":"MVRV 背离")+'</span><em>'+(v.r.mvrv==null?"--":v.r.mvrv.toFixed(2))+'</em></div>';
// 历史：连续同类月份合并为一段
var eps=[],cur=null;
for(var k=0;k<M.length;k++){var e=evalAt(k);var t=e?(e.bottom?"b":e.top?(e.strong?"T":"t"):null):null;
if(t&&cur&&(cur.t===t||(cur.t!=="b"&&t!=="b"))&&cur.end===k-1){cur.end=k;if(t==="T")cur.t="T"}else if(t){cur={t:t,start:k,end:k};eps.push(cur)}else cur=null}
var fw=function(k,n){return k+n<M.length?M[k+n].price/M[k].price-1:null};
var html='<div class="ct-row h"><span>'+(en?"Months":"月份")+'</span><span>'+(en?"Zone":"区间")+'</span><span>'+(en?"+3M":"3 个月后")+'</span><span>'+(en?"+6M":"6 个月后")+'</span></div>';
eps.slice().reverse().forEach(function(p){var a=M[p.start].m,b=M[p.end].m;
html+='<div class="ct-row"><span>'+a+(b!==a?" – "+b:"")+'</span><span class="'+(p.t==="b"?"t-b":"t-t")+'">'+(p.t==="b"?(en?"Bottom":"底部区"):p.t==="T"?(en?"Top · strong":"顶部区 · 强"):(en?"Top":"顶部区"))+'</span><span>'+pt(fw(p.start,3))+'</span><span>'+pt(fw(p.start,6))+'</span></div>'});
$("ctHistory").innerHTML=html;
var f=$("ctFresh");if(f){f.textContent=(en?"Data date · ":"数据日 · ")+v.r.m;f.className="fresh-badge good"}
if(!loading)syncRefreshBtns(false);
try{gauges(v,en)}catch(e){}
// V27.9：底部确认——近 24 个月里 LTH_PSIL 冲上过 42%，之后回落 8 个百分点以上（2015-10、2019-05、2023-01、2026-08 都是这样确认的）
try{var cf=$("ctConfirm");if(!cf){var dt=$("ctDetail");if(dt){cf=document.createElement("p");cf.id="ctConfirm";cf.className="ct-confirm";dt.insertAdjacentElement("afterend",cf)}}
if(cf){var pk=-1,pkv=0;for(var q=Math.max(0,i-24);q<=i;q++){var pv=M[q].psil;if(pv!=null&&pv>=42&&pv>=pkv){pk=q;pkv=pv}}
var cur=M[i].psil,txt="";
if(pk>=0&&cur!=null){
if(cur>=42)txt=en?"Deep bottom in progress · long-term holders in loss "+Math.round(cur)+"%":"深度底部进行中 · 长期持有者浮亏 "+Math.round(cur)+"%";
else{var cm=null;for(var q2=pk+1;q2<=i;q2++){if(M[q2].psil!=null&&M[q2].psil<=pkv-8){cm=M[q2].m;break}}
if(cm)txt=en?"Bottom confirmed in "+cm+" · LTH in loss fell from "+Math.round(pkv)+"% to "+Math.round(cur)+"%":"底部已确认（"+cm+"）· 长期持有者浮亏从 "+Math.round(pkv)+"% 回落到 "+Math.round(cur)+"%"}}
cf.textContent=txt;cf.hidden=!txt}}catch(e){}
window.__TB={zone:v.bottom?"bottom":v.top?(v.strong?"topStrong":"top"):"neutral",score:v.score,month:v.r.m,risk:"off"};
var IND={};["mvrv","mnupl","nupl","rrl","sip","psil","snupl","puell","rev","pi"].forEach(function(k){IND[k]={v:M[i][k],p:P[k][i],prev:i>0?M[i-1][k]:null}});window.__TBD={fam:v.fam,ind:IND,month:v.r.m};
try{risk()}catch(e){}
try{document.dispatchEvent(new CustomEvent("tb:update"))}catch(e){}
}
// V26 Beta 22：牛市后期风控——NUPL 确认进入牛市后期后，月线收盘较本轮最高回撤 20% 时提示一次。
function risk(){
var en=E(),nu=M.map(function(r){return r.nupl}),n=M.length,nrs=[];for(var i=0;i<n;i++)nrs.push(rp(nu,i));
var hi=null,hiI=null,armed=false,evs=[],state=[];
for(var k=0;k<n;k++){var late=false;for(var j=Math.max(0,k-12);j<=k;j++)if((nrs[j]||0)>=85)late=true;
if(late){if(hi==null||M[k].price>hi){hi=M[k].price;hiI=k;armed=true}var dd=M[k].price/hi-1;
if(armed&&dd<=-0.2){var mn=Infinity;for(var q=k;q<Math.min(n,k+19);q++)mn=Math.min(mn,M[q].price);evs.push({k:k,hiI:hiI,ratio:M[k].price/hi,after:k+1<n?mn/M[k].price-1:null});armed=false}
state[k]={late:true,hi:hi,hiI:hiI,dd:dd,armed:armed}}
else{hi=null;armed=false;state[k]={late:false}}}
var cur=state[n-1],box=$("ctRisk"),maxNr=0;for(var t=Math.max(0,n-13);t<n;t++)maxNr=Math.max(maxNr,nrs[t]||0);
var money=function(v){return "$"+Math.round(v).toLocaleString("en-US")};
box.className="psil-hist ct-risk"+(cur.late?(cur.armed?" watch":" fire"):"");
if(window.__TB)window.__TB.risk=!cur.late?"off":cur.armed?"watch":"fired";if(window.__TB&&cur.late&&cur.armed)window.__TB.dd=cur.dd;
if(!cur.late){
$("crState").textContent=en?"Not active":"未启动";
$("crSub").textContent=en?"Starts at NUPL 85th pct (12-month high "+Math.round(maxNr)+"%)":"NUPL 达 85% 分位后启动（近 12 月最高 "+Math.round(maxNr)+"%）";
$("crFill").style.width="0%";$("crKnob").style.left="0%";$("crNow").textContent=en?"Inactive":"未启动";
$("crNote").textContent=en?"Inactive outside a late bull market.":"仅在牛市后期启动。";
}else{
var dd=cur.dd,p=Math.max(0,Math.min(100,-dd/0.2*100));
$("crFill").style.width=p+"%";$("crKnob").style.left=p+"%";
$("crNow").textContent=(en?"Now ":"当前 ")+(dd*100).toFixed(1)+"%";
$("crSub").textContent=(en?"Cycle high monthly close ":"本轮最高月线收盘 ")+money(cur.hi)+" · "+M[cur.hiI].m;
if(cur.armed){$("crState").textContent=(dd*100).toFixed(1)+"%";
$("crNote").textContent=en?"Prompt below "+money(cur.hi*0.8)+" (−20%). Fires after the top by design.":"月线收盘低于 "+money(cur.hi*0.8)+"（−20%）时提示。规则必然在顶部之后触发。"}
else{$("crState").textContent=en?"Triggered":"已提示";
$("crNote").textContent=en?"20%+ below the cycle high: the point your plan named. Resets on a new high.":"已较本轮高点回撤 20% 以上：按你预设的计划执行。创新高后重置。"}
}
var html='<div class="ct-row r4 h"><span>'+(en?"Prompt":"提示月份")+'</span><span>'+(en?"Cycle high":"本轮高点")+'</span><span>'+(en?"Price vs high":"占高点")+'</span><span>'+(en?"Lower within 18M":"之后最低")+'</span></div>';
evs.slice().reverse().forEach(function(e){html+='<div class="ct-row r4"><span>'+M[e.k].m+'</span><span>'+M[e.hiI].m+'</span><span>'+Math.round(e.ratio*100)+'%</span><span style="color:var(--market-negative)">'+(e.after==null?"--":pt(e.after))+'</span></div>'});
$("crHistory").innerHTML=html;
try{var zs=[],gb=[],gt=[],gd=[],gp=[];for(var q=0;q<n;q++){var ev=evalAt(q);zs.push(ev?(ev.bottom?"b":ev.top?(ev.strong?"T":"t"):"n"):"n");gb.push(ev&&ev.score!=null?100-ev.score:null);gt.push(ev?ev.cnt:null);gd.push(!!(ev&&ev.deep));gp.push(ev&&ev.psil!=null?ev.psil:null)}
window.__TBM={rows:M.map(function(r){return{m:r.m,price:r.price}}),zone:zs,risk:evs.map(function(e){return e.k}),gBottom:gb,gTop:gt,deep:gd,psil:gp};
document.dispatchEvent(new CustomEvent("tbm:update"))}catch(e){}
try{var H=[];for(var q=0;q<n;q++){var ev2=evalAt(q);H.push({m:M[q].m,price:M[q].price,zone:ev2?(ev2.bottom?"b":ev2.top?"t":"n"):null,prompt:false})}
evs.forEach(function(e){if(H[e.k])H[e.k].prompt=true});window.__TBHist=H;document.dispatchEvent(new CustomEvent("tb:hist"))}catch(e){}
}
function init(){
if(inited)return;inited=true;
["ctTopRefreshBtn","ctRefreshBtn","imRefreshBtn"].forEach(function(id){
var rb=$(id);
if(rb){
rb.textContent=E()?"Sync":"更新";
rb.addEventListener("click",function(e){e.stopPropagation();load(true)});
}
});
load(false);
}
window.__tbmInit=init;
window.__tbmRefresh=function(){load(true)};
if(typeof lazySection==="function")lazySection("cycleThermo",init);else init();
setTimeout(init,2500);  // 首页「今日结论」需要这份结果
document.addEventListener("toggle",function(e){if(e.target&&e.target.open&&e.target.querySelector&&e.target.querySelector("#cycleThermo"))init()},true);
})();

;/*EXT_SEP*/
// Liquid Glass UI WebGL2 Engine & GlassLens Controller (adapted from github.com/bilalgursen/liquid-glass, MIT)
(function(){
"use strict";
function stepSpring(s        , target        , { omega, zeta }                                 , dt        ) {
const d = s.x - target
if (zeta > 0.9995) {
const b = s.v + omega * d
const e = Math.exp(-omega * dt)
s.x = target + (d + b * dt) * e
s.v = (s.v - omega * b * dt) * e
} else {
const wd = omega * Math.sqrt(1 - zeta * zeta)
const b = (s.v + zeta * omega * d) / wd
const e = Math.exp(-zeta * omega * dt)
const cos = Math.cos(wd * dt)
const sin = Math.sin(wd * dt)
const x = (d * cos + b * sin) * e
s.x = target + x
s.v = e * wd * (b * cos - d * sin) - zeta * omega * x
}
const scale = Math.max(1, Math.abs(target))
const settled = Math.abs(s.x - target) < 5e-4 * scale && Math.abs(s.v) < 0.005 * scale
if (settled) {
s.x = target
s.v = 0
}
return !settled
}
const GLOW = {
amount: 3.55,
stack: 3,
select: 0.45,
selectReach: 1.6,
selectSpread: 1.2,
selectLeave: 0.5,
reach: 1.65,
spread: 3,
hold: 0.2,
riseSpeed: 60,
fadeSpeed: 5.5,
spreadSpeed: 5,
cover: 0.9,
coverUntil: 0.1,
coverFadeSpeed: 10,
halo: 0.35,
}
const MIRROR = {
line: 1,
band: 0.7,
depth: 0.58,
fall: 1,
soft: 1,
gain: 1.8,
dim: 0.65,
under: 0.08,
underFull: 0.24,
reach: 0.55,
reachMin: 24,
reachMax: 96,
near: 0.25,
mid: 0.35,
far: 0.4,
bounce: 0.6,
tint: 1,
}
const GLOW_SMALL              = { ...GLOW, reach: 0.7, spread: 0.7, riseSpeed: 24, coverUntil: 0.5 }
const GLOW_BRIEF = { hold: 0.05, riseSpeed: 90, fadeSpeed: 11, spreadSpeed: 10 }
const MORPH_GLOW              = { ...GLOW, stack: 3.5, hold: 0.5 }
const MORPH_GLOW_SMALL              = { ...GLOW_SMALL, stack: MORPH_GLOW.stack, hold: MORPH_GLOW.hold }
const LIGHT = {
on: true,
strength: 0.3,
strengthDark: 0.16,
press: 1,
size: 0.9,
sizeMin: 36,
sizeMax: 180,
rise: 0.24,
riseBounce: 0.2,
fade: 0.42,
}
const SPRINGS = {
press: { omega: 16, zeta: 0.6 },
hoverX: { omega: 17, zeta: 0.42 },
hoverY: { omega: 12, zeta: 0.34 },
dropletOut: { omega: 5, zeta: 0.72 },
dropletIn: { omega: 13, zeta: 0.7 },
budBody: { omega: 9, zeta: 0.6 },
budOut: { omega: 10.8, zeta: 0.75 },
budIn: { omega: 31.46, zeta: 1 },
slide: { omega: 14, zeta: 0.75 },
drag: { omega: 40, zeta: 0.999 },
}
const PULL = {
on: true,
smallUntil: 72,
smallReach: 4,
smallReachPerPx: 0.15,
reach: 3,
reachPerPx: 0.04,
reachMax: 10,
resistance: 0.55,
follow: 0.18,
followPerPx: 5e-4,
release: 0.5,
releaseBounce: 0.42,
stretch: 0.5,
stretchPerSpeed: 7e-5,
stretchPerDrift: 5e-5,
smallStretchMax: 0.2,
stretchMax: 0.12,
driftIn: 12,
driftOut: 10,
}
const COHESION = {
on: true,
reach: 1.2,
reachMin: 2,
reachMax: 6,
light: 0.07,
lightFade: 1,
}
function cohesionSoftness(height        ) {
if (!COHESION.on) return 0
return Math.min(Math.max(COHESION.reach * height, COHESION.reachMin), Math.max(COHESION.reachMin, COHESION.reachMax))
}
const BUD = {
wait: 0.117,
lead: 0.05,
stagger: 0.02,
from: 0.5,
seed: 0.35,
grown: 0.55,
grownStep: 0.05,
overshoot: 0.06,
softness: 0.26,
}
const HANDED_ON = new WeakSet       ()
const QUICK = {
stretch: { open: 2.12, close: 1.12 },
morph: { open: 3.4, close: 2.08 },
menu: { open: 0.4, close: 0.27 },
}
let tempoNow             = 'default'
const tempoListeners = new Set            ()
const glassTempo = () => tempoNow
function setGlassTempo(tempo            ) {
tempoNow = tempo
if (typeof document !== 'undefined') {
if (tempo === 'quick') document.documentElement.dataset.glassTempo = 'quick'
else delete document.documentElement.dataset.glassTempo
}
tempoListeners.forEach((l) => l())
}
function onGlassTempo(listener            ) {
tempoListeners.add(listener)
return () => void tempoListeners.delete(listener)
}
const tempoOf = (own             ) => own ?? tempoNow
const TEMPO_CSS = `[data-glass-tempo=quick]{--glass-swap-time:.25s;--glass-swap-ease:cubic-bezier(0.23,1,0.32,1);--glass-letter-time:.25s;--glass-letter-ease:cubic-bezier(0.23,1,0.32,1)}
[data-glass-tempo=default]{--glass-swap-time:.38s;--glass-swap-ease:cubic-bezier(.2,.8,.2,1);--glass-letter-time:.4s;--glass-letter-ease:ease-out}`
function rubberBand(offset        , limit        , resistance = 0.55) {
if (!(limit > 0)) return 0
return Math.sign(offset) * limit * (1 - 1 / ((Math.abs(offset) * resistance) / limit + 1))
}
const GOOEY = {
weight: 6,
openSpeed: 11,
openDamping: 1,
closeSpeed: 26,
detachAt: 0.1,
snapSpeed: 5.6,
neckSoftness: 50,
neckPull: 11,
kick: 6,
recoilSpeed: 4,
recoilDamping: 1,
triggerJolt: 0,
panelJolt: 0,
triggerSag: 6,
itemsAt: 0.85,
itemsGap: 0.06,
itemsFade: 0.22,
smallNeckSoftness: 14,
smallEdgeFade: 1,
smallEdgeReach: 0.5,
smallNeck: 0.6,
smallNeckWide: 1.2,
}
const MORPH = {
openSpeed: 30,
openDamping: 1,
crossSpeed: 16,
crossDamping: 0.58,
pinch: 0,
calmSpeed: 12,
closePace: 1.7,
labelOut: 0.02,
contentFade: 0.75,
labelBlur: 0,
contentBlur: 5.5,
zoom: 1,
gooey: 0,
softness: 40,
seed: 1,
cornersFrom: 0.3,
weight: 8,
kick: 8,
swingSpeed: 17.5,
swingDamping: 0.6,
throw: 80,
openDelay: 0.1,
drop: 60,
dropDelay: 0.2,
dropSpeed: 9,
dropDamping: 1,
closeDelay: 0,
closeSoft: 1,
closeSpeed: 14,
closeFade: 0.12,
closeGlowReach: 1,
closeKick: 1,
frostFrom: 0,
frostTo: 0.05,
}
const MENU = {
open: 0.94,
openBounce: 0.18,
close: 0.56,
closeBounce: 0.1,
lead: 1.6,
follow: 1.4,
round: 0.34,
roundFrom: 0.35,
roundUntil: 0.8,
labelFrom: 0.02,
labelTo: 0.3,
labelBlur: 3,
contentFrom: 0.4,
contentTo: 0.9,
closeFade: 0.12,
contentBlur: 6,
frostFrom: 0,
frostTo: 0.3,
}
const lerp =(a        , b        , t        ) => a + (b - a) * t
const clamp = (v        , a = 0, b = 1) => Math.max(a, Math.min(b, v))
const smooth = (a        , b        , v        ) => {
const t = clamp((v - a) / (b - a))
return t * t * (3 - 2 * t)
}
const mixRgb = (a     , b     , t        )      => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
const rgbCss = (c     ) => `rgb(${Math.round(c[0] * 255)} ${Math.round(c[1] * 255)} ${Math.round(c[2] * 255)})`
const isVisibleColor = (c        ) => !!c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c) && !/\/\s*0\)$/.test(c)
function surfaceColorOf(el                )         {
for (let a = el; a; a = a.parentElement) {
const c = getComputedStyle(a).backgroundColor
if (isVisibleColor(c)) return c
}
return getComputedStyle(document.documentElement).colorScheme.includes('dark') ? 'black' : 'white'
}
const DESIGN_HEIGHT = 120
const DROP_NAMES = ['uDrops[0]', 'uDrops[1]', 'uDrops[2]', 'uDrops[3]']
const VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }
`
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uSize, uCenter, uHalf, uLightDir;
uniform float uUnit, uDevicePx, uRadius, uBevel, uBodyX, uBand, uFieldRadius;
uniform vec4 uCorners, uFieldCorners;
uniform vec3 uDrop;
uniform vec4 uDrops[4];
uniform float uDropCount;
uniform vec4 uBlob;
uniform vec2 uBlobShape, uBlobNeck, uBlobFade;
uniform float uRim, uCaustic, uInner, uTopRefl, uTopBase, uRimWidth, uFresnel;
uniform float uShadow, uShadowSoft, uShadowOffset, uShadowFlush;
uniform float uLightMix, uEdgeClear;
uniform vec3 uSurface, uColor, uBorder;
uniform float uBorderWidth, uBorderAlpha;
uniform vec4 uOutline;
uniform float uOutlineWidth;
uniform sampler2D uBack, uFront;
uniform float uTextured, uRefract, uMag, uDisp, uBlurCenter, uBlurEdge, uBlurShift, uFrost, uFrostBlur, uFrostMix;
uniform float uFrostEdge, uSaturation, uBendCurve, uEdgeBand;
uniform vec2 uRadial;
uniform vec4 uBezel;
uniform float uBezelShine;
uniform vec4 uGlow;
uniform vec2 uGlowHalo;
uniform float uGlowBlob;
uniform vec4 uLight;
uniform vec4 uBlobMat;
uniform vec4 uBlobLine;
uniform vec4 uBlobLook;
uniform sampler2D uFrostPic;
uniform vec4 uFrostPass;
uniform float uBackSkip;
uniform float uCssPx;
uniform sampler2D uAround;
uniform vec4 uAroundBox;
uniform float uAroundScale, uReach;
uniform vec4 uMirror, uSeen;
uniform vec2 uBounce;
uniform float uFall, uSoft;
uniform vec2 uUnder;
uniform float uNearCount;
uniform vec4 uNear[4], uNearShape[4], uNearTint[4], uNearLine[4], uNearLook[4], uNearShade[4], uNearMirror[4], uNearGlow[4], uNearLight[4];
uniform vec2 uNearPair[4];
uniform float uNearFade;
out vec4 outColor;
vec2 toUv(vec2 d) {
vec2 q = d * uUnit;
return clamp(vec2(q.x / uSize.x, 1.0 - q.y / uSize.y), vec2(0.0005), vec2(0.9995));
}
vec3 backdrop(vec2 st, float lod) {
vec4 c = textureLod(uBack, st, max(lod - uBackSkip, 0.0));
return c.rgb + (1.0 - c.a) * uSurface;
}
vec3 around(vec2 d, float spread) {
vec2 st = clamp((d - uAroundBox.xy) / uAroundBox.zw, vec2(0.002), vec2(0.998));
vec4 c = textureLod(uAround, vec2(st.x, 1.0 - st.y), log2(max(spread * uAroundScale, 1.0)));
return c.rgb + (1.0 - c.a) * uSurface;
}
vec3 frosted(vec2 p, float sigma) {
float lod = max(log2(sigma * 0.8 * uUnit) - 0.5, 0.0);
vec3 sum = vec3(0.0);
float total = 0.0;
for (int i = 0; i < 32; i++) {
float f = float(i) + 0.5;
float r = sqrt(f / 32.0) * 2.5 * sigma;
float a = f * 2.39996323;
float w = exp(-0.5 * r * r / (sigma * sigma));
sum += backdrop(toUv(p + r * vec2(cos(a), sin(a))), lod) * w;
total += w;
}
return sum / total;
}
vec3 bent(vec2 p, vec2 bend, float split, float lod) {
return vec3(
backdrop(toUv(p + bend * (1.0 + split)), lod).r,
backdrop(toUv(p + bend), lod).g,
backdrop(toUv(p + bend * (1.0 - split)), lod).b);
}
float roundRect(vec2 p, vec2 b, float r) {
vec2 q = abs(p) - b + r;
return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float bodyRect(vec2 p, vec4 r) {
return roundRect(p, uHalf, p.x < 0.0 ? (p.y < 0.0 ? r.x : r.w) : (p.y < 0.0 ? r.y : r.z));
}
float melt(float a, float b, float k) {
float h = clamp(0.5 + 0.5 * (a - b) / k, 0.0, 1.0);
return mix(a, b, h) - k * h * (1.0 - h);
}
float bodyShape(vec2 p) {
float body = bodyRect(p - vec2(uBodyX, 0.0), uCorners);
if (uDrop.y > 0.0) {
float d = length(p - vec2(uDrop.x, 0.0)) - uDrop.y;
float k = max(uDrop.z, 1e-3);
float h = clamp(0.5 + 0.5 * (d - body) / k, 0.0, 1.0);
body = mix(d, body, h) - k * h * (1.0 - h);
}
for (int i = 0; i < 4; i++) {
if (float(i) >= uDropCount) break;
body = melt(length(p - uDrops[i].xy) - uDrops[i].z, body, max(uDrops[i].w, 1e-3));
}
return body;
}
float blobSoft(vec2 p) {
float k = uBlobShape.y;
if (uBlobNeck.y > 0.0) {
float n = (p.x - uBlobNeck.x) / uBlobNeck.y;
k *= exp(0.2 - sqrt(n * n + 0.04));
}
if (uBlobFade.x > 0.0) {
float back = smoothstep(-uHalf.y, -uHalf.y + 2.0 * uHalf.y * max(uBlobFade.y, 0.01), p.y * sign(uBlob.y));
k *= mix(1.0, back, uBlobFade.x);
}
return max(k, 1e-3);
}
float selfShape(vec2 p) {
float s = bodyShape(p);
if (uBlobShape.y <= 0.0) return s;
return melt(roundRect(p - uBlob.xy, uBlob.zw, uBlobShape.x), s, blobSoft(p));
}
float nearBox(int i, vec2 p) {
return roundRect(p - uNear[i].xy, uNear[i].zw, uNearShape[i].x);
}
float shape(vec2 p) {
float s = selfShape(p);
for (int i = 0; i < 4; i++) {
if (float(i) >= uNearCount) break;
s = melt(nearBox(i, p), s, max(uNearShape[i].z, 1e-3));
}
return s;
}
float caster(vec2 p) {
return uBlobShape.y > 0.0 && uBlobLine.z > 0.5 ? bodyShape(p) : shape(p);
}
float field(vec2 p) {
float f = bodyRect(p - vec2(uBodyX, 0.0), uFieldCorners);
if (uBlobShape.y > 0.0) f = melt(roundRect(p - uBlob.xy, uBlob.zw, uBlobShape.x), f, blobSoft(p));
for (int i = 0; i < 4; i++) {
if (float(i) >= uNearCount) break;
f = melt(roundRect(p - uNear[i].xy, uNear[i].zw, uNearShape[i].y), f, max(uNearShape[i].z, 1e-3));
}
return f;
}
float dim(float k) { return pow(clamp(k, 0.0, 1.0), 1.0 / 2.2); }
vec3 dim(vec3 k) { return pow(clamp(k, 0.0, 1.0), vec3(1.0 / 2.2)); }
float height(vec2 p, float bevel) {
float t = pow(clamp(-shape(p) / bevel, 0.0, 1.0), 1.0 / 1.4);
return sqrt(1.0 - (1.0 - t) * (1.0 - t));
}
float radialRatio(float d) {
return clamp(1.0 - abs(d) / (min(uHalf.x, uHalf.y) * uEdgeBand / 0.35), 0.0, 1.0);
}
vec2 radialBend(vec2 q, float d) {
vec2 c = q - vec2(uBodyX, 0.0);
float k = pow(radialRatio(d), uBendCurve) * smoothstep(1.5 * uCssPx, -0.5 * uCssPx, d);
return -c / max(length(c), 1e-4) * k * uRadial;
}
vec3 frostedRadial(vec2 q, float dq, float sigma) {
float lod = max(log2(sigma * 0.8 * uUnit) - 0.5, 0.0);
vec3 sum = vec3(0.0);
float total = 0.0;
for (int i = 0; i < 32; i++) {
float f = float(i) + 0.5;
float r = sqrt(f / 32.0) * 2.5 * sigma;
float a = f * 2.39996323;
vec2 t = q + r * vec2(cos(a), sin(a));
float dt = shape(t);
float w = exp(-0.5 * r * r / (sigma * sigma)) * step(dt, 0.0);
sum += backdrop(toUv(uCenter + t + radialBend(t, dt)), lod) * w;
total += w;
}
return total > 1e-4 ? sum / total : backdrop(toUv(uCenter + q + radialBend(q, dq)), lod);
}
float frostDeep(float d) {
if (uFrostPass.x < 1.5) return 0.0;
float band = 4.0 * uFrostPass.y * uDevicePx;
return 1.0 - smoothstep(-band, -0.5 * band, d);
}
vec3 frostPicture() {
return texture(uFrostPic, gl_FragCoord.xy * uFrostPass.zw).rgb;
}
void main() {
bool pre = uFrostPass.x > 0.5 && uFrostPass.x < 1.5;
vec2 fc = pre ? gl_FragCoord.xy * uFrostPass.y : gl_FragCoord.xy;
float frostReach = pre ? 1.0 + 2.0 * uFrostPass.y * uDevicePx : 1.0;
vec2 px = vec2(fc.x, uSize.y - fc.y);
vec2 local = px / uUnit - uCenter;
float dist = shape(local);
float side = -1.0;
float share = 1.0;
float mine = dist;
float nearTotal = 1.0;
float nearT[4] = float[4](0.0, 0.0, 0.0, 0.0);
float nearD[4] = float[4](0.0, 0.0, 0.0, 0.0);
float scale = 1.0;
float bevel = uBevel;
float refract = uRefract;
float blurShift = uBlurShift;
float shadowAmount = uShadow;
float shadowSoft = uShadowSoft;
float shadowOffset = uShadowOffset;
float ny = local.y / uHalf.y;
float nx = (local.x - uBodyX) / uHalf.x;
float ly = local.y;
vec2 lightDir = uLightDir;
vec3 lineColor = uBorder;
float lineAlpha = step(1e-4, uBorderWidth) * uBorderAlpha;
float lineWidth = uBorderWidth;
vec3 mirrorShape = vec3(uMirror.z, uReach, uSoft);
float glowNear = 0.0;
float lightNear = 0.0;
float ownLight = 1.0;
if (uNearCount > 0.0) {
mine = selfShape(local);
float nearest = 1e9;
float sumScale = 1.0;
float sumBevel = uBevel;
float sumRefract = uRefract;
vec3 sumShadow = vec3(uShadow, uShadowSoft, uShadowOffset);
vec3 sumPlace = vec3(ny, nx, ly);
vec2 sumDir = uLightDir;
vec3 sumLine = uBorder * lineAlpha;
float sumAlpha = lineAlpha;
float sumWidth = uBorderWidth * lineAlpha;
vec3 sumMirror = mirrorShape;
float apartAll = 0.0;
float glowJoined = 0.0;
float lightJoined = 0.0;
for (int i = 0; i < 4; i++) {
if (float(i) >= uNearCount) break;
float d = nearBox(i, local);
nearD[i] = d;
nearest = min(nearest, d);
float t = clamp(0.5 + (mine - d) / max(uNearShape[i].z, 1e-3), 0.0, 1.0);
nearT[i] = t;
float r = t / max(1.0 - t, 1e-4);
nearTotal += r;
vec4 n = uNear[i];
sumScale += r * uNearShade[i].w;
sumBevel += r * uNearShape[i].w;
sumRefract += r * uNearLook[i].x;
sumShadow += r * uNearShade[i].xyz;
sumPlace += r * vec3((local.y - n.y) / n.w, (local.x - n.x) / n.z, local.y - n.y);
sumDir += r * vec2(cos(uNearLook[i].w), sin(uNearLook[i].w));
float a = uNearLine[i].w;
sumLine += r * a * uNearLine[i].rgb;
sumAlpha += r * a;
sumWidth += r * a * uNearLook[i].z;
sumMirror += r * uNearMirror[i].xyz;
float join = uNearPair[i].y * exp(-max(d - mine, 0.0) / max(uHalf.y * uNearFade, 0.5));
float apart = r * (1.0 - join);
apartAll += apart;
vec2 gd = (local - uNearGlow[i].xy) / max(uNearGlow[i].z, 1.0);
float glow = uNearGlow[i].w * exp(-dot(gd, gd));
float light = uNearLight[i].w * max(1.0 - length(local - uNearLight[i].xy) / max(uNearLight[i].z, 1e-3), 0.0);
glowNear += apart * glow;
lightNear += apart * light;
glowJoined += join * glow;
lightJoined += join * light;
}
side = mine - nearest;
share = clamp(0.5 - side / (4.0 * uDevicePx), 0.0, 1.0);
scale = sumScale / nearTotal;
bevel = sumBevel / nearTotal;
refract = sumRefract / nearTotal;
blurShift = uBlurShift + log2(max(scale, 1e-3));
shadowAmount = sumShadow.x / nearTotal;
shadowSoft = sumShadow.y / nearTotal;
shadowOffset = sumShadow.z / nearTotal;
ny = sumPlace.x / nearTotal;
nx = sumPlace.y / nearTotal;
ly = sumPlace.z / nearTotal;
if (dot(sumDir, sumDir) > 1e-6) lightDir = normalize(sumDir);
lineAlpha = sumAlpha / nearTotal;
if (sumAlpha > 1e-4) {
lineColor = sumLine / sumAlpha;
lineWidth = sumWidth / sumAlpha;
}
mirrorShape = sumMirror / nearTotal;
glowNear = glowNear / nearTotal + glowJoined;
lightNear = lightNear / nearTotal + lightJoined;
ownLight = 1.0 - apartAll / nearTotal;
}
float vFade = smoothstep(-0.1, 0.9, ny) * 0.92 + 0.08;
float outside = mix(smoothstep(-4.0 * scale, 14.0 * scale, dist), 1.0, uShadowFlush);
float near = 1.0 - smoothstep(-6.0 * scale, shadowSoft, caster(local - vec2(0.0, shadowOffset)));
float far = 1.0 - smoothstep(-10.0 * scale, shadowSoft * 1.5, caster(local - vec2(0.0, shadowOffset * 1.6)));
float border = min(min(px.x, px.y), min(uSize.x - px.x, uSize.y - px.y));
float sh = clamp((near + far) * shadowAmount * vFade * outside, 0.0, 0.85) * smoothstep(0.0, 14.0, border);
vec4 outsideCol = vec4(0.0, 0.0, 0.0, 1.0 - dim(1.0 - sh));
float glowAt = 0.0;
if (uGlow.w > 0.0) {
vec2 gd = (local - uGlow.xy) / max(uGlow.z, 1.0);
glowAt = uGlow.w * exp(-dot(gd, gd));
if (uGlowHalo.x > 0.5) {
float edgeDist = uGlowHalo.x > 1.5 ? roundRect(local - uBlob.xy, uBlob.zw, uBlobShape.x) : bodyRect(local - vec2(uBodyX, 0.0), uCorners);
float halo = glowAt * uGlowHalo.y * exp(-max(edgeDist, 0.0) / 28.0) * smoothstep(0.0, 14.0, border);
float pageL = max(dot(uSurface, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
float pageMax = max(max(uSurface.r, uSurface.g), uSurface.b);
float cover = clamp((pow(pageL, 1.0 / (1.0 + halo)) / pageL - 1.0) * pageMax / max(1.0 - pageMax, 1e-3), 0.0, 1.0);
outsideCol = vec4(uSurface / max(pageMax, 1e-3) * cover, cover + outsideCol.a * (1.0 - cover));
}
}
float aa = max(fwidth(dist), 1e-4);
float mask = 1.0 - smoothstep(-aa, aa, dist);
float cover = 1.0;
if (uNearCount > 0.0) {
outsideCol *= share;
float fade = 4.0 * uCssPx;
for (int i = 0; i < 4; i++) {
if (float(i) >= uNearCount) break;
float s = mine - nearD[i];
if (uNearPair[i].x > 0.5) cover *= step(s, fade + 2.0 * uDevicePx);
else cover *= smoothstep(fade, -fade, s);
}
if (cover <= 0.0 && !pre) {
outColor = outsideCol * (1.0 - mask);
return;
}
}
if (mask <= 0.0 && !pre) {
outColor = outsideCol;
return;
}
float lit = 1.0;
if (uBlobShape.y > 0.0) lit = 1.0 - smoothstep(-2.0, 8.0, bodyRect(local - vec2(uBodyX, 0.0), uCorners));
float own = (1.0 - lit) * uBlobLine.z;
float frostCover = mix(uFrost, uBlobMat.x, own);
float frostBlur = mix(uFrostBlur, uBlobMat.y, own);
float bendCurve = mix(uBendCurve, uBlobMat.z, own);
float edgeBand = mix(uEdgeBand, uBlobMat.w, own);
float e = 1.25 * scale;
float h = height(local, bevel);
vec2 grad = vec2(height(local + vec2(e, 0.0), bevel) - h, height(local + vec2(0.0, e), bevel) - h) / e;
vec3 normal = normalize(vec3(-grad * 42.0 * scale, 1.0));
float depth = clamp(1.0 - h, 0.0, 1.0);
float edge = 1.0 - smoothstep(0.0, bevel * edgeBand, -dist);
vec2 dir = normalize(vec2(shape(local + vec2(e, 0.0)) - dist, shape(local + vec2(0.0, e)) - dist) + 1e-6);
vec3 glass;
if (uTextured > 0.5 && uBezel.x > 0.0) {
float fd = field(local);
vec2 way = normalize(vec2(field(local + vec2(e, 0.0)) - fd, field(local + vec2(0.0, e)) - fd) + 1e-6);
float x = clamp(-dist / uBezel.x, 0.0, 1.0);
float pull = uBezel.y * (1.0 - sqrt((2.0 - x) * x));
vec2 middle = uCenter + vec2(uBodyX, 0.0);
vec2 base = middle + (local - vec2(uBodyX, 0.0)) / uBezel.z - way * pull;
vec2 spread = way * pull * uBezel.w;
bool split = dot(spread, spread) * uUnit * uUnit >= 0.04;
if (frostBlur > 0.0 && dist < frostReach) {
float deep = frostDeep(dist);
vec3 frost = deep > 0.0 ? frostPicture() : vec3(0.0);
if (deep < 1.0) {
vec3 here = split
? vec3(frosted(base + spread * 0.7778, frostBlur).r, frosted(base, frostBlur).g, frosted(base - spread * 0.7778, frostBlur).b)
: frosted(base, frostBlur);
frost = mix(here, frost, deep);
}
if (pre) {
outColor = vec4(frost, 1.0);
return;
}
glass = frost;
} else if (split) {
float wide = max(log2(max(length(spread) * uUnit / 3.0, 1.0)), 0.0);
vec3 a = backdrop(toUv(base + spread), wide);
vec3 b = backdrop(toUv(base + spread * 0.6667), wide);
vec3 c = backdrop(toUv(base + spread * 0.3333), wide);
vec3 d = backdrop(toUv(base), wide);
vec3 f = backdrop(toUv(base - spread * 0.3333), wide);
vec3 g = backdrop(toUv(base - spread * 0.6667), wide);
vec3 k = backdrop(toUv(base - spread), wide);
glass = vec3(
(a.r + b.r * 0.6667 + c.r * 0.3333) * 0.5,
(b.g * 0.3333 + c.g * 0.6667 + d.g + f.g * 0.6667 + g.g * 0.3333) / 3.0,
(f.b * 0.3333 + g.b * 0.6667 + k.b) * 0.5);
} else {
glass = backdrop(toUv(base), 0.0);
}
if (uSaturation != 1.0) glass = max(mix(vec3(dot(glass, vec3(0.2126, 0.7152, 0.0722))), glass, uSaturation), 0.0);
} else if (uTextured > 0.5 && (uRadial.x > 0.0 || uRadial.y > 0.0)) {
float ratio = radialRatio(dist);
float sharpLod = max(uBlurShift, 0.0);
if (uFrostBlur > 0.0 && dist < frostReach) {
float deep = frostDeep(dist);
vec3 frost = deep > 0.0 ? frostPicture() : vec3(0.0);
if (deep < 1.0) frost = mix(frostedRadial(local, dist, uFrostBlur * mix(1.0, uFrostEdge, pow(ratio, 1.3))), frost, deep);
if (pre) {
outColor = vec4(frost, 1.0);
return;
}
glass = uFrostMix < 1.0 ? mix(bent(uCenter + local, radialBend(local, dist), uDisp * 0.35, sharpLod), frost, uFrostMix) : frost;
} else {
glass = bent(uCenter + local, radialBend(local, dist), uDisp * 0.35, sharpLod);
}
if (uSaturation != 1.0) glass = max(mix(vec3(dot(glass, vec3(0.2126, 0.7152, 0.0722))), glass, uSaturation), 0.0);
} else if (uTextured > 0.5) {
float bendEdge = edge;
vec2 bendDir = dir;
if (uBand > 0.0) {
float fd = field(local);
bendDir = normalize(vec2(field(local + vec2(e, 0.0)) - fd, field(local + vec2(0.0, e)) - fd) + 1e-6);
bendEdge = 1.0 - smoothstep(0.0, uBand, -fd);
}
vec2 magnified = local / (uMag * h + 1.0);
vec2 bend = -bendDir * refract * pow(bendEdge, bendCurve);
float split = uDisp * 0.35 * (1.0 - own);
float lod = max(mix(uBlurCenter, uBlurEdge, pow(bendEdge, 1.3)) + blurShift, 0.0);
vec2 at = uCenter + magnified;
if (frostBlur > 0.0 && dist < frostReach) {
float deep = frostDeep(dist);
vec3 frost = deep > 0.0 ? frostPicture() : vec3(0.0);
if (deep < 1.0) frost = mix(frosted(at + bend, frostBlur * mix(1.0, uFrostEdge, pow(bendEdge, 1.3))), frost, deep);
if (pre) {
outColor = vec4(frost, 1.0);
return;
}
glass = uFrostMix < 1.0 ? mix(bent(at, bend, split, lod), frost, uFrostMix) : frost;
} else {
glass = bent(at, bend, split, lod);
}
float vivid = mix(uSaturation, uBlobLook.w, own);
if (vivid != 1.0) glass = max(mix(vec3(dot(glass, vec3(0.2126, 0.7152, 0.0722))), glass, vivid), 0.0);
} else {
glass = mix(uSurface, uColor, 1.0 - edge * uEdgeClear);
}
if (pre) {
outColor = vec4(0.0);
return;
}
float top = ((1.0 - smoothstep(-0.05, 0.75, ny)) * (1.0 - nx * 0.12) * uTopRefl * 0.6 + uTopBase) * lit;
vec3 topDim = dim(1.0 - vec3(1.0, 1.0, 0.72) * top);
glass *= topDim;
vec3 seenThrough = glass;
glass = mix(glass, mix(uColor, uBlobLook.rgb, own), frostCover * step(0.5, uTextured));
float mirrorShare = 1.0;
if (uNearCount > 0.0) {
vec3 sumLook = glass;
float sumW = 1.0;
float sumMirrors = 1.0;
for (int i = 0; i < 4; i++) {
if (float(i) >= uNearCount) break;
bool clearNear = uNearLook[i].y > 0.5;
float t = clearNear == (uTextured > 0.5) ? nearT[i] : (clearNear ? 0.0 : min(1.0, 2.0 * nearT[i]));
float w = t / max(1.0 - t, 1e-4);
vec3 look = clearNear ? mix(seenThrough, uNearTint[i].rgb, uNearTint[i].a) : mix(uSurface, uNearTint[i].rgb, 1.0 - edge * uEdgeClear) * topDim;
sumLook += w * look;
sumW += w;
sumMirrors += w * uNearMirror[i].w;
}
glass = sumLook / sumW;
mirrorShare = sumMirrors / sumW;
for (int i = 0; i < 4; i++) {
if (float(i) >= uNearCount) break;
mirrorShare *= 1.0 - 4.0 * nearT[i] * (1.0 - nearT[i]);
}
}
float up = clamp(-dir.y, 0.0, 1.0);
float right = clamp(dir.x, 0.0, 1.0);
float left = clamp(-dir.x, 0.0, 1.0);
float down = clamp(dir.y, 0.0, 1.0);
float inner = uInner * lit;
float innerBand = smoothstep(bevel * -0.19, bevel * -0.024, dist);
glass *= dim(1.0 - innerBand * (up + left * 0.6 + right * 0.3 + down * 0.15) * inner * 2.2);
float deepBand = smoothstep(bevel * -0.73, bevel * -0.13, dist);
glass *= dim(1.0 - deepBand * left * inner * 2.0);
float hx = (dist + bevel * 0.45) / (bevel * 0.26);
float ring = exp(-hx * hx);
glass *= dim(1.0 - ring * (right * 0.9 + up * 0.5 + left * 0.4 + down * 0.3) * inner * 1.5);
float fresnel = pow(clamp(1.0 - normal.z, 0.0, 1.0), 6.0);
float rimW = max(uDevicePx * 1.1, scale) * uRimWidth;
float rimLine = 1.0 - smoothstep(0.0, rimW * 1.6, abs(dist + rimW * 1.8));
float fall = exp(-(ly / (30.0 * scale)) * (ly / (30.0 * scale)));
float studio = right * right * fall * 0.9 + down * down * 0.2 + left * left * 0.55;
float lightCos = dot(dir, lightDir);
float facing = clamp(lightCos, 0.0, 1.0);
float away = clamp(-lightCos, 0.0, 1.0);
float aimed = facing * facing * 0.9 + away * away * 0.55;
float lean = uLightMix * 0.4;
float rimDir = mix(studio, aimed, lean);
float front = mix(right, facing, lean);
float back = mix(left, away, lean);
float into = clamp(-dist / mirrorShape.x, 0.0, 1.0);
float look = mirrorShape.y * (1.0 - into);
vec2 rimAt = uCenter + local - dir * dist;
vec2 across = vec2(-dir.y, dir.x) * mirrorShape.z * 0.7;
bool mirrors = uMirror.x + uMirror.y > 0.0 && into < 1.0;
float inside = min(uHalf.x, uHalf.y);
vec3 seen = vec3(0.0);
vec3 under = mirrors ? vec3(0.0) : uSurface;
for (int i = 0; i < 3; i++) {
float ahead = look * (0.4 + 0.3 * float(i));
vec2 at = rimAt + dir * ahead;
seen += (around(at, mirrorShape.z) * 0.4 + around(at + across, mirrorShape.z) * 0.3 + around(at - across, mirrorShape.z) * 0.3) * uSeen[i];
if (mirrors) {
vec2 below = rimAt - dir * min(ahead, inside);
under += (around(below, mirrorShape.z) * 0.4 + around(below + across, mirrorShape.z) * 0.3 + around(below - across, mirrorShape.z) * 0.3) * uSeen[i];
}
}
vec3 lies = abs(under - uSurface);
under = mix(uSurface, under, smoothstep(uUnder.x, uUnder.y, max(max(lies.r, lies.g), lies.b)));
float seenMax = max(max(seen.r, seen.g), seen.b);
vec3 bounce = mix(vec3(1.0), seen / max(seenMax, 1e-3), smoothstep(0.08, 0.5, seenMax) * uBounce.y);
vec3 rimCol = mix(vec3(1.0), bounce, down * 0.6);
rimCol = mix(rimCol, bounce * uBounce.x, back * 0.85);
glass += rimCol * (rimLine * rimDir * uRim + fresnel * front * uFresnel * step(0.001, uRim)) * lit;
vec3 differs = (seen - under) * uSeen.w;
float much = max(max(abs(differs.r), abs(differs.g)), abs(differs.b));
vec3 hue = differs / max(much, 1e-4);
much = min(much, 1.0);
float band = pow(1.0 - into, uFall) * uMirror.y * smoothstep(0.0, rimW * 1.8, -dist);
float mirror = min(lit * max(rimLine * uMirror.x, band), 1.0) * much * mirrorShare;
glass *= 1.0 - max(-hue, 0.0) * mirror * uMirror.w;
glass += max(clamp(under + hue, 0.0, 1.0) - glass, 0.0) * mirror;
float glassL = max(dot(glass, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
float glowHere = glowAt * mix(uGlowBlob, 1.0, lit);
if (uNearCount > 0.0) glowHere = glowHere * ownLight + glowNear;
glass *= pow(glassL, 1.0 / (1.0 + glowHere)) / glassL;
float white = uLight.w > 0.0 ? uLight.w * max(1.0 - length(local - uLight.xy) / max(uLight.z, 1e-3), 0.0) : 0.0;
if (uNearCount > 0.0) white = white * ownLight + lightNear;
if (white > 0.0) glass = mix(glass, vec3(1.0), min(white, 1.0));
glass += vec3(1.0, 0.92, 0.86) * smoothstep(0.72, 0.98, depth) * down * uCaustic * lit;
glass = mix(glass, lineColor, smoothstep(-lineWidth - aa, -lineWidth + aa, dist) * lineAlpha);
if (uOutlineWidth > 0.0) glass = mix(glass, uOutline.rgb, smoothstep(-uOutlineWidth - aa, -uOutlineWidth + aa, dist) * uOutline.a);
if (uBezelShine > 0.0) {
float toLight = abs(dir.x + dir.y);
float along = max(-dist, 0.0) / (1.22 * uCssPx * sqrt(max(1.0, toLight)));
if (along < 1.0) glass = mix(glass, vec3(1.0), uBezelShine * pow(min(1.0, toLight), 1.5) * (1.0 - pow(along, 1.5)));
}
glass = mix(glass, vec3(uBlobLine.w), smoothstep(-uBlobLine.x - aa, -uBlobLine.x + aa, dist) * uBlobLine.y * own);
vec4 col = mix(outsideCol, vec4(clamp(glass, 0.0, 1.0), 1.0), mask * cover);
vec4 fg = texture(uFront, gl_FragCoord.xy / uSize) * mask * cover * uFrost * step(0.5, uTextured);
outColor = fg + col * (1.0 - fg.a);
}
`
function createEngine()                     {
const glCanvas = document.createElement('canvas')
const gl = (window       ).__SG_DISABLE_WEBGL2 ? null : glCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false })
if (!gl) return null
const compile = (type        , src        ) => {
const s = gl.createShader(type)
if (!s) return null
gl.shaderSource(s, src)
gl.compileShader(s)
return s
}
const vs = compile(gl.VERTEX_SHADER, VERTEX)
const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT)
const program = gl.createProgram()
if (!vs || !fs || !program) return null
gl.attachShader(program, vs)
gl.attachShader(program, fs)
gl.linkProgram(program)
if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
for (const s of [vs, fs]) if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn('[liquid-glass] shader failed to compile', gl.getShaderInfoLog(s))
return null
}
gl.useProgram(program)
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
const attr = gl.getAttribLocation(program, 'a')
gl.enableVertexAttribArray(attr)
gl.vertexAttribPointer(attr, 2, gl.FLOAT, false, 0, 0)
const layer = () => {
const canvas = document.createElement('canvas')
return { canvas, ctx: canvas.getContext('2d') }
}
const filters = (mipmapped         ) => {
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
}
const texture = (mipmapped         ) => {
const tex = gl.createTexture()
gl.bindTexture(gl.TEXTURE_2D, tex)
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
filters(mipmapped)
if (mipmapped) gl.generateMipmap(gl.TEXTURE_2D)
return tex
}
const strip = layer()
const upload = (to         , from                   , mipmapped         , part              )              => {
const w = from.width
const h = from.height
if (!to.tex || to.w !== w || to.h !== h) {
if (to.tex) gl.deleteTexture(to.tex)
to.tex = gl.createTexture()
gl.bindTexture(gl.TEXTURE_2D, to.tex)
filters(mipmapped)
gl.texStorage2D(gl.TEXTURE_2D, mipmapped ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, gl.RGBA8, w, h)
to.w = w
to.h = h
part = null
} else gl.bindTexture(gl.TEXTURE_2D, to.tex)
if (part && strip.ctx) {
const sw = Math.min(w, Math.max(strip.canvas.width, part.w))
const sh = Math.min(h, Math.max(strip.canvas.height, part.h))
if (strip.canvas.width !== sw || strip.canvas.height !== sh) {
strip.canvas.width = sw
strip.canvas.height = sh
}
part = { x: Math.min(part.x, w - sw), y: Math.min(part.y, h - sh), w: sw, h: sh }
const c = strip.ctx
c.globalCompositeOperation = 'copy'
c.imageSmoothingEnabled = false
c.drawImage(from, part.x, part.y, part.w, part.h, 0, 0, part.w, part.h)
gl.texSubImage2D(gl.TEXTURE_2D, 0, part.x, h - part.y - part.h, gl.RGBA, gl.UNSIGNED_BYTE, strip.canvas)
} else {
part = null
gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, from)
}
if (mipmapped) gl.generateMipmap(gl.TEXTURE_2D)
return part ?? null
}
const back = layer()
const front = layer()
if (!back.ctx || !front.ctx) return null
const LAYER_SIZES = 12
const layersOf = new Map                ()
let layerUse = 0
const sized = (w        , h        ) => {
const l = layer()
l.canvas.width = w
l.canvas.height = h
return l
}
const layersFor = (w        , h        , fw        , fh        ) => {
const key = `${w}x${h}|${fw}x${fh}`
let l = layersOf.get(key)
if (!l) {
if (layersOf.size >= LAYER_SIZES) {
let oldest = ''
let least = Infinity
for (const [k, o] of layersOf) if (o.used < least) [oldest, least] = [k, o.used]
const gone = layersOf.get(oldest)
for (const o of gone ? [gone.back, gone.front] : []) if (o) o.canvas.width = o.canvas.height = 0
layersOf.delete(oldest)
}
layersOf.set(key, (l = { back: sized(w, h), front: null, used: 0 }))
}
if (fw && !l.front) l.front = sized(fw, fh)
l.used = ++layerUse
return l
}
const BACK_SKIP = { most: 2 }
const backSkipOf = (m           , dpr        ) => {
const r = m.refraction
if (!r || m.blob?.material || clamp(r.blurMix ?? 1) < 1) return 0
const soft = Math.max(0, r.blur ?? 0) * Math.min(1, Math.max(0.05, m.tune?.frostEdge ?? 1)) * dpr
return soft > 0 ? clamp(Math.floor(Math.log2(soft * 0.8) - 0.5), 0, BACK_SKIP.most) : 0
}
const painted = new Map                    ()
const around = layer()
if (!around.ctx) return null
const pictured             = []
const mirrored = new Map                     ()
const AROUND_SCALE = 0.5
const AROUND_EVERY = 400
const AROUND_WAIT = 2000
let busy = false
let ranLast = false
const blank = { back: texture(true), front: texture(false) }
gl.activeTexture(gl.TEXTURE3)
gl.bindTexture(gl.TEXTURE_2D, blank.front)
gl.activeTexture(gl.TEXTURE0)
const REPAINT_EVERY = 120
gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
gl.uniform1i(gl.getUniformLocation(program, 'uBack'), 0)
gl.uniform1i(gl.getUniformLocation(program, 'uFront'), 1)
gl.uniform1i(gl.getUniformLocation(program, 'uAround'), 2)
const FROST_PASS = { area: 150_000, sigma: 5, texel: 2.5, most: 3 }
gl.uniform1i(gl.getUniformLocation(program, 'uFrostPic'), 3)
const frostPassAt = gl.getUniformLocation(program, 'uFrostPass')
let frostPassHeld = 0
const frostPic = { tex: null                       , fbo: null                           , w: 0, h: 0, broken: false }
const frostRoom = (w        , h        ) => {
if (frostPic.broken) return false
if (frostPic.tex && frostPic.w >= w && frostPic.h >= h) return true
const tw = Math.max(frostPic.w, w)
const th = Math.max(frostPic.h, h)
if (frostPic.tex) gl.deleteTexture(frostPic.tex)
frostPic.tex = gl.createTexture()
gl.activeTexture(gl.TEXTURE3)
gl.bindTexture(gl.TEXTURE_2D, frostPic.tex)
filters(false)
gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, tw, th)
frostPic.fbo ??= gl.createFramebuffer()
gl.bindFramebuffer(gl.FRAMEBUFFER, frostPic.fbo)
gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, frostPic.tex, 0)
frostPic.broken = gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
gl.bindFramebuffer(gl.FRAMEBUFFER, null)
frostPic.w = tw
frostPic.h = th
return !frostPic.broken
}
const locations = new Map                                     ()
const u = (name        ) => {
if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name))
return locations.get(name) ?? null
}
const sent           = []
const names           = []
const sizes           = []
const set = (name        , a        , b         , c         , d         ) => {
names.push(name)
sizes.push(b === undefined ? 1 : c === undefined ? 2 : d === undefined ? 3 : 4)
sent.push(a, b ?? 0, c ?? 0, d ?? 0)
}
const held = new Map                                          ()
const send = () => {
for (let i = 0; i < names.length; i++) {
const at = i * 4
const a = sent[at]
const b = sent[at + 1]
const c = sent[at + 2]
const d = sent[at + 3]
let h = held.get(names[i])
if (h && h[0] === a && h[1] === b && h[2] === c && h[3] === d) continue
if (!h) held.set(names[i], (h = [a, b, c, d]))
else [h[0], h[1], h[2], h[3]] = [a, b, c, d]
const to = u(names[i])
if (sizes[i] === 1) gl.uniform1f(to, a)
else if (sizes[i] === 2) gl.uniform2f(to, a, b)
else if (sizes[i] === 3) gl.uniform3f(to, a, b, c)
else gl.uniform4f(to, a, b, c, d)
}
}
const shown = new WeakMap                                            ()
const views = new Set           ()
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
let dead = false
const probeCanvas = document.createElement('canvas')
probeCanvas.width = probeCanvas.height = 1
const probe = probeCanvas.getContext('2d', { willReadFrequently: true })
const ABSOLUTE = /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)|black|white|transparent)$/i
const resolved = new Map              ()
const resolveColor = (css        )       => {
if (!probe) return [1, 1, 1, 1]
const fixed = ABSOLUTE.test(css) && !/currentcolor/i.test(css)
const known = fixed ? resolved.get(css) : undefined
if (known) return [known[0], known[1], known[2], known[3]]
const span = document.createElement('span')
span.style.color = css
document.body.appendChild(span)
const computed = getComputedStyle(span).color
span.remove()
probe.clearRect(0, 0, 1, 1)
probe.fillStyle = computed
probe.fillRect(0, 0, 1, 1)
const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data
if (fixed) {
if (resolved.size > 400) resolved.clear()
resolved.set(css, [r / 255, g / 255, b / 255, a / 255])
}
return [r / 255, g / 255, b / 255, a / 255]
}
const pointer = { x: 0, y: 0, active: false, moved: false, mix: 0 }
const beam = { x: 0, y: 0, over: null                      , id: -1 }
const lights = new Map                ()
let relit = false
const hostOf = (v           ) => v.canvas.parentElement
const onBlob = (s     ) => !!s.blob && Math.abs(beam.x - (s.sx - s.bodyX + s.blob.x)) <= s.blob.hx && Math.abs(beam.y - (s.sy + s.blob.y)) <= s.blob.hy
const under = (v           , s     ) => {
if ((Math.abs(beam.x - s.sx) > s.hx || Math.abs(beam.y - s.sy) > s.hy) && !onBlob(s)) return false
if (s.free) return true
const host = hostOf(v)
return !!host && beam.over instanceof Node && host.contains(beam.over) && !host.matches(':disabled, [data-disabled], [aria-disabled="true"]')
}
const innermost = (v           ) => {
const host = hostOf(v)
for (const [other, s] of lights) {
const inner = hostOf(other)
if (other !== v && !s.free && other.visible && host && inner && inner !== host && host.contains(inner) && under(other, s)) return false
}
return true
}
const stepLight = (v           , dt        , still         ) => {
const s = lights.get(v)
if (!s) return false
const held = s.press || s.key
const target = LIGHT.on && held ? LIGHT.press : 0
if (still) {
const changed = s.glow.x !== target
s.glow.x = target
s.glow.v = 0
return changed
}
return stepSpring(s.glow, target, held ? { omega: (2 * Math.PI) / Math.max(LIGHT.rise, 0.01), zeta: clamp(1 - LIGHT.riseBounce, 0.05, 1) } : { omega: (2 * Math.PI) / Math.max(LIGHT.fade, 0.01), zeta: 1 }, dt)
}
const CHOICES = ':is([role=option],[role=menuitem],[data-glass-item],[data-glass-pick])'
const flashes = new Map                  ()
const flashTune = (small        , brief = false)              => {
if (brief) return { ...flashTune(small), ...GLOW_BRIEF }
if (small <= 0) return GLOW
if (small >= 1) return GLOW_SMALL
const mixed = { ...GLOW }
for (const name of Object.keys(mixed)                         ) mixed[name] = lerp(GLOW[name], GLOW_SMALL[name], small)
return mixed
}
const flash = (v           , x         , y         , choice              , on              , halo = false, brief = false) => {
const host = hostOf(v)
if (!host) return null
let f = flashes.get(v)
if (!f) flashes.set(v, (f = { glow: { x: 0, v: 0 }, spread: { x: 0, v: 0 }, x: 0, y: 0, hold: 0, level: 0, small: 0, height: 0, by: -1, key: false, choice: false, halo: false, brief: false }))
const r = host.getBoundingClientRect()
if (f.glow.x < 0.08) f.spread.x = f.spread.v = 0
f.x = x === undefined ? 0 : clamp(x - (r.left + r.width / 2), -r.width / 2, r.width / 2)
f.y = y === undefined ? 0 : clamp(y - (r.top + r.height / 2), -r.height / 2, r.height / 2)
f.choice = !!choice
f.halo = halo
f.brief = brief
f.height = (choice ?? on ?? host).offsetHeight
f.small = choice ? 0 : 1 - smooth(2, 2.4, (on ?? host).offsetWidth / Math.max(f.height, 1))
const tune = flashTune(f.small, f.brief)
f.level = Math.min(Math.max(f.glow.x, 0) + (choice ? tune.select : 1), tune.stack)
f.hold = tune.hold
wake()
return f
}
const stepFlash = (v           , dt        , still         ) => {
const f = flashes.get(v)
if (!f) return false
if (still) {
const changed = f.glow.x !== 0
f.glow.x = f.glow.v = f.spread.x = f.spread.v = f.hold = 0
return changed
}
const lit = f.by !== -1 || f.key || f.hold > 0
const holding = f.hold > 0
f.hold = Math.max(0, f.hold - dt)
const tune = flashTune(f.small, f.brief)
const a = stepSpring(f.glow, lit ? f.level : 0, { omega: lit ? tune.riseSpeed : tune.fadeSpeed, zeta: 1 }, dt)
const b = stepSpring(f.spread, lit || f.glow.x > 0.004 ? 1 : 0, { omega: tune.spreadSpeed, zeta: 1 }, dt)
return holding || a || (b && f.glow.x > 0.004)
}
const flashOf = (v           )                    => {
const f = flashes.get(v)
if (!f || f.glow.x <= 0.004) return undefined
const tune = flashTune(f.small, f.brief)
const k = Math.max(0.5, v.grow ?? 1)
const far = clamp(f.spread.x)
const reach = f.choice ? tune.selectReach + tune.selectSpread * far : tune.reach + tune.spread * far
return { x: f.x / k, y: f.y / k, r: f.height * reach, amount: Math.max(0, f.glow.x) * tune.amount, blob: 1, halo: f.halo ? { around: 'body', amount: tune.halo } : undefined }
}
const pulls = new Map                   ()
const pulledOf = (v           ) => {
let p = pulls.get(v)
if (!p) pulls.set(v, (p = { x: { x: 0, v: 0 }, y: { x: 0, v: 0 }, by: null, driftX: 0, driftY: 0, own: null, moved: '', scaled: '' }))
return p
}
const restOf = (host             , p        ) => {
const r = host.getBoundingClientRect()
return { x: r.left + r.width / 2 - p.x.x, y: r.top + r.height / 2 - p.y.x }
}
const letGo = (v           , p        ) => {
p.by = null
v.held = false
}
const stepPull = (v           , dt        , still         ) => {
const p = pulls.get(v)
if (!p && v.grow === undefined) return false
const host = hostOf(v)
if (!host) return false
const s = p ?? pulledOf(v)
if (s.by && (v.pull !== true || !PULL.on)) letGo(v, s)
let sx = 1
let sy = 1
let moving = false
if (still) {
s.x.x = s.x.v = s.y.x = s.y.v = s.driftX = s.driftY = 0
} else if (s.by || s.x.x !== 0 || s.y.x !== 0 || s.x.v !== 0 || s.y.v !== 0 || s.driftX !== 0 || s.driftY !== 0) {
const w = Math.max(host.offsetWidth, 1)
const h = Math.max(host.offsetHeight, 1)
const size = Math.max(w, h)
const small = size <= PULL.smallUntil
let tx = 0
let ty = 0
const by = s.by
if (by) {
const at = restOf(host, s)
const dx = small ? by.nowX - by.x - (at.x - by.cx) : by.nowX - clamp(by.nowX, at.x - w / 2, at.x + w / 2)
const dy = small ? by.nowY - by.y - (at.y - by.cy) : by.nowY - clamp(by.nowY, at.y - h / 2, at.y + h / 2)
const limit = small ? PULL.smallReach + PULL.smallReachPerPx * size : Math.min(PULL.reachMax, PULL.reach + PULL.reachPerPx * size)
tx = rubberBand(dx, limit, PULL.resistance)
ty = rubberBand(dy, limit, PULL.resistance)
if (dt > 0) {
s.driftX += ((at.x - by.lastX) / dt - s.driftX) * Math.min(1, dt * PULL.driftIn)
s.driftY += ((at.y - by.lastY) / dt - s.driftY) * Math.min(1, dt * PULL.driftIn)
}
by.lastX = at.x
by.lastY = at.y
} else {
s.driftX = Math.abs(s.driftX) < 1 ? 0 : s.driftX * Math.exp(-dt * PULL.driftOut)
s.driftY = Math.abs(s.driftY) < 1 ? 0 : s.driftY * Math.exp(-dt * PULL.driftOut)
}
const spring = by ? { omega: (2 * Math.PI) / (PULL.follow + PULL.followPerPx * by.size), zeta: 1 } : { omega: (2 * Math.PI) / PULL.release, zeta: 1 - PULL.releaseBounce }
const mx = stepSpring(s.x, tx, spring, dt)
const my = stepSpring(s.y, ty, spring, dt)
const most = small ? PULL.smallStretchMax : PULL.stretchMax
const along = (pull        , length        , drift        ) =>
Math.min(most, (PULL.stretch * Math.abs(pull.x)) / length + PULL.stretchPerSpeed * Math.abs(pull.v) + PULL.stretchPerDrift * Math.abs(drift))
const kx = along(s.x, w, s.driftX)
const ky = along(s.y, h, s.driftY)
sx = (1 + kx) / Math.sqrt(1 + ky)
sy = (1 + ky) / Math.sqrt(1 + kx)
moving = !!by || mx || my || s.driftX !== 0 || s.driftY !== 0
}
const on = Math.abs(s.x.x) > 0.01 || Math.abs(s.y.x) > 0.01
const px = `${s.x.x.toFixed(3)}px`
const py = `${s.y.x.toFixed(3)}px`
const moved = !on ? '' : s.own ? `calc(${s.own[0]} + ${px}) calc(${s.own[1] ?? '0px'} + ${py})` : `${px} ${py}`
const grow = v.grow ?? 1
const even = Math.abs(sx - 1) < 1e-4 && Math.abs(sy - 1) < 1e-4
const scaled = even ? (grow === 1 ? '' : grow.toFixed(4)) : `${(grow * sx).toFixed(5)} ${(grow * sy).toFixed(5)}`
if (moved !== s.moved || scaled !== s.scaled) moving = true
if (moved !== s.moved) host.style.translate = s.moved = moved
if (scaled !== s.scaled) host.style.scale = s.scaled = scaled
const at = v.pulled ?? (v.pulled = { x: 0, y: 0, sx: 1, sy: 1 })
at.x = on ? s.x.x : 0
at.y = on ? s.y.x : 0
at.sx = even ? 1 : sx
at.sy = even ? 1 : sy
return moving
}
const aimOf = (m           ) => {
const dx = pointer.x - m.screenX
const dy = pointer.y - m.screenY
const d = Math.hypot(dx, dy)
const mix = m.cursorLight ? pointer.mix : 0
const aim = mix > 0 && d > 0.5 ? (Math.round(Math.atan2(dy, dx) * (360 / Math.PI)) * Math.PI) / 360 : -Math.PI / 2
return { aim, mix }
}
const shineOf = (lit     , m           )                                          => {
const shine = LIGHT.on && m.pointerLight !== false ? clamp(lit.glow.x) : 0
if (shine <= 0) return null
const pageL = 0.2126 * m.surface[0] + 0.7152 * m.surface[1] + 0.0722 * m.surface[2]
const side = lit.onBlob && lit.blob ? Math.max(lit.blob.hx, lit.blob.hy) : Math.max(m.hx, m.hy)
const span = clamp(LIGHT.size * 2 * side, LIGHT.sizeMin, Math.max(LIGHT.sizeMin, LIGHT.sizeMax))
return [lit.x, lit.y, span, shine * clamp(lerp(LIGHT.strengthDark, LIGHT.strength, smooth(0.25, 0.6, pageL)))]
}
const NEAR = 4
const NEAR_NAMES = Array.from({ length: NEAR }, (_, i) =>
['uNear', 'uNearShape', 'uNearTint', 'uNearLine', 'uNearLook', 'uNearShade', 'uNearMirror', 'uNearGlow', 'uNearLight'].map((name) => `${name}[${i}]`),
)
const NEAR_PAIR = Array.from({ length: NEAR }, (_, i) => `uNearPair[${i}]`)
const NEAR_VALUES = NEAR_NAMES[0].length * 4 + 2
const mirrorOf = (m           ) => (m.refraction ? m.strength * Math.max(0, m.tune?.mirror ?? 1) * clamp((1 - m.refraction.frost) / 0.4) : 0)
const mirrorShapeOf = (m           ) => {
const reached = m.reflection ? clamp(m.reflection.height * MIRROR.reach, MIRROR.reachMin, Math.max(MIRROR.reachMin, MIRROR.reachMax)) : 0
const deep = Math.max(0.01, MIRROR.depth) * Math.max(1, Math.min(m.hx, m.hy, reached || Infinity))
return { deep, reach: mirrorOf(m) > 0 && m.reflection ? reached : 0, soft: Math.max(0, MIRROR.soft) * reached }
}
const nears = new Map                     ()
let shownButtons = new Set           ()
let meltsChanged = false
const measure = (v           , m                              )              => {
const host = hostOf(v)
if (!host || !m || m.width < 2 || m.height < 2) return null
const g = m.scale && m.scale > 0 ? m.scale : 1
const radius = Math.max(0, Math.min(m.radius, m.hx - 0.5, m.hy - 0.5))
const band = m.refraction ? (m.band ?? 0) * m.unit : 0
return {
v,
m,
host,
g,
sx: m.screenX,
sy: m.screenY,
x: m.screenX + m.bodyX * g,
y: m.screenY,
hx: Math.max(m.hx, 0.5 * m.unit) * g,
hy: Math.max(m.hy, 0.5 * m.unit) * g,
r: radius * g,
fr: Math.min(Math.max(radius, band), Math.max(0, Math.min(m.hx, m.hy) - 0.5)) * g,
rest: DESIGN_HEIGHT * m.unit * g,
du: m.unit * g,
}
}
const nearValues = (a      , b      , k        , join        , out          ) => {
const to = 1 / a.du
const m = b.m
const r = m.refraction
const width = m.border ? Math.max(0, m.borderWidth ?? 1) : 0
const line = m.border ?? m.color
out.push((b.x - a.sx) * to, (b.y - a.sy) * to, b.hx * to, b.hy * to)
out.push(b.r * to, b.fr * to, Math.max(k * to, 1e-3), Math.max(m.bevel, 2) * b.du * to)
out.push(m.color[0], m.color[1], m.color[2], r ? clamp(r.frost) : 0)
out.push(line[0], line[1], line[2], width > 0 ? clamp(m.borderAlpha ?? 1) : 0)
out.push((r?.refract ?? 0) * b.du * to, r ? 1 : 0, width * b.g * to, aimOf(m).aim)
out.push(m.shadow * m.strength, m.shadowSoftness * b.du * to, m.shadowOffset * b.du * to, b.du * to)
const shapeB = mirrorShapeOf(m)
const mine = mirrorOf(a.m)
out.push(shapeB.deep * b.g * to, shapeB.reach * b.g * to, shapeB.soft * b.g * to, mine > 0 ? mirrorOf(m) / mine : 0)
const glow = m.glow ?? flashOf(b.v)
if (glow) out.push((b.sx + glow.x * b.g - a.sx) * to, (b.sy + glow.y * b.g - a.sy) * to, glow.r * b.g * to, Math.max(0, glow.amount))
else out.push(0, 0, 1, 0)
const lit = lights.get(b.v)
const light = lit ? shineOf(lit, m) : null
if (light) out.push((b.sx + light[0] * b.g - a.sx) * to, (b.sy + light[1] * b.g - a.sy) * to, light[2] * b.g * to, light[3])
else out.push(0, 0, 1, 0)
out.push(a.host.compareDocumentPosition(b.host) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : 0, join)
}
const cohere = (lensOf                                  ) => {
const pool         = []
const showing = new Set           ()
for (const v of views) {
if (v.button !== true || !v.visible) continue
showing.add(v)
let m = lensOf.get(v)
if (m === undefined) lensOf.set(v, (m = v.lens(false)))
const at = measure(v, m)
if (at) pool.push(at)
}
shownButtons = showing
const changed = new Set           ()
const regrouped = new Set           ()
const melted = new Set           ()
for (const a of pool) {
const found                                                      = []
for (const b of pool) {
if (b === a || a.host.contains(b.host) || b.host.contains(a.host)) continue
const soft = cohesionSoftness(Math.min(a.rest, b.rest))
if (soft <= 0) continue
const gap = Math.max(Math.abs(b.x - a.x) - a.hx - b.hx, Math.abs(b.y - a.y) - a.hy - b.hy)
const k = soft * (1 - smooth(0.5, 1, gap / soft))
if (k > 0.05) found.push({ b, gap, k, join: (1 - smooth(soft / 4, soft / 2, gap)) * clamp(COHESION.light) })
}
found.sort((p, q) => p.gap - q.gap)
const values           = []
const hosts            = []
for (const { b, k, join } of found.slice(0, NEAR)) {
nearValues(a, b, k, join, values)
hosts.push(b.host)
}
const was = nears.get(a.v)
if ((was?.length ?? 0) !== values.length || values.some((x, i) => x !== was [i])) changed.add(a.v)
if (values.length) {
nears.set(a.v, values)
melted.add(a.v)
} else nears.delete(a.v)
const before = a.v.near ?? []
if (before.length !== hosts.length || hosts.some((h) => !before.includes(h))) {
a.v.near = hosts.length ? hosts : undefined
regrouped.add(a.v)
}
}
for (const v of [...nears.keys()]) {
if (melted.has(v)) continue
nears.delete(v)
changed.add(v)
}
return { changed, regrouped }
}
const PART = { grain: 32, most: 0.85 }
const partOf = (v           , m           , dpr        , devW        , devH        , skip        )              => {
const r = m.refraction
if (!r?.part || skip || (r.blur ?? 0) > 0 || (r.radial ?? 0) > 0 || (r.bezel && r.bezel.depth > 0) || r.magnify <= -1) return null
if (m.blob || (m.droplet && m.droplet.r > 0) || m.droplets?.length) return null
if (v.button === true && COHESION.on && nears.get(v)?.length) return null
const unit = m.unit
const s = r.magnify >= 0 ? 1 : 1 / (1 + r.magnify)
const hx = Math.max(m.hx, unit / 2) + 2
const hy = Math.max(m.hy, unit / 2) + 2
const push = Math.abs(r.refract) * (1 + 0.35 * Math.abs(r.dispersion)) * unit
const lod = Math.max(r.blurCenter, r.blurEdge) + Math.log2(Math.max((unit * dpr) / 2.27, 1e-3))
const reach = 2 ** (Math.ceil(Math.max(lod, 0)) + 2) + 4
const span = (lo        , hi        , size        ) => {
const from = Math.max(0, Math.floor(clamp(lo * dpr, 0, size) - reach))
const to = Math.min(size, Math.ceil(clamp(hi * dpr, 0, size) + reach))
const length = Math.min(size, Math.ceil((to - from) / PART.grain) * PART.grain)
return [Math.max(0, Math.min(from, size - length)), length]
}
const [x, w] = span(m.cx + Math.min(0, s * (m.bodyX - hx)) - push, m.cx + Math.max(0, s * (m.bodyX + hx)) + push, devW)
const [y, h] = span(m.cy - s * hy - push, m.cy + s * hy + push, devH)
return w * h < PART.most * devW * devH ? { x, y, w, h } : null
}
const holds = (held             , part             ) =>
!held || (!!part && held.x <= part.x && held.y <= part.y && held.x + held.w >= part.x + part.w && held.y + held.h >= part.y + part.h)
const SHOWN = { pad: 3, most: 0.85 }
const shownOf = (m           , dpr        , devW        , devH        , melted        , halo         )               => {
if (melted || halo || m.blob || (m.droplet && m.droplet.r > 0) || m.droplets?.length) return null
const unit = m.unit
const hx = Math.max(m.hx / unit, 0.5)
const hy = Math.max(m.hy / unit, 0.5)
let side = hx
let up = hy
let down = hy
if (m.shadow * m.strength > 0) {
const soft = m.shadowSoftness
const off = m.shadowOffset
if (!(soft > 0) || !Number.isFinite(off)) return null
side = hx + 1.5 * soft
up = hy + Math.max(0, soft - off, 1.5 * soft - 1.6 * off)
down = hy + Math.max(0, soft + off, 1.5 * soft + 1.6 * off)
}
const k = unit * dpr
const cx = (m.cx + m.bodyX) / unit
const cy = m.cy / unit
const x0 = Math.max(0, Math.floor((cx - side) * k) - SHOWN.pad)
const x1 = Math.min(devW, Math.ceil((cx + side) * k) + SHOWN.pad)
const y0 = Math.max(0, Math.floor((cy - up) * k) - SHOWN.pad)
const y1 = Math.min(devH, Math.ceil((cy + down) * k) + SHOWN.pad)
if (!(x1 > x0 && y1 > y0)) return null
return (x1 - x0) * (y1 - y0) < SHOWN.most * devW * devH ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
}
const draw = (v           , refresh         , repaint         , read                   ) => {
const m = read !== undefined ? read : v.lens(refresh)
let on = shown.get(v)
if (!on) shown.set(v, (on = { sent: [], box: '' }))
if (!m || m.width < 2 || m.height < 2) {
v.ctx.clearRect(0, 0, v.canvas.width, v.canvas.height)
on.sent.length = 0
return
}
const box = `${m.left}|${m.top}|${m.width}|${m.height}`
if (box !== on.box) {
on.box = box
const st = v.canvas.style
st.left = `${m.left}px`
st.top = `${m.top}px`
st.width = `${m.width}px`
st.height = `${m.height}px`
}
const dpr = Math.min(window.devicePixelRatio || 1, 2)
const devW = Math.max(2, Math.round(m.width * dpr))
const devH = Math.max(2, Math.round(m.height * dpr))
if (v.canvas.width !== devW || v.canvas.height !== devH) {
v.canvas.width = devW
v.canvas.height = devH
on.sent.length = 0
}
const unit = m.unit
const r = m.refraction
let fresh = true
let p
let layers
const fronted = !!r && r.paint.length > 1
const skip = backSkipOf(m, dpr)
const part = r?.part ? partOf(v, m, dpr, devW, devH, skip) : null
if (r) {
p = painted.get(v)
if (!p) painted.set(v, (p = { back: { tex: null, w: 0, h: 0 }, front: { tex: null, w: 0, h: 0 }, w: 0, h: 0, skip: 0, at: 0, held: null }))
const now = performance.now()
const sized = p.w === devW && p.h === devH && p.skip === skip
const held = holds(p.held, part)
fresh = !repaint && sized && held && now - p.at < REPAINT_EVERY
if (!fresh) {
const bw = skip ? Math.max(2, Math.ceil(devW / 2 ** skip)) : devW
const bh = skip ? Math.max(2, Math.ceil(devH / 2 ** skip)) : devH
const l = layersFor(bw, bh, fronted ? devW : 0, fronted ? devH : 0)
l.back.ctx .setTransform(1, 0, 0, 1, 0, 0)
l.back.ctx .clearRect(0, 0, bw, bh)
if (skip) l.back.ctx .setTransform(bw / m.width, 0, 0, bh / m.height, 0, 0)
else l.back.ctx .setTransform(dpr, 0, 0, dpr, 0, 0)
if (fronted && l.front) {
l.front.ctx .setTransform(1, 0, 0, 1, 0, 0)
l.front.ctx .clearRect(0, 0, devW, devH)
l.front.ctx .setTransform(dpr, 0, 0, dpr, 0, 0)
}
fresh = r.paint(l.back.ctx , (l.front ?? front).ctx ) === false && sized && held
if (!fresh) {
layers = l
p.w = devW
p.h = devH
p.skip = skip
p.at = now
}
}
}
sent.length = names.length = sizes.length = 0
const clear = r ? clamp((1 - r.frost) / 0.4) : 0
const mirror = m.strength * Math.max(0, m.tune?.mirror ?? 1) * clear
const f = mirror > 1e-3 ? m.reflection : undefined
if (refresh && m.reflection && !f) {
const idle = mirrored.get(v)
if (idle) idle.due = true
}
let picture
if (f) {
let a = mirrored.get(v)
if (!a) mirrored.set(v, (a = { pic: { tex: null, w: 0, h: 0 }, w: 0, h: 0, at: 0, left: 0, top: 0, reach: 0, due: true, timer: 0, busy: false }))
const taken = a
const reach = clamp(f.height * MIRROR.reach, MIRROR.reachMin, Math.max(MIRROR.reachMin, MIRROR.reachMax))
const aw = Math.max(2, Math.ceil((m.width + 2 * reach) * AROUND_SCALE))
const ah = Math.max(2, Math.ceil((m.height + 2 * reach) * AROUND_SCALE))
const now = performance.now()
if (refresh || (f.live && repaint) || a.w !== aw || a.h !== ah || a.reach !== reach) a.due = true
if (a.due && a.w && busy && !f.live && now - a.at < AROUND_WAIT) {
a.busy = true
} else if (a.due && a.w && now - a.at < AROUND_EVERY) {
if (!a.timer)
a.timer = window.setTimeout(
() => {
taken.timer = 0
if (mirrored.get(v) !== taken) return
v.repaint = true
wake()
},
AROUND_EVERY - (now - a.at),
)
} else if (a.due) {
a.due = false
if (around.canvas.width !== aw || around.canvas.height !== ah) {
around.canvas.width = aw
around.canvas.height = ah
}
const c = around.ctx
c.setTransform(1, 0, 0, 1, 0, 0)
c.clearRect(0, 0, aw, ah)
c.setTransform(AROUND_SCALE, 0, 0, AROUND_SCALE, reach * AROUND_SCALE, reach * AROUND_SCALE)
f.paint(c, reach)
picture = a
a.w = aw
a.h = ah
a.at = now
a.left = m.left
a.top = m.top
a.reach = reach
pictured.push(a)
fresh = false
}
set('uAroundBox', (a.left - m.left - a.reach) / unit, (a.top - m.top - a.reach) / unit, a.w / AROUND_SCALE / unit, a.h / AROUND_SCALE / unit)
set('uAroundScale', AROUND_SCALE * unit)
set('uReach', reach / unit)
} else {
set('uAroundBox', 0, 0, 1, 1)
set('uAroundScale', 1)
set('uReach', 0)
}
set('uTextured', r ? 1 : 0)
set('uRefract', r?.refract ?? 0)
set('uMag', r?.magnify ?? 0)
set('uDisp', r?.dispersion ?? 0)
set('uBlurCenter', r?.blurCenter ?? 0)
set('uBlurEdge', r?.blurEdge ?? 0)
set('uBlurShift', Math.log2(Math.max((unit * dpr) / 2.27, 1e-3)))
set('uFrost', r?.frost ?? 0)
set('uBackSkip', skip)
set('uFrostBlur', Math.max(0, r?.blur ?? 0) / unit)
set('uFrostMix', clamp(r?.blurMix ?? 1))
const radial = Math.max(0, r?.radial ?? 0)
set('uRadial', (radial * window.innerWidth) / unit, (radial * window.innerHeight) / unit)
const bezel = r?.bezel && r.bezel.depth > 0 ? r.bezel : undefined
set('uBezel', bezel ? bezel.depth / unit : 0, bezel ? bezel.bend / unit : 0, bezel ? clamp(bezel.zoom ?? 1, 0.25, 8) : 1, bezel ? Math.max(0, bezel.split ?? 0) : 0)
set('uBezelShine', bezel ? clamp(bezel.shine ?? 0) : 0)
set('uCssPx', 1 / unit)
set('uSize', devW, devH)
set('uUnit', unit * dpr)
set('uDevicePx', 1 / (unit * dpr))
set('uCenter', m.cx / unit, m.cy / unit)
set('uHalf', Math.max(m.hx / unit, 0.5), Math.max(m.hy / unit, 0.5))
const radius = Math.max(0, Math.min(m.radius, m.hx - 0.5, m.hy - 0.5) / unit)
set('uRadius', radius)
const band = r ? (bezel ? bezel.depth / unit : (m.band ?? 0)) : 0
set('uBand', band)
const field = (corner        ) => Math.min(Math.max(corner, band), Math.max(0, (Math.min(m.hx, m.hy) - 0.5) / unit))
set('uFieldRadius', field(radius))
const [tl, tr, br, bl] = m.corners ? m.corners.map((corner) => Math.max(0, Math.min(corner, m.hx - 0.5, m.hy - 0.5) / unit)) : [radius, radius, radius, radius]
set('uCorners', tl, tr, br, bl)
set('uFieldCorners', field(tl), field(tr), field(br), field(bl))
set('uBodyX', m.bodyX / unit)
set('uDrop', (m.droplet?.x ?? 0) / unit, (m.droplet?.r ?? 0) / unit, (m.droplet?.k ?? 0) / unit)
const drops = m.droplets
const dropCount = drops ? Math.min(DROP_NAMES.length, drops.length) : 0
set('uDropCount', dropCount)
for (let i = 0; i < dropCount; i++) set(DROP_NAMES[i], drops [i].x / unit, drops [i].y / unit, drops [i].r / unit, drops [i].k / unit)
const blob = m.blob
set('uBlob', (blob?.x ?? 0) / unit, (blob?.y ?? 0) / unit, (blob?.hx ?? 0) / unit, (blob?.hy ?? 0) / unit)
set('uBlobShape', (blob?.r ?? 0) / unit, (blob?.k ?? 0) / unit)
set('uBlobNeck', (blob?.neck?.x ?? 0) / unit, (blob?.neck?.w ?? 0) / unit)
set('uBlobFade', blob?.fade?.amount ?? 0, blob?.fade?.reach ?? 0.5)
const mat = blob?.material
set('uBlobMat', clamp(mat?.frost ?? 0), Math.max(0, mat?.blur ?? 0) / unit, Math.max(0.05, mat?.bendCurve ?? 1.6), 0.35 * Math.max(0.05, mat?.bendDepth ?? 1))
set('uBlobLine', Math.max(0, mat?.borderWidth ?? 0) / unit, clamp(mat?.borderAlpha ?? 0), mat ? 1 : 0, clamp(mat?.borderShade ?? 1))
const look = mat?.color ?? m.color
set('uBlobLook', look[0], look[1], look[2], Math.max(0, mat?.saturation ?? m.tune?.saturation ?? 1))
set('uBevel', Math.max(m.bevel, 2))
const k = m.tune ?? {}
set('uRim', 0.55 * m.strength * (k.rim ?? 1))
set('uCaustic', 0.08 * m.strength * (k.caustic ?? 1))
set('uInner', 0.1 * m.strength * (k.inner ?? 1))
set('uTopRefl', 0.3 * m.strength * (k.reflection ?? 1))
set('uTopBase', 0.02 * m.strength * (k.reflection ?? 1))
set('uRimWidth', Math.max(0.05, k.rimWidth ?? 1))
set('uFresnel', 0.02 * (k.fresnel ?? 1))
const reached = m.reflection ? clamp(m.reflection.height * MIRROR.reach, MIRROR.reachMin, Math.max(MIRROR.reachMin, MIRROR.reachMax)) : 0
const deep = (Math.max(0.01, MIRROR.depth) * Math.max(1, Math.min(m.hx, m.hy, reached || Infinity))) / unit
set('uMirror', clamp(MIRROR.line) * mirror, MIRROR.band * mirror, deep, clamp(MIRROR.dim))
set('uSoft', (Math.max(0, MIRROR.soft) * reached) / unit)
const shares = Math.max(MIRROR.near + MIRROR.mid + MIRROR.far, 1e-3)
set('uSeen', MIRROR.near / shares, MIRROR.mid / shares, MIRROR.far / shares, Math.max(0, MIRROR.gain))
set('uBounce', Math.max(0, MIRROR.bounce), clamp(MIRROR.tint) * clear)
set('uFall', Math.max(0.05, MIRROR.fall))
set('uUnder', Math.max(0, MIRROR.under), Math.max(MIRROR.under + 1e-3, MIRROR.underFull))
set('uBendCurve', Math.max(0.05, k.bendCurve ?? 1.6))
set('uEdgeBand', 0.35 * Math.max(0.05, k.bendDepth ?? 1))
set('uSaturation', Math.max(0, k.saturation ?? 1))
set('uFrostEdge', Math.max(0.05, k.frostEdge ?? 1))
set('uShadow', m.shadow * m.strength)
set('uShadowSoft', m.shadowSoftness)
set('uShadowOffset', m.shadowOffset)
set('uShadowFlush', m.shadowFlush ? 1 : 0)
set('uSurface', ...m.surface)
set('uColor', ...m.color)
set('uEdgeClear', m.edgeClear)
set('uBorder', ...(m.border ?? m.color))
const outlined = m.outline && m.outline.alpha > 0 ? Math.max(0, m.outline.width) : 0
set('uBorderWidth', m.border ? (Math.max(0, m.borderWidth ?? 1) + outlined) / unit : 0)
set('uOutline', ...(m.outline?.color ?? m.color), outlined ? clamp(m.outline .alpha) : 0)
set('uOutlineWidth', outlined / unit)
set('uBorderAlpha', clamp(m.borderAlpha ?? 1))
const { aim, mix: lightMix } = aimOf(m)
set('uLightDir', Math.cos(aim), Math.sin(aim))
set('uLightMix', lightMix)
const glow = m.glow ?? flashOf(v)
set('uGlow', (glow?.x ?? 0) / unit, (glow?.y ?? 0) / unit, (glow?.r ?? 0) / unit, Math.max(0, glow?.amount ?? 0))
set('uGlowHalo', glow?.halo ? (glow.halo.around === 'blob' && blob ? 2 : 1) : 0, clamp(glow?.halo?.amount ?? 0))
set('uGlowBlob', clamp(glow?.blob ?? 1))
let lit = lights.get(v)
const shared = m.lightOf && m.lightOf !== v ? lights.get(m.lightOf) : undefined
if (shared) {
lit = { ...shared, x: shared.x + shared.sx - shared.bodyX - m.screenX, y: shared.y + shared.sy - m.screenY }
} else if (LIGHT.on && m.pointerLight !== false) {
if (!lit) {
const host = hostOf(v)
lit = { glow: { x: 0, v: 0 }, x: 0, y: 0, press: false, key: false, free: !!host && getComputedStyle(host).pointerEvents === 'none', sx: 0, sy: 0, hx: 0, hy: 0, bodyX: 0, blob: null, onBlob: false }
lights.set(v, lit)
}
lit.sx = m.screenX + m.bodyX
lit.sy = m.screenY
lit.hx = m.hx
lit.hy = m.hy
lit.bodyX = m.bodyX
lit.blob = blob ? { x: blob.x, y: blob.y, hx: blob.hx, hy: blob.hy } : null
const press = lit.press || (beam.id !== -1 && under(v, lit) && innermost(v))
if (press !== lit.press) {
relit = true
if (press) {
lit.x = beam.x - m.screenX
lit.y = beam.y - m.screenY
lit.onBlob = onBlob(lit) && (Math.abs(beam.x - lit.sx) > lit.hx || Math.abs(beam.y - lit.sy) > lit.hy)
}
}
lit.press = press
}
const light = lit ? shineOf(lit, m) : null
if (light) set('uLight', light[0] / unit, light[1] / unit, light[2] / unit, light[3])
else set('uLight', 0, 0, 1, 0)
const near = v.button === true && COHESION.on ? nears.get(v) : undefined
const count = near ? Math.min(NEAR, near.length / NEAR_VALUES) : 0
set('uNearCount', count)
if (count) set('uNearFade', Math.max(0.01, COHESION.lightFade))
for (let i = 0; i < count; i++) {
const names = NEAR_NAMES[i]
for (let j = 0; j < names.length; j++) {
const at = i * NEAR_VALUES + j * 4
set(names[j], near [at], near [at + 1], near [at + 2], near [at + 3])
}
set(NEAR_PAIR[i], near [i * NEAR_VALUES + NEAR_VALUES - 2], near [i * NEAR_VALUES + NEAR_VALUES - 1])
}
if (fresh && on.sent.length === sent.length && sent.every((value, i) => value === on.sent[i])) return
on.sent = sent.slice()
if (glCanvas.width < devW || glCanvas.height < devH) {
glCanvas.width = Math.max(glCanvas.width, devW)
glCanvas.height = Math.max(glCanvas.height, devH)
}
gl.viewport(0, 0, devW, devH)
gl.activeTexture(gl.TEXTURE0)
if (p && layers) p.held = upload(p.back, layers.back.canvas, true, part)
else gl.bindTexture(gl.TEXTURE_2D, p?.back.tex ?? blank.back)
gl.activeTexture(gl.TEXTURE1)
if (p && layers?.front && fronted) upload(p.front, layers.front.canvas, false)
else gl.bindTexture(gl.TEXTURE_2D, (fronted && p?.front.tex) || blank.front)
gl.activeTexture(gl.TEXTURE2)
if (picture) upload(picture.pic, around.canvas, true)
else gl.bindTexture(gl.TEXTURE_2D, (f && mirrored.get(v)?.pic.tex) || blank.back)
send()
const sigma = r && !blob?.material ? Math.max(0, r.blur ?? 0) * Math.min(1, Math.max(0.05, k.frostEdge ?? 1)) * dpr : 0
const texel = sigma >= FROST_PASS.sigma && 4 * m.hx * m.hy * dpr * dpr >= FROST_PASS.area ? Math.min(FROST_PASS.most, Math.floor(sigma / FROST_PASS.texel)) : 0
const fw = texel >= 2 ? Math.ceil(devW / texel) + 1 : 0
const fh = texel >= 2 ? Math.ceil(devH / texel) + 1 : 0
if (texel >= 2 && frostRoom(fw, fh)) {
const sx = 1 / (texel * frostPic.w)
const sy = 1 / (texel * frostPic.h)
gl.activeTexture(gl.TEXTURE3)
gl.bindTexture(gl.TEXTURE_2D, blank.front)
gl.bindFramebuffer(gl.FRAMEBUFFER, frostPic.fbo)
gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0])
gl.viewport(0, 0, fw, fh)
gl.uniform4f(frostPassAt, 1, texel, sx, sy)
gl.drawArrays(gl.TRIANGLES, 0, 3)
gl.bindFramebuffer(gl.FRAMEBUFFER, null)
gl.viewport(0, 0, devW, devH)
gl.bindTexture(gl.TEXTURE_2D, frostPic.tex)
gl.uniform4f(frostPassAt, 2, texel, sx, sy)
frostPassHeld = 2
} else if (frostPassHeld) {
gl.uniform4f(frostPassAt, 0, 1, 0, 0)
frostPassHeld = 0
}
const only = shownOf(m, dpr, devW, devH, count, !!glow?.halo)
if (only) {
gl.enable(gl.SCISSOR_TEST)
gl.scissor(only.x, devH - only.y - only.h, only.w, only.h)
}
gl.drawArrays(gl.TRIANGLES, 0, 3)
v.ctx.clearRect(0, 0, devW, devH)
if (only) {
gl.disable(gl.SCISSOR_TEST)
v.ctx.drawImage(glCanvas, only.x, glCanvas.height - devH + only.y, only.w, only.h, only.x, only.y, only.w, only.h)
} else v.ctx.drawImage(glCanvas, 0, glCanvas.height - devH, devW, devH, 0, 0, devW, devH)
v.drawn?.()
}
const drivers = new Set                         ()
const stepDrivers = (dt        ) => {
let moving = false
for (const step of [...drivers]) {
if (step(dt)) moving = true
else drivers.delete(step)
}
return moving
}
let coasting = false
let coastedAt = 0
const coast = (now        ) => {
const dt = coastedAt ? Math.min((now - coastedAt) / 1000, 1 / 30) : 1 / 60
coastedAt = now
coasting = stepDrivers(dt)
if (coasting) requestAnimationFrame(coast)
else coastedAt = 0
}
const startCoast = () => {
if (coasting || !drivers.size) return
coasting = true
requestAnimationFrame(coast)
}
let raf = 0
let last = 0
const frame = (now        ) => {
raf = 0
if (dead) return
const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60
last = now
const still = reduced.matches
const target = pointer.active && !still ? 1 : 0
const before = pointer.mix
pointer.mix += (target - pointer.mix) * Math.min(1, dt * 6)
if (Math.abs(pointer.mix - target) < 0.002) pointer.mix = target
const relight = pointer.moved || pointer.mix !== before
pointer.moved = false
let running = pointer.mix !== target
busy = ranLast || running
if (stepDrivers(dt)) running = busy = true
const melting = COHESION.on
if (!melting && nears.size) {
for (const v of nears.keys()) {
v.near = undefined
v.dirty = true
}
nears.clear()
}
const due                                                         = []
let regroup = meltsChanged
meltsChanged = false
for (const v of views) {
const stepped = v.step(dt, still)
const pulled = stepPull(v, dt, still)
const moving = stepped || pulled
const lit = stepLight(v, dt, still)
const flashing = stepFlash(v, dt, still)
const glowing = lit || flashing
if (moving || glowing) running = busy = true
const melts = melting && v.button === true
if (melts && v.visible !== shownButtons.has(v)) regroup = true
if (!v.visible) continue
const again = v.repaint === true
if (moving || glowing || v.dirty || again || relight) {
const refresh = v.dirty
v.dirty = false
v.repaint = false
if (melts) due.push({ v, refresh, repaint: moving || refresh || again })
else draw(v, refresh, moving || refresh || again)
}
}
if (melting && (due.length || regroup)) {
const lensOf = new Map                             ()
for (const d of due) lensOf.set(d.v, d.v.lens(d.refresh))
const { changed, regrouped } = cohere(lensOf)
for (const d of due) draw(d.v, d.refresh, d.repaint || regrouped.has(d.v), lensOf.get(d.v))
for (const v of changed) if (v.visible && !due.some((d) => d.v === v)) draw(v, false, regrouped.has(v), lensOf.get(v))
}
if (relit) running = true
relit = false
if (running) for (const a of pictured) a.busy = true
pictured.length = 0
ranLast = running
if (running) wake()
else {
if (!raf) last = 0
let again = false
for (const [v, a] of mirrored) {
if (!a.busy) continue
a.busy = false
a.due = true
a.at = 0
v.repaint = true
again = true
}
if (again) wake()
}
}
const wake = () => {
if (!raf && !dead) raf = requestAnimationFrame(frame)
}
const anyActive = () => { for (const v of views) if (v.visible && (v       ).live !== false) return true; return false }
const inAnyHost = (t                    ) => { if (!(t instanceof Node)) return false; for (const v of views) { const h = hostOf(v); if (h && h.contains(t)) return true } return false }
const invalidateAll = () => {
for (const v of views) v.dirty = true
if (anyActive()) wake()
}
window.addEventListener(
'pointermove',
(e) => {
if (e.pointerType !== 'mouse') return
pointer.x = e.clientX
pointer.y = e.clientY
pointer.active = true
pointer.moved = true
if (anyActive()) wake()
},
{ passive: true },
)
document.documentElement.addEventListener('pointerleave', () => {
pointer.active = false
pointer.moved = true
if (anyActive()) wake()
})
window.addEventListener(
'pointerdown',
(e) => {
if (!PULL.on || e.button !== 0 || reduced.matches || !(e.target instanceof Node) || HANDED_ON.has(e)) return
let held                   = null
let heldHost                     = null
for (const v of views) {
const host = hostOf(v)
if (v.pull !== true || !host || !host.contains(e.target) || host.matches(':disabled, [data-disabled], [aria-disabled="true"]')) continue
if (pulls.get(v)?.by) return
if (!heldHost || heldHost.contains(host)) {
held = v
heldHost = host
}
}
if (!held || !heldHost) return
const p = pulledOf(held)
if (!p.moved) {
const own = getComputedStyle(heldHost).translate
p.own = !own || own === 'none' ? null : own.split(' ')
}
const at = restOf(heldHost, p)
p.by = { id: e.pointerId, x: e.clientX, y: e.clientY, nowX: e.clientX, nowY: e.clientY, cx: at.x, cy: at.y, lastX: at.x, lastY: at.y, size: Math.max(heldHost.offsetWidth, heldHost.offsetHeight) }
p.driftX = p.driftY = 0
held.held = true
wake()
},
{ passive: true, capture: true },
)
window.addEventListener(
'pointermove',
(e) => {
for (const p of pulls.values()) {
if (p.by?.id !== e.pointerId) continue
p.by.nowX = e.clientX
p.by.nowY = e.clientY
wake()
}
},
{ passive: true, capture: true },
)
const unhold = (e              ) => {
for (const [v, p] of pulls) {
if (p.by?.id !== e.pointerId) continue
letGo(v, p)
wake()
}
}
window.addEventListener('pointerup', unhold, { passive: true, capture: true })
window.addEventListener('pointercancel', unhold, { passive: true, capture: true })
const lightMoved = () => {
pointer.moved = true
wake()
}
window.addEventListener(
'pointermove',
(e) => {
if (!LIGHT.on || e.pointerId !== beam.id) return
beam.x = e.clientX
beam.y = e.clientY
beam.over = e.target
lightMoved()
},
{ passive: true, capture: true },
)
window.addEventListener(
'pointerdown',
(e) => {
if (!LIGHT.on || e.button !== 0 || HANDED_ON.has(e) || (!anyActive() && !inAnyHost(e.target))) return
beam.x = e.clientX
beam.y = e.clientY
beam.over = e.target
beam.id = e.pointerId
lightMoved()
},
{ passive: true, capture: true },
)
const lift = (e              ) => {
if (e.pointerId !== beam.id) return
beam.id = -1
for (const s of lights.values()) s.press = false
lightMoved()
}
window.addEventListener('pointerup', lift, { passive: true, capture: true })
window.addEventListener('pointercancel', lift, { passive: true, capture: true })
window.addEventListener(
'pointerdown',
(e) => {
if (e.button !== 0 || HANDED_ON.has(e) || !(e.target instanceof Node)) return
const choice = e.target instanceof Element ? e.target.closest             (CHOICES) : null
const chosen = choice && !choice.matches('[data-disabled], [aria-disabled="true"]') ? choice : null
let hit                   = null
let hitHost                     = null
for (const v of views) {
const host = hostOf(v)
if (!host || host.matches(':disabled, [data-disabled], [aria-disabled="true"]')) continue
if (v.button === true ? !(v.pressArea ?? host).contains(e.target) : !chosen || v.choices === false || !v.visible || !host.contains(chosen)) continue
if (!hitHost || hitHost.contains(host)) {
hit = v
hitHost = host
}
}
const f = hit && flash(hit, e.clientX, e.clientY, hit.button === true ? undefined : (chosen ?? undefined))
if (f) f.by = e.pointerId
},
{ passive: true, capture: true },
)
const unflash = (e              ) => {
for (const f of flashes.values()) {
if (f.by !== e.pointerId) continue
f.by = -1
wake()
}
}
window.addEventListener('pointerup', unflash, { passive: true, capture: true })
window.addEventListener('pointercancel', unflash, { passive: true, capture: true })
const flashKey = (e               ) => {
if (e.key !== ' ' && e.key !== 'Enter') return
const down = e.type === 'keydown'
if (down && e.repeat) return
if (!down) {
for (const f of flashes.values()) f.key = false
return wake()
}
const focused = document.activeElement
if (!focused) return
const choice = focused.closest             (CHOICES)
const chosen = choice && !choice.matches('[data-disabled], [aria-disabled="true"]') ? choice : null
let surface                   = null
let surfaceHost                     = null
for (const v of views) {
const host = hostOf(v)
if (!host || host.matches(':disabled, [data-disabled], [aria-disabled="true"]')) continue
if (v.button === true) {
if (!focused.contains(v.canvas)) continue
const f = flash(v)
if (f) f.key = true
} else if (chosen && v.choices !== false && v.visible && host.contains(chosen) && (!surfaceHost || surfaceHost.contains(host))) {
surface = v
surfaceHost = host
}
}
if (surface && chosen) {
const r = chosen.getBoundingClientRect()
const f = flash(surface, r.left + r.width / 2, r.top + r.height / 2, chosen)
if (f) f.key = true
}
wake()
}
window.addEventListener('keydown', flashKey, true)
window.addEventListener('keyup', flashKey, true)
window.addEventListener(
'focusout',
() => {
let had = false; for (const f of flashes.values()) { if (f.key) had = true; f.key = false } if (had || anyActive()) wake()
},
true,
)
const key = (e               ) => {
if (e.key !== ' ' && e.key !== 'Enter') return
const down = e.type === 'keydown'
if (down && (!LIGHT.on || e.repeat)) return
const focused = document.activeElement
for (const [v, s] of lights) {
const held = down && !s.free && !!focused && focused.contains(v.canvas)
if (held && !s.key && !s.press) {
s.x = s.bodyX
s.y = 0
}
s.key = held
}
wake()
}
window.addEventListener('keydown', key, true)
window.addEventListener('keyup', key, true)
window.addEventListener(
'focusout',
() => {
let had = false; for (const s of lights.values()) { if (s.key) had = true; s.key = false } if (had || anyActive()) wake()
},
true,
)
new MutationObserver(invalidateAll).observe(document.documentElement, {
attributes: true,
attributeFilter: ['class', 'data-theme', 'style'],
})
new MutationObserver(invalidateAll).observe(document.body, { attributes: true, attributeFilter: ['data-theme'], subtree: true })
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', invalidateAll)
window.addEventListener('resize', invalidateAll, { passive: true })
glCanvas.addEventListener('webglcontextlost', () => {
dead = true
for (const v of views) {
v.lost()
v.ctx.clearRect(0, 0, v.canvas.width, v.canvas.height)
}
for (const [v, p] of pulls) {
const host = hostOf(v)
v.held = false
if (host && p.moved) host.style.translate = ''
if (host && p.scaled) host.style.scale = ''
}
pulls.clear()
startCoast()
engine = undefined
})
return {
add: (v) => {
views.add(v)
meltsChanged = true
wake()
},
remove: (v) => {
views.delete(v)
lights.delete(v)
flashes.delete(v)
if (v.button === true) {
meltsChanged = true
wake()
}
nears.delete(v)
shownButtons.delete(v)
v.near = undefined
const pulled = pulls.get(v)
if (pulled) {
pulls.delete(v)
v.held = false
const host = hostOf(v)
if (host && pulled.moved) host.style.translate = ''
if (host && pulled.scaled) host.style.scale = ''
}
const a = mirrored.get(v)
if (a) {
mirrored.delete(v)
clearTimeout(a.timer)
gl.deleteTexture(a.pic.tex)
}
const p = painted.get(v)
if (!p) return
painted.delete(v)
gl.deleteTexture(p.back.tex)
gl.deleteTexture(p.front.tex)
},
wake,
light: (v, how) => {
if (v.button === true || how?.press) flash(v, undefined, undefined, undefined, how?.on, how?.press === true && v.button !== true, how?.brief)
else flash(v, undefined, undefined, how?.on ?? hostOf(v) ?? undefined, undefined, false, how?.brief)
},
lit: (v) => (flashes.get(v)?.glow.x ?? 0) > 0.004 || (lights.get(v)?.glow.x ?? 0) > 0.004,
drive: (step) => {
drivers.add(step)
if (dead) startCoast()
else wake()
return () => void drivers.delete(step)
},
resolveColor,
}
}
let engine
function getGlassEngine()                     {
if (typeof window === 'undefined') return null
if (engine === undefined) engine = createEngine()
return engine
}
const OPTION_UNITS = 80;
const OPTICS = (OPTION_UNITS * 1.35) / 120;
const TRAVEL_W = 0.10;
const TRAVEL_H = 0.22;
const HOLD = 100;
const GRACE = 80;
const svgCache = new WeakMap();
function drawSvg(ctx, el, color, x, y, w, h, redraw) {
let byColor = svgCache.get(el);
if (!byColor) { byColor = new Map(); svgCache.set(el, byColor); }
const sw = parseFloat(getComputedStyle(el).strokeWidth) || 1.75;
const key = color + '|' + sw;
let img = byColor.get(key);
if (!img) {
const clone = el.cloneNode(true);
clone.removeAttribute('class');
clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
clone.setAttribute('width', String(Math.max(1, Math.round(w * 2))));
clone.setAttribute('height', String(Math.max(1, Math.round(h * 2))));
clone.setAttribute('stroke-width', String(sw));
clone.style.color = color;
img = new Image();
img.onload = redraw;
img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
byColor.set(key, img);
}
if (img.complete && img.naturalWidth) { if (ctx) ctx.drawImage(img, x, y, w, h); return true; }
return false;
}
function paintTabOptions(back, front, root, optSelector, selectedColor, trackFillCss, redraw) {
const o = root.getBoundingClientRect();
if (o.width < 2 || o.height < 2) return false;
let allReady = true;
const rad = Math.min(parseFloat(getComputedStyle(root).borderTopLeftRadius) || 32, o.width / 2, o.height / 2);
if (trackFillCss) {
back.beginPath();
if (back.roundRect) back.roundRect(0, 0, o.width, o.height, rad);
else back.rect(0, 0, o.width, o.height);
back.fillStyle = trackFillCss;
back.fill();
}
const opts = root.querySelectorAll(optSelector);
for (let i = 0; i < opts.length; i++) {
const btn = opts[i];
const bst = getComputedStyle(btn);
if (bst.display === 'none' || bst.visibility === 'hidden') continue;
const svgs = btn.querySelectorAll('svg');
for (let j = 0; j < svgs.length; j++) {
const svg = svgs[j];
const sst = getComputedStyle(svg);
if (sst.display === 'none' || sst.visibility === 'hidden') continue;
const r = svg.getBoundingClientRect();
if (r.width < 1 || r.height < 1) continue;
const sx = r.left - o.left, sy = r.top - o.top;
if (!drawSvg(back, svg, selectedColor, sx, sy, r.width, r.height, redraw)) allReady = false;
if (!drawSvg(front, svg, selectedColor, sx, sy, r.width, r.height, redraw)) allReady = false;
}
const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
let n;
while ((n = walker.nextNode())) {
const raw = n.textContent ? n.textContent.trim() : '';
if (!raw) continue;
const pEl = n.parentElement;
if (!pEl) continue;
const pst = getComputedStyle(pEl);
if (pst.display === 'none' || pst.visibility === 'hidden') continue;
const range = document.createRange();
range.selectNodeContents(n);
const m = range.getBoundingClientRect();
if (m.width < 1) continue;
const text = pst.textTransform === 'uppercase' ? raw.toUpperCase() : pst.textTransform === 'lowercase' ? raw.toLowerCase() : raw;
const font = pst.fontStyle + ' 600 ' + pst.fontSize + ' ' + pst.fontFamily;
const tx = m.left - o.left;
for (const ctx of [back, front]) {
ctx.font = font;
if ('letterSpacing' in ctx) ctx.letterSpacing = pst.letterSpacing === 'normal' ? '0px' : pst.letterSpacing;
ctx.textAlign = 'left';
ctx.textBaseline = 'alphabetic';
const mt = ctx.measureText(text);
const asc = mt.fontBoundingBoxAscent || mt.actualBoundingBoxAscent || parseFloat(pst.fontSize) * 0.8;
const desc = mt.fontBoundingBoxDescent || mt.actualBoundingBoxDescent || parseFloat(pst.fontSize) * 0.2;
const ty = m.top - o.top + (m.height - asc - desc) / 2 + asc;
ctx.fillStyle = selectedColor;
ctx.fillText(text, tx, ty);
}
}
}
return allReady;
}
function mountTabBarGlass() {
const bar = document.getElementById('tabBar');
if (!bar) return;
if (!bar.querySelector('.tabbar-glass-bg')) {
const bg = document.createElement('span');
bg.className = 'tabbar-glass-bg';
bg.setAttribute('aria-hidden', 'true');
bar.insertBefore(bg, bar.firstChild);
}
let pill = bar.querySelector('.tab-lens');
if (!pill) {
pill = document.createElement('span');
pill.className = 'tab-lens';
pill.setAttribute('aria-hidden', 'true');
pill.innerHTML = '<i data-glass-highlight=""></i>';
bar.insertBefore(pill, bar.querySelector('.tabbar-glass-bg').nextSibling);
} else if (!pill.querySelector('i')) {
pill.innerHTML = '<i data-glass-highlight=""></i>';
}
const inner = pill.querySelector('i');
// Remove any stale WebGL canvas overlay so icons/labels never ghost
const oldCanvas = bar.querySelector('canvas.sg-glass-lens-canvas');
if (oldCanvas) oldCanvas.remove();
delete bar.dataset.glassWebgl;
delete bar.dataset.glassMoving;
delete bar.dataset.glassTraveling;
const glassEng = null;
bar.dataset.glassFallbackMode = 'liquid-css';
bar.setAttribute('data-glass-host', '');
const OPT_SEL = '.tab[data-tab]:not(#indicatorTrigger)';
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
let pillReady = false;
let lastLeft = null;
let morphTimer = 0;
const activeOption = () =>
bar.querySelector('.tab.active[data-tab]:not(#indicatorTrigger)') ||
bar.querySelector('.tab[aria-current="page"][data-tab]:not(#indicatorTrigger)');
function measureActive() {
const a = activeOption();
if (!a) return null;
const left = a.offsetLeft, w = a.offsetWidth;
if (!(w > 0)) return null;
return { el: a, left, w };
}
function triggerMorph() {
if (!inner || reduced.matches) return;
clearTimeout(morphTimer);
inner.classList.remove('morph');
void inner.offsetWidth;
inner.classList.add('morph');
morphTimer = setTimeout(() => inner.classList.remove('morph'), 480);
}
function placePill(m, animate) {
if (!m) { pill.style.opacity = '0'; return; }
const moved = lastLeft !== null && Math.abs(m.left - lastLeft) > 1;
if (!animate || !pillReady || reduced.matches) {
pill.style.transition = 'none';
pill.style.width = m.w + 'px';
pill.style.transform = 'translate3d(' + m.left + 'px,0,0)';
pill.style.opacity = '1';
void pill.offsetWidth;
pill.style.transition = '';
pillReady = true;
} else {
pill.style.width = m.w + 'px';
pill.style.transform = 'translate3d(' + m.left + 'px,0,0)';
pill.style.opacity = '1';
if (moved) triggerMorph();
}
lastLeft = m.left;
}
const sync = (animate) => placePill(measureActive(), !!animate);
window.__syncTabLens = sync;
window.__sgGlassStats = () => ({
webgl: !!glassEng,
fallback: glassEng ? 'hybrid-webgl2' : 'liquid-css',
active: pill.classList.contains('press') || bar.classList.contains('is-dragging'),
live: true,
movingAttr: false,
travelingAttr: false,
frameCount: 0,
});
sync(false);
requestAnimationFrame(() => sync(false));
// Press swell & smooth horizontal finger scrubbing
let finger = -1, downX = 0, downY = 0, dragging = false, dragLeft = 0, dragW = 0;
let suppressClick = false, allowingClick = false, suppressTimer = 0;
const armSuppressClick = () => {
suppressClick = true;
clearTimeout(suppressTimer);
suppressTimer = setTimeout(() => { suppressClick = false; suppressTimer = 0; }, 300);
};
const getOpts = () => [...bar.querySelectorAll(OPT_SEL)].filter((el) => el.offsetWidth > 0);
const nearestByCenter = (cx) => {
let best = null, bestD = Infinity;
for (const el of getOpts()) {
const c = el.offsetLeft + el.offsetWidth / 2;
const d = Math.abs(c - cx);
if (d < bestD) { bestD = d; best = el; }
}
return best;
};
const onMove = (e) => {
if (e.pointerId !== finger) return;
const rect = bar.getBoundingClientRect();
const x = e.clientX - rect.left;
const y = e.clientY - rect.top;
if (!dragging) {
const dx = Math.abs(x - downX);
const dy = Math.abs(y - downY);
if (dx < 6 || dy > dx) return;
}
const opts = getOpts();
if (!opts.length) return;
if (!dragging) {
dragging = true;
bar.classList.add('is-dragging');
const cur = measureActive();
dragW = cur ? cur.w : opts[0].offsetWidth;
}
const minL = opts[0].offsetLeft;
const maxL = opts[opts.length - 1].offsetLeft + opts[opts.length - 1].offsetWidth - dragW;
dragLeft = Math.max(minL, Math.min(maxL, x - dragW / 2));
pill.style.width = dragW + 'px';
pill.style.transform = 'translate3d(' + dragLeft + 'px,0,0)';
pill.style.opacity = '1';
};
const onUp = (e) => {
if (e.pointerId !== finger) return;
finger = -1;
window.removeEventListener('pointermove', onMove);
window.removeEventListener('pointerup', onUp);
window.removeEventListener('pointercancel', onUp);
pill.classList.remove('press');
if (dragging) {
dragging = false;
bar.classList.remove('is-dragging');
const targetEl = e.type === 'pointerup' ? nearestByCenter(dragLeft + dragW / 2) : null;
const curActive = activeOption();
if (targetEl && targetEl !== curActive) {
allowingClick = true;
try { targetEl.click(); } finally { allowingClick = false; }
armSuppressClick();
} else {
if (e.type === 'pointerup') armSuppressClick();
lastLeft = dragLeft;
sync(true);
}
}
};
bar.addEventListener('pointerdown', (e) => {
if (e.button !== 0 || finger !== -1) return;
const opt = e.target instanceof Element ? e.target.closest(OPT_SEL) : null;
if (!opt) return;
suppressClick = false;
clearTimeout(suppressTimer);
suppressTimer = 0;
finger = e.pointerId;
dragging = false;
const downRect = bar.getBoundingClientRect();
downX = e.clientX - downRect.left;
downY = e.clientY - downRect.top;
if (!reduced.matches) pill.classList.add('press');
window.addEventListener('pointermove', onMove, { passive: true });
window.addEventListener('pointerup', onUp, { passive: true });
window.addEventListener('pointercancel', onUp, { passive: true });
}, { passive: true });
bar.addEventListener('click', (e) => {
if (suppressClick && !allowingClick) {
suppressClick = false;
clearTimeout(suppressTimer);
suppressTimer = 0;
e.preventDefault();
e.stopPropagation();
}
}, true);
bar.style.touchAction = 'pan-y';
window.addEventListener('resize', () => sync(false), { passive: true });
if ('ResizeObserver' in window) {
try { new ResizeObserver(() => { if (!dragging) sync(false); }).observe(bar); } catch (e) {}
}
if ('MutationObserver' in window) {
try {
new MutationObserver(() => requestAnimationFrame(() => { if (!dragging) sync(false); }))
.observe(document.documentElement, { attributes: true, attributeFilter: ['lang', 'data-theme'] });
} catch (e) {}
}
if (document.fonts && document.fonts.ready) {
document.fonts.ready.then(() => { if (!dragging) sync(false); });
}
}
function mountGlassTabs() {
const HOST_SEL = '#stableX .stx-win-row, #etfX .stx-win-row, #fundingX .stx-win-row, .range-tabs, .sg-brand-bar .lang-toggle';
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const states = new WeakMap();
function getActiveBtn(host) {
return host.querySelector('button.on, button.active, button[aria-pressed="true"], button[aria-selected="true"]');
}
function syncHost(host, animate) {
if (!host || !host.isConnected || !host.offsetParent) return;
host.classList.add('sg-glass-tabs-host');
let lens = host.querySelector(':scope > .sg-glass-lens');
if (!lens) {
lens = document.createElement('span');
lens.className = 'sg-glass-lens';
lens.setAttribute('aria-hidden', 'true');
host.insertBefore(lens, host.firstChild);
}
const active = getActiveBtn(host);
if (!active) {
lens.style.opacity = '0';
return;
}
const left = active.offsetLeft;
const w = active.offsetWidth;
if (w <= 0) {
lens.style.opacity = '0';
return;
}
const st = states.get(host) || { ready: false, left: -1, w: -1 };
if (st.ready && st.left === left && st.w === w && lens.style.opacity === '1') return;
st.left = left; st.w = w;
lens.style.setProperty('--lx', left + 'px');
if (!animate || !st.ready || reduced.matches) {
lens.style.transition = 'none';
lens.style.width = w + 'px';
lens.style.transform = 'translate3d(' + left + 'px,0,0)';
lens.style.opacity = '1';
st.ready = true;
requestAnimationFrame(() => { if (lens.isConnected) lens.style.transition = ''; });
} else {
lens.style.width = w + 'px';
lens.style.transform = 'translate3d(' + left + 'px,0,0)';
lens.style.opacity = '1';
}
host.dataset.glassLensReady = '1';
states.set(host, st);
}
function syncAll(animate) {
const hosts = document.querySelectorAll(HOST_SEL);
for (let i = 0; i < hosts.length; i++) syncHost(hosts[i], animate);
}
document.addEventListener('pointerdown', (e) => {
if (reduced.matches || !(e.target instanceof Element)) return;
const host = e.target.closest(HOST_SEL);
if (!host) return;
const lens = host.querySelector(':scope > .sg-glass-lens');
if (lens) lens.classList.add('press');
}, { passive: true });
const clearPress = () => {
document.querySelectorAll('.sg-glass-lens.press').forEach((el) => el.classList.remove('press'));
};
window.addEventListener('pointerup', clearPress, { passive: true });
window.addEventListener('pointercancel', clearPress, { passive: true });
document.addEventListener('click', (e) => {
if (!(e.target instanceof Element)) return;
const host = e.target.closest(HOST_SEL);
if (!host) return;
requestAnimationFrame(() => syncHost(host, true));
}, true);
let resizeTimer = 0;
window.addEventListener('resize', () => {
clearTimeout(resizeTimer);
resizeTimer = setTimeout(() => syncAll(false), 80);
}, { passive: true });
window.addEventListener('tab-navigation', () => requestAnimationFrame(() => syncAll(false)));
if ('MutationObserver' in window) {
let moTimer = 0;
const schedule = () => {
if (moTimer) return;
moTimer = setTimeout(() => { moTimer = 0; requestAnimationFrame(() => syncAll(false)); }, 180);
};
try {
new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ['lang', 'data-theme', 'data-tab'] });
} catch (e) {}
}
requestAnimationFrame(() => syncAll(false));
return syncAll;
}
window.SGGlass = { getEngine: getGlassEngine, SPRINGS, stepSpring, mountTabBar: mountTabBarGlass, mountTabs: mountGlassTabs };
mountTabBarGlass();
mountGlassTabs();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// 首页「市场概览」——数据优先、结论优先、解释后置
var card=null,whyExpanded=false;
function $(id){return document.getElementById(id)}
function E(){return window.BTC_LANG==="en"}
function esc(s){return String(s).replace(/[&<>"']/g,function(m){return({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[m]})}
function bind(el){
if(el.dataset.tvBound)return;el.dataset.tvBound="1";
el.addEventListener("click",function(e){
var moreBtn=e.target.closest("[data-tv-more]");
if(moreBtn){whyExpanded=!whyExpanded;why(E());return}
var b=e.target.closest("[data-go]");if(!b)return;var g=b.dataset.go;
if(g==="price"){var t=$("today");if(t)t.scrollIntoView({behavior:"smooth",block:"start"});return}
if(g==="ahr"){var t=$("ahr");if(t)t.scrollIntoView({behavior:"smooth",block:"start"});return}
if(g==="costBands"||g==="ageCost"||g==="lthMonthly"){
if(typeof setTab==="function")setTab("chain");
var id=g==="costBands"?"chainCard_cost":g==="ageCost"?"chainCard_cost":"chainCard_holders";
setTimeout(function(){var t=$(id);if(t)t.scrollIntoView({behavior:"smooth",block:"start"})},220);return;
}
if(g==="stable"){if(typeof setTab==="function")setTab("value");setTimeout(function(){var t=$("stableX");if(t)t.scrollIntoView({behavior:"smooth",block:"start"})},220);return}
if(typeof setTab==="function")setTab("value");
var d=document.querySelector('details[data-module="cycleZones"]');if(d&&!d.open)d.open=true;
setTimeout(function(){var t=$(g==="risk"?"ctRisk":"cycleThermo");if(t)t.scrollIntoView({behavior:"smooth",block:"start"})},250);
});
}
function ensure(){
if(card){bind(card);return card}
card=$("todayVerdict");
if(card){bind(card);return card}
return null;
}
var coreObj=null;
function fmtPrice(v){return !(v>0)?"--":"$"+Math.round(v).toLocaleString("en-US")}
function paint(){
if(!ensure())return;var en=E();
var sg=coreObj&&coreObj.signal||null,ltCore=coreObj&&coreObj.latest||null;
var ab=$("ahrBig"),ahr=parseFloat(ab&&ab.dataset?ab.dataset.ahrRefit:NaN),zk=ab&&ab.dataset?ab.dataset.zoneRefit:"";
const now=Date.now(),today=new Date(now).toISOString().slice(0,10);
const health=typeof healthQuality==="function"?healthQuality("AHR999"):null;
const timelyDay=day=>{const age=Date.parse(today+"T00:00:00Z")-Date.parse(day+"T00:00:00Z");return age>=0&&age<=3*86400000};
let valuationDay=health&&health.dataDay;
if(!health||!timelyDay(valuationDay)||!["ok","cache","fallback"].includes(health.status)){ahr=NaN;zk=""}
if(!Number.isFinite(ahr)&&sg&&sg.ahr>0&&timelyDay(sg.day)){ahr=+sg.ahr;zk=sg.ahrZone||"";valuationDay=sg.day}
var ZN={deep:["深度低估","Deep value"],value:["长期低估","Long-term value"],warm:["估值偏热","Running warm"],over:["高估风险","Overvalued risk"]},zone=ZN[zk]?ZN[zk][en?1:0]:"";
var TB=window.__TB||(sg&&sg.zone?{zone:sg.zone,score:sg.bottomGauge!=null?100-(+sg.bottomGauge):50,risk:sg.risk||"off"}:null);
const month=window.__TB?.month||sg?.month;
const utc=new Date(now),lastMonth=new Date(Date.UTC(utc.getUTCFullYear(),utc.getUTCMonth()-1,1)).toISOString().slice(0,7);
if(!month || month<lastMonth || month>today.slice(0,7))TB=null;
var cycleTxt=!TB?(en?"Waiting for data":"等待周期数据"):TB.zone==="bottom"?(en?"Bottom Zone":"底部区域"):TB.zone==="topStrong"?(en?"Top Zone · Strong":"顶部区域 · 强"):TB.zone==="top"?(en?"Top Zone":"顶部区域"):(en?"Neutral Zone":"中性区域");
var cycleCol=!TB?"var(--text-tertiary)":TB.zone==="bottom"?"var(--market-positive)":(TB.zone==="top"||TB.zone==="topStrong")?"var(--market-negative)":"var(--text-primary)";
var rkTxt=!TB?"--":TB.risk==="fired"?(en?"Prompted":"已提示"):TB.risk==="watch"?(en?"Watching":"监控中"):(en?"Inactive":"未启动");
var mTxt=$("tvMainTxt"),mDot=$("tvMainDot");
if(mTxt){mTxt.textContent=cycleTxt;mTxt.style.color=cycleCol;}
if(mDot)mDot.style.background=cycleCol;
var tbEl=$("tvTb"),fillEl=$("tvScoreFill");
if(tbEl){
if(TB&&Number.isFinite(+TB.score)){
var sc=Math.max(0,Math.min(100,Math.round(+TB.score)));
var scCls=TB.zone==="bottom"?"pos":(TB.zone==="top"||TB.zone==="topStrong"?"neg":"");
tbEl.innerHTML='<span class="tv-score-lbl">'+(en?"Cycle Score":"周期评分")+'</span><span class="tv-score-num '+scCls+'">'+sc+'</span><span class="tv-score-den">/100</span>';
if(fillEl){fillEl.style.width=sc+"%";fillEl.style.background=cycleCol}
}else{
tbEl.textContent="--";
if(fillEl){fillEl.style.width="0%"}
}
}
var rkEl=$("tvRisk");if(rkEl){rkEl.textContent=rkTxt;rkEl.className="num"+(TB&&TB.risk==="fired"?" neg":TB&&TB.risk==="watch"?" cau":"")}
var T=window.__TBM,kTop=(T&&T.gTop&&T.gTop.length)?T.gTop[T.gTop.length-1]:(sg&&sg.topEvidence!=null?sg.topEvidence:null);
var topEl=$("tvTopSig");
if(topEl){
if(kTop!=null){
var kCnt=Math.max(0,Math.min(3,Math.round(+kTop)||0));
topEl.textContent=kCnt+"/3";
topEl.className="num"+(kCnt>=2?" cau":"");
}else{topEl.textContent="--";topEl.className="num"}
}
var dtShort=Number.isFinite(ahr)&&valuationDay?String(valuationDay).slice(5):(month?String(month).slice(5):"--");
$("tvDate").textContent=dtShort+" ›";
why(en);
}
function rd(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}}
function usdExact(v){return !(v>0)?"--":"$"+Math.round(v).toLocaleString("en-US")}
function usd(v){return !(v>0)?"--":v>=1e3?"$"+(v/1e3).toFixed(v>=1e5?0:1)+"K":"$"+Math.round(v)}
function wan(v,en){var a=Math.abs(v);return en?(a>=1e6?(a/1e6).toFixed(2)+"M":(a/1e3).toFixed(0)+"K"):(a>=1e4?(a/1e4).toFixed(1)+" 万":Math.round(a).toLocaleString("en-US"))}
function bn(v){var a=Math.abs(v);return (v<0?"−":"+")+"$"+(a>=1e9?(a/1e9).toFixed(1)+"B":(a/1e6).toFixed(0)+"M")}
function why(en){
var ltCore=coreObj&&coreObj.latest||null,pctCore=coreObj&&coreObj.percentiles||null;
var box=$("tvWhy");if(!box)return;
var px=(typeof S!=="undefined"&&S&&S.price>0)?S.price:(ltCore&&ltCore.price>0?ltCore.price:null);
var evList=[];
var addEv=function(go,tone,nameZh,nameEn,valZh,valEn){
evList.push('<button type="button" class="tv-ev-row" data-go="'+go+'"><span class="tv-ev-name">'+(en?nameEn:nameZh)+'</span><span class="tv-ev-val num '+tone+'">'+(en?valEn:valZh)+'</span></button>');
};
var cb=rd("btc_cost_bands_v1"),cbV=(cb&&cb.L&&cb.L.v)||(pctCore&&pctCore.v)||null;
if(cbV&&cbV[9]>0){
addEv("costBands","","持币成本中位数","Median Cost Basis",usdExact(cbV[9]),usdExact(cbV[9]));
}
var ld=rd("btc_lth_daily_v1"),lm=rd("btc_lth_monthly_v1");
var lthD30=(ld&&ld.data&&ld.data.v&&ld.data.v.length)?ld.data.v[ld.data.v.length-1]:((lm&&lm.data&&lm.data.v&&lm.data.v.length)?lm.data.v[lm.data.v.length-1]:(ltCore&&ltCore.lthDelta30!=null?+ltCore.lthDelta30:null));
if(lthD30!=null&&isFinite(lthD30)){
addEv("lthMonthly",lthD30>=0?"pos":"neg","长期持有者 · 30D","LTH · 30D Net",(lthD30>=0?"+":"−")+wan(lthD30,false)+" BTC",(lthD30>=0?"+":"−")+wan(lthD30,true)+" BTC");
}
var st=rd("btc_stablex_v2")||rd("btc_stablex_v1"),h12=rd("btc_stablex_12h_v2")||rd("btc_stablex_12h_v1");
if(st&&st.data&&st.data.u&&st.data.u.length>31){
var d=st.data,m=d.u.length-1,t30=(d.u[m]-d.u[m-30])+(d.c[m]-d.c[m-30]);
var hotTag="";
if(h12&&Array.isArray(h12.pts)&&h12.pts.length>=3){
var p0=h12.pts[0],p1=h12.pts[h12.pts.length-1];
if((Date.now()-p1.t)/60000<=90){
var alerts=[["USDT",p1.u-p0.u,p1.u],["USDC",p1.c-p0.c,p1.c]].filter(function(q){return q[2]>0&&Math.abs(q[1])>=q[2]*.003});
if(alerts.length)hotTag=en?(" · 12H "+alerts[0][0]+(alerts[0][1]>0?" mint":" burn")):(" · 12H "+alerts[0][0]+(alerts[0][1]>0?" 增发":" 赎回"));
}
}
addEv("stable",t30>0?"pos":"neg","稳定币 · 30D","Stablecoins · 30D",bn(t30)+hotTag,bn(t30)+hotTag);
}
var ac=rd("btc_age_cost_v1"),m1=(ac&&ac.D&&ac.D.rows&&ac.D.rows[0])||(ltCore&&ltCore.newBuyers)||null;
if(m1&&m1.avg>0&&m1.profit!=null){
var pf=Math.round(m1.profit*100);
addEv("ageCost",pf>=80?"pos":pf<=30?"neg":"","近1月买入筹码","1M Buyer Cohort",pf+"% 盈利 · "+usd(m1.avg),pf+"% profit · "+usd(m1.avg));
}
var lr=rd("btc_lthsth_d_v1"),off=null;
if(lr&&lr.data&&lr.data.r&&lr.data.r.length){var r=lr.data.r,n=r.length,pk=0;for(var j=Math.max(0,n-500);j<n;j++)pk=Math.max(pk,r[j]);if(pk>0)off=r[n-1]/pk-1}
else if(ltCore&&ltCore.lthSthFromPeak!=null)off=+ltCore.lthSthFromPeak;
if(off!=null&&off<-.03){
addEv("lthMonthly","cau","长短期持仓比率","LTH/STH Ratio","距高点 −"+Math.abs(off*100).toFixed(0)+"%","−"+Math.abs(off*100).toFixed(0)+"% vs peak");
}
var CORE_N=2;
var coreRows=evList.slice(0,CORE_N),extraRows=evList.slice(CORE_N);
var out=coreRows.join("");
if(extraRows.length){
var chev='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';
out+='<div class="tv-ev-more"'+(whyExpanded?"":" hidden")+'>'+extraRows.join("")+'</div>';
out+='<button type="button" class="sg-expand-btn" data-tv-more="1" aria-expanded="'+whyExpanded+'"><span>'+(whyExpanded?(en?"Show less":"收起全部证据"):(en?"View all evidence":"查看全部证据"))+'</span>'+chev+'</button>';
}
box.innerHTML=out;box.hidden=!out;
}
if(window.__sgV28)window.__sgV28.core().then(function(c){if(c){coreObj=c;paint()}});
document.addEventListener("tb:update",paint);document.addEventListener("ahr:update",paint);
paint();setInterval(function(){if(document.visibilityState==="visible")paint()},15000);setTimeout(paint,400);setTimeout(paint,1200);
setTimeout(function(){var w=window.__warm||{},list=coreObj?["stable"]:["costBands","ageCost","lthMonthly","lthRatio","stable"];list.forEach(function(k){try{w[k]&&w[k]()}catch(e){}});[6000,12000,20000].forEach(function(t){setTimeout(paint,t)})},6000);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.3：分析页数据化解读。每个模块配「历史位置 + 信号之后 BTC 怎么走」，数据为 Bitview 月度序列（2012 年起）。
var KEY="btc_bitview_analysis_ins_v1",TTL=12*3600*1000,rows=null,loading=false;
var SER=["date","price","mvrv","sth_nupl","price_sma_200w_ratio"];
function $(id){return document.getElementById(id)}
function host(mod,id){var d=document.querySelector('details[data-module="'+mod+'"]');if(!d)return null;var w=$(id);if(!w){w=document.createElement("div");w.className="ins-wrap";w.id=id;w.innerHTML='<div class="ins-pos"></div><div class="ins-sig"></div>';d.appendChild(w)}return w}
function series(k){return rows.filter(function(r){return r[k]!=null&&r.price>0}).map(function(r){return{day:r.m+"-01",value:r[k],price:r.price}})}
function render(){
if(!rows||!window.BTCInsight)return;var I=BTCInsight;
var defs=[
["todayCard","insValue","mvrv",{lo:"低估",loEn:"Cheap",hi:"高估",hiEn:"Expensive",fmt:function(v){return v.toFixed(2)}},function(a,b){return a>=1&&b<1},6,"MVRV 跌破 1 之后","After MVRV falls below 1","跌破 1 · 间隔 ≥6 月","Falls below 1 · ≥6 months apart"],
["decision","insTrend","r200",{lo:"低于均线",loEn:"Below MA",hi:"远高于均线",hiEn:"Far above MA",fmt:function(v){return v.toFixed(2)+"×"}},function(a,b){return a>=1&&b<1},6,"跌破 200 周均线之后","After price falls below the 200-week MA","价格 ÷ 200 周均线 < 1 · 间隔 ≥6 月","Price ÷ 200-week MA < 1 · ≥6 months apart"]];
defs.forEach(function(d){
var w=host(d[0],d[1]);if(!w)return;var R=series(d[2]);if(R.length<36){w.innerHTML="";return}
I.positionCard(w.querySelector(".ins-pos"),R,d[3]);
var ev=I.crossEvents(R,d[4],d[5],"month");
I.signalCard(w.querySelector(".ins-sig"),R,ev,{unit:"month",sampleZh:"Bitview 月度值",sample:"Bitview monthly values",title:d[6],titleEn:d[7],rule:d[8],ruleEn:d[9]});
});
}
async function load(){
if(loading)return;var c=null;try{c=JSON.parse(localStorage.getItem(KEY)||"null")}catch(e){}
if(c&&c.rows&&c.rows.length){rows=c.rows;render();if(Date.now()-c.ts<TTL)return}
loading=true;
try{
var url=bitviewBulkUrl(SER,"2012-01-01").replace("index=day1","index=month1"),raw=(window.monthlyRaw?await window.monthlyRaw(SER):null)||await tryFetch(url,15000);
var cols=SER.map(function(n,i){return pickSeries(raw,n,i)});if(!cols.every(Array.isArray))throw new Error("bad");
var out=[],hi=0,num=function(v){if(v==null||v==="")return null;v=+v;return Number.isFinite(v)?v:null};
for(var i=0;i<cols[0].length;i++){var m=String(cols[0][i]).slice(0,7),p=num(cols[1][i]);if(!/^\d{4}-\d{2}$/.test(m)||!(p>0))continue;hi=Math.max(hi,p);
out.push({m:m,price:p,mvrv:num(cols[2][i]),snupl:num(cols[3][i]),r200:num(cols[4][i]),dd:p/hi-1})}
if(out.length<36)throw new Error("short");
rows=out;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),rows:rows}))}catch(e){}
render();
}catch(e){}finally{loading=false}
}
var orig=window.setTab;if(typeof orig==="function")window.setTab=function(t){var r=orig.apply(this,arguments);if(t==="value")load();return r};
document.addEventListener("toggle",function(e){var d=e.target;if(d&&d.open&&/^(todayCard|decision)$/.test(d.dataset&&d.dataset.module||""))load()},true);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.3：信号联动定投回测（我的 → 定投策略对比）。按月线收盘成交，不计手续费。
//  普通定投：每月 1 份。
//  信号定投：每月 1 份；底部区当月 2 份；顶部区当月 0.5 份；牛市风控提示当月卖出持仓的 1/3 换成现金；
//           现金在之后的底部区里分 6 个月投回。
var start="2018",built=false;
function $(id){return document.getElementById(id)}
function E(){return window.BTC_LANG==="en"}
function fmtUsd(v){return "$"+Math.round(v).toLocaleString("en-US")}
function fmtBtc(v){return v.toFixed(v<1?4:2)+" BTC"}
function pct(v){return (v>=0?"+":"")+(v*100).toFixed(0)+"%"}
function sim(D,s,signal,mode){
var btc=0,cash=0,inv=0,step=0,risk=new Set(D.risk),last=D.rows[D.rows.length-1].price;mode=mode||"all";
for(var k=s;k<D.rows.length;k++){var p=D.rows[k].price,z=D.zone[k];
var units=signal&&mode!=="sell"?(z==="b"?2:(z==="t"||z==="T")?0.5:1):1,amt=100*units;inv+=amt;btc+=amt/p;
if(signal&&mode!=="units"){
if(risk.has(k)){var sell=btc/3;btc-=sell;cash+=sell*p;step=0}
var dp=D.deep&&D.deep[k];   // V27.8：深度底部一次投入全部储备金
if(z==="b"&&cash>0){if(dp){btc+=cash/p;cash=0;step=0}else{if(!step)step=cash/6;var use=Math.min(cash,step);cash-=use;btc+=use/p}}else if(z!=="b")step=0;
}}
var val=btc*last+cash;return{inv:inv,val:val,ret:val/inv-1,btc:btc,cash:cash,per:val/inv*10000};
}
function ensure(){
if(built&&$("sigDca"))return $("sigDca");var d=document.querySelector('details[data-module="dcalab"]');if(!d)return null;
var w=document.createElement("div");w.className="sigdca";w.id="sigDca";
w.innerHTML='<div class="range-tabs sd-starts" role="group" aria-label="回测起点"><button class="range-btn" type="button" data-sd="2014" aria-pressed="false">2014 起</button><button class="range-btn active" type="button" data-sd="2018" aria-pressed="true">2018 起</button><button class="range-btn" type="button" data-sd="2020" aria-pressed="false">2020 起</button><button class="range-btn" type="button" data-sd="2022" aria-pressed="false">2022 起</button></div>'
+'<div class="sd-kpis" id="sdKpis"></div>'
+'<div class="sd-table" id="sdTable"></div><p class="sd-verdict" id="sdVerdict"></p>';
var sum=d.querySelector("summary");if(sum&&sum.nextSibling)d.insertBefore(w,sum.nextSibling);else d.appendChild(w);
w.addEventListener("click",function(e){var b=e.target.closest("[data-sd]");if(!b)return;start=b.dataset.sd;w.querySelectorAll("[data-sd]").forEach(function(x){var on=x===b;x.classList.toggle("active",on);x.setAttribute("aria-pressed",on?"true":"false")});render()});
built=true;return w;
}
// V26.9.3：AHR999 定投（经典 AHR999，与「定投策略对比」原规则相同：<0.45 → 4 份，0.45–1.2 → 1.5 份，1.2–5 → 0.4 份，>5 → 0 份）
function ahrMap(){try{if(typeof dcaLabMonths==="undefined"||!dcaLabMonths.length)return null;var m={};dcaLabMonths.forEach(function(r){if(r&&r.m&&isFinite(r.ahrClassic))m[r.m]=r.ahrClassic});return m}catch(e){return null}}
function mult(){try{var x=window.S&&S.dcaLab&&S.dcaLab.mult;if(Array.isArray(x)&&x.length===4)return x}catch(e){}try{var y=S.dcaLab.mult;if(Array.isArray(y)&&y.length===4)return y}catch(e){}return [4,1.5,.4,0]}
function simAhr(D,s,A){
var btc=0,inv=0,last=D.rows[D.rows.length-1].price,M=mult(),miss=0;
for(var k=s;k<D.rows.length;k++){var p=D.rows[k].price,a=A[D.rows[k].m];
if(!isFinite(a)){miss++;a=1}
var units=a<.45?M[0]:a<1.2?M[1]:a<5?M[2]:M[3],amt=100*units;inv+=amt;btc+=amt/p}
var val=btc*last;return{inv:inv,val:val,ret:inv>0?val/inv-1:0,btc:btc,cash:0,per:inv>0?val/inv*10000:0,miss:miss};
}
function render(){
var D=window.__TBM;if(!D||!D.rows||D.rows.length<24)return;if(!ensure())return;var en=E();
var s=D.rows.findIndex(function(r){return r.m>=start+"-01"});if(s<0)return;
if(en){var h=$("sigDca").querySelector("h3");if(h)h.textContent="Signal vs AHR999 vs regular DCA";$("sigDca").querySelectorAll("[data-sd]").forEach(function(x){x.textContent=x.dataset.sd})}
var A=ahrMap();
if(!A){try{if(typeof initDcaLab==="function")initDcaLab();if(typeof refreshDcaLab==="function")refreshDcaLab(false)}catch(e){}}
var a=sim(D,s,false),b=sim(D,s,true),c=A?simAhr(D,s,A):null;
a.coin=a.btc/a.inv*10000;b.coin=b.btc/b.inv*10000;if(c)c.coin=c.btc/c.inv*10000;
var cols=[a,c,b];
var btc3=function(v){return v.toFixed(3)};
// 核心双 KPI（动态回测计算，不硬编码）
var kp=$("sdKpis");
if(kp){
var retCls=b.ret>=0?" is-pos":" is-neg";
var dr=c?(b.ret-c.ret):null,dc=(c&&c.coin>0)?(b.coin/c.coin-1):null;
var retSub=c?(en?((dr>=0?"+":"−")+Math.abs(dr*100).toFixed(0)+"pp vs AHR999"):("较 AHR999 "+(dr>=0?"高 ":"低 ")+Math.abs(dr*100).toFixed(0)+"pp")):(en?"Loading AHR999…":"读取 AHR999 对比中…");
var effVal=dc!=null?((dc>=0?"+":"−")+Math.abs(dc*100).toFixed(1)+"%"):"--";
var effCls=dc!=null?(dc>=0?" is-pos":" is-neg"):"";
var effSub=en?"vs AHR999 DCA":"相对 AHR999 定投";
kp.innerHTML='<div class="sd-kpi"><span class="sd-kpi-label">'+(en?"Signal DCA Return":"信号定投收益率")+'</span><b class="sd-kpi-val'+retCls+'">'+pct(b.ret)+'</b><span class="sd-kpi-sub">'+retSub+'</span></div>'
+'<div class="sd-kpi"><span class="sd-kpi-label">'+(en?"BTC Efficiency Gain":"BTC 获取效率提升")+'</span><b class="sd-kpi-val'+effCls+'">'+effVal+'</b><span class="sd-kpi-sub">'+effSub+'</span></div>';
}
var row=function(k,get,f,emph){
return '<div class="sd-tr sd-3"><span>'+k+'</span>'+cols.map(function(x,i){
if(!x)return '<span>--</span>';
var val=get(x),txt=f(val);
if(emph&&i===2){
var cls=(emph==="ret"?(val>=0?"sd-key-pos":"sd-key-neg"):((!c||val>=c.coin)?"sd-key-pos":"sd-key-neg"));
return '<span class="'+cls+'">'+txt+'</span>';
}
return '<span>'+txt+'</span>';
}).join("")+'</div>';
};
$("sdTable").innerHTML='<div class="sd-tr sd-3 sd-th"><span>'+(en?"Metric":"指标")+'</span><span>'+(en?"Regular":"普通定投")+'</span><span>AHR999</span><span>'+(en?"Signal":"信号定投")+'</span></div>'
+row(en?"Invested":"累计投入",function(x){return x.inv},fmtUsd,false)
+row(en?"Current value":"当前价值",function(x){return x.val},fmtUsd,false)
+row(en?"Return":"收益率",function(x){return x.ret},pct,"ret")
+row(en?"$10K → Value":"每万投入终值",function(x){return x.per},fmtUsd,false)
+row(en?"BTC held":"持有 BTC",function(x){return x.btc},btc3,false)
+row(en?"BTC / $10K":"BTC / 万美元",function(x){return x.coin},btc3,"coin")
+row(en?"Cash":"剩余现金",function(x){return x.cash},fmtUsd,false);
var v=$("sdVerdict");
if(v){
v.textContent=en?("Backtest start: "+start+" · Past performance does not guarantee future results."):("回测起点："+start+" 年 · 历史收益不代表未来表现");
v.style.color="";
}
}
// AHR999 月度历史读到后再画一次
var tries=0,poll=setInterval(function(){tries++;if(ahrMap()){clearInterval(poll);render()}else if(tries>90)clearInterval(poll)},2000);
document.addEventListener("tbm:update",render);
document.addEventListener("toggle",function(e){if(e.target&&e.target.open&&e.target.dataset&&e.target.dataset.module==="dcalab")render()},true);
var orig=window.setTab;if(typeof orig==="function")window.setTab=function(t){var r=orig.apply(this,arguments);if(t==="mine")setTimeout(render,50);return r};
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.3.1：状态栏磨砂底。只在内容滚到状态栏下面时出现；颜色取当前页面背景。
var el=document.createElement("div");el.className="status-scrim";el.setAttribute("aria-hidden","true");document.body.appendChild(el);
function tint(){var c=getComputedStyle(document.body).backgroundColor||"rgb(242,242,247)",m=c.match(/[\d.]+/g);if(m)el.style.setProperty("--scrim-bg","rgba("+m[0]+","+m[1]+","+m[2]+",.8)")}
function onScroll(){el.classList.toggle("on",(window.scrollY||document.documentElement.scrollTop)>4)}
tint();onScroll();window.addEventListener("scroll",onScroll,{passive:true});window.addEventListener("themechange",tint);
new MutationObserver(tint).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
})();

;/*EXT_SEP*/
(function(){
"use strict";
// 距上次访问变化合并至「市场概览」BTC 价格与 AHR999 卡片下方，不再单独占位
var KEY="btc_last_visit_v2",prev=null,shown=false;
try{prev=JSON.parse(localStorage.getItem(KEY)||"null")}catch(e){}
function E(){return window.BTC_LANG==="en"}
function cur(){
var bp=document.getElementById("bp"),manual=document.getElementById("homeManualPrice");
if(manual&&!manual.hidden)return null;
var ab=document.getElementById("ahrBig"),price=parseFloat(String(bp&&bp.value||"").replace(/[^\d.]/g,"")),ahr=parseFloat(ab&&ab.dataset?ab.dataset.ahrRefit:NaN),TB=window.__TB;
var zone=!Number.isFinite(ahr)?"":ahr<0.45?"deep":ahr<1.2?"value":ahr<5?"warm":"over";
if(!(price>0)||!Number.isFinite(ahr))return null;
return{ts:Date.now(),price:price,ahr:ahr,zone:zone,tb:TB?TB.zone:null,score:TB?Math.round(TB.score):null,risk:TB?TB.risk:null};
}
function save(){var c=cur();if(c){try{localStorage.setItem(KEY,JSON.stringify(c))}catch(e){}}}
function render(){
if(shown||!prev)return;
var c=cur();if(!c)return;
var gap=c.ts-prev.ts;if(!(gap>=36e5)||!(prev.price>0)||!Number.isFinite(+prev.ahr))return;
var pEl=document.getElementById("tvPriceDelta"),aEl=document.getElementById("tvAhrDelta");
if(!pEl&&!aEl)return;
shown=true;
var en=E();
var dp=(c.price/prev.price-1)*100,da=c.ahr-prev.ahr;
var pTone=Math.abs(dp)<0.05?"":dp>0?" up":" down";
var aTone=Math.abs(da)<0.005?"":da>0?"":" up";
var suf=en?" · vs last visit":" · 较上次访问";
if(pEl){
pEl.textContent=(dp>=0?"+":"−")+Math.abs(dp).toFixed(1)+"%"+suf;
pEl.className="tv-core-sub num"+pTone;
}
if(aEl){
aEl.textContent=(da>=0?"+":"−")+Math.abs(da).toFixed(3)+suf;
aEl.className="tv-core-sub num"+aTone;
}
}
document.addEventListener("tb:update",function(){setTimeout(render,260)});
document.addEventListener("ahr:update",function(){setTimeout(render,360)});
setTimeout(render,4200);
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="hidden")save()});
window.addEventListener("pagehide",save);
setTimeout(save,90000);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.4：指标明细（替代七维估值评分）。与「顶底区间」同一份 Bitview 月度数据、同一种 4 年分位，按 5 类排列。
var FAMS=[["value","估值利润","Valuation",[["mvrv","MVRV","MVRV"],["mnupl","NUPL","NUPL"],["nupl","LTH NUPL","LTH NUPL"],["rrl","Reserve Risk","Reserve Risk"],["sip","获利筹码","Supply in profit"],["psil","LTH_PSIL","LTH_PSIL"]]],
["sth","短期情绪","Short-term",[["snupl","STH NUPL","STH NUPL"]]],["miner","矿工","Miners",[["puell","Puell Multiple","Puell Multiple"]]],
["old","老币行为","Old coins",[["rev","老币重新流通","Old coins moved"]]],["trend","趋势","Trend",[["pi","Pi Cycle","Pi Cycle"]]]];
function E(){return window.BTC_LANG==="en"}
function fmt(k,v){if(v==null)return"--";if(k==="rrl")return Math.pow(10,v).toExponential(2);if(k==="sip"||k==="psil")return v.toFixed(1)+"%";if(k==="rev")return v>=1e6?(v/1e6).toFixed(2)+"M":(v/1e3).toFixed(0)+"K";if(k==="pi")return v.toFixed(2)+"×";return v.toFixed(2)}
function col(p){return p==null?"var(--text-tertiary)":p<=25?"var(--market-positive)":p>=75?"var(--market-negative)":p>=60?"var(--market-caution)":"var(--text-secondary)"}
function render(){
var D=window.__TBD,box=document.getElementById("indicatorDetail");if(!D||!box)return;var en=E();
box.innerHTML=FAMS.map(function(f){var fs=D.fam[f[0]];
return '<div class="ind-fam"><div class="ind-fam-h"><b>'+(en?f[2]:f[1])+'</b><em style="color:'+col(fs)+'">'+(fs==null?"--":Math.round(fs))+'</em></div>'+f[3].map(function(r){var x=D.ind[r[0]]||{},p=x.p;
var dv=x.v!=null&&x.prev!=null?x.v-x.prev:null,ds="";
if(dv!=null){if(r[0]==="rrl"){var pc=(Math.pow(10,dv)-1)*100;ds=Math.abs(pc)<0.05?"0":(pc>=0?"+":"−")+Math.abs(pc).toFixed(1)+"%"}
else{var t=fmt(r[0],Math.abs(dv)).replace(/^[−-]/,"");ds=/^0(\.0+)?(%|K|M|×)?$/.test(t)?"0":(dv>=0?"+":"−")+t}}
return '<div class="ind-row ind-row2"><span>'+(en?r[2]:r[1])+'</span><i><u style="width:'+(p==null?0:Math.round(p))+'%;background:'+col(r[0]==="psil"&&p!=null?100-p:p)+'"></u></i><em class="ind-p">'+(p==null?"--":Math.round(p)+"%")+'</em><b>'+fmt(r[0],x.v)+'</b><small class="ind-d">'+(ds||"--")+'</small></div>'}).join("")+'</div>'}).join("")
+'<div class="ind-cols"><span></span><span>'+(en?"4-yr pct":"4 年分位")+'</span><span>'+(en?"Now":"当前")+'</span><span>'+(en?"1M chg":"较上月")+'</span></div>';
var s=document.getElementById("imSummary");if(s)s.textContent=(en?"Valuation ":"估值利润 ")+Math.round(D.fam.value)+(en?" · Short-term ":" · 短期情绪 ")+Math.round(D.fam.sth);
}
document.addEventListener("tb:update",function(){render();try{if(typeof renderCostStructureState==="function")renderCostStructureState()}catch(e){}try{if(typeof calc==="function")calc(false,false)}catch(e){}try{if(typeof trig==="function")trig(false,false)}catch(e){}});
render();
// 定投执行：隐藏只适用于旧「回撤价位」规则的下一档距离
var nd=document.getElementById("costNextDistance");if(nd&&nd.parentElement)nd.parentElement.style.display="none";
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.4.6：链上页分组卡片——顶部小格只陈述数据，按含义上色；模块在卡片内展开
function $(id){return document.getElementById(id)}
function E(){return window.BTC_LANG==="en"}
function raw(id){var e=$(id);var t=e?String(e.textContent||"").trim():"";return /\d/.test(t)?t:""}
var C={good:"var(--market-positive)",warn:"var(--market-caution)",bad:"var(--market-negative)"};
function tile(card,k,val,tone){var e=document.querySelector('#'+card+' [data-k="'+k+'"] b');if(!e)return;e.textContent=val||"--";e.style.color=tone?C[tone]:""}
function paint(){
var en=E(),D=window.__TBD;
var sth=raw("costBasisSth"),gap=raw("costBasisSthGap").replace(/^(距现价|vs spot)\s*/,""),loss=raw("lossHeroValue").replace(/\s*BTC$/,"");
var g=parseFloat(gap.replace("−","-"));
tile("cg_cost","sth",sth);tile("cg_cost","gap",gap,isFinite(g)?(g<0?"good":"bad"):null);tile("cg_cost","loss",loss);
if(D&&D.ind){var ps=D.ind.psil||{},rv=D.ind.rev||{},pu=D.ind.puell||{};
tile("cg_holders","psil",ps.v==null?"":ps.v.toFixed(1)+"%",ps.p==null?null:ps.p>=75?"good":ps.p<=25?"warn":null);
tile("cg_holders","rev",rv.p==null?"":Math.round(rv.p)+(en?"% pct":"% 分位"),rv.p==null?null:rv.p>=75?"warn":null);
var p=pu.p;tile("cg_miners","puell",pu.v==null?"":pu.v.toFixed(2));tile("cg_miners","pp",p==null?"":Math.round(p)+"%");
tile("cg_miners","state",p==null?"":p<=25?(en?"Stressed":"承压"):p>=75?(en?"High":"偏高"):(en?"Normal":"常规"),p==null?null:p<=25?"good":p>=75?"bad":null)}
var ch=raw("lthChipsNow");tile("cg_holders","chips",ch);
}
// 分组结论需要成本与深度亏损数据：打开链上页时就开始读取（不必等展开模块）
// V27.1：筹码集中度也在打开链上页时就开始计算（原来要点开「长期持有者」才算，摘要一直是灰色占位条）；
// 直接打开在链上页（上次停留在链上）时同样预热。
function warm(){try{initCostBasisPrice()}catch(e){}try{initDeepLoss()}catch(e){}try{if(typeof window.initLthChips==="function")window.initLthChips()}catch(e){}setTimeout(paint,800)}
var orig=window.setTab;if(typeof orig==="function")window.setTab=function(t){var r=orig.apply(this,arguments);if(t==="chain")warm();return r};
if(document.documentElement.dataset.tab==="chain")setTimeout(warm,300);
document.addEventListener("tb:update",paint);setInterval(function(){if(document.visibilityState==="visible")paint()},10000);setTimeout(paint,1500);
// V26.6.2：分组摘要的数据来源一变就立即刷新（原来最多要等 10 秒，筹码集中度等会先显示骨架条）
(function(){var q=0,ids=["costBasisSth", "costBasisSthGap", "lossHeroValue", "lthChipsNow"];function kick(){if(!q)q=setTimeout(function(){q=0;paint()},120)}var mo=new MutationObserver(kick);ids.forEach(function(id){var e=document.getElementById(id);if(e)mo.observe(e,{childList:true,characterData:true,subtree:true})})})();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.4.15：量子准备度。提案状态：data/quantum.json（GitHub 每天读取 BIP 仓库）优先，否则用下方人工核对的里程碑；
// 链上暴露：Bitview 月度序列（P2PK、P2TR 持币量），缓存 12 小时。
var CHECKED="2026-12-19";
var STAGES=["提案","草案","实现","Core 合并","激活信号","主网激活"],STAGES_EN=["Proposal","Draft","Implemented","Core merge","Signaling","Mainnet"];
var ITEMS=[
{bip:"360",name:"BIP-360 · P2MR 抗量子输出",nameEn:"BIP-360 · P2MR quantum-resistant output",stage:2,ext:true,status:"草案 · 测试网",statusEn:"Draft · testnet",
note:"已合入 BIP 仓库（2026-02）；第三方测试网已运行，移除 Taproot 密钥路径以隐藏公钥",noteEn:"Merged into BIP repo (2026-02); third-party testnet live, removes Taproot key-path to hide pubkeys"},
{bip:"363",name:"BIP-363 · SHRINCS 哈希后量子签名",nameEn:"BIP-363 · SHRINCS hash-based PQ signatures",stage:2,status:"草案 · 主流候选",statusEn:"Draft · leading PQ",
note:"纯 SHA-256 哈希后量子方案（常规 548B，回退最大 5.7KB），规避格密码假设，已成 Waystone/Hashcover 共同底座",noteEn:"Pure SHA-256 hash-based PQ scheme (548B compact, 5.7KB fallback), avoiding lattice assumptions; core to Waystone & Hashcover"},
{name:"Waystone / Hashcover 综合架构",nameEn:"Waystone / Hashcover upgrade design",stage:1,ext:true,status:"2026-12 修订 · 目标 2027-01 草案",statusEn:"Dec 2026 rev · Jan 2027 draft",
note:"Waystone（12-17 修订，Poinsot/Wuille 等）在 P2MR 中支持 secp521r1、SHRINCS 或混合签名并移除强制 Tripwire；竞争方案 Hashcover 仅引入 SHRINCS",noteEn:"Waystone (Dec 17 rev, Poinsot/Wuille et al.) supports secp521r1, SHRINCS, or hybrid in P2MR (Tripwire dropped); Hashcover adds SHRINCS only"},
{bip:"361",name:"BIP-361 · 旧签名淘汰与迁移",nameEn:"BIP-361 · Legacy signature sunset",stage:2,status:"草案 · 争议大",statusEn:"Draft · contested",
note:"已合入 BIP 仓库（2026-04）；涉及冻结未迁移旧币，共识分歧最大，依赖前置输出方案激活",noteEn:"Merged into BIP repo (2026-04); freezing unmigrated legacy UTXOs remains most contested; depends on P2MR first"}];
var KEY="btc_bitview_quantum_v1",TTL=12*3600*1000,data=null,status=null;
function $(id){return document.getElementById(id)}
function E(){return window.BTC_LANG==="en"}
function fmtBtc(v){return v>=1e6?(v/1e6).toFixed(2)+"M":v>=1e3?(v/1e3).toFixed(0)+"K":v.toFixed(0)}
function tile(k,v,sub){var t=document.querySelector('#cg_quantum [data-k="'+k+'"] b');if(t)t.textContent=v}
var loading=true;
var glyphs=[
'<path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z"/><path d="M8 12h8m-4-4v8"/>',
'<path d="m14 5 5 5M4 20l1-5L17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L9 19Z"/><path d="M12 21h9"/>',
'<path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
'<path d="M4 7h16l-4-4m4 14H4l4 4"/>'
];
function paint(){
var en=E(),list=$("qrList");if(!list)return;
$("qxTitle").textContent=en?"Quantum readiness":"量子准备度";
$("qxLabel").textContent=en?"Combined BTC share":"两类持币合计占比";
$("qxEarly").textContent=en?"Early public key":"早期公钥";
$("qxTypeTitle").textContent=en?"Address types":"地址类型说明";
$("qxScope").textContent=en?"Only early public key and Taproot holdings count toward the total. Prefixes are for Bitcoin mainnet.":"本卡只统计早期公钥和 Taproot 两类持币。以下前缀适用于比特币主网。";
$("qxDescEarly").textContent=en?"Uses a public key directly. No standard address prefix.":"早期公钥，直接使用公钥，没有标准地址前缀。";
$("qxDescNative").textContent=en?"Native SegWit · P2WPKH / P2WSH":"原生隔离见证 · P2WPKH / P2WSH";
$("qxDescLegacy").textContent=en?"Legacy · P2PKH":"传统地址 · P2PKH";
$("qxDescScript").textContent=en?"Script hash · P2SH":"脚本哈希地址 · P2SH";
$("qrFoldS").textContent=en?"No mainnet upgrade":"主网未激活";
$("qrFoldS").title=en?"No quantum upgrade active on mainnet":"主网未激活任何量子升级";
$("qrFoldT").textContent=en?"Upgrade progress":"升级进度";
$("qxGuide").textContent=en?"Address safety":"个人安全建议";
$("qxCount").textContent=ITEMS.length+(en?" proposals":" 项方案");
var titles=en?["BIP-360 · P2MR","BIP-363 · SHRINCS","Waystone / Hashcover","BIP-361 · Migration"]:["BIP-360 · P2MR 输出","BIP-363 · SHRINCS 签名","Waystone / Hashcover","BIP-361 · 旧签名迁移"];
var old=Array.from(list.children).map(function(d){return d.open});
var focused=Array.from(list.children).findIndex(function(d){return d.contains(document.activeElement)});
list.innerHTML=ITEMS.map(function(it,n){
var st=en?it.statusEn:it.status;
var raw=status&&it.bip&&status.bips&&status.bips[it.bip]&&status.bips[it.bip].status;
if(raw&&!/draft/i.test(raw))st=String(raw);
var steps=(en?STAGES_EN:STAGES).map(function(x,i){
var done=i<it.stage,partial=it.ext&&i===it.stage;
var label=done?(en?"Completed":"已完成"):partial?(en?"In progress":"进行中"):(en?"Pending":"未完成");
return '<span aria-label="'+x+' · '+label+'" class="'+(done?"done":partial?"partial":"")+'">'+x+'</span>'
}).join("");
var label=document.createElement("small");label.textContent=st;
return '<details'+(old[n]?' open':'')+'><summary><span class="qx-icon"><svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true">'+glyphs[n]+'</svg></span><span><b>'+titles[n]+'</b>'+label.outerHTML+'</span></summary>'+
'<div class="qx-more"><b>'+(en?it.nameEn:it.name)+'</b><p>'+(en?it.noteEn:it.note)+'</p><div class="qx-steps">'+steps+'</div><div class="qx-legend">'+(en?'Solid · completed   ／   Dotted · in progress':'实线 · 已完成　点线 · 进行中')+'</div>'+
(it.bip?'':'<div class="qr-arch" id="qrArch"></div>')+'</div></details>'
}).join("");
if(focused>=0)list.children[focused].firstElementChild.focus({preventScroll:true});
var day=status&&status.generated?String(status.generated).slice(0,10):CHECKED;
// V27.6：核对日期收进折叠里；只有超过 14 天没核对（每周任务没跑）才在标题旁提醒
var ageD=Math.floor((Date.now()-Date.parse(day+"T00:00:00Z"))/864e5),qc=$("qrChecked");
qc.hidden=!(ageD>14);qc.className=ageD>14?"qr-stale":"";qc.textContent=(en?"Status ":"状态核对 · ")+(en?ageD+" days old":ageD+" 天前");
var arch=$("qrArch");
if(arch){
var isDark=document.documentElement.getAttribute("data-theme")==="dark";
var stroke=isDark?"#475569":"#94a3b8", boxBg=isDark?"rgba(255,255,255,.04)":"#ffffff", txt=isDark?"#e2e8f0":"#1e293b", sub=isDark?"#94a3b8":"#64748b";
var ecBg=isDark?"rgba(245,158,11,.16)":"#fef3c7", ecSt="#d97706", ecTx=isDark?"#fcd34d":"#92400e";
var pqBg=isDark?"rgba(59,130,246,.18)":"#dbeafe", pqSt="#2563eb", pqTx=isDark?"#93c5fd":"#1e40af";
arch.innerHTML='<div class="qr-arch-h"><b>'+(en?"Waystone P2MR Output Architecture":"Waystone P2MR 输出结构（2026-12 修订）")+'</b><span>'+(en?"Target: Jan 2027 BIP Draft":"目标 2027-01 正式草案")+'</span></div>'+
'<svg viewBox="0 0 420 176" role="img" aria-label="'+(en?"Waystone P2MR output structure":"Waystone P2MR 输出结构示意图")+'">'+
'<rect x="62" y="6" width="140" height="28" rx="6" fill="'+boxBg+'" stroke="'+stroke+'" stroke-width="1.2"/>'+
'<text x="132" y="24" text-anchor="middle" font-size="11" font-weight="600" fill="'+txt+'">New SegWit v</text>'+
'<rect x="202" y="6" width="156" height="28" rx="6" fill="'+boxBg+'" stroke="'+stroke+'" stroke-width="1.2"/>'+
'<text x="280" y="24" text-anchor="middle" font-size="11" font-weight="700" fill="'+txt+'">Merkle Root</text>'+
'<path d="M280 34v14M130 48h200M130 48v10M230 48v10M330 48v10" stroke="'+stroke+'" stroke-width="1.2" fill="none"/>'+
'<rect x="92" y="58" width="76" height="22" rx="5" fill="'+boxBg+'" stroke="'+stroke+'" stroke-width="1.1"/>'+
'<text x="130" y="73" text-anchor="middle" font-size="10.5" fill="'+sub+'">Leaf 1</text>'+
'<rect x="192" y="58" width="76" height="22" rx="5" fill="'+boxBg+'" stroke="'+stroke+'" stroke-width="1.1"/>'+
'<text x="230" y="73" text-anchor="middle" font-size="10.5" fill="'+sub+'">Leaf 2</text>'+
'<rect x="292" y="58" width="76" height="22" rx="5" fill="'+boxBg+'" stroke="'+stroke+'" stroke-width="1.1"/>'+
'<text x="330" y="73" text-anchor="middle" font-size="10.5" fill="'+sub+'">Leaf N</text>'+
'<text x="210" y="96" text-anchor="middle" font-size="10.5" font-weight="600" fill="'+sub+'">'+(en?"Each leaf key picks 1 + optional secp256k1":"每个叶节点公钥独立选择 1 项 + 可选 secp256k1")+'</text>'+
'<rect x="14" y="106" width="98" height="26" rx="13" fill="'+ecBg+'" stroke="'+ecSt+'" stroke-width="1.2"/>'+
'<text x="63" y="123" text-anchor="middle" font-size="11" font-weight="700" fill="'+ecTx+'">secp521r1</text>'+
'<rect x="120" y="106" width="92" height="26" rx="13" fill="'+pqBg+'" stroke="'+pqSt+'" stroke-width="1.2"/>'+
'<text x="166" y="123" text-anchor="middle" font-size="11" font-weight="700" fill="'+pqTx+'">SHRINCS</text>'+
'<rect x="220" y="106" width="186" height="26" rx="13" fill="'+boxBg+'" stroke="'+pqSt+'" stroke-width="1.2"/>'+
'<text x="313" y="123" text-anchor="middle" font-size="10.5" font-weight="700" fill="'+txt+'">secp521r1 + SHRINCS</text>'+
'<rect x="108" y="142" width="204" height="24" rx="12" fill="'+ecBg+'" stroke="'+ecSt+'" stroke-width="1.1" stroke-dasharray="4 3"/>'+
'<text x="210" y="158" text-anchor="middle" font-size="10.5" font-weight="600" fill="'+ecTx+'">'+(en?"+ optional secp256k1 (all parts must verify)":"+ 可选叠加 secp256k1（混合模式须全部验签）")+'</text>'+
'</svg>'+
'<p class="qr-arch-cap">'+(en?"No Taproot key-path: pubkeys stay hidden until spend. Competing Hashcover proposal ships SHRINCS only; mandatory Tripwire switch was dropped on Dec 17, 2026.":"移除 Taproot 密钥路径，花费前不暴露公钥；12 月 17 日修订版已移除强制 Tripwire 开关。交易所正分批向 bc1q/新地址迁移，主网软分叉仍处于提案与草案阶段。")+'</p>';
}
var ft=$("qrFoot");
ft.textContent=(en?"Status checked ":"状态核对 · ")+day;
$("qrAlert").hidden=true;
var r=data&&data[data.length-1];
if(!r||![r.pk65,r.pk33,r.tr,r.domPk,r.domTr].every(function(v){return Number.isFinite(v)&&v>=0})||r.domPk+r.domTr>100){
["p2pk","p2tr","sum"].forEach(function(k){tile(k,"—")});
$("qrKn").textContent=loading?(en?"Loading monthly data":"正在读取月度数据"):(en?"Monthly data unavailable":"暂无月度数据");
return
}
tile("p2pk",r.domPk.toFixed(2)+"%");tile("p2tr",r.domTr.toFixed(2)+"%");
tile("sum",(r.domPk+r.domTr).toFixed(2));
var sign=document.createElement("span");sign.textContent="%";
document.querySelector('#cg_quantum [data-k="sum"] b').appendChild(sign);
$("qrKn").textContent=(en?"≈ ":"约 ")+fmtBtc(r.pk65+r.pk33+r.tr)+" BTC · "+r.m;
var p=data[data.length-2];
if(!p||!Number.isFinite(p.pk65)||!Number.isFinite(p.pk33))return;
var drop=p.pk65+p.pk33-r.pk65-r.pk33;
function month(x){return /^\d{4}-(0[1-9]|1[012])$/.test(x)?Number(x.slice(0,4))*12+Number(x.slice(5)):NaN}
if(drop>5000&&month(r.m)-month(p.m)===1){
$("qrAlert").hidden=false;
var move=$("qxMove");move.textContent=en?"Early public key holdings fell by ≈ ":"早期公钥持币量较上月净减少约 ";
var amount=document.createElement("strong");amount.textContent=fmtBtc(drop)+" BTC";
move.appendChild(amount);
if(en)move.appendChild(document.createTextNode(" vs. prior month"));
}
}
async function load(){
try{var c=JSON.parse(localStorage.getItem(KEY)||"null");if(c&&Array.isArray(c.rows)&&c.rows.length){data=c.rows;paint();if(Date.now()-c.ts<TTL)return}}catch(e){}
try{
var ser=["date","p2pk65_supply","p2pk33_supply","p2tr_supply","p2pk65_supply_dominance","p2pk33_supply_dominance","p2tr_supply_dominance"];
var raw=await tryFetch(bitviewBulkUrl(ser,"2025-01-01").replace("index=day1","index=month1"),15000),cols=ser.map(function(n,i){return pickSeries(raw,n,i)});
if(!cols.every(Array.isArray))throw 0;var rows=[];
for(var i=0;i<cols[0].length;i++){var v=cols.slice(1).map(function(c){return c[i]==null||c[i]===""?NaN:+c[i]});if(v.every(function(x){return isFinite(x)}))rows.push({m:String(cols[0][i]).slice(0,7),pk65:v[0],pk33:v[1],tr:v[2],domPk:v[3]+v[4],domTr:v[5]})}
if(!rows.length)throw 0;data=rows;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),rows:rows}))}catch(e){}paint();
}catch(e){}finally{loading=false;paint()}
}
async function loadStatus(){try{var r=await fetch("data/quantum.json?d="+new Date().toISOString().slice(0,10),{cache:"no-store"});if(r.ok){var j=await r.json();if(j&&j.v===1){status=j;paint()}}}catch(e){}}
var started=false;function start(){if(started)return;started=true;if(window.innerWidth<900)$("qrFold").open=true;paint();load();loadStatus()}
var orig=window.setTab;if(typeof orig==="function")window.setTab=function(t){var r=orig.apply(this,arguments);if(t==="chain")start();return r};
window.addEventListener("langchange",function(){if(started)paint()});
window.addEventListener("themechange",function(){if(started)paint()});
if(document.documentElement.dataset.tab==="chain")start();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.5 Beta 2：数字占位（--、--%、$-- 等）统一显示为骨架条；文字变化后自动恢复
var RX=/^(?:[$¥]?\s?--(?:\.--)?\s?(?:%|×|x|BTC|sat\/vB|EH\/s|T)?|--\/--|等待数据|计算中…|Waiting for data|Calculating…)$/;
var SEL="b,strong,.num,.v,.cc-k b,.tbg2-center b,.fund-value,.hold-val,.m21-sats";
var raf=0;
function scan(){raf=0;document.querySelectorAll(SEL).forEach(function(e){if(e.children.length>1)return;var t=(e.textContent||"").trim();var on=RX.test(t);if(on!==e.classList.contains("sk-wait"))e.classList.toggle("sk-wait",on)})}
function queue(){if(!raf)raf=requestAnimationFrame(scan)}
try{new MutationObserver(queue).observe(document.body,{subtree:true,childList:true,characterData:true})}catch(e){}
document.addEventListener("DOMContentLoaded",queue);setTimeout(queue,800);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.5.1：同一张折叠卡里，数据日与前一个相同就不再显示
var raf=0;
function dedupe(){raf=0;document.querySelectorAll(".module-fold").forEach(function(f){var seen={};f.querySelectorAll(".head-status .fresh-badge").forEach(function(b){var t=(b.textContent||"").trim(),ok=b.classList.contains("good"),hide=ok&&!!seen[t];b.classList.toggle("dup-date",hide);if(ok&&!hide)seen[t]=1})})}
function queue(){if(!raf)raf=requestAnimationFrame(dedupe)}
function init(){var mo=new MutationObserver(queue);document.querySelectorAll(".head-status .fresh-badge").forEach(function(b){mo.observe(b,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:["class"]})});dedupe()}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.5.3：折叠卡第一个模块的数据日，显示在折叠栏副标题后面
function init(){
document.querySelectorAll(".module-fold").forEach(function(f){
var sec=f.querySelector(":scope>.sec");if(!sec)return;
var head=sec.querySelector(":scope>:is(.module-head,.capitalized-head,.ct-head):first-child");if(!head)return;
var list=[].slice.call(head.querySelectorAll(".fresh-badge")).filter(function(x){return x.id!=="freshRadar"&&!x.closest(".price-status")});
var src=list[0],sum=f.querySelector(":scope>summary>span");if(!src||!sum)return;
var hs=src.closest(".head-status");if(hs)hs.classList.add("in-summary");else src.classList.add("in-summary-badge");
head.classList.add("date-in-summary");
var d=document.createElement("span");d.setAttribute("aria-hidden","true");sum.appendChild(d);
function sync(){d.textContent=src.textContent;d.className=src.className.replace(/\b(dup-date|in-summary-badge)\b/g,"").trim()+" fold-date"}
sync();new MutationObserver(sync).observe(src,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:["class"]});
});
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.6：测试快照。打开 网址#test-snapshot，点按顶部按钮，导出行情与链上缓存（不含持仓、账本、预算、API Key），
// 用于截图回归测试，让测试截图显示真实数字。平时不显示任何东西。
if(location.hash!=="#test-snapshot")return;
var DENY=/^(btc_exec_|btc_dca_ledger|btc_personal_|btc_backup_receipt|btc_v25_before|btc_bg_api_key|btc_last_visit|btc_health_write|btc_update_meta|btc_active_tab|btc_lang|btc_theme|btc_focus_view|btc_dist_view)/,ALLOW=/^(btc_|bg|bv|bn_|stable)/;
function build(){var o={};for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&ALLOW.test(k)&&!DENY.test(k))o[k]=localStorage.getItem(k)}return {app:"Sats Garden test snapshot",build:typeof BUILD_ID==="string"?BUILD_ID:"",capturedAt:new Date().toISOString(),storage:o}}
function show(){
var b=document.createElement("button");b.type="button";b.textContent="导出测试快照";
b.style.cssText="position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 12px);transform:translateX(-50%);z-index:9999;padding:10px 16px;border:0;border-radius:999px;background:#111;color:#fff;font:600 14px -apple-system,system-ui,sans-serif";
b.onclick=function(){var blob=new Blob([JSON.stringify(build())],{type:"application/json"}),a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="sats-garden-snapshot-"+new Date().toISOString().slice(0,10)+".json";document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(a.href)},3000);b.textContent="已导出"};
document.body.appendChild(b);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",show);else show();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.7：持币地址分布（Bitview / BRK 地址余额分组：地址数与持币量，按 UTC 日）
var KEY="btc_addr_dist_v2",TTL=6*3600*1000,API="https://bitview.space/api/series/bulk";
var BANDS=[
{k:"under_1k_sats",lo:0,label:"<0.00001"},
{k:"1k_sats_to_10k_sats",lo:1e-5,label:"0.00001–0.0001"},
{k:"10k_sats_to_100k_sats",lo:1e-4,label:"0.0001–0.001"},
{k:"100k_sats_to_1m_sats",lo:1e-3,label:"0.001–0.01"},
{k:"1m_sats_to_10m_sats",lo:1e-2,label:"0.01–0.1"},
{k:"10m_sats_to_1btc",lo:.1,label:"0.1–1"},
{k:"1btc_to_10btc",lo:1,label:"1–10"},
{k:"10btc_to_100btc",lo:10,label:"10–100"},
{k:"100btc_to_1k_btc",lo:100,label:"100–1K"},
{k:"1k_btc_to_10k_btc",lo:1e3,label:"1K–10K"},
{k:"10k_btc_to_100k_btc",lo:1e4,label:"10K–100K"},
{k:"over_100k_btc",lo:1e5,label:"≥100K"}
];
var RAW_MAP={
under_1k_sats:["1_to_10_sats","10_to_100_sats","100_to_1k_sats"],
"1k_sats_to_10k_sats":["1k_to_10k_sats"],"10k_sats_to_100k_sats":["10k_to_100k_sats"],
"100k_sats_to_1m_sats":["100k_to_1m_sats"],"1m_sats_to_10m_sats":["1m_to_10m_sats"],
"10m_sats_to_1btc":["10m_to_100m_sats"],"1btc_to_10btc":["1_to_10_btc"],
"10btc_to_100btc":["10_to_100_btc"],"100btc_to_1k_btc":["100_to_1k_btc"],
"1k_btc_to_10k_btc":["1k_to_10k_btc"],"10k_btc_to_100k_btc":["10k_to_100k_btc"],
over_100k_btc:["over_100k_btc"]
};
// Keep raw 12-band history and cache intact. The summary uses the same
// half-open row ranges on mobile, desktop and historical dates.
const splitAt=BANDS.findIndex(b=>b.lo===0.1);
const smallId=BANDS.length;
const views=[{id:smallId,lo:0,label:"<0.1",from:0,to:splitAt},
...BANDS.slice(splitAt).map((b,i)=>({...b,id:splitAt+i,from:splitAt+i,to:splitAt+i+1}))];
// Seven display groups. Raw history and the detailed views retain the two top bands.
const topId=smallId+1;
const tiers=views.slice(0,6).concat([{id:topId,lo:1e4,label:"≥10K",from:10,to:BANDS.length}]);
const desktopGroups=tiers.map(b=>[b.label,b.from,b.to]);
const tierNames=["微户","小户","整币族","中户","大户","巨鲸","超级巨鲸"];
const tierNamesEN=["Micro","Small","Wholecoin","Mid-size","Large","Whale","Mega whale"];
const report={from:4,field:"supply",history:false,help:false};
function combine(snapshot,start,end){
if(!snapshot)return null;
const total={count:0,supply:0};
for(const row of snapshot.rows.slice(start,end)){total.count+=row.count;total.supply+=row.supply}
return total;
}
function reportData(d,from){
const now=series.get(d),prev=series.get(shift(d,-1));
if(!now||![3,4,5].includes(from))return null;
function slice(a,b){
const v=combine(now,a,b),old=combine(prev,a,b);
return {count:v.count,supply:v.supply,dc:old?v.count-old.count:null,ds:old?v.supply-old.supply:null};
}
return {rows:tiers.map(v=>slice(v.from,v.to)),all:slice(0,BANDS.length),selected:slice(tiers[from].from,BANDS.length)};
}
function rptPct(v,total,digits){
if(!total)return "—";
const p=100*(v/total);
return p>0&&p<10**(-digits)?"<"+(10**(-digits)).toFixed(digits)+"%":p.toFixed(digits)+"%";
}
function rptAmount(sats,delta=false){
if(sats==null)return "—";
if(!sats)return "0";
const v=Math.abs(sats)/SAT,sign=delta?(sats>0?"+":"−"):"";
if(v<.01)return sign+(v<.0001?"<0.0001":fmt(v,4));
if(!delta)return fmt(v,v>=1e4?0:2);
return sign+v.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
}
function rptText(value){return String(value).replace(/&/g,"&amp;").replace(/</g,"&lt;")}
function rptNum(n,field){
const str=field==="supply"?rptAmount(n,true):display(n,"count",true);
return '<small class="hr-'+tone(n)+'">'+rptText(str)+'</small>';
}
function reportInit(){
$("hrMode").innerHTML='<button type="button" data-hr-view="summary">'+t("分层汇总","Summary")+'</button><button type="button" data-hr-view="history">'+t("历史走势","History")+'</button>';
$("hrMode").setAttribute("aria-label",t("查看方式","View"));
$("hrPanel").innerHTML='<div class="hr-layout"><div class="hr-over">'+
'<div class="hr-row hr-pick"><b id="hrGroup"></b><div role="group" class="hr-tabs" aria-label="'+t("最低余额，BTC","Minimum balance, BTC")+'">'+
["10","100","1K"].map((label,i)=>'<button type="button" data-hr-from="'+(i+3)+'">≥'+label+'</button>').join("")+'</div></div>'+
'<div id="hrHero" aria-live="polite"></div></div><div class="hr-list">'+
'<div class="hr-row hr-head"><b>'+t("七档持仓明细","Balance groups")+'</b><button type="button" id="hrShare"><svg width="15" height="15" viewBox="0 0 20 20" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h14l-4-4M17 14H3l4 4"/></svg><span id="hrField"></span></button></div>'+
'<div id="hrData"></div></div></div>'+
'<div id="hrNote" role="status"></div><div class="hr-row hr-bottom"><span>'+t("点档位看走势 · 下行为日变化","Tap a group for history · 1D changes below")+'</span><button type="button" id="hrInfo" aria-expanded="false" aria-controls="hrHelp">ⓘ '+t("口径说明","About")+'</button></div>'+
'<p id="hrHelp" hidden>'+t("按单个地址的 BTC 余额分类，含下限、不含上限，K 表示千。名称是本站的分组标签。蓝色档位纳入汇总，环形图始终显示持币占比。末列条长相对该列最大值显示。日变化与前一 UTC 日对比，缺少数据时显示 —。先按聪汇总，再对显示值取整。地址数不等于人数，托管和跨档转移都会影响统计。","BTC per address. Each range includes its lower bound and excludes its upper bound. K = 1,000. Labels describe balances, not owners. Blue groups form the summary. The ring always shows BTC share. Bars scale to the largest share. Day-over-day changes use consecutive UTC dates. A dash indicates missing data. Totals use satoshis before rounding. Custody and balance changes across groups affect the figures.")+'</p>';
$("hrPrev").setAttribute("aria-label",t("上一天","Previous day"));
$("hrNext").setAttribute("aria-label",t("下一天","Next day"));
}
function renderReport(){
const history=report.history;
$("hrSummary").hidden=history;
$("hrHistory").hidden=!history;
mark("#hrMode button",history?"history":"summary","hrView");
if(history)return;
const ix=days.indexOf(day),m=reportData(day,report.from),isBTC=report.field==="supply";
const names=en?tierNamesEN:tierNames;
$("hrDate").textContent=day+" UTC";
$("hrPrev").disabled=ix<=0;$("hrNext").disabled=ix>=days.length-1;
$("hrPanel").hidden=!m;$("hrMissing").hidden=!!m;
if(!m){$("hrMissing").textContent=t("当日缺少完整数据，请切换日期。","Data unavailable. Choose another date.");return}
$("hrGroup").textContent=names[report.from]+t("及以上 · BTC","+ · BTC");
mark("#hrPanel [data-hr-from]",report.from,"hrFrom");
const s=m.selected,ratio=s.supply/m.all.supply,theta=ratio*2*Math.PI,circ=120*Math.PI;
const arc='<svg viewBox="0 0 144 144" aria-hidden="true"><defs><linearGradient id="hrGrad" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#70b6ff"/><stop offset="1" stop-color="#245ce8"/></linearGradient></defs><circle cx="72" cy="72" r="60" stroke="var(--hr-ring)" stroke-width="12" fill="none"/><circle cx="72" cy="72" r="60" fill="none" stroke="url(#hrGrad)" stroke-width="14" transform="rotate(-90 72 72)" stroke-dasharray="'+(circ*ratio)+' '+circ+'"/>'+(ratio>0?'<circle cx="'+(72+60*Math.sin(theta))+'" cy="'+(72-60*Math.cos(theta))+'" r="5" stroke="var(--hr-blue)" stroke-width="3" fill="var(--wd-paper)"/>':'')+'</svg>';
$("hrHero").innerHTML='<div class="hr-ring">'+arc+'<div><b>'+rptText(rptPct(s.supply,m.all.supply,2))+'</b><span>'+t("持币占比","BTC share")+'</span></div></div>'+
'<div class="hr-stats"><div class="hr-amount">'+rptText(rptAmount(s.supply))+'<small>BTC</small></div>'+
'<div class="hr-day">'+t("较前日","1D")+' <b class="hr-'+tone(s.ds)+'">'+rptText(rptAmount(s.ds,true))+(s.ds==null?"":" BTC")+'</b></div>'+
'<div class="hr-sub"><span><b>'+fmt(s.count)+'</b> '+t("个地址","addresses")+'</span><span>'+t("占 ","")+rptText(rptPct(s.count,m.all.count,4))+'</span></div></div>';
$("hrField").textContent=isBTC?t("切换至地址占比","Address share"):t("切换至持币占比","BTC share");
const max=Math.max(1,...m.rows.map(row=>row[report.field]));
const line=(row,i)=>{
const isTotal=i===-1,v=row[report.field],den=m.all[report.field],ratioLabel=rptPct(v,den,isBTC||isTotal?2:v/den<.0001?4:3);
const label=isTotal?t("合计","Total"):names[i]+'<small>'+rptText(tiers[i].label)+'</small>';
const group=isTotal?-1:tiers[i].id;
return '<tr class="'+(i>=report.from?'hr-selected ':'')+(i===report.from?'hr-first':'')+'"><th scope="row"><button type="button" data-hr-band="'+group+'">'+label+'</button></th>'+
'<td>'+fmt(row.count)+rptNum(row.dc,"count")+'</td><td title="'+fmt(row.supply/SAT,8)+' BTC">'+rptText(rptAmount(row.supply))+rptNum(row.ds,"supply")+'</td>'+
'<td>'+rptText(ratioLabel)+(isTotal?'':'<span class="hr-track" aria-hidden="true"><i style="width:'+(100*v/max)+'%"></i></span>')+'</td></tr>';
};
$("hrData").innerHTML='<table><colgroup><col style="width:21%"><col style="width:26%"><col style="width:29%"><col style="width:24%"></colgroup>'+
'<thead><tr><th scope="col">'+t("余额 · BTC","BTC range")+'</th><th scope="col">'+t("地址数","Addresses")+'</th><th scope="col">'+t("持币量 · BTC","BTC held")+'</th><th scope="col">'+(isBTC?t("持币占比","BTC %"):t("地址占比","Addr. %"))+'</th></tr></thead>'+
'<tbody>'+m.rows.map(line).join("")+'</tbody><tfoot>'+line(m.all,-1)+'</tfoot></table>';
$("hrNote").textContent=s.dc==null?t("缺少前一 UTC 日数据，暂不显示日变化。","Previous UTC date missing. Daily changes unavailable."):
t("所选档位地址数日变化 ","1D change for selected addresses ")+display(s.dc,"count",true)+t(" 个。地址数不等于人数。",". Addresses are not individuals.");
}
function personalBand(h){return h>0?views.reduce((a,b)=>h>=b.lo?b.id:a,-1):-1}
// Keep complete UTC snapshots. All changes are computed in integer satoshis or addresses.
const $=id=>document.getElementById(id),en=window.BTC_LANG==="en",t=(zh,us)=>en?us:zh;
const DAY=86400000,SAT=100000000,series=new Map();
let latest="",day="",days=[],band=-1,metric="count",unit="btc",span=30;
let loading=false,failed=false,stamp=0,started=false;
function shift(d,n){return new Date(Date.parse(d+"T00:00:00Z")+n*DAY).toISOString().slice(0,10)}
function number(v){
if(typeof v==="number"||(typeof v==="string"&&v.trim()!=="")){
const n=Number(v);if(Number.isFinite(n)&&n>=0)return n;
}
return NaN;
}
function normalize(snapshot){
if(!snapshot)return null;
const d=snapshot.day,a=snapshot.bands12||snapshot.rows;
if(typeof d!=="string"||!/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(Date.parse(d))||shift(d,0)!==d||
!Array.isArray(a)||a.length!==BANDS.length)return null;
const rows=[],total={count:0,supply:0};
for(let i=0;i<a.length;i++){
const r=a[i];if(!r||(r.key&&r.key!==BANDS[i].k))return null;
const count=number(r.count),supply=Math.round(number(r.supply)*SAT);
if(!Number.isSafeInteger(count)||!Number.isSafeInteger(supply))return null;
rows.push({count,supply});total.count+=count;total.supply+=supply;
}
if(!Number.isSafeInteger(total.count)||!total.count||!(total.supply>19e6*SAT&&total.supply<21.1e6*SAT))return null;
const small={count:0,supply:0};
for(let i=0;i<splitAt;i++){small.count+=rows[i].count;small.supply+=rows[i].supply}
return {day:d,rows,total,small};
}
function add(list){
const follow=!day||day===latest;
let newest="";
for(const raw of list){
const snap=normalize(raw);if(!snap)continue;
series.set(snap.day,snap);if(snap.day>newest)newest=snap.day;
}
if(newest>latest)latest=newest;
if(!latest)return "";
for(const d of series.keys())if(d<shift(latest,-31))series.delete(d);
if(follow||!series.has(day))day=latest;
return newest;
}
function restore(){
try{
const c=JSON.parse(localStorage.getItem(KEY));
if(c&&Array.isArray(c.history12)&&add(c.history12))stamp=Number(c.ts)||0;
}catch(e){}
if(!latest){
try{add([JSON.parse(localStorage.getItem("btc_addr_dist_v1"))?.data])}catch(e){}
}
}
function save(){
const history12=Array.from(series.values(),s=>({day:s.day,bands12:s.rows.map(r=>({count:r.count,supply:r.supply/SAT}))}));
stamp=Date.now();
try{localStorage.setItem(KEY,JSON.stringify({ts:stamp,history12}))}catch(e){}
}
function unpack(raw,parts){
if(!Array.isArray(raw)||raw.length!==1+parts.length*2||!Array.isArray(raw[0]?.data))return [];
const base=Number(raw[0].start??0);
function at(col,i){
const x=raw[col],j=i+base-Number(x?.start??base);
return number(x?.data?.[j]);
}
return raw[0].data.map((d,i)=>({
day:d,bands12:BANDS.map(b=>{
let count=0,sats=0;
for(const name of RAW_MAP[b.k]){
const index=parts.indexOf(name)+1;
const c=at(index,i);
count+=Number.isSafeInteger(c)?c:NaN;
sats+=Math.round(at(index+parts.length,i)*SAT);
}
return {count,supply:sats/SAT};
})
}));
}
function balance(d,k){
const snap=series.get(d);if(k===topId)return combine(snap,tiers[6].from,BANDS.length);return snap?(k===smallId?snap.small:k<0?snap.total:snap.rows[k]):null;
}
function change(d,k,field){
const row=balance(d,k),prev=balance(shift(d,-1),k);
return row&&prev?row[field]-prev[field]:null;
}
function state(){return typeof S!=="undefined"?S:null}
function quote(){const s=state();return s&&!s.manualPrice&&Number.isFinite(+s.price)&&+s.price>0?+s.price:0}
function holding(){const h=state()?.hd;return h?(+h.d||0)+(+h.l||0):0}
function fresh(){return latest&&Date.now()-Date.parse(latest)<DAY*3}
function hasHistory(){return latest&&series.has(shift(latest,-1))&&series.size>=2}
async function load(force=false){
if(loading)return;
started=true;
if(!force&&hasHistory()&&fresh()&&Date.now()-stamp<TTL){render();return}
loading=true;failed=false;render();
try{
let ch=null;
try{ch=await window.__sgV28?.charts?.(force)}catch(e){}
const ad=ch?.addr,history=Array.isArray(ad?.history12)?ad.history12:[];
const seen=add(history.length?history:[ad]);
if(seen){render();if(history.length&&seen===latest)save()}
if(!force&&history.length&&seen===latest&&fresh()&&hasHistory()&&!ch?.stale?.includes("addr")){
return;
}
const parts=BANDS.flatMap(b=>RAW_MAP[b.k]);
const names=["date",...parts.map(b=>"balance_"+b+"_address_count"),...parts.map(b=>"balance_"+b+"_supply")];
const u=new URL(API);u.searchParams.set("index","day1");u.searchParams.set("series",names.join(","));u.searchParams.set("start","-32");
const raw=typeof tryFetch==="function"?await tryFetch(u.toString(),20000):await (await fetch(u.toString())).json();
const newest=add(unpack(raw,parts));
if(!newest||newest!==latest)throw new Error("address history unavailable");
save();
}catch(e){failed=true}
finally{loading=false;render()}
}
const formatters=new Map();
function fmt(n,digits=0){
if(!formatters.has(digits))formatters.set(digits,new Intl.NumberFormat("en-US",{maximumFractionDigits:digits}));
return formatters.get(digits).format(n);
}
function money(v,usd){
if(v===0)return usd?"$0":"0";
if(usd&&v<.01)return "<$0.01";
if(usd&&v>=1e6){
const factor=v>=1e12?1e12:v>=1e9?1e9:1e6;
return "$"+fmt(v/factor,2)+(factor===1e12?"T":factor===1e9?"B":"M");
}
if(v<0.0001)return "<0.0001";
return (usd?"$":"")+fmt(v,v<1?4:v<1e4?2:0);
}
function display(v,field,signed=false,exact=false){
if(v==null)return "—";
const sign=!signed||v===0?"":v>0?"+":"−";
if(field==="count")return sign+fmt(Math.abs(v));
const usd=unit==="usd",n=Math.abs(v)/SAT*(usd?quote():1);
if(exact)return sign+(usd?"$":"")+fmt(n,usd?2:8);
return sign+money(n,usd);
}
function tone(x){return x==null?"na":x>0?"pos":x<0?"neg":"flat"}
function mark(selector,value,key){
document.querySelectorAll(selector).forEach(b=>b.setAttribute("aria-pressed",String(b.dataset[key]===String(value))));
}
function tick(v){
if(!v)return "0";
const n=metric==="count"?Math.abs(v):Math.abs(v)/SAT*(unit==="usd"?quote():1);
const sign=v<0?"−":"+";
for(const [base,suffix] of [[1e12,"T"],[1e9,"B"],[1e6,"M"],[1e3,"K"]]){
if(n>=base)return sign+fmt(n/base,n>=base*10?0:1)+suffix;
}
return sign+(n<.001?n.toExponential(0):fmt(n,n<1?3:n<10?2:0));
}
function plot(){
const visible=Math.min(span,Math.max(1,Math.round((Date.parse(latest)-Date.parse([...series.keys()].sort()[0]))/DAY)));
days=Array.from({length:visible},(_,i)=>shift(latest,i-visible+1));
if(!days.includes(day))day=latest;
const changes=days.map(d=>change(d,band,metric));
const graph=$("adBars"),ok=changes.some(v=>v!=null);
$("adPlot").hidden=!ok;
const max=Math.max(0,...changes.filter(v=>v!=null)),min=Math.min(0,...changes.filter(v=>v!=null));
const extent=Math.max(max-min,1);
const zero=max===min?50:Math.max(16,Math.min(84,100*max/extent));
const scale=Math.min(max?(zero-6)/max:Infinity,min?(94-zero)/-min:Infinity);
graph.style.setProperty("--zero",zero+"%");
const levels=[[zero,0]];
if(max*scale>=17)levels.push([zero-max*scale,max]);
if(-min*scale>=17)levels.push([zero-min*scale,min]);
$("adScale").innerHTML=levels.map(([pos,value])=>'<span style="top:'+pos+'%">'+tick(value)+'</span>').join("");
graph.setAttribute("aria-valuemax",String(visible-1));
graph.innerHTML=changes.map(v=>{
const h=v?Math.max(.9,Math.abs(v)*scale):0;
return '<span aria-hidden="true" class="wd-slot '+tone(v)+'" title="'+display(v,metric,true,true)+'"><i style="height:'+h.toFixed(3)+'%"></i></span>';
}).join("");
const labels=visible<5?[days[0],days.at(-1)]:[days[0],days[Math.floor((visible-1)/2)],days.at(-1)];
$("adTicks").innerHTML=[...new Set(labels)].map(d=>"<span>"+d.slice(5)+"</span>").join("");
}
function renderTable(){
const own=personalBand(holding());
const cell=(i,field)=>{
const val=balance(day,i)?.[field],delta=change(day,i,field);
return '<td><b title="'+display(val,field,false,true)+'">'+display(val,field)+'</b><small class="'+tone(delta)+'" title="'+display(delta,field,true,true)+'">'+display(delta,field,true)+'</small></td>';
};
const rows=[-1,...views.map(b=>b.id)];
const active=document.activeElement?.dataset?.band;
$("hdRows").innerHTML=rows.map(i=>{
const name=i<0?t("合计","Total"):i===smallId?"&lt;0.1"+'<span class="wd-small-label">'+t("小额地址","Small balances")+'</span>':BANDS[i].label.replace("<","&lt;").replace("–","–<wbr>");
return '<tr class="'+(i===band?"selected ":"")+(i<0?"sum":"")+'"><th scope="row"><button type="button" data-band="'+i+'" aria-pressed="'+(i===band)+'">'+name+
(i>=0&&i===own?'<em>'+t("我的档位","My band")+'</em>':"")+'</button></th>'+cell(i,"count")+cell(i,"supply")+'</tr>';
}).join("");
if(active!=null)$("hdRows").querySelector('[data-band="'+active+'"]')?.focus({preventScroll:true});
}
function readDay(){
const index=days.indexOf(day),graph=$("adBars"),delta=change(day,band,metric);
const text=display(delta,metric,true),suffix=metric==="supply"&&unit==="btc"?" BTC":"";
$("adDate").textContent=day+" UTC";
$("adPrev").disabled=index<=0;$("adNext").disabled=index>=days.length-1;
$("adCaption").textContent=t("单日净变化","Daily change")+" · "+day.slice(5);
$("adDelta").className=tone(delta);$("adDelta").textContent=text+(delta==null?"":suffix);
$("adDelta").title=display(delta,metric,true,true)+suffix;
graph.setAttribute("aria-valuenow",String(index));graph.setAttribute("aria-valuetext",day+" "+text+suffix);
Array.from(graph.children).forEach((el,i)=>el.classList.toggle("chosen",i===index));
const note=!series.has(day)?t("当日缺少完整数据。","No complete data for this date."):
delta==null?(loading?t("正在读取前一日数据…","Loading previous day…"):t("缺少前一日数据，无法计算日变化。","Previous day unavailable. No daily change.")):
unit==="usd"?t("按同一现价折算 BTC 数量及其变化。","Balances and changes use one current BTC price."):"";
$("adNote").hidden=!note;$("adNote").textContent=note;
renderTable();renderReport();
}
function render(){
const wait=loading?t("同步中…","Syncing…"):failed?t("暂不可用","Unavailable"):t("等待数据","Waiting for data");
const label=latest?(fresh()?"":t("滞后 · ","Stale · "))+latest.slice(5):wait;
$("freshWalletDist").textContent=label;
$("freshWalletDist").className="fresh-badge fold-date "+(fresh()?"good":failed?"bad":"warn");
$("adStatus").textContent=latest?"Bitview · "+latest+(loading?t(" · 同步中"," · Syncing"):failed?t(" · 更新失败"," · Update failed"):fresh()?"":t(" · 滞后"," · Stale")):"Bitview";
$("adRefresh").disabled=loading;
$("hdWaiting").hidden=!!latest;$("hdView").hidden=!latest;$("hdWaiting").textContent=wait;
if(!latest)return;
if(!quote())unit="btc";
const usdButton=$("adUnit").querySelector('[data-hd-unit="usd"]');
usdButton.disabled=!quote();
usdButton.title=quote()?"":t("需要有效的 BTC 现价","BTC quote required");
$("hdHeadHold").textContent=unit==="btc"?t("持币量","BTC held"):t("折合 USD","Value · USD");
$("adBand").value=String(band);
mark("#adMetric button",metric,"metric");mark("#adRange button",span,"span");mark("#adUnit button",unit,"hdUnit");
plot();readDay();
if(window.innerWidth>=1024&&window.sgDrawBalances){
window.sgDrawBalances(latest,series.get(latest),series.get(shift(latest,-1)),desktopGroups);
}
}
function init(){
const sec=$("walletDist"),fold=sec?.closest("details");if(!fold)return;
reportInit();
$("adBand").innerHTML='<option value="-1">'+t("全部地址","All addresses")+'</option>'+views.map(b=>'<option value="'+b.id+'">'+b.label.replace("<","&lt;")+' BTC</option>').join("")+'<option value="'+topId+'">≥10K BTC · '+t("超级巨鲸合计","Combined")+'</option>';
if(en){
document.querySelectorAll("#adTable .wd-change").forEach(el=>el.textContent="1D change");
const titles={adBand:"Balance band",adMetric:"Daily change metric",adUnit:"Display units",adRange:"Time range",adPrev:"Previous day",adNext:"Next day",adBars:"Daily changes"};
for(const id in titles)$(id).setAttribute("aria-label",titles[id]);
$("adMetric").children[0].textContent="Addresses";$("adMetric").children[1].textContent="Holdings";
$("adRange").children[0].textContent="7D";$("adRange").children[1].textContent="30D";
$("adRefresh").textContent="Refresh";
$("hdHeadBand").textContent="Balance · BTC";$("hdHeadAddr").textContent="Addresses";
}
$("adFoot").textContent=t("余额低于 0.1 BTC 的地址已合并。下行数字为较前一日的变化，点档位查看走势。地址数不等于人数。","Balances below 0.1 BTC are grouped. Signed figures show changes from the previous UTC day. Tap a band to chart it. Addresses can change bands and do not represent individual owners.");
$("adBand").onchange=e=>{band=Number(e.target.value);render()};
function choose(i){
const d=days[Math.max(0,Math.min(days.length-1,i))];if(d&&day!==d){day=d;readDay()}
}
sec.addEventListener("click",e=>{
const b=e.target.closest("button");if(!b||b.disabled)return;
if(b.id==="hrInfo"){
report.help=!report.help;b.setAttribute("aria-expanded",String(report.help));$("hrHelp").hidden=!report.help;return;
}
if(b.id==="hrShare"){report.field=report.field==="count"?"supply":"count";renderReport();return}
if(b.dataset.hrFrom){report.from=Number(b.dataset.hrFrom);renderReport();return}
if(b.dataset.hrView||b.dataset.hrBand!=null){
const drill=b.dataset.hrBand!=null;
report.history=drill||b.dataset.hrView==="history";
if(drill){band=Number(b.dataset.hrBand);unit="btc";metric=report.field}
render();
if(drill){
$("adBand").focus({preventScroll:true});
if(sec.getBoundingClientRect().top<60)sec.scrollIntoView({block:"start"});
}
return;
}
if(b.id==="hrPrev"||b.id==="hrNext"){choose(days.indexOf(day)+(b.id==="hrPrev"?-1:1));return}
if(b.id==="adRefresh"){load(true);return}
if(b.id==="adPrev"||b.id==="adNext"){choose(days.indexOf(day)+(b.id==="adPrev"?-1:1));return}
if(b.dataset.hdUnit)unit=b.dataset.hdUnit;
if(b.dataset.metric)metric=b.dataset.metric;
if(b.dataset.span)span=Number(b.dataset.span);
if(b.dataset.band!=null){
band=Number(b.dataset.band);
if(sec.getBoundingClientRect().top<0)sec.scrollIntoView({block:"start"});
}
render();
});
const graph=$("adBars");
function point(e){
const box=graph.getBoundingClientRect();
if(box.width)choose(Math.floor((e.clientX-box.left)*days.length/box.width));
}
graph.addEventListener("pointerdown",e=>{
if(!e.isPrimary||e.button!==0)return;
graph.setPointerCapture(e.pointerId);point(e);
});
graph.addEventListener("pointermove",e=>{if(graph.hasPointerCapture(e.pointerId))point(e)});
graph.onkeydown=e=>{
const i=days.indexOf(day),steps={ArrowLeft:i-1,ArrowDown:i-1,ArrowRight:i+1,ArrowUp:i+1,Home:0,End:days.length-1};
if(Object.prototype.hasOwnProperty.call(steps,e.key)){e.preventDefault();choose(steps[e.key])}
};
restore();render();
window.addEventListener("sg:balances",()=>{if(latest)render();if(!started)load()});
const start=()=>{if(!started)load()};
if("IntersectionObserver" in window){
const io=new IntersectionObserver(events=>{if(events.some(e=>e.isIntersecting)){io.disconnect();start()}},{rootMargin:"600px 0px"});
io.observe(fold);
}else start();
fold.addEventListener("toggle",()=>{if(fold.open)load()});
if(typeof window.refreshHolderCohorts==="function"){
const orig=window.refreshHolderCohorts;
window.refreshHolderCohorts=function(force){if(force)load(true);return orig.apply(this,arguments)};
}
let lastPrice=quote(),lastHeld=holding(),lastTry=Date.now();
setInterval(()=>{
if(!fold.open||document.visibilityState!=="visible"||document.documentElement.dataset.tab!=="chain")return;
const p=quote(),h=holding();
if(Date.now()-Math.max(stamp,lastTry)>TTL){lastTry=Date.now();load(true)}
else if(lastHeld!==h||!!lastPrice!==!!p||(unit==="usd"&&p!==lastPrice))render();
lastPrice=p;lastHeld=h;
},5000);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V28.4.2：长期持有者币龄销毁（CDD-30 / CDD-90 均线主导，滤除单日归集噪音）
var KEY="btc_lth_cdd_v1",TTL=6*3600*1000,API="https://bitview.space/api/series/bulk",SPAN=1200;
var data=null,loading=false,failed=false,range=365,maWin=30,hover=-1;
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function css(n,f){var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}
function zh(v){if(!(v>=0))return "--";if(v>=1e8)return (v/1e8).toFixed(2)+"亿";if(v>=1e4)return Math.round(v/1e4).toLocaleString("en-US")+"万";return Math.round(v).toLocaleString("en-US")}
function cmp(v){if(!(v>=0))return "--";if(v>=1e9)return (v/1e9).toFixed(2)+"B";if(v>=1e6)return (v/1e6).toFixed(1)+"M";if(v>=1e3)return (v/1e3).toFixed(0)+"K";return Math.round(v)+""}
function num(v){return en()?cmp(v):zh(v)}
function usd(v){return v>=1e3?"$"+(v/1e3).toFixed(v>=1e5?0:1)+"K":"$"+Math.round(v)}
function addDay(d,n){var t=new Date(d+"T00:00:00Z");t.setUTCDate(t.getUTCDate()+n);return t.toISOString().slice(0,10)}
function valid(d){return d&&/^\d{4}-\d{2}-\d{2}$/.test(d.day0||"")&&Array.isArray(d.cdd)&&Array.isArray(d.px)&&d.cdd.length===d.px.length&&d.cdd.length>120}
function readCache(){try{var c=JSON.parse(localStorage.getItem(KEY));if(c&&valid(c.data))return c}catch(e){}return null}
function medianOf(vals){
if(!vals.length)return 0;
var s=vals.slice().sort(function(a,b){return a-b}),m=s.length>>1;
return s.length%2?s[m]:(s[m-1]+s[m])/2;
}
function buildMedian(arr,w){
var out=new Array(arr.length);
for(var i=0;i<arr.length;i++){
out[i]=medianOf(arr.slice(Math.max(0,i-w+1),i+1));
}
return out;
}
function stats(){
var n=data.cdd.length,last=n-1,ma=buildMedian(data.cdd,maWin);
var yrStart=Math.max(0,n-365),yrMed=medianOf(data.cdd.slice(yrStart,n));
var curMa=ma[last],mult=yrMed>0?(curMa/yrMed):0;
return {ma:ma,yrAvg:yrMed,line:yrMed*1.8,lastMa:curMa,mult:mult,day:addDay(data.day0,last)};
}
function badge(){
var b=$("freshLthCdd");if(!b)return;var t,c;
if(data){var day=stats().day,age=(Date.now()-Date.parse(day+"T00:00:00Z"))/864e5;if(age>3){t=(en()?"Stale · ":"滞后 · ")+day.slice(5);c="warn"}else{t=(en()?"Data date · ":"数据日 · ")+day.slice(5);c="good"}}
else if(loading){t=en()?"Syncing":"同步中";c="warn"}else if(failed){t=en()?"Unavailable":"暂不可用";c="bad"}else{t=en()?"Waiting for data":"等待数据";c="warn"}
b.textContent=t;b.className="fresh-badge "+c;
}
function labels(){
var E=en(),set=function(id,z,e){var x=$(id);if(x)x.textContent=E?e:z};
set("cddLastLabel",maWin+"日中位 CDD",maWin+"D Median CDD");
set("cddLineLabel","相对年中位倍数","vs 1Y Median");
set("cddLegCdd",maWin+"日中位线 (CDD-"+maWin+")","CDD-"+maWin+" Median");
set("cddLegPx","BTC 价格","BTC price");
set("cddLegLine","活跃警戒 (1.8×年中位)","Active (1.8× 1Y med)");
set("cddLegHit","持续活跃区","Sustained active zone");
document.querySelectorAll("[data-cdd-ma]").forEach(function(b){
var on=+b.dataset.cddMa===maWin;b.setAttribute("aria-pressed",on?"true":"false");b.classList.toggle("active",on);
b.textContent=E?(b.dataset.cddMa+"D Med"):(b.dataset.cddMa+"日中位");
});
document.querySelectorAll("[data-cdd-range]").forEach(function(b){
b.setAttribute("aria-pressed",+b.dataset.cddRange===range?"true":"false");b.classList.toggle("active",+b.dataset.cddRange===range);
if(E)b.textContent={90:"3M",180:"6M",365:"1Y",1095:"3Y"}[b.dataset.cddRange];
});
}
function render(){
badge();labels();
var empty=$("cddEmpty"),cv=$("cddCanvas");if(!cv)return;
if(!data){if(empty){empty.hidden=false;empty.textContent=loading?(en()?"Syncing…":"同步中…"):failed?(en()?"Unavailable":"暂不可用"):(en()?"Waiting for data":"等待数据")}var c0=cv.getContext("2d");c0.clearRect(0,0,cv.width,cv.height);return}
if(empty)empty.hidden=true;
var st=stats(),L=$("cddLast"),T=$("cddLine"),E=en();
if(L){L.textContent=num(st.lastMa);L.classList.toggle("hot",st.mult>=1.8)}
if(T){
var statusTxt=st.mult>=1.8?(E?"Active":"老币活跃"):(st.mult>=1.2?(E?"Elevated":"略高"):(E?"Normal":"常规"));
T.textContent=st.mult.toFixed(2)+"× · "+statusTxt;
T.classList.toggle("hot",st.mult>=1.8);
}
draw(st);
}
function draw(st){
var cv=$("cddCanvas"),box=cv.parentElement,W=box.clientWidth,H=box.clientHeight;if(!W||!H)return;
var dpr=Math.min(3,window.devicePixelRatio||1);cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);
var c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);
var n=data.cdd.length,s0=Math.max(0,n-range),cdd=data.cdd.slice(s0),ma=st.ma.slice(s0),px=data.px.slice(s0),m=cdd.length;
var padL=44,padR=48,padT=10,padB=22,pw=W-padL-padR,ph=H-padT-padB;
var maxMa=0;ma.forEach(function(v){if(v>maxMa)maxMa=v});
var maxC=Math.max(maxMa*1.25,st.line*1.25)||1;
var pmin=Infinity,pmax=0;px.forEach(function(v){if(v>0){pmin=Math.min(pmin,v);pmax=Math.max(pmax,v)}});var lmin=Math.log(pmin*.97),lmax=Math.log(pmax*1.03);
var X=function(i){return padL+(m>1?i/(m-1):0)*pw},YC=function(v){return padT+ph-(Math.min(v,maxC)/maxC)*ph},YP=function(v){return padT+ph-(Math.log(v)-lmin)/(lmax-lmin)*ph};
var FONT=css("--font-sans","-apple-system,system-ui,sans-serif"),tx3=css("--text-tertiary","#888"),grid=css("--border-subtle","rgba(0,0,0,.08)"),brand=css("--brand","#f7931a"),red=css("--market-negative","#e5484d");
var zStart=-1;
for(var z=0;z<=m;z++){
var hot=(z<m&&ma[z]>=st.line);
if(hot&&zStart<0)zStart=z;
else if(!hot&&zStart>=0){
var x1=X(zStart),x2=X(z-1),bw=Math.max(4,x2-x1);
c.fillStyle=red;c.globalAlpha=0.11;c.fillRect(x1,padT,bw,ph);c.globalAlpha=1;
zStart=-1;
}
}
c.font="10px "+FONT;c.fillStyle=tx3;c.strokeStyle=grid;c.lineWidth=1;
c.textAlign="right";c.textBaseline="middle";
for(var g=0;g<=3;g++){var v=maxC*g/3,y=YC(v);c.beginPath();c.moveTo(padL,y+.5);c.lineTo(padL+pw,y+.5);c.stroke();c.fillText(num(v),padL-6,y)}
c.textAlign="left";[pmin,Math.sqrt(pmin*pmax),pmax].forEach(function(v){c.fillText(usd(v),padL+pw+6,YP(v))});
c.textAlign="center";c.textBaseline="alphabetic";var lastLab=-99;
for(var i=0;i<m;i++){var d=addDay(data.day0,s0+i);var mark=range>400?(d.slice(5)==="01-01"):(d.slice(8)==="01");if(!mark)continue;var x=X(i);if(x-lastLab<44)continue;lastLab=x;
var lab=range>400?d.slice(0,4):(en()?["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+d.slice(5,7)-1]:(+d.slice(5,7))+"月");c.fillText(lab,x,H-6)}
var barW=Math.max(1,Math.min(3,pw/m*0.75));
c.fillStyle=brand;c.globalAlpha=0.14;
for(i=0;i<m;i++){var bh=ph*(Math.min(cdd[i],maxC)/maxC);c.fillRect(X(i)-barW/2,padT+ph-bh,barW,bh)}
c.globalAlpha=1;
c.strokeStyle=tx3;c.globalAlpha=.78;c.lineWidth=1.3;c.beginPath();var st0=false;
for(i=0;i<m;i++){if(!(px[i]>0))continue;var y2=YP(px[i]);if(!st0){c.moveTo(X(i),y2);st0=true}else c.lineTo(X(i),y2)}c.stroke();c.globalAlpha=1;
var yl=YC(st.line);c.strokeStyle=red;c.globalAlpha=.65;c.lineWidth=1.1;c.setLineDash([4,4]);c.beginPath();c.moveTo(padL,yl);c.lineTo(padL+pw,yl);c.stroke();c.setLineDash([]);c.globalAlpha=1;
c.strokeStyle=brand;c.lineWidth=2.1;c.lineJoin="round";c.beginPath();
for(i=0;i<m;i++){var yy=YC(Math.max(0,ma[i]));if(i)c.lineTo(X(i),yy);else c.moveTo(X(i),yy)}
c.stroke();
var live=$("cddLive");
if(hover>=0&&hover<m){var hx=X(hover);c.strokeStyle=tx3;c.lineWidth=1;c.beginPath();c.moveTo(hx+.5,padT);c.lineTo(hx+.5,padT+ph);c.stroke();
c.fillStyle=ma[hover]>=st.line?red:brand;c.beginPath();c.arc(hx,YC(ma[hover]),4,0,Math.PI*2);c.fill();
if(live)live.textContent=addDay(data.day0,s0+hover)+" · "+maWin+(en()?"D med ":"日中位 ")+num(ma[hover])+" · "+(en()?"Day ":"当日 ")+num(cdd[hover])+" · "+(px[hover]>0?"$"+Math.round(px[hover]).toLocaleString("en-US"):"--")}
else if(live)live.textContent="";
draw.map={padL:padL,pw:pw,m:m};
}
async function bulk(name){
var u=new URL(API);u.searchParams.set("index","day1");u.searchParams.set("series","date,"+name);u.searchParams.set("start",String(-SPAN));
return typeof tryFetch==="function"?await tryFetch(u.toString(),20000):await (await fetch(u.toString())).json();
}
async function load(force){
var c=readCache();if(c&&!data)data=c.data;
if(!force&&c&&Date.now()-c.ts<TTL){render();return}
if(loading)return;loading=true;failed=false;render();
try{
var r=await Promise.all([bulk("lth_coindays_destroyed_sum_24h"),bulk("price")]);
var colD0=r[0]&&r[0][0],colC=r[0]&&r[0][1],colD1=r[1]&&r[1][0],colP=r[1]&&r[1][1];
var dates=colD0&&colD0.data,cddArr=colC&&colC.data;
if(!Array.isArray(dates)||!Array.isArray(cddArr)||dates.length<120)throw new Error("bad cdd");
var offC=(typeof colC.start==="number"&&typeof colD0.start==="number")?(colC.start-colD0.start):0;
var pm={};
if(colD1&&Array.isArray(colD1.data)&&colP&&Array.isArray(colP.data)){
var offP=(typeof colP.start==="number"&&typeof colD1.start==="number")?(colP.start-colD1.start):0;
for(var pi=0;pi<colD1.data.length;pi++){var pv=colP.data[pi-offP];if(+pv>0)pm[colD1.data[pi]]=+pv}
}
var today=new Date().toISOString().slice(0,10),end=dates.length;while(end>0&&dates[end-1]>=today)end--;
var outC=[],outP=[],day0=null;
for(var ci=0;ci<end;ci++){
var j=ci-offC;if(j<0||j>=cddArr.length)continue;
if(!day0)day0=dates[ci];
outC.push(+cddArr[j]>=0?+cddArr[j]:0);
outP.push(pm[dates[ci]]>0?pm[dates[ci]]:0);
}
var d={day0:day0||dates[0],cdd:outC,px:outP};
if(!valid(d))throw new Error("bad cdd");
data=d;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),data:d}))}catch(e){}
}catch(e){if(!data)failed=true}
finally{loading=false;render()}
}
function init(){
var sec=$("lthCdd");if(!sec)return;
sec.addEventListener("click",function(e){
var bm=e.target.closest&&e.target.closest("[data-cdd-ma]");if(bm){maWin=+bm.dataset.cddMa;hover=-1;render();return}
var b=e.target.closest&&e.target.closest("[data-cdd-range]");if(!b)return;range=+b.dataset.cddRange;hover=-1;render();
});
var cv=$("cddCanvas");
var pick=function(ev){if(!data||!draw.map)return;var r=cv.getBoundingClientRect(),x=(ev.touches?ev.touches[0].clientX:ev.clientX)-r.left,mm=draw.map;var i=Math.round((x-mm.padL)/mm.pw*(mm.m-1));hover=Math.max(0,Math.min(mm.m-1,i));draw(stats())};
var clear=function(){hover=-1;if(data)draw(stats())};
cv.addEventListener("pointermove",pick);cv.addEventListener("pointerdown",pick);cv.addEventListener("pointerleave",clear);cv.addEventListener("touchend",clear,{passive:true});
var started=false,go=function(){if(started)return;started=true;load(false)};
if("IntersectionObserver" in window){var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();go()}},{rootMargin:"600px 0px"});io.observe(sec)}else go();
if(typeof window.refreshLthPulse==="function"){var orig=window.refreshLthPulse;window.refreshLthPulse=function(f){if(f)load(true);return orig.apply(this,arguments)}}
var rt=0;window.addEventListener("resize",function(){clearTimeout(rt);rt=setTimeout(function(){if(data)render()},150)},{passive:true});
window.addEventListener("themechange",function(){if(data)render()});
if("ResizeObserver" in window){new ResizeObserver(function(){if(data)render()}).observe(cv.parentElement)}
render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V28.0.2：本月信号定投（与「定投策略对比」里的信号定投同一套规则）
//   每月预算 = 1 份。底部区 2 份（多出的 1 份从储备金拿，不够就有多少拿多少）；中性 1 份；顶部区 0.5 份（另一半存进储备金）。
//   牛市后期风控当月：提示卖出现货持仓的 1/3，所得可手动加进储备金。
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function st(){try{return typeof S!=="undefined"?S:null}catch(e){return null}}
function yuan(v){return "¥"+Math.round(v).toLocaleString("en-US")}
function plan(){var x=st();if(!x)return null;if(!x.sigPlan||typeof x.sigPlan!=="object")x.sigPlan={};var p=x.sigPlan;if(!(p.budget>0))p.budget=2000;if(!/^\d{4}-\d{2}$/.test(p.start||""))p.start=null;if(!isFinite(p.adj))p.adj=0;return p}
function save(){try{return typeof saveState==="function"?!!saveState():false}catch(e){return false}}
function toast(msg){try{if(typeof ntf==="function")ntf(msg)}catch(e){}}
function planInput(raw,opts){
opts=opts||{};
var s=String(raw==null?"":raw).replace(/[\uff10-\uff19]/g,function(ch){return String.fromCharCode(ch.charCodeAt(0)-0xfee0)})
.replace(/\uff0c/g,",").replace(/\uff0e/g,".").replace(/\uff0b/g,"+").replace(/\uffe5/g,"¥")
.replace(/[\u2212\u2013\u2014\ufe63\uff0d]/g,"-").replace(/\u3000/g," ").trim();
if(!s)return {ok:false};
var sign="",hasYen=false;
if(s.charAt(0)==="¥"){hasYen=true;s=s.slice(1).trim()}
if(s.charAt(0)==="+"||s.charAt(0)==="-"){sign=s.charAt(0);s=s.slice(1).trim()}
if(!hasYen&&s.charAt(0)==="¥"){hasYen=true;s=s.slice(1).trim()}
if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s))return {ok:false};
var num=Number(s.replace(/,/g,""));
if(!Number.isFinite(num))return {ok:false};
var dot=s.indexOf(".");
if(dot>=0&&s.length-dot-1>2)return {ok:false};
if(opts.mode==="budget"){
if(sign==="-")return {ok:false};
if(num<100||num>1e8)return {ok:false};
return {ok:true,value:Math.round(num)};
}
var signedVal=sign==="-"?-num:num;
if(signedVal===0||Math.abs(signedVal)>1e8)return {ok:false};
return {ok:true,value:Math.round(signedVal*100)/100};
}
function calcRes(D,p,adjVal){
if(!D||!D.rows||!D.rows.length||!p)return Math.max(0,+adjVal||0);
var n=D.rows.length,k=n-1,B=p.budget;
var s0=p.start?D.rows.findIndex(function(r){return r.m>=p.start}):k;
if(s0<0)s0=k;
var r=+adjVal||0;
for(var i=s0;i<k;i++){var zz=D.zone[i];if(zz==="t"||zz==="T")r+=B/2;else if(zz==="b"){r-=(D.deep&&D.deep[i])?r:Math.max(0,Math.min(r,B))}}
return r;
}
function savePlanField(p,key,nextVal){
var prev=p[key];
p[key]=nextVal;
if(!save()){
p[key]=prev;
render();
var conflict=false;
try{conflict=typeof STATE_KEY==="string"&&typeof executionLastSaved!=="undefined"&&localStorage.getItem(STATE_KEY)!==executionLastSaved}catch(e){}
toast(conflict
?(en()?"State changed in another tab. Reload and retry.":"其他页面已更新记录，请刷新核对后重试")
:(en()?"Save failed. Check device storage and retry.":"保存失败，请检查本机存储权限或空间后重试"));
return false;
}
render();
return true;
}
function zoneName(z){return z==="b"?(en()?"Bottom zone":"底部区"):(z==="t"||z==="T")?(en()?"Top zone":"顶部区"):(en()?"Neutral":"中性区间")}
function held(){var x=st(),h=x&&x.hd;return h?Math.max(0,(+h.d||0)+(+h.l||0)):0}
function spent(){try{var v=typeof executionView==="function"?executionView():null;return v&&v.ready&&isFinite(v.total)?v.total:null}catch(e){return null}}
var ICON={down:'<path d="M12 4v11"/><path d="M7.5 11 12 15.5 16.5 11"/><path d="M6 20h12"/>',up:'<path d="M12 20V9"/><path d="M7.5 13 12 8.5 16.5 13"/><path d="M6 4h12"/>',
shield:'<path d="M12 3.5 5.5 6v5.6c0 4 2.8 7 6.5 8.4 3.7-1.4 6.5-4.4 6.5-8.4V6z"/><path d="m9.3 12 2 2 3.6-3.8"/>',vault:'<rect x="3.5" y="5" width="17" height="14" rx="3"/><circle cx="12" cy="12" r="3.2"/><path d="M12 8.8V7.5M12 16.5v-1.3M15.2 12h1.3M7.5 12h1.3"/>',
plus:'<circle cx="12" cy="12" r="8.5"/><path d="M12 8.5v7M8.5 12h7"/>'};
function ic(n,c){return '<span class="sp-ic" style="--c:'+c+'" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+ICON[n]+'</svg></span>'}
function budgetChip(B){var h=$("dcaIntro");if(!h)return;var c=h.querySelector(".sp-budget");if(!c){c=document.createElement("button");c.type="button";c.className="sp-budget";c.dataset.sp="budget";h.appendChild(c)}c.innerHTML=(en()?"Monthly ":"每月 ")+"<b>"+yuan(B)+"</b>"}
function render(){
var box=$("sigPlan"),D=window.__TBM,p=plan();if(!box)return;
if(!D||!D.rows||!D.rows.length||!p){
box.removeAttribute("data-z");
box.innerHTML='<div class="sp-card sp-empty"><strong>'+(en()?"Monthly plan":"本月定投计划")+'</strong><span>'+(en()?"Waiting for cycle data":"等待周期数据")+'</span><button type="button" class="btn ghost sm" onclick="openHealthPanel()">'+(en()?"Data health":"查看数据状态")+'</button></div>';
return;
}
var E2=en(),n=D.rows.length,k=n-1,m=D.rows[k].m,B=p.budget,risk=new Set(D.risk||[]);
if(!p.start){p.start=m;save()}
budgetChip(B);
var res=Math.max(0,calcRes(D,p,p.adj));
var z=D.zone[k]||"n",zk=z==="b"?"b":(z==="t"||z==="T")?"t":"n",amt,save2=0,from=0,verdict,sub,zname,zc;
var deepNow=!!(D.deep&&D.deep[k]),psNow=D.psil&&D.psil[k];
if(zk==="b"&&deepNow){from=res;amt=B+from;zname=E2?"Deep bottom":"深度底部";zc="var(--sg)";verdict=E2?"Deep bottom: budget + all of the reserve":"深度底部，预算加全部储备金";sub=from>0?(E2?"Budget "+yuan(B)+" + reserve "+yuan(from):"本月预算 "+yuan(B)+" ＋ 储备金 "+yuan(from)):(E2?"Reserve is empty, invest the budget":"储备金为 0，先投本月预算")}
else if(zk==="b"){from=Math.min(res,B);amt=B+from;zname=E2?"Bottom zone":"底部区";zc="var(--sg)";verdict=E2?"Bottom zone, double up":"底部区，加倍投入";sub=from>0?(E2?"Budget "+yuan(B)+" + reserve "+yuan(from):"本月预算 "+yuan(B)+" ＋ 储备金 "+yuan(from)):(E2?"Reserve is empty, invest the budget":"储备金为 0，先投本月预算")}
else if(zk==="t"){amt=B/2;save2=B/2;zname=E2?"Top zone":"顶部区";zc="var(--so)";verdict=E2?"Top zone, invest half":"顶部区，减半投入";sub=E2?"Put "+yuan(save2)+" into the reserve":"另 "+yuan(save2)+" 存进储备金"}
else{amt=B;zname=E2?"Neutral":"中性区间";zc="var(--sb)";verdict=E2?"Neutral, invest as planned":"中性区间，照常投入";sub=E2?"No adjustment this month":"信号不加不减"}
var r=risk.has(k),h=held(),sp=spent(),done=sp==null?0:Math.max(0,sp),pct=amt>0?Math.min(1,done/amt):0;
var C=2*Math.PI*84,L=Math.max(.01,C*pct);
var tier=function(key,x,label,a,c){return '<div class="sp-tier'+(zk===key?' on':'')+'" style="--c:'+c+'"><b>'+x+'</b><span>'+label+'</span><i>'+yuan(a)+'</i></div>'};
var steps3=function(v,c){var x=v==null?0:Math.max(0,Math.min(3,v)),h='<span class="sp-steps" style="--c:'+c+'">';for(var q=1;q<=3;q++)h+='<i'+(q<=x?' class="on"':'')+(q===2?' data-cut="1"':'')+'></i>';return h+'</span>'};
var meter=function(v,c){var x=v==null?0:Math.max(0,Math.min(100,v));return '<span class="sp-meter" style="--c:'+c+'"><u style="width:'+x.toFixed(1)+'%"></u><s></s></span>'};
var gb=D.gBottom&&D.gBottom[k],gt=D.gTop&&D.gTop[k],mm=+m.slice(5,7);
box.dataset.z=zk;
box.innerHTML='<div class="sp-card sp-hero">'
+'<div class="sp-top"><span class="sp-month">'+(E2?["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][mm-1]+" "+m.slice(0,4):m.slice(0,4)+" 年 "+mm+" 月")+'</span><span class="sp-tags"><span class="sp-tag" style="--c:'+zc+'"><i></i>'+zname+'</span>'+(r?'<span class="sp-tag" style="--c:var(--sr)"><i></i>'+(E2?"Risk control":"风控")+'</span>':'')+'</span></div>'
+'<div class="sp-ring"><svg viewBox="0 0 200 200" aria-hidden="true" style="color:var(--z)"><defs><linearGradient id="spRingG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".55"/><stop offset="1" stop-color="currentColor"/></linearGradient></defs>'
+'<circle cx="100" cy="100" r="84" fill="none" stroke="color-mix(in srgb,var(--z) 14%,var(--border-subtle))" stroke-width="9"/>'
+'<circle cx="100" cy="100" r="84" fill="none" stroke="url(#spRingG)" style="color:var(--z)" stroke-width="9" stroke-linecap="round" stroke-dasharray="'+L.toFixed(1)+' '+C.toFixed(1)+'" transform="rotate(-90 100 100)"/></svg>'
+'<div class="sp-ringtxt"><small>'+(E2?"To invest":"本月应投")+'</small><b><em>¥</em>'+Math.round(amt).toLocaleString("en-US")+'</b><span>'+(sp==null?(E2?"Records unavailable":"记录待核对"):(pct>=1?(E2?"Done":"已完成"):(E2?"Invested ":"已投 ")+yuan(done)+" / "+Math.round(pct*100)+"%"))+'</span></div></div>'
+'<div class="sp-verdict">'+verdict+'</div><div class="sp-vsub">'+sub+'</div>'
+'<div class="sp-tiers">'+tier("b","×2",E2?"Bottom":"底部区",B*2,"var(--sg)")+tier("n","×1",E2?"Neutral":"中性",B,"var(--sb)")+tier("t","×0.5",E2?"Top":"顶部区",B/2,"var(--so)")+'</div>'
+'</div>'
+'<div class="sp-h2">'+(E2?"Signals":"依据")+'</div><div class="sp-card sp-list">'
+'<div class="sp-row">'+ic("down","var(--sg)")+'<span class="sp-lab">'+(E2?"Bottom signal":"底部信号")+'<em>'+(E2?"Doubles above 75":"过 75 加倍")+'</em></span>'+meter(gb,"var(--sg)")+'<b'+(gb>=75?' style="color:var(--sg)"':'')+'>'+(gb==null?"--":Math.round(gb))+'</b></div>'
+'<div class="sp-row">'+ic("shield","var(--sg)")+'<span class="sp-lab">'+(E2?"Deep bottom":"深度底部")+'<em>'+(E2?"LTH supply in loss ≥ 42%: use all of the reserve":"长期持有者浮亏 ≥ 42% 时，储备金全部投入")+'</em></span><b'+(deepNow?' style="color:var(--sg)"':' class="mute"')+'>'+(psNow==null?"—":Math.round(psNow)+"%")+'</b></div>'
+'<div class="sp-row">'+ic("up","var(--so)")+'<span class="sp-lab">'+(E2?"Top signal":"顶部信号")+'<em>'+(E2?"Halves at 2 of 3":"三项满足两项减半")+'</em></span>'+steps3(gt,"var(--so)")+'<b'+(gt>=2?' style="color:var(--so)"':'')+'>'+(gt==null?"--":gt+"/3")+'</b></div>'
+'<div class="sp-row">'+ic("shield","var(--sr)")+'<span class="sp-lab">'+(E2?"Late-bull risk control":"牛市后期风控")+(r?'<em style="color:var(--sr)">'+(E2?"Sell 1/3 of spot into the reserve":"卖出现货的 1/3 放进储备金")+(h>0?(E2?" · about ":"，约 ")+(h/3).toFixed(4)+" BTC":"")+'</em>':'')+'</span><b class="'+(r?'':'mute')+'"'+(r?' style="color:var(--sr)"':'')+'>'+(r?(E2?"Fired":"已启动"):(E2?"Off":"未启动"))+'</b></div>'
+'</div>'
+'<div class="sp-h2">'+(E2?"Money":"资金")+'</div><div class="sp-card sp-list">'
+'<button type="button" class="sp-row" data-sp="adj">'+ic("vault","var(--sv)")+'<span class="sp-lab">'+(E2?"Reserve":"储备金")+'</span><b>'+yuan(res)+(save2?' → '+yuan(res+save2):from?' → '+yuan(res-from):'')+'</b></button>'
+'<button type="button" class="sp-row" data-sp="rec">'+ic("plus","var(--sb)")+'<span class="sp-lab">'+(E2?"Record this month":"记录本月投入")+'</span><b class="link">'+(E2?"Record":"记录")+'</b></button>'
+'</div>';
}
function init(){
var box=$("sigPlan");if(!box)return;
var onClick=function(e){var b=e.target.closest&&e.target.closest("[data-sp]");if(!b)return;
if(b.dataset.sp==="budget"){
var p0=plan();if(!p0)return;
var t0=window.prompt(en()?"Monthly budget in ¥ (1 unit)":"每月预算（元）：底部区投 2 倍，顶部区投一半",""+p0.budget);
if(t0==null)return;
var parsed0=planInput(t0,{mode:"budget"});
if(!parsed0.ok){toast(en()?"Enter a valid budget between ¥100 and ¥100,000,000":"请输入有效月预算（¥100 – ¥100,000,000）");return}
savePlanField(p0,"budget",parsed0.value);
return;
}
if(b.dataset.sp==="rec"){try{setTab("mine");if(typeof focusOpenSection==="function")focusOpenSection("personal")}catch(_){}return}
if(b.dataset.sp==="adj"){
var p=plan();if(!p)return;
var cur=+p.adj||0,t=window.prompt(en()?"Add to (or subtract from, with −) the reserve, in ¥":"储备金调整（元）：输入要加入的金额，减少用负数。例如风控卖出所得、手动存入。","");
if(t==null)return;
var parsed=planInput(t,{mode:"adj"});
if(!parsed.ok){toast(en()?"Enter a non-zero amount (up to 2 decimals)":"请输入有效非零金额（最多两位小数）");return}
var v=parsed.value;
var rawCurRes=calcRes(window.__TBM,p,cur);
var curRes=Math.max(0,rawCurRes);
var baseAdj=rawCurRes<0?Math.round((cur-rawCurRes)*100)/100:cur;
if(v<0&&curRes<=0){toast(en()?"Reserve is already ¥0":"储备金已为 ¥0");return}
var effV=v<0?Math.max(v,-curRes):v;
var nextAdj=Math.round((baseAdj+effV)*100)/100;
var checkRes=calcRes(window.__TBM,p,nextAdj);
if(checkRes<0)nextAdj=Math.round((nextAdj-checkRes)*100)/100;
savePlanField(p,"adj",nextAdj);
}};
box.addEventListener("click",onClick);var hd=$("dcaIntro");if(hd)hd.addEventListener("click",onClick);
document.addEventListener("tbm:update",render);
document.addEventListener("sg:state-sync",render);
setInterval(function(){if(document.visibilityState==="visible"&&document.documentElement.dataset.tab==="dca")render()},30000);
var warm=function(){if(!window.__TBM&&typeof window.__tbmInit==="function")try{window.__tbmInit()}catch(e){}};
var orig=window.setTab;if(typeof orig==="function")window.setTab=function(t){var r=orig.apply(this,arguments);if(t==="dca"){warm();render()}return r};
if(document.documentElement.dataset.tab==="dca")warm();
render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V27.4：长期持有者每月持仓变化（Bitview lth_supply_delta_1m，按月：每月最后一天的 30 天净变化；当月为最近 30 天）
var KEY="btc_lth_monthly_v1",TTL=6*3600*1000,API="https://bitview.space/api/series/bulk";
// 3 月 / 1 年：按天显示（每天的 30 天净变化）；3 年 / 5 年 / 全部：按月显示
var data=null,loading=false,failed=false,range=66,hover=-1,map=null,daily=null,dLoading=false,dFailed=false,DKEY="btc_lth_daily_v1";
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function css(n,f){var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}
function fmt(v,sign){if(!isFinite(v))return "--";var a=Math.abs(v),t;
if(en())t=a>=1e6?(a/1e6).toFixed(2)+"M":a>=1e3?(a/1e3).toFixed(a>=1e5?0:1)+"K":Math.round(a)+"";
else t=a>=1e4?(a/1e4).toFixed(a>=1e6?0:1)+"万":Math.round(a).toLocaleString("en-US");
t=t.replace(/\.0(?=万|K|M)/,"");return (sign?(v>0?"+":v<0?"−":""):(v<0?"−":""))+t}
function usd(v){return v>=1e3?"$"+(v/1e3).toFixed(v>=1e5?0:1)+"K":"$"+Math.round(v)}
function valid(d){return d&&Array.isArray(d.m)&&Array.isArray(d.v)&&Array.isArray(d.p)&&d.m.length===d.v.length&&d.m.length>24}
function readCache(){try{var c=JSON.parse(localStorage.getItem(KEY));if(c&&valid(c.data))return c}catch(e){}return null}
function badge(){var b=$("freshLthMonthly");if(!b)return;var t,c;
if(data||daily){var d1=data&&data.day||"",d2=daily&&daily.m&&daily.m.length?daily.m[daily.m.length-1]:"",d=d2&&(!d1||d2>d1)?d2:d1,age=d?(Date.now()-Date.parse(d+"T00:00:00Z"))/864e5:0;if(d&&age>3){t=(en()?"Stale · ":"滞后 · ")+d.slice(5);c="warn"}else{t=(en()?"Data date · ":"数据日 · ")+(d?d.slice(5):(data?data.m[data.m.length-1].slice(0,7):""));c="good"}}
else if(loading){t=en()?"Syncing":"同步中";c="warn"}else if(failed){t=en()?"Unavailable":"暂不可用";c="bad"}else{t=en()?"Waiting for data":"等待数据";c="warn"}
b.textContent=t;b.className="fresh-badge "+c}
function labels(){var E=en(),set=function(id,z,e){var x=$(id);if(x)x.textContent=E?e:z};
set("mchgNowLabel","最近 30 天","Last 30 days");set("mchgPrevLabel","上月","Last month");set("mchgYearLabel","近 12 个月合计","Past 12 months");
set("mchgLegAdd","增持","Added");set("mchgLegCut","减持","Reduced");set("mchgLegPx","BTC 价格","BTC price");
document.querySelectorAll("[data-mchg-range]").forEach(function(b){var on=+b.dataset.mchgRange===range;b.setAttribute("aria-pressed",on?"true":"false");b.classList.toggle("active",on);if(E)b.textContent={"-90":"3M","-365":"1Y",36:"3Y",66:"5Y",999:"All"}[b.dataset.mchgRange]})}
function kpi(id,v){var e=$(id);if(!e)return;e.innerHTML=isFinite(v)?fmt(v,true)+'<span class="mchg-u">BTC</span>':"--";e.classList.toggle("up",v>0);e.classList.toggle("dn",v<0)}
function render(){
badge();labels();var cv=$("mchgCanvas"),empty=$("mchgEmpty");if(!cv)return;
if(!data){if(empty){empty.hidden=false;empty.textContent=loading?(en()?"Syncing…":"同步中…"):failed?(en()?"Unavailable":"暂不可用"):(en()?"Waiting for data":"等待数据")}return}
if(empty)empty.hidden=true;
var n=data.v.length,d2=daily&&daily.m&&daily.m.length?daily.m[daily.m.length-1]:"",useD=d2&&(!data.day||d2>=data.day);kpi("mchgNow",useD?daily.v[daily.v.length-1]:data.v[n-1]);kpi("mchgPrev",data.v[n-2]);
var y=0;for(var i=Math.max(0,n-12);i<n;i++)y+=data.v[i]||0;
// 近 12 个月合计 = 12 个完整月的月末 30 天变化之和（约等于一年的净变化）
kpi("mchgYear",y);draw();
}
function draw(){
var cv=$("mchgCanvas"),box=cv.parentElement,W=box.clientWidth,H=box.clientHeight;if(!W||!H||!data)return;
var dpr=Math.min(3,window.devicePixelRatio||1);cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);
var c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);
var dly=range<0,src=dly?daily:data;
if(dly&&!src){loadDaily();src=daily;if(!src){var lv=$("mchgLive");if(lv)lv.textContent=dFailed?(en()?"Daily data unavailable":"日度数据暂不可用"):(en()?"Loading daily data…":"正在读取日度数据…");return}}
var span=dly?-range:range,N=src.v.length,s0=Math.max(0,N-span),v=src.v.slice(s0),p=src.p.slice(s0),m=src.m.slice(s0),cnt=v.length;
var padL=46,padR=48,padT=10,padB=22,pw=W-padL-padR,ph=H-padT-padB;
var mx=0;v.forEach(function(x){if(isFinite(x))mx=Math.max(mx,Math.abs(x))});
// 整齐的刻度：每格 1 / 1.5 / 2 / 2.5 / 3 / 4 / 5 / 6 / 8 × 10ⁿ，上下各两格
var raw=(mx||1)/2,mag=Math.pow(10,Math.floor(Math.log10(raw))),f=raw/mag,step=[1,1.5,2,2.5,3,4,5,6,8,10].find(function(x){return f<=x})*mag;mx=step*2*1.04;
var pmin=Infinity,pmax=0;p.forEach(function(x){if(x>0){pmin=Math.min(pmin,x);pmax=Math.max(pmax,x)}});var lmin=Math.log(pmin*.9),lmax=Math.log(pmax*1.1);
var bw=pw/cnt,X=function(i){return padL+i*bw},Y=function(x){return padT+ph/2-(x/mx)*(ph/2)},YP=function(x){return padT+ph-(Math.log(x)-lmin)/(lmax-lmin)*ph};
var FONT=css("--font-sans","-apple-system,system-ui,sans-serif"),tx3=css("--text-tertiary","#888"),grid=css("--border-subtle","rgba(0,0,0,.08)"),up=css("--market-positive","#18a058"),dn=css("--market-negative","#e5484d");
c.font="10px "+FONT;c.fillStyle=tx3;c.strokeStyle=grid;c.lineWidth=1;c.textAlign="right";c.textBaseline="middle";
[-2,-1,0,1,2].forEach(function(g){var val=step*g,yy=Y(val);c.beginPath();c.moveTo(padL,Math.round(yy)+.5);c.lineTo(padL+pw,Math.round(yy)+.5);c.stroke();c.fillText(fmt(val,false),padL-6,yy)});
c.textAlign="left";if(pmax>0)[pmin,Math.sqrt(pmin*pmax),pmax].forEach(function(x){c.fillText(usd(x),padL+pw+6,YP(x))});
c.textAlign="center";c.textBaseline="alphabetic";var last=-99;
var MN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
for(var i=0;i<cnt;i++){
if(dly){if(m[i].slice(8,10)!=="01")continue}else if(m[i].slice(5,7)!=="01")continue;
var xx=X(i)+bw/2;if(xx-last<40)continue;last=xx;
c.fillText(dly?(en()?MN[+m[i].slice(5,7)-1]:(+m[i].slice(5,7))+"月"):m[i].slice(0,4),xx,H-6)}
// 柱：增持绿、减持红
var gap=bw>6?1:bw>3?.5:0;
for(i=0;i<cnt;i++){var val2=v[i];if(!isFinite(val2)||!val2)continue;var y0=Y(0),y1=Y(val2),col=val2>0?up:dn;
c.globalAlpha=hover===i?1:.78;c.fillStyle=col;c.fillRect(X(i)+gap/2,Math.min(y0,y1),Math.max(1,bw-gap),Math.abs(y1-y0))}
c.globalAlpha=1;
// 零线
c.strokeStyle=tx3;c.globalAlpha=.6;c.beginPath();c.moveTo(padL,Math.round(Y(0))+.5);c.lineTo(padL+pw,Math.round(Y(0))+.5);c.stroke();c.globalAlpha=1;
// 价格线
c.strokeStyle=css("--text-secondary","#555");c.globalAlpha=.7;c.lineWidth=1.4;c.lineJoin="round";c.beginPath();var st=false;
for(i=0;i<cnt;i++){if(!(p[i]>0))continue;var px=X(i)+bw/2,py=YP(p[i]);if(!st){c.moveTo(px,py);st=true}else c.lineTo(px,py)}c.stroke();c.globalAlpha=1;
var live=$("mchgLive");
if(hover>=0&&hover<cnt){if(live)live.textContent=(dly?m[hover]+(en()?" · 30-day ":" · 30 天 "):m[hover].slice(0,7)+" · ")+fmt(v[hover],true)+" BTC · "+(p[hover]>0?"$"+Math.round(p[hover]).toLocaleString("en-US"):"--")}else if(live)live.textContent="";
map={padL:padL,bw:bw,cnt:cnt};
}
function loadDaily(force){
if(dLoading||(!force&&daily))return;
try{var c=JSON.parse(localStorage.getItem(DKEY));if(c&&valid(c.data)){daily=c.data;var ld=daily.m[daily.m.length-1],stale=!ld||(Date.now()-Date.parse(ld+"T00:00:00Z"))>2*864e5;if(!force&&!stale&&Date.now()-c.ts<TTL){if(data)render();else draw();return}}}catch(e){}
dLoading=true;dFailed=false;
var pre=(!force&&window.__sgV28)?window.__sgV28.charts():Promise.resolve(null);
pre.then(function(ch){
var cd=ch&&ch.daily;
if(cd&&Array.isArray(cd.d)&&Array.isArray(cd.lthDelta30)){
var d0={m:[],v:[],p:[]},today0=new Date().toISOString().slice(0,10);
cd.d.forEach(function(x,i){var val=cd.lthDelta30[i];if(x>=today0||val==null||!isFinite(+val))return;d0.m.push(x);d0.v.push(+val);d0.p.push(+(cd.price&&cd.price[i])||0)});
if(valid(d0)){daily=d0;try{localStorage.setItem(DKEY,JSON.stringify({ts:Date.now(),data:d0}))}catch(e){}return}
}
var u=function(name){var x=new URL(API);x.searchParams.set("index","day1");x.searchParams.set("series","date,"+name);x.searchParams.set("start","-400");return x.toString()};
var get=function(url){return typeof tryFetch==="function"?tryFetch(url,20000):fetch(url).then(function(r){return r.json()})};
return Promise.all([get(u("lth_supply_delta_1m")),get(u("price"))]).then(function(r){
var s0=+r[0][0].start||0,s1=+r[0][1].start||0,sp0=+r[1][0].start||0,sp1=+r[1][1].start||0;
var dm=r[0][0].data,dv=r[0][1].data,pm=r[1][0].data,pv=r[1][1].data,P={},today=new Date().toISOString().slice(0,10);
pm.forEach(function(d,i){var k=sp0+i-sp1;if(k>=0&&k<pv.length)P[d]=+pv[k]});
var d={m:[],v:[],p:[]};dm.forEach(function(x,i){var k=s0+i-s1,val=(k>=0&&k<dv.length)?dv[k]:null;if(x>=today||val==null||!isFinite(+val))return;d.m.push(x);d.v.push(+val);d.p.push(P[x]||0)});
if(!valid(d))throw new Error("bad daily");daily=d;try{localStorage.setItem(DKEY,JSON.stringify({ts:Date.now(),data:d}))}catch(e){}
});
}).catch(function(){if(!daily)dFailed=true}).then(function(){dLoading=false;if(data)render();else draw()});
}
async function bulk(name){var u=new URL(API);u.searchParams.set("index","month1");u.searchParams.set("series","date,"+name);u.searchParams.set("start","0");
return typeof tryFetch==="function"?await tryFetch(u.toString(),20000):await (await fetch(u.toString())).json()}
async function load(force){
var c=readCache();if(c&&!data)data=c.data;
if(!force&&c&&Date.now()-c.ts<TTL){render();return}
if(loading)return;loading=true;failed=false;render();
try{
if(!force&&window.__sgV28){
var ch=await window.__sgV28.charts(),cw=ch&&ch.weekly,cd=ch&&ch.daily;
if(cw&&Array.isArray(cw.d)&&Array.isArray(cw.lthDelta30)){
var byM={},today0=new Date().toISOString().slice(0,10),lastDay="";
cw.d.forEach(function(x,i){var val=cw.lthDelta30[i];if(!x||val==null||!isFinite(+val))return;byM[x.slice(0,7)]={m:x.slice(0,7)+"-01",v:+val,p:+(cw.price&&cw.price[i])||0};lastDay=x});
if(cd&&Array.isArray(cd.d)&&Array.isArray(cd.lthDelta30)){
cd.d.forEach(function(x,i){var val=cd.lthDelta30[i];if(!x||x>=today0||val==null||!isFinite(+val))return;byM[x.slice(0,7)]={m:x.slice(0,7)+"-01",v:+val,p:+(cd.price&&cd.price[i])||0};lastDay=x});
}
var ks=Object.keys(byM).sort(),d0={m:ks.map(function(k){return byM[k].m}),v:ks.map(function(k){return byM[k].v}),p:ks.map(function(k){return byM[k].p}),day:lastDay};
if(valid(d0)){data=d0;failed=false;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),data:d0}))}catch(e){}return}
}
}
var r=await Promise.all([bulk("lth_supply_delta_1m"),bulk("price")]);
var s0=+r[0][0].start||0,s1=+r[0][1].start||0,sp0=+r[1][0].start||0,sp1=+r[1][1].start||0;
var dm=r[0][0].data,dv=r[0][1].data,pm=r[1][0].data,pv=r[1][1].data,P={};
pm.forEach(function(d,i){var k=sp0+i-sp1;if(k>=0&&k<pv.length)P[d]=+pv[k]});
var d={m:[],v:[],p:[],day:String(r[0][1].stamp||"").slice(0,10)};
dm.forEach(function(x,i){var k=s0+i-s1,val=(k>=0&&k<dv.length)?dv[k]:null;if(val==null||!isFinite(+val))return;d.m.push(x);d.v.push(+val);d.p.push(P[x]||0)});
if(!valid(d))throw new Error("bad lth monthly");
data=d;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),data:d}))}catch(e){}
}catch(e){if(!data)failed=true}
finally{loading=false;render()}
}
function init(){
var sec=$("lthMonthly");if(!sec)return;
sec.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-mchg-range]");if(!b)return;range=+b.dataset.mchgRange;hover=-1;render()});
var cv=$("mchgCanvas");
var pick=function(ev){if(!data||!map)return;var r=cv.getBoundingClientRect(),x=(ev.touches?ev.touches[0].clientX:ev.clientX)-r.left;hover=Math.max(0,Math.min(map.cnt-1,Math.floor((x-map.padL)/map.bw)));draw()};
var clear=function(){hover=-1;if(data)draw()};
cv.addEventListener("pointermove",pick);cv.addEventListener("pointerdown",pick);cv.addEventListener("pointerleave",clear);cv.addEventListener("touchend",clear,{passive:true});
var started=false,go=function(){if(started)return;started=true;load(false)};(window.__warm=window.__warm||{}).lthMonthly=go;
if("IntersectionObserver" in window){var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();go()}},{rootMargin:"600px 0px"});io.observe(sec.closest("details")||sec)}else go();
var rt=0;window.addEventListener("resize",function(){clearTimeout(rt);rt=setTimeout(function(){if(data)render()},150)},{passive:true});
window.addEventListener("themechange",function(){if(data)render()});
if("ResizeObserver" in window){new ResizeObserver(function(){if(data)draw()}).observe(cv.parentElement)}
var rb=$("lthMonthlyRefreshBtn");
if(rb)rb.addEventListener("click",function(){
if(loading||dLoading)return;
rb.disabled=true;rb.textContent=en()?"Syncing…":"更新中";
try{localStorage.removeItem(KEY);localStorage.removeItem(DKEY)}catch(e){}
var b=window.__sgNet&&window.__sgNet.bust?window.__sgNet.bust("lth_supply_delta_1m"):Promise.resolve();
b.then(function(){return Promise.all([load(true),loadDaily(true)])}).finally(function(){rb.disabled=false;rb.textContent=en()?"Sync":"更新"});
});
document.addEventListener("visibilitychange",function(){if(started&&document.visibilityState==="visible"){load(false);if(range<0)loadDaily(false)}});
render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// 稳定币流动性（Apple Finance 7 周期：12H / 1天 / 7天 / 30天 / 90天 / 1年 / 3年）
//   日线：优先本站 data/stablecoins.json，否则 DefiLlama (/stablecoin/1, /stablecoin/2) + Bitview 日线；备用 CoinGecko 365D
//   12H：CoinGecko 近 1 天真实高精度点位（不插值、不拿 24H 除以 2 伪造）；不可用时明确提示
var KEY="btc_stablex_v2",TTL=6*3600*1000,K12="btc_stablex_12h_v2",T12=5*60*1000,SPAN=1200;
var WINS=[
{id:"12h",zh:"12H",en:"12H",days:0,th:0.0015,lblZh:"近 12 小时净供应量变化",lblEn:"12H Net Supply Change"},
{id:"1d", zh:"1天", en:"1D", days:1,th:0.0015,lblZh:"近 1 天净供应量变化",lblEn:"1D Net Supply Change"},
{id:"7d", zh:"7天", en:"7D", days:7,th:0.0035,lblZh:"近 7 天净供应量变化",lblEn:"7D Net Supply Change"},
{id:"30d",zh:"30天",en:"30D",days:30,th:0.008,lblZh:"近 30 天净供应量变化",lblEn:"30D Net Supply Change"},
{id:"90d",zh:"90天",en:"90D",days:90,th:0.015,lblZh:"近 90 天净供应量变化",lblEn:"90D Net Supply Change"},
{id:"1y", zh:"1年", en:"1Y", days:365,th:0.03,lblZh:"近 1 年净供应量变化",lblEn:"1Y Net Supply Change"},
{id:"3y", zh:"3年", en:"3Y", days:1095,th:0.05,lblZh:"近 3 年净供应量变化",lblEn:"3Y Net Supply Change"}
];
var D=null,H=null,sel="t",win="30d",hover=-1,chartMap=null,loading=false,loading12=false,dailyFailed=false,h12Failed=false,infoOpen=false,staleMsg="";
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function css(n,f){try{var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}catch(e){return f}}
function b$(v,sign){
if(v==null||!isFinite(v))return "—";
var a=Math.abs(v),t=a>=1e9?"$"+(a/1e9).toFixed(a>=1e11?1:2)+"B":a>=1e6?"$"+(a/1e6).toFixed(0)+"M":"$"+Math.round(a/1e3)+"K";
return (v<0?"−":(sign&&v>0?"+":""))+t;
}
function pct(v){
if(v==null||!isFinite(v))return "—";
return (v>0?"+":(v<0?"−":""))+Math.abs(v*100).toFixed(2)+"%";
}
function ax(v){
if(Math.abs(v)<1)return "0";
var a=Math.abs(v),t=a>=1e9?(+(a/1e9).toFixed(a>=1e10?0:1))+"B":Math.round(a/1e6)+"M";
return (v<0?"−":"+")+t;
}
function get(url,ms){return typeof tryFetch==="function"?tryFetch(url,ms||15000):fetch(url).then(function(r){if(!r.ok)throw new Error("HTTP "+r.status);return r.json()})}
function readJSON(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}}
function sleep(ms){return new Promise(function(r){setTimeout(r,ms)})}
function hm(t){var d=new Date(t);return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")}
function winCfg(id){return WINS.find(function(x){return x.id===id})||WINS[3]}
// --- Pure calculation helpers (also exposed via window.__sgStableX for unit tests) ---
function sampleIndices(totalLen,maxBars){
if(totalLen<=maxBars){var all=[];for(var i=0;i<totalLen;i++)all.push(i);return all}
var out=[0],step=(totalLen-1)/(maxBars-1);
for(var k=1;k<maxBars-1;k++){
var idx=Math.round(k*step);
if(idx>out[out.length-1]&&idx<totalLen-1)out.push(idx);
}
out.push(totalLen-1);
return out;
}
function computeDailyWindow(data,coin,winId){
var cfg=winCfg(winId);
if(!data||!Array.isArray(data.days)||data.days.length<2)return {ok:false,reason:"empty"};
var arr=coin==="u"?data.u:coin==="c"?data.c:(data.t||data.u.map(function(v,i){return v+data.c[i]}));
var n=data.days.length,endIdx=n-1,startIdx=endIdx-cfg.days;
if(startIdx<0)return {ok:false,reason:"short",availDays:n-1,needDays:cfg.days};
var s0=arr[startIdx],s1=arr[endIdx];
if(!(s0>0&&s1>0))return {ok:false,reason:"invalid"};
var p0=data.p&&data.p[startIdx]>0?data.p[startIdx]:0;
var p1=data.p&&data.p[endIdx]>0?data.p[endIdx]:0;
var dSup=s1-s0,supPct=dSup/s0,btcPct=(p0>0&&p1>0)?(p1-p0)/p0:NaN;
var status=supPct>=cfg.th?"up":(supPct<=-cfg.th?"dn":"flat");
// Real points from startIdx..endIdx, downsampled strictly on real observations (zero interpolation)
var rawLen=endIdx-startIdx+1;
var maxBars=winId==="1d"?2:(winId==="7d"?8:(winId==="30d"?31:(winId==="90d"?32:(winId==="1y"?53:56))));
var relIdxs=sampleIndices(rawLen,maxBars);
var pts=relIdxs.map(function(ri){
var idx=startIdx+ri;
return {
label:data.days[idx],
cum:arr[idx]-s0,
cap:arr[idx],
p:data.p&&data.p[idx]>0?data.p[idx]:0
};
});
return {
ok:true,granularity:"daily",coin:coin,winId:winId,
asOf:data.days[endIdx],startLabel:data.days[startIdx],
dSup:dSup,supPct:supPct,btcPct:btcPct,status:status,
cap:s1,pts:pts
};
}
function compute12hWindow(h12,coin){
var cfg=winCfg("12h");
if(!h12||!Array.isArray(h12.pts)||h12.pts.length<3)return {ok:false,reason:"no12h"};
var ptsRaw=h12.pts;
var valOf=function(pt){return coin==="u"?pt.u:coin==="c"?pt.c:(pt.u+pt.c)};
var first=ptsRaw[0],last=ptsRaw[ptsRaw.length-1];
var s0=valOf(first),s1=valOf(last);
if(!(s0>0&&s1>0))return {ok:false,reason:"no12h"};
var dSup=s1-s0,supPct=dSup/s0;
var btcPct=(first.p>0&&last.p>0)?(last.p-first.p)/first.p:NaN;
var status=supPct>=cfg.th?"up":(supPct<=-cfg.th?"dn":"flat");
var idxs=sampleIndices(ptsRaw.length,25);
var pts=idxs.map(function(i){
var pt=ptsRaw[i],v=valOf(pt);
return {label:hm(pt.t),ts:pt.t,cum:v-s0,cap:v,p:pt.p||0};
});
var ageMin=(Date.now()-last.t)/60000;
return {
ok:true,granularity:"12h",coin:coin,winId:"12h",
asOf:new Date(last.t).toISOString().slice(0,10)+" "+hm(last.t),
ageMin:ageMin,stale:ageMin>60,
dSup:dSup,supPct:supPct,btcPct:btcPct,status:status,
cap:s1,pts:pts
};
}
function detectAnomalies(data,h12,E){
var alerts=[];
if(h12&&Array.isArray(h12.pts)&&h12.pts.length>=3){
var a0=h12.pts[0],a1=h12.pts[h12.pts.length-1];
if((Date.now()-a1.t)/60000<=90){
[["USDT",a1.u-a0.u,a1.u],["USDC",a1.c-a0.c,a1.c]].forEach(function(q){
if(q[2]>0&&Math.abs(q[1])>=q[2]*0.003){
alerts.push({
dir:q[1]>0?"up":"dn",
tag:E?(q[1]>0?"12H Mint Alert":"12H Burn Alert"):(q[1]>0?"12H 异常增发":"12H 异常赎回"),
msg:q[0]+" "+b$(q[1],true)+" ("+pct(q[1]/q[2])+")"
});
}
});
}
}
if(!alerts.length&&data&&Array.isArray(data.days)&&data.days.length>=2){
var n=data.days.length-1;
[["USDT",data.u[n]-data.u[n-1],data.u[n-1]],["USDC",data.c[n]-data.c[n-1],data.c[n-1]]].forEach(function(q){
if(q[2]>0&&Math.abs(q[1])>=1e9){
alerts.push({
dir:q[1]>0?"up":"dn",
tag:E?(q[1]>0?"Daily Mint Alert":"Daily Burn Alert"):(q[1]>0?"单日异常增发":"单日异常赎回"),
msg:q[0]+" "+b$(q[1],true)+" ("+data.days[n]+")"
});
}
});
}
return alerts;
}
// --- Data fetchers ---
function llama(id){
return get("https://stablecoins.llama.fi/stablecoin/"+id,30000).then(function(r){
var arr=Array.isArray(r)?r:(r&&Array.isArray(r.tokens)?r.tokens:null);
if(!arr)throw new Error("llama");
var out={};
arr.forEach(function(x){
var t=+x.date,c=x.totalCirculatingUSD||x.totalCirculating||x.circulating||{},v=c.peggedUSD;
if(t&&v>0)out[new Date(t*1000).toISOString().slice(0,10)]=+v;
});
return out;
});
}
function btcDaily(){
var u=new URL("https://bitview.space/api/series/bulk");
u.searchParams.set("index","day1");u.searchParams.set("series","date,price");u.searchParams.set("start",String(-SPAN));
return get(u.toString(),15000).then(function(r){
var s0=+r[0].start||0,s1=+r[1].start||0,d=r[0].data,v=r[1].data,o={};
d.forEach(function(x,i){var k=s0+i-s1;if(k>=0&&k<v.length&&v[k]>0)o[x]=+v[k]});
return o;
});
}
function cgDaily(id){
return get("https://api.coingecko.com/api/v3/coins/"+id+"/market_chart?vs_currency=usd&days=365",15000).then(function(r){
var mc=(r&&r.market_caps)||[],pr=(r&&r.prices)||[],o={};
for(var i=0;i<mc.length;i++){
var p=pr[i],px=p?+p[1]:1;if(!(px>.97&&px<1.03))px=1;
var v=+mc[i][1]/px;if(v>1e9)o[new Date(mc[i][0]).toISOString().slice(0,10)]=v;
}
if(Object.keys(o).length<200)throw new Error("cg daily");
return o;
});
}
function cgIntraday(id,isBtc){
return get("https://api.coingecko.com/api/v3/coins/"+id+"/market_chart?vs_currency=usd&days=1",12000).then(function(r){
var mc=(r&&r.market_caps)||[],pr=(r&&r.prices)||[],pts=[];
if(isBtc){
for(var j=0;j<pr.length;j++){if(pr[j]&&pr[j][1]>0)pts.push([+pr[j][0],+pr[j][1]])}
return pts;
}
for(var i=0;i<mc.length;i++){
var p=pr[i];if(!p||Math.abs(p[0]-mc[i][0])>120000)continue;
var px=+p[1],cap=+mc[i][1];if(!(px>.97&&px<1.03)||!(cap>1e9))continue;
pts.push([+mc[i][0],cap/px]);
}
if(pts.length<40)throw new Error("cg intraday few");
return pts;
});
}
async function loadDaily(force){
var c=readJSON(KEY);
if(c&&c.data&&Array.isArray(c.data.days)&&c.data.days.length>60&&Array.isArray(c.data.u)&&Array.isArray(c.data.c)){
D=c.data;
// Earlier direct downloads could carry prices forward. Refresh those first.
if(!D.observedBTC&&D.src!=="pre"){D=Object.assign({},D,{p:[]});c.ts=0}
if(!force&&Date.now()-c.ts<TTL){render();return}
}
if(loading)return;
loading=true;dailyFailed=false;staleMsg="";
render();
try{
if(!force){
var pre=window.__sgV28?await window.__sgV28.json("./data/stablecoins.json",false,7000):await fetch("data/stablecoins.json").then(function(r){return r.ok?r.json():null}).catch(function(){return null});
if(pre&&Array.isArray(pre.days)&&pre.days.length>60&&pre.u&&pre.c&&pre.u.length===pre.days.length&&Date.now()-(+pre.ts||0)<36*3600*1000){
var pp=pre.p&&pre.p.length===pre.days.length?pre.p.slice():pre.days.map(function(){return 0});
var tt=pre.u.map(function(v,i){return v+pre.c[i]});
D={observedBTC:true,src:pre.src==="coingecko"?"cg":"pre",days:pre.days,u:pre.u,c:pre.c,t:tt,p:pp};
try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),data:D}))}catch(e){}
return;
}
}
var src="llama",pair;
try{pair=await Promise.all([llama(1),llama(2)])}
catch(e){src="cg";var a=await cgDaily("tether");await sleep(1000);var b=await cgDaily("usd-coin");pair=[a,b]}
var pm=await btcDaily().catch(function(){return {}});
var days=Object.keys(pair[0]).filter(function(d){return pair[1][d]>0}).sort().slice(-SPAN);
if(days.length<60)throw new Error("short");
var u=days.map(function(x){return pair[0][x]});
var cc=days.map(function(x){return pair[1][x]});
var t=days.map(function(x,i){return u[i]+cc[i]});
var pp2=days.map(function(x){return pm[x]||0});
// Preserve missing BTC quotes so the comparison never invents a flat day.
D={observedBTC:true,src:src,days:days,u:u,c:cc,t:t,p:pp2};
try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),data:D}))}catch(e){}
}catch(e){
if(D)staleMsg=en()?"Refresh failed · showing cached data":"刷新失败 · 已保留缓存数据";
else dailyFailed=true;
}finally{
loading=false;
render();
}
}
async function load12(force){
var c=readJSON(K12);
if(c&&Array.isArray(c.pts)&&c.pts.length>=3){
H=c;
if(!force&&Date.now()-c.ts<T12){render();return}
}
if(loading12)return;
loading12=true;h12Failed=false;
try{
var uPts=await cgIntraday("tether",false);
await sleep(500);
var cPts=await cgIntraday("usd-coin",false);
await sleep(500);
var bPts=await cgIntraday("bitcoin",true).catch(function(){return []});
var endT=Math.min(uPts[uPts.length-1][0],cPts[cPts.length-1][0]);
var startT=endT-12*3600*1000;
var nearest=function(arr,t,maxDiff){
var best=null,bd=Infinity;
for(var i=0;i<arr.length;i++){var diff=Math.abs(arr[i][0]-t);if(diff<bd){bd=diff;best=arr[i]}}
return (best&&bd<=maxDiff)?best[1]:0;
};
var aligned=[];
for(var k=0;k<uPts.length;k++){
var ts=uPts[k][0];
if(ts<startT-10*60*1000||ts>endT+60*1000)continue;
var cv=nearest(cPts,ts,10*60*1000);
if(!(cv>1e9))continue;
var pv=bPts.length?nearest(bPts,ts,15*60*1000):0;
aligned.push({t:ts,u:uPts[k][1],c:cv,p:pv});
}
if(aligned.length<3)throw new Error("align12 few");
// Sanity check against extreme CoinGecko glitches (>5% 12h jump)
var u0=aligned[0].u,u1=aligned[aligned.length-1].u,c0=aligned[0].c,c1=aligned[aligned.length-1].c;
if(Math.abs(u1-u0)>u1*0.05||Math.abs(c1-c0)>c1*0.05)throw new Error("glitch12");
H={ts:Date.now(),pts:aligned};
try{localStorage.setItem(K12,JSON.stringify(H))}catch(e){}
}catch(e){
h12Failed=true;
}finally{
loading12=false;
render();
}
}
// --- Chart drawing (low-saturation red/green bars + Bitcoin gold line + dual axes) ---
function drawChart(res){
var cv=$("stxCanvas");if(!cv||!res||!res.ok||!res.pts||res.pts.length<2)return;
var box=cv.parentElement,W=box.clientWidth,Hh=box.clientHeight;if(!W||!Hh)return;
var dpr=Math.min(3,window.devicePixelRatio||1);
cv.width=Math.round(W*dpr);cv.height=Math.round(Hh*dpr);
var c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,Hh);
var pts=res.pts,cnt=pts.length,dark=document.documentElement.dataset.theme==="dark";
var padL=36,padR=8,padT=10,padB=20,pw=W-padL-padR,ph=Hh-padT-padB;
var minV=0,maxV=0,pmin=Infinity,pmax=0;
for(var i=0;i<cnt;i++){
if(pts[i].cum<minV)minV=pts[i].cum;
if(pts[i].cum>maxV)maxV=pts[i].cum;
if(pts[i].p>0){pmin=Math.min(pmin,pts[i].p);pmax=Math.max(pmax,pts[i].p)}
}
// Clean symmetric or data-fitted Y ticks including 0
var spanV=Math.max(maxV-minV,1e6);
var rawStep=spanV/4,mag=Math.pow(10,Math.floor(Math.log10(rawStep))),f=rawStep/mag;
var step=([1,1.5,2,2.5,3,4,5,6,8,10].find(function(x){return f<=x})||10)*mag;
var yTop=Math.max(step,Math.ceil(maxV/step)*step);
var yBot=Math.min(-step,Math.floor(minV/step)*step);
if(maxV<=0)yTop=step*0.5;
if(minV>=0)yBot=-step*0.5;
var ySpan=yTop-yBot;
var slotW=pw/cnt;
var barRatio=cnt<=4?0.36:(cnt<=10?0.52:(cnt<=35?0.68:0.74));
var bw=Math.max(2,slotW*barRatio);
var Xc=function(i){return padL+(i+0.5)*slotW};
var Y=function(v){return padT+(yTop-v)/ySpan*ph};
var hasP=isFinite(pmin)&&pmax>0;
var lmin=hasP?Math.log(pmin*0.97):0,lmax=hasP?Math.log(pmax*1.03):1;
if(hasP&&Math.abs(lmax-lmin)<1e-6){lmin-=0.02;lmax+=0.02}
var YP=function(x){return padT+ph-(Math.log(x)-lmin)/(lmax-lmin)*ph};
var FONT=css("--font-sans","-apple-system,system-ui,sans-serif");
var tx3=dark?"rgba(255,255,255,.48)":"rgba(15,23,42,.48)";
var grid=dark?"rgba(255,255,255,.07)":"rgba(15,23,42,.07)";
var zeroCol=dark?"rgba(255,255,255,.20)":"rgba(15,23,42,.18)";
var barUp=dark?"rgba(68,178,128,.74)":"rgba(46,139,99,.68)";
var barDn=dark?"rgba(224,114,114,.74)":"rgba(201,91,91,.68)";
var gold="#d89b2b";
// Horizontal grid + Left Y ticks
c.font="10px "+FONT;c.fillStyle=tx3;c.textAlign="right";c.textBaseline="middle";
var gStart=Math.ceil(yBot/step),gEnd=Math.floor(yTop/step);
var drawnTicks=[];
for(var g=gStart;g<=gEnd;g++)drawnTicks.push(g*step);
if(drawnTicks.indexOf(0)<0)drawnTicks.push(0);
drawnTicks.sort(function(a,b){return a-b});
var lastY=9999;
drawnTicks.forEach(function(tv){
var yy=Math.round(Y(tv))+0.5;
if(yy<padT-2||yy>padT+ph+2)return;
if(Math.abs(yy-lastY)<18&&tv!==0)return;
lastY=yy;
c.save();
c.strokeStyle=tv===0?zeroCol:grid;c.lineWidth=1;
if(tv!==0)c.setLineDash([2,3]);
c.beginPath();c.moveTo(padL,yy);c.lineTo(padL+pw,yy);c.stroke();
c.restore();
c.fillStyle=tx3;c.fillText(ax(tv),padL-6,yy);
});
// Bars (cumulative net supply change from period start)
var y0=Y(0);
for(var q=0;q<cnt;q++){
var v=pts[q].cum;if(!isFinite(v)||Math.abs(v)<1)continue;
var y1=Y(v),x=Xc(q)-bw/2,h=Math.abs(y1-y0),top=Math.min(y0,y1);
c.globalAlpha=(hover===q)?1:0.86;
c.fillStyle=v>0?barUp:barDn;
var r=Math.min(2.5,bw/2,h/2);
if(c.roundRect&&r>0.5){
c.beginPath();c.roundRect(x,top,bw,Math.max(1,h),v>0?[r,r,0,0]:[0,0,r,r]);c.fill();
}else{
c.fillRect(x,top,bw,Math.max(1,h));
}
}
c.globalAlpha=1;
// Gold BTC price line
if(hasP){
c.strokeStyle=gold;c.lineWidth=1.8;c.lineJoin="round";c.lineCap="round";
c.beginPath();var started=false;
for(var j=0;j<cnt;j++){
if(!(pts[j].p>0))continue;
var px=Xc(j),py=YP(pts[j].p);
if(!started){c.moveTo(px,py);started=true}else c.lineTo(px,py);
}
c.stroke();
}
// X-axis labels adapted by period
c.font="10px "+FONT;c.fillStyle=tx3;c.textBaseline="alphabetic";
var fmtX=function(lbl){
if(win==="12h")return lbl;
if(win==="3y")return lbl.slice(0,7);
if(win==="1y")return lbl.slice(2,7);
return lbl.slice(5,10);
};
var xIdxs=cnt<=2?[0,cnt-1]:(W<380?[0,Math.floor((cnt-1)/2),cnt-1]:[0,Math.floor((cnt-1)/3),Math.floor((cnt-1)*2/3),cnt-1]);
xIdxs.forEach(function(xi,pos){
var xx=Xc(xi);
c.textAlign=pos===0?"left":(pos===xIdxs.length-1?"right":"center");
if(pos===0)xx=Math.max(padL,xx-bw/2);
if(pos===xIdxs.length-1)xx=Math.min(padL+pw,xx+bw/2);
c.fillText(fmtX(pts[xi].label),xx,Hh-4);
});
// Crosshair on hover
if(hover>=0&&hover<cnt){
var hx=Xc(hover),hp=pts[hover];
c.save();c.strokeStyle=dark?"rgba(255,255,255,.28)":"rgba(15,23,42,.24)";c.lineWidth=1;c.setLineDash([3,3]);
c.beginPath();c.moveTo(hx,padT);c.lineTo(hx,padT+ph);c.stroke();c.restore();
if(hasP&&hp.p>0){
c.beginPath();c.arc(hx,YP(hp.p),3.5,0,Math.PI*2);c.fillStyle=gold;c.fill();
c.strokeStyle=dark?"#111":"#fff";c.lineWidth=1.4;c.stroke();
}
}
var lv=$("stxLive");
if(lv){
if(hover>=0&&hover<cnt){
var curP=pts[hover];
lv.textContent=curP.label+" · "+(en()?"Cum Δ ":"累计 ")+b$(curP.cum,true)+(curP.p>0?" · BTC $"+Math.round(curP.p).toLocaleString("en-US"):"");
}else{
lv.textContent="";
}
}
chartMap={padL:padL,slotW:slotW,cnt:cnt,res:res};
}
// Comparison is a second presentation of the same daily series used by StableX.
var sc={classic:false,days:30,coin:"t",day:"",expanded:false,model:null};
function scWindow(d,n,now){
if(!d||!Array.isArray(d.days)||!d.u||!d.c)return null;
const step=86400000,cut=Math.floor(now/step)*step,rows=new Map();
let end=-Infinity;
for(let i=0;i<d.days.length;i++){
const date=d.days[i],ts=Date.parse(date+"T00:00:00Z"),u=+d.u[i],c=+d.c[i],p=+(d.p||[])[i];
if(!Number.isFinite(ts)||ts>=cut||new Date(ts).toISOString().slice(0,10)!==date)continue;
if(!(u>0&&c>0&&Number.isFinite(u+c)))continue;
rows.set(ts,{date,u,c,p:p>0&&Number.isFinite(p)?p:null});
end=Math.max(end,ts);
}
if(!Number.isFinite(end))return null;
const start=end-n*step,first=rows.get(start);
if(!first)return {short:true,last:rows.get(end).date};
let gaps=0;
const pts=Array.from({length:n+1},(_,i)=>{
const r=rows.get(start+i*step);if(!r){gaps++;return null}
const u=r.u-first.u,c=r.c-first.c;
return {date:r.date,u,c,t:u+c,usdt:r.u,usdc:r.c,btc:r.p&&first.p?r.p/first.p-1:null};
});
return {pts,gaps,start:first.date,last:pts[n].date,stale:cut-end>step*2};
}
function scText(zh,eng){return en()?eng:zh}
function scTone(v){return v>0?"sc-up":v<0?"sc-down":""}
function scNum(v,signed){
const a=Math.abs(v)/(en()?1e6:1e8);
const sign=v<0?"−":signed&&v>0?"+":"";
return sign+(a>0&&a<.005?"&lt;0.01":a.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}));
}
function scIcon(coin){
const tether=coin==="u";
const shape=tether?
'<path fill="white" d="M8.5 8h15v3.3h-5.7v13h-3.6v-13H8.5z"/><ellipse cx="16" cy="15.5" rx="10.4" ry="2.15" stroke="white" stroke-width="1.08" fill="none"/><path d="M14.3 13h3.4v2.7h-3.4z" fill="white"/>':
'<g stroke="#fff" fill="none" stroke-linecap="round" stroke-width="1.75"><path d="M12 5.9a10.9 10.9 0 0 0 0 20.2M20 5.9a10.9 10.9 0 0 1 0 20.2"/><path d="M19.6 12.6c-.4-3.8-7.2-3.5-7.2.2 0 4.2 7.5 1.8 7.5 6 0 4.1-7.2 4.3-7.9.2M16 8.1v2M16 22v2"/></g>';
return '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="'+(tether?"#19a88b":"#2775ca")+'"/>'+shape+'</svg>';
}
function scAction(id,icon,name,attr){
return '<button type="button" id="'+id+'" class="sc-action" '+(attr||"")+'><svg aria-hidden="true" viewBox="0 0 24 24">'+icon+'</svg>'+name+'</button>';
}
function scIndex(model){
const n=model.pts.findIndex(r=>r&&r.date===sc.day);
return n<0?model.pts.length-1:n;
}
function scChart(m){
const n=m.pts.length-1,keys=sc.coin==="t"?["u","c"]:[sc.coin],vals=[0];
keys.forEach(k=>m.pts.forEach(r=>{if(r)vals.push(r[k])}));
const lo=Math.min(...vals),hi=Math.max(...vals),raw=(hi-lo)/4||1e6;
const mag=Math.pow(10,Math.floor(Math.log10(raw))),step=mag*([1,2,2.5,5,10].find(k=>mag*k>=raw)||10);
let top=Math.ceil(hi/step),bottom=Math.floor(lo/step);
if(top===bottom){top=1;bottom=-1}
const peak=Math.max(Math.abs(lo),hi),unit=peak<1e6?1e3:en()||peak<1e8?1e6:1e8;
const scale=unit===1e8?"亿美元":unit===1e6?scText("百万美元","USD M"):scText("千美元","USD K");
const W=Math.max(316,Math.min(710,$("stableX").clientWidth-28||360)),H=Math.round(Math.min(260,W*.54)),L=48,R=W-10;
const x=i=>L+i/n*(R-L),y=v=>13+H*(top-v/step)/(top-bottom);
const num=v=>Math.round(v*100)/100;
const text=(px,py,t,align)=>'<text x="'+num(px)+'" y="'+num(py)+'" font-size="12" fill="var(--sc-dim)" text-anchor="'+align+'">'+t+'</text>';
let svg='<svg aria-hidden="true" viewBox="0 0 '+W+' '+(H+43)+'">';
for(let i=bottom;i<=top;i++){
const yy=num(y(step*i)),amount=Number((i*step/unit).toPrecision(5));
svg+='<path d="M'+L+' '+yy+'H'+R+'" fill="none" stroke="'+(i?'var(--sc-edge)" stroke-dasharray="3 4':'var(--sc-dim)" opacity=".5')+'"/>'+text(L-7,yy+4,amount,"end");
}
const intervals=W>500?5:3;
for(let i=0;i<=intervals;i++){
const j=Math.round(i*n/intervals),date=new Date(Date.parse(m.start+"T00:00:00Z")+j*86400000).toISOString().slice(5,10);
svg+=text(x(j),H+35,date,i===0?"start":i===intervals?"end":"middle");
}
keys.forEach(k=>{
const col=k==="u"?"var(--sc-green)":"var(--sc-blue)";
svg+='<defs><linearGradient id="sc-fill-'+k+'" x2="0" y2="1"><stop stop-color="'+col+'" stop-opacity=".15"/><stop offset="1" stop-color="'+col+'" stop-opacity=".025"/></linearGradient></defs>';
let part=[],a=0;
function finish(){
if(!part.length)return;
const path="M"+part.join("L");
if(part.length===1)svg+='<circle cx="'+num(x(a))+'" cy="'+num(y(m.pts[a][k]))+'" r="2.4" fill="'+col+'"/>';
else svg+='<path d="'+path+'V'+num(y(0))+'H'+num(x(a))+'Z" fill="url(#sc-fill-'+k+')"/><path d="'+path+'" fill="none" stroke="'+col+'" stroke-linecap="round" stroke-linejoin="round" stroke-width="'+(n>90?1.7:2.45)+'"/>';
part=[];
}
m.pts.forEach((r,i)=>{if(!r){finish();return}if(!part.length)a=i;part.push(num(x(i))+" "+num(y(r[k])))});
finish();
});
svg+='<g id="scMarker"></g></svg>';
m.geo={x,y,L,R,W,H,keys,scale};
return svg;
}
function scSelect(idx){
const m=sc.model;if(!m||m.short||!m.geo||!$("scMarker"))return;
const r=m.pts[idx];if(!r)return;
const g=m.geo,X=g.x(idx),k=sc.coin,amount=r[k],code=k==="u"?"USDT":k==="c"?"USDC":scText("两币合计","Combined");
sc.day=idx===m.pts.length-1?"":r.date;
const unit=scText("亿美元","USD M");
$("scTitle").textContent=code+" · "+idx+scText(" 日变化","D change");
$("scAmount").className="sc-main "+scTone(amount);
$("scAmount").innerHTML=scNum(amount,true)+"<small>"+unit+"</small>";
$("scBTC").textContent=pct(r.btc);
$("scBTC").className="sc-btc "+scTone(r.btc);
$("scDate").textContent=m.start.slice(5)+" – "+r.date.slice(5)+" · "+g.scale;
$("scEnd").disabled=!sc.day;
let dots='<path d="M'+X+' 12V'+(g.H+14)+'" stroke="var(--sc-dim)" stroke-dasharray="4 4" opacity=".85"/>';
g.keys.forEach(c=>{dots+='<circle cx="'+X+'" cy="'+g.y(r[c])+'" r="4.8" stroke="var(--surface-card,var(--sc-paper))" stroke-width="2" fill="'+(c==="u"?"var(--sc-green)":"var(--sc-blue)")+'"/>'});
$("scMarker").innerHTML=dots;
["u","c"].forEach(c=>{
$("scVal"+c).className=scTone(r[c]);$("scVal"+c).innerHTML=scNum(r[c],true);
$("scCap"+c).innerHTML=scText("市值 ","Cap ")+scNum(c==="u"?r.usdt:r.usdc,false)+" "+unit;
});
$("scGraph").setAttribute("aria-valuenow",idx);
$("scGraph").setAttribute("aria-valuetext",r.date+" UTC · "+code+" "+$("scAmount").textContent+" · BTC "+pct(r.btc));
const direction=r.t>0?scText("增加","up"):r.t<0?scText("减少","down"):scText("持平","flat");
const trend=r.u*r.c<0?scText("两币方向相反","The two moved in opposite directions"):r.u*r.c>0?scText("两币方向一致","Both moved in the same direction"):scText("两币对比","Comparison");
$("scHint").innerHTML=!idx?scText("已选期初。向右滑动查看累计变化。","Start of period. Slide right for cumulative changes."):
k!=="t"?scText("图中仅显示 "+code+"。下方保留两币数据，方便比较。","Chart shows "+code+" only. Both assets are listed for comparison."):
trend+scText("，合计市值较期初",". Combined cap ")+direction+(r.t?" "+scNum(Math.abs(r.t),false)+" "+unit:"")+(en()?".":"。");
}
function scPaint(box,alerts,refreshIcon){
const t=scText,unit=t("亿美元","USD M"),m=scWindow(D,sc.days,Date.now());
sc.model=m;chartMap=null;
const opts=(data,key,cur,cls)=>data.map(([v,label])=>'<button type="button" data-sc-'+key+'="'+v+'" aria-pressed="'+(v===cur)+'" class="'+(cls&&v!=="t"?cls:"")+'">'+label+'</button>').join("");
const dates=opts([7,30,180].map(n=>[n,n+t(" 日","D")]),"range",sc.days);
const coins=opts([["t",t("两币对比","Compare")],["u","USDT"],["c","USDC"]],"coin",sc.coin,"sc-key");
const head='<div class="sc-row sc-head"><h4>'+t("稳定币市值","Stablecoin caps")+'</h4><div role="group" aria-label="'+t("对比周期","Period")+'" class="sc-seg">'+dates+'</div></div>';
const warn=staleMsg||(m&&m.stale?t("日线数据已滞后","Daily data delayed"):"");
const status=warn?'<div class="sc-warning">'+warn+'</div>':"";
const line=(c,name)=>'<div class="sc-stat sc-row"><div class="sc-coin">'+scIcon(c)+'<div><strong>'+name+'</strong><small id="scCap'+c+'"></small></div></div><div><b id="scVal'+c+'"></b><small>'+unit+'</small></div></div>';
let body="";
if(m&&!m.short){
body='<div class="sc-hero sc-row"><div><div class="sc-muted" id="scTitle"></div><div class="sc-main" id="scAmount"></div></div><div><div class="sc-muted">'+t("同期 BTC","BTC return")+'</div><b id="scBTC"></b></div></div>'+
'<div class="sc-body"><div><div class="sc-legend" role="group" aria-label="'+t("币种筛选","Asset")+'">'+coins+'</div>'+
'<div id="scGraph" class="sc-graph" role="slider" aria-label="'+t("按日期查看累计市值变化","Cumulative change by date")+'" aria-valuemin="0" aria-valuemax="'+sc.days+'" tabindex="0">'+scChart(m)+'</div>'+
'<div class="sc-row sc-date"><span id="scDate"></span><button type="button" id="scEnd">'+t("回到期末","Latest")+'</button></div></div>'+
'<div class="sc-detail">'+line("u","USDT")+line("c","USDC")+'<div id="scHint" class="sc-hint"></div></div></div>'+
(m.gaps?'<div class="sc-warning">'+t("缺少 "+m.gaps+" 天的共同数据，图中保留断点。",m.gaps+" missing days shown as gaps.")+'</div>':"");
}else{
const msg=loading?t("正在同步日线…","Loading daily data…"):m?t("缺少对应期初的数据，请切换周期。","Missing start date. Try another period."):t("暂无完整的两币日线。","No daily data for both assets.");
body='<div class="sc-empty">'+msg+(!loading?'<button type="button" data-stx-retry="1">'+t("重新加载","Retry")+'</button>':"")+'</div>';
}
const more=scAction("scClassic",'<path d="M4 4v16h17M8 16v-4m5 4V5m5 11V9"/>',t("柱状图 · 更多周期","Bars & periods"));
const info=scAction("scInfo",'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.4"/>',t("口径","Info"),'aria-controls="scInfoPanel" aria-expanded="'+sc.expanded+'"');
const refresh='<button id="stxRefBtn" class="sc-action" type="button" '+(loading?'disabled':'')+'>'+refreshIcon+(loading?t("同步中","Loading"):t("更新","Update"))+'</button>';
const foot='<div class="sc-foot sc-row">'+more+'<div class="sc-ctrl">'+info+refresh+'</div></div>';
const note='<div id="scInfoPanel" class="sc-info" '+(sc.expanded?"":"hidden")+'><p>'+t("按完整 UTC 日比较 USDT 和 USDC，合计仅含这两种币。拖动曲线查看相对期初的市值变化，同期 BTC 取相同日期的价格，缺少价格时显示 —。","Only USDT and USDC are included. Drag to compare changes from the start of the period on completed UTC dates. BTC uses matching dates. Missing prices show —.")+'</p><p>'+t("沿用本站日线与 DefiLlama 数据，备用源 CoinGecko 以流通量近似美元市值。市值变动不等于流入或流出比特币的金额。","Site daily data and DefiLlama. CoinGecko fallback uses supply as an estimate of USD market cap. These changes are not BTC flows.")+'</p></div>';
box.innerHTML='<div class="sc-view" translate="no">'+head+status+body+alerts+foot+note+'</div>';
if(m&&!m.short){
scSelect(scIndex(m));
const g=$("scGraph");
function pick(e){
const r=g.getBoundingClientRect(),geo=m.geo;if(!r.width)return;
const i=Math.round(((e.clientX-r.left)*geo.W/r.width-geo.L)*sc.days/(geo.R-geo.L));
scSelect(Math.min(sc.days,Math.max(i,0)));
}
g.onpointerdown=function(e){if(!e.isPrimary||e.button!==0)return;g.setPointerCapture(e.pointerId);pick(e)};
g.onpointermove=function(e){if(g.hasPointerCapture(e.pointerId))pick(e)};
g.onkeydown=function(e){
const s=e.key==="ArrowLeft"||e.key==="ArrowDown"?-1:e.key==="ArrowRight"||e.key==="ArrowUp"?1:0;
if(s){let i=scIndex(m)+s;while(i>=0&&i<m.pts.length&&!m.pts[i])i+=s;scSelect(i)}
else if(e.key==="Home")scSelect(0);else if(e.key==="End")scSelect(sc.days);else return;
e.preventDefault();
};
}
}
function render(){
var box=$("stableX");if(!box)return;
var E=en(),cfg=winCfg(win);
var res=(win==="12h")?compute12hWindow(H,sel):computeDailyWindow(D,sel,win);
var alerts=detectAnomalies(D,H,E);
var asOfStr=res.ok?((E?"As of ":"数据截至 ")+res.asOf):((D&&D.days&&D.days.length)?((E?"As of ":"数据截至 ")+D.days[D.days.length-1]):(loading?(E?"Updating…":"正在获取数据…"):(E?"Waiting for data":"等待数据")));
if(staleMsg)asOfStr+=' <span class="stx-stale-dot">· '+staleMsg+'</span>';
else if(res.ok&&res.stale)asOfStr+=' <span class="stx-stale-dot">· '+(E?"Stale":"已滞后")+'</span>';
var spinCls=(loading||loading12)?" spinning":"";
var refreshIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
var headHtml='<div class="stx-hd"><h4 class="stx-title">'+(E?"Stablecoin Liquidity":"稳定币流动性")+'</h4>'
+'<div class="stx-actions">'
+'<button type="button" class="stx-ref-btn'+spinCls+'" id="stxRefBtn" aria-label="'+(E?"Update":"更新")+'">'+refreshIcon+'<span>'+(E?"Update":"更新")+'</span></button>'
+'<button type="button" class="stx-info-btn" id="stxInfoBtn" aria-expanded="'+(infoOpen?"true":"false")+'" aria-label="'+(E?"About":"指标说明")+'">i</button>'
+'</div></div>'
+'<div class="stx-date">'+asOfStr+'</div>'
+'<div class="stx-info-panel'+(infoOpen?" open":"")+'" id="stxInfoPanel">'
+'<p><strong>'+(E?"Cumulative Net Change:":"累计净供应量变化：")+'</strong>'+(E?"Each bar shows the cumulative stablecoin supply change since the start of the selected window (period start = 0), overlaid with BTC spot price in gold.":"柱状图展示所选周期内以起点为 0 的累计净供应量变化，避免与滚动窗口混淆；金色折线为同期 BTC 价格。")+'</p>'
+'<p><strong>'+(E?"Real Granularity Only:":"真实精度原则：")+'</strong>'+(E?"12H uses CoinGecko intraday data; 1D–3Y use daily UTC close data (DefiLlama / site cache). No synthetic interpolation is ever used.":"12H 采用 CoinGecko 高频点位；1天至3年采用统一 UTC 日线口径（DefiLlama / 站点预计算）。数据源不支持时直接提示不可用，不插值伪造。")+'</p>'
+'<p><strong>'+(E?"Anomaly Monitor:":"异常监控：")+'</strong>'+(E?"Alerts appear only when USDT or USDC moves ≥±0.3% within 12H or ≥±$1B in a single day.":"仅当 USDT 或 USDC 出现 12H 变化 ≥±0.3% 或单日变化 ≥±$1B 时自动弹出提醒。")+'</p>'
+'</div>';
var coinRow='<div class="stx-coin-row" role="tablist" aria-label="'+(E?"Stablecoin scope":"币种筛选")+'">'
+[["t",E?"Total":"合计"],["u","USDT"],["c","USDC"]].map(function(x){
return '<button type="button" class="'+(x[0]===sel?"on":"")+'" data-stx-coin="'+x[0]+'">'+x[1]+'</button>';
}).join("")+'</div>';
var winRow='<div class="stx-win-row" role="tablist" aria-label="'+(E?"Time period":"时间周期")+'">'
+WINS.map(function(w){
return '<button type="button" class="'+(w.id===win?"on":"")+'" data-stx-win="'+w.id+'">'+(E?w.en:w.zh)+'</button>';
}).join("")+'</div>';
var alertHtml=alerts.length?alerts.map(function(a){
var col=a.dir==="up"?"#2e8b63":"#c95b5b";
return '<div class="stx-alert" style="--c:'+col+'"><b>'+a.tag+'</b><span>'+a.msg+'</span></div>';
}).join(""):"";
if(!sc.classic){scPaint(box,alertHtml,refreshIcon);return}
var heroVal="—",heroCls="",pillCls="flat",pillTxt=E?"Unavailable":"暂无数据",supPctTxt="—",supPctCls="",btcPctTxt="—",btcPctCls="";
if(res.ok){
heroVal=b$(res.dSup,true);
heroCls=res.dSup>0?"up":(res.dSup<0?"dn":"");
pillCls=res.status;
pillTxt=res.status==="up"?(E?"Expanding":"扩张"):(res.status==="dn"?(E?"Contracting":"收缩"):(E?"Flat":"持平"));
supPctTxt=pct(res.supPct);
supPctCls=res.supPct>0?"up":(res.supPct<0?"dn":"");
if(isFinite(res.btcPct)){
btcPctTxt=pct(res.btcPct);
btcPctCls=res.btcPct>0?"up":(res.btcPct<0?"dn":"");
}
}
var heroHtml='<div class="stx-hero-lbl">'+(E?cfg.lblEn:cfg.lblZh)+'</div>'
+'<div class="stx-hero-row"><div class="stx-hero-val '+heroCls+'">'+heroVal+'</div><span class="stx-pill '+pillCls+'">'+pillTxt+'</span></div>'
+'<div class="stx-submetrics">'
+'<div class="stx-subm"><small>'+(E?"Supply Change %":"稳定币变化率")+'</small><b class="'+supPctCls+'">'+supPctTxt+'</b></div>'
+'<div class="stx-subm"><small>'+(E?"BTC Same-Period %":"同期 BTC 涨跌幅")+'</small><b class="'+btcPctCls+'">'+btcPctTxt+'</b></div>'
+'</div>';
var chartHtml="";
if(res.ok){
chartHtml='<div class="stx-leg-row">'
+'<span class="stx-leg-l"><span class="stx-leg-item"><i class="stx-leg-sq" style="background:#2e8b63"></i>'+(E?"Expansion":"扩张")+'</span>'
+'<span class="stx-leg-item"><i class="stx-leg-sq" style="background:#c95b5b"></i>'+(E?"Contraction":"收缩")+'</span></span>'
+'<span class="stx-leg-item"><i class="stx-leg-ln"></i>BTC</span>'
+'</div>'
+'<span class="stx-live" id="stxLive"></span>'
+'<div class="stx-chart"><canvas id="stxCanvas" aria-label="'+(E?"Cumulative stablecoin supply change and BTC price":"稳定币累计净供应量变化与 BTC 价格")+'"></canvas></div>';
}else{
var unMsg=E?"Data unavailable for this period":"当前周期数据暂不可用";
if(loading||(win==="12h"&&loading12))unMsg=E?"Loading market data…":"正在获取真实周期数据…";
else if(res.reason==="no12h")unMsg=E?"12H intraday feed unavailable (no synthetic fallback)":"12H 高频数据源暂不可用（不使用插值或日线代替）";
else if(res.reason==="short")unMsg=E?("Only "+res.availDays+" days available from current source"):("当前数据源仅覆盖 "+res.availDays+" 天，暂不支持 "+cfg.zh+" 周期");
chartHtml='<div class="stx-unavail"><span>'+unMsg+'</span>'+((!loading&&!loading12)?'<button type="button" data-stx-retry="1">'+(E?"Retry":"重试")+'</button>':'')+'</div>';
}
var capVal=res.ok?b$(res.cap):((D&&D.days&&D.days.length)?b$(sel==="u"?D.u[D.u.length-1]:(sel==="c"?D.c[D.c.length-1]:D.u[D.u.length-1]+D.c[D.c.length-1])):"—");
var capLbl=sel==="u"?(E?"USDT Market Cap":"USDT 总市值"):(sel==="c"?(E?"USDC Market Cap":"USDC 总市值"):(E?"Stablecoin Market Cap":"稳定币总市值"));
var footHtml='<div class="stx-foot-bar"><span>'+capLbl+'</span><b>'+capVal+'</b></div>';
box.innerHTML='<div class="sc-back">'+scAction("scReturn",'<path d="m10 5-7 7 7 7M4 12h16"/>',E?"Back to comparison":"返回双线对比")+'</div>'+headHtml+coinRow+winRow+alertHtml+heroHtml+chartHtml+footHtml;
if(res.ok)drawChart(res);
}
function init(){
var box=$("stableX");if(!box)return;
box.addEventListener("click",function(e){
const button=e.target.closest&&e.target.closest("button");
if(button){
const id=button.id;
if(id==="scInfo"){sc.expanded=!sc.expanded;button.setAttribute("aria-expanded",String(sc.expanded));$("scInfoPanel").hidden=!sc.expanded;return}
if(id==="scEnd"){scSelect(sc.days);return}
if(id==="scClassic"||id==="scReturn"){
sc.classic=id==="scClassic";
if(sc.classic){sel=sc.coin;win=sc.days===180?"30d":sc.days+"d";hover=-1}
render();
if(box.getBoundingClientRect().top<0)box.scrollIntoView({block:"start"});
return
}
if(button.dataset.scRange||button.dataset.scCoin){
if(button.dataset.scRange){sc.days=+button.dataset.scRange;sc.day=""}
if(button.dataset.scCoin)sc.coin=button.dataset.scCoin;
const query=button.dataset.scRange?'[data-sc-range="'+sc.days+'"]':'[data-sc-coin="'+sc.coin+'"]';
render();const next=box.querySelector(query);if(next)next.focus({preventScroll:true});return
}
}
var c=e.target.closest&&e.target.closest("[data-stx-coin]");
if(c){sel=c.dataset.stxCoin;hover=-1;render();return}
var w=e.target.closest&&e.target.closest("[data-stx-win]");
if(w){
win=w.dataset.stxWin;hover=-1;render();
if(win==="12h"&&!H&&!loading12)load12(false);
return;
}
var info=e.target.closest&&e.target.closest("#stxInfoBtn");
if(info){infoOpen=!infoOpen;render();return}
var ref=e.target.closest&&e.target.closest("#stxRefBtn, [data-stx-retry]");
if(ref){
if(win==="12h"){load12(true);loadDaily(true)}
else{loadDaily(true);load12(false)}
return;
}
});
var pick=function(ev){
var cv=ev.target;if(!cv||cv.id!=="stxCanvas"||!chartMap)return;
var r=cv.getBoundingClientRect(),x=(ev.touches?ev.touches[0].clientX:ev.clientX)-r.left;
hover=Math.max(0,Math.min(chartMap.cnt-1,Math.floor((x-chartMap.padL)/chartMap.slotW)));
drawChart(chartMap.res);
};
box.addEventListener("pointermove",pick);
box.addEventListener("pointerdown",pick);
box.addEventListener("pointerleave",function(){hover=-1;if(chartMap)drawChart(chartMap.res)});
var started=false,go=function(){
if(started)return;started=true;render();
loadDaily(false).then(function(){return load12(false)});
};
(window.__warm=window.__warm||{}).stable=go;
if("IntersectionObserver" in window){
var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();go()}},{rootMargin:"600px 0px"});
io.observe(box.closest("details")||box);
}else go();
setInterval(function(){if(started&&document.visibilityState==="visible")load12(false)},5*60*1000);
document.addEventListener("visibilitychange",function(){if(started&&document.visibilityState==="visible")load12(false)});
var rt=0;window.addEventListener("resize",function(){clearTimeout(rt);rt=setTimeout(function(){if(chartMap)drawChart(chartMap.res)},150)},{passive:true});
if("ResizeObserver" in window){var lastW=0;new ResizeObserver(function(){var w=box.clientWidth;if(w&&w!==lastW){lastW=w;if(chartMap)drawChart(chartMap.res);else if(!sc.classic&&sc.model&&!sc.model.short&&$("scGraph")){$("scGraph").innerHTML=scChart(sc.model);scSelect(scIndex(sc.model))}}}).observe(box)}
window.addEventListener("themechange",function(){render()});
window.addEventListener("langchange",function(){render()});
window.__sgStableX={scWindow:scWindow,WINS:WINS,computeDailyWindow:computeDailyWindow,compute12hWindow:compute12hWindow,detectAnomalies:detectAnomalies,sampleIndices:sampleIndices};
render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
var LS_KEY="btc_sls_v1",TTL=6*3600*1000,MIN_DELTA_USD=1e8,BAND_LO=2000,BAND_HI=3000,BASE_SLS=2500;
var state={data:null,scope:"all",advWin:30,simMode:"med",loading:false,stale:false,staleReason:"",hoverIdx:-1};
var seriesCache={};
function $(id){return document.getElementById(id)}
function css(n,f){try{var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}catch(e){return f}}
function utcToday(){return new Date().toISOString().slice(0,10)}
function fmtUsd(v,dec){if(!isFinite(v))return "--";var s=v<0?"−":"";return s+"$"+Math.abs(v).toLocaleString("en-US",{minimumFractionDigits:dec||0,maximumFractionDigits:dec||0})}
function fmtSignedUsd(v,dec){if(!isFinite(v))return "--";var s=v>0?"+":(v<0?"−":"");return s+"$"+Math.abs(v).toLocaleString("en-US",{minimumFractionDigits:dec||0,maximumFractionDigits:dec||0})}
function fmtB(v,sign){if(!isFinite(v))return "--";var a=Math.abs(v),s=v<0?"−":(sign&&v>0?"+":"");return a>=1e9?s+"$"+(a/1e9).toFixed(a>=1e11?1:2)+"B":s+"$"+(a/1e6).toFixed(0)+"M"}
function fmtPct(v,dec){if(!isFinite(v))return "--";var d=dec==null?2:dec;return (v>0?"+":(v<0?"−":""))+Math.abs(v*100).toFixed(d)+"%"}
function fmtCorr(v){return isFinite(v)?(v>=0?"+":"−")+Math.abs(v).toFixed(3):"--"}
function fmtSls(v){return isFinite(v)?fmtSignedUsd(v,0)+" / $1B":"N/A"}
// --- Pure deterministic calculation engine (exposed via window.__sgSLS) ---
function pearson(xs,ys){
var n=Math.min(xs.length,ys.length);if(n<5)return NaN;
var mx=0,my=0,i;for(i=0;i<n;i++){mx+=xs[i];my+=ys[i]}mx/=n;my/=n;
var vx=0,vy=0,cov=0;
for(i=0;i<n;i++){var dx=xs[i]-mx,dy=ys[i]-my;vx+=dx*dx;vy+=dy*dy;cov+=dx*dy}
return (vx>0&&vy>0)?cov/Math.sqrt(vx*vy):NaN;
}
function quantile(arr,q){
if(!arr||!arr.length)return NaN;
var s=arr.slice().sort(function(a,b){return a-b});
var pos=(s.length-1)*q,lo=Math.floor(pos),hi=Math.min(s.length-1,lo+1);
return s[lo]+(s[hi]-s[lo])*(pos-lo);
}
function percentileRank(arr,val){
if(!arr||!arr.length||!isFinite(val))return NaN;
var le=0;for(var i=0;i<arr.length;i++)if(arr[i]<=val)le++;
return le/arr.length;
}
function alignSeries(scMap,btcMap,todayStr){
var cut=todayStr||utcToday();
var days=Object.keys(scMap||{}).filter(function(d){
return d>="2020-01-01"&&d<cut&&scMap[d]>0&&btcMap&&btcMap[d]>0;
}).sort();
return {days:days,sc:days.map(function(d){return +scMap[d]}),p:days.map(function(d){return +btcMap[d]})};
}
function computeSlsPoint(dBtc,dSc,minDeltaUsd){
var th=(typeof minDeltaUsd==="number"&&minDeltaUsd>=0)?minDeltaUsd:MIN_DELTA_USD;
if(!isFinite(dBtc)||!isFinite(dSc)||Math.abs(dSc)<th)return null;
return dBtc/(dSc/1e9);
}
function classifySensitivity(mult,thresholds){
if(!isFinite(mult)||!thresholds)return {level:"na",label:"数据不足",cls:"",posPct:50};
var t1=thresholds.p25,t2=thresholds.p75,t3=thresholds.p90;
if(mult<t1){
var f1=t1>0?Math.max(0,Math.min(1,mult/t1)):0.5;
return {level:"low",label:"低敏感",cls:"lv-low",posPct:4+f1*20};
}
if(mult<t2){
var f2=(t2>t1)?Math.max(0,Math.min(1,(mult-t1)/(t2-t1))):0.5;
return {level:"norm",label:"正常",cls:"lv-norm",posPct:26+f2*22};
}
if(mult<t3){
var f3=(t3>t2)?Math.max(0,Math.min(1,(mult-t2)/(t3-t2))):0.5;
return {level:"high",label:"高敏感度",cls:"lv-high",posPct:52+f3*22};
}
var f4=t3>0?Math.max(0,Math.min(1,(mult-t3)/Math.max(t3,1))):0.5;
return {level:"ext",label:"极端敏感",cls:"lv-ext",posPct:77+f4*19};
}
function buildMarketInterpretation(r7,r30,r180,sens){
if(!r7||!r30)return "等待完整 UTC 日数据同步。";
var sc7=r7.dSc,sc30=r30.dSc,btc7=r7.btcPct,btc30=r30.btcPct;
var sc7Up=sc7>MIN_DELTA_USD,sc7Dn=sc7<-MIN_DELTA_USD;
var sc30Up=sc30>MIN_DELTA_USD,sc30Dn=sc30<-MIN_DELTA_USD;
var div7=(sc7Up&&btc7<-0.02)||(sc7Dn&&btc7>0.02);
var div30=(sc30Up&&btc30<-0.03)||(sc30Dn&&btc30>0.03);
var s1="",s2="";
if(div7){
s1=sc7Up?"近 7 天稳定币净扩张但 BTC 同期走弱，资金与价格出现短期背离。":"近 7 天稳定币净收缩而 BTC 同期走强，资金与价格出现短期背离。";
}else if(sc7Dn&&btc7<-0.02){
s1="短期稳定币供应收缩，同期 BTC 跌幅明显大于稳定币市值降幅。";
}else if(sc7Up&&btc7>0.02){
s1="短期稳定币呈净扩张，同期 BTC 保持上行节奏。";
}else if(sc30Up){
s1=div30?"近 30 天稳定币温和扩张但 BTC 同期承压，两者走势出现分化。":"近 30 天稳定币保持净扩张，中期流动性环境偏宽松。";
}else if(sc30Dn){
s1=div30?"近 30 天稳定币净收缩而 BTC 同期偏强，两者走势出现分化。":"近 30 天稳定币持续收缩，中期流动性环境偏紧。";
}else{
s1="近期稳定币市值变化平缓，资金面处于温和平衡状态。";
}
if(sens&&(sens.level==="ext"||sens.level==="high")){
s2=sens.level==="ext"?"当前流动性敏感度处于历史极端区间（≥P90），价格对资金边际变化反应剧烈，需留意高波动与杠杆放大风险。":"当前流动性敏感度偏高，市场可能处于流动性脆弱或波动放大阶段。";
}else if(r180&&((r180.dSc>0&&btc30<-0.05)||(r180.dSc<0&&btc30>0.05))){
s2="中期（6个月）资金方向与近 30 天价格表现存在背离，相关度不代表因果关系。";
}else if(sens&&sens.level==="low"){
s2="当前敏感度处于历史低位，价格波动受稳定币边际变动影响相对有限。";
}else{
s2="当前敏感度位于历史正常区间，资金与价格变化节奏相对平稳。";
}
return s1+s2;
}
function computeWindowSeries(aligned,win,minDeltaUsd){
var days=aligned.days,sc=aligned.sc,p=aligned.p,n=days.length;
var th=(typeof minDeltaUsd==="number"&&minDeltaUsd>=0)?minDeltaUsd:MIN_DELTA_USD;
var rows=[],validSls=[],validMults=[],scRets=[],btcRets=[],sameDir=0,inBand=0;
for(var i=win;i<n;i++){
var dSc=sc[i]-sc[i-win],dBtc=p[i]-p[i-win];
var scPct=sc[i-win]>0?dSc/sc[i-win]:NaN;
var btcPct=p[i-win]>0?dBtc/p[i-win]:NaN;
var sls=computeSlsPoint(dBtc,dSc,th);
var mult=(sls!==null&&isFinite(sls))?Math.abs(sls)/BASE_SLS:null;
rows.push({day:days[i],sc:sc[i],p:p[i],dSc:dSc,scPct:scPct,dBtc:dBtc,btcPct:btcPct,sls:sls,mult:mult});
if(isFinite(scPct)&&isFinite(btcPct)){scRets.push(scPct);btcRets.push(btcPct)}
if(sls!==null&&isFinite(sls)){
validSls.push(sls);
validMults.push(mult);
if((dSc>0&&dBtc>0)||(dSc<0&&dBtc<0))sameDir++;
if(sls>=BAND_LO&&sls<=BAND_HI)inBand++;
}
}
var latest=rows.length?rows[rows.length-1]:null;
var corr90=scRets.length>=90?pearson(scRets.slice(-90),btcRets.slice(-90)):pearson(scRets,btcRets);
var corrAll=pearson(scRets,btcRets);
var med=quantile(validSls,0.5),p25=quantile(validSls,0.25),p75=quantile(validSls,0.75);
var multThresholds={p25:quantile(validMults,0.25),p50:quantile(validMults,0.5),p75:quantile(validMults,0.75),p90:quantile(validMults,0.9)};
var curPctRank=(latest&&latest.sls!==null)?percentileRank(validSls,latest.sls):NaN;
var sameDirPct=validSls.length?sameDir/validSls.length:NaN;
var inBandPct=validSls.length?inBand/validSls.length:NaN;
var leads={};
[1,3,7,14].forEach(function(lag){
var xs=[],ys=[];
for(var i=win;i<n-lag;i++){
var rx=(sc[i]-sc[i-win])/sc[i-win],ry=(p[i+lag]-p[i])/p[i];
if(isFinite(rx)&&isFinite(ry)){xs.push(rx);ys.push(ry)}
}
leads[lag]=pearson(xs,ys);
});
// Strict causal out-of-sample (OOS) expanding-window validation (j + horizon <= i)
var horizon=7,minTrain=365;
var sumX=0,sumY=0,sumXX=0,sumXY=0,cntTr=0,nextJ=win;
var sseM=0,sseB=0,dirM=0,dirB=0,oosN=0;
for(var i=win+minTrain;i<n-horizon;i++){
var maxJ=i-horizon;
while(nextJ<=maxJ){
var tx=(sc[nextJ]-sc[nextJ-win])/sc[nextJ-win];
var ty=(p[nextJ+horizon]-p[nextJ])/p[nextJ];
if(isFinite(tx)&&isFinite(ty)){sumX+=tx;sumY+=ty;sumXX+=tx*tx;sumXY+=tx*ty;cntTr++}
nextJ++;
}
if(cntTr<60)continue;
var mx=sumX/cntTr,my=sumY/cntTr,vx=sumXX-cntTr*mx*mx;
var b=vx>1e-12?(sumXY-cntTr*mx*my)/vx:0;
var a=my-b*mx;
var xCur=(sc[i]-sc[i-win])/sc[i-win];
var yTrue=(p[i+horizon]-p[i])/p[i];
if(!isFinite(xCur)||!isFinite(yTrue))continue;
var yPred=a+b*xCur,yBase=my;
sseM+=(yTrue-yPred)*(yTrue-yPred);
sseB+=(yTrue-yBase)*(yTrue-yBase);
if((yPred>=0&&yTrue>=0)||(yPred<0&&yTrue<0))dirM++;
if((yBase>=0&&yTrue>=0)||(yBase<0&&yTrue<0))dirB++;
oosN++;
}
var oos=oosN>0?{
n:oosN,horizon:horizon,
rmseModel:Math.sqrt(sseM/oosN),rmseBase:Math.sqrt(sseB/oosN),
r2:sseB>0?1-sseM/sseB:NaN,dirModel:dirM/oosN,dirBase:dirB/oosN
}:null;
return {
win:win,minDeltaUsd:th,daysCount:n,firstDay:days[0]||"",lastDay:days[n-1]||"",
rows:rows,latest:latest,validCount:validSls.length,
corr90:corr90,corrAll:corrAll,med:med,p25:p25,p75:p75,curPctRank:curPctRank,
multThresholds:multThresholds,
sameDirPct:sameDirPct,inBandPct:inBandPct,leads:leads,oos:oos
};
}
function simulateScenario(btcPrice,deltaBillions,slsCoef,opts){
opts=opts||{};
if(!(btcPrice>0)||!isFinite(deltaBillions)||!isFinite(slsCoef))return {valid:false,outOfRange:false,price:NaN,pct:NaN,warning:""};
var capB=opts.totalCapBillions||0;
var extremeCoef=Math.abs(slsCoef)>5000;
var simPrice=btcPrice+deltaBillions*slsCoef;
var pct=(simPrice-btcPrice)/btcPrice;
var warn="";
if(extremeCoef)warn="当前采用系数偏高（>$5,000/$1B），短期极端系数不适合直接线性外推，建议改用「历史中位」或 30D/90D 系数。";
if(!isFinite(simPrice)||simPrice<=0){
return {valid:true,outOfRange:true,price:simPrice,pct:NaN,message:"超出模型适用范围（模拟价格 ≤ $0）",warning:warn};
}
if(Math.abs(pct)>0.8||(capB>0&&Math.abs(deltaBillions)>capB*0.3)){
return {valid:true,outOfRange:true,price:simPrice,pct:pct,message:"超出线性模型有效范围（变动幅度过大，不输出失真预测）",warning:warn};
}
return {valid:true,outOfRange:false,price:simPrice,pct:pct,message:"",warning:warn};
}
// --- Data fetching, site BTC reuse, VPS precompute sync, Safari CORS-safe ---
function readCache(){try{var c=JSON.parse(localStorage.getItem(LS_KEY)||"null");return (c&&c.data&&Array.isArray(c.data.days)&&Array.isArray(c.data.u)&&Array.isArray(c.data.c)&&c.data.days.length>=60)?c:null}catch(e){return null}}
function writeCache(data,ts){try{localStorage.setItem(LS_KEY,JSON.stringify({ts:ts||Date.now(),data:data}))}catch(e){}}
function getJson(url,ms){return typeof tryFetch==="function"?tryFetch(url,ms||20000):fetch(url).then(function(r){if(!r.ok)throw new Error("HTTP "+r.status);return r.json()})}
function parseLlamaAll(arr){
if(!Array.isArray(arr))throw new Error("bad llama all");
var out={};
for(var i=0;i<arr.length;i++){
var x=arr[i];if(!x||!x.date)continue;
var u=x.totalCirculatingUSD||{},tot=0,ks=Object.keys(u);
for(var k=0;k<ks.length;k++){var v=+u[ks[k]];if(v>0)tot+=v}
if(tot>0)out[new Date(+x.date*1000).toISOString().slice(0,10)]=tot;
}
return out;
}
function parseLlamaSingle(raw){
var arr=Array.isArray(raw)?raw:(raw&&Array.isArray(raw.tokens)?raw.tokens:null);
if(!arr)throw new Error("bad llama single");
var out={};
for(var i=0;i<arr.length;i++){
var x=arr[i];if(!x||!x.date)continue;
var c=x.totalCirculatingUSD||x.totalCirculating||x.circulating||{};
var v=+c.peggedUSD;
if(v>0)out[new Date(+x.date*1000).toISOString().slice(0,10)]=v;
}
return out;
}
function mainState(){try{return typeof S!=="undefined"&&S?S:(window.S||null)}catch(e){return window.S||null}}
async function loadSiteBtcMap(pre){
var m={};
if(pre&&Array.isArray(pre.days)&&Array.isArray(pre.p)){
for(var k=0;k<Math.min(pre.days.length,pre.p.length);k++)if(pre.days[k]&&pre.p[k]>0)m[pre.days[k]]=+pre.p[k];
}
var ms0=mainState();
if(ms0&&Array.isArray(ms0.bvRows)){
ms0.bvRows.forEach(function(r){if(r&&r.d&&r.p>0)m[r.d]=+r.p});
}
if(Object.keys(m).length<1500&&window.__sgV28&&typeof window.__sgV28.charts==="function"){
try{
var ch=await window.__sgV28.charts(false);
var cd=ch&&ch.daily;
if(cd&&Array.isArray(cd.d)&&Array.isArray(cd.price)){
for(var i0=0;i0<Math.min(cd.d.length,cd.price.length);i0++)if(cd.d[i0]&&cd.price[i0]>0)m[cd.d[i0]]=+cd.price[i0];
}else if(ch&&Array.isArray(ch.d)&&Array.isArray(ch.p)){
for(var i=0;i<Math.min(ch.d.length,ch.p.length);i++)if(ch.d[i]&&ch.p[i]>0)m[ch.d[i]]=+ch.p[i];
}
}catch(e){}
}
if(Object.keys(m).length<1500){
try{
var bv=await getJson("https://bitview.space/api/series/bulk?index=day1&series=date,price&start=-2650",18000);
if(Array.isArray(bv)&&bv.length>=2){
var s0=+bv[0].start||0,s1=+bv[1].start||0,ds=bv[0].data||[],ps=bv[1].data||[];
for(var j=0;j<ds.length;j++){var idx=s0+j-s1;if(idx>=0&&idx<ps.length&&ps[idx]>0)m[String(ds[j])]=+ps[idx]}
}
}catch(e){}
}
return m;
}
function buildAlignedDataset(mAll,mU,mC,mP,ts,srcLabel){
var cut=utcToday(),days=[],a=[],uc=[],u=[],c=[],p=[];
var keySet={};
if(mAll)Object.keys(mAll).forEach(function(d){if(d>="2020-01-01"&&d<cut&&mAll[d]>0&&mP[d]>0)keySet[d]=1});
if(mU)Object.keys(mU).forEach(function(d){if(d>="2020-01-01"&&d<cut&&mU[d]>0&&mP[d]>0)keySet[d]=1});
if(mC)Object.keys(mC).forEach(function(d){if(d>="2020-01-01"&&d<cut&&mC[d]>0&&mP[d]>0)keySet[d]=1});
Object.keys(keySet).sort().forEach(function(d){
var uv=mU&&mU[d]>0?mU[d]:0,cv=mC&&mC[d]>0?mC[d]:0;
days.push(d);
a.push(mAll&&mAll[d]>0?mAll[d]:0);
u.push(uv);
c.push(cv);
uc.push(uv>0&&cv>0?uv+cv:0);
p.push(mP[d]);
});
if(days.length<60)return null;
return {ts:ts||Date.now(),src:srcLabel||"DefiLlama",days:days,a:a,uc:uc,u:u,c:c,p:p};
}
async function loadData(force){
if(state.loading)return;
var cached=readCache();
if(cached&&!state.data){state.data=cached.data;seriesCache={};render()}
if(!force&&cached&&Date.now()-cached.ts<TTL){
state.stale=false;state.staleReason="";render();return;
}
state.loading=true;
var _s=$("slsSubline");if(_s)_s.textContent="全球稳定币总市值 · 更新中…";
try{
var pre=null;
try{
pre=window.__sgV28?await window.__sgV28.json("./data/stablecoins.json",!!force,7000):await fetch("./data/stablecoins.json",{cache:force?"reload":"default"}).then(function(r){return r.ok?r.json():null});
}catch(e){pre=null}
var hasPreBase=pre&&Array.isArray(pre.days)&&Array.isArray(pre.u)&&Array.isArray(pre.c)&&Array.isArray(pre.p)&&pre.days.length>=60;
var hasPreAll=hasPreBase&&Array.isArray(pre.a)&&pre.a.length===pre.days.length&&pre.a.some(function(v){return +v>0});
var preFresh=hasPreBase&&(Date.now()-(+pre.ts||0)<36*3600*1000);
if(!force&&preFresh&&hasPreAll){
var mAll0={},mU0={},mC0={},mP0={};
for(var i=0;i<pre.days.length;i++){
var d=pre.days[i];
if(+pre.a[i]>0)mAll0[d]=+pre.a[i];
if(+pre.u[i]>0)mU0[d]=+pre.u[i];
if(+pre.c[i]>0)mC0[d]=+pre.c[i];
if(+pre.p[i]>0)mP0[d]=+pre.p[i];
}
var ds0=buildAlignedDataset(mAll0,mU0,mC0,mP0,+pre.ts,"预计算同步（DefiLlama）");
if(ds0){
state.data=ds0;state.stale=false;state.staleReason="";seriesCache={};
writeCache(ds0,ds0.ts);state.loading=false;render();return;
}
}
var mUPre={},mCPre={};
if(hasPreBase){
for(var j=0;j<pre.days.length;j++){
if(+pre.u[j]>0)mUPre[pre.days[j]]=+pre.u[j];
if(+pre.c[j]>0)mCPre[pre.days[j]]=+pre.c[j];
}
}
var hasPreUC=Object.keys(mUPre).length>=60&&Object.keys(mCPre).length>=60;
var res=await Promise.all([
getJson("https://stablecoins.llama.fi/stablecoincharts/all",20000).then(parseLlamaAll).catch(function(){return null}),
(!force&&hasPreUC)?Promise.resolve(null):getJson("https://stablecoins.llama.fi/stablecoin/1",22000).then(parseLlamaSingle).catch(function(){return null}),
(!force&&hasPreUC)?Promise.resolve(null):getJson("https://stablecoins.llama.fi/stablecoin/2",22000).then(parseLlamaSingle).catch(function(){return null}),
loadSiteBtcMap(pre)
]);
var mAll=res[0],mU=res[1]||(hasPreUC?mUPre:null),mC=res[2]||(hasPreUC?mCPre:null),mP=res[3]||{};
var ds=buildAlignedDataset(mAll,mU,mC,mP,Date.now(),mAll?"DefiLlama + 本站日线":"本站同步（USDT+USDC）");
if(!ds)throw new Error("no valid aligned dataset");
var hasAll=ds.a.some(function(v){return v>0});
if(!hasAll&&state.scope==="all"){
state.scope="usdt_usdc";
var scSeg=$("slsScopeSeg");
if(scSeg)scSeg.querySelectorAll("button").forEach(function(x){var on=x.getAttribute("data-scope")==="usdt_usdc";x.classList.toggle("active",on);x.setAttribute("aria-selected",on?"true":"false")});
}
state.data=ds;state.stale=false;state.staleReason="";seriesCache={};
writeCache(ds,ds.ts);
}catch(err){
if(state.data||cached){
if(!state.data)state.data=cached.data;
state.stale=true;
state.staleReason="接口请求失败，已保留上次有效缓存数据，未填充缺失值。";
}else{
state.stale=true;
state.staleReason="DefiLlama 接口暂不可用，且无本地历史缓存。点按「更新」重试。";
}
}finally{
state.loading=false;
render();
}
}
function getStats(scope,win){
if(!state.data)return null;
var k=scope+"_"+win+"_"+MIN_DELTA_USD;
if(seriesCache[k])return seriesCache[k];
var rawSc=scope==="usdt_usdc"?state.data.uc:(scope==="usdt"?state.data.u:(scope==="usdc"?state.data.c:state.data.a));if(!rawSc)return null;
var d2=[],s2=[],p2=[];
for(var i=0;i<state.data.days.length;i++){
if(rawSc[i]>0&&state.data.p[i]>0){d2.push(state.data.days[i]);s2.push(rawSc[i]);p2.push(state.data.p[i])}
}
if(d2.length<=win)return null;
var st=computeWindowSeries({days:d2,sc:s2,p:p2},win,MIN_DELTA_USD);
seriesCache[k]=st;
return st;
}
function drawChart(st){
var cv=$("slsChartCv");if(!cv||!st||!st.rows.length)return;
var box=cv.parentElement,W=box.clientWidth,H=box.clientHeight;if(!W||!H)return;
var dpr=Math.min(3,window.devicePixelRatio||1);
cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);
var c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);
var rows=st.rows.slice(-90),n=rows.length;
var vals=rows.map(function(r){return r.sls});
var valid=vals.filter(function(v){return v!==null&&isFinite(v)});
var vMin=valid.length?Math.min.apply(null,valid):0;
var vMax=valid.length?Math.max.apply(null,valid):4000;
var lo=vMin<0?Math.max(-4000,Math.floor(vMin/1000)*1000):0;
var hi=Math.min(8000,Math.max(4000,Math.ceil(Math.max(vMax,3500)/1000)*1000));
var padL=48,padR=10,padT=10,padB=22,pw=W-padL-padR,ph=H-padT-padB;
var X=function(i){return padL+(n>1?i/(n-1)*pw:pw/2)};
var clamp=function(v){return Math.max(lo,Math.min(hi,v))};
var Y=function(v){return padT+ph-(clamp(v)-lo)/(hi-lo)*ph};
var FONT=css("--font-sans","-apple-system,system-ui,sans-serif");
var tx3=css("--text-tertiary","#8e8e93"),grid=css("--border-subtle","rgba(128,128,128,.14)");
var yTop=Y(BAND_HI),yBot=Y(BAND_LO);
c.fillStyle="rgba(24,160,88,0.09)";
c.fillRect(padL,yTop,pw,Math.max(1,yBot-yTop));
c.save();c.setLineDash([4,3]);c.strokeStyle="rgba(24,160,88,0.45)";c.lineWidth=1;
[yTop,yBot].forEach(function(yy){c.beginPath();c.moveTo(padL,yy);c.lineTo(padL+pw,yy);c.stroke()});
c.restore();
c.font="10.5px "+FONT;c.fillStyle=tx3;c.textAlign="right";c.textBaseline="middle";
var step=(hi-lo)>5000?2000:1000;
for(var tv=lo;tv<=hi;tv+=step){
var yy=Math.round(Y(tv))+0.5;
c.strokeStyle=grid;c.lineWidth=1;
c.beginPath();c.moveTo(padL,yy);c.lineTo(padL+pw,yy);c.stroke();
var lbl=tv===0?"$0":(tv>0?"$"+tv.toLocaleString("en-US"):"−$"+Math.abs(tv).toLocaleString("en-US"));
c.fillText(lbl,padL-6,yy);
}
c.strokeStyle="#d97706";c.lineWidth=2;c.lineJoin="round";c.beginPath();
var started=false,lastX=null,lastY=null;
for(var i=0;i<n;i++){
var v=vals[i];
if(v===null||!isFinite(v)){started=false;continue}
var xx=X(i),yy=Y(v);
if(!started){c.moveTo(xx,yy);started=true}else c.lineTo(xx,yy);
lastX=xx;lastY=yy;
}
c.stroke();
if(lastX!==null){c.fillStyle="#d97706";c.beginPath();c.arc(lastX,lastY,3.8,0,Math.PI*2);c.fill()}
c.fillStyle=tx3;c.textBaseline="top";
var isEn=window.BTC_LANG==="en";
[[0,isEn?"90D ago":"90天前","left"],[Math.floor(n/3),isEn?"60D ago":"60天前","center"],[Math.floor(n*2/3),isEn?"30D ago":"30天前","center"],[n-1,isEn?"Now":"当前","right"]].forEach(function(m){
c.textAlign=m[2];c.fillText(m[1],X(m[0]),padT+ph+6);
});
if(state.hoverIdx>=0&&state.hoverIdx<n){
var hr=rows[state.hoverIdx],hx=X(state.hoverIdx);
c.strokeStyle="rgba(217,119,6,.45)";c.lineWidth=1;
c.beginPath();c.moveTo(hx,padT);c.lineTo(hx,padT+ph);c.stroke();
if(hr.sls!==null&&isFinite(hr.sls)){c.fillStyle="#d97706";c.beginPath();c.arc(hx,Y(hr.sls),4,0,Math.PI*2);c.fill()}
var tip=$("slsChartTip");if(tip)tip.textContent=hr.day.slice(5)+" · "+fmtSls(hr.sls);
}
}
function renderSim(){
var stAdv=getStats(state.scope,state.advWin);
var coefInp=$("slsSimCoef"),deltaInp=$("slsSimDelta"),warnEl=$("slsSimWarn");
var ms1=mainState();
var spot=(ms1&&+ms1.price>0)?+ms1.price:(stAdv&&stAdv.latest?stAdv.latest.p:NaN);
var capB=(stAdv&&stAdv.latest)?stAdv.latest.sc/1e9:0;
if(state.simMode!=="custom"&&state.data){
var mv="";
if(state.simMode==="med"){
var s30=getStats(state.scope,30);
mv=(s30&&isFinite(s30.med))?Math.round(s30.med):"";
}else{
var ms=getStats(state.scope,+state.simMode);
mv=(ms&&ms.latest&&ms.latest.sls!==null)?Math.round(ms.latest.sls):"";
}
if(coefInp){coefInp.value=mv;coefInp.readOnly=true}
}else if(coefInp){
coefInp.readOnly=false;
}
var delta=parseFloat(deltaInp?deltaInp.value:"");
var coef=parseFloat(coefInp?coefInp.value:"");
var outP=$("slsSimPrice"),outC=$("slsSimChg"),outM=$("slsSimMeta");
if(!isFinite(spot)||!isFinite(delta)||!isFinite(coef)){
if(warnEl){warnEl.textContent="";warnEl.className="sls-sim-warn"}
if(outP){outP.textContent=state.simMode!=="custom"?"当前周期系数为 N/A，请改用「历史中位」或自定义":"请输入有效数值";outP.className="sls-sim-price warn"}
if(outC){outC.textContent="--";outC.className="sls-sim-chg"}
if(outM)outM.textContent="现价 "+fmtUsd(spot,0)+" · 公式：现价 + 稳定币变化($B) × SLS";
return;
}
var res=simulateScenario(spot,delta,coef,{totalCapBillions:capB});
if(warnEl){
if(res.warning){warnEl.textContent=res.warning;warnEl.className="sls-sim-warn show"}
else{warnEl.textContent="";warnEl.className="sls-sim-warn"}
}
if(res.outOfRange){
if(outP){outP.textContent=res.message;outP.className="sls-sim-price warn"}
if(outC){outC.textContent="风险提示";outC.className="sls-sim-chg sls-neg"}
}else{
if(outP){outP.textContent=fmtUsd(res.price,0);outP.className="sls-sim-price"}
if(outC){outC.textContent=fmtPct(res.pct,2);outC.className="sls-sim-chg "+(res.pct>=0?"sls-pos":"sls-neg")}
}
if(outM)outM.textContent="现价 "+fmtUsd(spot,0)+" · "+(delta>=0?"增发 +":"赎回 −")+"$"+Math.abs(delta).toFixed(1).replace(/\.0$/,"")+"B × "+fmtSignedUsd(coef,0);
}
function render(){
var st7=getStats(state.scope,7),st30=getStats(state.scope,30),st180=getStats(state.scope,180);
var stAdv=getStats(state.scope,state.advWin);
var bar=$("slsStaleBar"),sub=$("slsSubline");
if(bar){
if(state.stale&&state.staleReason){bar.textContent=state.staleReason;bar.className="sls-stale-bar show"}
else{bar.textContent="";bar.className="sls-stale-bar"}
}
if(!st7||!st7.latest){
if(sub)sub.textContent=state.stale?"稳定币数据暂不可用":"全球稳定币总市值 · 等待数据";
return;
}
var lat=st7.latest,mmdd=lat.day.slice(5);
var scopeLbl=state.scope==="usdt_usdc"?"USDT + USDC 合计市值":(state.scope==="usdt"?"USDT 流通市值":(state.scope==="usdc"?"USDC 流通市值":"全球稳定币总市值"));
if(sub)sub.innerHTML=scopeLbl+" · "+(state.stale?'<span class="sls-stale-dot">滞后 · '+mmdd+'</span>':mmdd);
$("slsCapVal").textContent=fmtB(lat.sc,false);
// Core Sensitivity Multiplier (7D primary; fallback display note if 7D N/A)
var sens=classifySensitivity(lat.mult,st7.multThresholds);
var sv=$("slsSensVal"),sb=$("slsSensBadge"),ptr=$("slsPointer");
if(lat.mult===null||!isFinite(lat.mult)){
sv.textContent="N/A";sv.className="sls-sens-val num";
sb.textContent="净变化不足 $1 亿";sb.className="sls-badge";
if(ptr)ptr.style.left="12%";
}else{
sv.textContent=lat.mult.toFixed(2)+"×";
sv.className="sls-sens-val num "+sens.cls;
sb.textContent=sens.label;
sb.className="sls-badge "+sens.cls;
if(ptr)ptr.style.left=sens.posPct.toFixed(1)+"%";
}
// Fixed 3-period comparison table (7D / 30D / 180D)
var cmpRows=[["7天",st7&&st7.latest],["30天",st30&&st30.latest],["6个月",st180&&st180.latest]];
var tbody=$("slsCmpBody");
if(tbody){
tbody.innerHTML=cmpRows.map(function(item){
var lbl=item[0],r=item[1];
if(!r)return "<tr><td>"+lbl+"</td><td><span class='sls-cell-main'>--</span><span class='sls-cell-sub'>--</span></td><td><span class='sls-cell-main'>--</span></td></tr>";
var scCls=r.dSc>=0?"sls-pos":"sls-neg",btcCls=r.btcPct>=0?"sls-pos":"sls-neg";
return "<tr><td>"+lbl+"</td><td><span class='sls-cell-main "+scCls+"'>"+fmtB(r.dSc,true)+"</span><span class='sls-cell-sub'>"+fmtPct(r.scPct,2)+"</span></td><td><span class='sls-cell-main "+btcCls+"'>"+fmtPct(r.btcPct,2)+"</span></td></tr>";
}).join("");
}
// USDT / USDC separate breakdown (always visible at a glance)
var fillSplit=function(scKey,capId,d7Id,d30Id){
var s7=getStats(scKey,7),s30=getStats(scKey,30);
var capEl=$(capId),e7=$(d7Id),e30=$(d30Id);
if(s7&&s7.latest){
if(capEl)capEl.textContent=fmtB(s7.latest.sc,false);
if(e7){e7.textContent=fmtB(s7.latest.dSc,true)+" ("+fmtPct(s7.latest.scPct,1)+")";e7.className=s7.latest.dSc>=0?"sls-pos":"sls-neg"}
}
if(s30&&s30.latest&&e30){
e30.textContent=fmtB(s30.latest.dSc,true)+" ("+fmtPct(s30.latest.scPct,1)+")";
e30.className=s30.latest.dSc>=0?"sls-pos":"sls-neg";
}
};
fillSplit("usdt","slsUsdtCap","slsUsdt7","slsUsdt30");
fillSplit("usdc","slsUsdcCap","slsUsdc7","slsUsdc30");
// Auto market interpretation
$("slsReadText").textContent=buildMarketInterpretation(st7.latest,st30&&st30.latest,st180&&st180.latest,sens);
// Advanced analysis section
if(stAdv&&stAdv.latest){
$("slsRawVal").textContent=fmtSls(stAdv.latest.sls);
var pctTxt=isFinite(stAdv.curPctRank)?Math.round(stAdv.curPctRank*100)+"% 分位":"N/A";
$("slsRawSub").textContent=stAdv.win+"D · 历史 "+pctTxt+" · 理论区间 $2,000–$3,000";
var th=st7.multThresholds;
if(th&&isFinite(th.p25)){
$("slsFormulaText").innerHTML=
"<code>SLS = ΔBTC价格 ÷ (Δ稳定币市值 ÷ 10⁹)</code>（<code>|Δ稳定币| &lt; $1亿</code> 时记为 N/A）。<br/>"+
"<code>敏感度倍数 = |SLS| ÷ $2,500</code>；2020 至今 7D 历史分位阈值：低敏感 &lt; "+th.p25.toFixed(2)+"×，正常 "+th.p25.toFixed(2)+"–"+th.p75.toFixed(2)+"×，高敏感 "+th.p75.toFixed(2)+"–"+th.p90.toFixed(2)+"×，极端 ≥ "+th.p90.toFixed(2)+"×。";
}
if($("slsAdvFold")&&$("slsAdvFold").open)drawChart(stAdv);
renderSim();
$("slsBtCorrPair").textContent=fmtCorr(stAdv.corr90)+" / "+fmtCorr(stAdv.corrAll);
$("slsBtMed").textContent=isFinite(stAdv.med)?fmtSignedUsd(stAdv.med,0):"--";
$("slsBtPct").textContent=(isFinite(stAdv.curPctRank)?Math.round(stAdv.curPctRank*100)+"%":"N/A")+"（"+fmtSignedUsd(stAdv.p25,0)+" ~ "+fmtSignedUsd(stAdv.p75,0)+"）";
$("slsBtSame").textContent=isFinite(stAdv.sameDirPct)?(stAdv.sameDirPct*100).toFixed(1)+"%":"--";
$("slsBtBand").textContent=isFinite(stAdv.inBandPct)?(stAdv.inBandPct*100).toFixed(1)+"%":"--";
$("slsLead1").textContent=fmtCorr(stAdv.leads[1]);
$("slsLead3").textContent=fmtCorr(stAdv.leads[3]);
$("slsLead7").textContent=fmtCorr(stAdv.leads[7]);
$("slsLead14").textContent=fmtCorr(stAdv.leads[14]);
var tb=$("slsOosBody");
if(tb&&stAdv.oos){
tb.innerHTML=
"<tr><td>SLS 线性模型</td><td>"+(stAdv.oos.rmseModel*100).toFixed(2)+"%</td><td>"+(stAdv.oos.r2>=0?"+":"−")+Math.abs(stAdv.oos.r2).toFixed(4)+"</td><td>"+(stAdv.oos.dirModel*100).toFixed(1)+"%</td></tr>"+
"<tr><td>历史均值基准</td><td>"+(stAdv.oos.rmseBase*100).toFixed(2)+"%</td><td>0.0000</td><td>"+(stAdv.oos.dirBase*100).toFixed(1)+"%</td></tr>";
$("slsBtNote").textContent=stAdv.firstDay+" 至 "+stAdv.lastDay+"（"+stAdv.oos.n+" 日样本外）：稳定币与 BTC 存在明显同期相关性（全样本 r="+fmtCorr(stAdv.corrAll)+"），但领先预测能力较弱（样本外 R²="+stAdv.oos.r2.toFixed(4)+"），相关性不代表因果关系。";
}
}
}
function bind(){
var infoBtn=$("slsInfoBtn"),infoPanel=$("slsInfoPanel");
if(infoBtn&&infoPanel){
infoBtn.addEventListener("click",function(){
var open=infoPanel.classList.toggle("open");
infoBtn.setAttribute("aria-expanded",open?"true":"false");
});
}
var refBtn=$("slsRefreshBtn");
if(refBtn)refBtn.addEventListener("click",function(){loadData(true)});
var scopeSeg=$("slsScopeSeg");
if(scopeSeg)scopeSeg.addEventListener("click",function(e){
var b=e.target.closest("button[data-scope]");if(!b)return;
state.scope=b.getAttribute("data-scope");state.hoverIdx=-1;
scopeSeg.querySelectorAll("button").forEach(function(x){var on=x===b;x.classList.toggle("active",on);x.setAttribute("aria-selected",on?"true":"false")});
render();
});
var winSeg=$("slsWinSeg");
if(winSeg)winSeg.addEventListener("click",function(e){
var b=e.target.closest("button[data-win]");if(!b)return;
state.advWin=+b.getAttribute("data-win");state.hoverIdx=-1;
winSeg.querySelectorAll("button").forEach(function(x){var on=x===b;x.classList.toggle("active",on);x.setAttribute("aria-selected",on?"true":"false")});
render();
});
var simModes=$("slsSimModes");
if(simModes)simModes.addEventListener("click",function(e){
var b=e.target.closest("button[data-mode]");if(!b)return;
state.simMode=b.getAttribute("data-mode");
simModes.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b)});
renderSim();
});
var deltaInp=$("slsSimDelta"),coefInp=$("slsSimCoef");
if(deltaInp)deltaInp.addEventListener("input",renderSim);
if(coefInp)coefInp.addEventListener("input",function(){
if(state.simMode!=="custom"){
state.simMode="custom";
var sm=$("slsSimModes");
if(sm)sm.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x.getAttribute("data-mode")==="custom")});
}
renderSim();
});
var presets=$("slsSimPresets");
if(presets)presets.addEventListener("click",function(e){
var b=e.target.closest("button[data-delta]");if(!b||!deltaInp)return;
deltaInp.value=b.getAttribute("data-delta");
renderSim();
});
var cv=$("slsChartCv");
if(cv){
var onMove=function(clientX){
var st=getStats(state.scope,state.advWin);if(!st||!st.rows.length)return;
var rect=cv.getBoundingClientRect(),n=Math.min(90,st.rows.length);
var padL=48,padR=10,pw=rect.width-padL-padR;
var rel=(clientX-rect.left-padL)/Math.max(1,pw);
state.hoverIdx=Math.max(0,Math.min(n-1,Math.round(rel*(n-1))));
drawChart(st);
};
cv.addEventListener("mousemove",function(e){onMove(e.clientX)});
cv.addEventListener("touchmove",function(e){if(e.touches&&e.touches[0])onMove(e.touches[0].clientX)},{passive:true});
cv.addEventListener("mouseleave",function(){state.hoverIdx=-1;var st=getStats(state.scope,state.advWin);if(st)drawChart(st)});
}
var advFold=$("slsAdvFold");
if(advFold)advFold.addEventListener("toggle",function(){
var h=advFold.querySelector(".sls-fold-hint");
if(h)h.textContent=advFold.open?"收起":"公式 · 趋势 · 计算器 · 回测";
if(advFold.open){var st=getStats(state.scope,state.advWin);if(st)drawChart(st)}
});
window.addEventListener("resize",function(){if($("slsAdvFold")&&$("slsAdvFold").open){var st=getStats(state.scope,state.advWin);if(st)drawChart(st)}});
}
window.__sgSLS={
getMinDeltaUsd:function(){return MIN_DELTA_USD},
setMinDeltaUsd:function(v){if(typeof v==="number"&&v>=0){MIN_DELTA_USD=v;seriesCache={};if(state.data)render()}},
alignSeries:alignSeries,
computeSlsPoint:computeSlsPoint,
classifySensitivity:classifySensitivity,
buildMarketInterpretation:buildMarketInterpretation,
computeWindowSeries:computeWindowSeries,
simulateScenario:simulateScenario,
pearson:pearson,
quantile:quantile,
refresh:function(){return loadData(true)}
};
function init(){
if(!$("slsCard"))return;
bind();
loadData(false);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
var LS_KEY="btc_price_prob_v1",REFRESH_MS=60000,CACHE_MAX_AGE=15*60*1000;
var MONTHS={JAN:1,FEB:2,MAR:3,APR:4,MAY:5,JUN:6,JUL:7,AUG:8,SEP:9,OCT:10,NOV:11,DEC:12};
var LADDER_PCTS=[0.50,0.30,0.20,0.10,0.05,-0.05,-0.10,-0.20,-0.30,-0.50];
var state={
spot:0,termCurve:[],hvMap:{},polyMarkets:[],
sourceKind:"none",sourceLabel:"",updatedTs:0,stale:false,staleMsg:"",
days:30,customDate:"",targetPrice:null,userEditedTarget:false,loading:false,retryCount:0
};
function $(id){return document.getElementById(id)}
function getJson(url,ms){return typeof tryFetch==="function"?tryFetch(url,ms||15000):fetch(url).then(function(r){if(!r.ok)throw new Error("HTTP "+r.status);return r.json()})}
function fmtUsd(v,dec){if(!isFinite(v))return "--";return "$"+v.toLocaleString("en-US",{minimumFractionDigits:dec||0,maximumFractionDigits:dec||0})}
function fmtPctSigned(v){if(!isFinite(v))return "--";return (v>0?"+":(v<0?"−":""))+Math.abs(v*100).toFixed(2)+"%"}
function fmtProb(p){if(!isFinite(p))return "--";var pct=Math.max(0,Math.min(100,p*100));return pct>=99.95?"99.9%":(pct>0&&pct<0.1?"<0.1%":pct.toFixed(1)+"%")}
// --- Pure Mathematical Core (exposed via window.__sgPriceProb for strict unit testing) ---
// Standard Normal CDF (Abramowitz & Stegun 7.1.26, max error < 1.5e-7)
function normCdf(x){
if(x<-8)return 0;if(x>8)return 1;
var sign=x<0?-1:1,ax=Math.abs(x)/Math.SQRT2;
var t=1/(1+0.3275911*ax);
var erf=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-ax*ax);
return 0.5*(1+sign*erf);
}
// Exact First Passage (One-Touch) Probability under GBM with drift mu = -0.5 * sigma^2
// Guarantees:
//   1. Strictly > terminal N(d2) (never substitutes Delta or N(d2))
//   2. Strictly non-decreasing in total variance V = sigma^2 * T (and thus in T)
//   3. Strictly non-increasing in |ln(K/S0)| for same direction
function firstPassageProb(spot,target,days,sigmaAnnual){
if(!(spot>0)||!(target>0)||!(days>0)||!(sigmaAnnual>0))return NaN;
if(Math.abs(target-spot)/spot<1e-9)return 1;
var T=days/365,varT=sigmaAnnual*sigmaAnnual*T,sT=Math.sqrt(varT);
if(!(sT>0))return 0;
var p;
if(target>spot){
var b=Math.log(target/spot);
var d1=(-b-0.5*varT)/sT,d2=(-b+0.5*varT)/sT;
p=normCdf(d1)+(spot/target)*normCdf(d2);
}else{
var m=Math.log(spot/target);
var e1=(-m+0.5*varT)/sT,e2=(-m-0.5*varT)/sT;
// Note: exp(-2*mu*m/sigma^2) = exp(+m) = spot/target; guard overflow via log-space if needed
var term2=e2<-7?0:(spot/target)*normCdf(e2);
p=normCdf(e1)+term2;
}
return Math.max(0,Math.min(1,p));
}
// Build arbitrage-free monotone total-variance term curve from Deribit option summaries
function buildDeribitTermCurve(summaries,nowMs){
if(!Array.isArray(summaries)||!summaries.length)return [];
var now=nowMs||Date.now(),byExp={};
for(var i=0;i<summaries.length;i++){
var r=summaries[i];if(!r||!r.instrument_name)continue;
var iv=+r.mark_iv,und=+r.underlying_price;
if(!(iv>5&&iv<400)||!(und>100))continue;
var m=/^BTC-(\d{1,2})([A-Z]{3})(\d{2})-(\d+)-([CP])$/.exec(r.instrument_name);
if(!m)continue;
var mon=MONTHS[m[2]];if(!mon)continue;
var expMs=Date.UTC(2000+(+m[3]),mon-1,+m[1],8,0,0);
var days=(expMs-now)/86400000;
if(days<0.5)continue;
var k=m[3]+m[2]+m[1];
if(!byExp[k])byExp[k]={days:days,und:und,opts:[]};
byExp[k].opts.push({strike:+m[4],iv:iv/100,oi:+r.open_interest||0});
}
var curve=[];
Object.keys(byExp).forEach(function(k){
var g=byExp[k];if(g.opts.length<2)return;
// Pick ATM IV (average of up to 2 strikes closest to underlying)
g.opts.sort(function(a,b){return Math.abs(a.strike-g.und)-Math.abs(b.strike-g.und)});
var atmIv=g.opts.length>=2?(g.opts[0].iv+g.opts[1].iv)/2:g.opts[0].iv;
var T=g.days/365;
curve.push({days:g.days,atmIv:atmIv,totalVar:atmIv*atmIv*T,opts:g.opts.slice(0,40)});
});
curve.sort(function(a,b){return a.days-b.days});
// Enforce non-decreasing total variance (eliminates stale calendar arbitrage & guarantees time-monotonicity)
var maxV=0;
for(var j=0;j<curve.length;j++){
if(curve[j].totalVar<maxV){
curve[j].totalVar=maxV;
curve[j].atmIv=Math.sqrt(maxV/(curve[j].days/365));
}else{
maxV=curve[j].totalVar;
}
}
return curve;
}
// Interpolate annualized IV for any target horizon (days) using monotone total variance V(T)
function interpolateTermIv(termCurve,days){
if(!termCurve||!termCurve.length||!(days>0))return NaN;
var T=days/365;
if(days<=termCurve[0].days){
// Scale total variance proportionally below shortest expiry (keeps V(T) strictly increasing from 0)
return termCurve[0].atmIv;
}
var last=termCurve[termCurve.length-1];
if(days>=last.days){
// Extrapolate with constant forward variance rate beyond longest expiry
var vExt=last.totalVar+last.atmIv*last.atmIv*(T-last.days/365);
return Math.sqrt(vExt/T);
}
for(var i=1;i<termCurve.length;i++){
var a=termCurve[i-1],b=termCurve[i];
if(days<=b.days){
var w=(days-a.days)/(b.days-a.days);
var vInterp=a.totalVar+w*(b.totalVar-a.totalVar);
return Math.sqrt(Math.max(1e-8,vInterp)/T);
}
}
return last.atmIv;
}
// Historical realized volatility fallback from daily BTC closes (annualized sqrt(365))
function computeRealizedVol(prices,lookbackDays){
if(!Array.isArray(prices)||prices.length<15)return NaN;
var win=Math.min(prices.length-1,Math.max(14,lookbackDays||60));
var slice=prices.slice(prices.length-1-win);
var rets=[];
for(var i=1;i<slice.length;i++){
if(slice[i]>0&&slice[i-1]>0)rets.push(Math.log(slice[i]/slice[i-1]));
}
if(rets.length<10)return NaN;
var mean=rets.reduce(function(a,b){return a+b},0)/rets.length;
var sq=rets.reduce(function(a,b){return a+(b-mean)*(b-mean)},0)/(rets.length-1);
return Math.sqrt(sq*365);
}
// Round dynamic target price cleanly based on magnitude
function niceTargetPrice(raw){
if(!(raw>0))return 1;
var step=raw>=50000?1000:(raw>=10000?500:(raw>=1000?100:10));
return Math.max(step,Math.round(raw/step)*step);
}
// Generate dynamic ±5%, ±10%, ±20%, ±30%, ±50% ladder with guaranteed directional monotonicity
function buildLadder(spot,days,sigma){
if(!(spot>0)||!(days>0)||!(sigma>0))return [];
var rows=LADDER_PCTS.map(function(pct){
var price=niceTargetPrice(spot*(1+pct));
var prob=firstPassageProb(spot,price,days,sigma);
return {pct:pct,price:price,dir:pct>0?"up":"dn",prob:prob};
});
return rows;
}
function getActiveSigma(days){
if(state.termCurve&&state.termCurve.length){
var iv=interpolateTermIv(state.termCurve,days);
if(isFinite(iv)&&iv>0)return {sigma:iv,kind:"opt",label:"期权模型估算 · Deribit IV"};
}
var hvKey=days<=14?"30":(days<=60?"60":(days<=150?"90":"180"));
var hv=state.hvMap[hvKey]||state.hvMap["60"]||state.hvMap["90"];
if(isFinite(hv)&&hv>0)return {sigma:hv,kind:"hv",label:"历史波动率估算（备用）"};
return {sigma:NaN,kind:"none",label:"数据不足"};
}
// Optional Polymarket matching (ONLY when exact target price within ±2%, same direction & close expiry)
function matchPolymarket(target,dir,days){
if(!state.polyMarkets||!state.polyMarkets.length||!(target>0))return null;
var deadlineMs=Date.now()+days*86400000;
for(var i=0;i<state.polyMarkets.length;i++){
var pm=state.polyMarkets[i];
if(pm.dir!==dir)continue;
if(Math.abs(pm.target-target)/target>0.02)continue;
if(Math.abs(pm.endMs-deadlineMs)>15*86400000)continue;
return pm;
}
return null;
}
// --- Data Fetching, Caching, Retry & Fallback ---
function readCache(){try{var c=JSON.parse(localStorage.getItem(LS_KEY)||"null");return (c&&c.spot>0)?c:null}catch(e){return null}}
function writeCache(){
try{
localStorage.setItem(LS_KEY,JSON.stringify({
spot:state.spot,
termCurve:state.termCurve.map(function(x){return {days:x.days,atmIv:x.atmIv,totalVar:x.totalVar}}),
hvMap:state.hvMap,
sourceKind:state.sourceKind,
updatedTs:state.updatedTs
}));
}catch(e){}
}
function mainState(){try{return typeof S!=="undefined"&&S?S:(window.S||null)}catch(e){return window.S||null}}
async function loadFallbackHv(){
var ps=[];
var ms0=mainState();
if(ms0&&Array.isArray(ms0.bvRows)&&ms0.bvRows.length>40){
ps=ms0.bvRows.map(function(r){return +r.p}).filter(function(v){return v>0});
}
if(ps.length<40&&window.__sgV28&&typeof window.__sgV28.json==="function"){
try{
var st=await window.__sgV28.json("./data/stablecoins.json",false,6000);
if(st&&Array.isArray(st.p))ps=st.p.map(Number).filter(function(v){return v>0});
}catch(e){}
}
if(ps.length<40){
try{
var ch=window.__sgV28?await window.__sgV28.charts(false):null;
var cArr=(ch&&ch.daily&&Array.isArray(ch.daily.price))?ch.daily.price
:(ch&&ch.priceAll&&Array.isArray(ch.priceAll.v))?ch.priceAll.v
:(ch&&Array.isArray(ch.p))?ch.p:null;
if(cArr)ps=cArr.map(Number).filter(function(v){return v>0});
}catch(e){}
}
if(ps.length<40&&typeof DAILY!=="undefined"&&Array.isArray(DAILY)&&DAILY.length>40){
ps=DAILY.map(function(r){return +(Array.isArray(r)?r[4]:r&&r.close)}).filter(function(v){return v>0});
}
var out={};
[30,60,90,180].forEach(function(w){
var v=computeRealizedVol(ps,w);
if(isFinite(v)&&v>0.05)out[String(w)]=v;
});
return out;
}
async function loadPolymarketTouch(){
try{
var arr=await getJson("https://gamma-api.polymarket.com/events?closed=false&limit=30&tag=bitcoin",10000);
if(!Array.isArray(arr))return [];
var out=[];
arr.forEach(function(ev){
var ms=(ev&&ev.markets)||[];
ms.forEach(function(m){
var q=String(m.question||"");
var hit=/bitcoin|btc/i.test(q)&&/\$?(\d{2,3})[,.]?(\d{3})|\$?(\d{2,3})k/i.exec(q);
var isUp=/reach|hit|above|over/i.test(q),isDn=/dip|drop|below|under|fall/i.test(q);
if(!hit||(!isUp&&!isDn))return;
var tgt=hit[3]?+hit[3]*1000:+(hit[1]+hit[2]);
var op=m.outcomePrices;if(typeof op==="string"){try{op=JSON.parse(op)}catch(e){op=null}}
var prob=Array.isArray(op)&&op.length?+op[0]:NaN;
var endMs=Date.parse(m.endDate||ev.endDate||"");
if(tgt>1000&&isFinite(prob)&&prob>=0&&prob<=1&&isFinite(endMs)&&endMs>Date.now()){
out.push({target:tgt,dir:isDn&&!isUp?"dn":"up",prob:prob,endMs:endMs,title:q});
}
});
});
return out;
}catch(e){return []}
}
async function refreshData(force){
if(state.loading)return;
state.loading=true;
var tag=$("ppSrcTag");if(tag&&!state.spot)tag.textContent="加载中…";
try{
var [idxRes,optRes,hvMap,polyRes]=await Promise.all([
getJson("https://www.deribit.com/api/v2/public/get_index_price?index_name=btc_usd",12000).catch(function(){return null}),
getJson("https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option",15000).catch(function(){return null}),
loadFallbackHv().catch(function(){return {}}),
(force||!state.polyMarkets.length)?loadPolymarketTouch():Promise.resolve(state.polyMarkets)
]);
var ms1=mainState();
var liveSpot=(idxRes&&idxRes.result&&+idxRes.result.index_price>0)?+idxRes.result.index_price:((ms1&&+ms1.price>0)?+ms1.price:0);
var curve=(optRes&&Array.isArray(optRes.result))?buildDeribitTermCurve(optRes.result,Date.now()):[];
if(Object.keys(hvMap).length)state.hvMap=hvMap;
if(Array.isArray(polyRes))state.polyMarkets=polyRes;
if(liveSpot>0&&(curve.length>0||Object.keys(state.hvMap).length>0)){
state.spot=liveSpot;
if(curve.length>0){
state.termCurve=curve;
state.sourceKind="opt";
state.stale=false;state.staleMsg="";
}else{
state.termCurve=[];
state.sourceKind="hv";
state.stale=false;state.staleMsg="Deribit 期权接口暂不可用，已切换至本站 BTC 历史波动率备用模型。";
}
state.updatedTs=Date.now();
state.retryCount=0;
if(!state.userEditedTarget||!(state.targetPrice>0)){
state.targetPrice=niceTargetPrice(state.spot*0.8);
var inp=$("ppTargetInput");if(inp)inp.value=state.targetPrice;
}
writeCache();
}else{
throw new Error("no live spot or vol");
}
}catch(e){
var c=readCache();
if(state.spot>0||c){
if(!state.spot&&c){
state.spot=c.spot;state.termCurve=c.termCurve||[];state.hvMap=c.hvMap||{};
state.sourceKind=c.sourceKind||"hv";state.updatedTs=c.updatedTs||0;
if(!state.targetPrice){state.targetPrice=niceTargetPrice(state.spot*0.8);var inp=$("ppTargetInput");if(inp)inp.value=state.targetPrice}
}
state.stale=true;
state.staleMsg="行情或期权接口请求失败，已保留上次有效数据（数据已过期）。";
}else{
state.stale=true;
state.staleMsg="暂无法获取实时价格与波动率数据，点按「更新」重试。";
}
}finally{
state.loading=false;
render();
}
}
function fmtTime(ts){
if(!ts)return "尚未更新";
var d=new Date(ts);
return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")+":"+String(d.getSeconds()).padStart(2,"0");
}
function deadlineStr(days){
return new Date(Date.now()+days*86400000).toISOString().slice(0,10);
}
function render(){
var ms2=mainState();
var spot=state.spot||((ms2&&+ms2.price>0)?+ms2.price:0);
var staleBar=$("ppStaleBar");
if(staleBar){
if(state.staleMsg){staleBar.textContent=state.staleMsg;staleBar.className="pp-stale-bar show"}
else{staleBar.textContent="";staleBar.className="pp-stale-bar"}
}
$("ppSpotVal").textContent=spot>0?fmtUsd(spot,2):"--";
var volInfo=getActiveSigma(state.days);
var tag=$("ppSrcTag");
if(tag){
if(state.stale){tag.textContent="数据已过期";tag.className="pp-src-tag stale"}
else if(volInfo.kind==="opt"){tag.textContent="期权模型估算";tag.className="pp-src-tag opt"}
else if(volInfo.kind==="hv"){tag.textContent="历史波动率备用";tag.className="pp-src-tag hv"}
else{tag.textContent="等待数据";tag.className="pp-src-tag"}
}
var days=state.days,target=state.targetPrice;
var dl=deadlineStr(days);
$("ppLadderSub").textContent="未来 "+Math.round(days)+" 天内触及";
var descEl=$("ppResDesc"),probEl=$("ppResProb"),pctEl=$("ppResPct"),fillEl=$("ppResFill"),subEl=$("ppResSub"),polyRow=$("ppPolyRow");
if(!(spot>0)||!(volInfo.sigma>0)){
descEl.textContent="等待实时价格与波动率数据…";
probEl.textContent="--";probEl.className="pp-res-prob neu num";
pctEl.textContent="--";pctEl.className="pp-res-pct num";
fillEl.style.width="0%";fillEl.className="pp-res-fill neu";
if(polyRow)polyRow.className="pp-poly-row";
}else if(!(target>0)||!isFinite(target)){
descEl.textContent="请输入大于 0 的有效目标价格";
probEl.textContent="--";probEl.className="pp-res-prob neu num";
pctEl.textContent="--";pctEl.className="pp-res-pct num";
fillEl.style.width="0%";fillEl.className="pp-res-fill neu";
if(polyRow)polyRow.className="pp-poly-row";
}else{
var isUp=target>=spot,dir=isUp?"up":"dn",chg=(target-spot)/spot;
var prob=firstPassageProb(spot,target,days,volInfo.sigma);
var actTxt=Math.abs(chg)<1e-4?"维持现价":(isUp?"上涨触及 ":"下跌触及 ");
descEl.textContent="未来 "+Math.round(days)+" 天内"+actTxt+fmtUsd(target,0)+" 的概率";
probEl.textContent=fmtProb(prob);
probEl.className="pp-res-prob num "+(Math.abs(chg)<1e-4?"neu":dir);
pctEl.textContent=fmtPctSigned(chg);
pctEl.className="pp-res-pct num "+(Math.abs(chg)<1e-4?"":dir);
fillEl.style.width=Math.max(2,Math.min(100,prob*100)).toFixed(1)+"%";
fillEl.className="pp-res-fill "+(Math.abs(chg)<1e-4?"neu":dir);
subEl.textContent="首次触及概率（First Passage）· "+(volInfo.kind==="opt"?"期权 IV ":"历史波动率 ")+(volInfo.sigma*100).toFixed(1)+"% · 截止 "+dl+" UTC";
var pm=matchPolymarket(target,dir,days);
if(polyRow){
if(pm){
$("ppPolyLabel").textContent="Polymarket 同条件市场合约";
$("ppPolyVal").textContent=fmtProb(pm.prob);
polyRow.className="pp-poly-row show";
}else{
polyRow.className="pp-poly-row";
}
}
}
// Dynamic ladder (±5%, ±10%, ±20%, ±30%, ±50%)
var ladEl=$("ppLadder");
if(ladEl&&spot>0&&volInfo.sigma>0){
var rows=buildLadder(spot,days,volInfo.sigma);
var upRows=rows.filter(function(r){return r.dir==="up"});
var dnRows=rows.filter(function(r){return r.dir==="dn"});
var renderRow=function(r){
var isAct=target>0&&Math.abs(r.price-target)<1;
var wPct=Math.max(2,Math.min(100,r.prob*100)).toFixed(1);
return '<button type="button" class="pp-row'+(isAct?" active":"")+'" data-p="'+r.price+'">'+
'<span class="pp-row-p '+r.dir+'">'+fmtUsd(r.price,0)+'</span>'+
'<span class="pp-row-bar"><i class="'+r.dir+'" style="width:'+wPct+'%"></i></span>'+
'<span class="pp-row-v">'+fmtProb(r.prob)+'</span>'+
'</button>';
};
var spotDiv='<div class="pp-spot-div"><b>'+fmtUsd(spot,0)+'</b><span>当前现价</span></div>';
ladEl.innerHTML=upRows.map(renderRow).join("")+spotDiv+dnRows.map(renderRow).join("");
}
$("ppFootMeta").textContent=volInfo.label+(volInfo.sigma>0?" · 波动率 "+(volInfo.sigma*100).toFixed(1)+"%":"")+" · 截止 "+dl+" UTC";
$("ppFootTime").textContent=(state.stale?"已过期 · ":"更新于 ")+fmtTime(state.updatedTs);
}
function bind(){
var refBtn=$("ppRefreshBtn");
if(refBtn)refBtn.addEventListener("click",function(){refreshData(true)});
var perSeg=$("ppPeriods"),dateRow=$("ppDateRow"),dateInp=$("ppDateInput");
if(perSeg)perSeg.addEventListener("click",function(e){
var b=e.target.closest("button[data-days]");if(!b)return;
perSeg.querySelectorAll("button").forEach(function(x){var on=x===b;x.classList.toggle("active",on);x.setAttribute("aria-selected",on?"true":"false")});
var dAttr=b.getAttribute("data-days");
if(dAttr==="custom"){
if(dateRow)dateRow.classList.add("show");
if(dateInp){
var minD=new Date(Date.now()+86400000).toISOString().slice(0,10);
dateInp.min=minD;
if(!dateInp.value)dateInp.value=deadlineStr(45);
var diff=(Date.parse(dateInp.value+"T08:00:00Z")-Date.now())/86400000;
if(diff>=1)state.days=Math.min(1095,diff);
}
}else{
if(dateRow)dateRow.classList.remove("show");
state.days=+dAttr;
}
render();
});
if(dateInp)dateInp.addEventListener("change",function(){
var ms=Date.parse(dateInp.value+"T08:00:00Z");
if(isFinite(ms)&&ms>Date.now()+3600000){
state.days=Math.min(1095,(ms-Date.now())/86400000);
render();
}
});
var tgtInp=$("ppTargetInput");
if(tgtInp)tgtInp.addEventListener("input",function(){
var v=parseFloat(tgtInp.value);
state.userEditedTarget=true;
state.targetPrice=(isFinite(v)&&v>0)?v:null;
render();
});
var card=$("priceProbCard");
if(card)card.addEventListener("click",function(e){
var qb=e.target.closest("button.pp-quick-btn");
if(qb&&state.spot>0){
var q=parseFloat(qb.getAttribute("data-q"));
state.userEditedTarget=true;
state.targetPrice=niceTargetPrice(state.spot*(1+q));
if(tgtInp)tgtInp.value=state.targetPrice;
render();return;
}
var row=e.target.closest("button.pp-row[data-p]");
if(row){
state.userEditedTarget=true;
state.targetPrice=+row.getAttribute("data-p");
if(tgtInp)tgtInp.value=state.targetPrice;
render();
}
});
// 60-second visibility-guarded auto-refresh
setInterval(function(){
if(document.visibilityState==="visible")refreshData(false);
},REFRESH_MS);
}
window.__sgPriceProb={
normCdf:normCdf,
firstPassageProb:firstPassageProb,
buildDeribitTermCurve:buildDeribitTermCurve,
interpolateTermIv:interpolateTermIv,
computeRealizedVol:computeRealizedVol,
buildLadder:buildLadder,
niceTargetPrice:niceTargetPrice,
refresh:function(){return refreshData(true)}
};
function init(){
if(!$("priceProbCard"))return;
var c=readCache();
if(c){
state.spot=c.spot;state.termCurve=c.termCurve||[];state.hvMap=c.hvMap||{};
state.sourceKind=c.sourceKind||"hv";state.updatedTs=c.updatedTs||0;
state.targetPrice=niceTargetPrice(state.spot*0.8);
var inp=$("ppTargetInput");if(inp)inp.value=state.targetPrice;
render();
}
bind();
refreshData(false);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V2.0：美国现货比特币 ETF 资金流（复用稳定币流动性 Apple Finance 统一设计体系）
// 数据：TFTC「The Commoner Bitcoin ETF Tracker」公开文件（CC BY 4.0，需署名），按实际交易日披露，不虚构周末/休市数据。
var URL_LOCAL="./data/etf-flows.json",URL_ALL="https://www.tftc.io/bitcoin-etf-flows/data.json",KEY="btc_etf_flows_v1",TTL=60*60*1000;
var RANGES=[
{d:1,zh:"1天",en:"1D"},
{d:7,zh:"7天",en:"7D"},
{d:30,zh:"30天",en:"30D"},
{d:90,zh:"90天",en:"90D"},
{d:183,zh:"半年",en:"6M"},
{d:365,zh:"1年",en:"1Y"},
{d:1095,zh:"3年",en:"3Y"},
{d:0,zh:"全部",en:"All"}
];
var D=null,sel="t",gran="d",range=90,hover=-1,map=null,loading=false,failed=false,infoOpen=false,staleMsg="";
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function css(n,f){var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}
function isDark(){return document.documentElement.getAttribute("data-theme")==="dark"}
function m$(v,sign){
if(v==null||!isFinite(v))return "—";
var a=Math.abs(v),s=v<0?"−":(sign&&v>0?"+":"");
if(a>=1e9)return s+"$"+(a/1e9).toFixed(2)+"B";
if(a>=1e6)return s+"$"+(a/1e6).toFixed(a>=1e8?0:1)+"M";
if(a>=1e3)return s+"$"+Math.round(a/1e3)+"K";
return "$0";
}
function ax$(v){
if(!isFinite(v)||Math.abs(v)<1)return "0";
var a=Math.abs(v),s=v<0?"−":"";
if(a>=1e9){var b=a/1e9;return s+"$"+(Math.abs(b-Math.round(b))<0.05?Math.round(b):b.toFixed(1))+"B"}
if(a>=1e6){var m=a/1e6;return s+"$"+Math.round(m)+"M"}
return s+"$"+Math.round(a/1e3)+"K";
}
function pct(v){if(v==null||!isFinite(v))return "—";return (v>0?"+":v<0?"−":"")+Math.abs(v).toFixed(2)+"%"}
function cls(v){return v>0?"up":v<0?"dn":""}
function ok(o){return o&&Array.isArray(o.d)&&o.d.length>20&&['t','i','f','p'].every(k=>Array.isArray(o[k])&&o[k].length===o.d.length)&&o.t.every(Number.isFinite)&&o.d.every((d,i)=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&(!i||o.d[i-1]<d))}
function pack(j){
var o={ts:Date.now(),thru:j.updatedThrough||"",d:[],t:[],i:[],f:[],p:[],aum:null};
const unique=new Map();
for(const x of (j.days||[])){
if(!x||typeof x.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x.date)||!Number.isFinite(x.netFlowUsd))continue;
const date=new Date(x.date+"T00:00:00Z");
if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==x.date||date.getUTCDay()%6===0)continue;
unique.set(x.date,x);
}
Array.from(unique.values()).sort((a,b)=>a.date.localeCompare(b.date)).forEach(function(x){
var e=x.perEtfUsd||{},num=function(v){return Number.isFinite(v)?Math.round(v):null};
o.d.push(x.date);o.t.push(Math.round(x.netFlowUsd));o.i.push(num(e.IBIT));o.f.push(num(e.FBTC));
o.p.push(+x.btcCloseUsd||0);
if(x.totalNetAssetsUsd>0)o.aum=Math.round(x.totalNetAssetsUsd);
});
return o;
}
function load(force){
var c=null;try{c=JSON.parse(localStorage.getItem(KEY))}catch(e){}
if(!force&&ok(c)){D=c;if(Date.now()-c.ts<TTL)return Promise.resolve()}
if(loading)return Promise.resolve();
loading=true;if(force){staleMsg="";render()}
var ctl=("AbortController" in window)?new AbortController():null,tm=setTimeout(function(){if(ctl)ctl.abort()},25000);
var isLag=function(o){var ld=o&&o.d&&o.d[o.d.length-1];return !ld||(Date.now()-Date.parse(ld+"T00:00:00Z"))>30*3600*1000};
var getSrc=function(u){
var p=(!force&&u===URL_LOCAL&&window.__sgV28)?window.__sgV28.json(URL_LOCAL,false,8000):fetch(u,{cache:force?"reload":"no-cache",signal:ctl?ctl.signal:undefined}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()});
return p.then(function(j){var o=j&&pack(j);if(!ok(o))throw new Error("shape");return o});
};
var pickNewer=function(a,b){
if(!a)return b;if(!b)return a;
var da=a.d[a.d.length-1]||"",db=b.d[b.d.length-1]||"";
return db>da?b:a;
};
var req=force
? Promise.all([getSrc(URL_LOCAL).catch(function(){return null}),getSrc(URL_ALL).catch(function(){return null})]).then(function(res){
var o=pickNewer(res[0],res[1]);
if(!o)throw new Error("both_failed");
D=o;failed=false;staleMsg="";try{localStorage.setItem(KEY,JSON.stringify(o))}catch(e){}
})
: getSrc(URL_LOCAL).then(function(o){
D=o;failed=false;staleMsg="";try{localStorage.setItem(KEY,JSON.stringify(o))}catch(e){}
if(isLag(o)){
render();
return getSrc(URL_ALL).then(function(up){
var d0=o.d[o.d.length-1]||"",d1=up.d[up.d.length-1]||"";
if(d1>d0||(d1===d0&&up.d.length>=o.d.length)){D=up;try{localStorage.setItem(KEY,JSON.stringify(up))}catch(e){}}
}).catch(function(){});
}
},function(){
return getSrc(URL_ALL).then(function(o){D=o;failed=false;staleMsg="";try{localStorage.setItem(KEY,JSON.stringify(o))}catch(e){}});
});
return req.catch(function(){
failed=!D;
if(D&&force)staleMsg=en()?"Update failed, showing cached":"更新失败，显示缓存数据";
}).then(function(){clearTimeout(tm);loading=false});
}
// 按实际交易日聚合：日 / 周（周一起）/ 自然月；绝不虚构周末或休市日
function bkey(date,g){return g==="m"?date.slice(0,7):g==="w"?"w"+Math.floor((Date.parse(date+"T00:00:00Z")/864e5+3)/7):date}
function buckets(data,targetKey,g){
var arr=data[targetKey],out=[],b=null;
for(var i=0;i<data.d.length;i++){
var k=bkey(data.d[i],g);
if(!b||b.k!==k){b={k:k,d:data.d[i],endD:data.d[i],v:null,p:data.p[i]};out.push(b)}
if(arr[i]!=null)b.v=(b.v||0)+arr[i];
b.endD=data.d[i];
if(data.p[i]>0)b.p=data.p[i];
}
return out;
}
function sumB(B,k){var s=0,c=0;for(var i=Math.max(0,B.length-k);i<B.length;i++)if(B[i].v!=null){s+=B[i].v;c++}return c?s:null}
function streak(B){
var i=B.length-1;while(i>=0&&B[i].v==null)i--;
if(i<0||!B[i].v)return 0;
var sg=B[i].v>0?1:-1,c=0;
for(;i>=0;i--){if(B[i].v==null)continue;if((B[i].v>0?1:B[i].v<0?-1:0)!==sg)break;c++}
return sg*c;
}
function filterByRange(data,targetKey,g,rangeDays){
var allB=buckets(data,targetKey,g);
if(!allB.length)return {list:[],g:g};
if(rangeDays===1){
return {list:[allB[allB.length-1]],g:g};
}
var lastMs=Date.parse(data.d[data.d.length-1]+"T00:00:00Z");
var cut=rangeDays?new Date(lastMs-rangeDays*864e5).toISOString().slice(0,10):"";
var L=cut?allB.filter(function(x){return x.d>=cut}):allB.slice();
if(!L.length)L=[allB[allB.length-1]];
if(g==="d"&&L.length>270){
g="w";
var wAll=buckets(data,targetKey,"w");
L=cut?wAll.filter(function(x){return x.d>=cut}):wAll.slice();
}
return {list:L,g:g};
}
function isStaleTradingDay(lastDate,nowMs){
if(!lastDate)return false;
var ldMs=Date.parse(lastDate+"T00:00:00Z");
if(!isFinite(ldMs))return false;
// Shift to US Eastern (UTC-5) and count Mon-Fri sessions strictly after lastDate
var etNow=new Date((nowMs||Date.now())-5*3600*1000);
var todayUtc=Date.UTC(etNow.getUTCFullYear(),etNow.getUTCMonth(),etNow.getUTCDate());
if(todayUtc<=ldMs)return false;
var wd=0;
for(var t=ldMs+864e5;t<=todayUtc;t+=864e5){
var dow=new Date(t).getUTCDay();
if(dow!==0&&dow!==6)wd++;
}
return wd>=3;
}
function computeMetrics(data,targetKey,g,rangeDays){
var cur=buckets(data,targetKey,g),m=cur.length;
var lastB=m?cur[m-1]:null;
var latestVal=lastB?lastB.v:null;
var status=latestVal==null?"flat":(latestVal>0?"up":(latestVal<0?"dn":"flat"));
var sub1Val=g==="d"?sumB(cur,5):(m>1?cur[m-2].v:null);
var sub2Val=sumB(cur,g==="d"?21:(g==="w"?4:3));
var sk=streak(cur);
// 区间资金流与同期 BTC 涨跌幅（严格基于真实交易日收盘数据）
var daily=buckets(data,targetKey,"d");
var dLen=daily.length;
var rangeFlow=null,btcPct=null;
if(dLen){
if(rangeDays===1){
rangeFlow=daily[dLen-1].v;
if(dLen>=2&&daily[dLen-2].p>0&&daily[dLen-1].p>0){
btcPct=(daily[dLen-1].p-daily[dLen-2].p)/daily[dLen-2].p*100;
}
}else{
var lastMs=Date.parse(data.d[data.d.length-1]+"T00:00:00Z");
var cut=rangeDays?new Date(lastMs-rangeDays*864e5).toISOString().slice(0,10):"";
var slice=cut?daily.filter(function(x){return x.d>=cut}):daily;
if(slice.length){
var s=0,c=0;
slice.forEach(function(x){if(x.v!=null){s+=x.v;c++}});
if(c)rangeFlow=s;
var p0=0,p1=0;
for(var i=0;i<slice.length;i++){if(slice[i].p>0){p0=slice[i].p;break}}
for(var j=slice.length-1;j>=0;j--){if(slice[j].p>0){p1=slice[j].p;break}}
if(p0>0&&p1>0&&slice.length>1)btcPct=(p1-p0)/p0*100;
}
}
}
var cumAll=data.t.reduce(function(a,b){return a+(b||0)},0);
var lastDate=data.d[data.d.length-1]||"";
var stale=isStaleTradingDay(lastDate,Date.now());
return {
lastB:lastB,latestVal:latestVal,status:status,
sub1Val:sub1Val,sub2Val:sub2Val,
rangeFlow:rangeFlow,btcPct:btcPct,
streak:sk,cumAll:cumAll,aum:data.aum,
lastDate:lastDate,stale:stale
};
}
function rangeLabel(d,E){
for(var i=0;i<RANGES.length;i++)if(RANGES[i].d===d)return E?RANGES[i].en:RANGES[i].zh;
return E?"90D":"90天";
}
function draw(){
var cv=$("etfCv");if(!cv||!D)return;
var box=cv.parentElement,W=box.clientWidth,Hh=box.clientHeight;if(!W||!Hh)return;
var dpr=Math.min(3,window.devicePixelRatio||1);
cv.width=Math.round(W*dpr);cv.height=Math.round(Hh*dpr);
var c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,Hh);
var B=filterByRange(D,sel,gran,range),L=B.list,cnt=L.length;if(!cnt)return;
var dark=isDark();
var padL=46,padR=42,padT=10,padB=20,pw=W-padL-padR,ph=Hh-padT-padB;
var mx=0;L.forEach(function(b){if(b.v!=null)mx=Math.max(mx,Math.abs(b.v))});
var raw=(mx||1)/2,mag=Math.pow(10,Math.floor(Math.log10(raw))),f=raw/mag;
var step=[1,1.5,2,2.5,3,4,5,6,8,10].find(function(x){return f<=x})*mag;
var yMax=step*2*1.04;
var pmin=Infinity,pmax=0;
L.forEach(function(b){if(b.p>0){pmin=Math.min(pmin,b.p);pmax=Math.max(pmax,b.p)}});
var hasP=isFinite(pmin)&&pmax>0;
var pStep=10000,pLo=0,pHi=0;
if(hasP){
var pSpan=Math.max(pmax-pmin,pmax*0.08);
var pRaw=pSpan/4,pMag=Math.pow(10,Math.floor(Math.log10(pRaw))),pf=pRaw/pMag;
pStep=[1,2,2.5,5,10].find(function(x){return pf<=x})*pMag;
pLo=Math.max(0,Math.floor((pmin-pStep*0.3)/pStep)*pStep);
pHi=Math.ceil((pmax+pStep*0.3)/pStep)*pStep;
if(pHi<=pLo)pHi=pLo+pStep*4;
}
var slotW=pw/cnt;
var barRatio=cnt<=2?0.24:(cnt<=10?0.48:(cnt<=35?0.64:0.72));
var bw=Math.max(1.5,slotW*barRatio);
var Xc=function(i){return padL+(i+0.5)*slotW};
var Y=function(v){return padT+ph/2-(v/yMax)*(ph/2)};
var YP=function(x){return padT+ph-(x-pLo)/(pHi-pLo)*ph};
var FONT=css("--font-sans","-apple-system,system-ui,sans-serif");
var tx3=dark?"rgba(255,255,255,.48)":"rgba(15,23,42,.48)";
var goldTx=dark?"rgba(216,155,43,.85)":"rgba(184,132,36,.85)";
var grid=dark?"rgba(255,255,255,.07)":"rgba(15,23,42,.07)";
var zeroCol=dark?"rgba(255,255,255,.20)":"rgba(15,23,42,.18)";
var barUp=dark?"rgba(68,178,128,.76)":"rgba(46,139,99,.72)";
var barDn=dark?"rgba(224,114,114,.76)":"rgba(201,91,91,.72)";
var gold="#d89b2b";
// Horizontal grid + Left Y ticks (Flow) + Right Y ticks (BTC Price)
c.font="10px "+FONT;c.textBaseline="middle";
[-2,-1,0,1,2].forEach(function(g,idx){
var yy=Math.round(Y(step*g))+0.5;
c.save();
c.strokeStyle=g===0?zeroCol:grid;c.lineWidth=1;
if(g!==0)c.setLineDash([2,3]);
c.beginPath();c.moveTo(padL,yy);c.lineTo(padL+pw,yy);c.stroke();
c.restore();
c.textAlign="right";c.fillStyle=tx3;
c.fillText(g?ax$(step*g):"0",padL-6,yy);
if(hasP){
var pv=pLo+(pHi-pLo)*(idx/4);
c.textAlign="left";c.fillStyle=goldTx;
c.fillText("$"+Math.round(pv/1e3)+"K",padL+pw+6,yy);
}
});
// Bars (Net ETF flow)
var y0=Y(0);
for(var q=0;q<cnt;q++){
var v=L[q].v;if(v==null||!v)continue;
var y1=Y(v),x=Xc(q)-bw/2,h=Math.abs(y1-y0),top=Math.min(y0,y1);
c.globalAlpha=(hover===q)?1:0.86;
c.fillStyle=v>0?barUp:barDn;
var r=Math.min(2.2,bw/2,h/2);
if(c.roundRect&&r>0.5){
c.beginPath();c.roundRect(x,top,bw,Math.max(1,h),v>0?[r,r,0,0]:[0,0,r,r]);c.fill();
}else{
c.fillRect(x,top,bw,Math.max(1,h));
}
}
c.globalAlpha=1;
// Gold BTC price line
if(hasP){
c.strokeStyle=gold;c.lineWidth=1.8;c.lineJoin="round";c.lineCap="round";
var ptsP=[];
for(q=0;q<cnt;q++){if(L[q].p>0)ptsP.push([Xc(q),YP(L[q].p)])}
if(ptsP.length>=2){
c.beginPath();
ptsP.forEach(function(pt,idx){if(idx===0)c.moveTo(pt[0],pt[1]);else c.lineTo(pt[0],pt[1])});
c.stroke();
}else if(ptsP.length===1){
c.beginPath();c.arc(ptsP[0][0],ptsP[0][1],3.5,0,Math.PI*2);c.fillStyle=gold;c.fill();
}
}
// X-axis labels adapted to range
c.font="10px "+FONT;c.fillStyle=tx3;c.textBaseline="alphabetic";
var MN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
var spanDays=cnt>1?(Date.parse(L[cnt-1].d)-Date.parse(L[0].d))/864e5:0;
if(cnt<=2||spanDays<=45){
var idxs=cnt===1?[0]:(cnt<=3?[0,cnt-1]:[0,Math.floor((cnt-1)/2),cnt-1]);
idxs.forEach(function(xi,pos){
var xx=Xc(xi);
c.textAlign=cnt===1?"center":(pos===0?"left":(pos===idxs.length-1?"right":"center"));
if(cnt>1&&pos===0)xx=Math.max(padL,xx-bw/2);
if(cnt>1&&pos===idxs.length-1)xx=Math.min(padL+pw,xx+bw/2);
c.fillText(L[xi].d.slice(5),xx,Hh-4);
});
}else{
c.textAlign="center";
var lastX=-99,prevM="",isLong=spanDays>400;
for(q=0;q<cnt;q++){
var dd=L[q].d,mk=isLong?dd.slice(0,4):dd.slice(0,7);
if(mk===prevM)continue;
var isFirst=prevM==="";prevM=mk;if(isFirst)continue;
var xx=Xc(q);if(xx-lastX<42||xx<padL+14||xx>padL+pw-14)continue;
lastX=xx;
c.fillText(isLong?dd.slice(0,4):(en()?MN[+dd.slice(5,7)-1]:(+dd.slice(5,7))+"月"),xx,Hh-4);
}
}
// Crosshair on hover/touch
if(hover>=0&&hover<cnt){
var hx=Xc(hover),hb=L[hover];
c.save();c.strokeStyle=dark?"rgba(255,255,255,.28)":"rgba(15,23,42,.24)";c.lineWidth=1;c.setLineDash([3,3]);
c.beginPath();c.moveTo(hx,padT);c.lineTo(hx,padT+ph);c.stroke();c.restore();
if(hasP&&hb.p>0){
c.beginPath();c.arc(hx,YP(hb.p),3.5,0,Math.PI*2);c.fillStyle=gold;c.fill();
c.strokeStyle=dark?"#111":"#fff";c.lineWidth=1.4;c.stroke();
}
}
var lv=$("etfLive");
if(lv){
if(hover>=0&&hover<cnt){
var b=L[hover];
var dLbl=(B.g==="m"?b.d.slice(0,7):b.d)+(B.g==="w"?(en()?" wk":" 当周"):B.g==="m"?(en()?" mo":" 当月"):"");
lv.textContent=dLbl+" · "+m$(b.v,true)+(b.p>0?" · BTC $"+Math.round(b.p).toLocaleString("en-US"):"");
}else{
lv.textContent="";
}
}
map={padL:padL,slotW:slotW,cnt:cnt};
}
// ETF session comparison: dollar values stay unrounded until final formatting.
const ef={n:20,fund:'t',classic:false,info:false,day:'',model:null};
function efSeries(data,n){
const days=data.d.slice(-n),keys=['t','i','f','o'],by={},first=data.d.length-n;
if(first<0||n<1)return null;
for(const key of keys){
let acc=0;
const vals=days.map((_,j)=>{
const i=first+j,t=data.t[i],b=data.i[i],f=data.f[i];
if(key==='o')return [t,b,f].every(Number.isFinite)?t-b-f:null;
return data[key][i];
});
// A missing disclosure does not represent a zero-flow day.
by[key]=vals.every(Number.isFinite)?{vals,acc:vals.map(v=>acc+=v),total:acc}:null;
}
return {days,by,n};
}
const efColor=v=>v>0?'ef-up':v<0?'ef-dn':'';
const efUnit=()=>en()?'USD M':'亿美元';
const efScale=()=>en()?1e6:1e8;
function efFmt(v){
const x=Math.abs(v)/efScale(),p=en()&&x>=1000?0:en()?1:2;
if(v===0)return '0';
return (v>0?'+':'−')+(x<10**(-p)?'<'+(10**(-p)).toFixed(p):x.toFixed(p));
}
function efName(k){return ({t:en()?'All ETFs':'全部 ETF',i:'IBIT',f:'FBTC',o:en()?'Others':'其他 ETF'})[k]}
const efMarks=['','<path fill="currentColor" fill-rule="evenodd" d="M5 3h8.6c6.2 0 7.6 6.2 3.5 8.4C22 13 21.4 21 14 21H5zm4.6 3.8v3.1H13c2.3 0 2.3-3.1 0-3.1zm0 6.6v3.7h3.8c2.7 0 2.7-3.7 0-3.7z"/>','<path d="M3 18 11 5l4.1 7M12 18l4.9-8 4.8 8M7 18l4-6.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round"/>','<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5"/></g>'];
function efPath(a,x,y){return a.map((v,i)=>(i?'L':'M')+x(i).toFixed(2)+' '+y(v).toFixed(2)).join(' ')}
function efSpark(s,key){
const c=s.acc,lo=Math.min(...c),hi=Math.max(...c),color=s.total<0?'var(--ef-neg)':s.total>0?'var(--ef-pos)':'var(--ef-axis)';
const p=efPath(c,i=>2+96*i/(c.length-1),v=>hi===lo?17:29-(v-lo)*25/(hi-lo));
return '<svg class="ef-spark" aria-hidden="true" viewBox="0 0 100 34"><defs><linearGradient id="efGrad'+key+'" x2="0" y2="1"><stop stop-color="'+color+'" stop-opacity=".22"/><stop offset="1" stop-color="'+color+'" stop-opacity="0"/></linearGradient></defs><path d="'+p+'L98 34H2Z" fill="url(#efGrad'+key+')"/><path d="'+p+'" stroke="'+color+'" fill="none" stroke-linejoin="round" stroke-width="1.85" stroke-linecap="round"/></svg>';
}
function efPaint(box,refreshIcon){
const E=en(),T=(zh,eng)=>E?eng:zh;
if(D.d.length<ef.n)ef.n=20;
const m=ef.model=efSeries(D,ef.n),n=m.n,day=m.days[n-1];
const switched=!m.by[ef.fund];if(switched)ef.fund='t';
if(!m.days.includes(ef.day))ef.day='';
const missing=!m.by.o;
const warning=[staleMsg||(isStaleTradingDay(day,Date.now())?T('数据已滞后','Data delayed'):''),switched?T('所选基金披露不全，已切回全部 ETF','Incomplete disclosures. Showing all ETFs.'):missing?T('部分基金数据不全，缺报项显示为 —','Incomplete fund data shown as —'):''].filter(Boolean).join(' · ');
const tabs=[5,20,60].map(i=>'<button type="button" data-ef-n="'+i+'" aria-pressed="'+(i===n)+'" '+(D.d.length<i?'disabled':'')+'>'+i+T(' 日','D')+'</button>').join('');
const funds=['i','f','o'].map((k,i)=>{
const s=m.by[k];
return '<button type="button" class="ef-fund" data-ef-fund="'+k+'" aria-pressed="'+(ef.fund===k)+'" '+(!s?'disabled':'')+'><span class="ef-name"><span class="ef-icon"><svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24">'+efMarks[i+1]+'</svg></span><span><b>'+efName(k)+'</b><small>'+[T('贝莱德','BlackRock'),T('富达','Fidelity'),T('合计','Combined')][i]+'</small></span></span>'+(s?efSpark(s,k)+'<strong class="'+efColor(s.total)+'">'+efFmt(s.total)+'</strong>':'<strong>—</strong>')+'</button>';
}).join('');
const period=m.days[0].replace(/-/g,'.')+' – '+(m.days[0].slice(0,4)===day.slice(0,4)?day.slice(5):day).replace(/-/g,'.');
const source='<a href="https://www.tftc.io/bitcoin-etf-flows" target="_blank" rel="noopener">TFTC</a> · <a href="https://farside.co.uk/btc/" target="_blank" rel="noopener">Farside</a>';
box.innerHTML='<div class="ef"><div class="ef-row"><div class="ef-title" role="heading" aria-level="4">'+T('BTC 现货 ETF','Spot BTC ETFs')+'</div><div class="ef-tabs" role="group" aria-label="'+T('交易日区间','Trading sessions')+'">'+tabs+'</div></div>'
+(warning?'<div role="status" class="ef-warn">'+warning+'</div>':'')
+'<div class="ef-row ef-stats"><div><div class="ef-label" id="efLabel"></div><div id="efTotal" class="ef-amt"></div></div><div><div class="ef-label" id="efDate"></div><div id="efDaily" class="ef-amt"></div></div></div>'
+'<div class="ef-layout"><div><div class="ef-row ef-head"><div class="ef-legend"><span><i></i>'+T('累计净额','Cumulative')+'</span><span><i></i>'+T('<em style="font-style:normal">单日</em>净流入','Inflow')+'</span><span><i></i>'+T('<em style="font-style:normal">单日</em>净流出','Outflow')+'</span></div><span>'+efUnit()+'</span></div>'
+'<div tabindex="0" id="efPlot" role="slider" aria-label="'+T('逐日资金流','Daily ETF flows')+'" aria-valuemin="1" aria-valuemax="'+n+'"></div><div class="ef-row" id="efNote"></div></div>'
+'<div class="ef-side"><div class="ef-row"><b style="font-size:15px">'+T('基金贡献','By fund')+'</b><button type="button" id="efAll" '+(ef.fund==='t'?'disabled':'')+'>'+(ef.fund==='t'?T('近 '+n+' 个交易日',n+' sessions'):'‹ '+T('全部 ETF','All ETFs'))+' · '+efUnit()+'</button></div>'+funds+'</div></div>'
+'<div class="ef-row ef-date"><span>'+period+T(' · 美东',' ET')+'</span><span>'+source+'</span></div>'
+'<div class="ef-row ef-tools"><button type="button" id="efClassic">'+T('BTC 对照 · 更多周期','BTC & ranges')+' ›</button><button type="button" id="efInfo" aria-expanded="'+ef.info+'" aria-controls="efAbout">ⓘ '+T('口径说明','About')+'</button><button id="etfRefBtn" type="button" '+(loading?'disabled':'')+'>'+refreshIcon+(loading?T('更新中','Updating'):T('更新','Update'))+'</button></div>'
+'<div id="efAbout" class="ef-info" '+(ef.info?'':'hidden')+'>'+T('按美东市场已披露的交易日统计。蓝线从区间首日开始累加，柱子为当日净额。滑动查看单日，点基金行筛选。基金贡献始终按整个区间计算，迷你图各自缩放。其他 ETF 取总额减去 IBIT、FBTC。连续天数限于当前区间。','Reported US sessions only. The line sums flows from the first session. Bars show daily net flows. Scrub by date or tap a fund to filter. Fund totals cover the entire range. Sparklines scale independently. Others = total minus IBIT and FBTC. Streaks are limited to the period.')+'<br>TFTC · The Commoner Bitcoin ETF Tracker (<a target="_blank" rel="noopener" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>) · Farside Investors</div></div>';
const plot=$('efPlot');
const pick=e=>{
const r=plot.getBoundingClientRect(),a=ef.axis;
if(!a)return;
const i=Math.max(0,Math.min(n-1,Math.floor((e.clientX-r.left-a.left)/a.step)));
if(i!==efIndex())efSelect(i);
};
plot.onpointerdown=e=>{if(e.isPrimary!==false){plot.setPointerCapture(e.pointerId);pick(e)}};
plot.onpointermove=e=>{if(plot.hasPointerCapture(e.pointerId))pick(e)};
plot.onkeydown=e=>{
const i=efIndex(),to={Home:0,End:n-1,ArrowLeft:i-1,ArrowRight:i+1,ArrowUp:i+1,ArrowDown:i-1}[e.key];
if(Number.isInteger(to)){e.preventDefault();efSelect(Math.min(n-1,Math.max(0,to)))}
};
efGraph();
}
function efIndex(){return ef.day?ef.model.days.indexOf(ef.day):ef.n-1}
function efGraph(){
const plot=$('efPlot');if(!plot||!ef.model)return;
const m=ef.model,n=m.n,s=m.by[ef.fund],unit=efScale(),acc=s.acc.map(v=>v/unit),vals=s.vals.map(v=>v/unit);
const w=plot.clientWidth||310,wide=w>520,H=wide?334:300,top=17,btm=H-147,zero=H-79;
const mx=Math.max(0,...acc),mn=Math.min(0,...acc),raw=(mx-mn)/4||1,base=10**Math.floor(Math.log10(raw));
const tick=([1,1.5,2,2.5,3,4,5,6,8,10,15,20].find(t=>Math.ceil(mx/(t*base))-Math.floor(mn/(t*base))<=4)||20)*base;
const hi=Math.ceil(mx/tick),lo=Math.floor(mn/tick),high=hi===lo?1:hi;
const max=Math.max(...vals.map(Math.abs))||1,pow=10**Math.floor(Math.log10(max)),bmax=Math.ceil(max/pow)*pow;
const label=v=>String(+v.toPrecision(5)),chars=Math.max(...[high*tick,lo*tick,-bmax,tick].map(v=>label(v).length));
const left=Math.max(30,chars*7+8),step=(w-9-left)/n,x=i=>left+step*(i+.5),y=v=>btm-(v/tick-lo)/(high-lo)*(btm-top);
const bw=Math.min(26,step*.65),h=v=>50*v/bmax;
ef.axis={left,step};
let svg='<defs><linearGradient id="efShade" x2="0" y2="1"><stop stop-color="var(--ef-blue)" stop-opacity=".23"/><stop offset="1" stop-color="var(--ef-blue)" stop-opacity=".01"/></linearGradient></defs>';
const grid=(yy,v,z=false)=>'<text text-anchor="end" x="'+(left-8)+'" y="'+(yy+4)+'">'+label(v)+'</text><path d="M'+left+' '+yy+'H'+(w-9)+'" stroke="'+(z?'var(--ef-axis)':'var(--ef-line)')+'" '+(z?'':'stroke-dasharray="3 4"')+'/>';
for(let j=lo;j<=high;j++)svg+=grid(y(j*tick),j*tick,j===0&&lo<0);
svg+=grid(zero,0,true)+grid(zero-50,bmax)+grid(zero+50,-bmax);
const p=efPath(acc,x,y);
svg+='<path d="'+p+'L'+x(n-1)+' '+y(0)+' L'+x(0)+' '+y(0)+'Z" fill="url(#efShade)"/><path d="'+p+'" fill="none" stroke="var(--ef-blue)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>';
svg+='<path id="efHair" d="M0 '+top+'V'+(zero+50)+'" stroke="var(--ef-blue)" opacity=".55" stroke-dasharray="3 3"/>';
vals.forEach((v,i)=>{let hh=Math.abs(h(v));svg+='<rect x="'+(x(i)-bw/2)+'" y="'+(zero-Math.max(0,h(v)))+'" width="'+bw+'" height="'+hh+'" rx="'+Math.min(2.6,bw*.25,hh/2)+'" fill="var(--ef-'+(v>=0?'pos':'neg')+')"/>'});
svg+='<g id="efPoint"><circle r="9" fill="var(--ef-blue)" opacity=".15"/><circle r="5" fill="var(--ef-blue)" stroke="var(--ef-paper)" stroke-width="2"/></g>';
const ticks=Math.min(n,wide?6:w<260?3:4);
for(let j=0;j<ticks;j++){
const i=Math.round((n-1)*j/(ticks-1));
svg+='<text y="'+(H-7)+'" text-anchor="middle" x="'+Math.max(left+12,Math.min(w-17,x(i)))+'">'+m.days[i].slice(5).replace('-','/')+'</text>';
}
plot.innerHTML='<svg aria-hidden="true" viewBox="0 0 '+w+' '+H+'">'+svg+'</svg>';
ef.axis.points=acc.map((v,i)=>[x(i),y(v)]);
efSelect(efIndex());
}
function efSelect(i){
const m=ef.model,s=m.by[ef.fund],d=m.days[i],short=d.slice(5).replace('-','/'),last=i===m.n-1,v=s.acc[i],daily=s.vals[i],E=en();
ef.day=last?'':d;
const [x,y]=ef.axis.points[i];
$('efHair').setAttribute('transform','translate('+x+' 0)');
$('efPoint').setAttribute('transform','translate('+x+' '+y+')');
$('efPlot').querySelectorAll('rect').forEach((bar,j)=>bar.setAttribute('opacity',last||i===j?'1':'.48'));
const who=ef.fund==='t'?'':efName(ef.fund)+' · ';
$('efLabel').textContent=who+(E?(last?m.n+' sessions':'Through '+short)+' net':(last?'近 '+m.n+' 个交易日':'截至 '+short)+(v>0?'净流入':v<0?'净流出':'净额'));
$('efDate').textContent=short+(E?' net':' 单日净额');
for(const [id,num] of [['efTotal',v],['efDaily',daily]]){
const el=$(id);el.className='ef-amt '+efColor(num);
el.textContent=efFmt(num);
const unit=document.createElement('small');unit.textContent=efUnit();el.appendChild(unit);
}
$('efPlot').setAttribute('aria-valuenow',i+1);
$('efPlot').setAttribute('aria-valuetext',d+(E?' daily ':' 单日 ')+efFmt(daily)+(E?' cumulative ':' 累计 ')+efFmt(v)+' '+efUnit());
let run=1;
while(daily&&run<=i&&Math.sign(s.vals[i-run])===Math.sign(daily))run++;
const count=s.vals.slice(0,i+1).filter(t=>t>0).length;
let left=E?count+' inflow days':'区间内净流入 '+count+' 天',right=E?m.n+' sessions':'共 '+m.n+' 个交易日';
if(run>=2){
const net=s.vals.slice(i+1-run,i+1).reduce((a,b)=>a+b,0);
left=E?run+' straight '+(daily>0?'inflow':'outflow')+' days':'连续 '+run+' 个交易日净'+(daily>0?'流入':'流出');
right=efFmt(net)+' '+efUnit();
}
$('efNote').innerHTML='<span><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 14V9m5 5V4m5 10V7m5 7V2"/></svg>'+left+'</span>'+(last?'<span>'+right+'</span>':'<button type="button" id="efEnd">'+(E?'Latest':'回到最新')+'</button>');
}
function efClick(b,box){
if(!b)return false;
if(b.id==='efEnd'){efSelect(ef.n-1);$('efPlot').focus({preventScroll:true});return true}
if(b.id==='efInfo'){ef.info=!ef.info;b.setAttribute('aria-expanded',String(ef.info));$('efAbout').hidden=!ef.info;return true}
if(b.id==='efClassic'||b.id==='efBack'){
ef.classic=b.id==='efClassic';
if(ef.classic){sel=ef.fund==='o'?'t':ef.fund;hover=-1}
render();if(box.getBoundingClientRect().top<70)box.scrollIntoView({block:'start'});
return true;
}
if(!b.dataset.efN&&!b.dataset.efFund&&b.id!=='efAll')return false;
if(b.dataset.efN){ef.n=Number(b.dataset.efN);ef.day=''}
else ef.fund=b.id==='efAll'||ef.fund===b.dataset.efFund?'t':b.dataset.efFund;
const selector=b.dataset.efN?'[data-ef-n="'+ef.n+'"]':b.dataset.efFund?'[data-ef-fund="'+b.dataset.efFund+'"]':'#efPlot';
render();const next=box.querySelector(selector);if(next)next.focus({preventScroll:true});
return true;
}
function render(){
var box=$("etfX");if(!box)return;
var E=en();
var spinCls=loading?" spinning":"";
var refreshIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
if(D&&!ef.classic){map=null;efPaint(box,refreshIcon);return}
var M=D?computeMetrics(D,sel,gran,range):null;
var asOfStr=M&&M.lastDate
?((E?"US Spot Bitcoin ETFs · As of ":"美国现货比特币 ETF · 数据截至 ")+M.lastDate.slice(5))
:(loading?(E?"Updating…":"正在获取数据…"):(E?"US Spot Bitcoin ETFs · Waiting for data":"美国现货比特币 ETF · 等待数据"));
if(staleMsg)asOfStr+=' <span class="stx-stale-dot">· '+staleMsg+'</span>';
else if(M&&M.stale)asOfStr+=' <span class="stx-stale-dot">· '+(E?"Stale":"已滞后")+'</span>';
var headHtml='<div class="stx-hd"><h4 class="stx-title">'+(E?"ETF Flows":"ETF 资金流")+'</h4>'
+'<div class="stx-actions">'
+'<button type="button" class="stx-ref-btn'+spinCls+'" id="etfRefBtn" aria-label="'+(E?"Update":"更新")+'">'+refreshIcon+'<span>'+(E?"Update":"更新")+'</span></button>'
+'<button type="button" class="stx-info-btn" id="etfInfoBtn" aria-expanded="'+(infoOpen?"true":"false")+'" aria-label="'+(E?"About":"指标说明")+'">i</button>'
+'</div></div>'
+'<div class="stx-date">'+asOfStr+'</div>'
+'<div class="stx-info-panel'+(infoOpen?" open":"")+'" id="etfInfoPanel">'
+'<p><strong>'+(E?"Trading Days Only:":"实际交易日口径：")+'</strong>'+(E?"Tracks net USD inflows/outflows across US spot Bitcoin ETFs (Total, BlackRock IBIT, Fidelity FBTC) on actual US market trading days. Weekends and holidays are never fabricated.":"统计美国现货比特币 ETF（全部、贝莱德 IBIT、富达 FBTC）在美股实际交易日的净申赎资金，周末及休市日不虚构数据。")+'</p>'
+'<p><strong>'+(E?"Granularity vs. Range:":"统计粒度与展示范围：")+'</strong>'+(E?"Use Day / Week / Month to set bar aggregation, and 1D–All to set the chart display window.":"上方「日 / 周 / 月」切换单根柱体的聚合周期，下方「1天–全部」切换图表展示的时间范围。")+'</p>'
+'<p><strong>'+(E?"Source:":"数据来源：")+'</strong>'+(E?"TFTC · The Commoner Bitcoin ETF Tracker (CC BY 4.0) with automatic Farside Investors backfill for the latest US trading sessions.":"TFTC · The Commoner Bitcoin ETF Tracker（CC BY 4.0），并由 Farside Investors 自动补齐最新美股交易日。")+'</p>'
+'</div>';
var tgtName=sel==="t"?(E?"All ETFs":"全部 ETF"):(sel==="i"?"IBIT":"FBTC");
var coinRow='<div class="stx-coin-row">'
+'<div class="etf-tgt-grp" role="tablist" aria-label="'+(E?"ETF Target":"ETF 标的")+'">'
+[["t",E?"All ETFs":"全部 ETF"],["i","IBIT"],["f","FBTC"]].map(function(x){
return '<button type="button" class="'+(x[0]===sel?"on":"")+'" data-etf-sel="'+x[0]+'">'+x[1]+'</button>';
}).join("")+'</div>'
+'<div class="etf-gran-grp" role="group" aria-label="'+(E?"Aggregation":"统计周期")+'">'
+[["d",E?"D":"日"],["w",E?"W":"周"],["m",E?"M":"月"]].map(function(x){
return '<button type="button" class="'+(x[0]===gran?"on":"")+'" data-etf-gran="'+x[0]+'">'+x[1]+'</button>';
}).join("")+'</div>'
+'</div>';
var winRow='<div class="stx-win-row" role="tablist" aria-label="'+(E?"Chart range":"时间范围")+'">'
+RANGES.map(function(r){
return '<button type="button" class="'+(r.d===range?"on":"")+'" data-etf-range="'+r.d+'">'+(E?r.en:r.zh)+'</button>';
}).join("")+'</div>';
if(!D){
var unMsg=failed?(E?"ETF flow data temporarily unavailable":"ETF 资金流数据暂不可用"):(E?"Loading ETF flow data…":"正在读取 ETF 资金流数据…");
box.innerHTML=headHtml+coinRow+winRow+'<div class="stx-unavail"><span>'+unMsg+'</span>'+(!loading?'<button type="button" data-etf-retry="1">'+(E?"Retry":"重试")+'</button>':'')+'</div>';
return;
}
var heroPeriod=gran==="d"?(E?"Latest session net flow":"最新交易日净资金流"):(gran==="w"?(E?"This week net flow":"本周净资金流"):(E?"This month net flow":"本月净资金流"));
var unit=gran==="d"?(E?"d":"个交易日"):(gran==="w"?(E?"w":"周"):(E?"m":"个月"));
var skTxt=Math.abs(M.streak)>=2?(E?(" · "+Math.abs(M.streak)+unit+" streak"):(" · 连续 "+Math.abs(M.streak)+" "+unit+"净"+(M.streak>0?"流入":"流出"))):"";
var heroVal=m$(M.latestVal,true);
var heroCls=cls(M.latestVal);
var pillTxt=M.status==="up"?(E?"Net Inflow":"净流入"):(M.status==="dn"?(E?"Net Outflow":"净流出"):(E?"Flat":"持平"));
var s1Lbl=gran==="d"?(E?"Past 5 Sessions":"近5个交易日"):(gran==="w"?(E?"Last Week":"上周"):(E?"Last Month":"上月"));
var s2Lbl=gran==="d"?(E?"Past 1 Month":"近1月"):(gran==="w"?(E?"Past 4 Weeks":"近4周"):(E?"Past 3 Months":"近3月"));
var rLbl=rangeLabel(range,E);
var rFlowLbl=E?(rLbl+" Net Flow"):(range===0?"全部区间净流入":("区间净资金流 ("+rLbl+")"));
var btcLbl=E?("BTC Same-Period ("+rLbl+")"):("同期 BTC 涨跌幅 ("+rLbl+")");
var heroHtml='<div class="stx-hero-lbl">'+tgtName+' · '+heroPeriod+skTxt+'</div>'
+'<div class="stx-hero-row"><div class="stx-hero-val '+heroCls+'">'+heroVal+'</div><span class="stx-pill '+M.status+'">'+pillTxt+'</span></div>'
+'<div class="stx-submetrics">'
+'<div class="stx-subm"><small>'+s1Lbl+'</small><b class="'+cls(M.sub1Val)+'">'+m$(M.sub1Val,true)+'</b></div>'
+'<div class="stx-subm"><small>'+s2Lbl+'</small><b class="'+cls(M.sub2Val)+'">'+m$(M.sub2Val,true)+'</b></div>'
+'<div class="stx-subm"><small>'+rFlowLbl+'</small><b class="'+cls(M.rangeFlow)+'">'+m$(M.rangeFlow,true)+'</b></div>'
+'<div class="stx-subm"><small>'+btcLbl+'</small><b class="'+cls(M.btcPct)+'">'+pct(M.btcPct)+'</b></div>'
+'</div>';
var chartHtml='<div class="stx-leg-row">'
+'<span class="stx-leg-l"><span class="stx-leg-item"><i class="stx-leg-sq" style="background:#2e8b63"></i>'+(E?"Inflow":"净流入")+'</span>'
+'<span class="stx-leg-item"><i class="stx-leg-sq" style="background:#c95b5b"></i>'+(E?"Outflow":"净流出")+'</span></span>'
+'<span class="stx-leg-item"><i class="stx-leg-ln"></i>'+(E?"BTC Price":"BTC 价格")+'</span>'
+'</div>'
+'<span class="stx-live" id="etfLive"></span>'
+'<div class="stx-chart"><canvas id="etfCv" aria-label="'+(E?"ETF net flows and BTC price":"ETF 净资金流与 BTC 价格")+'"></canvas></div>';
var footHtml='<div class="etf-foot-grid">'
+'<div class="etf-foot-item"><small>'+(E?"Cumulative Net Inflow":"上市以来累计净流入")+'</small><b>'+m$(M.cumAll)+'</b></div>'
+'<div class="etf-foot-item"><small>'+(E?"Total ETF AUM":"ETF 资产总规模")+'</small><b>'+(M.aum?m$(M.aum):"—")+'</b></div>'
+'</div>'
+'<div class="etf-src">'+(E?"Source: ":"数据来源：")+'<a href="https://www.tftc.io/bitcoin-etf-flows" target="_blank" rel="noopener">TFTC (CC BY 4.0)</a> · <a href="https://farside.co.uk/btc/" target="_blank" rel="noopener">Farside Investors</a></div>';
box.innerHTML='<button type="button" id="efBack">‹ '+(E?'Back to session flows':'返回双图')+'</button>'+headHtml+coinRow+winRow+heroHtml+chartHtml+footHtml;
draw();
}
function triggerRefresh(){
load(true).then(render).catch(render);
}
window.__sgEtfFlow={
efSeries:efSeries,RANGES:RANGES,pack:pack,buckets:buckets,filterByRange:filterByRange,
computeMetrics:computeMetrics,isStaleTradingDay:isStaleTradingDay,streak:streak,m$:m$,ax$:ax$,pct:pct
};
function init(){
var box=$("etfX");if(!box)return;
box.addEventListener("click",function(e){
if(efClick(e.target.closest&&e.target.closest("button"),box))return;
var t=e.target.closest&&e.target.closest("[data-etf-sel]");
if(t){sel=t.dataset.etfSel;hover=-1;render();return}
var g=e.target.closest&&e.target.closest("[data-etf-gran]");
if(g){
gran=g.dataset.etfGran;
if(gran==="m"&&range>0&&range<90)range=365;
if(gran==="w"&&range>0&&range<30)range=90;
hover=-1;render();return;
}
var b=e.target.closest&&e.target.closest("[data-etf-range]");
if(b){
range=+b.dataset.etfRange;
if((range===1||range===7)&&gran!=="d")gran="d";
hover=-1;render();return;
}
if(e.target.closest&&e.target.closest("#etfRefBtn")){triggerRefresh();return}
if(e.target.closest&&e.target.closest("[data-etf-retry]")){triggerRefresh();return}
if(e.target.closest&&e.target.closest("#etfInfoBtn")){infoOpen=!infoOpen;render();return}
});
var etfRb=$("etfRefreshBtn");
if(etfRb)etfRb.addEventListener("click",triggerRefresh);
var pick=function(ev){
if(!ev.target||ev.target.id!=="etfCv"||!map)return;
var r=ev.target.getBoundingClientRect(),x=ev.clientX-r.left;
hover=Math.max(0,Math.min(map.cnt-1,Math.floor((x-map.padL)/map.slotW)));
draw();
};
box.addEventListener("pointermove",pick);
box.addEventListener("pointerdown",pick);
box.addEventListener("pointerleave",function(){hover=-1;if(D)draw()});
var started=false,go=function(){if(started)return;started=true;render();load(false).then(render)};
(window.__warm=window.__warm||{}).etf=go;
if("IntersectionObserver" in window){
var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();go()}},{rootMargin:"600px 0px"});
io.observe(box.closest("details")||box);
}else go();
if("ResizeObserver" in window){
var lastW=0;
new ResizeObserver(function(){var w=box.clientWidth;if(w&&w!==lastW){lastW=w;if(D){if(ef.classic)draw();else efGraph()}}}).observe(box);
}
window.addEventListener("langchange",function(){render()});
window.addEventListener("themechange",function(){if(D)render()});
document.addEventListener("visibilitychange",function(){if(started&&document.visibilityState==="visible"&&D&&Date.now()-D.ts>TTL)load(false).then(render)});
render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V2.0：BTC 持仓加权资金费率（OI-Weighted Funding Rate）
// 数据源：Binance / Bybit / OKX / Hyperliquid 官方免费公开接口（优先读取 VPS/Actions 预计算静态文件，失败保留缓存，绝不虚构数据）。
var URL_LIVE="./data/funding_rate.json",URL_HIST="./data/funding_rate_history.json";
var KEY_LIVE="btc_funding_live_v1",KEY_HIST="btc_funding_hist_v1";
var LIVE_TTL=5*60*1000,HIST_TTL=60*60*1000;
var EX_LIST=[
{id:"binance",name:"Binance",sym:"BTCUSDT"},
{id:"bybit",name:"Bybit",sym:"BTCUSDT"},
{id:"okx",name:"OKX",sym:"BTC-USDT-SWAP"},
{id:"hyperliquid",name:"Hyperliquid",sym:"BTC"}
];
var RANGES=[
{id:"12h",ms:12*3600000,zh:"12H",en:"12H"},
{id:"1d",ms:24*3600000,zh:"1天",en:"1D"},
{id:"7d",ms:7*86400000,zh:"7天",en:"7D"},
{id:"30d",ms:30*86400000,zh:"30天",en:"30D"},
{id:"90d",ms:90*86400000,zh:"90天",en:"90D"},
{id:"183d",ms:183*86400000,zh:"半年",en:"6M"},
{id:"365d",ms:365*86400000,zh:"1年",en:"1Y"},
{id:"1095d",ms:1095*86400000,zh:"3年",en:"3Y"},
{id:"all",ms:0,zh:"全部",en:"All"}
];
var liveD=null,histD=null,btcMap=null;
var rangeId="365d",smooth="raw",hover=-1,map=null,loading=false,failed=false,infoOpen=false,staleMsg="";
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function css(n,f){var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}
function isDark(){return document.documentElement.getAttribute("data-theme")==="dark"}
// 按实际结算周期转换为 8 小时等效资金费率（小数形式，如 0.0001 = 0.01%）
function normalize8h(rawRate,intervalHours){
var r=+rawRate,h=+intervalHours;
if(!isFinite(r)||!isFinite(h)||!(h>0))return null;
return r*(8/h);
}
// 美元未平仓合约名义价值加权：SUM(rate8h * oiUsd) / SUM(oiUsd)
function computeWeighted(entries){
var num=0,den=0,act=[];
(entries||[]).forEach(function(e){
if(!e)return;
var r=+e.rate8h,oi=+e.oiUsd;
if(isFinite(r)&&isFinite(oi)&&oi>0){
num+=r*oi;den+=oi;act.push(e.exchange);
}
});
if(!(den>0))return {rate8h:null,totalOiUsd:0,active:[]};
return {rate8h:num/den,totalOiUsd:den,active:act};
}
// 市场状态判断（5档规则）
function classifyRegime(rate8h,E){
if(rate8h==null||!isFinite(rate8h))return {code:"unknown",cls:"flat",label:E?"Unavailable":"暂无数据"};
if(rate8h<=-0.0001)return {code:"extreme_bearish",cls:"dn",label:E?"Extreme Bearish":"极度偏空"};
if(rate8h<0)return {code:"bearish",cls:"dn",label:E?"Bearish":"偏空"};
if(rate8h<=0.0001)return {code:"normal",cls:"flat",label:E?"Neutral":"正常"};
if(rate8h<0.0003)return {code:"bullish",cls:"up",label:E?"Bullish":"偏多"};
return {code:"overheated",cls:"up",label:E?"Overheated":"多头过热"};
}
// 历史分位计算（P1 / P5 / P50 / P95 / P99 与当前分位）
function pctAt(sorted,q){
if(!sorted.length)return null;
if(sorted.length===1)return sorted[0];
var pos=(q/100)*(sorted.length-1),lo=Math.floor(pos),hi=Math.min(sorted.length-1,lo+1);
return sorted[lo]+(sorted[hi]-sorted[lo])*(pos-lo);
}
function computePercentiles(vals,curVal){
var arr=(vals||[]).filter(function(x){return x!=null&&isFinite(x)}).slice().sort(function(a,b){return a-b});
if(arr.length<30)return null;
var below=0,eq=0;
if(curVal!=null&&isFinite(curVal)){
for(var i=0;i<arr.length;i++){if(arr[i]<curVal)below++;else if(arr[i]===curVal)eq++}
}
var rank=(curVal!=null&&isFinite(curVal))?Math.round((below+0.5*eq)/arr.length*1000)/10:null;
return {
p1:pctAt(arr,1),p5:pctAt(arr,5),p50:pctAt(arr,50),p95:pctAt(arr,95),p99:pctAt(arr,99),
rank:rank,n:arr.length
};
}
// 时间窗口 SMA（严格基于真实历史点，不虚构插值）
function computeSMA(points,days){
if(!days||days<=0)return (points||[]).map(function(p){return {t:p.t,r:p.r,raw:p.r,oi:p.oi,n:p.n,ex:p.ex}});
var winMs=days*86400000,out=[],j=0,sum=0,cnt=0;
for(var i=0;i<points.length;i++){
var pt=points[i];
if(pt.r!=null&&isFinite(pt.r)){sum+=pt.r;cnt++}
while(j<=i&&pt.t-points[j].t>winMs){
if(points[j].r!=null&&isFinite(points[j].r)){sum-=points[j].r;cnt--}
j++;
}
out.push({t:pt.t,r:cnt>0?sum/cnt:null,raw:pt.r,oi:pt.oi,n:pt.n,ex:pt.ex});
}
return out;
}
function filterWindow(points,rid){
if(!points||!points.length)return [];
var cfg=RANGES.find(function(x){return x.id===rid})||RANGES[6];
if(!cfg.ms)return points.slice();
var lastT=points[points.length-1].t,cut=lastT-cfg.ms;
var sliced=points.filter(function(p){return p.t>=cut});
return sliced.length?sliced:[points[points.length-1]];
}
function fmtRate(v,sign){
if(v==null||!isFinite(v))return "—";
var p=v*100,s=p<0?"−":(sign&&p>0?"+":"");
return s+Math.abs(p).toFixed(4)+"%";
}
function fmtAxRate(v){
if(!isFinite(v)||Math.abs(v)<1e-8)return "0%";
var p=v*100,s=p<0?"−":"";
return s+Math.abs(p).toFixed(Math.abs(p)>=0.01?2:3)+"%";
}
function fmtOi(v){
if(v==null||!isFinite(v)||!(v>0))return "—";
if(v>=1e9)return "$"+(v/1e9).toFixed(2)+"B";
if(v>=1e6)return "$"+Math.round(v/1e6)+"M";
return "$"+Math.round(v/1e3)+"K";
}
function fmtUtcShort(isoOrMs){
var ms=typeof isoOrMs==="number"?isoOrMs:Date.parse(isoOrMs);
if(!isFinite(ms))return "";
var d=new Date(ms),p=function(n){return String(n).padStart(2,"0")};
return p(d.getUTCMonth()+1)+"-"+p(d.getUTCDate())+" "+p(d.getUTCHours())+":"+p(d.getUTCMinutes())+" UTC";
}
function rateCls(v){return v==null||!isFinite(v)?"":(v>0?"up":(v<0?"dn":""))}
// 复用网站现有 BTC 历史价格数据源，避免重复拉取
function loadBtcPrices(){
if(btcMap&&Object.keys(btcMap).length>30)return Promise.resolve(btcMap);
var buildFromArrays=function(days,prices){
var m={};
for(var i=0;i<days.length;i++){var px=+prices[i];if(days[i]&&px>0)m[days[i]]=px}
btcMap=m;return m;
};
if(window.__sgV28&&typeof window.__sgV28.charts==="function"){
return window.__sgV28.charts().then(function(ch){
var cd=ch&&ch.daily;
if(cd&&Array.isArray(cd.d)&&Array.isArray(cd.price))return buildFromArrays(cd.d,cd.price);
return btcMap||{};
}).catch(function(){return btcMap||{}});
}
if(Array.isArray(window.BTC_HISTORY)&&window.BTC_HISTORY.length){
var m={};
window.BTC_HISTORY.forEach(function(x){if(x&&x.d&&x.p>0)m[x.d]=+x.p});
btcMap=m;
}
return Promise.resolve(btcMap||{});
}
function lookupBtcPrice(tsMs){
if(!btcMap)return 0;
var d=new Date(tsMs).toISOString().slice(0,10);
if(btcMap[d]>0)return btcMap[d];
var dPrev=new Date(tsMs-86400000).toISOString().slice(0,10);
return btcMap[dPrev]>0?btcMap[dPrev]:0;
}
function readCache(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}}
function writeCache(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
// 轻量直连官方公开 API 兜底（仅在静态预计算文件尚未生成时使用）
function fetchLiveFallback(){
var fJson=function(u,opt){return fetch(u,opt).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()})};
var pBin=Promise.all([
fJson("https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT"),
fJson("https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT")
]).then(function(res){
var prem=res[0],oi=res[1],px=+prem.markPrice,r=+prem.lastFundingRate,oiUsd=(+oi.openInterest)*px;
return {exchange:"binance",symbol:"BTCUSDT",ok:true,rawRate:r,intervalHours:8,rate8h:normalize8h(r,8),oiUsd:oiUsd,markPrice:px};
}).catch(function(e){return {exchange:"binance",ok:false,error:String(e)}});
var pByb=fJson("https://api.bybit.com/v5/market/tickers?category=linear&symbol=BTCUSDT").then(function(res){
var row=res&&res.result&&res.result.list&&res.result.list[0];if(!row)throw new Error("empty");
var r=+row.fundingRate,oiUsd=+row.openInterestValue,px=+row.markPrice;
return {exchange:"bybit",symbol:"BTCUSDT",ok:true,rawRate:r,intervalHours:8,rate8h:normalize8h(r,8),oiUsd:oiUsd,markPrice:px};
}).catch(function(e){return {exchange:"bybit",ok:false,error:String(e)}});
var pOkx=Promise.all([
fJson("https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP"),
fJson("https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=BTC-USDT-SWAP")
]).then(function(res){
var fr=res[0]&&res[0].data&&res[0].data[0],oi=res[1]&&res[1].data&&res[1].data[0];
if(!fr||!oi)throw new Error("empty");
var ft=+fr.fundingTime,nft=+fr.nextFundingTime,ih=(nft>ft&&nft-ft<=86400000)?(nft-ft)/3600000:8;
var r=+fr.fundingRate,oiUsd=+oi.oiUsd;
return {exchange:"okx",symbol:"BTC-USDT-SWAP",ok:true,rawRate:r,intervalHours:ih,rate8h:normalize8h(r,ih),oiUsd:oiUsd};
}).catch(function(e){return {exchange:"okx",ok:false,error:String(e)}});
var pHl=fJson("https://api.hyperliquid.xyz/info",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type:"metaAndAssetCtxs"})}).then(function(res){
var uni=res&&res[0]&&res[0].universe||[],ctxs=res&&res[1]||[];
var idx=uni.findIndex(function(u){return u&&u.name==="BTC"});
if(idx<0||!ctxs[idx])throw new Error("no BTC");
var ctx=ctxs[idx],r=+ctx.funding,oiUsd=(+ctx.openInterest)*(+ctx.markPx);
return {exchange:"hyperliquid",symbol:"BTC",ok:true,rawRate:r,intervalHours:1,rate8h:normalize8h(r,1),oiUsd:oiUsd,markPrice:+ctx.markPx};
}).catch(function(e){return {exchange:"hyperliquid",ok:false,error:String(e)}});
return Promise.all([pBin,pByb,pOkx,pHl]).then(function(arr){
var missing=arr.filter(function(x){return !x.ok&&(x.exchange==="binance"||x.exchange==="bybit"||x.exchange==="okx")});
var fillCg=missing.length?fJson("https://api.coingecko.com/api/v3/derivatives").then(function(rows){
var cmap={binance:["binance_futures","BTCUSDT"],bybit:["bybit","BTCUSDT"],okx:["okex_swap","BTC-USDT-SWAP"]};
missing.forEach(function(m){
var tgt=cmap[m.exchange];if(!tgt)return;
var hit=(rows||[]).find(function(r){return r&&String(r.contract_type||"").toLowerCase()==="perpetual"&&String(r.exchange_id||"").toLowerCase()===tgt[0]&&String(r.symbol||"").toUpperCase()===tgt[1]&&r.funding_rate!=null&&+r.open_interest>0});
if(hit){
var dec=(+hit.funding_rate)/100;
m.ok=true;m.symbol=tgt[1];m.rawRate=dec;m.intervalHours=8;m.rate8h=normalize8h(dec,8);m.oiUsd=+hit.open_interest;m.source="coingecko_public_relay";
}
});
}).catch(function(){}):Promise.resolve();
return fillCg.then(function(){return arr});
}).then(function(arr){
var valid=arr.filter(function(x){return x.ok&&x.oiUsd>0});
var w=computeWeighted(valid);
if(w.rate8h==null)throw new Error("all_failed");
var exMap={},failedEx=[];
arr.forEach(function(x){
if(x.ok&&w.totalOiUsd>0)x.weight=x.oiUsd/w.totalOiUsd;
else failedEx.push(x.exchange);
exMap[x.exchange]=x;
});
return {
v:1,generated:new Date().toISOString(),unit:"8h_equivalent_decimal",kind:"live_estimated",
weightedRate8h:w.rate8h,regime:classifyRegime(w.rate8h,false).code,
totalOiUsd:w.totalOiUsd,activeExchanges:w.active,failedExchanges:failedEx,
coverageChanged:false,exchanges:exMap
};
});
}
function fetchHistoryFallback(){
// 仅在 data/funding_rate_history.json 缺失时兜底：优先 Binance（含真实历史 OI），若受地区限制则自动回退 OKX + Hyperliquid 已结算历史（明确标注为单所/未加权兜底，不虚构 OI）
var tryBinance=function(){
return Promise.all([
fetch("https://fapi.binance.com/fapi/v1/fundingRate?symbol=BTCUSDT&limit=1000").then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}),
fetch("https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1d&limit=500").then(function(r){if(!r.ok)throw new Error(r.status);return r.json()})
]).then(function(res){
var frs=res[0]||[],ois=res[1]||[],oiDay={};
ois.forEach(function(x){
var ts=+x.timestamp,v=+x.sumOpenInterestValue;
if(ts>0&&v>0)oiDay[new Date(ts).toISOString().slice(0,10)]=v;
});
var settled=[];
frs.forEach(function(x){
var ts=+x.fundingTime,r=+x.fundingRate;
var day=new Date(ts).toISOString().slice(0,10);
if(ts>0&&isFinite(r)&&oiDay[day]>0){
settled.push({t:ts,r:r,oi:Math.round(oiDay[day]),n:1,ex:["binance"]});
}
});
settled.sort(function(a,b){return a.t-b.t});
if(!settled.length)throw new Error("no_bin_hist");
return {
v:1,generated:new Date().toISOString(),unit:"8h_equivalent_decimal",fallbackKind:"binance_oi",
coverage:{from:new Date(settled[0].t).toISOString().slice(0,10),to:new Date(settled[settled.length-1].t).toISOString().slice(0,10),singleExchangeFrom:new Date(settled[0].t).toISOString().slice(0,10),multiExchangeFrom:null,totalPoints:settled.length},
settled:settled
};
});
};
var tryOkx=function(){
return fetch("https://www.okx.com/api/v5/public/funding-rate-history?instId=BTC-USDT-SWAP&limit=100").then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}).then(function(res){
var rows=(res&&res.data)||[],settled=[];
rows.forEach(function(x){
var ts=+x.fundingTime,r=+x.fundingRate;
if(ts>0&&isFinite(r))settled.push({t:ts,r:r,oi:null,n:1,ex:["okx"]});
});
settled.sort(function(a,b){return a.t-b.t});
if(!settled.length)throw new Error("no_okx_hist");
return {
v:1,generated:new Date().toISOString(),unit:"8h_equivalent_decimal",fallbackKind:"okx_unweighted",
coverage:{from:new Date(settled[0].t).toISOString().slice(0,10),to:new Date(settled[settled.length-1].t).toISOString().slice(0,10),singleExchangeFrom:new Date(settled[0].t).toISOString().slice(0,10),multiExchangeFrom:null,totalPoints:settled.length},
settled:settled
};
});
};
var tryHl=function(){
var startMs=Date.now()-30*86400000;
return fetch("https://api.hyperliquid.xyz/info",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type:"fundingHistory",coin:"BTC",startTime:startMs})}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}).then(function(rows){
var settled=[];
(rows||[]).forEach(function(x){
var ts=+x.time,r=normalize8h(+x.fundingRate,1);
if(ts>0&&r!=null)settled.push({t:ts,r:r,oi:null,n:1,ex:["hyperliquid"]});
});
settled.sort(function(a,b){return a.t-b.t});
if(!settled.length)throw new Error("no_hl_hist");
return {
v:1,generated:new Date().toISOString(),unit:"8h_equivalent_decimal",fallbackKind:"hl_unweighted",
coverage:{from:new Date(settled[0].t).toISOString().slice(0,10),to:new Date(settled[settled.length-1].t).toISOString().slice(0,10),singleExchangeFrom:new Date(settled[0].t).toISOString().slice(0,10),multiExchangeFrom:null,totalPoints:settled.length},
settled:settled
};
});
};
return tryBinance().catch(tryOkx).catch(tryHl);
}
function load(force){
if(loading)return Promise.resolve();
var cL=readCache(KEY_LIVE),cH=readCache(KEY_HIST);
if(!force&&cL&&cL.data&&Date.now()-cL.ts<LIVE_TTL)liveD=cL.data;
if(!force&&cH&&cH.data&&Date.now()-cH.ts<HIST_TTL)histD=cH.data;
if(!force&&liveD&&histD)return loadBtcPrices();
loading=true;if(force){staleMsg="";render()}
var fetchStatic=function(u){
return fetch(u,{cache:force?"reload":"no-cache"}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()});
};
var pLive=fetchStatic(URL_LIVE).catch(function(){return fetchLiveFallback()}).then(function(d){
if(d&&d.weightedRate8h!=null){liveD=d;writeCache(KEY_LIVE,{ts:Date.now(),data:d})}
});
var pHist=fetchStatic(URL_HIST).then(function(d){
if(!d||!Array.isArray(d.settled)||!d.settled.length)throw new Error("empty_hist");
return d;
}).catch(function(){return fetchHistoryFallback()}).then(function(d){
if(d&&Array.isArray(d.settled)&&d.settled.length){histD=d;writeCache(KEY_HIST,{ts:Date.now(),data:d})}
});
return Promise.allSettled([pLive,pHist,loadBtcPrices()]).then(function(res){
var okL=res[0].status==="fulfilled",okH=res[1].status==="fulfilled";
if(!okL&&!okH){
failed=!liveD&&!histD;
if((liveD||histD)&&force)staleMsg=en()?"Update failed, showing cached":"更新失败，显示缓存数据";
}else{
failed=false;staleMsg="";
}
loading=false;
});
}
function draw(series){
var cv=$("frCv");if(!cv||!series||!series.length)return;
var box=cv.parentElement,W=box.clientWidth,Hh=box.clientHeight;if(!W||!Hh)return;
var dpr=Math.min(3,window.devicePixelRatio||1);
cv.width=Math.round(W*dpr);cv.height=Math.round(Hh*dpr);
var c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,Hh);
// 若点数过多（如 3 年 8H 结算 > 3000 点），按等距聚合桶保证移动端清晰渲染
var L=series;
if(L.length>180){
var stepN=Math.ceil(L.length/150),agg=[];
for(var i=0;i<L.length;i+=stepN){
var sl=L.slice(i,i+stepN),rs=0,rc=0,minN=99;
sl.forEach(function(x){if(x.r!=null&&isFinite(x.r)){rs+=x.r;rc++}if(x.n<minN)minN=x.n});
var last=sl[sl.length-1];
agg.push({t:last.t,r:rc?rs/rc:null,raw:last.raw,oi:last.oi,n:minN<99?minN:last.n,ex:last.ex});
}
L=agg;
}
var cnt=L.length,dark=isDark();
var padL=48,padR=42,padT=10,padB=20,pw=W-padL-padR,ph=Hh-padT-padB;
var mx=0;
L.forEach(function(b){if(b.r!=null&&isFinite(b.r))mx=Math.max(mx,Math.abs(b.r))});
var raw=(mx||0.0001)/2,mag=Math.pow(10,Math.floor(Math.log10(raw))),f=raw/mag;
var step=[1,1.5,2,2.5,3,4,5,6,8,10].find(function(x){return f<=x})*mag;
var yMax=step*2*1.06;
var prices=L.map(function(b){return lookupBtcPrice(b.t)});
var pmin=Infinity,pmax=0;
prices.forEach(function(px){if(px>0){pmin=Math.min(pmin,px);pmax=Math.max(pmax,px)}});
var hasP=isFinite(pmin)&&pmax>0;
var pStep=10000,pLo=0,pHi=0;
if(hasP){
var pSpan=Math.max(pmax-pmin,pmax*0.08);
var pRaw=pSpan/4,pMag=Math.pow(10,Math.floor(Math.log10(pRaw))),pf=pRaw/pMag;
pStep=[1,2,2.5,5,10].find(function(x){return pf<=x})*pMag;
pLo=Math.max(0,Math.floor((pmin-pStep*0.3)/pStep)*pStep);
pHi=Math.ceil((pmax+pStep*0.3)/pStep)*pStep;
if(pHi<=pLo)pHi=pLo+pStep*4;
}
var slotW=pw/cnt;
var barRatio=cnt<=4?0.34:(cnt<=15?0.52:(cnt<=60?0.68:0.74));
var bw=Math.max(1.2,slotW*barRatio);
var Xc=function(i){return padL+(i+0.5)*slotW};
var Y=function(v){return padT+ph/2-(v/yMax)*(ph/2)};
var YP=function(x){return padT+ph-(x-pLo)/(pHi-pLo)*ph};
var FONT=css("--font-sans","-apple-system,system-ui,sans-serif");
var tx3=dark?"rgba(255,255,255,.48)":"rgba(15,23,42,.48)";
var goldTx=dark?"rgba(216,155,43,.85)":"rgba(184,132,36,.85)";
var grid=dark?"rgba(255,255,255,.06)":"rgba(15,23,42,.06)";
var zeroCol=dark?"rgba(255,255,255,.26)":"rgba(15,23,42,.24)";
var barUp=dark?"rgba(68,178,128,.76)":"rgba(46,139,99,.72)";
var barDn=dark?"rgba(224,114,114,.76)":"rgba(201,91,91,.72)";
var gold="#d89b2b";
// Horizontal grid + prominent zero axis + dual Y-axes
c.font="10px "+FONT;c.textBaseline="middle";
[-2,-1,0,1,2].forEach(function(g,idx){
var yy=Math.round(Y(step*g))+0.5;
c.save();
c.strokeStyle=g===0?zeroCol:grid;c.lineWidth=g===0?1.2:1;
if(g!==0)c.setLineDash([2,3]);
c.beginPath();c.moveTo(padL,yy);c.lineTo(padL+pw,yy);c.stroke();
c.restore();
c.textAlign="right";c.fillStyle=tx3;
c.fillText(fmtAxRate(step*g),padL-6,yy);
if(hasP){
var pv=pLo+(pHi-pLo)*(idx/4);
c.textAlign="left";c.fillStyle=goldTx;
c.fillText("$"+Math.round(pv/1e3)+"K",padL+pw+6,yy);
}
});
// 若窗口内存在单交易所 → 多交易所加权切换边界，绘制轻提示竖线
for(var q=1;q<cnt;q++){
if(L[q-1].n===1&&L[q].n>=2){
var bx=Math.round(Xc(q)-slotW/2)+0.5;
c.save();c.strokeStyle=dark?"rgba(255,255,255,.18)":"rgba(15,23,42,.16)";c.lineWidth=1;c.setLineDash([2,2]);
c.beginPath();c.moveTo(bx,padT);c.lineTo(bx,padT+ph);c.stroke();c.restore();
break;
}
}
// Bars
var y0=Y(0);
for(q=0;q<cnt;q++){
var v=L[q].r;if(v==null||!isFinite(v)||Math.abs(v)<1e-8)continue;
var y1=Y(v),x=Xc(q)-bw/2,h=Math.abs(y1-y0),top=Math.min(y0,y1);
c.globalAlpha=(hover===q)?1:0.86;
c.fillStyle=v>0?barUp:barDn;
var r=Math.min(2,bw/2,h/2);
if(c.roundRect&&r>0.5){
c.beginPath();c.roundRect(x,top,bw,Math.max(1,h),v>0?[r,r,0,0]:[0,0,r,r]);c.fill();
}else{
c.fillRect(x,top,bw,Math.max(1,h));
}
}
c.globalAlpha=1;
// Gold BTC price line
if(hasP){
c.strokeStyle=gold;c.lineWidth=1.7;c.lineJoin="round";c.lineCap="round";
var ptsP=[];
for(q=0;q<cnt;q++){if(prices[q]>0)ptsP.push([Xc(q),YP(prices[q])])}
if(ptsP.length>=2){
c.beginPath();
ptsP.forEach(function(pt,idx){if(idx===0)c.moveTo(pt[0],pt[1]);else c.lineTo(pt[0],pt[1])});
c.stroke();
}else if(ptsP.length===1){
c.beginPath();c.arc(ptsP[0][0],ptsP[0][1],3.5,0,Math.PI*2);c.fillStyle=gold;c.fill();
}
}
// X-axis ticks
c.font="10px "+FONT;c.fillStyle=tx3;c.textBaseline="alphabetic";
var MN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
var spanMs=cnt>1?(L[cnt-1].t-L[0].t):0;
if(spanMs<=48*3600000){
var idxs=cnt===1?[0]:[0,Math.floor((cnt-1)/2),cnt-1];
idxs.forEach(function(xi,pos){
var dd=new Date(L[xi].t),lbl=String(dd.getUTCHours()).padStart(2,"0")+":00";
c.textAlign=pos===0?"left":(pos===idxs.length-1?"right":"center");
c.fillText(lbl,Xc(xi),Hh-4);
});
}else if(spanMs<=45*86400000){
var idxs2=cnt<=2?[0,cnt-1]:[0,Math.floor((cnt-1)/2),cnt-1];
idxs2.forEach(function(xi,pos){
var lbl=new Date(L[xi].t).toISOString().slice(5,10);
c.textAlign=pos===0?"left":(pos===idxs2.length-1?"right":"center");
c.fillText(lbl,Xc(xi),Hh-4);
});
}else{
c.textAlign="center";
var lastX=-99,prevM="",isLong=spanMs>450*86400000;
for(q=0;q<cnt;q++){
var iso=new Date(L[q].t).toISOString(),mk=isLong?iso.slice(0,4):iso.slice(0,7);
if(mk===prevM)continue;
var isFirst=prevM==="";prevM=mk;if(isFirst)continue;
var xx=Xc(q);if(xx-lastX<42||xx<padL+14||xx>padL+pw-14)continue;
lastX=xx;
c.fillText(isLong?iso.slice(0,4):(en()?MN[+iso.slice(5,7)-1]:(+iso.slice(5,7))+"月"),xx,Hh-4);
}
}
// Hover crosshair + gold dot
if(hover>=0&&hover<cnt){
var hx=Xc(hover);
c.save();c.strokeStyle=dark?"rgba(255,255,255,.28)":"rgba(15,23,42,.24)";c.lineWidth=1;c.setLineDash([3,3]);
c.beginPath();c.moveTo(hx,padT);c.lineTo(hx,padT+ph);c.stroke();c.restore();
if(hasP&&prices[hover]>0){
c.beginPath();c.arc(hx,YP(prices[hover]),3.5,0,Math.PI*2);c.fillStyle=gold;c.fill();
c.strokeStyle=dark?"#111":"#fff";c.lineWidth=1.4;c.stroke();
}
}
var lv=$("frLive");
if(lv){
if(hover>=0&&hover<cnt){
var hb=L[hover],hp=prices[hover],E=en();
var exTag=hb.n>=2?(E?(hb.n+" exch"):(hb.n+"所加权")):(E?"Binance only":"仅Binance");
var smTag=smooth==="7d"?" (7D SMA)":(smooth==="30d"?" (30D SMA)":"");
lv.textContent=fmtUtcShort(hb.t)+" · "+fmtRate(hb.r,true)+smTag+" · "+exTag+(hp>0?" · BTC $"+Math.round(hp).toLocaleString("en-US"):"");
}else{
lv.textContent="";
}
}
map={padL:padL,slotW:slotW,cnt:cnt,series:series};
}
function render(){
var box=$("fundingX");if(!box)return;
var E=en();
var spinCls=loading?" spinning":"";
var refreshIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
var genStr=liveD&&liveD.generated?fmtUtcShort(liveD.generated):(histD&&histD.generated?fmtUtcShort(histD.generated):"");
var isStale=liveD&&liveD.generated&&(Date.now()-Date.parse(liveD.generated))>2*3600000;
var subStr=(E?"BTC Perpetuals · 8H Equivalent":"BTC 永续合约 · 8H 等效费率")+(genStr?(" · "+(E?"As of ":"数据截至 ")+genStr):"");
if(staleMsg)subStr+=' <span class="stx-stale-dot">· '+staleMsg+'</span>';
else if(isStale)subStr+=' <span class="stx-stale-dot">· '+(E?"Stale":"已滞后")+'</span>';
var settled=(histD&&Array.isArray(histD.settled))?histD.settled:[];
var allVals=settled.map(function(x){return x.r});
var liveRate=liveD&&liveD.weightedRate8h!=null?liveD.weightedRate8h:(settled.length?settled[settled.length-1].r:null);
var pctInfo=computePercentiles(allVals,liveRate);
var st=liveD&&liveD.stats?liveD.stats:null;
var avg24=st&&st.avg24h!=null?st.avg24h:null;
var avg7d=st&&st.avg7d!=null?st.avg7d:null;
if(avg24==null&&settled.length){
var lastT=settled[settled.length-1].t;
var s24=settled.filter(function(x){return lastT-x.t<=24*3600000});
if(s24.length)avg24=s24.reduce(function(a,x){return a+x.r},0)/s24.length;
}
if(avg7d==null&&settled.length){
var lastT7=settled[settled.length-1].t;
var s7=settled.filter(function(x){return lastT7-x.t<=7*86400000});
if(s7.length)avg7d=s7.reduce(function(a,x){return a+x.r},0)/s7.length;
}
var curRank=pctInfo&&pctInfo.rank!=null?pctInfo.rank:(st&&st.currentPercentile!=null?st.currentPercentile:null);
var reg=classifyRegime(liveRate,E);
var pctLine=pctInfo
?("P1 "+fmtRate(pctInfo.p1,true)+" / P5 "+fmtRate(pctInfo.p5,true)+" / P50 "+fmtRate(pctInfo.p50,true)+" / P95 "+fmtRate(pctInfo.p95,true)+" / P99 "+fmtRate(pctInfo.p99,true))
:(E?"Requires ≥30 settled points":"需至少 30 个已结算周期后计算");
var headHtml='<div class="stx-hd"><h4 class="stx-title">'+(E?"BTC OI-Weighted Funding Rate":"BTC 持仓加权资金费率")+'</h4>'
+'<div class="stx-actions">'
+'<button type="button" class="stx-ref-btn'+spinCls+'" id="frRefBtn" aria-label="'+(E?"Update":"更新")+'">'+refreshIcon+'<span>'+(E?"Update":"更新")+'</span></button>'
+'<button type="button" class="stx-info-btn" id="frInfoBtn" aria-expanded="'+(infoOpen?"true":"false")+'" aria-label="'+(E?"About":"指标说明")+'">i</button>'
+'</div></div>'
+'<div class="stx-date">'+subStr+'</div>'
+'<div class="stx-info-panel'+(infoOpen?" open":"")+'" id="frInfoPanel">'
+'<p><strong>'+(E?"OI-Weighted 8H Formula:":"持仓加权与 8H 标准化：")+'</strong>'+(E?"Weighted Funding = SUM(Rate_8H × OI_USD) / SUM(OI_USD). Each exchange is normalized by its actual settlement interval (e.g., Hyperliquid 1H × 8).":"采用美元未平仓合约名义价值加权：Σ(8H等效费率 × 持仓美元) / Σ持仓美元。各交易所按实际结算周期转换（如 Hyperliquid 1H×8），不硬编码。")+'</p>'
+'<p><strong>'+(E?"Live vs. Settled Separation:":"实时与历史严格分离：")+'</strong>'+(E?"Top big figure shows real-time estimated weighted funding; chart and rolling averages use settled historical rates weighted strictly by historical OI (never current OI).":"顶部大字为实时预估加权费率；图表及 24H/7D 均值仅采用历史已结算费率，并以对应历史时点真实持仓量加权，绝不用当前 OI 替代历史权重。")+'</p>'
+'<p><strong>'+(E?"Historical Percentiles:":"动态历史分位：")+'</strong>'+pctLine+(E?" (Extreme readings reflect positioning stress, not direct tops/bottoms.)":"（极端区间仅提示杠杆拥挤度，不直接代表市场顶部或底部。）")+'</p>'
+'</div>';
var alertsHtml="";
if(curRank!=null&&(curRank<=5||curRank>=95)){
var isHi=curRank>=95,col=isHi?"#2e8b63":"#c95b5b";
var msg=isHi
?(E?("Historical extreme high (P"+Math.round(curRank)+"): elevated long positioning; does not directly imply a market top."):("处于历史高位极端区间（P"+Math.round(curRank)+"），多头杠杆拥挤，不直接代表市场顶部。"))
:(E?("Historical extreme low (P"+Math.round(curRank)+"): elevated short positioning; does not directly imply a market bottom."):("处于历史低位极端区间（P"+Math.round(curRank)+"），空头情绪极端，不直接代表市场底部。"));
alertsHtml+='<div class="stx-alert" style="--c:'+col+'"><b>'+(E?"Extreme":"极端区间")+'</b><span>'+msg+'</span></div>';
}
if(liveD&&liveD.coverageChanged){
alertsHtml+='<div class="stx-alert" style="--c:#d97706"><b>'+(E?"Coverage":"覆盖变化")+'</b><span>'+(E?("Active exchanges changed ("+liveD.activeExchanges.length+"/4); compare with caution."):("参与计算的交易所数量发生变化（当前 "+liveD.activeExchanges.length+"/4 家），请注意口径变化。"))+'</span></div>';
}
var heroHtml='<div class="stx-hero-row"><div class="stx-hero-val '+rateCls(liveRate)+'">'+fmtRate(liveRate,true)+'</div><span class="stx-pill '+reg.cls+'">'+reg.label+'</span></div>'
+'<div class="fr-sub3">'
+'<div class="stx-subm"><small>'+(E?"24H Avg":"24H 平均")+'</small><b class="'+rateCls(avg24)+'">'+fmtRate(avg24,true)+'</b></div>'
+'<div class="stx-subm"><small>'+(E?"7D Avg":"7D 平均")+'</small><b class="'+rateCls(avg7d)+'">'+fmtRate(avg7d,true)+'</b></div>'
+'<div class="stx-subm"><small>'+(E?"Percentile":"历史百分位")+'</small><b>'+(curRank!=null?("P"+Math.round(curRank)):"—")+'</b></div>'
+'</div>';
var winRow='<div class="stx-win-row" role="tablist" aria-label="'+(E?"Time range":"时间范围")+'">'
+RANGES.map(function(r){
return '<button type="button" class="'+(r.id===rangeId?"on":"")+'" data-fr-range="'+r.id+'">'+(E?r.en:r.zh)+'</button>';
}).join("")+'</div>';
var smoothRow='<div class="fr-smooth-row"><span class="fr-smooth-lbl">'+(E?"Smoothing":"数据平滑")+'</span>'
+'<div class="fr-smooth-btns" role="group" aria-label="'+(E?"Data smoothing":"数据平滑")+'">'
+[["raw",E?"Raw":"原始"],["7d","7D"],["30d","30D"]].map(function(x){
return '<button type="button" class="'+(x[0]===smooth?"on":"")+'" data-fr-smooth="'+x[0]+'">'+x[1]+'</button>';
}).join("")+'</div></div>';
var smDays=smooth==="7d"?7:(smooth==="30d"?30:0);
var fullSeries=computeSMA(settled,smDays);
var dispSeries=filterWindow(fullSeries,rangeId);
var chartHtml="";
if(dispSeries.length){
var hasSingle=dispSeries.some(function(x){return x.n===1});
var hasMulti=dispSeries.some(function(x){return x.n>=2});
var covTxt="";
if(hasSingle&&hasMulti){
covTxt=E?"History spans single-exchange (Binance) and multi-exchange OI-weighted periods (dashed divider marks transition).":"当前区间包含单交易所（Binance）与多交易所加权段，图中虚线为口径切换边界。";
}else if(hasSingle){
var fk=histD&&histD.fallbackKind;
if(fk==="okx_unweighted")covTxt=E?"Fallback: OKX settled funding history (run sync workflow for 3Y+ OI-weighted history).":"当前为 OKX 已结算费率兜底（待同步任务完成后自动切换为 3 年+ 真实持仓加权历史）。";
else if(fk==="hl_unweighted")covTxt=E?"Fallback: Hyperliquid 8H-normalized settled history (run sync workflow for 3Y+ OI-weighted history).":"当前为 Hyperliquid 8H 标准化历史兜底（待同步任务完成后自动切换为 3 年+ 真实持仓加权历史）。";
else covTxt=E?"Historical series shown: single-exchange settled data (Binance real historical OI).":"历史区间口径：单交易所已结算数据（Binance 真实历史持仓量）。";
}else{
covTxt=E?"Historical series shown: multi-exchange OI-weighted settled data.":"历史区间口径：多交易所真实持仓量加权已结算数据。";
}
chartHtml='<div class="stx-leg-row">'
+'<span class="stx-leg-l"><span class="stx-leg-item"><i class="stx-leg-sq" style="background:#2e8b63"></i>'+(E?"Positive":"正费率")+'</span>'
+'<span class="stx-leg-item"><i class="stx-leg-sq" style="background:#c95b5b"></i>'+(E?"Negative":"负费率")+'</span></span>'
+'<span class="stx-leg-item"><i class="stx-leg-ln"></i>'+(E?"BTC Price":"BTC 价格")+'</span>'
+'</div>'
+'<span class="stx-live" id="frLive"></span>'
+'<div class="stx-chart"><canvas id="frCv" aria-label="'+(E?"OI-weighted funding rate and BTC price":"持仓加权资金费率与 BTC 价格")+'"></canvas></div>'
+'<div class="fr-cov-note">'+covTxt+'</div>';
}else{
var unMsg=loading?(E?"Loading funding rate data…":"正在读取资金费率数据…"):(E?"Funding rate history temporarily unavailable (sync pending or region blocked)":"历史资金费率暂不可用（请运行同步任务或点击重试）");
chartHtml='<div class="stx-unavail"><span>'+unMsg+'</span>'+(!loading?'<button type="button" data-fr-retry="1">'+(E?"Retry":"重试")+'</button>':'')+'</div>';
}
var exMap=(liveD&&liveD.exchanges)||{};
var exRows=EX_LIST.map(function(ex){
var d=exMap[ex.id];
var ok=d&&d.ok&&d.rate8h!=null;
var intTag=ok?(d.intervalHours===8?"8H":(d.intervalHours+"H→8H")):(E?"Offline":"未连通");
var oiStr=ok&&d.weight!=null?((d.weight*100).toFixed(1)+"% · "+fmtOi(d.oiUsd)):"—";
var valStr=ok?fmtRate(d.rate8h,true):"—";
var vc=ok?rateCls(d.rate8h):"";
return '<div class="fr-ex-row"><div class="fr-ex-l"><span class="fr-ex-name">'+ex.name+'</span><span class="fr-ex-tag">'+intTag+'</span></div>'
+'<div class="fr-ex-r"><span class="fr-ex-oi">'+oiStr+'</span><span class="fr-ex-val '+vc+'">'+valStr+'</span></div></div>';
}).join("");
var actCnt=liveD&&liveD.activeExchanges?liveD.activeExchanges.length:0;
var cov=histD&&histD.coverage;
var footTxt=(E?("Active exchanges: "+actCnt+"/4 · Total OI: "+fmtOi(liveD&&liveD.totalOiUsd)):("当前参与加权："+actCnt+"/4 家交易所 · 总持仓："+fmtOi(liveD&&liveD.totalOiUsd)))
+(cov&&cov.from?(" · "+(E?"History ":"历史覆盖 ")+cov.from+" ~ "+cov.to):"");
var exHtml='<div class="fr-ex-sec"><div class="fr-ex-hd"><b>'+(E?"Exchange Funding Rates":"交易所资金费率")+'</b><span>'+(E?"8H Normalized":"8H 标准化")+'</span></div>'
+exRows+'<div class="fr-foot-meta">'+footTxt+'</div></div>';
box.innerHTML=headHtml+alertsHtml+heroHtml+winRow+smoothRow+chartHtml+exHtml;
if(dispSeries.length)draw(dispSeries);
}
function triggerRefresh(){load(true).then(render).catch(render)}
window.__sgFundingRate={
RANGES:RANGES,normalize8h:normalize8h,computeWeighted:computeWeighted,
classifyRegime:classifyRegime,computePercentiles:computePercentiles,
computeSMA:computeSMA,filterWindow:filterWindow,fmtRate:fmtRate,fmtOi:fmtOi
};
function init(){
var box=$("fundingX");if(!box)return;
box.addEventListener("click",function(e){
var r=e.target.closest&&e.target.closest("[data-fr-range]");
if(r){rangeId=r.dataset.frRange;hover=-1;render();return}
var sm=e.target.closest&&e.target.closest("[data-fr-smooth]");
if(sm){smooth=sm.dataset.frSmooth;hover=-1;render();return}
if(e.target.closest&&e.target.closest("#frRefBtn")){triggerRefresh();return}
if(e.target.closest&&e.target.closest("[data-fr-retry]")){triggerRefresh();return}
if(e.target.closest&&e.target.closest("#frInfoBtn")){infoOpen=!infoOpen;render();return}
});
var pick=function(ev){
if(!ev.target||ev.target.id!=="frCv"||!map)return;
var r=ev.target.getBoundingClientRect(),x=ev.clientX-r.left;
hover=Math.max(0,Math.min(map.cnt-1,Math.floor((x-map.padL)/map.slotW)));
draw(map.series);
};
box.addEventListener("pointermove",pick);
box.addEventListener("pointerdown",pick);
box.addEventListener("pointerleave",function(){hover=-1;if(map&&map.series)draw(map.series)});
var started=false,go=function(){if(started)return;started=true;render();load(false).then(render)};
(window.__warm=window.__warm||{}).funding=go;
if("IntersectionObserver" in window){
var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();go()}},{rootMargin:"600px 0px"});
io.observe(box.closest("details")||box);
}else go();
if("ResizeObserver" in window){
var lastW=0;
new ResizeObserver(function(){var w=box.clientWidth;if(w&&w!==lastW){lastW=w;if(map&&map.series)draw(map.series)}}).observe(box);
}
window.addEventListener("themechange",function(){render()});
document.addEventListener("visibilitychange",function(){if(started&&document.visibilityState==="visible")load(false).then(render)});
render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V27.7：长/短期持有者持仓比率 = lth_supply ÷ sth_supply（Bitview）。1 年 / 3 年按天，全部按月
var API="https://bitview.space/api/series/bulk",KD="btc_lthsth_d_v1",KM="btc_lthsth_m_v1",TTL=6*3600*1000;
var Dd=null,Dm=null,range=365,hover=-1,map=null,loadingD=false,loadingM=false,failed=false;
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function css(n,f){var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}
function readJSON(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}}
function get(url){return typeof tryFetch==="function"?tryFetch(url,25000):fetch(url).then(function(r){return r.json()})}
function url(index,start){var u=new URL(API);u.searchParams.set("index",index);u.searchParams.set("series","date,lth_supply,sth_supply,price");u.searchParams.set("start",String(start));return u.toString()}
function parse(r,dropToday){var s0=+r[0].start||0,sl=+r[1].start||0,ss=+r[2].start||0,sp=+r[3].start||0,d=r[0].data,l=r[1].data,s=r[2].data,p=r[3].data,today=new Date().toISOString().slice(0,10),o={d:[],r:[],p:[]};
d.forEach(function(x,i){if(dropToday&&x>=today)return;var kl=s0+i-sl,ks=s0+i-ss,kp=s0+i-sp;var a=(kl>=0&&kl<l.length)?+l[kl]:0,b=(ks>=0&&ks<s.length)?+s[ks]:0,px=(kp>=0&&kp<p.length)?+p[kp]:0;if(!(a>0&&b>0))return;o.d.push(x);o.r.push(a/b);o.p.push(px||0)});return o}
function ok(o){return o&&Array.isArray(o.d)&&o.d.length>30&&o.d.length===o.r.length}
async function loadD(force){var c=readJSON(KD);if(c&&ok(c.data)){Dd=c.data;var ld=Dd.d[Dd.d.length-1],stale=!ld||(Date.now()-Date.parse(ld+"T00:00:00Z"))>2*864e5;if(!force&&!stale&&Date.now()-c.ts<TTL)return}
if(loadingD)return;loadingD=true;
try{
if(!force&&window.__sgV28){
var ch=await window.__sgV28.charts(),cd=ch&&ch.daily;
if(cd&&Array.isArray(cd.d)&&Array.isArray(cd.lth)&&Array.isArray(cd.sth)){
var o0={d:[],r:[],p:[]},today0=new Date().toISOString().slice(0,10);
cd.d.forEach(function(x,i){if(x>=today0)return;var a=+cd.lth[i],b=+cd.sth[i];if(!(a>0&&b>0))return;o0.d.push(x);o0.r.push(a/b);o0.p.push(+(cd.price&&cd.price[i])||0)});
if(ok(o0)){Dd=o0;failed=false;try{localStorage.setItem(KD,JSON.stringify({ts:Date.now(),data:o0}))}catch(e){}return}
}
}
var o=parse(await get(url("day1",-1100)),true);if(!ok(o))throw 0;Dd=o;try{localStorage.setItem(KD,JSON.stringify({ts:Date.now(),data:o}))}catch(e){}
}catch(e){if(!Dd)failed=true}finally{loadingD=false}}
async function loadM(){var c=readJSON(KM);if(c&&ok(c.data)){Dm=c.data;if(Date.now()-c.ts<TTL)return}
if(loadingM)return;loadingM=true;try{var o=parse(await get(url("month1","2011-01-01")),false);if(!ok(o))throw 0;Dm=o;try{localStorage.setItem(KM,JSON.stringify({ts:Date.now(),data:o}))}catch(e){}}catch(e){}finally{loadingM=false}}
function badge(){var b=$("freshLthRatio");if(!b)return;var t,c;
if(Dd){var day=Dd.d[Dd.d.length-1],age=(Date.now()-Date.parse(day+"T00:00:00Z"))/864e5;if(age>3){t=(en()?"Stale · ":"滞后 · ")+day.slice(5);c="warn"}else{t=(en()?"Data date · ":"数据日 · ")+day.slice(5);c="good"}}
else if(loadingD){t=en()?"Syncing":"同步中";c="warn"}else if(failed){t=en()?"Unavailable":"暂不可用";c="bad"}else{t=en()?"Waiting for data":"等待数据";c="warn"}
b.textContent=t;b.className="fresh-badge "+c}
function labels(){var E=en(),set=function(id,z,e){var x=$(id);if(x)x.textContent=E?e:z};
set("lrNowL","当前比率","Current ratio");set("lrPeakL","本轮高点","Cycle high");set("lrOffL","距高点","From high");set("lrLegR","长/短期持仓比率","LTH / STH supply");set("lrLegP","BTC 价格","BTC price");
document.querySelectorAll("[data-lr-range]").forEach(function(b){var on=+b.dataset.lrRange===range;b.setAttribute("aria-pressed",on?"true":"false");b.classList.toggle("active",on);if(E)b.textContent={365:"1Y",1095:"3Y",0:"All"}[b.dataset.lrRange]})}
function render(){
badge();labels();var empty=$("lrEmpty");
if(!Dd){if(empty){empty.hidden=false;empty.textContent=loadingD?(en()?"Syncing…":"同步中…"):failed?(en()?"Unavailable":"暂不可用"):(en()?"Waiting for data":"等待数据")}return}
if(empty)empty.hidden=true;
var n=Dd.r.length,now=Dd.r[n-1],pk=0,pi=n-1;for(var i=Math.max(0,n-500);i<n;i++)if(Dd.r[i]>pk){pk=Dd.r[i];pi=i}
$("lrNow").textContent=now.toFixed(2);
$("lrPeak").innerHTML=pk.toFixed(2)+'<small>'+Dd.d[pi]+'</small>';
var off=now/pk-1,o=$("lrOff");o.textContent=(off>=0?"+":"−")+Math.abs(off*100).toFixed(1)+"%";o.style.color=off<-.001?"var(--market-negative)":"";
draw();
}
function draw(){
var cv=$("lrCanvas");if(!cv||!Dd)return;var box=cv.parentElement,W=box.clientWidth,H=box.clientHeight;if(!W||!H)return;
var needM=(range===0||(Dd&&range>Dd.d.length)),src=needM?(Dm||Dd):Dd;if(needM&&!Dm)loadM().then(function(){if(range===0||(Dd&&range>Dd.d.length))draw()});
var span=range===0?src.d.length:range,s0=Math.max(0,src.d.length-span),d=src.d.slice(s0),r=src.r.slice(s0),p=src.p.slice(s0),cnt=d.length,mon=range===0&&src===Dm;
var dpr=Math.min(3,window.devicePixelRatio||1);cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);var c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);
var padL=34,padR=48,padT=10,padB=22,pw=W-padL-padR,ph=H-padT-padB;
var rmin=Infinity,rmax=0;r.forEach(function(x){rmin=Math.min(rmin,x);rmax=Math.max(rmax,x)});var pad=(rmax-rmin)*.08||.1;rmin-=pad;rmax+=pad;
var pmin=Infinity,pmax=0;p.forEach(function(x){if(x>0){pmin=Math.min(pmin,x);pmax=Math.max(pmax,x)}});var lmin=Math.log(pmin*.92),lmax=Math.log(pmax*1.08);
var X=function(i){return padL+(cnt>1?i/(cnt-1):0)*pw},Y=function(v){return padT+ph-(v-rmin)/(rmax-rmin)*ph},YP=function(v){return padT+ph-(Math.log(v)-lmin)/(lmax-lmin)*ph};
var FONT=css("--font-sans","-apple-system,system-ui,sans-serif"),tx3=css("--text-tertiary","#888"),grid=css("--border-subtle","rgba(0,0,0,.08)"),brand=css("--brand","#f7931a");
c.font="10px "+FONT;c.fillStyle=tx3;c.strokeStyle=grid;c.lineWidth=1;c.textAlign="right";c.textBaseline="middle";
for(var g=0;g<=3;g++){var v=rmin+(rmax-rmin)*g/3,y=Math.round(Y(v))+.5;c.beginPath();c.moveTo(padL,y);c.lineTo(padL+pw,y);c.stroke();c.fillText(v.toFixed(1),padL-5,y)}
c.textAlign="left";if(pmax>0){[pmin,Math.sqrt(pmin*pmax),pmax].forEach(function(x){c.fillText(x>=1e3?"$"+Math.round(x/1e3)+"K":"$"+Math.round(x),padL+pw+5,YP(x))})}
c.textAlign="center";c.textBaseline="alphabetic";var last=-99,MN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],yearly=range!==365;
for(var i2=0;i2<cnt;i2++){var dd=d[i2];if(mon?dd.slice(5,7)!=="01":(yearly?dd.slice(5)!=="01-01":dd.slice(8)!=="01"))continue;var xx=X(i2);if(xx-last<40)continue;last=xx;
c.fillText(yearly?dd.slice(0,4):(en()?MN[+dd.slice(5,7)-1]:(+dd.slice(5,7))+"月"),xx,H-6)}
c.strokeStyle=css("--text-secondary","#555");c.globalAlpha=.65;c.lineWidth=1.3;c.lineJoin="round";c.beginPath();var st=false;
for(i2=0;i2<cnt;i2++){if(!(p[i2]>0))continue;var py=YP(p[i2]);if(!st){c.moveTo(X(i2),py);st=true}else c.lineTo(X(i2),py)}c.stroke();c.globalAlpha=1;
c.strokeStyle=brand;c.lineWidth=1.8;c.beginPath();for(i2=0;i2<cnt;i2++){var yy=Y(r[i2]);if(i2)c.lineTo(X(i2),yy);else c.moveTo(X(i2),yy)}c.stroke();
var lv=$("lrLive");
if(hover>=0&&hover<cnt){var hx=X(hover);c.strokeStyle=tx3;c.lineWidth=1;c.beginPath();c.moveTo(hx+.5,padT);c.lineTo(hx+.5,padT+ph);c.stroke();c.fillStyle=brand;c.beginPath();c.arc(hx,Y(r[hover]),3.5,0,Math.PI*2);c.fill();
if(lv)lv.textContent=(mon?d[hover].slice(0,7):d[hover])+(en()?" · ratio ":" · 比率 ")+r[hover].toFixed(2)+" · $"+Math.round(p[hover]).toLocaleString("en-US")}
else if(lv)lv.textContent="";
map={padL:padL,pw:pw,cnt:cnt};
}
function init(){
var sec=$("lthRatio");if(!sec)return;
sec.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-lr-range]");if(!b)return;range=+b.dataset.lrRange;hover=-1;render()});
var cv=$("lrCanvas"),pick=function(ev){if(!Dd||!map)return;var rc=cv.getBoundingClientRect(),x=(ev.touches?ev.touches[0].clientX:ev.clientX)-rc.left;hover=Math.max(0,Math.min(map.cnt-1,Math.round((x-map.padL)/map.pw*(map.cnt-1))));draw()};
cv.addEventListener("pointermove",pick);cv.addEventListener("pointerdown",pick);cv.addEventListener("pointerleave",function(){hover=-1;draw()});cv.addEventListener("touchend",function(){hover=-1;draw()},{passive:true});
var started=false,go=function(){if(started)return;started=true;render();loadD(false).then(render)};(window.__warm=window.__warm||{}).lthRatio=go;
if("IntersectionObserver" in window){var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();go()}},{rootMargin:"600px 0px"});io.observe(sec.closest("details")||sec)}else go();
var rt=0;window.addEventListener("resize",function(){clearTimeout(rt);rt=setTimeout(function(){if(Dd)draw()},150)},{passive:true});
window.addEventListener("themechange",function(){if(Dd)render()});
if("ResizeObserver" in window)new ResizeObserver(function(){if(Dd)draw()}).observe(cv.parentElement);
var rb=$("lthRatioRefreshBtn");
if(rb)rb.addEventListener("click",function(){
if(loadingD||loadingM)return;
rb.disabled=true;rb.textContent=en()?"Syncing…":"更新中";
try{localStorage.removeItem(KD);localStorage.removeItem(KM)}catch(e){}
var b=window.__sgNet&&window.__sgNet.bust?Promise.all([window.__sgNet.bust("lth_supply"),window.__sgNet.bust("sth_supply")]):Promise.resolve();
b.then(function(){return Promise.all([loadD(true),(range===0||(Dd&&range>Dd.d.length))?loadM():Promise.resolve()])}).then(render).finally(function(){rb.disabled=false;rb.textContent=en()?"Sync":"更新"});
});
document.addEventListener("visibilitychange",function(){if(started&&document.visibilityState==="visible")loadD(false).then(render)});
render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V27.9：Bitview 同步状态（/api/server/sync）——它算到第几个区块、落后几块、最后一次更新时间。
// 显示在数据健康中心；Bitview 停更或落后时第一时间看得到。每 10 分钟检查一次（页面可见时）。
function load(){
var pre=window.__sgV28?window.__sgV28.core():Promise.resolve(null);
return pre.then(function(cr){
var sy=cr&&cr.sync;
if(sy&&+sy.height>0){
window.__bvSync={height:+sy.height,tip:+sy.height+(+sy.behind||0),behind:Math.max(0,+sy.behind||0),ts:+sy.ts||null,at:Date.now()};
return;
}
var f=typeof tryFetch==="function"?tryFetch("https://bitview.space/api/server/sync",8000):fetch("https://bitview.space/api/server/sync").then(function(r){return r.json()});
return f.then(function(j){
if(!j||!(+j.indexed_height>0))throw new Error("sync");
window.__bvSync={height:+(j.computed_height||j.indexed_height),tip:+j.tip_height,behind:Math.max(0,+j.blocks_behind||0),ts:+j.last_indexed_at_unix||Date.parse(j.last_indexed_at)/1000||null,at:Date.now()};
});
}).catch(function(){window.__bvSync={err:1,at:Date.now()}}).then(function(){if(typeof renderHealthRuntime==="function")try{renderHealthRuntime()}catch(e){}});
}
function start(){load();setInterval(function(){if(document.visibilityState==="visible")load()},10*60*1000)}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",function(){setTimeout(start,1500)});else setTimeout(start,1500);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V27.9：持币成本分位带——全网每枚币的成本从低到高排队，第 X% 位置的成本（Bitview cost_basis_by_coin_pXX）
var API="https://bitview.space/api/series/bulk",KEY="btc_cost_bands_v1",TTL=6*3600*1000,PCT=[5,10,15,20,25,30,35,40,45,50,55,60,65,70,75,80,85,90,95];
var D=null,DAll=null,L=null,range=365,hover=-1,map=null,loading=false,loadingAll=false,failed=false,allFailed=false;
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function css(n,f){var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}
function nm(p){return p===50?"cost_basis_by_coin_median":"cost_basis_by_coin_p"+p}
function usd(v){return !(v>0)?"--":v>=1e3?"$"+(v/1e3).toFixed(v>=1e5?0:1)+"K":v>=10?"$"+Math.round(v):"$"+v.toFixed(2)}
function get(u){return typeof tryFetch==="function"?tryFetch(u,25000):fetch(u).then(function(r){return r.json()})}
function url(names,start){var u=new URL(API);u.searchParams.set("index","day1");u.searchParams.set("series",["date"].concat(names).join(","));u.searchParams.set("start",String(start));return u.toString()}
async function load(force){
try{var c=JSON.parse(localStorage.getItem(KEY));if(c&&c.D&&c.D.v===2&&c.L){D=c.D;L=c.L;if(!force&&Date.now()-c.ts<TTL){render();return}}}catch(e){}
if(loading)return;loading=true;render();
try{
if(!force&&window.__sgV28){
var pair=await Promise.all([window.__sgV28.charts(),window.__sgV28.core()]);
var cd=pair[0]&&pair[0].daily,cp=pair[1]&&pair[1].percentiles;
if(cd&&Array.isArray(cd.d)&&cd.d.length>30&&cp&&Array.isArray(cp.v)&&cp.v.length===PCT.length){
D={v:2,d:cd.d,p:cd.price||[],b25:cd.p25||[],b40:cd.p40||[],b50:cd.p50||[],b60:cd.p60||[],b75:cd.p75||[]};
L={day:cp.day||cd.d[cd.d.length-1],v:cp.v.map(Number)};
failed=false;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),D:D,L:L}))}catch(e){}
return;
}
}
// 全网最便宜的约四分之一的币成本接近 0（早期币），带到图上会把纵轴拉到 $2；所以图上画第 25–75、40–60 分位
var r=await get(url(["price",nm(25),nm(40),nm(50),nm(60),nm(75)],-1100)),days=r[0].data,s0=+r[0].start||0,col=function(k){var c=r[k],cs=+(c&&c.start)||0,cd=(c&&c.data)||[];return days.map(function(_,i){var idx=s0+i-cs,x=idx>=0&&idx<cd.length?cd[idx]:null;return x==null?null:+x})};
var d={v:2,d:days,p:col(1),b25:col(2),b40:col(3),b50:col(4),b60:col(5),b75:col(6)};
var r2=await get(url(PCT.map(nm),-1)),l={day:r2[0].data[r2[0].data.length-1],v:PCT.map(function(_,k){var a=r2[k+1].data;return +a[a.length-1]})};
if(!(d.d.length>30)||!l.v.some(function(x){return x>0}))throw 0;
D=d;L=l;failed=false;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),D:D,L:L}))}catch(e){}
}catch(e){if(!D)failed=true}
finally{loading=false;render()}
}
async function loadAll(force){
if((DAll&&!force)||loadingAll)return;
loadingAll=true;allFailed=false;render();
try{
// 分两批（每批 3 条序列），确保远低于 Bitview 320,000 单次权重上限
var res=await Promise.all([
get(url(["price",nm(25),nm(40)],"2011-01-01")),
get(url([nm(50),nm(60),nm(75)],"2011-01-01"))
]);
var r1=res[0],r2=res[1],d1=r1[0].data||[],d2=r2[0].data||[],s1=+r1[0].start||0,s2=+r2[0].start||0;
var at=function(r,sRef,colIdx,rowIdx){var c=r[colIdx],cs=+(c&&c.start)||0,cd=(c&&c.data)||[],idx=sRef+rowIdx-cs;return idx>=0&&idx<cd.length?cd[idx]:null};
var m2={};for(var j=0;j<d2.length;j++)m2[d2[j]]=j;
var days=[],p=[],b25=[],b40=[],b50=[],b60=[],b75=[];
for(var i=0;i<d1.length;i++){
var k=m2[d1[i]];if(k==null)continue;
var pv=at(r1,s1,1,i),v25=at(r1,s1,2,i),v40=at(r1,s1,3,i),v50=at(r2,s2,1,k),v60=at(r2,s2,2,k),v75=at(r2,s2,3,k);
if(!(pv>0&&v50>0))continue;
days.push(d1[i]);p.push(+pv);b25.push(v25==null?null:+v25);b40.push(v40==null?null:+v40);
b50.push(+v50);b60.push(v60==null?null:+v60);b75.push(v75==null?null:+v75);
}
if(days.length>1100){DAll={v:2,d:days,p:p,b25:b25,b40:b40,b50:b50,b60:b60,b75:b75};allFailed=false}
else allFailed=true;
}catch(e){if(!DAll)allFailed=true}
finally{loadingAll=false;render()}
}
function spot(){var s=(typeof S!=="undefined"&&S&&S.price>0)?S.price:null;if(s)return s;if(D)for(var i=D.p.length-1;i>=0;i--)if(D.p[i]>0)return D.p[i];return null}
function pctOf(price){
// 现价在成本队列里的位置：在相邻两个分位之间按对数插值
if(!L||!(price>0))return null;var v=L.v,lo=-1;
for(var k=0;k<v.length;k++){if(v[k]>0&&v[k]<=price)lo=k}
if(lo<0)return v[0]>price?"<5":null;if(lo===v.length-1)return ">95";
var a=v[lo],b=v[lo+1];if(!(b>a))return PCT[lo];var t=a>0?Math.log(price/a)/Math.log(b/a):(price-a)/(b-a);return Math.round(PCT[lo]+5*Math.max(0,Math.min(1,t)));
}
function badge(){var b=$("freshCostBands");if(!b)return;var t,c;
if(L&&L.day){var age=(Date.now()-Date.parse(L.day+"T00:00:00Z"))/864e5;t=(age>3?(en()?"Stale · ":"滞后 · "):(en()?"Data date · ":"数据日 · "))+L.day.slice(5);c=age>3?"warn":"good"}
else if(loading){t=en()?"Syncing":"同步中";c="warn"}else if(failed){t=en()?"Unavailable":"暂不可用";c="bad"}else{t=en()?"Waiting for data":"等待数据";c="warn"}
b.textContent=t;b.className="fresh-badge "+c}
function render(){
badge();var E=en(),set=function(id,z,e){var x=$(id);if(x)x.textContent=E?e:z};
set("cbPosL","现价高于","Price is above");set("cbMedL","中位成本","Median cost");set("cbMidL","中间 50% 成本","Middle 50%");
set("cbL80","中间 50% 的币","Middle 50%");set("cbL50","中间 20% 的币","Middle 20%");set("cbLmed","中位成本","Median cost");set("cbLpx","价格","Price");
document.querySelectorAll("[data-cb-range]").forEach(function(b){var on=+b.dataset.cbRange===range;b.setAttribute("aria-pressed",on?"true":"false");b.classList.toggle("active",on);if(E)b.textContent=({365:"1Y",1095:"3Y",1825:"5Y",0:"All"})[b.dataset.cbRange]||b.textContent});
var em=$("cbEmpty");if(!D||!L){if(em){em.hidden=false;em.textContent=loading?(E?"Syncing…":"同步中…"):failed?(E?"Unavailable":"暂不可用"):(E?"Waiting for data":"等待数据")}return}
if(em)em.hidden=true;
var px=spot(),pc=pctOf(px),med=L.v[9];
var k2=function(v){return !(v>0)?"--":v>=1e4?"$"+Math.round(v/1e3)+"K":v>=1e3?"$"+(v/1e3).toFixed(1)+"K":"$"+Math.round(v)};
$("cbPos").innerHTML=pc==null?"--":pc+'%<small class="cb-sub">'+(E?"of coins' cost":"的持币成本")+'</small>';
$("cbMed").innerHTML=k2(med)+(px>0&&med>0?'<small class="cb-sub">'+(E?"price "+((px/med-1)>=0?"+":"−"):((px/med-1)>=0?"现价高 ":"现价低 "))+Math.abs((px/med-1)*100).toFixed(0)+"%"+'</small>':"");
$("cbMid").innerHTML=k2(L.v[4])+"–"+k2(L.v[14]).replace("$","")+'<small class="cb-sub">'+(E?"25th–75th pct":"第 25–75 分位")+'</small>';
draw();
}
function draw(){
var needAll=(range===0||(D&&range>D.d.length)),cv=$("cbCanvas"),srcD=needAll?(DAll||D):D;if(!cv||!srcD)return;var box=cv.parentElement,W=box.clientWidth,H=box.clientHeight;if(!W||!H)return;
var n=srcD.d.length,s0=range===0?0:Math.max(0,n-range),idx=[];for(var i=s0;i<n;i++)idx.push(i);var cnt=idx.length;
var dpr=Math.min(3,window.devicePixelRatio||1);cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);var c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);
var padL=44,padR=10,padT=8,padB=20,pw=W-padL-padR,ph=H-padT-padB,lo=Infinity,hi=0;
idx.forEach(function(k){[srcD.p[k],srcD.b25[k],srcD.b75[k]].forEach(function(v){if(v>0){lo=Math.min(lo,v);hi=Math.max(hi,v)}})});lo*=.85;hi*=1.08;
var X=function(q){return padL+(cnt>1?q/(cnt-1):0)*pw},Y=function(v){return padT+ph-(Math.log(v)-Math.log(lo))/(Math.log(hi)-Math.log(lo))*ph};
var FONT=css("--font-sans","-apple-system,system-ui,sans-serif"),tx3=css("--text-tertiary","#888"),grid=css("--border-subtle","rgba(0,0,0,.08)"),brand=css("--brand","#f7931a"),ink=css("--text-primary","#111");
c.font="10px "+FONT;c.fillStyle=tx3;c.strokeStyle=grid;c.lineWidth=1;c.textAlign="right";c.textBaseline="middle";
for(var g=0;g<=3;g++){var v=Math.exp(Math.log(lo)+(Math.log(hi)-Math.log(lo))*g/3),y=Math.round(Y(v))+.5;c.beginPath();c.moveTo(padL,y);c.lineTo(padL+pw,y);c.stroke();c.fillText(usd(v),padL-5,y)}
c.textAlign="center";c.textBaseline="alphabetic";var last=-99,MN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],yr=(range===0||range>400);
idx.forEach(function(k,q){var dd=srcD.d[k];if(yr?dd.slice(5)!=="01-01":dd.slice(8)!=="01")return;var xx=X(q);if(xx-last<40)return;last=xx;c.fillText(yr?dd.slice(0,4):(en()?MN[+dd.slice(5,7)-1]:(+dd.slice(5,7))+"月"),xx,H-5)});
var band=function(a,b,alpha){c.beginPath();var st=false;idx.forEach(function(k,q){var v=srcD[a][k];if(!(v>0))return;if(!st){c.moveTo(X(q),Y(v));st=true}else c.lineTo(X(q),Y(v))});
for(var q=cnt-1;q>=0;q--){var v2=srcD[b][idx[q]];if(v2>0)c.lineTo(X(q),Y(v2))}c.closePath();c.globalAlpha=alpha;c.fillStyle=brand;c.fill();c.globalAlpha=1};
band("b75","b25",.16);band("b60","b40",.34);
var line=function(key,col,w,a){c.strokeStyle=col;c.lineWidth=w;c.globalAlpha=a;c.lineJoin="round";c.beginPath();var st=false;idx.forEach(function(k,q){var v=srcD[key][k];if(!(v>0))return;if(!st){c.moveTo(X(q),Y(v));st=true}else c.lineTo(X(q),Y(v))});c.stroke();c.globalAlpha=1};
line("b50",brand,1.6,1);line("p",ink,1.3,.85);
var lv=$("cbLive");
if(hover>=0&&hover<cnt){var k=idx[hover],hx=X(hover);c.strokeStyle=tx3;c.lineWidth=1;c.beginPath();c.moveTo(hx+.5,padT);c.lineTo(hx+.5,padT+ph);c.stroke();
if(lv)lv.textContent=srcD.d[k]+(en()?" · price ":" · 价格 ")+usd(srcD.p[k])+(en()?" · median ":" · 中位成本 ")+usd(srcD.b50[k])+(en()?" · middle 50% ":" · 中间 50% ")+usd(srcD.b25[k])+"–"+usd(srcD.b75[k])}
else if(lv)lv.textContent=loadingAll?(en()?"Loading full history…":"正在载入完整历史…"):(needAll&&!DAll&&allFailed?(en()?"Full history failed to load · Fell back to recent daily history":"完整历史载入失败 · 已回退到近期日线"):"");
map={padL:padL,pw:pw,cnt:cnt};
}
function init(){
var sec=$("costBands");if(!sec)return;
sec.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-cb-range]");if(!b)return;range=+b.dataset.cbRange;hover=-1;if((range===0||!D||range>D.d.length)&&!DAll)loadAll(false);render()});
var cv=$("cbCanvas"),pick=function(ev){if(!D||!map)return;var r=cv.getBoundingClientRect(),x=(ev.touches?ev.touches[0].clientX:ev.clientX)-r.left;hover=Math.max(0,Math.min(map.cnt-1,Math.round((x-map.padL)/map.pw*(map.cnt-1))));draw()};
cv.addEventListener("pointermove",pick);cv.addEventListener("pointerdown",pick);cv.addEventListener("pointerleave",function(){hover=-1;draw()});cv.addEventListener("touchend",function(){hover=-1;draw()},{passive:true});
// V27.9.1：数据常在折叠还没打开时就读完了（那时图表宽度为 0 画不出来），打开后尺寸变化再画一次
if("ResizeObserver" in window)new ResizeObserver(function(){if(D)draw()}).observe(cv.parentElement);
var rb=$("costBandsRefreshBtn");
if(rb)rb.addEventListener("click",function(){
if(loading||loadingAll)return;
rb.disabled=true;rb.textContent=en()?"Updating":"更新中";
try{localStorage.removeItem(KEY)}catch(e){}
DAll=null;allFailed=false;
var b=window.__sgNet&&window.__sgNet.bust?window.__sgNet.bust("cost_basis_by_coin_"):Promise.resolve();
b.then(function(){return Promise.all([load(true),(range===0||!D||range>D.d.length)?loadAll(true):Promise.resolve()])}).finally(function(){rb.disabled=false;rb.textContent=en()?"Sync":"更新"});
});
var started=false,go=function(){if(started)return;started=true;load(false)};(window.__warm=window.__warm||{})[sec.id]=go;
if("IntersectionObserver" in window){var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();go()}},{rootMargin:"600px 0px"});io.observe(sec.closest("details")||sec)}else go();
window.addEventListener("resize",window.__sgRaf?window.__sgRaf(function(){if(D)draw()}):function(){if(D)draw()},{passive:true});window.addEventListener("themechange",function(){if(D)render()});
setInterval(function(){if(D&&document.visibilityState==="visible")render()},60000);
render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V27.9：各币龄的持币成本——按持有时间分 6 组：持币量、平均成本（实现市值 ÷ 持币量）、盈利占比；点一组看它的成本分布（URPD）
var KEY="btc_age_cost_v1",TTL=6*3600*1000,API="https://bitview.space/api/series/bulk";
var G=[
{k:"m1",zh:"1 个月内",en:"< 1 month",b:["under_1h","1h_to_1d","1d_to_1w","1w_to_1m"]},
{k:"m6",zh:"1–6 个月",en:"1–6 months",b:["1m_to_2m","2m_to_3m","3m_to_4m","4m_to_5m","5m_to_6m"]},
{k:"y1",zh:"6–12 个月",en:"6–12 months",b:["6m_to_9m","9m_to_1y"]},
{k:"y2",zh:"1–2 年",en:"1–2 years",b:["1y_to_18m","18m_to_2y"]},
{k:"y5",zh:"2–5 年",en:"2–5 years",b:["2y_to_3y","3y_to_4y","4y_to_5y"]},
{k:"old",zh:"5 年以上",en:"5+ years",b:["5y_to_6y","6y_to_7y","7y_to_8y","8y_to_10y","10y_to_12y","12y_to_15y","over_15y"]}
];
var BANDS=[].concat.apply([],G.map(function(g){return g.b}));
var D=null,sel="m6",dist={},hover=-1,map=null,loading=false,failed=false;
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function css(n,f){var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}
function get(u){return typeof tryFetch==="function"?tryFetch(u,25000):fetch(u).then(function(r){return r.json()})}
function usd(v){return !(v>0)?"--":v>=1e3?"$"+(v/1e3).toFixed(v>=1e5?0:1)+"K":"$"+Math.round(v)}
function btc(v){return !(v>=0)?"--":en()?(v>=1e6?(v/1e6).toFixed(2)+"M":v>=1e3?(v/1e3).toFixed(0)+"K":Math.round(v)):(v>=1e4?(v/1e4).toFixed(v>=1e6?0:1)+"万":Math.round(v).toLocaleString("en-US"))}
async function cols(suffix){var u=new URL(API);u.searchParams.set("index","day1");u.searchParams.set("series",["date"].concat(BANDS.map(function(b){return "age_"+b+"_"+suffix})).join(","));u.searchParams.set("start","-1");
var r=await get(u.toString()),o={day:r[0].data[r[0].data.length-1]};BANDS.forEach(function(b,i){var a=r[i+1].data;o[b]=+a[a.length-1]});return o}
async function load(){
try{var c=JSON.parse(localStorage.getItem(KEY));if(c&&c.D){D=c.D;if(c.dist&&typeof c.dist==="object")dist=c.dist;if(Date.now()-c.ts<TTL){render();if(shown()&&!dist[sel])loadDist(sel);return}}}catch(e){}
if(loading)return;loading=true;render();
try{
if(window.__sgV28){
var ch=await window.__sgV28.charts();
var ag=ch&&ch.age;
if(ag&&ag.day&&Array.isArray(ag.rows)&&ag.rows.length===G.length){
var tot0=ag.rows.reduce(function(a,r){return a+(+r.supply||0)},0);
if(tot0>15e6&&tot0<22e6){
D={day:ag.day,rows:ag.rows};
if(ag.dist&&typeof ag.dist==="object")dist=ag.dist;
failed=false;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),D:D}))}catch(e){}
return;
}
}
}
var s=await cols("supply"),rc=await cols("realized_cap"),pf=await cols("supply_in_profit");
var rows=G.map(function(g){var sp=0,cap=0,pr=0;g.b.forEach(function(b){sp+=s[b]||0;cap+=rc[b]||0;pr+=pf[b]||0});return {k:g.k,supply:sp,avg:sp>0?cap/sp:null,profit:sp>0?pr/sp:null}});
var tot=rows.reduce(function(a,r){return a+r.supply},0);if(!(tot>15e6&&tot<22e6))throw 0;
D={day:s.day,rows:rows};failed=false;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),D:D}))}catch(e){}
}catch(e){if(!D)failed=true}
finally{loading=false;render();if(shown())loadDist(sel)}   // V27.11：模块还没显示（首页后台预读）时不取成本分布，显示出来再取
}
async function urpd(band){
// 新版队列名 age_*；旧版 utxos_*_old
var tries=["age_"+band,"utxos_"+band+"_old"];
for(var i=0;i<tries.length;i++){try{var j=await get("https://bitview.space/api/urpd/"+tries[i]+"?agg=lin1000");if(j&&j.buckets)return j}catch(e){}}
throw new Error("urpd "+band);
}
function shown(){var c=$("acCanvas");return !!(c&&c.parentElement&&c.parentElement.clientWidth>0)}
async function loadDist(k){
if(dist[k]){var em0=$("acEmpty");if(em0)em0.hidden=true;return draw()}
if(window.__sgV28){
try{var ch2=await window.__sgV28.charts();if(ch2&&ch2.age&&ch2.age.dist&&ch2.age.dist[k]){dist[k]=ch2.age.dist[k];var em1=$("acEmpty");if(em1)em1.hidden=true;return draw()}}catch(e){}
}
var g=G.find(function(x){return x.k===k});if(!g)return;
var em=$("acEmpty");if(em){em.hidden=false;em.textContent=en()?"Syncing…":"同步中…"}
try{var parts=await Promise.all(g.b.map(urpd)),acc={},close=0;
parts.forEach(function(j){close=+j.close||close;(j.buckets||[]).forEach(function(r){var f=Math.round(+r.price_floor);acc[f]=(acc[f]||0)+(+r.supply||0)})});
var keys=Object.keys(acc).map(Number).sort(function(a,b){return a-b});dist[k]={x:keys,y:keys.map(function(x){return acc[x]}),close:close};
if(em)em.hidden=true;
}catch(e){if(em){em.hidden=false;em.textContent=en()?"Unavailable":"暂不可用"}}
draw();
}
function badge(){var b=$("freshAgeCost");if(!b)return;var t,c;
if(D&&D.day){var age=(Date.now()-Date.parse(D.day+"T00:00:00Z"))/864e5;t=(age>3?(en()?"Stale · ":"滞后 · "):(en()?"Data date · ":"数据日 · "))+D.day.slice(5);c=age>3?"warn":"good"}
else if(loading){t=en()?"Syncing":"同步中";c="warn"}else if(failed){t=en()?"Unavailable":"暂不可用";c="bad"}else{t=en()?"Waiting for data":"等待数据";c="warn"}
b.textContent=t;b.className="fresh-badge "+c}
function render(){
badge();var E=en(),box=$("acTable");if(!box)return;
if(!D){box.innerHTML='<div class="hd-empty">'+(loading?(E?"Syncing…":"同步中…"):failed?(E?"Unavailable":"暂不可用"):(E?"Waiting for data":"等待数据"))+'</div>';$("acDetail").hidden=true;return}
var px=(typeof S!=="undefined"&&S&&S.price>0)?S.price:null,tot=D.rows.reduce(function(a,r){return a+r.supply},0);
box.innerHTML='<div class="ac-row ac-head"><span>'+(E?"Held for":"持有时间")+'</span><span>'+(E?"Coins":"持币量")+'</span><span>'+(E?"Avg cost":"平均成本")+'</span><span>'+(E?"In profit":"盈利占比")+'</span></div>'
+D.rows.map(function(r,i){var g=G[i],gap=px&&r.avg?px/r.avg-1:null;
return '<button type="button" class="ac-row'+(r.k===sel?' on':'')+'" data-ac="'+r.k+'"><b>'+(E?g.en:g.zh)+'</b><span>'+btc(r.supply)+'<em>'+(tot>0?(r.supply/tot*100).toFixed(1)+"%":"")+'</em></span><span>'+usd(r.avg)+(gap==null?'':'<em class="'+(gap>=0?'up':'dn')+'">'+(E?"price ":"现价 ")+(gap>=0?"+":"−")+Math.abs(gap*100).toFixed(0)+'%</em>')+'</span><span class="'+(r.profit>=.5?'up':'dn')+'">'+(r.profit==null?"--":Math.round(r.profit*100)+"%")+'</span></button>'}).join("");
$("acDetail").hidden=false;draw();
}
function draw(){
var g=G.find(function(x){return x.k===sel}),r=D&&D.rows.find(function(x){return x.k===sel}),E=en();if(!g||!r)return;
$("acDetName").textContent=(E?g.en:g.zh)+(E?" · cost distribution":" · 成本分布");
$("acDetSub").textContent=(E?"avg cost ":"平均成本 ")+usd(r.avg)+(r.profit==null?"":(E?" · ":" · ")+Math.round(r.profit*100)+(E?"% in profit":"% 盈利"));
var cv=$("acCanvas"),d=dist[sel];if(!cv)return;var box=cv.parentElement,W=box.clientWidth,H=box.clientHeight;if(!W||!H)return;
var dpr=Math.min(3,window.devicePixelRatio||1);cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);var c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);if(!d)return;
var px=(typeof S!=="undefined"&&S&&S.price>0)?S.price:d.close,xmax=Math.max(px*1.6,d.x.filter(function(x,i){return d.y[i]>0}).slice(-1)[0]||0);xmax=Math.min(xmax,Math.max(px*2.2,130000));
var pts=d.x.map(function(x,i){return [x,d.y[i]]}).filter(function(p){return p[0]<=xmax}),ymax=0;pts.forEach(function(p){ymax=Math.max(ymax,p[1])});ymax=ymax*1.1||1;
var padL=40,padR=8,padT=8,padB=20,pw=W-padL-padR,ph=H-padT-padB,X=function(v){return padL+v/xmax*pw},Y=function(v){return padT+ph-v/ymax*ph};
var FONT=css("--font-sans","-apple-system,system-ui,sans-serif"),tx3=css("--text-tertiary","#888"),grid=css("--border-subtle","rgba(0,0,0,.08)"),up=css("--market-positive","#18a058"),dn=css("--market-negative","#e5484d"),ink=css("--text-primary","#111");
c.font="10px "+FONT;c.fillStyle=tx3;c.strokeStyle=grid;c.lineWidth=1;c.textAlign="right";c.textBaseline="middle";
for(var q=0;q<=2;q++){var vv=ymax/1.1*q/2,yy=Math.round(Y(vv))+.5;c.beginPath();c.moveTo(padL,yy);c.lineTo(padL+pw,yy);c.stroke();c.fillText(btc(vv),padL-5,yy)}
c.textAlign="center";c.textBaseline="alphabetic";var stp=xmax>150000?50000:xmax>60000?20000:10000;for(var t=0;t<=xmax;t+=stp)c.fillText(usd(t)==="--"?"$0":usd(t),X(t),H-5);
var bw=Math.max(1,pw/(xmax/1000)-.6);pts.forEach(function(p,i){c.fillStyle=p[0]+500<px?up:dn;c.globalAlpha=hover===i?1:.75;c.fillRect(X(p[0]),Y(p[1]),bw,padT+ph-Y(p[1]))});c.globalAlpha=1;
var xp=X(px);c.strokeStyle=ink;c.setLineDash([4,3]);c.beginPath();c.moveTo(xp+.5,padT);c.lineTo(xp+.5,padT+ph);c.stroke();c.setLineDash([]);c.fillStyle=ink;c.textAlign=xp>W-60?"right":"left";c.fillText((E?"price ":"现价 ")+usd(px),xp+(xp>W-60?-4:4),padT+9);
var lv=$("acLive");if(lv)lv.textContent=hover>=0&&pts[hover]?usd(pts[hover][0])+"–"+usd(pts[hover][0]+1000)+" · "+btc(pts[hover][1])+" BTC":"";
map={pts:pts,X:X,xmax:xmax,padL:padL,pw:pw};
}
function init(){
var sec=$("ageCost");if(!sec)return;
sec.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-ac]");if(!b)return;sel=b.dataset.ac;hover=-1;render();loadDist(sel)});
var cv=$("acCanvas"),pick=function(ev){if(!map)return;var r=cv.getBoundingClientRect(),x=(ev.touches?ev.touches[0].clientX:ev.clientX)-r.left,v=(x-map.padL)/map.pw*map.xmax,best=-1,bd=Infinity;map.pts.forEach(function(p,i){var dd=Math.abs(p[0]+500-v);if(dd<bd){bd=dd;best=i}});hover=best;draw()};
cv.addEventListener("pointermove",pick);cv.addEventListener("pointerdown",pick);cv.addEventListener("pointerleave",function(){hover=-1;draw()});
if("ResizeObserver" in window)new ResizeObserver(function(){if(!D)return;if(!dist[sel]&&shown())loadDist(sel);else draw()}).observe(cv.parentElement);   // V27.9.1：折叠打开后补画；V27.11：这时才取成本分布
var started=false,go=function(){if(started)return;started=true;load()};(window.__warm=window.__warm||{})[sec.id]=go;
if("IntersectionObserver" in window){var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();go()}},{rootMargin:"600px 0px"});io.observe(sec.closest("details")||sec)}else go();
window.addEventListener("resize",window.__sgRaf?window.__sgRaf(function(){if(D)draw()}):function(){if(D)draw()},{passive:true});window.addEventListener("themechange",function(){if(D)render()});
setInterval(function(){if(D&&document.visibilityState==="visible")render()},60000);
render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V27.11：周期时钟——减半后第几天；历史顶部窗口（减半后 526–548 天：2017、2021、2025 三轮）与底部窗口（777–924 天）
var HALVINGS=[["2012-11-28",210000],["2016-07-09",420000],["2020-05-11",630000],["2024-04-20",840000]],NEXT_H=1050000,TOP=[526,548],BOT=[777,924],SPAN=1460;
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function days(a,b){return Math.floor((b-Date.parse(a+"T00:00:00Z"))/864e5)}
function ensure(){
var c=$("cycleClock");if(c)return c;var host=$("radar");if(!host)return null;
c=document.createElement("section");c.className="sec cclock";c.id="cycleClock";c.setAttribute("aria-label","周期时钟");
c.innerHTML='<div class="module-head"><div class="module-title-row"><h2 class="sec-title" id="ccTitle">周期时钟</h2></div></div>'
+'<div class="cc-big"><b id="ccDay">--</b><span id="ccSub"></span></div>'
+'<div class="cc-bar" id="ccBar"><i class="cc-top"></i><i class="cc-bot"></i><i class="cc-now" id="ccNow"></i></div>'
+'<div class="cc-ticks"><span>0</span><span id="ccT1">1年</span><span id="ccT2">2年</span><span id="ccT3">3年</span><span id="ccT4">4年</span></div>'
+'<div class="cc-legend"><span class="k-top"><i></i><em id="ccLt">顶部窗口</em></span><span class="k-bot"><i></i><em id="ccLb">底部窗口</em></span><span class="k-now"><i></i><em id="ccLn">今天</em></span></div>'
+'<div class="cc-rows" id="ccRows"></div>';
host.insertAdjacentElement("afterend",c);
var top=c.querySelector(".cc-top"),bot=c.querySelector(".cc-bot");
top.style.left=(TOP[0]/SPAN*100)+"%";top.style.width=((TOP[1]-TOP[0])/SPAN*100)+"%";
bot.style.left=(BOT[0]/SPAN*100)+"%";bot.style.width=((BOT[1]-BOT[0])/SPAN*100)+"%";
return c;
}
function paint(){
var c=ensure();if(!c)return;var E=en(),h=HALVINGS[HALVINGS.length-1],now=Date.now(),d=days(h[0],now);
$("ccTitle").textContent=E?"Cycle clock":"周期时钟";
$("ccDay").textContent=E?"Day "+d+" after the halving":"减半后第 "+d+" 天";
var st=d<TOP[0]?(E?(TOP[0]-d)+" days to the historical top window":"距历史顶部窗口还有 "+(TOP[0]-d)+" 天")
:d<=TOP[1]?(E?"Inside the historical top window":"正处在历史顶部窗口")
:d<BOT[0]?(E?(BOT[0]-d)+" days to the historical bottom window":"距历史底部窗口还有 "+(BOT[0]-d)+" 天")
:d<=BOT[1]?(E?"Inside the historical bottom window ("+(BOT[1]-d)+" days left)":"正处在历史底部窗口（还剩 "+(BOT[1]-d)+" 天）")
:(E?"Past the historical bottom window":"已过历史底部窗口");
$("ccSub").textContent=st;
$("ccNow").style.left=Math.min(100,d/SPAN*100)+"%";
[["ccT1","1年","1y"],["ccT2","2年","2y"],["ccT3","3年","3y"],["ccT4","4年","4y"],["ccLt","顶部窗口","Top window"],["ccLb","底部窗口","Bottom window"],["ccLn","今天","Today"]].forEach(function(x){var e=$(x[0]);if(e)e.textContent=E?x[2]:x[1]});
// 下次减半：有 Bitview 区块高度就按「剩余区块 × 10 分钟」估，否则按 4 年估
var hgt=window.__bvSync&&window.__bvSync.height>0?window.__bvSync.height:null,eta=hgt?now+(NEXT_H-hgt)*600000:Date.parse(h[0]+"T00:00:00Z")+1461*864e5,left=Math.max(0,Math.round((eta-now)/864e5));
var etaS=new Date(eta).toISOString().slice(0,7);
var rows=[[E?"Past tops (2017 / 21 / 25)":"历次顶部（2017 / 21 / 25）",E?"day 526 / 548 / 534":"第 526 / 548 / 534 天"],
[E?"Past lows (2018 / 22 / 26)":"历次低点（2018 / 22 / 26）",E?"day 889 / 924 / 801":"第 889 / 924 / 801 天"],
[E?"Next halving":"下次减半",(E?"about ":"约 ")+etaS+(E?" · in "+left+" days":" · 还剩 "+left+" 天")+(hgt?(E?" (by block height)":"（按区块高度估算）"):"")],
(function(){var a=eta+TOP[0]*864e5,b2=eta+TOP[1]*864e5,inNow=d>=TOP[0]&&d<=TOP[1],l2=Math.max(0,Math.round((a-now)/864e5));
return [E?"Next top window":"下一个顶部窗口",inNow?(E?"now":"正处在窗口内"):(new Date(a).toISOString().slice(0,7)+(E?" to ":" 至 ")+new Date(b2).toISOString().slice(0,7)+(E?" · in "+l2+" days":" · 还有 "+l2+" 天"))]})()];
$("ccRows").innerHTML=rows.map(function(r){return '<div class="cc-row"><span>'+r[0]+'</span><b>'+r[1]+'</b></div>'}).join("");
}
function start(){paint();setInterval(function(){if(document.visibilityState==="visible")paint()},60000)}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",function(){setTimeout(start,800)});else setTimeout(start,800);
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V28.0.2.3：所有「数据日」标签统一写法——正常只写日期「11-05」，滞后「滞后 · 11-01」，月度数据「11 月」
function norm(t){
var m;
if((m=/^(?:数据日|Data date) · (\d{4})-(\d{2})-(\d{2})$/.exec(t)))return m[2]+"-"+m[3];
if((m=/^(?:数据日|Data date) · (\d{2})-(\d{2})$/.exec(t)))return m[1]+"-"+m[2];
if((m=/^(?:数据日|Data date) · (\d{4})-(\d{2})$/.exec(t)))return window.BTC_LANG==="en"?["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+m[2]-1]:(+m[2])+" 月";
if((m=/^(滞后|Stale) · \d{4}-(\d{2})-(\d{2})$/.exec(t)))return m[1]+" · "+m[2]+"-"+m[3];
if((m=/^(滞后|Stale) · \d{4}-(\d{2})$/.exec(t)))return m[1]+" · "+(window.BTC_LANG==="en"?["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+m[2]-1]:(+m[2])+" 月");
return null;
}
// V28.0.2.4：只在异常时显示——正常的日期标 is-ok（折叠栏里隐藏，模块里变成淡灰小字）；读取中的标 is-wait（打开后前 15 秒不显示）
var WAIT=/^(等待数据|同步中|链上同步中|检查中|正在读取|Syncing|Waiting for data|Loading)/;
function fix(el){if(!el||!el.classList||!el.classList.contains("fresh-badge"))return;var t=(el.textContent||"").trim(),n=norm(t);if(n&&n!==t){el.textContent=n;t=n}
var ok=/^(\d{2}-\d{2}|\d{1,2} 月|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|刚刚|更新 · 刚刚)$/.test(t)||el.classList.contains("good")&&!/滞后|Stale|不可用|Unavailable/.test(t);
if(el.classList.contains("is-ok")!==ok)el.classList.toggle("is-ok",ok);
var w=WAIT.test(t);if(el.classList.contains("is-wait")!==w)el.classList.toggle("is-wait",w)}
function sweep(){document.querySelectorAll(".fresh-badge").forEach(fix)}
function start(){
document.documentElement.classList.add("sg-quiet");setTimeout(function(){document.documentElement.classList.remove("sg-quiet")},15000);
sweep();
if(!("MutationObserver" in window))return setInterval(sweep,3000);
// V27.4：页面上的变化（比如每秒刷新的价格）攒到下一帧统一处理一次，不再每个变化都检查
var pending=false;
new MutationObserver(function(){if(pending)return;pending=true;requestAnimationFrame(function(){pending=false;sweep()})})
.observe(document.body,{subtree:true,childList:true,characterData:true});
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V27.7：长期持有者分组成本——各持有时间段的平均成本（实现市值 ÷ 持币量），Bitview 周度数据
//   ≤10 年 = 全部 − 10 年以上；6 月–10 年 = ≤10 年 − 6 个月以内；6 月–7 年 = 6 月–10 年 − (7–8 年 + 8–10 年)；6 月–5 年 = 6 月–7 年 − (5–6 年 + 6–7 年)
var KEY="btc_lth_cohort_v1",TTL=12*3600*1000,API="https://bitview.space/api/series/bulk";
var B=["5y_to_6y","6y_to_7y","7y_to_8y","8y_to_10y","10y_to_12y","12y_to_15y","over_15y"];
var LINES=[{k:"l10",zh:"≤10 年",en:"≤10y",c:"var(--text-primary)"},{k:"a5",zh:"6 月–5 年",en:"6m–5y",c:"#e8890c"},{k:"a7",zh:"6 月–7 年",en:"6m–7y",c:"#4466ee"},{k:"a10",zh:"6 月–10 年",en:"6m–10y",c:"#12a170"}];
var D=null,range=0,hover=-1,map=null,loading=false,failed=false,off={};
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function css(n,f){var v=getComputedStyle(document.documentElement).getPropertyValue(n).trim();return v||f}
function col(c){return c.indexOf("var(")===0?css(c.slice(4,-1),"#111"):c}
function usd(v){return !(v>0)?"—":v>=1e4?"$"+(v/1e3).toFixed(1)+"K":v>=1e3?"$"+(v/1e3).toFixed(2)+"K":"$"+Math.round(v)}
function get(u){return typeof tryFetch==="function"?tryFetch(u,30000):fetch(u).then(function(r){return r.json()})}
async function load(force){
try{var c=JSON.parse(localStorage.getItem(KEY));if(c&&c.D&&c.D.d){D=c.D;if(!force&&Date.now()-c.ts<TTL){render();return}}}catch(e){}
if(loading)return;loading=true;render();
try{
if(!force&&window.__sgV28){
var ch=await window.__sgV28.charts();
var cw=ch&&ch.cohortWeekly;
if(cw&&Array.isArray(cw.d)&&cw.d.length>50&&Array.isArray(cw.l10)&&cw.l10[cw.d.length-1]!=null){
D={d:cw.d,p:cw.price||[],l10:cw.l10,a10:cw.a10||[],a7:cw.a7||[],a5:cw.a5||[]};
failed=false;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),D:D}))}catch(e){}
return;
}
}
var names=["date","price","realized_cap","circulating_supply","age_under_6m_realized_cap","age_under_6m_supply"];B.forEach(function(b){names.push("age_"+b+"_realized_cap","age_"+b+"_supply")});
var u=new URL(API);u.searchParams.set("index","week1");u.searchParams.set("series",names.join(","));u.searchParams.set("start","2013-01-01");
var r=await get(u.toString()),d=r[0].data,s0=+r[0].start||0,col_=function(n){var k=names.indexOf(n),c=r[k],cs=+(c&&c.start)||0,cd=(c&&c.data)||[];return d.map(function(_,i){var idx=s0+i-cs,x=idx>=0&&idx<cd.length?cd[idx]:null;return x==null?NaN:+x})};
var px=col_("price"),rc=col_("realized_cap"),sp=col_("circulating_supply"),r6=col_("age_under_6m_realized_cap"),s6=col_("age_under_6m_supply");
var b={};B.forEach(function(x){b[x]={r:col_("age_"+x+"_realized_cap"),s:col_("age_"+x+"_supply")}});
var o={d:d,p:px,l10:[],a10:[],a7:[],a5:[]};
for(var i=0;i<d.length;i++){
var oR=(b["10y_to_12y"].r[i]||0)+(b["12y_to_15y"].r[i]||0)+(b["over_15y"].r[i]||0),oS=(b["10y_to_12y"].s[i]||0)+(b["12y_to_15y"].s[i]||0)+(b["over_15y"].s[i]||0);
if(!isFinite(oR)){oR=0;oS=0}
var R10=rc[i]-oR,S10=sp[i]-oS,Ra=R10-r6[i],Sa=S10-s6[i],R7=Ra-(b["7y_to_8y"].r[i]||0)-(b["8y_to_10y"].r[i]||0),S7=Sa-(b["7y_to_8y"].s[i]||0)-(b["8y_to_10y"].s[i]||0),
R5=R7-(b["5y_to_6y"].r[i]||0)-(b["6y_to_7y"].r[i]||0),S5=S7-(b["5y_to_6y"].s[i]||0)-(b["6y_to_7y"].s[i]||0);
var q=function(R,S){return S>1e3&&R>0?R/S:null};
o.l10.push(q(R10,S10));o.a10.push(q(Ra,Sa));o.a7.push(q(R7,S7));o.a5.push(q(R5,S5));
}
if(d.length<50||o.l10[d.length-1]==null)throw 0;
D=o;failed=false;try{localStorage.setItem(KEY,JSON.stringify({ts:Date.now(),D:D}))}catch(e){}
}catch(e){if(!D)failed=true}
finally{loading=false;render()}
}
function last(a){for(var i=a.length-1;i>=0;i--)if(a[i]>0)return a[i];return null}
function badge(){var b=$("freshLthCohort");if(!b)return;var t,c;
if(D){var day=D.d[D.d.length-1],age=(Date.now()-Date.parse(day+"T00:00:00Z"))/864e5;t=(age>10?(en()?"Stale · ":"滞后 · "):(en()?"Data date · ":"数据日 · "))+day.slice(5);c=age>10?"warn":"good"}
else if(loading){t=en()?"Syncing":"同步中";c="warn"}else if(failed){t=en()?"Unavailable":"暂不可用";c="bad"}else{t=en()?"Waiting for data":"等待数据";c="warn"}
b.textContent=t;b.className="fresh-badge "+c}
function render(){
badge();var E=en(),em=$("lcEmpty");
document.querySelectorAll("[data-lc-range]").forEach(function(x){var on=+x.dataset.lcRange===range;x.setAttribute("aria-pressed",on?"true":"false");x.classList.toggle("active",on);if(E)x.textContent={52:"1Y",156:"3Y",0:"All"}[x.dataset.lcRange]});
if(!D){if(em){em.hidden=false;em.textContent=loading?(E?"Syncing…":"同步中…"):failed?(E?"Unavailable":"暂不可用"):(E?"Waiting for data":"等待数据")}return}
if(em)em.hidden=true;
var px=typeof S!=="undefined"&&S&&S.price>0?S.price:last(D.p);
$("lcLegend").innerHTML=LINES.map(function(l){var v=last(D[l.k]);return '<button type="button" class="'+(off[l.k]?'off':'')+'" data-lc-line="'+l.k+'" style="--c:'+l.c+'"><span><i></i>'+(E?l.en:l.zh)+'</span><b>'+usd(v)+'</b></button>'}).join("");
var vs=LINES.map(function(l){return last(D[l.k])}).filter(function(v){return v>0}),mx=Math.max.apply(null,vs),mn=Math.min.apply(null,vs);
$("lcSpread").innerHTML=(E?"Lines spread ":"四条线相差 ")+'<b>'+((mx/mn-1)*100).toFixed(0)+'%</b>'+(px?(E?" · price vs 6m–5y ":" · 现价比 6 月–5 年成本 ")+'<b>'+((px/last(D.a5)-1)>=0?"+":"−")+Math.abs((px/last(D.a5)-1)*100).toFixed(0)+'%</b>':"");
draw();
}
function draw(){
var cv=$("lcCanvas");if(!cv||!D)return;var box=cv.parentElement,W=box.clientWidth,H=box.clientHeight;if(!W||!H)return;
var n=D.d.length,s0=range?Math.max(0,n-range):0,cnt=n-s0;
var dpr=Math.min(3,window.devicePixelRatio||1);cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);var c=cv.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,W,H);
var padL=46,padR=8,padT=8,padB=20,pw=W-padL-padR,ph=H-padT-padB,lo=Infinity,hi=0;
for(var i=s0;i<n;i++){[D.p[i]].concat(LINES.map(function(l){return D[l.k][i]})).forEach(function(v){if(v>0){lo=Math.min(lo,v);hi=Math.max(hi,v)}})}
lo*=.85;hi*=1.12;var L0=Math.log(lo),L1=Math.log(hi);
var X=function(k){return padL+(cnt>1?(k-s0)/(cnt-1):0)*pw},Y=function(v){return padT+ph-(Math.log(v)-L0)/(L1-L0)*ph};
var FONT=css("--font-sans","-apple-system,system-ui,sans-serif"),tx3=css("--text-tertiary","#888"),grid=css("--border-subtle","rgba(0,0,0,.08)");
c.font="10px "+FONT;c.fillStyle=tx3;c.strokeStyle=grid;c.lineWidth=1;c.textAlign="right";c.textBaseline="middle";
for(var e=Math.ceil(Math.log10(lo));e<=Math.floor(Math.log10(hi));e++){var v=Math.pow(10,e),y=Math.round(Y(v))+.5;c.beginPath();c.moveTo(padL,y);c.lineTo(padL+pw,y);c.stroke();c.fillText(usd(v).replace(".0K","K").replace(".00K","K"),padL-5,y)}
if(Math.floor(Math.log10(hi))-Math.ceil(Math.log10(lo))<1){[lo*1.1,Math.sqrt(lo*hi),hi/1.1].forEach(function(v){var y=Math.round(Y(v))+.5;c.beginPath();c.moveTo(padL,y);c.lineTo(padL+pw,y);c.stroke();c.fillText(usd(v),padL-5,y)})}
c.textAlign="center";c.textBaseline="alphabetic";var lastX=-99,yrs=(Date.parse(D.d[n-1])-Date.parse(D.d[s0]))/864e5>730;
for(i=s0;i<n;i++){var dd=D.d[i],nd=D.d[i-1];if(!nd)continue;var nm=yrs?dd.slice(0,4)!==nd.slice(0,4):dd.slice(5,7)!==nd.slice(5,7);if(!nm)continue;var xx=X(i);if(xx-lastX<(yrs?36:40))continue;lastX=xx;c.fillText(yrs?dd.slice(0,4):(en()?["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+dd.slice(5,7)-1]:(+dd.slice(5,7))+"月"),xx,H-5)}
var line=function(arr,color,w,a){c.strokeStyle=color;c.lineWidth=w;c.globalAlpha=a;c.lineJoin="round";c.beginPath();var st=false;for(var k=s0;k<n;k++){var v=arr[k];if(!(v>0)){st=false;continue}if(!st){c.moveTo(X(k),Y(v));st=true}else c.lineTo(X(k),Y(v))}c.stroke();c.globalAlpha=1};
line(D.p,css("--text-tertiary","#999"),1.2,.75);
LINES.slice().reverse().forEach(function(l){if(!off[l.k])line(D[l.k],col(l.c),1.8,1)});
var lv=$("lcLive");
if(hover>=s0&&hover<n){var hx=X(hover);c.strokeStyle=tx3;c.lineWidth=1;c.beginPath();c.moveTo(hx+.5,padT);c.lineTo(hx+.5,padT+ph);c.stroke();
if(lv)lv.textContent=D.d[hover]+" · "+(en()?"price ":"价格 ")+usd(D.p[hover])+" · "+LINES.map(function(l){return (en()?l.en:l.zh)+" "+usd(D[l.k][hover])}).join(" · ")}
else if(lv)lv.textContent="";
map={padL:padL,pw:pw,s0:s0,cnt:cnt};
}
function init(){
var sec=$("lthCohort");if(!sec)return;
sec.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-lc-range]");if(b){range=+b.dataset.lcRange;hover=-1;render();return}
var l=e.target.closest&&e.target.closest("[data-lc-line]");if(l){off[l.dataset.lcLine]=!off[l.dataset.lcLine];render()}});
var cv=$("lcCanvas"),pick=function(ev){if(!D||!map)return;var r=cv.getBoundingClientRect(),x=(ev.touches?ev.touches[0].clientX:ev.clientX)-r.left;hover=map.s0+Math.max(0,Math.min(map.cnt-1,Math.round((x-map.padL)/map.pw*(map.cnt-1))));draw()};
cv.addEventListener("pointermove",pick);cv.addEventListener("pointerdown",pick);cv.addEventListener("pointerleave",function(){hover=-1;draw()});cv.addEventListener("touchend",function(){hover=-1;draw()},{passive:true});
var rb=$("lthCohortRefreshBtn");
if(rb)rb.addEventListener("click",function(){
if(loading)return;
rb.disabled=true;rb.textContent=en()?"Updating":"更新中";
try{localStorage.removeItem(KEY)}catch(e){}
var b=window.__sgNet&&window.__sgNet.bust?Promise.all([window.__sgNet.bust("age_under_6m_realized_cap"),window.__sgNet.bust("realized_cap")]):Promise.resolve();
b.then(function(){return load(true)}).finally(function(){rb.disabled=false;rb.textContent=en()?"Sync":"更新"});
});
var started=false,go=function(){if(started)return;started=true;load(false)};
if("IntersectionObserver" in window){var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();go()}},{rootMargin:"600px 0px"});io.observe(sec.closest("details")||sec)}else go();
var rafDraw=window.__sgRaf?window.__sgRaf(function(){if(D)draw()}):function(){if(D)draw()};
window.addEventListener("resize",rafDraw,{passive:true});window.addEventListener("themechange",function(){if(D)render()});
if("ResizeObserver" in window)new ResizeObserver(rafDraw).observe(cv.parentElement);
render();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();

;/*EXT_SEP*/
(function(){
"use strict";
// V26.1.0 中英文切换。中文为原文；英文通过对照表在页面上逐段替换，数字、价格、日期保持原样。
var KEY="btc_lang_v1",lang=window.BTC_LANG||"zh";
function setLang(l){try{localStorage.setItem(KEY,l)}catch(e){}location.reload()}
window.setSiteLang=setLang;
function paintToggle(){document.querySelectorAll("[data-lang-btn]").forEach(function(b){var on=b.dataset.langBtn===lang;b.classList.toggle("on",on);b.setAttribute("aria-pressed",on?"true":"false")})}
document.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-lang-btn]");if(b&&b.dataset.langBtn!==lang)setLang(b.dataset.langBtn)});
paintToggle();
if(lang!=="en"){document.documentElement.classList.remove("i18n-pending");return}
// V26.4：对照表单独成文件，只在英文模式下载入
if(!window.I18N_EN&&window.I18N_SRC){var sc=document.createElement("script");sc.src=window.I18N_SRC;sc.onload=boot;sc.onerror=function(){document.documentElement.classList.remove("i18n-pending")};document.head.appendChild(sc);return}
boot();
function boot(){
var D=window.I18N_EN||{};
var NUM=/[$¥]?[−\-+]?\d[\d,]*(?:\.\d+)?(?:[KMBT%x×]|bp)?/g,CJK=/[\u4e00-\u9fff\u3000-\u303f\uff01-\uff1f]/;
var SEP=/(\s·\s|；|，|。|：|！|？|（|）|、)/,SEPMAP={"；":"; ","，":", ","。":". ","：":": ","！":"! ","？":"? ","（":" (","）":") ","、":", "};
var MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function seg(p,whole){
var t=p.trim();if(!t||!CJK.test(t))return p;
if(D[t]!=null)return D[t];
var nums=t.match(NUM)||[],k=t.replace(NUM,"{#}"),v=D[k];
if(v==null)return greedy(t)||(whole?null:piece(t))||p;
return v.replace(/\{ym:(\d+),(\d+)\}/g,function(m,a,b){var y=nums[+a],mo=parseInt(String(nums[+b]||"").replace(/[^\d]/g,""),10);return MON[mo-1]?MON[mo-1]+" "+y:y+"-"+mo})
.replace(/\{(\d+)\}/g,function(m,i){return nums[+i]!=null?nums[+i]:""});
}
// 兜底：把未登记的片段按已知词条从左到右拆开（例如「幂律等待计算」→「Power law Calculating」）
var PLAIN={},MAXL=0;for(var kk in D){if(kk.indexOf("{#}")<0&&kk.length<=16){PLAIN[kk]=D[kk];if(kk.length>MAXL)MAXL=kk.length}}
function greedy(t){
if(t.length>40||NUM.test(t)){NUM.lastIndex=0;return null}NUM.lastIndex=0;
var i=0,out=[];
while(i<t.length){var ch=t[i];if(!CJK.test(ch)){var j=i;while(j<t.length&&!CJK.test(t[j]))j++;out.push(t.slice(i,j).trim());i=j;continue}
var hit=null;for(var L=Math.min(MAXL,t.length-i);L>=1;L--){var sub=t.substr(i,L);if(L===1&&"和与或及的".indexOf(sub)<0)continue;if(PLAIN[sub]!=null){hit=sub;break}}
if(!hit)return null;out.push(PLAIN[hit]);i+=hit.length}
return out.filter(Boolean).join(" ");
}
// 兜底 2：在数字处切开，逐段翻译后按原顺序拼回（例如「LTH 自身供应中有 0.00% 处于未实现亏损」）
function piece(t){
var parts=t.split(/([$¥]?[−\-+]?\d[\d,]*(?:\.\d+)?(?:[KMBT%x×]|bp)?)/);
if(parts.length<2)return null;
var out="",any=false;
for(var i=0;i<parts.length;i++){var x=parts[i];if(!x)continue;
if(i%2===1||!CJK.test(x)){out+=x;continue}
var c=x.trim(),w=D[c]!=null?D[c]:greedy(c);if(w==null)return null;any=true;
var pre=/^\s/.test(x)||(out&&!/\s$/.test(out))?" ":"",post=/\s$/.test(x)||i<parts.length-1?" ":"";
out+=pre+w+post}
if(!any)return null;
return out.replace(/\s+([,.;:!?%)/])/g,"$1").replace(/\s{2,}/g," ").trim();
}
function tr(s){
if(!s||!CJK.test(s))return s;
var pt=s.trim();if(PUNCT[pt]!=null)return PUNCT[pt];
var lead=s.match(/^\s*/)[0],trail=s.match(/\s*$/)[0],t=s.trim().replace(/\s+/g," ");
var whole=seg(t,true);if(whole!==t){whole=whole.charAt(0)==="_"?whole.slice(1):cap(whole);if(/^[,.;:]/.test(whole))lead="";if(/[：，；、]$/.test(t)&&!/\s$/.test(whole))whole+=" ";return lead+whole+trail}
var parts=t.split(SEP),out="";
var low=false;
for(var i=0;i<parts.length;i++){var p=parts[i];if(!p)continue;var sp=p.trim();if(SEPMAP[sp]!=null&&p.length<=3){out+=SEPMAP[sp];low=/[，；：、（]/.test(sp);continue}var x=seg(p);if(x.charAt(0)==="_")x=x.slice(1);else if(low)x=lc(x);low=false;out+=x}
out=out.replace(/\s+([,.;:!?)])/g,"$1").replace(/\(\s+/g,"(").replace(/\s{2,}/g," ").trim();
if(/[：，；、]$/.test(t))out+=" ";
return lead+cap(out)+trail;
}
var PUNCT={"，":", ","。":". ","；":"; ","：":": ","、":", ","！":"! ","？":"? ","（":" (","）":") ","「":"\"","」":"\"","《":"\"","》":"\""};
var PROPER=/^(True|Bitview|Bitcoin|Binance|Coinbase|Fear|Puell|Reserve|Pi|Bedrock|Active|Jiushen|Weibo|Alternative|CryptoCompare|Blockchain|DefiLlama|Polymarket|Satoshi|I|OKX|Glassnode|CoinGecko|GitHub|CoinGlass|Service|Sunday|Monday)\b/;
function lc(x){var m=x.match(/^\s*([A-Z])([a-z])/);if(!m||PROPER.test(x.trim()))return x;return x.replace(/^(\s*)([A-Z])/,function(a,s,c){return s+c.toLowerCase()})}
function cap(o){if(/^(vs\b|p\d|pp\b|[a-z]\s)/.test(o))return o;if(/^(days|blocks|pts|years|months|hours|min|x)$/.test(o))return o;return o.replace(/(^|[.!?]\s+)([a-z])/g,function(m,a,b){return a+b.toUpperCase()})}
window.i18nText=tr;
var seen=new WeakMap(),SKIP=/^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/,ATTRS=["aria-label","title","placeholder"];
function noTr(el){return el&&el.closest&&el.closest('[translate="no"]')}
function node(n){var pe=n.parentElement;if(noTr(pe))return;var v=n.nodeValue;if(seen.get(n)===v||!CJK.test(v))return;var r=(v.trim()==="更新"&&pe&&((pe.tagName==="BUTTON"&&pe.classList.contains("mini-toggle"))||pe.id==="cycleRefresh"))?"Sync":tr(v);if(r!==v)n.nodeValue=r;seen.set(n,n.nodeValue)}
function attrs(el){if(!el.getAttribute)return;for(var i=0;i<ATTRS.length;i++){var v=el.getAttribute(ATTRS[i]);if(v&&CJK.test(v)){var r=tr(v);if(r!==v)el.setAttribute(ATTRS[i],r)}}}
function walk(root){
if(!root)return;
if(root.nodeType===3){if(!(root.parentNode&&SKIP.test(root.parentNode.nodeName)))node(root);return}
if(root.nodeType!==1||SKIP.test(root.nodeName))return;attrs(root);
var w=document.createTreeWalker(root,5,null),n;
while(n=w.nextNode()){if(n.nodeType===3){if(!(n.parentNode&&SKIP.test(n.parentNode.nodeName)))node(n)}else attrs(n)}
}
document.title=tr(document.title);
var activeTab=document.documentElement.dataset.tab||"now",hiddenQueue=[];
Array.prototype.forEach.call(document.body.children,function(ch){
if(ch.classList&&ch.classList.contains("w")){
Array.prototype.forEach.call(ch.children,function(sec){
if(!sec.dataset||!sec.dataset.tab||sec.dataset.tab===activeTab||sec.style.display!=="none")walk(sec);
else hiddenQueue.push(sec);
});
}else{walk(ch)}
});
document.documentElement.classList.remove("i18n-pending");
function drainHidden(){
var t0=performance.now();
while(hiddenQueue.length&&performance.now()-t0<14){walk(hiddenQueue.shift())}
if(hiddenQueue.length)setTimeout(drainHidden,0);
}
if(hiddenQueue.length)setTimeout(drainHidden,0);
window.addEventListener("tab-navigation",function(){
var cur=document.documentElement.dataset.tab;
if(!cur||!hiddenQueue.length)return;
for(var i=hiddenQueue.length-1;i>=0;i--){
if(hiddenQueue[i].dataset&&hiddenQueue[i].dataset.tab===cur){walk(hiddenQueue.splice(i,1)[0])}
}
});
new MutationObserver(function(ms){for(var i=0;i<ms.length;i++){var m=ms[i];if(m.type==="characterData")node(m.target);else if(m.type==="attributes")attrs(m.target);else for(var j=0;j<m.addedNodes.length;j++)walk(m.addedNodes[j])}})
.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:ATTRS});
// V26.4：对照表是按需下载的，比它先画好的图表在此重画一次，图上的文字才会变成英文
try{window.dispatchEvent(new Event("themechange"));window.dispatchEvent(new Event("resize"))}catch(e){}
}
})();

;/*EXT_SEP*/
(function(){
if(window.__sgResonanceInit)return;
window.__sgResonanceInit=true;
var CACHE_KEY="sg_resonance_v8",CACHE_TTL=5*60*1000;
function freshDaily(day){
var age=Math.floor(Date.now()/86400000)-Date.parse(day+"T00:00:00Z")/86400000;
return age>=0&&age<=3;
}
function currentQuote(cb){
var health=typeof HEALTH==="object"&&HEALTH["价格"];
var stamp=health&&(health.dataAt||health.ts);
var main=typeof S==="object"&&S&&!S.manualPrice&&S.price>0&&health&&["ok","cache","fallback"].includes(health.status)
? {price:S.price,at:stamp}:null;
var aux=cb&&cb.spot>0?{price:cb.spot,at:cb.spotAt}:null;
return [main,aux].filter(function(q){return q&&q.at>0&&q.at<=Date.now()&&Date.now()-q.at<=staleLimit("价格")})
.sort(function(a,b){return b.at-a.at})[0]||null;
}
function rateText(rate){return Number.isFinite(rate)?rate+"%":(en()?"Insufficient sample":"样本不足")}
var activeTab="crash",lastState=null,busy=false,auxBusy=false,auxLoaded=false;
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function fmtUsdM(v){
if(v==null||!isFinite(v))return "—";
var a=Math.abs(v),s=v<0?"−":(v>0?"+":"");
if(a>=1e9)return s+"$"+(a/1e9).toFixed(2)+"B";
if(a>=1e6)return s+"$"+(a/1e6).toFixed(0)+"M";
return s+"$"+Math.round(a);
}
function fmtPct(v,d){
if(v==null||!isFinite(v))return "—";
var s=v>0?"+":(v<0?"−":"");
return s+Math.abs(v).toFixed(d==null?2:d)+"%";
}
function fetchJson(url,ms){
var ctrl=typeof AbortController!=="undefined"?new AbortController():null;
var timer=ctrl?setTimeout(function(){try{ctrl.abort()}catch(e){}},ms||9000):null;
return fetch(url,ctrl?{signal:ctrl.signal}:undefined).then(function(r){
if(timer)clearTimeout(timer);
if(!r.ok)throw new Error("HTTP "+r.status);
return r.json();
},function(err){
if(timer)clearTimeout(timer);
throw err;
});
}
function alignBvPrice(r){
if(!Array.isArray(r)||!r[0]||!r[1])throw new Error("bv price");
var ref=r[0],pc=r[1],ds=ref.data||[],ps=pc.data||[],s0=+ref.start||0,s1=+pc.start||0;
var today=new Date().toISOString().slice(0,10),dates=[],prices=[];
for(var i=0;i<ds.length;i++){
var d=typeof ds[i]==="string"?ds[i].slice(0,10):"";
var k=s0+i-s1,p=(k>=0&&k<ps.length)?+ps[k]:0;
if(d&&d<today&&isFinite(p)&&p>0){dates.push(d);prices.push(p)}
}
return {dates:dates,prices:prices};
}
// V28.0.3 / V2.4.3：按需异步加载 CYCLE_SEED + 最近 120 天轻量补齐（约 2 KB），避免阻塞首页首屏
function fetchPriceSeries(){
var ready=(typeof CYCLE_SEED!=="undefined")?Promise.resolve(CYCLE_SEED)
:(typeof window.__loadCycleSeed==="function"?window.__loadCycleSeed().catch(function(){return null}):Promise.resolve(null));
return ready.then(function(){
var seedRows=(typeof CYCLE_SEED!=="undefined"&&CYCLE_SEED&&Array.isArray(CYCLE_SEED.rows))?CYCLE_SEED.rows:null;
if(seedRows&&seedRows.length>2000){
var byD={};
for(var i=0;i<seedRows.length;i++){
var sr=seedRows[i],c=+(sr&&sr.close);
if(sr&&sr.time>0&&c>0){
var dd=new Date(sr.time*1000).toISOString().slice(0,10);
byD[dd]=c;
}
}
return fetchJson("https://bitview.space/api/series/bulk?index=day1&series=date,price&start=-120",10000).then(function(r){
var tail=alignBvPrice(r);
for(var j=0;j<tail.dates.length;j++)byD[tail.dates[j]]=tail.prices[j];
var keys=Object.keys(byD).sort();
return {dates:keys,prices:keys.map(function(k){return byD[k]})};
}).catch(function(){
var keys=Object.keys(byD).sort();
return {dates:keys,prices:keys.map(function(k){return byD[k]})};
});
}
return (window.__sgV28?window.__sgV28.json("./data/old-coins.json",false,9000):fetchJson("./data/old-coins.json",9000)).then(function(j){
var rows=j&&Array.isArray(j.rows)?j.rows:[];
if(rows.length<1000)throw new Error("short old-coins");
var dates=[],prices=[];
for(var i2=0;i2<rows.length;i2++){
var p=+rows[i2][1];
if(rows[i2][0]&&p>0){dates.push(rows[i2][0]);prices.push(p)}
}
return {dates:dates,prices:prices};
}).catch(function(){
return fetchJson("https://bitview.space/api/series/bulk?index=day1&series=date,price&start=2011-01-01",14000).then(alignBvPrice);
});
});
}
function fetchBitviewSth(){
var u="https://bitview.space/api/series/bulk?index=day1&series=date,price,sth_realized_price,sopr_24h,balance_1k_to_10k_btc_realized_loss_sum_24h,realized_loss_sum_24h&start=-366";
return fetchJson(u,13000).then(function(b){
function arrOf(resp,idx){return (Array.isArray(resp)&&resp[idx]&&Array.isArray(resp[idx].data))?resp[idx].data:[]}
function lastNum(arr){for(var i=arr.length-1;i>=0;i--){if(typeof arr[i]==="number"&&isFinite(arr[i]))return arr[i]}return null}
function p99Of(vals){if(!vals.length)return null;var s=vals.slice().sort(function(a,c){return a-c});return s[Math.min(s.length-1,Math.floor(s.length*0.99))]}
var dates=arrOf(b,0),prices=arrOf(b,1),sth=arrOf(b,2),sopr=arrOf(b,3),bal=arrOf(b,4),tot=arrOf(b,5);
var out={sthRp:lastNum(sth),soprNow:lastNum(sopr),whaleLoss:null,netLoss:null};
var L=Math.min(dates.length,prices.length,sopr.length,bal.length,tot.length);
if(L>=180){
var balBtc=[],totBtc=[];
for(var i=0;i<L;i++){
var p=prices[i];
balBtc.push((typeof bal[i]==="number"&&isFinite(bal[i])&&typeof p==="number"&&p>0)?bal[i]/p:0);
totBtc.push((typeof tot[i]==="number"&&isFinite(tot[i])&&typeof p==="number"&&p>0)?tot[i]/p:0);
}
var p99Bal=p99Of(balBtc.slice(0,L-1)),p99Tot=p99Of(totBtc.slice(0,L-1));
var nowSopr=typeof sopr[L-1]==="number"&&isFinite(sopr[L-1])?sopr[L-1]:out.soprNow;
var wHit=false,wDay=null,nHit=false,nDay=null;
for(var k=Math.max(0,L-14);k<L;k++){
var sp=sopr[k];
if(typeof sp==="number"&&isFinite(sp)){
if(p99Bal!=null&&balBtc[k]>p99Bal&&balBtc[k]>500&&sp<0.97){wHit=true;wDay=String(dates[k]||"").slice(0,10)}
if(p99Tot!=null&&totBtc[k]>p99Tot&&sp<0.95){nHit=true;nDay=String(dates[k]||"").slice(0,10)}
}
}
out.whaleLoss={nowBtc:balBtc[L-1],p99Btc:p99Bal,soprNow:nowSopr,hit:wHit,hitDate:wDay,avail:p99Bal!=null&&nowSopr!=null};
out.netLoss={nowBtc:totBtc[L-1],p99Btc:p99Tot,soprNow:nowSopr,hit:nHit,hitDate:nDay,avail:p99Tot!=null&&nowSopr!=null};
}
return out;
});
}
function fetchEtf(){
var parseDays=function(j){
var arr=(j&&Array.isArray(j.days))?j.days:[],clean=[];
for(var i=0;i<arr.length;i++){if(arr[i]&&typeof arr[i].netFlowUsd==="number")clean.push(arr[i].netFlowUsd)}
if(clean.length<5)return null;
var n=clean.length,sum5=0;for(var k=n-5;k<n;k++)sum5+=clean[k];
return {sum5:sum5,thru:(j&&j.updatedThrough)||""};
};
return (window.__sgV28?window.__sgV28.json("./data/etf-flows.json",false,7000).then(function(j){var d=parseDays(j);if(!d)throw 0;return d}):fetchJson("./data/etf-flows.json",7000).then(parseDays)).catch(function(){
return fetchJson("https://www.tftc.io/bitcoin-etf-flows/data.json",9000).then(parseDays);
});
}
function fetchStablecoin(){
return (window.__sgV28?window.__sgV28.json("./data/stablecoins.json",false,6000):fetchJson("./data/stablecoins.json",6000)).then(function(pre){
if(!pre||!Array.isArray(pre.u)||!Array.isArray(pre.c)||pre.u.length<32||pre.u.length!==pre.c.length)throw new Error("no local stb");
var n=pre.u.length,tot=function(idx){return (+pre.u[idx]||0)+(+pre.c[idx]||0)},now=tot(n-1);
return {d7:now-tot(n-8),d30:now-tot(n-31)};
}).catch(function(){
return fetchJson("https://stablecoins.llama.fi/stablecoins?includePrices=true",12000).then(function(r){
var list=(r&&r.peggedAssets)||[],d7=0,d30=0,got=0;
list.forEach(function(a){
if(!a||(a.symbol!=="USDT"&&a.symbol!=="USDC"))return;
var now=+(a.circulating&&a.circulating.peggedUSD),pw=+(a.circulatingPrevWeek&&a.circulatingPrevWeek.peggedUSD),pm=+(a.circulatingPrevMonth&&a.circulatingPrevMonth.peggedUSD);
if(now>1e9&&pw>1e9&&pm>1e9){d7+=now-pw;d30+=now-pm;got++}
});
if(got<2)throw new Error("bad stablecoin");
return {d7:d7,d30:d30};
});
});
}
function fetchFng(){
return fetchJson("https://api.alternative.me/fng/?limit=10",8000).then(function(j){
var arr=j&&Array.isArray(j.data)?j.data:[];
var vals=arr.slice(0,7).map(function(x){return parseInt(x.value,10)}).filter(function(v){return isFinite(v)});
if(!vals.length)throw new Error("empty fng");
return {now:vals[0],min7:Math.min.apply(null,vals),max7:Math.max.apply(null,vals)};
});
}
function fetchDerivatives(){
var oiP=(window.__sgV28?window.__sgV28.json("./data/stablecoins.json",false,6000):fetchJson("./data/stablecoins.json",6000)).then(function(pre){
var d=pre&&pre.drv;if(!d||!isFinite(+d.oi7dPct))throw new Error("no pre oi");
return {oi7dPct:+d.oi7dPct,oiUsd:isFinite(+d.oiUsd)?+d.oiUsd:null};
}).catch(function(){
return fetchJson("https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=BTC-USDT-SWAP",7500).then(function(j){
var u=+(j&&j.data&&j.data[0]&&j.data[0].oiUsd);if(!(u>1e7))throw new Error("okx oi");
return {oi7dPct:null,oiUsd:u,venue:"OKX"};
}).catch(function(){
return fetchJson("https://api.bitget.com/api/v2/mix/market/open-interest?symbol=BTCUSDT&productType=USDT-FUTURES",7500).then(function(j){
var sz=+(j&&j.data&&j.data.openInterestList&&j.data.openInterestList[0]&&j.data.openInterestList[0].size),ms=typeof S!=="undefined"&&S?S:window.S,px=+(ms&&ms.price)||0;
if(!(sz>0&&px>0))throw new Error("bg oi");
return {oi7dPct:null,oiUsd:sz*px,venue:"Bitget"};
});
});
});
var frP=fetchJson("https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP",7500).then(function(j){
var r=+(j&&j.data&&j.data[0]&&j.data[0].fundingRate);if(!isFinite(r))throw new Error("okx fr");return r*3*365*100;
}).catch(function(){
return fetchJson("https://api.bitget.com/api/v2/mix/market/current-fund-rate?symbol=BTCUSDT&productType=USDT-FUTURES",7500).then(function(j){
var r=+(j&&j.data&&j.data[0]&&j.data[0].fundingRate);if(!isFinite(r))throw new Error("bg fr");return r*3*365*100;
});
});
return Promise.all([oiP.catch(function(){return null}),frP.catch(function(){return null})]).then(function(r){return {oi:r[0],frAnn:r[1]}});
}
function fetchCoinbasePremium(){
var bnUrl="https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=10";
var cbUrl="https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400";
var bnLiveUrl="https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT";
var cbLiveUrl="https://api.exchange.coinbase.com/products/BTC-USD/ticker";
return Promise.all([
fetchJson(bnUrl,8000).catch(function(){return null}),
fetchJson(cbUrl,8000).catch(function(){return null}),
fetchJson(bnLiveUrl,7000).catch(function(){return null}),
fetchJson(cbLiveUrl,7000).catch(function(){return null})
]).then(function(res){
var bnK=res[0],cbK=res[1],bnL=res[2],cbL=res[3];
var spot=bnL&&+bnL.price?+bnL.price:null,cbSpot=cbL&&+cbL.price?+cbL.price:null;
var livePrem=(spot&&cbSpot)?((cbSpot-spot)/spot*100):null;
var prem7=null;
if(Array.isArray(bnK)&&Array.isArray(cbK)&&cbK.length>=7){
var cbMap={};for(var i=0;i<cbK.length;i++)cbMap[Math.floor((+cbK[i][0])/86400)*86400]=+cbK[i][4];
var prems=[];
for(var j=0;j<bnK.length;j++){
var bts=Math.floor((+bnK[j][0]/1000)/86400)*86400,bc=+bnK[j][4];
if(cbMap[bts]&&bc>0)prems.push((cbMap[bts]-bc)/bc*100);
}
if(prems.length>=7){var s7=0;for(var b=prems.length-7;b<prems.length;b++)s7+=prems[b];prem7=s7/7}
}
if(prem7==null)prem7=livePrem;
return {spot:spot,spotAt:spot?Date.now():null,livePrem:livePrem,prem7:prem7};
});
}
// Quantitative 12-Year Backtest Engine (Unified with site's 2026 Refit AHR999: 5.5856, -16.1567)
function computeIndicatorsAndBacktest(ps,quote){
if(!ps||!ps.prices||ps.prices.length<400)return null;
var dates=ps.dates,P=ps.prices,N=P.length;
function sma(arr,w){
var out=new Array(arr.length),s=0;
for(var i=0;i<arr.length;i++){
s+=arr[i];if(i>=w)s-=arr[i-w];
out[i]=i>=w-1?(s/w):null;
}
return out;
}
var sma20=sma(P,20),sma111=sma(P,111),sma350=sma(P,350);
var rsi14=new Array(N),ag=0,al=0;
for(var i=1;i<N;i++){
var diff=P[i]-P[i-1],g=diff>0?diff:0,l=diff<0?-diff:0;
if(i<=14){ag+=g;al+=l;if(i===14){ag/=14;al/=14;rsi14[i]=al===0?100:100-100/(1+ag/al)}}
else{ag=(ag*13+g)/14;al=(al*13+l)/14;rsi14[i]=al===0?100:100-100/(1+ag/al)}
}
var genesis=Date.UTC(2009,0,3)/1000,ahr=new Array(N),inv=0;
for(var k=0;k<N;k++){
inv+=1/P[k];if(k>=200)inv-=1/P[k-200];
if(k>=199){
var dca200=200/inv;
var ts=Date.parse(dates[k]+"T00:00:00Z")/1000;
var days=Math.max(1,(ts-genesis)/86400);
var expVal=Math.pow(10,5.5856*Math.log10(days)-16.1567);
ahr[k]=(P[k]/dca200)*(P[k]/expVal);
}
}
var piRatio=new Array(N);
for(var m=0;m<N;m++)piRatio[m]=sma350[m]?(sma111[m]/(2*sma350[m])):null;
// Backtest from 2014-01-01 to N-91
var crashEv=[],rallyLeftEv=[],rallyRightEv=[],base30=[],base90=[],base180=[];
var lastC=-99,lastRL=-99,lastRR=-99;
function med(a){if(!a.length)return null;var s=a.slice().sort(function(x,y){return x-y}),mi=Math.floor(s.length/2);return s.length%2?s[mi]:(s[mi-1]+s[mi])/2}
for(var t=360;t<N-91;t++){
if(dates[t]<"2014-01-01")continue;
var r30=(P[t+30]-P[t])/P[t]*100,r90=(P[t+90]-P[t])/P[t]*100;
var r180=(t+180<N)?((P[t+180]-P[t])/P[t]*100):null;
base30.push(r30);base90.push(r90);if(r180!=null)base180.push(r180);
if(piRatio[t]!=null&&piRatio[t]>0.88&&sma20[t]!=null&&P[t]<sma20[t]&&t-lastC>=30){
crashEv.push({d:dates[t],p:P[t],r30:r30,r90:r90,r180:r180});
lastC=t;
}
if(ahr[t]!=null&&ahr[t]<0.45&&rsi14[t]!=null&&rsi14[t]<35&&t-lastRL>=45){
rallyLeftEv.push({d:dates[t],p:P[t],r30:r30,r90:r90,r180:r180});
lastRL=t;
}
if(ahr[t]!=null&&ahr[t]<0.45&&sma20[t]!=null&&P[t]>sma20[t]&&t-lastRR>=45){
var minR=100;for(var q=t-30;q<=t;q++){if(rsi14[q]!=null&&rsi14[q]<minR)minR=rsi14[q]}
if(minR<35){
rallyRightEv.push({d:dates[t],p:P[t],r30:r30,r90:r90,r180:r180});
lastRR=t;
}
}
}
function sum(evs,isC){
var a30=evs.map(function(x){return x.r30}),a90=evs.map(function(x){return x.r90});
var a180=evs.map(function(x){return x.r180}).filter(function(v){return v!=null});
var h30=0,h90=0,h180=0;
for(var i2=0;i2<a30.length;i2++)if(isC?a30[i2]<0:a30[i2]>0)h30++;
for(var j2=0;j2<a90.length;j2++)if(isC?a90[j2]<0:a90[j2]>0)h90++;
for(var k2=0;k2<a180.length;k2++)if(isC?a180[k2]<0:a180[k2]>0)h180++;
return {
n:evs.length,n180:a180.length,m30:med(a30),m90:med(a90),m180:med(a180),
rate30:a30.length?Math.round(h30/a30.length*100):null,
rate90:a90.length?Math.round(h90/a90.length*100):null,
rate180:a180.length?Math.round(h180/a180.length*100):null,
recent:evs.slice(-4).reverse()
};
}
var last=N-1;
var minRsi30=100;for(var w=Math.max(0,last-30);w<=last;w++){if(rsi14[w]!=null&&rsi14[w]<minRsi30)minRsi30=rsi14[w]}
// Live AHR999 override if live S.price is available so it matches Home hero to the third decimal
var livePx=quote&&quote.price;
var liveAhr=ahr[last];
if(livePx>0&&N>=200){
var invNow=0;for(var z=N-199;z<N;z++)invNow+=1/P[z];invNow+=1/livePx;
var dcaNow=200/invNow,daysNow=Math.max(1,(Date.now()/1000-genesis)/86400);
liveAhr=(livePx/dcaNow)*(livePx/Math.pow(10,5.5856*Math.log10(daysNow)-16.1567));
}
return {
now:{date:dates[last],price:P[last],sma20:sma20[last],pi:piRatio[last],ahr:liveAhr,rsi14:rsi14[last],minRsi30:minRsi30},
bt:{
span:"2014-01-01 ~ "+dates[N-92],
base30:med(base30),base90:med(base90),base180:med(base180),
crash:sum(crashEv,true),
rallyLeft:sum(rallyLeftEv,false),
rallyRight:sum(rallyRightEv,false)
}
};
}
function evaluate(data){
var E=en();
var quote=currentQuote(data.cb);
var calc=computeIndicatorsAndBacktest(data.ps,quote);
var nw=calc?calc.now:{};
var bt=calc?calc.bt:null;
var spot=quote&&quote.price;
var day=nw.date||null;
var blocked=!day?(E?"Daily price history unavailable":"缺少日线数据"):
!freshDaily(day)?(E?"Daily prices last updated ":"日线数据滞后 · ")+day:
!quote?(E?"Waiting for a current quote":"等待有效现货报价"):null;
var wCrash=bt&&bt.crash.rate30,wLeft=bt&&bt.rallyLeft.rate90,wRight=bt&&bt.rallyRight.rate180;
// === 1. Verified Crash Warning (PiCycle > 0.88 & P < SMA20) ===
var c1Avail=(nw.pi!=null),c1Hit=(c1Avail&&nw.pi>0.88);
var c2Avail=(spot!=null&&nw.sma20!=null),c2Hit=(c2Avail&&spot<nw.sma20);
var cCnt=(c1Hit?1:0)+(c1Hit&&c2Hit?1:0);
var cLevel=(c1Hit&&c2Hit)?"danger":(c1Hit?"warn":"ok");
var cLabel=E
?(cLevel==="danger"?"High-zone breakdown":(cLevel==="warn"?"PiCycle overheated":"High-zone risk inactive"))
:(cLevel==="danger"?"高位破位预警":(cLevel==="warn"?"PiCycle 过热警戒":"高位风险未触发"));
var cGate=E
?(cLevel==="danger"?"PiCycle > 0.88 + below SMA20 confirmed":(cLevel==="warn"?"PiCycle > 0.88; watch SMA20 support":"PiCycle "+(nw.pi!=null?nw.pi.toFixed(2):"—")+" (<0.88), muted in low zones"))
:(cLevel==="danger"?"PiCycle 过热 + 跌破 20 日线共振确认":(cLevel==="warn"?"PiCycle 已超 0.88，留意 20 日均线支撑":"当前 PiCycle "+(nw.pi!=null?nw.pi.toFixed(2):"—")+"（<0.88），低位自动屏蔽"));
var crashItems=[
{layer:E?"Top":"高位",name:E?"PiCycle approaching top (SMA111 ÷ 2×SMA350 > 0.88)":"PiCycle 逼近顶部（SMA111 ÷ 2×SMA350 > 0.88）",avail:c1Avail,hit:c1Hit,val:c1Avail?(E?("Current "+nw.pi.toFixed(3)+" (threshold 0.880)"):("当前 "+nw.pi.toFixed(3)+"（阈值 0.880）")):(E?"N/A":"暂缺")},
{layer:E?"Trend":"破位",name:E?"Spot below 20D SMA (active only when overheated)":"现价跌破 20 日均线（仅高位有效）",avail:c2Avail,hit:(c1Hit&&c2Hit),val:c2Avail?((E?"Spot $":"现价 $")+Math.round(spot).toLocaleString("en-US")+" vs SMA20 $"+Math.round(nw.sma20).toLocaleString("en-US")+(c1Hit?"":(E?" · Muted below 0.88":" · 低位已自动屏蔽"))):(E?"N/A":"暂缺")}
];
var crash={
cnt:cCnt,level:cLevel,label:cLabel,gateText:cGate,items:crashItems,winRate:wCrash,
bars:[
{lbl:nw.pi!=null?nw.pi.toFixed(2):"—",pct:nw.pi!=null?Math.min(100,Math.round(nw.pi/0.88*100)):0},
{lbl:c1Hit?(c2Hit?(E?"Broken":"已破"):(E?"Holding":"守住")):(E?"Muted":"屏蔽"),pct:(c1Hit&&c2Hit)?100:0},
{lbl:bt&&bt.crash.rate30!=null?(bt.crash.rate30+"%"):"—",pct:bt&&bt.crash.rate30?bt.crash.rate30:0}
]
};
// === 2. Verified Rally Ignition (AHR999 Refit < 0.45 + RSI14 < 35 / Reclaim SMA20) ===
var r1Avail=(nw.ahr!=null),r1Hit=(r1Avail&&nw.ahr<0.45);
var r2Avail=(nw.rsi14!=null),r2Left=(r2Avail&&nw.rsi14<35),r2Was=(nw.minRsi30!=null&&nw.minRsi30<35);
var r3Avail=(spot!=null&&nw.sma20!=null),r3Hit=(r3Avail&&spot>nw.sma20);
var rRight=(r1Hit&&r2Was&&r3Hit);
var rLeft=(r1Hit&&r2Left);
var rCnt=(r1Hit?1:0)+(r2Left||r2Was?1:0)+(r3Hit?1:0);
var rLevel=rRight?"go":(rLeft?"ready":"ok");
var rLabel=E
?(rRight?"Right-side breakout":(rLeft?"Left-side oversold":(r1Hit?"Deep value base":"Standby")))
:(rRight?"右侧启动确认":(rLeft?"左侧超卖抄底区":(r1Hit?"低估磨底中":"观望")));
var rGate=E
?(rRight?("Deep value + washout + reclaimed SMA20 (180d up share "+rateText(wRight)+")"):(rLeft?("Deep value + RSI<35 oversold (90d up share "+rateText(wLeft)+"); wait for SMA20 reclaim"):(r1Hit?"AHR999 < 0.45; waiting for RSI<35 or SMA20 reclaim":"AHR999 not in deep-value zone (<0.45)")))
:(rRight?("深度低估 + 洗盘完成 + 重返 20 日线（180日收涨比例 "+rateText(wRight)+"）"):(rLeft?("深度低估 + RSI<35 恐慌超卖（90日收涨比例 "+rateText(wLeft)+"），等待站回 20 日线确认右侧"):(r1Hit?"已入 AHR999 < 0.45 深度低估区，等待 RSI 超卖或站回 SMA20":"AHR999 未达深度低估区（< 0.45）")));
var rallyItems=[
{layer:E?"Value":"估值",name:E?"AHR999 (2026 refit) deep value (< 0.45)":"AHR999（新拟合）深度低估（< 0.45）",avail:r1Avail,hit:r1Hit,val:r1Avail?(E?("Current "+nw.ahr.toFixed(3)+" (threshold 0.450)"):("当前 "+nw.ahr.toFixed(3)+"（阈值 0.450）")):(E?"N/A":"暂缺")},
{layer:E?"RSI":"超卖",name:E?"RSI14 panic oversold (now or 30D low < 35)":"RSI14 恐慌超卖（当前或近 30 日 < 35）",avail:r2Avail,hit:(r2Left||r2Was),val:r2Avail?(E?("Current "+nw.rsi14.toFixed(1)+" · 30D low "+nw.minRsi30.toFixed(1)):("当前 "+nw.rsi14.toFixed(1)+" · 30日最低 "+nw.minRsi30.toFixed(1))):(E?"N/A":"暂缺")},
{layer:E?"Trend":"右侧",name:E?"Spot reclaimed 20D SMA (confirming reversal)":"现价重新站上 20 日均线（确认止跌启动）",avail:r3Avail,hit:r3Hit,val:r3Avail?((E?"Spot $":"现价 $")+Math.round(spot).toLocaleString("en-US")+" vs SMA20 $"+Math.round(nw.sma20).toLocaleString("en-US")):(E?"N/A":"暂缺")}
];
var wl=data.bv&&data.bv.whaleLoss,nl=data.bv&&data.bv.netLoss;
var fmtBtcInt=function(v){return Math.round(v).toLocaleString("en-US")+" BTC"};
var waitAux=data.auxLoaded?(E?"Unavailable":"暂不可用"):(E?"Loads on expand":"展开后读取");
rallyItems.push(
{layer:E?"Whale":"巨鲸",name:E?"1k–10k BTC whale extreme loss (>365D P99) + SOPR < 0.97":"巨鲸地址 1k–10k 极端亏损（>365日 P99）+ SOPR < 0.97",avail:!!(wl&&wl.avail),hit:!!(wl&&wl.hit),val:(wl&&wl.avail)?((E?"Now ":"当前 ")+fmtBtcInt(wl.nowBtc)+" vs P99 "+fmtBtcInt(wl.p99Btc)+" · SOPR "+wl.soprNow.toFixed(3)+(wl.hit&&wl.hitDate?(" · "+(E?"Hit ":"近14日触发 ")+wl.hitDate.slice(5)):"")):waitAux},
{layer:E?"Cap":"投降",name:E?"Network extreme realized loss (>365D P99) + SOPR < 0.95":"全网极端实现亏损（>365日 P99）+ SOPR < 0.95",avail:!!(nl&&nl.avail),hit:!!(nl&&nl.hit),val:(nl&&nl.avail)?((E?"Now ":"当前 ")+fmtBtcInt(nl.nowBtc)+" vs P99 "+fmtBtcInt(nl.p99Btc)+" · SOPR "+nl.soprNow.toFixed(3)+(nl.hit&&nl.hitDate?(" · "+(E?"Hit ":"近14日触发 ")+nl.hitDate.slice(5)):"")):waitAux}
);
var rally={
cnt:rCnt,level:rLevel,label:rLabel,gateText:rGate,items:rallyItems,winLeft:wLeft,winRight:wRight,
bars:[
{lbl:nw.ahr!=null?nw.ahr.toFixed(2):"—",pct:r1Hit?100:(nw.ahr!=null?Math.max(10,Math.round(0.45/nw.ahr*100)):0)},
{lbl:nw.rsi14!=null?nw.rsi14.toFixed(0):"—",pct:(r2Left||r2Was)?100:25},
{lbl:r3Hit?(E?"Above":"站上"):(E?"Below":"下方"),pct:r3Hit?100:0}
]
};
if(!blocked&&![nw.pi,nw.sma20,nw.ahr,nw.rsi14,nw.minRsi30].every(Number.isFinite))blocked=E?"Required indicators unavailable":"关键指标缺失";
if(blocked){
[crash,rally].forEach(function(signal){
signal.level="unknown";
signal.label=E?"Unavailable":"无法判断";
signal.gateText=blocked;
signal.cnt=null;
signal.items.forEach(function(item){item.avail=false;item.hit=false;item.val=blocked});
signal.bars.forEach(function(bar){bar.lbl="—";bar.pct=0});
});
}
return {ps:data.ps,crash:crash,rally:rally,bt:bt,meta:{day:day,quoteAt:quote&&quote.at,blocked:blocked,lang:E?"en":"zh",cb:data.cb,drv:data.drv,etf:data.etf,bv:data.bv,stb:data.stb,fng:data.fng,auxLoaded:!!data.auxLoaded,ts:Date.now()}};
}
function renderBacktest(bt){
var meta=$("rsBtMeta"),body=$("rsBtBody"),E=en();
if(!body)return;
if(!bt){if(meta)meta.textContent=E?"Insufficient history":"历史样本不足";body.textContent="";return}
if(meta)meta.textContent=bt.span;
function fR(v){
if(v==null||!isFinite(v))return "—";
var cls=v>=0?"rs-bt-up":"rs-bt-dn";
return '<span class="'+cls+'">'+(v>=0?"+":"−")+Math.abs(v).toFixed(1)+"%</span>";
}
function outcome(rate,count,direction){
if(!Number.isFinite(rate))return E?" · Insufficient sample":" · 样本不足";
return " ("+rate+"% "+direction+", n="+count+")";
}
var c=bt.crash,rl=bt.rallyLeft,rr=bt.rallyRight;
var h='<table class="rs-bt-tbl"><thead><tr><th>'+(E?"Verified signal":"已验证信号")+'</th><th>'+(E?"Count":"样本数")+'</th><th>'+(E?"30D med":"30日中位")+'</th><th>'+(E?"90D med":"90日中位")+'</th><th>'+(E?"180D med":"180日中位")+'</th></tr></thead><tbody>'+
'<tr><td>'+(E?"Crash · Breakdown":"大跌·高位破位")+'</td><td>n='+c.n+'</td><td>'+fR(c.m30)+outcome(c.rate30,c.n,E?"dn":"跌")+'</td><td>'+fR(c.m90)+outcome(c.rate90,c.n,E?"dn":"跌")+'</td><td>'+fR(c.m180)+'</td></tr>'+
'<tr><td>'+(E?"Rally · Left oversold":"上涨·左侧超卖")+'</td><td>n='+rl.n+'</td><td>'+fR(rl.m30)+outcome(rl.rate30,rl.n,E?"up":"涨")+'</td><td>'+fR(rl.m90)+outcome(rl.rate90,rl.n,E?"up":"涨")+'</td><td>'+fR(rl.m180)+outcome(rl.rate180,rl.n180,E?"up":"涨")+'</td></tr>'+
'<tr><td>'+(E?"Rally · Right reclaim":"上涨·右侧站回")+'</td><td>n='+rr.n+'</td><td>'+fR(rr.m30)+outcome(rr.rate30,rr.n,E?"up":"涨")+'</td><td>'+fR(rr.m90)+outcome(rr.rate90,rr.n,E?"up":"涨")+'</td><td>'+fR(rr.m180)+outcome(rr.rate180,rr.n180,E?"up":"涨")+'</td></tr>'+
'<tr><td>'+(E?"Whale 1k–10k loss + SOPR<0.97":"巨鲸极端亏损+SOPR<0.97")+'</td><td>n=9</td><td>'+fR(7.7)+outcome(78,9,E?"up":"涨")+'</td><td>'+fR(22.3)+outcome(78,9,E?"up":"涨")+'</td><td>'+fR(36.6)+outcome(100,9,E?"up":"涨")+'</td></tr>'+
'<tr><td>'+(E?"Network loss + SOPR<0.95":"全网极端亏损+SOPR<0.95")+'</td><td>n=9</td><td>'+fR(4.5)+outcome(78,9,E?"up":"涨")+'</td><td>'+fR(22.3)+outcome(78,9,E?"up":"涨")+'</td><td>'+fR(42.8)+outcome(67,9,E?"up":"涨")+'</td></tr>'+
'<tr><td style="color:var(--text-secondary)">'+(E?"Any day baseline":"同期任意一天")+'</td><td style="color:var(--text-secondary)">'+(E?"Base":"基准")+'</td><td>'+fR(bt.base30)+'</td><td>'+fR(bt.base90)+'</td><td>'+fR(bt.base180)+'</td></tr>'+
'</tbody></table>';
var rec=activeTab==="crash"?c.recent:rr.recent;
if(rec&&rec.length){
h+='<div class="rs-bt-rec"><span class="rs-bt-chip" style="background:transparent;padding-left:0">'+(E?"Recent triggers:":"最近触发：")+'</span>';
for(var i=0;i<rec.length;i++){
h+='<span class="rs-bt-chip">'+rec[i].d+' ('+(E?"30d ":"30日 ")+fR(rec[i].r30)+' · '+(E?"90d ":"90日 ")+fR(rec[i].r90)+')</span>';
}
h+='</div>';
}
h+='<p class="sg-aux" style="margin:8px 0 0">'+(E
?("Window: "+bt.span+" · Method: UTC daily-close deduplicated events (crash ≥30D apart, rally ≥45D apart), counting directional closes at +30/+90/+180D. Historical backtest hit rates describe past samples only, not future rise/drop probabilities.")
:("统计区间："+bt.span+" · 计算口径：UTC 日线收盘触发去重（大跌间隔 ≥30 日，上涨间隔 ≥45 日），按触发后 30/90/180 日收涨/收跌比例计算。历史统计仅反映过往样本，不代表未来涨跌概率。"))+'</p>';
body.innerHTML=h;
}
function renderAux(m){
var E=en(),waitTxt=m&&m.auxLoaded?(E?"Unavailable":"暂不可用"):(E?"Loads on expand":"展开后读取");
if($("rsValCb")){
$("rsValCb").textContent=m&&m.cb&&m.cb.livePrem!=null?fmtPct(m.cb.livePrem,3):"—";
$("rsSubCb").textContent=m&&m.cb&&m.cb.prem7!=null?((E?"7D avg ":"7日均 ")+fmtPct(m.cb.prem7,3)):waitTxt;
}
if($("rsValOi")){
var oiObj=m&&m.drv&&m.drv.oi;
$("rsValOi").textContent=oiObj?(oiObj.oi7dPct!=null?fmtPct(oiObj.oi7dPct,1):(oiObj.oiUsd?"$"+(oiObj.oiUsd/1e9).toFixed(2)+"B":"—")):"—";
var oiVenue=oiObj&&oiObj.oi7dPct==null&&oiObj.venue?((E?oiObj.venue+" OI · ":oiObj.venue+" 持仓 · ")):"";
$("rsSubOi").textContent=m&&m.drv&&m.drv.frAnn!=null?(oiVenue+(E?"Ann. funding ":"年化费率 ")+fmtPct(m.drv.frAnn,1)):waitTxt;
}
if($("rsValEtf")){
$("rsValEtf").textContent=m&&m.etf?fmtUsdM(m.etf.sum5):"—";
$("rsSubEtf").textContent=m&&m.etf?(m.etf.thru?((E?"Data date · ":"数据日 · ")+m.etf.thru.slice(5)):(E?"Public data":"公开数据")):waitTxt;
}
if($("rsValStb")){
$("rsValStb").textContent=m&&m.stb?fmtUsdM(m.stb.d7):"—";
$("rsSubStb").textContent=m&&m.stb?((E?"30D ":"30日 ")+fmtUsdM(m.stb.d30)):waitTxt;
}
if($("rsValFng")){
$("rsValFng").textContent=m&&m.fng?String(m.fng.now):"—";
$("rsSubFng").textContent=m&&m.fng?((E?"7D ":"7日 ")+m.fng.min7+"–"+m.fng.max7):waitTxt;
}
if($("rsValSth")){
$("rsValSth").textContent=m&&m.bv&&m.bv.sthRp?("$"+Math.round(m.bv.sthRp).toLocaleString("en-US")):"—";
$("rsSubSth").textContent=m&&m.bv&&m.bv.soprNow!=null?("24h SOPR "+m.bv.soprNow.toFixed(3)):waitTxt;
}
}
function render(st){
if(!st)return;
lastState=st;
var E=en(),c=st.crash,r=st.rally,m=st.meta;
var live=document.querySelector('[data-fold-live="resonance"]');
if(live){
live.textContent=(E?"Crash: ":"大跌：")+c.label+(E?" | Rally: ":" ｜ 上涨：")+r.label;
live.classList.add("live");
}
var cBox=$("rsCrashBox");
if(cBox){
cBox.className="rs-box"+(c.level==="danger"?" is-danger":(c.level==="warn"?" is-warn":""));
$("rsCrashBadge").className="rs-badge"+(c.level==="danger"?" danger":(c.level==="warn"?" warn":""));
$("rsCrashBadge").textContent=c.label;
$("rsCrashScore").innerHTML=(c.cnt==null?"—":c.cnt)+"<small>/2</small>";
$("rsCrashGate").textContent=c.gateText;
for(var i=0;i<3;i++){
$("rsCL"+(i+1)).textContent=c.bars[i].lbl;
$("rsCB"+(i+1)).style.width=c.bars[i].pct+"%";
}
}
var rBox=$("rsRallyBox");
if(rBox){
rBox.className="rs-box"+(r.level==="go"?" is-go":(r.level==="ready"?" is-ready":""));
$("rsRallyBadge").className="rs-badge"+(r.level==="go"?" go":(r.level==="ready"?" ready":""));
$("rsRallyBadge").textContent=r.label;
$("rsRallyScore").innerHTML=(r.cnt==null?"—":r.cnt)+"<small>/3</small>";
$("rsRallyGate").textContent=r.gateText;
for(var j=0;j<3;j++){
$("rsRL"+(j+1)).textContent=r.bars[j].lbl;
$("rsRB"+(j+1)).style.width=r.bars[j].pct+"%";
}
}
renderAux(m);
if($("rsStatusMeta"))$("rsStatusMeta").textContent=m.blocked||((E?"Daily prices through ":"日线截至 ")+m.day);
renderList();
renderBacktest(st.bt);
syncHomeAndDca(st);
try{document.dispatchEvent(new CustomEvent("rs:update",{detail:st}))}catch(e){}
}
function syncHomeAndDca(st){
var E=en(),c=st.crash,r=st.rally,bt=st.bt;
var cCls="rs-sync-pill"+(c.level==="danger"?" danger":(c.level==="warn"?" warn":""));
var rCls="rs-sync-pill"+(r.level==="go"?" go":(r.level==="ready"?" ready":""));
var cCntEl=$("homeRsCrashCnt"),rCntEl=$("homeRsRallyCnt");
if(cCntEl){
var cNumCls=c.level==="danger"?"is-danger":(c.level==="warn"?"is-warn":"");
cCntEl.innerHTML='<b class="'+cNumCls+'">'+(c.cnt==null?"--":c.cnt)+'</b><span>/ 2</span>';
}
if(rCntEl){
var rNumCls=r.level==="go"?"is-go":(r.level==="ready"?"is-ready":"");
rCntEl.innerHTML='<b class="'+rNumCls+'">'+(r.cnt==null?"--":r.cnt)+'</b><span>/ 3</span>';
}
var cSegs=$("homeRsCrashSegs"),rSegs=$("homeRsRallySegs");
if(cSegs){
var cOn=c.cnt||0,cTone=c.level==="danger"?"on-danger":"on-warn";
cSegs.innerHTML=[0,1].map(function(idx){return '<i class="'+(idx<cOn?cTone:"")+'"></i>'}).join("");
}
if(rSegs){
var rOn=r.cnt||0,rTone=r.level==="go"?"on-go":(r.level==="ready"?"on-ready":"on-go");
rSegs.innerHTML=[0,1,2].map(function(idx){return '<i class="'+(idx<rOn?rTone:"")+'"></i>'}).join("");
}
var hc=$("homeRsCrash"),hr=$("homeRsRally");
if(hc){
hc.className="sg-rs-status"+(c.level==="danger"?" danger":(c.level==="warn"?" warn":""));
var cShort=c.level==="ok"?(E?"Not triggered":"高位风险未触发"):c.label;
hc.innerHTML='<i></i><span>'+cShort+'</span>';
}
if(hr){
hr.className="sg-rs-status"+(r.level==="go"?" go":(r.level==="ready"?" ready":""));
var rShort=r.level==="go"?(E?"Right breakout":"右侧启动"):(r.level==="ready"?(E?"Left oversold":"左侧超卖"):(r.cnt>=1?(E?"Value base":"低估磨底"):(r.level==="unknown"?(E?"Unavailable":"暂不可用"):(E?"Standby":"观望"))));
hr.innerHTML='<i></i><span>'+rShort+'</span>';
}
var cCond=$("homeRsCrashCond"),rCond=$("homeRsRallyCond");
if(cCond){
var piVal=c.bars&&c.bars[0]&&c.bars[0].lbl?c.bars[0].lbl:"—";
cCond.textContent=piVal;
}
if(rCond){
var ahrVal=r.bars&&r.bars[0]&&r.bars[0].lbl?r.bars[0].lbl:"—";
var rsiVal=r.bars&&r.bars[1]&&r.bars[1].lbl?r.bars[1].lbl:"—";
rCond.textContent=ahrVal+" / "+rsiVal;
}
var cRateEl=$("homeRsCrashRate"),rRateEl=$("homeRsRallyRate"),rRateLbl=$("homeRsRallyRateLbl"),dtEl=$("homeRsDate");
if(cRateEl){
if(bt&&bt.crash&&bt.crash.rate30!=null){
cRateEl.innerHTML='<b>'+bt.crash.rate30+'%</b><em>n='+bt.crash.n+'</em>';
}else{
cRateEl.innerHTML='<b>--</b><em></em>';
}
}
if(rRateEl){
if(bt&&bt.rallyLeft&&bt.rallyRight){
var useRight=(r.level==="go"&&bt.rallyRight.rate180!=null);
if(rRateLbl)rRateLbl.textContent=useRight?(E?"Hist. 180D gain share":"历史 180日收涨比例"):(E?"Hist. 90D gain share":"历史 90日收涨比例");
var rv=useRight?bt.rallyRight.rate180:bt.rallyLeft.rate90;
var rn=useRight?bt.rallyRight.n180:bt.rallyLeft.n;
rRateEl.innerHTML=rv!=null?('<b>'+rv+'%</b><em>n='+rn+'</em>'):'<b>--</b><em></em>';
}else{
rRateEl.innerHTML='<b>--</b><em></em>';
}
}
if(dtEl){
var dShort=st.meta&&st.meta.day?String(st.meta.day).slice(5):"--";
dtEl.textContent=dShort+" ›";
}
var okSvg='<svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true"><circle cx="9" cy="9" r="8" fill="var(--market-positive)"/><path d="M5.6 9.2l2.2 2.2 4.6-4.8" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
var waitSvg='<svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true"><circle cx="9" cy="9" r="7.2" stroke="var(--text-tertiary)" stroke-width="1.4" stroke-dasharray="2.4 2.4" opacity=".7"/></svg>';
var chkLabels=E?["Deep value","Oversold","Above 20D SMA"]:["估值低估","技术超卖","站上20日均线"];
for(var ci=0;ci<3;ci++){
var rowEl=$("homeRsChk"+(ci+1));
if(!rowEl)continue;
var hit=!!(r.items&&r.items[ci]&&r.items[ci].avail&&r.items[ci].hit);
rowEl.innerHTML='<span class="sg-rs-chk-l"><span class="sg-rs-ico" aria-hidden="true">'+(hit?okSvg:waitSvg)+'</span><span>'+chkLabels[ci]+'</span></span>'
+'<span class="sg-rs-chk-r'+(hit?" ok":"")+'">'+(hit?(E?"Confirmed":"已确认"):(E?"Pending":"待确认"))+'</span>';
}
var dc=$("dcaRsCrash"),dr=$("dcaRsRally"),dm=$("dcaRsMsg");
if(dc){dc.className=cCls;dc.textContent=c.label}
if(dr){dr.className=rCls;dr.textContent=r.label}
var dcaTxt="";
if(st.meta.blocked)dcaTxt=st.meta.blocked+(E?". Reserve plan unavailable.":"，暂不生成储备金提示。");
else if(r.level==="go")dcaTxt=E?"Right-side breakout confirmed; deploy reserve in tranches with DCA.":"右侧启动确认：站回 20 日线，可随定投分批释放储备金。";
else if(r.level==="ready")dcaTxt=E?("Oversold zone (historical 90D hit "+rateText(r.winLeft)+"): run 2× bottom DCA; hold reserve for 20D SMA reclaim."):("左侧超卖（历史回测 90日命中 "+rateText(r.winLeft)+"）：本月加倍定投，储备金待站回 20 日线释放。");
else if(c.level==="danger")dcaTxt=E?"High-zone breakdown risk: pause extra buys and hold cash.":"高位破位风险：暂缓额外加仓，保留现金等待回调。";
else dcaTxt=E?"Follow monthly valuation zone discipline.":"按本月估值分区纪律平稳执行定投。";
if(dm)dm.textContent=dcaTxt;
}
function renderList(){
var box=$("rsDetailList"),E=en();
if(!box||!lastState)return;
var items=activeTab==="crash"?lastState.crash.items:lastState.rally.items;
var hitCls=activeTab==="crash"?"hit-crash":"hit-rally";
var html="";
for(var i=0;i<items.length;i++){
var it=items[i];
var scTxt=!it.avail?(E?"N/A":"缺"):(it.hit?(E?"✓ Met":"✓ 满足"):(E?"Not met":"未满足"));
var scCls="rs-row-sc"+(it.avail&&it.hit?(" "+hitCls):"");
html+='<div class="rs-row"><span class="rs-tag">'+it.layer+'</span><div class="rs-row-main"><div class="rs-row-t">'+it.name+'</div><div class="rs-row-v">'+it.val+'</div></div><div class="'+scCls+'">'+scTxt+'</div></div>';
}
box.innerHTML=html;
}
function loadAux(force){
if(auxBusy||(!force&&auxLoaded))return;
auxBusy=true;
["rsSubCb","rsSubOi","rsSubEtf","rsSubStb","rsSubFng","rsSubSth"].forEach(function(id){var x=$(id);if(x)x.textContent=en()?"Syncing…":"同步中"});
Promise.all([
fetchBitviewSth().catch(function(){return {}}),
fetchEtf().catch(function(){return null}),
fetchDerivatives().catch(function(){return {}}),
fetchCoinbasePremium().catch(function(){return {}}),
fetchStablecoin().catch(function(){return null}),
fetchFng().catch(function(){return null})
]).then(function(res){
auxLoaded=true;auxBusy=false;
if(lastState){
var st=evaluate({ps:lastState.ps,bv:res[0],etf:res[1],drv:res[2],cb:res[3],stb:res[4],fng:res[5],auxLoaded:true});
try{localStorage.setItem(CACHE_KEY,JSON.stringify({crash:st.crash,rally:st.rally,bt:st.bt,meta:st.meta}))}catch(e){}
st.ps=lastState.ps;
render(st);
}
},function(){auxBusy=false});
}
function run(force){
if(busy)return;
var fold=$("resonanceFold"),wantAux=!!(force||(fold&&fold.open));
if(!force&&!lastState){
try{
var raw=localStorage.getItem(CACHE_KEY);
if(raw){
var cached=JSON.parse(raw);
if(cached&&cached.meta&&cached.meta.lang===(en()?"en":"zh")&&!cached.meta.blocked&&freshDaily(cached.meta.day)&&currentQuote(cached.meta.cb)&&Date.now()-cached.meta.ts<CACHE_TTL){
auxLoaded=!!cached.meta.auxLoaded;
render(cached);
// Refresh in the background so a cache hit still obtains the price series.
}
}
}catch(e){}
}
busy=true;
if($("rsStatusMeta"))$("rsStatusMeta").textContent=en()?"Calculating 12Y backtest…":"正在计算 12 年实盘回测…";
fetchPriceSeries().then(function(ps){
var st=evaluate({ps:ps,auxLoaded:false});
try{localStorage.setItem(CACHE_KEY,JSON.stringify({crash:st.crash,rally:st.rally,bt:st.bt,meta:st.meta}))}catch(e){}
render(st);
busy=false;
if(wantAux)loadAux(force);
},function(){
busy=false;
render(evaluate({ps:null}));
});
}
function bind(){
var tc=$("rsTabCrash"),tr=$("rsTabRally"),rb=$("rsRefreshBtn"),fold=$("resonanceFold");
if(tc&&tr){
tc.addEventListener("click",function(){activeTab="crash";tc.classList.add("active");tr.classList.remove("active");renderList();if(lastState)renderBacktest(lastState.bt)});
tr.addEventListener("click",function(){activeTab="rally";tr.classList.add("active");tc.classList.remove("active");renderList();if(lastState)renderBacktest(lastState.bt)});
}
if(rb)rb.addEventListener("click",function(){auxLoaded=false;run(true)});
if(fold)fold.addEventListener("toggle",function(){
if(fold.open){
if(!lastState)run(false);
else if(!auxLoaded){
if(lastState.ps)loadAux(false);
else fetchPriceSeries().then(function(ps){if(lastState)lastState.ps=ps;loadAux(false)}).catch(function(){});
}
}
});
function recheck(){
if(document.hidden||busy||!lastState||!lastState.ps)return;
var quote=currentQuote(lastState.meta.cb);
if((quote&&quote.at)!==lastState.meta.quoteAt||(!lastState.meta.blocked&&!freshDaily(lastState.meta.day))){
var st=evaluate(Object.assign({},lastState.meta,{ps:lastState.ps}));
try{localStorage.setItem(CACHE_KEY,JSON.stringify({crash:st.crash,rally:st.rally,bt:st.bt,meta:st.meta}))}catch(e){}
render(st);
}
}
document.addEventListener("ahr:update",recheck);
document.addEventListener("visibilitychange",recheck);
setInterval(recheck,60000);
if(typeof requestIdleCallback==="function")requestIdleCallback(function(){run(false)},{timeout:1800});
else setTimeout(function(){run(false)},1500);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bind);
else bind();
function jumpToResonance(){
try{
if(typeof setTab==="function")setTab("value");
else{
var tabBtn=document.querySelector('[data-tab-btn="value"],[data-tab="value"]');
if(tabBtn)tabBtn.click();
}
setTimeout(function(){
var fold=$("resonanceFold");
if(fold){fold.open=true;fold.scrollIntoView({behavior:"smooth",block:"start"})}
},80);
}catch(e){}
}
var hj=$("homeRsJump"),dj=$("dcaRsJump"),hd=$("homeRsDate");
if(hj)hj.addEventListener("click",jumpToResonance);
if(dj)dj.addEventListener("click",jumpToResonance);
if(hd)hd.addEventListener("click",jumpToResonance);
(function initBackup(){
// V28.0.3：严格按个人数据白名单备份（涵盖持仓、定投账本、真实复盘、状态迁移、老币筛选预设与界面偏好），绝不混入行情大缓存
var USER_DATA_KEYS=["btc_exec_v7","btc_dca_ledger_v1","BTC_DCA_STATE_V3","btc_personal_review_daily_v1","btc_indicator_history_v3","btc_change_journal_v1","btc_backup_receipt_v1","sg-old-coins-saved-v1","sg_old_coins_presets_v1"];
var PREF_KEYS=["btc_lang_v1","btc_theme_v1","btc_focus_view_v1","btc_dist_view_v1","btc_fgi_range_v1","btc_ladder_cap_v1","ahr999_page_range"];
var SAFE_KEY_RE=/^(btc_|sg[-_]|ahr999_|BTC_DCA_)[a-z0-9_-]+$/i;
var CACHE_DENY_RE=/(cache|live_v\d|daily_v1|monthly|lth_|etf_flows|sg_resonance|addr_dist|cost_bands|age_cost|mining|holder_cohorts|deep_loss|bitview_|stablex|fgi_full|power_history|utxo_floor|dcalab|before_restore|before_import|before_migration)/i;
function collectPayload(includeApiKey){
var data={},userCount=0,total=0;
try{if(typeof readDcaLedger==="function"&&typeof S!=="undefined"&&S){var lg=readDcaLedger();if(lg)S.dcaLedger=lg}}catch(e){}
USER_DATA_KEYS.forEach(function(k){
var v=localStorage.getItem(k);
if(v!=null&&v!==""){data[k]=v;userCount++;total++}
});
PREF_KEYS.forEach(function(k){
var v=localStorage.getItem(k);
if(v!=null&&v!==""){data[k]=v;total++}
});
if(includeApiKey){
var ak=localStorage.getItem("btc_bg_api_key_v1");
if(ak){data.btc_bg_api_key_v1=ak;total++}
}
return {app:"SatsGarden",v:"28.4.8",exportedAt:new Date().toISOString(),userCount:userCount,count:total,keys:data};
}
function setStatus(msg,isErr){
var el=$("rsBkStatus");
if(!el)return;
el.style.color=isErr?"var(--market-negative,#ef4444)":"var(--text-secondary)";
el.textContent=msg;
}
function refreshMeta(){
var meta=$("rsBkMeta");
if(!meta)return;
try{
var p=collectPayload(false),E=en();
meta.textContent=p.userCount>0
?(E?("Local data only · Back up before switching devices"):("数据仅保存在本机，换机或清缓存前请导出备份。"))
:(E?"No holding records yet · Export a JSON backup before switching devices":"当前尚未录入持仓记录 · 换机或清缓存前可导出备份");
}catch(e){}
}
function applyJsonStr(raw){
var E=en();
try{
var obj=JSON.parse((raw||"").trim());
if(!obj||typeof obj!=="object")throw new Error("invalid");
try{localStorage.setItem("btc_v27_before_restore",JSON.stringify(collectPayload(true)))}catch(e){}
// 兼容 dca.html 导出的个人定投账本备份（{app:"BTC-PERSONAL-DCA", state:...}）
if(obj.app==="BTC-PERSONAL-DCA"&&obj.state&&typeof obj.state==="object"){
localStorage.setItem("btc_dca_ledger_v1",JSON.stringify(obj.state));
try{
var host=JSON.parse(localStorage.getItem("btc_exec_v7")||"{}")||{};
host.dcaLedger=obj.state;
localStorage.setItem("btc_exec_v7",JSON.stringify(host));
}catch(e){}
setStatus(E?"Restored personal DCA ledger backup, reloading…":"已恢复个人定投账本备份，正在更新页面…",false);
setTimeout(function(){location.reload()},600);
return;
}
// 兼容同页「导出完整备份」生成的旧版 BTC-DCA 格式（{app:"BTC-DCA", state:S, ...}）
if(obj.app==="BTC-DCA"&&obj.state&&typeof obj.state==="object"&&Array.isArray(obj.state.log)){
if(typeof executionImportPair==="function"){
executionImportPair(obj.state);
}else{
localStorage.setItem("btc_exec_v7",JSON.stringify(obj.state));
if(obj.state.dcaLedger)localStorage.setItem("btc_dca_ledger_v1",JSON.stringify(obj.state.dcaLedger));
}
if(Array.isArray(obj.daily))localStorage.setItem("btc_daily_v1",JSON.stringify(obj.daily));
if(Array.isArray(obj.statusHistory))localStorage.setItem("btc_indicator_history_v3",JSON.stringify(obj.statusHistory));
setStatus(E?"Restored full BTC-DCA backup, reloading…":"已恢复完整备份数据，正在更新页面…",false);
setTimeout(function(){location.reload()},600);
return;
}
var keys=(obj.keys&&typeof obj.keys==="object")?obj.keys:((obj.data&&typeof obj.data==="object")?obj.data:obj);
var n=0;
Object.keys(keys).forEach(function(k){
if(!SAFE_KEY_RE.test(k)||CACHE_DENY_RE.test(k))return;
if(typeof keys[k]==="string"){localStorage.setItem(k,keys[k]);n++}
});
if(!n)throw new Error("empty");
if(keys.btc_exec_v7&&!keys.btc_dca_ledger_v1){try{var exObj=JSON.parse(keys.btc_exec_v7);if(!exObj||!exObj.dcaLedger)localStorage.removeItem("btc_dca_ledger_v1")}catch(e){}}
if(keys.btc_status_history_v1&&!keys.btc_indicator_history_v3)localStorage.setItem("btc_indicator_history_v3",keys.btc_status_history_v1);
setStatus(E?("Restored "+n+" local records, reloading…"):("已恢复 "+n+" 项本机记录，正在更新页面…"),false);
setTimeout(function(){location.reload()},600);
}catch(e){
setStatus(E?"Invalid backup format. Please check the JSON content.":"备份格式无效。请检查 JSON 内容是否完整。",true);
}
}
var expBtn=$("rsBkExport"),cpBtn=$("rsBkCopy"),tgBtn=$("rsBkToggleImport"),apBtn=$("rsBkApply"),fi=$("rsBkFile"),pn=$("rsBkPanel");
refreshMeta();
if(expBtn)expBtn.addEventListener("click",function(){
var p=collectPayload(true),E=en();
var blob=new Blob([JSON.stringify(p,null,2)],{type:"application/json;charset=utf-8"});
var url=URL.createObjectURL(blob),a=document.createElement("a");
a.href=url;
a.download="sats-garden-backup-"+new Date().toISOString().slice(0,10)+".json";
document.body.appendChild(a);a.click();document.body.removeChild(a);
setTimeout(function(){URL.revokeObjectURL(url)},1500);
setStatus(E?("Exported "+p.count+" local items as JSON."):("已导出 "+p.count+" 项本机记录为 JSON 备份文件。"),false);
});
if(cpBtn)cpBtn.addEventListener("click",function(){
var txt=JSON.stringify(collectPayload(false)),E=en();
if(navigator.clipboard&&navigator.clipboard.writeText){
navigator.clipboard.writeText(txt).then(function(){setStatus(E?"Backup code copied to clipboard.":"已复制备份码到剪贴板，可粘贴到备忘录保存。",false)},function(){
if(pn)pn.classList.add("open");
var inp=$("rsBkInput");if(inp){inp.value=txt;inp.select()}
setStatus(E?"Filled in the box below; select all and copy.":"已填入下方文本框，请全选复制保存。",false);
});
}else{
if(pn)pn.classList.add("open");
var inp=$("rsBkInput");if(inp){inp.value=txt;inp.select()}
try{document.execCommand("copy");setStatus(E?"Backup code copied to clipboard.":"已复制备份码到剪贴板。",false)}catch(e){setStatus(E?"Long-press the box below to copy.":"请长按下方文本框复制保存。",false)}
}
});
if(tgBtn&&pn)tgBtn.addEventListener("click",function(){pn.classList.toggle("open")});
if(fi)fi.addEventListener("change",function(e){
var f=e.target.files&&e.target.files[0];
if(!f)return;
var rd=new FileReader();
rd.onload=function(){
var inp=$("rsBkInput");
if(inp)inp.value=String(rd.result||"");
setStatus(en()?("Loaded "+f.name+"; tap Restore to apply."):("已载入文件 "+f.name+"，点按「确认恢复到本机」生效。"),false);
};
rd.readAsText(f);
});
if(apBtn)apBtn.addEventListener("click",function(){
var inp=$("rsBkInput");
applyJsonStr(inp?inp.value:"");
});
})();
window.__sgResonance={refresh:function(){auxLoaded=false;run(true)}};
})();

;/*EXT_SEP*/
(function(){
if(window.__sgWhaleSupplyInit)return;
window.__sgWhaleSupplyInit=true;
var COHORTS={
"10k_to_100k":{label:"10k~100k",series:"balance_10k_to_100k_btc_supply"},
"1k_to_10k":{label:"1k~10k",series:"balance_1k_to_10k_btc_supply"},
"100_to_1k":{label:"100~1k",series:"balance_100_to_1k_btc_supply"},
"over_100k":{label:"≥100k",series:"balance_over_100k_btc_supply"},
"10_to_100":{label:"10~100",series:"balance_10_to_100_btc_supply"}
};
var state={cohort:"10k_to_100k",range:"30",rows:[],hover:-1,loading:false};
var memCache={},reqSeq=0;
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function fmtBtcAxis(v){
if(v>=1e6)return (v/1e6).toFixed(2)+"M";
if(v>=1e3)return (v/1e3).toFixed(1)+"K";
return Math.round(v).toString();
}
function fmtPriceAxis(v){
if(v>=1000)return "$"+(v>=10000?Math.round(v/1000):(v/1000).toFixed(1))+"K";
return "$"+Math.round(v);
}
function fetchSeries(cohortKey,rangeKey,force){
var cfg=COHORTS[cohortKey]||COHORTS["10k_to_100k"];
var ck=cohortKey+"_"+rangeKey;
if(!force&&memCache[ck])return Promise.resolve(memCache[ck]);
var startParam=rangeKey==="all"?"2011-01-01":String(-(parseInt(rangeKey,10)+5));
var url="https://bitview.space/api/series/bulk?index=day1&series=date,price,"+cfg.series+"&start="+encodeURIComponent(startParam);
var pre=(force&&window.__sgNet&&typeof window.__sgNet.bust==="function")?window.__sgNet.bust(cfg.series):Promise.resolve();
return pre.then(function(){
var ctrl=typeof AbortController!=="undefined"?new AbortController():null;
var timer=ctrl?setTimeout(function(){try{ctrl.abort()}catch(e){}},15000):null;
return fetch(url,ctrl?{signal:ctrl.signal}:undefined).then(function(r){
if(timer)clearTimeout(timer);
if(!r.ok)throw new Error("HTTP "+r.status);
return r.json();
},function(err){
if(timer)clearTimeout(timer);
throw err;
});
}).then(function(arr){
if(!Array.isArray(arr)||arr.length<3)throw new Error("bad bitview payload");
var ref=arr[0]||{},pc=arr[1]||{},vc=arr[2]||{};
var ds=ref.data||[],ps=pc.data||[],vs=vc.data||[];
var s0=+ref.start||0,s1=+pc.start||0,s2=+vc.start||0;
var today=new Date().toISOString().slice(0,10),out=[];
for(var i=0;i<ds.length;i++){
var d=typeof ds[i]==="string"?ds[i].slice(0,10):"";
if(!d||d>=today)continue;
var kp=s0+i-s1,kv=s0+i-s2;
var p=(kp>=0&&kp<ps.length)?ps[kp]:null,v=(kv>=0&&kv<vs.length)?vs[kv]:null;
if(typeof p==="number"&&isFinite(p)&&p>0&&typeof v==="number"&&isFinite(v)&&v>=0){
out.push({d:d,p:p,v:v});
}
}
if(rangeKey!=="all"){
var lim=parseInt(rangeKey,10);
if(out.length>lim)out=out.slice(-lim);
}
memCache[ck]=out;
return out;
});
}
function supplyColor(){return document.documentElement.dataset.theme==="dark"?"#60a5fa":"#2563eb"}
function priceColor(){return document.documentElement.dataset.theme==="dark"?"#f7931a":"#e98208"}
function draw(){
var cvs=$("wsCanvas"),stage=$("wsStage");
if(!cvs||!stage||!stage.offsetWidth||!state.rows.length)return;
var dpr=window.devicePixelRatio||1;
var w=cvs.clientWidth||stage.offsetWidth,h=cvs.clientHeight||stage.offsetHeight;
cvs.width=w*dpr;cvs.height=h*dpr;
var ctx=cvs.getContext("2d");
ctx.scale(dpr,dpr);
var pad={l:52,r:48,t:16,b:26};
var cw=w-pad.l-pad.r,ch=h-pad.t-pad.b;
var rows=state.rows,n=rows.length;
var minV=Infinity,maxV=-Infinity,minP=Infinity,maxP=-Infinity;
for(var i=0;i<n;i++){
if(rows[i].v<minV)minV=rows[i].v;
if(rows[i].v>maxV)maxV=rows[i].v;
if(rows[i].p<minP)minP=rows[i].p;
if(rows[i].p>maxP)maxP=rows[i].p;
}
var spanV=(maxV-minV)||Math.max(1,maxV*0.02);
minV=Math.max(0,minV-spanV*0.08);
maxV=maxV+spanV*0.08;
var useLog=(state.range==="1095"||state.range==="all")&&minP>0;
var lpMin=useLog?Math.log10(minP*0.92):minP*0.94;
var lpMax=useLog?Math.log10(maxP*1.08):maxP*1.06;
var lpSpan=(lpMax-lpMin)||1;
function xOf(idx){return pad.l+(n>1?(cw*idx/(n-1)):cw/2)}
function yV(v){return pad.t+ch*(1-(v-minV)/(maxV-minV))}
function yP(p){var val=useLog?Math.log10(p):p;return pad.t+ch*(1-(val-lpMin)/lpSpan)}
var cs=getComputedStyle(document.documentElement);
var gridCol=cs.getPropertyValue("--hairline").trim()||"rgba(127,127,127,.14)";
var txtCol=cs.getPropertyValue("--text-secondary").trim()||"#848b99";
var supCol=supplyColor(),pxCol=priceColor();
ctx.font="600 10px -apple-system,BlinkMacSystemFont,sans-serif";
ctx.strokeStyle=gridCol;ctx.lineWidth=1;
var steps=5;
for(var s=0;s<=steps;s++){
var ratio=s/steps;
var y=pad.t+ch*(1-ratio);
ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(pad.l+cw,y);ctx.stroke();
var vTick=minV+(maxV-minV)*ratio;
ctx.fillStyle=supCol;ctx.textAlign="right";
ctx.fillText(fmtBtcAxis(vTick),pad.l-6,y+3);
var pTick=useLog?Math.pow(10,lpMin+lpSpan*ratio):(lpMin+lpSpan*ratio);
ctx.fillStyle=txtCol;ctx.textAlign="left";
ctx.fillText(fmtPriceAxis(pTick),pad.l+cw+6,y+3);
}
ctx.fillStyle=txtCol;ctx.textAlign="center";
var xTicks=[0,Math.floor((n-1)/3),Math.floor((n-1)*2/3),n-1],lastX=-99;
for(var xt=0;xt<xTicks.length;xt++){
var idx=xTicks[xt],xx=xOf(idx);
if(xx-lastX<36)continue;
lastX=xx;
var lbl=state.range==="30"||state.range==="90"?rows[idx].d.slice(5):rows[idx].d.slice(0,7);
ctx.fillText(lbl,xx,pad.t+ch+16);
}
// BTC Price line
ctx.beginPath();
for(var j=0;j<n;j++){
var xp=xOf(j),yp=yP(rows[j].p);
if(j===0)ctx.moveTo(xp,yp);else ctx.lineTo(xp,yp);
}
ctx.strokeStyle=pxCol;ctx.globalAlpha=0.78;ctx.lineWidth=1.5;ctx.lineJoin="round";ctx.stroke();ctx.globalAlpha=1;
// Blue Cohort Supply line
ctx.beginPath();
for(var k=0;k<n;k++){
var xv=xOf(k),yv=yV(rows[k].v);
if(k===0)ctx.moveTo(xv,yv);else ctx.lineTo(xv,yv);
}
ctx.strokeStyle=supCol;ctx.lineWidth=2.1;ctx.lineJoin="round";ctx.stroke();
if(state.hover>=0&&rows[state.hover]){
var hr=rows[state.hover],hx=xOf(state.hover),hyV=yV(hr.v),hyP=yP(hr.p);
ctx.save();
ctx.strokeStyle="rgba(127,127,127,.45)";ctx.lineWidth=1;
ctx.beginPath();ctx.moveTo(hx,pad.t);ctx.lineTo(hx,pad.t+ch);ctx.stroke();
ctx.restore();
ctx.beginPath();ctx.arc(hx,hyP,3.8,0,Math.PI*2);ctx.fillStyle=pxCol;ctx.fill();
ctx.beginPath();ctx.arc(hx,hyV,4.5,0,Math.PI*2);ctx.fillStyle=supCol;ctx.fill();
ctx.strokeStyle="#fff";ctx.lineWidth=1.5;ctx.stroke();
}
}
function updateTooltip(idx){
var tip=$("wsTip"),stage=$("wsStage");
if(!tip||!stage)return;
if(idx<0||!state.rows[idx]){tip.classList.remove("show");return}
var r=state.rows[idx],cfg=COHORTS[state.cohort]||COHORTS["10k_to_100k"],E=en();
tip.innerHTML=
'<div class="ws-tip-d">'+r.d+'</div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:'+supplyColor()+'"></i>'+cfg.label+':</span><b>'+r.v.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})+' BTC</b></div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:'+priceColor()+'"></i>'+(E?"Spot:":"现价：")+'</span><b>$'+Math.round(r.p).toLocaleString("en-US")+'</b></div>';
tip.classList.add("show");
var w=stage.offsetWidth,tw=tip.offsetWidth||190;
var relX=(state.rows.length>1?(idx/(state.rows.length-1)):0.5);
tip.style.left=(relX>0.55?"12px":Math.max(12,w-tw-12)+"px");
}
function loadAndRender(force){
var seq=++reqSeq,cohortAtReq=state.cohort,rangeAtReq=state.range,E=en();
state.loading=true;
var cfg=COHORTS[cohortAtReq]||COHORTS["10k_to_100k"];
var rb=$("wsRefreshBtn");
if(rb&&force){rb.disabled=true;rb.textContent=E?"Syncing…":"更新中"}
if($("wsLegName"))$("wsLegName").textContent=cfg.label;
if($("wsStatus"))$("wsStatus").textContent=E?("Syncing "+cfg.label+" supply history from Bitview…"):("正在同步 Bitview "+cfg.label+" 历史持币总量…");
fetchSeries(cohortAtReq,rangeAtReq,force).then(function(rows){
if(seq!==reqSeq)return;
state.rows=rows;state.hover=-1;state.loading=false;
if(rb){rb.disabled=false;rb.textContent=en()?"Sync":"更新"}
if(rows.length){
var last=rows[rows.length-1],first=rows[0],diff=last.v-first.v;
var diffTxt=(diff>=0?"+":"−")+Math.round(Math.abs(diff)).toLocaleString("en-US")+" BTC";
if($("wsLatestVal"))$("wsLatestVal").textContent=(en()?"Latest: ":"最新值：")+last.v.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})+" BTC";
if($("wsStatus"))$("wsStatus").textContent=first.d+" ~ "+last.d+(en()?" · Net Δ ":" · 区间净变 ")+diffTxt+" · Bitview";
var live=document.querySelector('[data-fold-live="whaleSupply"]');
if(live){live.textContent=cfg.label+" · "+Math.round(last.v).toLocaleString("en-US")+" BTC ("+diffTxt.replace(/\s*BTC$/,"")+")";live.classList.add("live")}
}else{
if($("wsStatus"))$("wsStatus").textContent=en()?"Unavailable":"暂不可用";
}
draw();
updateTooltip(-1);
},function(){
if(seq!==reqSeq)return;
state.loading=false;
if(rb){rb.disabled=false;rb.textContent=en()?"Sync":"更新"}
if($("wsStatus"))$("wsStatus").textContent=en()?"Unavailable. Tap Sync to retry.":"暂不可用。点按「更新」重试。";
});
}
function bind(){
var cSeg=$("wsCohortSeg"),rSeg=$("wsRangeSeg"),fold=$("whaleSupplyFold"),cvs=$("wsCanvas"),rb=$("wsRefreshBtn");
if(cSeg)cSeg.querySelectorAll("button").forEach(function(b){
b.addEventListener("click",function(){
state.cohort=b.getAttribute("data-c");
cSeg.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b);x.setAttribute("aria-pressed",String(x===b))});
loadAndRender(false);
});
});
if(rSeg)rSeg.querySelectorAll("button").forEach(function(b){
b.addEventListener("click",function(){
state.range=b.getAttribute("data-r");
rSeg.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b);x.setAttribute("aria-pressed",String(x===b))});
loadAndRender(false);
});
});
if(rb)rb.addEventListener("click",function(){loadAndRender(true)});
if(fold)fold.addEventListener("toggle",function(){
if(fold.open){
if(!state.rows.length)loadAndRender(false);
else setTimeout(draw,30);
}
});
if(cvs){
function onMove(clientX){
if(!state.rows.length)return;
var rect=cvs.getBoundingClientRect();
var padL=52,padR=48,cw=rect.width-padL-padR;
if(cw<=0)return;
var rx=Math.max(0,Math.min(1,(clientX-rect.left-padL)/cw));
var idx=Math.round(rx*(state.rows.length-1));
if(idx!==state.hover){state.hover=idx;draw();updateTooltip(idx)}
}
var wsRaf=0,wsLastX=0;
function flushWs(){wsRaf=0;onMove(wsLastX)}
function queueWs(cx){wsLastX=cx;if(!wsRaf)wsRaf=requestAnimationFrame(flushWs)}
function clearWs(){if(wsRaf){cancelAnimationFrame(wsRaf);wsRaf=0}state.hover=-1;draw();updateTooltip(-1)}
cvs.addEventListener("mousemove",function(e){queueWs(e.clientX)});
cvs.addEventListener("touchstart",function(e){if(e.touches&&e.touches[0])queueWs(e.touches[0].clientX)},{passive:true});
cvs.addEventListener("touchmove",function(e){if(e.touches&&e.touches[0])queueWs(e.touches[0].clientX)},{passive:true});
cvs.addEventListener("mouseleave",clearWs);
cvs.addEventListener("touchend",clearWs,{passive:true});
cvs.addEventListener("touchcancel",clearWs,{passive:true});
}
window.addEventListener("resize",window.__sgRaf?window.__sgRaf(draw):draw,{passive:true});
window.addEventListener("themechange",draw);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bind);
else bind();
})();

;/*EXT_SEP*/
(function(){
"use strict";
var DAY=86400000,DAY0=Date.UTC(2009,0,1);
function dayOf(iso){return Math.round((Date.parse(iso)-DAY0)/DAY)}
function isoOf(d){return new Date(DAY0+d*DAY).toISOString().slice(0,10)}
var FROM=dayOf("2017-01-01"),SHOWN=dayOf("2016-01-01");
var CACHE_KEY="btc_bv_bottoms_v1",CACHE_TTL=6*3600*1000,LADDER_KEY="btc_ladder_btm1_v1";
var BV_BASE="https://bitview.space";
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function esc(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}
function fmtUsd(v){
v=+v;if(!(v>0)||!Number.isFinite(v))return "--";
if(v>=1000)return "$"+Math.round(v).toLocaleString("en-US");
if(v>=100)return "$"+v.toFixed(1);
return "$"+v.toFixed(2);
}
function fmtPct(v){
v=+v;if(!Number.isFinite(v)||v===Infinity)return "--";
return v.toFixed(2)+"%";
}
function spotNow(){
try{if(typeof S==="object"&&S&&Number.isFinite(+S.price)&&+S.price>0)return +S.price}catch(e){}
if(state.close&&state.lastDay>=0){
for(var d=state.lastDay;d>=Math.max(0,state.lastDay-5);d--){
if(state.close[d]>0)return state.close[d];
}
}
return NaN;
}
// 与 Bitview score.js 完全一致的无前视底部判定与误差计算（每日收盘对比前一日已知线值 line[t-1]）
function bottomsOf(price,epoch){
var deepest=[],fall=null;
function left(f){return price[f.low]/price[f.peak]}
function done(){
if(!fall)return;
var e=epoch[fall.low];
if(!(e>=0))return;
if(!deepest[e]||left(fall)<left(deepest[e]))deepest[e]=fall;
}
for(var d=0;d<price.length;d++){
if(!(price[d]>0)||!(epoch[d]===epoch[d]))continue;
if(!fall||price[d]>price[fall.peak]){done();fall={peak:d,low:d}}
else if(price[d]<price[fall.low])fall.low=d;
}
done();
var out=[],lastIdx=deepest.length-1;
for(var i=0;i<deepest.length;i++){
var f=deepest[i];
if(f&&left(f)<=0.5&&f.low>=FROM)out.push({peak:f.peak,low:f.low,open:i===lastIdx});
}
return out;
}
function missOf(price,line,fall){
var bottom=price[fall.low];
if(!(bottom>0))return null;
function pack(met,p){
var hi=Math.max(p,bottom),lo=Math.min(p,bottom);
return {met:met,price:p,miss:hi>0?(1-lo/hi)*100:Infinity};
}
for(var t=fall.peak+1;t<=fall.low;t++){
var lv=line[t-1];
if(lv===lv&&Math.min(price[t-1],price[t])<=lv){
return pack(t,Math.min(lv,price[t-1]));
}
}
var stood=line[fall.low-1];
return stood===stood?pack(-1,Math.max(0,stood)):null;
}
// 全部 168 个底座 / 346 条底价线的中英双语精确命名与分类
var FIXED_META={
cvdd:{zh:"CVDD 销毁币日底价",en:"CVDD",cat:"classic"},
balanced_price:{zh:"均衡价格 (Balanced Price)",en:"Balanced price",cat:"classic"},
delta_price:{zh:"Delta 价格",en:"Delta price",cat:"classic"},
transferred_price:{zh:"转移价格 (Transferred Price)",en:"Transferred price",cat:"classic"},
active_price:{zh:"活跃价格 (Active Price)",en:"Active price",cat:"classic"},
vaulted_price:{zh:"封存价格 (Vaulted Price)",en:"Vaulted price",cat:"classic"},
cointime_price:{zh:"币时价格 (Cointime Price)",en:"Cointime price",cat:"classic"},
true_market_mean:{zh:"真实市场均值 (True Market Mean)",en:"True market mean",cat:"classic"},
burger_power_law_floor:{zh:"Burger 幂律底价",en:"Burger's power-law floor",cat:"ma"},
mooij_power_law_floor:{zh:"Mooij 幂律底价",en:"Mooij's power-law floor",cat:"ma"},
sminston_power_law_floor:{zh:"Sminston 幂律底价",en:"Sminston With's power-law floor",cat:"ma"},
rainbow_lowest_band:{zh:"彩虹图最低带",en:"Rainbow chart's lowest band",cat:"ma"},
rarity_meter:{zh:"全局稀有度仪",en:"Rarity meter",cat:"rarity"},
local_rarity_meter:{zh:"局部稀有度仪",en:"Local rarity meter",cat:"rarity"},
cycle_rarity_meter:{zh:"周期稀有度仪",en:"Cycle rarity meter",cat:"rarity"}
};
var UNIT_ZH={h:"小时",d:"日",w:"周",m:"个月",y:"年"};
var UNIT_EN={h:"hour",d:"day",w:"week",m:"month",y:"year"};
var BEDROCK_ZH={awake:"唤醒加权",mobile:"活跃流通",unweighted:"等权"};
var metaCache={};
function baseMeta(id,level){
if(FIXED_META[id])return {zh:FIXED_META[id].zh,en:FIXED_META[id].en,cat:FIXED_META[id].cat};
var m=/^(\w+)_power_law_floor$/.exec(id);
if(m){var au=m[1].charAt(0).toUpperCase()+m[1].slice(1);return {zh:au+" 幂律底价",en:au+"'s power-law floor",cat:"ma"}}
m=/^price_(sma|ema|min)_(\d+)([a-z])$/.exec(id);
if(m){
var uZh=UNIT_ZH[m[3]]||m[3],uEn=UNIT_EN[m[3]]||m[3];
var tZh=m[1]==="sma"?"简单均线":m[1]==="ema"?"指数均线":"滚动最低价";
var tEn=m[1]==="sma"?"average":m[1]==="ema"?"exponential average":"low";
var tag=m[3]==="w"?(" ("+m[2]+"W "+m[1].toUpperCase()+")"):"";
return {zh:m[2]+uZh+tZh+(m[1]==="min"?"":tag),en:m[2]+"-"+uEn+" "+tEn,cat:"ma"};
}
m=/^age_(\d+)([a-z])_to_(\d+)([a-z])_realized_price$/.exec(id);
if(m){
return {
zh:m[1]+(UNIT_ZH[m[2]]||m[2])+"–"+m[3]+(UNIT_ZH[m[4]]||m[4])+"币龄实现价",
en:m[1]+"-"+(UNIT_EN[m[2]]||m[2])+" to "+m[3]+"-"+(UNIT_EN[m[4]]||m[4])+" coins' realized price",
cat:"classic"
};
}
m=/^bedrock_(\w+)_floor$/.exec(id);
if(m){
var wZh=BEDROCK_ZH[m[1]]||m[1],lv=level!=null?level:"";
return {zh:"Bedrock "+wZh+" "+lv+"% 底价",en:"Bedrock "+m[1]+" "+lv+"% floor",cat:"floor"};
}
m=/^(lth_)?(awake_|mobile_)?(?:(median_)?(realized|capitalized)_price|cost_basis_by_(coin|dollar)_p(\d+))$/.exec(id);
if(m){
var lthZh=m[1]?"LTH ":"",wKey=m[2]?m[2].slice(0,-1):"";
var wtZh=wKey==="awake"?"唤醒加权 ":wKey==="mobile"?"活跃流通 ":"";
var isCoin=(m[4]||m[5])==="realized"||m[5]==="coin";
var kindZh=isCoin?"实现价":"资本化价";
var midZh=m[3]?"中位":m[6]?("P"+m[6]+" "):"";
var fullZh=(lthZh+wtZh+midZh+kindZh).replace(/\s+/g," ").trim();
if(!m[1]&&!m[2]&&!m[6])fullZh="全网"+(m[3]?"中位":"")+(isCoin?"实现价格":"资本化价格");
var said=(m[1]?"long-term holders' ":"")+(m[2]?m[2].replace("_"," "):"")+(m[3]?"median ":m[6]?(m[6]+"th percentile "):"")+(m[4]||(m[5]==="coin"?"realized":"capitalized"))+" price";
var fullEn=said.charAt(0).toUpperCase()+said.slice(1);
return {zh:fullZh,en:fullEn,cat:m[6]?"pct":"classic"};
}
var clean=String(id||"").replace(/_/g," ");
return {zh:clean,en:clean,cat:"classic"};
}
function lineMeta(row){
var key=row.id+"|"+row.kind+"|"+(row.level!=null?row.level:"");
if(metaCache[key])return metaCache[key];
var b=baseMeta(row.base||row.id,row.level);
var zh=b.zh,enTxt=b.en,cat=row.kind==="floor"?"floor":b.cat;
if(row.kind==="rarity"){
cat="rarity";
var share=+((100-(+row.level||0)).toFixed(1));
var isMeter=/rarity_meter$/.test(row.base||"");
zh=b.zh+" · "+share+"% "+(isMeter?"线":"稀有线");
enTxt=b.en+", "+share+"% "+(isMeter?"":"rarity ")+"line";
}
var out={zh:zh,en:enTxt,cat:cat,q:(zh+" "+enTxt+" "+row.id).toLowerCase()};
metaCache[key]=out;
return out;
}
var state={
loading:false,
source:"",
boardDay:0,
lastDay:0,
lows:[],
ranked:[],
ceilingsCount:0,
close:null,
epoch:null,
lines:{},
topSnap:{},
view:"all",
cat:"all",
sort:-1,
query:"",
limit:15,
picked:"",
pickedLoading:false,
focusRank:0,
hoverDay:-1
};
var reqSeq=0;
function setBottomsHealth(text,kind,dayIso){
if(typeof markModuleHealth==="function")markModuleHealth("精准底价",text,kind,dayIso||null);
if(typeof setFresh==="function")setFresh("freshBottoms","精准底价");
}
function fetchJsonTimeout(url,ms){
var t0=(typeof performance!=="undefined"&&performance.now)?performance.now():Date.now();
var ctrl=typeof AbortController==="function"?new AbortController():null;
var timer=ctrl?setTimeout(function(){try{ctrl.abort()}catch(e){}},ms||16000):0;
return fetch(url,ctrl?{signal:ctrl.signal}:undefined).then(function(r){
if(timer)clearTimeout(timer);
if(!r.ok)throw new Error("HTTP "+r.status);
return r.json().then(function(j){
var dt=((typeof performance!=="undefined"&&performance.now)?performance.now():Date.now())-t0;
if(typeof recordEndpoint==="function")recordEndpoint(url,true,dt,null);
return j;
});
},function(err){
if(timer)clearTimeout(timer);
var dt=((typeof performance!=="undefined"&&performance.now)?performance.now():Date.now())-t0;
if(typeof recordEndpoint==="function")recordEndpoint(url,false,dt,err);
throw err;
});
}
function bulkUrl(ids,start,end){
var u=BV_BASE+"/api/series/bulk?index=day1&series="+ids.map(encodeURIComponent).join(",")+"&start="+start;
if(end!=null&&Number.isFinite(end))u+="&end="+end;
return u;
}
function putSeries(n,body){
var arr=new Float64Array(n);
for(var k=0;k<n;k++)arr[k]=NaN;
if(!body||!Array.isArray(body.data))return arr;
var st=+body.start||0,data=body.data;
for(var i=0;i<data.length;i++){
var d=st+i;
if(d>=0&&d<n&&data[i]!=null&&Number.isFinite(+data[i]))arr[d]=+data[i];
}
return arr;
}
function latestVal(arr,maxDay){
if(!arr)return null;
var hi=Math.min(arr.length-1,maxDay>=0?maxDay:arr.length-1);
for(var d=hi;d>=Math.max(0,hi-14);d--){
if(arr[d]>0&&Number.isFinite(arr[d]))return {day:d,price:arr[d]};
}
return null;
}
function readLocalCache(){
try{
var c=JSON.parse(localStorage.getItem(CACHE_KEY)||"null");
if(c&&Array.isArray(c.lows)&&Array.isArray(c.ranked)&&c.ranked.length)return c;
}catch(e){}
return null;
}
function writeLocalCache(){
try{
var snap={};
for(var i=0;i<Math.min(3,state.ranked.length);i++){
var id=state.ranked[i].row.id,lv=latestVal(state.lines[id],state.lastDay);
if(lv)snap[id]=lv;
else if(state.topSnap[id])snap[id]=state.topSnap[id];
}
var compact=state.ranked.map(function(r){
return {
rank:r.rank,
worst:Number.isFinite(r.worst)?+r.worst.toFixed(4):null,
row:{
id:r.row.id,
base:r.row.base,
kind:r.row.kind,
level:r.row.level,
at:(r.row.at||[]).map(function(a){
return a?{met:a.met,price:+Number(a.price).toFixed(2),miss:+Number(a.miss).toFixed(4)}:null;
})
}
};
});
localStorage.setItem(CACHE_KEY,JSON.stringify({
ts:Date.now(),
day:state.lastDay||state.boardDay,
lows:state.lows,
ranked:compact,
ceilingsCount:state.ceilingsCount,
topSnap:snap
}));
}catch(e){}
}
function syncTop1ToHome(){
if(!state.ranked.length)return;
var r0=state.ranked[0],id=r0.row.id,meta=lineMeta(r0.row);
var lv=latestVal(state.lines[id],state.lastDay)||state.topSnap[id];
if(!lv||!(lv.price>0))return;
var dayStr=typeof lv.day==="number"?isoOf(lv.day):String(lv.day||"");
if(!/^\d{4}-\d{2}-\d{2}$/.test(dayStr))dayStr=isoOf(state.lastDay||state.boardDay);
var payload={day:dayStr,price:+lv.price,id:id,worst:+r0.worst,nameZh:meta.zh,nameEn:meta.en};
window.__sgBottomsTop1=payload;
try{localStorage.setItem(LADDER_KEY,JSON.stringify({ts:Date.now(),row:payload}))}catch(e){}
if(typeof window.__notifyHomeLadder==="function"){try{window.__notifyHomeLadder()}catch(e){}}
var fl=document.querySelector('[data-fold-live="bottoms"]');
if(fl){
fl.dataset.fromFull="1";
var shortNm=id==="mobile_cost_basis_by_coin_p20"?(en()?"Mobile P20":"活跃流通 P20"):(en()?meta.en:meta.zh);
fl.textContent=(en()?"Top Model · ":"最佳模型 · ")+fmtUsd(lv.price);
fl.classList.add("live");
}
}
function applyBoard(board,fromSource){
if(!board||!Array.isArray(board.lows)||!Array.isArray(board.ranked)||!board.ranked.length)return false;
state.boardDay=+board.day||state.boardDay;
if(!state.lastDay)state.lastDay=state.boardDay;
state.lows=board.lows.map(function(l){return {peak:+l.peak,low:+l.low,open:!!l.open}});
state.ceilingsCount=Array.isArray(board.ceilings)?board.ceilings.length:(+board.ceilingsCount||0);
state.ranked=board.ranked.map(function(r){
return {
rank:+r.rank||1,
worst:(r.worst==null||!Number.isFinite(+r.worst))?Infinity:+r.worst,
row:r.row
};
});
if(board.topSnap&&typeof board.topSnap==="object"){
for(var k in board.topSnap){if(board.topSnap[k])state.topSnap[k]=board.topSnap[k]}
}
if(fromSource)state.source=fromSource;
return true;
}
function verifyLoadedLines(){
if(!state.close||!state.lows.length||!state.ranked.length)return;
for(var i=0;i<state.ranked.length;i++){
var item=state.ranked[i],arr=state.lines[item.row.id];
if(!arr)continue;
var ats=[],worst=0,okAll=true;
for(var j=0;j<state.lows.length;j++){
var m=missOf(state.close,arr,state.lows[j]);
// 若只从 2016 拉取已足够覆盖 2017+ 全部底部，仅当有效时更新校验值
if(m&&Number.isFinite(m.miss)){
ats.push(m);
if(m.miss>worst)worst=m.miss;
}else if(item.row.at&&item.row.at[j]){
ats.push(item.row.at[j]);
if(item.row.at[j].miss>worst)worst=item.row.at[j].miss;
}else{
ats.push(null);okAll=false;
}
}
if(ats.length===state.lows.length){
item.row.at=ats;
if(okAll)item.worst=worst;
}
}
}
function cycleLabel(lowObj,shortMode){
var yr=isoOf(lowObj.low).slice(0,4);
var star=lowObj.open?"*":"";
if(shortMode)return en()?(yr+" low"+star):(yr+"底"+star);
return yr+star;
}
function viewSpan(){
var hi=state.lastDay||state.boardDay||dayOf("2026-11-27");
var lo=SHOWN;
if(state.view!=="all"){
var idx=parseInt(state.view,10);
if(idx>=0&&idx<state.lows.length){
var f=state.lows[idx];
lo=Math.max(SHOWN,f.peak-35);
hi=Math.min(hi,f.low+(f.open?240:210));
if(hi<=lo+30)hi=Math.min(state.lastDay||hi,lo+180);
}
}
return {lo:lo,hi:hi};
}
function renderPodiumAndCallout(){
var podium=$("btmPodium"),cTitle=$("btmCalloutTitle"),cSub=$("btmCalloutSub");
if(!podium)return;
var E=en(),spot=spotNow();
if(!state.ranked.length){
if(cTitle)cTitle.textContent=state.loading?(E?"Syncing Bitview Bottoms…":"正在同步 Bitview Bottoms 排行榜与日线…"):(E?"Unavailable right now":"暂不可用 · 联网后点按「更新」重试");
if(cSub)cSub.textContent=E?"No simulated floor prices are used when offline.":"离线或接口受阻时不展示模拟数值；联网后点按右上角「更新」即可恢复。";
return;
}
var cardsHtml="",underList=[],nearList=[];
for(var i=0;i<Math.min(3,state.ranked.length);i++){
var item=state.ranked[i],id=item.row.id,meta=lineMeta(item.row),rk=i+1;
var lv=latestVal(state.lines[id],state.lastDay)||state.topSnap[id];
var px=lv&&lv.price>0?lv.price:NaN;
var gapTxt=E?"vs spot --":"距现价 --",gapCls="btm-pcard-gap";
if(px>0&&spot>0){
var diffPct=(px-spot)/spot*100;
if(spot<=px){
underList.push({rk:rk,px:px,nm:E?meta.en:meta.zh});
gapCls+=" near";
gapTxt=E?("Spot below by "+Math.abs(diffPct).toFixed(1)+"%"):("现价低于该线 "+Math.abs(diffPct).toFixed(1)+"%");
}else{
var dropNeed=(spot-px)/spot*100;
if(dropNeed<=6){nearList.push({rk:rk,px:px});gapCls+=" near"}
gapTxt=E?("Spot +"+((spot-px)/px*100).toFixed(1)+"% above"):("距现价 −"+dropNeed.toFixed(1)+"%");
}
}
var perCycle=[];
for(var j=0;j<state.lows.length;j++){
var a=item.row.at&&item.row.at[j];
perCycle.push(cycleLabel(state.lows[j],false)+": "+(a?fmtPct(a.miss):"--"));
}
var activeCard=state.focusRank===rk;
cardsHtml+=
'<button type="button" class="btm-pcard" data-btm-focus="'+rk+'" aria-pressed="'+(activeCard?"true":"false")+'">'+
'<div class="btm-pcard-top">'+
'<span class="btm-pcard-title"><i class="btm-rank-badge" data-r="'+rk+'">'+rk+'</i><span>'+esc(E?meta.en:meta.zh)+'</span></span>'+
'<span class="btm-worst-pill num">'+(E?"Worst ":"最差 ")+fmtPct(item.worst)+'</span>'+
'</div>'+
'<div class="btm-pcard-mid">'+
'<b class="btm-pcard-price num">'+fmtUsd(px)+'</b>'+
'<span class="'+gapCls+' num">'+esc(gapTxt)+'</span>'+
'</div>'+
'<div class="btm-pcard-sub num">'+esc(perCycle.join(" · "))+'</div>'+
'</button>';
}
podium.innerHTML=cardsHtml;
if(cTitle&&cSub){
var top1=state.ranked[0],lv1=latestVal(state.lines[top1.row.id],state.lastDay)||state.topSnap[top1.row.id];
var px1=lv1&&lv1.price>0?lv1.price:NaN;
if(spot>0&&px1>0){
window.__sgBottomsNear=!!(underList.length||nearList.length);
try{document.dispatchEvent(new CustomEvent("btm:update"))}catch(e){}
if(underList.length){
cTitle.textContent=E
?("Spot "+fmtUsd(spot)+" is inside the historic top floor band (at/under #"+underList.map(function(u){return u.rk}).join(", #")+")")
:("现价 "+fmtUsd(spot)+" 已触及榜首底价区（位于第 "+underList.map(function(u){return u.rk}).join("、")+" 名底价线下方）");
}else if(nearList.length){
cTitle.textContent=E
?("Spot "+fmtUsd(spot)+" is within 6% of top floor #1 ("+fmtUsd(px1)+")")
:("现价 "+fmtUsd(spot)+" 已接近第 1 名底价线 "+fmtUsd(px1)+"（相距不足 6%）");
}else{
var drop=((spot-px1)/spot*100).toFixed(1);
cTitle.textContent=E
?("Spot "+fmtUsd(spot)+" sits above #1 floor "+fmtUsd(px1)+" (−"+drop+"% to touch)")
:("现价 "+fmtUsd(spot)+" 位于第 1 名底价线 "+fmtUsd(px1)+" 上方（需回撤 "+drop+"% 触及）");
}
}else{
cTitle.textContent=E
?("#1 closest floor: "+lineMeta(top1.row).en+" (worst miss "+fmtPct(top1.worst)+")")
:("历轮最准底价第 1 名："+lineMeta(top1.row).zh+"（最差误差 "+fmtPct(top1.worst)+"）");
}
var openCnt=state.lows.some(function(l){return l.open})?1:0;
cSub.textContent=E
?("Judged across "+state.lows.length+" halving-cycle bottoms since 2017"+(openCnt?" (*current cycle still open)":"")+". Past closeness is not a price guarantee.")
:("基于 2017 年以来 "+state.lows.length+" 轮减半周期底部检验"+(openCnt?"（*号为本轮进行中低点）":"")+"；历史最差误差小代表过去贴合度高，不是未来绝不跌破的价格保证。");
}
}
function renderControlsAndFalls(){
var E=en(),rangeSeg=$("btmRangeSeg"),fallsGrid=$("btmFallsGrid"),sortSeg=$("btmSortSeg"),pickedChip=$("btmPickedChip");
if(rangeSeg&&state.lows.length){
var rHtml='<button class="range-btn'+(state.view==="all"?" active":"")+'" type="button" data-btm-view="all" aria-pressed="'+(state.view==="all"?"true":"false")+'">'+(E?"All":"全部")+'</button>';
for(var i=0;i<state.lows.length;i++){
var vKey=String(i),on=state.view===vKey;
rHtml+='<button class="range-btn'+(on?" active":"")+'" type="button" data-btm-view="'+vKey+'" aria-pressed="'+(on?"true":"false")+'">'+esc(cycleLabel(state.lows[i],true))+'</button>';
}
rangeSeg.innerHTML=rHtml;
}
if(fallsGrid){
if(!state.lows.length){
fallsGrid.innerHTML="";
}else{
var fHtml="";
for(var j=0;j<state.lows.length;j++){
var f=state.lows[j],pkPx=state.close?state.close[f.peak]:NaN,loPx=state.close?state.close[f.low]:NaN;
var ddNum=(pkPx>0&&loPx>0)?Math.round((loPx/pkPx-1)*100):NaN;
var dd=Number.isFinite(ddNum)?((ddNum<0?"−":"")+Math.abs(ddNum)+"%"):"≤−50%";
var isSel=state.view===String(j);
var subDt=isoOf(f.peak)+" → "+isoOf(f.low)+(f.open?(E?" (open)":"（本轮至今）"):"");
var pricePair=(pkPx>0&&loPx>0)?(fmtUsd(pkPx)+" → "+fmtUsd(loPx)):(isoOf(f.low));
fHtml+=
'<button type="button" class="btm-fall-item" data-btm-fall="'+j+'" aria-pressed="'+(isSel?"true":"false")+'">'+
'<div><small class="num">'+esc(subDt)+'</small><strong class="num">'+esc(pricePair)+'</strong></div>'+
'<b class="num">'+esc(dd)+'</b>'+
'</button>';
}
fallsGrid.innerHTML=fHtml;
}
}
if(sortSeg&&state.lows.length){
var sHtml='<button type="button" class="btm-chip-btn'+(state.sort===-1?" on":"")+'" data-btm-sort="-1" aria-pressed="'+(state.sort===-1?"true":"false")+'">'+(E?"Worst miss ↑":"最差误差 ↑")+'</button>';
for(var k=0;k<state.lows.length;k++){
var sOn=state.sort===k;
var lbl=cycleLabel(state.lows[k],false)+(E?" miss ↑":" 误差 ↑");
sHtml+='<button type="button" class="btm-chip-btn'+(sOn?" on":"")+'" data-btm-sort="'+k+'" aria-pressed="'+(sOn?"true":"false")+'">'+esc(lbl)+'</button>';
}
sortSeg.innerHTML=sHtml;
}
if(pickedChip){
if(!state.picked){
pickedChip.hidden=true;
pickedChip.innerHTML="";
}else{
var found=null;
for(var m=0;m<state.ranked.length;m++){if(state.ranked[m].row.id===state.picked){found=state.ranked[m];break}}
var nm=found?(E?lineMeta(found.row).en:lineMeta(found.row).zh):state.picked;
var rkTag=found?("#"+found.rank+" "):"";
var lvP=latestVal(state.lines[state.picked],state.lastDay);
var pxTag=lvP?(" · "+fmtUsd(lvP.price)):(state.pickedLoading?(E?" · loading…":" · 加载中…"):"");
pickedChip.hidden=false;
pickedChip.innerHTML='<i></i><span>'+esc(rkTag+nm+pxTag)+'</span><em>×</em>';
}
}
}
function renderBoard(){
var listEl=$("btmRankList"),cntEl=$("btmBoardCount"),infoEl=$("btmShownInfo"),moreBtn=$("btmMoreBtn"),srcEl=$("btmSourceNote");
if(!listEl)return;
var E=en();
if(cntEl){
cntEl.textContent=state.ranked.length
?(E?("All "+state.ranked.length+" floor lines, closest first"):("全部 "+state.ranked.length+" 条底价线精准排行"))
:(E?"All floor lines, closest first":"全部底价线精准排行");
}
if(!state.ranked.length){
listEl.innerHTML="";
if(infoEl)infoEl.textContent="";
if(moreBtn)moreBtn.hidden=true;
return;
}
var q=state.query.trim().toLowerCase(),cat=state.cat,filtered=[];
for(var i=0;i<state.ranked.length;i++){
var r=state.ranked[i],meta=lineMeta(r.row);
if(cat!=="all"&&meta.cat!==cat)continue;
if(q&&meta.q.indexOf(q)<0&&("#"+r.rank)!==q)continue;
filtered.push(r);
}
var sortCol=state.sort;
if(sortCol>=0){
filtered=filtered.slice().sort(function(a,b){
var ma=(a.row.at&&a.row.at[sortCol]&&Number.isFinite(a.row.at[sortCol].miss))?a.row.at[sortCol].miss:Infinity;
var mb=(b.row.at&&b.row.at[sortCol]&&Number.isFinite(b.row.at[sortCol].miss))?b.row.at[sortCol].miss:Infinity;
if(ma!==mb)return ma-mb;
return a.rank-b.rank;
});
}
var shown=Math.min(filtered.length,state.limit),rowsHtml="";
for(var j=0;j<shown;j++){
var it=filtered[j],m2=lineMeta(it.row),rk=it.rank;
var isTop3=rk<=3,isPicked=state.picked===it.row.id||(isTop3&&state.focusRank===rk);
var missesHtml="",worstIdx=-1,worstVal=-1;
for(var c=0;c<state.lows.length;c++){
var atObj=it.row.at&&it.row.at[c];
if(atObj&&Number.isFinite(atObj.miss)&&atObj.miss>worstVal){worstVal=atObj.miss;worstIdx=c}
}
for(var c2=0;c2<state.lows.length;c2++){
var a2=it.row.at&&it.row.at[c2];
var cls=(sortCol===-1?c2===worstIdx:c2===sortCol)?"worst":"";
missesHtml+='<em class="'+cls+'">'+esc(cycleLabel(state.lows[c2],false))+': '+(a2?fmtPct(a2.miss):"--")+'</em>';
}
var mainScore=sortCol>=0?((it.row.at&&it.row.at[sortCol])?fmtPct(it.row.at[sortCol].miss):"--"):fmtPct(it.worst);
var badgeAttr=rk<=3?(' data-r="'+rk+'"'):"";
rowsHtml+=
'<li class="btm-row">'+
'<button type="button" class="btm-row-btn" data-btm-id="'+esc(it.row.id)+'" data-btm-rk="'+rk+'" aria-pressed="'+(isPicked?"true":"false")+'">'+
'<span class="btm-rank-badge num"'+badgeAttr+'>'+rk+'</span>'+
'<span class="btm-row-name">'+esc(E?m2.en:m2.zh)+'</span>'+
'<span class="btm-row-misses num">'+missesHtml+'</span>'+
'<span class="btm-row-score num">'+mainScore+'</span>'+
'</button>'+
'</li>';
}
if(!filtered.length){
rowsHtml='<li class="btm-row" style="padding:16px 4px;color:var(--text-tertiary);font-size:13px">'+esc(E?"No matching floor line found.":"未找到匹配的底价线。")+'</li>';
}
listEl.innerHTML=rowsHtml;
if(infoEl){
infoEl.textContent=filtered.length
?(E?("Showing "+shown+" of "+filtered.length+" lines"):("当前显示 "+shown+" / "+filtered.length+" 条底价线"))
:"";
}
if(moreBtn){
var rem=filtered.length-shown;
if(rem>0){
moreBtn.hidden=false;
moreBtn.textContent=rem<=45
?(E?("Show all ("+filtered.length+")"):("显示全部（"+filtered.length+" 条）"))
:(E?("Show 35 more ("+rem+" left)"):("再展开 35 条（剩余 "+rem+" 条）"));
}else{
moreBtn.hidden=true;
}
}
if(srcEl&&state.lastDay){
var srcTag=state.source==="live"?(E?"Bitview live API":"Bitview 实时 API"):(E?"Local cache":"本机缓存");
var dIso=isoOf(state.lastDay);
srcEl.textContent=E
?("Source: Bitview Bottoms & daily API ("+srcTag+" · as of "+dIso+" UTC · "+(state.ceilingsCount?state.ceilingsCount+" ceiling line excluded":"verified locally")+")")
:("数据源：Bitview Bottoms 与日线 API（"+srcTag+" · 数据日 "+dIso+" UTC · 本机无前视校验）");
}
}
function drawChart(){
var cvs=$("btmChart"),sec=$("bottomsSec");
if(!cvs||!sec)return;
var rect=cvs.getBoundingClientRect();
var w=Math.floor(rect.width),h=Math.floor(rect.height);
if(w<40||h<40)return;
var dpr=Math.min(window.devicePixelRatio||1,2.5);
if(cvs.width!==Math.round(w*dpr)||cvs.height!==Math.round(h*dpr)){
cvs.width=Math.round(w*dpr);
cvs.height=Math.round(h*dpr);
}
var ctx=cvs.getContext("2d");
if(!ctx)return;
ctx.save();
ctx.scale(dpr,dpr);
ctx.clearRect(0,0,w,h);
var cs=getComputedStyle(sec);
var cInk=(cs.getPropertyValue("--text-primary")||"#e5e7eb").trim();
var cSub=(cs.getPropertyValue("--text-tertiary")||"#9ca3af").trim();
var cRule=(cs.getPropertyValue("--border-subtle")||"rgba(148,163,184,.18)").trim();
var c1=(cs.getPropertyValue("--btm-c1")||"#fb923c").trim();
var c2=(cs.getPropertyValue("--btm-c2")||"#2dd4bf").trim();
var c3=(cs.getPropertyValue("--btm-c3")||"#60a5fa").trim();
var c4=(cs.getPropertyValue("--btm-c4")||"#facc15").trim();
var isDark=document.documentElement.getAttribute("data-theme")==="dark";
if(!state.close||!state.ranked.length){
ctx.fillStyle=cSub;
ctx.font="500 13px -apple-system,BlinkMacSystemFont,sans-serif";
ctx.textAlign="center";
ctx.textBaseline="middle";
ctx.fillText(state.loading?(en()?"Loading daily close & top floor lines…":"正在载入 BTC 对数收盘价与底价曲线…"):(en()?"Open online or tap Sync to load chart":"联网展开或点按「更新」载入历史对数走势图"),w/2,h/2);
ctx.restore();
return;
}
var padL=w<460?46:54,padR=14,padT=18,padB=26;
var cw=w-padL-padR,ch=h-padT-padB;
if(cw<=20||ch<=20){ctx.restore();return}
var sp=viewSpan(),loD=sp.lo,hiD=sp.hi;
var activeSeries=[
{id:"__close__",arr:state.close,color:cInk,width:1.6,rank:0}
];
var topColors=[c1,c2,c3];
for(var i=Math.min(2,state.ranked.length-1);i>=0;i--){
var tid=state.ranked[i].row.id,tarr=state.lines[tid];
if(tarr){
var rk=i+1,focused=state.focusRank===rk;
activeSeries.push({
id:tid,
arr:tarr,
color:topColors[i],
width:focused?2.7:(i===0?2.25:1.75),
alpha:state.focusRank&&!focused?0.35:1,
rank:rk,
item:state.ranked[i]
});
}
}
if(state.picked&&state.lines[state.picked]){
var pItem=null;
for(var p=0;p<state.ranked.length;p++){if(state.ranked[p].row.id===state.picked){pItem=state.ranked[p];break}}
activeSeries.push({id:state.picked,arr:state.lines[state.picked],color:c4,width:2.2,alpha:1,rank:4,dashed:true,item:pItem});
}
var minP=Infinity,maxP=0;
for(var s=0;s<activeSeries.length;s++){
var a=activeSeries[s].arr;
for(var d=loD;d<=hiD&&d<a.length;d++){
var v=a[d];
if(v>0&&Number.isFinite(v)){
if(v<minP)minP=v;
if(v>maxP)maxP=v;
}
}
}
if(!(minP>0&&maxP>minP)){ctx.restore();return}
var logMin=Math.log10(minP*0.86),logMax=Math.log10(maxP*1.48);
function xOf(day){return padL+(day-loD)/Math.max(1,hiD-loD)*cw}
function yOf(val){return padT+(1-(Math.log10(val)-logMin)/(logMax-logMin))*ch}
// 1. 绘制熊市回撤阴影带与周期低点竖向虚线
for(var b=0;b<state.lows.length;b++){
var fl=state.lows[b];
if(fl.low<loD||fl.peak>hiD)continue;
var x1=xOf(Math.max(loD,fl.peak)),x2=xOf(Math.min(hiD,fl.low));
if(x2>x1){
ctx.fillStyle=isDark?"rgba(148,163,184,0.065)":"rgba(15,23,42,0.04)";
ctx.fillRect(x1,padT,x2-x1,ch);
}
if(fl.low>=loD&&fl.low<=hiD){
var xl=xOf(fl.low),bPx=state.close[fl.low];
ctx.save();
ctx.strokeStyle=isDark?"rgba(248,113,113,0.34)":"rgba(220,38,38,0.28)";
ctx.lineWidth=1;
ctx.setLineDash([3,3]);
ctx.beginPath();
ctx.moveTo(xl,padT);
ctx.lineTo(xl,padT+ch);
ctx.stroke();
ctx.restore();
if(bPx>0){
ctx.fillStyle=cSub;
ctx.font="600 10.5px -apple-system,BlinkMacSystemFont,sans-serif";
ctx.textAlign=xl>padL+cw-52?"right":(xl<padL+42?"left":"center");
ctx.textBaseline="top";
ctx.fillText(fmtUsd(bPx)+(fl.open?"*":""),xl+(ctx.textAlign==="right"?-4:ctx.textAlign==="left"?4:0),padT+3);
}
}
}
// 2. 对数网格线与左轴价格标签
var spanLog=logMax-logMin;
var mults=spanLog<=1.15?[1,1.5,2,3,4,6,8]:spanLog<=2.2?[1,2,5]:[1,3];
ctx.font="500 11px -apple-system,BlinkMacSystemFont,sans-serif";
ctx.textAlign="right";
ctx.textBaseline="middle";
for(var p10=Math.floor(logMin);p10<=Math.ceil(logMax);p10++){
for(var mi=0;mi<mults.length;mi++){
var gv=mults[mi]*Math.pow(10,p10);
var lg=Math.log10(gv);
if(lg<logMin+0.03||lg>logMax-0.03)continue;
var gy=yOf(gv);
ctx.strokeStyle=cRule;
ctx.lineWidth=1;
ctx.beginPath();
ctx.moveTo(padL,gy);
ctx.lineTo(padL+cw,gy);
ctx.stroke();
var lbl=gv>=1000?("$"+(gv>=10000?Math.round(gv/1000)+"k":(gv/1000).toFixed(gv%1000?1:0)+"k")):("$"+Math.round(gv));
ctx.fillStyle=cSub;
ctx.fillText(lbl,padL-6,gy);
}
}
// 3. 横轴年份/月份刻度
ctx.textAlign="center";
ctx.textBaseline="top";
ctx.fillStyle=cSub;
var spanDays=hiD-loD;
if(spanDays>900){
var yStart=parseInt(isoOf(loD).slice(0,4),10),yEnd=parseInt(isoOf(hiD).slice(0,4),10);
var yStep=(yEnd-yStart)>7&&w<480?2:1;
for(var yr=yStart;yr<=yEnd;yr+=yStep){
var yd=dayOf(yr+"-01-01");
if(yd<loD+15||yd>hiD-15)continue;
ctx.fillText(String(yr),xOf(yd),padT+ch+7);
}
}else{
var tickCnt=w<460?4:6;
for(var ti=0;ti<=tickCnt;ti++){
var td=Math.round(loD+(hiD-loD)*(ti/tickCnt));
ctx.fillText(isoOf(td).slice(0,7),xOf(td),padT+ch+7);
}
}
// 4. 绘制曲线（先画底价线，最后叠 BTC 收盘价与焦点线保证清晰度）
var step=Math.max(1,Math.floor((hiD-loD)/Math.max(320,cw*2)));
function strokeLine(seriesObj){
var arr=seriesObj.arr;
ctx.save();
ctx.strokeStyle=seriesObj.color;
ctx.lineWidth=seriesObj.width;
ctx.globalAlpha=seriesObj.alpha!=null?seriesObj.alpha:1;
ctx.lineJoin="round";
ctx.lineCap="round";
if(seriesObj.dashed)ctx.setLineDash([5,3.5]);
ctx.beginPath();
var pen=false;
for(var d=loD;d<=hiD&&d<arr.length;d+=step){
var v=arr[d];
if(v>0&&Number.isFinite(v)){
var x=xOf(d),y=yOf(v);
if(!pen){ctx.moveTo(x,y);pen=true}else ctx.lineTo(x,y);
}else{
pen=false;
}
}
// 确保最右端一日精确落点
if(hiD<arr.length&&arr[hiD]>0&&Number.isFinite(arr[hiD])){
ctx.lineTo(xOf(hiD),yOf(arr[hiD]));
}
ctx.stroke();
ctx.restore();
}
// 先画非 BTC 曲线，再画 BTC 收盘价，若选了第 4 条线最后强调
for(var s1=1;s1<activeSeries.length;s1++){
if(!activeSeries[s1].dashed)strokeLine(activeSeries[s1]);
}
strokeLine(activeSeries[0]);
for(var s2=1;s2<activeSeries.length;s2++){
if(activeSeries[s2].dashed)strokeLine(activeSeries[s2]);
}
// 5. 在各轮底部标注 #1（及已选第 4 条线）的触线点（实心圆）或底日站位点（空心圆）
for(var mIdx=1;mIdx<activeSeries.length;mIdx++){
var so=activeSeries[mIdx];
if(so.rank!==1&&so.rank!==4&&so.rank!==state.focusRank)continue;
if(!so.item||!so.item.row||!so.item.row.at)continue;
for(var bi=0;bi<state.lows.length;bi++){
var at=so.item.row.at[bi];
if(!at||!(at.price>0))continue;
var markDay=at.met>0?at.met:state.lows[bi].low;
if(markDay<loD||markDay>hiD)continue;
var mx=xOf(markDay),my=yOf(at.price);
ctx.save();
ctx.beginPath();
ctx.arc(mx,my,3.6,0,Math.PI*2);
if(at.met>0){
ctx.fillStyle=so.color;
ctx.fill();
}else{
ctx.fillStyle=isDark?"#0f1419":"#ffffff";
ctx.fill();
ctx.lineWidth=1.8;
ctx.strokeStyle=so.color;
ctx.stroke();
}
ctx.restore();
}
}
// 6. 悬停十字准星
if(state.hoverDay>=loD&&state.hoverDay<=hiD){
var hx=xOf(state.hoverDay);
ctx.save();
ctx.strokeStyle=cSub;
ctx.globalAlpha=0.45;
ctx.lineWidth=1;
ctx.setLineDash([3,3]);
ctx.beginPath();
ctx.moveTo(hx,padT);
ctx.lineTo(hx,padT+ch);
ctx.stroke();
ctx.restore();
for(var hs=0;hs<activeSeries.length;hs++){
var hv=activeSeries[hs].arr[state.hoverDay];
if(hv>0&&Number.isFinite(hv)){
ctx.beginPath();
ctx.arc(hx,yOf(hv),3.2,0,Math.PI*2);
ctx.fillStyle=activeSeries[hs].color;
ctx.fill();
}
}
}
ctx.restore();
}
function updateTooltip(dayIdx,clientX){
var tip=$("btmTooltip"),shell=$("btmChartShell");
if(!tip||!shell)return;
if(dayIdx<0||!state.close||!state.ranked.length){
tip.classList.remove("on");
tip.setAttribute("aria-hidden","true");
return;
}
var E=en(),px=state.close[dayIdx];
var html='<b class="num">'+esc(isoOf(dayIdx))+' UTC</b>';
html+='<div><span>'+(E?"BTC close":"BTC 收盘")+'</span><strong class="num">'+fmtUsd(px)+'</strong></div>';
for(var i=0;i<Math.min(3,state.ranked.length);i++){
var it=state.ranked[i],arr=state.lines[it.row.id];
var v=arr?arr[dayIdx]:NaN;
html+='<div><span>#'+(i+1)+' '+esc((E?lineMeta(it.row).en:lineMeta(it.row).zh).slice(0,22))+'</span><strong class="num">'+fmtUsd(v)+'</strong></div>';
}
if(state.picked&&state.lines[state.picked]){
var pIt=null;
for(var k=0;k<state.ranked.length;k++){if(state.ranked[k].row.id===state.picked){pIt=state.ranked[k];break}}
var pv=state.lines[state.picked][dayIdx];
var pLbl=pIt?("#"+pIt.rank+" "+(E?lineMeta(pIt.row).en:lineMeta(pIt.row).zh).slice(0,20)):state.picked;
html+='<div><span>'+esc(pLbl)+'</span><strong class="num">'+fmtUsd(pv)+'</strong></div>';
}
tip.innerHTML=html;
tip.classList.add("on");
tip.setAttribute("aria-hidden","false");
var sRect=shell.getBoundingClientRect();
var relX=clientX-sRect.left;
if(relX>sRect.width*0.54){
tip.style.left="10px";
tip.style.right="auto";
}else{
tip.style.left="auto";
tip.style.right="10px";
}
}
function renderAll(){
renderPodiumAndCallout();
renderControlsAndFalls();
renderBoard();
drawChart();
}
var singleSeq=0;
function loadSingleLine(id){
if(!id||state.lines[id])return Promise.resolve();
var mySeq=++singleSeq,total=Math.max(state.lastDay+1,state.boardDay+1,SHOWN+10);
state.pickedLoading=true;
renderControlsAndFalls();
return fetchJsonTimeout(bulkUrl([id],SHOWN),16000).then(function(bodies){
if(Array.isArray(bodies)&&bodies[0]){
var endLen=Math.max(total,(+bodies[0].start||0)+(bodies[0].data?bodies[0].data.length:0));
state.lines[id]=putSeries(endLen,bodies[0]);
verifyLoadedLines();
}
}).catch(function(){}).then(function(){
if(mySeq!==singleSeq)return;
state.pickedLoading=false;
renderAll();
});
}
function loadBottoms(force){
if(state.loading&&!force)return;
var seq=++reqSeq;
state.loading=true;
var rb=$("btmRefreshBtn");
if(rb){rb.disabled=true;rb.textContent=en()?"Syncing…":"同步中…"}
var cached=readLocalCache();
if(!force&&cached&&!state.ranked.length){
applyBoard(cached,"cache");
renderAll();
}
setBottomsHealth("周期底价同步中","warn",null);
var preBust=(force&&window.__sgNet&&typeof window.__sgNet.bust==="function")
?Promise.all([window.__sgNet.bust("bottoms"),window.__sgNet.bust("price_close")]).catch(function(){})
:Promise.resolve();
preBust.then(function(){
if(seq!==reqSeq)return Promise.reject(0);
return Promise.all([
fetchJsonTimeout(BV_BASE+"/bottoms/ranking.json",16000),
fetchJsonTimeout(bulkUrl(["price_close","halving_epoch"],0),18000)
]);
}).then(function(res){
if(seq!==reqSeq)return;
var rk=res[0],baseBodies=res[1];
if(!rk||!Array.isArray(rk.ranked)||!rk.ranked.length)throw new Error("invalid ranking");
if(!Array.isArray(baseBodies)||baseBodies.length<2||!baseBodies[0]||!Array.isArray(baseBodies[0].data))throw new Error("invalid price series");
var n=(+baseBodies[0].start||0)+baseBodies[0].data.length;
state.close=putSeries(n,baseBodies[0]);
state.epoch=putSeries(n,baseBodies[1]);
state.lastDay=n-1;
applyBoard(rk,"live");
var computedLows=bottomsOf(state.close,state.epoch);
if(computedLows.length>=state.lows.length)state.lows=computedLows;
var topIds=state.ranked.slice(0,3).map(function(x){return x.row.id});
if(state.picked&&topIds.indexOf(state.picked)<0)topIds.push(state.picked);
return fetchJsonTimeout(bulkUrl(topIds,SHOWN),18000).then(function(lineBodies){
if(seq!==reqSeq)return;
if(Array.isArray(lineBodies)){
for(var i=0;i<topIds.length;i++){
if(lineBodies[i])state.lines[topIds[i]]=putSeries(n,lineBodies[i]);
}
}
verifyLoadedLines();
writeLocalCache();
syncTop1ToHome();
var dIso=isoOf(state.lastDay);
var ageDays=(Date.now()-Date.parse(dIso+"T00:00:00Z"))/DAY;
setBottomsHealth(ageDays>3?"周期底价数据滞后":"周期底价已同步",ageDays>3?"bad":"good",dIso);
state.loading=false;
if(rb){rb.disabled=false;rb.textContent=en()?"Sync":"更新"}
renderAll();
});
}).catch(function(){
if(seq!==reqSeq)return;
state.loading=false;
if(rb){rb.disabled=false;rb.textContent=en()?"Sync":"更新"}
if(state.ranked.length){
var cIso=isoOf(state.lastDay||state.boardDay);
setBottomsHealth("周期底价缓存可用","warn",cIso);
renderAll();
}else{
setBottomsHealth("周期底价暂不可用","bad",null);
renderAll();
}
});
}
function bindBottoms(){
var fold=$("bottomsFold"),sec=$("bottomsSec"),cvs=$("btmChart"),rb=$("btmRefreshBtn");
if(!fold||!sec)return;
fold.addEventListener("toggle",function(){
if(fold.open){
if(!state.close||!state.ranked.length)loadBottoms(false);
else setTimeout(drawChart,20);
}
});
if(rb)rb.addEventListener("click",function(){loadBottoms(true)});
var podium=$("btmPodium");
if(podium)podium.addEventListener("click",function(e){
var card=e.target.closest&&e.target.closest("[data-btm-focus]");
if(!card)return;
var rk=parseInt(card.getAttribute("data-btm-focus"),10)||0;
state.focusRank=state.focusRank===rk?0:rk;
renderPodiumAndCallout();
renderBoard();
drawChart();
});
var rangeSeg=$("btmRangeSeg");
if(rangeSeg)rangeSeg.addEventListener("click",function(e){
var btn=e.target.closest&&e.target.closest("[data-btm-view]");
if(!btn)return;
state.view=btn.getAttribute("data-btm-view")||"all";
state.hoverDay=-1;
updateTooltip(-1,0);
renderControlsAndFalls();
drawChart();
});
var fallsGrid=$("btmFallsGrid");
if(fallsGrid)fallsGrid.addEventListener("click",function(e){
var btn=e.target.closest&&e.target.closest("[data-btm-fall]");
if(!btn)return;
var fIdx=btn.getAttribute("data-btm-fall");
state.view=state.view===fIdx?"all":fIdx;
state.hoverDay=-1;
updateTooltip(-1,0);
renderControlsAndFalls();
drawChart();
});
var pickedChip=$("btmPickedChip");
if(pickedChip)pickedChip.addEventListener("click",function(){
state.picked="";
renderControlsAndFalls();
renderBoard();
drawChart();
});
var searchInp=$("btmSearch");
if(searchInp)searchInp.addEventListener("input",function(){
state.query=searchInp.value||"";
state.limit=15;
renderBoard();
});
var catSeg=$("btmCatSeg");
if(catSeg)catSeg.addEventListener("click",function(e){
var btn=e.target.closest&&e.target.closest("[data-btm-cat]");
if(!btn)return;
state.cat=btn.getAttribute("data-btm-cat")||"all";
state.limit=15;
catSeg.querySelectorAll("[data-btm-cat]").forEach(function(x){
var on=x===btn;
x.classList.toggle("on",on);
x.setAttribute("aria-pressed",on?"true":"false");
});
renderBoard();
});
var sortSeg=$("btmSortSeg");
if(sortSeg)sortSeg.addEventListener("click",function(e){
var btn=e.target.closest&&e.target.closest("[data-btm-sort]");
if(!btn)return;
state.sort=parseInt(btn.getAttribute("data-btm-sort"),10);
if(!Number.isFinite(state.sort))state.sort=-1;
renderControlsAndFalls();
renderBoard();
});
var rankList=$("btmRankList");
if(rankList)rankList.addEventListener("click",function(e){
var btn=e.target.closest&&e.target.closest("[data-btm-id]");
if(!btn)return;
var id=btn.getAttribute("data-btm-id"),rk=parseInt(btn.getAttribute("data-btm-rk"),10)||99;
if(rk<=3){
state.focusRank=state.focusRank===rk?0:rk;
renderPodiumAndCallout();
renderBoard();
drawChart();
}else{
state.focusRank=0;
state.picked=state.picked===id?"":id;
renderControlsAndFalls();
renderBoard();
if(state.picked)loadSingleLine(state.picked);
else drawChart();
}
var shell=$("btmChartShell");
if(shell&&(state.picked||state.focusRank)){
var r=shell.getBoundingClientRect();
if(r.top<50||r.top>window.innerHeight*0.65){
try{shell.scrollIntoView({behavior:"smooth",block:"nearest"})}catch(err){}
}
}
});
var moreBtn=$("btmMoreBtn");
if(moreBtn)moreBtn.addEventListener("click",function(){
state.limit+=35;
if(state.ranked.length-state.limit<=12)state.limit=state.ranked.length+10;
renderBoard();
});
if(cvs){
function onPointer(clientX){
if(!state.close||!state.ranked.length)return;
var rect=cvs.getBoundingClientRect();
var padL=rect.width<460?46:54,padR=14,cw=rect.width-padL-padR;
if(cw<=10)return;
var sp=viewSpan();
var rx=Math.max(0,Math.min(1,(clientX-rect.left-padL)/cw));
var d=Math.round(sp.lo+rx*(sp.hi-sp.lo));
if(d!==state.hoverDay){
state.hoverDay=d;
drawChart();
updateTooltip(d,clientX);
}
}
var btmRaf=0,btmLastX=0;
function flushBtm(){btmRaf=0;onPointer(btmLastX)}
function queueBtm(cx){btmLastX=cx;if(!btmRaf)btmRaf=requestAnimationFrame(flushBtm)}
function clearBtm(){if(btmRaf){cancelAnimationFrame(btmRaf);btmRaf=0}state.hoverDay=-1;drawChart();updateTooltip(-1,0)}
cvs.addEventListener("mousemove",function(e){queueBtm(e.clientX)});
cvs.addEventListener("touchstart",function(e){if(e.touches&&e.touches[0])queueBtm(e.touches[0].clientX)},{passive:true});
cvs.addEventListener("touchmove",function(e){if(e.touches&&e.touches[0])queueBtm(e.touches[0].clientX)},{passive:true});
cvs.addEventListener("mouseleave",clearBtm);
cvs.addEventListener("touchend",clearBtm,{passive:true});
cvs.addEventListener("touchcancel",clearBtm,{passive:true});
}
document.addEventListener("click",function(e){
var a=e.target.closest&&e.target.closest('a[href="#bottomsSec"]');
if(a&&!fold.open){fold.open=true}
});
window.addEventListener("resize",window.__sgRaf?window.__sgRaf(function(){if(fold.open)drawChart()}):function(){if(fold.open)drawChart()},{passive:true});
window.addEventListener("themechange",function(){
if(state.ranked.length){renderAll();syncTop1ToHome()}
else if(fold.open)drawChart();
});
if("ResizeObserver" in window){
var shell=$("btmChartShell");
if(shell)new ResizeObserver(function(){if(fold.open)drawChart()}).observe(shell);
}
if(location.hash==="#bottomsSec")fold.open=true;
if(fold.open)loadBottoms(false);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bindBottoms);
else bindBottoms();
})();

;/*EXT_SEP*/
(function(){
if(window.__sgMakeFs)return;
var active=[];
function syncBodyLock(){
var any=!!document.querySelector(".lpl-stage.is-fs");
try{document.body.classList.toggle("sg-fs-lock",any);document.documentElement.style.overflow=any?"hidden":"";document.body.style.overflow=any?"hidden":""}catch(e){}
}
window.__sgExitAllFs=function(){
active.slice().forEach(function(fn){try{fn(false)}catch(e){}});
document.querySelectorAll(".lpl-stage.is-fs").forEach(function(el){el.classList.remove("is-fs")});
syncBodyLock();
};
window.__sgMakeFs=function(stg,drawFn){
function setFs(on){
if(!stg)return;
if(on){
document.querySelectorAll(".lpl-stage.is-fs").forEach(function(el){if(el!==stg)el.classList.remove("is-fs")});
}
stg.classList.toggle("is-fs",!!on);
syncBodyLock();
if(typeof drawFn==="function")setTimeout(drawFn,40);
}
active.push(setFs);
return setFs;
};
document.addEventListener("keydown",function(ev){if(ev.key==="Escape")window.__sgExitAllFs()});
window.addEventListener("popstate",function(){window.__sgExitAllFs()});
window.addEventListener("hashchange",function(){window.__sgExitAllFs()});
window.__sgStrokeEnvelope=function(ctx,n,cw,xOf,valFn,yFn){
if(n<=0||cw<=0)return;
ctx.beginPath();
var started=false;
function plot(idx,v){
var x=xOf(idx),y=yFn(v);
if(!started){ctx.moveTo(x,y);started=true}else ctx.lineTo(x,y);
}
var buckets=Math.max(180,Math.floor(cw));
if(n<=buckets*2){
for(var i=0;i<n;i++){
var v=valFn(i);
if(v==null||!isFinite(v))continue;
plot(i,v);
}
return;
}
for(var b=0;b<buckets;b++){
var i0=Math.floor(b*n/buckets),i1=Math.min(n,Math.floor((b+1)*n/buckets));
if(i1<=i0)i1=Math.min(n,i0+1);
var firstI=-1,lastI=-1,minI=-1,maxI=-1,minV=Infinity,maxV=-Infinity;
for(var k=i0;k<i1;k++){
var vk=valFn(k);
if(vk==null||!isFinite(vk))continue;
if(firstI<0)firstI=k;
lastI=k;
if(vk<minV){minV=vk;minI=k}
if(vk>maxV){maxV=vk;maxI=k}
}
if(firstI<0)continue;
plot(firstI,valFn(firstI));
if(minI<=maxI){
if(minI!==firstI)plot(minI,minV);
if(maxI!==minI&&maxI!==firstI)plot(maxI,maxV);
}else{
if(maxI!==firstI)plot(maxI,maxV);
if(minI!==maxI&&minI!==firstI)plot(minI,minV);
}
if(lastI!==firstI&&lastI!==minI&&lastI!==maxI)plot(lastI,valFn(lastI));
}
};
window.__sgChartSnap=window.__sgChartSnap||{};
})();
(function(){
if(window.__sgLthPlRatioInit)return;
window.__sgLthPlRatioInit=true;
var S={sma:365,range:"all",raw:[],view:[],hover:-1,loading:false,req:0};
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function fmtUsdShort(v){
if(!(v>0))return "$0";
if(v>=1e9)return "$"+(v/1e9).toFixed(v>=1e10?1:2)+"B";
if(v>=1e6)return "$"+(v/1e6).toFixed(v>=1e8?0:1)+"M";
if(v>=1e3)return "$"+(v/1e3).toFixed(v>=1e4?0:1)+"K";
return "$"+(v>=10?Math.round(v):v.toFixed(1));
}
function fmtAxisUsd(v){
if(!(v>0))return "$0";
if(v>=1e9)return (v/1e9).toFixed(v>=1e10?0:1)+"B";
if(v>=1e6)return (v/1e6).toFixed(v>=1e7?0:1)+"M";
if(v>=1e3)return (v/1e3).toFixed(0)+"K";
return v>=1?Math.round(v).toString():v.toFixed(2);
}
function fmtPriceAxis(v){
if(v>=1e6)return "$"+(v/1e6).toFixed(1)+"M";
if(v>=1e3)return "$"+(v>=1e4?Math.round(v/1e3):(v/1e3).toFixed(1))+"K";
return "$"+Math.round(v);
}
function fetchRaw(force){
if(!force&&S.raw.length>300)return Promise.resolve(S.raw);
var url="https://bitview.space/api/series/bulk?index=day1&series=date,price,lth_realized_profit_sum_1w,lth_realized_loss_sum_1w&start=2012-01-01";
var pre=(force&&window.__sgNet&&typeof window.__sgNet.bust==="function")
?Promise.all([window.__sgNet.bust("lth_realized_profit_sum_1w"),window.__sgNet.bust("lth_realized_loss_sum_1w")])
:Promise.resolve();
return pre.then(function(){
var ctrl=typeof AbortController!=="undefined"?new AbortController():null;
var timer=ctrl?setTimeout(function(){try{ctrl.abort()}catch(e){}},16000):null;
return fetch(url,ctrl?{signal:ctrl.signal}:undefined).then(function(r){
if(timer)clearTimeout(timer);
if(!r.ok)throw new Error("HTTP "+r.status);
return r.json();
},function(err){if(timer)clearTimeout(timer);throw err});
}).then(function(arr){
if(!Array.isArray(arr)||arr.length<4)throw new Error("bad bitview");
// 严格按 col.start 对齐索引，避免不同起点序列错位
var baseStart=typeof arr[0].start==="number"?arr[0].start:0;
var ds=arr[0].data||[];
function colVal(col,i){
if(!col||!Array.isArray(col.data))return null;
var st=typeof col.start==="number"?col.start:baseStart;
var j=i-(st-baseStart);
if(j<0||j>=col.data.length)return null;
var v=col.data[j];
return (typeof v==="number"&&isFinite(v))?v:null;
}
var out=[];
for(var i=0;i<ds.length;i++){
var d=ds[i],p=colVal(arr[1],i),pr=colVal(arr[2],i),ls=colVal(arr[3],i);
if(typeof d==="string"&&p>0&&pr!=null&&ls!=null){
// 1w sum ÷ 7 还原为日均已实现利润/亏损（USD）
out.push({d:d.slice(0,10),p:p,pr:Math.max(0,pr/7),ls:Math.max(0,ls/7)});
}
}
if(out.length<100)throw new Error("short lth pl");
S.raw=out;
return out;
});
}
function buildView(){
var raw=S.raw,n=raw.length,w=S.sma;
if(!n){S.view=[];return}
var sumP=0,sumL=0,arr=[];
for(var i=0;i<n;i++){
sumP+=raw[i].pr;sumL+=raw[i].ls;
if(i>=w){sumP-=raw[i-w].pr;sumL-=raw[i-w].ls}
if(i>=w-1){
var mp=sumP/w,ml=sumL/w;
var ratio=ml>0?(mp/ml):null;
arr.push({d:raw[i].d,p:raw[i].p,mp:mp,ml:ml,ratio:ratio,isBot:(ml>0&&ml>=mp)});
}
}
if(S.range!=="all"){
var lim=parseInt(S.range,10);
if(arr.length>lim)arr=arr.slice(-lim);
}
S.view=arr;
}
function updateKpis(){
var E=en(),v=S.view;
if($("lplRatioL"))$("lplRatioL").textContent=E?"LTH P/L Ratio":"LTH 盈亏比";
if($("lplProfL"))$("lplProfL").textContent=E?"LTH Realized Profit":"LTH 已实现利润";
if($("lplLossL"))$("lplLossL").textContent=E?"LTH Realized Loss":"LTH 已实现亏损";
if($("lplLegZ"))$("lplLegZ").textContent=E?"Loss ≥ Profit Bottom":"亏>盈熊底区";
if($("lplFsBtn"))$("lplFsBtn").textContent=E?"Fullscreen":"全屏";
if($("lplFsClose"))$("lplFsClose").textContent=E?"Exit ✕":"退出全屏 ✕";
if($("lplRefreshBtn"))$("lplRefreshBtn").textContent=E?"Sync":"更新";
if($("lplSmaSeg"))$("lplSmaSeg").querySelectorAll("button").forEach(function(b){
var sv=b.getAttribute("data-sma");
b.textContent=E?(sv+"D"):(sv+"天");
});
if($("lplRangeSeg"))$("lplRangeSeg").querySelectorAll("button").forEach(function(b){
var rv=b.getAttribute("data-r");
b.textContent=E?({all:"All",1825:"5Y",1095:"3Y",365:"1Y"}[rv]||rv):({all:"全部",1825:"5年",1095:"3年",365:"1年"}[rv]||rv);
});
var smaLbl=E?(S.sma+"D SMA"):(S.sma+"日日均");
if($("lplProfS"))$("lplProfS").textContent=smaLbl;
if($("lplLossS"))$("lplLossS").textContent=smaLbl;
if(!v.length)return;
var last=v[v.length-1],first=v[0];
var rvEl=$("lplRatioV"),rsEl=$("lplRatioS");
if(rvEl){
rvEl.textContent=last.ratio!=null?last.ratio.toFixed(2)+"×":"—";
rvEl.className=last.isBot?"is-bot":"is-ok";
}
if(rsEl){
rsEl.textContent=last.isBot?(E?"Loss ≥ Profit · Bear Bottom":"亏大于盈 · 周期熊底区"):(E?"Profit > Loss · Normal":"盈大于亏 · 常规区间");
}
if($("lplProfV"))$("lplProfV").textContent=fmtUsdShort(last.mp);
if($("lplLossV"))$("lplLossV").textContent=fmtUsdShort(last.ml);
// Count distinct bear-bottom zones in view
var zones=0,inZ=false;
for(var i=0;i<v.length;i++){
if(v[i].isBot&&!inZ){zones++;inZ=true}
else if(!v[i].isBot)inZ=false;
}
if($("lplStatus")){
$("lplStatus").textContent=first.d+" ~ "+last.d+" · "+(E?("Bottom zones: "+zones+" · Bitview"):("区间亏>盈熊底段 "+zones+" 次 · Bitview"));
}
if(last.ratio!=null&&window.__sgChartSnap){window.__sgChartSnap.lthPlRatio=last.ratio;try{document.dispatchEvent(new CustomEvent("sg:signal"))}catch(e){}}
var live=document.querySelector('[data-fold-live="lthPlRatio"]');
if(live){
live.textContent=(last.ratio!=null?last.ratio.toFixed(2)+"×":"—")+" · "+(last.isBot?(E?"Bear Bottom":"亏>盈熊底区"):(E?"Profit > Loss":"盈大于亏"));
live.classList.add("live");
}
}
function draw(){
var cvs=$("lplCanvas"),stage=$("lplStage"),rows=S.view;
if(!cvs||!stage||!stage.offsetWidth||!rows.length)return;
var dpr=Math.min(2.5,window.devicePixelRatio||1);
var w=cvs.clientWidth||stage.offsetWidth,h=cvs.clientHeight||stage.offsetHeight;
cvs.width=Math.round(w*dpr);cvs.height=Math.round(h*dpr);
var ctx=cvs.getContext("2d");
ctx.setTransform(dpr,0,0,dpr,0,0);
ctx.clearRect(0,0,w,h);
var pad={l:48,r:48,t:14,b:26},cw=w-pad.l-pad.r,ch=h-pad.t-pad.b,n=rows.length;
var minV=Infinity,maxV=0,minP=Infinity,maxP=0;
for(var i=0;i<n;i++){
var r=rows[i];
if(r.mp>1){if(r.mp<minV)minV=r.mp;if(r.mp>maxV)maxV=r.mp}
if(r.ml>1){if(r.ml<minV)minV=r.ml;if(r.ml>maxV)maxV=r.ml}
if(r.p>0){if(r.p<minP)minP=r.p;if(r.p>maxP)maxP=r.p}
}
if(!(minV<Infinity&&maxV>minV&&minP<Infinity&&maxP>minP))return;
var lvMin=Math.log10(minV*0.6),lvMax=Math.log10(maxV*1.6),lvSpan=(lvMax-lvMin)||1;
var lpMin=Math.log10(minP*0.75),lpMax=Math.log10(maxP*1.35),lpSpan=(lpMax-lpMin)||1;
function xOf(i){return pad.l+(n>1?(cw*i/(n-1)):cw/2)}
function yV(v){var val=Math.log10(Math.max(v,minV*0.6));return pad.t+ch*(1-(val-lvMin)/lvSpan)}
function yP(p){var val=Math.log10(Math.max(p,minP*0.75));return pad.t+ch*(1-(val-lpMin)/lpSpan)}
var cs=getComputedStyle(document.documentElement);
var gridCol=cs.getPropertyValue("--hairline").trim()||"rgba(127,127,127,.14)";
var txtCol=cs.getPropertyValue("--text-secondary").trim()||"#848b99";
var yellow="#eab308",blue="#3b82f6",gray="#848b99";
// 1. Green shaded vertical bear-bottom bands where LTH Loss >= LTH Profit (unified with Sats Garden bottom green)
var zStart=-1;
for(var b=0;b<=n;b++){
var bot=(b<n&&rows[b].isBot);
if(bot&&zStart<0)zStart=b;
else if(!bot&&zStart>=0){
var x1=xOf(zStart),x2=xOf(b-1),bw=Math.max(4,x2-x1);
ctx.fillStyle="rgba(16,185,129,0.13)";
ctx.fillRect(x1,pad.t,bw,ch);
ctx.strokeStyle="rgba(16,185,129,0.48)";
ctx.lineWidth=1;
ctx.strokeRect(x1+0.5,pad.t+0.5,bw-1,ch-1);
zStart=-1;
}
}
// 2. Grid + Left (LTH Profit/Loss log USD) & Right (BTC Price log USD) Y-axes
ctx.font="600 10px -apple-system,BlinkMacSystemFont,sans-serif";
ctx.strokeStyle=gridCol;ctx.lineWidth=1;
for(var s=0;s<=4;s++){
var ratio=s/4,y=pad.t+ch*(1-ratio);
ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(pad.l+cw,y);ctx.stroke();
ctx.fillStyle=yellow;ctx.textAlign="right";
ctx.fillText(fmtAxisUsd(Math.pow(10,lvMin+lvSpan*ratio)),pad.l-6,y+3);
ctx.fillStyle=txtCol;ctx.textAlign="left";
ctx.fillText(fmtPriceAxis(Math.pow(10,lpMin+lpSpan*ratio)),pad.l+cw+6,y+3);
}
// 3. X-axis date ticks (non-overlapping)
ctx.fillStyle=txtCol;ctx.textAlign="center";
var lastX=-999,isShort=(S.range==="365");
for(var xi=0;xi<n;xi++){
var dd=rows[xi].d;
if(isShort?(dd.slice(8)!=="01"):(dd.slice(5)!=="01-01"))continue;
var xx=xOf(xi);
if(xx-lastX<42)continue;
lastX=xx;
ctx.fillText(isShort?dd.slice(2,7):dd.slice(0,4),xx,pad.t+ch+16);
}
// 4. Gray BTC Price curve (Min-Max envelope preserves crash/spike wicks)
window.__sgStrokeEnvelope(ctx,n,cw,xOf,function(i){return rows[i].p>0?rows[i].p:null},yP);
ctx.strokeStyle=gray;ctx.lineWidth=1.2;ctx.globalAlpha=0.82;ctx.lineJoin="round";ctx.stroke();ctx.globalAlpha=1;
// 5. Blue LTH Loss SMA curve
window.__sgStrokeEnvelope(ctx,n,cw,xOf,function(i){return rows[i].ml>1?rows[i].ml:null},yV);
ctx.strokeStyle=blue;ctx.lineWidth=1.8;ctx.lineJoin="round";ctx.stroke();
// 6. Yellow LTH Profit SMA curve
window.__sgStrokeEnvelope(ctx,n,cw,xOf,function(i){return rows[i].mp>1?rows[i].mp:null},yV);
ctx.strokeStyle=yellow;ctx.lineWidth=1.85;ctx.lineJoin="round";ctx.stroke();
// 7. Hover crosshair & dots
if(S.hover>=0&&rows[S.hover]){
var hr=rows[S.hover],hx=xOf(S.hover);
ctx.save();
ctx.strokeStyle="rgba(127,127,127,.48)";ctx.lineWidth=1;
ctx.beginPath();ctx.moveTo(hx,pad.t);ctx.lineTo(hx,pad.t+ch);ctx.stroke();
ctx.restore();
[[yP(hr.p),gray],[yV(hr.ml),blue],[yV(hr.mp),yellow]].forEach(function(pt){
ctx.beginPath();ctx.arc(hx,pt[0],4,0,Math.PI*2);ctx.fillStyle=pt[1];ctx.fill();
ctx.strokeStyle="#fff";ctx.lineWidth=1.2;ctx.stroke();
});
}
}
function updateTip(idx){
var tip=$("lplTip"),stage=$("lplStage");
if(!tip||!stage)return;
if(idx<0||!S.view[idx]){tip.classList.remove("show");return}
var r=S.view[idx],E=en();
var rCol=r.isBot?"#10b981":"var(--text-primary)";
tip.innerHTML=
'<div class="ws-tip-d">'+r.d+(r.isBot?(E?' · Bear Bottom':' · 熊底区'):'')+'</div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:#eab308"></i>LTH Profit:</span><b>'+fmtUsdShort(r.mp)+'</b></div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:#3b82f6"></i>LTH Loss:</span><b>'+fmtUsdShort(r.ml)+'</b></div>'+
'<div class="ws-tip-row"><span>'+(E?'P/L Ratio:':'盈亏比:')+'</span><b style="color:'+rCol+'">'+(r.ratio!=null?r.ratio.toFixed(2)+'×':'—')+'</b></div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:#848b99"></i>'+(E?'Spot:':'现价：')+'</span><b>$'+Math.round(r.p).toLocaleString("en-US")+'</b></div>';
tip.classList.add("show");
var w=stage.offsetWidth,tw=tip.offsetWidth||195,relX=(S.view.length>1?(idx/(S.view.length-1)):0.5);
tip.style.left=(relX>0.55?"12px":Math.max(12,w-tw-12)+"px");
}
function refresh(force){
if(S.loading&&!force)return;
S.loading=true;
var seq=++S.req;
var rb=$("lplRefreshBtn");if(rb&&force){rb.disabled=true;rb.textContent=en()?"Syncing…":"更新中"}
if($("lplStatus"))$("lplStatus").textContent=en()?"Fetching Bitview LTH P/L history…":"正在从 Bitview 拉取长期持有者已实现盈亏历史…";
fetchRaw(force).then(function(){
if(seq!==S.req)return;
S.loading=false;
if(rb){rb.disabled=false;rb.textContent=en()?"Sync":"更新"}
buildView();updateKpis();draw();updateTip(-1);
},function(){
if(seq!==S.req)return;
S.loading=false;
if(rb){rb.disabled=false;rb.textContent=en()?"Sync":"更新"}
if($("lplStatus"))$("lplStatus").textContent=en()?"Unavailable — tap Sync to retry":"暂不可用，请点按「更新」重试";
});
}
function bind(){
var sSeg=$("lplSmaSeg"),rSeg=$("lplRangeSeg"),fold=$("lthPlRatioFold"),cvs=$("lplCanvas"),rb=$("lplRefreshBtn");
if(sSeg)sSeg.querySelectorAll("button").forEach(function(b){
b.addEventListener("click",function(){
S.sma=parseInt(b.getAttribute("data-sma"),10)||365;
sSeg.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b)});
S.hover=-1;buildView();updateKpis();draw();updateTip(-1);
});
});
if(rSeg)rSeg.querySelectorAll("button").forEach(function(b){
b.addEventListener("click",function(){
S.range=b.getAttribute("data-r")||"all";
rSeg.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b)});
S.hover=-1;buildView();updateKpis();draw();updateTip(-1);
});
});
if(rb)rb.addEventListener("click",function(){refresh(true)});
var fsb=$("lplFsBtn"),fsc=$("lplFsClose"),stg=$("lplStage"),setFs=window.__sgMakeFs(stg,draw);
if(fsb)fsb.addEventListener("click",function(){setFs(true)});
if(fsc)fsc.addEventListener("click",function(){setFs(false)});
if(fold)fold.addEventListener("toggle",function(){
if(fold.open){
if(!S.raw.length)refresh(false);
else setTimeout(draw,30);
}else setFs(false);
});
SGChart.bindPointer(cvs,48,48,S,draw,updateTip);
SGChart.bindAutoRedraw(cvs,draw,updateKpis);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bind);
else bind();
})();

;/*EXT_SEP*/
(function(){
if(window.__sgLthProfitPctInit)return;
window.__sgLthProfitPctInit=true;
var S={sma:0,range:"all",raw:[],view:[],hover:-1,loading:false,req:0};
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function fmtPriceAxis(v){
if(v>=1e6)return "$"+(v/1e6).toFixed(1)+"M";
if(v>=1e3)return "$"+(v>=1e4?Math.round(v/1e3):(v/1e3).toFixed(1))+"K";
return "$"+Math.round(v);
}
function fetchRaw(force){
if(!force&&S.raw.length>300)return Promise.resolve(S.raw);
var url="https://bitview.space/api/series/bulk?index=day1&series=date,price,lth_supply_in_loss_share&start=2012-01-01";
var pre=(force&&window.__sgNet&&typeof window.__sgNet.bust==="function")
?window.__sgNet.bust("lth_supply_in_loss_share")
:Promise.resolve();
return pre.then(function(){
var ctrl=typeof AbortController!=="undefined"?new AbortController():null;
var timer=ctrl?setTimeout(function(){try{ctrl.abort()}catch(e){}},16000):null;
return fetch(url,ctrl?{signal:ctrl.signal}:undefined).then(function(r){
if(timer)clearTimeout(timer);
if(!r.ok)throw new Error("HTTP "+r.status);
return r.json();
},function(err){if(timer)clearTimeout(timer);throw err});
}).then(function(arr){
if(!Array.isArray(arr)||arr.length<3)throw new Error("bad bitview");
var baseStart=typeof arr[0].start==="number"?arr[0].start:0;
var ds=arr[0].data||[];
function colVal(col,i){
if(!col||!Array.isArray(col.data))return null;
var st=typeof col.start==="number"?col.start:baseStart;
var j=i-(st-baseStart);
if(j<0||j>=col.data.length)return null;
var v=col.data[j];
return (typeof v==="number"&&isFinite(v))?v:null;
}
var rawLs=[],maxLs=0;
for(var m=0;m<ds.length;m++){
var lv=colVal(arr[2],m);
if(lv!=null&&lv>maxLs)maxLs=lv;
}
// 整列统一判定量纲：Bitview 返回 0~100 百分数，避免 <1%（牛市高点）被误判成 0~1 小数导致假垂直毛刺
var isPctScale=(maxLs>1.5);
var out=[];
for(var i=0;i<ds.length;i++){
var d=ds[i],p=colVal(arr[1],i),ls=colVal(arr[2],i);
if(typeof d==="string"&&p>0&&ls!=null){
var lossShare=isPctScale?(ls/100):ls;
var profShare=Math.max(0,Math.min(1,1-lossShare));
out.push({d:d.slice(0,10),p:p,v:profShare});
}
}
if(out.length<100)throw new Error("short lth profit pct");
S.raw=out;
return out;
});
}
function buildView(){
var raw=S.raw,n=raw.length,w=S.sma;
if(!n){S.view=[];return}
var arr=[];
if(w<=1){
for(var i=0;i<n;i++)arr.push({d:raw[i].d,p:raw[i].p,v:raw[i].v});
}else{
var sum=0;
for(var j=0;j<n;j++){
sum+=raw[j].v;
if(j>=w)sum-=raw[j-w].v;
if(j>=w-1)arr.push({d:raw[j].d,p:raw[j].p,v:sum/w});
}
}
if(S.range!=="all"){
var lim=parseInt(S.range,10);
if(arr.length>lim)arr=arr.slice(-lim);
}
S.view=arr;
}
function updateKpis(){
var E=en(),v=S.view;
if($("lppNowL"))$("lppNowL").textContent=E?"LTH % in Profit":"盈利中的百分比";
if($("lppLossL"))$("lppLossL").textContent=E?"LTH % in Loss":"对应浮亏占比";
if($("lppZoneL"))$("lppZoneL").textContent=E?"Cycle Zone":"周期区间";
if($("lppLossS"))$("lppLossS").textContent=E?"≥42% deep bottom":"≥42% 深度底部";
if($("lppZoneS"))$("lppZoneS").textContent=E?"58% bottom band":"58% 底部警戒线";
if($("lppLegP"))$("lppLegP").textContent=E?"LTH % in Profit":"LTH 盈利占比";
if($("lppLegZ"))$("lppLegZ").textContent=E?"≤58% Bottom Band":"≤58% 熊底带";
if($("lppFsBtn"))$("lppFsBtn").textContent=E?"Fullscreen":"全屏";
if($("lppFsClose"))$("lppFsClose").textContent=E?"Exit ✕":"退出全屏 ✕";
if($("lppRefreshBtn"))$("lppRefreshBtn").textContent=E?"Sync":"更新";
if($("lppSmaSeg"))$("lppSmaSeg").querySelectorAll("button").forEach(function(b){
var sv=b.getAttribute("data-sma");
b.textContent=E?(sv+"D"):(sv+"天");
});
if($("lppRangeSeg"))$("lppRangeSeg").querySelectorAll("button").forEach(function(b){
var rv=b.getAttribute("data-r");
b.textContent=E?({all:"All",1825:"5Y",1095:"3Y",365:"1Y"}[rv]||rv):({all:"全部",1825:"5年",1095:"3年",365:"1年"}[rv]||rv);
});
if(!v.length)return;
var last=v[v.length-1],first=v[0],pct=last.v*100,lossPct=(1-last.v)*100;
var isBot=(last.v<=0.58),isTop=(last.v>=0.95);
var nv=$("lppNowV"),ns=$("lppNowS"),zv=$("lppZoneV");
if(nv){nv.textContent=pct.toFixed(2)+"%";nv.className=isBot?"is-ok":(isTop?"is-bot":"")}
if(ns){ns.textContent=(E?"Value ":"数值 ")+last.v.toFixed(6)}
if($("lppLossV"))$("lppLossV").textContent=lossPct.toFixed(1)+"%";
if(zv){
zv.textContent=isBot?(E?"Deep Bottom":"深度底部区"):(isTop?(E?"Euphoria":"高位盈利区"):(E?"Neutral":"常规区间"));
zv.className=isBot?"is-ok":(isTop?"is-bot":"");
}
if($("lppLatestVal"))$("lppLatestVal").textContent=(E?"Latest: ":"最新值：")+last.v.toFixed(6)+" ("+pct.toFixed(2)+"%)";
if($("lppStatus"))$("lppStatus").textContent=first.d+" ~ "+last.d+" · "+(E?"Bitview (1 − lth_supply_in_loss_share)":"Bitview（1 − lth_supply_in_loss_share）");
if(window.__sgChartSnap){window.__sgChartSnap.lthProfitPct=pct;try{document.dispatchEvent(new CustomEvent("sg:signal"))}catch(e){}}
var live=document.querySelector('[data-fold-live="lthProfitPct"]');
if(live){
live.textContent=pct.toFixed(1)+"% · "+(isBot?(E?"Deep Bottom (≤58%)":"深度底部 (≤58%)"):(isTop?(E?"High Profit (≥95%)":"高位盈利 (≥95%)"):(E?"Neutral":"常规区间")));
live.classList.add("live");
}
}
function draw(){
var cvs=$("lppCanvas"),stage=$("lppStage"),rows=S.view;
if(!cvs||!stage||!stage.offsetWidth||!rows.length)return;
var dpr=Math.min(2.5,window.devicePixelRatio||1);
var w=cvs.clientWidth||stage.offsetWidth,h=cvs.clientHeight||stage.offsetHeight;
cvs.width=Math.round(w*dpr);cvs.height=Math.round(h*dpr);
var ctx=cvs.getContext("2d");
ctx.setTransform(dpr,0,0,dpr,0,0);
ctx.clearRect(0,0,w,h);
var pad={l:36,r:46,t:14,b:24},cw=w-pad.l-pad.r,ch=h-pad.t-pad.b,n=rows.length;
var minV=0.45,maxV=1.00,minP=Infinity,maxP=0;
for(var i=0;i<n;i++){
if(rows[i].v<minV)minV=Math.max(0.35,Math.floor(rows[i].v*20)/20);
if(rows[i].p<minP)minP=rows[i].p;
if(rows[i].p>maxP)maxP=rows[i].p;
}
if(!(minP<Infinity&&maxP>minP))return;
var spanV=(maxV-minV)||0.6;
var lpMin=Math.log10(minP*0.75),lpMax=Math.log10(maxP*1.35),lpSpan=(lpMax-lpMin)||1;
function xOf(i){return pad.l+(n>1?(cw*i/(n-1)):cw/2)}
function yV(v){return pad.t+ch*(1-(v-minV)/spanV)}
function yP(p){return pad.t+ch*(1-(Math.log10(Math.max(p,minP*0.75))-lpMin)/lpSpan)}
var cs=getComputedStyle(document.documentElement);
var gridCol=cs.getPropertyValue("--hairline").trim()||"rgba(127,127,127,.14)";
var txtCol=cs.getPropertyValue("--text-secondary").trim()||"#848b99";
var orange="#f59e0b",gray="#848b99",green="#10b981";
// 1. Green horizontal bottom band (0.52 ~ 0.58 / <= 0.58) matching Looknode screenshot!
var y58=yV(0.58),yLow=pad.t+ch;
if(y58<yLow){
ctx.fillStyle="rgba(16,185,129,0.12)";
ctx.fillRect(pad.l,y58,cw,yLow-y58);
ctx.save();
ctx.setLineDash([4,4]);
ctx.strokeStyle="rgba(16,185,129,0.7)";
ctx.lineWidth=1.2;
ctx.beginPath();ctx.moveTo(pad.l,y58);ctx.lineTo(pad.l+cw,y58);ctx.stroke();
ctx.restore();
}
// 2. Grid + Left (0.4 ~ 1.0 orange) & Right (BTC log price gray) Y-axes
ctx.font="600 10px -apple-system,BlinkMacSystemFont,sans-serif";
ctx.strokeStyle=gridCol;ctx.lineWidth=1;
var steps=6;
for(var s=0;s<=steps;s++){
var ratio=s/steps,y=pad.t+ch*(1-ratio);
ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(pad.l+cw,y);ctx.stroke();
var vTick=minV+spanV*ratio;
ctx.fillStyle=orange;ctx.textAlign="right";
ctx.fillText(vTick.toFixed(1),pad.l-6,y+3);
var pTick=Math.pow(10,lpMin+lpSpan*ratio);
ctx.fillStyle=txtCol;ctx.textAlign="left";
ctx.fillText(fmtPriceAxis(pTick),pad.l+cw+6,y+3);
}
// 3. X-axis date ticks (non-overlapping)
ctx.fillStyle=txtCol;ctx.textAlign="center";
var lastX=-999,isShort=(S.range==="365");
for(var xi=0;xi<n;xi++){
var dd=rows[xi].d;
if(isShort?(dd.slice(8)!=="01"):(dd.slice(5)!=="01-01"))continue;
var xx=xOf(xi);
if(xx-lastX<42)continue;
lastX=xx;
ctx.fillText(isShort?dd.slice(2,7):dd.slice(0,4),xx,pad.t+ch+16);
}
// 4. Gray BTC Price curve (Min-Max envelope)
window.__sgStrokeEnvelope(ctx,n,cw,xOf,function(i){return rows[i].p>0?rows[i].p:null},yP);
ctx.strokeStyle=gray;ctx.lineWidth=1.2;ctx.globalAlpha=0.82;ctx.lineJoin="round";ctx.stroke();ctx.globalAlpha=1;
// 5. Orange LTH Percent In Profit curve (Min-Max envelope)
window.__sgStrokeEnvelope(ctx,n,cw,xOf,function(i){return rows[i].v},yV);
ctx.strokeStyle=orange;ctx.lineWidth=1.65;ctx.lineJoin="round";ctx.stroke();
// 6. Hover crosshair & dots
if(S.hover>=0&&rows[S.hover]){
var hr=rows[S.hover],hx=xOf(S.hover);
ctx.save();
ctx.strokeStyle="rgba(127,127,127,.48)";ctx.lineWidth=1;
ctx.beginPath();ctx.moveTo(hx,pad.t);ctx.lineTo(hx,pad.t+ch);ctx.stroke();
ctx.restore();
ctx.beginPath();ctx.arc(hx,yP(hr.p),4,0,Math.PI*2);ctx.fillStyle=gray;ctx.fill();
ctx.beginPath();ctx.arc(hx,yV(hr.v),4.5,0,Math.PI*2);ctx.fillStyle=hr.v<=0.58?green:orange;ctx.fill();
ctx.strokeStyle="#fff";ctx.lineWidth=1.4;ctx.stroke();
}
}
function updateTip(idx){
var tip=$("lppTip"),stage=$("lppStage");
if(!tip||!stage)return;
if(idx<0||!S.view[idx]){tip.classList.remove("show");return}
var r=S.view[idx],E=en(),isBot=r.v<=0.58;
tip.innerHTML=
'<div class="ws-tip-d">'+r.d+(isBot?(E?' · Deep Bottom':' · 熊底区'):'')+'</div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:#f59e0b"></i>In Profit:</span><b style="color:'+(isBot?'#10b981':'var(--text-primary)')+'">'+(r.v*100).toFixed(2)+'% ('+r.v.toFixed(4)+')</b></div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:#848b99"></i>'+(E?'Spot:':'现价：')+'</span><b>$'+Math.round(r.p).toLocaleString("en-US")+'</b></div>';
tip.classList.add("show");
var w=stage.offsetWidth,tw=tip.offsetWidth||195,relX=(S.view.length>1?(idx/(S.view.length-1)):0.5);
tip.style.left=(relX>0.55?"12px":Math.max(12,w-tw-12)+"px");
}
function refresh(force){
if(S.loading&&!force)return;
S.loading=true;
var seq=++S.req;
var rb=$("lppRefreshBtn");if(rb&&force){rb.disabled=true;rb.textContent=en()?"Syncing…":"更新中"}
if($("lppStatus"))$("lppStatus").textContent=en()?"Fetching Bitview LTH profit share…":"正在从 Bitview 拉取长期持有者盈利占比历史…";
fetchRaw(force).then(function(){
if(seq!==S.req)return;
S.loading=false;
if(rb){rb.disabled=false;rb.textContent=en()?"Sync":"更新"}
buildView();updateKpis();draw();updateTip(-1);
},function(){
if(seq!==S.req)return;
S.loading=false;
if(rb){rb.disabled=false;rb.textContent=en()?"Sync":"更新"}
if($("lppStatus"))$("lppStatus").textContent=en()?"Unavailable — tap Sync to retry":"暂不可用，请点按「更新」重试";
});
}
function bind(){
var sSeg=$("lppSmaSeg"),rSeg=$("lppRangeSeg"),fold=$("lthProfitPctFold"),cvs=$("lppCanvas"),rb=$("lppRefreshBtn");
if(sSeg)sSeg.querySelectorAll("button").forEach(function(b){
b.addEventListener("click",function(){
S.sma=parseInt(b.getAttribute("data-sma"),10)||0;
sSeg.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b)});
S.hover=-1;buildView();updateKpis();draw();updateTip(-1);
});
});
if(rSeg)rSeg.querySelectorAll("button").forEach(function(b){
b.addEventListener("click",function(){
S.range=b.getAttribute("data-r")||"all";
rSeg.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b)});
S.hover=-1;buildView();updateKpis();draw();updateTip(-1);
});
});
if(rb)rb.addEventListener("click",function(){refresh(true)});
var fsb=$("lppFsBtn"),fsc=$("lppFsClose"),stg=$("lppStage"),setFs=window.__sgMakeFs(stg,draw);
if(fsb)fsb.addEventListener("click",function(){setFs(true)});
if(fsc)fsc.addEventListener("click",function(){setFs(false)});
if(fold)fold.addEventListener("toggle",function(){
if(fold.open){
if(!S.raw.length)refresh(false);
else setTimeout(draw,30);
}else setFs(false);
});
SGChart.bindPointer(cvs,36,46,S,draw,updateTip);
SGChart.bindAutoRedraw(cvs,draw,updateKpis);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bind);
else bind();
})();

;/*EXT_SEP*/
(function(){
if(window.__sgPuellChartInit)return;
window.__sgPuellChartInit=true;
var S={sma:0,range:"all",raw:[],view:[],hover:-1,loading:false,req:0};
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function fmtUsdRev(v){
if(!(v>0))return "—";
if(v>=1e9)return "$"+(v/1e9).toFixed(2)+"B";
if(v>=1e6)return "$"+(v/1e6).toFixed(1)+"M";
if(v>=1e3)return "$"+(v/1e3).toFixed(0)+"K";
return "$"+Math.round(v);
}
function fmtPriceAxis(v){
if(v>=1e6)return "$"+(v/1e6).toFixed(1)+"M";
if(v>=1e3)return "$"+(v>=1e4?Math.round(v/1e3):(v/1e3).toFixed(1))+"K";
return "$"+Math.round(v);
}
function fetchRaw(force){
if(!force&&S.raw.length>300)return Promise.resolve(S.raw);
var url="https://bitview.space/api/series/bulk?index=day1&series=date,price,subsidy_sum_24h_usd,subsidy_sum_1y_usd&start=2012-01-01";
var pre=(force&&window.__sgNet&&typeof window.__sgNet.bust==="function")
?Promise.all([window.__sgNet.bust("subsidy_sum_24h_usd"),window.__sgNet.bust("subsidy_sum_1y_usd")])
:Promise.resolve();
return pre.then(function(){
var ctrl=typeof AbortController!=="undefined"?new AbortController():null;
var timer=ctrl?setTimeout(function(){try{ctrl.abort()}catch(e){}},16000):null;
return fetch(url,ctrl?{signal:ctrl.signal}:undefined).then(function(r){
if(timer)clearTimeout(timer);
if(!r.ok)throw new Error("HTTP "+r.status);
return r.json();
},function(err){if(timer)clearTimeout(timer);throw err});
}).then(function(arr){
if(!Array.isArray(arr)||arr.length<4)throw new Error("bad bitview");
var baseStart=typeof arr[0].start==="number"?arr[0].start:0;
var ds=arr[0].data||[];
function colVal(col,i){
if(!col||!Array.isArray(col.data))return null;
var st=typeof col.start==="number"?col.start:baseStart;
var j=i-(st-baseStart);
if(j<0||j>=col.data.length)return null;
var v=col.data[j];
return (typeof v==="number"&&isFinite(v))?v:null;
}
var out=[];
for(var i=0;i<ds.length;i++){
var d=ds[i],p=colVal(arr[1],i),s24=colVal(arr[2],i),s1y=colVal(arr[3],i);
if(typeof d==="string"&&p>0&&s24>0&&s1y>0){
var pm=s24/(s1y/365);
if(isFinite(pm)&&pm>0.05&&pm<30)out.push({d:d.slice(0,10),p:p,v:pm,rev:s24});
}
}
if(out.length<100)throw new Error("short puell");
S.raw=out;
return out;
});
}
function buildView(){
var raw=S.raw,n=raw.length,w=S.sma;
if(!n){S.view=[];return}
var arr=[];
if(w<=1){
for(var i=0;i<n;i++)arr.push({d:raw[i].d,p:raw[i].p,v:raw[i].v,rev:raw[i].rev});
}else{
var sum=0;
for(var j=0;j<n;j++){
sum+=raw[j].v;
if(j>=w)sum-=raw[j-w].v;
if(j>=w-1)arr.push({d:raw[j].d,p:raw[j].p,v:sum/w,rev:raw[j].rev});
}
}
if(S.range!=="all"){
var lim=parseInt(S.range,10);
if(arr.length>lim)arr=arr.slice(-lim);
}
S.view=arr;
}
function updateMeta(){
var E=en(),v=S.view;
if($("pmLegBot"))$("pmLegBot").textContent=E?"≤0.5 Bottom":"≤0.5 底部带";
if($("pmLegTop"))$("pmLegTop").textContent=E?"≥3.5 Top":"≥3.5 顶部带";
if($("pmFsBtn"))$("pmFsBtn").textContent=E?"Fullscreen":"全屏";
if($("pmFsClose"))$("pmFsClose").textContent=E?"Exit ✕":"退出全屏 ✕";
if($("pmRefreshBtn"))$("pmRefreshBtn").textContent=E?"Sync":"更新";
if($("pmSmaSeg"))$("pmSmaSeg").querySelectorAll("button").forEach(function(b){
var sv=b.getAttribute("data-sma");
b.textContent=E?(sv+"D"):(sv+"天");
});
if($("pmRangeSeg"))$("pmRangeSeg").querySelectorAll("button").forEach(function(b){
var rv=b.getAttribute("data-r");
b.textContent=E?({all:"All",1825:"5Y",1095:"3Y",365:"1Y"}[rv]||rv):({all:"全部",1825:"5年",1095:"3年",365:"1年"}[rv]||rv);
});
if(!v.length)return;
var last=v[v.length-1],first=v[0];
var stTxt=last.v<=0.5?(E?"Miner Capitulation":"矿工投降底区"):(last.v>=3.5?(E?"Overheated":"矿工过热顶区"):(last.v<1?(E?"Below 1Y Avg":"低于年均"):(E?"Above 1Y Avg":"高于年均")));
if(window.__sgChartSnap){window.__sgChartSnap.puell=last.v;try{document.dispatchEvent(new CustomEvent("sg:signal"))}catch(e){}}
if($("pmLatestVal"))$("pmLatestVal").textContent=(E?"Latest: ":"最新值：")+last.v.toFixed(2)+" · "+stTxt+(E?" · Daily rev ":" · 日收入 ")+fmtUsdRev(last.rev);
if($("pmStatus"))$("pmStatus").textContent=first.d+" ~ "+last.d+" · Bitview";
}
function draw(){
var cvs=$("pmCanvas"),stage=$("pmStage"),rows=S.view;
if(!cvs||!stage||!rows.length)return;
var w=cvs.clientWidth||stage.offsetWidth,h=cvs.clientHeight||stage.offsetHeight;
if(!w||!h)return;
var dpr=Math.min(2.5,window.devicePixelRatio||1);
cvs.width=Math.round(w*dpr);cvs.height=Math.round(h*dpr);
var ctx=cvs.getContext("2d");
ctx.setTransform(dpr,0,0,dpr,0,0);
ctx.clearRect(0,0,w,h);
var pad={l:38,r:46,t:14,b:24},cw=w-pad.l-pad.r,ch=h-pad.t-pad.b,n=rows.length;
var minV=0.25,maxV=4.5,minP=Infinity,maxP=0;
for(var i=0;i<n;i++){
if(rows[i].v<minV)minV=Math.max(0.15,rows[i].v*0.85);
if(rows[i].v>maxV)maxV=Math.min(12,rows[i].v*1.12);
if(rows[i].p<minP)minP=rows[i].p;
if(rows[i].p>maxP)maxP=rows[i].p;
}
if(!(minP<Infinity&&maxP>minP))return;
var lvMin=Math.log10(minV),lvMax=Math.log10(maxV),lvSpan=(lvMax-lvMin)||1;
var lpMin=Math.log10(minP*0.75),lpMax=Math.log10(maxP*1.35),lpSpan=(lpMax-lpMin)||1;
function xOf(i){return pad.l+(n>1?(cw*i/(n-1)):cw/2)}
function yV(v){return pad.t+ch*(1-(Math.log10(Math.max(v,minV))-lvMin)/lvSpan)}
function yP(p){return pad.t+ch*(1-(Math.log10(Math.max(p,minP*0.75))-lpMin)/lpSpan)}
var cs=getComputedStyle(document.documentElement);
var gridCol=cs.getPropertyValue("--hairline").trim()||"rgba(127,127,127,.14)";
var txtCol=cs.getPropertyValue("--text-secondary").trim()||"#848b99";
var orange="#f59e0b",gray="#848b99",green="#10b981",red="#ef4444";
// 1. Green <= 0.5 miner capitulation bottom band & Red >= 3.5 top band
var y05=yV(0.5),y35=yV(3.5),y10=yV(1.0);
if(y05<pad.t+ch){
ctx.fillStyle="rgba(16,185,129,0.12)";
ctx.fillRect(pad.l,y05,cw,pad.t+ch-y05);
ctx.save();ctx.setLineDash([4,4]);ctx.strokeStyle="rgba(16,185,129,0.7)";ctx.lineWidth=1.1;
ctx.beginPath();ctx.moveTo(pad.l,y05);ctx.lineTo(pad.l+cw,y05);ctx.stroke();ctx.restore();
}
if(y35>pad.t){
ctx.fillStyle="rgba(239,68,68,0.11)";
ctx.fillRect(pad.l,pad.t,cw,y35-pad.t);
ctx.save();ctx.setLineDash([4,4]);ctx.strokeStyle="rgba(239,68,68,0.65)";ctx.lineWidth=1.1;
ctx.beginPath();ctx.moveTo(pad.l,y35);ctx.lineTo(pad.l+cw,y35);ctx.stroke();ctx.restore();
}
if(y10>pad.t&&y10<pad.t+ch){
ctx.save();ctx.setLineDash([2,3]);ctx.strokeStyle="rgba(127,127,127,0.45)";ctx.lineWidth=1;
ctx.beginPath();ctx.moveTo(pad.l,y10);ctx.lineTo(pad.l+cw,y10);ctx.stroke();ctx.restore();
}
// 2. Grid + Left (log Puell) & Right (log BTC Price) Y-axes
ctx.font="600 10px -apple-system,BlinkMacSystemFont,sans-serif";
ctx.strokeStyle=gridCol;ctx.lineWidth=1;
for(var s=0;s<=4;s++){
var ratio=s/4,y=pad.t+ch*(1-ratio);
ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(pad.l+cw,y);ctx.stroke();
var vTick=Math.pow(10,lvMin+lvSpan*ratio);
ctx.fillStyle=orange;ctx.textAlign="right";
ctx.fillText(vTick>=10?vTick.toFixed(0):vTick.toFixed(vTick<1?2:1),pad.l-6,y+3);
var pTick=Math.pow(10,lpMin+lpSpan*ratio);
ctx.fillStyle=txtCol;ctx.textAlign="left";
ctx.fillText(fmtPriceAxis(pTick),pad.l+cw+6,y+3);
}
// 3. X-axis date ticks
ctx.fillStyle=txtCol;ctx.textAlign="center";
var lastX=-999,isShort=(S.range==="365");
for(var xi=0;xi<n;xi++){
var dd=rows[xi].d;
if(isShort?(dd.slice(8)!=="01"):(dd.slice(5)!=="01-01"))continue;
var xx=xOf(xi);if(xx-lastX<42)continue;lastX=xx;
ctx.fillText(isShort?dd.slice(2,7):dd.slice(0,4),xx,pad.t+ch+16);
}
// 4. Gray BTC Price curve (Min-Max envelope)
window.__sgStrokeEnvelope(ctx,n,cw,xOf,function(i){return rows[i].p>0?rows[i].p:null},yP);
ctx.strokeStyle=gray;ctx.lineWidth=1.2;ctx.globalAlpha=0.82;ctx.lineJoin="round";ctx.stroke();ctx.globalAlpha=1;
// 5. Orange Puell Multiple curve (Min-Max envelope)
window.__sgStrokeEnvelope(ctx,n,cw,xOf,function(i){return rows[i].v},yV);
ctx.strokeStyle=orange;ctx.lineWidth=1.65;ctx.lineJoin="round";ctx.stroke();
// 6. Hover crosshair & dots
if(S.hover>=0&&rows[S.hover]){
var hr=rows[S.hover],hx=xOf(S.hover);
ctx.save();ctx.strokeStyle="rgba(127,127,127,.48)";ctx.lineWidth=1;
ctx.beginPath();ctx.moveTo(hx,pad.t);ctx.lineTo(hx,pad.t+ch);ctx.stroke();ctx.restore();
ctx.beginPath();ctx.arc(hx,yP(hr.p),4,0,Math.PI*2);ctx.fillStyle=gray;ctx.fill();
var dc=hr.v<=0.5?green:(hr.v>=3.5?red:orange);
ctx.beginPath();ctx.arc(hx,yV(hr.v),4.5,0,Math.PI*2);ctx.fillStyle=dc;ctx.fill();
ctx.strokeStyle="#fff";ctx.lineWidth=1.4;ctx.stroke();
}
}
function updateTip(idx){
var tip=$("pmTip"),stage=$("pmStage");
if(!tip||!stage)return;
if(idx<0||!S.view[idx]){tip.classList.remove("show");return}
var r=S.view[idx],E=en();
var c=r.v<=0.5?"#10b981":(r.v>=3.5?"#ef4444":"var(--text-primary)");
tip.innerHTML=
'<div class="ws-tip-d">'+r.d+'</div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:#f59e0b"></i>Puell:</span><b style="color:'+c+'">'+r.v.toFixed(2)+'</b></div>'+
'<div class="ws-tip-row"><span>'+(E?'Daily Rev:':'矿工日收入:')+'</span><b>'+fmtUsdRev(r.rev)+'</b></div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:#848b99"></i>'+(E?'Spot:':'现价：')+'</span><b>$'+Math.round(r.p).toLocaleString("en-US")+'</b></div>';
tip.classList.add("show");
var w=stage.offsetWidth,tw=tip.offsetWidth||195,relX=(S.view.length>1?(idx/(S.view.length-1)):0.5);
tip.style.left=(relX>0.55?"12px":Math.max(12,w-tw-12)+"px");
}
function refresh(force){
if(S.loading&&!force)return;
S.loading=true;
var seq=++S.req;
var rb=$("pmRefreshBtn");if(rb&&force){rb.disabled=true;rb.textContent=en()?"Syncing…":"更新中"}
if($("pmStatus"))$("pmStatus").textContent=en()?"Fetching Bitview Puell Multiple history…":"正在从 Bitview 拉取矿工收入历史…";
fetchRaw(force).then(function(){
if(seq!==S.req)return;
S.loading=false;
if(rb){rb.disabled=false;rb.textContent=en()?"Sync":"更新"}
buildView();updateMeta();draw();updateTip(-1);
},function(){
if(seq!==S.req)return;
S.loading=false;
if(rb){rb.disabled=false;rb.textContent=en()?"Sync":"更新"}
if($("pmStatus"))$("pmStatus").textContent=en()?"Unavailable — tap Sync to retry":"暂不可用，请点按「更新」重试";
});
}
function bind(){
var sSeg=$("pmSmaSeg"),rSeg=$("pmRangeSeg"),cvs=$("pmCanvas"),rb=$("pmRefreshBtn"),fsb=$("pmFsBtn"),fsc=$("pmFsClose"),stg=$("pmStage");
var fold=stg&&stg.closest?stg.closest("details.module-fold"):null;
if(sSeg)sSeg.querySelectorAll("button").forEach(function(b){
b.addEventListener("click",function(){
S.sma=parseInt(b.getAttribute("data-sma"),10)||0;
sSeg.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b)});
S.hover=-1;buildView();updateMeta();draw();updateTip(-1);
});
});
if(rSeg)rSeg.querySelectorAll("button").forEach(function(b){
b.addEventListener("click",function(){
S.range=b.getAttribute("data-r")||"all";
rSeg.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b)});
S.hover=-1;buildView();updateMeta();draw();updateTip(-1);
});
});
if(rb)rb.addEventListener("click",function(){refresh(true)});
var setFs=window.__sgMakeFs(stg,draw);
if(fsb)fsb.addEventListener("click",function(){setFs(true)});
if(fsc)fsc.addEventListener("click",function(){setFs(false)});
if(fold)fold.addEventListener("toggle",function(){
if(fold.open){if(!S.raw.length)refresh(false);else setTimeout(draw,40)}
else setFs(false);
});
if("IntersectionObserver" in window&&stg){
var io=new IntersectionObserver(function(es){
if(es.some(function(x){return x.isIntersecting})&&(!fold||fold.open)){io.disconnect();if(!S.raw.length)refresh(false)}
},{rootMargin:"240px 0px"});
io.observe(stg);
}
SGChart.bindPointer(cvs,38,46,S,draw,updateTip);
SGChart.bindAutoRedraw(cvs,draw,updateMeta);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bind);
else bind();
})();

;/*EXT_SEP*/
(function(){
if(window.__sgAccumFlowInit)return;
window.__sgAccumFlowInit=true;
var SRC_CFG={
immobile:{th:40000,thLbl:"40K",zh:"锁定筹码",en:"Immobile",srcZh:"Bitview 日线（非活跃锁定筹码 immobile_supply 30 日差值）",srcEn:"Bitview daily (immobile_supply 30D change)"},
lth:{th:150000,thLbl:"150K",zh:"LTH 净变",en:"LTH Net",srcZh:"Bitview 日线（长期持有者 lth_supply_delta_1m）",srcEn:"Bitview daily (lth_supply_delta_1m)"},
illiquid:{th:100000,thLbl:"100K",zh:"非流动性",en:"Illiquid",srcZh:"BGeometrics 日线（非流动性供应量 illiquidSupply 30 日差值）",srcEn:"BGeometrics daily (illiquidSupply 30D change)"}
};
var ILLIQ_LS_KEY="sg_illiquid_bg_v1",ILLIQ_LS_TTL=12*3600*1000;
var S={src:"immobile",range:"1095",bvRows:[],illiqRows:[],view:[],hover:-1,loading:false,req:0};
function $(id){return document.getElementById(id)}
function en(){return window.BTC_LANG==="en"}
function fmtBtcShort(v){
if(v==null||!isFinite(v))return "—";
var sign=v>0?"+":(v<0?"−":""),a=Math.abs(v);
if(a>=1e6)return sign+(a/1e6).toFixed(2)+"M";
if(a>=1e3)return sign+(a/1e3).toFixed(1)+"K";
return sign+Math.round(a);
}
function fmtBtcK(v){
if(v==null||!isFinite(v))return "—";
return fmtBtcShort(v)+" BTC";
}
function fmtAxisK(v){
if(Math.abs(v)<1)return "0";
var sign=v>0?"+":"−",a=Math.abs(v);
if(a>=1e6)return sign+(a/1e6).toFixed(1)+"M";
if(a>=1e3)return sign+Math.round(a/1e3)+"K";
return sign+Math.round(a);
}
function fmtPriceAxis(v){
if(v>=1e6)return "$"+(v/1e6).toFixed(1)+"M";
if(v>=1e3)return "$"+Math.round(v/1e3)+"k";
return "$"+Math.round(v);
}
function bucketColor(v,th,dark){
if(v>=th)return dark?"#059669":"#065f46";
if(v>=0)return dark?"#34d399":"#6ee7b7";
if(v>-th)return dark?"#f87171":"#fca5a5";
return dark?"#dc2626":"#b91c1c";
}
function bucketInfo(v,th,E,src){
var isIll=src==="illiquid";
if(v>=th)return {t:isIll?(E?"Strong Absorption":"强力承接"):(E?"Strong Locking":"强力沉淀"),c:"#059669",dot:"bot"};
if(v>=0)return {t:isIll?(E?"Mild Absorption":"温和承接"):(E?"Mild Locking":"温和沉淀"),c:"#10b981",dot:""};
if(v>-th)return {t:isIll?(E?"Mild Outflow":"温和流出"):(E?"Mild Aging Out":"温和松动"),c:"#f87171",dot:""};
return {t:isIll?(E?"Heavy Outflow":"显著流出"):(E?"Heavy Aging Out":"老币松动"),c:"#dc2626",dot:"top"};
}
function latestValid(arr,key){
for(var i=arr.length-1;i>=0;i--){
var val=key?arr[i][key]:arr[i].v;
if(val!=null&&isFinite(val))return {d:arr[i].d,v:val};
}
return null;
}
function updateSync(curPct){
var box=$("afSyncBox"),badge=$("afSyncBadge"),meta=$("afSyncMeta"),txt=$("afSyncTxt"),note=$("afSyncNote");
if(!box||!badge||!txt)return;
var imm=latestValid(S.bvRows,"imm"),lth=latestValid(S.bvRows,"lth"),ill=latestValid(S.illiqRows,"v");
if(!imm&&!lth&&!ill){box.classList.remove("show");return}
var E=en();
var ageOut=(imm&&imm.v<0)&&(lth&&lth.v<0);
var ageIn=(imm&&imm.v>0)&&(lth&&lth.v>0);
var cls="is-mix",bTxt="",body="";
if(ill){
if(ageIn&&ill.v>0){
cls="is-in";
bTxt=E?"All 3 Aligned · Accumulating":"三口径一致 · 明确吸筹";
body=E?"Coin-age metrics and cold-wallet supply are both rising in sync.":"老币持续沉淀且冷钱包净承接，筹码锁定形成共振。";
}else if(ageOut&&ill.v<0){
cls="is-out";
bTxt=E?"All 3 Aligned · Distributing":"三口径一致 · 明确派发";
body=E?"Both coin-age and illiquid wallets are seeing net outflows together.":"老币松动且冷钱包同步流出，抛压共振偏向派发。";
}else if(ageOut&&ill.v>0){
cls="is-rot";
bTxt=E?"Divergent · Heavy Handover":"三口径分化 · 筹码剧烈换手";
body=E?("Older coins moved (Immobile "+fmtBtcShort(imm.v)+", LTH "+fmtBtcShort(lth.v)+") while illiquid wallets absorbed "+fmtBtcShort(ill.v)+" — typical of major handover or custody consolidation."):("老币松动（锁定 "+fmtBtcShort(imm.v)+" / LTH "+fmtBtcShort(lth.v)+"），但冷钱包强承接（非流动性 "+fmtBtcShort(ill.v)+"），偏向大额换手或托管归集，并非单边抛售。");
}else if(ageIn&&ill.v<0){
cls="is-mix";
bTxt=E?"Divergent · Mixed Flow":"三口径分化 · 结构切换";
body=E?"Coin-age remains locked while illiquid entities saw net outflows — watch large wallet rebalancing.":"币龄指标延续沉淀，但部分低频地址出现净流出，留意大户或冷钱包调仓。";
}else{
cls="is-mix";
bTxt=E?"Mixed · Neutral":"三口径分化 · 中性观察";
body=E?"Coin-age and illiquid supply are not fully aligned; check individual series below.":"币龄与冷钱包口径方向未完全一致，建议结合各口径走势与分位综合判断。";
}
if(meta)meta.textContent=(E?"Imm ":"锁定 ")+(imm?fmtBtcShort(imm.v):"—")+" · LTH "+(lth?fmtBtcShort(lth.v):"—")+" · "+(E?"Illiq ":"非流动 ")+fmtBtcShort(ill.v);
}else{
if(ageIn){
cls="is-in";
bTxt=E?"Coin-Age Aligned · Locking":"币龄双口径 · 同步沉淀";
body=E?"Immobile and LTH supply are both rising (loading illiquid wallet data…).":"锁定筹码与 LTH 净变同步转正，正在补全非流动性冷钱包口径…";
}else if(ageOut){
cls="is-out";
bTxt=E?"Coin-Age Aligned · Aging Out":"币龄双口径 · 老币松动";
body=E?"Immobile and LTH supply are both negative (loading illiquid wallet data…).":"锁定筹码与 LTH 净变同步转负，正在补全非流动性冷钱包口径…";
}else{
cls="is-mix";
bTxt=E?"Coin-Age Mixed":"币龄口径分化";
body=E?"Immobile and LTH supply diverge; loading illiquid wallet data…":"锁定筹码与 LTH 净变方向分化，正在补全非流动性冷钱包口径…";
}
if(meta)meta.textContent=(E?"Imm ":"锁定 ")+(imm?fmtBtcShort(imm.v):"—")+" · LTH "+(lth?fmtBtcShort(lth.v):"—");
}
box.className="af-sync show "+cls;
badge.textContent=bTxt;
txt.textContent=body;
if(note){
if(S.src==="illiquid"&&typeof curPct==="number"&&curPct>=95){
note.textContent=E?("Note: At P"+curPct+" extreme high; newly created cold or custody wallets can amplify short-term spikes."):("注：当前处于 P"+curPct+" 极端高位，新冷钱包或托管地址入账可能放大短期增幅。");
note.style.display="block";
}else{
note.style.display="none";
}
}
}
function fetchBitview(force){
if(!force&&S.bvRows.length)return Promise.resolve(S.bvRows);
var url="https://bitview.space/api/series/bulk?index=day1&series=date,price,immobile_supply,lth_supply_delta_1m&start=2015-01-01";
return fetch(url,force?{cache:"reload"}:undefined).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(arr){
if(!Array.isArray(arr)||arr.length<4)throw 0;
var dCol=arr[0],pCol=arr[1],iCol=arr[2],lCol=arr[3];
var dates=(dCol&&dCol.data)||[];
var dOff=(dCol&&typeof dCol.start==="number")?dCol.start:0;
var pOff=(pCol&&typeof pCol.start==="number")?pCol.start:dOff;
var iOff=(iCol&&typeof iCol.start==="number")?iCol.start:dOff;
var lOff=(lCol&&typeof lCol.start==="number")?lCol.start:dOff;
var pArr=(pCol&&pCol.data)||[],iArr=(iCol&&iCol.data)||[],lArr=(lCol&&lCol.data)||[];
var out=[],immHist=[];
for(var i=0;i<dates.length;i++){
var abs=dOff+i;
var p=pArr[abs-pOff],im=iArr[abs-iOff],ld=lArr[abs-lOff];
if(!dates[i]||!(typeof p==="number"&&p>0))continue;
var imVal=(typeof im==="number"&&isFinite(im))?im:null;
immHist.push(imVal);
var imDelta=null;
if(imVal!=null&&immHist.length>30&&immHist[immHist.length-31]!=null){
imDelta=imVal-immHist[immHist.length-31];
}
out.push({
d:String(dates[i]).slice(0,10),
p:p,
imm:imDelta,
lth:(typeof ld==="number"&&isFinite(ld))?ld:null
});
}
if(out.length<60)throw 0;
S.bvRows=out;
return out;
});
}
function fetchIlliquid(force){
if(!force&&S.illiqRows.length)return Promise.resolve(S.illiqRows);
function parsePairs(pairs){
var priceMap={};
S.bvRows.forEach(function(r){priceMap[r.d]=r.p});
var out=[];
for(var i=30;i<pairs.length;i++){
var d=pairs[i][0],v=pairs[i][1],prev=pairs[i-30][1];
var p=priceMap[d];
if(d&&typeof v==="number"&&typeof prev==="number"&&p>0){
out.push({d:d,p:p,v:v-prev});
}
}
if(out.length<30)throw 0;
S.illiqRows=out;
return out;
}
function tryStatic(){
return fetch("./data/illiquid.json",force?{cache:"reload"}:undefined).then(function(r){
if(!r.ok||(r.headers.get("content-type")||"").toLowerCase().indexOf("text/html")>=0)throw 0;
return r.json();
}).then(function(j){
if(!j||j.v!==1||!Array.isArray(j.rows)||j.rows.length<60)throw 0;
return parsePairs(j.rows);
});
}
function tryDirect(){
if(!force){
try{
var c=JSON.parse(localStorage.getItem(ILLIQ_LS_KEY)||"null");
if(c&&c.ts&&Date.now()-c.ts<ILLIQ_LS_TTL&&Array.isArray(c.rows)&&c.rows.length>=60){
return Promise.resolve(parsePairs(c.rows));
}
}catch(e){}
}
return fetch("https://bitcoin-data.com/v1/illiquid-supply").then(function(r){
if(!r.ok)throw 0;
return r.json();
}).then(function(arr){
if(!Array.isArray(arr)||arr.length<60)throw 0;
var pairs=[];
for(var i=0;i<arr.length;i++){
var it=arr[i];
if(it&&it.d&&it.illiquidSupply!=null){
var fv=parseFloat(it.illiquidSupply);
if(isFinite(fv)&&fv>0)pairs.push([String(it.d).slice(0,10),fv]);
}
}
pairs.sort(function(a,b){return a[0]<b[0]?-1:(a[0]>b[0]?1:0)});
try{localStorage.setItem(ILLIQ_LS_KEY,JSON.stringify({ts:Date.now(),rows:pairs}))}catch(e){}
return parsePairs(pairs);
});
}
return fetchBitview(false).then(function(){
return tryStatic().catch(tryDirect);
});
}
function buildView(){
var srcList=[];
if(S.src==="illiquid"){
srcList=S.illiqRows;
}else{
var k=S.src==="lth"?"lth":"imm";
for(var i=0;i<S.bvRows.length;i++){
var r=S.bvRows[i];
if(r[k]!=null&&isFinite(r[k]))srcList.push({d:r.d,p:r.p,v:r[k]});
}
}
var n=S.range==="all"?srcList.length:(parseInt(S.range,10)||1095);
S.view=srcList.length>n?srcList.slice(srcList.length-n):srcList.slice();
}
function updateMeta(){
var E=en(),cfg=SRC_CFG[S.src]||SRC_CFG.immobile;
if($("afNowL"))$("afNowL").textContent=E?"30D Net (BTC)":"30 日净变动 (BTC)";
if($("afZoneL"))$("afZoneL").textContent=E?"Flow Regime":"当前区间";
if($("afRankL"))$("afRankL").textContent=E?"Range Percentile":"历史位置";
if($("afLegStrongIn"))$("afLegStrongIn").textContent=(E?"Inflow >":"净流入 >")+cfg.thLbl;
if($("afLegIn"))$("afLegIn").textContent=E?"Inflow":"净流入";
if($("afLegOut"))$("afLegOut").textContent=E?"Outflow":"净流出";
if($("afLegStrongOut"))$("afLegStrongOut").textContent=(E?"Outflow >":"净流出 >")+cfg.thLbl;
if($("afFsBtn"))$("afFsBtn").textContent=E?"Fullscreen":"全屏";
if($("afFsClose"))$("afFsClose").textContent=E?"Exit ✕":"退出全屏 ✕";
if($("afRefreshBtn"))$("afRefreshBtn").textContent=E?"Sync":"更新";
var sSeg=$("afSrcSeg");
if(sSeg)sSeg.querySelectorAll("button").forEach(function(b){
var k=b.getAttribute("data-src");
if(SRC_CFG[k])b.textContent=E?SRC_CFG[k].en:SRC_CFG[k].zh;
});
var rSeg=$("afRangeSeg");
if(rSeg)rSeg.querySelectorAll("button").forEach(function(b){
var r=b.getAttribute("data-r");
b.textContent=E?({all:"All","1825":"5Y","1095":"3Y","365":"1Y"}[r]||r):({all:"全部","1825":"5年","1095":"3年","365":"1年"}[r]||r);
});
if($("afStatus"))$("afStatus").textContent=(E?"Source: ":"数据：")+(E?cfg.srcEn:cfg.srcZh);
if(!S.view.length){updateSync();return}
var last=S.view[S.view.length-1],bi=bucketInfo(last.v,cfg.th,E,S.src);
var below=0;
for(var i=0;i<S.view.length;i++){if(S.view[i].v<=last.v)below++}
var pct=Math.round((below/S.view.length)*100);
if($("afNowV")){$("afNowV").textContent=fmtBtcShort(last.v);$("afNowV").style.color=bi.c}
if($("afNowS"))$("afNowS").textContent=last.d;
if($("afZoneV")){$("afZoneV").textContent=bi.t;$("afZoneV").style.color=bi.c}
if($("afZoneS"))$("afZoneS").textContent=(S.src==="illiquid")?(E?"Cold-wallet flow":"看冷钱包承接"):(E?"Coin-age (incl. handover)":"看币龄（含换手）");
updateSync(pct);
if($("afRankV"))$("afRankV").textContent="P"+pct;
if($("afRankS"))$("afRankS").textContent=E?("Higher than "+pct+"% days"):("高于区间 "+pct+"% 交易日");
if($("afLatestVal"))$("afLatestVal").textContent=(E?"Latest ":"最新 ")+last.d+" · "+fmtBtcK(last.v)+" ("+bi.t+")";
var live=document.querySelector('[data-fold-live="accumFlow"]');
if(live){
live.textContent=(E?(cfg.en+" 30D "):cfg.zh+" 30D ")+fmtBtcK(last.v)+" · "+bi.t;
live.classList.add("live");
}
var sumB=document.querySelector('#accumFlowFold > summary b');
if(sumB){
var dot=sumB.querySelector(".fold-sig-dot");
if(!dot){dot=document.createElement("i");dot.className="fold-sig-dot";sumB.insertBefore(dot,sumB.firstChild)}
dot.className="fold-sig-dot"+(bi.dot?(" "+bi.dot):"");
}
}
function draw(){
var cvs=$("afCanvas");
if(!cvs||!S.view.length)return;
var W=cvs.clientWidth||cvs.offsetWidth,H=cvs.clientHeight||cvs.offsetHeight;
if(W<40||H<80)return;
var dpr=Math.min(window.devicePixelRatio||1,2);
cvs.width=Math.round(W*dpr);cvs.height=Math.round(H*dpr);
var ctx=cvs.getContext("2d");
ctx.setTransform(dpr,0,0,dpr,0,0);
ctx.clearRect(0,0,W,H);
var dark=document.documentElement.dataset.theme==="dark";
var gridCol=dark?"rgba(255,255,255,.07)":"rgba(15,23,42,.07)";
var axisCol=dark?"rgba(255,255,255,.48)":"rgba(15,23,42,.52)";
var zeroCol=dark?"rgba(255,255,255,.22)":"rgba(15,23,42,.22)";
var cfg=SRC_CFG[S.src]||SRC_CFG.immobile;
var padL=48,padR=14,padT=14,padB=22,gap=16;
var cw=W-padL-padR,totalH=H-padT-padB-gap;
var topH=Math.round(totalH*0.62),botH=totalH-topH;
var topY0=padT,botY0=padT+topH+gap;
var minP=Infinity,maxP=-Infinity,maxAbs=cfg.th*1.15;
for(var i=0;i<S.view.length;i++){
var r=S.view[i];
if(r.p<minP)minP=r.p;
if(r.p>maxP)maxP=r.p;
var av=Math.abs(r.v);
if(av>maxAbs)maxAbs=av;
}
var logMin=Math.log(Math.max(1,minP*0.88)),logMax=Math.log(Math.max(2,maxP*1.12));
var yMax=maxAbs*1.14;
var n=S.view.length;
function xAt(i){return padL+(n>1?(i/(n-1))*cw:cw*0.5)}
function yPrice(p){return topY0+topH-((Math.log(Math.max(1,p))-logMin)/(logMax-logMin))*topH}
function yFlow(v){return botY0+botH*0.5-(v/yMax)*(botH*0.48)}
// 1. Top panel grid (log price ticks)
ctx.font="10px -apple-system,BlinkMacSystemFont,sans-serif";
ctx.textAlign="right";ctx.textBaseline="middle";
var cands=[500,1000,2000,3000,5000,7000,10000,15000,20000,30000,50000,70000,100000,150000,200000,300000];
var lastLabelY=9999;
cands.forEach(function(tk){
if(tk<minP*0.9||tk>maxP*1.08)return;
var y=yPrice(tk);
if(Math.abs(y-lastLabelY)<20)return;
lastLabelY=y;
ctx.strokeStyle=gridCol;ctx.lineWidth=1;
ctx.beginPath();ctx.moveTo(padL,y);ctx.lineTo(padL+cw,y);ctx.stroke();
ctx.fillStyle=axisCol;ctx.fillText(fmtPriceAxis(tk),padL-6,y);
});
// 2. Top panel: BTC Price line colored by 30D net flow (pixel decimation if dense)
var step=Math.max(1,Math.floor(n/Math.max(260,cw*1.4)));
ctx.lineWidth=1.8;ctx.lineJoin="round";ctx.lineCap="round";
for(var i=step;i<n;i+=step){
var prev=S.view[i-step],cur=S.view[i];
ctx.strokeStyle=bucketColor(cur.v,cfg.th,dark);
ctx.beginPath();
ctx.moveTo(xAt(i-step),yPrice(prev.p));
ctx.lineTo(xAt(i),yPrice(cur.p));
ctx.stroke();
}
if((n-1)%step!==0&&n>1){
var p0=S.view[n-1-((n-1)%step)],p1=S.view[n-1];
ctx.strokeStyle=bucketColor(p1.v,cfg.th,dark);
ctx.beginPath();
ctx.moveTo(xAt(n-1-((n-1)%step)),yPrice(p0.p));
ctx.lineTo(xAt(n-1),yPrice(p1.p));
ctx.stroke();
}
// 3. Bottom panel: 30D change zero-axis area chart
var y0=yFlow(0);
// Horizontal grid for +half, 0, -half
var niceTick=Math.pow(10,Math.floor(Math.log10(yMax*0.65)));
var tStep=niceTick;
if(yMax*0.65/niceTick>=5)tStep=niceTick*5;
else if(yMax*0.65/niceTick>=2)tStep=niceTick*2;
[tStep,0,-tStep].forEach(function(tk){
var y=yFlow(tk);
if(y<botY0-2||y>botY0+botH+2)return;
ctx.strokeStyle=tk===0?zeroCol:gridCol;ctx.lineWidth=1;
ctx.beginPath();ctx.moveTo(padL,y);ctx.lineTo(padL+cw,y);ctx.stroke();
ctx.fillStyle=axisCol;ctx.fillText(fmtAxisK(tk),padL-6,y);
});
// Positive (green) & negative (red) clipped area fills
function fillSide(isPos){
ctx.save();
ctx.beginPath();
if(isPos)ctx.rect(padL,botY0,cw,y0-botY0);
else ctx.rect(padL,y0,cw,botY0+botH-y0);
ctx.clip();
ctx.beginPath();
ctx.moveTo(xAt(0),y0);
for(var i=0;i<n;i+=step)ctx.lineTo(xAt(i),yFlow(S.view[i].v));
if((n-1)%step!==0)ctx.lineTo(xAt(n-1),yFlow(S.view[n-1].v));
ctx.lineTo(xAt(n-1),y0);
ctx.closePath();
ctx.fillStyle=isPos?(dark?"rgba(16,185,129,.32)":"rgba(16,185,129,.26)"):(dark?"rgba(239,68,68,.32)":"rgba(220,38,38,.24)");
ctx.fill();
ctx.beginPath();
for(var i=0;i<n;i+=step){
var x=xAt(i),y=yFlow(S.view[i].v);
if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
}
if((n-1)%step!==0)ctx.lineTo(xAt(n-1),yFlow(S.view[n-1].v));
ctx.strokeStyle=isPos?(dark?"#10b981":"#047857"):(dark?"#ef4444":"#b91c1c");
ctx.lineWidth=1.2;ctx.stroke();
ctx.restore();
}
fillSide(true);
fillSide(false);
// Latest value badge on right end of bottom panel
var last=S.view[n-1],lx=xAt(n-1),ly=yFlow(last.v);
ctx.beginPath();ctx.arc(lx,ly,3,0,Math.PI*2);
ctx.fillStyle=last.v>=0?"#059669":"#dc2626";ctx.fill();
var tag=fmtBtcK(last.v);
ctx.font="600 10px -apple-system,BlinkMacSystemFont,sans-serif";
var tw=ctx.measureText(tag).width+10;
var bx=Math.max(padL+4,Math.min(padL+cw-tw-2,lx-tw-6));
var by=Math.max(botY0+2,Math.min(botY0+botH-18,ly-8));
ctx.fillStyle=dark?"rgba(15,23,42,.86)":"rgba(255,255,255,.9)";
ctx.strokeStyle=last.v>=0?"rgba(16,185,129,.55)":"rgba(220,38,38,.55)";
ctx.lineWidth=1;
ctx.beginPath();ctx.roundRect?ctx.roundRect(bx,by,tw,16,5):ctx.rect(bx,by,tw,16);ctx.fill();ctx.stroke();
ctx.fillStyle=last.v>=0?(dark?"#34d399":"#065f46"):(dark?"#f87171":"#b91c1c");
ctx.textAlign="center";ctx.textBaseline="middle";
ctx.fillText(tag,bx+tw/2,by+8.5);
// 4. Shared X-axis date ticks
ctx.font="10px -apple-system,BlinkMacSystemFont,sans-serif";
ctx.fillStyle=axisCol;ctx.textAlign="center";ctx.textBaseline="top";
var xCount=W<420?4:6;
for(var k=0;k<xCount;k++){
var idx=Math.round((k/(xCount-1))*(n-1));
var ds=S.view[idx].d;
var lbl=(S.range==="365")?ds.slice(2,7):ds.slice(0,7);
var xx=xAt(idx);
if(k===0)xx=Math.max(xx,padL+20);
if(k===xCount-1)xx=Math.min(xx,padL+cw-20);
ctx.fillText(lbl,xx,botY0+botH+6);
}
// 5. Crosshair on hover
if(S.hover>=0&&S.hover<n){
var hr=S.view[S.hover],hx=xAt(S.hover);
ctx.save();
ctx.strokeStyle=dark?"rgba(255,255,255,.32)":"rgba(15,23,42,.28)";
ctx.lineWidth=1;ctx.setLineDash([3,3]);
ctx.beginPath();ctx.moveTo(hx,topY0);ctx.lineTo(hx,botY0+botH);ctx.stroke();
ctx.restore();
ctx.beginPath();ctx.arc(hx,yPrice(hr.p),4.5,0,Math.PI*2);
ctx.fillStyle=bucketColor(hr.v,cfg.th,dark);ctx.fill();
ctx.strokeStyle="#fff";ctx.lineWidth=1.4;ctx.stroke();
ctx.beginPath();ctx.arc(hx,yFlow(hr.v),4,0,Math.PI*2);
ctx.fillStyle=hr.v>=0?"#10b981":"#ef4444";ctx.fill();
ctx.strokeStyle="#fff";ctx.lineWidth=1.4;ctx.stroke();
}
}
function updateTip(idx){
var tip=$("afTip"),stage=$("afStage");
if(!tip||!stage)return;
if(idx<0||!S.view[idx]){tip.classList.remove("show");return}
var r=S.view[idx],E=en(),cfg=SRC_CFG[S.src]||SRC_CFG.immobile,bi=bucketInfo(r.v,cfg.th,E,S.src);
tip.innerHTML=
'<div class="ws-tip-d">'+r.d+' · '+bi.t+'</div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:'+bi.c+'"></i>'+(E?'30D Change:':'30日净变动:')+'</span><b style="color:'+bi.c+'">'+fmtBtcK(r.v)+'</b></div>'+
'<div class="ws-tip-row"><span><i class="ws-dot" style="background:#848b99"></i>BTC Price:</span><b>$'+Math.round(r.p).toLocaleString("en-US")+'</b></div>';
tip.classList.add("show");
var w=stage.offsetWidth,relX=(S.view.length>1?(idx/(S.view.length-1)):0.5);
tip.style.left=(relX>0.55?"12px":Math.max(12,w-215)+"px");
}
function refresh(force){
if(S.loading)return;
S.loading=true;
var seq=++S.req;
if($("afStatus"))$("afStatus").textContent=en()?"Fetching 30D accumulation flow…":"正在拉取 30 日屯币净流入数据…";
var job=(S.src==="illiquid")?fetchIlliquid(force):fetchBitview(force);
job.then(function(){
if(seq!==S.req)return;
S.loading=false;
buildView();updateMeta();draw();updateTip(-1);
if(S.src!=="illiquid"&&!S.illiqRows.length){
fetchIlliquid(false).then(function(){updateMeta()},function(){});
}
},function(){
if(seq!==S.req)return;
S.loading=false;
if($("afStatus"))$("afStatus").textContent=en()?"Data source timeout — tap Sync or switch metric":"数据源暂时不可用，请点按更新或切换口径";
});
}
function bind(){
var sSeg=$("afSrcSeg"),rSeg=$("afRangeSeg"),fold=$("accumFlowFold"),cvs=$("afCanvas"),rb=$("afRefreshBtn");
var fsb=$("afFsBtn"),fsc=$("afFsClose"),stg=$("afStage");
var setFs=window.__sgMakeFs?window.__sgMakeFs(stg,draw):function(on){if(stg)stg.classList.toggle("is-fs",!!on);setTimeout(draw,40)};
if(fsb)fsb.addEventListener("click",function(){setFs(true)});
if(fsc)fsc.addEventListener("click",function(){setFs(false)});
if(sSeg)sSeg.querySelectorAll("button").forEach(function(b){
b.addEventListener("click",function(){
var ns=b.getAttribute("data-src")||"immobile";
if(ns===S.src&&S.view.length)return;
S.src=ns;S.hover=-1;
sSeg.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b)});
if((ns==="illiquid"&&!S.illiqRows.length)||(ns!=="illiquid"&&!S.bvRows.length)){
refresh(false);
}else{
buildView();updateMeta();draw();updateTip(-1);
}
});
});
if(rSeg)rSeg.querySelectorAll("button").forEach(function(b){
b.addEventListener("click",function(){
S.range=b.getAttribute("data-r")||"1095";S.hover=-1;
rSeg.querySelectorAll("button").forEach(function(x){x.classList.toggle("active",x===b)});
buildView();updateMeta();draw();updateTip(-1);
});
});
if(rb)rb.addEventListener("click",function(){refresh(true)});
if(fold)fold.addEventListener("toggle",function(){
if(fold.open){
if(!S.bvRows.length)refresh(false);
else setTimeout(draw,30);
}else{
setFs(false);
}
});
SGChart.bindPointer(cvs,48,14,S,draw,updateTip);
SGChart.bindAutoRedraw(cvs,draw,updateMeta);
updateMeta();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bind);
else bind();
})();

;/*EXT_SEP*/
(function(){
"use strict";
if(window.__sgPsilInvInit)return;
window.__sgPsilInvInit=true;
var URPD_URL="https://bitview.space/api/urpd/lth?agg=lin200";
var CACHE_KEY="btc_lth_urpd_inv_v1",TTL=6*3600*1000;
var TARGETS=[
{p:49,tag:"",tagEn:"",ath:false},
{p:50,tag:"",tagEn:"",ath:false},
{p:51,tag:"",tagEn:"",ath:false},
{p:52,tag:"",tagEn:"",ath:false},
{p:52.8,tag:"历史极值",tagEn:"Historical ATH",ath:true},
{p:55,tag:"压力测试",tagEn:"Stress test",ath:false},
{p:60,tag:"压力测试",tagEn:"Extreme stress",ath:false}
];
var state={data:null,loading:false,err:false};
function $(id){return document.getElementById(id)}
function E(){return window.BTC_LANG==="en"}
function normalizeBuckets(j){
if(!j||!j.buckets)return null;
var b=j.buckets,out=[];
if(Array.isArray(b)){
for(var i=0;i<b.length;i++){
var r=b[i],lo=+r.price_floor,s=+r.supply;
if(!isFinite(lo)||!isFinite(s)||s<0)continue;
var hi=isFinite(+r.price_ceil)&&+r.price_ceil>lo?+r.price_ceil:(i+1<b.length&&isFinite(+b[i+1].price_floor)?+b[i+1].price_floor:lo+200);
out.push({lo:lo,hi:hi,s:s});
}
}else if(Array.isArray(b.price)&&Array.isArray(b.supply)){
var n=Math.min(b.price.length,b.supply.length);
for(var k=0;k<n;k++){
var lo2=+b.price[k],s2=+b.supply[k];
if(!isFinite(lo2)||!isFinite(s2)||s2<0)continue;
var step=k+1<n&&isFinite(+b.price[k+1])&&+b.price[k+1]>lo2?(+b.price[k+1]-lo2):200;
out.push({lo:lo2,hi:lo2+step,s:s2});
}
}
if(out.length<10)return null;
out.sort(function(a,b2){return a.lo-b2.lo});
var total=0;for(var m=0;m<out.length;m++)total+=out[m].s;
if(!(total>0))return null;
return {buckets:out,total:total,close:+j.close||0,date:String(j.date||"").slice(0,10)};
}
function psilAtPrice(model,P){
if(!model||!(P>=0))return null;
var loss=0,bs=model.buckets;
for(var i=0;i<bs.length;i++){
var b=bs[i];
if(b.lo>=P)loss+=b.s;
else if(b.hi>P&&b.hi>b.lo)loss+=b.s*((b.hi-P)/(b.hi-b.lo));
}
return (loss/model.total)*100;
}
function invertPsilPrice(model,targetPct){
if(!model||!isFinite(targetPct)||targetPct<=0||targetPct>=100)return null;
var targetLoss=(targetPct/100)*model.total,cum=0,bs=model.buckets;
for(var i=bs.length-1;i>=0;i--){
var b=bs[i];
if(cum+b.s>=targetLoss){
var need=targetLoss-cum,frac=b.s>0?(need/b.s):0;
var p=b.hi-frac*(b.hi-b.lo);
return Math.max(0,p);
}
cum+=b.s;
}
return 0;
}
window.__sgPsilInvMath={normalizeBuckets:normalizeBuckets,psilAtPrice:psilAtPrice,invertPsilPrice:invertPsilPrice};
function fmtUsd(v){return isFinite(v)&&v>0?"$"+Math.round(v).toLocaleString("en-US"):"--"}
function fmtPctDiff(p,ref){
if(!(p>0)||!(ref>0))return "--";
var d=(p/ref-1)*100;
return (d>=0?"+":"−")+Math.abs(d).toFixed(1)+"%";
}
function liveSpot(model){
if(typeof S==="object"&&S&&isFinite(+S.price)&&+S.price>0)return +S.price;
return model&&model.close>0?model.close:0;
}
function officialPsil(){
try{
if(window.__TBD&&window.__TBD.ind&&window.__TBD.ind.psil&&isFinite(+window.__TBD.ind.psil.v))return +window.__TBD.ind.psil.v;
var el=$("phNow");
if(el){var m=/(\d+(?:\.\d+)?)\s*%/.exec(el.textContent||"");if(m)return +m[1]}
}catch(e){}
return null;
}
function daysOld(day){
if(!/^\d{4}-\d{2}-\d{2}$/.test(day||""))return 999;
return Math.floor((Date.now()-Date.parse(day+"T00:00:00Z"))/864e5);
}
function syncRangeFill(val){
var rng=$("psilInvRange");
if(!rng)return;
var min=+rng.min||10,max=+rng.max||80,clamped=Math.max(min,Math.min(max,isFinite(val)?val:52.8));
rng.value=clamped.toFixed(1);
var pct=((clamped-min)/(max-min))*100;
rng.style.setProperty("--psil-fill",pct.toFixed(2)+"%");
}
function updateCustom(){
var out=$("psilInvCustomOut"),inp=$("psilInvInput"),en=E();
if(!out||!inp)return;
var val=parseFloat(inp.value);
syncRangeFill(val);
var m=state.data;
if(!m){
out.innerHTML='<span>'+(en?"Implied price":"理论价格")+'</span><span class="psil-inv-out-d">'+(en?"Insufficient data":"数据不足")+'</span>';
return;
}
if(!isFinite(val)||val<=0||val>=100){
out.innerHTML='<span>'+(en?"Enter 1–99%":"请输入 1–99%")+'</span><span class="psil-inv-out-d">--</span>';
return;
}
var ref=liveSpot(m),p=invertPsilPrice(m,val);
if(p==null){
out.innerHTML='<span>'+(en?"Implied price":"理论价格")+'</span><span class="psil-inv-out-d">'+(en?"Insufficient data":"数据不足")+'</span>';
return;
}
var diff=fmtPctDiff(p,ref),up=p>=ref;
out.innerHTML='<span>'+(en?"Implied price":"理论价格")+'<strong class="psil-inv-out-p">'+fmtUsd(p)+'</strong></span><span class="psil-inv-out-d'+(up?" is-up":"")+'">'+diff+'</span>';
}
function render(){
var card=$("psilInvCard"),body=$("psilInvBody"),fresh=$("psilInvFresh"),chk=$("psilInvCheck"),warn=$("psilInvWarn");
if(!card||!body)return;
var en=E(),m=state.data;
if(!m){
if(fresh){fresh.textContent=state.loading?(en?"Updating…":"更新中…"):(en?"Insufficient data":"数据不足");fresh.className="psil-inv-fresh"+(state.loading?"":" is-warn")}
if($("psilInvSpot"))$("psilInvSpot").textContent="--";
if($("psilInvCur"))$("psilInvCur").textContent="--";
body.innerHTML='<div class="psil-inv-empty">'+(state.loading?(en?"Loading Bitview LTH-URPD…":"正在读取 Bitview LTH 筹码成本分布…"):(en?"Insufficient data — Bitview LTH-URPD unavailable":"数据不足 · 暂未获取到有效 LTH 成本分布"))+'</div>';
if(chk)chk.textContent="";
if(warn)warn.hidden=true;
updateCustom();
return;
}
var ref=liveSpot(m),urpdPsilAtClose=psilAtPrice(m,m.close),urpdPsilAtSpot=psilAtPrice(m,ref),offPsil=officialPsil();
var age=daysOld(m.date),mmdd=m.date?m.date.slice(5):"--";
if(fresh){
fresh.textContent=age>3?(en?"Stale "+mmdd:"滞后 "+mmdd):(en?"Updated "+mmdd:"更新 "+mmdd);
fresh.className="psil-inv-fresh"+(age>3?" is-warn":"");
}
if($("psilInvSpot"))$("psilInvSpot").textContent=fmtUsd(ref);
if($("psilInvCur"))$("psilInvCur").textContent=(urpdPsilAtSpot!=null?urpdPsilAtSpot.toFixed(2)+"%":"--");
var rows=TARGETS.map(function(t){
var p=invertPsilPrice(m,t.p),diff=fmtPctDiff(p,ref),cls=p<ref?"is-dn":"is-up";
var tagTxt=en?t.tagEn:t.tag;
return '<div class="psil-inv-row'+(t.ath?' is-ath':'')+'" data-psil-target="'+t.p+'">'
+'<div class="psil-inv-pct"><strong>'+t.p.toFixed(1)+'%</strong>'+(tagTxt?'<small>'+tagTxt+'</small>':'')+'</div>'
+'<div class="psil-inv-price">'+fmtUsd(p)+'</div>'
+'<div class="psil-inv-diff '+cls+'">'+diff+'</div>'
+'</div>';
}).join("");
body.innerHTML='<div class="psil-inv-cols"><span>'+(en?"Target LTH_PSIL":"目标浮亏比例")+'</span><span>'+(en?"Implied Price":"理论价格")+'</span><span>'+(en?"Change":"跌幅")+'</span></div><div class="psil-inv-rows">'+rows+'</div>';
if(chk){
var left=(en?"Bitview LTH-URPD · ":"Bitview LTH-URPD · ")+(m.date||"--");
var right=offPsil!=null&&urpdPsilAtClose!=null?((en?"Calibration ":"校验偏差 ")+((urpdPsilAtClose-offPsil>=0?"+":"")+(urpdPsilAtClose-offPsil).toFixed(2)+"pp")):"";
chk.innerHTML='<span>'+left+'</span>'+(right?'<span>'+right+'</span>':'');
}
if(warn){
var dev=(offPsil!=null&&urpdPsilAtClose!=null)?Math.abs(urpdPsilAtClose-offPsil):0;
if(dev>1.5){
warn.hidden=false;
warn.textContent=en?("Calibration notice: URPD-derived PSIL differs from official series by "+dev.toFixed(2)+"pp (possible snapshot timing lag)."):("口径校验提示：URPD 测算值与官方 LTH_PSIL 偏差 "+dev.toFixed(2)+" 个百分点，可能因快照更新时间不同，未强行拟合。");
}else{
warn.hidden=true;
}
}
updateCustom();
}
async function load(force){
if(state.loading)return;
var cached=null;
try{cached=JSON.parse(localStorage.getItem(CACHE_KEY)||"null")}catch(e){}
if(!force&&cached&&cached.raw){
var cm=normalizeBuckets(cached.raw);
if(cm){state.data=cm;render()}
if(Date.now()-(cached.ts||0)<TTL)return;
}
state.loading=true;state.err=false;render();
var ctrl=typeof AbortController!=="undefined"?new AbortController():null;
var tm=ctrl?setTimeout(function(){try{ctrl.abort()}catch(e){}},15000):null;
try{
var opt=force?{cache:"reload"}:{};
if(ctrl)opt.signal=ctrl.signal;
var r=await fetch(URPD_URL,opt);
if(tm)clearTimeout(tm);
if(!r.ok)throw new Error("http "+r.status);
var j=await r.json();
var m=normalizeBuckets(j);
if(!m)throw new Error("empty");
state.data=m;
try{
// Compact cache: store only price/supply arrays + close + date (~14 KB)
var slim={date:m.date,close:m.close,supply:m.total,buckets:{price:m.buckets.map(function(x){return x.lo}),supply:m.buckets.map(function(x){return +x.s.toFixed(4)})}};
localStorage.setItem(CACHE_KEY,JSON.stringify({ts:Date.now(),raw:slim}));
}catch(e){}
}catch(e){
if(tm)clearTimeout(tm);
state.err=true;
}finally{
state.loading=false;
render();
}
}
function init(){
var card=$("psilInvCard"),inp=$("psilInvInput");
if(!card)return;
if(inp)inp.addEventListener("input",updateCustom);
var rng=$("psilInvRange");
if(rng)rng.addEventListener("input",function(){if(inp)inp.value=parseFloat(rng.value).toFixed(1);updateCustom()});
card.addEventListener("click",function(ev){
var row=ev.target&&ev.target.closest?ev.target.closest(".psil-inv-row[data-psil-target]"):null;
if(!row||!inp)return;
var t=parseFloat(row.getAttribute("data-psil-target"));
if(isFinite(t)){inp.value=t.toFixed(1);updateCustom()}
});
syncRangeFill(inp?parseFloat(inp.value):52.8);
var origRef=window.refreshLthPsil;
if(typeof origRef==="function"&&!origRef.__sgInvWrapped){
var wrapped=function(f){if(f)load(true);return origRef.apply(this,arguments)};
wrapped.__sgInvWrapped=true;
window.refreshLthPsil=wrapped;
}
document.addEventListener("tb:update",function(){if(state.data)render()});
window.addEventListener("langchange",render);
var started=false,go=function(){if(started)return;started=true;load(false)};
var fold=card.closest?card.closest("details.module-fold"):null;
if(fold)fold.addEventListener("toggle",function(){if(fold.open)go()});
if("IntersectionObserver" in window){
var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();go()}},{rootMargin:"400px 0px"});
io.observe(fold||card);
}else go();
if(fold&&fold.open)go();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();
