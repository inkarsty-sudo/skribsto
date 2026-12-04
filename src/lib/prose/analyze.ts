/**
 * Tier 1 prose analysis: pure, local, no network.
 *
 * Runs inside a Web Worker (see src/workers/proseWorker.ts). Everything here
 * is deterministic string work over the document's plain text, so the same
 * offsets can be mapped back onto the editor afterwards. The rules are hints,
 * not verdicts — severity separates "reword this" from "worth a look".
 */

export type Severity = "high" | "medium" | "low";

export type ProseRule =
  | "slop"
  | "custom"
  | "glue"
  | "filter"
  | "adverb"
  | "passive"
  | "echo-word"
  | "echo-starter"
  | "rhythm";

export interface ProseSpan {
  /** Offset into the analyzed text. */
  start: number;
  end: number;
  /** The matched text, for display. */
  text: string;
}

export interface Finding {
  rule: ProseRule;
  severity: Severity;
  message: string;
  /** Document-level findings (rhythm) have no spans. */
  spans: ProseSpan[];
}

export interface SentenceInfo {
  start: number;
  end: number;
  words: number;
}

export interface ProseStats {
  words: number;
  sentences: number;
  paragraphs: number;
  avgSentenceLength: number;
  /** Flesch–Kincaid grade level (approximate, syllable-estimated). */
  fleschKincaidGrade: number;
  /** Coefficient of variation of sentence lengths; 0 = metronome. */
  burstiness: number;
  uniformRhythm: boolean;
  /** Share of non-whitespace characters inside dialogue quotes (0–1). */
  dialogueRatio: number;
  /** Sentence counts by length: short <8, mid 8–25, long >25 words. */
  lengthBuckets: { short: number; mid: number; long: number };
  /** Average words per paragraph. */
  avgParagraphWords: number;
  counts: Record<ProseRule, number>;
  /** Sentence lengths in order, for the rhythm strip (capped). */
  sentenceLengths: number[];
  /** Sentence offsets for jumping from the strip (capped). */
  sentenceSpans: SentenceInfo[];
}

export interface AnalysisResult {
  findings: Finding[];
  stats: ProseStats;
}

/** Findings kept per rule; totals still count everything. */
const MAX_FINDINGS_PER_RULE = 400;
/** Sentence metadata kept for the heatmap strip. */
const MAX_SENTENCE_INDEX = 5000;

// ---------------------------------------------------------------------------
// Tokenization & sentence segmentation
// ---------------------------------------------------------------------------

interface Token {
  lower: string;
  start: number;
  end: number;
}

const WORD_RE = /[A-Za-z][A-Za-z'’-]*/g;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(WORD_RE)) {
    const raw = match[0];
    tokens.push({ lower: raw.toLowerCase(), start: match.index, end: match.index + raw.length });
  }
  return tokens;
}

const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc",
  "inc", "ltd", "co", "no", "pg", "pp", "vol", "al", "e.g", "i.e", "cf",
]);

interface SentenceRange {
  start: number;
  end: number;
}

/**
 * Sentence splitter that respects dialogue quotes, ellipses, abbreviations
 * and decimals. Deliberately conservative: merging two sentences is better
 * than splitting a quotation in half.
 */
function splitSentences(text: string): SentenceRange[] {
  const out: SentenceRange[] = [];
  const n = text.length;
  let start = 0;
  let inQuote = false;
  let i = 0;

  while (i < n) {
    const ch = text[i];
    if (ch === '"') {
      inQuote = !inQuote;
      i += 1;
      continue;
    }
    if (inQuote || !".!?…".includes(ch)) {
      i += 1;
      continue;
    }
    if (ch === "…") {
      // Ellipses trail, they don't stop.
      i += 1;
      continue;
    }
    // Consume the run of terminators, then closing quotes/brackets.
    let j = i;
    while (j + 1 < n && ".!?".includes(text[j + 1])) j += 1;
    let k = j;
    while (k + 1 < n && "\"'”’)]".includes(text[k + 1])) k += 1;

    const atEnd = k + 1 >= n;
    const next = atEnd ? "" : text[k + 1];
    const afterSpace = atEnd || /\s/.test(next);
    const runIsDot = text.slice(i, j + 1).replace(/[^.]/g, "").length === j + 1 - i;

    let stop = false;
    if (afterSpace) {
      if (runIsDot) {
        // A "." only stops a sentence when a new one visibly follows.
        const rest = text.slice(k + 1, k + 30);
        const startsNew = atEnd || /^\s+["'“(\[]*[A-Z0-9“"']/.test(rest);
        const prevWord = lastWord(text, i);
        const prevChar = i > 0 ? text[i - 1] : "";
        const isDecimal = /[0-9]/.test(prevChar);
        const isAbbrev = ABBREVIATIONS.has(prevWord) || /^[A-Za-z]$/.test(prevWord);
        stop = startsNew && !isDecimal && !isAbbrev;
      } else {
        // "!" / "?": stop when not inside a quote (handled above) and the
        // next thing looks like new prose, not a dialogue tag.
        stop = atEnd || /^\s+["'“(\[]*[A-Z0-9]/.test(text.slice(k + 1, k + 30));
      }
    }

    if (stop) {
      out.push({ start, end: k + 1 });
      start = k + 1;
      i = k + 1;
    } else {
      i = j + 1;
    }
  }

  if (start < n && text.slice(start).trim().length > 0) {
    out.push({ start, end: n });
  }
  return out;
}

/** The last word before position `pos` (lowercased). */
function lastWord(text: string, pos: number): string {
  let i = pos - 1;
  while (i >= 0 && /[^A-Za-z.]/.test(text[i])) i -= 1;
  const end = i + 1;
  while (i >= 0 && /[A-Za-z.]/.test(text[i])) i -= 1;
  return text.slice(i + 1, end).toLowerCase();
}

// ---------------------------------------------------------------------------
// Readability helpers
// ---------------------------------------------------------------------------

function estimateSyllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length === 0) return 0;
  if (w.length <= 3) return 1;
  let s = w;
  if (s.endsWith("e") && !s.endsWith("le") && s.length > 2) s = s.slice(0, -1);
  const groups = s.match(/[aeiouy]+/g);
  return Math.max(1, Math.min(9, groups ? groups.length : 1));
}

// ---------------------------------------------------------------------------
// Dictionaries
// ---------------------------------------------------------------------------

/** Phrase-level AI-isms: high severity. */
const SLOP_PHRASES: string[] = [
  "a testament to", "testament to", "stood as a testament",
  "in the realm of", "the realm of", "in the world of", "the world of",
  "ever-evolving", "ever changing", "in today's world", "in today’s world",
  "when it comes to", "it is important to note", "it's important to note",
  "it is worth noting", "it's worth noting", "dive into", "deep dive",
  "delve into", "unlock the power", "unleash your", "embark on a journey",
  "embark on", "a game-changer", "game changer", "cutting-edge",
  "state-of-the-art", "the epitome of", "epitome of", "a rich tapestry",
  "tapestry of", "a symphony of", "symphony of", "a ballet of", "ballet of",
  "a dance of", "a whirlwind of", "navigating the complexities",
  "navigate the complexities", "the landscape of", "in the landscape of",
  "a myriad of", "myriad of", "a plethora of", "plethora of",
  "plays a crucial role", "plays a vital role", "play a crucial role",
  "play a vital role", "a beacon of", "beacon of", "a haven of", "haven of",
  "speaks volumes", "speak volumes", "there is no denying",
  "a rich blend of", "a testament",
];

/** Single-word AI-isms: medium severity. */
const SLOP_WORDS = new Set([
  "delve", "tapestry", "testament", "vibrant", "realm", "nestled",
  "bustling", "palpable", "cacophony", "symphony", "orchestrated",
  "interplay", "myriad", "plethora", "quintessential", "pivotal",
  "paramount", "holistic", "leverage", "showcase", "showcases",
  "underscored", "underscores", "fosters", "foster", "cultivate",
  "seamless", "seamlessly", "embark", "unleash", "elevate", "crafted",
  "bustle", "labyrinthine", "evermore",
]);

/** Essay connectives: medium. Sentence-initial words are checked separately. */
const GLUE_PHRASES = [
  "in addition", "on the other hand", "in contrast", "for instance",
  "in fact", "as a result", "in conclusion", "to summarize", "in summary",
  "that being said", "with that said", "at the end of the day",
  "due to the fact that", "for the purpose of", "in order to",
  "it is important to note", "needless to say", "rest assured",
];

const GLUE_INITIAL = new Set([
  "however", "moreover", "furthermore", "additionally", "consequently",
  "nevertheless", "nonetheless", "therefore", "thus", "indeed",
  "ultimately", "essentially", "fundamentally", "importantly", "notably",
  "significantly", "meanwhile", "thereafter", "moreover",
]);

/** Filter verbs — sensation at one remove. Low severity. */
const FILTER_WORDS = new Set([
  "felt", "feel", "feels", "realize", "realized", "realizes",
  "notice", "noticed", "notices", "watch", "watched", "watching",
  "watches", "see", "saw", "seen", "hear", "heard", "listen", "listened",
  "wonder", "wondered", "wondering", "know", "knew", "known",
  "seem", "seemed", "seems", "appear", "appeared", "appears",
]);

/** -ly words that are adjectives or nouns, not adverbs. */
const LY_NOT_ADVERB = new Set([
  "only", "early", "likely", "ugly", "silly", "friendly", "lovely",
  "lonely", "deadly", "family", "jelly", "belly", "company", "supply",
  "apply", "reply", "sly", "manly", "womanly", "childly",
]);

/** Intensifiers: medium within the adverb rule. */
const INTENSIFIERS = new Set([
  "very", "really", "quite", "simply", "literally", "totally", "deeply",
  "extremely", "incredibly", "absolutely", "completely", "thoroughly",
  "perfectly", "utterly", "rather",
]);

const BE_VERBS = new Set([
  "am", "is", "are", "was", "were", "be", "been", "being", "get", "gets",
  "got", "gotten",
]);

const IRREGULAR_PARTICIPLES = new Set([
  "arisen", "bitten", "blew", "blown", "broken", "brought", "built",
  "burnt", "burst", "bought", "caught", "chosen", "come", "cost", "cut",
  "dealt", "dug", "done", "drawn", "driven", "eaten", "fallen", "fed",
  "fought", "found", "fled", "flown", "forgotten", "grown", "had", "heard",
  "hit", "held", "hurt", "kept", "knelt", "laid", "led", "lent", "let",
  "lost", "made", "met", "paid", "proven", "put", "quit", "ridden", "risen",
  "run", "said", "sat", "sold", "sent", "set", "sewn", "shaken", "shed",
  "shone", "shot", "showed", "shrunk", "shut", "sung", "sunk", "spent", "spit",
  "split", "spread", "stolen", "stood", "stuck", "stung", "struck",
  "swept", "swum", "taken", "taught", "torn", "told", "thought", "thrown",
  "understood", "upset", "woken", "worn", "won", "woven", "written",
]);

/** Words too short/common to echo-flag. */
const ECHO_STOPWORDS = new Set([
  "there", "where", "while", "about", "again", "could", "should", "would",
  "other", "which", "what", "when", "then", "than", "that", "this", "with",
  "from", "have", "has", "had", "were", "will", "been", "being", "their",
  "them", "they", "thee", "hers", "his", "her", "its", "your", "yours",
]);

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

interface RuleContext {
  text: string;
  lower: string;
  tokens: Token[];
  sentences: SentenceRange[];
  findings: Finding[];
  counts: Record<ProseRule, number>;
  /** Findings kept per rule (counts above still track everything). */
  kept: Partial<Record<ProseRule, number>>;
  /** Spans already claimed by a phrase rule (prevents triple-matches). */
  claimed: { start: number; end: number }[];
}

function addFinding(
  ctx: RuleContext,
  rule: ProseRule,
  severity: Severity,
  message: string,
  spans: ProseSpan[],
): void {
  ctx.counts[rule] += spans.length || 1;
  if (spans.length > 0) {
    const keptCount = ctx.kept[rule] ?? 0;
    if (keptCount >= MAX_FINDINGS_PER_RULE) return;
    ctx.kept[rule] = keptCount + 1;
  }
  ctx.findings.push({ rule, severity, message, spans });
}

function spanAt(ctx: RuleContext, start: number, end: number): ProseSpan {
  return { start, end, text: ctx.text.slice(start, end) };
}

/** True when [start, end) overlaps an already-claimed phrase span. */
function isClaimed(ctx: RuleContext, start: number, end: number): boolean {
  return ctx.claimed.some((range) => start < range.end && end > range.start);
}

function claim(ctx: RuleContext, start: number, end: number): void {
  ctx.claimed.push({ start, end });
}

/** First word of a sentence range plus its absolute offset (or null). */
function sentenceLead(ctx: RuleContext, range: SentenceRange): Token | null {
  const raw = ctx.text.slice(range.start, range.end);
  const lead = raw.match(/^\s*([A-Za-z'’-]+)/);
  if (!lead) return null;
  const start = range.start + (raw.length - raw.trimStart().length);
  return { lower: lead[1].toLowerCase(), start, end: start + lead[1].length };
}

/** Word-boundary-aware phrase scan over the lowercased text. */
function findPhrase(ctx: RuleContext, phrase: string, onHit: (start: number, end: number) => void): void {
  let from = 0;
  for (;;) {
    const hit = ctx.lower.indexOf(phrase, from);
    if (hit === -1) return;
    const before = hit === 0 ? " " : ctx.lower[hit - 1];
    const afterIdx = hit + phrase.length;
    const after = afterIdx >= ctx.lower.length ? " " : ctx.lower[afterIdx];
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) {
      onHit(hit, afterIdx);
    }
    from = hit + 1;
  }
}

function runSlopRule(ctx: RuleContext, customWords: string[]): void {
  for (const phrase of SLOP_PHRASES) {
    findPhrase(ctx, phrase, (start, end) => {
      if (isClaimed(ctx, start, end)) return;
      claim(ctx, start, end);
      addFinding(ctx, "slop", "high", `“${ctx.text.slice(start, end)}” — a phrase models reach for`, [spanAt(ctx, start, end)]);
    });
  }
  for (const word of SLOP_WORDS) {
    findPhrase(ctx, word, (start, end) => {
      if (isClaimed(ctx, start, end)) return;
      claim(ctx, start, end);
      addFinding(ctx, "slop", "medium", `“${word}” — an overworked AI-ism`, [spanAt(ctx, start, end)]);
    });
  }
  for (const word of customWords) {
    const phrase = word.toLowerCase();
    if (!phrase) continue;
    findPhrase(ctx, phrase, (start, end) => {
      if (isClaimed(ctx, start, end)) return;
      claim(ctx, start, end);
      addFinding(ctx, "custom", "medium", `“${word}” — on your tired-words list`, [spanAt(ctx, start, end)]);
    });
  }
}

function runGlueRule(ctx: RuleContext): void {
  for (const phrase of GLUE_PHRASES) {
    findPhrase(ctx, phrase, (start, end) => {
      if (isClaimed(ctx, start, end)) return;
      claim(ctx, start, end);
      addFinding(ctx, "glue", "medium", `“${ctx.text.slice(start, end)}” — essay connective`, [spanAt(ctx, start, end)]);
    });
  }
  // Sentence-initial connectives.
  for (const range of ctx.sentences) {
    const lead = sentenceLead(ctx, range);
    if (!lead || !GLUE_INITIAL.has(lead.lower)) continue;
    addFinding(
      ctx,
      "glue",
      "medium",
      `“${ctx.text.slice(lead.start, lead.end)}” opens a sentence like an essay`,
      [spanAt(ctx, lead.start, lead.end)],
    );
  }
}

function runFilterRule(ctx: RuleContext): void {
  for (const token of ctx.tokens) {
    if (FILTER_WORDS.has(token.lower)) {
      addFinding(ctx, "filter", "low", `“${token.lower}” — a filter word; give the sensation directly`, [spanAt(ctx, token.start, token.end)]);
    }
  }
}

function runAdverbRule(ctx: RuleContext): void {
  for (const token of ctx.tokens) {
    if (INTENSIFIERS.has(token.lower)) {
      addFinding(ctx, "adverb", "medium", `“${token.lower}” — an intensifier doing the work of a stronger verb`, [spanAt(ctx, token.start, token.end)]);
      continue;
    }
    if (
      token.lower.length > 4 &&
      token.lower.endsWith("ly") &&
      !LY_NOT_ADVERB.has(token.lower)
    ) {
      addFinding(ctx, "adverb", "low", `“${token.lower}” — adverb`, [spanAt(ctx, token.start, token.end)]);
    }
  }
}

function runPassiveRule(ctx: RuleContext): void {
  const tokens = ctx.tokens;
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (!BE_VERBS.has(tokens[i].lower)) continue;
    // Allow at most one adverb between the be-verb and the participle.
    let j = i + 1;
    if (j < tokens.length && tokens[j].lower.endsWith("ly")) j += 1;
    if (j >= tokens.length) continue;
    const participle = tokens[j].lower;
    const isParticiple =
      (participle.length > 3 && participle.endsWith("ed")) ||
      IRREGULAR_PARTICIPLES.has(participle);
    if (!isParticiple) continue;
    addFinding(
      ctx,
      "passive",
      "low",
      `“${ctx.text.slice(tokens[i].start, tokens[j].end)}” — possible passive voice`,
      [spanAt(ctx, tokens[i].start, tokens[j].end)],
    );
    i = j; // Don't chain overlapping passives.
  }
}

function runEchoWordRule(ctx: RuleContext): void {
  const tokens = ctx.tokens;
  const WINDOW = 15;
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.lower.length < 5 || ECHO_STOPWORDS.has(token.lower)) continue;
    const from = Math.max(0, i - WINDOW);
    for (let j = from; j < i; j += 1) {
      if (tokens[j].lower === token.lower) {
        addFinding(
          ctx,
          "echo-word",
          "low",
          `“${token.lower}” returns within a few words`,
          [spanAt(ctx, token.start, token.end)],
        );
        break;
      }
    }
  }
}

function runEchoStarterRule(ctx: RuleContext): void {
  if (ctx.sentences.length < 3) return;
  const starters: (Token | null)[] = ctx.sentences.map((range) =>
    sentenceLead(ctx, range),
  );
  let run = 1;
  for (let i = 1; i <= starters.length; i += 1) {
    const same =
      i < starters.length &&
      starters[i] !== null &&
      starters[i - 1] !== null &&
      starters[i]!.lower === starters[i - 1]!.lower &&
      starters[i]!.lower.length >= 3 &&
      !ECHO_STOPWORDS.has(starters[i]!.lower);
    if (same) {
      run += 1;
      if (run >= 3) {
        addFinding(
          ctx,
          "echo-starter",
          "medium",
          `sentences keep opening with “${starters[i]!.lower}”`,
          [spanAt(ctx, starters[i]!.start, starters[i]!.end)],
        );
      }
    } else {
      run = 1;
    }
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function emptyCounts(): Record<ProseRule, number> {
  return {
    slop: 0, custom: 0, glue: 0, filter: 0, adverb: 0,
    passive: 0, "echo-word": 0, "echo-starter": 0, rhythm: 0,
  };
}

export function analyze(text: string, customWords: string[] = []): AnalysisResult {
  const tokens = tokenize(text);
  const sentences = splitSentences(text);
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 0).length;

  const ctx: RuleContext = {
    text,
    lower: text.toLowerCase(),
    tokens,
    sentences,
    findings: [],
    counts: emptyCounts(),
    kept: {},
    claimed: [],
  };

  runSlopRule(ctx, customWords);
  runGlueRule(ctx);
  runFilterRule(ctx);
  runAdverbRule(ctx);
  runPassiveRule(ctx);
  runEchoWordRule(ctx);
  runEchoStarterRule(ctx);

  // Rhythm: coefficient of variation across sentence lengths.
  const perSentence = sentences.map((range) =>
    countWordsIn(text.slice(range.start, range.end)),
  );
  const lengths = perSentence.filter((count) => count > 0);
  const mean = lengths.length > 0 ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0;
  const variance =
    lengths.length > 1
      ? lengths.reduce((acc, len) => acc + (len - mean) ** 2, 0) / (lengths.length - 1)
      : 0;
  const stdDev = Math.sqrt(variance);
  const burstiness = mean > 0 ? stdDev / mean : 0;
  const uniformRhythm = lengths.length >= 12 && burstiness < 0.25;
  if (uniformRhythm) {
    addFinding(
      ctx,
      "rhythm",
      "medium",
      "sentences run at a metronome — vary the length",
      [],
    );
  }

  // Readability.
  const wordCount = tokens.length;
  const sentenceCount = Math.max(1, sentences.length);
  const syllables = tokens.reduce((acc, token) => acc + estimateSyllables(token.lower), 0);
  const fleschKincaidGrade =
    wordCount > 0
      ? Math.max(0, Math.min(18, 0.39 * (wordCount / sentenceCount) + 11.8 * (syllables / wordCount) - 15.59))
      : 0;

  // Sentence-length mix for the health panel: short (<8), mid (8–25),
  // long (>25 words).
  const lengthBuckets = { short: 0, mid: 0, long: 0 };
  for (const len of lengths) {
    if (len < 8) lengthBuckets.short += 1;
    else if (len <= 25) lengthBuckets.mid += 1;
    else lengthBuckets.long += 1;
  }

  const stats: ProseStats = {
    words: wordCount,
    sentences: sentences.length,
    paragraphs,
    avgSentenceLength: mean,
    fleschKincaidGrade: Math.round(fleschKincaidGrade * 10) / 10,
    burstiness: Math.round(burstiness * 100) / 100,
    uniformRhythm,
    dialogueRatio: Math.round(dialogueShare(text) * 1000) / 1000,
    lengthBuckets,
    avgParagraphWords: paragraphs > 0 ? Math.round((wordCount / paragraphs) * 10) / 10 : 0,
    counts: ctx.counts,
    sentenceLengths: lengths.slice(0, MAX_SENTENCE_INDEX),
    sentenceSpans: sentences.slice(0, MAX_SENTENCE_INDEX).map((range, index) => ({
      start: range.start,
      end: range.end,
      words: perSentence[index] ?? 0,
    })),
  };

  return { findings: ctx.findings, stats };
}

const WORD_COUNT_RE = /[A-Za-z0-9][A-Za-z0-9'’-]*/g;

function countWordsIn(text: string): number {
  let count = 0;
  for (; ;) {
    const match = WORD_COUNT_RE.exec(text);
    if (!match) break;
    count += 1;
  }
  return count;
}

/**
 * Quote pairs the dialogue share understands: straight, curly, and French
 * guillemets. Single quotes are deliberately excluded — the apostrophe is
 * too common inside words to trust.
 */
const QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["\u201C", "\u201D"], // “ … ”
  ["«", "»"],
];

/**
 * The share of non-whitespace characters that sit inside dialogue quotes.
 * A small state machine over code points; an unclosed quote simply runs to
 * the end of the text.
 */
function dialogueShare(text: string): number {
  let total = 0;
  let spoken = 0;
  let closer: string | null = null;
  for (const ch of text) {
    const space = /\s/.test(ch);
    if (!space) total += 1;
    if (closer !== null) {
      if (!space) spoken += 1;
      if (ch === closer) closer = null;
      continue;
    }
    for (const [open, close] of QUOTE_PAIRS) {
      if (ch === open) {
        closer = close;
        break;
      }
    }
  }
  return total > 0 ? spoken / total : 0;
}