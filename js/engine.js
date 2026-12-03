/* Motor de cálculo da carteira.
 * Entrada: state.raw (linhas da B3) + state.adjustments + state.settings + state.market
 * Saída: modelo com posições, preço médio, vendas (lucro/prejuízo), proventos, renda fixa, IR, linha do tempo.
 * Método de custo: PREÇO MÉDIO PONDERADO (o aceito pela Receita), com taxas da B3 somadas ao custo. */
(function (root) {
  const E = {};
  const EPS = 1e-6;

  E.CLS = { ACAO: 'Ações', FII: 'FIIs', FIAGRO: 'Fiagro/Infra', ETF: 'ETFs', BDR: 'BDRs', DIREITO: 'Direitos', RF: 'Renda fixa', TESOURO: 'Tesouro Direto' };

  E.DEFAULT_SETTINGS = {
    feeRate: 0.0325, // % sobre o valor negociado: liquidação 0,0275% + negociação 0,005% (corretagem zero)
    lendingIncome: true, // contar aluguel de ações (BTC) como renda
  };

  // Ativos que mudaram de nome/ticker, incorporações e conversões. Editável em Ajustes.
  E.DEFAULT_ALIASES = [
    { from: 'JSLG3', to: 'SIMH3', note: 'JSL incorporada pela Simpar (set/2020): 20 ações viraram 30' },
    { from: 'TIET11', to: 'AESB3', note: 'AES Tietê virou AES Brasil (mar/2021)' },
    { from: 'AESB3', to: 'AURE3', note: 'AES Brasil incorporada pela Auren (nov/2024)' },
    { from: 'WIZS3', to: 'WIZC3', date: '2023-02-10', newQty: 40, note: 'Wiz Soluções virou Wiz Co (reorganização)' },
    { from: 'TRPL4', to: 'ISAE4', note: 'CTEEP trocou o nome para ISA Energia' },
    { from: 'MALL11', to: 'PMLL11', note: 'Malls Brasil Plural virou Genial Malls (FII)' },
    { from: 'LGCP11', to: 'INLG11', note: 'FII trocou de nome/ticker' },
    { from: 'LUGG11', to: 'INRD11', note: 'FII trocou de nome/ticker' },
    { from: 'GOLL4', to: 'GOLL54', note: 'Gol: nova classe de ação após recuperação judicial' },
    { from: 'NUBR33', to: 'ROXO34', date: '2023-08-15', newQty: 120, note: 'BDR do Nubank trocou de ticker (119 → 120 cotas)' },
    { from: 'IRDM11', to: 'IRIM11', date: '2025-12-10', newQty: 3.54, note: 'Fusão Iridium: 4 cotas IRDM11 viraram 3,54 IRIM11 (0,54 vendido em leilão de fração)' },
    { from: 'IRIM15', to: 'IRIM11', note: 'Recibo da fusão Iridium (mesmo ativo)' },
  ];
  // Papéis transitórios criados por fusões (viram outro ativo; não ficam na carteira)
  E.DEFAULT_IGNORE = [
    { tk: 'A7RN3', note: 'Ação transitória da fusão AES Brasil → Auren (nov/2024)' },
    { tk: 'XPAR3', note: 'Cisão Itaú → XP (out/2021): papel transitório, virou BDR XPBR31' },
    { tk: 'XPAR4', note: 'Cisão Itaú → XP (out/2021): papel transitório, virou BDR XPBR31' },
  ];

  const ETF_TICKERS = new Set(['BOVA11', 'IVVB11', 'SMAL11', 'BOVV11', 'HASH11', 'QBTC11', 'TECB11', 'XINA11', 'GOLD11', 'DIVO11', 'NASD11', 'SPXI11', 'B5P211', 'IMAB11', 'FIXA11', 'MATB11', 'ECOO11', 'BOVX11', 'WRLD11', 'ETHE11', 'QETH11', 'DNAI11', 'GOVE11', 'PIBB11', 'SHOT11']);
  const UNIT_TICKERS = new Set(['SANB11', 'TAEE11', 'SAPR11', 'TIET11', 'KLBN11', 'BPAC11', 'ALUP11', 'ENGI11', 'SULA11', 'IGTI11', 'CPLE11']);

  E.instKey = (s) => String(s || '').trim().split(/\s+/)[0].toUpperCase();
  E.normTicker = (t) => String(t || '').trim().replace(/^([A-Z0-9]{4}\d{1,2})F$/, '$1');

  E.classify = (tk, name) => {
    const n = String(name || '').toUpperCase();
    const m = tk.match(/^[A-Z0-9]{4}(\d{1,2})$/);
    const num = m ? m[1] : '';
    if (/^(1|2|9|10|12|13|14|15|16|19)$/.test(num)) return E.CLS.DIREITO;
    if (/^(31|32|33|34|35|39)$/.test(num)) return E.CLS.BDR;
    if (num === '11') {
      if (ETF_TICKERS.has(tk) || /ETF|[ÍI]NDICE DE A[ÇC]/.test(n)) return E.CLS.ETF;
      if (UNIT_TICKERS.has(tk)) return E.CLS.ACAO;
      if (/AGRO|INFRA|\bIE\b|\bIE\./.test(n)) return E.CLS.FIAGRO;
      if (n && !/FDO|FII|FUNDO|IMOB|INVEST|FIAGRO|RESP/.test(n)) return E.CLS.ACAO;
      return E.CLS.FII;
    }
    return E.CLS.ACAO;
  };

  const ymd = (d) => d.slice(0, 10);
  const mkey = (d) => d.slice(0, 7);
  const round2 = (x) => Math.round(x * 100) / 100;
  const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

  // ---------- aliases ----------
  function buildAliasInfo(state) {
    const adj = state.adjustments || {};
    const disabled = new Set(adj.disabledAliases || []);
    const all = E.DEFAULT_ALIASES.filter((a) => !disabled.has(a.from + '>' + a.to)).concat(adj.aliases || []);
    const rename = {}, converts = [], next = {};
    const mov = state.raw.mov || [];
    for (const a of all) {
      next[a.from] = a.to;
      let conv = null;
      if (a.newQty && a.date) conv = { from: a.from, to: a.to, d: a.date, newQty: a.newQty, note: a.note };
      else {
        const inc = mov.filter((r) => r.type === 'Incorporação' && r.tk === a.to).sort((x, y) => x.d.localeCompare(y.d))[0];
        if (inc && inc.qty) conv = { from: a.from, to: a.to, d: inc.d, newQty: inc.qty, note: a.note };
      }
      if (conv) converts.push(conv); else rename[a.from] = a.to;
    }
    const follow = (map, t) => { let n = 0; while (map[t] && n++ < 10) t = map[t]; return t; };
    return { all, rename, converts, keyOf: (t) => follow(rename, t), finalOf: (t) => follow(next, t) };
  }

  // alvo de um direito de subscrição exercido (ex.: RECT12 -> RMBS11 pelo recibo RMBS16)
  function subscriptionTarget(r, mov) {
    const right = r.tk;
    const m = right.match(/^([A-Z0-9]{4})(\d{1,2})$/);
    if (!m) return right;
    const rec = mov.find((x) => x.type === 'Recibo de Subscrição' && x.inst === r.inst && Math.abs(Date.parse(x.d) - Date.parse(r.d)) <= 5 * 86400000 && x.qty === r.qty);
    const root = rec && rec.tk ? rec.tk.slice(0, 4) : m[1];
    const isFund = parseInt(m[2], 10) >= 12 || /FDO|FII|FUNDO|IMOB/i.test(String(r.prod));
    if (isFund) return root + '11';
    return root + ({ 1: '3', 2: '4', 5: '5', 6: '6' }[m[2]] || m[2]);
  }

  // ---------- núcleo: processa eventos em ordem cronológica ----------
  function run(state, recon) {
    const raw = state.raw;
    const adj = state.adjustments || {};
    const settings = Object.assign({}, E.DEFAULT_SETTINGS, state.settings || {});
    const feeRate = (settings.feeRate || 0) / 100;
    const A = buildAliasInfo(state);
    const ignore = new Set(E.DEFAULT_IGNORE.map((x) => x.tk).concat((adj.ignoreTickers || []).map((x) => x.tk || x)));
    const key = (t) => A.keyOf(E.normTicker(t));
    const names = {};
    const setName = (tk, n) => { if (tk && n) names[tk] = n; };
    const firstSeen = {};
    const see = (tk, d) => { if (!firstSeen[tk] || d < firstSeen[tk]) firstSeen[tk] = d; };
    const evs = [];
    const negInst = new Set((raw.neg || []).map((r) => E.instKey(r.inst)));

    const push = (e) => { if (ignore.has(e.tk)) return; evs.push(e); see(e.tk, e.d); };

    // negociações (fonte oficial das compras e vendas)
    for (const r of raw.neg || []) {
      const tk = key(r.tk);
      push({ d: r.d, pri: r.side === 'C' ? 1 : 2, kind: r.side === 'C' ? 'buy' : 'sell', tk, qty: r.qty, value: r.value, src: 'neg', inst: r.inst, trade: true });
    }
    // compras/vendas de corretoras que não aparecem na planilha de negociação (ex.: Nu Invest): usa a liquidação
    for (const r of raw.mov || []) {
      if (r.type === 'Transferência - Liquidação' && r.tk && r.value > 0 && r.qty > 0 && !negInst.has(E.instKey(r.inst))) {
        push({ d: r.d, pri: r.io === 'C' ? 1 : 2, kind: r.io === 'C' ? 'buy' : 'sell', tk: key(r.tk), qty: r.qty, value: r.value, src: 'liq', inst: r.inst, trade: true });
      }
    }
    // lançamentos manuais
    for (const m of adj.manualTrades || []) {
      push({ d: m.d, pri: m.side === 'V' ? 2 : 1, kind: m.side === 'V' ? 'sell' : 'buy', tk: key(m.tk), qty: m.qty, value: m.value != null ? m.value : m.qty * m.price, src: 'manual', trade: true, note: m.note });
    }
    // nomes e eventos corporativos da movimentação
    const proventos = [];
    for (const r of raw.mov || []) {
      if (!r.tk) continue;
      setName(r.tk, P_name(r.prod));
      const k = key(r.tk);
      see(k, r.d);
      const t = r.type;
      const q = r.qty || 0;
      if (r.io === 'C' && (t === 'Desdobro' || t === 'Bonificação em Ativos')) {
        const bc = (adj.bonusCosts || {})[k + '|' + r.d];
        push({ d: r.d, pri: 0, kind: 'add', tk: k, qty: q, value: bc != null ? bc * q : 0, src: t === 'Desdobro' ? 'desdobro' : 'bonificacao', inst: r.inst });
      } else if (t === 'Grupamento') {
        push({ d: r.d, pri: 0, kind: 'set', tk: k, qty: q, src: 'grupamento', inst: r.inst });
      } else if (t === 'Incorporação' && r.io === 'C') {
        if (!A.converts.some((c) => c.to === r.tk && c.d === r.d)) push({ d: r.d, pri: 0, kind: 'add', tk: k, qty: q, value: 0, src: 'incorporacao', inst: r.inst });
      } else if (t === 'Cisão' && r.io === 'C') {
        push({ d: r.d, pri: 0, kind: 'cisao', tk: k, qty: q, value: 0, src: 'cisao', inst: r.inst });
      } else if ((t === 'Leilão de Fração' || t === 'Resgate') && r.io === 'C') {
        let sq = q;
        // a B3 às vezes mostra a quantidade arredondada: usa valor/preço quando não fecha
        if (r.price > 0 && r.value > 0 && Math.abs(q * r.price - r.value) / r.value > 0.5) sq = r.value / r.price;
        push({ d: r.d, pri: 2, kind: 'sell', tk: k, qty: sq, value: r.value || 0, src: t === 'Resgate' ? 'resgate' : 'fracao', inst: r.inst, fracAuto: t === 'Leilão de Fração' && sq === 0 });
      } else if (t === 'Direitos de Subscrição - Exercido' && r.io === 'D') {
        const target = key(subscriptionTarget(r, raw.mov));
        push({ d: r.d, pri: 1, kind: 'buy', tk: target, qty: q, value: r.value || 0, src: 'subscricao', inst: r.inst });
      }
      // proventos
      if (r.io === 'C') {
        const nt = norm(t);
        let ptype = null;
        if (nt === 'rendimento') ptype = 'Rendimento';
        else if (nt === 'dividendo') ptype = 'Dividendo';
        else if (nt === 'juros sobre capital proprio') ptype = 'JCP';
        else if (nt === 'reembolso') ptype = 'Reembolso';
        else if (nt === 'emprestimo' && r.value > 0 && settings.lendingIncome) ptype = 'Aluguel';
        else if (nt === 'amortizacao') ptype = 'Amortização';
        if (ptype && r.value > 0) {
          let gross = r.value;
          if (ptype === 'JCP') {
            gross = r.qty > 0 && r.price > 0 && r.qty * r.price >= r.value ? r.qty * r.price : r.value / 0.85;
          }
          proventos.push({ d: r.d, tk: r.tk, ativo: A.finalOf(r.tk), type: ptype, qty: r.qty, unit: r.price, net: r.value, gross: round2(gross), ir: round2(gross - r.value), inst: r.inst });
          if (ptype === 'Amortização') push({ d: r.d, pri: 3, kind: 'amort', tk: k, qty: 0, value: r.value, src: 'amortizacao', inst: r.inst });
        }
      }
    }
    for (const p of raw.pos ? [raw.pos] : []) {
      for (const x of [].concat(p.acoes || [], p.fundos || [])) setName(x.tk, x.name);
      for (const x of p.emprestimos || []) setName(x.tk, x.name);
    }
    // conversões (incorporações / reorganizações)
    for (const c of A.converts) push({ d: c.d, pri: 0, kind: 'convert', from: c.from, tk: c.to, qty: c.newQty, src: 'conversao', note: c.note });

    // ---- day trade: compra e venda do mesmo ativo no mesmo dia ----
    const dayTrades = [];
    const groups = new Map();
    for (const e of evs) if (e.trade && !e.dtDone) { const g = e.d + '|' + e.tk; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(e); }
    for (const [, g] of groups) {
      const buys = g.filter((e) => e.kind === 'buy'), sells = g.filter((e) => e.kind === 'sell');
      if (!buys.length || !sells.length) continue;
      const Qb = buys.reduce((s, e) => s + e.qty, 0), Vb = buys.reduce((s, e) => s + e.value, 0);
      const Qs = sells.reduce((s, e) => s + e.qty, 0), Vs = sells.reduce((s, e) => s + e.value, 0);
      const dt = Math.min(Qb, Qs);
      if (dt <= 0) continue;
      const ba = Vb / Qb, sa = Vs / Qs;
      const fee = (dt * ba + dt * sa) * feeRate;
      dayTrades.push({ d: g[0].d, tk: g[0].tk, qty: dt, buy: dt * ba, sell: dt * sa, fee, result: dt * (sa - ba) - fee });
      const fb = (Qb - dt) / Qb, fs = (Qs - dt) / Qs;
      for (const e of buys) { e.qty *= fb; e.value *= fb; }
      for (const e of sells) { e.qty *= fs; e.value *= fs; }
    }

    // reconciliação com a posição atual (segunda passada)
    for (const [tk, info] of Object.entries(recon || {})) {
      evs.push({ d: (firstSeen[tk] || '2019-11-01'), pri: -1, kind: 'recon', tk, qty: info.qty, unit: info.unit, src: 'recon' });
    }

    evs.sort((a, b) => a.d.localeCompare(b.d) || a.pri - b.pri);

    // ---- processamento ----
    const L = {};
    const costFlows = []; // variações de custo (para linha do tempo)
    const purchases = []; // aportes
    const sales = [];
    const get = (tk) => (L[tk] || (L[tk] = {
      tk, qty: 0, cost: 0, unkQty: 0, buyQty: 0, buyCost: 0, sellQty: 0, sellProceeds: 0, realized: 0, fees: 0, estQty: 0,
      log: [], hist: [], factors: [], flags: new Set(), firstDate: null, lastDate: null, gaps: [],
    }));
    const isRight = (tk) => E.classify(tk, names[tk]) === E.CLS.DIREITO;
    const clsOf = (tk) => (adj.classOverride || {})[tk] || E.classify(tk, names[tk]);
    const snap = (l, d) => { l.hist.push({ d, qty: l.qty, cost: l.cost }); if (!l.firstDate) l.firstDate = d; l.lastDate = d; };
    const logEv = (l, e, label, extra) => l.log.push(Object.assign({ d: e.d, label, qty: e.qty, value: e.value, qtyAfter: l.qty, pm: l.qty > EPS ? l.cost / l.qty : 0 }, extra || {}));
    const cflow = (l, d, delta) => { if (Math.abs(delta) > 1e-9) costFlows.push({ d, tk: l.tk, delta }); };

    const addGap = (l, e, q, unit, why, unknown) => {
      const gd = firstSeen[l.tk] && firstSeen[l.tk] < e.d ? firstSeen[l.tk] : e.d;
      if (unknown) l.unkQty += q;
      l.qty += q; l.cost += q * unit; l.estQty += q;
      l.buyQty += q; l.buyCost += q * unit;
      l.gaps.push({ d: gd, qty: q, unit, why });
      l.flags.add('estimado');
      cflow(l, gd, q * unit);
      purchases.push({ d: gd, tk: l.tk, cost: q * unit, qty: q, est: true });
    };

    for (const e of evs) {
      const l = get(e.tk);
      if (e.kind === 'buy') {
        const fee = e.src === 'subscricao' ? 0 : e.value * feeRate;
        const c = e.value + fee;
        l.qty += e.qty; l.cost += c; l.buyQty += e.qty; l.buyCost += c; l.fees += fee;
        cflow(l, e.d, c); purchases.push({ d: e.d, tk: e.tk, cost: c, qty: e.qty, fee });
        snap(l, e.d); logEv(l, e, e.src === 'subscricao' ? 'Subscrição exercida' : 'Compra', { fee, unit: e.qty ? e.value / e.qty : 0 });
      } else if (e.kind === 'add') {
        if ((e.src === 'desdobro' || e.src === 'bonificacao') && l.qty > EPS) l.factors.push({ d: e.d, f: (l.qty + e.qty) / l.qty });
        l.qty += e.qty; l.cost += e.value;
        if (e.value) cflow(l, e.d, e.value);
        snap(l, e.d); logEv(l, e, e.src === 'desdobro' ? 'Desdobramento' : e.src === 'bonificacao' ? 'Bonificação' : 'Incorporação/recebimento');
        if (e.src === 'incorporacao') l.flags.add('custo-evento');
      } else if (e.kind === 'set') {
        if (l.qty <= EPS) {
          const unit = (adj.gapCosts || {})[e.tk];
          addGap(l, e, e.qty, unit != null ? unit : 0, 'Grupamento sem histórico de compra', unit == null);
        } else { if (l.unkQty > 0) l.unkQty *= e.qty / l.qty; l.factors.push({ d: e.d, f: e.qty / l.qty }); l.qty = e.qty; }
        snap(l, e.d); logEv(l, e, 'Grupamento (nova quantidade)');
      } else if (e.kind === 'cisao') {
        if (l.qty <= EPS) { l.qty += e.qty; l.flags.add('custo-evento'); snap(l, e.d); logEv(l, e, 'Cisão (recebido sem custo)'); }
      } else if (e.kind === 'convert') {
        const F = get(e.from);
        const fromQty = F.qty, fromCost = F.cost;
        if (fromQty > EPS) {
          F.qty = 0; F.cost = 0; snap(F, e.d); logEv(F, { d: e.d, qty: fromQty }, 'Convertido em ' + e.tk, { qtyAfter: 0 });
          l.qty += e.qty || fromQty; l.cost += fromCost;
        } else {
          const unit = (adj.gapCosts || {})[e.tk];
          addGap(l, e, e.qty, unit != null ? unit : 0, 'Conversão sem posição anterior', unit == null);
        }
        snap(l, e.d); logEv(l, { d: e.d, qty: e.qty || fromQty }, 'Recebido de ' + e.from + (e.note ? ' — ' + e.note : ''));
      } else if (e.kind === 'recon') {
        addGap(l, e, e.qty, e.unit, 'Ajuste para bater com a posição atual da B3');
        l.flags.add('conciliado');
        snap(l, e.d); logEv(l, { d: e.d, qty: e.qty, value: e.qty * e.unit }, 'Saldo anterior ao histórico (custo estimado)');
      } else if (e.kind === 'amort') {
        const red = Math.min(e.value, l.cost);
        l.cost -= red; cflow(l, e.d, -red); snap(l, e.d); logEv(l, e, 'Amortização (reduz o custo)', { value: e.value });
      } else if (e.kind === 'sell') {
        let q = e.qty;
        if (e.fracAuto || (q === 0 && e.value > 0)) { q = Math.max(0, l.qty - Math.floor(l.qty + 1e-9)); if (q === 0) q = Math.min(l.qty, 1); }
        const unit = q > 0 ? e.value / q : 0;
        if (q > l.qty + EPS) {
          const short = q - l.qty;
          if (short >= 0.5) {
            const user = (adj.gapCosts || {})[e.tk];
            const uc = user != null ? user : (isRight(e.tk) ? 0 : (l.qty > EPS ? l.cost / l.qty : unit));
            addGap(l, e, short, uc, 'Venda maior que as compras registradas');
          } else q = l.qty;
        }
        const fee = e.trade ? e.value * feeRate : 0;
        const knownQty = l.qty - l.unkQty;
        const uq = l.unkQty > EPS && l.qty > EPS ? Math.min(l.unkQty, q * l.unkQty / l.qty) : 0; // parte sem custo conhecido: resultado neutro
        const kq = q - uq;
        const pmKnown = knownQty > EPS ? l.cost / knownQty : 0;
        const costKnown = pmKnown * kq;
        const costOut = costKnown + uq * unit;
        const pm = q > 0 ? costOut / q : 0;
        const proceeds = e.value - fee;
        const result = proceeds - costOut;
        l.unkQty -= uq;
        l.qty -= q; l.cost -= costKnown; l.sellQty += q; l.sellProceeds += proceeds; l.realized += result; l.fees += fee;
        if (l.qty < 1e-4) { l.qty = 0; l.cost = 0; l.unkQty = 0; }
        cflow(l, e.d, -costKnown);
        const kind = e.src === 'fracao' ? 'Leilão de fração' : e.src === 'resgate' ? 'Resgate/OPA' : 'Venda';
        sales.push({ d: e.d, tk: e.tk, cls: clsOf(e.tk), qty: q, unit, gross: e.value, fee, pm, cost: costOut, result, pct: costOut > 0 ? result / costOut : null, kind, inst: e.inst, est: l.estQty > 0 });
        snap(l, e.d); logEv(l, { d: e.d, qty: q, value: e.value }, kind, { fee, result, unit });
      }
    }
    // day trades -> vendas
    for (const t of dayTrades) {
      sales.push({ d: t.d, tk: t.tk, cls: clsOf(t.tk), qty: t.qty, unit: t.qty ? t.sell / t.qty : 0, gross: t.sell, fee: t.fee, pm: t.qty ? t.buy / t.qty : 0, cost: t.buy, result: t.result, pct: t.buy > 0 ? t.result / t.buy : null, kind: 'Day trade' });
      const l = get(t.tk); l.realized += t.result; l.sellProceeds += t.sell - t.fee / 2; l.buyCost += t.buy + t.fee / 2; l.buyQty += t.qty; l.sellQty += t.qty;
      l.log.push({ d: t.d, label: 'Day trade', qty: t.qty, value: t.sell, result: t.result, qtyAfter: l.qty, pm: l.qty > EPS ? l.cost / l.qty : 0 });
      purchases.push({ d: t.d, tk: t.tk, cost: t.buy, qty: t.qty, fee: t.fee / 2, dayTrade: true });
    }
    sales.sort((a, b) => a.d.localeCompare(b.d));
    return { L, evs, proventos, purchases, sales, dayTrades, costFlows, names, firstSeen, A, clsOf, ignore };
  }

  function P_name(prod) { return String(prod || '').split(' - ').slice(1).join(' - ').trim(); }
  function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); }

  // quantidades da posição atual (ações + fundos + ações emprestadas)
  function positionQty(state, A) {
    const out = {};
    const p = state.raw.pos;
    if (!p) return out;
    const add = (tk, q, price, name) => {
      const k = A.keyOf(E.normTicker(tk));
      const o = out[k] || (out[k] = { qty: 0, price: null, name: '' });
      o.qty += q; if (price) o.price = price; if (name) o.name = name;
    };
    for (const x of [].concat(p.acoes || [], p.fundos || [])) add(x.tk, x.qty, x.price, x.name);
    for (const x of p.emprestimos || []) if (/doador/i.test(x.natureza || 'doador')) add(x.tk, x.qty, x.price, x.name);
    return out;
  }

  // ---------- função principal ----------
  E.compute = function (state) {
    state.raw = state.raw || {};
    const A0 = buildAliasInfo(state);
    const pass1 = run(state, null);
    const posQ = positionQty(state, A0);
    const recon = {};
    for (const [tk, info] of Object.entries(posQ)) {
      const lq = pass1.L[tk] ? pass1.L[tk].qty : 0;
      const diff = info.qty - lq;
      if (diff >= 0.5) {
        const l = pass1.L[tk];
        const unit = (state.adjustments && state.adjustments.gapCosts && state.adjustments.gapCosts[tk] != null) ? state.adjustments.gapCosts[tk]
          : (l && l.buyQty > 0 ? l.buyCost / l.buyQty : (info.price || 0));
        recon[tk] = { qty: diff, unit };
      }
    }
    const R = run(state, recon);
    return buildModel(state, R, posQ);
  };

  function priceInfo(state, tk, posQ, L) {
    const m = state.market && state.market.prices && state.market.prices[tk];
    const p = posQ[tk];
    const asOf = state.raw.pos && state.raw.pos.asOf;
    if (m && m.last && (!asOf || (m.date || '') >= asOf)) return { price: m.last, date: m.date, src: 'StatusInvest' };
    if (p && p.price) return { price: p.price, date: asOf, src: 'B3' };
    if (m && m.last) return { price: m.last, date: m.date, src: 'StatusInvest' };
    const l = L[tk];
    const last = l && l.log.slice().reverse().find((x) => x.unit);
    return last ? { price: last.unit, date: last.d, src: 'última negociação' } : { price: null, date: null, src: '' };
  }

  function buildModel(state, R, posQ) {
    const adj = state.adjustments || {};
    const asOfPos = state.raw.pos && state.raw.pos.asOf;
    const lastEv = R.evs.length ? R.evs[R.evs.length - 1].d : '2019-11-01';
    const today = asOfPos && asOfPos >= lastEv ? asOfPos : lastEv;
    const M = { today, settings: Object.assign({}, E.DEFAULT_SETTINGS, state.settings || {}) };
    const anomalies = [];

    // proventos por ativo final
    const provBy = {};
    const prov12 = {};
    const cut12 = addDays(today, -365);
    for (const p of R.proventos) {
      const incomeKind = p.type !== 'Amortização';
      p.cls = R.clsOf(p.ativo);
      p.income = incomeKind;
      const o = provBy[p.ativo] || (provBy[p.ativo] = { net: 0, gross: 0, ir: 0, n: 0 });
      if (incomeKind) { o.net += p.net; o.gross += p.gross; o.ir += p.ir; o.n++; if (p.d > cut12) prov12[p.ativo] = (prov12[p.ativo] || 0) + p.net; }
    }

    // posições
    const positions = [];
    const tickers = new Set(Object.keys(R.L));
    for (const tk of Object.keys(posQ)) tickers.add(tk);
    let nGaps = 0;
    for (const tk of tickers) {
      const l = R.L[tk];
      if (!l) continue;
      const info = priceInfo(state, tk, posQ, R.L);
      const isRightCls = R.clsOf(tk) === E.CLS.DIREITO; // direitos de subscrição vencem: não são posição
      const held = l.qty > 1e-4 && !isRightCls;
      const aliasFinal = R.A.finalOf(tk);
      const o = {
        tk, name: R.names[tk] || (posQ[tk] && posQ[tk].name) || '', cls: R.clsOf(tk), qty: l.qty, cost: l.cost,
        pm: l.qty - l.unkQty > EPS ? l.cost / (l.qty - l.unkQty) : 0, unkQty: l.unkQty, price: info.price, priceDate: info.date, priceSrc: info.src,
        value: info.price != null ? l.qty * info.price : l.cost,
        buyCost: l.buyCost, buyQty: l.buyQty, sellProceeds: l.sellProceeds, sellQty: l.sellQty, realized: l.realized, fees: l.fees,
        prov: provBy[tk] ? provBy[tk].net : 0, prov12: prov12[tk] || 0, flags: [...l.flags], estQty: l.estQty, log: l.log, hist: l.hist,
        gaps: l.gaps, factors: l.factors, held, firstDate: l.firstDate, lastDate: l.lastDate, lentQty: 0, becameTo: aliasFinal !== tk ? aliasFinal : null,
      };
      o.unrealized = o.value - o.cost;
      o.unrealizedPct = o.cost > 0 ? o.unrealized / o.cost : null;
      o.totalResult = o.value + o.sellProceeds + o.prov - o.buyCost; // retorno total do ativo, tudo incluído
      o.totalResultPct = o.buyCost > 0 ? o.totalResult / o.buyCost : null;
      o.yoc12 = o.cost > 0 ? o.prov12 / o.cost : null;
      o.dy12 = o.value > 0 ? o.prov12 / o.value : null;
      if (l.gaps.length) nGaps += l.gaps.length;
      positions.push(o);
    }
    const current = positions.filter((p) => p.held).sort((a, b) => b.value - a.value);
    const closed = positions.filter((p) => !p.held && (p.buyCost > 0 || p.sellProceeds > 0)).sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));
    const totalValueVar = current.reduce((s, p) => s + p.value, 0);
    current.forEach((p) => { p.weight = totalValueVar > 0 ? p.value / totalValueVar : 0; });
    // aluguel (ações emprestadas)
    for (const x of (state.raw.pos && state.raw.pos.emprestimos) || []) {
      const p = positions.find((q) => q.tk === x.tk);
      if (p) p.lentQty += x.qty;
    }
    // anomalias
    const posKeys = new Set(Object.keys(posQ));
    for (const p of positions) {
      if (p.held && !posKeys.has(p.tk) && state.raw.pos) anomalies.push({ type: 'sobra', tk: p.tk, qty: p.qty, msg: 'O app calculou ' + fmtq(p.qty) + ' ' + p.tk + ' mas a B3 não mostra esse ativo na posição atual. Provável conversão/incorporação não mapeada — veja Ajustes › Mudanças de ticker.' });
      if (p.held && posKeys.has(p.tk) && Math.abs(p.qty - posQ[p.tk].qty) >= 0.5) anomalies.push({ type: 'diverge', tk: p.tk, qty: p.qty, msg: p.tk + ': app ' + fmtq(p.qty) + ' x B3 ' + fmtq(posQ[p.tk].qty) });
      if (p.estQty > 0 && p.cls !== E.CLS.DIREITO && !p.flags.includes('conciliado')) anomalies.push({ type: 'sem-historico', tk: p.tk, qty: p.estQty, msg: p.tk + ': ' + fmtq(p.estQty) + ' cotas/ações vendidas sem compra registrada (antes de nov/2019 ou em corretora fora do histórico). Custo estimado.' });
      if (p.flags.includes('conciliado')) anomalies.push({ type: 'conciliado', tk: p.tk, qty: p.estQty, msg: p.tk + ': ' + fmtq(p.estQty) + ' em carteira sem compra registrada. Custo estimado = preço médio das compras conhecidas.' });
      if (p.flags.includes('custo-evento')) anomalies.push({ type: 'custo-evento', tk: p.tk, msg: p.tk + ': recebido em evento corporativo (cisão/incorporação) sem custo informado pela B3. Custo = R$ 0.' });
    }
    // mapa de pendências por ticker
    const pend = {};
    for (const a of anomalies) (pend[a.tk] = pend[a.tk] || []).push(a);

    // vendas / IR
    const sales = R.sales;
    const realizedTotal = sales.reduce((s, x) => s + x.result, 0);
    const tax = buildTax(sales, adj);

    // proventos agregados
    const provents = R.proventos.slice().sort((a, b) => a.d.localeCompare(b.d));
    const incomeTotal = provents.filter((p) => p.income).reduce((s, p) => s + p.net, 0);

    // renda fixa + tesouro
    const rf = buildRF(state, today);

    // a receber
    const upcoming = ((state.raw.eventos) || []).map((x) => {
      const tk = R.A.finalOf(R.A.keyOf(E.normTicker(x.tk)));
      return { d: x.pay, tk, name: x.prod, tipo: x.evento, net: x.net || 0, qty: x.qty, unit: x.unit };
    }).sort((a, b) => a.d.localeCompare(b.d));

    // linha do tempo mensal
    const timeline = buildTimeline(state, R, positions, provents, rf, today);

    // totais
    const investedVar = R.purchases.reduce((s, x) => s + x.cost, 0);
    const costHeld = current.reduce((s, p) => s + p.cost, 0);
    const totals = {
      valueVar: totalValueVar, costVar: costHeld, unrealizedVar: totalValueVar - costHeld,
      investedVar, soldProceeds: positions.reduce((s, p) => s + p.sellProceeds, 0), realized: realizedTotal,
      income: incomeTotal, income12: provents.filter((p) => p.income && p.d > cut12).reduce((s, p) => s + p.net, 0),
      fees: positions.reduce((s, p) => s + p.fees, 0), rfValue: rf.totals.value, rfResult: rf.totals.result,
    };
    totals.value = totals.valueVar + totals.rfValue;
    totals.ir = provents.reduce((s, p) => s + p.ir, 0);
    totals.varTotalResult = totals.valueVar + totals.soldProceeds + totals.income - investedVar;
    totals.varTotalPct = investedVar > 0 ? totals.varTotalResult / investedVar : null;

    // rentabilidade (XIRR) e comparação com CDI
    const flows = [];
    for (const p of R.purchases) flows.push({ d: p.d, a: -p.cost });
    for (const s of sales) if (s.kind !== 'Day trade') flows.push({ d: s.d, a: s.gross - s.fee });
    for (const s of sales) if (s.kind === 'Day trade') flows.push({ d: s.d, a: s.gross - s.fee });
    for (const p of provents) if (p.income) flows.push({ d: p.d, a: p.net });
    const flowsVar = flows.slice();
    flowsVar.push({ d: today, a: totalValueVar });
    M.xirrVar = xirr(flowsVar);
    const flowsAll = flows.concat(rf.flows);
    flowsAll.push({ d: today, a: totalValueVar + rf.totals.valueKnown });
    M.xirrAll = xirr(flowsAll);
    M.flows = flowsAll;

    Object.assign(M, { positions, current, closed, sales, dayTrades: R.dayTrades, tax, provents, upcoming, rf, timeline, totals, anomalies, pend, names: R.names, aliases: R.A.all, purchases: R.purchases, nGaps, posQ, alias: R.A });
    M.cdi = cdiCompare(state, flows.concat(rf.flows), totalValueVar + rf.totals.valueKnown, today);
    return M;
  }

  function fmtq(q) { return (Math.round(q * 100) / 100).toLocaleString('pt-BR'); }
  function addDays(d, n) { const t = new Date(Date.parse(d) + n * 86400000); return t.toISOString().slice(0, 10); }
  E.addDays = addDays;

  // ---------- XIRR ----------
  function xirr(flows) {
    const f = flows.filter((x) => x.a && isFinite(x.a)).sort((a, b) => a.d.localeCompare(b.d));
    if (f.length < 2 || !f.some((x) => x.a > 0) || !f.some((x) => x.a < 0)) return null;
    const t0 = Date.parse(f[0].d);
    const yrs = f.map((x) => (Date.parse(x.d) - t0) / (365.25 * 86400000));
    const npv = (r) => f.reduce((s, x, i) => s + x.a / Math.pow(1 + r, yrs[i]), 0);
    let lo = -0.95, hi = 5;
    if (npv(lo) * npv(hi) > 0) return null;
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid; }
    return (lo + hi) / 2;
  }
  E.xirr = xirr;

  // ---------- CDI ----------
  function cdiIndex(state) {
    const s = state.market && state.market.cdi; // [[ 'YYYY-MM-DD', pctDia ], ...]
    if (!s || !s.length) return null;
    const dates = [], cum = [];
    let c = 1;
    for (const [d, p] of s) { c *= 1 + p / 100; dates.push(d); cum.push(c); }
    const at = (d) => {
      let lo = 0, hi = dates.length - 1, r = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (dates[m] <= d) { r = m; lo = m + 1; } else hi = m - 1; }
      return r < 0 ? 1 : cum[r];
    };
    return { at, first: dates[0], last: dates[dates.length - 1] };
  }
  function cdiCompare(state, flows, value, today) {
    const idx = cdiIndex(state);
    if (!idx) return null;
    // simula: cada aporte vai pro CDI, cada resgate/provento sai do CDI
    let bal = 0;
    const endI = idx.at(today);
    for (const f of flows.filter((x) => x.d <= today)) bal += -f.a * (endI / idx.at(f.d));
    const sorted = flows.filter((x) => x.a < 0).sort((a, b) => a.d.localeCompare(b.d));
    const from = sorted.length ? sorted[0].d : today;
    return { cdiBalance: bal, vs: value - bal, period: { from, to: today }, cdiPeriod: endI / idx.at(from) - 1, idx };
  }
  E.cdiFactor = (state, from, to) => { const i = cdiIndex(state); return i ? i.at(to) / i.at(from) : null; };

  // ---------- IR (renda variável) ----------
  function buildTax(sales, adj) {
    const cat = (s) => s.kind === 'Day trade' ? 'Day trade' : (s.cls === E.CLS.FII || s.cls === E.CLS.FIAGRO) ? 'FII/Fiagro' : (s.cls === E.CLS.ACAO) ? 'Ações' : (s.cls === E.CLS.DIREITO ? 'Direitos' : 'ETF/BDR');
    const rate = { 'Ações': 0.15, 'ETF/BDR': 0.15, 'FII/Fiagro': 0.20, 'Day trade': 0.20, 'Direitos': 0.15 };
    const byMonth = {};
    for (const s of sales) {
      const m = mkey(s.d), c = cat(s);
      const o = byMonth[m] || (byMonth[m] = {});
      const x = o[c] || (o[c] = { sales: 0, result: 0, n: 0 });
      x.sales += s.gross; x.result += s.result; x.n++;
    }
    const carry = {};
    const rows = [];
    for (const m of Object.keys(byMonth).sort()) {
      for (const c of Object.keys(byMonth[m])) {
        const x = byMonth[m][c];
        let exempt = false, used = 0, base = 0;
        carry[c] = carry[c] || 0;
        if (c === 'Ações' && x.sales <= 20000 && x.result > 0) { exempt = true; }
        else if (x.result > 0) { used = Math.min(carry[c], x.result); carry[c] -= used; base = x.result - used; }
        else if (x.result < 0) carry[c] += -x.result;
        rows.push({ m, cat: c, sales: x.sales, result: x.result, exempt, lossUsed: used, base, rate: rate[c], tax: base * rate[c], carryAfter: carry[c], n: x.n });
      }
    }
    return { rows, carry, totalTax: rows.reduce((s, r) => s + r.tax, 0) };
  }

  // ---------- Renda fixa e Tesouro ----------
  function buildRF(state, today) {
    const mov = state.raw.mov || [];
    const posRF = (state.raw.pos && state.raw.pos.rf) || [];
    const posTes = (state.raw.pos && state.raw.pos.tesouro) || [];
    const inst = {};
    const get = (key, prod) => (inst[key] || (inst[key] = { key, name: key, type: typeOf(key), issuer: '', buys: [], sells: [], income: [], capital: [], fees: [], qtyIn: 0, qtyOut: 0, rows: [] }));
    function typeOf(k) { const t = k.split(' - ')[0].trim(); return /^Tesouro/i.test(k) ? 'Tesouro Direto' : t; }
    for (const r of mov) {
      if (r.tk || !r.prod) continue;
      const key = B3Parse.rfKey(r.prod);
      const type = typeOf(key);
      if (type === 'FCA') continue; // certificados lastreados em ouro (transferências internas)
      const o = get(key, r.prod);
      if (!o.issuer) { const pp = r.prod.split(' - '); if (pp.length >= 3) o.issuer = pp.slice(2).join(' - '); }
      o.inst = o.inst || r.inst;
      const t = norm(r.type), v = r.value || 0, q = r.qty || 0;
      o.rows.push(r);
      if ((t === 'compra' && r.io === 'C') || t === 'aplicacao' || (t === 'compra / venda' && r.io === 'C')) { o.buys.push({ d: r.d, v, q }); o.qtyIn += q; }
      else if ((t === 'venda' && r.io === 'D') || t === 'resgate antecipado' || t === 'vencimento' || t === 'compra/venda definitiva/cessao' || t === 'antecipacao') { o.sells.push({ d: r.d, v, q, t }); o.qtyOut += q; }
      else if (t === 'pagamento de juros' || t === 'pagamento de premio') o.income.push({ d: r.d, v, q, io: r.io });
      else if (t.startsWith('amortizacao')) o.capital.push({ d: r.d, v, q });
      else if (t === 'cobranca de taxa semestral') o.fees.push({ d: r.d, v });
    }
    // CRI: ignora linhas do volume total da emissão (quantidade muito maior que a do investidor)
    for (const o of Object.values(inst)) {
      if (o.type === 'CRI') {
        const qs = o.income.concat(o.capital).map((x) => x.q).filter((x) => x > 0).sort((a, b) => a - b);
        const mode = qs.length ? qs[Math.floor(qs.length / 2)] : 0;
        const ok = (x) => !mode || x.q <= mode * 10;
        o.income = o.income.filter(ok); o.capital = o.capital.filter(ok);
      }
      // juros pagos no vencimento já estão no valor resgatado
      const sellDays = new Set(o.sells.filter((s) => s.t === 'vencimento' || s.t === 'antecipacao').map((s) => s.d));
      if (o.type !== 'CRI') o.income = o.income.filter((x) => !(x.io === 'D' && sellDays.has(x.d)));
    }
    // posição atual (curva/mercado)
    const active = {};
    for (const p of posRF) {
      const code = p.code || '';
      const key = Object.keys(inst).find((k) => code && k.includes(code)) || (p.prod.split(' - ')[0] + ' - ' + code);
      const o = get(key); o.type = o.type || p.prod.split(' - ')[0];
      o.issuer = o.issuer || p.issuer; o.venc = p.venc; o.idx = p.idx; o.emissao = p.emissao;
      o.currentValue = (o.currentValue || 0) + (p.value || 0); o.curQty = (o.curQty || 0) + p.qty; o.active = true;
      active[key] = true;
    }
    for (const p of posTes) {
      const key = p.prod;
      const o = get(key); o.currentValue = (o.currentValue || 0) + (p.value || 0); o.curQty = (o.curQty || 0) + p.qty; o.active = true; o.venc = p.venc;
    }
    const list = [];
    const flows = [];
    for (const o of Object.values(inst)) {
      const sum = (a) => a.reduce((s, x) => s + x.v, 0);
      o.invested = sum(o.buys); o.redeemed = sum(o.sells); o.incomeTotal = sum(o.income); o.capitalTotal = sum(o.capital); o.feeTotal = sum(o.fees);
      o.hasCost = o.invested > 0;
      o.currentValue = o.currentValue || 0;
      o.received = o.redeemed + o.incomeTotal + o.capitalTotal;
      // só calcula resultado quando a B3 informa a aplicação E o que aconteceu depois (resgate, juros ou posição atual)
      o.known = o.hasCost && (o.redeemed > 0 || o.active || o.incomeTotal > 0 || o.capitalTotal > 0);
      o.result = o.known ? o.currentValue + o.received - o.invested - o.feeTotal : null;
      o.resultPct = o.known && o.invested > 0 ? o.result / o.invested : null;
      o.note = !o.hasCost ? (o.active ? 'Aplicação anterior ao histórico (B3 não informa o valor aplicado)' : 'Aplicação anterior ao histórico: só aparece o que foi recebido')
        : (!o.known ? 'A B3 não registrou resgate/vencimento (possível baixa não informada) — fora do resultado' : '');
      o.firstDate = [].concat(o.buys, o.sells, o.income, o.capital).map((x) => x.d).sort()[0] || null;
      o.lastDate = [].concat(o.buys, o.sells, o.income, o.capital).map((x) => x.d).sort().slice(-1)[0] || null;
      if (o.type === 'Tesouro Direto') {
        const left = o.qtyIn - o.qtyOut;
        o.leftQty = left > 0.01 ? left : 0;
        o.active = o.active || o.leftQty > 0;
      }
      if (o.known) {
        for (const b of o.buys) flows.push({ d: b.d, a: -b.v });
        for (const s of o.sells) flows.push({ d: s.d, a: s.v });
        for (const s of o.income) flows.push({ d: s.d, a: s.v });
        for (const s of o.capital) flows.push({ d: s.d, a: s.v });
        for (const s of o.fees) flows.push({ d: s.d, a: -s.v });
      }
      if (o.rows.length || o.active) list.push(o);
    }
    list.sort((a, b) => (b.currentValue - a.currentValue) || (b.lastDate || '').localeCompare(a.lastDate || ''));
    const known = list.filter((o) => o.known);
    const totals = {
      valueKnown: known.reduce((s, o) => s + o.currentValue, 0),
      value: list.reduce((s, o) => s + o.currentValue, 0),
      invested: known.reduce((s, o) => s + o.invested, 0),
      received: list.reduce((s, o) => s + o.received, 0),
      income: list.reduce((s, o) => s + o.incomeTotal, 0),
      result: known.reduce((s, o) => s + o.result, 0),
    };
    return { list, flows, totals };
  }

  // ---------- Linha do tempo ----------
  function buildTimeline(state, R, positions, provents, rf, today) {
    const months = [];
    const start = [R.evs[0] && R.evs[0].d, provents[0] && provents[0].d, rf.flows.map((f) => f.d).sort()[0]].filter(Boolean).sort()[0];
    if (!start) return { months: [] };
    let y = +start.slice(0, 4), m = +start.slice(5, 7);
    const endY = +today.slice(0, 4), endM = +today.slice(5, 7);
    while (y < endY || (y === endY && m <= endM)) { months.push(y + '-' + String(m).padStart(2, '0')); m++; if (m > 12) { m = 1; y++; } }
    const idx = {}; months.forEach((k, i) => { idx[k] = i; });
    const mk = () => ({ buys: 0, sells: 0, prov: 0, byType: {}, byCls: {}, cost: 0, value: null, rfBalance: 0 });
    const rows = months.map((k) => Object.assign(mk(), { m: k }));
    for (const p of R.purchases) { const r = rows[idx[mkey(p.d)]]; if (r) r.buys += p.cost; }
    for (const s of R.sales) { const r = rows[idx[mkey(s.d)]]; if (r) r.sells += s.gross - s.fee; }
    for (const p of provents) {
      if (!p.income) continue;
      const r = rows[idx[mkey(p.d)]]; if (!r) continue;
      r.prov += p.net; r.byType[p.type] = (r.byType[p.type] || 0) + p.net; r.byCls[p.cls] = (r.byCls[p.cls] || 0) + p.net;
    }
    // custo acumulado
    let cum = 0; let ci = 0;
    const cf = R.costFlows.slice().sort((a, b) => a.d.localeCompare(b.d));
    for (const r of rows) {
      const end = r.m + '-31';
      while (ci < cf.length && cf[ci].d <= end) { cum += cf[ci].delta; ci++; }
      r.cost = cum;
    }
    // RF: saldo aplicado estimado (aplicações - resgates), por instrumento
    for (const o of rf.list) {
      const ev = [].concat(o.buys.map((b) => ({ d: b.d, v: b.v })), o.sells.map((s) => ({ d: s.d, v: -Math.min(s.v, Math.max(0, 1e18)) })), o.capital.map((c) => ({ d: c.d, v: -c.v })));
      ev.sort((a, b) => a.d.localeCompare(b.d));
      let bal = 0, i = 0;
      for (const r of rows) {
        const end = r.m + '-31';
        while (i < ev.length && ev[i].d <= end) { bal += ev[i].v; i++; }
        r.rfBalance += Math.max(0, o.known ? bal : 0);
      }
    }
    // valor de mercado mensal (usa série de preços do StatusInvest quando existe)
    const prices = (state.market && state.market.prices) || {};
    const have = Object.keys(prices).filter((k) => prices[k].series && prices[k].series.length);
    if (have.length) {
      const priceAt = (tk, d) => {
        const s = prices[tk].series; // [[yyyymmdd, price]]
        const key = +d.replace(/-/g, '');
        let lo = 0, hi = s.length - 1, r = -1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (s[mid][0] <= key) { r = mid; lo = mid + 1; } else hi = mid - 1; }
        return r < 0 ? null : s[r][1];
      };
      const histAt = (hist, d) => {
        let lo = 0, hi = hist.length - 1, r = -1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (hist[mid].d <= d) { r = mid; lo = mid + 1; } else hi = mid - 1; }
        return r < 0 ? null : hist[r];
      };
      let covered = 0;
      for (const r of rows) {
        const end = r.m === today.slice(0, 7) ? today : r.m + '-31';
        let v = 0;
        for (const p of positions) {
          const h = histAt(p.hist, end);
          if (!h || h.qty <= EPS) continue;
          let pr = prices[p.tk] && prices[p.tk].series.length ? priceAt(p.tk, end) : null;
          if (pr == null && r.m === today.slice(0, 7) && p.price != null) pr = p.price;
          let af = 1; for (const x of p.factors || []) if (x.d > end) af *= x.f; // preços do StatusInvest são ajustados por desdobros/bonificações
          v += pr != null ? h.qty * af * pr : h.cost;
        }
        r.value = v;
      }
      covered = have.length;
      rows.covered = covered;
    }
    return { months: rows };
  }

  // quantidade possuída numa data (para conferir proventos)
  E.qtyAt = (pos, d) => {
    let r = null;
    for (const h of pos.hist) { if (h.d <= d) r = h; else break; }
    return r ? r.qty : 0;
  };

  root.Engine = E;
  if (typeof module !== 'undefined') module.exports = E;
})(typeof window !== 'undefined' ? window : globalThis);
