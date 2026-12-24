import type { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { getMatchInfo } from './matchEngine.js';
import { fetchRealLiveMatches, fetchRealMatchDetail } from './liveFeed.js';
import type { BallRecord, InningsScore } from './types.js';

const BLOCKED_TERMS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'dick',
  'cunt',
  'whore',
  'slut',
  'faggot',
  'retard',
  'nigger',
  'chutiya',
  'madarchod',
  'bhenchod',
  'bhosdike',
  'gaandu',
  'randi',
  'harami',
  'kamina',
  'kill yourself',
  'kys',
];

async function callLlm(systemPrompt: string, userPrompt: string, timeoutMs = 4000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (config.geminiApiKey) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 200 },
        }),
      });
      if (!res.ok) {
        console.warn(`LLM request failed (${res.status})`);
        return null;
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    const openAiKey = config.groqApiKey || config.openRouterApiKey;
    if (openAiKey) {
      const endpoint = config.groqApiKey
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
      const model = config.groqApiKey ? 'openai/gpt-oss-20b' : 'google/gemini-2.0-flash-001';
      const bodyPayload: Record<string, unknown> = {
        model,
        temperature: 0.2,
        max_tokens: 450,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      };
      if (config.groqApiKey) {
        bodyPayload.reasoning_effort = 'low';
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openAiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify(bodyPayload),
      });
      if (!res.ok) {
        console.warn(`LLM request failed (${res.status})`);
        return null;
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content?.trim() || null;
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function buildDeterministicCommentary(ball: Omit<BallRecord, 'commentary'>): string {
  const overLabel = `${ball.over - 1}.${ball.ballInOver}`;
  if (ball.isWicket) {
    return `${overLabel} WICKET! ${ball.bowler} gets ${ball.dismissedPlayer || ball.batsman} (${ball.wicketType})! Score: ${ball.totalRuns}/${ball.totalWickets}.`;
  }
  if (ball.extraType === 'wide') {
    return `${overLabel} Wide ball from ${ball.bowler}, ${ball.extras + ball.runsOffBat} extra(s) added. (${ball.totalRuns}/${ball.totalWickets})`;
  }
  if (ball.extraType === 'noball') {
    return `${overLabel} No-ball by ${ball.bowler}! ${ball.batsman} picks up ${ball.runsOffBat} off the bat. (${ball.totalRuns}/${ball.totalWickets})`;
  }
  if (ball.runsOffBat === 6) {
    return `${overLabel} MAXIMUM! ${ball.batsman} launches ${ball.bowler} for a huge SIX! (${ball.totalRuns}/${ball.totalWickets})`;
  }
  if (ball.runsOffBat === 4) {
    return `${overLabel} FOUR! Crisp boundary by ${ball.batsman} off ${ball.bowler}. (${ball.totalRuns}/${ball.totalWickets})`;
  }
  if (ball.runsOffBat === 0) {
    return `${overLabel} Dot ball, tight line from ${ball.bowler} to ${ball.batsman}. (${ball.totalRuns}/${ball.totalWickets})`;
  }
  return `${overLabel} ${ball.batsman} works ${ball.bowler} for ${ball.runsOffBat} run${ball.runsOffBat > 1 ? 's' : ''}. (${ball.totalRuns}/${ball.totalWickets})`;
}

export async function generateAiBallCommentary(ball: BallRecord): Promise<string | null> {
  const system =
    'You are a cricket commentator. Write ONE short, punchy commentary sentence (max 20 words) using ONLY the provided ball JSON. Never invent players, shots not implied, or numbers not in the JSON.';
  const payload = JSON.stringify({
    over: `${ball.over - 1}.${ball.ballInOver}`,
    batsman: ball.batsman,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    totalRuns: ball.totalRuns,
    totalWickets: ball.totalWickets,
  });
  return callLlm(system, payload, 2500);
}

export async function moderateChatText(text: string): Promise<{ allowed: boolean; reason?: string }> {
  const cleaned = text.trim();
  if (!cleaned) {
    return { allowed: false, reason: 'Message cannot be empty' };
  }
  if (cleaned.length > 300) {
    return { allowed: false, reason: 'Message exceeds 300 character limit' };
  }

  const lower = cleaned.toLowerCase();
  const normalized = lower.replace(/[^a-z0-9\s]/g, '');
  for (const term of BLOCKED_TERMS) {
    const regex = new RegExp(`\\b${term.replace(/\s+/g, '\\s+')}\\b`, 'i');
    if (regex.test(lower) || regex.test(normalized)) {
      return { allowed: false, reason: 'Message blocked by moderation: abusive or hateful language' };
    }
  }

  // Optional LLM moderation if API key is configured
  const llmVerdict = await callLlm(
    'You are a strict chat moderator for a sports fan chat. Reply ONLY with "ALLOW" or "BLOCK: <short reason>" if the message contains harassment, hate speech, slurs, threats, or severe profanity.',
    cleaned,
    2000
  );
  if (llmVerdict && llmVerdict.toUpperCase().startsWith('BLOCK')) {
    return {
      allowed: false,
      reason: llmVerdict.replace(/^BLOCK:\s*/i, '').trim() || 'Message blocked by AI moderation',
    };
  }

  return { allowed: true };
}

export async function generateInningsHighlights(score: InningsScore): Promise<string[]> {
  const topBat = [...score.batsmen].sort((a, b) => b.runs - a.runs)[0];
  const topBowl = [...score.bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0];
  const totalSixes = score.batsmen.reduce((acc, b) => acc + b.sixes, 0);
  const totalFours = score.batsmen.reduce((acc, b) => acc + b.fours, 0);

  const fallback = [
    `${score.battingTeam} posted ${score.runs}/${score.wickets} in ${score.overs} overs (RR ${score.runRate}).`,
    topBat
      ? `Top scorer: ${topBat.name} with ${topBat.runs} runs off ${topBat.balls} balls (${topBat.fours}x4, ${topBat.sixes}x6).`
      : `Innings featured ${totalFours} fours and ${totalSixes} sixes.`,
    topBowl
      ? `Pick of the bowlers: ${topBowl.name} (${topBowl.wickets}/${topBowl.runsConceded} in ${topBowl.overs} overs).`
      : `Boundary count: ${totalFours} fours and ${totalSixes} sixes.`,
  ];

  const llmRes = await callLlm(
    'Summarize this cricket innings into exactly 3 bullet highlights (one per line, no numbering). Use ONLY numbers and names present in the JSON.',
    JSON.stringify({
      battingTeam: score.battingTeam,
      runs: score.runs,
      wickets: score.wickets,
      overs: score.overs,
      runRate: score.runRate,
      topBatsman: topBat || null,
      topBowler: topBowl || null,
      totalFours,
      totalSixes,
    }),
    3500
  );

  if (llmRes) {
    const lines = llmRes
      .split('\n')
      .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
      .filter(Boolean)
      .slice(0, 3);
    if (lines.length === 3) return lines;
  }

  return fallback;
}

const UNANSWERABLE_PATTERNS = [
  /\bweather\b/i,
  /\brain\b/i,
  /\bpitch\b/i,
  /\btoss\b/i,
  /\bumpire\b/i,
  /\bstadium\b/i,
  /\bvenue\b/i,
  /\bcity\b/i,
  /\bage\b/i,
  /\bsalary\b/i,
  /\bipl\b/i,
  /\bwho will win\b/i,
  /\bpredict\b/i,
  /\bnext match\b/i,
  /\bpresident\b/i,
  /\bcapital\b/i,
];

export async function answerMatchQuestion(
  db: DatabaseSync,
  matchId: string,
  question: string,
  selectedMatchTitle?: string,
  selectedMatchId?: string
): Promise<string> {
  const q = (question || '').trim();
  if (!q) {
    return 'Please ask a question about the current match.';
  }

  const match = getMatchInfo(db, matchId);
  if (!match) {
    return 'Match not found.';
  }

  if (match.latestSeq === 0) {
    return 'No deliveries have been bowled yet in this match, so there are no stats to answer from yet.';
  }

  for (const pat of UNANSWERABLE_PATTERNS) {
    if (pat.test(q)) {
      return "I can only answer questions using the stored ball-by-ball data for this match. That detail isn't in the match records.";
    }
  }

  const allBatsmen = [...(match.firstInnings?.batsmen || []), ...match.scorecard.batsmen];
  const allBowlers = [...(match.firstInnings?.bowlers || []), ...match.scorecard.bowlers];
  const topScorer = [...allBatsmen].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const topWicketTaker = [...allBowlers].sort(
    (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
  )[0];

  const facts = {
    matchTitle: match.title,
    status: match.status,
    currentInnings: match.currentInnings,
    targetRuns: match.targetRuns,
    currentScorecard: {
      battingTeam: match.scorecard.battingTeam,
      runs: match.scorecard.runs,
      wickets: match.scorecard.wickets,
      overs: match.scorecard.overs,
      runRate: match.scorecard.runRate,
      striker: match.scorecard.striker,
      nonStriker: match.scorecard.nonStriker,
      currentBowler: match.scorecard.currentBowler,
      batsmen: match.scorecard.batsmen,
      bowlers: match.scorecard.bowlers,
    },
    firstInnings: match.firstInnings
      ? {
          battingTeam: match.firstInnings.battingTeam,
          runs: match.firstInnings.runs,
          wickets: match.firstInnings.wickets,
          overs: match.firstInnings.overs,
          runRate: match.firstInnings.runRate,
          batsmen: match.firstInnings.batsmen,
          bowlers: match.firstInnings.bowlers,
        }
      : null,
    topScorer: topScorer || null,
    topWicketTaker: topWicketTaker || null,
  };

  const [liveFeed, selectedRealDetail] = await Promise.all([
    fetchRealLiveMatches().catch(() => ({ matches: [] })),
    selectedMatchId ? fetchRealMatchDetail(selectedMatchId).catch(() => null) : Promise.resolve(null),
  ]);

  const factsWithLive = selectedRealDetail
    ? {
        selectedLiveMatch: {
          description: selectedRealDetail.description,
          status: selectedRealDetail.status,
          innings: selectedRealDetail.innings,
          currentBatters: selectedRealDetail.currentBatters,
          currentBowlers: selectedRealDetail.currentBowlers,
        },
        realLiveMatches: liveFeed.matches.slice(0, 6).map((m) => m.title),
      }
    : {
        demoMatch: facts,
        currentlySelectedLiveMatch: selectedMatchTitle || null,
        realLiveMatches: liveFeed.matches.slice(0, 8).map((m) => m.title),
      };

  const llmAnswer = await callLlm(
    'You are Krikbuzz AI. Answer the user question clearly and concisely using ONLY the exact numbers, names, and facts in the provided JSON. ' +
      'If `currentlySelectedLiveMatch` is present, prioritize answering about that match when the user asks about the current/selected match, its score, batters, bowlers, or status. ' +
      'If asked who will win, NEVER guess or invent odds—instead state the current match situation (scores/status/lead/target) from the JSON and note that a final winner cannot be predicted from live data alone. ' +
      'If the JSON does not contain the requested information (e.g. tomorrow schedule, weather, pitch, salary), clearly say it is not in the match data.',
    `Match Data:\n${JSON.stringify(factsWithLive)}\n\nQuestion: ${q}`,
    6000
  );
  if (llmAnswer) {
    return llmAnswer;
  }

  // Deterministic grounded fallback (zero hallucination)
  const lower = q.toLowerCase();

  // If a real live match is selected and we have its live ESPNcricinfo details, answer from it
  if (selectedRealDetail) {
    const latestInn = selectedRealDetail.innings[selectedRealDetail.innings.length - 1];
    if (lower.includes('batter') || lower.includes('batsman') || lower.includes('batting')) {
      if (selectedRealDetail.currentBatters.length > 0) {
        const list = selectedRealDetail.currentBatters
          .map((b) => `${b.name} ${b.runs} (${b.balls}b, ${b.fours}x4, ${b.sixes}x6, SR ${b.strikeRate})`)
          .join('; ');
        return `Current batters (${selectedRealDetail.description || selectedMatchTitle}): ${list}.`;
      }
      return `No active batters listed right now for ${selectedMatchTitle || selectedRealDetail.description}. Status: ${selectedRealDetail.status || 'In progress'}.`;
    }
    if (lower.includes('bowler') || lower.includes('bowling')) {
      if (selectedRealDetail.currentBowlers.length > 0) {
        const list = selectedRealDetail.currentBowlers
          .map((bw) => `${bw.name} ${bw.overs} ov, ${bw.wickets}/${bw.runsConceded} (Econ ${bw.economy})`)
          .join('; ');
        return `Current bowlers (${selectedRealDetail.description || selectedMatchTitle}): ${list}.`;
      }
      return `No active bowlers listed right now for ${selectedMatchTitle || selectedRealDetail.description}. Status: ${selectedRealDetail.status || 'In progress'}.`;
    }
    if (lower.includes('win') || lower.includes('winner')) {
      const summary = selectedRealDetail.innings
        .map((i) => `${i.teamName} ${i.runs}/${i.wickets} (${i.overs} ov)`)
        .join(' vs ');
      return `Live situation: ${summary || selectedMatchTitle}. ${selectedRealDetail.status ? `Status: ${selectedRealDetail.status}. ` : ''}I can't predict the final winner from live data alone.`;
    }
    if (lower.includes('run rate') || /\brr\b/i.test(q)) {
      if (latestInn) {
        return `${latestInn.teamName} is ${latestInn.runs}/${latestInn.wickets} in ${latestInn.overs} overs (Run Rate: ${latestInn.runRate}).`;
      }
    }
    if (lower.includes('score') || lower.includes('status') || lower.includes('wickets') || lower.includes('overs')) {
      const summary = selectedRealDetail.innings
        .map((i) => `${i.teamName} ${i.runs}/${i.wickets} (${i.overs} ov, RR ${i.runRate})`)
        .join(' | ');
      return `${summary || selectedMatchTitle}${selectedRealDetail.status ? ` — ${selectedRealDetail.status}` : ''}.`;
    }
  }

  // Check if question asks about a specific real live match/team from ESPNcricinfo feed
  const matchedLive = liveFeed.matches.find((m) => {
    const words = m.title
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length >= 4 && w !== 'women' && w !== 'strikers');
    return words.some((w) => lower.includes(w));
  });
  if (matchedLive) {
    const asteriskSide = matchedLive.title
      .split(/\s+v\s+/i)
      .find((s) => s.includes('*'))
      ?.replace('*', '')
      .trim();
    return asteriskSide
      ? `Live score: ${matchedLive.title} (${asteriskSide} is currently batting).`
      : `Live match status: ${matchedLive.title}.`;
  }

  if (lower.includes('live match') || lower.includes('other match') || lower.includes('real match') || lower.includes('all match')) {
    if (liveFeed.matches.length === 0) {
      return `Currently tracking ${match.title} (${match.status}: ${match.scorecard.battingTeam} ${match.scorecard.runs}/${match.scorecard.wickets} in ${match.scorecard.overs} ov).`;
    }
    const list = liveFeed.matches
      .slice(0, 6)
      .map((m) => m.title)
      .join(' | ');
    return `Live matches right now: ${list}`;
  }
  if (/\b(is|match)\b.*\blive\b|\bstatus\b/i.test(q)) {
    return `Yes, ${match.title} is ${match.status}: ${match.scorecard.battingTeam} is ${match.scorecard.runs}/${match.scorecard.wickets} in ${match.scorecard.overs} overs (RR ${match.scorecard.runRate}).`;
  }
  if (lower.includes('top scorer') || lower.includes('most runs') || lower.includes('highest score')) {
    if (!topScorer) return 'No batsman has scored yet.';
    return `The top scorer is ${topScorer.name} with ${topScorer.runs} runs off ${topScorer.balls} balls (${topScorer.fours} fours, ${topScorer.sixes} sixes, SR ${topScorer.strikeRate}).`;
  }
  if (lower.includes('top wicket') || lower.includes('most wicket') || lower.includes('best bowler')) {
    if (!topWicketTaker) return 'No bowling figures recorded yet.';
    return `The leading bowler is ${topWicketTaker.name} with ${topWicketTaker.wickets} wicket(s) for ${topWicketTaker.runsConceded} runs in ${topWicketTaker.overs} overs (Econ ${topWicketTaker.economy}).`;
  }
  if (lower.includes('run rate') || /\brr\b/i.test(q)) {
    return `${match.scorecard.battingTeam}'s current run rate is ${match.scorecard.runRate} (${match.scorecard.runs}/${match.scorecard.wickets} in ${match.scorecard.overs} overs).`;
  }
  if (lower.includes('target') || lower.includes('need')) {
    if (!match.targetRuns) {
      return `This is the 1st innings; no target has been set yet. ${match.scorecard.battingTeam} is ${match.scorecard.runs}/${match.scorecard.wickets} (${match.scorecard.overs} ov).`;
    }
    const needed = Math.max(0, match.targetRuns - match.scorecard.runs);
    return `${match.scorecard.battingTeam} needs ${needed} more run(s) to reach the target of ${match.targetRuns}.`;
  }
  if (lower.includes('six') || lower.includes('four') || lower.includes('boundar')) {
    const sixes = allBatsmen.reduce((s, b) => s + b.sixes, 0);
    const fours = allBatsmen.reduce((s, b) => s + b.fours, 0);
    return `Across the stored deliveries, there have been ${fours} four(s) and ${sixes} six(es).`;
  }
  if (lower.includes('score') || lower.includes('wickets') || lower.includes('overs') || lower.includes('status')) {
    return `${match.scorecard.battingTeam} is ${match.scorecard.runs}/${match.scorecard.wickets} in ${match.scorecard.overs} overs (Run Rate: ${match.scorecard.runRate}).`;
  }

  // Check if question mentions a specific player
  const matchedBat = allBatsmen.find((b) => lower.includes(b.name.toLowerCase()));
  if (matchedBat) {
    return `${matchedBat.name}: ${matchedBat.runs} runs (${matchedBat.balls} balls, ${matchedBat.fours}x4, ${matchedBat.sixes}x6, SR ${matchedBat.strikeRate})${matchedBat.out ? `, out (${matchedBat.dismissal})` : ', not out'}.`;
  }
  const matchedBowl = allBowlers.find((b) => lower.includes(b.name.toLowerCase()));
  if (matchedBowl) {
    return `${matchedBowl.name}: ${matchedBowl.overs} overs, ${matchedBowl.runsConceded} runs conceded, ${matchedBowl.wickets} wicket(s), economy ${matchedBowl.economy}.`;
  }

  return "I can only answer questions using the stored ball-by-ball data for this match (scores, run rates, batsmen, bowlers, boundaries, and targets). That specific detail isn't in the match records.";
}
