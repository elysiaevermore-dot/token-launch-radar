(function () {
  'use strict';
  // Dashboard only: the model lives in board.json/data.js; this file renders.
  var DATA = window.RADAR;
  if (!DATA) return;
  var EXTRA = window.RADAR_EXTRA || { odds: {}, odds_peers: {}, validation: null, fit_report: null, total_protocols: 0, live_peer_count: 0 };
  var FIT = window.RADAR_FIT || EXTRA.fit_report || null;
  // Reverse parity correlations are frozen numbers from v5probe/probe.py.
  var REV_R = { v4: 0.33, v5: 0.31 };
  var LANES = { total: 758, token: 416, mcap: 128, noMcap: 288, ranked: 198, watch: 40, early: 158, aside: 144, versioned: 11, wrapped: 5, reviewOnly: 17,
    cat: { 'CEX': 42, 'Liquid Staking': 38, 'Bridge': 28, 'Canonical Bridge': 15, 'Liquid Restaking': 3, 'Restaked BTC': 2 } };
  // Descriptive only: never multiplied into V, never used in validation.
  var TOKEN_RATE = { 'Anchor BTC': [2, 4], 'Basis Trading': [13, 21], 'CDP': [10, 20], 'CDP Manager': [1, 2], 'CeDeFi': [1, 3], 'Chain': [3, 8], 'Collateral Markets': [0, 1], 'Cross Chain Bridge': [6, 7], 'Crypto Card Issuer': [1, 2], 'Decentralized BTC': [1, 3], 'Derivatives': [13, 26], 'Dexs': [73, 99], 'Dual-Token Stablecoin': [2, 4], 'Farm': [2, 5], 'Governance Incentives': [1, 2], 'Indexes': [5, 6], 'Insurance': [1, 2], 'Interest Rate Derivatives': [0, 1], 'Lending': [59, 75], 'Leveraged Farming': [4, 6], 'Liquidity Manager': [5, 8], 'OTC Marketplace': [0, 1], 'Onchain Capital Allocator': [9, 29], 'Payments': [2, 3], 'Prediction Market': [1, 3], 'RWA': [17, 33], 'Restaking': [4, 6], 'Risk Curators': [5, 39], 'Stablecoin Wrapper': [0, 2], 'Staking Pool': [5, 11], 'Uncollateralized Lending': [0, 1], 'Yield': [23, 39], 'Yield Aggregator': [14, 23] };
  function tokenRate(row) {
    var t = TOKEN_RATE[row.category || 'Other'];
    return t ? t : null;
  }
  function fmtTokenRate(row) {
    var t = tokenRate(row);
    if (!t || !t[1]) return 'n/a';
    return Math.round((t[0] / t[1]) * 100) + '%';
  }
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
  var DEF_SCEN = { reward: 0.01, share: 0.0001, budget: 5000 };
  var state = { q: '', category: 'all', chain: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null, page: 1, reward: DEF_SCEN.reward, share: DEF_SCEN.share, budget: DEF_SCEN.budget };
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
  function impliedOf(row) {
    return Math.max(1, Math.round(row.tvl_usd * row.category_multiple * row.size_multiplier * row.growth_multiplier * row.maturity_multiplier * row.breadth_multiplier));
  }
  function perMillionTvl(row) {
    if (!row.tvl_usd || row.tvl_usd <= 0) return 0;
    return (row.implied_value_usd * 1e6) / row.tvl_usd;
  }
  // gross = V x reward x share; cost = break-even (gas + forgone yield).
  function scenOf(row) {
    var b = row.farm_budget || null;
    if (!b || b.review_only) return null;
    var gross = row.implied_value_usd * state.reward * state.share;
    var cost = b.break_even_reward_usd;
    var hours = b.active_minutes / 60;
    return { gross: gross, cost: cost, net: gross - cost, perHour: (gross - cost) / hours, hours: hours, share: cost / row.implied_value_usd, capital: b.capital_at_risk_usd };
  }
  function fmtShare(x) {
    if (x === null || x === undefined || !isFinite(x)) return 'n/a';
    var p = x * 100;
    if (p < 0.01) return p.toFixed(6).replace(/0+$/, '').replace(/\.$/, '') + '%';
    if (p < 10) return p.toFixed(2) + '%';
    return p.toFixed(1) + '%';
  }
  function rewardFloor(row) {
    var b = row.farm_budget || null;
    if (!b || b.review_only || !state.share) return null;
    return b.break_even_reward_usd / (row.implied_value_usd * state.share);
  }
  function farmVerdict(row) {
    var s = scenOf(row);
    if (!s) return null;
    var b = row.farm_budget;
    return { totalGas: b.gas_usd, forgone: b.opportunity_cost_usd, totalCost: s.cost, activeHours: s.hours, breakEven: s.cost, net: s.net, netPerHour: s.perHour, gross: s.gross };
  }
  function fmtBreakEven(row) {
    var v = farmVerdict(row);
    if (v === null) return 'review';
    return '$' + v.breakEven.toFixed(0);
  }

  function csvCell(value) {
    var text = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }
  function exportCsv() {
    var header = ['rank', 'protocol', 'slug', 'category', 'chains', 'tvl_usd', 'change_7d_pct', 'age_days', 'category_multiple', 'size_multiplier', 'implied_value_usd', 'implied_per_1m_tvl_usd', 'peer_odds_pct', 'token_rate_pct', 'break_even_reward_usd', 'capital_at_risk_usd', 'scenario_net_usd', 'scenario_net_per_hour_usd', 'break_even_share', 'watchlist', 'token'];
    var lines = [header.join(',')];
    sortedRows(rows()).forEach(function (r) {
      var b = r.farm_budget || {};
      var s = scenOf(r);
      var t = tokenRate(r);
      var o = oddsOf(r);
      lines.push([
        r.rank, r.name, r.slug, r.category, (r.chains || []).join(';'), r.tvl_usd,
        r.change_7d === null ? '' : r.change_7d, r.age_days === null ? '' : r.age_days,
        r.category_multiple, r.size_multiplier, r.implied_value_usd, Math.round(perMillionTvl(r)),
        o === null ? '' : Math.round(o * 100), t === null ? '' : Math.round((t[0] / t[1]) * 100),
        b.break_even_reward_usd || '', b.capital_at_risk_usd || '',
        s === null ? '' : Math.round(s.net * 100) / 100,
        s === null ? '' : Math.round(s.perHour * 100) / 100,
        s === null ? '' : s.share,
        WATCH[r.slug] ? 'yes' : 'no', 'not recorded'
      ].map(csvCell).join(','));
    });
    var blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = el('a', { href: url, download: 'token-radar-board-' + state.tab + '.csv' });
    document.body.appendChild(link);
    link.click();
    link.remove();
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
  function kv(label, value, total) {
    return el('div', total ? { class: 'total' } : null,
      el('span', { text: label }),
      el('b', { class: 'num', text: value }));
  }
  function bl(label, text) {
    return el('p', null, el('b', { text: label + ': ' }), document.createTextNode(text));
  }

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
  // Fixed strings: must stay byte-identical to board.json farm_steps.
  var ACTIONS = [
    ['lend cdp collateral', 'Supply ${C} of USDC to {N} on {H} and keep the position open.'],
    ['dex yield leveraged farm', 'Provide ${C} of liquidity to {N}\'s main pool on {H} and keep the position open.'],
    ['bridge', 'Bridge ${C} of USDC to {H} through {N} and use the bridged funds in its app.'],
    ['staking restak', 'Stake ${C} of the chain\'s staking asset through {N} and keep the receipt.'],
    ['perpetual derivative', 'Deposit ${C} of USDC as margin on {N} and open one small hedge.'],
    ['prediction', 'Fund ${C} and place one market position on {N}.'],
    ['curator allocator risk', 'Deposit ${C} into a {N} vault on {H} and keep the shares.'],
    ['stable', 'Mint or deposit ${C} of the stable asset through {N} on {H}.'],
    ['rwa', 'Mint ${C} of the protocol\'s yield asset on {H} and hold it.'],
    ['insurance', 'Buy ${C} of cover from {N} on {H} and keep the policy.'],
    ['payment', 'Open a payment channel on {N} with ${C} and route one payment through it.'],
    ['index', 'Buy ${C} of {N}\'s index token on {H} and hold it.'],
    ['basis', 'Deposit ${C} into {N}\'s basis strategy on {H} and keep the position.']
  ];
  var ACTION_FALLBACK = 'Deposit ${C} of USDC into {N} on {H} and keep the position open.';
  var ACTIONS2 = [
    ['lend cdp collateral', 'Borrow ${S} against the supply on {N}, then repay it in full within the week.'],
    ['dex yield leveraged farm', 'Swap ${S} through {N}\'s own pool on {H} so the wallet shows a trade as well as liquidity.'],
    ['bridge', 'Bridge ${S} back through {N} and spend the returned funds in its destination app.'],
    ['staking restak', 'Claim the staking rewards on {N} and restake them instead of withdrawing.'],
    ['perpetual derivative', 'Close the hedge on {N} and open a fresh one half its size.'],
    ['prediction', 'Settle one market on {N} and place a second position in a different market.'],
    ['curator allocator risk', 'Deposit ${S} into a second {N} vault on a different chain and keep both shares.'],
    ['payment', 'Send a second, smaller payment through {N} to a different address.']
  ];
  var ACTION2_FALLBACK = 'Use a second feature of {N} on {H} — a swap, a borrow or a vote — so the wallet shows more than one action type.';
  function fillAction(text, name, chain, capital, small) {
    function rep(v) { return function () { return String(v); }; }
    return text.replace(/\{C\}/g, rep(capital)).replace(/\{S\}/g, rep(small)).replace(/\{N\}/g, rep(name)).replace(/\{H\}/g, rep(chain));
  }
  function pickAction(table, fallback, p, capital, chain, small) {
    var c = (p.category || '').toLowerCase();
    for (var i = 0; i < table.length; i++) {
      var keys = table[i][0].split(' ');
      for (var j = 0; j < keys.length; j++) {
        if (c.indexOf(keys[j]) >= 0) return fillAction(table[i][1], p.name, chain, capital, small);
      }
    }
    return fillAction(fallback, p.name, chain, capital, small);
  }
  function actionFor(p, capital, chain) {
    return pickAction(ACTIONS, ACTION_FALLBACK, p, capital, chain, 0);
  }
  function secondActionFor(p, capital, chain) {
    return pickAction(ACTIONS2, ACTION2_FALLBACK, p, capital, chain, Math.max(10, Math.round(capital / 5)));
  }
  function splitStep(s) {
    var costAt = s.indexOf(' Cost: ');
    var action = costAt >= 0 ? s.slice(0, costAt) : s;
    var tail = costAt >= 0 ? s.slice(costAt + 1) : '';
    var timeAt = tail.indexOf(' Time: ');
    return {
      action: action,
      cost: timeAt >= 0 ? tail.slice(0, timeAt).replace(/^Cost: /, '') : tail.replace(/^Cost: /, ''),
      time: timeAt >= 0 ? tail.slice(timeAt + 1).replace(/^Time: /, '') : ''
    };
  }
  function stepText(step) {
    var s = step[0] + ' Cost: ' + step[1] + '. Time: ' + step[2] + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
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
        ["Open " + p.name + "'s own site and docs first and check the domain, the chain and whether it publishes any points or rewards terms. Nothing in this snapshot proves a campaign exists or that any wallet qualifies.", '$0', '10 minutes'],
        ['Read what the protocol asks for on ' + chain + ' and do not fund a position to find out. If no low-risk route is documented, keep the entry watch-only.', '$0', '15 minutes'],
        ['Work out the exit before you enter: check the withdrawal path and whether any program names this action as qualifying. Never transact only to look active.', '$0', '10 minutes'],
        ['Note the official announcement channel and which facts are still missing before this entry could be farmed.', '$0', '5 minutes'],
        ['Watch the official channel for a claim. Only if a real claim opens, confirm the domain, the network and the fee first; otherwise do nothing.', '$0', '10 minutes'],
        ['Leave the entry on the watchlist until the missing facts are on record. No token yet is not evidence it will reward activity.', '$0', '8 minutes']
      ].map(stepText);
    }
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var gas = gasFor(chain);
    return [
      ["Find " + p.name + "'s official app and docs and check the domain, the network and the rewards terms before funding anything: the snapshot proves neither a campaign nor that a wallet qualifies.", 'no fee to check', '10 minutes'],
      ['Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', 'under $3 of gas for the first transaction', '5 minutes'],
      [actionFor(p, capital, chain), '$' + capital + ' of capital and ' + gas, '15 minutes to set up'],
      [secondActionFor(p, capital, chain), 'about $' + Math.max(2, Math.round(capital / 25)) + ' of gas', '10 minutes'],
      ['Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', 'about $2 of gas a week', '10 minutes a week'],
      ['Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', 'the $' + capital + ' stays in the position', hold + ' days'],
      ["Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes; never pay anyone to claim for you.", 'no fee to check, and never pay to claim', '10 minutes'],
      ['Log the wallet, the dates and every transaction, and plan the exit first: unwind in reverse order and leave gas for the last transaction.', 'nothing but the log', '5 minutes']
    ].map(stepText);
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
    if (state.tab === 'value') { state.sort = 'scenhour'; state.dir = -1; }
  }
  // Scenario is not persisted in the URL hash (the tab is); it resets on load.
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
  function costedRows(list) {
    return list.filter(function (r) {
      var s = scenOf(r);
      return s !== null && s.capital <= state.budget;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    var fns = {
      name: function (r) { return (r.name || '').toLowerCase(); },
      tvl: function (r) { return r.tvl_usd; },
      growth: function (r) { return r.change_7d === null ? -Infinity : r.change_7d; },
      age: function (r) { return r.age_days === null ? Infinity : r.age_days; },
      multiple: function (r) { return r.category_multiple; },
      odds: function (r) { var o = oddsOf(r); return o === null ? -1 : o; },
      tokenrate: function (r) { var t = tokenRate(r); return t === null ? -1 : t[0] / t[1]; },
      farmnet: function (r) { var v = farmVerdict(r); return v === null ? -1 : v.breakEven; },
      scennet: function (r) { var s = scenOf(r); return s === null ? -Infinity : s.net; },
      scenhour: function (r) { var s = scenOf(r); return s === null ? -Infinity : s.perHour; },
      beshare: function (r) { var s = scenOf(r); return s === null ? Infinity : s.share; }
    };
    var fn = fns[key] || function (r) { return r.implied_value_usd; };
    return list.slice().sort(function (a, b) {
      var av = fn(a), bv = fn(b);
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
        el('span', { text: 'Ridge-fitted valuation · outer test on the largest 34' })
      )
    );
  }

  function coverageStrip() {
    var cats = Object.keys(LANES.cat).map(function (c) { return c + ' ' + LANES.cat[c]; }).join(', ');
    return el('section', { class: 'strip', 'aria-label': 'Coverage' },
      el('span', null, el('b', { text: String(LANES.total) }), ' protocols in this snapshot, every one placed:'),
      el('span', null, el('b', { text: String(LANES.token) }), ' record a token (', el('b', { text: String(LANES.mcap) }), ' with a market cap set the multiples)'),
      el('span', null, el('b', { text: String(LANES.ranked) }), ' pre-token rows ranked (', el('b', { text: String(LANES.watch) }), ' watchlist + ', el('b', { text: String(LANES.early) }), ' early)'),
      el('span', null, el('b', { text: String(LANES.aside) }), ' pre-token set aside'),
      el('span', null, 'Total implied value ', el('b', { text: fmtUsd(DATA.total_implied_usd) }), ' across the ', el('b', { text: String(LANES.ranked) }), ' ranked rows'),
      el('details', { class: 'lanes' },
        el('summary', { text: 'Where the 144 set aside went' }),
        el('p', { class: 'sub', text: 'Excluded categories (' + (LANES.aside - LANES.versioned - LANES.wrapped) + '): ' + cats + '. Versioned names: ' + LANES.versioned + '. Wrapped or staked in the name: ' + LANES.wrapped + '. The ' + LANES.noMcap + ' token-recorded protocols with no market cap are counted in the 416 above but do not calibrate the multiples; the live view shows the 24 largest, excluding CEX.' })
      )
    );
  }

  function validationStrip() {
    var s = EXTRA.selection || null;
    var v = EXTRA.validation || null;
    var o = s && s.outer_test ? s.outer_test : null;
    var rp = s && s.reverse_parity ? s.reverse_parity : null;
    var items = [el('span', null, 'Held-out, median error — lower is better:')];
    if (o) items.push(el('span', null, 'Outer, largest 34: ', el('b', { text: 'v5 ' + o.v5_error + '%' }), ' vs v4 ' + o.v4_error + '% (r ' + o.v5_correlation + ' vs ' + o.v4_correlation + ')'));
    if (v) items.push(el('span', null, 'Parity: ', el('b', { text: v.median_abs_pct_error + '%' }), ', r ' + v.log_correlation + ' (v4 88.5%, r 0.44)'));
    if (rp) items.push(el('span', null, 'Reverse parity: ', el('b', { text: rp.v5_error + '%' }), ', r ' + REV_R.v5 + ' (v4 ' + rp.v4_error + '%, r ' + REV_R.v4 + ')'));
    return el('section', { class: 'strip valid', 'aria-label': 'Validation' }, items);
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: 'Every pre-token protocol, ranked by what its launch would be worth' }),
        el('p', null,
          'The watchlist is the floor: ', el('b', { text: DATA.watchlist_size + ' protocols' }),
          ' with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record, plus ',
          el('b', { text: DATA.early_size + ' more' }),
          ' below that floor. Every row states its implied value and a farm plan. Implied value is a model, not a promise — never a prediction of whether or when a token launches.'
        )
      )
    );
  }

  function peerScope(row) {
    var p = row.pricing || null;
    if (!p) return null;
    if (p.peer_scope !== 'category') return { label: 'Global peers', n: DATA.fit.live_peers };
    var n = 0;
    (DATA.calibration || []).forEach(function (c) { if (c.category === row.category) n = c.live_n; });
    return { label: (row.category || 'Other') + ' peers', n: n };
  }
  function peerLabel(row) {
    var p = row.pricing || null;
    var s = peerScope(row);
    if (!p || !s) return null;
    return fmtUsd(p.low) + '–' + fmtUsd(p.high) + ' · ' + s.label;
  }
  // Flip point by bisection on the page's own recompute.
  function flipTvl(row, target) {
    var slope = DATA.fit.slope, ref = DATA.fit.reference_tvl_usd;
    var k = row.category_multiple * row.growth_multiplier * row.maturity_multiplier * row.breadth_multiplier;
    function val(t) { return t * k * Math.pow(t / ref, slope - 1); }
    var lo = row.tvl_usd * 0.01, hi = row.tvl_usd;
    if (val(lo) >= target) return null;
    for (var i = 0; i < 60; i++) {
      var mid = (lo + hi) / 2;
      if (val(mid) < target) lo = mid; else hi = mid;
    }
    var t = (lo + hi) / 2;
    if (t < 5e7) return null;
    if (row.pricing && row.pricing.peers && row.pricing.peers.length) {
      var minP = Infinity, maxP = 0;
      row.pricing.peers.forEach(function (p) { if (p.tvl < minP) minP = p.tvl; if (p.tvl > maxP) maxP = p.tvl; });
      if (t < minP || t > maxP) return null;
    }
    return t;
  }
  function leadSection() {
    if (state.tab === 'live' || state.tab === 'value' || state.sort !== 'implied' || state.dir !== -1) return null;
    var list = sortedRows(rows());
    if (list.length < 2) return null;
    var first = list[0], second = list[1];
    var r1 = peerLabel(first), r2 = peerLabel(second);
    var gap = first.implied_value_usd - second.implied_value_usd;
    var overlap = true;
    if (first.pricing && second.pricing) overlap = first.pricing.low <= second.pricing.high && second.pricing.low <= first.pricing.high;
    var scope = (state.category !== 'all' || state.chain !== 'all' || state.q) ? 'among the ' + list.length + ' filtered rows' : 'across the full board';
    var flip = flipTvl(first, second.implied_value_usd);
    var flipText = flip === null
      ? 'No reliable flip point inside the observed TVL range.'
      : first.name + '\u2019s TVL would have to fall ' + ((1 - flip / first.tvl_usd) * 100).toFixed(1) + '% (to ' + fmtUsd(flip) + ') for ' + second.name + ' to tie it.';
    return el('section', { class: 'lead panel' },
      el('div', { class: 'lead-row' },
        el('span', null, el('b', { text: '#' + first.rank + ' ' + first.name }), document.createTextNode(' ' + fmtUsd(first.implied_value_usd) + (r1 ? ' · Peer range ' + r1 : ''))),
        el('span', null, el('b', { text: '#' + second.rank + ' ' + second.name }), document.createTextNode(' ' + fmtUsd(second.implied_value_usd) + (r2 ? ' · Peer range ' + r2 : '')))
      ),
      el('p', { class: 'sub', text: first.name + ' leads ' + second.name + ' by ' + fmtUsd(gap) + ' ' + scope + '. Their peer ranges ' + (overlap ? 'overlap.' : 'do not overlap.') }),
      el('p', { class: 'sub', text: 'Flip point: ' + flipText })
    );
  }

  function bestValueCard() {
    if (state.tab !== 'board' && state.tab !== 'value') return null;
    var list = costedRows(rows());
    var ranked = sortedRows(list);
    ranked.sort(function (a, b) { return scenOf(b).perHour - scenOf(a).perHour; });
    var scenText = 'Snapshot week ending ' + DATA.as_of + ' · budget $' + state.budget + ' · ' + (state.reward * 100).toFixed(2) + '% of value for rewards · ' + (state.share * 100).toFixed(3) + '% personal share';
    if (ranked.length === 0) {
      return el('section', { class: 'best panel' },
        el('h2', { text: 'Best value this week' }),
        el('p', { class: 'sub', text: 'No costed plan fits this budget under the current filter. Raise the budget or clear the filter.' }),
        el('p', { class: 'sub', text: scenText })
      );
    }
    var top = ranked[0];
    var s = scenOf(top);
    var bestNet = ranked.slice().sort(function (a, b) { return scenOf(b).net - scenOf(a).net; })[0];
    var floor = rewardFloor(top);
    var flipNote = floor === null ? '' : ' Turns negative if rewards fall below ' + fmtShare(floor) + ' of value (now ' + fmtShare(state.reward) + ').';
    var negNote = s.net < 0 ? ' No plan is positive under this scenario.' : '';
    return el('section', { class: 'best panel' },
      el('h2', { text: 'Best value this week' }),
      el('p', null,
        el('b', { text: top.name }), document.createTextNode(' — ' + fmtUsd(s.perHour) + ' net per active hour (' + fmtUsd(s.net) + ' net on ' + fmtUsd(s.capital) + ' at risk). Break-even share ' + fmtShare(s.share) + '. Value rank #' + top.rank + '.' + (bestNet.slug !== top.slug ? ' Highest net overall is ' + bestNet.name + ' (' + fmtUsd(scenOf(bestNet).net) + ').' : ' It also has the highest net overall.') + flipNote + negNote)
      ),
      el('p', { class: 'sub', text: scenText + ' · ' + ranked.length + ' plans under this scenario.' })
    );
  }

  function mkSelect(id, label, opts, cur, onchg) {
    var s = el('select', { id: id, 'aria-label': label },
      opts.map(function (o) { return el('option', { value: String(o[0]), text: o[1], selected: cur === o[0] ? 'selected' : null }); })
    );
    s.addEventListener('change', function () { onchg(s.value); });
    return el('div', { class: 'field' }, el('label', { for: id, text: label }), s);
  }
  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; state.page = 1; writeHash(); render(); });
    function tabBtn(tab, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === tab ? 'true' : 'false', text: label, onclick: function () { if (tab === 'value') { state.sort = 'scenhour'; state.dir = -1; } else if (state.tab === 'value') { state.sort = 'implied'; state.dir = -1; } state.tab = tab; state.page = 1; writeHash(); render(); } });
    }
    var bar = el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      mkSelect('category', 'Category', [['all', 'All categories']].concat(categories.map(function (c) { return [c, c]; })), state.category, function (v) { state.category = v; state.page = 1; writeHash(); render(); }),
      mkSelect('chain', 'Chain', [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; })), state.chain, function (v) { state.chain = v; state.page = 1; writeHash(); render(); }),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'View' }),
        el('div', { class: 'tabs' }, tabBtn('board', 'Board'), tabBtn('value', 'Best value'), tabBtn('watchlist', 'Watchlist'), tabBtn('live', 'Live token')))
    );
    if (state.tab !== 'value') return bar;
    function scenSel(id, label, opts, cur, set) {
      return mkSelect(id, label, opts, cur, function (v) { set(parseFloat(v)); state.page = 1; render(); });
    }
    var reset = el('button', { class: 'button', type: 'button', text: 'Reset scenario', onclick: function () { state.reward = DEF_SCEN.reward; state.share = DEF_SCEN.share; state.budget = DEF_SCEN.budget; render(); } });
    bar.appendChild(el('div', { class: 'scenario' },
      scenSel('reward', 'Rewards (% of value)', [[0.0025, '0.25%'], [0.005, '0.5%'], [0.01, '1%'], [0.02, '2%'], [0.05, '5%']], state.reward, function (v) { state.reward = v; }),
      scenSel('share', 'Personal share', [[0.00001, '0.001%'], [0.00005, '0.005%'], [0.0001, '0.01%'], [0.0005, '0.05%'], [0.001, '0.1%']], state.share, function (v) { state.share = v; }),
      scenSel('budget', 'Budget (capital at risk)', [[60, '$60'], [100, '$100'], [180, '$180'], [500, '$500'], [1000, '$1,000'], [5000, '$5,000']], state.budget, function (v) { state.budget = v; }),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Scenario' }), reset)
    ));
    return bar;
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }
  function emptyPanel(title, text) {
    return el('div', { class: 'panel' }, el('div', { class: 'empty' },
      el('h2', { text: title }),
      el('p', { text: text }),
      el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.page = 1; writeHash(); render(); } })
    ));
  }
  function pagerEl(list) {
    var pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (state.page > pages) state.page = pages;
    function nav(label, d, dis) {
      return el('button', { class: 'button', type: 'button', disabled: dis ? 'disabled' : null, text: label, onclick: function () { var p = state.page + d; if (p >= 1 && p <= pages) { state.page = p; writeHash(); render(); } } });
    }
    return el('div', { class: 'pager' },
      el('span', { text: 'Page ' + state.page + ' of ' + pages + ' · ' + list.length + ' rows' }),
      el('div', { class: 'pages' }, nav('Previous', -1, state.page <= 1), nav('Next', 1, state.page >= pages))
    );
  }
  function tableFor(list, cols, caption) {
    if (list.length === 0) return emptyPanel('No protocol matches that filter', 'Clear the search or pick another category to see the board again.');
    var pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (state.page > pages) state.page = pages;
    var pageRows = list.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
    var tbody = el('tbody');
    pageRows.forEach(function (r) {
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      });
      cols.forEach(function (c) { var cell = c[2](r); tr.appendChild(cell && cell.nodeType ? el('td', null, cell) : el('td', cell)); });
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: caption }),
          el('thead', null, el('tr', null, cols.map(function (c) { return c[1] ? sortHeader(c[1], c[0]) : el('th', { scope: 'col', text: c[0] }); }))),
          tbody
        )
      ),
      pagerEl(list)
    );
  }
  function rankCell(r) {
    return { class: 'num' + (r.rank <= 3 ? ' rank-top' : ''), text: '#' + r.rank };
  }
  function nameCell(r) {
    return el('div', { class: 'name' },
      el('b', { text: r.name }),
      el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') + (WATCH[r.slug] ? ' · watchlist' : '') })
    );
  }
  function boardTable() {
    var list = sortedRows(rows());
    var cols = [
      ['Rank', 'implied', function (r) { return rankCell(r); }],
      ['Protocol', 'name', function (r) { return nameCell(r); }],
      ['TVL', 'tvl', function (r) { return { class: 'num', text: fmtUsd(r.tvl_usd) }; }],
      ['7d', 'growth', function (r) { return { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: r.change_7d === null ? 'n/a' : fmtPct(r.change_7d) }; }],
      ['Age', 'age', function (r) { return { class: 'num', text: fmtAge(r.age_days) }; }],
      ['Multiple', 'multiple', function (r) { return { class: 'num', text: r.category_multiple.toFixed(2) + 'x' }; }],
      ['Peer odds', 'odds', function (r) { return { class: 'num', text: fmtOdds(r) }; }],
      ['Token rate', 'tokenrate', function (r) { return { class: 'num', text: fmtTokenRate(r) }; }],
      ['Break-even', 'farmnet', function (r) { return { class: 'num', text: fmtBreakEven(r) }; }],
      ['Implied value', 'implied', function (r) { return { class: 'num', text: fmtUsd(r.implied_value_usd) }; }]
    ];
    return tableFor(list, cols, 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.');
  }
  function valueTable() {
    var list = sortedRows(costedRows(rows()));
    var review = rows().filter(function (r) { return (r.farm_budget || {}).review_only; });
    var table = tableFor(list, [
      ['Value rank', 'scenhour', function (r) { return { class: 'num', html: '#' + (list.indexOf(r) + 1) + '<small class="rank-delta">value #' + r.rank + '</small>' }; }],
      ['Protocol', 'name', function (r) { return nameCell(r); }],
      ['Implied value', 'implied', function (r) { return { class: 'num', text: fmtUsd(r.implied_value_usd) }; }],
      ['Scenario net', 'scennet', function (r) { var s = scenOf(r); return { class: 'num ' + (s.net >= 0 ? 'pos' : 'neg'), text: (s.net >= 0 ? '+' : '−') + '$' + Math.abs(s.net).toFixed(0) }; }],
      ['Net / hour', 'scenhour', function (r) { var s = scenOf(r); return { class: 'num ' + (s.perHour >= 0 ? 'pos' : 'neg'), text: (s.perHour >= 0 ? '+' : '−') + '$' + Math.abs(s.perHour).toFixed(2) + ' / h' }; }],
      ['Capital at risk', null, function (r) { return { class: 'num', text: '$' + scenOf(r).capital }; }],
      ['Break-even share', 'beshare', function (r) { return { class: 'num', text: fmtShare(scenOf(r).share) }; }]
    ], 'Same rows, ranked by scenario net per active hour. Net is the assumed slice of implied value minus the plan\u2019s own costs; break-even share needs no assumption.');
    if (!review.length) return table;
    var names = review.map(function (r) { return r.name; }).join(', ');
    var wrap = el('div', null, table,
      el('p', { class: 'sub review-note', text: 'Review only, not ranked here (' + review.length + '): ' + names + '. No capital is costed for these entries.' })
    );
    return wrap;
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
          el('caption', { class: 'sub', text: 'Already trading: their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }))),
          tbody
        )
      )
    );
  }

  function calibTable(head, rows) {
    var b = el('tbody');
    rows.forEach(function (r) {
      var tr = el('tr', null);
      r.forEach(function (c) { tr.appendChild(el('td', c[1] ? { class: 'num', text: c[0] } : { text: c[0] })); });
      b.appendChild(tr);
    });
    return el('div', { class: 'table-wrap' },
      el('table', { class: 'calib' },
        el('thead', null, el('tr', null, head.map(function (h) { return el('th', { scope: 'col', text: h }); }))),
        b
      )
    );
  }
  function validationBlock() {
    var f = FIT;
    var v = EXTRA.validation;
    var children = [el('h3', { text: 'Held-out check of the fitted valuation' })];
    if (v) children.push(el('p', { class: 'sub', text: 'Split in two by slug: fitted on ' + v.fit_n + ', predicting the other ' + v.eval_n + ' caps from TVL alone. Median error ' + v.median_abs_pct_error + '%, log r ' + v.log_correlation + '.' }));
    if (!f || !f.variants) {
      children.push(el('p', { class: 'sub', text: 'Fit report: not run with this build.' }));
      return el('div', null, children);
    }
    var sv = null;
    f.variants.forEach(function (x) { if (x.name === f.selected) sv = x; });
    children.push(el('p', { class: 'sub', text: 'The ordered split holds out the largest ' + f.ordered_holdout + ' by TVL; the fixed factors miss them by ' + f.variants[0].ordered.median_abs_pct_error + '%, because market cap grows with the square root of TVL. The selected model misses the ordered split by ' + (sv ? sv.ordered.median_abs_pct_error : '—') + '% and the parity split by ' + (sv ? sv.parity.median_abs_pct_error : '—') + '% (log r ' + (sv ? sv.parity.log_correlation : '—') + '), against ' + f.variants[2].ordered.median_abs_pct_error + '% and ' + f.variants[2].parity.median_abs_pct_error + '% for the previous version.' }));
    children.push(calibTable(['Variant', 'Parity split, median error', 'Ordered split, median error'],
      f.variants.map(function (x) { return [[x.name + (x.name === f.selected ? ' · selected' : ''), false], [x.parity.median_abs_pct_error + '%', true], [x.ordered.median_abs_pct_error + '%', true]]; })));
    return el('div', null, children);
  }
  function selectionBlock() {
    var s = EXTRA.selection;
    if (!s) return el('div', null, el('h3', { text: 'How this model was chosen' }), el('p', { class: 'sub', text: 'Model selection: not run with this build.' }));
    return el('div', null,
      el('h3', { text: 'How this model was chosen' }),
      el('p', { class: 'sub', text: 'The largest ' + s.outer_n + ' take part in no choice; the smallest ' + s.inner_n + ' pick the model on two parity rounds (even slugs fit, odd held out, then the reverse). Winner is the lowest worst round. A term is kept only when it improves both rounds (' + s.term_selection.filter(function (t) { return t.kept; }).map(function (t) { return t.term; }).join(', ') + ' kept; ' + s.term_selection.filter(function (t) { return !t.kept; }).map(function (t) { return t.term; }).join(', ') + ' dropped). Noise controls ' + s.noise_controls.map(function (n) { return n.name + ' ' + (n.fails ? 'fails' : 'passes'); }).join(', ') + ' — neither improves both rounds.' }),
      calibTable(['Candidate', 'Inner round 1', 'Inner round 2', 'Worst round'],
        s.candidates.map(function (c) { return [[c.name + (c.name === s.selected ? ' · selected' : ''), false], [c.round1.median_abs_pct_error + '%', true], [c.round2.median_abs_pct_error + '%', true], [c.worst_error + '%', true]]; })),
      el('p', { class: 'sub', text: 'Outer test, on the ' + s.outer_test.eval_n + ' largest, which took part in no choice: previous version ' + s.outer_test.v4_error + '% (log r ' + s.outer_test.v4_correlation + '), selected model ' + s.outer_test.v5_error + '% (log r ' + s.outer_test.v5_correlation + '), a difference of ' + s.outer_test.delta + ' points. Reverse parity, on all live protocols: ' + s.reverse_parity.v4_error + '% against ' + s.reverse_parity.v5_error + '% (log r ' + REV_R.v4 + ' vs ' + REV_R.v5 + ').' })
    );
  }
  function modelPanel() {
    var m = DATA.model;
    var sel = EXTRA.selection || null;
    var terms = (sel && sel.terms) || { growth: true, maturity: true, breadth: true };
    var formulaParts = ['tvl_usd x category_multiple x size_multiplier'];
    if (terms.growth) formulaParts.push('(1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ')');
    if (terms.maturity) formulaParts.push('(' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ')');
    if (terms.breadth) formulaParts.push('(0.92 + 0.08 x min(chains, 5) / 5)');
    var calib = (DATA.calibration || []).filter(function (c) { return c.live_n >= 2; }).sort(function (a, b) { return b.live_n - a.live_n; }).slice(0, 12);
    var keptNames = Object.keys(terms).filter(function (k) { return terms[k]; });
    var droppedNames = Object.keys(terms).filter(function (k) { return !terms[k]; });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' }, 'implied = round( ' + formulaParts.join(' x ') + ' )'),
      el('p', { class: 'sub', text: 'The category multiple is fitted from the snapshot by ridge regression (log market cap on log TVL plus one dummy per category, over the ' + DATA.fit.live_peers + ' live-token protocols, λ=' + (sel && sel.lambda !== null && sel.lambda !== undefined ? sel.lambda : '—') + '). The size multiplier uses the fitted slope ' + DATA.fit.slope + ', so ten times the TVL is about three times the value: size_multiplier = (tvl_usd / $' + Math.round(DATA.fit.reference_tvl_usd / 1e6) + 'M) ^ (' + DATA.fit.slope + ' - 1). Multiples are capped at ' + m.multiple_cap + 'x and floored at ' + m.multiple_floor + 'x (one live prediction market sits at 400x). ' + (keptNames.length ? 'Kept: ' + keptNames.join(', ') + '. ' : '') + (droppedNames.length ? 'Dropped: ' + droppedNames.join(', ') + ' — kept only when a term improved both inner held-out rounds. ' : '') + 'Age is background only; wrapped, staked and bridged products are left out, by the same rule that drew the watchlist.' }),
      el('p', { class: 'sub', text: 'Density is implied value per $1M of TVL. Peer odds rank a row against the live tokens in its own category by market-cap-to-TVL ratio (fewer than three live peers: against every live token). Token rate is different: the share of protocols in the row\u2019s category that record a token in this snapshot — a description, not a prediction. Best value ranks the same rows by scenario net per active hour: gross is the assumed slice of implied value (reward share × personal share), minus the plan\u2019s gas and forgone yield; the break-even share (total cost ÷ implied value) needs no assumption.' }),
      validationBlock(),
      selectionBlock(),
      el('h3', { text: 'Calibration, from the live-token protocols in this snapshot' }),
      calibTable(['Category', 'Live protocols', 'Median mcap / TVL', 'Multiple used'],
        calib.map(function (c) { return [[c.category, false], [String(c.live_n), true], [c.raw_median === null ? 'n/a' : c.raw_median.toFixed(2) + 'x', true], [c.used_multiple.toFixed(2) + 'x', true]]; }))
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function verdictLines(row) {
    var v = farmVerdict(row);
    if (v === null) {
      return el('div', null,
        el('p', { class: 'sub', text: 'Review only: this market is directional speculation or a cover purchase, not a deposit that earns farming points. No capital is costed for it — the plan below says what to check, not what to fund.' })
      );
    }
    var b = row.farm_budget;
    function scenNet(reward) {
      var gross = row.implied_value_usd * reward * state.share;
      var net = gross - v.totalCost;
      return (net >= 0 ? '+' : '−') + '$' + Math.abs(net).toFixed(0) + ' (' + (net >= 0 ? '+' : '−') + '$' + Math.abs(net / v.activeHours).toFixed(2) + ' / h)';
    }
    var cards = [['Capital at risk', '$' + b.capital_at_risk_usd], ['Gas for the whole plan', '$' + v.totalGas.toFixed(2)], ['Airdrop that breaks even', '$' + v.breakEven.toFixed(2)]];
    return el('div', null,
      el('div', { class: 'cost-cards' }, cards.map(function (c) { return el('div', { class: 'cost-card' }, el('span', { text: c[0] }), el('b', { class: 'num', text: c[1] })); })),
      el('div', { class: 'equation' },
        kv('Forgone yield on locked capital (5% / yr)', '$' + v.forgone.toFixed(2)),
        kv('Active time the plan asks for', v.activeHours.toFixed(1) + ' h'),
        kv('Assumed gross (' + (state.reward * 100).toFixed(2) + '% of value × ' + (state.share * 100).toFixed(3) + '% personal share)', fmtUsd(v.gross)),
        kv('Scenario net', (v.net >= 0 ? '+' : '−') + '$' + Math.abs(v.net).toFixed(2), true),
        kv('Net per active hour', (v.netPerHour >= 0 ? '+' : '−') + '$' + Math.abs(v.netPerHour).toFixed(2) + ' / h', true)
      ),
      el('p', { class: 'sub', text: 'At 0.5% rewards ' + scenNet(0.005) + ' · 1% ' + scenNet(0.01) + ' · 2% ' + scenNet(0.02) + '. With no reward the plan loses $' + v.totalCost.toFixed(2) + ' in gas and forgone yield.' })
    );
  }

  function startHereSection(row, steps) {
    var firstAction = splitStep(steps[0] || '').action;
    var budget = row.farm_budget || null;
    var range = peerLabel(row);
    var planLine = budget && !budget.review_only
      ? '$' + budget.capital_at_risk_usd + ' capital at risk · $' + budget.gas_usd + ' estimated gas · ' + budget.hold_days + ' days.'
      : 'No capital is costed for this entry: it is review only.';
    var stops = (budget && budget.stop_conditions) || [];
    var v = farmVerdict(row);
    return el('section', { class: 'detail-section start-here' },
      el('h3', { text: 'Start here' }),
      bl('Implied value', fmtUsd(row.implied_value_usd)),
      range ? bl('Peer range', range) : null,
      bl('First step', firstAction),
      bl('Example plan', planLine),
      budget && !budget.review_only ? bl('Break-even reward', '$' + budget.break_even_reward_usd + ' under these assumptions.') : null,
      v !== null ? bl('Scenario net', (v.net >= 0 ? '+' : '−') + '$' + Math.abs(v.net).toFixed(2) + ' (' + (v.netPerHour >= 0 ? '+' : '−') + '$' + Math.abs(v.netPerHour).toFixed(2) + ' / h) at ' + (state.reward * 100).toFixed(2) + '% rewards.') : null,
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
    var t = tokenRate(row);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (WATCH[row.slug] ? ' · watchlist' : ' · early radar') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(startHereSection(row, steps));
    var impliedSection = el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        kv('TVL', fmtUsd(row.tvl_usd)),
        kv('Category multiple (' + (row.category || 'Other') + ')', row.category_multiple.toFixed(2) + 'x'),
        kv('Size multiplier (fitted slope ' + DATA.fit.slope + ')', String(row.size_multiplier)),
        kv('Seven-day growth', fmtPct(row.change_7d)),
        kv('Growth multiplier', String(row.growth_multiplier)),
        kv('Age with no token (background only — not used in the valuation)', fmtAge(row.age_days)),
        kv('Peer odds (beats its live peers)', fmtOdds(row) + (EXTRA.odds_peers && EXTRA.odds_peers[row.slug] ? ' of ' + EXTRA.odds_peers[row.slug] + ' peers' : '')),
        kv('Token rate in ' + (row.category || 'Other'), t === null ? 'n/a' : fmtTokenRate(row) + ' — ' + t[0] + ' of ' + t[1] + ' protocols in this category record a token'),
        kv('Implied value', fmtUsd(row.implied_value_usd), true)
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' An estimate, not a price, and not a prediction of a token launch.' })
    );
    var verdictSection = el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm verdict' }),
      verdictLines(row),
      el('p', { class: 'sub', text: 'Token rate is a snapshot description, not a launch prediction. The scenario shares are stated assumptions, not forecasts.' })
    );
    dialog.appendChild(el('div', { class: 'detail-cols' }, impliedSection, verdictSection));
    if (row.pricing) {
      var pricing = row.pricing;
      var scope = peerScope(row);
      var peerList = (pricing.peers || []).map(function (peer) {
        return el('li', null, peer.name + ' — ' + fmtUsd(peer.tvl) + ' TVL, ' + fmtUsd(peer.market_cap) + ' market cap');
      });
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: 'Valuation range' }),
        el('p', { class: 'sub', text: 'Peer range ' + fmtUsd(pricing.low) + '–' + fmtUsd(pricing.high) + (scope ? ' (' + scope.label + ', ' + scope.n + ' live protocols)' : '') + '. The ' + peerList.length + ' below are the nearest by TVL.' }),
        el('ul', { class: 'peers' }, peerList)
      ));
    }
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var part = splitStep(s);
        return el('li', null,
          el('b', { text: part.action }),
          el('span', { class: 'sub', text: 'Cost ' + part.cost + ' · Time ' + part.time })
        );
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(coverageStrip());
    shell.appendChild(validationStrip());
    shell.appendChild(lede());
    var lead = leadSection();
    if (lead) shell.appendChild(lead);
    var best = bestValueCard();
    if (best) shell.appendChild(best);
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'live' ? liveTable() : state.tab === 'value' ? valueTable() : boardTable());
    if (state.tab !== 'live') shell.appendChild(modelPanel());
    shell.appendChild(el('footer', { class: 'foot' },
      el('p', { text: 'Source: ' + DATA.source + '. Snapshot date ' + DATA.as_of + '; the data is frozen. Implied value is this entry\u2019s own claim from the snapshot figures — not a price, not investment advice, and not a prediction of a token launch.' })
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
