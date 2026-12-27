export type MatchCategory = 'international' | 'league' | 'domestic' | 'football' | 'nba' | 'nfl' | 'tennis';

export interface RealLiveMatch {
  id: string;
  title: string;
  link: string;
  category: MatchCategory;
  isLiveNow: boolean;
  statusText?: string;
  updatedAt: string;
}

export interface RealMatchDetail {
  id: string;
  description: string;
  status: string;
  innings: Array<{
    inningsNumber: number;
    teamName: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    target: number | null;
  }>;
  currentBatters: Array<{
    name: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    strikeRate: string;
    careerAvg?: string;
    careerSr?: string;
    pvpRuns?: number;
    pvpBalls?: number;
  }>;
  currentBowlers: Array<{
    name: string;
    overs: string;
    runsConceded: number;
    wickets: number;
    economy: string;
  }>;
  recentBalls: Array<{
    over: string;
    players: string;
    event: string;
    text: string;
  }>;
}

const RSS_URL = 'https://static.cricinfo.com/rss/livescores.xml';
let cachedMatches: RealLiveMatch[] = [];
let lastFetchedAt = 0;
const detailCache = new Map<string, { detail: RealMatchDetail; fetchedAt: number }>();

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

const INTERNATIONAL_TEAMS = [
  'india',
  'australia',
  'england',
  'pakistan',
  'south africa',
  'new zealand',
  'sri lanka',
  'bangladesh',
  'west indies',
  'afghanistan',
  'ireland',
  'zimbabwe',
  'nepal',
  'scotland',
  'netherlands',
  'namibia',
  'oman',
  'uae',
  'usa',
  'canada',
  'uganda',
  'kuwait',
  'hong kong',
];

const LEAGUE_KEYWORDS = [
  'renegades',
  'hurricanes',
  'sixers',
  'strikers',
  'thunder',
  'scorchers',
  'heat',
  'stars',
  'singams',
  'majhi mumbai',
  'tiigers',
  'superheros',
  'risers',
  'lions',
  'super kings',
  'knight riders',
  'capitals',
  'royals',
  'indians',
  'sunrisers',
  'titans',
  'giants',
  'challengers',
  'warriors',
  'zalmi',
  'qalandars',
  'gladiators',
  'sultans',
];

function classifyMatch(title: string): MatchCategory {
  const lower = title.toLowerCase();
  if (
    lower.includes('women') ||
    INTERNATIONAL_TEAMS.some((team) => new RegExp(`\\b${team}\\b`, 'i').test(lower))
  ) {
    // Avoid misclassifying "Hyderabad (India)" as international
    if (!lower.includes('(india)')) {
      return 'international';
    }
  }
  if (LEAGUE_KEYWORDS.some((kw) => lower.includes(kw))) {
    return 'league';
  }
  return 'domestic';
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
      items.push({
        id,
        title,
        link,
        category: classifyMatch(title),
        isLiveNow: title.includes('*') || /\d+\/\d+/.test(title),
        updatedAt,
      });
    }
  }

  const order: Partial<Record<MatchCategory, number>> = {
    international: 0,
    league: 1,
    domestic: 2,
  };
  items.sort((a, b) => {
    const catDiff = (order[a.category] ?? 9) - (order[b.category] ?? 9);
    if (catDiff !== 0) return catDiff;
    return Number(b.isLiveNow) - Number(a.isLiveNow);
  });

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

export async function fetchRealMatchDetail(matchId: string): Promise<RealMatchDetail | null> {
  const numMatch = /(\d+)/.exec(matchId);
  if (!numMatch) return null;
  const numId = numMatch[1];

  const cached = detailCache.get(numId);
  if (cached && Date.now() - cached.fetchedAt < 10_000) {
    return cached.detail;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`https://www.espncricinfo.com/ci/engine/match/${numId}.json`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (!res.ok) return cached?.detail || null;
    const raw = (await res.json()) as Record<string, unknown>;

    const teams = Array.isArray(raw.team) ? (raw.team as Array<Record<string, unknown>>) : [];
    const teamNames = new Map<string, string>();
    const playerNames = new Map<string, string>();
    for (const t of teams) {
      const tid = String(t.team_id || '');
      const tname = String(t.team_name || t.team_abbreviation || '');
      if (tid && tname) teamNames.set(tid, tname);
      const squad = Array.isArray(t.player) ? (t.player as Array<Record<string, unknown>>) : [];
      for (const p of squad) {
        const pid = String(p.player_id || '');
        const pname = String(p.known_as || p.card_short || p.popular_name || '');
        if (pid && pname) playerNames.set(pid, pname);
      }
    }

    const rawInnings = Array.isArray(raw.innings)
      ? (raw.innings as Array<Record<string, unknown>>)
      : [];
    const innings = rawInnings.map((inn) => ({
      inningsNumber: Number(inn.innings_number || 0),
      teamName: teamNames.get(String(inn.batting_team_id || '')) || `Team ${inn.batting_team_id}`,
      runs: Number(inn.runs || 0),
      wickets: Number(inn.wickets || 0),
      overs: String(inn.overs || '0.0'),
      runRate: Number(inn.run_rate || 0),
      target: inn.target ? Number(inn.target) : null,
    }));

    const live = (raw.live || {}) as Record<string, unknown>;
    const rawBat = Array.isArray(live.batting)
      ? (live.batting as Array<Record<string, unknown>>)
      : [];
    const currentBatters = rawBat.map((b) => {
      const avg = (b.batting_averages || {}) as Record<string, unknown>;
      const pvp = (b.batting_pvp || {}) as Record<string, unknown>;
      return {
        name: playerNames.get(String(b.player_id || '')) || `Player ${b.player_id}`,
        runs: Number(b.runs || 0),
        balls: Number(b.balls_faced || 0),
        fours: Number(b.fours || 0),
        sixes: Number(b.sixes || 0),
        strikeRate: String(b.strike_rate || '0.0'),
        careerAvg: avg.batting_average ? String(avg.batting_average) : undefined,
        careerSr: avg.batting_strike_rate ? String(avg.batting_strike_rate) : undefined,
        pvpRuns: pvp.runs !== undefined ? Number(pvp.runs) : undefined,
        pvpBalls: pvp.balls !== undefined ? Number(pvp.balls) : undefined,
      };
    });

    const rawBowl = Array.isArray(live.bowling)
      ? (live.bowling as Array<Record<string, unknown>>)
      : [];
    const currentBowlers = rawBowl.map((bw) => ({
      name: playerNames.get(String(bw.player_id || '')) || `Bowler ${bw.player_id}`,
      overs: String(bw.overs || '0.0'),
      runsConceded: Number(bw.conceded || 0),
      wickets: Number(bw.wickets || 0),
      economy: String(bw.economy_rate || '0.00'),
    }));

    const rawComms = Array.isArray(raw.comms) ? (raw.comms as Array<Record<string, unknown>>) : [];
    const recentBalls: RealMatchDetail['recentBalls'] = [];
    for (const overBlock of rawComms.slice(0, 2)) {
      const ballsArr = Array.isArray(overBlock.ball)
        ? (overBlock.ball as Array<Record<string, unknown>>)
        : [];
      for (const bl of ballsArr.slice(0, 4)) {
        recentBalls.push({
          over: String(bl.overs_actual || ''),
          players: String(bl.players || ''),
          event: String(bl.event || ''),
          text: String(bl.text || '').replace(/<[^>]+>/g, ''),
        });
      }
    }

    const detail: RealMatchDetail = {
      id: `live-${numId}`,
      description: String(raw.description || ''),
      status: String(live.status || ''),
      innings,
      currentBatters,
      currentBowlers,
      recentBalls: recentBalls.slice(0, 6),
    };
    detailCache.set(numId, { detail, fetchedAt: Date.now() });
    return detail;
  } catch {
    return cached?.detail || null;
  } finally {
    clearTimeout(timer);
  }
}

const SPORTS_FEEDS: Array<{ category: MatchCategory; label: string; url: string }> = [
  {
    category: 'football',
    label: 'EPL',
    url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard',
  },
  {
    category: 'football',
    label: 'UCL',
    url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard',
  },
  {
    category: 'nba',
    label: 'NBA',
    url: 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard',
  },
  {
    category: 'nfl',
    label: 'NFL',
    url: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard',
  },
  {
    category: 'tennis',
    label: 'ATP',
    url: 'https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard',
  },
];

let cachedOtherSports: RealLiveMatch[] = [];
let lastOtherSportsAt = 0;

export async function fetchOtherSportsMatches(force = false): Promise<RealLiveMatch[]> {
  const now = Date.now();
  if (!force && cachedOtherSports.length > 0 && now - lastOtherSportsAt < 20_000) {
    return cachedOtherSports;
  }

  const updatedAt = new Date().toISOString();
  const results = await Promise.all(
    SPORTS_FEEDS.map(async (feed) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(feed.url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KrikbuzzLive/1.0)' },
        });
        if (!res.ok) {
          console.warn(`Sports feed ${feed.label} failed: ${res.status}`);
          return [];
        }
        const data = (await res.json()) as { events?: Array<Record<string, unknown>> };
        const events = Array.isArray(data.events) ? data.events : [];
        return events.slice(0, 6).map((ev) => {
          const statusObj = (ev.status || {}) as {
            type?: { state?: string; shortDetail?: string };
          };
          const state = statusObj.type?.state || 'pre';
          const statusText = statusObj.type?.shortDetail || '';
          const comps = Array.isArray(ev.competitions)
            ? (ev.competitions[0] as {
                competitors?: Array<{
                  team?: { shortDisplayName?: string; displayName?: string };
                  score?: string;
                }>;
              })
            : undefined;
          const competitors = comps?.competitors || [];
          let title = String(ev.name || ev.shortName || 'Match');
          if (competitors.length >= 2) {
            const t1 = competitors[0].team?.shortDisplayName || competitors[0].team?.displayName || 'Team 1';
            const t2 = competitors[1].team?.shortDisplayName || competitors[1].team?.displayName || 'Team 2';
            const s1 = competitors[0].score;
            const s2 = competitors[1].score;
            title =
              state === 'pre'
                ? `${t1} v ${t2}`
                : `${t1} ${s1 ?? ''} v ${t2} ${s2 ?? ''}`.replace(/\s+/g, ' ').trim();
          }
          const links = Array.isArray(ev.links)
            ? (ev.links as Array<{ href?: string }>)
            : [];
          return {
            id: `${feed.category}-${ev.id}`,
            title,
            link: links[0]?.href || 'https://www.espn.com/',
            category: feed.category,
            isLiveNow: state === 'in',
            statusText: `${feed.label} · ${statusText}`,
            updatedAt,
          } satisfies RealLiveMatch;
        });
      } catch {
        return [];
      } finally {
        clearTimeout(timer);
      }
    })
  );

  const flat = results.flat();
  if (flat.length > 0) {
    flat.sort((a, b) => Number(b.isLiveNow) - Number(a.isLiveNow));
    cachedOtherSports = flat;
    lastOtherSportsAt = now;
  }
  return cachedOtherSports;
}
