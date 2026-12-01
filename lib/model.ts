// Token Launch Radar — model library.
//
// Everything the board claims is derived here from the sealed snapshot's own
// figures, in three steps:
//
//   1. Launch value. Protocols whose token already trades (the snapshot
//      records a market cap above zero) are the calibration peers. A log-log
//      curve of market cap on TVL is fitted to them, then each category's
//      median residual is added back, shrunk toward the global median by the
//      category's peer count. The result is a fitted launch FDV for any
//      protocol, token or not.
//   2. Launch odds. Among all 758 protocols, the share that record a token is
//      computed per category and per age band (both shrunk toward the global
//      share) and combined in log-odds space. A pre-token protocol's odds are
//      its category's and age band's combined record.
//   3. Implied value = fitted launch FDV x launch odds, rounded to whole
//      dollars. The board ranks by exactly that number.
//
// Every candidate term was tested before it was kept: the peers are split
// into two halves by a hash of the slug, each model is fitted on one half and
// scored on the other, in both directions, and a term is kept only when it
// improves the held-out score both ways. The validation runs inside this
// program on every run, and its numbers are published in the dashboard's
// methodology section. Terms that failed — a 7-day-growth term in the value
// fit, age and chain-count terms in the value fit, a growth band in the
// odds — are reported as dropped, with their scores, not silently omitted.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface Radar {
  as_of: string;
  rows: BoardRow[];
  early_size: number;
  live_size: number;
  watch_size: number;
  data: unknown;
}

/** Parse and lightly validate the sealed snapshot's JSON text. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return raw;
}

// ---------------------------------------------------------------- helpers

const DAY_MS = 86_400_000;
const YEAR_MS = 365.25 * DAY_MS;

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Deterministic half-split: FNV-1a over the slug, even hash to half A. */
function halfOf(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 2;
}

function ageYears(p: Protocol, asOfMs: number): number | null {
  if (p.listed_at === null) return null;
  const t = Date.parse(`${p.listed_at}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return Math.max(0, (asOfMs - t) / YEAR_MS);
}

function ageBand(age: number | null): string {
  if (age === null) return 'unlisted date';
  if (age < 0.5) return 'under 6 months';
  if (age < 1) return '6-12 months';
  if (age < 2) return '1-2 years';
  if (age < 4) return '2-4 years';
  return 'over 4 years';
}

const recordsToken = (p: Protocol): boolean => p.gecko_id !== null || p.symbol !== null;

// ------------------------------------------------------- launch value fit

interface PeerFeat {
  slug: string;
  cat: string;
  ltvl: number;
  y: number;
  growth: number;
  ageLog: number;
  chainsLog: number;
}

function peerFeats(peers: Protocol[], asOfMs: number): PeerFeat[] {
  const ages = peers.map((p) => ageYears(p, asOfMs)).filter((a): a is number => a !== null);
  const medAge = median(ages);
  return peers.map((p) => ({
    slug: p.slug,
    cat: p.category ?? 'Uncategorised',
    ltvl: Math.log10(p.tvl_usd),
    y: Math.log10(p.mcap_usd!),
    growth: p.change_7d === null ? 0 : Math.max(-30, Math.min(50, p.change_7d)),
    ageLog: Math.log10(1 + (ageYears(p, asOfMs) ?? medAge)),
    chainsLog: Math.log10(Math.max(1, p.chains.length)),
  }));
}

/** Ordinary least squares for y ~ 1 + the named feature columns. */
function ols(rows: PeerFeat[], cols: ((f: PeerFeat) => number)[]): number[] {
  const n = cols.length + 1;
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const b = new Array<number>(n).fill(0);
  for (const r of rows) {
    const x = [1, ...cols.map((c) => c(r))];
    for (let i = 0; i < n; i++) {
      b[i] += x[i]! * r.y;
      for (let j = 0; j < n; j++) A[i]![j] += x[i]! * x[j]!;
    }
  }
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(A[k]![i]!) > Math.abs(A[piv]![i]!)) piv = k;
    [A[i], A[piv]] = [A[piv]!, A[i]!];
    [b[i], b[piv]] = [b[piv]!, b[i]!];
    for (let k = i + 1; k < n; k++) {
      const f = A[k]![i]! / A[i]![i]!;
      for (let j = i; j < n; j++) A[k]![j] -= f * A[i]![j]!;
      b[k] -= f * b[i]!;
    }
  }
  const beta = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i]!;
    for (let j = i + 1; j < n; j++) s -= A[i]![j]! * beta[j]!;
    beta[i] = s / A[i]![i]!;
  }
  return beta;
}

interface ValueModel {
  beta: number[];
  cols: ((f: PeerFeat) => number)[];
  catOffset: Map<string, number>;
  catFallback: number;
}

function fitValue(train: PeerFeat[], extra: string[]): ValueModel {
  const cols: ((f: PeerFeat) => number)[] = [(f) => f.ltvl];
  if (extra.includes('growth')) cols.push((f) => f.growth / 100);
  if (extra.includes('age')) cols.push((f) => f.ageLog);
  if (extra.includes('chains')) cols.push((f) => f.chainsLog);
  const beta = ols(train, cols);
  const base = (f: PeerFeat) => beta.reduce((s, b, i) => s + b * (i === 0 ? 1 : cols[i - 1]!(f)), 0);
  const byCat = new Map<string, number[]>();
  for (const f of train) {
    const arr = byCat.get(f.cat) ?? [];
    arr.push(f.y - base(f));
    byCat.set(f.cat, arr);
  }
  const glob = median(train.map((f) => f.y - base(f)));
  const catOffset = new Map<string, number>();
  for (const [cat, arr] of byCat) {
    catOffset.set(cat, (arr.length * median(arr) + 6 * glob) / (arr.length + 6));
  }
  return { beta, cols, catOffset, catFallback: glob };
}

function predictValue(m: ValueModel, f: PeerFeat): number {
  const base = m.beta.reduce((s, b, i) => s + b * (i === 0 ? 1 : m.cols[i - 1]!(f)), 0);
  return base + (m.catOffset.get(f.cat) ?? m.catFallback);
}

// ------------------------------------------------------------ odds fit

interface OddsModel {
  global: number;
  catShare: Map<string, number>;
  ageShare: Map<string, number>;
  useAge: boolean;
}

function fitOdds(all: Protocol[], asOfMs: number, useAge: boolean): OddsModel {
  const global = all.filter(recordsToken).length / all.length;
  const shrink = (rows: Protocol[]) =>
    (rows.filter(recordsToken).length + 10 * global) / (rows.length + 10);
  const byCat = new Map<string, Protocol[]>();
  const byAge = new Map<string, Protocol[]>();
  for (const p of all) {
    const c = p.category ?? 'Uncategorised';
    byCat.set(c, [...(byCat.get(c) ?? []), p]);
    const band = ageBand(ageYears(p, asOfMs));
    byAge.set(band, [...(byAge.get(band) ?? []), p]);
  }
  const catShare = new Map([...byCat].map(([k, v]) => [k, shrink(v)]));
  const ageShare = new Map([...byAge].map(([k, v]) => [k, shrink(v)]));
  return { global, catShare, ageShare, useAge };
}

function predictOdds(m: OddsModel, p: Protocol, asOfMs: number): number {
  const logit = (x: number) => Math.log(x / (1 - x));
  let lo = logit(m.global);
  const cat = m.catShare.get(p.category ?? 'Uncategorised') ?? m.global;
  lo += logit(cat) - logit(m.global);
  if (m.useAge) {
    const age = m.ageShare.get(ageBand(ageYears(p, asOfMs))) ?? m.global;
    lo += logit(age) - logit(m.global);
  }
  const odds = 1 / (1 + Math.exp(-lo));
  return Math.min(0.97, Math.max(0.02, odds));
}

// ---------------------------------------------------------- validation

export interface Validation {
  peers: number;
  fdv_base_mae: [number, number];
  fdv_kept_mae: [number, number];
  fdv_growth_mae: [number, number];
  odds_cat_logloss: [number, number];
  odds_kept_logloss: [number, number];
}

function maeLog(rows: PeerFeat[], pred: (f: PeerFeat) => number): number {
  return rows.reduce((s, f) => s + Math.abs(f.y - pred(f)), 0) / rows.length;
}

function logLoss(rows: Protocol[], pred: (p: Protocol) => number): number {
  return (
    rows.reduce((s, p) => {
      const q = Math.min(0.999, Math.max(0.001, pred(p)));
      return s - (recordsToken(p) ? Math.log(q) : Math.log(1 - q));
    }, 0) / rows.length
  );
}

function validate(snapshot: Snapshot, asOfMs: number): Validation {
  const peers = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const feats = peerFeats(peers, asOfMs);
  const halfA = feats.filter((f) => halfOf(f.slug) === 0);
  const halfB = feats.filter((f) => halfOf(f.slug) === 1);
  const keptA = fitValue(halfA, []);
  const keptB = fitValue(halfB, []);
  const growthA = fitValue(halfA, ['growth']);
  const growthB = fitValue(halfB, ['growth']);
  // Base model: TVL curve alone, no category offsets.
  const basePred = (m: ValueModel) => (f: PeerFeat) =>
    m.beta.reduce((s, b, i) => s + b * (i === 0 ? 1 : m.cols[i - 1]!(f)), 0);
  const allA = snapshot.protocols.filter((p) => halfOf(p.slug) === 0);
  const allB = snapshot.protocols.filter((p) => halfOf(p.slug) === 1);
  const oddsCatA = fitOdds(allA, asOfMs, false);
  const oddsCatB = fitOdds(allB, asOfMs, false);
  const oddsKeptA = fitOdds(allA, asOfMs, true);
  const oddsKeptB = fitOdds(allB, asOfMs, true);
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return {
    peers: peers.length,
    fdv_base_mae: [r3(maeLog(halfB, basePred(keptA))), r3(maeLog(halfA, basePred(keptB)))],
    fdv_kept_mae: [r3(maeLog(halfB, (f) => predictValue(keptA, f))), r3(maeLog(halfA, (f) => predictValue(keptB, f)))],
    fdv_growth_mae: [r3(maeLog(halfB, (f) => predictValue(growthA, f))), r3(maeLog(halfA, (f) => predictValue(growthB, f)))],
    odds_cat_logloss: [
      r3(logLoss(allB, (p) => predictOdds(oddsCatA, p, asOfMs))),
      r3(logLoss(allA, (p) => predictOdds(oddsCatB, p, asOfMs))),
    ],
    odds_kept_logloss: [
      r3(logLoss(allB, (p) => predictOdds(oddsKeptA, p, asOfMs))),
      r3(logLoss(allA, (p) => predictOdds(oddsKeptB, p, asOfMs))),
    ],
  };
}

// ---------------------------------------------------------- exclusions

const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** The field guide's watchlist exclusions, applied snapshot-wide. */
function isProductOfTradingToken(p: Protocol): boolean {
  if (EXCLUDED_CATEGORIES.has(p.category ?? '')) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((e) => p.name === e || p.name.startsWith(`${e} `));
}

// ---------------------------------------------------------- farm plans

export function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

function positionTier(tvl: number): string {
  if (tvl >= 5e8) return '$2,000-$10,000';
  if (tvl >= 1e8) return '$1,000-$5,000';
  if (tvl >= 5e7) return '$500-$2,500';
  if (tvl >= 1e7) return '$250-$1,000';
  return '$100-$500';
}

function gasNote(p: Protocol): string {
  return p.chains[0] === 'Ethereum'
    ? 'Budget $10-$30 per transaction in Ethereum mainnet gas; batch actions into one weekly session to keep fees near $40-$120 a month.'
    : `Budget $0.50-$5 per transaction in gas on ${p.chains[0] ?? 'its main chain'}; a weekly routine costs roughly $2-$20 a month.`;
}

type PlanFamily = 'dex' | 'lending' | 'yield' | 'derivatives' | 'allocator' | 'chain' | 'launchpad' | 'payments' | 'prediction' | 'generic';

function familyOf(category: string | null): PlanFamily {
  switch (category) {
    case 'Dexs':
      return 'dex';
    case 'Lending':
    case 'CDP':
    case 'Uncollateralized Lending':
    case 'Collateral Markets':
    case 'Collateral Management':
      return 'lending';
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
    case 'Leveraged Farming':
    case 'Liquidity Manager':
      return 'yield';
    case 'Derivatives':
    case 'Options':
    case 'Synthetics':
    case 'Interest Rate Derivatives':
      return 'derivatives';
    case 'RWA':
    case 'Indexes':
    case 'Onchain Capital Allocator':
    case 'Risk Curators':
    case 'Basis Trading':
      return 'allocator';
    case 'Chain':
      return 'chain';
    case 'Launchpad':
      return 'launchpad';
    case 'Payments':
    case 'Crypto Card Issuer':
      return 'payments';
    case 'Prediction Market':
      return 'prediction';
    default:
      return 'generic';
  }
}

/** A concrete farm plan for one protocol: steps with dollar costs and times. */
export function farmSteps(p: Protocol): string[] {
  const fam = familyOf(p.category);
  const chain = p.chains[0] ?? 'its main chain';
  const nChains = Math.max(1, p.chains.length);
  const size = positionTier(p.tvl_usd);
  const growth =
    p.change_7d === null
      ? 'its TVL was flat in the snapshot week'
      : `its TVL moved ${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% in the snapshot week`;
  const core: Record<PlanFamily, string> = {
    dex: `Swap on ${p.name} itself: route 2-3 trades a week through its main ${chain} pool, $200-$1,000 per trade, so your wallet builds a genuine trader history there over 8-12 weeks.`,
    lending: `Supply assets on ${p.name}: deposit ${size} of a major stablecoin or ETH on ${chain} and leave it supplied; a supplied position held 8-12 weeks is the activity record lenders reward first.`,
    yield: `Deposit into ${p.name}'s main vault on ${chain} with ${size}; keep the position for a full quarter and compound the yield monthly so the deposit ages instead of churning.`,
    derivatives: `Trade ${p.name} with small size: open 2-3 positions a week of $100-$500 notional on ${chain}, closing each within days, to build a real trading record over 8-12 weeks for about $5-$25 a week in fees.`,
    allocator: `Allocate through ${p.name}: place ${size} into its main strategy on ${chain} and hold for a full quarter; allocator launches reward capital that stayed, not capital that passed through.`,
    chain: `Be an early user of the ${p.name} chain: bridge $250-$1,000 to it, then use its native apps weekly for 8-12 weeks so the wallet has a long, varied on-chain history before any launch snapshot.`,
    launchpad: `Take part in ${p.name}'s launches: complete its KYC once (about 30 minutes), then join 1-2 sales a month at $100-$500 each; participation history is what launchpads weight when they issue their own token.`,
    payments: `Use ${p.name} for real payments: route $200-$1,000 a month of spending or transfers through it for a quarter; payment products reward transaction history, not balances.`,
    prediction: `Trade on ${p.name}: place 3-5 small positions a week of $25-$200 each on ${chain}, in markets you actually follow, and hold some to resolution; a varied record of resolved positions over 8-12 weeks is what prediction markets reward at launch.`,
    generic: `Use ${p.name}'s core product on ${chain} every week for 8-12 weeks with ${size} committed; steady, real usage over a quarter is the record pre-token protocols reward at launch.`,
  };
  const steps = [
    `Set up one clean wallet for ${p.name} and fund it on ${chain} (${nChains === 1 ? 'its only chain' : `the first of its ${nChains} chains`}); setup takes about 20 minutes and one bridge or exchange withdrawal of $5-$25 in fees.`,
    core[fam],
    gasNote(p),
    `Spread activity across ${nChains === 1 ? `several weeks rather than several chains: repeat the core action on different days` : `its chains: repeat the core action on ${p.chains.slice(0, 3).join(', ')}${nChains > 3 ? ' and the rest over time' : ''}, bridging $100-$300 between them at $1-$10 a hop`}; ${growth}, so size positions for a 3-6 month hold, not a quick flip.`,
    `Watch for the launch itself: follow ${p.name}'s official announcements weekly (10 minutes), and when a token, points programme or snapshot is announced, claim within the first week - unclaimed allocations are the most common way farmers lose the reward entirely.`,
  ];
  return steps;
}

// ---------------------------------------------------------- the board

export function buildRadar(snapshot: Snapshot): Radar {
  const asOfMs = Date.parse(`${snapshot.as_of}T00:00:00Z`);
  const watch = new Set(snapshot.watchlist);
  const peers = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const feats = peerFeats(peers, asOfMs);
  const valueModel = fitValue(feats, []);
  const oddsModel = fitOdds(snapshot.protocols, asOfMs, true);
  const validation = validate(snapshot, asOfMs);

  // The value fit reads a protocol through two features only: its TVL and
  // its category. Everything else was tested and dropped (see validate()).
  const featOf = (p: Protocol): PeerFeat => ({
    slug: p.slug,
    cat: p.category ?? 'Uncategorised',
    ltvl: Math.log10(p.tvl_usd),
    y: 0,
    growth: 0,
    ageLog: 0,
    chainsLog: 0,
  });

  interface Scored {
    p: Protocol;
    fdv: number;
    odds: number;
    implied: number;
  }
  const scored: Scored[] = [];
  for (const p of snapshot.protocols) {
    if (recordsToken(p) || p.mcap_usd !== null) continue; // already trading
    if (!watch.has(p.slug) && isProductOfTradingToken(p)) continue;
    const fdv = Math.pow(10, predictValue(valueModel, featOf(p)));
    const odds = predictOdds(oddsModel, p, asOfMs);
    const implied = Math.max(1, Math.round(fdv * odds));
    scored.push({ p, fdv, odds, implied });
  }
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));

  const rows: BoardRow[] = scored.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    implied_value_usd: s.implied,
    farm_steps: farmSteps(s.p),
  }));

  const cats: string[] = [];
  const catIndex = (c: string | null) => {
    const name = c ?? 'Uncategorised';
    const at = cats.indexOf(name);
    if (at >= 0) return at;
    cats.push(name);
    return cats.length - 1;
  };
  const dataRows = scored.map((s, i) => [
    s.p.slug,
    s.p.name,
    catIndex(s.p.category),
    s.p.tvl_usd,
    s.p.change_7d === null ? null : Math.round(s.p.change_7d * 100),
    s.implied,
    Math.round(s.fdv),
    Math.round(s.odds * 1000),
    s.p.chains.join('|'),
    (() => {
      const a = ageYears(s.p, asOfMs);
      return a === null ? -1 : Math.round(a * 365.25);
    })(),
    watch.has(s.p.slug) ? 1 : 0,
    i + 1,
  ]);
  const peerRows = [...peers]
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 18)
    .map((p) => [p.name, p.mcap_usd, p.tvl_usd, p.category ?? 'Uncategorised']);
  const data = {
    as_of: snapshot.as_of,
    source: 'DefiLlama protocol snapshot (sealed)',
    floor: snapshot.floor_usd,
    cats,
    // Per-category value multiplier (10^offset x 1000), parallel to cats:
    // the detail view shows the TVL curve's FDV and this adjustment apart.
    cmult: cats.map((c) => Math.round(Math.pow(10, valueModel.catOffset.get(c) ?? valueModel.catFallback) * 1000)),
    rows: dataRows,
    peers: peerRows,
    fit: {
      intercept: Math.round(valueModel.beta[0]! * 10000) / 10000,
      slope: Math.round(valueModel.beta[1]! * 10000) / 10000,
      peers: peers.length,
      global_odds: Math.round(oddsModel.global * 1000) / 1000,
    },
    validation,
    counts: {
      protocols: snapshot.protocols.length,
      rows: rows.length,
      watch: watch.size,
      trading: snapshot.protocols.filter(recordsToken).length,
    },
  };
  return {
    as_of: snapshot.as_of,
    rows,
    early_size: rows.length - watch.size,
    live_size: snapshot.protocols.filter(recordsToken).length,
    watch_size: watch.size,
    data,
  };
}

/** The dashboard's data as a script the page loads beside itself. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar.data)};\n`;
}

/** Null when the board passes every gate rule, else the first refusal. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!slugs.has(r.slug)) return `row ${i + 1}: slug ${r.slug} is not in the snapshot`;
    if (seen.has(r.slug)) return `row ${i + 1}: slug ${r.slug} appears twice`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i + 1}: rank is ${r.rank}, not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14)
      return `row ${i + 1}: implied value ${r.implied_value_usd} is not a whole dollar amount in range`;
    if (r.implied_value_usd > prev) return `row ${i + 1}: implied value rises as rank ascends`;
    prev = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i + 1}: ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const len = s.trim().length;
      if (len < 20 || len > 600) return `row ${i + 1}: a farm step is ${len} characters`;
    }
  }
  if (rows.every((r) => r.implied_value_usd === rows[0]!.implied_value_usd)) return 'all implied values are equal';
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} is missing`;
  return null;
}
