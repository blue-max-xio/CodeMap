import path from 'node:path';
import { bold, dim, green, heading, line, table, yellow } from '../util/log.js';
import { runScan } from '../core/scan.js';
import { openViewer } from './view.js';
import { mcpCommand } from '../util/invoke.js';

const SEVERITY_MARK = { high: 'high', warn: 'warn', info: 'info' };

export function printSummary(map, { elapsed, paths, root }) {
  const { stats } = map;
  heading(`${map.repos.join(' + ')}`);
  table([
    ['services', String(stats.nodes.service)],
    ['routes', String(stats.nodes.route)],
    ['topics', String(stats.nodes.topic)],
    ['env vars', String(stats.nodes.env)],
    ['packages', String(stats.nodes.package)],
    ['files', String(stats.files)],
  ]);
  heading('Edges by evidence');
  table([
    ['static', String(stats.by_evidence.static || 0)],
    ['inferred', String(stats.by_evidence.inferred || 0)],
    ['tested', String(stats.by_evidence.tested || 0)],
    ...(stats.suppressed ? [['suppressed', String(stats.suppressed)]] : []),
  ]);
  if (map.findings.length) {
    heading('Findings');
    for (const finding of map.findings.slice(0, 5)) {
      line(`  ${yellow(SEVERITY_MARK[finding.severity] || finding.severity)} ${finding.title}`);
      line(`      ${dim(finding.detail)}`);
    }
    if (map.findings.length > 5) line(dim(`  … ${map.findings.length - 5} more in ${path.relative(root, paths.markdown)}`));
  }
  line(`\n${dim(`wrote ${path.relative(root, paths.map)} in ${elapsed} ms`)}`);
  line(`view:   ${bold('codemap view')}`);
  line(`agent:  ${bold(`claude mcp add codemap -- ${mcpCommand(root)}`)}`);
}

export async function runScanCommand({ root, open = false, port = 7878, host = '127.0.0.1' }) {
  const started = Date.now();
  const result = await runScan({ root });
  const elapsed = Date.now() - started;
  printSummary(result.map, { elapsed, paths: result.paths, root });
  if (result.counts) {
    line(dim(`extracted ${result.counts.extracted} file(s), reused ${result.counts.reused} from cache`));
  }
  if (open) openViewer({ root, port, host });
  return result;
}

export { green };
