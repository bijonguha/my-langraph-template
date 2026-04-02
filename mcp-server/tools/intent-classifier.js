/**
 * Intent Classifier
 * Detects query type to optimize search and content extraction
 */

const INTENT_PATTERNS = {
  'product_review': {
    keywords: ['best', 'review', 'vs', 'compare', 'comparison', 'better than', 'pros and cons', 'rating', 'recommend'],
    maxResults: 3,
    extractFields: ['rating', 'pros', 'cons', 'verdict', 'summary'],
    preferredDomains: ['wirecutter.com', 'rtings.com', 'g2.com', 'trustpilot.com', 'capterra.com']
  },

  'news': {
    keywords: ['latest', 'today', 'breaking', 'update', 'news', 'recent', 'announcement', 'just released', 'this week'],
    maxResults: 5,
    extractFields: ['summary', 'timestamp', 'source', 'keyFacts'],
    preferredDomains: ['bbc.com', 'reuters.com', 'apnews.com', 'cnn.com', 'theguardian.com', 'medium.com', 'techcrunch.com']
  },

  'tutorial': {
    keywords: ['how to', 'guide', 'tutorial', 'setup', 'install', 'configure', 'step by step', 'walkthrough'],
    maxResults: 3,
    extractFields: ['steps', 'codeBlocks', 'mainPoints', 'summary'],
    preferredDomains: ['github.com', 'dev.to', 'medium.com', 'stackoverflow.com', 'official-docs']
  },

  'code': {
    keywords: ['python', 'javascript', 'java', 'code example', 'implementation', 'snippet', 'repo', 'github', 'package', 'library'],
    maxResults: 3,
    extractFields: ['codeBlocks', 'summary', 'mainPoints'],
    preferredDomains: ['github.com', 'stackoverflow.com', 'official-docs', 'npm.js.org', 'pypi.org', 'pkg.go.dev']
  },

  'pricing': {
    keywords: ['price', 'cost', 'subscription', 'free tier', 'plan', 'billing', 'payment', 'enterprise'],
    maxResults: 3,
    extractFields: ['summary', 'mainPoints', 'table'],
    preferredDomains: ['official-docs']
  },

  'general': {
    keywords: [],
    maxResults: 3,
    extractFields: ['summary', 'mainPoints'],
    preferredDomains: []
  }
};

const SPAM_DOMAINS = [
  'pinterest.com',
  'facebook.com',
  'instagram.com',
  'youtube.com/watch',
  'tiktok.com',
  'quora.com',
  'linkedin.com/pulse'
];

/**
 * Detect query intent
 * @param {string} query - User's search query
 * @returns {Object} Intent classification with metadata
 */
export function detectIntent(query) {
  const lowerQuery = query.toLowerCase();
  let bestMatch = { type: 'general', score: 0 };

  for (const [intentType, config] of Object.entries(INTENT_PATTERNS)) {
    if (intentType === 'general') continue;

    const matchCount = config.keywords.filter(kw => lowerQuery.includes(kw)).length;
    if (matchCount > bestMatch.score) {
      bestMatch = { type: intentType, score: matchCount };
    }
  }

  const intent = INTENT_PATTERNS[bestMatch.type];

  return {
    type: bestMatch.type,
    confidence: bestMatch.score / Math.max(intent.keywords.length, 1),
    maxResults: intent.maxResults,
    extractFields: intent.extractFields,
    preferredDomains: intent.preferredDomains,
    shouldFetchContent: true,
    shouldDedup: true
  };
}

/**
 * Check if domain should be filtered out
 * @param {string} url - URL to check
 * @returns {boolean} True if should be filtered
 */
export function isSpamDomain(url) {
  return SPAM_DOMAINS.some(spam => url.includes(spam));
}

/**
 * Get domain from URL
 * @param {string} url - Full URL
 * @returns {string} Domain name
 */
export function extractDomain(url) {
  try {
    const urlObj = new URL(url);
    return urlObj.hostname.replace('www.', '');
  } catch {
    return '';
  }
}

/**
 * Rank domain based on intent preference
 * @param {string} url - URL to rank
 * @param {Array} preferredDomains - List of preferred domains
 * @returns {number} Rank score (higher = better)
 */
export function rankDomain(url, preferredDomains) {
  const domain = extractDomain(url);

  // Check for official docs (highest priority)
  if (domain.includes('official') || domain.includes('docs.') || domain.includes('-docs.')) {
    return 1000;
  }

  // Check preferred domains
  for (let i = 0; i < preferredDomains.length; i++) {
    if (domain.includes(preferredDomains[i])) {
      return 900 - i * 10; // Prefer earlier in list
    }
  }

  // Medium priority: GitHub, dev communities
  if (domain.includes('github.com')) return 800;
  if (domain.includes('dev.to') || domain.includes('medium.com')) return 750;

  // Low priority: Everything else
  return 100;
}

/**
 * Filter and rank search results
 * @param {Array} results - Brave Search results
 * @param {Object} intent - Intent classification
 * @returns {Array} Filtered and ranked results
 */
export function filterAndRankResults(results, intent) {
  return results
    .filter(r => !isSpamDomain(r.url))
    .map(r => ({
      ...r,
      rankScore: rankDomain(r.url, intent.preferredDomains)
    }))
    .sort((a, b) => b.rankScore - a.rankScore)
    .slice(0, intent.maxResults)
    .map(({ rankScore, ...r }) => r); // Remove rank score from output
}

/**
 * Dedup results by content similarity (simple version)
 * @param {Array} results - Results to dedup
 * @returns {Array} Deduplicated results
 */
export function dedupResults(results) {
  const seen = new Set();
  return results.filter(r => {
    // Extract main keywords from title/description
    const key = r.title
      .toLowerCase()
      .split(/\s+/)
      .slice(0, 3)
      .join(' ');

    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
