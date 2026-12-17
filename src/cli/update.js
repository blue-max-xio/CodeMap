import { dim, green, line, red } from '../util/log.js';
import { runScan } from '../core/scan.js';

export async function runUpdateCommand({ root, watch = false, quiet = false }) {
  const once = async (label = 'update') => {
    const started = Date.now();
    const result = await runScan({ root });
    const elapsed = Date.now() - started;
    if (!quiet) {
      line(
        `${green(label)} ${result.map.stats.edges} edges ` +
          `(${result.map.stats.by_evidence.static || 0} static, ${result.map.stats.by_evidence.inferred || 0} inferred) ` +
          dim(`${elapsed} ms${result.written ? '' : ' · no change'}`),
      );
    }
    return result;
  };

  const first = await once('scan');
  if (!watch) return first;

  const chokidar = await import('chokidar');
  const roots = first.paths ? [] : [];
  void roots;
  const watcher = chokidar.watch(first.config?.roots?.map((entry) => entry.path) || ['.'], {
    cwd: root,
    ignoreInitial: true,
    ignored: /(^|[/\\])(node_modules|\.git|\.codemap|dist|build|__pycache__|\.venv)([/\\]|$)/,
  });

  let timer = null;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      once('updated').catch((error) => line(red(error.message)));
    }, 300);
  };
  watcher.on('add', schedule).on('change', schedule).on('unlink', schedule);
  line(dim('watching for changes · ctrl-c to stop'));
  return new Promise(() => {});
}
