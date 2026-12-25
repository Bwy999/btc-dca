#!/usr/bin/env node
// Batch 2 regression suite verifying:
// a) assets/app.*.css excludes <noscript> body.booting/#fff override, and <noscript> is inside <body> (not <head>)
// b) Out-of-tree build.py split -> self-contained dir passing check_deploy.py --require-ledger (synced dca.html & ahr999.html, stale hash pruning) + clean build.py join roundtrip
// c) tests/syntax_check.py and tests/safari_compat.py scan external referenced assets/*.js and assets/*.css
// d) Polymarket year-end rollover: when curDaysLeft <= 14 (e.g. Dec 23, 2026), curYr + 1 (2027) is tried BEFORE curYr (2026), and "请更新 slug" is gone
// e) old-coins.html includes static data-r="2026" chip, dynamically inserts future years > 2026, filters 4-digit years safely (including 1-row years), and translates "YYYY 年" in EN mode
// f) English first-paint split optimization: i18n-boot.*.js is separate from ext-bundle.*.js, <head> preloads i18n-en.*.js only when BTC_LANG==="en", and ext-bundle defers in EN mode
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync, spawnSync } from 'node:child_process';

const CJK_RE = /[\u3400-\u9fff]/;

const srcHtml = fs.readFileSync('source/index.html', 'utf8');
const distHtml = fs.readFileSync('index.html', 'utf8');
const oldCoinsHtml = fs.readFileSync('old-coins.html', 'utf8');
const swJs = fs.readFileSync('sw.js', 'utf8');

let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
}

function splitHeadBody(html, label) {
  const headEnd = html.indexOf('</head>');
  const bodyStart = html.indexOf('<body');
  assert.ok(headEnd > 0 && bodyStart > headEnd, `${label}: valid </head> and <body> positions`);
  return {
    head: html.slice(0, headEnd),
    body: html.slice(bodyStart),
  };
}

// --- Mini DOM helper for deterministic offline VM execution of old-coins.html ---
function createMiniDom(html) {
  const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const toCamel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  const toKebab = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());

  class MiniText {
    constructor(val) {
      this.nodeType = 3;
      this.nodeName = '#text';
      this.nodeValue = String(val);
      this.parentNode = null;
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get textContent() { return this.nodeValue; }
    set textContent(v) { this.nodeValue = String(v ?? ''); }
  }

  class MiniElement {
    constructor(tagName, ownerDocument) {
      this.nodeType = 1;
      this.tagName = String(tagName).toUpperCase();
      this.nodeName = this.tagName;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
      this.attrs = new Map();
      this.listeners = new Map();
      this.style = {};
      this.clientWidth = this.tagName === 'DIV' || this.tagName === 'CANVAS' ? 640 : 120;
      this.clientHeight = this.tagName === 'DIV' || this.tagName === 'CANVAS' ? 260 : 36;
      this._value = undefined;
      const self = this;
      this.dataset = new Proxy({}, {
        get(_, prop) {
          if (typeof prop !== 'string') return undefined;
          const k = 'data-' + toKebab(prop);
          return self.attrs.has(k) ? self.attrs.get(k) : undefined;
        },
        set(_, prop, val) {
          self.attrs.set('data-' + toKebab(String(prop)), String(val));
          return true;
        },
        has(_, prop) {
          return typeof prop === 'string' && self.attrs.has('data-' + toKebab(prop));
        },
        deleteProperty(_, prop) {
          if (typeof prop === 'string') self.attrs.delete('data-' + toKebab(prop));
          return true;
        },
      });
      this.classList = {
        _list() { return (self.className || '').trim().split(/\s+/).filter(Boolean); },
        add(...cls) {
          const s = new Set(this._list());
          cls.forEach(c => c && s.add(c));
          self.className = [...s].join(' ');
        },
        remove(...cls) {
          const rm = new Set(cls);
          self.className = this._list().filter(c => !rm.has(c)).join(' ');
        },
        contains(c) { return this._list().includes(c); },
        toggle(c, force) {
          const has = this.contains(c);
          const next = force !== undefined ? !!force : !has;
          if (next) this.add(c); else this.remove(c);
          return next;
        },
      };
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get children() { return this.childNodes.filter(n => n.nodeType === 1); }
    get firstChild() { return this.childNodes[0] || null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
    get firstElementChild() { return this.children[0] || null; }
    get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const sibs = this.parentNode.children;
      const i = sibs.indexOf(this);
      return i >= 0 && i + 1 < sibs.length ? sibs[i + 1] : null;
    }
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const sibs = this.parentNode.children;
      const i = sibs.indexOf(this);
      return i > 0 ? sibs[i - 1] : null;
    }
    get id() { return this.attrs.get('id') || ''; }
    set id(v) { if (v === '' || v == null) this.attrs.delete('id'); else this.attrs.set('id', String(v)); }
    get className() { return this.attrs.get('class') || ''; }
    set className(v) { if (!v) this.attrs.delete('class'); else this.attrs.set('class', String(v)); }
    get hidden() { return this.attrs.has('hidden'); }
    set hidden(v) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
    get title() { return this.attrs.get('title') || ''; }
    set title(v) { this.attrs.set('title', String(v ?? '')); }
    get placeholder() { return this.attrs.get('placeholder') || ''; }
    set placeholder(v) { this.attrs.set('placeholder', String(v ?? '')); }
    get min() { return this.attrs.get('min') || ''; }
    set min(v) { this.attrs.set('min', String(v ?? '')); }
    get max() { return this.attrs.get('max') || ''; }
    set max(v) { this.attrs.set('max', String(v ?? '')); }
    get lang() { return this.attrs.get('lang') || ''; }
    set lang(v) { this.attrs.set('lang', String(v ?? '')); }
    get value() {
      if (this._value !== undefined) return this._value;
      if (this.tagName === 'SELECT') {
        const opts = this.querySelectorAll('option');
        const sel = opts.find(o => o.attrs.has('selected')) || opts[0];
        return sel ? (sel.attrs.get('value') ?? sel.textContent) : '';
      }
      return this.attrs.get('value') || '';
    }
    set value(v) { this._value = String(v ?? ''); }
    getAttribute(k) { const lk = k.toLowerCase(); return this.attrs.has(lk) ? this.attrs.get(lk) : null; }
    setAttribute(k, v) { this.attrs.set(k.toLowerCase(), String(v)); }
    hasAttribute(k) { return this.attrs.has(k.toLowerCase()); }
    removeAttribute(k) { this.attrs.delete(k.toLowerCase()); }
    appendChild(node) {
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
      return node;
    }
    insertBefore(node, ref) {
      if (!ref) return this.appendChild(node);
      if (node.parentNode) node.parentNode.removeChild(node);
      const idx = this.childNodes.indexOf(ref);
      if (idx < 0) return this.appendChild(node);
      node.parentNode = this;
      this.childNodes.splice(idx, 0, node);
      return node;
    }
    removeChild(node) {
      const idx = this.childNodes.indexOf(node);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        node.parentNode = null;
      }
      return node;
    }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    prepend(...nodes) {
      const first = this.firstChild;
      for (const n of nodes) {
        const item = typeof n === 'string' ? new MiniText(n) : n;
        this.insertBefore(item, first);
      }
    }
    append(...nodes) {
      for (const n of nodes) {
        this.appendChild(typeof n === 'string' ? new MiniText(n) : n);
      }
    }
    before(...nodes) {
      if (!this.parentNode) return;
      for (const n of nodes) {
        this.parentNode.insertBefore(typeof n === 'string' ? new MiniText(n) : n, this);
      }
    }
    after(...nodes) {
      if (!this.parentNode) return;
      const sibs = this.parentNode.childNodes;
      const idx = sibs.indexOf(this);
      const ref = sibs[idx + 1] || null;
      for (const n of nodes) {
        this.parentNode.insertBefore(typeof n === 'string' ? new MiniText(n) : n, ref);
      }
    }
    insertAdjacentElement(pos, el) {
      const p = pos.toLowerCase();
      if (p === 'beforebegin') this.before(el);
      else if (p === 'afterbegin') this.prepend(el);
      else if (p === 'beforeend') this.appendChild(el);
      else if (p === 'afterend') this.after(el);
      return el;
    }
    insertAdjacentHTML(pos, markup) {
      const frag = parseFragment(markup, this.ownerDocument);
      const p = pos.toLowerCase();
      if (p === 'beforebegin') this.before(...frag);
      else if (p === 'afterbegin') this.prepend(...frag);
      else if (p === 'beforeend') this.append(...frag);
      else if (p === 'afterend') this.after(...frag);
    }
    get textContent() {
      return this.childNodes.map(n => n.textContent).join('');
    }
    set textContent(v) {
      this.childNodes.forEach(n => { n.parentNode = null; });
      this.childNodes = v === '' || v == null ? [] : [Object.assign(new MiniText(String(v)), { parentNode: this })];
    }
    get innerHTML() {
      return this.childNodes.map(n => (n.nodeType === 3 ? n.nodeValue : `<${n.tagName.toLowerCase()}>${n.innerHTML}</${n.tagName.toLowerCase()}>`)).join('');
    }
    set innerHTML(markup) {
      this.childNodes.forEach(n => { n.parentNode = null; });
      this.childNodes = [];
      for (const n of parseFragment(String(markup ?? ''), this.ownerDocument)) this.appendChild(n);
    }
    addEventListener(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, []);
      this.listeners.get(ev).push(fn);
    }
    click() {
      const ev = { type: 'click', target: this, preventDefault() {}, stopPropagation() {} };
      for (let cur = this; cur; cur = cur.parentNode) {
        const list = cur.listeners && cur.listeners.get('click');
        if (list) for (const fn of list) fn.call(cur, ev);
      }
    }
    focus() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
    getContext(kind) {
      if (kind !== '2d') return null;
      const assertFinite = (...nums) => {
        for (const x of nums) assert.ok(Number.isFinite(x), `Canvas 2D received non-finite coord: ${x}`);
      };
      return {
        font: '', textBaseline: '', textAlign: '', fillStyle: '', strokeStyle: '', lineWidth: 1, lineJoin: '', globalAlpha: 1,
        setTransform(...a) { assertFinite(...a); },
        clearRect(x, y, w, h) { assertFinite(x, y, w, h); },
        beginPath() {},
        moveTo(x, y) { assertFinite(x, y); },
        lineTo(x, y) { assertFinite(x, y); },
        stroke() {},
        fillRect(x, y, w, h) { assertFinite(x, y, w, h); },
        fillText(_t, x, y) { assertFinite(x, y); },
        arc(x, y, r) { assertFinite(x, y, r); },
        rect(x, y, w, h) { assertFinite(x, y, w, h); },
        strokeRect(x, y, w, h) { assertFinite(x, y, w, h); },
        fill() {}, closePath() {}, save() {}, restore() {}, setLineDash() {},
        measureText: t => ({ width: String(t).length * 6 }),
      };
    }
    matches(selectorGroup) {
      return selectorGroup.split(',').some(s => matchCompoundChain(this, s.trim()));
    }
    closest(sel) {
      for (let cur = this; cur && cur.nodeType === 1; cur = cur.parentElement) {
        if (cur.matches(sel)) return cur;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const visit = node => {
        for (const ch of node.children) {
          if (ch.matches(sel)) out.push(ch);
          visit(ch);
        }
      };
      visit(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  function matchSingleSimple(el, part) {
    if (!part || part === '*') return true;
    let rem = part;
    const tagM = rem.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
    if (tagM) {
      if (el.tagName !== tagM[0].toUpperCase()) return false;
      rem = rem.slice(tagM[0].length);
    }
    const tokenRe = /#([a-zA-Z0-9_-]+)|\.([a-zA-Z0-9_-]+)|\[\s*([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\s*\]/g;
    let m;
    while ((m = tokenRe.exec(rem))) {
      if (m[1] && el.id !== m[1]) return false;
      if (m[2] && !el.classList.contains(m[2])) return false;
      if (m[3]) {
        const attrName = m[3].toLowerCase();
        if (!el.attrs.has(attrName)) return false;
        const expected = m[4] ?? m[5] ?? m[6];
        if (expected !== undefined && el.attrs.get(attrName) !== expected) return false;
      }
    }
    return true;
  }

  function matchCompoundChain(el, sel) {
    if (!sel) return false;
    const tokens = sel.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/);
    let cur = el;
    if (!matchSingleSimple(cur, tokens[tokens.length - 1])) return false;
    let i = tokens.length - 2;
    while (i >= 0) {
      if (tokens[i] === '>') {
        const need = tokens[i - 1];
        cur = cur.parentElement;
        if (!cur || !matchSingleSimple(cur, need)) return false;
        i -= 2;
      } else {
        const need = tokens[i];
        let anc = cur.parentElement;
        while (anc && !matchSingleSimple(anc, need)) anc = anc.parentElement;
        if (!anc) return false;
        cur = anc;
        i -= 1;
      }
    }
    return true;
  }

  function decodeEntities(s) {
    return s.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  }

  function parseFragment(markup, doc) {
    const clean = markup.replace(/<!--[\s\S]*?-->/g, '');
    const root = new MiniElement('fragment', doc);
    const stack = [root];
    const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g;
    let lastIdx = 0;
    let m;
    while ((m = tagRe.exec(clean))) {
      if (m.index > lastIdx) {
        const txt = decodeEntities(clean.slice(lastIdx, m.index));
        if (txt) stack[stack.length - 1].appendChild(new MiniText(txt));
      }
      const full = m[0];
      const tag = m[1].toLowerCase();
      const attrStr = m[2] || '';
      if (full.startsWith('</')) {
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k].tagName === tag.toUpperCase()) {
            stack.length = k;
            break;
          }
        }
      } else {
        const el = new MiniElement(tag, doc);
        const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+)))?/g;
        let am;
        while ((am = attrRe.exec(attrStr))) {
          el.setAttribute(am[1], decodeEntities(am[2] ?? am[3] ?? am[4] ?? ''));
        }
        stack[stack.length - 1].appendChild(el);
        const selfClose = /\/\s*>$/.test(full) || VOID_TAGS.has(tag);
        if (!selfClose && (tag === 'script' || tag === 'style')) {
          const closeTag = `</${tag}>`;
          const closeIdx = clean.toLowerCase().indexOf(closeTag, tagRe.lastIndex);
          if (closeIdx >= 0) {
            el.appendChild(new MiniText(clean.slice(tagRe.lastIndex, closeIdx)));
            tagRe.lastIndex = closeIdx + closeTag.length;
          }
        } else if (!selfClose) {
          stack.push(el);
        }
      }
      lastIdx = tagRe.lastIndex;
    }
    if (lastIdx < clean.length) {
      const tail = decodeEntities(clean.slice(lastIdx));
      if (tail) stack[stack.length - 1].appendChild(new MiniText(tail));
    }
    return [...root.childNodes];
  }

  const document = {
    title: '',
    listeners: new Map(),
    documentElement: null,
    head: null,
    body: null,
    createElement(t) { return new MiniElement(t, document); },
    createTextNode(v) { return new MiniText(v); },
    addEventListener(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, []);
      this.listeners.get(ev).push(fn);
    },
    getElementById(id) {
      return this.documentElement.querySelector(`#${id}`);
    },
    querySelector(sel) { return this.documentElement.querySelector(sel); },
    querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); },
    createTreeWalker(root, whatToShow) {
      const nodes = [];
      const collect = n => {
        for (const ch of n.childNodes || []) {
          if (ch.nodeType === 1 && (ch.tagName === 'SCRIPT' || ch.tagName === 'STYLE')) continue;
          if ((whatToShow === 4 || whatToShow === undefined) && ch.nodeType === 3) nodes.push(ch);
          else if (whatToShow === 1 && ch.nodeType === 1) nodes.push(ch);
          else if (whatToShow === 5 && (ch.nodeType === 1 || ch.nodeType === 3)) nodes.push(ch);
          if (ch.nodeType === 1) collect(ch);
        }
      };
      collect(root);
      let idx = -1;
      return {
        nextNode() {
          idx += 1;
          return idx < nodes.length ? nodes[idx] : null;
        },
      };
    },
  };

  const parsed = parseFragment(html, document);
  const htmlEl = parsed.find(n => n.nodeType === 1 && n.tagName === 'HTML') || new MiniElement('html', document);
  document.documentElement = htmlEl;
  document.head = htmlEl.querySelector('head') || new MiniElement('head', document);
  document.body = htmlEl.querySelector('body') || new MiniElement('body', document);
  const titleEl = document.head.querySelector('title');
  if (titleEl) document.title = titleEl.textContent;
  return { document, toCamel };
}

// ============================================================================
// Suite (a): <noscript> placement & assets/app.*.css isolation
// ============================================================================
await check('a) <noscript> lives in <body> (not <head>) and assets/app.*.css has no body.booting/#fff override', () => {
  for (const [label, html] of [['source/index.html', srcHtml], ['index.html', distHtml]]) {
    const { head, body } = splitHeadBody(html, label);
    assert.equal(head.includes('<noscript'), false, `${label} <head> must NOT contain <noscript>`);
    assert.ok(body.includes('<noscript'), `${label} <body> must contain <noscript>`);
  }

  const cssMatch = distHtml.match(/<link\b[^>]*rel="stylesheet"[^>]*href="(assets\/app\.[0-9a-f]{10}\.css)"/);
  assert.ok(cssMatch, 'index.html references hashed assets/app.<hash>.css');
  const appCss = fs.readFileSync(cssMatch[1], 'utf8');
  assert.equal(appCss.includes('body.booting{display:block!important'), false, 'app.css must not leak <noscript> display:block!important');
  assert.equal(/body\.booting\{[^}]*#fff/i.test(appCss), false, 'app.css must not leak <noscript> background:#fff');
  assert.equal(/body\.booting\{[^}]*display:\s*block\s*!important/i.test(appCss), false, 'app.css must not force body.booting visible');

  // Verify no stray duplicate app.*.css hashes remain in ./assets
  const appCssFiles = fs.readdirSync('assets').filter(f => /^app\.[0-9a-f]{10}\.css$/.test(f));
  assert.equal(appCssFiles.length, 1, `expected exactly 1 app.*.css in assets/, found: ${appCssFiles.join(', ')}`);
});

// ============================================================================
// Suite (b): Out-of-tree build.py split, check_deploy.py --require-ledger, stale pruning & join roundtrip
// ============================================================================
await check('b) Out-of-tree build.py split passes check_deploy.py --require-ledger, syncs dca/ahr999, prunes stale hashes & joins cleanly', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sg_b2_split_'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true });
    const staleAsset = path.join(outDir, 'assets', 'stale-ghost.0123456789.js');
    fs.writeFileSync(staleAsset, '// stale old hash\n', 'utf8');

    execFileSync('python3', ['tools/build.py', 'split', 'source/index.html', outDir], { encoding: 'utf8' });

    // Stale hash pruned
    assert.equal(fs.existsSync(staleAsset), false, 'build.py split must prune stale hashed files in out/assets');

    // Out-of-tree directory passes check_deploy.py --require-ledger with 0 errors
    const chk = spawnSync('python3', ['tools/check_deploy.py', outDir, '--require-ledger'], { encoding: 'utf8' });
    assert.equal(chk.status, 0, `check_deploy.py --require-ledger failed:\n${chk.stdout}\n${chk.stderr}`);

    // Standalone pages & assets copied into outDir
    for (const reqFile of ['index.html', 'sw.js', 'vhe.html', 'dca.html', 'ahr999.html', 'old-coins.html', 'apple-touch-icon.png', 'btc-logo.png', 'manifest.webmanifest']) {
      assert.ok(fs.existsSync(path.join(outDir, reqFile)), `out-of-tree split must include ${reqFile}`);
    }

    // dca.html has synced #dcaLedgerCore matching source/index.html
    const srcCore = srcHtml.match(/<script id="dcaLedgerCore">[\s\S]*?<\/script>/);
    const outDcaCore = fs.readFileSync(path.join(outDir, 'dca.html'), 'utf8').match(/<script id="dcaLedgerCore">[\s\S]*?<\/script>/);
    assert.ok(srcCore && outDcaCore, '#dcaLedgerCore present in source/index.html and out/dca.html');
    assert.equal(outDcaCore[0], srcCore[0], 'out/dca.html #dcaLedgerCore must match source/index.html');

    // ahr999.html references the exact emitted seed-cycle.<hash>.js
    const outIndex = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    const seedMatch = outIndex.match(/SEED_CYCLE_SRC="(assets\/seed-cycle\.[0-9a-f]{10}\.js)"/);
    assert.ok(seedMatch, 'out/index.html defines SEED_CYCLE_SRC');
    const outAhr = fs.readFileSync(path.join(outDir, 'ahr999.html'), 'utf8');
    assert.ok(outAhr.includes(seedMatch[1]), `out/ahr999.html must reference synced ${seedMatch[1]}`);

    // build.py join roundtrip succeeds cleanly and passes syntax_check.py
    const joinedPath = path.join(tmpRoot, 'joined.html');
    execFileSync('python3', ['tools/build.py', 'join', outDir, joinedPath], { encoding: 'utf8' });
    const joinedHtml = fs.readFileSync(joinedPath, 'utf8');
    assert.equal(joinedHtml.includes('data-inline='), false, 'joined HTML must strip all data-inline attributes');
    assert.equal(joinedHtml.includes('window.EXT_SRC='), false, 'joined HTML must inline ext-bundle');
    assert.equal(joinedHtml.includes('window.I18N_SRC='), false, 'joined HTML must inline i18n-en');
    assert.ok(joinedHtml.includes('window.I18N_EN='), 'joined HTML restores window.I18N_EN');
    assert.ok(joinedHtml.includes('window.setSiteLang=') && joinedHtml.includes('window.i18nText='), 'joined HTML restores i18n-boot inline');
    assert.ok(joinedHtml.includes('const CYCLE_SEED={'), 'joined HTML restores CYCLE_SEED inline');

    const syn = spawnSync('python3', ['tests/syntax_check.py', joinedPath], { encoding: 'utf8' });
    assert.equal(syn.status, 0, `joined HTML failed syntax_check.py:\n${syn.stdout}\n${syn.stderr}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// Suite (c): syntax_check.py & safari_compat.py scan external referenced assets/*.js & *.css
// ============================================================================
await check('c) syntax_check.py and safari_compat.py scan external assets/*.js and assets/*.css', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sg_b2_scan_'));
  try {
    const assetsDir = path.join(tmpRoot, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    // 1) Baseline clean external JS & CSS passes both tools
    fs.writeFileSync(path.join(assetsDir, 'ok.js'), 'window.__ok = 1;\n', 'utf8');
    fs.writeFileSync(path.join(assetsDir, 'ok2.js'), 'window.__ok2 = 2;\n', 'utf8');
    fs.writeFileSync(path.join(assetsDir, 'ok.css'), 'body { color: #111; }\n', 'utf8');
    const cleanHtml = path.join(tmpRoot, 'clean.html');
    fs.writeFileSync(cleanHtml, [
      '<!doctype html><html><head><link rel="stylesheet" href="./assets/ok.css" /></head>',
      '<body><script>window.EXT_SRC="assets/ok2.js";</script><script defer src="./assets/ok.js"></script></body></html>',
    ].join('\n'), 'utf8');
    assert.equal(spawnSync('python3', ['tests/syntax_check.py', cleanHtml], { encoding: 'utf8' }).status, 0, 'clean mini HTML passes syntax_check.py');
    assert.equal(spawnSync('python3', ['tests/safari_compat.py', cleanHtml, '--ios', '17.0'], { encoding: 'utf8' }).status, 0, 'clean mini HTML passes safari_compat.py');

    // 2) Broken external JS referenced via <script src="..."> MUST fail syntax_check.py
    fs.writeFileSync(path.join(assetsDir, 'broken_src.js'), 'function brokenSyntax( {\n  return 1;\n}\n', 'utf8');
    const badSrcHtml = path.join(tmpRoot, 'bad_src.html');
    fs.writeFileSync(badSrcHtml, '<!doctype html><html><body><script>var ok=1;</script><script defer src="assets/broken_src.js"></script></body></html>', 'utf8');
    const resBadSrc = spawnSync('python3', ['tests/syntax_check.py', badSrcHtml], { encoding: 'utf8' });
    assert.notEqual(resBadSrc.status, 0, 'syntax_check.py must return non-zero on broken external <script src>');

    // 3) Broken external JS referenced via loader variable (EXT_SRC) MUST fail syntax_check.py
    fs.writeFileSync(path.join(assetsDir, 'broken_var.js'), 'const x = ;\n', 'utf8');
    const badVarHtml = path.join(tmpRoot, 'bad_var.html');
    fs.writeFileSync(badVarHtml, '<!doctype html><html><body><script>window.EXT_SRC="assets/broken_var.js";</script></body></html>', 'utf8');
    const resBadVar = spawnSync('python3', ['tests/syntax_check.py', badVarHtml], { encoding: 'utf8' });
    assert.notEqual(resBadVar.status, 0, 'syntax_check.py must return non-zero on broken external EXT_SRC JS');

    // 4) Unguarded Safari 99 API in external JS (<script src>) + external CSS feature MUST be caught by safari_compat.py
    fs.writeFileSync(path.join(assetsDir, 'unguarded.js'), 'function boot(){ requestIdleCallback(function(){}); }\nboot();\n', 'utf8');
    fs.writeFileSync(path.join(assetsDir, 'modern.css'), 'input { field-sizing: content; }\n', 'utf8');
    const badSafariHtml = path.join(tmpRoot, 'bad_safari.html');
    fs.writeFileSync(badSafariHtml, [
      '<!doctype html><html><head><link href="assets/modern.css" rel="stylesheet" /></head>',
      '<body><script defer src="assets/unguarded.js"></script></body></html>',
    ].join('\n'), 'utf8');
    const resSafari = spawnSync('python3', ['tests/safari_compat.py', badSafariHtml, '--ios', '17.0'], { encoding: 'utf8' });
    assert.notEqual(resSafari.status, 0, 'safari_compat.py must return non-zero on unguarded Safari 99 API in external JS');
    assert.ok(resSafari.stdout.includes('field-sizing'), `safari_compat.py must scan external CSS stylesheet (got: ${resSafari.stdout})`);

    // 5) Unguarded Safari 99 API in external JS referenced via loader var (EXT_SRC) MUST fail safari_compat.py
    fs.writeFileSync(path.join(assetsDir, 'unguarded_ext.js'), 'scheduler.postTask(function(){});\n', 'utf8');
    const badSafariVarHtml = path.join(tmpRoot, 'bad_safari_var.html');
    fs.writeFileSync(badSafariVarHtml, '<!doctype html><html><body><script>window.EXT_SRC="assets/unguarded_ext.js";</script></body></html>', 'utf8');
    const resSafariVar = spawnSync('python3', ['tests/safari_compat.py', badSafariVarHtml, '--ios', '17.0'], { encoding: 'utf8' });
    assert.notEqual(resSafariVar.status, 0, 'safari_compat.py must return non-zero on unguarded Safari 99 API in EXT_SRC');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// Suite (d): Polymarket year-end rollover (curDaysLeft <= 14 -> curYr + 1 before curYr, no "请更新 slug")
// ============================================================================
await check('d) Polymarket rollover puts curYr+1 (2027) before curYr (2026) when curDaysLeft <= 14 and removes "请更新 slug"', async () => {
  assert.equal(srcHtml.includes('请更新 slug'), false, 'source/index.html must not contain developer note "请更新 slug"');
  const appJsMatch = distHtml.match(/<script\b[^>]*src="(assets\/app\.[0-9a-f]{10}\.js)"/);
  assert.ok(appJsMatch, 'index.html references assets/app.<hash>.js');
  const appJs = fs.readFileSync(appJsMatch[1], 'utf8');
  assert.equal(appJs.includes('请更新 slug'), false, 'built app.js must not contain "请更新 slug"');

  // Slice the Polymarket task(2, async () => { ... }) block from source/index.html
  const slugIdx = srcHtml.indexOf('what-price-will-bitcoin-hit-before-');
  assert.ok(slugIdx > 0, 'Polymarket slug builder found in source/index.html');
  const taskStart = srcHtml.lastIndexOf('task(2,', slugIdx);
  const nextTask = srcHtml.indexOf('task(2,', slugIdx);
  assert.ok(taskStart > 0 && nextTask > taskStart, 'Polymarket task(2, ...) boundaries found');
  const polyTaskCode = srcHtml.slice(taskStart, nextTask);

  async function runPolymarketAt(isoNow, responder) {
    const fixedNow = Date.parse(isoNow);
    const RealDate = Date;
    class FakeDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) super(fixedNow);
        else super(...args);
      }
      static now() { return fixedNow; }
      static parse(s) { return RealDate.parse(s); }
      static UTC(...a) { return RealDate.UTC(...a); }
    }
    let capturedFn = null;
    const requestedUrls = [];
    const healthRecords = [];
    const ctx = vm.createContext({
      Date: FakeDate,
      Math, Number, String, Array, Object, JSON, Error, RegExp, isFinite,
      POLYMARKET_DOWN_PRICE: 50000,
      POLYMARKET_UP_PRICE: 150000,
      POLYMARKET_YEAR: 2026,
      POLYMARKET_EVENT_SLUG: '',
      POLYMARKET_EVENT_END: 0,
      POLYMARKET_MARKET_KEY: '',
      HEALTH: { '概率': { ts: fixedNow - 60000 } },
      result: {},
      fallback: { prob50: 22, prob90: 33 },
      task: (_tier, fn) => { capturedFn = fn; },
      fetchAny: async (urls) => {
        requestedUrls.push(urls[0]);
        return responder(urls[0]);
      },
      markHealth: (key, status, detail) => {
        healthRecords.push({ key, status, detail });
      },
      carryFields: (res, fb, _name, fields) => {
        for (const f of fields) if (fb[f] != null) res[f] = fb[f];
      },
    });
    vm.runInContext(polyTaskCode, ctx);
    assert.equal(typeof capturedFn, 'function', 'Polymarket task registered');
    await capturedFn();
    return { ctx, requestedUrls, healthRecords };
  }

  const openMarketsPayload = {
    markets: [
      { closed: false, archived: false, active: true, groupItemTitle: '↓ 50,000', question: 'Will Bitcoin dip below $50,000?', outcomes: '["Yes","No"]', outcomePrices: '["0.28","0.72"]' },
      { closed: false, archived: false, active: true, groupItemTitle: '↑ 150,000', question: 'Will Bitcoin reach $150,000?', outcomes: '["Yes","No"]', outcomePrices: '["0.41","0.59"]' },
    ],
  };

  // Case 1: Dec 23, 2026 (curDaysLeft = 9 <= 14) -> 2027 candidates MUST come BEFORE 2026 candidates
  const dec23Open = await runPolymarketAt('2026-12-23T00:30:00Z', async () => openMarketsPayload);
  assert.ok(
    dec23Open.requestedUrls[0].includes('before-2028') || dec23Open.requestedUrls[0].includes('in-2027'),
    `Expected 2027 market to be queried FIRST on Dec 23, 2026, got: ${dec23Open.requestedUrls[0]}`
  );
  assert.equal(dec23Open.ctx.POLYMARKET_YEAR, 2027, 'Picked 2027 Polymarket event when open on Dec 23, 2026');
  assert.equal(dec23Open.healthRecords[0]?.status, 'ok', 'Picked 2027 market marks health "ok" instead of "stale"');

  // Case 2: Dec 23, 2026 when 2027 market is not open yet -> tries 2027 first, then falls back cleanly to 2026
  const dec23Fallback = await runPolymarketAt('2026-12-23T00:30:00Z', async (url) => {
    if (url.includes('2028') || url.includes('in-2027')) throw new Error('2027 not yet listed');
    return openMarketsPayload;
  });
  const first2027Idx = dec23Fallback.requestedUrls.findIndex(u => u.includes('before-2028') || u.includes('in-2027'));
  const first2026Idx = dec23Fallback.requestedUrls.findIndex(u => u.includes('before-2027') || u.includes('in-2026'));
  assert.ok(first2027Idx === 0 && first2026Idx > first2027Idx, `2027 must precede 2026 in candidate order: ${dec23Fallback.requestedUrls.join(' -> ')}`);
  assert.equal(dec23Fallback.ctx.POLYMARKET_YEAR, 2026, 'Falls back to 2026 when 2027 has no open markets');

  // Case 3: Dec 23, 2026 offline error -> user-facing rollover copy (no "请更新 slug")
  const dec23Offline = await runPolymarketAt('2026-12-23T00:30:00Z', async () => { throw new Error('offline'); });
  const staleMsg = dec23Offline.healthRecords.find(r => r.status === 'stale')?.detail || '';
  assert.ok(staleMsg.length > 0 && !staleMsg.includes('请更新 slug'), `Unexpected offline stale message: ${staleMsg}`);
});

// ============================================================================
// Suite (e): old-coins.html static 2026 chip, dynamic >2026 years & EN translation of "YYYY 年"
// ============================================================================
await check('e) old-coins.html has static 2026 chip, dynamically adds >2026 years, filters 4-digit years & translates "YYYY 年"', async () => {
  // 1) Static HTML chip bar check
  const qrMatch = oldCoinsHtml.match(/<div\b[^>]*id="quickRanges"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(qrMatch, '#quickRanges container present in old-coins.html');
  const staticChips = [...qrMatch[1].matchAll(/<button\b[^>]*\bdata-r="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)].map(m => ({
    r: m[1],
    label: m[2].trim(),
  }));
  const idx2026 = staticChips.findIndex(c => c.r === '2026');
  const idx2025 = staticChips.findIndex(c => c.r === '2025');
  assert.ok(idx2026 >= 0, 'static HTML includes data-r="2026" chip');
  assert.ok(idx2026 < idx2025, 'data-r="2026" chip is positioned before data-r="2025"');
  assert.equal(staticChips[idx2026].label, '2026 年', 'static 2026 chip has Chinese label "2026 年"');

  // 2) Execute old-coins.html inline script in VM with 120 rows ending in 2027-01-01 (both EN and ZH modes)
  const scripts = [...oldCoinsHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const mainScript = scripts[scripts.length - 1];
  assert.ok(mainScript && mainScript.includes('quickRanges'), 'found old-coins.html main inline script');

  // Build 120 mock rows across 2025, 2026, and a single early-January row in 2027 (2027-01-01)
  const mockRows = [];
  for (let i = 0; i < 60; i++) {
    const day = `2025-${String(Math.floor(i / 28) + 10).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`;
    mockRows.push([day, 88000 + i * 50, 0.5, -200, 120000000, [50, 50, 50, 1200, 300, 100, 50, 20, 10, 5, 2, 1]]);
  }
  for (let i = 0; i < 60; i++) {
    const day = `2026-${String(Math.floor(i / 28) + 10).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`;
    mockRows.push([day, 95000 + i * 50, 0.8, -800, 350000000, [60, 60, 60, 5500, 600, 100, 50, 20, 10, 5, 2, 1]]);
  }
  // Single early-January 2027 row to test dynamic >2026 year insertion AND 1-row canvas/range edge case!
  mockRows.push(['2027-01-01', 105000, 1.1, -900, 410000000, [40, 40, 40, 6200, 500, 100, 50, 20, 10, 5, 2, 1]]);

  async function bootOldCoins(lang) {
    const { document } = createMiniDom(oldCoinsHtml);
    const store = new Map([['btc_lang_v1', lang]]);
    const win = {
      BTC_LANG: lang,
      indexedDB: null,
      devicePixelRatio: 1,
      addEventListener() {},
      matchMedia: () => ({ matches: false }),
    };
    const ctx = vm.createContext({
      window: win,
      document,
      NodeFilter: { SHOW_TEXT: 4 },
      localStorage: {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
      },
      navigator: { language: lang === 'en' ? 'en-US' : 'zh-CN' },
      location: { protocol: 'http:', reload() {} },
      getComputedStyle: () => ({ getPropertyValue: () => '#666' }),
      matchMedia: () => ({ matches: false }),
      fetch: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ v: 1, pm: '1w/7', rows: mockRows }),
        text: async () => JSON.stringify({ v: 1, pm: '1w/7', rows: mockRows }),
      }),
      URL,
      Blob: class FakeBlob { constructor(p) { this.parts = p; } },
      setTimeout: () => 0,
      clearTimeout: () => {},
      console, Math, Date, Number, String, Array, Object, JSON, RegExp, Error, Promise, isFinite, parseFloat, parseInt,
    });
    win.document = document;
    win.getComputedStyle = ctx.getComputedStyle;
    vm.runInContext(mainScript, ctx);
    // Flush microtasks for async loadData(false)
    for (let i = 0; i < 10; i++) await Promise.resolve();
    return { document };
  }

  // Test EN mode
  const enBoot = await bootOldCoins('en');
  const enChips = enBoot.document.querySelectorAll('#quickRanges [data-r]');
  const enChipMap = new Map(enChips.map(b => [b.getAttribute('data-r'), b.textContent.trim()]));
  assert.equal(enChipMap.get('2026'), '2026', 'EN mode translates "2026 年" chip to "2026"');
  assert.equal(enChipMap.get('2025'), '2025', 'EN mode translates "2025 年" chip to "2025"');
  assert.ok(enChipMap.has('2027'), 'old-coins.html dynamically inserts data-r="2027" when rows contain 2027');
  assert.equal(enChipMap.get('2027'), '2027', 'Dynamic 2027 chip has clean English label "2027" in EN mode');
  const enOrder = enChips.map(b => b.getAttribute('data-r'));
  assert.ok(enOrder.indexOf('2027') < enOrder.indexOf('2026'), `2027 chip must appear before 2026 chip (got: ${enOrder.join(', ')})`);
  for (const [r, txt] of enChipMap.entries()) {
    assert.equal(CJK_RE.test(txt), false, `EN quickRange chip [${r}] leaked CJK: "${txt}"`);
  }

  // Clicking 2026 and 1-row 2027 chip updates date range & draws chart without NaN or errors
  const btn2026 = enChips.find(b => b.getAttribute('data-r') === '2026');
  btn2026.click();
  assert.equal(enBoot.document.getElementById('dateStart').value, '2026-01-01', 'Clicking 2026 chip sets start to 2026-01-01');
  assert.ok(enBoot.document.getElementById('dateEnd').value.startsWith('2026-'), `Clicking 2026 chip sets 2026 end date (got: ${enBoot.document.getElementById('dateEnd').value})`);

  const btn2027 = enChips.find(b => b.getAttribute('data-r') === '2027');
  btn2027.click();
  assert.equal(enBoot.document.getElementById('dateStart').value, '2027-01-01', 'Clicking dynamic 2027 chip sets start to 2027-01-01');
  assert.ok(enBoot.document.getElementById('dateEnd').value.startsWith('2027-'), `Clicking dynamic 2027 chip sets 2027 end date (got: ${enBoot.document.getElementById('dateEnd').value})`);

  // Test ZH mode dynamic chip label
  const zhBoot = await bootOldCoins('zh');
  const btn2027Zh = zhBoot.document.querySelector('#quickRanges [data-r="2027"]');
  assert.ok(btn2027Zh, 'ZH mode also inserts dynamic 2027 chip');
  assert.equal(btn2027Zh.textContent.trim(), '2027 年', 'Dynamic 2027 chip uses "2027 年" in ZH mode');
});

// ============================================================================
// Suite (f): English first-paint split optimization (separate i18n-boot + <head> i18n-en preload)
// ============================================================================
await check('f) i18n-boot is split out of ext-bundle, precached in sw.js, and <head> preloads i18n-en only when BTC_LANG==="en"', () => {
  // 1) i18n-boot.<hash>.js is emitted as its own deferred script in index.html
  const bootTagMatch = distHtml.match(/<script\b[^>]*\bdefer\b[^>]*\bsrc="(assets\/i18n-boot\.[0-9a-f]{10}\.js)"[^>]*><\/script>/);
  assert.ok(bootTagMatch, 'index.html includes <script defer src="assets/i18n-boot.<hash>.js">');
  const bootPath = bootTagMatch[1];
  const bootCode = fs.readFileSync(bootPath, 'utf8');
  assert.ok(bootCode.includes('window.setSiteLang=') && bootCode.includes('window.i18nText='), 'i18n-boot.*.js contains translator runtime');
  assert.ok(bootCode.length < 25000, `i18n-boot.*.js should remain small (<25KB), got ${bootCode.length} bytes`);

  // Precached in sw.js ASSETS
  const swAssetsBlock = swJs.match(/\/\*ASSETS\*\/([\s\S]*?)\/\*END\*\//);
  assert.ok(swAssetsBlock && swAssetsBlock[1].includes(`./${bootPath}`), `sw.js ASSETS must precache ./${bootPath}`);

  // 2) ext-bundle.<hash>.js no longer traps i18n translator at its tail, and ext_loader no longer forces synchronous EN load
  const extLoaderMatch = distHtml.match(/<script\b[^>]*>window\.EXT_SRC="(assets\/ext-bundle\.[0-9a-f]{10}\.js)"([\s\S]*?)<\/script>/);
  assert.ok(extLoaderMatch, 'index.html contains EXT_SRC loader');
  const extBundleCode = fs.readFileSync(extLoaderMatch[1], 'utf8');
  assert.equal(extBundleCode.includes('window.setSiteLang='), false, 'ext-bundle.*.js must NOT contain window.setSiteLang');
  assert.equal(extBundleCode.includes('window.i18nText='), false, 'ext-bundle.*.js must NOT contain window.i18nText');
  assert.equal(/BTC_LANG\s*===\s*["']en["']\s*\)\s*\{\s*load\(\)/.test(extLoaderMatch[2]), false, 'ext_loader must not eagerly load 800KB ext-bundle on BTC_LANG==="en"');

  // 3) <head> contains conditional preload for i18n-en.<hash>.js when window.BTC_LANG === "en"
  const { head } = splitHeadBody(distHtml, 'index.html');
  const i18nSrcMatch = distHtml.match(/window\.I18N_SRC="(assets\/i18n-en\.[0-9a-f]{10}\.js)"/);
  assert.ok(i18nSrcMatch, 'index.html defines I18N_SRC');
  const i18nEnPath = i18nSrcMatch[1];

  const headPreloadScript = head.match(/<script\b[^>]*data-inline="i18n-preload"[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(headPreloadScript, '<head> contains <script data-inline="i18n-preload">');

  function runHeadPreload(lang) {
    const appended = [];
    const ctx = vm.createContext({
      window: { BTC_LANG: lang },
      document: {
        createElement: tag => ({ tagName: tag.toUpperCase(), rel: '', as: '', href: '' }),
        head: { appendChild: el => appended.push(el) },
      },
    });
    vm.runInContext(headPreloadScript[1], ctx);
    return appended;
  }

  // Chinese mode: 0 preloads appended
  assert.equal(runHeadPreload('zh').length, 0, 'BTC_LANG="zh" must NOT preload i18n-en.js');

  // English mode: preloads exact active i18n-en.<hash>.js in <head>
  const enAppended = runHeadPreload('en');
  assert.equal(enAppended.length, 1, 'BTC_LANG="en" appends preload link in <head>');
  assert.equal(enAppended[0].rel, 'preload');
  assert.equal(enAppended[0].as, 'script');
  assert.ok(enAppended[0].href.endsWith(i18nEnPath), `Expected preload href to target ${i18nEnPath}, got ${enAppended[0].href}`);

  // 4) Translator runtime + I18N_EN dictionary translates Batch 2 key strings & preserves PROPER capitalization ("First Passage")
  const i18nDictCode = fs.readFileSync(i18nEnPath, 'utf8');
  const trWin = {
    BTC_LANG: 'en',
    addEventListener() {},
    dispatchEvent() {},
  };
  const trDoc = {
    title: 'Sats Garden',
    addEventListener() {},
    createElement: () => ({}),
    head: { appendChild() {} },
    documentElement: { lang: 'en', dataset: { tab: 'now' }, classList: { add() {}, remove() {} } },
    body: { children: [], querySelectorAll: () => [] },
    querySelectorAll: () => [],
    createTreeWalker: () => ({ nextNode: () => null }),
  };
  const trCtx = vm.createContext({
    window: trWin,
    document: trDoc,
    location: { reload() {} },
    localStorage: { getItem: () => 'en', setItem() {} },
    navigator: { language: 'en-US' },
    MutationObserver: class { observe() {} },
    WeakMap, Event: class { constructor(t) { this.type = t; } },
    performance: { now: () => 0 },
    setTimeout: () => 0,
  });
  vm.runInContext(i18nDictCode, trCtx);
  vm.runInContext(bootCode, trCtx);
  assert.equal(typeof trWin.i18nText, 'function', 'i18n-boot exports window.i18nText');

  const fpTranslated = trWin.i18nText('首次触及概率（First Passage）· 非期权 Delta');
  assert.equal(CJK_RE.test(fpTranslated), false, `First Passage label leaked CJK: ${fpTranslated}`);
  assert.ok(fpTranslated.includes('First Passage'), `PROPER capitalization must preserve "First Passage" (got: ${fpTranslated})`);

  for (const sample of [
    '价格概率分析',
    '关闭离线提示',
    '尾部事件区 · 已低于 2% 线',
    '解析失败 · 用快照',
    '固定分界 · 样本内',
  ]) {
    const out = trWin.i18nText(sample);
    assert.equal(CJK_RE.test(out), false, `window.i18nText failed to translate "${sample}" -> "${out}"`);
  }
});

console.log(`PASS batch2_regression.mjs: ${passed} suites passed`);
