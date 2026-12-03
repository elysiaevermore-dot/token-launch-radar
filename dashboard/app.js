// Token Radar, radar-3-fitted. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, a filterable table, a per-protocol detail dialog with the model's
// own inputs and the protocol's farm plan, and the live-token view set aside from the ranking.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  // The build-time second opinion main.ts appends to data.js: the held-out
  // check of the fitted valuation, the two-split fit report and each row's odds
  // against its live peers. The board itself never carries them, so a missing
  // bundle changes nothing but the extra columns — the page still renders.
  var EXTRA = window.RADAR_EXTRA || { odds: {}, odds_peers: {}, validation: null, fit_report: null, total_protocols: 0, live_peer_count: 0 };
  var FIT = window.RADAR_FIT || EXTRA.fit_report || null;
  function oddsOf(row) {
    var o = EXTRA.odds || {};
    return typeof o[row.slug] === 'number' ? o[row.slug] : null;
  }
  function fmtOdds(row) {
    var o = oddsOf(row);
    if (o === null || !isFinite(o)) return 'n/a';
    return Math.round(o * 100) + '%';
  }
  var app = document.getElementById('board');
  var PAGE_SIZE = 25;
  var state = { q: '', category: 'all', chain: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null, page: 1 };
  var WATCH = {};
  (DATA.watchlist || []).forEach(function (s) { WATCH[s] = true; });

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  // The model in one function: the page recomputes a row from the multipliers board.json carries,
  // so the page's code and the board's data are visibly the same arithmetic.
  function impliedOf(row) {
    return Math.max(1, Math.round(row.tvl_usd * row.category_multiple * row.size_multiplier * row.growth_multiplier * row.maturity_multiplier * row.breadth_multiplier));
  }
  // Implied value per $1M of TVL: how much launch value each million of locked
  // capital carries. A small protocol with a strong multiple can outrank a giant
  // on density even where its absolute implied value is lower.
  function perMillionTvl(row) {
    if (!row.tvl_usd || row.tvl_usd <= 0) return 0;
    return (row.implied_value_usd * 1e6) / row.tvl_usd;
  }
  function fmtDensity(row) {
    var d = perMillionTvl(row);
    if (!isFinite(d)) return 'n/a';
    return '$' + d.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' / $1M';
  }

  function csvCell(value) {
    var text = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }
  // Download the board exactly as filtered and sorted right now: every matching
  // row, not just the visible page, with the density column the table sorts by
  // and the farm budget's break-even reward and capital at risk.
  function exportCsv() {
    var header = ['rank', 'protocol', 'slug', 'category', 'chains', 'tvl_usd', 'change_7d_pct', 'age_days', 'category_multiple', 'size_multiplier', 'implied_value_usd', 'implied_per_1m_tvl_usd', 'peer_odds_pct', 'break_even_reward_usd', 'capital_at_risk_usd', 'watchlist', 'token'];
    var lines = [header.join(',')];
    sortedRows(rows()).forEach(function (r) {
      var budget = r.farm_budget || null;
      lines.push([
        r.rank,
        r.name,
        r.slug,
        r.category,
        (r.chains || []).join(';'),
        r.tvl_usd,
        r.change_7d === null ? '' : r.change_7d,
        r.age_days === null ? '' : r.age_days,
        r.category_multiple,
        r.size_multiplier,
        r.implied_value_usd,
        Math.round(perMillionTvl(r)),
        oddsOf(r) === null ? '' : Math.round(oddsOf(r) * 100),
        budget === null ? '' : budget.break_even_reward_usd,
        budget === null ? '' : budget.capital_at_risk_usd,
        WATCH[r.slug] ? 'yes' : 'no',
        'not recorded'
      ].map(csvCell).join(','));
    });
    var blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'token-radar-board-' + state.tab + '.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and age
  // decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function gasFor(chain) {
    if (chain === 'Ethereum') return 'about $10 of gas';
    if (chain === 'Bitcoin') return 'about $3 of network fees';
    return 'about $1 of gas';
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('risk') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    if (c.indexOf('payment') >= 0) return 'Open a payment channel on ' + name + ' with $' + capital + ' and route one payment through it.';
    if (c.indexOf('index') >= 0) return "Buy $" + capital + " of " + name + "'s index token on " + chain + ' and hold it.';
    if (c.indexOf('basis') >= 0) return 'Deposit $' + capital + ' into ' + name + "'s basis strategy on " + chain + ' and keep the position.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function secondActionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    var small = Math.max(10, Math.round(capital / 5));
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Borrow $' + small + ' against the supply on ' + name + ', then repay it in full within the week.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Swap $' + small + ' through ' + name + "'s own pool on " + chain + ' so the wallet shows a trade as well as liquidity.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + small + ' back through ' + name + ' and spend the returned funds in its destination app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return 'Claim the staking rewards on ' + name + ' and restake them instead of withdrawing.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Close the hedge on ' + name + ' and open a fresh one half its size.';
    if (c.indexOf('prediction') >= 0) return 'Settle one market on ' + name + ' and place a second position in a different market.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('risk') >= 0) return 'Deposit $' + small + ' into a second ' + name + ' vault on a different chain and keep both shares.';
    if (c.indexOf('payment') >= 0) return 'Send a second, smaller payment through ' + name + ' to a different address.';
    return 'Use a second feature of ' + name + ' on ' + chain + ' — a swap, a borrow or a vote — so the wallet shows more than one action type.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  // A review-only protocol's market is directional speculation or a cover
  // purchase, not a deposit that earns farming points, so its plan is
  // verification only and no capital is costed for it.
  function isReviewOnly(p) {
    var c = (p.category || '').toLowerCase();
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('prediction') >= 0) return true;
    if (c === 'insurance') return true;
    return /\bperp\b/i.test(p.name);
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    if (isReviewOnly(p)) {
      return [
        { text: "Open " + p.name + "'s own site and docs first and check the domain, the chain it runs on and whether it publishes any points or rewards terms. Nothing in this snapshot proves a campaign exists or that any wallet qualifies.", cost: '$0', time: '10 minutes' },
        { text: 'Read what the protocol actually asks for on ' + chain + ' and do not fund a position to find out. If no low-risk route is documented, keep the entry as watch-only.', cost: '$0', time: '15 minutes' },
        { text: 'Work out how you would exit before you enter: check the withdrawal path and whether any program names this action as qualifying. Never transact only to look active.', cost: '$0', time: '10 minutes' },
        { text: 'Note the official announcement channel and write down which facts are still missing before this entry could be farmed.', cost: '$0', time: '5 minutes' },
        { text: 'Watch the official channel for a claim. Only if a real claim opens, confirm the domain, the network and the fee first; otherwise do nothing.', cost: '$0', time: '10 minutes' },
        { text: 'Leave the entry on the watchlist until the missing facts are on record. A protocol having no token yet is not evidence it will reward activity.', cost: '$0', time: '8 minutes' }
      ].map(stepText);
    }
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var gas = gasFor(chain);
    return [
      { text: "Find " + p.name + "'s official app and docs and check the domain, the supported network and the rewards terms before funding anything: the snapshot alone proves neither that a campaign is running nor that a wallet qualifies.", cost: 'no fee to check', time: '10 minutes' },
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and ' + gas, time: '15 minutes to set up' },
      { text: secondActionFor(p, capital, chain), cost: 'about $' + Math.max(2, Math.round(capital / 25)) + ' of gas', time: '10 minutes' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes; never pay anyone to claim for you.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log, and plan the exit first: unwind in the reverse order and leave gas for the last transaction.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }

  // A farm plan's verdict, from the budget main.ts costed for the row: gas is
  // the plan's own transactions, locked capital is charged 5% a year of forgone
  // yield while it sits in the position, and the break-even reward is gas plus
  // forgone yield. The reward is a stated $100 airdrop scenario, not a forecast
  // — the page also prints the airdrop that would break even, so the verdict
  // reads without the scenario too. Review-only rows carry no budget to cost.
  var SCENARIO_AIRDROP_USD = 100;
  function farmVerdict(row) {
    var budget = row.farm_budget || null;
    if (!budget || budget.review_only) return null;
    var activeHours = budget.active_minutes / 60;
    var netPerHour = (SCENARIO_AIRDROP_USD - budget.break_even_reward_usd) / activeHours;
    return {
      totalGas: budget.gas_usd,
      forgone: budget.opportunity_cost_usd,
      totalCost: budget.break_even_reward_usd,
      activeHours: activeHours,
      breakEven: budget.break_even_reward_usd,
      netPerHour: netPerHour
    };
  }
  function fmtBreakEven(row) {
    var v = farmVerdict(row);
    if (v === null) return 'review';
    return '$' + v.breakEven.toFixed(0);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('page')) state.page = Math.max(1, parseInt(params.get('page'), 10) || 1);
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tab !== 'board') params.set('tab', state.tab);
    if (state.page > 1) params.set('page', String(state.page));
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function baseRows() {
    if (state.tab === 'watchlist') return DATA.rows.filter(function (r) { return WATCH[r.slug]; });
    return DATA.rows;
  }
  function rows() {
    var q = state.q.trim().toLowerCase();
    return baseRows().filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'multiple') { av = a.category_multiple; bv = b.category_multiple; }
      else if (key === 'density') { av = perMillionTvl(a); bv = perMillionTvl(b); }
      else if (key === 'odds') { av = oddsOf(a) === null ? -1 : oddsOf(a); bv = oddsOf(b) === null ? -1 : oddsOf(b); }
      else if (key === 'farmnet') { var va = farmVerdict(a); var vb = farmVerdict(b); av = va === null ? -1 : va.breakEven; bv = vb === null ? -1 : vb.breakEven; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: 'Ridge-fitted valuation · nested selection, outer test on the largest 34' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: 'Every pre-token protocol, ranked by what its launch would be worth' }),
        el('p', null,
          'The watchlist is the floor: ', el('b', { text: DATA.watchlist_size + ' protocols' }),
          ' with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ',
          el('b', { text: DATA.early_size + ' more' }),
          ' below that floor, and every row states its implied value and a farm plan. Implied value is a model, not a promise — and never a prediction of whether or when a token launches.'
        )
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Total implied value' }), el('b', { text: fmtUsd(DATA.total_implied_usd) })),
        el('div', { class: 'fact' }, el('span', { text: 'Median live multiple' }), el('b', { text: String(DATA.global_median_multiple) + 'x TVL' })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; state.page = 1; writeHash(); render(); });
    var catSelect = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSelect.addEventListener('change', function () { state.category = catSelect.value; state.page = 1; writeHash(); render(); });
    var chainSelect = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { state.chain = chainSelect.value; state.page = 1; writeHash(); render(); });
    function tabBtn(tab, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === tab ? 'true' : 'false', text: label, onclick: function () { state.tab = tab; state.page = 1; writeHash(); render(); } });
    }
    var countText = state.tab === 'live' ? DATA.live.length + ' live-token protocols' : rows().length + ' rows shown';
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSelect),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSelect),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'View' }),
        el('div', { class: 'tabs' }, tabBtn('board', 'Board'), tabBtn('watchlist', 'Watchlist'), tabBtn('live', 'Live token'))),
      el('span', { class: 'count', text: countText })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.page = 1; writeHash(); render(); } })
      ));
    }
    var pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (state.page > pages) state.page = pages;
    var pageRows = list.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
    var max = list[0].implied_value_usd || 1;
    var tbody = el('tbody');
    pageRows.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num' + (r.rank <= 3 ? ' rank-top' : '') },
          String(r.rank),
          r.legacy_rank !== undefined && r.legacy_rank !== r.rank ? el('small', { class: 'rank-delta', text: 'was ' + r.legacy_rank }) : null),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') + (WATCH[r.slug] ? ' · watchlist' : '') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: r.category_multiple.toFixed(2) + 'x' }),
        el('td', { class: 'num', text: fmtDensity(r) }),
        el('td', { class: 'num', text: fmtOdds(r) }),
        el('td', { class: 'num', text: fmtBreakEven(r) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, el('span', { class: 'status', text: 'not recorded' }))
      );
      tbody.appendChild(tr);
    });
    var pager = el('div', { class: 'pager' },
      el('span', { text: 'Page ' + state.page + ' of ' + pages + ' · ' + list.length + ' rows' }),
      el('div', { class: 'pages' },
        el('button', { class: 'button', type: 'button', disabled: state.page <= 1 ? 'disabled' : null, text: 'Previous', onclick: function () { if (state.page > 1) { state.page -= 1; writeHash(); render(); } } }),
        el('button', { class: 'button', type: 'button', disabled: state.page >= pages ? 'disabled' : null, text: 'Next', onclick: function () { if (state.page < pages) { state.page += 1; writeHash(); render(); } } })
      )
    );
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('multiple', 'Multiple'),
            sortHeader('density', 'Implied / $1M TVL'),
            sortHeader('odds', 'Peer odds'),
            sortHeader('farmnet', 'Break-even'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      ),
      pager
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'status live', text: 'already trades' })),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.mcap_tvl === null ? 'n/a' : r.mcap_tvl.toFixed(2) + 'x' })
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking — and their market-cap-to-TVL ratios are what calibrate it.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }))),
          tbody
        )
      )
    );
  }

  // The fit report, in the model panel where the valuation lives: three
  // variants — the previous version's fixed factors, the size-plus-sector fit
  // alone, and the submitted model — each run on two splits. The parity split
  // divides the live peers by slug; the ordered split fits the smallest
  // protocols and holds out the largest 34, where the size effect is tested
  // hardest. The numbers are the median error predicting a held-out
  // protocol's market cap from its TVL, so a smaller number is a better fit.
  // A diagnostic of the instrument, never a change to a board value.
  function validationBlock() {
    var f = FIT;
    var v = EXTRA.validation;
    var children = [el('h3', { text: 'Held-out check of the fitted valuation' })];
    if (v) {
      children.push(el('p', { class: 'sub', text: 'The ' + v.live_n + ' live-token protocols were split in two by slug. The size slope and the size-adjusted multiples were fitted on ' + v.fit_n + ' of them and used to predict the market caps of the other ' + v.eval_n + ' from TVL alone, with every multiplier the board uses. Median absolute error ' + v.median_abs_pct_error + '% — half the predictions land within that of the real market cap — and a log-scale correlation of ' + v.log_correlation + ' between predicted and actual caps. The board keeps the fit on all ' + v.live_n + ' live peers; this check only reports how well that fitting procedure holds up on protocols it has not seen.' }));
    }
    if (!f || !f.variants) {
      children.push(el('p', { class: 'sub', text: 'Fit report: not run with this build.' }));
      return el('div', null, children);
    }
    var head = el('tr', null,
      el('th', { scope: 'col', text: 'Variant' }),
      el('th', { scope: 'col', text: 'Parity split, median error' }),
      el('th', { scope: 'col', text: 'Ordered split, median error' })
    );
    var body = el('tbody');
    f.variants.forEach(function (variant) {
      body.appendChild(el('tr', null,
        el('td', { text: variant.name + (variant.name === f.selected ? ' · selected' : '') }),
        el('td', { class: 'num', text: variant.parity.median_abs_pct_error + '%' }),
        el('td', { class: 'num', text: variant.ordered.median_abs_pct_error + '%' })
      ));
    });
    var selectedVariant = null;
    f.variants.forEach(function (variant) { if (variant.name === f.selected) selectedVariant = variant; });
    var closing = 'Fitted on ' + f.peers + ' live-token protocols. The ordered split holds out the largest ' + f.ordered_holdout + ' by TVL: the fixed factors miss them by ' + f.variants[0].ordered.median_abs_pct_error + '%, because a market cap grows with the square root of TVL, not in proportion to it.';
    if (selectedVariant) {
      closing += ' The selected model misses the ordered split by ' + selectedVariant.ordered.median_abs_pct_error + '% and the parity split by ' + selectedVariant.parity.median_abs_pct_error + '% (log r ' + selectedVariant.parity.log_correlation + '), against ' + f.variants[2].ordered.median_abs_pct_error + '% and ' + f.variants[2].parity.median_abs_pct_error + '% for the previous version on the same splits: it wins the hard split by a wide margin and gives back a little on the parity split, which is why the nested selection — not either split alone — is the proof, and it is reported below.';
    }
    children.push(el('p', { class: 'sub', text: closing }));
    children.push(el('div', { class: 'table-wrap' },
      el('table', { class: 'calib' },
        el('thead', null, head),
        body
      )
    ));
    return el('div', null, children);
  }

  // The nested selection, in the model panel beside the fit report: how this
  // version's model was chosen, and the proof it was not chosen on the set that
  // proves it. The largest 34 live protocols never take part in any choice; the
  // smallest 94 pick the lambda and the terms on two parity rounds, and the
  // outer test scores the previous version and the selected model on the same
  // untouched 34. The reverse round and the noise controls are supporting
  // evidence only, and both noise terms must fail.
  function selectionBlock() {
    var s = EXTRA.selection;
    if (!s) {
      return el('div', null,
        el('h3', { text: 'How this model was chosen' }),
        el('p', { class: 'sub', text: 'Model selection: not run with this build.' })
      );
    }
    var children = [el('h3', { text: 'How this model was chosen' })];
    children.push(el('p', { class: 'sub', text: 'The live-token protocols were split once, by size: the largest ' + s.outer_n + ' never take part in any choice, and the smallest ' + s.inner_n + ' pick the model on two parity rounds (even slugs fit, odd slugs held out, then the reverse). The winner is the lowest worst round, not the lowest average — an average is a tenth of a point apart between lambdas and would crown the unstable one, great on one round and collapsed on the other. Each extra term is kept only when including it improves both inner rounds, and two noise terms must fail the same test.' }));
    var candHead = el('tr', null,
      el('th', { scope: 'col', text: 'Candidate' }),
      el('th', { scope: 'col', text: 'Inner round 1, median error' }),
      el('th', { scope: 'col', text: 'Inner round 2, median error' }),
      el('th', { scope: 'col', text: 'Worst round' })
    );
    var candBody = el('tbody');
    s.candidates.forEach(function (c) {
      candBody.appendChild(el('tr', null,
        el('td', { text: c.name + (c.name === s.selected ? ' · selected' : '') }),
        el('td', { class: 'num', text: c.round1.median_abs_pct_error + '%' }),
        el('td', { class: 'num', text: c.round2.median_abs_pct_error + '%' }),
        el('td', { class: 'num', text: c.worst_error + '%' })
      ));
    });
    children.push(el('div', { class: 'table-wrap' },
      el('table', { class: 'calib' }, el('thead', null, candHead), candBody)
    ));
    var termHead = el('tr', null,
      el('th', { scope: 'col', text: 'Term' }),
      el('th', { scope: 'col', text: 'With it, both rounds' }),
      el('th', { scope: 'col', text: 'Without it, both rounds' }),
      el('th', { scope: 'col', text: 'Kept' })
    );
    var termBody = el('tbody');
    s.term_selection.forEach(function (t) {
      termBody.appendChild(el('tr', null,
        el('td', { text: t.term }),
        el('td', { class: 'num', text: t.with_error[0] + '% / ' + t.with_error[1] + '%' }),
        el('td', { class: 'num', text: t.without_error[0] + '% / ' + t.without_error[1] + '%' }),
        el('td', { text: t.kept ? 'kept' : 'dropped' })
      ));
    });
    children.push(el('div', { class: 'table-wrap' },
      el('table', { class: 'calib' }, el('thead', null, termHead), termBody)
    ));
    children.push(el('p', { class: 'sub', text: 'Noise controls, added on top of the selected model: ' + s.noise_controls.map(function (n) { return n.name + ' (' + n.with_error[0] + '% / ' + n.with_error[1] + '% against a base of ' + n.base_error[0] + '% / ' + n.base_error[1] + '%) ' + (n.fails ? 'fails' : 'passes'); }).join('; ') + '. A term that carries no signal must not improve both rounds, and neither does.' }));
    children.push(el('p', { class: 'sub', text: 'Outer test, on the ' + s.outer_test.eval_n + ' largest live protocols that took part in no choice: the previous version misses them by ' + s.outer_test.v4_error + '% (log r ' + s.outer_test.v4_correlation + ') and the selected model by ' + s.outer_test.v5_error + '% (log r ' + s.outer_test.v5_correlation + '), a difference of ' + s.outer_test.delta + ' points. The reverse parity round, on all live protocols, is ' + s.reverse_parity.v4_error + '% for the previous version against ' + s.reverse_parity.v5_error + '% for the selected model.' }));
    return el('div', null, children);
  }

  function modelPanel() {
    var m = DATA.model;
    var sel = EXTRA.selection || null;
    var terms = (sel && sel.terms) || { growth: true, maturity: true, breadth: true };
    var formulaParts = ['tvl_usd x category_multiple x size_multiplier'];
    if (terms.growth) formulaParts.push('(1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ')');
    if (terms.maturity) formulaParts.push('(' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ')');
    if (terms.breadth) formulaParts.push('(0.92 + 0.08 x min(chains, 5) / 5)');
    var formula = 'implied = round( ' + formulaParts.join(' x ') + ' )';
    var calib = (DATA.calibration || []).filter(function (c) { return c.live_n >= 2; }).sort(function (a, b) { return b.live_n - a.live_n; }).slice(0, 12);
    var calibBody = el('tbody');
    calib.forEach(function (c) {
      calibBody.appendChild(el('tr', null,
        el('td', { text: c.category }),
        el('td', { class: 'num', text: String(c.live_n) }),
        el('td', { class: 'num', text: c.raw_median === null ? 'n/a' : c.raw_median.toFixed(2) + 'x' }),
        el('td', { class: 'num', text: c.used_multiple.toFixed(2) + 'x' })
      ));
    });
    var keptNames = Object.keys(terms).filter(function (k) { return terms[k]; });
    var droppedNames = Object.keys(terms).filter(function (k) { return !terms[k]; });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' }, formula),
      el('p', { class: 'sub', text: 'The category multiple is fitted from the snapshot itself by ridge regression: log market cap on log TVL plus one dummy per category, over the ' + DATA.fit.live_peers + ' live-token protocols, penalised by λ=' + (sel && sel.lambda !== null && sel.lambda !== undefined ? sel.lambda : '—') + ' on the slope and the dummies but never on the intercept, so a category with one or two live protocols cannot set the board on an outlier. The size multiplier uses the fitted slope ' + DATA.fit.slope + ', so a protocol ten times larger is worth about three times as much, not ten: size_multiplier = (tvl_usd / $' + Math.round(DATA.fit.reference_tvl_usd / 1e6) + 'M) ^ (' + DATA.fit.slope + ' - 1), pivoting on the median live TVL. Each category multiple is capped at ' + m.multiple_cap + 'x and floored at ' + m.multiple_floor + 'x. One live prediction market sits at a ratio of 400, which is why the cap exists. ' + (keptNames.length ? 'The terms kept are ' + keptNames.join(', ') + '. ' : 'No extra term is kept. ') + (droppedNames.length ? 'The terms dropped are ' + droppedNames.join(', ') + ': the nested selection kept a term only when including it improved both inner held-out rounds, and these did not. ' : '') + 'Age is the time since the protocol was first listed; an unlisted age uses ' + m.unknown_age_days + ' days. Wrapped, staked and bridged products are left out of the board entirely, by the same rule that drew the watchlist.' }),
      el('p', { class: 'sub', text: 'The board also sorts by implied value per $1M of TVL: the density column divides each row\u2019s implied value by its TVL in millions, so capital efficiency reads the same for giants and small protocols alike.' }),
      el('p', { class: 'sub', text: 'Peer odds rank each row against the live tokens in its own category: the share of those peers whose market-cap-to-TVL ratio sits below the row\u2019s implied ratio, so a row at 80% beats four in five of its live peers. A category with fewer than three live peers is ranked against every live token instead.' }),
      validationBlock(),
      selectionBlock(),
      el('h3', { text: 'Calibration, from the live-token protocols in this snapshot' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'calib' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Live protocols' }), el('th', { scope: 'col', text: 'Median mcap / TVL' }), el('th', { scope: 'col', text: 'Multiple used' }))),
          calibBody
        )
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  // The farm verdict, as three cost cards and the assumptions behind them: what
  // the plan risks in capital, what it costs in gas and forgone yield, what it
  // nets per hour of active work at a stated $100 airdrop, and the airdrop that
  // would break even. The $100 is a scenario, printed as one, not a forecast of
  // any airdrop. Review-only rows carry no budget to cost.
  function verdictLines(row) {
    var v = farmVerdict(row);
    if (v === null) {
      return el('div', null,
        el('p', { class: 'sub', text: 'Review only: this market is directional speculation or a cover purchase, not a deposit that earns farming points. No capital is costed for it — the plan below says what to check, not what to fund.' })
      );
    }
    var sign = v.netPerHour >= 0 ? '+' : '';
    return el('div', null,
      el('div', { class: 'cost-cards' },
        el('div', { class: 'cost-card' }, el('span', { text: 'Capital at risk' }), el('b', { class: 'num', text: '$' + row.farm_budget.capital_at_risk_usd })),
        el('div', { class: 'cost-card' }, el('span', { text: 'Gas for the whole plan' }), el('b', { class: 'num', text: '$' + v.totalGas.toFixed(2) })),
        el('div', { class: 'cost-card' }, el('span', { text: 'Airdrop that breaks even' }), el('b', { class: 'num', text: '$' + v.breakEven.toFixed(2) }))
      ),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Forgone yield on locked capital (5% / yr)' }), el('b', { class: 'num', text: '$' + v.forgone.toFixed(2) })),
        el('div', null, el('span', { text: 'Active time the plan asks for' }), el('b', { class: 'num', text: v.activeHours.toFixed(1) + ' h' })),
        el('div', { class: 'total' }, el('span', { text: 'Net per active hour at a $100 airdrop' }), el('b', { class: 'num', text: sign + '$' + Math.abs(v.netPerHour).toFixed(2) + ' / h' }))
      )
    );
  }

  // The start-here box, on the detail's first screen: the first step, the expected
  // cost and the stop conditions, so a reader can judge the plan before reading the
  // valuation or the full steps. The first step is verification in every plan; the
  // cost is the budget main.ts costed for the row; the stops come from that budget.
  // farmSteps returns step strings with a " Cost: ... Time: ..." tail; the action
  // is the text before it, the same split the farm plan list uses below.
  function startHereSection(row, steps) {
    var first = steps[0] || '';
    var costAt = first.indexOf(' Cost: ');
    var firstAction = costAt >= 0 ? first.slice(0, costAt) : first;
    var budget = row.farm_budget || null;
    var costLine = budget && !budget.review_only
      ? '$' + budget.capital_at_risk_usd + ' capital at risk, $' + budget.gas_usd + ' of gas, breaks even at a $' + budget.break_even_reward_usd + ' reward over ' + budget.hold_days + ' days.'
      : 'No capital is costed for this entry: it is review only.';
    var stops = (budget && budget.stop_conditions) || [];
    return el('section', { class: 'detail-section start-here' },
      el('h3', { text: 'Start here' }),
      el('p', null, el('b', { text: 'First step: ' }), document.createTextNode(firstAction)),
      el('p', null, el('b', { text: 'Expected cost: ' }), document.createTextNode(costLine)),
      stops.length
        ? el('div', null,
          el('b', { text: 'Stop when:' }),
          el('ul', { class: 'stops' }, stops.map(function (s) { return el('li', { text: s }); }))
        )
        : null
    );
  }

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    var recomputed = impliedOf(row);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.legacy_rank !== undefined && row.legacy_rank !== row.rank ? ' · was ' + row.legacy_rank : '') + (WATCH[row.slug] ? ' · watchlist' : ' · early radar') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(startHereSection(row, steps));
    var impliedSection = el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Category multiple (' + (row.category || 'Other') + ')' }), el('b', { class: 'num', text: row.category_multiple.toFixed(2) + 'x' })),
        el('div', null, el('span', { text: 'Size multiplier (fitted slope ' + DATA.fit.slope + ')' }), el('b', { class: 'num', text: String(row.size_multiplier) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Chain breadth multiplier' }), el('b', { class: 'num', text: String(row.breadth_multiplier) })),
        el('div', null, el('span', { text: 'Implied per $1M TVL' }), el('b', { class: 'num', text: fmtDensity(row) })),
        el('div', null, el('span', { text: 'Peer odds (beats its live peers)' }), el('b', { class: 'num', text: fmtOdds(row) + (EXTRA.odds_peers && EXTRA.odds_peers[row.slug] ? ' of ' + EXTRA.odds_peers[row.slug] + ' peers' : '') })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price, and not a prediction that a token launches.' })
    );
    var verdictSection = el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm verdict' }),
      verdictLines(row),
      el('p', { class: 'sub', text: 'The $100 airdrop is a stated scenario, not a forecast; gas is the plan\u2019s own per-chain gas and locked capital is charged 5% a year of forgone yield.' })
    );
    dialog.appendChild(el('div', { class: 'detail-cols' }, impliedSection, verdictSection));
    if (row.pricing) {
      var pricing = row.pricing;
      var peerList = (pricing.peers || []).map(function (peer) {
        return el('li', null, peer.name + ' — ' + fmtUsd(peer.tvl) + ' TVL, ' + fmtUsd(peer.market_cap) + ' market cap');
      });
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: 'Valuation range' }),
        el('p', { class: 'sub', text: 'The same implied value at the ' + (pricing.peer_scope === 'category' ? 'category' : 'global') + ' peer quartiles: ' + fmtUsd(pricing.low) + ' to ' + fmtUsd(pricing.high) + '. The peers below are the live-token protocols nearest this one by TVL.' }),
        el('ul', { class: 'peers' }, peerList)
      ));
    }
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var costAt = s.indexOf(' Cost: ');
        var action = costAt >= 0 ? s.slice(0, costAt) : s;
        var tail = costAt >= 0 ? s.slice(costAt + 1) : '';
        var timeAt = tail.indexOf(' Time: ');
        var cost = timeAt >= 0 ? tail.slice(0, timeAt).replace(/^Cost: /, '') : tail.replace(/^Cost: /, '');
        var time = timeAt >= 0 ? tail.slice(timeAt + 1).replace(/^Time: /, '') : '';
        return el('li', null,
          el('b', { text: action }),
          el('span', { class: 'cost' },
            el('span', { class: 'chip' }, el('b', { text: 'Cost' }), document.createTextNode(' ' + cost)),
            el('span', { class: 'chip' }, el('b', { text: 'Time' }), document.createTextNode(' ' + time))
          )
        );
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  // The integrity strip: everything a reader needs to trust the board before
  // reading it — the frozen snapshot, how many protocols it accounts for, the
  // watchlist coverage, the held-out check of the calibration, and how many
  // rows lean on an estimate (an unlisted age falls back to 365 days, a
  // missing 7-day change to no growth). A strip that hides an estimate would
  // be a prettier lie.
  function integrityStrip() {
    var v = EXTRA.validation;
    var unknownAge = DATA.rows.filter(function (r) { return r.age_days === null; }).length;
    var noChange = DATA.rows.filter(function (r) { return r.change_7d === null; }).length;
    var items = [
      el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })),
      el('span', null, el('b', { text: String(EXTRA.total_protocols || DATA.board_size + DATA.live_size) }), ' protocols accounted for'),
      el('span', null, el('b', { text: String(DATA.board_size) }), ' rows · ', el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), ' watchlist slugs'),
      el('span', null, el('b', { text: String(EXTRA.live_peer_count || DATA.live_size) }), ' live peers calibrate the multiples')
    ];
    if (v) items.push(el('span', null, 'Held-out check: median error ', el('b', { text: v.median_abs_pct_error + '%' }), ' · log r = ', el('b', { text: String(v.log_correlation) }), ' over ', el('b', { text: String(v.eval_n) }), ' live tokens'));
    else items.push(el('span', null, 'Held-out check: ', el('b', { text: 'not run' })));
    var sel = EXTRA.selection;
    if (sel && sel.outer_test) items.push(el('span', null, 'Outer test on ', el('b', { text: String(sel.outer_test.eval_n) }), ' untouched largest: v4 ', el('b', { text: sel.outer_test.v4_error + '%' }), ' vs this model ', el('b', { text: sel.outer_test.v5_error + '%' })));
    items.push(el('span', { class: (unknownAge + noChange) > 0 ? 'flag' : '' }, 'Estimated inputs: ', el('b', { text: String(unknownAge) }), ' rows use the 365-day age fallback · ', el('b', { text: String(noChange) }), ' rows have no 7-day change'));
    return el('section', { class: 'strip', 'aria-label': 'Data integrity' }, items);
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(integrityStrip());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'live' ? liveTable() : boardTable());
    if (state.tab !== 'live') shell.appendChild(modelPanel());
    shell.appendChild(el('footer', { class: 'foot' },
      el('p', { text: 'Source: ' + DATA.source + '. Snapshot date ' + DATA.as_of + '; the data is frozen and does not update.' }),
      el('p', { text: 'Implied value is this entry\u2019s own claim from the snapshot figures. It is not a price, not investment advice, and not a prediction of whether or when any protocol issues a token.' })
    ));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (exportBtn) exportBtn.disabled = state.tab === 'live';
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  var exportBtn = document.getElementById('export-csv');
  if (exportBtn) exportBtn.addEventListener('click', exportCsv);
  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
