/* Leitura dos relatórios da B3 (Área do Investidor) -> linhas normalizadas.
 * Aceita: Negociação, Movimentação, Posição e Proventos a Receber (.xlsx).
 * Roda no navegador com a biblioteca SheetJS (global XLSX). */
(function (root) {
  const P = {};

  P.norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

  // dd/mm/aaaa -> aaaa-mm-dd
  P.date = (s) => {
    if (s == null || s === '' || s === '-') return null;
    if (s instanceof Date) return s.toISOString().slice(0, 10);
    const m = String(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    if (/^\d{4}-\d{2}-\d{2}/.test(String(s))) return String(s).slice(0, 10);
    return null;
  };

  P.num = (v) => {
    if (typeof v === 'number') return v;
    if (v == null) return null;
    const s = String(v).trim();
    if (s === '' || s === '-') return null;
    if (/^-?\d+([.,]\d+)?$/.test(s)) return parseFloat(s.replace(',', '.'));
    if (/^-?[\d.]+,\d+$/.test(s)) return parseFloat(s.replace(/\./g, '').replace(',', '.'));
    const n = parseFloat(s);
    return isNaN(n) ? null : n;
  };

  P.str = (v) => (v == null || v === '-' ? '' : String(v).trim());

  // "ITSA4 - ITAUSA S.A." -> "ITSA4"
  P.tickerOf = (prod) => String(prod || '').split(' - ')[0].trim();
  P.nameOf = (prod) => String(prod || '').split(' - ').slice(1).join(' - ').trim();
  // Ticker de bolsa (4 caracteres + 1 ou 2 dígitos). Ex.: ITSA4, MXRF11, ROXO34, A7RN11
  P.isExchangeTicker = (t) => /^[A-Z0-9]{4}\d{1,2}$/.test(t) && /[A-Z]/.test(t.slice(0, 4));
  // Chave estável de título de renda fixa: "CDB - CDB426CW9LK - BANCO..." -> "CDB - CDB426CW9LK"
  P.rfKey = (prod) => {
    const p = String(prod || '').split(' - ');
    if (/^(CDB|LCA|LCI|CRI|CRA|DEB|FCA|LC|LF|LIG)$/.test(p[0].trim())) return p.slice(0, 2).join(' - ').trim();
    return String(prod || '').trim();
  };

  function table(ws) {
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  }
  function cols(header) {
    const idx = {};
    header.forEach((h, i) => { idx[P.norm(h)] = i; });
    return (...names) => { for (const n of names) { if (idx[P.norm(n)] != null) return idx[P.norm(n)]; } return -1; };
  }
  const val = (row, i) => (i < 0 ? null : row[i]);

  P.detectKind = (wb) => {
    const names = wb.SheetNames.map(P.norm);
    if (names.some((n) => n.includes('proventos a receber') || n.includes('provisionad'))) return 'eventos';
    if (names.some((n) => n === 'acoes' || n.includes('renda fixa') || n.includes('fundo de investimento') || n.includes('tesouro direto'))) return 'posicao';
    const first = table(wb.Sheets[wb.SheetNames[0]])[0] || [];
    const h = first.map(P.norm);
    if (h.includes('data do negocio')) return 'negociacao';
    if (h.includes('entrada/saida')) return 'movimentacao';
    if (names.some((n) => n.includes('negocia'))) return 'negociacao';
    if (names.some((n) => n.includes('moviment'))) return 'movimentacao';
    return null;
  };

  P.parseNegociacao = (wb) => {
    const t = table(wb.Sheets[wb.SheetNames[0]]);
    const c = cols(t[0]);
    const iD = c('Data do Negócio'), iT = c('Tipo de Movimentação'), iM = c('Mercado'), iP = c('Prazo/Vencimento'),
      iI = c('Instituição'), iC = c('Código de Negociação'), iQ = c('Quantidade'), iPr = c('Preço'), iV = c('Valor');
    const out = [];
    for (const r of t.slice(1)) {
      const d = P.date(val(r, iD));
      if (!d) continue;
      const side = P.norm(val(r, iT)).startsWith('v') ? 'V' : 'C';
      const qty = P.num(val(r, iQ)) || 0;
      const price = P.num(val(r, iPr)) || 0;
      let value = P.num(val(r, iV));
      if (value == null) value = qty * price;
      out.push({
        d, side, mkt: P.norm(val(r, iM)).includes('fracion') ? 'F' : 'V', settle: P.date(val(r, iP)),
        inst: P.str(val(r, iI)), tk: P.str(val(r, iC)), qty, price, value,
      });
    }
    return out;
  };

  P.parseMovimentacao = (wb) => {
    const t = table(wb.Sheets[wb.SheetNames[0]]);
    const c = cols(t[0]);
    const iIO = c('Entrada/Saída'), iD = c('Data'), iM = c('Movimentação'), iP = c('Produto'), iI = c('Instituição'),
      iQ = c('Quantidade'), iPr = c('Preço unitário'), iV = c('Valor da Operação');
    const out = [];
    for (const r of t.slice(1)) {
      const d = P.date(val(r, iD));
      if (!d) continue;
      const prod = P.str(val(r, iP));
      const tk = P.tickerOf(prod);
      out.push({
        d, io: P.norm(val(r, iIO)).startsWith('c') ? 'C' : 'D', type: P.str(val(r, iM)), prod,
        tk: P.isExchangeTicker(tk) ? tk : '', inst: P.str(val(r, iI)),
        qty: P.num(val(r, iQ)), price: P.num(val(r, iPr)), value: P.num(val(r, iV)),
      });
    }
    return out;
  };

  P.parseEventos = (wb) => {
    const out = [];
    for (const sn of wb.SheetNames) {
      const t = table(wb.Sheets[sn]);
      if (!t.length) continue;
      const c = cols(t[0]);
      const iP = c('Produto'), iTp = c('Tipo'), iE = c('Tipo de Evento'), iD = c('Previsão de pagamento', 'Data de pagamento'),
        iI = c('Instituição'), iQ = c('Quantidade'), iPr = c('Preço unitário'), iV = c('Valor líquido');
      if (iP < 0) continue;
      for (const r of t.slice(1)) {
        const prod = P.str(val(r, iP));
        if (!prod || !P.date(val(r, iD))) continue;
        out.push({
          prod, tk: P.tickerOf(prod), tipo: P.str(val(r, iTp)), evento: P.str(val(r, iE)), pay: P.date(val(r, iD)),
          inst: P.str(val(r, iI)), qty: P.num(val(r, iQ)), unit: P.num(val(r, iPr)), net: P.num(val(r, iV)),
        });
      }
    }
    return out;
  };

  P.parsePosicao = (wb, asOf) => {
    const pos = { asOf, acoes: [], fundos: [], emprestimos: [], rf: [], tesouro: [] };
    for (const sn of wb.SheetNames) {
      const n = P.norm(sn);
      const t = table(wb.Sheets[sn]);
      if (!t.length) continue;
      const c = cols(t[0]);
      const rows = t.slice(1).filter((r) => r[0] && String(r[0]).includes(' - ') || (r[0] && n.includes('tesouro')));
      if (n === 'acoes' || n.includes('fundo de investimento')) {
        const iP = c('Produto'), iI = c('Instituição'), iC = c('Código de Negociação'), iIs = c('Código ISIN / Distribuição'),
          iT = c('Tipo'), iQ = c('Quantidade'), iPr = c('Preço de Fechamento'), iV = c('Valor Atualizado');
        for (const r of rows) {
          const tk = P.str(val(r, iC));
          if (!tk) continue;
          const o = {
            tk, name: P.nameOf(P.str(val(r, iP))), inst: P.str(val(r, iI)), isin: P.str(val(r, iIs)), tipo: P.str(val(r, iT)),
            qty: P.num(val(r, iQ)) || 0, price: P.num(val(r, iPr)), value: P.num(val(r, iV)),
          };
          (n === 'acoes' ? pos.acoes : pos.fundos).push(o);
        }
      } else if (n.includes('emprest')) {
        const iP = c('Produto'), iN = c('Natureza'), iQ = c('Quantidade'), iPr = c('Preço de Fechamento'), iV = c('Valor Atualizado'),
          iTx = c('Taxa'), iVc = c('Data de vencimento'), iR = c('Data de registro');
        for (const r of rows) {
          const prod = P.str(val(r, iP));
          pos.emprestimos.push({
            tk: P.tickerOf(prod), name: P.nameOf(prod), natureza: P.str(val(r, iN)), qty: P.num(val(r, iQ)) || 0,
            price: P.num(val(r, iPr)), value: P.num(val(r, iV)), rate: P.num(val(r, iTx)), venc: P.date(val(r, iVc)), reg: P.date(val(r, iR)),
          });
        }
      } else if (n.includes('renda fixa')) {
        const iP = c('Produto'), iI = c('Instituição'), iE = c('Emissor'), iC = c('Código'), iIx = c('Indexador'),
          iEm = c('Data de Emissão'), iV = c('Vencimento'), iQ = c('Quantidade'),
          iMv = c('Valor Atualizado MTM'), iCv = c('Valor Atualizado CURVA'), iFv = c('Valor Atualizado FECHAMENTO');
        for (const r of rows) {
          const prod = P.str(val(r, iP));
          const value = [val(r, iCv), val(r, iMv), val(r, iFv)].map(P.num).find((x) => x != null);
          pos.rf.push({
            prod, code: P.str(val(r, iC)), issuer: P.str(val(r, iE)), inst: P.str(val(r, iI)), idx: P.str(val(r, iIx)),
            emissao: P.date(val(r, iEm)), venc: P.date(val(r, iV)), qty: P.num(val(r, iQ)) || 0, value: value == null ? null : value,
          });
        }
      } else if (n.includes('tesouro')) {
        const iP = c('Produto'), iVc = c('Vencimento'), iQ = c('Quantidade'), iV = c('Valor Bruto', 'Valor bruto', 'Valor Atualizado', 'Valor Líquido'),
          iIx = c('Indexador');
        for (const r of t.slice(1)) {
          const prod = P.str(val(r, iP));
          if (!prod) continue;
          pos.tesouro.push({ prod, venc: P.date(val(r, iVc)), qty: P.num(val(r, iQ)) || 0, value: P.num(val(r, iV)), idx: P.str(val(r, iIx)) });
        }
      }
    }
    return pos;
  };

  // Lê um arquivo (ArrayBuffer). Devolve { kind, data, asOf }.
  P.parseBuffer = (buf, fileName) => {
    const wb = XLSX.read(buf, { type: 'array' });
    const kind = P.detectKind(wb);
    if (!kind) throw new Error('Não reconheci o arquivo "' + fileName + '". Use os relatórios da B3: Negociação, Movimentação, Posição ou Proventos.');
    const m = String(fileName || '').match(/(\d{4})-(\d{2})-(\d{2})/);
    const asOf = m ? m[1] + '-' + m[2] + '-' + m[3] : new Date().toISOString().slice(0, 10);
    let data;
    if (kind === 'negociacao') data = P.parseNegociacao(wb);
    else if (kind === 'movimentacao') data = P.parseMovimentacao(wb);
    else if (kind === 'eventos') data = P.parseEventos(wb);
    else data = P.parsePosicao(wb, asOf);
    return { kind, data, asOf, fileName };
  };

  // Junta linhas novas ao que já existe, sem duplicar (linhas idênticas contam por ocorrência).
  P.mergeRows = (oldRows, newRows) => {
    const key = (r) => JSON.stringify(r);
    const count = (rows) => {
      const m = new Map();
      for (const r of rows) { const k = key(r); m.set(k, (m.get(k) || 0) + 1); }
      return m;
    };
    const oc = count(oldRows), nc = count(newRows);
    const out = oldRows.slice();
    const seen = new Map();
    let added = 0;
    for (const r of newRows) {
      const k = key(r);
      const n = (seen.get(k) || 0) + 1; seen.set(k, n);
      if (n > (oc.get(k) || 0)) { out.push(r); added++; }
    }
    return { rows: out, added, total: newRows.length };
  };

  root.B3Parse = P;
  if (typeof module !== 'undefined') module.exports = P;
})(typeof window !== 'undefined' ? window : globalThis);
