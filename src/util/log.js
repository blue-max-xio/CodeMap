const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const wrap = (code) => (text) => (useColor ? `\u001b[${code}m${text}\u001b[0m` : String(text));

export const dim = wrap('2');
export const bold = wrap('1');
export const red = wrap('31');
export const green = wrap('32');
export const yellow = wrap('33');
export const blue = wrap('36');

export function line(text = '') {
  process.stdout.write(`${text}\n`);
}

export function heading(text) {
  line(`\n${bold(text)}`);
}

export function table(rows, indent = '  ') {
  const width = Math.max(...rows.map(([label]) => label.length));
  for (const [label, value] of rows) {
    line(`${indent}${dim(label.padEnd(width))}  ${value}`);
  }
}

export function fail(message) {
  process.stderr.write(`${red('error')} ${message}\n`);
}
