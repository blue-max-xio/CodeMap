// Route paths arrive in four conventions. Everything downstream compares
// normalized paths, so this is the only place that knows the conventions.

const PARAM_PATTERNS = [
  /:[A-Za-z_][\w]*(\?)?/g, // express: /charge/:id
  /\{[A-Za-z_][\w]*(\?)?\}/g, // fastapi: /charge/{id}
  /\[\.{0,3}[A-Za-z_][\w]*\]/g, // next: /charge/[id], [...slug]
  /<[^>]*:[A-Za-z_][\w]*>/g, // flask/asp: <int:id>
];

export function normalizePath(input) {
  if (typeof input !== 'string') return null;
  let value = input.trim();
  if (!value) return null;
  value = value.replace(/^[a-z]+:\/\/[^/]+/i, ''); // absolute URL -> path
  value = value.split('#')[0].split('?')[0];
  value = value.replace(/\/{2,}/g, '/');
  // Next.js route groups: (marketing) never appears in the served path.
  value = value.replace(/\/\([^)/]+\)/g, '');
  for (const pattern of PARAM_PATTERNS) value = value.replace(pattern, ':param');
  if (!value.startsWith('/')) value = `/${value}`;
  if (value.length > 1) value = value.replace(/\/+$/, '');
  return value || '/';
}

export function normalizeMethod(method) {
  return String(method || 'GET').toUpperCase();
}

function segments(path) {
  return path.split('/').filter(Boolean);
}

// True when a concrete call path can hit a route pattern. Params match exactly
// one segment; a trailing `:param` also swallows the rest of the path so that
// `/files/:param` matches `/files/a/b`.
export function pathMatches(pattern, candidate) {
  const patternParts = segments(pattern);
  const candidateParts = segments(candidate);
  if (patternParts.length === 0) return candidateParts.length === 0;
  for (let i = 0; i < patternParts.length; i += 1) {
    const expected = patternParts[i];
    const actual = candidateParts[i];
    if (expected === ':param') {
      if (actual === undefined) return false;
      if (i === patternParts.length - 1) return true;
      continue;
    }
    if (actual === undefined) return false;
    if (expected !== actual) return false;
  }
  return patternParts.length === candidateParts.length;
}

export function suffixMatches(pattern, candidate) {
  const patternParts = segments(pattern);
  const candidateParts = segments(candidate);
  if (patternParts.length > candidateParts.length) return false;
  const offset = candidateParts.length - patternParts.length;
  for (let i = 0; i < patternParts.length; i += 1) {
    const expected = patternParts[i];
    const actual = candidateParts[offset + i];
    if (expected === ':param') continue;
    if (expected !== actual) return false;
  }
  return true;
}

// Route ends with the call path: `/api/payments/charge` ends with `/charge`.
// Used when the base URL could not be resolved to a service.
export function endsWithPath(routePath, callPath) {
  const routeParts = segments(routePath);
  const callParts = segments(callPath);
  if (callParts.length === 0 || callParts.length > routeParts.length) return false;
  const offset = routeParts.length - callParts.length;
  for (let i = 0; i < callParts.length; i += 1) {
    const expected = routeParts[offset + i];
    const actual = callParts[i];
    if (expected === ':param' || actual === ':param') continue;
    if (expected !== actual) return false;
  }
  return true;
}

export function isParamPath(path) {
  return path.includes(':param');
}
