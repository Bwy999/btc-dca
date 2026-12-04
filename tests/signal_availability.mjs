// Exercise the published signal module with a missing, stale, or fresh price series.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const main=fs.readFileSync('index.html','utf8');
const ext=fs.readFileSync(main.match(/window\.EXT_SRC="([^"]+)"/)[1],'utf8');
const start=ext.indexOf('var CACHE_KEY="sg_resonance_');
assert.ok(start>0);
const endIdx=ext.indexOf('function renderBacktest(bt)',start);assert.ok(endIdx>start);const module=ext.slice(start,endIdx);
const ctx=vm.createContext({window:{},staleLimit:()=>300000, S:{price:0},HEALTH:{}});
vm.runInContext(module,ctx);
const run=code=>vm.runInContext(code,ctx);
assert.equal(run('rateText(0)'),'0%');
assert.equal(run('rateText(null)'),'样本不足');
assert.equal(run('evaluate({}).crash.level'),'unknown');
const day=86400000, end=Date.now()-day;
const prices=Array.from({length:650},(_,i)=>10000+Math.sin(i/7)*100);
function series(lag){
  return {prices,dates:prices.map((_,i)=>new Date(end-(prices.length-1-i+lag)*day).toISOString().slice(0,10))};
}
ctx.ps=series(0);
assert.equal(run('evaluate({ps}).rally.level'),'unknown');
ctx.S.price=10000;ctx.HEALTH['价格']={status:'ok',dataAt:Date.now()};
assert.notEqual(run('evaluate({ps}).crash.level'),'unknown');
ctx.ps=series(20);
assert.equal(run('evaluate({ps}).crash.level'),'unknown');
assert.match(run('evaluate({ps}).meta.blocked'),/滞后/);
ctx.ps=series(0);ctx.HEALTH['价格'].dataAt-=day;
assert.equal(run('evaluate({ps}).rally.level'),'unknown');
console.log('Missing, stale and current signal inputs passed.');
