/* Insights automáticos: leitura da carteira como um investidor experiente faria.
 * Cada insight: { level: 'ok'|'info'|'warn'|'alert', title, text, tab? }  (educacional, não é recomendação) */
(function (root) {
  const F = {
    brl: (x) => (x == null || isNaN(x) ? '—' : x.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })),
    pct: (x, d = 1) => (x == null || isNaN(x) ? '—' : (x * 100).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) + '%'),
    num: (x, d = 2) => (x == null ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: d })),
  };
  const monthsBetween = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));

  function generate(state, M) {
    const out = [];
    const add = (level, title, text, tab) => out.push({ level, title, text, tab });
    if (!M || !M.current || !M.current.length) return out;
    const T = M.totals;
    const cut12 = root.Engine.addDays(M.today, -365);

    // 1) Retorno e comparação com CDI
    if (M.xirrVar != null) {
      let txt = 'Considerando todas as compras, vendas e proventos (taxa interna de retorno), a renda variável rende ' + F.pct(M.xirrVar) + ' ao ano. Resultado total: ' + F.brl(T.varTotalResult) + ' (' + F.pct(T.varTotalPct) + ' sobre o que foi aplicado), sendo ' + F.brl(T.income) + ' só em proventos.';
      let level = 'info';
      if (M.cdi) {
        const diff = M.cdi.vs;
        txt += ' Se cada aporte tivesse ido para o CDI, hoje você teria ' + F.brl(M.cdi.cdiBalance) + ' — a carteira (renda variável + renda fixa com custo conhecido) está ' + (diff >= 0 ? F.brl(diff) + ' À FRENTE' : F.brl(-diff) + ' ATRÁS') + ' do CDI desde ' + M.cdi.period.from.split('-').reverse().join('/') + '.';
        level = diff >= 0 ? 'ok' : 'warn';
      } else txt += ' Atualize o CDI em Ajustes para comparar com a renda fixa.';
      add(level, 'Rentabilidade da carteira', txt, 'resumo');
    }

    // 2) Concentração
    const cur = M.current;
    const totalVar = T.valueVar || 1;
    const top = cur.slice(0, 3);
    const top3 = top.reduce((s, p) => s + p.value, 0) / totalVar;
    const byCls = {};
    cur.forEach((p) => { byCls[p.cls] = (byCls[p.cls] || 0) + p.value; });
    const fiiShare = ((byCls['FIIs'] || 0) + (byCls['Fiagro/Infra'] || 0)) / totalVar;
    const acoesShare = (byCls['Ações'] || 0) / totalVar;
    if (cur[0].weight > 0.2) add('warn', 'Concentração em um único ativo', cur[0].tk + ' pesa ' + F.pct(cur[0].weight) + ' da renda variável. Muitos investidores adotam limites de 10–15% por ativo para que um problema isolado não pese demais.', 'carteira');
    add(fiiShare > 0.6 ? 'warn' : 'info', 'Composição: ' + F.pct(fiiShare, 0) + ' em fundos, ' + F.pct(acoesShare, 0) + ' em ações',
      'Os 3 maiores ativos (' + top.map((p) => p.tk).join(', ') + ') somam ' + F.pct(top3, 0) + ' da renda variável. ' +
      (fiiShare > 0.6 ? 'A carteira é dominada por fundos imobiliários/Fiagro — boa para renda mensal, mas boa parte é "papel" (CRI/CRA), muito sensível à Selic, ao crédito e à inadimplência. Diversificar entre papel, tijolo/logística e ações de crescimento reduz esse risco comum.' : 'A mistura está relativamente equilibrada entre renda (fundos) e crescimento (ações).'), 'carteira');

    // 3) Renda passiva
    const inc12 = T.income12;
    const costHeld = T.costVar || 1;
    const yoc = inc12 / costHeld;
    const dy = inc12 / totalVar;
    const months = M.timeline.months || [];
    const cal = {};
    M.provents.filter((p) => p.income).forEach((p) => { const y = p.d.slice(0, 4); cal[y] = (cal[y] || 0) + p.net; });
    const yNow = M.today.slice(0, 4), yPrev = String(+yNow - 1);
    let growth = '';
    if (cal[yPrev] && cal[yNow]) {
      const frac = (Date.parse(M.today) - Date.parse(yNow + '-01-01')) / (365 * 86400000);
      growth = ' Em ' + yNow + ' você já recebeu ' + F.brl(cal[yNow]) + ' (' + F.pct(cal[yNow] / cal[yPrev] - 1, 0) + ' vs. ' + F.brl(cal[yPrev]) + ' de ' + yPrev + ' inteiro; ano ' + F.pct(frac, 0) + ' decorrido).';
    }
    let cdi12 = null;
    if (state.market && state.market.cdi) { const f = root.Engine.cdiFactor(state, cut12, M.today); if (f) cdi12 = f - 1; }
    add(yoc > 0.1 ? 'ok' : 'info', 'Renda passiva: ' + F.brl(inc12 / 12) + ' por mês',
      'Nos últimos 12 meses os proventos somaram ' + F.brl(inc12) + ': ' + F.pct(yoc) + ' sobre o custo (yield on cost) e ' + F.pct(dy) + ' sobre o valor de mercado.' +
      (cdi12 != null ? ' O CDI no mesmo período foi ' + F.pct(cdi12) + ' (bruto, antes do IR) — lembre que proventos de FII e dividendos de ações são isentos para pessoa física, o que melhora a comparação.' : '') + growth, 'proventos');

    // 4) Aportes
    const last12 = months.slice(-12);
    if (last12.length) {
      const buys12 = last12.reduce((s, m) => s + m.buys, 0);
      const prov12 = last12.reduce((s, m) => s + m.prov, 0);
      const first = M.purchases.map((p) => p.d).sort()[0];
      add('info', 'Ritmo de aportes: ' + F.brl(buys12 / 12) + ' por mês',
        'Em 12 meses foram ' + F.brl(buys12) + ' em compras. Os proventos de ' + F.brl(prov12) + ' equivalem a ' + F.pct(buys12 ? prov12 / buys12 : 0, 0) + ' desse aporte — ou seja, ' + (prov12 / (buys12 || 1) > 0.5 ? 'a carteira já "se alimenta" de boa parte do que você coloca.' : 'a maior parte do crescimento ainda vem do seu dinheiro novo; o efeito bola de neve vem com o tempo.') +
        (first ? ' Você investe desde ' + first.split('-').reverse().join('/') + ' (' + Math.round(monthsBetween(first, M.today) / 12 * 10) / 10 + ' anos).' : ''), 'resumo');
    }

    // 5) Prejuízos latentes / preço médio acima do mercado
    const under = cur.filter((p) => p.unrealizedPct != null && p.unrealizedPct < -0.1 && p.cost > 300).sort((a, b) => a.unrealized - b.unrealized);
    if (under.length) {
      const tot = under.reduce((s, p) => s + p.unrealized, 0);
      const lines = under.slice(0, 4).map((p) => p.tk + ' ' + F.pct(p.unrealizedPct, 0) + ' (preço médio ' + F.brl(p.pm) + ' vs. ' + F.brl(p.price) + ')').join('; ');
      const comp = under.slice(0, 4).map((p) => p.tk + ' ' + F.pct(p.totalResultPct, 0)).join('; ');
      add('warn', under.length + ' ativos com queda acima de 10% sobre o preço médio',
        lines + '. Perdas de papel somam ' + F.brl(tot) + '. Mas olhe o retorno total (valor + proventos recebidos − aportes): ' + comp + '. Em fundos que distribuem muito, o provento amortece a queda — o que importa é se a distribuição se sustenta e se o preço está caindo por deterioração do ativo ou só por juros altos.', 'carteira');
    }

    // 6) Posições pequenas
    const dust = cur.filter((p) => p.value < 150);
    if (dust.length >= 2) add('info', dust.length + ' posições com menos de R$ 150', dust.map((p) => p.tk + ' (' + F.brl(p.value) + ')').join(', ') + '. Posições minúsculas dão trabalho, geram pouco provento e não movem o resultado. Ou você reforça (se acredita na tese) ou consolida o dinheiro em ativos que já têm peso.', 'carteira');

    // 7) Vendas
    const sales = M.sales.filter((s) => s.kind !== 'Leilão de fração');
    if (sales.length) {
      const wins = sales.filter((s) => s.result > 0), losses = sales.filter((s) => s.result < 0);
      const gain = wins.reduce((s, x) => s + x.result, 0), loss = losses.reduce((s, x) => s + x.result, 0);
      const worst = losses.slice().sort((a, b) => a.result - b.result).slice(0, 3);
      const rate = wins.length / sales.length;
      // concentração de vendas num mês
      const byM = {}; sales.forEach((s) => { byM[s.d.slice(0, 7)] = (byM[s.d.slice(0, 7)] || 0) + 1; });
      const peak = Object.entries(byM).sort((a, b) => b[1] - a[1])[0];
      add('info', 'Vendas: ' + F.brl(gain) + ' de lucro e ' + F.brl(-loss) + ' de prejuízo',
        wins.length + ' vendas no lucro e ' + losses.length + ' no prejuízo (' + F.pct(rate, 0) + ' de acerto). Resultado líquido realizado: ' + F.brl(gain + loss) + '. ' +
        (worst.length ? 'Maiores perdas: ' + worst.map((s) => s.tk + ' ' + F.brl(s.result) + ' (' + s.d.split('-').reverse().join('/') + ')').join('; ') + '. ' : '') +
        (peak && peak[1] >= 8 ? 'Em ' + peak[0].split('-').reverse().join('/') + ' houve ' + peak[1] + ' vendas — parece uma limpeza de carteira (encerrar posições pequenas/antigas). Isso é saudável quando redireciona o dinheiro, mas realize prejuízo sabendo que ele vira crédito fiscal: veja Vendas & IR.' : ''), 'vendas');
    }

    // 8) IR / prejuízo a compensar
    const carry = M.tax.carry || {};
    const carries = Object.entries(carry).filter(([, v]) => v > 1);
    if (carries.length) add('ok', 'Prejuízo acumulado para compensar IR futuro',
      carries.map(([c, v]) => c + ': ' + F.brl(v)).join(' · ') + '. Prejuízos em vendas podem abater lucros futuros da MESMA categoria (ações com ações, FII com FII, day trade com day trade) — por isso devem constar na declaração mesmo sem imposto devido. Guarde as notas.', 'vendas');
    const byMonthSales = {};
    M.sales.filter((s) => s.cls === 'Ações' && s.kind !== 'Day trade').forEach((s) => { byMonthSales[s.d.slice(0, 7)] = (byMonthSales[s.d.slice(0, 7)] || 0) + s.gross; });
    const maxMonth = Math.max(0, ...Object.values(byMonthSales));
    if (maxMonth > 0) add(maxMonth > 20000 ? 'warn' : 'ok', 'Isenção de R$ 20 mil/mês em vendas de ações',
      'Seu maior mês de vendas de ações foi ' + F.brl(maxMonth) + (maxMonth > 20000 ? ' — acima do limite: lucros naquele mês têm IR de 15%.' : ' — dentro do limite. Lucro em ações vendidas até R$ 20 mil no mês é isento. FIIs/Fiagro não têm essa isenção: lucro de venda paga 20%.'), 'vendas');

    // 9) Papéis sem proventos
    const nopay = cur.filter((p) => p.prov12 === 0 && p.value > 100 && p.cls !== 'Direitos');
    if (nopay.length) add('info', nopay.length + ' ativos sem proventos nos últimos 12 meses', nopay.map((p) => p.tk).join(', ') + '. Se a tese é crescimento, tudo bem; se a ideia era renda, vale reavaliar. Dinheiro parado sem pagar nem valorizar é custo de oportunidade contra o CDI.', 'carteira');

    // 10) Melhores pagadores
    const payers = cur.filter((p) => p.yoc12 != null && p.cost > 300).sort((a, b) => b.yoc12 - a.yoc12);
    if (payers.length >= 3) add('ok', 'Quem mais paga sobre o que você investiu',
      payers.slice(0, 3).map((p) => p.tk + ' ' + F.pct(p.yoc12) + ' (yield on cost 12m)').join('; ') + '. Menores: ' + payers.slice(-2).map((p) => p.tk + ' ' + F.pct(p.yoc12)).join('; ') + '.', 'proventos');

    // 11) Renda fixa
    const rfCur = M.rf.list.filter((o) => o.currentValue > 0);
    if (rfCur.length) {
      const rfVal = rfCur.reduce((s, o) => s + o.currentValue, 0);
      const share = rfVal / (rfVal + T.valueVar);
      let txt = 'Renda fixa soma ' + F.brl(rfVal) + ' (' + F.pct(share, 0) + ' do patrimônio) em ' + rfCur.length + ' CDBs. ';
      const withIdx = [];
      if (state.market && state.market.cdi) {
        for (const o of rfCur) {
          if (!o.emissao || !o.invested) continue;
          const f = root.Engine.cdiFactor(state, o.emissao, M.today);
          if (f && f > 1.01) { const eff = (o.currentValue / o.invested - 1) / (f - 1); withIdx.push(o.key.split(' - ')[1] + ' ≈ ' + F.pct(eff, 0) + ' do CDI'); }
        }
      }
      if (withIdx.length) txt += 'Rentabilidade efetiva até agora: ' + withIdx.join('; ') + '. ';
      txt += 'O valor da posição vem da curva (bruto de IR): no resgate incide IR regressivo (22,5% até 180 dias … 15% após 720 dias). ';
      txt += share < 0.25 ? 'Como reserva de emergência/estabilidade, o peso parece baixo para o tamanho da renda variável — convém definir quanto é reserva e quanto é risco.' : 'O colchão em renda fixa dá estabilidade e liquidez para aproveitar quedas.';
      add('info', 'Renda fixa e reserva', txt, 'rf');
    }

    // 12) Aluguel de ações
    const alug = M.provents.filter((p) => p.type === 'Aluguel');
    const reemb = M.provents.filter((p) => p.type === 'Reembolso');
    if (alug.length || reemb.length) {
      const a = alug.reduce((s, p) => s + p.net, 0), r = reemb.reduce((s, p) => s + p.net, 0);
      add('info', 'Aluguel de ações (BTC) rendeu ' + F.brl(a),
        'Você já ganhou ' + F.brl(a) + ' de taxa de aluguel e recebeu ' + F.brl(r) + ' em "reembolsos" (proventos que o tomador repassa quando o papel emprestado paga dividendo/JCP). Atenção: dividendos reembolsados podem vir com IR retido diferente do dividendo direto, e ações emprestadas não ficam disponíveis para venda no mesmo dia.', 'proventos');
    }

    // 13) Próximos proventos
    const next30 = M.upcoming.filter((u) => u.d >= M.today && u.d <= root.Engine.addDays(M.today, 31));
    if (M.upcoming.length) {
      const tot = M.upcoming.reduce((s, u) => s + u.net, 0);
      const t30 = next30.reduce((s, u) => s + u.net, 0);
      add('ok', F.brl(tot) + ' a receber já anunciados', 'Nos próximos 30 dias entram ' + F.brl(t30) + ' em ' + next30.length + ' pagamentos; no total estão previstos ' + M.upcoming.length + ' pagamentos até ' + M.upcoming[M.upcoming.length - 1].d.split('-').reverse().join('/') + '.', 'proventos');
    }

    // 14) JCP e IR
    if (T.ir > 20) add('info', 'IR retido em JCP: ' + F.brl(T.ir), 'Os juros sobre capital próprio chegam com 15% de IR retido na fonte (já descontado). Dividendos e rendimentos de FII não sofrem retenção. Em carteira de renda, ações que pagam via JCP rendem um pouco menos que o valor anunciado.', 'proventos');

    // 15) Eventos corporativos / mudanças de ticker
    const nAl = (M.aliases || []).length;
    const ev = { desdobro: 0, bonificacao: 0, grupamento: 0, conversao: 0 };
    for (const p of M.positions) for (const l of p.log) { if (l.label === 'Desdobramento') ev.desdobro++; else if (l.label === 'Bonificação') ev.bonificacao++; else if (l.label.startsWith('Grupamento')) ev.grupamento++; else if (l.label.startsWith('Recebido de')) ev.conversao++; }
    add('info', 'Eventos corporativos tratados automaticamente',
      ev.desdobro + ' desdobramentos, ' + ev.bonificacao + ' bonificações, ' + ev.grupamento + ' grupamentos e ' + ev.conversao + ' incorporações/mudanças de ticker ' + '(' + (M.aliases || []).map((a) => a.from + '→' + a.to).join(', ') + '). O preço médio foi recalculado em cada um: desdobramento e grupamento não mudam o custo total; bonificação entra com custo zero (conservador — se a empresa informou custo por ação, edite em Ajustes).', 'ajustes');

    // 16) Qualidade dos dados
    const pend = M.anomalies.filter((a) => a.type === 'sem-historico' || a.type === 'conciliado' || a.type === 'sobra' || a.type === 'diverge');
    if (pend.length) add('warn', pend.length + ' pendências de histórico', 'Há ativos cujas compras antigas não aparecem nos relatórios da B3 (que só voltam até nov/2019 ou não incluem a Nu/Easynvest). Para esses o app estimou o custo sem inventar lucro. Informe o preço médio real em Ajustes › Pendências para o lucro/prejuízo e o IR ficarem exatos: ' + pend.slice(0, 8).map((a) => a.tk).join(', ') + (pend.length > 8 ? '…' : '') + '.', 'ajustes');

    // 17) Taxas
    if (T.fees) add('ok', 'Custos de negociação baixíssimos', 'Estimativa de taxas da B3 (liquidação + negociação, sem corretagem) em toda a história: ' + F.brl(T.fees) + ' (' + F.pct(T.fees / (T.investedVar || 1), 2) + ' do aportado). Sem corretagem, a taxa deixa de ser fator de decisão — o que sobra é custo de gestão dos fundos (taxa de administração) que não aparece aqui.', 'ajustes');

    const order = { alert: 0, warn: 1, info: 2, ok: 3 };
    return out;
  }

  root.Insights = { generate, F };
})(typeof window !== 'undefined' ? window : globalThis);
