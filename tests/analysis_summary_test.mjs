// The scoring model and its subscribers must keep working without the details panel.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root=process.argv[2]||'.';
const assets=path.join(root,'assets');
function bundle(pattern){
  const file=fs.readdirSync(assets).find(f=>pattern.test(f));
  return fs.readFileSync(path.join(assets,file),'utf8');
}
for(const file of ['source/index.html','index.html']){
  const html=fs.readFileSync(path.join(root,file),'utf8');
  const group=html.slice(html.indexOf('id="valGrpJudge"'),html.indexOf('id="valGrpCycle"'));
  const rows=Array.from(group.matchAll(/<details class="module-fold" data-module="([^"]+)"/g),m=>m[1]);
  assert.deepEqual(rows,['cycleZones','resonance','cycleDrawdown']);
  assert.doesNotMatch(html,/(?:data-section|id)="(?:indicatorDetail|imRefreshBtn|imSummary)"/);
  assert.match(html,/href="#cycleThermo" data-section="cycleThermo"/);
  assert.ok(group.includes('id="ctTopRefreshBtn"')&&group.includes('id="tbFams"'));
  const host=html.indexOf('id="scoreBindings" hidden inert');
  assert.ok(host>html.indexOf('</main>'));
  for(const key of ['todayCard','valuation','scoreNum'])assert.ok(html.indexOf('id="'+key+'"')>host);
  const js=file==='index.html'?bundle(/^ext-bundle\..*\.js$/):html;
  assert.doesNotMatch(js,/imSummary|imRefreshBtn|insValue/);
  const update=js.match(/document\.addEventListener\("tb:update",function\(\)\{\s*try\{if\(typeof renderCostStructureState[\s\S]*?\s*\}\);/);
  assert.ok(update,'score callback exists');
  const events={},calls=[];
  vm.runInNewContext(update[0],{
    document:{addEventListener:(type,fn)=>events[type]=fn},
    renderCostStructureState:()=>calls.push('state'),
    calc:(...args)=>calls.push(['calc',...args]),
    trig:(...args)=>calls.push(['trig',...args])
  });
  events['tb:update']();
  assert.deepEqual(calls,['state',['calc',false,false],['trig',false,false]]);
  console.log('PASS analysis sections, score bindings and updates · '+file);
}
