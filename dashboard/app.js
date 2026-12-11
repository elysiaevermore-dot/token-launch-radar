// Token Radar v8. Reads window.RADAR and window.EVIDENCE from ../data.js, which main.ts writes
// from the same run as board.json, and renders: the evidence strip (factor tests, held-out
// accuracy, integrity), the ranked board with its filters, a detail dialog per protocol, the
// live-token view and the method notes. No network and no framework. Every farm step on screen
// is the row's own farm_plan, the object form of board.json's farm_steps.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var EV = window.EVIDENCE;
  var root = document.getElementById('board');
  if (!DATA || !EV || !root) return;

  var PAGE = 15;
  var WATCH = {};
  DATA.watchlist.forEach(function (s) { WATCH[s] = true; });
  var BY_SLUG = {};
  DATA.rows.forEach(function (r) { BY_SLUG[r.slug] = r; });
  var view = { tab: 'board', q: '', cat: '', chain: '', growing: false, sort: 'implied', dir: -1, page: 1, open: '' };
  var NAMES = { size: 'TVL size', growth: '7-day growth', age: 'Age with no token', category: 'Category multiple', chains: 'Chain count' };

  // ---------- numbers ----------
  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n), s = n < 0 ? '-' : '';
    if (a >= 1e9) return s + '$' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return s + '$' + (a / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return s + '$' + Math.round(a / 1e3) + 'K';
    if (a < 100 && a !== Math.round(a)) return s + '$' + a.toFixed(2);
    return s + '$' + Math.round(a);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function signed(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(3); }
  function age(days) {
    if (days === null || days === undefined) return 'no date';
    return days >= 365 ? (days / 365).toFixed(1) + ' y' : days + ' d';
  }
  // The model in one line: the page multiplies the components board.json carries and
  // checks that it lands on the board's own implied value.
  function recompute(r) {
    return Math.max(1, Math.round(r.tvl_usd * r.base_multiple * r.size_multiplier * r.growth_multiplier * r.maturity_multiplier));
  }
  function rankSpan(r) { return r.rank_low === r.rank_high ? '#' + r.rank : '#' + r.rank_low + '–' + r.rank_high; }

  // ---------- dom ----------
  function h(tag, props) {
    var node = document.createElement(tag);
    for (var k in props || {}) {
      var v = props[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'text') node.textContent = v;
      else if (k === 'cls') node.className = v;
      else if (k.indexOf('on') === 0) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) add(node, arguments[i]);
    return node;
  }
  function add(node, kid) {
    if (kid === null || kid === undefined || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(function (k) { add(node, k); });
    else node.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  }
  function kv(label, value, cls) {
    return h('div', { cls: 'kv' + (cls ? ' ' + cls : '') }, h('span', { text: label }), h('b', { cls: 'num', text: value }));
  }
  function table(head, rows, cls) {
    return h('table', { cls: 'mini' + (cls ? ' ' + cls : '') },
      h('thead', null, h('tr', null, head.map(function (t) { return h('th', { scope: 'col', text: t }); }))),
      h('tbody', null, rows));
  }

  // ---------- state in the address ----------
  // #tab=watchlist&cat=Lending&chain=Base&grow=1&q=…&sort=tvl&p=<slug> restores a view exactly,
  // so every screenshot of this page can be reproduced from its link.
  function readHash() {
    var p = new URLSearchParams(location.hash.slice(1));
    view.tab = p.get('tab') || 'board';
    view.q = p.get('q') || '';
    view.cat = p.get('cat') || '';
    view.chain = p.get('chain') || '';
    view.growing = p.get('grow') === '1';
    view.sort = p.get('sort') || 'implied';
    view.dir = p.get('dir') === 'up' ? 1 : -1;
    view.open = p.get('p') || '';
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (view.tab !== 'board') p.set('tab', view.tab);
    if (view.q) p.set('q', view.q);
    if (view.cat) p.set('cat', view.cat);
    if (view.chain) p.set('chain', view.chain);
    if (view.growing) p.set('grow', '1');
    if (view.sort !== 'implied') p.set('sort', view.sort);
    if (view.dir === 1) p.set('dir', 'up');
    if (view.open) p.set('p', view.open);
    var s = p.toString();
    history.replaceState(null, '', s ? '#' + s : location.pathname + location.search);
  }
  function update(change) {
    for (var k in change) view[k] = change[k];
    if (!('page' in change)) view.page = 1;
    writeHash();
    render();
  }

  // ---------- which rows ----------
  function filtered() {
    var q = view.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (view.tab === 'watchlist' && !WATCH[r.slug]) return false;
      if (view.cat && (r.category || 'Other') !== view.cat) return false;
      if (view.chain && r.chains.indexOf(view.chain) < 0) return false;
      if (view.growing && !(r.change_7d > 0)) return false;
      return !q || (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) >= 0;
    });
  }
  function hourly(r) { return r.farm_budget.review_only ? -1e9 : r.farm_budget.net_per_hour_usd; }
  var SORTS = {
    implied: function (r) { return r.implied_value_usd; },
    name: function (r) { return r.name.toLowerCase(); },
    tvl: function (r) { return r.tvl_usd; },
    growth: function (r) { return r.change_7d === null ? -1e9 : r.change_7d; },
    age: function (r) { return r.age_days === null ? -1 : r.age_days; },
    hourly: hourly,
    from: function (r) { var m = r.farm_budget.min_capital_usd; return m === null ? -1e12 : -m; },
    moved: function (r) { return r.legacy_rank - r.rank; }
  };
  function sorted(list) {
    var key = SORTS[view.sort] || SORTS.implied;
    return list.slice().sort(function (a, b) {
      var x = key(a), y = key(b);
      if (x !== y) return x < y ? -view.dir : view.dir;
      return a.rank - b.rank;
    });
  }

  // ---------- the evidence, first ----------
  function masthead() {
    return h('header', { cls: 'top' },
      h('div', { cls: 'brand' }, h('span', { cls: 'mark' }), h('span', { text: 'Token Radar v8' })),
      h('span', { cls: 'meta', text: 'DefiLlama snapshot ' + DATA.as_of + ' · model ' + DATA.model_version + ' · computed offline from the snapshot alone' }));
  }

  function evidence() {
    var m = EV.models[0], alone = EV.models[1], v7 = EV.models[2], L = EV.ledger;
    var funded = DATA.rows.filter(function (r) { return !r.farm_budget.review_only; });
    var worth = funded.filter(function (r) { return r.farm_budget.verdict === 'worth doing'; }).length;
    var passed = EV.factors.filter(function (f) { return f.passed; }).map(function (f) { return NAMES[f.factor]; });
    var factorRows = EV.factors.map(function (f) {
      var c = f.cv[1];
      return h('tr', null,
        h('td', { text: NAMES[f.factor] }),
        h('td', { cls: 'num ' + (c.lo > 0 ? 'up' : 'down') }, signed(c.delta) + ' ', h('small', { text: '[' + signed(c.lo) + ', ' + signed(c.hi) + ']' })),
        h('td', { cls: 'num ' + (f.time.delta > 0 ? 'up' : 'down'), text: signed(f.time.delta) }),
        h('td', { cls: f.passed ? 'pass' : f.status.indexOf('kept') === 0 ? 'warn' : 'fail', text: f.passed ? 'pass · kept' : f.status.indexOf('kept') === 0 ? 'fail · kept: bounty names it' : 'fail · dropped' }));
    });
    factorRows.push(h('tr', { cls: 'control' }, h('td', { text: 'Noise (slug hash)' }),
      h('td', { cls: 'num', text: signed(-EV.noise.delta) }), h('td', { cls: 'num', text: '—' }),
      h('td', { cls: EV.noise.passed ? 'pass' : 'fail', text: EV.noise.passed ? 'no help, as it must' : 'HELPS: test broken' })));
    var excluded = L.buckets.filter(function (b) { return b.label.indexOf('left off') > 0; });
    var shown = L.buckets.filter(function (b) { return b.label.indexOf('left off') < 0; }).map(function (b) { return b.n + ' ' + b.label; });
    shown.push(excluded.reduce(function (s, b) { return s + b.n; }, 0) + ' no token, left off by the watchlist rule');
    return h('section', { cls: 'evidence', 'aria-label': 'Evidence' },
      h('h1', { text: (passed.length ? passed.join(' and ') + (passed.length === 1 ? ' is the only factor that passed' : ' passed') : 'No factor passed') + ' the held-out test. ' + DATA.board_size + ' pre-token protocols ranked, typical miss ' + m.typical_miss + '×; ' + worth + ' of ' + funded.length + ' farm plans beat T-bills at their size.' }),
      h('div', { cls: 'ev-grid' },
        h('div', { cls: 'ev-card' },
          h('h3', { text: 'Factor tests on ' + EV.live_n + ' live tokens the fit never saw' }),
          table(['Factor', 'If dropped, ' + EV.folds.replace(' repeats', '') + ' (90% CI)', 'Date split', 'Verdict'], factorRows, 'ev-table'),
          h('p', { cls: 'note', text: 'Positive = the factor helps (log10 miss; 0.3 = 2×). Pass: interval above 0 at λ = 1, 3, 10 and the date split (' + EV.time_fit_n + ' listed pre-2024 fit, ' + EV.time_test_n + ' since test) agrees.' })),
        h('div', { cls: 'ev-card' },
          h('h3', { text: 'Held-out accuracy, same folds' }),
          kv('v8: size + growth + age', m.typical_miss + '× · ' + m.within_3x_pct + '% within 3×', 'total'),
          kv('TVL size alone', alone.typical_miss + '× · ' + alone.within_3x_pct + '% within 3×'),
          kv('v7’s factors, with category', v7.typical_miss + '× · ' + v7.within_3x_pct + '% within 3×'),
          h('p', { cls: 'note flag', text: 'Growth and age stay because the value model must use them; held out, they do slightly worse than size alone.' })),
        h('div', { cls: 'ev-card' },
          h('h3', { text: 'Integrity: every protocol accounted for' }),
          L.checks.slice(0, 3).map(function (c) { return kv((c.pass ? '✓ ' : '✗ ') + c.name, c.detail, c.pass ? 'ok' : 'bad'); }),
          h('p', { cls: 'note', text: shown.join(' · ') + '.' }))));
  }

  // ---------- controls and board ----------
  function controls() {
    var cats = {}, chains = {};
    DATA.rows.forEach(function (r) { cats[r.category || 'Other'] = 1; r.chains.forEach(function (c) { chains[c] = 1; }); });
    function select(id, label, all, values, current, key) {
      return h('label', { cls: 'field', 'for': id }, h('span', { text: label }),
        h('select', { id: id, onchange: function (e) { var c = {}; c[key] = e.target.value; update(c); } },
          h('option', { value: '', text: all }),
          Object.keys(values).sort().map(function (v) { return h('option', { value: v, text: v, selected: v === current }); })));
    }
    function tab(id, label) {
      return h('button', { type: 'button', 'aria-pressed': String(view.tab === id), text: label, onclick: function () { update({ tab: id }); } });
    }
    var search = h('input', { id: 'q', type: 'search', value: view.q, placeholder: 'Name, category or chain',
      oninput: function (e) { view.q = e.target.value; view.page = 1; writeHash(); renderBody(); } });
    return h('div', { cls: 'controls' },
      h('div', { cls: 'tabs', role: 'group', 'aria-label': 'View' }, tab('board', 'Board · ' + DATA.board_size), tab('watchlist', 'Watchlist · ' + DATA.watchlist_size), tab('live', 'Token trades · ' + DATA.live_size)),
      h('label', { cls: 'field', 'for': 'q' }, h('span', { text: 'Search' }), search),
      select('cat', 'Category', 'All categories', cats, view.cat, 'cat'),
      select('chain', 'Chain', 'All chains', chains, view.chain, 'chain'),
      h('label', { cls: 'check' }, h('input', { type: 'checkbox', checked: view.growing, onchange: function (e) { update({ growing: e.target.checked }); } }), 'TVL grew this week'),
      h('span', { cls: 'count', id: 'count' }));
  }

  function th(key, label, title) {
    var on = view.sort === key;
    return h('th', { scope: 'col', 'aria-sort': on ? (view.dir < 0 ? 'descending' : 'ascending') : null },
      h('button', { type: 'button', title: title || null, onclick: function () { update(on ? { dir: -view.dir } : { sort: key, dir: -1 }); } },
        label, on ? h('span', { cls: 'arrow', text: view.dir < 0 ? '↓' : '↑' }) : null));
  }

  function farmCell(r) {
    var b = r.farm_budget;
    if (b.review_only) return h('td', { cls: 'num soft', text: 'check only' });
    return h('td', { cls: 'num' }, h('b', { cls: b.net_per_hour_usd > 0 ? 'up' : 'down', text: money(b.net_per_hour_usd) + '/h' }),
      h('small', { text: b.verdict === 'worth doing' ? 'beats T-bills' : 'not worth doing' }));
  }

  function board(list) {
    if (!list.length) {
      return h('div', { cls: 'panel empty' }, h('h2', { text: 'Nothing matches these filters' }),
        h('button', { cls: 'btn', type: 'button', text: 'Clear filters', onclick: function () { update({ q: '', cat: '', chain: '', growing: false }); } }));
    }
    var pages = Math.ceil(list.length / PAGE);
    view.page = Math.min(view.page, pages);
    var top = list.reduce(function (a, r) { return Math.max(a, r.implied_value_usd); }, 1);
    var body = h('tbody', null, list.slice((view.page - 1) * PAGE, view.page * PAGE).map(function (r) {
      var moved = r.legacy_rank - r.rank, from = r.farm_budget.min_capital_usd;
      return h('tr', { tabindex: '0', onclick: function () { openDetail(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter') openDetail(r.slug); } },
        h('td', { cls: 'num rank' + (r.rank <= 3 ? ' podium' : '') }, '#' + r.rank, h('small', { text: r.rank_low === r.rank_high ? '±0' : rankSpan(r) })),
        h('td', null, h('b', { text: r.name }), h('small', { text: (r.category || 'Other') + ' · ' + r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + (WATCH[r.slug] ? ' · watchlist' : '') })),
        h('td', { cls: 'num', text: money(r.tvl_usd) }),
        h('td', { cls: 'num ' + (r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : ''), text: pct(r.change_7d) }),
        h('td', { cls: 'num', text: age(r.age_days) }),
        h('td', { cls: 'num soft', text: moved === 0 ? '=' : (moved > 0 ? '▲' : '▼') + Math.abs(moved) }),
        farmCell(r),
        h('td', { cls: 'num soft', text: r.farm_budget.review_only ? '—' : from === null ? 'never' : money(from) }),
        h('td', { cls: 'value' }, h('i', { style: 'width:' + Math.max(4, Math.round(100 * r.implied_value_usd / top)) + '%' }), h('b', { cls: 'num', text: money(r.implied_value_usd) })));
    }));
    return h('div', { cls: 'panel' },
      h('table', null,
        h('caption', { text: 'Ranked by implied value. Under each rank: its 5–95% span over 1,000 bootstrap refits. Select a row for its valuation and farm plan.' }),
        h('thead', null, h('tr', null,
          th('implied', 'Rank'), th('name', 'Protocol'), th('tvl', 'TVL'), th('growth', '7d TVL'),
          th('age', 'No token for', 'Days since DefiLlama first listed it'), th('moved', 'vs v7'),
          th('hourly', 'Farm net / hour', 'Expected reward minus gas and T-bill interest, per hands-on hour, at the plan’s capital'),
          th('from', 'Beats T-bills from', 'The capital at which the expected reward first beats gas plus T-bill interest'),
          th('implied', 'Implied value'))),
        body),
      pages > 1 ? h('div', { cls: 'pager' },
        h('button', { cls: 'btn', type: 'button', disabled: view.page === 1, text: 'Previous', onclick: function () { update({ page: view.page - 1 }); } }),
        h('span', { text: 'Page ' + view.page + ' of ' + pages }),
        h('button', { cls: 'btn', type: 'button', disabled: view.page === pages, text: 'Next', onclick: function () { update({ page: view.page + 1 }); } })) : null);
  }

  function liveTable() {
    return h('div', { cls: 'panel' }, h('table', null,
      h('caption', { text: 'These tokens already trade: their market cap is the market’s figure, not this model’s, so they are never ranked. The ' + DATA.fit.live_peers + ' with a market cap are what the value line is fitted on.' }),
      h('thead', null, h('tr', null, ['Protocol', 'TVL', '7d TVL', 'Market cap', 'Market cap / TVL'].map(function (t) { return h('th', { scope: 'col', text: t }); }))),
      h('tbody', null, DATA.live.map(function (r) {
        return h('tr', null,
          h('td', null, h('b', { text: r.name }), h('small', { text: (r.category || 'Other') + ' · token trades' })),
          h('td', { cls: 'num', text: money(r.tvl_usd) }),
          h('td', { cls: 'num', text: pct(r.change_7d) }),
          h('td', { cls: 'num', text: money(r.mcap_usd) }),
          h('td', { cls: 'num', text: r.mcap_tvl === null ? 'n/a' : r.mcap_tvl.toFixed(2) + '×' }));
      }))));
  }

  // ---------- detail ----------
  var dialog = h('dialog', { cls: 'detail', 'aria-labelledby': 'dname', onclose: function () { view.open = ''; writeHash(); } });

  function valuation(r) {
    var same = recompute(r) === r.implied_value_usd;
    return h('section', { cls: 'card' },
      h('h3', { text: 'Why ' + money(r.implied_value_usd) }),
      kv('TVL', money(r.tvl_usd)),
      kv('× base multiple, fitted on ' + DATA.fit.live_peers + ' live tokens', r.base_multiple.toFixed(4) + '×'),
      kv('× size: value grows as TVL^' + DATA.fit.slope.toFixed(2) + ' (passed)', String(r.size_multiplier)),
      kv('× 7-day growth ' + pct(r.change_7d) + ' (failed, kept)', String(r.growth_multiplier)),
      kv('× no token for ' + age(r.age_days) + ' (failed, kept)', String(r.maturity_multiplier)),
      kv('= implied value', money(r.implied_value_usd), 'total'),
      kv('Held-out band (middle half of misses)', money(r.pricing.low) + ' – ' + money(r.pricing.high)),
      kv('Rank, 5–95% over 1,000 refits', rankSpan(r)),
      kv('v7 rank', '#' + r.legacy_rank),
      h('p', { cls: 'note', text: same ? 'Recomputed in this page from the components above: it matches board.json.' : 'The page recompute differs from board.json: the data is stale.' }));
  }

  function plan(r) {
    var b = r.farm_budget;
    var review = b.review_only;
    return h('section', { cls: 'card plan' },
      h('h3', { text: review ? 'Review plan: check, do not fund' : 'Farm plan · ' + b.verdict }),
      review ? null : h('div', { cls: 'chips' },
        h('span', null, 'Capital ', h('b', { text: '$' + b.capital_at_risk_usd })),
        h('span', null, 'Gas ', h('b', { text: '$' + b.gas_usd })),
        h('span', null, 'Hold ', h('b', { text: b.hold_days + ' d' })),
        h('span', null, 'Hands-on ', h('b', { text: (b.active_minutes / 60).toFixed(1) + ' h' })),
        h('span', null, 'Reward if a drop happens ', h('b', { text: money(b.expected_reward_usd) })),
        h('span', null, 'T-bill interest forgone ', h('b', { text: money(b.opportunity_cost_usd) })),
        h('span', { cls: b.net_usd > 0 ? 'good' : 'bad' }, 'Net ', h('b', { text: money(b.net_usd) + ' · ' + money(b.net_per_hour_usd) + '/h' })),
        h('span', null, 'Beats T-bills from ', h('b', { text: b.min_capital_usd === null ? 'no size' : money(b.min_capital_usd) }))),
      h('ol', { cls: 'steps' }, r.plan.map(function (s) {
        return h('li', null, h('span', { text: s.text }), h('small', null, h('b', { text: s.cost }), ' · ', h('b', { text: s.time })));
      })));
  }

  function openDetail(slug) {
    var r = BY_SLUG[slug];
    if (!r) return;
    view.open = slug;
    writeHash();
    var b = r.farm_budget;
    dialog.textContent = '';
    add(dialog, [
      h('div', { cls: 'dhead' },
        h('div', null,
          h('span', { cls: 'eyebrow', text: 'Rank ' + r.rank + ' of ' + DATA.board_size + ' (' + rankSpan(r) + ' over refits)' + (WATCH[r.slug] ? ' · watchlist' : ' · below the floor') + ' · no token on record' }),
          h('h2', { id: 'dname', text: r.name }),
          h('p', { cls: 'note', text: (r.category || 'Other') + ' on ' + r.chains.join(', ') + ' · listed ' + (r.listed_at || 'unknown') })),
        h('button', { cls: 'btn', type: 'button', text: 'Close', onclick: function () { dialog.close(); } })),
      h('div', { cls: 'dgrid' }, valuation(r), plan(r)),
      h('div', { cls: 'dgrid' },
        b.stop_conditions.length ? h('section', { cls: 'card' }, h('h3', { text: 'Stop when' }),
          h('ul', { cls: 'stops' }, b.stop_conditions.map(function (s) { return h('li', { text: s }); }))) : null,
        h('section', { cls: 'card' }, h('h3', { text: 'Nearest live tokens by TVL' }),
          h('ul', { cls: 'peers' }, r.pricing.peers.map(function (p) {
            return h('li', null, h('b', { text: p.name }), ' ' + money(p.tvl) + ' TVL, ' + money(p.market_cap) + ' market cap');
          })))),
      h('p', { cls: 'note', text: 'Implied value is this radar’s estimate from the snapshot, not a price and not a forecast that a token will launch. The reward assumes ' + Math.round(DATA.airdrop_share * 100) + '% of the implied value goes to users pro rata and that a drop happens at all, so it is an upper bound. T-bill rate: ' + DATA.tbill_note + '.' })
    ]);
    if (!dialog.open) dialog.showModal();
  }

  // ---------- method ----------
  function method() {
    var m = DATA.model, f = DATA.fit;
    var funded = DATA.rows.filter(function (r) { return !r.farm_budget.review_only; });
    var caps = funded.map(function (r) { return r.farm_budget.capital_at_risk_usd; });
    var worth = funded.filter(function (r) { return r.farm_budget.verdict === 'worth doing'; }).length;
    var unlisted = DATA.rows.filter(function (r) { return r.age_days === null; }).length;
    var noGrowth = DATA.rows.filter(function (r) { return r.change_7d === null; }).length;
    return h('section', { cls: 'notes' },
      h('h2', { text: 'Method, and what it cannot tell you' }),
      h('div', { cls: 'cols' },
        h('div', null,
          h('p', null, 'Implied value = TVL × ' + f.base_multiple.toFixed(4) + ' × (TVL ÷ ' + money(f.reference_tvl_usd) + ')^(' + f.slope.toFixed(2) + ' − 1) × growth × age. The base and slope are a ridge fit (λ=' + f.lambda + ') of log market cap on log TVL over the ' + f.live_peers + ' live tokens, after the fixed growth and age multipliers are taken out. One function scores every row; no protocol is named in the code.'),
          h('p', null, 'Growth is half the 7-day TVL change, clamped to ' + m.growth_floor + '%…+' + m.growth_cap + '%. Age with no token runs from ' + m.maturity_floor + '× for a new listing to 1.0× at ' + m.maturity_days + ' days. A live token’s listing age includes time it has traded, so the age test can only use listing age as a stand-in.'),
          h('p', { cls: unlisted + noGrowth ? 'flag' : null }, 'Estimated inputs: ' + unlisted + ' rows have no listing date and use ' + m.unknown_age_days + ' days; ' + noGrowth + ' report no 7-day change and use 0%.')),
        h('div', null,
          h('p', null, 'Each factor is dropped in turn from the five-factor model and the held-out error compared token by token; the interval is a 2,000-draw bootstrap over the ' + EV.live_n + ' tokens. Folds and draws are seeded, so every run gives the same numbers.'),
          h('p', null, 'Left off the board, no token on record: ' + EV.ledger.buckets.filter(function (b) { return b.label.indexOf('left off') > 0; }).map(function (b) { return b.label.split(': ')[1] + ' ' + b.n; }).join(', ') + ' (the watchlist rule, applied to every protocol).'),
          h('p', null, 'Rank ranges refit the value line on 1,000 resamples of the live tokens. Growth and age are fixed, so the range is the fit’s uncertainty, not the whole model’s; the held-out band is the wider, honest one.'),
          h('p', null, 'Farm economics: reward = ' + Math.round(DATA.airdrop_share * 100) + '% of implied value × capital ÷ TVL, net of gas and T-bill interest (' + DATA.tbill_note + '). At the plans’ ' + money(Math.min.apply(null, caps)) + '–' + money(Math.max.apply(null, caps)) + ' sizes, ' + worth + ' of ' + funded.length + ' beat T-bills; the “Beats T-bills from” column says at what capital each would.'))));
  }

  // ---------- render ----------
  var bodyHost = h('div', { cls: 'bodyhost' });
  function renderBody() {
    var list = view.tab === 'live' ? [] : sorted(filtered());
    bodyHost.textContent = '';
    if (view.tab === 'live') add(bodyHost, liveTable());
    else add(bodyHost, board(list));
    var c = document.getElementById('count');
    if (c) c.textContent = view.tab === 'live' ? DATA.live.length + ' live tokens' : list.length + ' of ' + DATA.board_size + ' rows';
  }
  function render() {
    root.textContent = '';
    add(root, h('div', { cls: 'shell' }, masthead(), evidence(), controls(), bodyHost, method(),
      h('footer', { text: 'Source: ' + DATA.source + '. Frozen snapshot of ' + DATA.as_of + '. Not investment advice.' })));
    renderBody();
    root.appendChild(dialog);
    root.setAttribute('aria-busy', 'false');
    var csv = document.getElementById('export-csv');
    if (csv) csv.disabled = view.tab === 'live';
    if (view.open) openDetail(view.open);
  }

  // The filtered board, every page of it, as a CSV the reader can keep.
  function exportCsv() {
    var cols = ['rank', 'rank_low', 'rank_high', 'name', 'slug', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'implied_value_usd', 'capital_at_risk_usd', 'gas_usd', 'net_usd', 'net_per_hour_usd', 'min_capital_usd', 'verdict', 'watchlist'];
    var lines = [cols.join(',')].concat(sorted(filtered()).map(function (r) {
      var b = r.farm_budget;
      return [r.rank, r.rank_low, r.rank_high, r.name, r.slug, r.category, r.chains.join(';'), r.tvl_usd, r.change_7d, r.age_days, r.implied_value_usd,
        b.capital_at_risk_usd, b.gas_usd, b.net_usd, b.net_per_hour_usd, b.min_capital_usd, b.verdict, WATCH[r.slug] ? 'yes' : 'no'].map(function (c) {
        var s = c === null || c === undefined ? '' : String(c);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',');
    }));
    var a = h('a', { href: URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' })), download: 'token-radar.csv' });
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  var csvButton = document.getElementById('export-csv');
  if (csvButton) csvButton.addEventListener('click', exportCsv);
  window.addEventListener('hashchange', function () { readHash(); render(); });
  readHash();
  render();
})();
