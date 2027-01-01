# LegendList × FlashList no Fluxo — avaliação (2027-01-01)

Grupo 4 autorizado: testar `@legendapp/list` lado a lado contra a
FlashList do Fluxo e só trocar se ganhar **com prova**. Sem emulador
nem aparelho nesta máquina, prova de rolagem real não existe aqui —
e rolagem é justamente o que decidiria. **Veredito: não trocar por
ora.** Nada foi instalado; o pacote foi só baixado e inspecionado
fora do repo. Se um dia houver dor de rolagem medida no Fluxo, o
roteiro de teste no aparelho está no fim deste arquivo.

## Estado atual (o que seria trocado)

- `@shopify/flash-list` 2.3.2 no Fluxo (`src/components/FluxoRows.tsx`,
  `FlowList`) e na Despensa (`app/despensa.tsx`). Trocar só o Fluxo
  mantém as duas bibliotecas no bundle; trocar as duas aumenta a
  superfície da mudança.
- FlashList v2 mede a altura variável sozinha (sem
  `estimatedItemSize`), recicla sempre por tipo (`getItemType` com
  dia/divisor/lançamento/expandidos separados) e mantém a posição
  visível **ligada por padrão** (`maintainVisibleContentPosition`
  nos tipos da 2.3.2) — o Fluxo nem passa a prop.
- O Fluxo depende de três comportamentos calibrados em várias
  rodadas no aparelho: nascer no divisor "Hoje"
  (`initialScrollIndex` + `initialScrollIndexParams.viewOffset`
  negativo, abaixo da reserva do Resumo), âncoras por
  `scrollToIndex`/`scrollToOffset`, e a máquina do Resumo/scroller
  recolhendo gradual num `useAnimatedScrollHandler` (onBeginDrag /
  onScroll / onEndDrag / onMomentumEnd na thread nativa).

## Compatibilidade

- `@legendapp/list` 3.10.0 (latest estável em 2027-01-01; v4 ainda é
  preview `@next`, com mudanças de API — não usar). JS puro, sem
  código nativo: peer só `react: *`, `react-native` opcional.
  Import é `@legendapp/list/react-native` (não há export raiz) e
  `@legendapp/list/reanimated` para o `AnimatedLegendList`.
  Compatível em tese com RN 0.88.1 / React 19.3 / Fabric, e a troca
  iria por EAS Update, sem APK nova. Dependência nova:
  `use-sync-external-store` (não está no projeto hoje).
- Manutenção ativa (3.7→3.10 em sequência curta, changelog denso),
  mas a API ainda está mexendo: a v4 muda `sizeAtIndex`,
  `useRecyclingEffect` e a entrada de teclado. Trocar agora é
  acompanhar essa movimentação sem ganho provado.

## Prova objetiva feita aqui

**Typecheck** (probe fora do repo, TS 5.9 strict do projeto, tipos
reais da 3.10.0, conjunto exato de props do Fluxo):

- `LegendList` puro com as props do Fluxo compila — com uma
  adaptação obrigatória: `initialScrollIndexParams` não existe;
  vira `initialScrollIndex={{ index, viewOffset }}`.
  `getItemType`, `drawDistance`, `keyExtractor`, `renderItem`,
  `ListHeaderComponent`, `contentContainerStyle` (inclusive
  `minHeight: 1600`), `keyboardDismissMode`,
  `keyboardShouldPersistTaps`, `onScrollBeginDrag` e as chamadas de
  ref (`scrollToIndex` com `viewPosition`/`viewOffset`,
  `scrollToOffset`) têm assinatura compatível. A Despensa também
  compila.
- Troca literal **compila e quebra em silêncio**: passar
  `initialScrollIndexParams` (prop inexistente) e
  `onScroll={handlerAnimado}` no `LegendList` puro não gera erro de
  tipo. Em runtime a primeira é ignorada (o `viewOffset` some — o
  "Hoje" nasce escondido atrás do Resumo, bug já vivido) e o
  `onScroll` do núcleo é callback JS chamado pela própria lista,
  não worklet. Typecheck não protege essa troca.
- `AnimatedLegendList` (`/reanimated`) tem tipo quebrado no strict:
  `getItemType`, `getFixedItemSize`, `ItemSeparatorComponent`,
  `itemsAreEqual` e `onItemSizeChanged` viram obrigatórias
  (Pick sobre união). Contorna passando as quatro últimas como
  `undefined` explícito ou com cast — o Fluxo já usa cast no
  `AnimatedFlashList`, então é custo pequeno, mas é custo.
- O wrapper animado detecta props worklet e as retira do caminho JS
  (para o `createAnimatedComponent` interceptar) e oferece
  `sharedValues.scrollOffset`. Se o handler atual (quatro eventos)
  funciona inteiro assim, ou se a máquina do Resumo precisa ser
  reescrita sobre `scrollOffset` + reação + callbacks JS de
  drag/momentum, **só o aparelho diz**. Essa máquina é a peça mais
  delicada do Fluxo; reescrevê-la sem prova de ganho é o maior
  custo da troca.

**Bundle** (terser + gzip, arquivo a arquivo, mesmo método dos dois
lados; teto aproximado — Metro pode descartar parte não usada):

| | minificado | min + gzip |
| --- | ---: | ---: |
| FlashList 2.3.2 (`dist/*.js`) | 77 KB | 31 KB |
| LegendList 3.10.0 (RN + reanimated + shim) | 220 KB | 62 KB |

Trocar as duas telas: **+143 KB minificados** (+31 KB gzip).
Trocar só o Fluxo: soma os 220 KB inteiros, porque a FlashList
continua na Despensa.

**Benchmark sintético: não feito, de propósito.** Sem aparelho, um
benchmark aqui mediria montagem de componente em ambiente simulado,
não rolagem, fling nem tempo de frame — número que não decide nada
e ainda passaria impressão de prova.

## Custo de troca conhecido (além do bundle)

- **Posição visível**: padrão do LegendList é estabilizar tamanho
  (`size: true`) sem ancorar mudança de dados (`data: false`).
  Igualar a FlashList exige
  `maintainVisibleContentPosition={{ data: true, size: true }}` —
  e a semântica (ancoragem JS + nativa) é outra. Casos do Fluxo:
  expandir consolidado/fatura, efetivar/excluir acima da viewport,
  busca filtrando, inverter a ordem, troca de mês. Ancoragem de
  dados pode brigar com a âncora do "Hoje" e com a inversão.
- **Altura variável e nascimento no "Hoje"**: `estimatedItemSize` é
  um número só (fallback 100) para linhas de alturas bem diferentes
  (cabeçalho de dia, lançamento, carta expandida);
  `getFixedItemSize` cobre só tipo fixo. A posição inicial depende
  da estimativa das linhas acima do "Hoje" — exatamente o ponto que
  levou rodadas de calibragem na FlashList (pulo de 24dp etc.). O
  changelog da 3.9.2 promete pouso sem pulo visível mesmo com
  estimativa errada; promessa de changelog não é prova no nosso
  caso.
- **Reciclagem**: padrão desligada (`recycleItems: false`) — cada
  linha que entra monta do zero, que é justamente o custo que
  decidiria ganho ou perda. Ligar traz o risco de estado local
  vazando entre linhas: o swipe guarda `openSide`/`actionsMounted`/
  `translateX` (`FlowSwipeRow`), a carta guarda página atual. O
  `useRecyclingState` do LegendList tem assinatura diferente da
  FlashList. Hoje a FlashList recicla sempre e o código não usa
  esse hook — comportamento atual é o que está provado no dedo.
- **Gesto swipe**: linhas com `GestureDetector` horizontal dentro de
  lista vertical; o LegendList posiciona cada container de forma
  absoluta. Arbitragem gesto × rolagem é comportamento de aparelho.
- **`contentContainerStyle` dinâmico**: `paddingTop` é a reserva do
  Resumo e `minHeight: 1600` garante o recolhimento completo com
  poucos lançamentos. Como o LegendList trata padding/minHeight do
  container durante o recolhimento gradual, só no aparelho.

## Por que descartar por ora

Não há dor de rolagem aberta e medida no Fluxo que a troca resolva,
e o ganho alegado (rolagem mais suave) é exatamente o que não dá
para provar nesta máquina. Os custos são certos e imediatos:
bundle maior, máquina do Resumo em risco, semântica de ancoragem
nova, nascimento no "Hoje" recalibragem, tipos do wrapper animado
quebrados. Trocar no escuro violaria o critério do próprio grupo:
só troca se ganhar com prova.

## Se um dia for testar: roteiro no aparelho

Pré-condição: dor de rolagem reproduzível no Fluxo (mês cheio,
expandidos) registrada antes — sem isso não há contra o que ganhar.

1. Branch descartável: instalar `@legendapp/list@3.10.0`, trocar só
   o `FlowList` (Despensa fica), `initialScrollIndex` em objeto,
   `maintainVisibleContentPosition={{ data: true, size: true }}`,
   `recycleItems` ligado e desligado em duas passadas.
2. Handler: primeiro tentar o `useAnimatedScrollHandler` atual no
   `AnimatedLegendList`; se algum dos quatro eventos não disparar
   na thread nativa, parar e reavaliar (reescrever a máquina é
   outro escopo, precisa de autorização própria).
3. Conferir no dedo, mês atual e mês cheio antigo: nascer no
   "Hoje" sem pulo (abrir o app, voltar à aba, double clique no
   scroller junho→dezembro); Resumo e scroller recolhendo gradual
   e voltando; fling até o fim e de volta (branco piscando?);
   expandir consolidado e fatura no meio e no fim do mês (posição
   não pula); swipe efetiva/altera sem brigar com a rolagem; abrir
   swipe, rolar longe, voltar (estado não vazou); inverter ordem;
   busca abrir/fechar voltando ao offset; mês com poucos
   lançamentos recolhendo o Resumo inteiro; troca rápida de mês no
   carrossel.
4. Só fica se ganhar da FlashList nesses itens sem perder em
   nenhum — e aí decidir a Despensa junto, para não carregar as
   duas bibliotecas.
