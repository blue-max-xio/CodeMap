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

// Writing keeps generated_at stable when nothing else changed, so an idle scan
// produces no diff at all.
export function persistMap({ root, map, paths }) {
  const existing = fs.existsSync(paths.map) ? fs.readFileSync(paths.map, 'utf8') : null;
  let text = serializeMap(map);
  if (existing !== null && existing !== text) {
    try {
      const previous = JSON.parse(existing);
      if (previous.generated_at) {
        const candidate = serializeMap({ ...map, generated_at: previous.generated_at });
        if (candidate === existing) {
          writeIfChanged(paths.markdown, serializeMarkdown({ ...map, generated_at: previous.generated_at }));
          return { written: false, map: { ...map, generated_at: previous.generated_at } };
        }
      }
    } catch {
      // Corrupt map: fall through and overwrite.
    }
  }
  const written = writeIfChanged(paths.map, text);
  writeIfChanged(paths.markdown, serializeMarkdown(map));
  return { written, map };
}

export async function runScan({ root, incremental = false }) {
  const { config, hash, paths } = loadConfig(root);
  const { map, counts } = await buildMap({ root, config, hash, paths });
  const result = persistMap({ root, map, paths });
  return { map: result.map, written: result.written, counts, paths, config };
}
