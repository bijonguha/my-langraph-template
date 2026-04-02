/**
 * Web Content Fetcher & Extractor
 * Fetches full page content and extracts meaningful information
 */

import axios from 'axios';
import { parse } from 'node-html-parser';
import { URL } from 'url';

const HTTP_TIMEOUT = 5000;
const MAX_CONTENT_LENGTH = 1000000; // 1MB
const MAX_REDIRECTS = 5;

// Whitelist of allowed protocols
const ALLOWED_PROTOCOLS = ['http:', 'https:'];

// Block private/internal IP ranges (SSRF prevention)
const BLOCKED_IPS = [
  /^127\./,           // Loopback
  /^10\./,            // Private
  /^172\.(1[6-9]|2[0-9]|3[01])\./,  // Private
  /^192\.168\./,      // Private
  /^169\.254\./,      // Link-local
  /^::1$/,            // IPv6 loopback
  /^fc00:/,           // IPv6 private
  /^fe80:/,           // IPv6 link-local
  /^0\.0\.0\.0$/,     // Invalid
  /^255\.255\.255\.255$/ // Broadcast
];

/**
 * Validate URL safety
 * @param {string} urlString - URL to validate
 * @throws {Error} If URL is unsafe
 */
function validateURL(urlString) {
  try {
    const url = new URL(urlString);

    // Check protocol
    if (!ALLOWED_PROTOCOLS.includes(url.protocol)) {
      throw new Error(`Invalid protocol: ${url.protocol}`);
    }

    // Prevent localhost/internal IPs
    const hostname = url.hostname;
    if (BLOCKED_IPS.some(pattern => pattern.test(hostname))) {
      throw new Error(`Blocked hostname: ${hostname} (internal/private)`);
    }

    // Prevent common SSRF tricks
    if (hostname === 'localhost' || hostname === 'localhost.localdomain') {
      throw new Error('Blocked: localhost');
    }

    return url;
  } catch (error) {
    throw new Error(`URL validation failed: ${error.message}`);
  }
}

/**
 * Fetch and parse webpage content
 * @param {string} url - URL to fetch
 * @returns {Promise<Object>} Extracted content
 */
export async function fetchAndExtract(url) {
  try {
    // Validate URL before fetching
    validateURL(url);

    console.log(`📥 Fetching: ${url}`);

    const response = await axios.get(url, {
      timeout: HTTP_TIMEOUT,
      maxContentLength: MAX_CONTENT_LENGTH,
      maxRedirects: MAX_REDIRECTS,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache'
      },
      // Validate SSL certificates
      httpsAgent: {
        rejectUnauthorized: true
      }
    });

    const html = response.data;
    const root = parse(html);

    const content = {
      url,
      title: extractTitle(root),
      summary: extractSummary(root),
      mainPoints: extractBulletPoints(root),
      codeBlocks: extractCode(root),
      tables: extractTables(root),
      links: extractLinks(root),
      timestamp: extractDate(html),
      fetchedAt: new Date().toISOString()
    };

    console.log(`✓ Extracted from ${url}`);
    return content;
  } catch (error) {
    // Log error but don't expose sensitive details
    const errorMsg = error.message || 'Unknown error';
    if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
      console.warn(`⚠️  Connection failed for ${url}`);
    } else if (errorMsg.includes('SSRF') || errorMsg.includes('Blocked')) {
      console.warn(`🔒 Security check blocked: ${url}`);
    } else {
      console.error(`❌ Failed to fetch ${url}: ${errorMsg.slice(0, 100)}`);
    }
    return null;
  }
}

/**
 * Extract page title
 */
function extractTitle(root) {
  const h1 = root.querySelector('h1');
  if (h1) return h1.text.trim();

  const meta = root.querySelector('meta[property="og:title"]');
  if (meta) return meta.getAttribute('content');

  return '';
}

/**
 * Extract main summary (first few paragraphs)
 */
function extractSummary(root) {
  let summary = '';

  // Look for main content areas
  const contentSelectors = ['article', 'main', '[role="main"]', '.content', '.post-content'];
  let container = root;

  for (const selector of contentSelectors) {
    const el = root.querySelector(selector);
    if (el) {
      container = el;
      break;
    }
  }

  // Extract paragraphs
  const paragraphs = container.querySelectorAll('p');
  for (let i = 0; i < Math.min(3, paragraphs.length); i++) {
    const text = paragraphs[i].text.trim();
    if (text.length > 20) {
      // Skip very short paragraphs
      summary += text + ' ';
    }
  }

  return summary.slice(0, 500).trim();
}

/**
 * Extract bullet points, lists, key facts
 */
function extractBulletPoints(root) {
  const points = [];

  // Get list items
  const listItems = root.querySelectorAll('ul li, ol li');
  for (let i = 0; i < Math.min(10, listItems.length); i++) {
    const text = listItems[i].text.trim();
    if (text.length > 10) {
      points.push(text);
    }
  }

  return points;
}

/**
 * Extract code snippets
 */
function extractCode(root) {
  const blocks = [];

  // Get code blocks
  const codeElements = root.querySelectorAll('pre, code');
  for (let i = 0; i < Math.min(3, codeElements.length); i++) {
    const el = codeElements[i];
    const code = el.text.trim();

    // Skip very short snippets
    if (code.length > 20 && code.length < 1000) {
      blocks.push({
        language: extractLanguage(el),
        snippet: code.slice(0, 500) // Limit length
      });
    }
  }

  return blocks;
}

/**
 * Extract language from code block class
 */
function extractLanguage(el) {
  const className = el.getAttribute('class') || '';
  const match = className.match(/language-(\w+)/);
  return match ? match[1] : 'text';
}

/**
 * Extract tables (useful for comparisons, pricing)
 */
function extractTables(root) {
  const tables = [];

  const tableElements = root.querySelectorAll('table');
  for (let i = 0; i < Math.min(2, tableElements.length); i++) {
    const table = tableElements[i];
    const rows = [];

    // Extract rows
    const trs = table.querySelectorAll('tr');
    for (let j = 0; j < Math.min(10, trs.length); j++) {
      const cells = trs[j].querySelectorAll('td, th');
      const row = cells.map(c => c.text.trim()).filter(t => t);
      if (row.length > 0) {
        rows.push(row);
      }
    }

    if (rows.length > 0) {
      tables.push({
        headers: rows[0] || [],
        rows: rows.slice(1)
      });
    }
  }

  return tables;
}

/**
 * Extract links with context
 */
function extractLinks(root) {
  const links = [];

  const aElements = root.querySelectorAll('a[href]');
  for (let i = 0; i < Math.min(10, aElements.length); i++) {
    const el = aElements[i];
    const href = el.getAttribute('href');
    const text = el.text.trim();

    // Only include meaningful links
    if (href && text && href.startsWith('http') && text.length > 3) {
      links.push({
        title: text,
        url: href
      });
    }
  }

  return links;
}

/**
 * Extract publication date
 */
function extractDate(html) {
  // Common date patterns
  const patterns = [
    /published["\']?\s*:\s*["\']?(\d{4}-\d{2}-\d{2})/i,
    /date["\']?\s*:\s*["\']?(\d{4}-\d{2}-\d{2})/i,
    /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/,
    /updated["\']?\s*:\s*["\']?(\d{4}-\d{2}-\d{2})/i
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return match[1];
  }

  return null;
}

/**
 * Extract rating (for reviews)
 */
export function extractRating(content) {
  // Look for common rating patterns
  const patterns = [
    /rating["\']?\s*:\s*(\d+\.?\d*)/i,
    /(\d+\.?\d*)\s*\/\s*5/,
    /★+/g // Star ratings
  ];

  const text = (content.summary + ' ' + content.mainPoints.join(' ')).toLowerCase();

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      if (pattern.source.includes('★')) {
        return match.length; // Count stars
      }
      return parseFloat(match[1]);
    }
  }

  return null;
}

/**
 * Extract pros/cons (for reviews)
 */
export function extractProsCons(content) {
  const pros = [];
  const cons = [];

  // Look for pros/advantages
  const proPatterns = [
    /advantages?[:\s]+(.*?)(?:disadvantages|cons|$)/is,
    /pros?[:\s]+(.*?)(?:cons|$)/is,
    /strengths?[:\s]+(.*?)(?:weaknesses|$)/is
  ];

  // Look for cons/disadvantages
  const conPatterns = [
    /disadvantages?[:\s]+(.*?)(?:advantages|verdict|$)/is,
    /cons?[:\s]+(.*?)(?:pros|verdict|$)/is,
    /weaknesses?[:\s]+(.*?)(?:strengths|$)/is
  ];

  const text = content.summary + ' ' + content.mainPoints.join(' ');

  for (const pattern of proPatterns) {
    const match = text.match(pattern);
    if (match) {
      const items = match[1]
        .split(/[,•\-\n]/)
        .map(s => s.trim())
        .filter(s => s.length > 5 && s.length < 100);
      pros.push(...items.slice(0, 3));
    }
  }

  for (const pattern of conPatterns) {
    const match = text.match(pattern);
    if (match) {
      const items = match[1]
        .split(/[,•\-\n]/)
        .map(s => s.trim())
        .filter(s => s.length > 5 && s.length < 100);
      cons.push(...items.slice(0, 3));
    }
  }

  return {
    pros: [...new Set(pros)].slice(0, 3),
    cons: [...new Set(cons)].slice(0, 3)
  };
}
