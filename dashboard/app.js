// Token Launch Radar — page logic. Reads window.RADAR (data.js, written by
// main.ts from the same board as board.json) and renders the board, the
// filters, a per-protocol detail drawer, the calibration peers and the
// methodology. No network, no framework.
(function () {
  var D = window.RADAR;
  var R = D.rows;
  // Row layout: [slug, name, catIdx, tvl, chg_x100|null, implied, fdv,
  //              odds_x1000, chains 'a|b', ageDays|-1, watchlist 0/1, rank]
  var $ = function (id) { return document.getElementById(id); };
  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function ageText(days) {
    if (days < 0) return '—';
    if (days < 365) return Math.round(days / 30.4) + ' mo';
    return (days / 365.25).toFixed(1) + ' yrs';
  }

  // ---- the ledger strip: the model's vital signs, figures first --------
  var v = D.validation;
  $('asof').innerHTML = 'Snapshot as of ' + D.as_of + '<br>' + D.source;
  $('integrity').innerHTML =
    led('<b>' + D.counts.rows + '</b>', 'pre-token protocols ranked') +
    led('<b><em>' + D.counts.watch + '/' + D.counts.watch + '</em></b>', 'watchlist coverage') +
    led('<b>' + D.fit.peers + '</b>', 'peers the model is fitted on') +
    led('<b>' + ((v.fdv_kept_mae[0] + v.fdv_kept_mae[1]) / 2).toFixed(3) + '</b>', 'held-out value error, log₁₀ (base ' + ((v.fdv_base_mae[0] + v.fdv_base_mae[1]) / 2).toFixed(3) + ')') +
    led('<b>' + ((v.odds_kept_logloss[0] + v.odds_kept_logloss[1]) / 2).toFixed(3) + '</b>', 'held-out odds log-loss') +
    led('<b>' + D.counts.trading + '</b>', 'already trading — set aside, not ranked');
  function led(fig, label) { return '<div class="led">' + fig + '<span>' + label + '</span></div>'; }

  // ---- filters ----------------------------------------------------------
  var catSel = $('fcat'), chainSel = $('fchain');
  catSel.innerHTML = '<option value="">all categories</option>' + D.cats.map(function (c, i) { return '<option value="' + i + '">' + c + '</option>'; }).join('');
  var chainSet = {};
  R.forEach(function (r) { r[8].split('|').forEach(function (c) { if (c) chainSet[c] = 1; }); });
  chainSel.innerHTML = '<option value="">all chains</option>' + Object.keys(chainSet).sort().map(function (c) { return '<option>' + c + '</option>'; }).join('');

  var sortKey = 'implied', sortDir = -1;
  function visible() {
    var q = $('q').value.trim().toLowerCase();
    var cat = catSel.value, chain = chainSel.value, min = +$('ftvl').value, w = $('fwatch').checked;
    var out = R.filter(function (r) {
      if (q && r[1].toLowerCase().indexOf(q) < 0 && r[0].indexOf(q) < 0) return false;
      if (cat !== '' && r[2] !== +cat) return false;
      if (chain && r[8].split('|').indexOf(chain) < 0) return false;
      if (r[3] < min) return false;
      if (w && !r[10]) return false;
      return true;
    });
    var idx = { rank: 11, name: 1, implied: 5, fdv: 6, odds: 7, tvl: 3, chg: 4, age: 9 }[sortKey];
    out.sort(function (a, b) {
      var x = a[idx], y = b[idx];
      if (x === null) x = -Infinity; if (y === null) y = -Infinity;
      if (typeof x === 'string') return sortDir * x.localeCompare(y);
      return sortDir * (x - y);
    });
    return out;
  }
  function render() {
    var rows = visible();
    $('count').textContent = rows.length + ' of ' + R.length + ' shown';
    $('rows').innerHTML = rows.map(function (r) {
      var chg = r[4] === null ? '<td class="num">—</td>'
        : '<td class="num ' + (r[4] >= 0 ? 'up' : 'down') + '">' + (r[4] >= 0 ? '+' : '') + (r[4] / 100).toFixed(1) + '%</td>';
      return '<tr data-slug="' + r[0] + '">' +
        '<td class="rank' + (r[11] <= 3 ? ' top' : '') + '">' + r[11] + '</td>' +
        '<td><span class="nm">' + (r[10] ? '<span class="star">★ </span>' : '') + r[1] + '</span><span class="cat">' + D.cats[r[2]] + '</span></td>' +
        '<td class="num val">' + money(r[5]) + '</td>' +
        '<td class="num">' + money(r[6]) + '</td>' +
        '<td class="num">' + (r[7] / 10).toFixed(1) + '%</td>' +
        '<td class="num">' + money(r[3]) + '</td>' + chg +
        '<td class="num">' + ageText(r[9]) + '</td>' +
        '<td class="chains">' + r[8].split('|').slice(0, 3).join(', ') + (r[8].split('|').length > 3 ? ' +' + (r[8].split('|').length - 3) : '') + '</td></tr>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('#rows tr'), function (tr) {
      tr.addEventListener('click', function () { openDetail(tr.getAttribute('data-slug')); });
    });
  }
  ['q', 'fcat', 'fchain', 'ftvl', 'fwatch'].forEach(function (id) {
    $(id).addEventListener('input', render); $(id).addEventListener('change', render);
  });
  Array.prototype.forEach.call(document.querySelectorAll('thead th[data-k]'), function (th) {
    th.addEventListener('click', function () {
      var k = th.getAttribute('data-k');
      if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'name' ? 1 : -1; }
      Array.prototype.forEach.call(document.querySelectorAll('thead th'), function (o) { o.classList.remove('sorted'); });
      th.classList.add('sorted');
      render();
    });
  });

  // ---- farm plans (same templates as the board's farm_steps) ------------
  function tier(tvl) {
    if (tvl >= 5e8) return '$2,000-$10,000'; if (tvl >= 1e8) return '$1,000-$5,000';
    if (tvl >= 5e7) return '$500-$2,500'; if (tvl >= 1e7) return '$250-$1,000'; return '$100-$500';
  }
  function family(cat) {
    return {
      'Dexs': 'dex', 'Lending': 'lending', 'CDP': 'lending', 'Uncollateralized Lending': 'lending',
      'Collateral Markets': 'lending', 'Collateral Management': 'lending',
      'Yield': 'yield', 'Yield Aggregator': 'yield', 'Farm': 'yield', 'Leveraged Farming': 'yield', 'Liquidity Manager': 'yield',
      'Derivatives': 'derivatives', 'Options': 'derivatives', 'Synthetics': 'derivatives', 'Interest Rate Derivatives': 'derivatives',
      'RWA': 'allocator', 'Indexes': 'allocator', 'Onchain Capital Allocator': 'allocator', 'Risk Curators': 'allocator', 'Basis Trading': 'allocator',
      'Chain': 'chain', 'Launchpad': 'launchpad', 'Payments': 'payments', 'Crypto Card Issuer': 'payments',
      'Prediction Market': 'prediction'
    }[cat] || 'generic';
  }
  function farmSteps(r) {
    var name = r[1], cat = D.cats[r[2]], chains = r[8].split('|'), chain = chains[0] || 'its main chain';
    var n = Math.max(1, chains.length), size = tier(r[3]);
    var growth = r[4] === null ? 'its TVL was flat in the snapshot week'
      : 'its TVL moved ' + (r[4] >= 0 ? '+' : '') + (r[4] / 100).toFixed(1) + '% in the snapshot week';
    var core = {
      dex: 'Swap on ' + name + ' itself: route 2-3 trades a week through its main ' + chain + ' pool, $200-$1,000 per trade, so your wallet builds a genuine trader history there over 8-12 weeks.',
      lending: 'Supply assets on ' + name + ': deposit ' + size + ' of a major stablecoin or ETH on ' + chain + ' and leave it supplied; a supplied position held 8-12 weeks is the activity record lenders reward first.',
      yield: 'Deposit into ' + name + "'s main vault on " + chain + ' with ' + size + '; keep the position for a full quarter and compound the yield monthly so the deposit ages instead of churning.',
      derivatives: 'Trade ' + name + ' with small size: open 2-3 positions a week of $100-$500 notional on ' + chain + ', closing each within days, to build a real trading record over 8-12 weeks for about $5-$25 a week in fees.',
      allocator: 'Allocate through ' + name + ': place ' + size + ' into its main strategy on ' + chain + ' and hold for a full quarter; allocator launches reward capital that stayed, not capital that passed through.',
      chain: 'Be an early user of the ' + name + ' chain: bridge $250-$1,000 to it, then use its native apps weekly for 8-12 weeks so the wallet has a long, varied on-chain history before any launch snapshot.',
      launchpad: "Take part in " + name + "'s launches: complete its KYC once (about 30 minutes), then join 1-2 sales a month at $100-$500 each; participation history is what launchpads weight when they issue their own token.",
      payments: 'Use ' + name + ' for real payments: route $200-$1,000 a month of spending or transfers through it for a quarter; payment products reward transaction history, not balances.',
      prediction: 'Trade on ' + name + ': place 3-5 small positions a week of $25-$200 each on ' + chain + ', in markets you actually follow, and hold some to resolution; a varied record of resolved positions over 8-12 weeks is what prediction markets reward at launch.',
      generic: 'Use ' + name + "'s core product on " + chain + ' every week for 8-12 weeks with ' + size + ' committed; steady, real usage over a quarter is the record pre-token protocols reward at launch.'
    }[family(cat)];
    var gas = chain === 'Ethereum'
      ? 'Budget $10-$30 per transaction in Ethereum mainnet gas; batch actions into one weekly session to keep fees near $40-$120 a month.'
      : 'Budget $0.50-$5 per transaction in gas on ' + chain + '; a weekly routine costs roughly $2-$20 a month.';
    return [
      'Set up one clean wallet for ' + name + ' and fund it on ' + chain + ' (' + (n === 1 ? 'its only chain' : 'the first of its ' + n + ' chains') + '); setup takes about 20 minutes and one bridge or exchange withdrawal of $5-$25 in fees.',
      core, gas,
      'Spread activity across ' + (n === 1 ? 'several weeks rather than several chains: repeat the core action on different days' : 'its chains: repeat the core action on ' + chains.slice(0, 3).join(', ') + (n > 3 ? ' and the rest over time' : '') + ', bridging $100-$300 between them at $1-$10 a hop') + '; ' + growth + ', so size positions for a 3-6 month hold, not a quick flip.',
      'Watch for the launch itself: follow ' + name + "'s official announcements weekly (10 minutes), and when a token, points programme or snapshot is announced, claim within the first week - unclaimed allocations are the most common way farmers lose the reward entirely."
    ];
  }

  // ---- detail drawer ------------------------------------------------------
  var detail = $('detail');
  function openDetail(slug) {
    var r = null;
    R.forEach(function (x) { if (x[0] === slug) r = x; });
    if (!r) return;
    var mult = D.cmult ? D.cmult[r[2]] / 1000 : null;
    var curve = mult ? Math.round(r[6] / mult) : null;
    var steps = farmSteps(r).map(function (s) { return '<li>' + s + '</li>'; }).join('');
    detail.innerHTML =
      '<button class="close" id="dclose">✕</button>' +
      '<h2>' + (r[10] ? '<span class="star">★ </span>' : '') + r[1] + '</h2>' +
      '<p class="dcat">' + D.cats[r[2]] + ' · rank #' + r[11] + ' of ' + R.length + (r[10] ? ' · on the snapshot watchlist' : ' · below the watchlist floor, found early') + '</p>' +
      '<dl class="kv">' +
      '<dt>Implied value</dt><dd>' + money(r[5]) + '</dd>' +
      '<dt>Fitted launch FDV</dt><dd>' + money(r[6]) + '</dd>' +
      '<dt>Launch odds</dt><dd>' + (r[7] / 10).toFixed(1) + '%</dd>' +
      '<dt>TVL</dt><dd>' + money(r[3]) + '</dd>' +
      '<dt>TVL change, 7d</dt><dd>' + (r[4] === null ? 'not reported' : (r[4] >= 0 ? '+' : '') + (r[4] / 100).toFixed(1) + '%') + '</dd>' +
      '<dt>Running for</dt><dd>' + (r[9] < 0 ? 'listing date not recorded' : ageText(r[9])) + '</dd>' +
      '<dt>Chains</dt><dd>' + r[8].split('|').join(', ') + '</dd>' +
      '<dt>Token</dt><dd>none recorded</dd></dl>' +
      '<h3>How the model prices it</h3>' +
      '<p class="work">TVL curve on ' + D.fit.peers + ' trading peers: ' + money(r[3]) + ' of TVL → ' + (curve ? money(curve) : money(r[6])) + ' FDV' +
      (mult ? '<br>× category adjustment for ' + D.cats[r[2]] + ': ' + mult.toFixed(2) + ' → launch FDV ' + money(r[6]) : '') +
      '<br>× launch odds ' + (r[7] / 10).toFixed(1) + '% (its category’s and age band’s token record) → <b>' + money(r[5]) + '</b></p>' +
      '<h3>Farm plan</h3><ol>' + steps + '</ol>' +
      '<h3>Risks</h3>' +
      '<p class="risk">The protocol may never issue a token, or may reward a different activity than the plan above. “Records no token” is DefiLlama’s record in the sealed snapshot, not proof none exists. Capital committed to farm is exposed to the protocol’s smart-contract and market risk for the whole holding period.</p>';
    detail.hidden = false;
    $('dclose').addEventListener('click', function () { detail.hidden = true; });
  }

  // ---- peers + methodology ---------------------------------------------
  $('peers').innerHTML = '<h2>Already trading — the calibration peers</h2>' +
    '<p>These protocols record a token, so they are never ranked here. They are the evidence the value model is fitted on: the radar’s launch FDVs are what the snapshot’s own trading protocols trade at, scaled by TVL and category. The board above is the other side of the same record — protocols that record no token yet.</p>' +
    '<table><thead><tr><th>Protocol</th><th class="num">Market cap</th><th class="num">TVL</th><th class="num">Cap / TVL</th><th>Category</th></tr></thead><tbody>' +
    D.peers.map(function (p) {
      return '<tr><td>' + p[0] + '</td><td class="num">' + money(p[1]) + '</td><td class="num">' + money(p[2]) + '</td><td class="num">' + (p[1] / p[2]).toFixed(2) + '×</td><td>' + p[3] + '</td></tr>';
    }).join('') + '</tbody></table>';

  $('method').innerHTML = '<h2>Methodology — fitted, tested, and published</h2>' +
    '<p><b>Launch value.</b> On the ' + D.fit.peers + ' protocols whose token trades with a recorded market cap above zero, market cap is fitted as log₁₀(cap) = ' + D.fit.intercept + ' + ' + D.fit.slope + ' × log₁₀(TVL), plus a per-category offset (each category’s median residual, shrunk toward the global median by its peer count). A pre-token protocol’s fitted launch FDV is that curve read at its own TVL and category.</p>' +
    '<p><b>Launch odds.</b> Across all ' + D.counts.protocols + ' protocols, ' + Math.round(D.fit.global_odds * 100) + '% record a token. Each protocol’s odds combine its category’s token share and its age band’s token share (each shrunk toward the global share) in log-odds space: older protocols and token-heavy categories have launched more often, and the odds say by how much.</p>' +
    '<p><b>Implied value</b> = fitted launch FDV × launch odds, in whole dollars. The board ranks by that number and no other.</p>' +
    '<p><b>Held-out validation.</b> Every term was tested before it was kept: the peers are split in two by a hash of the slug, each model is fitted on one half and scored on the other, in both directions, and a term survives only if it helps both ways.</p>' +
    '<ul>' +
    '<li>Value model, held-out mean absolute error in log₁₀ cap: TVL curve alone <b>' + v.fdv_base_mae[0] + ' / ' + v.fdv_base_mae[1] + '</b>; with category offsets <b>' + v.fdv_kept_mae[0] + ' / ' + v.fdv_kept_mae[1] + '</b> — category <b>kept</b>.</li>' +
    '<li>A 7-day-growth term in the value fit scored <b>' + v.fdv_growth_mae[0] + ' / ' + v.fdv_growth_mae[1] + '</b> — better one way, worse the other, so growth is <b>dropped</b> from pricing (it is still shown on every row). Age and chain-count terms failed the same test and were dropped too.</li>' +
    '<li>Odds model, held-out log-loss: category alone <b>' + v.odds_cat_logloss[0] + ' / ' + v.odds_cat_logloss[1] + '</b>; category + age band <b>' + v.odds_kept_logloss[0] + ' / ' + v.odds_kept_logloss[1] + '</b> — age <b>kept</b>.</li>' +
    '</ul>' +
    '<p><b>Who is on the board.</b> Every protocol that records no token (no CoinGecko id, no symbol, no market cap in the snapshot), minus wrapped, staked, bridged and versioned products of tokens that already trade — the field guide’s watchlist exclusions applied to the whole snapshot: bridge and staking categories, names carrying “wrapped”, “staked” or “staking”, version suffixes such as “V2”, and exchange-branded products. All ' + D.counts.watch + ' watchlist protocols are on the board; the rest are the early finds below the $50M floor.</p>';

  // ---- hash routing (detail + watchlist views) ---------------------------
  function applyHash() {
    var h = location.hash.slice(1);
    var m = /(?:^|&)p=([a-z0-9-]+)/.exec(h);
    if (/(?:^|&)w=1/.test(h)) { $('fwatch').checked = true; }
    render();
    if (m) openDetail(m[1]);
  }
  window.addEventListener('hashchange', applyHash);
  applyHash();
})();
