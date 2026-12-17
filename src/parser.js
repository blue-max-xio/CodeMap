// Heuristic, dependency-free symbol and import extraction.
// Tree-sitter would be more precise; this trades precision for zero install cost,
// which matters because the whole product is "npx it and it works".

const MAX_LINE_SYMBOLS = 400;

function uniqBy(list, key) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const k = key(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

function countLoc(source) {
  let n = 0;
  for (const line of source.split('\n')) if (line.trim()) n++;
  return n;
}

// Walks JS/TS source tracking brace depth per line so we can ignore nested
// declarations. Strings, template literals and comments are skipped.
function jsDepths(source) {
  const lines = source.split('\n');
  const depths = new Array(lines.length);
  let depth = 0;
  let state = null;
  for (let ln = 0; ln < lines.length; ln++) {
    depths[ln] = depth;
    const line = lines[ln];
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const next = line[i + 1];
      if (state === 'block') {
        if (ch === '*' && next === '/') { state = null; i++; }
        continue;
      }
      if (state === 'line') continue;
      if (state === 'single' || state === 'double' || state === 'template') {
        const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
        if (ch === '\\') { i++; continue; }
        if (ch === quote) state = null;
        continue;
      }
      if (ch === '/' && next === '/') { state = 'line'; continue; }
      if (ch === '/' && next === '*') { state = 'block'; i++; continue; }
      if (ch === "'") { state = 'single'; continue; }
      if (ch === '"') { state = 'double'; continue; }
      if (ch === '`') { state = 'template'; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') depth = Math.max(0, depth - 1);
    }
    if (state === 'line') state = null;
  }
  return depths;
}

const JS_SYMBOLS = [
  [/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, 'function'],
  [/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, 'class'],
  [/^(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/, 'interface'],
  [/^(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/, 'type'],
  [/^(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/, 'enum'],
  [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/, 'function'],
  [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=/, 'const'],
];

function parseJsTs(source) {
  const depths = jsDepths(source);
  const lines = source.split('\n');
  const symbols = [];
  for (let i = 0; i < lines.length && symbols.length < MAX_LINE_SYMBOLS; i++) {
    if (depths[i] !== 0) continue;
    const line = lines[i].trim();
    if (!line || line.startsWith('//') || line.startsWith('*')) continue;
    for (const [re, kind] of JS_SYMBOLS) {
      const m = line.match(re);
      if (m) {
        symbols.push({ name: m[1], kind, line: i + 1 });
        break;
      }
    }
  }

  const specs = [];
  const patterns = [
    /(?:^|[\n;{}])\s*(?:import|export)\s+(?:type\s+)?[\s\S]{0,400}?\bfrom\s*['"]([^'"]+)['"]/g,
    /(?:^|[\n;{}])\s*import\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    for (const m of source.matchAll(re)) {
      const line = source.slice(0, m.index).split('\n').length;
      specs.push({ spec: m[1], line });
    }
  }
  return { symbols, imports: uniqBy(specs, (s) => s.spec) };
}

function parsePython(source) {
  const lines = source.split('\n');
  const symbols = [];
  const imports = [];
  const classStack = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const indent = line.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
    while (classStack.length && indent <= classStack[classStack.length - 1].indent) classStack.pop();

    const cls = line.match(/^\s*class\s+(\w+)/);
    if (cls) {
      const qualified = classStack.length ? `${classStack.map((c) => c.name).join('.')}.${cls[1]}` : cls[1];
      symbols.push({ name: qualified, kind: 'class', line: i + 1 });
      classStack.push({ name: cls[1], indent });
      continue;
    }
    const def = line.match(/^\s*(?:async\s+)?def\s+(\w+)/);
    if (def) {
      const inClass = classStack.length > 0;
      const qualified = inClass ? `${classStack.map((c) => c.name).join('.')}.${def[1]}` : def[1];
      symbols.push({ name: qualified, kind: inClass ? 'method' : 'function', line: i + 1 });
      continue;
    }
    const from = line.match(/^\s*from\s+(\.*[\w.]*)\s+import\b/);
    if (from) imports.push({ spec: from[1], line: i + 1 });
    const imp = line.match(/^\s*import\s+([\w.]+(?:\s*,\s*[\w.]+)*)/);
    if (imp) for (const part of imp[1].split(',')) imports.push({ spec: part.trim(), line: i + 1 });
    if (symbols.length > MAX_LINE_SYMBOLS) break;
  }
  return { symbols, imports: uniqBy(imports, (s) => s.spec) };
}

function parseGo(source) {
  const symbols = [];
  const imports = [];
  const block = source.match(/^import\s+\(([\s\S]*?)^\)/m);
  if (block) {
    for (const m of block[1].matchAll(/(?:[\w.]+\s+|_\s+|\.\s+)?"([^"]+)"/g)) {
      imports.push({ spec: m[1], line: source.slice(0, block.index).split('\n').length });
    }
  }
  for (const m of source.matchAll(/^import\s+(?:[\w.]+\s+|_\s+|\.\s+)?"([^"]+)"/gm)) {
    imports.push({ spec: m[1], line: source.slice(0, m.index).split('\n').length });
  }
  for (const m of source.matchAll(/^func\s+(?:\([^)]*\)\s*)?(\w+)/gm)) {
    symbols.push({
      name: m[1],
      kind: /^func\s+\(/.test(m[0]) ? 'method' : 'function',
      line: source.slice(0, m.index).split('\n').length,
    });
  }
  for (const m of source.matchAll(/^type\s+(\w+)\s+(struct|interface|func|\[|\w)/gm)) {
    symbols.push({
      name: m[1],
      kind: m[2] === 'struct' ? 'struct' : m[2] === 'interface' ? 'interface' : 'type',
      line: source.slice(0, m.index).split('\n').length,
    });
  }
  return { symbols, imports: uniqBy(imports, (s) => s.spec) };
}

function parseRust(source) {
  const symbols = [];
  const imports = [];
  for (const m of source.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+([^;]+);/gm)) {
    imports.push({ spec: m[1].trim(), line: source.slice(0, m.index).split('\n').length });
  }
  for (const m of source.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm)) {
    imports.push({ spec: `mod:${m[1]}`, line: source.slice(0, m.index).split('\n').length });
  }
  const decls = [
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+(\w+)/, 'function'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?struct\s+(\w+)/, 'struct'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?enum\s+(\w+)/, 'enum'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?trait\s+(\w+)/, 'trait'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:type|union)\s+(\w+)/, 'type'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?macro_rules!\s+(\w+)/, 'macro'],
  ];
  const lines = source.split('\n');
  for (let i = 0; i < lines.length && symbols.length < MAX_LINE_SYMBOLS; i++) {
    for (const [re, kind] of decls) {
      const m = lines[i].match(re);
      if (m) { symbols.push({ name: m[1], kind, line: i + 1 }); break; }
    }
  }
  return { symbols, imports: uniqBy(imports, (s) => s.spec) };
}

function parseJvmLike(source) {
  const symbols = [];
  const imports = [];
  const lines = source.split('\n');
  for (let i = 0; i < lines.length && symbols.length < MAX_LINE_SYMBOLS; i++) {
    const line = lines[i];
    const imp = line.match(/^\s*import\s+(?:static\s+)?([\w.$*]+)\s*;?/) || line.match(/^\s*using\s+([\w.]+)\s*;/);
    if (imp) { imports.push({ spec: imp[1], line: i + 1 }); continue; }
    const type = line.match(/^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|data|open|partial)\s+)*(class|interface|enum|record|struct)\s+(\w+)/);
    if (type) { symbols.push({ name: type[2], kind: type[1], line: i + 1 }); continue; }
    const fn = line.match(/^\s*(?:(?:public|private|protected|internal|static|final|override|suspend|async)\s+)*fun\s+(?:<[^>]*>\s*)?(\w+)/);
    if (fn) symbols.push({ name: fn[1], kind: 'function', line: i + 1 });
  }
  return { symbols, imports: uniqBy(imports, (s) => s.spec) };
}

function parseRuby(source) {
  const symbols = [];
  const imports = [];
  const lines = source.split('\n');
  const stack = [];
  for (let i = 0; i < lines.length && symbols.length < MAX_LINE_SYMBOLS; i++) {
    const line = lines[i];
    const req = line.match(/^\s*require(?:_relative)?\s*['"]([^'"]+)['"]/);
    if (req) { imports.push({ spec: req[1], line: i + 1 }); continue; }
    const ns = line.match(/^\s*(class|module)\s+([\w:]+)/);
    if (ns) {
      const name = ns[2].split('::').pop();
      symbols.push({ name: ns[1] === 'class' ? name : `${name} (module)`, kind: ns[1], line: i + 1 });
      stack.push(name);
      continue;
    }
    const def = line.match(/^\s*def\s+(?:self\.)?(\w+[?!]?)/);
    if (def) {
      const prefix = stack.length ? `${stack[stack.length - 1]}.` : '';
      symbols.push({ name: `${prefix}${def[1]}`, kind: stack.length ? 'method' : 'function', line: i + 1 });
    }
  }
  return { symbols, imports: uniqBy(imports, (s) => s.spec) };
}

function parsePhp(source) {
  const symbols = [];
  const imports = [];
  const lines = source.split('\n');
  for (let i = 0; i < lines.length && symbols.length < MAX_LINE_SYMBOLS; i++) {
    const line = lines[i];
    const use = line.match(/^\s*use\s+([\w\\]+)/);
    if (use) { imports.push({ spec: use[1], line: i + 1 }); continue; }
    const req = line.match(/^\s*(?:require|include)(?:_once)?\s*\(?\s*['"]([^'"]+)['"]/);
    if (req) { imports.push({ spec: req[1], line: i + 1 }); continue; }
    const type = line.match(/^\s*(?:(?:abstract|final|readonly)\s+)*(class|interface|trait|enum)\s+(\w+)/);
    if (type) { symbols.push({ name: type[2], kind: type[1], line: i + 1 }); continue; }
    const fn = line.match(/^\s*(?:(?:public|private|protected|static)\s+)*function\s+(\w+)/);
    if (fn) symbols.push({ name: fn[1], kind: 'function', line: i + 1 });
  }
  return { symbols, imports: uniqBy(imports, (s) => s.spec) };
}

const C_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'catch', 'do', 'else']);

function parseCFamily(source) {
  const symbols = [];
  const imports = [];
  const lines = source.split('\n');
  const depths = jsDepths(source);
  for (let i = 0; i < lines.length && symbols.length < MAX_LINE_SYMBOLS; i++) {
    const line = lines[i];
    const inc = line.match(/^\s*#\s*include\s*["<]([^">]+)[">]/);
    if (inc) { imports.push({ spec: inc[1], line: i + 1 }); continue; }
    const type = line.match(/^\s*(?:typedef\s+)?(struct|class|union|enum)\s+(\w+)\s*[{:]?/);
    if (type) { symbols.push({ name: type[2], kind: type[1], line: i + 1 }); continue; }
    if (depths[i] !== 0) continue;
    const fn = line.match(/^[A-Za-z_][\w \t\*&:<>,]*?\b(\w+)\s*\(([^;]*)\)\s*(?:const\s*)?\{?\s*$/);
    if (fn && !C_KEYWORDS.has(fn[1]) && line.trim().endsWith('{')) {
      symbols.push({ name: fn[1], kind: 'function', line: i + 1 });
    }
  }
  return { symbols, imports: uniqBy(imports, (s) => s.spec) };
}

const PARSERS = {
  typescript: parseJsTs,
  javascript: parseJsTs,
  python: parsePython,
  go: parseGo,
  rust: parseRust,
  java: parseJvmLike,
  kotlin: parseJvmLike,
  csharp: parseJvmLike,
  ruby: parseRuby,
  php: parsePhp,
  c: parseCFamily,
  cpp: parseCFamily,
};

export function parseFile(relPath, source, lang) {
  const parser = PARSERS[lang];
  const result = parser ? parser(source) : { symbols: [], imports: [] };
  return {
    path: relPath,
    lang,
    loc: countLoc(source),
    bytes: Buffer.byteLength(source),
    symbols: result.symbols,
    imports: result.imports,
  };
}
