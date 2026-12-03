/* Interface do app de investimentos */
(function () {
  const F = Insights.F;
  const brl = F.brl, pct = F.pct, num = F.num;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dBR = (d) => (d ? d.split('-').reverse().join('/') : '');
  const MON = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const mlabel = (m) => MON[+m.slice(5, 7) - 1] + '/' + m.slice(2, 4);
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const $ = (s, r) => (r || document).querySelector(s);
  const delta = (x, txt) => (x > 0.005 ? '<span class="pos">▲ ' + txt + '</span>' : x < -0.005 ? '<span class="neg">▼ ' + txt + '</span>' : '<span class="mut">' + txt + '</span>');
  const money = (x) => '<span class="' + (x > 0.005 ? 'pos' : x < -0.005 ? 'neg' : '') + '">' + brl(x) + '</span>';
  const CLS_COLOR = { 'Ações': '--s1', 'FIIs': '--s2', 'Fiagro/Infra': '--s3', 'ETFs': '--s4', 'BDRs': '--s5', 'Renda fixa': '--s6', 'Tesouro Direto': '--s7', 'Direitos': '--s8' };
  const TABS = [['resumo', 'Resumo'], ['carteira', 'Carteira'], ['proventos', 'Proventos'], ['vendas', 'Vendas & IR'], ['rf', 'Renda fixa'], ['insights', 'Insights'], ['ajustes', 'Ajustes']];

  const emptyState = () => ({ v: 1, raw: { neg: [], mov: [], pos: null, eventos: [] }, adjustments: {}, settings: {}, market: {}, meta: { imports: [] } });
  const App = {
    state: emptyState(), M: null, ins: [], tab: 'resumo', charts: [], specs: [], sort: { key: 'value', dir: -1 }, filter: { cls: 'Todos', closed: false, year: 'Todos', salesYear: 'Todos', salesRes: 'Todos' },
    driveMsg: '', pushTimer: null,
  };
  window.App = App;

  // Até quando o app foi alimentado: data de exportação dos relatórios importados (do nome do arquivo)
  // e a data do último lançamento que existe nos dados.
  function feedInfo() {
    const S = App.state, raw = S.raw;
    const imps = (S.meta && S.meta.imports) || [];
    const last = (rows, f) => rows.reduce((m, r) => (r[f] && r[f] > m ? r[f] : m), '');
    const lastNeg = last(raw.neg, 'd'), lastMov = last(raw.mov, 'd');
    const exp = imps.filter((i) => i.asOf && ['negociacao', 'movimentacao', 'posicao'].includes(i.kind)).map((i) => i.asOf);
    if (raw.pos && raw.pos.asOf) exp.push(raw.pos.asOf);
    const until = exp.sort().pop() || [lastNeg, lastMov].sort().pop() || '';
    const lastAt = imps.length ? imps[imps.length - 1].at : null;
    return { until, lastNeg, lastMov, lastAt };
  }
  App.feedInfo = feedInfo;
  const hasData = () => (App.state.raw.neg.length + App.state.raw.mov.length) > 0;

  // ---------- toast ----------
  let toastT;
  const toast = (msg, ms = 4200) => {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
  };

  // ---------- persistência ----------
  App.save = async () => {
    App.state.meta = App.state.meta || {};
    App.state.meta.savedAt = new Date().toISOString();
    try { await Local.set('state', App.state); } catch (e) { toast('Não consegui salvar no navegador: ' + e.message); }
    schedulePush();
  };
  function schedulePush() {
    if (!Google.signedIn()) { drawSync(); return; }
    clearTimeout(App.pushTimer);
    App.driveMsg = 'salvando…'; drawSync();
    App.pushTimer = setTimeout(async () => {
      try { await DriveSync.push(App.state); App.driveMsg = 'salvo às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }
      catch (e) { App.driveMsg = 'erro ao salvar no Drive'; toast(e.message); }
      drawSync();
    }, 2500);
  }
  App.recompute = () => {
    try {
      App.M = hasData() ? Engine.compute(App.state) : null;
      App.ins = App.M ? Insights.generate(App.state, App.M) : [];
    } catch (e) { console.error(e); toast('Erro no cálculo: ' + e.message, 9000); App.M = null; }
  };
  App.commit = async () => { App.recompute(); await App.save(); App.render(); };

  // ---------- cabeçalho ----------
  function drawTabs() {
    $('#tabs').innerHTML = TABS.map(([id, l]) => '<button class="tab" role="tab" data-tab="' + id + '" aria-selected="' + (App.tab === id) + '">' + l + (id === 'insights' && App.ins.filter((i) => i.level === 'warn').length ? ' <span class="badge warn">' + App.ins.filter((i) => i.level === 'warn').length + '</span>' : '') + '</button>').join('');
  }
  function drawAuth() {
    const box = $('#authBox');
    if (Google.signedIn() && Google.user) box.innerHTML = '<span class="avatar">' + (Google.user.picture ? '<img src="' + esc(Google.user.picture) + '" alt="" referrerpolicy="no-referrer">' : '') + '<span>' + esc((Google.user.name || '').split(' ')[0]) + '</span><button class="btn small ghost" data-act="logout">Sair</button></span>';
    else if (Google.signedIn()) box.innerHTML = '<button class="btn small ghost" data-act="logout">Sair do Google</button>';
    else box.innerHTML = '<button class="btn primary" data-act="login">Entrar com Google</button>';
  }
  function drawSync() {
    const el = $('#syncStatus'); if (!el) return;
    el.textContent = Google.signedIn() ? '☁ Drive: ' + (App.driveMsg || 'conectado') : 'Dados só neste navegador';
    const fe = $('#feedStatus');
    if (fe) { const f = hasData() ? feedInfo() : null; fe.textContent = f && f.until ? 'B3 até ' + dBR(f.until) : ''; fe.title = f ? 'Último relatório importado exportado em ' + dBR(f.until) + '. No próximo download peça a partir dessa data.' : ''; }
  }

  // ---------- gráficos ----------
  const axisFmt = (v) => (Math.abs(v) >= 1000 ? (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : v.toLocaleString('pt-BR'));
  function chart(id, config, cls) {
    App.specs.push({ id, config });
    return '<div class="chart ' + (cls || '') + '"><canvas id="' + id + '" role="img" aria-label="Gráfico"></canvas></div>';
  }
  function baseOpts(extra) {
    const o = {
      responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { color: css('--ink2'), boxWidth: 10, boxHeight: 10, usePointStyle: true, font: { size: 12 } } },
        tooltip: { callbacks: { label: (c) => ' ' + c.dataset.label + ': ' + brl(c.parsed.y != null ? c.parsed.y : c.parsed.x) } },
      },
      scales: {
        x: { ticks: { color: css('--muted'), maxRotation: 0, autoSkip: true, font: { size: 11 } }, grid: { display: false }, border: { color: css('--line') } },
        y: { ticks: { color: css('--muted'), callback: axisFmt, font: { size: 11 } }, grid: { color: css('--grid') }, border: { display: false } },
      },
    };
    if (extra && extra.indexAxis === 'y') {
      o.scales = {
        x: { ticks: { color: css('--muted'), callback: axisFmt, font: { size: 11 } }, grid: { color: css('--grid') }, border: { display: false } },
        y: { ticks: { color: css('--ink2'), font: { size: 12 } }, grid: { display: false }, border: { color: css('--line') } },
      };
    }
    return merge(o, extra || {});
  }
  function merge(a, b) { for (const k of Object.keys(b)) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k]) merge(a[k], b[k]); else a[k] = b[k]; } return a; }
  function mountCharts() {
    App.charts.forEach((c) => c.destroy()); App.charts = [];
    for (const s of App.specs) {
      const el = document.getElementById(s.id); if (!el) continue;
      try { App.charts.push(new Chart(el, s.config)); } catch (e) { console.error(e); }
    }
    App.specs = [];
  }
  const rgba = (varName, a) => { const c = css(varName); return c.startsWith('#') ? c + Math.round(a * 255).toString(16).padStart(2, '0') : c; };

  // ---------- views ----------
  const kpi = (label, value, d) => '<div class="card kpi"><div class="l">' + label + '</div><div class="v">' + value + '</div><div class="d">' + (d || '') + '</div></div>';

  function onboarding() {
    return '<div class="drop" id="drop"><h2>Traga seus relatórios da B3</h2><p>Arraste aqui as planilhas (.xlsx) baixadas da <b>Área do Investidor da B3</b> — o app reconhece sozinho qual é qual e guarda tudo no seu navegador (e no seu Google Drive, se você entrar com a conta Google).</p>' +
      '<div class="steps"><div class="step"><b>1. Negociação</b>Extratos › Negociação: todas as compras e vendas.</div><div class="step"><b>2. Movimentação</b>Extratos › Movimentação: proventos, desdobramentos, bonificações, subscrições, renda fixa.</div><div class="step"><b>3. Posição</b>Extratos › Posição: o que você tem hoje (confere os cálculos).</div><div class="step"><b>4. Proventos (opcional)</b>Extratos › Proventos: o que ainda vai receber.</div></div>' +
      '<button class="btn primary" data-act="pick-files">Escolher arquivos</button><p class="sub" style="margin-top:12px">Dica: peça o período mais longo possível (desde 2019) em Negociação e Movimentação. A B3 só guarda histórico a partir de novembro/2019.</p></div>';
  }

  function viewResumo() {
    const M = App.M, T = M.totals;
    const k = [];
    k.push(kpi('Patrimônio total', brl(T.value), 'Renda variável ' + brl(T.valueVar) + ' · Renda fixa ' + brl(T.rfValue)));
    k.push(kpi('Investido (custo atual)', brl(T.costVar), delta(T.unrealizedVar, brl(T.unrealizedVar) + ' (' + pct(T.costVar ? T.unrealizedVar / T.costVar : 0) + ') não realizado')));
    k.push(kpi('Retorno total (renda variável)', '<span class="' + (T.varTotalResult >= 0 ? 'pos' : 'neg') + '">' + brl(T.varTotalResult) + '</span>', pct(T.varTotalPct) + ' sobre ' + brl(T.investedVar) + ' aportados' + (M.xirrVar != null ? ' · ' + pct(M.xirrVar) + ' a.a.' : '')));
    k.push(kpi('Proventos recebidos', brl(T.income), brl(T.income12) + ' em 12 meses (' + brl(T.income12 / 12) + '/mês)'));
    k.push(kpi('Resultado de vendas', '<span class="' + (T.realized >= 0 ? 'pos' : 'neg') + '">' + brl(T.realized) + '</span>', M.sales.length + ' vendas · ' + M.sales.filter((s) => s.result > 0).length + ' no lucro'));
    if (M.cdi) k.push(kpi('Carteira x CDI', delta(M.cdi.vs, brl(Math.abs(M.cdi.vs))), 'CDI acumulado desde ' + dBR(M.cdi.period.from) + ': ' + pct(M.cdi.cdiPeriod)));
    else k.push(kpi('Rentabilidade (TIR)', M.xirrAll != null ? pct(M.xirrAll) + ' a.a.' : '—', 'Atualize o CDI em Ajustes para comparar'));

    const tl = M.timeline.months || [];
    const hasVal = tl.some((r) => r.value != null);
    let cum = 0;
    const evo = chart('c-evo', {
      type: 'line',
      data: {
        labels: tl.map((r) => mlabel(r.m)),
        datasets: [
          { label: 'Capital investido em renda variável (custo)', data: tl.map((r) => r.cost), borderColor: css('--s1'), backgroundColor: rgba('--s1', 0.12), fill: true, pointRadius: 0, tension: 0.25, borderWidth: 2 },
          hasVal ? { label: 'Valor de mercado', data: tl.map((r) => (r.value == null ? null : r.value)), borderColor: css('--s2'), pointRadius: 0, tension: 0.25, borderWidth: 2 } : null,
          { label: 'Proventos acumulados', data: tl.map((r) => (cum += r.prov)), borderColor: css('--s3'), borderDash: [5, 4], pointRadius: 0, tension: 0.25, borderWidth: 2 },
        ].filter(Boolean),
      },
      options: baseOpts({ plugins: { tooltip: { callbacks: { label: (c) => ' ' + c.dataset.label + ': ' + brl(c.parsed.y) } } } }),
    });

    const cls = {};
    M.current.forEach((p) => { cls[p.cls] = (cls[p.cls] || 0) + p.value; });
    if (T.rfValue > 0) cls['Renda fixa'] = T.rfValue;
    const names = Object.keys(cls).sort((a, b) => cls[b] - cls[a]);
    const totalAll = names.reduce((s, n) => s + cls[n], 0);
    const aloc = chart('c-aloc', {
      type: 'doughnut',
      data: { labels: names, datasets: [{ data: names.map((n) => cls[n]), backgroundColor: names.map((n) => css(CLS_COLOR[n] || '--s8')), borderColor: css('--surface'), borderWidth: 2 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'right', labels: { color: css('--ink2'), usePointStyle: true, boxWidth: 10, font: { size: 12 }, generateLabels: (ch) => ch.data.labels.map((l, i) => ({ text: l + ' · ' + pct(ch.data.datasets[0].data[i] / totalAll, 0), fontColor: css('--ink2'), fillStyle: ch.data.datasets[0].backgroundColor[i], strokeStyle: ch.data.datasets[0].backgroundColor[i], index: i })) } }, tooltip: { callbacks: { label: (c) => ' ' + c.label + ': ' + brl(c.parsed) + ' (' + pct(c.parsed / totalAll) + ')' } } } },
    }, 'short');

    const top = App.ins.filter((i) => i.level === 'warn' || i.level === 'info').slice(0, 3);
    const upc = M.upcoming.filter((u) => u.d >= M.today).slice(0, 8);
    const fi = feedInfo();
    return '<div class="h-row"><div><h1>Resumo</h1><div class="sub">Posição de ' + dBR(M.today) + ' · ' + M.current.length + ' ativos em carteira' + (M.nGaps ? ' · ' + M.nGaps + ' ajustes de histórico' : '') + '</div></div></div>' +
      '<div class="ibox feed"><b>📅 Alimentado com dados da B3 até ' + dBR(fi.until) + '.</b> No próximo download, peça os relatórios <b>a partir de ' + dBR(fi.until) + '</b> — pode repetir esse dia: o app não duplica o que já entrou e completa o que chegou depois.</div>' +
      '<div class="grid kpis">' + k.join('') + '</div>' +
      '<div class="grid g2"><div class="card"><h2>Evolução da renda variável</h2><p class="note">' + (hasVal ? 'Valor de mercado calculado com a série de preços do StatusInvest (quando disponível; antes disso usa o custo).' : 'Sem cotações históricas: mostrando só o custo acumulado das ações/fundos (renda fixa fica de fora porque a B3 não informa todas as aplicações). Sincronize o StatusInvest em Ajustes para ver o valor de mercado ao longo do tempo.') + '</p>' + evo + '</div>' +
      '<div class="card"><h2>Onde está o dinheiro</h2><p class="note">Por classe de ativo, a valor de mercado.</p>' + aloc + '</div></div>' +
      '<div class="grid g2" style="margin-top:14px">' + provMonthlyCard(24) +
      '<div class="card"><h2>Próximos proventos</h2><p class="note">Já anunciados (relatório de Proventos da B3).</p>' + (upc.length ? '<div class="table-wrap"><table><tbody>' + upc.map((u) => '<tr><td>' + dBR(u.d) + '</td><td><span class="tk">' + esc(u.tk) + '</span></td><td style="text-align:left" class="mut">' + esc(u.tipo.replace(/Reembolso - /i, 'Reemb. ')) + '</td><td>' + brl(u.net) + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="empty">Nada anunciado. Importe o relatório de Proventos.</div>') + '</div></div>' +
      '<div class="sec"><h2>O que chamou atenção</h2><div class="sub">Leitura automática da carteira (educacional, não é recomendação)</div>' + top.map(insHtml).join('') + '<a class="btn small" data-tab="insights">Ver todos os insights →</a></div>';
  }

  function insHtml(i) {
    const ic = { ok: '✓', info: 'i', warn: '!', alert: '!!' }[i.level];
    return '<div class="ins ' + i.level + '"><div class="ic">' + ic + '</div><div><h3>' + esc(i.title) + '</h3><p>' + esc(i.text) + '</p>' + (i.tab ? '<a data-tab="' + i.tab + '">Ver detalhes →</a>' : '') + '</div></div>';
  }

  const PTYPES = ['Rendimento', 'Dividendo', 'JCP', 'Reembolso', 'Aluguel'];
  function provMonthlyCard(n) {
    const M = App.M;
    const rows = (M.timeline.months || []).slice(-n);
    const vals = rows.map((r) => r.prov);
    const all = M.timeline.months || [];
    const base = all.length - rows.length;
    const avg12 = rows.map((_, i) => { const w = all.slice(Math.max(0, base + i - 11), base + i + 1); return w.reduce((s, r) => s + r.prov, 0) / w.length; });
    const ds = PTYPES.map((t, i) => ({ type: 'bar', label: t, data: rows.map((r) => r.byType[t] || 0), backgroundColor: css('--s' + (i + 1)), stack: 's', borderSkipped: false, borderRadius: 0, order: 2 })).filter((d) => d.data.some((x) => x));
    ds.push({ type: 'line', label: 'Média móvel 12 meses', data: avg12, borderColor: css('--ink'), borderWidth: 2, pointRadius: 0, tension: 0.3, order: 1 });
    return '<div class="card"><h2>Proventos por mês</h2><p class="note">Últimos ' + n + ' meses, valor líquido recebido por tipo.</p>' +
      chart('c-prov-' + n + '-' + Math.random().toString(36).slice(2, 6), { type: 'bar', data: { labels: rows.map((r) => mlabel(r.m)), datasets: ds }, options: baseOpts({ scales: { x: { stacked: true }, y: { stacked: true } } }) }) + '</div>';
  }

  // ---- Carteira ----
  function viewCarteira() {
    const M = App.M;
    const classes = ['Todos'].concat([...new Set(M.current.map((p) => p.cls))]);
    let list = M.current.filter((p) => App.filter.cls === 'Todos' || p.cls === App.filter.cls);
    const { key, dir } = App.sort;
    const val = (p) => ({ tk: p.tk, qty: p.qty, pm: p.pm, price: p.price || 0, value: p.value, cost: p.cost, result: p.unrealized, pct: p.unrealizedPct == null ? -9 : p.unrealizedPct, prov12: p.prov12, yoc: p.yoc12 == null ? -1 : p.yoc12, weight: p.weight, total: p.totalResult }[key]);
    list = list.slice().sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir; });
    const th = (k, l, t) => '<th class="sortable" data-sort="' + k + '" title="' + (t || '') + '">' + l + (App.sort.key === k ? (App.sort.dir > 0 ? ' ▲' : ' ▼') : '') + '</th>';
    const tot = list.reduce((a, p) => ({ value: a.value + p.value, cost: a.cost + p.cost, prov12: a.prov12 + p.prov12, total: a.total + p.totalResult }), { value: 0, cost: 0, prov12: 0, total: 0 });
    const rows = list.map((p) => {
      const flag = p.flags.includes('estimado') || p.flags.includes('custo-evento') ? '<span class="badge warn" title="Parte do custo foi estimada (histórico incompleto). Veja Ajustes › Pendências.">custo estimado</span>' : '';
      return '<tr class="click" data-open="' + esc(p.tk) + '"><td><span class="tk">' + esc(p.tk) + '</span><span class="badge">' + esc(p.cls) + '</span>' + flag + '<span class="nm">' + esc(p.name) + '</span></td><td>' + num(p.qty, 2) + '</td><td>' + brl(p.pm) + '</td><td>' + (p.price != null ? brl(p.price) : '—') + '</td><td>' + brl(p.value) + '</td><td>' + brl(p.cost) + '</td>' +
        '<td>' + delta(p.unrealized, brl(p.unrealized)) + '<br><span class="sub">' + pct(p.unrealizedPct) + '</span></td><td>' + brl(p.prov12) + '</td><td title="Proventos 12m ÷ custo">' + pct(p.yoc12) + '</td>' +
        '<td><div class="bar"><i style="width:' + Math.min(100, p.weight * 100 * 3) + '%"></i></div><span class="sub">' + pct(p.weight) + '</span></td></tr>';
    }).join('');
    const closed = M.closed;
    const closedRows = closed.map((p) => '<tr class="click" data-open="' + esc(p.tk) + '"><td><span class="tk">' + esc(p.tk) + '</span><span class="badge">' + esc(p.cls) + '</span>' + (p.becameTo ? '<span class="badge warn">virou ' + esc(p.becameTo) + '</span>' : '') + '<span class="nm">' + esc(p.name) + '</span></td><td>' + dBR(p.firstDate) + '</td><td>' + dBR(p.lastDate) + '</td><td>' + brl(p.buyCost) + '</td><td>' + brl(p.sellProceeds) + '</td><td>' + brl(p.prov) + '</td><td>' + delta(p.totalResult, brl(p.totalResult)) + '</td></tr>').join('');
    const closedTot = closed.reduce((s, p) => s + p.totalResult, 0);
    return '<div class="h-row"><div><h1>Carteira</h1><div class="sub">Preço médio ponderado com as taxas da B3 incluídas. Clique num ativo para ver tudo sobre ele.</div></div></div>' +
      '<div class="chips">' + classes.map((c) => '<button class="chip" data-cls="' + esc(c) + '" aria-pressed="' + (App.filter.cls === c) + '">' + esc(c) + '</button>').join('') + '</div>' +
      '<div class="table-wrap"><table><thead><tr>' + th('tk', 'Ativo') + th('qty', 'Qtde') + th('pm', 'Preço médio', 'Custo total ÷ quantidade, incluindo taxas') + th('price', 'Cotação') + th('value', 'Valor') + th('cost', 'Custo') + th('result', 'Resultado', 'Valor atual − custo (não realizado)') + th('prov12', 'Proventos 12m') + th('yoc', 'Yield s/ custo', 'Proventos 12m ÷ custo') + th('weight', 'Peso') + '</tr></thead><tbody>' + rows + '</tbody>' +
      '<tfoot><tr><td><b>Total (' + list.length + ')</b></td><td></td><td></td><td></td><td><b>' + brl(tot.value) + '</b></td><td><b>' + brl(tot.cost) + '</b></td><td><b>' + money(tot.value - tot.cost) + '</b></td><td><b>' + brl(tot.prov12) + '</b></td><td></td><td></td></tr></tfoot></table></div>' +
      '<p class="sub">Cotações: ' + (M.current.some((p) => p.priceSrc === 'StatusInvest') ? 'StatusInvest (sincronizado) e relatório de posição da B3' : 'fechamento do relatório de posição da B3 (' + dBR(App.state.raw.pos && App.state.raw.pos.asOf) + ')') + '. Ações emprestadas (aluguel) continuam sendo suas e estão incluídas.</p>' +
      '<div class="sec"><details ' + (App.filter.closed ? 'open' : '') + ' data-details="closed"><summary>Ativos que você já vendeu ou que viraram outro (' + closed.length + ') — resultado total ' + delta(closedTot, brl(closedTot)) + '</summary>' +
      '<div class="table-wrap"><table><thead><tr><th>Ativo</th><th>1ª operação</th><th>Última</th><th>Total comprado</th><th>Total vendido</th><th>Proventos</th><th>Resultado total</th></tr></thead><tbody>' + closedRows + '</tbody></table></div></details></div>';
  }

  // ---- Detalhe do ativo ----
  function openDetail(tk) {
    const M = App.M, p = M.positions.find((x) => x.tk === tk);
    if (!p) return;
    const dr = $('#drawer');
    const provs = M.provents.filter((x) => x.ativo === tk || x.ativo === (p.becameTo || tk));
    const byYear = {};
    provs.filter((x) => x.income).forEach((x) => { byYear[x.d.slice(0, 4)] = (byYear[x.d.slice(0, 4)] || 0) + x.net; });
    const pend = (M.pend[tk] || []);
    const pmPts = p.log.filter((l) => l.pm != null);
    const cid = 'c-pm-' + Math.random().toString(36).slice(2, 6);
    const from = (M.aliases || []).filter((a) => a.to === tk).map((a) => a.from);
    const cross = Market.crossCheck(App.state, M).find((r) => r.tk === tk);
    dr.innerHTML = '<button class="btn small close" data-act="close-drawer">Fechar ✕</button>' +
      '<h1 style="font-size:22px">' + esc(tk) + ' <span class="badge">' + esc(p.cls) + '</span></h1><div class="sub">' + esc(p.name) + (from.length ? ' · antes: ' + esc(from.join(', ')) : '') + (p.becameTo ? ' · virou ' + esc(p.becameTo) : '') + '</div>' +
      '<div class="grid kpis" style="margin-top:14px">' +
      kpi('Quantidade', num(p.qty, 4), p.lentQty ? num(p.lentQty, 0) + ' emprestadas (aluguel)' : '') + kpi('Preço médio', brl(p.pm), 'Cotação ' + (p.price != null ? brl(p.price) : '—') + (p.priceSrc ? ' · ' + p.priceSrc : '')) +
      kpi('Valor / custo', brl(p.value), 'Custo ' + brl(p.cost) + ' · ' + delta(p.unrealized, pct(p.unrealizedPct))) +
      kpi('Retorno total', '<span class="' + (p.totalResult >= 0 ? 'pos' : 'neg') + '">' + brl(p.totalResult) + '</span>', 'Valor + vendas + proventos − compras = ' + pct(p.totalResultPct)) +
      kpi('Proventos', brl(p.prov), brl(p.prov12) + ' em 12 meses · yield s/ custo ' + pct(p.yoc12)) + kpi('Vendas realizadas', money(p.realized), brl(p.sellProceeds) + ' vendidos') + '</div>' +
      (pend.length ? '<div class="warnbox"><b>Atenção:</b> ' + pend.map((a) => esc(a.msg)).join('<br>') + '<div class="form-row"><label>Preço médio real das cotas/ações sem histórico (R$)<input type="number" step="0.01" id="gapCost" value="' + esc((App.state.adjustments.gapCosts || {})[tk] ?? '') + '" placeholder="ex.: 12,50"></label><button class="btn small primary" data-act="save-gap" data-tk="' + esc(tk) + '">Salvar</button></div></div>' : '') +
      (cross ? '<div class="ibox">Conferência com o StatusInvest (12 meses): pelos dados dele você deveria ter recebido ~' + brl(cross.expected) + ' brutos; a B3 registrou ' + brl(cross.received) + (Math.abs(cross.diff) > Math.max(2, cross.expected * 0.1) ? ' — diferença de ' + brl(cross.diff) + ' (pode ser ação emprestada, data-com diferente ou provento ainda não pago).' : ' — confere.') + '</div>' : '') +
      '<div class="card" style="margin-top:12px"><h2>Evolução do preço médio</h2><p class="note">A cada compra, venda ou evento corporativo.</p>' + chart(cid, { type: 'line', data: { labels: pmPts.map((l) => dBR(l.d)), datasets: [{ label: 'Preço médio', data: pmPts.map((l) => l.pm), borderColor: css('--s1'), stepped: true, pointRadius: 3, borderWidth: 2 }, { label: 'Quantidade', data: pmPts.map((l) => l.qtyAfter), borderColor: css('--s2'), stepped: true, pointRadius: 0, borderDash: [5, 4], yAxisID: 'y2', borderWidth: 2 }] }, options: baseOpts({ scales: { y2: { position: 'right', grid: { display: false }, ticks: { color: css('--muted') } } }, plugins: { tooltip: { callbacks: { label: (c) => ' ' + c.dataset.label + ': ' + (c.dataset.yAxisID === 'y2' ? num(c.parsed.y, 2) : brl(c.parsed.y)) } } } }) }, 'short') + '</div>' +
      (Object.keys(byYear).length ? '<div class="card" style="margin-top:12px"><h2>Proventos por ano</h2>' + Object.keys(byYear).sort().map((y) => '<div class="form-row" style="margin:3px 0"><span style="width:50px">' + y + '</span><div class="bar" style="flex:1"><i style="width:' + Math.min(100, byYear[y] / Math.max(...Object.values(byYear)) * 100) + '%"></i></div><b style="width:100px;text-align:right">' + brl(byYear[y]) + '</b></div>').join('') + '</div>' : '') +
      '<div class="sec"><h2>Histórico de movimentos</h2><div class="table-wrap"><table><thead><tr><th>Data</th><th class="l">Evento</th><th>Qtde</th><th>Valor</th><th>Resultado</th><th>Qtde após</th><th>PM após</th></tr></thead><tbody>' +
      p.log.slice().reverse().map((l) => '<tr><td>' + dBR(l.d) + '</td><td style="text-align:left">' + esc(l.label) + '</td><td>' + num(l.qty, 4) + '</td><td>' + (l.value ? brl(l.value) : '') + '</td><td>' + (l.result != null ? money(l.result) : '') + '</td><td>' + num(l.qtyAfter, 4) + '</td><td>' + brl(l.pm) + '</td></tr>').join('') + '</tbody></table></div></div>' +
      (provs.length ? '<div class="sec"><h2>Proventos recebidos</h2><div class="table-wrap"><table><thead><tr><th>Data</th><th>Tipo</th><th>Qtde</th><th>Bruto</th><th>IR</th><th>Líquido</th></tr></thead><tbody>' + provs.slice().reverse().slice(0, 80).map((x) => '<tr><td>' + dBR(x.d) + '</td><td style="text-align:left">' + esc(x.type) + '</td><td>' + (x.qty ? num(x.qty, 0) : '') + '</td><td>' + brl(x.gross) + '</td><td>' + (x.ir > 0.005 ? brl(x.ir) : '') + '</td><td>' + brl(x.net) + '</td></tr>').join('') + '</tbody></table></div></div>' : '');
    dr.hidden = false; dr.scrollTop = 0;
    mountCharts();
  }

  // ---- Proventos ----
  function viewProventos() {
    const M = App.M, T = M.totals;
    const inc = M.provents.filter((p) => p.income);
    const years = [...new Set(inc.map((p) => p.d.slice(0, 4)))].sort();
    const byY = {}; inc.forEach((p) => { const y = p.d.slice(0, 4); (byY[y] = byY[y] || {})[p.cls] = ((byY[y] || {})[p.cls] || 0) + p.net; });
    const clsList = [...new Set(inc.map((p) => p.cls))];
    const annual = chart('c-prov-y', { type: 'bar', data: { labels: years, datasets: clsList.map((c) => ({ label: c, data: years.map((y) => (byY[y] && byY[y][c]) || 0), backgroundColor: css(CLS_COLOR[c] || '--s8'), stack: 's' })) }, options: baseOpts({ scales: { x: { stacked: true }, y: { stacked: true } } }) });
    const perAsset = {}; inc.forEach((p) => { perAsset[p.ativo] = (perAsset[p.ativo] || 0) + p.net; });
    const topA = Object.entries(perAsset).sort((a, b) => b[1] - a[1]).slice(0, 12);
    const topChart = chart('c-prov-top', { type: 'bar', data: { labels: topA.map((x) => x[0]), datasets: [{ label: 'Proventos recebidos', data: topA.map((x) => x[1]), backgroundColor: css('--s1'), borderRadius: 4 }] }, options: baseOpts({ indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { ticks: { callback: axisFmt } }, y: { grid: { display: false } } } }) }, 'tall');
    const yoc = M.current.filter((p) => p.yoc12 != null && p.cost > 100).sort((a, b) => b.yoc12 - a.yoc12).slice(0, 14);
    const yocChart = chart('c-yoc', { type: 'bar', data: { labels: yoc.map((p) => p.tk), datasets: [{ label: 'Yield sobre o custo (12m)', data: yoc.map((p) => p.yoc12 * 100), backgroundColor: css('--s3'), borderRadius: 4 }] }, options: baseOpts({ indexAxis: 'y', plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ' ' + c.parsed.x.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '% ao ano sobre o custo' } } }, scales: { x: { ticks: { callback: (v) => v + '%' } }, y: { grid: { display: false } } } }) }, 'tall');
    const yr = App.filter.year;
    const tbl = inc.filter((p) => yr === 'Todos' || p.d.startsWith(yr)).slice().reverse().slice(0, 150);
    const byType = {}; inc.forEach((p) => { byType[p.type] = (byType[p.type] || 0) + p.net; });
    const best = (M.timeline.months || []).slice().sort((a, b) => b.prov - a.prov)[0];
    const last12 = (M.timeline.months || []).slice(-12).reduce((s, r) => s + r.prov, 0);
    const prev12 = (M.timeline.months || []).slice(-24, -12).reduce((s, r) => s + r.prov, 0);
    const upc = M.upcoming.filter((u) => u.d >= M.today);
    return '<div class="h-row"><div><h1>Proventos</h1><div class="sub">Dividendos, JCP, rendimentos de fundos, reembolsos e aluguel de ações. Valores líquidos (o que caiu na conta).</div></div></div>' +
      '<div class="grid kpis">' + kpi('Total recebido', brl(T.income), Object.entries(byType).map(([k, v]) => k + ' ' + brl(v)).join(' · ')) + kpi('Últimos 12 meses', brl(last12), prev12 ? delta(last12 - prev12, pct(last12 / prev12 - 1, 0) + ' vs. 12 meses anteriores') : '') + kpi('Média mensal (12m)', brl(last12 / 12), 'Yield sobre o custo: ' + pct(T.income12 / (T.costVar || 1))) + kpi('Melhor mês', best ? brl(best.prov) : '—', best ? mlabel(best.m) : '') + kpi('IR retido (JCP)', brl(T.ir), 'Já descontado dos valores acima') + kpi('A receber', brl(upc.reduce((s, u) => s + u.net, 0)), upc.length + ' pagamentos anunciados') + '</div>' +
      '<div class="grid g2">' + provMonthlyCard(36) + '<div class="card"><h2>Proventos por ano e por classe</h2><p class="note">O ano corrente ainda está em andamento.</p>' + annual + '</div></div>' +
      '<div class="grid g2" style="margin-top:14px"><div class="card"><h2>Quem mais pagou</h2><p class="note">Total recebido por ativo (inclui ativos já vendidos; ativos que mudaram de ticker somados).</p>' + topChart + '</div><div class="card"><h2>Yield sobre o custo (12 meses)</h2><p class="note">Quanto cada ativo pagou nos últimos 12 meses sobre o que você investiu nele (preço médio).</p>' + yocChart + '</div></div>' +
      (upc.length ? '<div class="sec"><h2>A receber</h2><div class="table-wrap"><table><thead><tr><th>Pagamento</th><th class="l">Ativo</th><th class="l">Tipo</th><th>Valor líquido</th></tr></thead><tbody>' + upc.map((u) => '<tr><td>' + dBR(u.d) + '</td><td class="l"><span class="tk">' + esc(u.tk) + '</span></td><td class="l">' + esc(u.tipo) + '</td><td>' + brl(u.net) + '</td></tr>').join('') + '</tbody></table></div></div>' : '') +
      '<div class="sec"><div class="h-row"><div><h2>Extrato de proventos</h2></div><select data-filter="year"><option>Todos</option>' + years.slice().reverse().map((y) => '<option ' + (y === yr ? 'selected' : '') + '>' + y + '</option>').join('') + '</select></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Data</th><th class="l">Ativo</th><th class="l">Tipo</th><th>Qtde</th><th>Por cota</th><th>Bruto</th><th>IR</th><th>Líquido</th></tr></thead><tbody>' + tbl.map((p) => '<tr><td>' + dBR(p.d) + '</td><td class="l"><a class="tk" data-open="' + esc(p.ativo) + '" style="cursor:pointer">' + esc(p.tk) + '</a></td><td class="l">' + esc(p.type) + '</td><td>' + (p.qty ? num(p.qty, 0) : '') + '</td><td>' + (p.unit ? brl(p.unit).replace('R$', '') : '') + '</td><td>' + brl(p.gross) + '</td><td>' + (p.ir > 0.005 ? brl(p.ir) : '') + '</td><td>' + brl(p.net) + '</td></tr>').join('') + '</tbody></table></div><p class="sub">Mostrando até 150 lançamentos recentes.</p></div>';
  }

  // ---- Vendas & IR ----
  function viewVendas() {
    const M = App.M;
    const sales = M.sales;
    const years = [...new Set(sales.map((s) => s.d.slice(0, 4)))].sort();
    const byYear = years.map((y) => sales.filter((s) => s.d.startsWith(y)).reduce((a, s) => a + s.result, 0));
    const yearChart = chart('c-sales-y', { type: 'bar', data: { labels: years, datasets: [{ label: 'Resultado realizado', data: byYear, backgroundColor: byYear.map((v) => (v >= 0 ? css('--pos') : css('--neg'))), borderRadius: 4 }] }, options: baseOpts({ plugins: { legend: { display: false } } }) }, 'short');
    const perTk = {};
    sales.forEach((s) => { const k = M.alias.finalOf(s.tk); perTk[k] = (perTk[k] || 0) + s.result; });
    const arr = Object.entries(perTk).sort((a, b) => b[1] - a[1]);
    const sel = arr.slice(0, 8).concat(arr.slice(-8).filter((x) => x[1] < 0)).filter((x, i, a) => a.findIndex((y) => y[0] === x[0]) === i);
    const tkChart = chart('c-sales-tk', { type: 'bar', data: { labels: sel.map((x) => x[0]), datasets: [{ label: 'Resultado', data: sel.map((x) => x[1]), backgroundColor: sel.map((x) => (x[1] >= 0 ? css('--pos') : css('--neg'))), borderRadius: 4 }] }, options: baseOpts({ indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { ticks: { callback: axisFmt } }, y: { grid: { display: false } } } }) }, 'tall');
    const wins = sales.filter((s) => s.result > 0), loss = sales.filter((s) => s.result < 0);
    const sy = App.filter.salesYear, sr = App.filter.salesRes;
    const list = sales.filter((s) => (sy === 'Todos' || s.d.startsWith(sy)) && (sr === 'Todos' || (sr === 'Lucro' ? s.result > 0 : s.result < 0))).slice().reverse();
    const carry = M.tax.carry;
    const taxRows = M.tax.rows.filter((r) => r.tax > 0 || r.exempt || r.result !== 0).slice().reverse();
    return '<div class="h-row"><div><h1>Vendas & IR</h1><div class="sub">Lucro e prejuízo de cada venda pelo preço médio na data. Valores já descontam as taxas da B3.</div></div></div>' +
      '<div class="grid kpis">' + kpi('Resultado realizado', '<span class="' + (M.totals.realized >= 0 ? 'pos' : 'neg') + '">' + brl(M.totals.realized) + '</span>', sales.length + ' vendas') + kpi('Lucros', '<span class="pos">' + brl(wins.reduce((s, x) => s + x.result, 0)) + '</span>', wins.length + ' vendas') + kpi('Prejuízos', '<span class="neg">' + brl(loss.reduce((s, x) => s + x.result, 0)) + '</span>', loss.length + ' vendas') + kpi('Total vendido', brl(sales.reduce((s, x) => s + x.gross, 0)), 'Bruto, sem descontar taxas') + kpi('IR estimado devido', brl(M.tax.totalTax), 'Veja a tabela mensal abaixo') +
      kpi('Prejuízo a compensar', brl(Object.values(carry).reduce((s, v) => s + v, 0)), Object.entries(carry).filter(([, v]) => v > 1).map(([c, v]) => c + ' ' + brl(v)).join(' · ') || 'nenhum') + '</div>' +
      '<div class="grid g2"><div class="card"><h2>Resultado por ano</h2>' + yearChart + '</div><div class="card"><h2>Maiores lucros e prejuízos por ativo</h2><p class="note">Somando todas as vendas de cada ativo.</p>' + tkChart + '</div></div>' +
      '<div class="sec"><div class="h-row"><div><h2>Todas as vendas</h2><div class="sub">"est." = parte do custo foi estimada porque a compra é anterior ao histórico da B3.</div></div><div class="form-row"><select data-filter="salesYear"><option>Todos</option>' + years.slice().reverse().map((y) => '<option ' + (y === sy ? 'selected' : '') + '>' + y + '</option>').join('') + '</select><select data-filter="salesRes">' + ['Todos', 'Lucro', 'Prejuízo'].map((y) => '<option ' + (y === sr ? 'selected' : '') + '>' + y + '</option>').join('') + '</select></div></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Data</th><th class="l">Ativo</th><th class="l">Tipo</th><th>Qtde</th><th>Preço venda</th><th>Preço médio</th><th>Valor vendido</th><th>Taxas</th><th>Resultado</th><th>%</th></tr></thead><tbody>' +
      list.slice(0, 300).map((s) => '<tr><td>' + dBR(s.d) + '</td><td class="l"><a class="tk" data-open="' + esc(M.alias.finalOf(s.tk)) + '" style="cursor:pointer">' + esc(s.tk) + '</a><span class="badge">' + esc(s.cls) + '</span>' + (s.est ? '<span class="badge warn">est.</span>' : '') + '</td><td class="l">' + esc(s.kind) + '</td><td>' + num(s.qty, 2) + '</td><td>' + brl(s.unit) + '</td><td>' + brl(s.pm) + '</td><td>' + brl(s.gross) + '</td><td>' + brl(s.fee) + '</td><td>' + delta(s.result, brl(s.result)) + '</td><td>' + pct(s.pct, 0) + '</td></tr>').join('') + '</tbody></table></div></div>' +
      '<div class="sec"><h2>Imposto de renda mês a mês (estimativa)</h2><div class="sub">Regras: ações — isento se o total vendido no mês ≤ R$ 20 mil (senão 15%); ETF/BDR 15%; FII/Fiagro 20% (sem isenção); day trade 20%. Prejuízos compensam lucros futuros da mesma categoria. Confira com seu contador/Receita antes de pagar DARF — é uma estimativa.</div>' +
      '<div class="table-wrap"><table><thead><tr><th>Mês</th><th>Categoria</th><th>Vendas</th><th>Resultado</th><th>Isento?</th><th>Prejuízo usado</th><th>Base</th><th>Alíq.</th><th>Imposto</th><th>Prejuízo a compensar</th></tr></thead><tbody>' +
      taxRows.map((r) => '<tr><td>' + mlabel(r.m) + '</td><td style="text-align:left">' + esc(r.cat) + '</td><td>' + brl(r.sales) + '</td><td>' + delta(r.result, brl(r.result)) + '</td><td>' + (r.exempt ? 'sim (≤ R$ 20 mil)' : '') + '</td><td>' + (r.lossUsed ? brl(r.lossUsed) : '') + '</td><td>' + (r.base ? brl(r.base) : '') + '</td><td>' + pct(r.rate, 0) + '</td><td><b>' + (r.tax ? brl(r.tax) : '') + '</b></td><td>' + (r.carryAfter > 0.005 ? brl(r.carryAfter) : '') + '</td></tr>').join('') + '</tbody></table></div></div>';
  }

  // ---- Renda fixa ----
  function viewRF() {
    const M = App.M, rf = M.rf;
    const rows = rf.list.map((o) => {
      const status = o.currentValue > 0 ? '<span class="badge pos">na carteira</span>' : (o.type === 'Tesouro Direto' && o.leftQty ? '<span class="badge warn">saldo ' + num(o.leftQty, 2) + ' (verificar)</span>' : '<span class="badge">encerrado</span>');
      return '<tr><td><span class="tk">' + esc(o.key) + '</span>' + status + '<span class="nm" style="max-width:360px">' + esc(o.issuer || '') + (o.idx ? ' · ' + esc(o.idx) : '') + (o.venc ? ' · vence ' + dBR(o.venc) : '') + '</span>' + (o.note ? '<span class="nm" style="max-width:420px;white-space:normal;color:var(--warn)">' + esc(o.note) + '</span>' : '') + '</td><td>' + dBR(o.firstDate) + '</td><td>' + (o.invested ? brl(o.invested) : '—') + '</td><td>' + (o.redeemed ? brl(o.redeemed) : '—') + '</td><td>' + (o.incomeTotal + o.capitalTotal ? brl(o.incomeTotal + o.capitalTotal) : '—') + '</td><td>' + (o.currentValue ? brl(o.currentValue) : '—') + '</td><td>' + (o.result != null ? delta(o.result, brl(o.result)) + '<br><span class="sub">' + pct(o.resultPct) + '</span>' : '<span class="mut">sem custo</span>') + '</td></tr>';
    }).join('');
    const cdiLine = M.cdi ? 'CDI no período: ' + pct(M.cdi.cdiPeriod) : '';
    return '<div class="h-row"><div><h1>Renda fixa e Tesouro</h1><div class="sub">CDB, LCI/LCA, CRI, debêntures e Tesouro Direto, a partir da Movimentação e da Posição da B3. Valores brutos (antes do IR).</div></div></div>' +
      '<div class="grid kpis">' + kpi('Valor atual', brl(rf.totals.value), 'Pela curva do título (relatório de Posição)') + kpi('Aplicado (com custo conhecido)', brl(rf.totals.invested), 'Só títulos cuja compra consta na B3') + kpi('Resultado', money(rf.totals.result), 'Títulos com compra e saída/posição registradas') + kpi('Juros recebidos', brl(rf.totals.income), 'Cupons/juros (CRI, debêntures)') + '</div>' +
      '<div class="ibox">A B3 só informa a aplicação de parte dos títulos (alguns CDBs do C6 e títulos anteriores a 2019 aparecem só na posição ou só nos pagamentos). Onde falta um dos lados o resultado fica "sem custo" para não inventar rentabilidade. ' + cdiLine + '</div>' +
      '<div class="table-wrap"><table><thead><tr><th>Título</th><th>1º movimento</th><th>Aplicado</th><th>Resgatado</th><th>Juros/amort.</th><th>Valor atual</th><th>Resultado</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function viewInsights() {
    const groups = [['warn', 'Pontos de atenção'], ['info', 'Para entender melhor'], ['ok', 'Pontos fortes']];
    return '<div class="h-row"><div><h1>Insights</h1><div class="sub">Como um investidor experiente leria a sua carteira. Gerado automaticamente dos seus dados — educacional, não é recomendação de compra ou venda.</div></div></div>' +
      groups.map(([lv, t]) => { const l = App.ins.filter((i) => i.level === lv); return l.length ? '<div class="sec" style="margin-top:14px"><h2>' + t + '</h2><div style="margin-top:8px">' + l.map(insHtml).join('') + '</div></div>' : ''; }).join('');
  }

  // ---- Ajustes ----
  function viewAjustes() {
    const S = App.state, M = App.M, adj = S.adjustments || {};
    const imp = (S.meta && S.meta.imports) || [];
    const raw = S.raw;
    const range = (rows, f) => { const d = rows.map((r) => r[f]).filter(Boolean).sort(); return d.length ? dBR(d[0]) + ' a ' + dBR(d[d.length - 1]) : '—'; };
    const signed = Google.signedIn();
    const pending = M ? M.anomalies.filter((a) => ['sem-historico', 'conciliado', 'custo-evento'].includes(a.type)) : [];
    const sobras = M ? M.anomalies.filter((a) => ['sobra', 'diverge'].includes(a.type)) : [];
    const gc = adj.gapCosts || {};
    const bon = M ? M.positions.flatMap((p) => p.log.filter((l) => l.label === 'Bonificação').map((l) => ({ tk: p.tk, d: l.d, qty: l.qty }))).sort((a, b) => a.d.localeCompare(b.d)) : [];
    const tickers = M ? M.positions.filter((p) => p.cls !== 'Direitos' && (p.held || (p.lastDate || '') >= '2021-12-01')).sort((a, b) => b.held - a.held).map((p) => [p.tk, Market.siCategory(p.cls)]) : [];
    const appUrl = location.href.split('#')[0];
    const canBm = /^https?:/.test(appUrl);
    const bm = canBm && tickers.length ? Market.bookmarklet(tickers, appUrl) : '';
    const al = M ? M.aliases : [];
    const cust = adj.aliases || [];
    return '<div class="h-row"><div><h1>Ajustes</h1><div class="sub">Dados, Google Drive, cotações, taxas e correções.</div></div></div>' +

      '<div class="card"><h2>1. Dados importados da B3</h2>' + (hasData() ? (() => { const fi = feedInfo(); return '<div class="ibox feed"><b>📅 Alimentado até ' + dBR(fi.until) + '</b>' + (fi.lastAt ? ' (última importação em ' + new Date(fi.lastAt).toLocaleString('pt-BR') + ')' : '') + '.<br>Último lançamento nos dados: negociação ' + (dBR(fi.lastNeg) || '—') + ' · movimentação ' + (dBR(fi.lastMov) || '—') + '.<br><b>No próximo download, escolha o período a partir de ' + dBR(fi.until) + '.</b> Repetir esse dia é seguro: linhas iguais não são duplicadas.</div>'; })() : '') + '<p class="note">Arraste novos arquivos a qualquer momento: o app soma ao que já existe sem duplicar (Posição e Proventos substituem os anteriores).</p>' +
      '<div class="drop" id="drop" style="padding:16px"><button class="btn primary" data-act="pick-files">Escolher planilhas (.xlsx)</button> <span class="sub">ou solte aqui</span></div>' +
      '<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Relatório</th><th>Linhas</th><th>Período</th></tr></thead><tbody>' +
      '<tr><td>Negociação</td><td>' + raw.neg.length + '</td><td>' + range(raw.neg, 'd') + '</td></tr><tr><td>Movimentação</td><td>' + raw.mov.length + '</td><td>' + range(raw.mov, 'd') + '</td></tr>' +
      '<tr><td>Posição</td><td>' + (raw.pos ? raw.pos.acoes.length + raw.pos.fundos.length + raw.pos.emprestimos.length + raw.pos.rf.length + ' ativos' : 0) + '</td><td>' + (raw.pos ? 'em ' + dBR(raw.pos.asOf) : '—') + '</td></tr><tr><td>Proventos a receber</td><td>' + (raw.eventos || []).length + '</td><td>' + range(raw.eventos || [], 'pay') + '</td></tr></tbody></table></div>' +
      (imp.length ? '<details><summary>Histórico de importações (' + imp.length + ')</summary><div class="sub">' + imp.slice().reverse().slice(0, 15).map((i) => esc(new Date(i.at).toLocaleString('pt-BR')) + ' — ' + esc(i.kind) + (i.asOf ? ' (exportado em ' + dBR(i.asOf) + ')' : '') + ': ' + i.added + ' linhas novas de ' + i.total + ' (' + esc(i.fileName) + ')').join('<br>') + '</div></details>' : '') + '</div>' +

      '<div class="card sec" style="margin-top:14px"><h2>2. Google e Drive</h2>' +
      (signed ? '<p class="note">Conectado' + (Google.user ? ' como <b>' + esc(Google.user.email) + '</b>' : '') + '. O app guarda os dados na pasta <b>Controle de Investimentos</b> do seu Drive (e as planilhas originais da B3 em <i>Importações B3</i>). Só enxerga o que ele mesmo criou.</p><div class="form-row"><button class="btn" data-act="push-now">Salvar no Drive agora</button><button class="btn" data-act="pull-now">Carregar do Drive</button>' + (DriveSync.meta().folderLink ? '<a class="btn" target="_blank" rel="noopener" href="' + esc(DriveSync.meta().folderLink) + '">Abrir pasta no Drive ↗</a>' : '') + '</div>' : '<p class="note">Entre com o Google para guardar tudo no seu Drive (pasta própria, organizada) e abrir em qualquer aparelho.</p><button class="btn primary" data-act="login">Entrar com Google</button>') +
      '<details style="margin-top:8px"><summary>Configuração avançada do login</summary><div class="form-row"><label style="flex:1;min-width:300px">ID do cliente OAuth do Google<input type="text" id="clientId" value="' + esc(Google.clientId()) + '"></label><button class="btn small" data-act="save-client">Salvar</button></div><div class="sub">O login só funciona se o endereço deste app (' + esc(location.origin) + ') estiver em "Origens JavaScript autorizadas" desse cliente no Google Cloud Console. O padrão é o mesmo cliente do app da farmácia, que funciona em https://mlvasc.github.io.</div></details></div>' +

      '<div class="card sec" style="margin-top:14px"><h2>3. Cotações e StatusInvest</h2>' +
      '<p class="note">Sem cotações o app usa o preço de fechamento do relatório de Posição da B3. Para cotação atual, histórico de preços (gráfico de patrimônio) e conferência de proventos:</p>' +
      '<div class="ibox"><b>StatusInvest (recomendado).</b> O site não permite que outros endereços leiam os dados dele (bloqueio CORS), então a sincronização usa um favorito que roda dentro do StatusInvest: ' +
      (bm ? '<ol style="margin:6px 0 0 18px;padding:0"><li>Arraste este botão para a barra de favoritos: <a class="btn small primary" href="' + bm + '" draggable="true" onclick="event.preventDefault();alert(\'Arraste este botão para a barra de favoritos do navegador. Depois abra o statusinvest.com.br e clique nele.\')">Sincronizar Investimentos</a></li><li>Abra <b>statusinvest.com.br</b> e clique no favorito. Ele lê preços (≈5 anos) e proventos dos seus ' + tickers.length + ' ativos (≈1 min) e envia para este app.</li></ol><div class="sub" style="margin-top:6px">Se o app não abrir sozinho, os dados vão para a área de transferência: cole abaixo. Última sincronização: ' + (S.market && S.market.siAt ? new Date(S.market.siAt).toLocaleString('pt-BR') : 'nunca') + '.</div>' : '<span class="mut">Disponível quando o app estiver aberto por um endereço http(s) (por exemplo, hospedado no GitHub Pages).</span>') + '</div>' +
      '<div class="form-row"><label style="flex:1;min-width:280px">Colar dados do StatusInvest<textarea id="siPaste" placeholder="Cole aqui o conteúdo copiado pelo favorito"></textarea></label><button class="btn" data-act="si-paste">Importar</button></div>' +
      '<div class="form-row"><label style="flex:1;min-width:240px">Token Brapi (opcional — cotação atual, gratuito em brapi.dev)<input type="text" id="brapiToken" value="' + esc(localStorage.getItem('inv_brapi') || '') + '" placeholder="cole seu token"></label><button class="btn" data-act="brapi">Atualizar cotações</button><button class="btn" data-act="cdi">Atualizar CDI (Banco Central)</button></div>' +
      '<div class="sub">CDI: ' + (S.market && S.market.cdi ? 'até ' + dBR(S.market.cdi[S.market.cdi.length - 1][0]) : 'não carregado') + ' · Cotações: ' + (S.market && S.market.prices ? Object.keys(S.market.prices).length + ' ativos' : 'nenhuma') + '</div></div>' +

      '<div class="card sec" style="margin-top:14px"><h2>4. Taxas</h2><p class="note">Você não paga corretagem, então só entram as taxas padrão da B3 sobre cada compra/venda (liquidação 0,0275% + negociação 0,005% = 0,0325%). Ajuste se sua corretora cobrar diferente. Alterar recalcula tudo.</p>' +
      '<div class="form-row"><label>Taxa total por operação (%)<input type="number" step="0.0001" id="feeRate" value="' + (M ? M.settings.feeRate : 0.0325) + '"></label><label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="lend" ' + (!M || M.settings.lendingIncome !== false ? 'checked' : '') + '> contar aluguel de ações como renda</label><button class="btn small primary" data-act="save-settings">Salvar</button></div></div>' +

      (M ? '<div class="card sec" style="margin-top:14px"><h2>5. Pendências de histórico (' + pending.length + ')</h2><p class="note">A B3 só informa compras a partir de nov/2019 e não inclui todas as corretoras (ex.: Nu Invest). Para os ativos abaixo faltam compras. O app estimou o custo sem criar lucro: informe o <b>preço médio real</b> (da nota de corretagem/app da corretora) para o resultado e o IR ficarem exatos.</p>' +
      (pending.length ? '<div class="table-wrap"><table><thead><tr><th>Ativo</th><th style="text-align:left">O que aconteceu</th><th>Preço médio real (R$)</th><th></th></tr></thead><tbody>' + pending.map((a) => '<tr><td><a class="tk" data-open="' + esc(a.tk) + '" style="cursor:pointer">' + esc(a.tk) + '</a></td><td style="text-align:left;white-space:normal;min-width:260px">' + esc(a.msg) + '</td><td><input type="number" step="0.01" style="width:110px" data-gap="' + esc(a.tk) + '" value="' + esc(gc[a.tk] ?? '') + '" placeholder="auto"></td><td>' + (gc[a.tk] != null ? '<button class="btn small" data-act="clear-gap" data-tk="' + esc(a.tk) + '">limpar</button>' : '') + '</td></tr>').join('') + '</tbody></table></div><div class="form-row"><button class="btn primary small" data-act="save-gaps">Salvar custos informados</button></div>' : '<div class="okbox">Nenhuma pendência.</div>') +
      (sobras.length ? '<div class="warnbox"><b>Divergências com a posição atual:</b><br>' + sobras.map((a) => esc(a.msg)).join('<br>') + '</div>' : '<div class="okbox">✓ As quantidades calculadas batem com a Posição atual da B3 em todos os ativos.</div>') + '</div>' +

      '<div class="card sec" style="margin-top:14px"><h2>6. Mudanças de nome, fusões e incorporações</h2><p class="note">Quando um ativo troca de ticker ou é incorporado, o app transfere quantidade e custo para o novo ativo (e converte pela razão correta). Já detectei os abaixo nos seus dados; desative o que estiver errado ou adicione outros.</p>' +
      '<div class="table-wrap"><table><thead><tr><th>De</th><th class="l">Para</th><th style="text-align:left">Observação</th><th></th></tr></thead><tbody>' + al.map((a) => { const custom = cust.some((c) => c.from === a.from && c.to === a.to); return '<tr><td><span class="tk">' + esc(a.from) + '</span></td><td class="l"><span class="tk">' + esc(a.to) + '</span></td><td style="text-align:left;white-space:normal;min-width:240px">' + esc(a.note || '') + (a.newQty ? ' <span class="sub">(→ ' + num(a.newQty, 2) + ' em ' + dBR(a.date) + ')</span>' : '') + '</td><td><button class="btn small" data-act="' + (custom ? 'del-alias' : 'off-alias') + '" data-from="' + esc(a.from) + '" data-to="' + esc(a.to) + '">' + (custom ? 'remover' : 'desativar') + '</button></td></tr>'; }).join('') + '</tbody></table></div>' +
      ((adj.disabledAliases || []).length ? '<div class="sub" style="margin-top:6px">Desativados: ' + adj.disabledAliases.map((x) => esc(x) + ' <a data-act="on-alias" data-key="' + esc(x) + '" style="cursor:pointer;color:var(--brand)">reativar</a>').join(' · ') + '</div>' : '') +
      '<div class="form-row"><label>De<input type="text" id="alFrom" size="8" placeholder="ABCD3"></label><label>Para<input type="text" id="alTo" size="8" placeholder="EFGH3"></label><label>Data da conversão (opcional)<input type="date" id="alDate"></label><label>Nova quantidade (opcional)<input type="number" step="0.01" id="alQty" style="width:110px"></label><label style="flex:1;min-width:160px">Observação<input type="text" id="alNote"></label><button class="btn small primary" data-act="add-alias">Adicionar</button></div></div>' +

      '<div class="card sec" style="margin-top:14px"><h2>7. Bonificações: custo por ação</h2><p class="note">Ações recebidas de graça entram com custo R$ 0 (preço médio fica menor). A Receita manda usar o valor por ação divulgado pela empresa (consta no comunicado/Informe de Rendimentos). Informe abaixo se quiser o preço médio fiscal exato.</p>' +
      (bon.length ? '<div class="table-wrap"><table><thead><tr><th>Data</th><th class="l">Ativo</th><th>Qtde recebida</th><th>Custo por ação (R$)</th></tr></thead><tbody>' + bon.map((b) => '<tr><td>' + dBR(b.d) + '</td><td class="l"><span class="tk">' + esc(b.tk) + '</span></td><td>' + num(b.qty, 2) + '</td><td><input type="number" step="0.0001" style="width:110px" data-bonus="' + esc(b.tk + '|' + b.d) + '" value="' + esc((adj.bonusCosts || {})[b.tk + '|' + b.d] ?? '') + '" placeholder="0"></td></tr>').join('') + '</tbody></table></div><div class="form-row"><button class="btn small primary" data-act="save-bonus">Salvar</button></div>' : '<div class="empty">Nenhuma bonificação.</div>') + '</div>' +

      '<div class="card sec" style="margin-top:14px"><h2>8. Lançamentos manuais</h2><p class="note">Compra ou venda que não está nos relatórios (ex.: ativo anterior a 2019). Entra no preço médio e no resultado.</p>' +
      ((adj.manualTrades || []).length ? '<div class="table-wrap"><table><thead><tr><th>Data</th><th>Ativo</th><th>Tipo</th><th>Qtde</th><th>Valor</th><th></th></tr></thead><tbody>' + adj.manualTrades.map((m, i) => '<tr><td>' + dBR(m.d) + '</td><td><span class="tk">' + esc(m.tk) + '</span></td><td>' + (m.side === 'V' ? 'Venda' : 'Compra') + '</td><td>' + num(m.qty, 4) + '</td><td>' + brl(m.value) + '</td><td><button class="btn small" data-act="del-manual" data-i="' + i + '">remover</button></td></tr>').join('') + '</tbody></table></div>' : '') +
      '<div class="form-row"><label>Data<input type="date" id="mDate"></label><label>Ativo<input type="text" id="mTk" size="8" placeholder="PETR4"></label><label>Tipo<select id="mSide"><option value="C">Compra</option><option value="V">Venda</option></select></label><label>Quantidade<input type="number" step="any" id="mQty" style="width:100px"></label><label>Preço unitário (R$)<input type="number" step="any" id="mPrice" style="width:110px"></label><button class="btn small primary" data-act="add-manual">Adicionar</button></div></div>' : '') +

      '<div class="card sec" style="margin-top:14px"><h2>9. Backup</h2><div class="form-row"><button class="btn" data-act="export">Baixar backup (.json)</button><label class="btn" style="cursor:pointer;margin:0">Restaurar backup<input type="file" id="restoreInput" accept=".json" hidden></label><button class="btn" style="color:var(--neg)" data-act="wipe">Apagar tudo deste navegador</button></div></div>';
  }

  const VIEWS = { resumo: viewResumo, carteira: viewCarteira, proventos: viewProventos, vendas: viewVendas, rf: viewRF, insights: viewInsights, ajustes: viewAjustes };

  App.render = () => {
    drawTabs(); drawAuth(); drawSync();
    const v = $('#view');
    App.specs = [];
    if (!hasData() || !App.M) { v.innerHTML = App.tab === 'ajustes' ? viewAjustes() : onboarding(); }
    else v.innerHTML = VIEWS[App.tab]();
    mountCharts();
    wireDrop();
  };

  function wireDrop() {
    const d = $('#drop'); if (!d) return;
    ['dragenter', 'dragover'].forEach((e) => d.addEventListener(e, (ev) => { ev.preventDefault(); d.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((e) => d.addEventListener(e, (ev) => { ev.preventDefault(); d.classList.remove('over'); }));
    d.addEventListener('drop', (ev) => importFiles([...ev.dataTransfer.files]));
  }

  // ---------- importação ----------
  async function importFiles(files) {
    files = files.filter((f) => /\.xlsx?$/i.test(f.name));
    if (!files.length) { toast('Selecione arquivos .xlsx da B3.'); return; }
    const S = App.state; const msgs = [];
    for (const f of files) {
      try {
        const r = B3Parse.parseBuffer(await f.arrayBuffer(), f.name);
        let added = 0, total = 0;
        if (r.kind === 'negociacao') { const m = B3Parse.mergeRows(S.raw.neg, r.data); S.raw.neg = m.rows; added = m.added; total = m.total; }
        else if (r.kind === 'movimentacao') { const m = B3Parse.mergeRows(S.raw.mov, r.data); S.raw.mov = m.rows; added = m.added; total = m.total; }
        else if (r.kind === 'eventos') { S.raw.eventos = r.data; added = total = r.data.length; }
        else { if (!S.raw.pos || r.asOf >= S.raw.pos.asOf) S.raw.pos = r.data; added = total = 1; }
        S.meta = S.meta || { imports: [] }; S.meta.imports = S.meta.imports || [];
        S.meta.imports.push({ kind: r.kind, fileName: f.name, at: new Date().toISOString(), added, total, asOf: r.asOf });
        msgs.push(({ negociacao: 'Negociação', movimentacao: 'Movimentação', posicao: 'Posição', eventos: 'Proventos' }[r.kind]) + ': ' + (r.kind === 'posicao' ? 'atualizada' : added + ' linhas novas'));
        if (Google.signedIn()) DriveSync.archiveFile(f).catch((e) => toast('Não consegui arquivar ' + f.name + ' no Drive: ' + e.message));
      } catch (e) { msgs.push('⚠ ' + f.name + ': ' + e.message); }
    }
    await App.commit();
    toast(msgs.join(' · '), 7000);
    if (Google.signedIn()) App.fetchCdiQuiet(); else App.fetchCdiQuiet();
  }

  App.fetchCdiQuiet = async () => {
    try { if (await Market.fetchCDI(App.state)) { await App.commit(); } } catch (e) { console.warn('CDI', e); }
  };

  // ---------- Google / Drive ----------
  async function afterLogin() {
    try {
      App.driveMsg = 'sincronizando…'; drawSync();
      const remote = await DriveSync.pull();
      if (remote) {
        const rs = remote.state; const rAt = (rs.meta && rs.meta.savedAt) || remote.modifiedTime;
        const lAt = App.state.meta && App.state.meta.savedAt;
        if (!hasData()) { adopt(rs); toast('Dados carregados do seu Drive.'); }
        else if (rAt > (lAt || '') && (rs.raw.neg.length + rs.raw.mov.length) > 0) {
          if (confirm('Encontrei dados no seu Drive salvos em ' + new Date(rAt).toLocaleString('pt-BR') + ' (mais recentes que os deste navegador).\n\nOK = usar os do Drive\nCancelar = manter os deste navegador e sobrescrever o Drive')) { adopt(rs); toast('Dados carregados do Drive.'); }
        }
      }
      await App.commit();
      if (hasData()) { await DriveSync.push(App.state); App.driveMsg = 'salvo às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }
      else App.driveMsg = 'conectado';
    } catch (e) { App.driveMsg = 'erro'; toast(e.message, 8000); }
    drawSync(); drawAuth();
  }
  function adopt(rs) {
    App.state = Object.assign(emptyState(), rs);
    App.state.raw = Object.assign({ neg: [], mov: [], pos: null, eventos: [] }, rs.raw);
    App.state.adjustments = rs.adjustments || {}; App.state.settings = rs.settings || {}; App.state.market = rs.market || {};
  }

  // ---------- eventos ----------
  document.addEventListener('click', async (ev) => {
    const t = ev.target.closest('[data-tab],[data-act],[data-open],[data-sort],[data-cls],[data-details]');
    if (!t) return;
    if (t.dataset.tab) { App.tab = t.dataset.tab; $('#drawer').hidden = true; App.render(); window.scrollTo(0, 0); return; }
    if (t.dataset.open) { openDetail(t.dataset.open); return; }
    if (t.dataset.sort) { const k = t.dataset.sort; App.sort = { key: k, dir: App.sort.key === k ? -App.sort.dir : (k === 'tk' ? 1 : -1) }; App.render(); return; }
    if (t.dataset.cls) { App.filter.cls = t.dataset.cls; App.render(); return; }
    const act = t.dataset.act; if (!act) return;
    const S = App.state; S.adjustments = S.adjustments || {};
    const val = (id) => { const e = document.getElementById(id); return e ? e.value : ''; };
    try {
      switch (act) {
        case 'pick-files': $('#fileInput').click(); break;
        case 'close-drawer': $('#drawer').hidden = true; break;
        case 'login': await Google.signIn(); drawAuth(); await afterLogin(); App.render(); break;
        case 'logout': Google.signOut(); App.driveMsg = ''; App.render(); toast('Você saiu do Google. Os dados continuam neste navegador.'); break;
        case 'push-now': await DriveSync.push(S); App.driveMsg = 'salvo às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); drawSync(); toast('Salvo no Drive.'); break;
        case 'pull-now': { const r = await DriveSync.pull(); if (!r) toast('Nada salvo no Drive ainda.'); else if (confirm('Substituir os dados deste navegador pelos do Drive?')) { adopt(r.state); await App.commit(); toast('Carregado do Drive.'); } break; }
        case 'save-client': Google.setClientId(val('clientId')); toast('ID salvo. Entre com o Google novamente.'); break;
        case 'save-gap': { const v = parseFloat(val('gapCost')); S.adjustments.gapCosts = S.adjustments.gapCosts || {}; if (isNaN(v)) delete S.adjustments.gapCosts[t.dataset.tk]; else S.adjustments.gapCosts[t.dataset.tk] = v; await App.commit(); $('#drawer').hidden = true; toast('Custo salvo — recalculado.'); break; }
        case 'save-gaps': { S.adjustments.gapCosts = S.adjustments.gapCosts || {}; document.querySelectorAll('[data-gap]').forEach((i) => { const v = parseFloat(i.value); if (isNaN(v)) delete S.adjustments.gapCosts[i.dataset.gap]; else S.adjustments.gapCosts[i.dataset.gap] = v; }); await App.commit(); toast('Custos salvos — tudo recalculado.'); break; }
        case 'clear-gap': delete (S.adjustments.gapCosts || {})[t.dataset.tk]; await App.commit(); break;
        case 'save-settings': S.settings.feeRate = parseFloat(val('feeRate')) || 0; S.settings.lendingIncome = document.getElementById('lend').checked; await App.commit(); toast('Configuração salva.'); break;
        case 'add-alias': { const from = val('alFrom').trim().toUpperCase(), to = val('alTo').trim().toUpperCase(); if (!from || !to) { toast('Informe De e Para.'); break; } const a = { from, to, note: val('alNote') }; if (val('alDate') && parseFloat(val('alQty'))) { a.date = val('alDate'); a.newQty = parseFloat(val('alQty')); } S.adjustments.aliases = (S.adjustments.aliases || []).concat([a]); await App.commit(); break; }
        case 'del-alias': S.adjustments.aliases = (S.adjustments.aliases || []).filter((a) => !(a.from === t.dataset.from && a.to === t.dataset.to)); await App.commit(); break;
        case 'off-alias': S.adjustments.disabledAliases = (S.adjustments.disabledAliases || []).concat([t.dataset.from + '>' + t.dataset.to]); await App.commit(); break;
        case 'on-alias': S.adjustments.disabledAliases = (S.adjustments.disabledAliases || []).filter((x) => x !== t.dataset.key); await App.commit(); break;
        case 'save-bonus': { S.adjustments.bonusCosts = {}; document.querySelectorAll('[data-bonus]').forEach((i) => { const v = parseFloat(i.value); if (!isNaN(v) && v > 0) S.adjustments.bonusCosts[i.dataset.bonus] = v; }); await App.commit(); toast('Custos das bonificações salvos.'); break; }
        case 'add-manual': { const q = parseFloat(val('mQty')), pr = parseFloat(val('mPrice')); if (!val('mDate') || !val('mTk') || !q || isNaN(pr)) { toast('Preencha data, ativo, quantidade e preço.'); break; } S.adjustments.manualTrades = (S.adjustments.manualTrades || []).concat([{ d: val('mDate'), tk: val('mTk').trim().toUpperCase(), side: val('mSide'), qty: q, price: pr, value: q * pr }]); await App.commit(); break; }
        case 'del-manual': S.adjustments.manualTrades.splice(+t.dataset.i, 1); await App.commit(); break;
        case 'cdi': S.market.cdiAt = null; toast('Buscando CDI no Banco Central…'); await Market.fetchCDI(S); await App.commit(); toast('CDI atualizado.'); break;
        case 'brapi': { const tok = val('brapiToken').trim(); if (!tok) { toast('Cole seu token da Brapi.'); break; } localStorage.setItem('inv_brapi', tok); toast('Buscando cotações…', 60000); const r = await Market.fetchBrapi(S, App.M.current.map((p) => p.tk), tok); await App.commit(); toast('Cotações atualizadas: ' + r.ok + ' ok, ' + r.fail + ' falharam (a Brapi gratuita limita alguns ativos).'); break; }
        case 'si-paste': { const txt = val('siPaste').trim(); if (!txt) { toast('Cole os dados primeiro.'); break; } const r = Market.ingestStatusInvest(S, JSON.parse(txt)); await App.commit(); toast('StatusInvest: ' + r.n + ' ativos atualizados' + (r.err.length ? ' (sem dados: ' + r.err.join(', ') + ')' : '') + '.'); break; }
        case 'export': { const b = new Blob([JSON.stringify(S)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'investimentos-backup-' + new Date().toISOString().slice(0, 10) + '.json'; a.click(); break; }
        case 'wipe': if (confirm('Apagar todos os dados DESTE navegador? (O Drive não é alterado.)')) { await Local.del('state'); App.state = emptyState(); App.M = null; App.ins = []; App.render(); } break;
      }
    } catch (e) { console.error(e); toast(e.message || String(e), 8000); }
  });
  document.addEventListener('change', async (ev) => {
    const t = ev.target;
    if (t.dataset && t.dataset.filter) { App.filter[t.dataset.filter] = t.value; App.render(); }
    if (t.id === 'fileInput') { await importFiles([...t.files]); t.value = ''; }
    if (t.id === 'restoreInput' && t.files[0]) { try { adopt(JSON.parse(await t.files[0].text())); await App.commit(); toast('Backup restaurado.'); } catch (e) { toast('Backup inválido: ' + e.message); } }
  });
  document.addEventListener('details-toggle', () => {});
  document.addEventListener('toggle', (ev) => { if (ev.target.dataset && ev.target.dataset.details === 'closed') App.filter.closed = ev.target.open; }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#drawer').hidden = true; });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => App.render());

  // StatusInvest -> app (favorito)
  window.addEventListener('message', async (ev) => {
    if (ev.origin !== 'https://statusinvest.com.br') return;
    const d = ev.data;
    if (!d || d.type !== 'statusinvest') return;
    try { const r = Market.ingestStatusInvest(App.state, d.payload); await App.commit(); toast('StatusInvest sincronizado: ' + r.n + ' ativos' + (r.err.length ? ' (sem dados: ' + r.err.join(', ') + ')' : '') + '.', 8000); }
    catch (e) { toast(e.message, 8000); }
  });
  if (window.opener && location.hash === '#si') {
    let n = 0; const iv = setInterval(() => { try { window.opener.postMessage('si-ready', 'https://statusinvest.com.br'); } catch (e) { /* ok */ } if (++n > 40) clearInterval(iv); }, 500);
  }

  // ---------- início ----------
  (async function init() {
    try {
      const saved = await Local.get('state');
      if (saved) adopt(saved);
    } catch (e) { console.warn(e); }
    Google.restore();
    App.recompute();
    App.render();
    if (hasData()) App.fetchCdiQuiet();
    if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
  })();
})();
