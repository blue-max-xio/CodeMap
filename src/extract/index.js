import path from 'node:path';
import YAML from 'yaml';
import { isTestFile } from './ast.js';
import { languageForFile, parseSource } from './treesitter.js';
import { extractImports as jsImports } from './js/imports.js';
import { extractHttpServer as jsHttpServer } from './js/http-server.js';
import { extractHttpClient as jsHttpClient } from './js/http-client.js';
import { extractEnv as jsEnv } from './js/env.js';
import { extractKafka as jsKafka } from './js/kafka.js';
import { extractImports as pyImports } from './py/imports.js';
import { extractHttpServer as pyHttpServer } from './py/http-server.js';
import { extractHttpClient as pyHttpClient } from './py/http-client.js';
import { extractEnv as pyEnv } from './py/env.js';
import { extractKafka as pyKafka } from './py/kafka.js';
import {
  extractCompose,
  extractDockerfile,
  extractDotenv,
  extractPackageJson,
  extractPnpmWorkspace,
  extractPyproject,
  extractRequirements,
} from './config-files/index.js';
import { extractTestReferences } from './tests.js';

export const EXTRACTOR_VERSION = '3';

const CONFIG_FILES = {
  packageJson: (file) => path.basename(file) === 'package.json',
  pyproject: (file) => path.basename(file) === 'pyproject.toml',
  requirements: (file) => /^(requirements.*\.txt|setup\.py)$/.test(path.basename(file)),
  pnpm: (file) => path.basename(file) === 'pnpm-workspace.yaml',
  dotenv: (file) => /^\.env(\.[a-z]+)?$/i.test(path.basename(file)),
  dockerfile: (file) => /^Dockerfile(\.[a-z]+)?$/i.test(path.basename(file)),
  compose: (file) => /^(docker-)?compose.*\.ya?ml$/i.test(path.basename(file)),
};

export function isConfigFile(file) {
  return Object.values(CONFIG_FILES).some((match) => match(file));
}

export function isCandidate(file) {
  return languageForFile(file) !== null || isConfigFile(file);
}

function withMeta(facts, { repo, file }) {
  return facts.map((fact) => ({ ...fact, repo, file }));
}

function importFacts(tree, language, file) {
  const records = language === 'python' ? pyImports(tree) : jsImports(tree);
  const facts = [];
  for (const record of records) {
    const external = language === 'python' ? !record.relative && !record.specifier.startsWith('.') : !record.specifier.startsWith('.');
    if (!external) continue;
    facts.push({
      kind: 'pkg.import',
      evidence: 'static',
      extractor: `${language === 'python' ? 'py' : 'js'}/imports@1`,
      line: record.line,
      data: {
        specifier: record.specifier,
        package: record.specifier.startsWith('@')
          ? record.specifier.split('/').slice(0, 2).join('/')
          : record.specifier.split('/')[0],
      },
    });
  }
  return facts;
}

export async function extractFile({ repo, file, source, root, fileSet }) {
  const language = languageForFile(file);

  if (!language) {
    if (CONFIG_FILES.packageJson(file)) return withMeta(extractPackageJson({ file, source, root, fileSet }), { repo, file });
    if (CONFIG_FILES.pyproject(file)) return withMeta(extractPyproject({ file, source }), { repo, file });
    if (CONFIG_FILES.requirements(file)) return withMeta(extractRequirements({ file, source }), { repo, file });
    if (CONFIG_FILES.pnpm(file)) return withMeta(extractPnpmWorkspace({ source }), { repo, file });
    if (CONFIG_FILES.dotenv(file)) return withMeta(extractDotenv({ file, source }), { repo, file });
    if (CONFIG_FILES.dockerfile(file)) return withMeta(extractDockerfile({ file, source }), { repo, file });
    if (CONFIG_FILES.compose(file)) {
      let parsed = null;
      try {
        parsed = YAML.parse(source);
      } catch {
        parsed = null;
      }
      return withMeta(extractCompose({ file, yaml: parsed }), { repo, file });
    }
    return [];
  }

  const tree = await parseSource(language, source);
  const context = { repo, file, source, tree, fileSet };
  const facts = [];
  facts.push(...importFacts(tree, language, file));

  if (isTestFile(file)) {
    return withMeta([...facts, ...extractTestReferences(context)], { repo, file });
  }

  if (language === 'python') {
    facts.push(...pyHttpServer(context));
    facts.push(...pyHttpClient(context));
    facts.push(...pyEnv(context));
    facts.push(...pyKafka(context));
  } else {
    facts.push(...jsHttpServer(context));
    facts.push(...jsHttpClient(context));
    facts.push(...jsEnv(context));
    facts.push(...jsKafka(context));
  }
  return withMeta(facts, { repo, file });
}

// Router mounts live in a different file than the routes they prefix, so this
// pass runs per repo after extraction and before linking.
export function composeMounts(facts) {
  // Facts are cached by reference, so routes are cloned before a mount prefix
  // is applied; otherwise the next scan would apply it twice.
  const routes = facts.filter((fact) => fact.kind === 'http.route').map((fact) => ({ ...fact, data: { ...fact.data } }));
  const mounts = facts.filter((fact) => fact.kind === 'http.mount');
  const applied = new Set();

  for (const mount of mounts) {
    const target = mount.data.targetFile;
    if (!target) continue;
    for (const route of routes) {
      if (route.file !== target || route.repo !== mount.repo) continue;
      const routeKey = route.data.exportKey;
      const mountKey = mount.data.exportKey;
      if (!routeKey || !mountKey) continue;
      const matches =
        routeKey === mountKey ||
        routeKey === `local:${mountKey}` ||
        `local:${routeKey}` === mountKey;
      if (!matches) continue;
      const identity = `${route.repo}:${route.file}:${route.line}:${route.data.method}:${route.data.path}`;
      if (applied.has(identity)) continue;
      applied.add(identity);
      route.data.mount = `${mount.data.prefix}${route.data.mount || ''}`;
    }
  }
  const rest = facts.filter((fact) => fact.kind !== 'http.route' && fact.kind !== 'http.mount');
  return [...rest, ...routes];
}
