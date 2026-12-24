/**
 * MonthScroller — seletor horizontal de Mês/Ano para o Fluxo.
 *  - Mês mostra o NOME por extenso ("Novembro", "Dezembro",
 *    "Janeiro") e o ANO de referência pequenino embaixo do nome
 *    do vizinho — ele só some quando vizinho E centro estão no
 *    ano CORRENTE (Tiago, 2026-12-23 à noite, vídeos: em
 *    dezembro/2026 "janeiro de 27 tem, novembro de 26 não
 *    precisaria"; já em janeiro/2027, "fevereiro tinha que
 *    aparecer aqui, ó, 27" — fora do ano corrente os DOIS
 *    vizinhos marcam o ano, senão perde a referência de onde
 *    está: "Dez 2026 · Janeiro · Fev 2027").
 *    Vizinhos ALINHADOS na mesma linha do centro (v32: sem
 *    arco, sem giro, sem desvanecer). Trilho cinza-azulado em
 *    pílula, mês do centro em pílula branca e setas medalhão
 *    verde-suave com haste verde-escura (a branca com seta
 *    grafite ele achou "muito simples", vídeo 2026-12-23).
 *    Limpo: nada atrás dos meses — o
 *    círculo/tambor da v31 saiu no mesmo dia ("coisa feia").
 *    Segurar o centro (v36): a transição ACOMPANHA o tempo do
 *    segurar — durante os 1,2s os meses sobem e somem aos
 *    poucos enquanto os anos sobem de baixo, com trilho,
 *    setas e pílula parados (só os rótulos deslizam, como um
 *    odômetro leve); a barrinha âmbar na base da pílula é o
 *    próprio progresso e o ano pequenino dos vizinhos sai logo
 *    no começo, sem duplicar com o ano grande que entra.
 *    Soltou antes, volta pelo mesmo caminho, proporcional ao
 *    que já tinha andado. Completou, já está no modo ano sem
 *    salto (o rótulo final do segurar é o próprio chip do
 *    ano). Tocar num ano volta leve pelo caminho inverso.
 *    Vizinho ABREVIADO (vídeo do Tiago, 2026-12-23 à noite:
 *    "pode colocar uma abreviação do mês anterior e próximo
 *    para economizar espaço" — Novembro/Dezembro/Setembro por
 *    extenso apertavam e cortavam ao lado da pílula): centro
 *    continua por extenso, vizinho é "Nov"/"Dez"/"Jan" (com o
 *    ano pequenino quando é de outro ano). No cruzamento, a
 *    abreviação some enquanto o nome inteiro acende no centro.
 *    SEM PISCADA na troca (vídeo do Tiago, 2026-12-23 à noite:
 *    ao completar, os meses reapareciam sem pílula por um
 *    instante e voltava o ano): valor animado no driver nativo
 *    aplica na hora, antes do render do novo modo — zerar o
 *    progresso e trocar o deslocamento no handler repintava
 *    os chips de mês ainda montados. Agora os dois só mudam
 *    DEPOIS do commit do novo modo (useLayoutEffect), com o
 *    visual velho congelado até lá.
 *    Dois toques voltam ao mês atual.
 *    Vale Fluxo e Fatura (componente compartilhado, sem
 *    divergir; parte é parte, sem fundir com o cabeçalho).
 *  - O efeito é só transformação dos chips perto do centro a
 *    partir do deslocamento da barra (driver nativo, sem estado
 *    nem consulta nova): o item do centro é o selecionado. Toque
 *    no chip, setas e arrastar selecionam e centralizam o item.
 *  - Fatura com só dois meses (ex.: dez + jan): o selecionado
 *    continua no centro, o vizinho alinhado de um lado e o
 *    outro lado é o fim da linha — o trilho continua, a
 *    seta da ponta apaga e nenhum mês sem fatura é inventado.
 *    Quando os limites (min/max) chegam e a lista encolhe, o
 *    centro é refeito no mês selecionado (antes o deslocamento
 *    velho, de quando a lista era longa, deixava outro mês — ou
 *    vazio — no centro).
 *  - Limite é o DADO (Tiago, 2026-12-23 à noite): no passado a
 *    barra PARA no primeiro mês com dado (minMonth do Fluxo;
 *    na Fatura, primeira fatura) — nem solta para trás, nem
 *    parada num teto inventado (junho/2025 era o fallback de
 *    18 meses quando o limite não chegava). Para frente segue
 *    a projeção sem teto de antes (regra/parcelamento geram
 *    ocorrência futura), salvo maxMonth (última fatura). O
 *    limite pode chegar DEPOIS da montagem (consulta): a lista
 *    se estende até ele sem o centro pular.
 *  - Ideia do Tiago (2026-12-17): SEGURAR o mês do centro por 1,2s (era 3s, depois 2s; Tiago mandou baixar)
 *    (barrinha de progresso embaixo dele) vira o MESMO carrossel para
 *    ANO; TOCAR num ano (sem segurar de novo) vai direto para
 *    JANEIRO daquele ano, centralizado (limitado só ao primeiro mês
 *    navegável, se janeiro for antes dele). Um toque só basta: o
 *    toque vale ao SOLTAR o dedo (pressOut com candidato registrado
 *    no pressIn e cancelado se começar arrasto), porque o primeiro
 *    toque num ano com o carrossel ainda em movimento só parava o
 *    giro e o onPress se perdia — precisava clicar de novo.
 *    Sem calendáriozinho. Só onde enableYearMode (Fluxo).
 *  - Segurar medido pelo TOQUE no container, não pelo onLongPress
 *    do chip (2026-12-17, vídeo do Tiago: apertar o mês do centro
 *    e segurar só virava ano na SEGUNDA vez): o primeiro toque com
 *    o carrossel ainda assentando para o giro e o Pressable perde
 *    o long press, mesmo com o dedo parado no centro. Agora o
 *    onTouchStart na área da pílula arma o timer de 3s e só soltar
 *    o dedo ou arrastar para longe cancela — a primeira segurada
 *    sempre vira ano. Barrinha de progresso mora no pai, sobre a
 *    pílula, pelo mesmo motivo.
 *  - Cancelar ao soltar NÃO pode depender de um caminho só
 *    (2026-12-17, vídeo do Tiago: toque curto no mês, barrinha
 *    continuou rodando depois de tirar o dedo e virou ano sozinha
 *    — o onTouchEnd do container não chegou, o toque nasceu no
 *    chip/ScrollView filho). Agora TODO sinal de soltar cancela:
 *    onTouchEnd/Cancel do container, da barra e da linha externa,
 *    onPressOut e onPress do chip e o começo de arrasto. O chip
 *    não tem mais onLongPress de reserva (segundo timer de 3s
 *    independente, outro jeito de virar ano sem dedo), e o timer
 *    carrega uma geração: callback de segurada já cancelada é
 *    ignorado mesmo se algum cancelamento se perder no caminho.
 *    Segurar 3s só vira ano com o dedo ainda na tela.
 *  - Soltar com a barrinha cheia CONFIRMA (2026-12-17, Tiago:
 *    soltar depois dos 3s não reconhecia e precisava clicar duas
 *    vezes depois de setar mês/ano): releaseHold confirma se já
 *    deu o tempo, cancela se soltou antes, uma vez só por toque.
 *  - UM caminho de toque só, FORA do ScrollView (2026-12-17,
 *    vídeo do Tiago: teve que tocar 2 vezes para segurar o dez
 *    virar ano): o chip do centro mora dentro da barra rolável e
 *    o primeiro toque é roubado por ela — parar o giro / começar
 *    arrasto termina o Pressable do chip e o pressOut matava a
 *    segurada; na segunda vez, com a barra já parada, funcionava.
 *    Agora uma camada transparente sobre a pílula (só no modo
 *    mês) é dona do toque no centro: pressIn arma, pressOut
 *    resolve, retenção larga tolera a deriva natural do dedo.
 *    A barra não rouba o que não recebe. Arrastar continua
 *    valendo a partir de qualquer outro chip e das setas.
 *  - Gesto NATIVO (2026-12-17, depois de 4 tentativas com
 *    Pressable/timer JS e o Tiago repetindo "continua a mesma
 *    merda, tenho que tocar 2 vezes"): a camada sobre a pílula
 *    virou Gesture.LongPress do gesture-handler — reconhecimento
 *    fora da thread JS, sem disputar responder com a barra nem
 *    depender de pressIn/pressOut chegarem no meio da carga da
 *    tela. Alvo alargado (dedo pousa à direita do rótulo nos
 *    vídeos). Sem timer JS: onStart nativo vira ano.
 *  - DOIS TOQUES rápidos no centro voltam ao MÊS ATUAL,
 *    centralizado, nos dois modos (ideia do Tiago, 2026-12-17:
 *    voltar na mão arrastando/seta é chato). Gesto NATIVO
 *    Gesture.Tap numberOfTaps=2 na mesma camada sobre a pílula,
 *    em Race com o segurar de 1,2s (quem completar primeiro
 *    ganha) e em Exclusive com o toque simples do modo ano
 *    (toque simples no ano continua indo para janeiro dele; ele
 *    só espera o toque duplo falhar para não entrar no primeiro
 *    toque de um duplo). Arrastar/setas não mudam.
 *  - Correção (2026-12-17, vídeo do Tiago — "filtro lento, tem que
 *    tocar várias vezes, não centraliza"):
 *    · CENTRO: ao sair do modo ano para um ano antigo, o scrollTo do
 *      mês-alvo era CORTADO pelo tamanho da barra de anos (conteúdo
 *      curto) e nunca recentralizava — o mês certo carregava, mas o
 *      chip parado era outro (jul/2020 no centro, lista de dez/2020).
 *      Agora a barra REMONTA a cada troca mês↔ano já nascendo no
 *      deslocamento do item do centro (contentOffset), e o
 *      onContentSizeChange + rAF conferem o centro depois da
 *      montagem. Arrastar encaixa no passo exato (snapToInterval =
 *      passo entre chips = deslocamento que centraliza).
 *    · TOQUE IMEDIATO: a seleção visual é LOCAL e síncrona (ref +
 *      estado) — seta/toque repetido avança a cada toque mesmo com a
 *      tela ainda carregando o mês anterior (antes cada toque lia o
 *      índice do render anterior e vários toques viravam um só). O
 *      onChange para a tela é COALESCIDO (140 ms após o último
 *      toque): tocar 5× na seta carrega UM mês, o último, em vez de
 *      disparar 5 cargas pesadas do Fluxo disputando a thread.
 *      Arrastar idem: o mês do centro muda na hora no carrossel e só
 *      comita para a tela ao soltar (antes cada mês cruzado no
 *      arrasto disparava uma carga completa do Fluxo).
 *    · RENDER: chips memoizados com estado próprio de toque/segurar
 *      (apertar um chip não repinta os ~100 chips), nome do mês de
 *      tabela fixa (antes um Intl.DateTimeFormat novo por chip a
 *      cada render) e o componente inteiro memoizado (a carga do
 *      Fluxo repintando a tela não repinta o carrossel).
 *    · Chip com style OBJETO estático e largura fixa (style-função +
 *      className fazia o NativeWind descartar a largura e os anos
 *      colarem — print de 2026-12-17). Altura travada igual para
 *      pílula/barra/chip e um Text só com lineHeight fixo +
 *      includeFontPadding false: mês e ano no mesmo centro vertical.
 */

import React from 'react';
import { View, Pressable, Animated, Easing, type ScrollViewInstance } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { monthOf, todaySP, monthAdd, type Ym } from '../lib/dates';

// A barra nasce com INITIAL_*_MONTHS para cada lado. Para
// frente se estende sozinha (projeção sem teto, salvo
// maxMonth); para trás só até o minMonth (primeiro dado) —
// sem minMonth ainda (consulta a caminho) estende provisório
// e o limite, ao chegar, corta a lista nele.
const INITIAL_PAST_MONTHS = 18;
const PAST_BUFFER_MONTHS = 36;
const PAST_BUFFER_YEARS = 5;
const INITIAL_FUTURE_MONTHS = 36;
const FUTURE_BUFFER_MONTHS = 36;
const FUTURE_BUFFER_YEARS = 5;
const CHIP_W = 84; // px — largura fixa do chip ("Setembro"/"Dezembro" por extenso cabem; 3 meses à vista)
const CHIP_H = 40; // px — altura fixa do chip E da pílula (mês e ano iguais)
const CHIP_GAP = 2; // px — vão entre chips (passo real = 86)
const TRACK_H = 52; // px — altura do trilho cinza-azulado (v31)
const PITCH = CHIP_W + CHIP_GAP;
const PAD_X = 4; // respiro mínimo nas pontas
// Espera após o ÚLTIMO toque para comitar o mês na tela: toques
// repetidos na seta/chip viram uma carga só, a do mês final. O
// carrossel responde na hora (seleção local); a lista segue atrás.
const COMMIT_DELAY_MS = 140;
// Coalescência adaptativa: toque isolado comita rápido (70 ms — a
// carga começa logo); rajada de toques espaça (140/210 ms) para a
// tela carregar UM mês, o final, sem disparar carga no meio da rajada.
const COMMIT_DELAY_SINGLE_MS = 70;
const COMMIT_DELAY_BURST_MS = 210;
const BURST_WINDOW_MS = 450;
// Segurar o mês do centro por 1,2s vira ano (era ~3s, depois 2s; Tiago mandou baixar). Quem mede o tempo é o
// gesto NATIVO (Gesture.LongPress do gesture-handler), não timer JS
// nem o responder do Pressable: nas tentativas de 2026-12-17 a
// primeira segurada depois de abrir/setar mês-ano morria (pressIn
// perdido/atrasado disputando com a barra rolável e com a carga da
// tela na thread JS) e só a segunda virava ano. O gesto nativo
// reconhece o dedo parado fora da thread JS e dispara onStart com
// o dedo ainda na tela; a barrinha só desenha o progresso.
const HOLD_MS = 1200;
// Volta do ano para os meses (v36): transição leve pelo mesmo
// caminho do segurar, em 0,55s.
const RETURN_MS = 550;
// Alvo do segurar mais largo que a pílula: o dedo do Tiago pousa à
// direita do rótulo (vídeos de 2026-12-17). 128px cobre o centro
// com folga sem cobrir o centro dos chips vizinhos (passo de 86px).
const HOLD_TARGET_W = 128;
// Dois toques rápidos no centro voltam ao mês atual (Tiago,
// 2026-12-17). Janela generosa para o segundo toque, mas curta o
// bastante para o toque simples no ano (janeiro) não demorar a
// entrar: ele espera este prazo falhar antes de confirmar.
const DOUBLE_TAP_MAX_DELAY_MS = 300;
const TAP_MAX_DURATION_MS = 300;
const TAP_MAX_DISTANCE = 24;

/** Meses de `from` até `to` (positivo se `to` é depois). */
function diffMonths(from: Ym, to: Ym): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

const MONTH_NAMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Mês curto pt-BR sem ponto ("out") — tabela fixa, sem Intl por chip. */
export function shortMonthName(ym: Ym): string {
  return MONTH_NAMES[parseInt(ym.slice(5, 7), 10) - 1] ?? '';
}

const MONTH_FULL = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/** Rótulo do chip: só o nome do mês por extenso, sem ano (v13). */
function fullMonthLabel(ym: Ym): string {
  return MONTH_FULL[parseInt(ym.slice(5, 7), 10) - 1] ?? '';
}

/** Vizinho abreviado com inicial maiúscula ("Nov", "Dez"): mês
 *  grande por extenso apertava/cortava ao lado da pílula. */
function shortMonthLabel(ym: Ym): string {
  const s = shortMonthName(ym);
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/** Respiro nas pontas para o PRIMEIRO e o ÚLTIMO item também
 *  centralizarem na pílula. Com ele, o deslocamento que centraliza o
 *  item idx é idx * PITCH (para largura visível >= CHIP_W). */
function padXFor(viewW: number): number {
  return viewW > 0 ? Math.max(PAD_X, viewW / 2 - CHIP_W / 2) : PAD_X;
}

/** Deslocamento que deixa o item idx EXATAMENTE no centro da pílula. */
function centerOffsetFor(idx: number, viewW: number): number {
  return Math.max(0, Math.round(padXFor(viewW) + idx * PITCH + CHIP_W / 2 - viewW / 2));
}

type ChipProps = {
  item: string;
  label: string;
  /** Rótulo do vizinho (mês abreviado); sem ele, usa `label`.
   *  O centro sempre mostra `label` por extenso. */
  farLabel?: string;
  /** Ano pequenino embaixo do nome do vizinho: só some quando
   *  vizinho e centro estão no ano corrente; fora dele os dois
   *  lados marcam o ano (referência de onde está). */
  subLabel?: string;
  /** Ano grande que entra durante o segurar (v36), só nos
   *  chips a ±1 do centro: centro = ano dele, vizinhos =
   *  ano−1/ano+1 — o destino é o próprio modo ano. */
  holdYearLabel?: string;
  holdYearIsCurrent?: boolean;
  active: boolean;
  isCurrent: boolean;
  mode: 'month' | 'year';
  /** Índice absoluto na barra: o centro dele é idx * PITCH. */
  index: number;
  /** Deslocamento da barra (driver nativo): alimenta o cruzamento
   *  pílula/texto do centro. */
  scrollAnim: Animated.Value;
  /** Só os chips perto do centro cruzam pílula/texto; os demais
   *  (fora da vista ou passando numa viagem longa) ficam planos,
   *  sem custo. Vizinho sempre alinhado: sem arco/giro/fade. */
  carousel: boolean;
  /** Segurando o centro (v36): só o chip do centro recebe —
   *  aperta um fio, anel âmbar e barrinha na base da pílula.
   *  O progresso (holdProgress) vai aos chips perto do centro:
   *  é ele que desliza os rótulos mês→ano no ritmo do dedo. */
  holding?: boolean;
  holdProgress?: Animated.Value;
  onPressItem: (item: string) => void;
  /** Toque no ano vale ao soltar o dedo (ver cabeçalho): pressIn
   *  registra o candidato, pressOut confirma se não virou arrasto. */
  onPressInItem: (item: string) => void;
  /** released=false é terminação do toque (carrossel parando o
   *  giro) com o dedo AINDA na tela: não cancela a segurada. */
  onPressOutItem: (item: string, released: boolean) => void;
};

/**
 * Chip memoizado com estado PRÓPRIO de toque/segurar: apertar ou
 * segurar um chip repinta só ele, nunca os ~100 chips da barra.
 */
const ScrollerChip = React.memo(function ScrollerChip({
  item, label, farLabel, subLabel, holdYearLabel, holdYearIsCurrent, active, isCurrent, mode, index, scrollAnim, carousel, holding, holdProgress,
  onPressItem, onPressInItem, onPressOutItem,
}: ChipProps) {
  const [pressed, setPressed] = React.useState(false);
  // Vizinhos ALINHADOS (v32): mesma linha do centro, sem descer
  // no arco, sem girar e sem desvanecer. Só a pílula branca +
  // texto verde-escuro acendem conforme o chip chega ao centro
  // (cruzamento suave), interpolado do deslocamento no driver
  // nativo — arrastar não repinta chip nenhum pela thread JS.
  const c = index * PITCH;
  const inputRange = [c - 1.65 * PITCH, c - PITCH, c - 0.5 * PITCH, c, c + 0.5 * PITCH, c + PITCH, c + 1.65 * PITCH];
  const near = carousel
    ? scrollAnim.interpolate({ inputRange, outputRange: [0, 0, 0.31, 1, 0.31, 0, 0], extrapolate: 'clamp' })
    : active ? 1 : 0;
  const far = carousel
    ? scrollAnim.interpolate({ inputRange, outputRange: [1, 1, 0.69, 0, 0.69, 1, 1], extrapolate: 'clamp' })
    : active ? 0 : 1;
  // Transição do segurar (v36): o progresso linear do dedo vira
  // movimento suave nas pontas (smoothstep amostrado) — metade
  // do segurar, metade da transição. Meses sobem 18px e somem,
  // anos sobem de baixo; o ano pequenino do vizinho sai logo no
  // começo para não duplicar com o ano grande que entra. Tudo
  // interpolação do mesmo Animated.Value, no driver nativo:
  // segurar não repinta chip nenhum pela thread JS.
  const hold = mode === 'month' && holdProgress ? holdProgress : null;
  const HOLD_IN = [0, 0.25, 0.5, 0.75, 1];
  const monthTranslateY = hold
    ? hold.interpolate({ inputRange: HOLD_IN, outputRange: [0, -2.8, -9, -15.2, -18], extrapolate: 'clamp' })
    : 0;
  const monthOpacity = hold
    ? hold.interpolate({ inputRange: HOLD_IN, outputRange: [1, 0.75, 0.2, 0, 0], extrapolate: 'clamp' })
    : 1;
  const subOpacity = hold
    ? hold.interpolate({ inputRange: [0, 0.15, 0.286, 1], outputRange: [1, 0.475, 0, 0], extrapolate: 'clamp' })
    : 1;
  const yearTranslateY = hold
    ? hold.interpolate({ inputRange: HOLD_IN, outputRange: [18, 15.2, 9, 2.8, 0], extrapolate: 'clamp' })
    : 18;
  const yearOpacity = hold
    ? hold.interpolate({ inputRange: HOLD_IN, outputRange: [0, 0, 0.39, 0.81, 1], extrapolate: 'clamp' })
    : 0;
  const yearScale = hold && active
    ? hold.interpolate({ inputRange: HOLD_IN, outputRange: [0.94, 0.949, 0.97, 0.991, 1], extrapolate: 'clamp' })
    : 1;
  // Barrinha/anel: entram com o dedo e somem ao completar —
  // no modo ano não sobra resíduo do segurar.
  const holdFade = hold
    ? hold.interpolate({ inputRange: [0, 0.12, 0.85, 1], outputRange: [0, 1, 1, 0], extrapolate: 'clamp' })
    : 0;

  return (
    <Pressable
      onPress={() => onPressItem(item)}
      // SEM onLongPress aqui: o segurar de 1,2s é um gesto só, o do
      // toque no container do pai. Um segundo timer independente
      // no chip é outro jeito de virar ano sem o dedo na tela se
      // o pressOut dele se perder (vídeo de 2026-12-17).
      onPressIn={() => { setPressed(true); onPressInItem(item); }}
      onPressOut={(e) => {
        setPressed(false);
        // touches vazio = dedo saiu da tela. Com dedo ainda nela
        // é terminação (primeiro toque parando o giro): a segurada
        // do container continua valendo até soltar de verdade.
        onPressOutItem(item, (e.nativeEvent.touches?.length ?? 0) === 0);
      }}
      accessibilityRole="button"
      accessibilityLabel={mode === 'year' ? `Ano ${item}` : `Mês ${label}${subLabel ? ` de ${subLabel}` : ''}`}
      // Style OBJETO estático: com style-função + className o
      // NativeWind descartava a largura e o chip encolhia para o
      // texto (anos colados no print de 2026-12-17). flexShrink 0
      // trava o passo real de 86px que o centro usa na conta.
      style={{
        width: CHIP_W,
        height: TRACK_H,
        flexShrink: 0,
        flexGrow: 0,
        marginRight: CHIP_GAP,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.55 : 1,
        transform: [{ scale: pressed ? 0.94 : 1 }],
      }}
    >
      <View
        style={{
          width: CHIP_W,
          height: CHIP_H,
          alignItems: 'center',
          justifyContent: 'center',
          // Segurando (v36): a pílula aperta um fio — sinal de que
          // o dedo pegou, sem mover vizinho nenhum.
          transform: [{ scale: holding ? 0.988 : 1 }],
        }}
      >
        {/* Pílula branca do mês do centro, acendendo no cruzamento. */}
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 1,
            left: 0,
            width: CHIP_W,
            height: CHIP_H - 2,
            borderRadius: 99,
            borderWidth: 1,
            borderColor: '#cfe0d6',
            opacity: near,
            elevation: 3,
            shadowColor: '#0f172a',
            shadowOpacity: 0.15,
            shadowRadius: 5,
            shadowOffset: { width: 0, height: 3 },
            overflow: 'hidden',
          }}
        >
          <LinearGradient
            colors={['#ffffff', '#f4f8f6']}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={{ flex: 1 }}
          />
        </Animated.View>
        {/* Rótulos na MESMA caixa (largura cheia do chip, centro
            exato): vizinho e centro cruzam sem duplicar nem
            desalinhar número nenhum. includeFontPadding false
            tira o respiro extra que o Android soma em cima da
            fonte e empurrava o ano (fonte maior) para baixo.
            Vizinho fora do ano corrente (ou centro fora dele)
            traz nome + ano pequenino embaixo; os dois no ano
            corrente, só o nome — ao arrastar,
            o ano pequeno acende/apaga no cruzamento junto com
            a pílula. Segurando, os rótulos de mês sobem e somem
            no ritmo do dedo (monthTranslateY/monthOpacity) e os
            anos sobem de baixo; pílula e trilho ficam parados. */}
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            transform: [{ translateY: monthTranslateY }],
          }}
        >
          {/* Vizinho: mês abreviado + ano de referência pequenino. */}
          <Animated.View
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 0,
              bottom: 0,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: Animated.multiply(far, monthOpacity),
            }}
          >
            <Animated.Text
              numberOfLines={1}
              style={{
                color: isCurrent ? '#047857' : '#64748B',
                fontSize: mode === 'year' ? 15 : 14.5,
                lineHeight: mode === 'year' ? 20 : 16,
                fontWeight: '600',
                letterSpacing: mode === 'year' ? 0.4 : -0.2,
                textAlign: 'center',
                includeFontPadding: false,
              }}
            >
              {farLabel ?? label}
            </Animated.Text>
            {mode === 'month' && subLabel ? (
              <Animated.Text
                numberOfLines={1}
                style={{
                  opacity: subOpacity,
                  color: '#94a3b8',
                  fontSize: 9.5,
                  lineHeight: 11,
                  fontWeight: '700',
                  letterSpacing: 1.3,
                  textAlign: 'center',
                  includeFontPadding: false,
                }}
              >
                {subLabel}
              </Animated.Text>
            ) : null}
          </Animated.View>
          {/* Centro: só o nome (mês) ou só o ano, maior e limpo
              no meio da pílula. */}
          <Animated.View
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 0,
              bottom: 0,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: Animated.multiply(near, monthOpacity),
            }}
          >
            <Animated.Text
              numberOfLines={1}
              style={{
                color: '#065f46',
                fontSize: mode === 'year' ? 19 : 15,
                lineHeight: mode === 'year' ? 22 : 17,
                fontWeight: '800',
                letterSpacing: mode === 'year' ? 0.4 : -0.3,
                textAlign: 'center',
                includeFontPadding: false,
              }}
            >
              {label}
            </Animated.Text>
          </Animated.View>
        </Animated.View>
        {/* Ano que entra segurando (v36), só a ±1 do centro:
            mesmo desenho do chip do modo ano (vizinho 15/600,
            centro 19/800), então completar o segurar e trocar
            de modo é o mesmo desenho — sem salto. Na volta
            (tocar num ano) ele sai pelo mesmo caminho. */}
        {mode === 'month' && holdYearLabel ? (
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 0,
              bottom: 0,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: yearOpacity,
              transform: [{ translateY: yearTranslateY }, { scale: yearScale }],
            }}
          >
            <Animated.Text
              numberOfLines={1}
              style={{
                color: active ? '#065f46' : holdYearIsCurrent ? '#047857' : '#64748B',
                fontSize: active ? 19 : 15,
                lineHeight: active ? 22 : 20,
                fontWeight: active ? '800' : '600',
                letterSpacing: 0.4,
                textAlign: 'center',
                includeFontPadding: false,
              }}
            >
              {holdYearLabel}
            </Animated.Text>
          </Animated.View>
        ) : null}
        {/* Segurar (v36): anel âmbar leve dentro da pílula e
            barrinha na BASE dela — ela é o próprio progresso da
            transição dos rótulos e some ao completar. scaleX no
            driver nativo: encher não passa pela JS. */}
        {holding && holdProgress ? (
          <>
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                opacity: holdFade,
                top: 2,
                left: 1,
                width: CHIP_W - 2,
                height: CHIP_H - 4,
                borderRadius: 99,
                borderWidth: 1.5,
                borderColor: 'rgba(245,158,11,0.4)',
              }}
            />
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                opacity: holdFade,
                bottom: 4,
                left: '50%',
                marginLeft: -29,
                width: 58,
                height: 3,
                borderRadius: 99,
                backgroundColor: '#e9dfca',
                overflow: 'hidden',
              }}
            >
              <Animated.View
                style={{
                  width: 58,
                  height: 3,
                  borderRadius: 99,
                  transformOrigin: 'left center',
                  transform: [{ scaleX: holdProgress }],
                }}
              >
                <LinearGradient
                  colors={['#d97706', '#f59e0b']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ flex: 1 }}
                />
              </Animated.View>
            </Animated.View>
          </>
        ) : null}
      </View>
    </Pressable>
  );
});

type ArrowProps = {
  dir: -1 | 1;
  label: string;
  dimmed: boolean;
  onNudge: (dir: -1 | 1) => void;
};

/** Seta medalhão verde-suave com estado próprio de toque:
 *  apertar não repinta a barra, a seta cresce um fio e o
 *  medalhão acende verde-escuro com seta branca. A versão
 *  branca com seta grafite fina ele achou "muito simples"
 *  (vídeo, 2026-12-23 à noite): agora anel interno, haste
 *  grossa verde-escura, cabeça maior e ponto na cauda — meio-
 *  termo trabalhado, sem poluir. Sem separador: o trilho dos
 *  meses é peça própria entre as duas setas. */
const ScrollerArrow = React.memo(function ScrollerArrow({ dir, label, dimmed, onNudge }: ArrowProps) {
  const [pressed, setPressed] = React.useState(false);
  // A seta responde no pressIn (dedo pousou = já anda, sem esperar
  // soltar); o onPress que vem atrás é o MESMO toque e não anda de
  // novo. Acessibilidade (TalkBack) ativa sem pressIn: aí o onPress
  // é quem anda — dedupe por tempo, um avanço por ativação sempre.
  const lastPressInAt = React.useRef(0);
  return (
    <Pressable
      onPress={() => { if (Date.now() - lastPressInAt.current >= 1500) onNudge(dir); }}
      onPressIn={() => { setPressed(true); lastPressInAt.current = Date.now(); onNudge(dir); }}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
      style={{
        width: 46,
        height: TRACK_H,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: dimmed ? 0.35 : pressed ? 0.9 : 1,
        transform: [{ scale: pressed ? 1.07 : 1 }],
        zIndex: 3,
      }}
    >
      <LinearGradient
        colors={pressed ? ['#047857', '#065f46'] : ['#f2fbf6', '#d9efe2']}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          borderWidth: 1.25,
          borderColor: pressed ? '#065f46' : '#a7d7bc',
          alignItems: 'center',
          justifyContent: 'center',
          elevation: 3,
          shadowColor: '#065f46',
          shadowOpacity: 0.18,
          shadowRadius: 5,
          shadowOffset: { width: 0, height: 3 },
        }}
      >
        {/* Anel interno: o medalhão ganha corpo sem enfeite. */}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: 36,
            height: 36,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: pressed ? 'rgba(255,255,255,0.35)' : 'rgba(6,95,70,0.18)',
          }}
        />
        {/* Seta com haste desenhada (glifo novo exigiria regenerar
            a fonte subset): ponto na cauda + haste grossa + cabeça
            em chevron maior, espelhada para a esquerda. */}
        <View style={{ width: 22, height: 20, transform: [{ scaleX: dir }] }}>
          <View style={{ position: 'absolute', left: 0, top: 7.2, width: 5.6, height: 5.6, borderRadius: 3, backgroundColor: pressed ? '#ffffff' : '#047857' }} />
          <View style={{ position: 'absolute', left: 3, top: 8.3, width: 14, height: 3.4, borderRadius: 2, backgroundColor: pressed ? '#ffffff' : '#065f46' }} />
          <View
            style={{
              position: 'absolute',
              right: 1,
              top: 4,
              width: 12,
              height: 12,
              borderTopWidth: 3.4,
              borderRightWidth: 3.4,
              borderColor: pressed ? '#ffffff' : '#065f46',
              borderTopRightRadius: 3,
              transform: [{ rotate: '45deg' }],
            }}
          />
        </View>
      </LinearGradient>
    </Pressable>
  );
});

function MonthScrollerBase({ value, onChange, minMonth, maxMonth, enableYearMode = false }: {
  value: Ym;
  onChange: (ym: Ym) => void;
  /** Mês mais antigo navegável: primeiro mês com dado no Fluxo,
   *  primeira fatura na Fatura. A barra PARA nele. Sem ele ainda
   *  (consulta a caminho), o passado é provisório. */
  minMonth?: Ym;
  /** Mês mais recente navegável (última fatura do cartão, na tela da
   *  Fatura): a barra PARA nele — mês sem fatura não aparece nem é
   *  alcançável por seta, toque ou arrasto. Sem ele (Fluxo), futuro
   *  sem teto como antes. */
  maxMonth?: Ym;
  /** Segurar o mês do centro por 1,2s vira ano no mesmo carrossel;
   *  tocar num ano volta para os meses dele (ideia do Tiago para o
   *  histórico longo). Só o Fluxo liga. */
  enableYearMode?: boolean;
}) {
  const current = monthOf(todaySP());
  const currentYear = current.slice(0, 4);
  // Horizonte do futuro (meses à frente do mês corrente): cresce
  // conforme o usuário avança, sem teto. O ref espelha de forma
  // síncrona para toque repetido rápido nunca bater numa ponta velha.
  // Nasce já cobrindo o mês inicial + folga: a lista de meses NÃO
  // depende de `value` (antes cada troca de mês reconstruía os ~165
  // meses e os anos). Quem avança estende via ensureFutureThrough
  // antes de selecionar; mudança externa idem no efeito do value.
  const initialFutureMonths = Math.max(
    INITIAL_FUTURE_MONTHS,
    diffMonths(current, value) + FUTURE_BUFFER_MONTHS
  );
  const [futureMonths, setFutureMonths] = React.useState(initialFutureMonths);
  const futureMonthsRef = React.useRef(initialFutureMonths);
  const ensureFutureThrough = React.useCallback((ym: Ym) => {
    if (maxMonth && ym > maxMonth) ym = maxMonth;
    const needed = diffMonths(current, ym) + FUTURE_BUFFER_MONTHS;
    if (needed > futureMonthsRef.current) {
      futureMonthsRef.current = needed;
      setFutureMonths(needed);
    }
  }, [current, maxMonth]);
  const ensureFutureYear = React.useCallback((year: string) => {
    ensureFutureThrough(`${parseInt(year, 10) + FUTURE_BUFFER_YEARS}-12` as Ym);
  }, [ensureFutureThrough]);

  // Horizonte do passado: nasce cobrindo o mês inicial e o
  // minMonth já conhecido; se o limite chega depois (consulta
  // do primeiro dado), o efeito abaixo estende até ele. Com
  // minMonth presente, NUNCA estende além dele.
  // ensurePastThrough devolve quantos meses foram PREPENDIDOS:
  // quem seleciona usa o delta para o índice novo e o efeito de
  // limites corrige o deslocamento da barra no mesmo passo.
  // Só estende perto da ponta (≤12 meses do começo): selecionar
  // mês comum não prepende nada nem mexe no centro.
  const initialPastMonths = Math.max(
    INITIAL_PAST_MONTHS,
    diffMonths(value, current) + PAST_BUFFER_MONTHS,
    minMonth ? diffMonths(minMonth, current) : 0
  );
  const [pastMonths, setPastMonths] = React.useState(initialPastMonths);
  const pastMonthsRef = React.useRef(initialPastMonths);
  const ensurePastThrough = React.useCallback((ym: Ym): number => {
    if (minMonth) return 0; // limite de verdade (Fatura): lista já começa nele
    const firstYm = monthAdd(current, -pastMonthsRef.current);
    if (diffMonths(firstYm, ym) > 12) return 0;
    const needed = diffMonths(ym, current) + PAST_BUFFER_MONTHS;
    if (needed <= pastMonthsRef.current) return 0;
    const delta = needed - pastMonthsRef.current;
    pastMonthsRef.current = needed;
    setPastMonths(needed);
    return delta;
  }, [current, minMonth]);
  const ensurePastYear = React.useCallback((year: string): number => {
    // Só perto da ponta: entrar no modo ano no ano corrente não
    // prepende década nenhuma.
    const firstYear = parseInt(monthAdd(current, -pastMonthsRef.current).slice(0, 4), 10);
    if (parseInt(year, 10) - firstYear > 2) return 0;
    return ensurePastThrough(`${parseInt(year, 10) - PAST_BUFFER_YEARS}-01` as Ym);
  }, [current, ensurePastThrough]);

  React.useEffect(() => {
    if (!minMonth) return;
    const needed = diffMonths(minMonth, current);
    if (needed > pastMonthsRef.current) {
      pastMonthsRef.current = needed;
      setPastMonths(needed);
    }
  }, [minMonth, current]);

  const months = React.useMemo<Ym[]>(() => {
    const list: Ym[] = [];
    for (let i = -pastMonths; i <= futureMonths; i++) {
      const ym = monthAdd(current, i);
      if (minMonth && ym < minMonth) continue;
      if (maxMonth && ym > maxMonth) break;
      list.push(ym);
    }
    return list;
  }, [current, minMonth, maxMonth, pastMonths, futureMonths]);

  const years = React.useMemo<string[]>(() => {
    if (months.length === 0) return [];
    const firstYear = parseInt(months[0].slice(0, 4), 10);
    const lastYear = parseInt(months[months.length - 1].slice(0, 4), 10);
    const list: string[] = [];
    for (let y = firstYear; y <= lastYear; y++) list.push(String(y));
    return list;
  }, [months]);

  const [mode, setMode] = React.useState<'month' | 'year'>('month');
  // Seleção LOCAL do carrossel: responde ao toque na hora, antes de a
  // tela terminar de carregar o mês. `value` (prop) é o mês já
  // comitado na tela; os dois se encontram no commit coalescido.
  const [localMonth, setLocalMonth] = React.useState<Ym>(value);
  const [yearCursor, setYearCursor] = React.useState(value.slice(0, 4));
  const [viewW, setViewW] = React.useState(0);

  const items: string[] = mode === 'year' ? years : months;
  const activeItem = mode === 'year' ? yearCursor : localMonth;
  // Índice por conta, não indexOf: o item ativo pode estar além da
  // lista já renderizada por um instante (futuro estendendo).
  const selectedIndex = months.length === 0 ? -1
    : mode === 'year'
      ? parseInt(yearCursor, 10) - parseInt(months[0].slice(0, 4), 10)
      : diffMonths(months[0], localMonth);
  const padX = padXFor(viewW);
  // JANELA de chips (2026-12-21, Tiago: voltando muitos anos no modo
  // ano até 2016, travava): a barra de meses vai do primeiro mês do
  // histórico (2016-04) ao futuro estendido — ~165 chips, TODOS
  // montados num ScrollView comum. Entrar no modo ano desmontava os
  // 165 e sair remontava os 165 de uma vez (Pressable + Text +
  // className por chip): era o congelamento. A carga do mês antigo
  // em si é barata (medido no backup: 2016-04 = 67 consultas/14 ms,
  // menos que dez/2026). Agora só monta uma janela em volta do item
  // do centro; espaçadores nas pontas preservam a largura total e
  // TODOS os deslocamentos (centro, snap, arrasto) ficam idênticos —
  // a geometria é por conta (idx * PITCH), nunca pelo que está
  // montado. A janela acompanha a seleção, que acompanha o centro
  // no arrasto; o raio cobre a área visível (~5 chips) com folga
  // para o giro rápido não mostrar vazio.
  const WINDOW_RADIUS = 14;
  // Salto animado longo (dois toques voltando ao mês atual de 2016):
  // a seleção já está no destino, mas a barra ainda está viajando —
  // a janela acompanha a POSIÇÃO da barra durante a viagem (senão
  // passaria só espaçador vazio) e volta a seguir a seleção ao
  // chegar perto dela. Atualiza só quando o centro da barra se
  // aproxima da borda da janela, não a cada evento de rolagem.
  const [scrollWindowIdx, setScrollWindowIdx] = React.useState<number | null>(null);
  const windowBase = scrollWindowIdx != null && Math.abs(scrollWindowIdx - selectedIndex) > WINDOW_RADIUS - 4
    ? scrollWindowIdx
    : selectedIndex;
  const windowCenter = Math.min(Math.max(windowBase, 0), Math.max(items.length - 1, 0));
  const windowStart = Math.max(0, windowCenter - WINDOW_RADIUS);
  const windowEnd = Math.min(items.length, windowCenter + WINDOW_RADIUS + 1);
  const windowItems = items.slice(windowStart, windowEnd);
  const windowBoundsRef = React.useRef({ start: windowStart, end: windowEnd });
  windowBoundsRef.current = { start: windowStart, end: windowEnd };

  // Refs espelho: os handlers leem/escrevem AQUI, de forma síncrona —
  // toque repetido avança a cada toque mesmo sem render no meio.
  const modeRef = React.useRef(mode);
  const localMonthRef = React.useRef(localMonth);
  const yearCursorRef = React.useRef(yearCursor);
  const monthsRef = React.useRef(months);
  const yearsRef = React.useRef(years);
  const itemsRef = React.useRef(items);
  const viewWRef = React.useRef(0);
  const onChangeRef = React.useRef(onChange);
  modeRef.current = mode;
  monthsRef.current = months;
  yearsRef.current = years;
  itemsRef.current = items;
  onChangeRef.current = onChange;
  // localMonthRef/yearCursorRef/modeRef são escritos nos handlers
  // (antes do setState) e aqui só na montagem — não espelhar no
  // render, senão um render atrasado desfaz o toque seguinte.

  /** Índice do mês na barra por conta (vale além da lista renderizada). */
  const indexOfMonth = React.useCallback((ym: Ym) => {
    const first = monthsRef.current[0];
    return first ? diffMonths(first, ym) : -1;
  }, []);
  const indexOfYear = React.useCallback((year: string) => {
    const first = monthsRef.current[0];
    return first ? parseInt(year, 10) - parseInt(first.slice(0, 4), 10) : -1;
  }, []);

  const scrollerRef = React.useRef<ScrollViewInstance | null>(null);
  const scrollX = React.useRef(0);
  const draggingRef = React.useRef(false);
  // Momentum só resolve seleção se nasceu de um ARRASTO: o fim do
  // scroll animado por seta/toque/dois-toques também dispara
  // onMomentumScrollEnd e re-selecionava o mês (render + commit à toa).
  const momentumFromDragRef = React.useRef(false);
  const lastLongPressAt = React.useRef(0);
  // Candidato a toque no ano: registrado no pressIn, cancelado se o
  // gesto virar arrasto (onScrollBeginDrag) e confirmado no
  // pressOut — um toque só entra, mesmo parando o carrossel em giro.
  const yearTapCandidateRef = React.useRef<{ item: string; at: number } | null>(null);
  // Progresso do segurar (v36): 0 = meses, 1 = anos. É o MESMO
  // valor que enche a barrinha e desliza os rótulos dos chips —
  // a transição acompanha o dedo, sem camada da barra pulando.
  const holdProgress = React.useRef(new Animated.Value(0)).current;
  const [holdingCenter, setHoldingCenter] = React.useState(false);
  // Fase do progresso, para soltar antes voltar PROPORCIONAL ao
  // que já andou (e segurar de novo no meio da volta retomar de
  // onde está) sem listener JS a cada quadro: o valor é estimado
  // pelo relógio, porque as animações têm duração conhecida.
  const holdPhaseRef = React.useRef<
    | { kind: 'idle' }
    | { kind: 'holding'; startedAt: number; from: number }
    | { kind: 'returning'; startedAt: number; from: number; duration: number; smooth: boolean }
  >({ kind: 'idle' });
  const didFirstCenterRef = React.useRef(false);
  // Deslocamento com que a barra (re)monta: na troca mês↔ano ela
  // nasce já no item do centro, sem depender de scrollTo sobre um
  // conteúdo ainda do tamanho do modo anterior (era o corte que
  // deixava o chip fora do centro ao voltar de um ano antigo).
  const mountOffsetRef = React.useRef(Math.max(0, months.indexOf(value)) * PITCH);
  // Deslocamento animado da barra: alimenta o cruzamento dos chips,
  // tudo no driver nativo.
  const scrollAnim = React.useRef(new Animated.Value(mountOffsetRef.current)).current;
  // Centro a conferir depois da remontagem da troca de modo.
  const pendingCenterRef = React.useRef<{ mode: 'month' | 'year'; idx: number } | null>(null);
  // Visual da troca de modo a aplicar DEPOIS do commit (ver
  // cabeçalho, piscada): deslocamento novo + destino do
  // progresso do segurar. Até lá, nada animado muda e o desenho
  // velho fica congelado — mês segurando em 1 já é o ano.
  const pendingModeVisualRef = React.useRef<{
    mode: 'month' | 'year';
    offset: number;
    hold: 'reset' | 'return';
  } | null>(null);
  // Item a recentrar depois que o passado prepende (índice muda
  // com a lista nova; o efeito de limites resolve pelo item).
  const recenterAfterPrependRef = React.useRef<{ mode: 'month' | 'year'; item: string } | null>(null);

  // Commit coalescido para a tela (ver COMMIT_DELAY_MS).
  const commitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const burstRef = React.useRef({ count: 0, lastAt: 0 });
  const pendingCommitRef = React.useRef<Ym | null>(null);
  const lastCommittedRef = React.useRef<Ym>(value);

  const scrollToIndex = React.useCallback((idx: number, animated: boolean) => {
    if (idx < 0) return;
    const x = centerOffsetFor(idx, viewWRef.current);
    if (!animated) scrollX.current = x;
    scrollerRef.current?.scrollTo({ x, animated });
  }, []);

  const flushCommit = React.useCallback(() => {
    if (commitTimerRef.current) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    const target = pendingCommitRef.current;
    pendingCommitRef.current = null;
    burstRef.current = { count: 0, lastAt: 0 };
    if (target && target !== lastCommittedRef.current) {
      lastCommittedRef.current = target;
      onChangeRef.current(target);
    }
  }, []);

  const scheduleCommit = React.useCallback((ym: Ym) => {
    if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
    const now = Date.now();
    burstRef.current = now - burstRef.current.lastAt < BURST_WINDOW_MS
      ? { count: burstRef.current.count + 1, lastAt: now }
      : { count: 1, lastAt: now };
    if (ym === lastCommittedRef.current) {
      // Voltou para o mês que a tela já mostra: nada a carregar.
      pendingCommitRef.current = null;
      commitTimerRef.current = null;
      return;
    }
    pendingCommitRef.current = ym;
    const delay = burstRef.current.count <= 1
      ? COMMIT_DELAY_SINGLE_MS
      : burstRef.current.count === 2 ? COMMIT_DELAY_MS : COMMIT_DELAY_BURST_MS;
    commitTimerRef.current = setTimeout(flushCommit, delay);
  }, [flushCommit]);

  // Sair da tela com commit pendente não perde a escolha do mês.
  React.useEffect(() => () => { flushCommit(); }, [flushCommit]);

  /** Seleciona o mês no carrossel NA HORA; a tela recebe coalescido. */
  const selectMonth = React.useCallback((ym: Ym, opts: { commit: 'debounce' | 'now' | 'none'; center: boolean }) => {
    if (maxMonth && ym > maxMonth) ym = maxMonth;
    if (minMonth && ym < minMonth) ym = minMonth;
    const prepended = ensurePastThrough(ym);
    ensureFutureThrough(ym);
    localMonthRef.current = ym;
    setLocalMonth(ym);
    if (opts.center) {
      if (prepended > 0) {
        // Lista nova prepende: o efeito de limites recentra neste
        // mês já com o índice novo (scrollTo agora miraria a
        // lista velha e o centro pularia).
        recenterAfterPrependRef.current = { mode: 'month', item: ym };
      } else {
        const idx = indexOfMonth(ym);
        // Além da lista renderizada (extensão a caminho): o centro é
        // conferido quando o conteúdo crescer (onContentSizeChange).
        if (idx >= monthsRef.current.length) pendingCenterRef.current = { mode: 'month', idx };
        scrollToIndex(idx, true);
      }
    }
    if (opts.commit === 'debounce') scheduleCommit(ym);
    else if (opts.commit === 'now') {
      pendingCommitRef.current = ym;
      flushCommit();
    }
  }, [scheduleCommit, flushCommit, scrollToIndex, ensurePastThrough, ensureFutureThrough, indexOfMonth, minMonth, maxMonth]);

  const selectYear = React.useCallback((year: string, center: boolean) => {
    const prepended = ensurePastYear(year);
    ensureFutureYear(year);
    yearCursorRef.current = year;
    setYearCursor(year);
    if (center) {
      if (prepended > 0) {
        recenterAfterPrependRef.current = { mode: 'year', item: year };
      } else {
        const idx = indexOfYear(year);
        if (idx >= yearsRef.current.length) pendingCenterRef.current = { mode: 'year', idx };
        scrollToIndex(idx, true);
      }
    }
  }, [scrollToIndex, ensurePastYear, ensureFutureYear, indexOfYear]);

  /** Depois da remontagem da troca de modo, confere o centro. */
  const queueCenterCheck = React.useCallback((targetMode: 'month' | 'year', idx: number) => {
    pendingCenterRef.current = { mode: targetMode, idx };
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const pending = pendingCenterRef.current;
        if (pending && pending.mode === targetMode && pending.idx === idx) {
          pendingCenterRef.current = null;
          scrollToIndex(idx, false);
        }
      });
    });
  }, [scrollToIndex]);

  // Progresso estimado pelo relógio (ver holdPhaseRef): quem
  // decide que segurou tempo suficiente é o gesto nativo
  // (onStart), não um timer JS — isto aqui é só o desenho.
  const holdProgressNow = React.useCallback((): number => {
    const phase = holdPhaseRef.current;
    if (phase.kind === 'idle') return 0;
    const elapsed = Date.now() - phase.startedAt;
    if (phase.kind === 'holding') {
      return Math.min(1, phase.from + (elapsed / HOLD_MS) * (1 - phase.from));
    }
    const t = Math.min(1, elapsed / phase.duration);
    const eased = phase.smooth ? t * t * (3 - 2 * t) : t;
    return Math.max(0, phase.from * (1 - eased));
  }, []);

  const resetHold = React.useCallback(() => {
    holdPhaseRef.current = { kind: 'idle' };
    holdProgress.stopAnimation();
    holdProgress.setValue(0);
    setHoldingCenter(false);
  }, [holdProgress]);

  // Soltou antes de completar (ou arrastou/seta/toque interrompeu):
  // os rótulos voltam pelo mesmo caminho, proporcional ao que já
  // tinham andado — nada de apagar a transição de uma vez. Se já
  // está voltando (volta do ano), deixa terminar.
  const cancelHold = React.useCallback(() => {
    const phase = holdPhaseRef.current;
    setHoldingCenter(false);
    if (phase.kind !== 'holding') return;
    const progress = holdProgressNow();
    if (progress <= 0.01) {
      resetHold();
      return;
    }
    const duration = Math.max(80, progress * HOLD_MS);
    holdPhaseRef.current = { kind: 'returning', startedAt: Date.now(), from: progress, duration, smooth: false };
    holdProgress.stopAnimation();
    holdProgress.setValue(progress);
    Animated.timing(holdProgress, {
      toValue: 0,
      duration,
      easing: Easing.linear,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && holdPhaseRef.current.kind === 'returning') {
        holdPhaseRef.current = { kind: 'idle' };
      }
    });
  }, [holdProgress, holdProgressNow, resetHold]);

  // Volta do ano para os meses (v36): nasce com o progresso em 1
  // (rótulos de ano no lugar, iguais aos do modo ano) e desce
  // leve até 0 — meses entram de cima, anos saem para baixo,
  // pílula e trilho parados.
  const startReturnTransition = React.useCallback(() => {
    holdPhaseRef.current = { kind: 'returning', startedAt: Date.now(), from: 1, duration: RETURN_MS, smooth: true };
    setHoldingCenter(false);
    holdProgress.stopAnimation();
    holdProgress.setValue(1);
    Animated.timing(holdProgress, {
      toValue: 0,
      duration: RETURN_MS,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && holdPhaseRef.current.kind === 'returning') {
        holdPhaseRef.current = { kind: 'idle' };
      }
    });
  }, [holdProgress]);

  // Troca de modo sem piscada: deslocamento e progresso só
  // mudam depois que o novo modo commitou (antes da pintura),
  // nunca no handler — no handler eles repintavam os chips do
  // modo velho ainda montados (meses sem pílula por um instante).
  React.useLayoutEffect(() => {
    const pending = pendingModeVisualRef.current;
    if (!pending || pending.mode !== mode) return;
    pendingModeVisualRef.current = null;
    scrollAnim.setValue(pending.offset);
    if (pending.hold === 'return') startReturnTransition();
    else resetHold();
  }, [mode, scrollAnim, startReturnTransition, resetHold]);

  // Segurar o mês do centro por 1,2s vira ANO (só na ida). Ao
  // completar, os rótulos já são os anos (v36): trocar de modo
  // é o mesmo desenho, sem salto nem camada pulando.
  const enterYearMode = React.useCallback(() => {
    if (modeRef.current !== 'month') return;
    lastLongPressAt.current = Date.now();
    const year = localMonthRef.current.slice(0, 4);
    const prepended = ensurePastYear(year);
    ensureFutureYear(year);
    const idx = indexOfYear(year) + prepended;
    yearCursorRef.current = year;
    setYearCursor(year);
    modeRef.current = 'year';
    mountOffsetRef.current = Math.max(0, idx) * PITCH;
    // Congela o desenho final do segurar (progresso em 1 =
    // anos no lugar, pílula acesa) até o modo ano commitar;
    // deslocamento/progresso novos entram no useLayoutEffect.
    // Fase idle já: soltar o dedo depois não volta transição.
    holdPhaseRef.current = { kind: 'idle' };
    holdProgress.stopAnimation();
    setHoldingCenter(false);
    pendingModeVisualRef.current = { mode: 'year', offset: mountOffsetRef.current, hold: 'reset' };
    setScrollWindowIdx(null); // índice da janela é da escala do modo
    setMode('year');
    queueCenterCheck('year', idx);
  }, [queueCenterCheck, ensurePastYear, ensureFutureYear, indexOfYear, holdProgress]);

  // Dedo pousou no centro: barrinha e rótulos começam a andar
  // juntos, no ritmo do segurar. Se soltar antes, o onFinalize
  // do gesto volta proporcional; se completar, o onStart nativo
  // vira ano com o dedo ainda na tela. Segurar de novo no meio
  // da volta retoma de onde a transição está.
  const armHoldVisual = React.useCallback(() => {
    if (!enableYearMode || modeRef.current !== 'month') return;
    if (holdPhaseRef.current.kind === 'holding') return;
    const from = holdProgressNow();
    setHoldingCenter(true);
    holdPhaseRef.current = { kind: 'holding', startedAt: Date.now(), from };
    holdProgress.stopAnimation();
    holdProgress.setValue(from);
    Animated.timing(holdProgress, {
      toValue: 1,
      duration: HOLD_MS,
      easing: Easing.linear,
      useNativeDriver: true,
    }).start();
  }, [enableYearMode, holdProgress, holdProgressNow]);

  // Na volta NÃO segura de novo (Tiago, 2026-12-17): TOCAR num ano
  // vai direto para JANEIRO daquele ano, centralizado — limitado
  // só ao primeiro mês com dado (minMonth).
  const exitYearMode = React.useCallback((year: string) => {
    if (modeRef.current !== 'year') return;
    const list = monthsRef.current;
    if (list.length === 0) return;
    const prepended = ensurePastYear(year);
    ensureFutureYear(year);
    const target = `${year}-01` as Ym;
    // Janeiro limitado ao primeiro mês com dado (minMonth).
    const clamped = minMonth && target < minMonth ? minMonth : target;
    const idx = indexOfMonth(clamped) + prepended;
    if (prepended > 0) recenterAfterPrependRef.current = { mode: 'month', item: clamped };
    yearCursorRef.current = year;
    setYearCursor(year);
    modeRef.current = 'month';
    mountOffsetRef.current = Math.max(0, idx) * PITCH;
    // Deslocamento e volta leve só depois do commit (sem
    // piscada): até lá os chips de ano ficam como estão.
    pendingModeVisualRef.current = { mode: 'month', offset: mountOffsetRef.current, hold: 'return' };
    setScrollWindowIdx(null); // índice da janela é da escala do modo
    setMode('month');
    queueCenterCheck('month', idx);
    // A barra remonta já centrada (contentOffset); comita na hora —
    // é um toque deliberado, a lista do mês escolhido carrega já.
    selectMonth(clamped, { commit: 'now', center: false });
  }, [queueCenterCheck, selectMonth, ensurePastYear, ensureFutureYear, indexOfMonth, minMonth]);

  // DOIS TOQUES rápidos no centro voltam ao MÊS ATUAL (Tiago,
  // 2026-12-17), centralizado, nos dois modos: no modo ano sai do
  // ano direto para o mês corrente (não para janeiro); no modo mês
  // salta de qualquer passado/futuro para ele, sem arrastar/seta.
  const goCurrentMonth = React.useCallback(() => {
    if (!enableYearMode) return;
    cancelHold();
    yearTapCandidateRef.current = null;
    draggingRef.current = false;
    momentumFromDragRef.current = false;
    ensureFutureThrough(current);
    if (modeRef.current === 'year') {
      const idx = indexOfMonth(current);
      const wasCurrentYear = yearCursorRef.current === currentYear;
      yearCursorRef.current = currentYear;
      setYearCursor(currentYear);
      modeRef.current = 'month';
      mountOffsetRef.current = Math.max(0, idx) * PITCH;
      // Volta leve só se o ano do centro já é o corrente (rótulos
      // contínuos); vindo de outro ano é salto, sem fingir
      // odômetro. Os dois depois do commit, sem piscada.
      pendingModeVisualRef.current = {
        mode: 'month',
        offset: mountOffsetRef.current,
        hold: wasCurrentYear ? 'return' : 'reset',
      };
      setScrollWindowIdx(null); // índice da janela é da escala do modo
      setMode('month');
      queueCenterCheck('month', idx);
      // Barra remonta já centrada no mês atual; comita na hora.
      selectMonth(current, { commit: 'now', center: false });
    } else {
      selectMonth(current, { commit: 'now', center: true });
    }
  }, [enableYearMode, cancelHold, current, currentYear, ensureFutureThrough, indexOfMonth, queueCenterCheck, selectMonth]);

  // Toque SIMPLES no centro: no modo ano é o toque no ano do
  // centro (janeiro dele); no modo mês não faz nada (já é o
  // selecionado). Ele existe na camada do centro porque ela cobre
  // o chip do centro nos dois modos — sem ele, tocar o ano do
  // centro não entraria mais.
  const centerSingleTap = React.useCallback((x?: number) => {
    // A camada do centro (128px) cobre metade dos chips vizinhos:
    // tocar nela sobre o vizinho seleciona O VIZINHO (antes o toque
    // caía na camada e não fazia nada no modo mês / entrava no ano
    // do centro no modo ano). x é relativo à camada; centro = 64.
    const delta = x == null
      ? 0
      : Math.min(1, Math.max(-1, Math.round((x - HOLD_TARGET_W / 2) / PITCH)));
    if (modeRef.current === 'year') {
      const year = String(parseInt(yearCursorRef.current, 10) + delta);
      if (delta < 0 && minMonth && year < minMonth.slice(0, 4)) return;
      exitYearMode(year);
    } else if (delta !== 0) {
      cancelHold();
      const target = monthAdd(localMonthRef.current, delta);
      if (minMonth && target < minMonth) return;
      selectMonth(target, { commit: 'debounce', center: true });
    }
  }, [exitYearMode, selectMonth, minMonth, cancelHold]);

  // Gestos NATIVOS do centro, compostos (ver HOLD_MS):
  //  - Race: segurar 1,2s (vira ano) disputa com os toques — quem
  //    completar primeiro cancela o outro. Segurar não vira toque
  //    duplo ao soltar, e toque duplo rápido não completa a segurada.
  //  - Exclusive(toque duplo, toque simples): o simples só confirma
  //    depois que o duplo falha, senão o primeiro toque de um duplo
  //    no modo ano cairia em janeiro antes do segundo toque.
  // maxDistance largo no segurar tolera a deriva do dedo parado;
  // nos toques é curto para arrasto curto no centro não contar
  // como toque. shouldCancelWhenOutside false porque o alvo é uma
  // camada sobre a pílula, não um botão.
  const centerGesture = React.useMemo(() => {
    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDuration(TAP_MAX_DURATION_MS)
      .maxDelay(DOUBLE_TAP_MAX_DELAY_MS)
      .maxDistance(TAP_MAX_DISTANCE)
      .shouldCancelWhenOutside(false)
      .onStart(() => {
        runOnJS(goCurrentMonth)();
      });
    const singleTap = Gesture.Tap()
      .numberOfTaps(1)
      // Mais folgado que o duplo: apertar o ano do centro por mais
      // tempo e soltar continua entrando em janeiro, como antes.
      .maxDuration(1000)
      .maxDistance(TAP_MAX_DISTANCE)
      .shouldCancelWhenOutside(false)
      .onStart((e) => {
        runOnJS(centerSingleTap)(e.x);
      });
    const hold = Gesture.LongPress()
      .minDuration(HOLD_MS)
      .maxDistance(90)
      .shouldCancelWhenOutside(false)
      .onBegin(() => {
        runOnJS(armHoldVisual)();
      })
      .onStart(() => {
        runOnJS(enterYearMode)();
      })
      .onFinalize(() => {
        runOnJS(cancelHold)();
      });
    return Gesture.Race(Gesture.Exclusive(doubleTap, singleTap), hold);
  }, [goCurrentMonth, centerSingleTap, armHoldVisual, enterYearMode, cancelHold]);

  const pressItem = React.useCallback((item: string) => {
    // Ano já confirmado no pressOut: o onPress que vem atrás não
    // seleciona "2023" como se fosse mês.
    if (!item.includes('-') && modeRef.current !== 'year') return;
    // Toque que soltou depois do segurar de 1,2s não seleciona de novo.
    if (Date.now() - lastLongPressAt.current < 600) return;
    if (modeRef.current === 'year') exitYearMode(item);
    else selectMonth(item as Ym, { commit: 'debounce', center: true });
  }, [exitYearMode, selectMonth]);

  const pressInItem = React.useCallback((item: string) => {
    // Só candidato de toque no ANO. Segurar o mês do centro é da
    // camada sobre a pílula (fora do ScrollView), nunca do chip:
    // dentro da barra o primeiro toque é roubado pelo giro.
    yearTapCandidateRef.current =
      modeRef.current === 'year' && !item.includes('-')
        ? { item, at: Date.now() }
        : null;
  }, []);

  const pressOutItem = React.useCallback((item: string, released: boolean) => {
    if (!released) {
      // Terminação com o dedo ainda na tela (parando o giro): não
      // cancela a segurada — quem cancela é soltar de verdade.
      yearTapCandidateRef.current = null;
      return;
    }
    // Segurada do centro NÃO se resolve aqui: quem resolve é a
    // camada sobre a pílula. pressOut de chip dentro da barra
    // também dispara quando a barra rouba o gesto — era ele que
    // matava a primeira segurada (vídeo de 2026-12-17).
    const candidate = yearTapCandidateRef.current;
    yearTapCandidateRef.current = null;
    if (!candidate || candidate.item !== item) return;
    if (modeRef.current !== 'year') return;
    // Toque curto e sem arrasto: entra já, num toque só. Segurar o
    // ano por mais tempo cai no onPress normal, que também entra.
    if (Date.now() - candidate.at < 800) exitYearMode(item);
  }, [exitYearMode]);

  // Sair da tela no meio do segurar não deixa timer armado.
  React.useEffect(() => () => { resetHold(); }, [resetHold]);

  const nudge = React.useCallback((dir: -1 | 1) => {
    cancelHold();
    // A seta para nas pontas de verdade: minMonth (primeiro
    // dado/primeira fatura) e maxMonth (última fatura). Sem
    // limite daquele lado, a barra se estende até o próximo.
    if (modeRef.current === 'year') {
      const active = yearCursorRef.current;
      const firstYear = monthsRef.current[0]?.slice(0, 4);
      const lastYear = monthsRef.current[monthsRef.current.length - 1]?.slice(0, 4);
      if (dir > 0 && maxMonth && lastYear && active >= lastYear) {
        scrollToIndex(indexOfYear(active), true);
        return;
      }
      if (dir < 0 && minMonth && firstYear && active <= firstYear) {
        scrollToIndex(indexOfYear(active), true);
        return;
      }
      selectYear(String(parseInt(active, 10) + dir), true);
    } else {
      const active = localMonthRef.current;
      if (dir > 0 && maxMonth && active >= maxMonth) {
        scrollToIndex(indexOfMonth(active), true);
        return;
      }
      if (dir < 0 && minMonth && active <= minMonth) {
        scrollToIndex(indexOfMonth(active), true);
        return;
      }
      selectMonth(monthAdd(active, dir), { commit: 'debounce', center: true });
    }
  }, [selectYear, selectMonth, scrollToIndex, indexOfYear, indexOfMonth, cancelHold, minMonth, maxMonth]);

  // Mudança de mês vinda de FORA (ex.: voltar do Alterar com mês no
  // endereço): adota e centraliza. Eco do nosso próprio commit é
  // ignorado — o usuário pode já ter tocado adiante no carrossel.
  React.useEffect(() => {
    if (value === localMonthRef.current) {
      lastCommittedRef.current = value;
      return;
    }
    if (value === lastCommittedRef.current) return;
    if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
    pendingCommitRef.current = null;
    lastCommittedRef.current = value;
    localMonthRef.current = value;
    setLocalMonth(value);
    const prepended = ensurePastThrough(value);
    ensureFutureThrough(value);
    if (prepended > 0) {
      recenterAfterPrependRef.current = {
        mode: modeRef.current,
        item: modeRef.current === 'year' ? value.slice(0, 4) : value,
      };
      if (modeRef.current === 'year') {
        yearCursorRef.current = value.slice(0, 4);
        setYearCursor(value.slice(0, 4));
      }
    } else if (modeRef.current === 'year') {
      const year = value.slice(0, 4);
      yearCursorRef.current = year;
      setYearCursor(year);
      scrollToIndex(indexOfYear(year), true);
    } else {
      scrollToIndex(indexOfMonth(value), true);
    }
  }, [value, scrollToIndex, ensurePastThrough, ensureFutureThrough, indexOfYear, indexOfMonth]);

  // Lista mudando depois da montagem, dois casos:
  //  - Passado estendeu (prepend): todos os índices andaram
  //    `delta` — corrige o deslocamento da barra no mesmo passo
  //    para o centro não pular, ou recentra no item que pediu a
  //    extensão (seta/toque cruzando a ponta antiga).
  //  - Limites chegando (Fatura: min/max vêm da carga; com só
  //    dois meses a lista encolhe de ~55 para 2): o deslocamento
  //    velho deixava outro mês — ou vazio — no centro. Encolheu:
  //    refaz o centro no mês selecionado, limitado aos limites.
  // Estender o futuro (lista crescendo no fim) NÃO recentra:
  // não briga com arrasto/seta.
  const prevBoundsRef = React.useRef({ first: months[0] as Ym | undefined, length: months.length });
  React.useEffect(() => {
    const first = months[0];
    const prev = prevBoundsRef.current;
    prevBoundsRef.current = { first, length: months.length };
    if (!first || !prev.first) return;
    if (first < prev.first) {
      const delta = diffMonths(first, prev.first);
      const recenter = recenterAfterPrependRef.current;
      recenterAfterPrependRef.current = null;
      if (recenter && recenter.mode === modeRef.current) {
        const idx = recenter.mode === 'year'
          ? parseInt(recenter.item, 10) - parseInt(first.slice(0, 4), 10)
          : diffMonths(first, recenter.item as Ym);
        if (idx >= 0) {
          mountOffsetRef.current = idx * PITCH;
          scrollAnim.setValue(idx * PITCH);
          scrollToIndex(idx, false);
          return;
        }
      }
      const x = scrollX.current + delta * PITCH;
      scrollX.current = x;
      mountOffsetRef.current += delta * PITCH;
      scrollAnim.setValue(x);
      scrollerRef.current?.scrollTo({ x, animated: false });
      return;
    }
    if (draggingRef.current) return;
    if (months.length >= prev.length && first === prev.first) return;
    const last = months[months.length - 1];
    let ym = localMonthRef.current;
    if (ym < first) ym = first;
    if (ym > last) ym = last;
    if (ym !== localMonthRef.current) {
      localMonthRef.current = ym;
      setLocalMonth(ym);
    }
    const idx = modeRef.current === 'year'
      ? indexOfYear(yearCursorRef.current)
      : diffMonths(first, ym);
    if (idx >= 0) {
      mountOffsetRef.current = idx * PITCH;
      scrollAnim.setValue(idx * PITCH);
      scrollToIndex(idx, false);
    }
  }, [months, indexOfYear, scrollAnim, scrollToIndex]);

  /** Índice do item mais perto do CENTRO da área visível. */
  const nearestIndex = React.useCallback(() => {
    const vw = viewWRef.current;
    if (vw === 0) return -1;
    const centerX = scrollX.current + vw / 2;
    return Math.min(
      Math.max(0, Math.round((centerX - padXFor(vw) - CHIP_W / 2) / PITCH)),
      itemsRef.current.length - 1
    );
  }, []);

  const endDrag = React.useCallback((fromMomentum = false) => {
    if (fromMomentum) {
      if (!momentumFromDragRef.current) return; // scroll programado, não arrasto
      momentumFromDragRef.current = false;
    } else {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      // O giro que continua depois de soltar ainda pode cruzar mês:
      // o momentum dele resolve a seleção final.
      momentumFromDragRef.current = true;
    }
    const idx = nearestIndex();
    if (idx < 0) return;
    const item = itemsRef.current[idx];
    if (modeRef.current === 'year') selectYear(item, true);
    else selectMonth(item as Ym, { commit: 'debounce', center: true });
  }, [nearestIndex, selectYear, selectMonth]);

  // Listener do arrasto (o deslocamento em si vai pelo driver
  // nativo via Animated.event: o cruzamento gira sem JS).
  const handleScroll = (e: { nativeEvent: { contentOffset: { x: number } } }) => {
    scrollX.current = e.nativeEvent.contentOffset.x;
    // Janela acompanha a viagem animada longa (ver WINDOW_RADIUS):
    // só recentra quando o centro se aproxima da borda dela.
    const centerIdx = nearestIndex();
    const bounds = windowBoundsRef.current;
    if (centerIdx >= 0 && (centerIdx < bounds.start + 5 || centerIdx > bounds.end - 6)) {
      setScrollWindowIdx(centerIdx);
    }
    if (!draggingRef.current) return;
    // Seleção AO VIVO só no carrossel (local): o item do
    // centro vira o selecionado na hora, sem disparar a
    // carga da tela a cada mês cruzado. Comita ao soltar.
    const idx = centerIdx;
    if (idx < 0) return;
    const item = itemsRef.current[idx];
    // Chegando perto de qualquer ponta no arrasto, estende na
    // hora: o conteúdo cresce e dá para continuar indo/voltando
    // sem bater em teto nenhum.
    if (idx >= itemsRef.current.length - 12) {
      if (modeRef.current === 'year') ensureFutureYear(item);
      else ensureFutureThrough(item as Ym);
    }
    if (idx <= 12) {
      if (modeRef.current === 'year') ensurePastYear(item);
      else ensurePastThrough(item as Ym);
    }
    if (modeRef.current === 'year') {
      if (item !== yearCursorRef.current) {
        yearCursorRef.current = item;
        setYearCursor(item);
      }
    } else if (item !== localMonthRef.current) {
      localMonthRef.current = item as Ym;
      setLocalMonth(item as Ym);
    }
  };

  return (
    // Segurar o centro tem UM dono: a camada sobre a pílula.
    // Carrossel limpo: peça própria na altura do trilho, nada
    // atrás dos meses.
    <View
      className="flex-row items-center"
      style={{ height: TRACK_H, paddingHorizontal: 2, overflow: 'hidden' }}
    >
      <ScrollerArrow
        dir={-1}
        label={mode === 'year' ? 'Ano anterior' : 'Mês anterior'}
        dimmed={!!minMonth && selectedIndex <= 0}
        onNudge={nudge}
      />
      {/* Trilho cinza-azulado em pílula, limpo. A pílula branca
          do centro mora no chip e acende no cruzamento, vizinhos
          alinhados na mesma linha; altura do trilho igual nos
          dois modos (mês e ano). */}
      <View
        className="flex-1 relative"
        style={{
          height: TRACK_H,
          marginHorizontal: 8,
          borderRadius: 99,
          borderWidth: 1.5,
          borderColor: '#cbd8e4',
          overflow: 'hidden',
          justifyContent: 'center',
          zIndex: 2,
        }}
      >
        <LinearGradient
          pointerEvents="none"
          colors={['#e8eef4', '#dbe4ee']}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <Animated.ScrollView
          // Remonta na troca mês↔ano: nasce no deslocamento do item
          // do centro (contentOffset), sem scrollTo cortado pelo
          // tamanho do conteúdo do modo anterior.
          key={mode}
          ref={scrollerRef as never}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ height: TRACK_H }}
          contentContainerStyle={{ paddingHorizontal: padX, height: TRACK_H, alignItems: 'center' }}
          contentOffset={{ x: mountOffsetRef.current, y: 0 }}
          className="flex-1"
          // Encaixe no passo exato entre chips: ao soltar o arrasto,
          // um item para exatamente no centro da pílula.
          snapToInterval={PITCH}
          decelerationRate="fast"
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (Math.abs(w - viewWRef.current) > 0.5) {
              viewWRef.current = w;
              setViewW(w);
            }
            if (!didFirstCenterRef.current && w > 0) {
              // Primeira pintura já centrada no mês selecionado,
              // agora com a largura real medida.
              didFirstCenterRef.current = true;
              const active = modeRef.current === 'year' ? yearCursorRef.current : localMonthRef.current;
              scrollToIndex(modeRef.current === 'year' ? indexOfYear(active) : indexOfMonth(active as Ym), false);
            }
          }}
          onContentSizeChange={() => {
            const pending = pendingCenterRef.current;
            if (pending && pending.mode === modeRef.current) {
              // Limpa ao aplicar: conteúdo crescendo de novo (nova
              // extensão do futuro) não pode puxar de volta para um
              // centro velho. Na troca de modo o rAF do
              // queueCenterCheck confere o centro final.
              pendingCenterRef.current = null;
              scrollToIndex(pending.idx, false);
            }
          }}
          scrollEventThrottle={16}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { x: scrollAnim } } }],
            { useNativeDriver: true, listener: handleScroll }
          )}
          onScrollBeginDrag={() => { draggingRef.current = true; momentumFromDragRef.current = false; yearTapCandidateRef.current = null; cancelHold(); }}
          onScrollEndDrag={() => endDrag(false)}
          onMomentumScrollEnd={() => endDrag(true)}
        >
          {/* Espaçadores da janela: largura exata dos chips fora dela
              (cada chip ocupa PITCH, margem incluída) — o conteúdo
              continua do mesmo tamanho e o centro não se mexe. */}
          {windowStart > 0 ? (
            <View style={{ width: windowStart * PITCH, height: TRACK_H, flexShrink: 0 }} />
          ) : null}
          {windowItems.map((item, i) => {
            const idx = windowStart + i;
            const delta = idx - selectedIndex;
            // Ano grande da transição do segurar (v36): só nos
            // três chips à vista — centro é o ano do mês,
            // vizinhos ano−1/ano+1 (o modo ano de destino).
            const holdYear = mode === 'month' && Math.abs(delta) <= 1
              ? String(parseInt(localMonth.slice(0, 4), 10) + delta)
              : undefined;
            // Ano de referência do vizinho: só some quando o
            // vizinho E o centro estão no ano corrente (dez/2026:
            // Nov sem ano, Jan 2027 com). Fora do ano corrente os
            // dois lados marcam (jan/2027: Dez 2026 e Fev 2027),
            // senão perde a referência de onde está.
            const itemYear = item.slice(0, 4);
            const subLabel = mode === 'year' || (itemYear === currentYear && localMonth.slice(0, 4) === currentYear)
              ? undefined
              : itemYear;
            return (
              <ScrollerChip
                key={item}
                item={item}
                label={mode === 'year' ? item : fullMonthLabel(item as Ym)}
                farLabel={mode === 'year' ? undefined : shortMonthLabel(item as Ym)}
                subLabel={subLabel}
                holdYearLabel={holdYear}
                holdYearIsCurrent={holdYear === currentYear}
                active={item === activeItem}
                isCurrent={mode === 'year' ? item === currentYear : item === current}
                mode={mode}
                index={idx}
                scrollAnim={scrollAnim}
                carousel={Math.abs(delta) <= 3}
                holding={holdingCenter && item === activeItem && mode === 'month'}
                holdProgress={Math.abs(delta) <= 3 ? holdProgress : undefined}
                onPressItem={pressItem}
                onPressInItem={pressInItem}
                onPressOutItem={pressOutItem}
              />
            );
          })}
          {windowEnd < items.length ? (
            <View style={{ width: (items.length - windowEnd) * PITCH, height: TRACK_H, flexShrink: 0 }} />
          ) : null}
        </Animated.ScrollView>
        {/* Dona do toque no centro (mês E ano): camada transparente
            sobre a pílula, ACIMA da barra rolável. O chip do centro
            dentro do ScrollView perdia o primeiro toque para o
            giro/arrasto da barra e a segurada morria — precisava
            tocar 2 vezes (vídeo de 2026-12-17). Aqui os gestos
            nativos resolvem sem ninguém roubar: segurar 1,2s vira
            ano, dois toques voltam ao mês atual, toque simples no
            ano entra em janeiro dele. Arrastar vale a partir dos
            outros chips e das setas. */}
        {enableYearMode ? (
          <GestureDetector gesture={centerGesture}>
            <View
              accessible
              accessibilityRole="button"
              accessibilityLabel={mode === 'year'
                ? `Ano ${yearCursor}. Tocar para janeiro. Dois toques para voltar ao mês atual`
                : `Mês ${fullMonthLabel(localMonth)} de ${localMonth.slice(0, 4)}. Segurar para escolher o ano. Dois toques para voltar ao mês atual`}
              accessibilityActions={[
                { name: 'activate', label: mode === 'year' ? 'Ir para janeiro' : 'Escolher o ano' },
                { name: 'voltarMesAtual', label: 'Voltar ao mês atual' },
              ]}
              onAccessibilityAction={(e) => {
                if (e.nativeEvent.actionName === 'voltarMesAtual') goCurrentMonth();
                else if (mode === 'year') exitYearMode(yearCursor);
                else enterYearMode();
              }}
              style={{
                position: 'absolute',
                top: 0,
                height: TRACK_H,
                zIndex: 3,
                left: '50%',
                width: HOLD_TARGET_W,
                transform: [{ translateX: -HOLD_TARGET_W / 2 }],
              }}
            />
          </GestureDetector>
        ) : null}
      </View>
      <ScrollerArrow
        dir={1}
        label={mode === 'year' ? 'Próximo ano' : 'Próximo mês'}
        dimmed={!!maxMonth && selectedIndex >= items.length - 1}
        onNudge={nudge}
      />
    </View>
  );
}

/**
 * Memoizado: a tela repintando durante a carga do mês não repinta o
 * carrossel (props do Fluxo são estáveis entre cargas).
 */
export const MonthScroller = React.memo(MonthScrollerBase);
