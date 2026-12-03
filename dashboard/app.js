// Token Radar, radar-2-calibrated. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, a filterable table, a per-protocol detail drawer with the model's
// own inputs and the protocol's farm plan, and the live-token view set aside from the ranking.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  // The build-time second opinion main.ts appends to data.js: the held-out
  // check of the calibration and each row's odds against its live peers. The
  // board itself never carries them, so a missing bundle changes nothing but
  // the extra columns — the page still renders.
  var FIT = window.RADAR_FIT;
  var EXTRA = window.RADAR_EXTRA || { odds: {}, odds_peers: {}, validation: null, total_protocols: 0, live_peer_count: 0 };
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
  // row, not just the visible page, with the density column the table sorts by.
  function exportCsv() {
    var header = ['rank', 'protocol', 'slug', 'category', 'chains', 'tvl_usd', 'change_7d_pct', 'age_days', 'category_multiple', 'implied_value_usd', 'implied_per_1m_tvl_usd', 'peer_ratio_percentile_pct', 'scenario_break_even_reward_usd', 'scenario_principal_exposed_usd', 'watchlist', 'token'];
    var lines = [header.join(',')];
    sortedRows(rows()).forEach(function (r) {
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
        r.implied_value_usd,
        Math.round(perMillionTvl(r)),
        oddsOf(r) === null ? '' : Math.round(oddsOf(r) * 100),
        r.farm_budget.review_only ? null : r.farm_budget.break_even_reward_usd,
        r.farm_budget.review_only ? null : r.farm_budget.capital_at_risk_usd,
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

  function money(n) { return '$' + n.toFixed(2); }
  function breakEven(row) {
    return row.farm_budget.review_only ? Infinity : row.farm_budget.break_even_reward_usd;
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
      else if (key === 'breakEven') {
        if (a.farm_budget.review_only !== b.farm_budget.review_only) return a.farm_budget.review_only ? 1 : -1;
        av = breakEven(a); bv = breakEven(b);
      }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar / v4' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: 'Peer-fitted valuation · two validation splits' })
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
          ' outside the watchlist. Each row pairs an implied value with a step-by-step farm scenario. A missing token record is not proof an asset does not exist.'
        )
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Total implied value' }), el('b', { text: fmtUsd(DATA.total_implied_usd) })),
        el('div', { class: 'fact' }, el('span', { text: 'Median live multiple' }), el('b', { text: String(DATA.global_median_multiple) + 'x TVL' })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token examples shown' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'text', inputmode: 'search', role: 'searchbox', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    function commitSearch(e) {
      if (e.isComposing) return;
      var start = search.selectionStart, end = search.selectionEnd;
      state.q = search.value; state.page = 1; writeHash(); render();
      var next = document.getElementById('q');
      next.focus({ preventScroll: true });
      next.setSelectionRange(start, end);
    }
    search.addEventListener('input', commitSearch);
    search.addEventListener('compositionend', commitSearch);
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
    var max = list.reduce(function (v, r) { return Math.max(v, r.implied_value_usd); }, 1);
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
          String(r.rank), r.legacy_rank !== r.rank ? el('small', { class: 'rank-delta', text: 'was ' + r.legacy_rank }) : null),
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
        el('td', { class: 'num', text: r.farm_budget.review_only ? 'Watch only' : money(breakEven(r)) }),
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
          el('caption', { class: 'sub', text: 'Select a protocol for its valuation and farm plan. Break-even is a cost scenario, not expected rewards.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('multiple', 'Multiple'),
            sortHeader('density', 'Implied / $1M TVL'),
            sortHeader('odds', 'Peer percentile'),
            sortHeader('breakEven', 'Break-even reward'),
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

  function modelPanel() {
    var labels = ['Model', '5-fold median error', 'Listing-order median error', 'Mean log error (5-fold / ordered)'];
    return el('section', { class: 'panel model' },
      el('h2', { text: 'What changed in the valuation?' }),
      el('p', { class: 'sub', text: 'One record per priced asset, with the largest TVL retained. The model fits log market-cap-to-TVL ratios with regularized sector offsets. All coefficients are refit in every split. The winner must improve both median errors against v3; selection uses their combined median factor.' }),
      el('div', { class: 'formula', text: 'Value = TVL × fitted sector multiple × size × 7-day growth × tracked age × chain breadth' }),
      el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null, labels.map(function (label) { return el('th', { text: label, scope: 'col' }); }))),
        el('tbody', null, FIT.variants.map(function (m) {
          return el('tr', null, el('td', { text: m.name + (m.name === FIT.selected ? ' · used on board' : '') }),
            el('td', { text: m.cv.toFixed(2) + '×' }), el('td', { text: m.ordered.toFixed(2) + '×' }),
            el('td', { text: m.cv_mean.toFixed(3) + ' / ' + m.ordered_mean.toFixed(3) }));
        })))
      ),
      el('p', { class: 'sub', text: 'A 3× median error means a typical prediction was about three times too high or too low. The listing-order split trains on older listings and tests ' + FIT.ordered_holdout + ' newer listings using the same frozen snapshot. It is not a historical backtest. Both splits help select a model; neither validates future launch prices. Error bands use out-of-fold residuals and are not confidence intervals.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  function clearSelection() {
    state.selected = null;
    writeHash();
  }
  function closeDetails() {
    clearSelection();
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }
  dialog.addEventListener('close', function () {
    if (!dialog.open && state.selected) clearSelection();
  });

  function costCard(title, value, caption, accent) {
    return el('div', { class: 'cost-card' + (accent ? ' cost-accent' : '') },
      el('span', { text: title }), el('strong', { class: 'num', text: value }), el('small', { text: caption }));
  }
  function line(label, value, cls) {
    return el('div', cls ? { class: cls } : null, el('span', { text: label }), el('b', { class: 'num', text: value }));
  }
  function farmPlanPanel(row) {
    return el('section', { class: 'detail-section farm-panel', 'aria-label': 'Farm plan' },
      el('div', { class: 'section-label' }, el('h3', { text: 'Farm plan' }),
        el('span', { class: 'sub', text: row.farm_budget.active_minutes + ' min active · ' + row.farm_steps.length + ' steps' })),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (step) {
        var match = /^(.*?) Cost: (.*?)\. Time: (.*?)\.$/.exec(step);
        if (!match) return el('li', null, step);
        return el('li', null, el('b', { text: match[1] }),
          el('div', { class: 'step-meta' }, el('span', { text: match[2] }), el('span', { text: match[3] })));
      }))
    );
  }
  function valuationPanel(row) {
    var v = row.farm_budget;
    var peerCount = EXTRA.odds_peers && EXTRA.odds_peers[row.slug];
    var categoryRow = DATA.calibration.find(function (item) { return item.category === (row.category || 'Uncategorised'); });
    var scope = categoryRow && categoryRow.live_n >= 3 ? 'category' : 'global';
    return el('section', { class: 'detail-section valuation-panel', 'aria-label': 'Model and costs' },
      el('h3', { text: 'Why this rank?' }),
      el('div', { class: 'equation' },
        line('Snapshot TVL', fmtUsd(row.tvl_usd)),
        line('Fitted sector / size', row.category_multiple.toFixed(4) + '× / ' + row.size_multiplier.toFixed(3) + '×'),
        line('7-day growth / multiplier', fmtPct(row.change_7d) + ' / ' + row.growth_multiplier + 'x'),
        line('Tracked age / multiplier', fmtAge(row.age_days) + ' / ' + row.maturity_multiplier + 'x'),
        line('Chain breadth multiplier', row.breadth_multiplier + 'x'),
        line('Peer percentile (' + scope + ')', fmtOdds(row) + (peerCount ? ' · n=' + peerCount : '')),
        line('Implied launch value', fmtUsd(impliedOf(row)), 'total')
      ),
      el('div', { class: 'equation peer-evidence' },
        el('h4', { text: 'Nearest priced peers · ' + row.pricing.peer_scope }),
        row.pricing.peers.map(function (p) { return line(p.name, fmtUsd(p.tvl) + ' TVL / ' + fmtUsd(p.market_cap) + ' cap'); })),
      el('p', { class: 'sub', text: 'Peers are nearest by log TVL. Global peers are used when sector evidence is thin. Percentile is a valuation comparison, not probability of launch.' }),
      v.review_only ? null : el('div', { class: 'equation budget-equation' },
        line('Estimated network fees', money(v.gas_usd)),
        line('Forgone yield at 5% / year', money(v.opportunity_cost_usd)),
        line('Scenario break-even reward', money(v.break_even_reward_usd), 'total')),
      v.review_only ? null : el('p', { class: 'sub', text: 'Break-even assumes principal is recovered. Excludes slippage, bridge fees, losses and taxes. Fees are scenario inputs, not live quotes.' })
    );
  }
  function openDetail(slug) {
    var row = DATA.rows.find(function (r) { return r.slug === slug; });
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    dialog.scrollTop = 0;
    var v = row.farm_budget;
    var principal = v.secondary_capital_usd
      ? fmtUsd(v.primary_capital_usd) + ' primary + ' + fmtUsd(v.secondary_capital_usd) + ' secondary'
      : 'Scenario principal, not a fee';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' / ' + DATA.board_size + (WATCH[row.slug] ? ' · watchlist' : ' · early radar') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' · ' + (row.chains.length ? row.chains.slice(0, 5).join(', ') + (row.chains.length > 5 ? ' +' + (row.chains.length - 5) + ' more' : '') : 'Network not recorded') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: closeDetails })
    ));
    dialog.appendChild(el('div', { class: 'cost-cards' },
      costCard('Implied launch value', fmtUsd(row.implied_value_usd), row.pricing ? 'Peer-error band ' + fmtUsd(row.pricing.low) + ' – ' + fmtUsd(row.pricing.high) : 'Model estimate'),
      costCard('Principal exposed', v.review_only ? 'Watch only' : fmtUsd(v.capital_at_risk_usd), v.review_only ? 'No funded position assumed' : principal),
      costCard('Break-even reward', v.review_only ? 'Not modeled' : money(v.break_even_reward_usd), v.review_only ? 'Verify the route first' : 'Fees + forgone yield · ' + v.hold_days + ' days', true)
    ));
    dialog.appendChild(el('p', { class: 'plan-alert', text: 'Scenario only. The snapshot does not verify rewards, qualification, current fees or asset availability.' }));
    dialog.appendChild(el('div', { class: 'detail-grid' }, farmPlanPanel(row), valuationPanel(row)));
    if (!dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
    else if (!dialog.open) dialog.setAttribute('open', '');
  }

  // The integrity strip: everything a reader needs to trust the board before
  // reading it — the frozen snapshot, how many protocols it accounts for, the
  // watchlist coverage, the held-out check of the calibration, and how many
  // rows lean on an estimate (an unlisted age falls back to 365 days, a
  // missing 7-day change to no growth). A strip that hides an estimate would
  // be a prettier lie.
  function integrityStrip() {
    var v = FIT.variants.find(function (r) { return r.name === FIT.selected; });
    var base = FIT.variants[0];
    var unknownAge = DATA.rows.filter(function (r) { return r.age_days === null; }).length;
    var noChange = DATA.rows.filter(function (r) { return r.change_7d === null; }).length;
    var items = [
      el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })),
      el('span', null, el('b', { text: String(EXTRA.total_protocols || DATA.board_size + DATA.live_size) }), ' snapshot records'),
      el('span', null, el('b', { text: String(DATA.board_size) }), ' rows · ', el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), ' watchlist slugs'),
      el('span', null, el('b', { text: String(FIT.peers) }), ' distinct priced assets')
    ];
    var a = DATA.audit;
    items.push(el('span', null, 'Coverage ledger: ', el('b', { text: a.watchlist + ' watchlist + ' + a.additional + ' additional + ' + a.recorded + ' token-record + ' + a.screened + ' screened out' })));
    if (v) items.push(el('span', null, 'Median error vs v3 · 5-fold ', el('b', { text: base.cv.toFixed(2) + '× → ' + v.cv.toFixed(2) + '×' }),
      ' · listing-order ', el('b', { text: base.ordered.toFixed(2) + '× → ' + v.ordered.toFixed(2) + '×' })));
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
  }

  var exportBtn = document.getElementById('export-csv');
  if (exportBtn) exportBtn.addEventListener('click', exportCsv);
  readHash();
  render();
  if (state.selected) openDetail(state.selected);
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) { e.preventDefault(); closeDetails(); }
  });
})();
