// Run from the extracted site root: node tests/ledger_regression.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('dca.html', 'utf8');
const main = fs.readFileSync('index.html', 'utf8');
const core = page => page.match(/<script id="dcaLedgerCore">([\s\S]*?)<\/script>/)[1];
assert.equal(core(html), core(main), 'Both pages must use the same calculator');
const storage = new Map();
const fields = new Map();
let rejectedKey = '';
const ctx = vm.createContext({
  window: {}, document: {getElementById(id) {
    if (!fields.has(id)) fields.set(id, {value:'', textContent:''});
    return fields.get(id);
  }},
  localStorage: {
    getItem: key => storage.get(key) ?? null,
    setItem(key, value) {
      if (key === rejectedKey) throw Error('Storage full');
      storage.set(key,value);
    }
  }
});
const run = code => vm.runInContext(code,ctx);
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
run(core(html));
run(script.slice(0,script.indexOf('  window.addEventListener("storage"')));
run('let feedback=""; render=()=>{}; toast=msg=>{feedback=msg};');
run('localStorage.setItem(HOST_KEY, JSON.stringify({hd:{d:.3,dcCny:150000,dc:60000},fx:7.1,log:[]}));');
const c2c = {id:'c2c',type:'c2c',coin:'USDT',at:1000,cny:710,stable:100};
const buy = {id:'buy',type:'btc',coin:'USDT',at:2000,spent:100,btc:.001,price:100000,fxAtSync:7.4};
ctx.c2c=c2c;ctx.buy=buy;
assert.equal(run('upsert(c2c)'),true);
assert.equal(run('JSON.parse(localStorage.getItem(HOST_KEY)).hd.dcCny'),150000);
assert.equal(run('derive().btc'),.3);
assert.equal(run('derive().pools.USDT.qty'),100);
assert.equal(run('derive().value'),null);
assert.equal(run('derive().pnlPct'),null);
assert.equal(run('upsert(buy)'),true);
assert.equal(run('derive().btcCostCny'),150710);
assert.equal(run('load().orders.length'),2);
assert.equal(run('editingId=c2c.id; editingSnapshot=JSON.stringify(c2c); upsert({...buy,id:c2c.id})'),false);
assert.equal(run('load().orders[0].type'),'c2c');
run('editingId="";');
rejectedKey='btc_dca_ledger_v1';
assert.equal(run('upsert({...buy,id:"failed"})'),false);
assert.equal(run('state.orders.length'),2);
assert.equal(run('load().orders.length'),2);
assert.match(run('feedback'),/保存失败/);
rejectedKey='';
assert.equal(run('upsert({...buy,id:"failed"})'),true);
assert.equal(run('load().orders.length'),3);
const mainCode=fs.readFileSync(main.match(/src="(assets\/app\.[\da-f]+\.js)"/)[1],'utf8');
run('let S={fx:7.1,price:0};');
run(mainCode.slice(mainCode.indexOf('function dcaLedgerNum'),mainCode.indexOf('function readDcaLedger')));
run(mainCode.slice(mainCode.indexOf('function deriveDcaLedger'),mainCode.indexOf('function dcaLedgerView')));
run('save({...blank(), orders:[buy]});');
assert.equal(run('derive().btcCostCny'),740);
assert.equal(run('deriveDcaLedger(dcaLedgerSanitize(load())).btcCostCny'),740);
run('save({...blank(), orders:[c2c,{...c2c,id:"batch2",at:1500,cny:750},buy]});');
assert.equal(run('derive().btcCostCny'),730);
assert.equal(run('deriveDcaLedger(dcaLedgerSanitize(load())).btcCostCny'),730);
run('save({...blank(),orders:Array.from({length:2001},(_,i)=>({...c2c,id:String(i)}))});');
assert.equal(run('load().orders.length'),2001);
assert.equal(run('dcaLedgerSanitize(load()).orders.at(-1).id'),'2000');
assert.equal(run('sanitize(extractImportedLedger({app:"BTC-PERSONAL-DCA",state:load()})).orders.length'),2001);
rejectedKey='btc_exec_v7';
assert.equal(run('upsert({...buy,id:"mirror"})'),true);
assert.equal(run('load().orders.at(-1).id'),'mirror');
assert.match(run('feedback'),/主站/);
console.log('Ledger regression checks passed.');

// Missing spot sources fall back to an explicitly dated close.
run('first=async()=>{throw Error("offline")};fetchJson=async url=>{if(url.includes("core.json"))return {latest:{day:"2026-09-26",price:100000}};throw Error("offline")};');
const fallback=await run('fetchSpotPrice(true)');
assert.equal(fallback.kind,'daily');
assert.equal(fallback.day,'2026-09-26');
assert.equal(fallback.change,null);
assert.match(run('market={...market,kind:"daily",day:"2026-09-26",price:100000};quoteLabel(false)'),/日线收盘 · 2026-09-26/);
console.log('Daily quote fallback checks passed.');
