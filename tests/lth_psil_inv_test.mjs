import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html = fs.readFileSync('source/index.html', 'utf8');
const idx = html.indexOf('window.__sgPsilInvInit=true');
assert.ok(idx > 0, 'LTH_PSIL inversion module missing');
const start = html.lastIndexOf('<script>', idx) + 8;
const end = html.indexOf('</script>', idx);
const code = html.slice(start, end);

const ctx = vm.createContext({
  window: {},
  document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; } },
  localStorage: { getItem() { return null; }, setItem() {} },
  setTimeout, clearTimeout, Date, Math, Number, Array, Object, String, JSON, isFinite
});
vm.runInContext(code, ctx);
const api = ctx.window.__sgPsilInvMath;
assert.ok(api, '__sgPsilInvMath exported');

// Test 1: Raw Bitview lin200 schema ({price, supply})
const raw = {
  date: '2026-12-04',
  close: 50000,
  supply: 1000,
  buckets: {
    price: Array.from({ length: 20 }, (_, i) => i * 5000),
    supply: Array.from({ length: 20 }, () => 50)
  }
};
const m1 = api.normalizeBuckets(raw);
assert.ok(m1 && m1.total === 1000);
// At P=50000, buckets [50000..95000] = 10 buckets = 500/1000 = 50%
assert.ok(Math.abs(api.psilAtPrice(m1, 50000) - 50) < 1e-6);
// Invert 50% -> 50000; 52.8% -> 47200 (linear inside [45000, 50000))
assert.ok(Math.abs(api.invertPsilPrice(m1, 50) - 50000) < 1e-6);
const p528 = api.invertPsilPrice(m1, 52.8);
assert.ok(Math.abs(p528 - 47200) < 1e-6);
assert.ok(Math.abs(api.psilAtPrice(m1, p528) - 52.8) < 1e-6);

// Test 2: Adapted URPD schema (array of {price_floor, price_ceil, supply})
const adapted = {
  date: '2026-12-04',
  close: 50000,
  buckets: Array.from({ length: 20 }, (_, i) => ({ price_floor: i * 5000, price_ceil: (i + 1) * 5000, supply: 50 }))
};
const m2 = api.normalizeBuckets(adapted);
assert.ok(Math.abs(api.invertPsilPrice(m2, 52.8) - 47200) < 1e-6);

// Test 3: Monotonicity & edge cases
assert.ok(api.invertPsilPrice(m1, 60) < api.invertPsilPrice(m1, 55));
assert.ok(api.invertPsilPrice(m1, 55) < api.invertPsilPrice(m1, 52.8));
assert.equal(api.normalizeBuckets({}), null);
assert.equal(api.invertPsilPrice(m1, 0), null);
assert.equal(api.invertPsilPrice(m1, 100), null);
console.log('LTH_PSIL price inversion tests passed (raw, adapted, interpolation, edge cases).');
