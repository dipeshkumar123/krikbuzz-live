export interface RealLiveMatch {
  id: string;
  title: string;
  link: string;
  updatedAt: string;
}

const RSS_URL = 'https://static.cricinfo.com/rss/livescores.xml';
let cachedMatches: RealLiveMatch[] = [];
let lastFetchedAt = 0;

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

export function parseCricinfoRss(xml: string, updatedAt: string): RealLiveMatch[] {
  const items: RealLiveMatch[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(block);
    const linkMatch = /<link>([\s\S]*?)<\/link>/i.exec(block);
    const guidMatch = /<guid>([\s\S]*?)<\/guid>/i.exec(block);

    const title = titleMatch ? decodeEntities(titleMatch[1]) : '';
    const link = linkMatch ? decodeEntities(linkMatch[1]) : '';
    const guid = guidMatch ? decodeEntities(guidMatch[1]) : link;
    const idMatch = /\/match\/(\d+)\.html/i.exec(guid || link);
    const id = idMatch ? `live-${idMatch[1]}` : `live-${items.length + 1}`;

    if (title) {
      items.push({ id, title, link, updatedAt });
    }
  }
  return items;
}

export async function fetchRealLiveMatches(force = false): Promise<{
  matches: RealLiveMatch[];
  fetchedAt: string;
  source: string;
}> {
  const now = Date.now();
  if (!force && cachedMatches.length > 0 && now - lastFetchedAt < 15_000) {
    return {
      matches: cachedMatches,
      fetchedAt: new Date(lastFetchedAt).toISOString(),
      source: 'ESPNcricinfo Live RSS (real-time)',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(RSS_URL, {
      signal: controller.signal,
      headers: { 'User-Agent': 'KrikbuzzLive/1.0' },
    });
    if (res.ok) {
      const xml = await res.text();
      const updatedAt = new Date().toISOString();
      const parsed = parseCricinfoRss(xml, updatedAt);
      if (parsed.length > 0) {
        cachedMatches = parsed;
        lastFetchedAt = now;
      }
    }
  } catch {
    // Return last known live cache if upstream briefly times out
  } finally {
    clearTimeout(timer);
  }

  return {
    matches: cachedMatches,
    fetchedAt: lastFetchedAt ? new Date(lastFetchedAt).toISOString() : new Date().toISOString(),
    source: 'ESPNcricinfo Live RSS (real-time)',
  };
}
