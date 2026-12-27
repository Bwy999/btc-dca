// Offline regression checks for the real block rail, both the authoring and split builds.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
const root=process.argv[2]||'.';
const assets=path.join(root,'assets');
const bundle=fs.readdirSync(assets).find(f=>/^ext-bundle\..*\.js$/.test(f));
const fixture=h=>({height:h,id:'block-'+h,previousblockhash:'block-'+(h-1),timestamp:1734567890,
  tx_count:2800,size:1543210,extras:{medianFee:1.541,avgFeeRate:9,totalFees:120,pool:{name:'Pool'}}});
const sequence=height=>Array.from({length:10},(_,i)=>fixture(height-i));
for(const filename of ['source/index.html','index.html']){
  const html=fs.readFileSync(path.join(root,filename),'utf8');
  // initTabs maps unrecognized main children to the next tab. Dialogs must be outside.
  assert.ok(html.indexOf('id="sgBottomSheet"')>html.indexOf('</main>'));
  assert.ok(html.indexOf('id="sgSheetBackdrop"')>html.indexOf('</main>'));
  const js=filename==='index.html'?fs.readFileSync(path.join(assets,bundle),'utf8'):html;
  const start=js.indexOf('var STEP=210000,BLK_CACHE='),end=js.indexOf('setTimeout(start,1200);',start);
  assert.ok(start>0&&end>start);
  const n=()=>{};
  let next=sequence(981685),calls=0;
  const tasks=[];
  const ctx={
    window:{addEventListener:n,innerHeight:810,matchMedia:()=>({matches:false})},
    localStorage:{getItem:()=>null,setItem:n},
    document:{getElementById:()=>null,addEventListener:n,visibilityState:'visible'},
    setTimeout:f=>{tasks.push(f);return tasks.length},clearTimeout:i=>{if(i)tasks[i-1]=null},
    AbortController,fetch:async()=>{calls++;return {ok:true,json:async()=>next}}
  };
  vm.createContext(ctx);
  vm.runInContext(js.slice(start,end),ctx);
  const row=ctx.normalizeBlock(fixture(981685));
  assert.equal(row.medianFee,1.541);
  assert.equal(ctx.feeRate(row.medianFee),'1.54');
  assert.equal(ctx.normalizeBlock(JSON.parse(JSON.stringify(row))).medianFee,1.541);
  assert.equal(ctx.normalizeBlock({height:1,tx_count:null,size:null,medianFee:null}).tx_count,null);
  assert.equal(ctx.normalizeBlock({height:1,extras:{avgFeeRate:9}}).medianFee,null);
  assert.equal(ctx.feeRate(null),'—');
  assert.equal(ctx.feeRate(0),'0');
  assert.equal(ctx.feeRate(.002),'<0.01');
  assert.equal(ctx.feeRate(.165),'0.17');
  assert.equal(ctx.blockFace(row),ctx.blockFace(row));
  assert.notEqual(ctx.blockFace(row),ctx.blockFace(ctx.normalizeBlock(fixture(981686))));
  assert.equal(ctx.blockList([{...fixture(10),stale:true}]).length,0);
  assert.ok(ctx.blockList([fixture(10),fixture(8)]).length<2);
  assert.equal(ctx.eraInfo(1050000).target,1260000);
  assert.equal(ctx.eraInfo(1050000).curSub,1.5625);
  assert.equal(ctx.runLength(row,sequence(981690)),0);
  assert.equal(ctx.runLength(row,[{...row,id:'replacement'}]),0);
  assert.equal(ctx.runLength(row,[fixture(981686),{...row,id:'replacement'}]),0);
  const frames=[];
  ctx.paint=move=>frames.push([ctx.blocks[0].height,move]);
  ctx.paintSyncStatus=n;
  ctx.document.getElementById=()=>({getBoundingClientRect:()=>({height:110,top:330,bottom:440})});
  await Promise.all([ctx.poll(false),ctx.poll(false)]);
  assert.equal(calls,1,'only one request in flight');
  await ctx.poll(false);
  next=sequence(981687);await ctx.poll(false);
  assert.equal(ctx.blocks[0].height,981686);
  tasks.at(-1)();
  assert.deepEqual(frames,[[981685,false],[981685,false],[981686,true],[981687,true]]);
  next=sequence(981688);await ctx.poll(true);
  assert.deepEqual(frames.at(-1),[981688,false],'resume without replay');
  next=sequence(981689);ctx.window.matchMedia=()=>({matches:true});await ctx.poll(false);
  assert.deepEqual(frames.at(-1),[981689,false],'reduced motion');
  next=[];await ctx.poll(false);
  assert.equal(ctx.syncState,'error');
  assert.equal(ctx.blocks[0].height,981689,'keep last valid data');
  ctx.document.visibilityState='hidden';
  const oldCalls=calls;await ctx.poll(false);assert.equal(calls,oldCalls);
  const elements={};
  ctx.document.getElementById=id=>elements[id]??=({
    classList:{remove:n,contains:()=>false,add:n,toggle:n},
    style:{},setAttribute:n,focus:n,hidden:false
  });
  ctx.requestAnimationFrame=n;
  ctx.closeSheet();
  const finishClosing=tasks.at(-1);
  ctx.activeSheet.type='sources';
  ctx.openSheet('Data sources','',false,'');
  finishClosing();
  assert.equal(elements.sgBottomSheet.hidden,false,'old close does not hide the next sheet before first paint');
  assert.equal(elements.sgSheetBackdrop.hidden,false);
  ctx.closeSheet();
  tasks.at(-1)();
  assert.equal(elements.sgBottomSheet.hidden,true);
  console.log('PASS real block flow, cache, units, modal, multi-block updates and reduced motion · '+filename);
}
