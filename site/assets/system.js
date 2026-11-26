/* The system map: parts, connections and stories are data, and the wires are
   drawn from where the parts actually land, so the layout can stay in CSS. */
(function () {
  'use strict';

  var COLS = [
    { id: 'src', title: 'Outside sources' },
    { id: 'tool', title: 'Tools' },
    { id: 'agent', title: 'Trading agents' },
    { id: 'path', title: 'One path to a trade' },
    { id: 'next', title: 'After the decision' },
  ];

  var NODES = [
    { id: 'dex', col: 'src', kind: 'source', name: 'DexScreener', role: 'Prices, liquidity and volume',
      what: 'The public market feed. It supplies the list of active Solana tokens and fresh numbers for each one.',
      code: 'apps/server/src/providers/market/dexscreener.ts' },
    { id: 'helius', col: 'src', kind: 'source', name: 'Helius and Solana RPC', role: 'Wallet trades, pool swaps, token contracts',
      what: 'The window onto the blockchain. It reports what wallets traded and what a token contract allows. In live mode it also sends the transaction and confirms it landed.',
      code: 'apps/server/src/providers/blockchain/helius.ts' },
    { id: 'news', col: 'src', kind: 'source', name: 'News feeds', role: 'Solana, CoinDesk, Cointelegraph, Decrypt, The Block',
      what: 'Five public news feeds that need no key. They are always connected, so social scoring still has data when LunarCrush does not answer.',
      code: 'apps/server/src/providers/social/news-feed.ts' },
    { id: 'lunar', col: 'src', kind: 'source', name: 'LunarCrush', role: 'Social data, when your plan allows it',
      what: 'Used first when a key is present. Its public endpoints currently refuse free-tier keys, so those requests fall back to the news feeds.',
      code: 'apps/server/src/providers/social/lunarcrush.ts' },

    { id: 'market', col: 'tool', kind: 'tool', name: 'Market service', role: 'Keeps token data current',
      what: 'Finds candidates and refreshes prices for every agent. It also supplies the prices that drive stop-loss and take-profit on open positions.',
      code: 'apps/server/src/market/market-service.ts' },
    { id: 'finder', col: 'tool', kind: 'tool', name: 'Wallet finder', role: 'Picks up to 5 top wallets every 24 hours',
      what: 'Samples traders of the 30 most active tokens, scores up to 100 wallets and follows the most profitable ones that pass the quality checks. Wallets you added yourself are kept.',
      code: 'apps/server/src/agents/copy-trade/wallet-discovery.ts' },
    { id: 'checks', col: 'tool', kind: 'tool', name: 'Security checks', role: 'Contract, holders and blacklist',
      what: 'Looks for dangerous contract permissions, concentrated holders and blacklisted tokens. When the chain cannot be read, the checks count as not run.',
      code: 'apps/server/src/security/security-agent.ts' },
    { id: 'social', col: 'tool', kind: 'tool', name: 'Social agent', role: 'Turns news into a score',
      what: 'The one agent that never trades. It measures mentions, sentiment and spam, then hands that score to the four trading agents.',
      code: 'apps/server/src/agents/social.agent.ts' },
    { id: 'smart', col: 'tool', kind: 'tool', name: 'Smart money index', role: 'What rated wallets are buying',
      what: 'Built from the wallets Copy Trade has rated. Other agents use it to see whether proven wallets already hold a token.',
      code: 'apps/server/src/agents/copy-trade/smart-money-index.ts' },
    { id: 'scoring', col: 'tool', kind: 'tool', name: 'Scoring engine', role: 'Ten weighted measures, one score',
      what: 'Combines security, liquidity, momentum, volume, smart money, holder growth, social, sentiment, market cap and trader quality. Each agent sets its own weights.',
      code: 'apps/server/src/scoring/scoring-engine.ts' },

    { id: 'copy', col: 'agent', kind: 'agent', name: 'Copy Trade', role: 'Copies buys from followed wallets',
      what: 'Checks each followed wallet on a short timer. It copies fresh buys from wallets that score high enough, and watches for those wallets selling.',
      code: 'apps/server/src/agents/copy-trade/copy-trade.agent.ts' },
    { id: 'hot', col: 'agent', kind: 'agent', name: 'Hot Trade', role: 'Volume spikes and real momentum',
      what: 'Measures volume against each token\'s own baseline and refuses to chase moves that have already run.',
      code: 'apps/server/src/agents/hot-trade.agent.ts' },
    { id: 'gem', col: 'agent', kind: 'agent', name: 'Hidden Gem', role: 'Growing tokens not yet repriced',
      what: 'Looks for growing holders and volume on tokens the market has not caught up with. It also reads holder data from Helius.',
      code: 'apps/server/src/agents/hidden-gem.agent.ts' },
    { id: 'small', col: 'agent', kind: 'agent', name: 'Small Market Cap', role: 'Strictest rules, smallest budget',
      what: 'Will not trade a token whose holders it cannot see, and uses tighter security and liquidity limits than the others.',
      code: 'apps/server/src/agents/small-cap.agent.ts' },

    { id: 'signal', col: 'path', kind: 'gate', name: 'Signal engine', role: 'Records every idea and runs the checks',
      what: 'The only route from an agent\'s idea to a trade. Agents cannot execute anything themselves, and every refusal is recorded with its reason.',
      code: 'apps/server/src/signals/signal-engine.ts' },
    { id: 'gate', col: 'path', kind: 'gate', name: 'Security gate', role: 'Checks again, can refuse outright',
      what: 'Runs the security checks a second time, because time has passed since the agent liked this token.',
      code: 'apps/server/src/signals/signal-engine.ts' },
    { id: 'risk', col: 'path', kind: 'gate', name: 'Risk manager', role: 'Can refuse or shrink the trade',
      what: 'Applies limits on position size, exposure, daily loss and concentration. An oversized trade is cut down when it can be.',
      code: 'apps/server/src/risk/risk-manager.ts' },
    { id: 'portfolio', col: 'path', kind: 'gate', name: 'Portfolio', role: 'Does this budget hold the cash?',
      what: 'Each strategy spends from its own budget and cannot borrow from another.',
      code: 'apps/server/src/portfolio/portfolio-manager.ts' },
    { id: 'exec', col: 'path', kind: 'gate', name: 'Execution', role: 'Fills on paper or on chain',
      what: 'Simulates the fill in paper mode. In live mode it signs a Jupiter swap, sends it, and reports nothing as filled until the chain confirms it.',
      code: 'apps/server/src/execution/execution-service.ts' },

    { id: 'llm', col: 'next', kind: 'llm', name: 'OpenRouter LLM', role: 'Writes the trade summary, nothing else',
      what: 'Called after a buy fills. It rewrites the facts of that trade as a short summary. It has no say in any decision, and a failure changes nothing.',
      code: 'apps/server/src/providers/llm/openrouter.ts' },
    { id: 'log', col: 'next', kind: 'out', name: 'Decision log', role: 'Every trade and refusal, with reasons',
      what: 'The record of what happened and why, kept for 30 days.',
      code: 'apps/server/src/observability/decision-log.ts' },
    { id: 'console', col: 'next', kind: 'out', name: 'Your console', role: 'See it all, change settings',
      what: 'The dashboard where you watch agents, positions and decisions, and control paper or live mode.',
      code: 'apps/dashboard/src/App.tsx' },
    { id: 'positions', col: 'next', kind: 'out', name: 'Position manager', role: 'Stop-loss, take-profit, copied exits',
      what: 'Reprices open positions on its own timer using Market service data. It closes them on a stop-loss, a take-profit, or when the copied wallet sells at least half.',
      code: 'apps/server/src/positions/position-manager.ts' },
    { id: 'jupiter', col: 'next', kind: 'source', name: 'Jupiter', role: 'Live swap routes and SOL price',
      what: 'Finds the swap route and builds the transaction for live trades. It also supplies the SOL price used to value wallet trades.',
      code: 'apps/server/src/providers/dex/jupiter.ts' },
    { id: 'solana', col: 'next', kind: 'source', name: 'Solana network', role: 'Where live trades settle',
      what: 'Only live trades reach the network. Paper trades stop at Execution.',
      code: 'apps/server/src/execution/live-executor.ts' },

    { id: 'scheduler', base: true, kind: 'out', name: 'Scheduler', role: 'Starts each job on its own timer',
      what: 'Runs every agent and background job on its interval, and will not start a job that is still running.',
      code: 'apps/server/src/scheduler/scheduler.ts' },
    { id: 'settings', base: true, kind: 'out', name: 'Settings', role: 'One validated configuration',
      what: 'Every limit, weight and timer lives here. Changes made in the console take effect without a restart.',
      code: 'apps/server/src/config/config-service.ts' },
    { id: 'db', base: true, kind: 'out', name: 'Local database', role: 'SQLite on your machine',
      what: 'Stores tokens, signals, positions, trades and the decision log.',
      code: 'apps/server/src/db/schema.ts' },
    { id: 'wallet', base: true, kind: 'out', name: 'Trading wallet', role: 'Signs live trades only',
      what: 'Only live execution can use the key, and only to sign a transaction. The agents and the language model never receive it.',
      code: 'apps/server/src/wallet/wallet-service.ts' },
    { id: 'api', base: true, kind: 'out', name: 'Local server', role: 'One port for the API, console and this page',
      what: 'Serves the API and both web pages from your own machine.',
      code: 'apps/server/src/http/server.ts' },
  ];

  var AGENTS = ['copy', 'hot', 'gem', 'small'];

  var EDGES = [
    ['dex', 'market', 'data', 'prices, liquidity and volume'],
    ['helius', 'finder', 'data', 'pool swaps and wallet history'],
    ['helius', 'checks', 'data', 'token contract and holders'],
    ['helius', 'copy', 'data', 'new transactions from followed wallets', { via: [['market', 'finder']] }],
    ['news', 'social', 'data', 'headlines'],
    ['lunar', 'social', 'data', 'social metrics'],
    ['market', 'finder', 'data', 'the most active tokens'],
    ['market', 'bus', 'data', 'token data'],
    ['checks', 'bus', 'data', 'security verdict'],
    ['social', 'bus', 'data', 'social score'],
    ['smart', 'bus', 'data', 'rated wallet activity'],
    ['scoring', 'bus', 'data', 'overall score'],
    ['finder', 'copy', 'data', 'the wallets to follow'],
    ['copy', 'smart', 'data', 'rated wallets and their trades'],
    ['bus', 'copy', 'data', 'shared tools'],
    ['bus', 'hot', 'data', 'shared tools'],
    ['bus', 'gem', 'data', 'shared tools'],
    ['bus', 'small', 'data', 'shared tools'],
    ['copy', 'signal', 'trade', 'buy signal'],
    ['hot', 'signal', 'trade', 'buy signal'],
    ['gem', 'signal', 'trade', 'buy signal'],
    ['small', 'signal', 'trade', 'buy signal'],
    ['checks', 'gate', 'data', 'fresh security verdict', { via: [['copy', 'hot']] }],
    ['signal', 'gate', 'trade', 'the signal'],
    ['gate', 'risk', 'trade', 'cleared signal'],
    ['risk', 'portfolio', 'trade', 'approved size'],
    ['portfolio', 'exec', 'trade', 'funded trade'],
    ['exec', 'positions', 'trade', 'new position'],
    ['positions', 'exec', 'trade', 'sell order'],
    ['exec', 'jupiter', 'trade', 'live swap request'],
    ['jupiter', 'solana', 'trade', 'swap transaction'],
    ['copy', 'positions', 'data', 'the wallet sold', { via: [['portfolio', 'exec']] }],
    ['exec', 'llm', 'llm', 'the filled trade, as text'],
    ['llm', 'log', 'llm', 'a short summary'],
    ['exec', 'log', 'data', 'the fill and its reasons'],
    ['gate', 'log', 'reject', 'refused, with the reason'],
    ['risk', 'log', 'reject', 'refused, with the reason'],
    ['portfolio', 'log', 'reject', 'refused, with the reason'],
    ['log', 'console', 'data', 'the full record'],
  ].map(function (e) {
    return { key: e[0] + '>' + e[1], a: e[0], b: e[1], kind: e[2], label: e[3], via: (e[4] && e[4].via) || null };
  });

  var STORIES = [
    { name: 'A copied buy', steps: [
      { path: ['helius>copy'], tag: 'new buy', text: 'Every 2 minutes, Copy Trade asks Helius whether a followed wallet has traded. A fresh buy of at least $50 comes back.' },
      { path: ['market>bus', 'bus>copy'], tag: 'token data', text: 'It looks up the token\'s price, liquidity and volume.' },
      { path: ['checks>bus', 'bus>copy'], tag: 'security verdict', text: 'Security checks read the contract and holders. A dangerous token stops here.' },
      { path: ['scoring>bus', 'bus>copy'], tag: 'score', text: 'The scoring engine grades the token and the wallet being copied.' },
      { path: ['copy>signal'], tag: 'buy signal', text: 'Copy Trade raises a buy signal. It has no way to place the trade itself.' },
      { path: ['signal>gate'], tag: 'the signal', text: 'The signal engine records the idea and starts the checks.' },
      { path: ['checks>gate'], tag: 'fresh verdict', text: 'Security runs a second time, because time has passed since the agent looked.' },
      { path: ['gate>risk'], tag: 'cleared', text: 'The risk manager applies its limits and sets the size. It can cut the trade down or refuse it.' },
      { path: ['risk>portfolio'], tag: 'approved size', text: 'Portfolio confirms the Copy Trading budget holds the cash.' },
      { path: ['portfolio>exec'], tag: 'funded', text: 'Execution fills the trade: simulated in paper mode, a confirmed Jupiter swap in live mode.' },
      { path: ['exec>positions'], tag: 'new position', text: 'The position manager takes over, watching stop-loss, take-profit and the copied wallet.' },
      { path: ['exec>llm'], tag: 'filled trade', text: 'Only now is the language model called, with the facts of the finished trade.' },
      { path: ['llm>log'], tag: 'summary', text: 'Its short summary goes into the decision log. If it fails, the built-in explanation is used.' },
      { path: ['log>console'], tag: 'full record', text: 'You see the trade and every reason behind it in the console.' },
    ] },
    { name: 'A refused token', steps: [
      { path: ['helius>copy'], tag: 'new buy', text: 'A followed wallet buys a token, and Copy Trade picks it up.' },
      { path: ['copy>signal'], tag: 'buy signal', text: 'The token looks fine, so Copy Trade raises a buy signal.' },
      { path: ['signal>gate'], tag: 'the signal', text: 'The signal engine sends it to the security gate.' },
      { path: ['checks>gate'], tag: 'failed', kind: 'reject', stop: 'gate', text: 'Security runs again and this time the token fails. The trade stops here.' },
      { path: ['gate>log'], tag: 'refused', text: 'The refusal and its reason are written to the decision log.' },
      { path: ['log>console'], tag: 'full record', text: 'No money moved, the language model was never called, and you can read why.' },
    ] },
    { name: 'The daily wallet refresh', steps: [
      { path: ['dex>market'], tag: 'active tokens', text: 'Once every 24 hours, the wallet finder starts with the most active tokens on DexScreener.' },
      { path: ['market>finder'], tag: '30 tokens', text: 'Market service hands over up to 30 of them.' },
      { path: ['helius>finder'], tag: 'wallet history', text: 'Helius shows who traded those pools, then the history of up to 100 of those wallets.' },
      { node: 'finder', text: 'Each wallet needs enough closed trades, wins, recent activity and profit. Likely bots are dropped.' },
      { path: ['finder>copy'], tag: 'top wallets', text: 'Up to 5 wallets with the highest realized profit are followed. Wallets you added yourself stay.' },
    ] },
    { name: 'A position closes', steps: [
      { path: ['helius>copy'], tag: 'wallet sold', text: 'Copy Trade sees the copied wallet sell at least half of the token.' },
      { path: ['copy>positions'], tag: 'exit signal', text: 'The position manager is told, for that position only. Stop-loss and take-profit stay active too.' },
      { path: ['positions>exec'], tag: 'sell order', text: 'A sell order goes straight to Execution.' },
      { path: ['exec>log'], tag: 'closed', text: 'The sale and its reason are recorded.' },
      { path: ['log>console'], tag: 'full record', text: 'The closed position and its result appear in the console.' },
    ] },
  ];

  // ---- setup -----------------------------------------------------------------
  var $ = function (id) { return document.getElementById(id); };
  var SVG = 'http://www.w3.org/2000/svg';
  var svgEl = function (name, cls, parent) {
    var el = document.createElementNS(SVG, name);
    if (cls) el.setAttribute('class', cls);
    parent.appendChild(el);
    return el;
  };
  var map = $('smMap');
  var wires = $('smWires');
  var tag = $('smTag');
  var detail = $('smDetail');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var narrow = window.matchMedia('(max-width: 980px)');

  var byId = {};
  NODES.forEach(function (n) { byId[n.id] = n; });
  var edgeBy = {};
  EDGES.forEach(function (e) { edgeBy[e.key] = e; });

  function makeNode(n, parent) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'sm-node k-' + n.kind;
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML = '<span class="sm-name"></span><span class="sm-role"></span><span class="sm-badge" hidden></span>';
    b.children[0].textContent = n.name;
    b.children[1].textContent = n.role;
    b.addEventListener('click', function () { selected === n.id ? clearSelection() : select(n.id); });
    b.addEventListener('mouseenter', function () { hovered = n.id; applyFocus(); });
    b.addEventListener('mouseleave', function () { hovered = null; applyFocus(); });
    parent.appendChild(b);
    n.el = b;
    n.badge = b.children[2];
  }

  COLS.forEach(function (c) {
    var col = document.createElement('section');
    col.className = 'sm-col';
    var h = document.createElement('h2');
    h.textContent = c.title;
    var list = document.createElement('div');
    list.className = 'sm-col-nodes';
    col.appendChild(h);
    col.appendChild(list);
    $('smCols').appendChild(col);
    c.el = col;
    NODES.filter(function (n) { return n.col === c.id; }).forEach(function (n) { makeNode(n, list); });
  });
  NODES.filter(function (n) { return n.base; }).forEach(function (n) { makeNode(n, $('smBase')); });

  var wireLayer = svgEl('g', '', wires);
  var litLayer = svgEl('g', '', wires);
  var dotLayer = svgEl('g', '', wires);
  var busDot = svgEl('circle', 'sm-bus', dotLayer);
  busDot.setAttribute('r', 4.5);
  var head = svgEl('circle', 'sm-head-dot', dotLayer);
  head.setAttribute('r', 5.5);

  EDGES.forEach(function (e) {
    e.path = svgEl('path', 'sm-wire w-' + e.kind, wireLayer);
    e.lit = svgEl('path', 'sm-lit w-' + e.kind, litLayer);
    e.lit.style.strokeDasharray = 'none';
    if (!reduced) {
      e.dot = svgEl('circle', 'sm-dot c-' + e.kind, dotLayer);
      e.dot.setAttribute('r', 2);
    }
    e.phase = Math.random();
  });

  // ---- layout ----------------------------------------------------------------
  var mapW = 0;
  function boxOf(el, origin) {
    var r = el.getBoundingClientRect();
    return { l: r.left - origin.left, r: r.right - origin.left, t: r.top - origin.top, b: r.bottom - origin.top };
  }

  function layout() {
    if (narrow.matches) return;
    var origin = map.getBoundingClientRect();
    mapW = origin.width;
    wires.setAttribute('viewBox', '0 0 ' + origin.width + ' ' + origin.height);

    NODES.forEach(function (n) {
      if (n.el) n.box = boxOf(n.el, origin);
    });
    var toolCol = boxOf(COLS[1].el, origin);
    var agentCol = boxOf(COLS[2].el, origin);
    var firstAgent = byId.copy.box;
    var lastAgent = byId.small.box;
    var busX = (toolCol.r + agentCol.l) / 2;
    var busY = (firstAgent.t + lastAgent.b) / 2;
    var bus = { l: busX, r: busX, t: busY, b: busY, isBus: true };
    busDot.setAttribute('cx', busX);
    busDot.setAttribute('cy', busY);
    var boxFor = function (id) { return id === 'bus' ? bus : byId[id].box; };
    var colOf = function (id) { return id === 'bus' ? 'bus' : byId[id].col; };

    // Decide which side of each part every wire uses, then spread the wires
    // along that side so they do not all meet at one point.
    var sides = {};
    var addPort = function (id, side, edge, end, towardY) {
      var k = id + ':' + side;
      (sides[k] = sides[k] || []).push({ edge: edge, end: end, y: towardY });
    };
    var midY = function (b) { return (b.t + b.b) / 2; };
    var gapY = function (pair) { return (byId[pair[0]].box.b + byId[pair[1]].box.t) / 2; };

    EDGES.forEach(function (e) {
      var A = boxFor(e.a);
      var B = boxFor(e.b);
      e.vertical = colOf(e.a) === colOf(e.b);
      if (e.vertical) return;
      e.backward = B.r <= A.l;
      var outY = e.via ? gapY(e.via[0]) : midY(B);
      var inY = e.via ? gapY(e.via[e.via.length - 1]) : midY(A);
      addPort(e.a, e.backward ? 'l' : 'r', e, 'a', outY);
      addPort(e.b, e.backward ? 'r' : 'l', e, 'b', inY);
    });
    Object.keys(sides).forEach(function (k) {
      var id = k.split(':')[0];
      if (id === 'bus') {
        sides[k].forEach(function (p) { p.edge[p.end + 'Y'] = busY; });
        return;
      }
      var box = boxFor(id);
      var list = sides[k].sort(function (p, q) { return p.y - q.y; });
      var span = Math.min((box.b - box.t) * 0.6, list.length * 9);
      list.forEach(function (p, i) {
        var f = list.length === 1 ? 0.5 : i / (list.length - 1);
        p.edge[p.end + 'Y'] = midY(box) + (list.length === 1 ? 0 : (f - 0.5) * span);
      });
    });

    EDGES.forEach(function (e) {
      var A = boxFor(e.a);
      var B = boxFor(e.b);
      var d;
      if (e.vertical) {
        var x = (Math.max(A.l, B.l) + Math.min(A.r, B.r)) / 2;
        d = 'M' + x + ' ' + A.b + ' L' + x + ' ' + B.t;
      } else {
        var x0 = e.backward ? A.l : A.r;
        var x1 = e.backward ? B.r : B.l;
        var pts = [[x0, e.aY]];
        (e.via || []).forEach(function (pair) {
          var y = gapY(pair);
          var p = byId[pair[0]].box;
          pts.push([p.l - 2, y], [p.r + 2, y]);
        });
        pts.push([x1, e.bY]);
        d = 'M' + pts[0][0] + ' ' + pts[0][1];
        for (var i = 1; i < pts.length; i++) {
          var p0 = pts[i - 1];
          var p1 = pts[i];
          if (e.via && i % 2 === 0) d += ' L' + p1[0] + ' ' + p1[1];
          else {
            var mx = (p0[0] + p1[0]) / 2;
            d += ' C' + mx + ' ' + p0[1] + ' ' + mx + ' ' + p1[1] + ' ' + p1[0] + ' ' + p1[1];
          }
        }
      }
      e.path.setAttribute('d', d);
      e.lit.setAttribute('d', d);
      e.len = e.path.getTotalLength();
      e.lit.style.strokeDasharray = e.len + ' ' + e.len;
    });
  }

  // ---- stories ---------------------------------------------------------------
  var S = { s: 0, i: 0, t: 0, arrived: false, between: 0 };
  var playing = !reduced;
  var selected = null;
  var hovered = null;

  var storyBtns = STORIES.map(function (st, idx) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = st.name;
    b.addEventListener('click', function () {
      clearSelection();
      setPlaying(!reduced);
      goTo(idx, 0);
    });
    $('smStories').appendChild(b);
    return b;
  });

  function stepOf() { return STORIES[S.s].steps[S.i]; }
  function pathOf(step) { return (step.path || []).map(function (k) { return edgeBy[k]; }); }
  function travelTime(step) {
    if (!step.path || reduced || narrow.matches) return step.path ? 0.7 : 0;
    var total = pathOf(step).reduce(function (s, e) { return s + (e.len || 0); }, 0);
    return Math.min(1.9, 0.75 + total / 800);
  }
  function holdTime(step) { return 1.5 + step.text.length * 0.024; }

  function setPlaying(next) {
    playing = next;
    $('smPlay').textContent = next ? 'Pause' : 'Play';
    $('smCaption').setAttribute('aria-live', next ? 'off' : 'polite');
  }

  function clearStates() {
    NODES.forEach(function (n) { if (n.el) n.el.classList.remove('lit', 'was', 'stop'); });
    EDGES.forEach(function (e) {
      e.path.classList.remove('was');
      e.lit.classList.remove('on');
    });
  }
  function nodesOf(step) {
    var ids = [];
    pathOf(step).forEach(function (e) {
      [e.a, e.b].forEach(function (id) { if (id !== 'bus' && ids.indexOf(id) < 0) ids.push(id); });
    });
    if (step.node) ids.push(step.node);
    return ids;
  }

  function goTo(s, i, settle) {
    S.s = s; S.i = i; S.t = 0; S.arrived = false; S.between = 0;
    var story = STORIES[s];
    var step = story.steps[i];
    clearStates();
    for (var j = 0; j < i; j++) {
      pathOf(story.steps[j]).forEach(function (e) { e.path.classList.add('was'); });
      nodesOf(story.steps[j]).forEach(function (id) { byId[id].el.classList.add('was'); });
    }
    var ids = nodesOf(step);
    var landing = step.stop || step.node || ids[ids.length - 1];
    ids.forEach(function (id) { if (id !== landing) byId[id].el.classList.add('lit'); });
    pathOf(step).forEach(function (e) { e.lit.classList.add('on'); });
    if (!step.path) arrive(step);

    storyBtns.forEach(function (b, k) { b.setAttribute('aria-pressed', k === s ? 'true' : 'false'); });
    $('smCount').textContent = 'Step ' + (i + 1) + ' of ' + story.steps.length;
    $('smText').textContent = step.text;
    $('smCaption').classList.toggle('is-stop', Boolean(step.stop));
    tag.textContent = step.tag || '';
    tag.className = 'sm-tag t-' + (step.kind || (step.path ? edgeBy[step.path[0]].kind : 'data'));
    tag.hidden = !step.tag;
    if (settle) S.t = travelTime(step);
    if (settle && narrow.matches) byId[landing].el.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
  }

  function arrive(step) {
    S.arrived = true;
    var ids = nodesOf(step);
    var landing = step.stop || step.node || ids[ids.length - 1];
    byId[landing].el.classList.add(step.stop ? 'stop' : 'lit');
  }

  function shift(delta) {
    setPlaying(false);
    clearSelection();
    var n = S.i + delta;
    var s = S.s;
    if (n < 0) { s = (s - 1 + STORIES.length) % STORIES.length; n = STORIES[s].steps.length - 1; }
    else if (n >= STORIES[s].steps.length) { s = (s + 1) % STORIES.length; n = 0; }
    goTo(s, n, true);
  }

  $('smPrev').addEventListener('click', function () { shift(-1); });
  $('smNext').addEventListener('click', function () { shift(1); });
  $('smPlay').addEventListener('click', function () {
    if (!playing) clearSelection();
    setPlaying(!playing);
  });

  function drawTravel(step, p) {
    var edges = pathOf(step);
    if (!edges.length || narrow.matches) { head.style.display = 'none'; tag.hidden = true; return; }
    var total = edges.reduce(function (s, e) { return s + e.len; }, 0);
    var dist = p * total;
    var used = 0;
    var point = null;
    edges.forEach(function (e) {
      var f = Math.max(0, Math.min(1, (dist - used) / e.len));
      e.lit.style.strokeDashoffset = e.len * (1 - f);
      if (!point && (dist <= used + e.len || e === edges[edges.length - 1])) point = e.path.getPointAtLength(e.len * f);
      used += e.len;
    });
    head.style.display = reduced || p >= 1 ? 'none' : '';
    head.setAttribute('cx', point.x);
    head.setAttribute('cy', point.y);
    if (step.tag) {
      tag.hidden = false;
      var x = Math.max(56, Math.min(mapW - 56, point.x));
      tag.style.transform = 'translate(' + x + 'px,' + (point.y - 14) + 'px) translate(-50%,-100%)';
      // Gone by arrival, so it never sits on top of the part's name.
      tag.style.opacity = p > 0.8 ? Math.max(0, (1 - p) / 0.2) : 1;
    }
  }

  function tickStory(dt) {
    if (selected) { head.style.display = 'none'; tag.hidden = true; return; }
    var step = stepOf();
    if (playing) S.t += dt;
    var travel = travelTime(step);
    var p = travel ? Math.min(1, S.t / travel) : 1;
    drawTravel(step, p);
    if (p >= 1 && !S.arrived) arrive(step);
    if (playing && S.t > travel + holdTime(step)) {
      var story = STORIES[S.s];
      if (S.i + 1 < story.steps.length) goTo(S.s, S.i + 1);
      else goTo((S.s + 1) % STORIES.length, 0);
    }
  }

  // ---- ambient flow ----------------------------------------------------------
  function tickAmbient(dt) {
    if (reduced || narrow.matches) return;
    EDGES.forEach(function (e) {
      if (!e.dot || !e.len) return;
      if (playing) e.phase = (e.phase + (dt * 46) / e.len) % 1;
      var pt = e.path.getPointAtLength(e.len * e.phase);
      e.dot.setAttribute('cx', pt.x);
      e.dot.setAttribute('cy', pt.y);
    });
  }

  var last = 0;
  var onScreen = true;
  var rafId = 0;
  function frame(ts) {
    var dt = last ? Math.min(0.08, (ts - last) / 1000) : 0;
    last = ts;
    tickAmbient(dt);
    tickStory(dt);
    rafId = requestAnimationFrame(frame);
  }
  function syncLoop() {
    var run = onScreen && !document.hidden;
    if (run && !rafId) { last = 0; rafId = requestAnimationFrame(frame); }
    if (!run && rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  }
  document.addEventListener('visibilitychange', syncLoop);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      onScreen = entries[0].isIntersecting;
      syncLoop();
    }).observe(map);
  }

  // ---- selecting a part ------------------------------------------------------
  function relationsOf(id) {
    var nodes = {};
    var edges = [];
    var addBusSide = function (side) {
      EDGES.forEach(function (x) {
        if (x[side] === 'bus') {
          edges.push(x);
          nodes[side === 'a' ? x.b : x.a] = true;
        }
      });
    };
    EDGES.forEach(function (e) {
      if (e.a === id) {
        edges.push(e);
        if (e.b === 'bus') addBusSide('a'); else nodes[e.b] = true;
      } else if (e.b === id) {
        edges.push(e);
        if (e.a === 'bus') addBusSide('b'); else nodes[e.a] = true;
      }
    });
    return { nodes: nodes, edges: edges };
  }

  function applyFocus() {
    var id = selected || (narrow.matches ? null : hovered);
    map.classList.toggle('has-focus', Boolean(id));
    var rel = id ? relationsOf(id) : { nodes: {}, edges: [] };
    NODES.forEach(function (n) {
      if (!n.el) return;
      n.el.classList.toggle('rel', Boolean(rel.nodes[n.id]));
      n.el.classList.toggle('sel', n.id === id);
    });
    EDGES.forEach(function (e) {
      var on = rel.edges.indexOf(e) >= 0;
      e.path.classList.toggle('rel', on);
      if (e.dot) e.dot.classList.toggle('rel', on);
    });
  }

  function listItems(rows, empty) {
    if (!rows.length) return '<li>' + empty + '</li>';
    return rows.map(function (r) { return '<li><b>' + r[0] + '</b>: ' + r[1] + '</li>'; }).join('');
  }

  function connectionsOf(id) {
    var from = [];
    var to = [];
    EDGES.forEach(function (e) {
      if (e.b === id) {
        if (e.a === 'bus') from.push(['Shared tools', 'token data, security, social, smart money and scoring']);
        else from.push([byId[e.a].name, e.label]);
      }
      if (e.a === id) {
        if (e.b === 'bus') to.push(['All four trading agents', e.label]);
        else to.push([byId[e.b].name, e.label]);
      }
    });
    return { from: from, to: to };
  }

  function showLegend() {
    var line = function (cls, dash) {
      return '<svg viewBox="0 0 34 8" aria-hidden="true"><line x1="0" y1="4" x2="34" y2="4" stroke-width="2" style="stroke:var(--' + cls + ')"' +
        (dash ? ' stroke-dasharray="' + dash + '"' : '') + '/></svg>';
    };
    detail.innerHTML =
      '<ul class="sm-legend">' +
      '<li>' + line('data') + 'Data being read</li>' +
      '<li>' + line('trade') + 'A trade or order</li>' +
      '<li>' + line('llm', '5 5') + 'To or from the language model</li>' +
      '<li>' + line('reject', '3 5') + 'Refused, with the reason</li>' +
      '</ul>' +
      '<p class="sm-legend-note">Sharp corners are outside services, soft corners are internal tools, and round ones are agents. ' +
      'The small circle between Tools and Trading agents means every agent uses the same tools.' +
      (statusLoaded ? ' Labels on the parts show your current settings, and dimmed parts are off or missing a key.' : '') + '</p>';
  }

  function showDetail(n) {
    var c = connectionsOf(n.id);
    detail.innerHTML =
      '<div class="sm-detail-top"><h2></h2><button type="button" class="sm-detail-close">Close</button></div>' +
      '<div class="sm-detail-body"><div><p></p><code></code></div>' +
      '<div><h3>Gets from</h3><ul>' + listItems(c.from, 'Nothing directly') + '</ul></div>' +
      '<div><h3>Sends to</h3><ul>' + listItems(c.to, 'Nothing directly') + '</ul></div></div>';
    detail.querySelector('h2').textContent = n.name;
    detail.querySelector('p').textContent = n.what;
    detail.querySelector('code').textContent = n.code;
    detail.querySelector('button').addEventListener('click', function () {
      var el = n.el;
      clearSelection();
      el.focus();
    });
  }

  function select(id) {
    selected = id;
    setPlaying(false);
    NODES.forEach(function (n) { if (n.el) n.el.setAttribute('aria-pressed', n.id === id ? 'true' : 'false'); });
    applyFocus();
    showDetail(byId[id]);
  }
  function clearSelection() {
    if (!selected) return;
    byId[selected].el.setAttribute('aria-pressed', 'false');
    selected = null;
    applyFocus();
    showLegend();
  }
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') clearSelection(); });

  // ---- what is actually switched on ------------------------------------------
  var statusLoaded = false;
  function every(ms) {
    var min = Math.round(ms / 60000);
    if (min < 60) return 'Every ' + min + ' min';
    return 'Every ' + Math.round(min / 60) + ' h';
  }
  function badge(id, text, cls, off) {
    var n = byId[id];
    n.badge.hidden = false;
    n.badge.textContent = text;
    n.badge.className = 'sm-badge' + (cls ? ' ' + cls : '');
    n.el.classList.toggle('is-off', Boolean(off));
    n.off = Boolean(off);
  }

  function applyStatus(s) {
    var job = function (name) { return (s.scheduler || []).filter(function (j) { return j.name === name; })[0]; };
    var provider = function (role) { return (s.providers || []).filter(function (p) { return p.role === role; })[0]; };
    [['copy', 'copy_trade'], ['hot', 'hot_trade'], ['gem', 'hidden_gem'], ['small', 'small_market_cap'], ['social', 'social']].forEach(function (pair) {
      var j = job(pair[1]);
      if (!j) return;
      if (j.enabled) badge(pair[0], every(j.intervalMs)); else badge(pair[0], 'Off', 'is-off', true);
    });
    var finder = job('wallet_discovery');
    if (finder) {
      if (finder.enabled) badge('finder', 'On'); else badge('finder', 'Off', 'is-off', true);
    }
    var chain = provider('blockchain');
    if (chain) {
      if (chain.configured) badge('helius', 'Key set'); else badge('helius', 'No key', 'is-warn', true);
    }
    var llm = provider('llm');
    if (llm) {
      if (llm.configured) badge('llm', 'Key set'); else badge('llm', 'No key, built-in text used', 'is-warn', true);
    }
    var social = provider('social');
    if (social) {
      if (/lunarcrush/.test(social.name)) badge('lunar', 'Key set'); else badge('lunar', 'No key', 'is-warn', true);
    }
    if (s.mode === 'live') badge('exec', 'Live mode', 'is-live'); else if (s.mode) badge('exec', 'Paper mode');

    EDGES.forEach(function (e) {
      var isOff = (byId[e.a] && byId[e.a].off) || (byId[e.b] && byId[e.b].off);
      e.path.classList.toggle('off', Boolean(isOff));
      if (e.dot) e.dot.classList.toggle('off', Boolean(isOff));
    });
    var first = !statusLoaded;
    statusLoaded = true;
    if (first && !selected) showLegend();
    layout();
  }

  // The page also works on a static host, where there is no API to ask.
  function loadStatus() {
    if (location.protocol === 'file:') return;
    fetch('/api/status')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) { if (s) applyStatus(s); })
      .catch(function () {});
  }

  // ---- start -----------------------------------------------------------------
  showLegend();
  layout();
  setPlaying(playing);
  goTo(0, 0, reduced);
  loadStatus();
  setInterval(function () { if (!document.hidden) loadStatus(); }, 30000);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
  if ('ResizeObserver' in window) new ResizeObserver(layout).observe(map);
  else window.addEventListener('resize', layout);
  narrow.addEventListener('change', function () { layout(); applyFocus(); });
  syncLoop();
})();
