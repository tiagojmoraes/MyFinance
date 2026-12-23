/**
 * Footer — barra de navegação inferior flutuante.
 * Itens: Início · Fluxo · "+" (Novo Lançamento) · Cadastro · Ajustes.
 * Renderizado uma vez no _layout, fora do Stack (não desliza nem renasce
 * na troca de tela). Teclado aberto: sai de cena em vez de vibrar com o pan.
 *
 * Indicador de navegação (desenho aprovado em vídeo, v7): o símbolo ativo
 * mora numa bolinha verde-escura levantada, encaixada numa escavação da
 * borda de cima da barra. Símbolo inativo mora embaixo, dentro da forma
 * de trás e encostado no nome; ao trocar de aba, o destino acende verde
 * no pouso do dedo ainda embaixo, a bolinha viaja até ele e o símbolo
 * sobe para o centro dela, branco, ficando naquela altura enquanto a aba
 * estiver ativa — quando a bolinha sai, ele desce de volta para junto do
 * nome. A escavação acompanha como líquido (rasa e larga no caminho,
 * fecha no pouso) e a forma de trás é mais plana nas pontas, para os
 * símbolos das extremidades (Início/Ajustes) ficarem dentro dela.
 * Cruzando o meio, a
 * bolinha salta por trás do "+" (sobe, encolhe um fio e a escavação
 * some sob ele; o "+" abaixa um fio) — sem sumir atrás dele nem
 * arrastar na saída: a curva da viagem é simétrica, com a mesma
 * velocidade entrando e saindo do centro, e a duração cresce com a
 * distância para a bolinha não chicotejar nos saltos longos.
 *
 * Eficiência: UMA posição animada (posX) + uma fase (phase) em shared
 * values; bolinha, escavação, sombra de contato, pré-acendimento, branco
 * dos símbolos e reação do "+" derivam delas em worklets na thread de
 * UI. Zero consulta, zero estado de dado, zero redesenho de tela — trocar
 * de aba só repinta as abas que mudam (memo por active/pre/centro).
 */

import React from 'react';
import { View, Text, Pressable, Keyboard, type LayoutChangeEvent } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { Ionicons, Feather } from './icons';

/** Abas com ícones originais: `icon` traço fino (parado na barra) e
 *  `iconActive` cheio (verde do pré-acendimento e branco sob a bolinha). */
type IonName = keyof typeof Ionicons.glyphMap;
type FeatherName = keyof typeof Feather.glyphMap;
type TabDef =
  | { label: string; href: string; set: 'ion'; icon: IonName; iconActive: IonName }
  | { label: string; href: string; set: 'feather'; icon: FeatherName; iconActive: FeatherName };

const TABS: (TabDef | null)[] = [
  { label: 'Início', href: '/', set: 'ion', icon: 'home-outline', iconActive: 'home' },
  { label: 'Fluxo', href: '/fluxo', set: 'ion', icon: 'swap-horizontal-outline', iconActive: 'swap-horizontal' },
  null, // "+" central
  { label: 'Cadastro', href: '/cadastro', set: 'ion', icon: 'folder-outline', iconActive: 'folder' },
  { label: 'Ajustes', href: '/ajustes', set: 'feather', icon: 'settings', iconActive: 'settings' },
];
const CENTER_HREF = '/lancamento';
const CENTER_INDEX = 2;

// Geometria do desenho aprovado (dp): barra de 62 com o topo a 16 do
// contêiner; centro da bolinha 6 abaixo do topo da barra; símbolo inativo
// 22 abaixo do topo (dentro da forma, encostado no nome) e sobe 16 até o
// centro da bolinha quando a aba ativa; bolinha de 50; escavação de
// profundidade 33 e meia-largura 39 abraçando a metade de baixo dela.
const TOP_SPACE = 16;
const BAR_H = 62;
const ICON_CY = TOP_SPACE + 6;
const ICON_LOW = TOP_SPACE + 22;
const ICON_RISE = ICON_LOW - ICON_CY;
const CIRCLE = 50;
const NOTCH_DEPTH = 33;
const NOTCH_HALF = 39;
const CANVAS = '#f3f5f8';

const clamp01 = (x: number) => {
  'worklet';
  return Math.max(0, Math.min(1, x));
};
const smooth01 = (x: number) => {
  'worklet';
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/**
 * Métricas da interseção a partir da fase da viagem:
 * 0–0,12 antecipação (bolinha e escavação afundam juntas um fio),
 * 0,12–1 viagem (arco, escavação rasa e larga, inclina e estica um fio),
 * 1–1,18 pouso (escavação absorve a chegada e volta, sem salto).
 */
function metrics(phase: number) {
  'worklet';
  let lift = 0;
  let depth = NOTCH_DEPTH;
  let half = NOTCH_HALF;
  let squashX = 1;
  let squashY = 1;
  let speed = 0;
  if (phase < 0.12) {
    const k = smooth01(phase / 0.12);
    lift = 1.6 * k;
    depth = NOTCH_DEPTH + 2 * k;
    half = NOTCH_HALF - 2 * k;
    squashX = 1 + 0.025 * k;
    squashY = 1 - 0.03 * k;
  } else if (phase <= 1) {
    speed = Math.sin(Math.PI * ((phase - 0.12) / 0.88));
    lift = -6.5 * speed;
    depth = NOTCH_DEPTH - 10 * speed;
    half = NOTCH_HALF + 10 * speed;
    squashX = 1 + 0.055 * speed;
    squashY = 1 - 0.04 * speed;
  } else {
    const k = Math.sin(Math.PI * ((phase - 1) / 0.18)) * (1 - (phase - 1) / 0.18);
    lift = 1.4 * k;
    depth = NOTCH_DEPTH + 2.6 * k;
    half = NOTCH_HALF - 2.5 * k;
    squashX = 1 + 0.03 * k;
    squashY = 1 - 0.035 * k;
  }
  return { lift, depth, half, squashX, squashY, speed };
}

/**
 * Quanto o símbolo de uma aba já subiu (0 embaixo junto ao nome, 1 no
 * centro da bolinha), derivado da mesma fase da viagem: quem sai desce
 * na primeira metade do caminho, quem recebe sobe na última metade —
 * no pouso já está no centro, branco sob a bolinha.
 */
function riseAmount(index: number, phase: number, from: number, to: number) {
  'worklet';
  if (from === to) return index === from ? 1 : 0;
  if (phase < 0.12) return index === from ? 1 : 0;
  const prog = clamp01((phase - 0.12) / 0.88);
  if (index === from) return 1 - smooth01(prog / 0.42);
  if (index === to) return smooth01((prog - 0.58) / 0.42);
  return 0;
}

/** Deslocamento vertical do símbolo: sobe ICON_RISE ao ativar e acompanha
 *  o afundar da antecipação/pouso enquanto está na bolinha. */
function iconShift(index: number, phase: number, from: number, to: number) {
  'worklet';
  const sobe = riseAmount(index, phase, from, to);
  const segue = phase < 0.12 || phase > 1 ? metrics(phase).lift * sobe : 0;
  return -ICON_RISE * sobe + segue;
}

export function Footer() {
  const pathname = usePathname() ?? '/';
  const insets = useSafeAreaInsets();
  const [keyboardOpen, setKeyboardOpen] = React.useState(false);
  React.useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const [barW, setBarW] = React.useState(0);
  const [preIndex, setPreIndex] = React.useState(-1);
  const seg = barW / 5;
  const centerOf = React.useCallback((i: number) => seg * i + seg / 2, [seg]);

  const activeIndex = TABS.findIndex(
    (t) => t !== null && (pathname === t.href || (t.href !== '/' && pathname.startsWith(`${t.href}/`))),
  );
  const centerActive = pathname === CENTER_HREF || pathname.startsWith(`${CENTER_HREF}/`);

  // Uma posição animada só: tudo o resto deriva dela + da fase.
  const posX = useSharedValue(-1);
  const phase = useSharedValue(1.18);
  const dir = useSharedValue(1);
  const fromTo = useSharedValue<[number, number]>([1, 1]);
  const settledRef = React.useRef(1);
  const placedRef = React.useRef(false);
  const prevBarWRef = React.useRef(0);

  // Viagem da bolinha: sai no TOQUE, antes de navegar. As 4 abas ficam
  // montadas (app/(tabs)), então não há montagem pesada no caminho —
  // nem rumo ao Fluxo, que antes travava o deslize porque a tela era
  // destruída ao sair e remontava inteira ao voltar. Quem navega por
  // fora (voltar, atalho) cai no efeito, que chama a mesma função;
  // settledRef já no destino impede o efeito de reiniciar.
  const startTravel = React.useCallback(
    (to: number) => {
      if (barW <= 0 || !placedRef.current || to === settledRef.current) return;
      const from = settledRef.current;
      settledRef.current = to;
      fromTo.value = [from, to];
      dir.value = Math.sign(to - from) || 1;
      const distance = Math.abs(to - from);
      // Duração proporcional à distância: vizinha igual a antes (~520 ms),
      // salto cruzando o "+" ganha tempo em vez de chicotejar e sumir
      // atrás dele.
      const duration = Math.min(360 + 180 * distance, 1080);
      cancelAnimation(posX);
      cancelAnimation(phase);
      phase.value = 0;
      // Antecipação de 80 ms (afunda um fio) e só então viaja; o destino já
      // acendeu verde no pouso do dedo, antes de a bolinha sair. Posição e
      // fase usam a MESMA curva simétrica: velocidade máxima no meio da
      // viagem (é onde fica o "+"), entrando e saindo do centro no mesmo
      // ritmo — a curva anterior, carregada no começo, fazia a bolinha
      // entrar rápido atrás do "+" e sair arrastando, meio escondida.
      const travel = Easing.bezier(0.42, 0, 0.58, 1);
      phase.value = withSequence(
        withTiming(0.12, { duration: 80, easing: Easing.out(Easing.quad) }),
        withTiming(1, { duration, easing: travel }),
        withTiming(1.18, { duration: 200, easing: Easing.out(Easing.quad) }),
      );
      posX.value = withDelay(80, withTiming(centerOf(to), { duration, easing: travel }));
    },
    [barW, centerOf, posX, phase, dir, fromTo],
  );

  React.useEffect(() => {
    if (barW <= 0) return;
    if (!placedRef.current) {
      // Primeira medida: nasce pousada na aba atual, sem viajar.
      const i = activeIndex >= 0 ? activeIndex : 1;
      settledRef.current = i;
      fromTo.value = [i, i];
      posX.value = centerOf(i);
      placedRef.current = true;
      prevBarWRef.current = barW;
      return;
    }
    const widthChanged = prevBarWRef.current !== barW;
    prevBarWRef.current = barW;
    if (activeIndex < 0 || activeIndex === settledRef.current) {
      // Tela interna sem aba própria (ou "+" aberto): a bolinha fica onde
      // estava, marcando a seção de onde veio. Só recentra se a largura
      // mudou (rotação), sem animar e sem cortar uma viagem em curso.
      if (widthChanged) {
        cancelAnimation(posX);
        cancelAnimation(phase);
        phase.value = 1.18;
        posX.value = centerOf(settledRef.current);
      }
      return;
    }
    startTravel(activeIndex);
  }, [activeIndex, barW, centerOf, posX, phase, startTravel]);

  const onLayout = React.useCallback((e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    setBarW((prev) => (prev === w ? prev : w));
  }, []);

  const pressIn = React.useCallback((i: number) => setPreIndex(i), []);
  const pressOut = React.useCallback(() => setPreIndex(-1), []);
  // Toque numa aba: a bolinha sai no toque e a navegação espera um
  // quadro para o primeiro quadro da viagem pintar. navigate (não
  // replace): as abas ficam montadas e trocar só mostra a que já
  // existe; vindo de tela interna, volta para as abas e troca.
  const navigate = React.useCallback(
    (i: number, href: string) => {
      setPreIndex(i);
      startTravel(i);
      requestAnimationFrame(() => router.navigate(href));
    },
    [startTravel],
  );
  // O destino continua verde durante a viagem da bolinha; apaga o
  // pré-acendimento só depois do pouso, quando a proximidade já assumiu.
  React.useEffect(() => {
    if (preIndex < 0 || preIndex !== activeIndex) return;
    const t = setTimeout(() => setPreIndex(-1), 2400);
    return () => clearTimeout(t);
  }, [preIndex, activeIndex]);

  // Proximidade do centro ("+"): só existe cruzando o meio — aba pousada
  // nunca mora no centro. É ela que faz a bolinha saltar por trás do "+"
  // em vez de sumir atrás dele.
  const centerNear = (x: number) => {
    'worklet';
    return seg > 0 ? smooth01(1 - Math.abs(x - seg * 2.5) / (seg * 0.85)) : 0;
  };
  // Bolinha: viaja com arco, inclina e estica um fio na direção da viagem.
  // No centro sobe mais um fio e encolhe um pouco: a calotinha aparece
  // por cima do "+" durante toda a travessia, lendo como salto por trás.
  const circleStyle = useAnimatedStyle(() => {
    const m = metrics(phase.value);
    const near = centerNear(posX.value);
    return {
      opacity: posX.value < 0 ? 0 : 1,
      transform: [
        { translateX: posX.value - CIRCLE / 2 },
        { translateY: m.lift - 15 * near },
        { rotate: `${(dir.value * 3.2 * m.speed).toFixed(2)}deg` },
        { scaleX: m.squashX * (1 - 0.08 * near) },
        { scaleY: m.squashY * (1 - 0.08 * near) },
      ],
    };
  });
  // Escavação: elipse da cor do fundo recortando o topo da barra; a mesma
  // curva abraça a bolinha pousada e relaxa (rasa e larga) viajando.
  const notchStyle = useAnimatedStyle(() => {
    const m = metrics(phase.value);
    const near = centerNear(posX.value);
    return {
      opacity: posX.value < 0 ? 0 : 1,
      transform: [
        { translateX: posX.value - NOTCH_HALF },
        { scaleX: (m.half / NOTCH_HALF) * (1 - 0.3 * near) },
        // Sob o "+" a escavação fecha: sem ela, o recorte cor do fundo
        // vazava dos dois lados do "+" como um buraco na barra.
        { scaleY: (m.depth / NOTCH_HALF) * (1 - 0.85 * near) },
      ],
    };
  });
  // Sombra de contato dentro da escavação, some um pouco no arco e
  // some de vez sob o "+".
  const contactStyle = useAnimatedStyle(() => {
    const m = metrics(phase.value);
    const near = centerNear(posX.value);
    return {
      opacity: posX.value < 0 ? 0 : 0.55 * (1 - 0.55 * m.speed) * (1 - near),
      transform: [
        { translateX: posX.value - 31 },
        { translateY: m.depth - NOTCH_DEPTH },
        { scaleX: (25 + m.half * 0.14) / 31 },
      ],
    };
  });
  // O "+" abaixa um fio quando a bolinha salta por trás dele, abrindo
  // caminho para a calotinha aparecer por cima.
  const plusStyle = useAnimatedStyle(() => {
    const near = centerNear(posX.value);
    return { transform: [{ translateY: 2.5 * near }, { scale: 1 - 0.045 * near }] };
  });

  if (keyboardOpen) return null;
  const bottomPad = Math.max(insets.bottom, 8) + 4;

  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: bottomPad, backgroundColor: CANVAS }}>
      <View style={{ height: TOP_SPACE + BAR_H }} onLayout={onLayout}>
        {/* Barra branca flutuante */}
        <LinearGradient
          colors={['#ffffff', '#fbfdfc', '#edf4f0']}
          locations={[0, 0.55, 1]}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: TOP_SPACE,
            height: BAR_H,
            // Forma de trás da v7: topo mais plano e pontas menos
            // arredondadas que a pílula, para Início/Ajustes ficarem
            // dentro da forma, não fora dela.
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            borderBottomLeftRadius: 30,
            borderBottomRightRadius: 30,
            borderWidth: 1.2,
            borderColor: '#dbe5df',
            elevation: 6,
            shadowColor: '#064e3b',
            shadowOpacity: 0.18,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 6 },
          }}
        />
        {/* Escavação que acompanha a bolinha (recortada no topo da barra) */}
        <View
          pointerEvents="none"
          style={{ position: 'absolute', left: 0, right: 0, top: TOP_SPACE, height: NOTCH_DEPTH + 4, overflow: 'hidden' }}
        >
          <Animated.View
            style={[
              {
                position: 'absolute',
                top: -NOTCH_HALF,
                width: NOTCH_HALF * 2,
                height: NOTCH_HALF * 2,
                borderRadius: NOTCH_HALF,
                backgroundColor: CANVAS,
              },
              notchStyle,
            ]}
          />
          <Animated.View
            style={[
              {
                position: 'absolute',
                top: NOTCH_DEPTH - 8,
                width: 62,
                height: 14,
                borderRadius: 31,
                backgroundColor: 'rgba(6,78,59,0.28)',
              },
              contactStyle,
            ]}
          />
        </View>

        {/* Símbolos parados na barra (cinza + verde do pré-acendimento),
            embaixo da bolinha: é o símbolo que recebe a ação */}
        <View
          pointerEvents="none"
          style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, flexDirection: 'row' }}
        >
          {TABS.map((tab, i) =>
            tab === null ? (
              <View key="center-under" style={{ flex: 1 }} />
            ) : (
              <TabUnder
                key={tab.href}
                tab={tab}
                index={i}
                pre={i === preIndex}
                centerX={barW > 0 ? centerOf(i) : -1}
                posX={posX}
                phase={phase}
                fromTo={fromTo}
              />
            ),
          )}
        </View>

        {/* Bolinha verde-escura levantada (atrás do "+", na frente da barra) */}
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              top: ICON_CY - CIRCLE / 2,
              left: 0,
              width: CIRCLE,
              height: CIRCLE,
              borderRadius: CIRCLE / 2,
              elevation: 8,
              shadowColor: '#064e3b',
              shadowOpacity: 0.34,
              shadowRadius: 9,
              shadowOffset: { width: 0, height: 5 },
            },
            circleStyle,
          ]}
        >
          <LinearGradient
            colors={['#1b8672', '#0d6654', '#064e3b', '#043d2f']}
            locations={[0, 0.4, 0.76, 1]}
            start={{ x: 0.2, y: 0 }}
            end={{ x: 0.85, y: 1 }}
            style={{
              flex: 1,
              borderRadius: CIRCLE / 2,
              borderWidth: 3,
              borderColor: '#f8fbf9',
              overflow: 'hidden',
            }}
          >
            {/* Brilho de vidro no topo da bolinha */}
            <View
              style={{
                position: 'absolute',
                left: 9,
                top: 5,
                width: 18,
                height: 10,
                borderRadius: 9,
                backgroundColor: 'rgba(255,255,255,0.30)',
                transform: [{ rotate: '-24deg' }],
              }}
            />
          </LinearGradient>
        </Animated.View>

        {/* Abas + "+" : símbolos parados e centrados; quem viaja é a bolinha */}
        <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, flexDirection: 'row' }}>
          {TABS.map((tab, i) =>
            tab === null ? (
              <Pressable
                key="center"
                onPress={() => {
                  if (!centerActive) router.navigate(CENTER_HREF);
                }}
                accessibilityRole="tab"
                accessibilityLabel="Novo lançamento"
                accessibilityState={{ selected: centerActive }}
                style={{ flex: 1, alignItems: 'center' }}
              >
                <Animated.View
                  style={[
                    {
                      marginTop: TOP_SPACE - 33,
                      width: 66,
                      height: 66,
                      borderRadius: 33,
                      borderWidth: 4,
                      borderColor: '#ffffff',
                      overflow: 'hidden',
                      elevation: 8,
                      shadowColor: '#059669',
                      shadowOpacity: 0.35,
                      shadowRadius: 10,
                      shadowOffset: { width: 0, height: 6 },
                    },
                    plusStyle,
                  ]}
                >
                  <LinearGradient
                    colors={['#10b981', '#047857']}
                    start={{ x: 0.15, y: 0 }}
                    end={{ x: 0.85, y: 1 }}
                    style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <View style={{ width: 26, height: 3.5, borderRadius: 2, backgroundColor: '#ffffff' }} />
                    <View
                      style={{
                        position: 'absolute',
                        width: 3.5,
                        height: 26,
                        borderRadius: 2,
                        backgroundColor: '#ffffff',
                      }}
                    />
                  </LinearGradient>
                </Animated.View>
              </Pressable>
            ) : (
              <FooterTab
                key={tab.href}
                tab={tab}
                index={i}
                active={i === activeIndex}
                pre={i === preIndex}
                centerX={barW > 0 ? centerOf(i) : -1}
                posX={posX}
                phase={phase}
                fromTo={fromTo}
                onPressIn={pressIn}
                onPressOut={pressOut}
                onNavigate={navigate}
              />
            ),
          )}
        </View>
      </View>
    </View>
  );
}

/**
 * Símbolo parado na barra, embaixo da bolinha: cinza de base e verde
 * cheio por cima conforme o pré-acendimento/proximidade da bolinha.
 */
const TabUnder = React.memo(function TabUnder({
  tab,
  index,
  pre,
  centerX,
  posX,
  phase,
  fromTo,
}: {
  tab: TabDef;
  index: number;
  pre: boolean;
  centerX: number;
  posX: SharedValue<number>;
  phase: SharedValue<number>;
  fromTo: SharedValue<[number, number]>;
}) {
  const greenStyle = useAnimatedStyle(() => {
    const dx = Math.abs(posX.value - centerX);
    const near = centerX < 0 ? 0 : smooth01(1 - dx / 48);
    return { opacity: Math.max(near, pre ? 0.92 : 0) };
  });
  // Inativo mora embaixo (ICON_LOW), encostado no nome; sobe para o
  // centro da bolinha quando ela chega nesta aba.
  const riseStyle = useAnimatedStyle(() => {
    const [from, to] = fromTo.value;
    return { transform: [{ translateY: iconShift(index, phase.value, from, to) }] };
  });
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Animated.View
        style={[
          { marginTop: ICON_LOW - 12, width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
          riseStyle,
        ]}
      >
        <TabIcon tab={tab} variant="base" />
        <Animated.View style={[{ position: 'absolute' }, greenStyle]}>
          <TabIcon tab={tab} variant="green" />
        </Animated.View>
      </Animated.View>
    </View>
  );
});

// Memoizada: trocar de aba redesenha só as abas que mudam (active/pre).
const FooterTab = React.memo(function FooterTab({
  tab,
  index,
  active,
  pre,
  centerX,
  posX,
  phase,
  fromTo,
  onPressIn,
  onPressOut,
  onNavigate,
}: {
  tab: TabDef;
  index: number;
  active: boolean;
  pre: boolean;
  centerX: number;
  posX: SharedValue<number>;
  phase: SharedValue<number>;
  fromTo: SharedValue<[number, number]>;
  onPressIn: (i: number) => void;
  onPressOut: () => void;
  onNavigate: (i: number, href: string) => void;
}) {
  // Branco sob a bolinha deriva da posição animada e sobe junto com o
  // símbolo (mesmo deslocamento do TabUnder, sem mudar de tamanho).
  const whiteStyle = useAnimatedStyle(() => {
    const dx = Math.abs(posX.value - centerX);
    const [from, to] = fromTo.value;
    const recebe = index === from || index === to;
    return {
      opacity: recebe && centerX >= 0 ? smooth01((16 - dx) / 10) : 0,
      transform: [{ translateY: iconShift(index, phase.value, from, to) }],
    };
  });
  const lit = active || pre;
  return (
    <Pressable
      onPress={() => {
        // Navigate decide a ordem (bolinha sai no toque; navigate lá
        // dentro troca de aba sem destruir tela nem crescer a pilha).
        if (!active) onNavigate(index, tab.href);
      }}
      onPressIn={() => onPressIn(index)}
      onPressOut={onPressOut}
      accessibilityRole="tab"
      accessibilityLabel={tab.label}
      accessibilityState={{ selected: active }}
      style={{ flex: 1, alignItems: 'center' }}
    >
      <View style={{ marginTop: ICON_LOW - 12, width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={[{ position: 'absolute' }, whiteStyle]}>
          <TabIcon tab={tab} variant="white" />
        </Animated.View>
      </View>
      <Text
        numberOfLines={1}
        style={{
          marginTop: 2,
          fontSize: 12,
          fontWeight: lit ? '800' : '600',
          color: lit ? '#047857' : '#94a3b8',
        }}
      >
        {tab.label}
      </Text>
    </Pressable>
  );
});

/** Símbolo original da aba, sempre no mesmo lugar e tamanho. */
const TabIcon = React.memo(function TabIcon({
  tab,
  variant,
}: {
  tab: TabDef;
  variant: 'base' | 'green' | 'white';
}) {
  const color = variant === 'white' ? '#ffffff' : variant === 'green' ? '#047857' : '#94a3b8';
  if (tab.set === 'feather') {
    return <Feather name={tab.icon} size={22} color={color} />;
  }
  return <Ionicons name={variant === 'base' ? tab.icon : tab.iconActive} size={24} color={color} />;
});
