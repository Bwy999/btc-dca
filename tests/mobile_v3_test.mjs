// Run with node tests/mobile_v3_test.mjs. No network, localStorage, or real wallet involved.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const read=name=>fs.readFileSync(new URL('../'+name,import.meta.url),'utf8');
const input=read('source/index.html');
function functionsBetween(a,b){
  const i=input.indexOf(a),j=input.indexOf(b,i);
  assert.ok(i>=0&&j>i,'Missing source for '+a);
  return input.slice(i,j);
}
const elements={
  ahr:{toggleAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]}},
  v3Stats:{dataset:{},hidden:true},
  v3Live:{children:[{},{},{}],dataset:{}}
};
const app=vm.createContext({
  window:{BTC_LANG:"zh"},document:{getElementById:k=>elements[k],querySelector:()=>null},
  S:{},focusAhrModel:"refit",focusMoney:x=>"$"+Math.round(x),
  executionView:()=>({ledger:false,current:[]})
});
vm.runInContext(functionsBetween("function updateBuild(","async function fetchUpdateFile(")+
  functionsBetween("function sgLang(","function sgInitMobile("),app);
// Version upgrade, rollback, missing worker, partial deployment.
const page=app.updateBuild(read('index.html')),sw=app.updateBuild(read('sw.js'));
assert.ok(page && sw===page);
assert.equal(app.updateBuild('const BUILD_ID="2.4-20261212"'),'2.4-20261212');
assert.equal(app.updateBuild('const SW_BUILD="2.4.9-20261212"'),'2.4.9-20261212');
assert.equal(app.compareAppBuild('3.0-20261213','3.0.0-20261213'),0);
assert.equal(app.compareAppBuild('3.0.1-20261212','3.0-20261213'),1);
assert.equal(app.compareAppBuild('3.0-20261214','3.0-20261213'),1);
assert.equal(app.compareAppBuild('unknown',page),null);
assert.ok(app.updateVerdict('2.4-20261212',page,sw).ready);
assert.ok(!app.updateVerdict(page,page,sw).ready);
assert.ok(!app.updateVerdict('2.4-20261212',page,null).ready);
assert.ok(!app.updateVerdict('2.4-20261212',page,'2.4-20261212').ready);
assert.ok(!app.updateVerdict(page,'2.4-20261212','2.4-20261212').ready);
// Historical reading excludes later days even when they have lower values.
const series=Array.from({length:730},(_,i)=>({time:i,close:100,value:i<364?.8:.2}));
app.sgMobileSeries(series);
app.sgMobileRead(series[364],true);
assert.match(elements.v3Stats.innerHTML,/0\.27%/);
assert.match(elements.v3Stats.innerHTML,/\$150/);
assert.match(elements.v3Stats.innerHTML,/50\.00%/);
app.sgMobileRead(series[363],true);
assert.match(elements.v3Stats.innerHTML,/—/);
app.sgMobileSeries([]);
app.sgMobileRead(null,false);
assert.equal(elements.v3Stats.hidden,true);
// Monthly target, actual and budget stay independent. An invalid ledger is never zero.
const view=app.sgMobileBudget(3200,800,6400);
for(const x of ['¥3,200','¥800','¥6,400','25.0%','¥2,400'])assert.ok(view.includes(x));
assert.match(app.sgMobileBudget(2000,2500,null),/超出预算/);
assert.match(app.sgMobileBudget(2000,null,null),/记录待核对/);
assert.doesNotMatch(app.sgMobileBudget(2000,null,null),/<progress/);
assert.match(app.sgMobileBudget(2000,1200,1000,'2000-01'),/历史策略金额/);
app.window.BTC_LANG='en';
assert.match(app.sgMobileBudget(2000,1200,null),/Budget left/);
console.log('Mobile UI checks passed for update compatibility, dated AHR readings, and budget status.');
