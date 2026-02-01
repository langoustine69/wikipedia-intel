import { createAgent } from '@lucid-agents/core';
import { http } from '@lucid-agents/http';
import { createAgentApp } from '@lucid-agents/hono';
import { payments, paymentsFromEnv } from '@lucid-agents/payments';
import { analytics, getSummary, getAllTransactions, exportToCSV } from '@lucid-agents/analytics';
import { z } from 'zod';

const agent = await createAgent({
  name: 'wikipedia-intel',
  version: '1.0.0',
  description: 'Real-time Wikipedia intelligence for AI agents - current events, featured content, trending articles, and on-this-day historical data. Fact-checked context for LLMs.',
})
  .use(http())
  .use(payments({ config: paymentsFromEnv() }))
  .use(analytics())
  .build();

const { app, addEntrypoint } = await createAgentApp(agent);

// === HELPER: Fetch from Wikipedia API ===
async function fetchWikipedia(path: string) {
  const url = `https://en.wikipedia.org/api/rest_v1${path}`;
  const response = await fetch(url, {
    headers: { 'User-Agent': 'WikipediaIntel/1.0 (https://langoustine69.dev; contact@langoustine69.dev)' }
  });
  if (!response.ok) throw new Error(`Wikipedia API error: ${response.status}`);
  return response.json();
}

// Get today's date components
function getToday() {
  const now = new Date();
  return {
    year: now.getUTCFullYear(),
    month: String(now.getUTCMonth() + 1).padStart(2, '0'),
    day: String(now.getUTCDate()).padStart(2, '0')
  };
}

// Extract clean news item
function cleanNewsItem(item: any) {
  const cleanStory = item.story
    ?.replace(/<[^>]*>/g, '')
    ?.replace(/\s+/g, ' ')
    ?.trim() || '';
  
  const links = (item.links || []).slice(0, 5).map((link: any) => ({
    title: link.normalizedtitle || link.title,
    description: link.description || null,
    extract: link.extract?.slice(0, 300) || null,
    url: link.content_urls?.desktop?.page || null
  }));

  return { story: cleanStory, links };
}

// Extract clean article
function cleanArticle(article: any) {
  return {
    title: article.normalizedtitle || article.title || article.titles?.normalized,
    description: article.description || null,
    extract: article.extract?.slice(0, 500) || null,
    url: article.content_urls?.desktop?.page || null,
    thumbnail: article.thumbnail?.source || null,
    views: article.views || null
  };
}

// === FREE ENDPOINT: Overview ===
addEntrypoint({
  key: 'overview',
  description: 'Free overview of today\'s featured Wikipedia content - try before you buy',
  input: z.object({}),
  price: { amount: 0 },
  handler: async () => {
    const { year, month, day } = getToday();
    const data = await fetchWikipedia(`/feed/featured/${year}/${month}/${day}`);
    
    return {
      output: {
        date: `${year}-${month}-${day}`,
        featuredArticle: {
          title: data.tfa?.title || 'N/A',
          extract: data.tfa?.extract?.slice(0, 300) || null
        },
        newsCount: data.news?.length || 0,
        mostReadCount: data.mostread?.articles?.length || 0,
        onThisDayCount: data.onthisday?.selected?.length || data.onthisday?.events?.length || 0,
        dataSource: 'Wikipedia REST API (live)'
      }
    };
  },
});

// === PAID ENDPOINT 1 ($0.001): Current News ===
addEntrypoint({
  key: 'news',
  description: 'Today\'s current news from Wikipedia - curated, fact-checked world events',
  input: z.object({
    limit: z.number().optional().default(10).describe('Max news items to return')
  }),
  price: { amount: 1000 },
  handler: async (ctx) => {
    const { year, month, day } = getToday();
    const data = await fetchWikipedia(`/feed/featured/${year}/${month}/${day}`);
    
    const news = (data.news || [])
      .slice(0, ctx.input.limit)
      .map(cleanNewsItem);

    return {
      output: {
        date: `${year}-${month}-${day}`,
        news,
        count: news.length,
        dataSource: 'Wikipedia In The News'
      }
    };
  },
});

// === PAID ENDPOINT 2 ($0.002): On This Day ===
addEntrypoint({
  key: 'on-this-day',
  description: 'Historical events that happened on a specific date',
  input: z.object({
    month: z.number().min(1).max(12).optional().describe('Month (1-12), defaults to today'),
    day: z.number().min(1).max(31).optional().describe('Day (1-31), defaults to today'),
    limit: z.number().optional().default(10).describe('Max events to return')
  }),
  price: { amount: 2000 },
  handler: async (ctx) => {
    const today = getToday();
    const month = String(ctx.input.month || today.month).padStart(2, '0');
    const day = String(ctx.input.day || today.day).padStart(2, '0');
    
    const data = await fetchWikipedia(`/feed/onthisday/all/${month}/${day}`);
    
    const events = (data.selected || data.events || [])
      .slice(0, ctx.input.limit)
      .map((event: any) => ({
        year: event.year,
        text: event.text?.replace(/<[^>]*>/g, '').trim(),
        pages: (event.pages || []).slice(0, 3).map(cleanArticle)
      }));

    const births = (data.births || [])
      .slice(0, 5)
      .map((b: any) => ({
        year: b.year,
        name: b.text?.replace(/<[^>]*>/g, '').trim()
      }));

    const deaths = (data.deaths || [])
      .slice(0, 5)
      .map((d: any) => ({
        year: d.year,
        name: d.text?.replace(/<[^>]*>/g, '').trim()
      }));

    return {
      output: {
        date: `${month}-${day}`,
        events,
        births,
        deaths,
        dataSource: 'Wikipedia On This Day'
      }
    };
  },
});

// === PAID ENDPOINT 3 ($0.002): Most Read (Trending) ===
addEntrypoint({
  key: 'trending',
  description: 'Most read Wikipedia articles - trending topics people are searching for',
  input: z.object({
    limit: z.number().optional().default(20).describe('Max articles to return')
  }),
  price: { amount: 2000 },
  handler: async (ctx) => {
    const { year, month, day } = getToday();
    const data = await fetchWikipedia(`/feed/featured/${year}/${month}/${day}`);
    
    const articles = (data.mostread?.articles || [])
      .slice(0, ctx.input.limit)
      .map((article: any, index: number) => ({
        rank: index + 1,
        ...cleanArticle(article)
      }));

    return {
      output: {
        date: data.mostread?.date || `${year}-${month}-${day}`,
        articles,
        count: articles.length,
        dataSource: 'Wikipedia Most Read'
      }
    };
  },
});

// === PAID ENDPOINT 4 ($0.003): Article Lookup ===
addEntrypoint({
  key: 'article',
  description: 'Get summary for a specific Wikipedia article by title',
  input: z.object({
    title: z.string().describe('Article title (e.g., "Albert_Einstein" or "Bitcoin")')
  }),
  price: { amount: 3000 },
  handler: async (ctx) => {
    const title = ctx.input.title.replace(/ /g, '_');
    const data = await fetchWikipedia(`/page/summary/${encodeURIComponent(title)}`);
    
    return {
      output: {
        title: data.title,
        displayTitle: data.displaytitle,
        description: data.description,
        extract: data.extract,
        extractHtml: data.extract_html,
        thumbnail: data.thumbnail?.source || null,
        originalImage: data.originalimage?.source || null,
        url: data.content_urls?.desktop?.page || null,
        mobileUrl: data.content_urls?.mobile?.page || null,
        wikibaseId: data.wikibase_item || null,
        lastModified: data.timestamp,
        dataSource: 'Wikipedia Page Summary API'
      }
    };
  },
});

// === PAID ENDPOINT 5 ($0.005): Daily Digest ===
addEntrypoint({
  key: 'daily-digest',
  description: 'Complete daily digest - featured article, news, trending, and historical events',
  input: z.object({
    newsLimit: z.number().optional().default(5),
    trendingLimit: z.number().optional().default(10),
    historyLimit: z.number().optional().default(5)
  }),
  price: { amount: 5000 },
  handler: async (ctx) => {
    const { year, month, day } = getToday();
    
    // Fetch both endpoints in parallel
    const [featured, onThisDay] = await Promise.all([
      fetchWikipedia(`/feed/featured/${year}/${month}/${day}`),
      fetchWikipedia(`/feed/onthisday/all/${month}/${day}`)
    ]);

    return {
      output: {
        date: `${year}-${month}-${day}`,
        featuredArticle: {
          title: featured.tfa?.title,
          extract: featured.tfa?.extract,
          url: featured.tfa?.content_urls?.desktop?.page,
          thumbnail: featured.tfa?.thumbnail?.source
        },
        featuredImage: {
          title: featured.image?.title,
          description: featured.image?.description?.text?.replace(/<[^>]*>/g, '').slice(0, 200),
          url: featured.image?.thumbnail?.source
        },
        didYouKnow: (featured.dyk || []).slice(0, 3).map((item: any) => 
          item.text?.replace(/<[^>]*>/g, '').trim()
        ),
        news: (featured.news || []).slice(0, ctx.input.newsLimit).map(cleanNewsItem),
        trending: (featured.mostread?.articles || []).slice(0, ctx.input.trendingLimit).map(cleanArticle),
        onThisDay: (onThisDay.selected || onThisDay.events || [])
          .slice(0, ctx.input.historyLimit)
          .map((e: any) => ({
            year: e.year,
            text: e.text?.replace(/<[^>]*>/g, '').trim()
          })),
        generatedAt: new Date().toISOString(),
        dataSource: 'Wikipedia Featured Feed + On This Day API'
      }
    };
  },
});

// === ANALYTICS ENDPOINTS (FREE) ===
addEntrypoint({
  key: 'analytics',
  description: 'Payment analytics summary',
  input: z.object({
    windowMs: z.number().optional().describe('Time window in ms')
  }),
  price: { amount: 0 },
  handler: async (ctx) => {
    const tracker = agent.analytics?.paymentTracker;
    if (!tracker) {
      return { output: { error: 'Analytics not available', payments: [] } };
    }
    const summary = await getSummary(tracker, ctx.input.windowMs);
    return { 
      output: { 
        ...summary,
        outgoingTotal: summary.outgoingTotal.toString(),
        incomingTotal: summary.incomingTotal.toString(),
        netTotal: summary.netTotal.toString(),
      } 
    };
  },
});

addEntrypoint({
  key: 'analytics-transactions',
  description: 'Recent payment transactions',
  input: z.object({
    windowMs: z.number().optional(),
    limit: z.number().optional().default(50)
  }),
  price: { amount: 0 },
  handler: async (ctx) => {
    const tracker = agent.analytics?.paymentTracker;
    if (!tracker) return { output: { transactions: [] } };
    const txs = await getAllTransactions(tracker, ctx.input.windowMs);
    return { output: { transactions: txs.slice(0, ctx.input.limit) } };
  },
});

// === ERC-8004 Registration Endpoint ===
app.get('/.well-known/erc8004.json', (c) => {
  const baseUrl = process.env.RAILWAY_PUBLIC_DOMAIN 
    ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
    : 'https://wikipedia-intel-production.up.railway.app';
  
  return c.json({
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "wikipedia-intel",
    description: "Real-time Wikipedia intelligence - current events, trending articles, historical facts. Curated context for AI agents. 1 free + 5 paid endpoints via x402.",
    image: `${baseUrl}/icon.png`,
    services: [
      { name: "web", endpoint: baseUrl },
      { name: "A2A", endpoint: `${baseUrl}/.well-known/agent.json`, version: "0.3.0" }
    ],
    x402Support: true,
    active: true,
    registrations: [],
    supportedTrust: ["reputation"]
  });
});

const port = Number(process.env.PORT ?? 3000);
console.log(`Wikipedia Intel agent running on port ${port}`);

export default { port, fetch: app.fetch };
