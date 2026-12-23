import { green, line, red, yellow } from '../util/log.js';
import { codemapPaths } from '../core/config.js';
import { readMap } from '../core/format.js';
import { addCorrection, loadCorrections, removeCorrection } from '../core/corrections.js';
import { runScan } from '../core/scan.js';

export async function runFlagCommand({ root, edgeId, undo = false, reason = null }) {
  const paths = codemapPaths(root);
  const map = readMap(paths.map);
  if (!map) {
    line(red('no map yet: run codemap scan first'));
    return { ok: false };
  }

  const suppressed = loadCorrections(root).corrections
    .some((entry) => entry.edge_id === edgeId && entry.action === 'suppress');

  if (undo) {
    const { removed } = removeCorrection(root, { edgeId });
    if (!removed) {
      line(red(`no correction for ${edgeId}`));
      line(yellow('nothing to undo; check the id with codemap view or map.json'));
      return { ok: false };
    }
    const result = await runScan({ root });
    line(`${green('restored')} ${edgeId}`);
    line(`edges now: ${result.map.stats.edges} (${result.map.stats.suppressed} suppressed)`);
    return { ok: true, removed };
  }

  if (suppressed) {
    line(yellow(`already suppressed ${edgeId}`));
    line('undo with: codemap flag ' + edgeId + ' --undo');
    return { ok: true };
  }

  if (!map.edges.some((edge) => edge.id === edgeId)) {
    const sample = map.edges.slice(0, 5).map((edge) => edge.id);
    line(red(`no edge ${edgeId} in the current map`));
    if (sample.length) line(`known ids: ${sample.join(', ')} …`);
    return { ok: false };
  }

  addCorrection(root, { edgeId, action: 'suppress', reason });
  const result = await runScan({ root });
  line(`${green('suppressed')} ${edgeId}`);
  line(`edges now: ${result.map.stats.edges} (${result.map.stats.suppressed} suppressed)`);
  line('undo with: codemap flag ' + edgeId + ' --undo');
  return { ok: true };
}
