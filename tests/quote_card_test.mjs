// Exercise the actual shipping bundle with fixed prices, without market requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// Upgrades retain the previous hashes, so read the script actually loaded by this page.
const root=process.argv[2]||'.';
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const file=html.match(/<script\b[^>]*\bsrc=["'](?:\.\/)?(assets\/app\.[a-f0-9]+\.js)["']/)?.[1];
assert.ok(file,'Missing main script in index.html');
const app=fs.readFileSync(path.join(root,file),'utf8');
const names=['focusMoney','focusDay','showDailyRange','renderRecentCloses','renderQuoteIssues',
  'cacheAge','setLiveStatus','effectiveHealthStatus','focusAhrGeometry'];
function source(fn){
  const start=app.indexOf('function '+fn+'(');
  assert.ok(start>=0,fn);
  for(let end=app.indexOf('\n',start);end>0;end=app.indexOf('\n',end+1)){
    if(app[end-1]!=='}')continue;
    const code=app.slice(start,end);
    try{new vm.Script(code);return code}catch(error){if(!(error instanceof SyntaxError))throw error}
  }
  assert.fail('Incomplete function '+fn);
}
function element(){
  const inner=new Map();
  return {style:{setProperty(k,v){this[k]=v}},dataset:{},attrs:{},classList:{contains(){return false},remove(){}},
    querySelector(key){if(!inner.has(key))inner.set(key,element());return inner.get(key)},
    querySelectorAll(key){return [1,2].map(i=>this.querySelector(key+i))},
    setAttribute(k,v){this.attrs[k]=v},replaceChildren(...nodes){this.children=nodes}};
}
const dom=element(),id=key=>dom.querySelector(key);
const env={window:{BTC_LANG:'zh'},document:{getElementById:id,createElement:element},FOCUS_DAY:86400,
  $:id,S:{price:49256},navigator:{onLine:true},freshnessTitle:()=>'',syncOfflineBanner(){},
  HEALTH:{'价格':{status:'ok',dataAt:Date.now()},a:{status:'fail'},b:{status:'fail'}},
  SOURCE_ORDER:['价格','a','b'],staleLimit:()=>120000};
vm.runInNewContext(names.map(source).join('\n'),env);

const box=id('range261'),pos=()=>parseFloat(box.querySelector('.day-pin').style.left);
const quote={low24:48868,high24:51471,price:49256};
env.showDailyRange(quote);
assert.equal(box.hidden,false);
assert.ok(Math.abs(pos()-14.905878)<.00001);
assert.match(box.attrs['aria-label'],/14\.9%/);
for(const [price,expected] of [[48868,0],[51471,100],[51471.5,100],[48867.6,0]]){
  env.showDailyRange({...quote,price});
  assert.equal(box.hidden,false);assert.equal(pos(),expected);
}
env.showDailyRange({...quote,low24:49256,high24:49256});
assert.equal(box.dataset.flat,'true');
assert.doesNotMatch(box.attrs['aria-label'],/%|NaN/);
for(const bad of [null,{}, {...quote,price:60000},{...quote,high24:Infinity},{...quote,low24:0}]){
  env.showDailyRange(quote);env.showDailyRange(bad);assert.equal(box.hidden,true);
}
const figure=id('sparkHistory');
const days=Array.from({length:32},(_,k)=>({time:k*86400,close:k===0?1:50000+k}));
env.renderRecentCloses(days);
assert.equal(figure._days.length,31);
assert.equal(figure.querySelector('.close-axis i:first-child').textContent,'$50,031');
assert.equal(figure.querySelector('.close-axis i:last-child').textContent,'$50,001');
assert.ok(figure._ys.at(-1)<9);
env.renderRecentCloses(days.map(d=>({...d,close:120})));
assert.equal(figure.dataset.flat,'true');
assert.equal(figure.style['--last-y'],'50%');
for(const bad of [[],[days[0],days[2]],[days[0],{...days[1],close:NaN}]]){
  env.renderRecentCloses(bad);assert.equal(figure.hidden,true);
}
env.setLiveStatus('ok','09:53 · 核心 7/7 · 2项暂无数据');
assert.equal(id('lupdated').textContent,'刚刚更新');
assert.equal(id('quoteIssues').querySelector('span').textContent,'2');
env.HEALTH.a.status=env.HEALTH.b.status='ok';
env.window.BTC_LANG='en';
env.setLiveStatus('ok','09:54 · 核心 7/7 · 数据可用');
assert.equal(id('quoteIssues').hidden,true);
assert.equal(id('lupdated').textContent,'Just updated');
env.S.manualPrice=true;env.setLiveStatus('ok','manual');
assert.equal(id('lupdated').textContent,'Data status');
assert.doesNotMatch(id('ldot').className,/\bon\b/);
env.S.manualPrice=false;env.HEALTH['价格'].dataAt=Date.now()-600000;
env.setLiveStatus('ok','09:54 · 核心 7/7 · 数据可用');
assert.doesNotMatch(id('ldot').className,/\bon\b/);
assert.notEqual(id('lupdated').textContent,'Just updated');
const rows=[{time:0,value:0.8},{time:86400,value:.3}];
const g=env.focusAhrGeometry(rows,374,90,158);
assert.equal(g.height,158);assert.ok(g.y(.3)<=g.bottom);assert.ok(g.y(.8)>=g.top);
console.log('PASS quote card: price status, health badge, range, daily closes and responsive chart');
