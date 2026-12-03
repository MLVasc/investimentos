/* Cotações e índices.
 *  - CDI diário: API pública do Banco Central (funciona direto do navegador).
 *  - Brapi (opcional): cotação atual com token gratuito do usuário.
 *  - StatusInvest: o site bloqueia chamadas de outros endereços (CORS), então a sincronização é feita por um
 *    "favorito" (bookmarklet) que roda DENTRO do statusinvest.com.br, lê preços diários (~5 anos) e proventos de cada
 *    ativo e entrega ao app via postMessage (ou área de transferência). */
(function (root) {
  const M = {};

  M.fetchCDI = async (state) => {
    state.market = state.market || {};
    const cur = state.market.cdi;
    const today = new Date().toISOString().slice(0, 10);
    if (cur && cur.length && cur[cur.length - 1][0] >= root.Engine.addDays(today, -4) && state.market.cdiAt && state.market.cdiAt.slice(0, 10) === today) return false;
    const br = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
    const url = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json&dataInicial=' + br('2019-10-01') + '&dataFinal=' + br(today);
    const r = await fetch(url);
    if (!r.ok) throw new Error('Banco Central respondeu ' + r.status);
    const j = await r.json();
    state.market.cdi = j.map((x) => [x.data.slice(6, 10) + '-' + x.data.slice(3, 5) + '-' + x.data.slice(0, 2), parseFloat(x.valor)]);
    state.market.cdiAt = new Date().toISOString();
    return true;
  };

  // ---- Brapi (cotação atual) ----
  M.fetchBrapi = async (state, tickers, token, onProgress) => {
    state.market = state.market || {}; state.market.prices = state.market.prices || {};
    let ok = 0, fail = 0;
    for (let i = 0; i < tickers.length; i++) {
      const tk = tickers[i];
      try {
        const r = await fetch('https://brapi.dev/api/quote/' + encodeURIComponent(tk) + '?token=' + encodeURIComponent(token));
        if (!r.ok) throw new Error(r.status);
        const j = await r.json();
        const q = j.results && j.results[0];
        if (q && q.regularMarketPrice) {
          const prev = state.market.prices[tk] || {};
          state.market.prices[tk] = Object.assign({}, prev, { last: q.regularMarketPrice, date: (q.regularMarketTime || new Date().toISOString()).slice(0, 10), src: 'brapi' });
          ok++;
        } else fail++;
      } catch (e) { fail++; }
      if (onProgress) onProgress(i + 1, tickers.length);
      await new Promise((r) => setTimeout(r, 200));
    }
    state.market.pricesAt = new Date().toISOString();
    return { ok, fail };
  };

  // categoria do StatusInvest para cada classe
  M.siCategory = (cls) => ({ 'Ações': 'acao', 'FIIs': 'fii', 'Fiagro/Infra': 'fii', 'ETFs': 'etf', 'BDRs': 'bdr' }[cls] || 'acao');

  // ---- StatusInvest: recebe os dados enviados pelo favorito ----
  M.ingestStatusInvest = (state, payload) => {
    if (!payload || payload.v !== 1 || !payload.tickers) throw new Error('Dados do StatusInvest em formato desconhecido.');
    state.market = state.market || {}; state.market.prices = state.market.prices || {}; state.market.provents = state.market.provents || {};
    let n = 0, err = [];
    for (const [tk, d] of Object.entries(payload.tickers)) {
      if (d.error) { err.push(tk); continue; }
      const series = (d.series || []).filter((p) => p[1] > 0);
      if (series.length) {
        const last = series[series.length - 1];
        const s = series.map((p) => [+p[0].replace(/-/g, ''), p[1]]);
        const prev = state.market.prices[tk] || {};
        state.market.prices[tk] = Object.assign({}, prev, { last: last[1], date: last[0], series: s, src: 'statusinvest' });
        n++;
      } else err.push(tk);
      if (d.provents) {
        state.market.provents[tk] = d.provents.map((x) => ({ ed: dmy(x.ed), pd: dmy(x.pd), t: x.t, v: x.v })).filter((x) => x.pd || x.ed);
      }
    }
    state.market.siAt = payload.at || new Date().toISOString();
    return { n, err };
  };
  function dmy(s) { const m = String(s || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? m[3] + '-' + m[2] + '-' + m[1] : null; }

  // ---- gerador do favorito (bookmarklet) ----
  M.bookmarklet = (tickers, appUrl) => {
    const origin = new URL(appUrl).origin;
    const code = '(' + function (T, APP_URL, APP_ORIGIN) {
      if (location.hostname !== 'statusinvest.com.br') { alert('Abra o statusinvest.com.br e clique no favorito de novo.'); return; }
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;z-index:2147483647;top:12px;right:12px;background:#12161c;color:#fff;padding:14px 18px;border-radius:12px;font:600 14px system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.4);max-width:320px';
      document.body.appendChild(box);
      const say = (t) => { box.textContent = t; };
      const ymd = (s) => { const m = String(s).match(/^(\d{2})\/(\d{2})\/(\d{2,4})/); if (!m) return null; const y = m[3].length === 2 ? '20' + m[3] : m[3]; return y + '-' + m[2] + '-' + m[1]; };
      (async () => {
        const out = { v: 1, at: new Date().toISOString(), tickers: {} };
        for (let i = 0; i < T.length; i++) {
          const tk = T[i][0], cat = T[i][1];
          say('Sincronizando ' + (i + 1) + '/' + T.length + ': ' + tk);
          try {
            const h = { 'X-Requested-With': 'XMLHttpRequest' };
            const pr = await fetch('/' + cat + '/tickerprice?ticker=' + tk + '&type=4&currences%5B%5D=1', { method: 'POST', headers: h }).then((r) => r.json());
            const pv = await fetch('/' + cat + '/companytickerprovents?ticker=' + tk + '&chartProventsType=2', { headers: h }).then((r) => r.json());
            const pts = (pr[0] && pr[0].prices) || [];
            out.tickers[tk] = {
              series: pts.map((p) => [ymd(p.date), p.price]),
              provents: (pv.assetEarningsModels || []).map((m) => ({ ed: m.ed, pd: m.pd, t: m.et, v: m.v })),
            };
          } catch (e) { out.tickers[tk] = { error: String(e) }; }
          await new Promise((r) => setTimeout(r, 250));
        }
        const json = JSON.stringify(out);
        try { await navigator.clipboard.writeText(json); } catch (e) { /* ok */ }
        const w = window.open(APP_URL + '#si');
        const onMsg = (ev) => {
          if (ev.origin === APP_ORIGIN && ev.data === 'si-ready') {
            ev.source.postMessage({ type: 'statusinvest', payload: out }, APP_ORIGIN);
            say('Dados enviados ao app ✔ (' + Object.keys(out.tickers).length + ' ativos)');
            setTimeout(() => box.remove(), 3500);
            window.removeEventListener('message', onMsg);
          }
        };
        window.addEventListener('message', onMsg);
        if (!w) say('Pop-up bloqueado. Os dados foram copiados: cole em Ajustes › Colar dados.');
        else setTimeout(() => { if (box.parentNode && /Sincronizando/.test(box.textContent) === false && /enviados/.test(box.textContent) === false) say('Se o app não abriu, os dados estão na área de transferência: cole em Ajustes.'); }, 8000);
      })();
    }.toString() + ')(' + JSON.stringify(tickers) + ',' + JSON.stringify(appUrl) + ',' + JSON.stringify(origin) + ');';
    return 'javascript:' + encodeURIComponent(code);
  };

  // Conferência: o que o StatusInvest diz que cada ativo pagou x o que você recebeu (últimos 12 meses)
  M.crossCheck = (state, model) => {
    const prov = (state.market && state.market.provents) || {};
    const cut = root.Engine.addDays(model.today, -365);
    const rows = [];
    for (const p of model.current) {
      const list = prov[p.tk];
      if (!list) continue;
      let expected = 0;
      for (const x of list) {
        if (!x.pd || x.pd <= cut || x.pd > model.today || !x.ed) continue;
        const q = root.Engine.qtyAt(p, x.ed);
        expected += q * x.v;
      }
      const received = model.provents.filter((r) => r.income && r.ativo === p.tk && r.d > cut).reduce((s, r) => s + r.gross, 0);
      rows.push({ tk: p.tk, expected, received, diff: received - expected });
    }
    return rows;
  };

  root.Market = M;
})(typeof window !== 'undefined' ? window : globalThis);
