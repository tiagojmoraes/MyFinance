/**
 * LancamentoRow (v68) — ESQUELETO ÚNICO das linhas do Fluxo.
 *
 * Linha padrão (todos os tipos):
 *   Linha 1: título + valor à direita.
 *   Linha 2: subtítulo "categoria · conta" à esquerda e status à direita.
 *   Status ("Pago", "Não pago", "Recebido", "Não recebido", "Venceu")
 *   na mesma linha do subtítulo, alinhado à direita — o mesmo lugar em
 *   todas as linhas.
 *   Faixa lateral esquerda de 4px na cor do tipo (quando `accentClass` é passado)
 *   e barrinha cinza discreta na borda direita (dica de swipe).
 *
 * Sem chips e sem botões Alterar/Excluir na linha: as ações moram no gesto
 * (FlowSwipeRow) e no toque longo. Os cards de Orçamento/Poupança continuam
 * usando o mesmo componente (sem faixa/dica) e mantêm o rodapé expansível.
 *
 * v119: sem pictograma de categoria (ocupava espaço sem ajudar).
 * v124: status na mesma linha do subtítulo (card 1 linha mais baixo);
 * setinha fixa em cima, do lado do título — não desce ao expandir.
 */

import React from 'react';
import { View, Text, Pressable, Vibration } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Card } from './ui';
import { ICONS } from '../theme/icons';

export interface LancamentoRowProps {
  keyHint?: string;
  /** Recuo tracejado dos itens internos do grupo (padrão v14). */
  dashed?: boolean;
  /** Long-press de 0,8 s → menu da linha (Duplicar), com vibração. */
  longPress?: (() => void) | null;
  disabled?: boolean;
  /** Setinha de expansão (grupo/fatura/orçamento/poupança). */
  arrow?: { open: boolean; onPress: () => void; label: string } | null;
  /** Pictograma opcional na caixa da setinha (fatura = cartões, poupança…). */
  icon?: string | null;
  title: string;
  voided?: boolean;
  subtitle: string;
  /** Texto pequeno de status na linha do subtítulo, à direita (ex.: "Pago", "Não pago", "Venceu"). */
  statusText?: string | null;
  /** Asterisco vermelho no meio do chip do status — vencimento empurrado para o dia útil. */
  statusMark?: boolean;
  /** Classe de cor do status (ex.: text-rose-600). Ignorada quando `settled`. */
  statusClassName?: string;
  /** v130 — cor do chip do status: receita verde, despesa vermelho. */
  statusTone?: 'income' | 'expense' | 'neutral' | 'warning';
  /** Selo sólido mesmo sem vencer (fatura Aberta/Parcial do desenho). */
  statusSolid?: boolean;
  /** Marcador do item interno (bolinha ✓ / pill X/N) ANTES do subtítulo. */
  subLeading?: React.ReactNode | null;
  /** Press no corpo da linha (fatura abre a tela da fatura). */
  onBodyPress?: (() => void) | null;
  amount: string;
  amountClass?: string;
  /** Faixa lateral esquerda de 4px — classe bg-* na cor do tipo. */
  accentClass?: string;
  /** Barrinha cinza na borda direita (dica de que a linha desliza). */
  swipeHint?: boolean;
  /** Rodapé expansível (itens da fatura / conteúdo do orçamento/poupança). */
  footer?: React.ReactNode | null;
  /** Quando definido, o rodapé só aparece se footerOpen. */
  footerOpen?: boolean;
  /** Conteúdo colado abaixo em linhas próprias da lista (faturinha
   *  inline): card sem arredondado embaixo, faixa continua. */
  attachedBelow?: boolean;
  /** Cabeçalho do consolidado aberto em cartão fusão: borda externa
   *  única com os filhos e linha pontilhada separando o cabeçalho. */
  fusedBelow?: boolean;
  /** Filho do consolidado-carta: linha plana dentro do card único
   *  (sem borda/arredondado próprios, só divisória) — desenho D v3. */
  flat?: boolean;
  /** Último filho visível do cartão fusão: sem divisória antes da faixa. */
  flatLast?: boolean;
  /** Linha dentro do card grande do dia (Fluxo): sem card próprio —
   *  desenha só o seu pedaço da borda (laterais sempre, base e raio
   *  só na última linha do dia) e a divisória fina entre linhas. */
  daySegment?: 'middle' | 'last';
  /** Lançamento liquidado (pago/recebido): valor apagado (v70) — sem deixar a linha toda cinza. */
  settled?: boolean;
  /** Vencido e não efetivado: padrão vermelho (faixa/valor/selo). */
  overdue?: boolean;
  /** Fundo levemente cinza sem apagar texto/valor (subitens do Resumo do mês). */
  muted?: boolean;
  /** Fluxo compacto aprovado: símbolo no seu espaço + nome numa linha. */
  compact?: boolean;
  leading?: React.ReactNode | null;
  expandTone?: string;
  /** Balão do nome completo renderizado pela tela (acima da lista inteira,
   *  não dentro da célula — dentro, o card vizinho desenhava por cima). */
  onShowFullName?: (title: string, rect: { x: number; y: number; width: number; height: number }) => void;
  /** Apaga o balão da tela (toque virou swipe/rolagem/toque longo). */
  onHideFullName?: () => void;
}

const EXPAND_DOT_STYLE = { width: 3, height: 3, borderRadius: 2, backgroundColor: '#fff' } as const;
const EXPAND_DOTS = [0, 1, 2].map((i) => <View key={i} style={EXPAND_DOT_STYLE} />);
/** Consolidado em UM card só (aprovado 2026-12-22): estilo explícito,
 *  sem depender de override de classe — filho não tem borda, raio nem
 *  fundo próprios, só a divisória fina; cabeçalho aberto perde o raio
 *  e a borda de baixo para colar nos filhos.
 *  Moldura do expandido (aprovado 2026-12-22 à noite): dentro do card
 *  do dia, o expandido mora numa moldura bege recuada para começo e
 *  fim ficarem óbvios entre parcelados vizinhos — filhos no bege
 *  suave, cabeça no mesmo tom mais forte (sinal de ativado). */
const FLAT_STYLE = {
  paddingTop: 7, paddingBottom: 7, paddingLeft: 8, paddingRight: 10,
  borderRadius: 0, borderLeftWidth: 0, borderRightWidth: 0, borderTopWidth: 0,
  borderBottomWidth: 1, borderColor: '#F0E7D3', backgroundColor: '#FBF7EE',
  overflow: 'hidden' as const,
} as const;
const FLAT_LAST_STYLE = { ...FLAT_STYLE, borderBottomWidth: 0 } as const;
/** Card grande do dia (aprovado 2026-12-22): a linha continua linha
 *  própria da lista (reciclagem/desempenho iguais); visualmente é um
 *  card só porque cada pedaço desenha a sua parte da borda contínua
 *  1,5 slate-300, raio 18 só no topo (cabeçalho do dia) e na base
 *  (última linha). Sem sombra por linha: criaria emenda. */
const DAY_MID_STYLE = {
  paddingTop: 5, paddingBottom: 7, paddingLeft: 8, paddingRight: 12,
  borderRadius: 0, borderLeftWidth: 1.5, borderRightWidth: 1.5,
  borderTopWidth: 0, borderBottomWidth: 1,
  borderLeftColor: '#CBD5E1', borderRightColor: '#CBD5E1',
  borderBottomColor: '#EDF1F5', backgroundColor: '#FFFFFF',
  overflow: 'hidden' as const,
} as const;
const DAY_LAST_STYLE = {
  ...DAY_MID_STYLE, borderBottomWidth: 1.5, borderBottomColor: '#CBD5E1',
  borderBottomLeftRadius: 18, borderBottomRightRadius: 18,
} as const;
const ATTACHED_STYLE = {
  borderBottomLeftRadius: 0, borderBottomRightRadius: 0,
  borderBottomWidth: 1, borderBottomColor: '#EEF2F6',
} as const;
/** Cartão fusão (aprovado 2026-12-22): cabeçalho sem borda de baixo
 *  própria — quem separa dos filhos é a pontilhada desenhada na base.
 *  Cabeça ativada: mesmo tom bege dos filhos, mais forte (#F3DFAE),
 *  para saber que está expandido sem texto nem símbolo novo. */
const FUSED_STYLE = {
  paddingTop: 9, paddingBottom: 9, paddingLeft: 8, paddingRight: 10,
  borderRadius: 0, borderWidth: 0, backgroundColor: '#F3DFAE',
  overflow: 'hidden' as const,
} as const;
/** Pontilhada do desenho aprovado desenhada com pontos de verdade:
 *  borderStyle dotted numa View de altura zero não pintava no Android
 *  (print 2026-12-22: cabeçalho sem linha nenhuma). Elemento único
 *  reaproveitado, recortado na largura do card. */
const FUSED_DOTS = (
  <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, flexDirection: 'row', gap: 4, overflow: 'hidden', zIndex: 20 }}>
    {Array.from({ length: 120 }, (_, i) => (
      <View key={i} style={{ width: 2, height: 2, borderRadius: 1, backgroundColor: '#C9A44C' }} />
    ))}
  </View>
);

export function LancamentoRowBase(a: LancamentoRowProps) {
  const { footerOpen = true } = a;
  const bodyPress = a.onBodyPress ?? undefined;
  // Nome cortado com (...): tocar no card mostra o nome inteiro num balão
  // acima do card, que some sozinho em 1,2 s (pedido do Tiago).
  // O corte é MEDIDO no texto desenhado (onTextLayout), não por contagem
  // de caracteres: o limiar fixo de 30 deixava nome de 23–30 cortado na
  // tela sem balão (a largura útil muda com símbolo, valor e recuo).
  // Sem estado de largura: onLayout + setState repintava TODA linha
  // montada uma segunda vez só para medir o título. Quem mede é o
  // onTextLayout do texto desenhado; só linha cortada repinta.
  const [trunc, setTrunc] = React.useState<{ title: string; shown: number } | null>(null);
  const truncValid = !!a.compact && !!trunc && trunc.title === a.title;
  const truncated = truncValid || (!!a.compact && a.title.length > 30);
  const shownChars = truncValid ? trunc.shown : 31;
  // Espaço antes do (...): "Tiago Julio (...)", nunca colado na última
  // letra (pedido do Tiago). O corte recua 1 caractere para compensar.
  const displayTitle = truncated
    ? `${a.title.slice(0, Math.max(6, shownChars - 5)).trimEnd()} (...)`
    : a.title;
  const onTitleLayout = React.useCallback(
    (e: { nativeEvent: { lines: Array<{ text: string }> } }) => {
      if (!a.compact) return;
      const line = e.nativeEvent.lines[0];
      if (!line || line.text === a.title) return;
      // Só mede com o título inteiro na tela; depois do (...) o texto
      // desenhado é outro e não pode desfazer a medição.
      if (displayTitle !== a.title) return;
      const shown = line.text.replace(/…$/, '').length;
      setTrunc((cur) =>
        cur && cur.title === a.title && cur.shown === shown
          ? cur
          : { title: a.title, shown }
      );
    },
    [a.compact, a.title, displayTitle]
  );
  const [showFullName, setShowFullName] = React.useState(false);
  const hideTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHide = React.useCallback(() => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);
  // Linha reciclada pela lista com outro lançamento: balão não vaza.
  // Só seta se estava aberto — setar falso sobre falso repintava cada
  // linha reciclada à toa (auditoria 2026-12-22).
  const showFullNameRef = React.useRef(false);
  showFullNameRef.current = showFullName;
  const balloonTimers = React.useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const clearBalloonTimers = React.useCallback(() => {
    balloonTimers.current.forEach(clearTimeout);
    balloonTimers.current = [];
  }, []);
  React.useEffect(() => {
    if (showFullNameRef.current) setShowFullName(false);
    clearHide();
    clearBalloonTimers();
  }, [a.title, clearHide, clearBalloonTimers]);
  React.useEffect(() => () => { clearHide(); clearBalloonTimers(); }, [clearHide, clearBalloonTimers]);
  const rootRef = React.useRef<React.ElementRef<typeof View>>(null);
  const onShowFullName = a.onShowFullName;
  const onHideFullName = a.onHideFullName;
  const title = a.title;
  const showName = React.useCallback(() => {
    if (onShowFullName) {
      // Mede o card na janela e a tela desenha o balão por cima da
      // lista inteira (zIndex dentro da célula não passa do vizinho).
      rootRef.current?.measureInWindow((x, y, width, height) => {
        onShowFullName(title, { x, y, width, height });
      });
      return;
    }
    clearHide();
    setShowFullName(true);
    hideTimer.current = setTimeout(() => setShowFullName(false), 1200);
  }, [clearHide, onShowFullName, title]);
  const hideName = React.useCallback(() => {
    if (onHideFullName) { onHideFullName(); return; }
    clearHide();
    if (showFullNameRef.current) setShowFullName(false);
  }, [clearHide, onHideFullName]);
  // Sensibilidade do balão (Tiago, 2026-12-22): ele nasce no POUSO do
  // dedo (onPressIn), não ao soltar — esperar soltar lia como falta
  // de sensibilidade. Se o toque virar swipe/rolagem, o Pressable
  // cancela (onPressOut sem onPress) e o balão apaga; toque longo
  // também apaga. Expandir continua ao soltar, como sempre.
  const balloonPressRef = React.useRef<{ pending: boolean; completed: boolean; shown: boolean; timer: ReturnType<typeof setTimeout> | null }>({ pending: false, completed: false, shown: false, timer: null });
  // Toque no corpo faz AS DUAS coisas: nome cortado mostra o balão E a
  // ação do corpo roda (consolidado expande). Antes era um OU outro —
  // consolidado de nome comprido (Condomínio/Financiamento/Aluguel)
  // só mostrava o balão e nunca expandia pelo corpo.
  // Card expansível já aberto: recolher NÃO repete o balão — ele é só
  // do momento de abrir (pedido do Tiago, vídeo 2026-12-21).
  const expandableOpen = !!a.arrow?.open;
  const expandableClosed = !!a.arrow && !a.arrow.open;
  const handlePress = React.useCallback(() => {
    balloonPressRef.current.completed = true;
    if (truncated && !expandableOpen) {
      // Toque rápido soltou antes dos 40 ms: mostra agora, sem esperar.
      if (!balloonPressRef.current.shown) {
        if (balloonPressRef.current.timer) clearTimeout(balloonPressRef.current.timer);
        balloonPressRef.current.shown = true;
        showName();
      }
      // Expandindo, a lista rola para alinhar o topo e apaga o balão
      // medido na posição antiga: ele renasce medido na posição nova
      // quando a rolagem assenta. Recolher nesse meio-tempo suprime
      // o título na tela, então o renascimento não vaza.
      if (expandableClosed) {
        balloonTimers.current.push(setTimeout(showName, 520));
      }
    }
    bodyPress?.();
  }, [truncated, expandableOpen, expandableClosed, showName, bodyPress]);
  // Feedback de apertar (aprovado 2026-12-22): dedo pousa e o card
  // responde NA HORA — afunda um pouquinho (escala 0,978), fundo
  // neutro quente (#FBF7EE), borda âmbar clara (#E3C98F) e toque de
  // âmbar leve onde o dedo pousou (desenho aprovado 2026-12-22, sem
  // a luz verde). O âmbar já nasce visível no pouso e só completa
  // em 35 ms: animar de zero em 90 ms parecia demora (Tiago,
  // 2026-12-22). Soltar volta com elástico curto. Tudo em shared
  // value/worklet: nenhum render, nenhuma consulta. Se o dedo
  // arrastar para o swipe, o Pressable cancela, onPressOut dispara
  // e o efeito volta — vale o deslize.
  // Filho/cabeçalho do cartão fusão não escala nem ganha borda
  // própria (quebraria a borda única); só o fundo quente e o âmbar.
  const pressSV = useSharedValue(0);
  const rippleX = useSharedValue(0);
  const rippleY = useSharedValue(0);
  const pressableCard = !!a.compact && !a.disabled;
  const onPressIn = React.useCallback(
    (e: { nativeEvent: { locationX: number; locationY: number } }) => {
      rippleX.value = e.nativeEvent.locationX;
      rippleY.value = e.nativeEvent.locationY;
      pressSV.value = 0.72;
      pressSV.value = withTiming(1, { duration: 35, easing: Easing.out(Easing.quad) });
      // Balão logo no pouso do dedo, junto do âmbar — 40 ms de espera
      // só para o swipe/rolagem cancelar antes e não piscar balão.
      balloonPressRef.current = { pending: truncated && !expandableOpen, completed: false, shown: false, timer: null };
      if (balloonPressRef.current.pending) {
        balloonPressRef.current.timer = setTimeout(() => {
          balloonPressRef.current.shown = true;
          showName();
        }, 40);
      }
    },
    [pressSV, rippleX, rippleY, truncated, expandableOpen, showName]
  );
  const onPressOut = React.useCallback(() => {
    pressSV.value = withSpring(0, { damping: 14, stiffness: 320, mass: 0.6 });
    // onPressOut vem antes do onPress no toque normal: espera um
    // instante e, se o onPress não chegou, o toque foi cancelado
    // (swipe/rolagem) — o balão do pouso apaga, sem piscar no swipe.
    if (balloonPressRef.current.pending) {
      balloonTimers.current.push(setTimeout(() => {
        if (!balloonPressRef.current.completed) {
          if (balloonPressRef.current.timer) clearTimeout(balloonPressRef.current.timer);
          hideName();
        }
        balloonPressRef.current.pending = false;
      }, 60));
    }
  }, [pressSV, hideName]);
  const fusedPart = !!a.flat || !!a.fusedBelow || !!a.daySegment;
  const pressScaleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: fusedPart ? 1 : 1 - 0.022 * pressSV.value }],
  }));
  const pressTintStyle = useAnimatedStyle(() => ({
    opacity: pressSV.value,
  }));
  const rippleStyle = useAnimatedStyle(() => ({
    opacity: 0.85 * pressSV.value,
    transform: [
      { translateX: rippleX.value - 110 },
      { translateY: rippleY.value - 110 },
      { scale: 0.3 + 0.7 * pressSV.value },
    ],
  }));
  // v130 — status em chip redondo na cor da receita/despesa (como o chip
  // v10): pago/recebido = cor forte com texto branco; não pago = fundo
  // claro com borda. Sem ✓ — o texto já diz que foi pago.
  const tone = a.statusTone ?? 'neutral';
  // Lote aprovado 2026-12-21: efetivado é UM padrão cinza (Pago,
  // Recebido, Paga, Transferido); vencido não efetivado é vermelho.
  const chipCls = a.settled
    ? 'bg-slate-500'
    : tone === 'warning'
      ? 'bg-[#B45309]'
      : a.overdue
        ? 'bg-rose-700'
        : a.statusSolid
          ? tone === 'income' ? 'bg-emerald-600' : 'bg-rose-600'
          : tone === 'income'
            ? 'bg-emerald-50 border border-emerald-300'
            : tone === 'expense'
              ? 'bg-rose-50 border border-rose-300'
              : 'bg-slate-100 border border-slate-300';
  const chipTxt = a.settled || a.overdue || a.statusSolid || tone === 'warning'
    ? 'text-white'
    : tone === 'income' ? 'text-emerald-700' : tone === 'expense' ? 'text-rose-700' : 'text-slate-600';
  return (
    <Pressable
      ref={rootRef}
      collapsable={false}
      onPress={truncated || bodyPress ? handlePress : undefined}
      // Deriva pequena do dedo não cancela o toque (sensibilidade);
      // o swipe continua vencendo aos 18px no gesto próprio.
      pressRetentionOffset={{ top: 24, left: 24, bottom: 24, right: 24 }}
      // v131: toque longo de 0,8 s (era 3 s) + vibração curta ao abrir o menu.
      onLongPress={
        a.longPress
          ? () => {
              hideName(); // menu abre: balão do pouso sai da frente
              Vibration.vibrate(15);
              a.longPress?.();
            }
          : undefined
      }
      delayLongPress={800}
      onPressIn={pressableCard ? onPressIn : undefined}
      onPressOut={pressableCard ? onPressOut : undefined}
      accessibilityLabel={a.longPress ? `Segurar para abrir ações de ${a.title}` : a.title}
      disabled={a.disabled}
    >
      <Animated.View style={pressableCard ? pressScaleStyle : undefined}>
      <Card
        // Overflow hidden em todos os tipos: recorta a faixa lateral
        // (vermelha/verde/cinza) no arredondado do card, como antes —
        // sem ele a faixa vazava reta para fora dos cantos. Os pontinhos
        // de expandir já moram dentro dos limites do card e o toque é
        // do Pressable raiz, então o recorte não come gesto nenhum.
        className={`${a.flat || a.fusedBelow || a.daySegment ? '' : a.compact ? `!pt-[5px] !pb-[7px] !px-3 ${a.attachedBelow ? '!rounded-t-[15px] !rounded-b-none' : '!rounded-[15px]'}` : '!py-2'} overflow-hidden ${a.dashed && !a.flat ? 'border-dashed' : ''} ${a.accentClass && !a.flat && !a.fusedBelow && !a.daySegment ? (a.compact ? '!pl-2' : '!pl-5') : ''}`}
        bare={!!a.flat || !!a.fusedBelow || !!a.daySegment}
        muted={a.flat || a.fusedBelow || a.daySegment ? false : a.settled || a.muted}
        style={a.flat ? (a.flatLast ? FLAT_LAST_STYLE : FLAT_STYLE) : a.fusedBelow ? FUSED_STYLE : a.daySegment ? (a.daySegment === 'last' ? DAY_LAST_STYLE : DAY_MID_STYLE) : a.attachedBelow ? ATTACHED_STYLE : undefined}
      >
        {a.fusedBelow ? FUSED_DOTS : null}
        {pressableCard ? (
          <>
            <Animated.View
              pointerEvents="none"
              style={[
                { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: a.fusedBelow ? '#EFD29A' : a.flat ? '#F3EFE6' : '#FBF7EE', borderWidth: fusedPart ? 0 : 1, borderColor: '#E3C98F', borderRadius: 0, borderBottomLeftRadius: a.daySegment === 'last' ? 18 : 0, borderBottomRightRadius: a.daySegment === 'last' ? 18 : 0, borderTopLeftRadius: a.fusedBelow || a.flat || a.daySegment ? 0 : 15, borderTopRightRadius: a.fusedBelow || a.flat || a.daySegment ? 0 : 15, zIndex: 0 },
                pressTintStyle,
              ]}
            />
            <Animated.View
              pointerEvents="none"
              style={[
                { position: 'absolute', left: 0, top: 0, width: 220, height: 220, borderRadius: 110, backgroundColor: 'rgba(180,83,9,0.10)', zIndex: 6 },
                rippleStyle,
              ]}
            />
          </>
        ) : null}
        {a.accentClass && !a.flat && !a.fusedBelow && (!a.daySegment || a.overdue) ? (
          <View className={`absolute left-0 top-0 bottom-0 w-1 ${a.daySegment ? (a.daySegment === 'last' ? 'rounded-bl-[18px]' : '') : a.attachedBelow ? 'rounded-tl-[15px]' : 'rounded-l-[15px]'} ${a.accentClass}`} />
        ) : null}
        {a.swipeHint ? (
          <View className="absolute right-0.5 top-3 bottom-3 w-[3px] rounded-full bg-slate-300" />
        ) : null}
        {/* v124 — setinha fixa em cima, do lado do título (como antes da v119). */}
        <View className={`flex-row ${a.compact ? 'gap-[7px] items-center' : 'gap-2'}`} style={a.compact ? { minHeight: 38 } : undefined}>
          {a.compact && a.leading ? (
            // Opção D: símbolo encostado na borda esquerda e card baixo
            // (38 de conteúdo). Os pontinhos moram dentro da caixa do
            // símbolo, sobrepostos à base dele; são só desenho — o toque
            // é do card inteiro, então não precisam de área própria.
            <View
              className="relative items-center justify-center shrink-0"
              style={a.arrow ? { height: 38 } : undefined}
            >
              {a.leading}
              {a.arrow ? (
                // Pontinhos são só desenho: quem recebe o toque é o card
                // inteiro (raiz), dono único do gesto. Pressable aninhado
                // aqui competia com a raiz e o expandir disparava duas
                // vezes (abria e fechava no mesmo toque) — vídeo 2026-12-21.
                <View
                  pointerEvents="none"
                  accessibilityLabel={a.arrow.label}
                  className="absolute items-center justify-center flex-row"
                  style={{ bottom: 0, left: '50%', marginLeft: -12, width: 24, height: 13, borderRadius: 999, backgroundColor: a.expandTone ?? '#64748B', borderWidth: 2, borderColor: '#fff', gap: 3, zIndex: 30, elevation: 6 }}
                >
                  {EXPAND_DOTS}
                </View>
              ) : null}
            </View>
          ) : a.arrow || a.icon ? (
            <View className="justify-start">
              <Pressable
                onPress={a.arrow?.onPress}
                accessibilityLabel={a.arrow?.label}
                disabled={!a.arrow}
                hitSlop={10}
                className="w-6 h-6 rounded-md items-center justify-center bg-slate-100"
              >
                <Text className="text-sm font-bold text-slate-600">
                  {a.arrow ? (a.arrow.open ? ICONS.recolher : ICONS.expandir) : (a.icon ?? '')}
                </Text>
              </Pressable>
            </View>
          ) : null}
          <View className="flex-1">
            <View className={`flex-row justify-between items-start ${a.compact ? 'gap-[10px]' : 'gap-2'}`}>
              {/* Sem Pressable aninhado no título/subtítulo: quem recebe o
                  toque é o card inteiro (raiz) — aninhado competia com a
                  raiz e com os pontinhos. */}
              <Text
                  numberOfLines={a.compact ? 1 : undefined}
                  ellipsizeMode="tail"
                  onTextLayout={a.compact ? onTitleLayout : undefined}
                  className={`flex-1 ${a.compact ? 'font-bold' : 'font-semibold'} ${a.settled ? 'text-slate-500' : 'text-slate-900'} ${a.voided ? 'line-through text-slate-400' : ''}`}
                  style={a.compact ? { fontSize: 14.5, lineHeight: 16, ...(a.fusedBelow && a.settled ? { color: '#475569' } : null) } : undefined}
                >
                  {displayTitle}
              </Text>
              <Text className={`font-bold shrink-0 ${a.settled ? 'text-slate-500' : a.overdue ? 'text-rose-700' : (a.amountClass ?? 'text-slate-900')}`} style={a.compact ? { fontSize: 15, lineHeight: 16 } : undefined}>{a.amount}</Text>
            </View>
            {a.subtitle || a.subLeading || a.statusText ? (
              <View className={`flex-row items-center justify-between gap-2 ${a.compact ? 'mt-px' : 'mt-0.5'}`}>
                <View className="flex-row items-center gap-1.5 flex-1">
                  {a.subLeading}
                  {/* v131: subtítulo em até 2 linhas — a conta não é cortada no meio. */}
                  <Text
                    numberOfLines={a.compact ? 1 : 2}
                    className={`flex-1 ${a.compact ? (a.settled ? 'text-slate-400' : 'text-slate-500') : 'text-xs leading-4 text-slate-500'}`}
                    style={a.compact ? { fontSize: 12.5, lineHeight: 14, ...(a.fusedBelow && a.settled ? { color: '#8A7A52' } : null) } : undefined}
                  >
                    {a.subtitle}
                  </Text>
                </View>
                {a.statusText ? (
                  <View className={`rounded-full px-2 ${a.compact ? 'py-px' : 'py-0.5'} shrink-0 ${chipCls}`}>
                    <Text className={`${a.compact ? '' : 'text-xs leading-4'} font-bold ${chipTxt}`} style={a.compact ? { fontSize: 11.5, lineHeight: 14 } : undefined}>{a.statusText}{a.statusMark ? (<Text style={{ color: a.settled ? '#ffffff' : '#dc2626' }}> →</Text>) : null}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
            {a.footer && footerOpen ? (
              <View className={a.compact ? 'mt-1.5 border-t border-slate-200 pt-1' : 'mt-2 gap-1 border-t border-dashed border-slate-200 pt-2'}>{a.footer}</View>
            ) : null}
          </View>
        </View>
      </Card>
      </Animated.View>
      {showFullName ? (
        <View
          pointerEvents="none"
          className="absolute left-2 rounded-xl bg-slate-900 px-3.5 py-2"
          style={{ bottom: '100%', marginBottom: 7, maxWidth: '88%', zIndex: 20, elevation: 8 }}
        >
          <Text className="font-bold text-white" style={{ fontSize: 14.5, lineHeight: 18 }}>{a.title}</Text>
          <View
            className="absolute bg-slate-900"
            style={{ left: 44, bottom: -5, width: 10, height: 10, transform: [{ rotate: '45deg' }] }}
          />
        </View>
      ) : null}
    </Pressable>
  );
}

/** Linha memoizada — quando o estado alheio muda (teclado, expansão de outro
 *  card, digitação), as linhas cujas props não mudaram não re-renderizam. */
export const LancamentoRow = React.memo(LancamentoRowBase);
