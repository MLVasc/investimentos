# Meus Investimentos

App web (sem servidor) para controlar investimentos a partir dos relatórios da B3:
preço médio, lucro/prejuízo das vendas, proventos, renda fixa, IR estimado e insights.
Tudo roda no navegador; os dados ficam no navegador (IndexedDB) e, se você entrar com o Google,
numa pasta **Controle de Investimentos** do seu Drive.

## Como usar
1. Abra `index.html` por um endereço http(s) (veja "Publicar").
2. Em **Importar**, solte as planilhas da B3 (Área do Investidor › Extratos): *Negociação*, *Movimentação*,
   *Posição* e (opcional) *Proventos*. O app reconhece cada uma e soma sem duplicar.
3. **Ajustes › Pendências**: informe o preço médio real dos ativos comprados antes de nov/2019 ou em corretoras
   que a B3 não lista (ex.: Nu Invest). Sem isso o app estima o custo sem inventar lucro.
4. **Ajustes › StatusInvest**: arraste o favorito para a barra do navegador e clique nele dentro do
   statusinvest.com.br para trazer cotações (~5 anos) e proventos.

## O que é calculado
- Preço médio ponderado com as taxas da B3 (padrão 0,0325% = liquidação 0,0275% + negociação 0,005%; sem corretagem).
- Desdobramento, grupamento, bonificação (custo zero por padrão, editável), subscrição, incorporações e mudanças de ticker.
- Conciliação com a Posição da B3 (as quantidades calculadas precisam bater).
- Vendas: lucro/prejuízo por venda, day trade, e IR mensal estimado (isenção de R$ 20 mil em ações, FII 20%, compensação de prejuízo).
- Proventos (dividendo, JCP com IR retido, rendimento de FII, reembolso e aluguel de ações) e yield on cost.
- Renda fixa/Tesouro pelos fluxos da Movimentação + curva da Posição; comparação com o CDI (API do Banco Central).

## Publicar (GitHub Pages) e login Google
O login precisa de um endereço https autorizado no cliente OAuth do Google. O cliente padrão (o mesmo do app da
farmácia) funciona em `https://mlvasc.github.io`. Publicando este app como `https://mlvasc.github.io/<repo>/`
a origem é a mesma e não precisa configurar nada. Para usar outro cliente, troque em **Ajustes › Google e Drive**.
Escopo pedido: apenas `drive.file` (o app só enxerga o que ele criou) + perfil/e-mail.

## Arquivos
`index.html`, `css/style.css`, `js/parse.js` (leitura da B3), `js/engine.js` (cálculos), `js/insights.js`,
`js/market.js` (CDI, Brapi, StatusInvest), `js/store.js` (IndexedDB + Google Drive), `js/ui.js`.

> Estimativas de IR e insights são educacionais; confira com seu contador antes de pagar DARF.
