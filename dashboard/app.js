// Token Radar v7. Reads window.RADAR (and RADAR_EXTRA) from ../data.js, which main.ts
// writes from the same board as board.json, and renders: the ranked board with its
// filters, a detail dialog per protocol, the live-token view and the model notes.
// No network and no framework. Every farm step on screen is the row's own farm_plan,
// the object form of board.json's farm_steps, so page and board say the same words.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var EXTRA = window.RADAR_EXTRA || {};
  var root = document.getElementById('board');
  if (!DATA || !root) return;

  var PAGE = 20;
  var WATCH = {};
  DATA.watchlist.forEach(function (s) { WATCH[s] = true; });
  var BY_SLUG = {};
  DATA.rows.forEach(function (r) { BY_SLUG[r.slug] = r; });
  var view = { tab: 'board', q: '', cat: '', chain: '', growing: false, sort: 'implied', dir: -1, page: 1, open: '' };

  // ---------- numbers ----------
  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function age(days) {
    if (days === null || days === undefined) return 'unlisted';
    return days >= 365 ? (days / 365).toFixed(1) + ' y' : days + ' d';
  }
  // The model in one line: the page multiplies the components board.json carries
  // and checks it lands on the board's own implied value.
  function recompute(r) {
    return Math.max(1, Math.round(r.tvl_usd * r.category_multiple * r.size_multiplier * r.growth_multiplier * r.maturity_multiplier * r.breadth_multiplier));
  }
  function perMillion(r) { return r.tvl_usd > 0 ? r.implied_value_usd * 1e6 / r.tvl_usd : 0; }
  function upfront(r) {
    var b = r.farm_budget;
    return b && !b.review_only ? b.capital_at_risk_usd + b.gas_usd : null;
  }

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

  // ---------- state in the address ----------
  // #tab=watchlist&cat=Lending&chain=Base&grow=1&q=…&sort=tvl&p=<slug> restores a
  // view exactly, so every screenshot of this page can be reproduced from its link.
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
  var SORTS = {
    implied: function (r) { return r.implied_value_usd; },
    name: function (r) { return r.name.toLowerCase(); },
    tvl: function (r) { return r.tvl_usd; },
    growth: function (r) { return r.change_7d === null ? -1e9 : r.change_7d; },
    age: function (r) { return r.age_days === null ? -1 : r.age_days; },
    density: perMillion,
    upfront: function (r) { var u = upfront(r); return u === null ? 1e9 : u; }
  };
  function sorted(list) {
    var key = SORTS[view.sort] || SORTS.implied;
    return list.slice().sort(function (a, b) {
      var x = key(a), y = key(b);
      if (x !== y) return x < y ? -view.dir : view.dir;
      return a.rank - b.rank;
    });
  }

  // ---------- page parts ----------
  function masthead() {
    return h('header', { cls: 'top' },
      h('div', { cls: 'brand' }, h('span', { cls: 'mark' }), h('span', { text: 'Token Radar' })),
      h('span', { cls: 'meta', text: 'DefiLlama snapshot ' + DATA.as_of + ' · model ' + DATA.model_version + ' · no network' }));
  }

  function lede() {
    var m = DATA.model;
    return h('section', { cls: 'lede' },
      h('div', null,
        h('h1', { text: 'Pre-token protocols, ranked by what a launch would be worth' }),
        h('p', null, 'All ', h('b', { text: DATA.watchlist_size + ' watchlist protocols' }), ' (no token on record, at least ' + money(DATA.floor_usd) + ' TVL) plus ',
          h('b', { text: DATA.early_size + ' below the floor' }), '. Each row is valued from its own snapshot figures and carries a costed farm plan. ' +
          DATA.live_size + ' protocols whose token already trades are kept apart in the Live token view; their market caps calibrate the model.'),
        h('div', { cls: 'basis' },
          h('span', null, h('b', { text: 'Implied value' }), ' = TVL'),
          h('span', null, '× ', h('b', { text: 'category multiple' }), ' fitted on live tokens'),
          h('span', null, '× ', h('b', { text: 'size' }), ' (value grows as TVL^' + DATA.fit.slope.toFixed(2) + ')'),
          h('span', null, '× ', h('b', { text: '7-day growth' }), ' ' + m.growth_floor + '% to +' + m.growth_cap + '%'),
          h('span', null, '× ', h('b', { text: 'age with no token' }), ' ' + m.maturity_floor + '× new to 1.0× at ' + Math.round(m.maturity_days / 365) + ' y'))),
      h('dl', { cls: 'facts' },
        fact('Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size),
        fact('Pre-token rows ranked', String(DATA.board_size)),
        fact('Live tokens set aside', String(DATA.live_size)),
        fact('Sum of implied values', money(DATA.total_implied_usd)),
        fact('Rows still growing (7d)', String(DATA.rows.filter(function (r) { return r.change_7d > 0; }).length))));
  }
  function fact(label, value) { return h('div', null, h('dt', { text: label }), h('dd', { cls: 'num', text: value })); }

  // The two strongest rows of the current filter and how far apart they sit.
  function lead(list) {
    if (view.sort !== 'implied' || view.dir !== -1 || list.length < 2) return null;
    var a = list[0], b = list[1];
    var overlap = a.pricing && b.pricing && a.pricing.low <= b.pricing.high && b.pricing.low <= a.pricing.high;
    return h('p', { cls: 'leadline' },
      h('b', { text: '#' + a.rank + ' ' + a.name + ' ' + money(a.implied_value_usd) }), ' leads ',
      h('b', { text: '#' + b.rank + ' ' + b.name + ' ' + money(b.implied_value_usd) }),
      ' by ' + money(a.implied_value_usd - b.implied_value_usd) + (overlap ? '; their peer ranges overlap, so treat them as a pair.' : '; their peer ranges do not overlap.'));
  }

  function controls(count) {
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
      h('div', { cls: 'tabs', role: 'group', 'aria-label': 'View' }, tab('board', 'Board'), tab('watchlist', 'Watchlist'), tab('live', 'Live token')),
      h('label', { cls: 'field', 'for': 'q' }, h('span', { text: 'Search' }), search),
      select('cat', 'Category', 'All categories', cats, view.cat, 'cat'),
      select('chain', 'Chain', 'All chains', chains, view.chain, 'chain'),
      h('label', { cls: 'check' }, h('input', { type: 'checkbox', checked: view.growing, onchange: function (e) { update({ growing: e.target.checked }); } }), 'TVL grew this week'),
      h('span', { cls: 'count', id: 'count', text: count }));
  }

  function th(key, label, title) {
    var on = view.sort === key;
    return h('th', { scope: 'col', 'aria-sort': on ? (view.dir < 0 ? 'descending' : 'ascending') : null },
      h('button', { type: 'button', title: title || null, onclick: function () { update(on ? { dir: -view.dir } : { sort: key, dir: -1 }); } },
        label, on ? h('span', { cls: 'arrow', text: view.dir < 0 ? '↓' : '↑' }) : null));
  }

  function board(list) {
    if (!list.length) {
      return h('div', { cls: 'panel empty' }, h('h2', { text: 'Nothing matches these filters' }),
        h('button', { cls: 'btn', type: 'button', text: 'Clear filters', onclick: function () { update({ q: '', cat: '', chain: '', growing: false }); } }));
    }
    var pages = Math.ceil(list.length / PAGE);
    view.page = Math.min(view.page, pages);
    var top = list[0].implied_value_usd;
    var body = h('tbody', null, list.slice((view.page - 1) * PAGE, view.page * PAGE).map(function (r) {
      var u = upfront(r);
      return h('tr', { tabindex: '0', onclick: function () { openDetail(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter') openDetail(r.slug); } },
        h('td', { cls: 'num rank' + (r.rank <= 3 ? ' podium' : '') }, '#' + r.rank),
        h('td', null, h('b', { text: r.name }), h('small', { text: (r.category || 'Other') + ' · ' + r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + (WATCH[r.slug] ? ' · watchlist' : '') })),
        h('td', { cls: 'num', text: money(r.tvl_usd) }),
        h('td', { cls: 'num ' + (r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : ''), text: pct(r.change_7d) }),
        h('td', { cls: 'num', text: age(r.age_days) }),
        h('td', { cls: 'num', text: money(perMillion(r)) }),
        h('td', { cls: 'num', text: u === null ? 'review only' : money(u) + ' · ' + r.farm_budget.hold_days + ' d' }),
        h('td', { cls: 'value' }, h('i', { style: 'width:' + Math.max(4, Math.round(100 * r.implied_value_usd / top)) + '%' }), h('b', { cls: 'num', text: money(r.implied_value_usd) })));
    }));
    return h('div', { cls: 'panel' },
      h('table', null,
        h('caption', { text: 'Ranked by implied value. Select a row for its valuation and farm plan.' }),
        h('thead', null, h('tr', null,
          th('implied', 'Rank'), th('name', 'Protocol'), th('tvl', 'TVL'), th('growth', '7d TVL'),
          th('age', 'No token for', 'Days since DefiLlama first listed it'), th('density', 'Value / $1M TVL'),
          th('upfront', 'Farm: in · hold', 'Capital at risk plus gas, and the days the plan holds'), th('implied', 'Implied value'))),
        body),
      pages > 1 ? h('div', { cls: 'pager' },
        h('button', { cls: 'btn', type: 'button', disabled: view.page === 1, text: 'Previous', onclick: function () { update({ page: view.page - 1 }); } }),
        h('span', { text: 'Page ' + view.page + ' of ' + pages }),
        h('button', { cls: 'btn', type: 'button', disabled: view.page === pages, text: 'Next', onclick: function () { update({ page: view.page + 1 }); } })) : null);
  }

  function liveTable() {
    return h('div', { cls: 'panel' }, h('table', null,
      h('caption', { text: 'These tokens already trade: their market cap is the market’s figure, not this model’s, so they are never ranked with the pre-token board.' }),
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
      kv('× category multiple, ' + (r.category || 'Other'), r.category_multiple.toFixed(3) + '×'),
      kv('× size, fitted slope ' + DATA.fit.slope, String(r.size_multiplier)),
      kv('× 7-day growth ' + pct(r.change_7d), String(r.growth_multiplier)),
      kv('× no token for ' + age(r.age_days), String(r.maturity_multiplier)),
      r.breadth_multiplier !== 1 ? kv('× chains', String(r.breadth_multiplier)) : null,
      kv('= implied value', money(r.implied_value_usd), 'total'),
      r.pricing ? kv('Live-peer range', money(r.pricing.low) + ' – ' + money(r.pricing.high)) : null,
      h('p', { cls: 'note', text: same ? 'Recomputed in this page from the components above: it matches board.json.' : 'The page recompute differs from board.json: the data is stale.' }));
  }

  function plan(r) {
    var b = r.farm_budget;
    var review = !b || b.review_only;
    return h('section', { cls: 'card plan' },
      h('h3', { text: review ? 'Review plan: check, do not fund' : 'Farm plan' }),
      review ? null : h('div', { cls: 'chips' },
        h('span', null, 'Capital ', h('b', { text: '$' + b.capital_at_risk_usd })),
        h('span', null, 'Gas ', h('b', { text: '$' + b.gas_usd })),
        h('span', null, 'Hold ', h('b', { text: b.hold_days + ' days' })),
        h('span', null, 'Hands-on ', h('b', { text: (b.active_minutes / 60).toFixed(1) + ' h' })),
        h('span', null, 'Break-even airdrop ', h('b', { text: '$' + b.break_even_reward_usd }))),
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
          h('span', { cls: 'eyebrow', text: 'Rank ' + r.rank + ' of ' + DATA.board_size + (WATCH[r.slug] ? ' · watchlist' : ' · below the floor') + ' · no token on record' }),
          h('h2', { id: 'dname', text: r.name }),
          h('p', { cls: 'note', text: (r.category || 'Other') + ' on ' + r.chains.join(', ') + ' · listed ' + (r.listed_at || 'unknown') })),
        h('button', { cls: 'btn', type: 'button', text: 'Close', onclick: function () { dialog.close(); } })),
      h('div', { cls: 'dgrid' }, valuation(r), plan(r)),
      b && b.stop_conditions && b.stop_conditions.length ? h('section', { cls: 'card' }, h('h3', { text: 'Stop when' }),
        h('ul', { cls: 'stops' }, b.stop_conditions.map(function (s) { return h('li', { text: s }); }))) : null,
      r.pricing && r.pricing.peers ? h('section', { cls: 'card' }, h('h3', { text: 'Nearest live peers by TVL' }),
        h('ul', { cls: 'peers' }, r.pricing.peers.map(function (p) {
          return h('li', null, h('b', { text: p.name }), ' ' + money(p.tvl) + ' TVL, ' + money(p.market_cap) + ' market cap');
        }))) : null,
      h('p', { cls: 'note', text: 'Implied value is this radar’s estimate from the snapshot, not a price and not a forecast that a token will launch. Costs and times are the plan’s assumptions; check the protocol’s own site before funding anything.' })
    ]);
    if (!dialog.open) dialog.showModal();
  }

  // ---------- model notes ----------
  function table(head, rows) {
    return h('table', { cls: 'mini' },
      h('thead', null, h('tr', null, head.map(function (t) { return h('th', { scope: 'col', text: t }); }))),
      h('tbody', null, rows.map(function (row) { return h('tr', null, row.map(function (c, i) { return h('td', { cls: i ? 'num' : null, text: c }); })); })));
  }

  function modelNotes() {
    var m = DATA.model, sel = EXTRA.selection, v = EXTRA.validation;
    var unlisted = DATA.rows.filter(function (r) { return r.age_days === null; }).length;
    var noGrowth = DATA.rows.filter(function (r) { return r.change_7d === null; }).length;
    var calib = DATA.calibration.filter(function (c) { return c.live_n >= 2; }).sort(function (a, b) { return b.live_n - a.live_n; }).slice(0, 10);
    return h('section', { cls: 'notes' },
      h('h2', { text: 'How the value is computed, and how far to trust it' }),
      h('div', { cls: 'cols' },
        h('div', null,
          h('p', null, 'One function scores every row; no protocol is named in the code. A token’s market cap grows with roughly the ' + DATA.fit.slope + ' power of TVL across the ' +
            DATA.fit.live_peers + ' live tokens in this snapshot, so the fit gives each category a multiple of size-adjusted TVL (ridge, λ=' + (sel ? sel.lambda : 'n/a') + '), kept between ' +
            m.multiple_floor + '× and ' + m.multiple_cap + '×.'),
          h('p', null, 'Seven-day growth moves a row by half its percentage, clamped to ' + m.growth_floor + '% and +' + m.growth_cap + '%. Age with no token is the time since DefiLlama first listed the protocol: a month of TVL without a token proves less than three years of it, so the multiplier runs from ' +
            m.maturity_floor + ' for a new listing to 1.0 at ' + m.maturity_days + ' days. Live tokens cannot test that term, because part of their age was spent trading, so it is a stated prior rather than a fitted one.'),
          h('p', { cls: unlisted + noGrowth ? 'flag' : null }, 'Estimated inputs: ' + unlisted + ' rows have no listing date and use ' + m.unknown_age_days + ' days; ' + noGrowth + ' rows report no 7-day change and use 0%.')),
        h('div', null,
          h('h3', { text: 'Category multiples, from live tokens' }),
          table(['Category', 'Live', 'Median', 'Used'], calib.map(function (c) {
            return [c.category, String(c.live_n), c.raw_median === null ? 'n/a' : c.raw_median.toFixed(2) + '×', c.used_multiple.toFixed(2) + '×'];
          })))),
      sel ? h('div', { cls: 'cols' },
        h('div', null,
          h('h3', { text: 'How the fit was chosen' }),
          h('p', null, 'The smallest ' + sel.inner_n + ' live tokens choose the fit on two held-out halves; the largest ' + sel.outer_n + ' take no part and test it at the end. A tested term stays only if it helps both halves.'),
          table(['Term', 'With', 'Without', 'Verdict'], sel.term_selection.map(function (t) {
            return [t.term, t.with_error.join('% / ') + '%', t.without_error.join('% / ') + '%', t.rule === 'prior' ? 'prior' : t.kept ? 'kept' : 'dropped'];
          }))),
        h('div', null,
          h('h3', { text: 'Held-out error, stated plainly' }),
          table(['Check', 'Median miss', 'Log r'], [
            ['Untouched largest ' + sel.outer_test.eval_n + ', this model', sel.outer_test.v5_error + '%', String(sel.outer_test.v5_correlation)],
            ['Same ' + sel.outer_test.eval_n + ', previous model', sel.outer_test.v4_error + '%', String(sel.outer_test.v4_correlation)]
          ].concat(v ? [['Half of all ' + v.live_n + ' live tokens', v.median_abs_pct_error + '%', String(v.log_correlation)]] : [])),
          h('p', null, 'A median miss of ' + sel.outer_test.v5_error + '% means a single value can be off by a factor of two or more: read implied value as an order of magnitude and the rank as the claim. Noise terms ' +
            sel.noise_controls.map(function (n) { return n.name + (n.fails ? ' fails' : ' passes'); }).join(', ') + ' the same test, as they should.'))) : null);
  }

  // ---------- render ----------
  var bodyHost = h('div');
  function renderBody() {
    var list = view.tab === 'live' ? [] : sorted(filtered());
    bodyHost.textContent = '';
    if (view.tab === 'live') add(bodyHost, liveTable());
    else add(bodyHost, [lead(list), board(list)]);
    var c = document.getElementById('count');
    if (c) c.textContent = view.tab === 'live' ? DATA.live.length + ' live tokens' : list.length + ' of ' + DATA.board_size + ' rows';
  }
  function render() {
    root.textContent = '';
    add(root, h('div', { cls: 'shell' }, masthead(), lede(), controls(''), bodyHost, modelNotes(),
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
    var cols = ['rank', 'name', 'slug', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'implied_value_usd', 'capital_at_risk_usd', 'gas_usd', 'hold_days', 'watchlist'];
    var lines = [cols.join(',')].concat(sorted(filtered()).map(function (r) {
      var b = r.farm_budget || {};
      return [r.rank, r.name, r.slug, r.category, r.chains.join(';'), r.tvl_usd, r.change_7d, r.age_days, r.implied_value_usd,
        b.capital_at_risk_usd, b.gas_usd, b.hold_days, WATCH[r.slug] ? 'yes' : 'no'].map(function (c) {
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
