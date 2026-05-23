import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import * as cheerio from 'cheerio';

const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));

const WEB_READER_PORT = Number(process.env.WEB_READER_PORT || 8790);
const WEB_READER_API_KEY = process.env.WEB_READER_API_KEY || '';
const MAX_CHARS = Number(process.env.MAX_CHARS || 20000);
const FETCH_TIMEOUT_MS = Number(process.env.FETCH_TIMEOUT_MS || 15000);

if (!WEB_READER_API_KEY) {
  console.error('Missing WEB_READER_API_KEY in .env');
  process.exit(1);
}

app.use((req, res, next) => {
  if (req.path === '/health') return next();

  const auth = req.headers.authorization || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();

  if (token !== WEB_READER_API_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  next();
});

function assertSafeUrl(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }

  if (!['http:', 'https:'].includes(u.protocol)) {
    throw new Error('Only http/https URLs are allowed');
  }

  const host = u.hostname.toLowerCase();

  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host.endsWith('.local')
  ) {
    throw new Error('Blocked private/local URL');
  }

  return u.toString();
}

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; WebReaderMCP/1.0; +https://your-domain.com)',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
      }
    });

    const contentType = res.headers.get('content-type') || '';
    const text = await res.text();

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }

    return { finalUrl: res.url, status: res.status, contentType, text };
  } finally {
    clearTimeout(timer);
  }
}

function cleanText(s) {
  return String(s || '')
    .replace(/\r/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[ \u00a0]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractHtml(url, html) {
  const $ = cheerio.load(html);
  $('script, style, noscript, iframe, svg, canvas, form, nav, footer, header, aside').remove();

  const title = cleanText($('title').first().text()) || cleanText($('h1').first().text()) || '';
  const description = $('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content') || '';
  const siteName = $('meta[property="og:site_name"]').attr('content') || '';

  let main = '';
  const selectors = ['article', 'main', '[role="main"]', '.article', '.post', '.content', '.entry-content', '#content', 'body'];

  for (const sel of selectors) {
    const txt = cleanText($(sel).first().text());
    if (txt && txt.length > main.length) main = txt;
    if (main.length > 1200 && sel !== 'body') break;
  }

  const links = [];
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href');
    const text = cleanText($(a).text()).slice(0, 120);
    if (!href) return;
    try {
      const abs = new URL(href, url).toString();
      if (abs.startsWith('http')) links.push({ text, url: abs });
    } catch {}
  });

  const uniqueLinks = [];
  const seen = new Set();
  for (const l of links) {
    if (seen.has(l.url)) continue;
    seen.add(l.url);
    uniqueLinks.push(l);
    if (uniqueLinks.length >= 80) break;
  }

  return {
    title,
    description: cleanText(description),
    siteName: cleanText(siteName),
    text: cleanText(main),
    links: uniqueLinks
  };
}

async function readUrl(rawUrl) {
  const url = assertSafeUrl(rawUrl);
  const fetched = await fetchWithTimeout(url);

  let extracted;
  if (fetched.contentType.includes('text/html') || fetched.text.includes('<html')) {
    extracted = extractHtml(fetched.finalUrl || url, fetched.text);
  } else {
    extracted = { title: '', description: '', siteName: '', text: cleanText(fetched.text), links: [] };
  }

  const truncated = extracted.text.length > MAX_CHARS;
  const text = extracted.text.slice(0, MAX_CHARS);

  return {
    ok: true,
    requestedUrl: rawUrl,
    finalUrl: fetched.finalUrl,
    status: fetched.status,
    contentType: fetched.contentType,
    title: extracted.title,
    siteName: extracted.siteName,
    description: extracted.description,
    text,
    textLength: extracted.text.length,
    truncated,
    links: extracted.links
  };
}

function roughSummary(text, maxSentences = 8) {
  const t = cleanText(text);
  if (!t) return '';
  const sentences = t
    .split(/(?<=[。！？!?\.])\s+|\n+/)
    .map(s => cleanText(s))
    .filter(Boolean);
  return sentences.slice(0, maxSentences).join('\n');
}

const server = new McpServer({
  name: 'web-reader-mcp',
  version: '0.1.0'
});

server.registerTool(
  'read_url',
  {
    title: '读取网页内容',
    description: '读取公开网页链接，提取标题、描述、正文和部分链接。',
    inputSchema: {
      url: z.string().describe('要读取的网页 URL，必须是 http 或 https'),
      maxChars: z.number().optional().describe('最多返回正文字符数，默认使用服务器配置')
    }
  },
  async ({ url, maxChars }) => {
    const data = await readUrl(url);
    if (maxChars && Number(maxChars) > 0) {
      data.text = data.text.slice(0, Number(maxChars));
      data.truncated = data.textLength > Number(maxChars);
    }
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

server.registerTool(
  'summarize_url',
  {
    title: '快速摘要网页',
    description: '读取公开网页链接，并返回一个轻量摘要。复杂分析由 AI 根据 read_url 内容完成。',
    inputSchema: {
      url: z.string().describe('要摘要的网页 URL，必须是 http 或 https')
    }
  },
  async ({ url }) => {
    const data = await readUrl(url);
    const summary = roughSummary(data.text, 10);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              url: data.finalUrl,
              title: data.title,
              siteName: data.siteName,
              description: data.description,
              summary,
              textLength: data.textLength,
              truncated: data.truncated
            },
            null,
            2
          )
        }
      ]
    };
  }
);

server.registerTool(
  'extract_links',
  {
    title: '提取网页链接',
    description: '读取公开网页，并提取页面中的链接。',
    inputSchema: {
      url: z.string().describe('要提取链接的网页 URL，必须是 http 或 https')
    }
  },
  async ({ url }) => {
    const data = await readUrl(url);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              url: data.finalUrl,
              title: data.title,
              links: data.links,
              linkCount: data.links.length
            },
            null,
            2
          )
        }
      ]
    };
  }
);

app.get('/health', (req, res) => {
  res.json({ ok: true, name: 'web-reader-mcp', port: WEB_READER_PORT });
});

app.post('/mcp', async (req, res) => {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

  res.on('close', () => {
    transport.close();
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(WEB_READER_PORT, () => {
  console.log(`Web Reader MCP running on http://localhost:${WEB_READER_PORT}/mcp`);
});
