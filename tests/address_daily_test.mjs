// No external data or browser state required. Exercise the same functions used in the main page.
import fs from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";
const src=fs.readFileSync(new URL("../source/index.html", import.meta.url),"utf8");
const start=src.indexOf('var KEY="btc_addr_dist_v2"');
const end=src.indexOf("function init(){", start);
assert.ok(start>0&&end>start);
const ctx=vm.createContext({window:{BTC_LANG:"zh"},S:{price:80000}});
vm.runInContext(src.slice(start,end)+';this.parts=BANDS.flatMap(b=>RAW_MAP[b.k]);this.usd=()=>unit="usd";',ctx);
const dates=["2024-02-28","2024-02-29","2024-03-01","2024-03-02","2024-03-03"];
const parts=ctx.parts.length;
assert.equal(parts,14);
const raw=[{start:100,data:dates}];
for(let i=0;i<parts;i++)raw.push({start:100,data:[40,41,0,39,37]});
for(let i=0;i<parts;i++)raw.push({start:100,data:[1,2,3,4,5]});
raw.at(-1).data.fill(19999999);
raw[1+parts]={start:99,data:[3,0.00000001,0.00000004,0.00000003,0.00000002,0.00000003]};
raw[parts].data[2]=null; // do not fill missing data with zero
const series=ctx.unpack(raw,ctx.parts);
assert.equal(ctx.add(series),dates[4]);
assert.equal(ctx.balance(dates[2],-1),null);
assert.equal(ctx.change(dates[1],0,"count"),3);
assert.equal(ctx.change(dates[1],-1,"count"),14);
assert.equal(ctx.change(dates[1],0,"supply"),200000003);
assert.equal(ctx.change(dates[3],0,"supply"),null);
assert.equal(ctx.change(dates[4],0,"count"),-6);
assert.equal(ctx.change(dates[4],11,"supply"),0);
assert.equal(ctx.display(0,"supply",true),"0");
assert.equal(ctx.display(null,"count",true),"—");
assert.equal(ctx.display(1,"supply",true,true),"+0.00000001");
assert.equal(ctx.normalize({...series[0],day:"2026-02-29"}),null);
assert.equal(ctx.unpack(raw.slice(1),ctx.parts).length,0);
assert.equal(ctx.add([series[0]]),dates[0]);
assert.equal(vm.runInContext("latest",ctx),dates[4]);
ctx.usd();
assert.equal(ctx.display(100000000,"supply",true,true),"+$80,000");
assert.equal(ctx.display(-2,"count",true),"−2");
console.log("PASS address distribution history, source offsets, UTC gaps, precision, USD and sign checks");

// The UI merges only balances strictly below 0.1 BTC. Keep all 12 source bands.
const view=vm.runInContext('({smallId,views,desktopGroups})',ctx);
assert.equal(view.views.length,8);
assert.equal(view.desktopGroups.length,7);
assert.deepEqual([...view.desktopGroups[0]],['<0.1',0,5]);
assert.deepEqual([...view.desktopGroups[1]],['0.1–1',5,6]);
assert.equal(ctx.personalBand(0),-1);
assert.equal(ctx.personalBand(.09999999),view.smallId);
assert.equal(ctx.personalBand(.1),5);
assert.equal(ctx.personalBand(1),6);
assert.equal(ctx.personalBand(100000),11);
assert.equal(ctx.change(dates[1],view.smallId,"count"),7);
assert.equal(ctx.change(dates[1],view.smallId,"supply"),600000003);
assert.equal(ctx.change(dates[3],view.smallId,"supply"),null);
for(const field of ["count","supply"]){
  for(const d of [dates[0],dates[1],dates[3],dates[4]]){
    assert.equal(view.views.reduce((n,b)=>n+ctx.balance(d,b.id)[field],0),ctx.balance(d,-1)[field]);
  }
}
console.log("PASS small-address grouping, totals, threshold, missing previous day and 1-sat precision");

const bands=vm.runInContext("({tiers,topId,tierNames})",ctx);
assert.equal(bands.tiers.length,7);
assert.deepEqual([...bands.tierNames],["微户","小户","整币族","中户","大户","巨鲸","超级巨鲸"]);
assert.deepEqual([...view.desktopGroups[6]],["≥10K",10,12]);
assert.equal(ctx.reportData(dates[2],4),null);
assert.equal(ctx.reportData(dates[3],4).selected.ds,null);
assert.equal(ctx.reportData(dates[1],4).rows[0].ds,600000003);
for(const i of [3,4,5]){
 const model=ctx.reportData(dates[4],i);
 for(const f of ['count','supply','ds','dc']){
  assert.equal(model.rows.reduce((sum,row)=>sum+row[f],0),model.all[f]);
  assert.equal(model.rows.slice(i).reduce((sum,row)=>sum+row[f],0),model.selected[f]);
 }
 assert.equal(model.rows[6].supply,ctx.balance(dates[4],bands.topId).supply);
 assert.equal(model.rows[6].dc,ctx.change(dates[4],bands.topId,'count'));
}
const addr=[5820293,12412292,13991137,12139055,8311171,3514241,828061,130346,18069,1917,96,3];
const btc=[30.47,507.1,5268.93,44698,279746,1072963,2055968,4205398,5095311,4182443,2784380,397860];
const changeB=[-.0005,.0067,-.9829,-19.91,-46.79,82.94,195.9,-62.24,-2346.66,2506.61,-96.37,0];
const changeA=[-627,-1663,-1002,-6867,-1764,-136,0,-10,4,2,0,0];
ctx.add([1,0].map(n=>({day:'2026-12-'+(19-n),bands12:btc.map((q,j)=>({supply:q-n*changeB[j],count:addr[j]-n*changeA[j]}))})));
const rpt=ctx.reportData("2026-12-19",4);
assert.equal(rpt.selected.count,20085);
assert.equal(rpt.selected.dc,6);
assert.equal(rpt.selected.supply,12459994e8);
assert.equal(rpt.selected.ds,6358000000);
assert.equal(rpt.rows[6].count,99);
assert.equal(ctx.rptPct(rpt.selected.supply,rpt.all.supply,2),"61.91%");
assert.equal(ctx.rptPct(rpt.selected.count,rpt.all.count,4),"0.0351%");
assert.equal(ctx.rptAmount(1,true),"+<0.0001");
assert.equal(ctx.rptAmount(0,true),"0");
console.log("PASS address report: 7 tiers, merged history, 3 thresholds, nulls, signed deltas and totals");
