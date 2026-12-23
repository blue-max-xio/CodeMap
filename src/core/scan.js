import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, rootPath } from './config.js';
import { collectFiles, collectRootConfigs, readFile } from './walk.js';
import { EXTRACTOR_VERSION, composeMounts, extractFile } from '../extract/index.js';
import { contentHash } from './hash.js';
import { link, summarize } from './link.js';
import { computeFindings } from './findings.js';
import { applyCorrections, loadCorrections } from './corrections.js';
import { loadCache, saveCache } from './cache.js';
import { serializeMap, serializeMarkdown, writeIfChanged } from './format.js';
import { languageForFile } from '../extract/treesitter.js';

function languagesOf(files) {
  const found = new Set();
  for (const file of files) {
    const language = languageForFile(file);
    if (language === 'tsx') found.add('typescript');
    else if (language) found.add(language);
  }
  return [...found].sort();
}

export async function buildMap({ root, config, hash, paths }) {
  const roots = config.roots.map((entry) => ({ name: entry.name, path: entry.path, root: rootPath(root, entry) }));
  const missing = roots.filter((entry) => !fs.existsSync(entry.root));
  if (missing.length) {
    throw new Error(`root path(s) do not exist: ${missing.map((entry) => entry.path).join(', ')}`);
  }

  const files = collectFiles(roots);
  const systemFiles = collectRootConfigs(root).map((file) => ({ repo: '_system', root, file }));
  const cache = loadCache(paths.cache);
  // Extractor changes must invalidate cached facts, so the version is part of
  // the cache key.
  const cacheKey = `${hash}:v${EXTRACTOR_VERSION}`;
  const reusable = cache.configHash === cacheKey;
  const nextCache = { configHash: cacheKey, files: {} };
  const facts = [];
  let reused = 0;
  let extracted = 0;

  const allFiles = [...files, ...systemFiles];
  const byRepo = new Map(roots.map((entry) => [entry.name, []]));
  byRepo.set('_system', []);
  for (const item of allFiles) byRepo.get(item.repo).push(item.file);
  const fileSets = new Map();
  for (const [repo, list] of byRepo) fileSets.set(repo, new Set(list));

  for (const item of allFiles) {
    const key = `${item.repo}:${item.file}`;
    const source = readFile(item.root, item.file);
    const hashOfFile = contentHash(source);
    const cached = reusable ? cache.files[key] : null;
    if (cached && cached.hash === hashOfFile) {
      facts.push(...cached.facts);
      nextCache.files[key] = cached;
      reused += 1;
      continue;
    }
    const fileFacts = await extractFile({
      repo: item.repo,
      file: item.file,
      source,
      root: item.root,
      fileSet: fileSets.get(item.repo),
    });
    facts.push(...fileFacts);
    nextCache.files[key] = { hash: hashOfFile, facts: fileFacts };
    extracted += 1;
  }

  const composed = composeMounts(facts);
  const repos = roots.map((entry) => ({ name: entry.name, root: entry.root, languages: languagesOf(byRepo.get(entry.name)) }));
  const generatedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const { nodes, edges } = link({ facts: composed, repos, generatedAt, fileCount: allFiles.length });

  const corrections = loadCorrections(root);
  const { edges: visibleEdges, suppressed } = applyCorrections(edges, corrections.corrections);
  const findings = computeFindings(nodes, visibleEdges);
  const stats = summarize(nodes, visibleEdges, findings, allFiles.length, suppressed);

  saveCache(paths.cache, nextCache);

  return {
    map: {
      version: 1,
      schema: 'codemap/1',
      generated_at: generatedAt,
      config_hash: hash,
      repos: repos.map((repo) => repo.name),
      stats,
      nodes,
      edges: visibleEdges,
      findings,
    },
    counts: { files: allFiles.length, extracted, reused },
    roots,
  };
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// last_verified means "the last date this edge's content was confirmed". An
// edge that came out identical to the one on disk keeps its old date, so a
// rescan on a later day still writes nothing.
function carryVerified(map, previous) {
  if (!Array.isArray(previous.edges)) return map;
  const before = new Map(previous.edges.map((edge) => [edge.id, edge]));
  const edges = map.edges.map((edge) => {
    const earlier = before.get(edge.id);
    if (!earlier?.last_verified) return edge;
    const { last_verified: earlierDate, ...earlierRest } = earlier;
    const { last_verified: today, ...rest } = edge;
    if (canonical(earlierRest) !== canonical(rest)) return edge;
    return today === earlierDate ? edge : { ...edge, last_verified: earlierDate };
  });
  return { ...map, edges };
}

// Writing keeps generated_at and per-edge last_verified stable when nothing
// else changed, so an idle scan produces no diff at all.
export function persistMap({ root, map, paths }) {
  const existing = fs.existsSync(paths.map) ? fs.readFileSync(paths.map, 'utf8') : null;
  let settled = map;
  if (existing !== null && existing !== serializeMap(map)) {
    try {
      const previous = JSON.parse(existing);
      settled = carryVerified(map, previous);
      if (previous.generated_at && serializeMap({ ...settled, generated_at: previous.generated_at }) === existing) {
        settled = { ...settled, generated_at: previous.generated_at };
      }
    } catch {
      // Corrupt map: fall through and overwrite.
    }
  }
  const written = writeIfChanged(paths.map, serializeMap(settled));
  writeIfChanged(paths.markdown, serializeMarkdown(settled));
  return { written, map: settled };
}

export async function runScan({ root, incremental = false }) {
  const { config, hash, paths } = loadConfig(root);
  const { map, counts } = await buildMap({ root, config, hash, paths });
  const result = persistMap({ root, map, paths });
  return { map: result.map, written: result.written, counts, paths, config };
}
