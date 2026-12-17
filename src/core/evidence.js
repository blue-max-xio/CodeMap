// Single source of truth for the evidence table in docs/format.md. If a rule
// is not expressed here it is not part of the product's claim.

export const EVIDENCE_CLASSES = ['static', 'inferred', 'tested', 'observed'];

export function topicEvidence(topicRef) {
  switch (topicRef) {
    case 'literal':
      return { evidence: 'static', confidence: 'high' };
    case 'const':
    case 'enum':
      return { evidence: 'inferred', confidence: 'medium' };
    case 'env':
    case 'computed':
      return { evidence: 'inferred', confidence: 'low' };
    default:
      return { evidence: 'inferred', confidence: 'low' };
  }
}

export function packageEvidence(workspace) {
  return workspace
    ? { evidence: 'static', confidence: 'high' }
    : { evidence: 'inferred', confidence: 'low' };
}

/**
 * @param {object} input
 * @param {'none'|'host'|'env'|'unknown'} input.baseKind
 * @param {boolean} input.sameRepo
 * @param {number} input.envServiceCount services that define the join env var
 * @param {number} input.candidateCount matching routes
 * @param {boolean} input.methodMatched
 * @param {boolean} input.suffixOnly the match came from path-suffix fallback
 */
export function callEvidence({ baseKind, sameRepo, envServiceCount, candidateCount, methodMatched, suffixOnly }) {
  if (candidateCount === 0) return { evidence: 'inferred', confidence: 'low', reason: 'no matching route' };
  if (candidateCount > 1) {
    return { evidence: 'inferred', confidence: 'medium', reason: 'several routes match this path' };
  }
  if (suffixOnly) return { evidence: 'inferred', confidence: 'low', reason: 'base URL unresolved; matched by path suffix' };
  if (baseKind === 'none' && sameRepo && methodMatched) {
    return { evidence: 'static', confidence: 'high', reason: 'literal same-repo call' };
  }
  if (baseKind === 'env' && envServiceCount === 1 && methodMatched) {
    return { evidence: 'static', confidence: 'high', reason: 'env var resolves to one service, exact path and method' };
  }
  if (baseKind === 'env' && envServiceCount > 1 && methodMatched) {
    return { evidence: 'inferred', confidence: 'medium', reason: 'several services define the env var; path disambiguated' };
  }
  if (baseKind === 'host' && methodMatched) {
    return { evidence: 'static', confidence: 'high', reason: 'literal host names the service' };
  }
  if (methodMatched) return { evidence: 'inferred', confidence: 'medium', reason: 'path matched, method not confirmed' };
  return { evidence: 'inferred', confidence: 'low', reason: 'method does not match the route' };
}

// A consumer-side test only upgrades an edge that the linker already found.
export function testUpgrade(edge) {
  if (edge.evidence === 'observed') return edge;
  return {
    ...edge,
    evidence: 'tested',
    confidence: edge.confidence,
    attrs: { ...edge.attrs, base_evidence: edge.attrs?.base_evidence || edge.evidence },
  };
}

export const CONFIDENCE_ORDER = { high: 3, medium: 2, low: 1 };
