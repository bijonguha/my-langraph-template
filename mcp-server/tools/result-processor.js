/**
 * Search Result Processor
 * Orchestrates filtering, fetching, and structuring results for LLM
 */

import { fetchAndExtract, extractRating, extractProsCons } from './web-fetch.js';
import { filterAndRankResults, dedupResults, extractDomain } from './intent-classifier.js';

/**
 * Process search results intelligently
 * @param {Array} searchResults - Raw results from Brave Search
 * @param {Object} intent - Intent classification
 * @returns {Promise<Object>} Processed results ready for LLM
 */
export async function processSearchResults(query, searchResults, intent) {
  console.log(`\n🔍 Processing ${searchResults.length} results for: ${query}`);
  console.log(`   Intent: ${intent.type} | Max Results: ${intent.maxResults}`);

  // Step 1: Dedup
  let deduped = dedupResults(searchResults);
  console.log(`   After dedup: ${deduped.length} results`);

  // Step 2: Filter & Rank
  let filtered = filterAndRankResults(deduped, intent);
  console.log(`   After filtering: ${filtered.length} results`);

  // Step 3: Fetch content (if enabled)
  let enriched = filtered;
  if (intent.shouldFetchContent) {
    enriched = await Promise.all(
      filtered.map(async (result) => {
        const content = await fetchAndExtract(result.url);
        return { ...result, content };
      })
    );

    // Remove failed fetches
    enriched = enriched.filter(r => r.content !== null);
    console.log(`   Successfully fetched: ${enriched.length} pages`);
  }

  // Step 4: Structure for LLM
  const structured = structureForLLM(query, enriched, intent);

  console.log(`✓ Processed results ready for LLM\n`);
  return structured;
}

/**
 * Structure results for LLM consumption
 */
function structureForLLM(query, results, intent) {
  const sources = results.map((result, index) => {
    const structured = {
      rank: index + 1,
      title: result.title,
      url: result.url,
      domain: extractDomain(result.url),
      snippet: result.description || ''
    };

    // Add extracted fields based on intent
    if (result.content) {
      const content = result.content;

      if (intent.extractFields.includes('summary')) {
        structured.summary = content.summary;
      }

      if (intent.extractFields.includes('mainPoints')) {
        structured.keyPoints = content.mainPoints.slice(0, 3);
      }

      if (intent.extractFields.includes('codeBlocks')) {
        structured.codeExamples = content.codeBlocks;
      }

      if (intent.extractFields.includes('table')) {
        structured.table = content.tables[0] || null;
      }

      if (intent.extractFields.includes('timestamp')) {
        structured.published = content.timestamp;
      }

      // Intent-specific extraction
      if (intent.type === 'product_review') {
        const { pros, cons } = extractProsCons(content);
        structured.rating = extractRating(content);
        structured.pros = pros;
        structured.cons = cons;
        structured.summary = content.summary;
      }

      if (intent.type === 'news') {
        structured.published = content.timestamp;
        structured.summary = content.summary;
        structured.keyFacts = content.mainPoints.slice(0, 4);
      }

      if (intent.type === 'tutorial') {
        structured.steps = content.mainPoints.slice(0, 5);
        structured.codeExamples = content.codeBlocks;
      }

      if (intent.type === 'code') {
        structured.codeExamples = content.codeBlocks;
        structured.description = content.summary;
      }
    }

    return structured;
  });

  return {
    query,
    intent: intent.type,
    timestamp: new Date().toISOString(),
    statistics: {
      totalResults: sources.length,
      intentConfidence: intent.confidence || 0,
      averageQuality: calculateQuality(sources)
    },
    sources,

    // Pre-generated context for LLM
    context: generateContext(sources, intent)
  };
}

/**
 * Calculate average quality of sources
 */
function calculateQuality(sources) {
  const weights = {
    hasSummary: 0.3,
    hasKeyPoints: 0.2,
    hasCodeExamples: 0.2,
    hasRating: 0.15,
    hasProsCons: 0.15
  };

  const scores = sources.map(s => {
    let score = 0;
    if (s.summary) score += weights.hasSummary;
    if (s.keyPoints?.length) score += weights.hasKeyPoints;
    if (s.codeExamples?.length) score += weights.hasCodeExamples;
    if (s.rating) score += weights.hasRating;
    if (s.pros?.length || s.cons?.length) score += weights.hasProsCons;
    return score;
  });

  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  return Math.round(avg * 100) / 100;
}

/**
 * Generate human-readable context for LLM
 */
function generateContext(sources, intent) {
  let context = '';

  for (const source of sources) {
    context += `\n### Source ${source.rank}: ${source.title}\n`;
    context += `**URL:** ${source.url}\n`;

    if (source.summary) {
      context += `**Summary:** ${source.summary}\n`;
    }

    if (source.keyPoints?.length) {
      context += `**Key Points:**\n`;
      source.keyPoints.forEach(p => {
        context += `- ${p}\n`;
      });
    }

    if (source.rating !== undefined) {
      context += `**Rating:** ${source.rating}/5\n`;
    }

    if (source.pros?.length) {
      context += `**Pros:** ${source.pros.join(', ')}\n`;
    }

    if (source.cons?.length) {
      context += `**Cons:** ${source.cons.join(', ')}\n`;
    }

    if (source.codeExamples?.length) {
      context += `**Code Examples:**\n`;
      source.codeExamples.forEach((ex, i) => {
        context += `\`\`\`${ex.language || 'text'}\n${ex.snippet}\n\`\`\`\n`;
      });
    }

    if (source.steps?.length) {
      context += `**Steps:**\n`;
      source.steps.forEach((step, i) => {
        context += `${i + 1}. ${step}\n`;
      });
    }

    if (source.table) {
      context += `**Data:**\n`;
      context += generateTableMarkdown(source.table);
    }
  }

  return context;
}

/**
 * Generate markdown table
 */
function generateTableMarkdown(table) {
  if (!table.headers || !table.rows) return '';

  const { headers, rows } = table;
  let md = '| ' + headers.join(' | ') + ' |\n';
  md += '|' + headers.map(() => ' --- ').join('|') + '|\n';

  for (const row of rows.slice(0, 5)) {
    // Limit rows
    md += '| ' + row.join(' | ') + ' |\n';
  }

  return md;
}

/**
 * Estimate token count for structured results
 * Rough approximation: 1 token ≈ 4 characters
 */
export function estimateTokens(structuredResults) {
  const json = JSON.stringify(structuredResults);
  return Math.ceil(json.length / 4);
}

/**
 * Compare with raw results token count
 */
export function compareTokenUsage(structuredResults, rawResults) {
  const structuredTokens = estimateTokens(structuredResults);
  const rawTokens = Math.ceil(JSON.stringify(rawResults).length / 4);

  return {
    structured: structuredTokens,
    raw: rawTokens,
    savings: rawTokens - structuredTokens,
    savingsPercent: Math.round(((rawTokens - structuredTokens) / rawTokens) * 100)
  };
}
