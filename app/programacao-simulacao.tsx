/**
 * SIMULAÇÃO da Programação de Compra (layout aprovado por Tiago em
 * 2026-12-28): cenário em pílulas, prioridade tocável na linha e resultado
 * mês a mês embaixo. Nada grava — classificação e alavancas vivem só no
 * estado desta tela; o cálculo (`simularProgramacao`) roda sobre a sobra
 * real do livro.
 */
import React from 'react';
import { router } from 'expo-router';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { Screen } from '../src/components/ui';
import { MoneyInput } from '../src/components/MoneyInput';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { monthAdd } from '../src/lib/dates';
import { ICONS } from '../src/theme/icons';
import { CLASS_LABELS, type WishlistClass } from '../src/services/WishlistService';
import {
  simularProgramacao,
  type SimulacaoBaseMes, type SimulacaoItem,
} from '../src/lib/programacaoSimulacao';

const CLASSES: WishlistClass[] = ['PRIORIDADE', 'NECESSARIO', 'DESEJO'];
const COR: Record<WishlistClass, string> = {
  PRIORIDADE: '#0a5c40', NECESSARIO: '#b7791f', DESEJO: '#7a5ea8',
};
const COR_BARRA: Record<WishlistClass, string> = {
  PRIORIDADE: '#0a5c40', NECESSARIO: '#d99a2b', DESEJO: '#7a5ea8',
};
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mesCurto = (ym: string) => `${MESES[Number(ym.slice(5, 7)) - 1]}/${ym.slice(0, 4)}`;

type Cenario = 'base' | 'novo' | 'gasto' | 'poupanca';
const CENARIOS: Array<{ id: Cenario; label: string }> = [
  { id: 'base', label: 'Como está' },
  { id: 'novo', label: 'Item novo' },
  { id: 'gasto', label: 'Gasto extra' },
  { id: 'poupanca', label: 'Poupança' },
];

interface Base {
  startMonth: string;
  openingPrevCents: number;
  closingActive: boolean;
  base: SimulacaoBaseMes[];
  itens: SimulacaoItem[];
}

export default function ProgramacaoSimulacaoScreen() {
  const services = useServices();
  const [dados, setDados] = React.useState<Base | null>(null);
  const [cenario, setCenario] = React.useState<Cenario>('base');
  const [classes, setClasses] = React.useState<Record<string, WishlistClass>>({});
  const [orcamentoExtra, setOrcamentoExtra] = React.useState(false);
  const [poupancaExtra, setPoupancaExtra] = React.useState(false);
  const [itemNovoCents, setItemNovoCents] = React.useState(250_000);
  const [itemNovoCls, setItemNovoCls] = React.useState<WishlistClass>('PRIORIDADE');
  const [gastoCents, setGastoCents] = React.useState(100_000);

  const load = React.useCallback(async (_svc?: unknown, _cur?: unknown, dataVersion?: number) => {
    const base = await services.wishlist.getSimulationBase(dataVersion);
    setDados(base);
  }, [services]);
  useDataEffect(load);

  const proximoMes = dados ? monthAdd(dados.startMonth, 1) : '';
  const resultado = React.useMemo(() => {
    if (!dados) return null;
    return simularProgramacao(dados.base, dados.openingPrevCents, dados.closingActive, dados.itens, {
      classes,
      itemNovo: cenario === 'novo'
        ? { faltaCents: itemNovoCents, classificacao: itemNovoCls, entryMonth: proximoMes }
        : null,
      gastoExtra: cenario === 'gasto' ? { cents: gastoCents, month: proximoMes } : null,
      orcamentoExtra: orcamentoExtra ? { cents: 30_000, fromMonth: proximoMes } : null,
      poupancaExtra: poupancaExtra ? { cents: 50_000, fromMonth: proximoMes } : null,
    });
  }, [dados, classes, cenario, itemNovoCents, itemNovoCls, gastoCents, orcamentoExtra, poupancaExtra, proximoMes]);

  const escolherCenario = (c: Cenario) => {
    setCenario(c);
    if (c === 'poupanca') setPoupancaExtra(true);
  };

  const hero = (
    <View style={s.heroRow}>
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.navigate('/lista-desejos'); }}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        style={s.back}
      >
        <Text style={s.backTx}>{ICONS.voltar}</Text>
      </Pressable>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.heroTitle} numberOfLines={1}>Simulação</Text>
        <Text style={s.heroSub} numberOfLines={1}>Programação · nada muda na lista</Text>
      </View>
    </View>
  );

  const itensVisiveis: Array<SimulacaoItem & { clsSim: WishlistClass }> = dados
    ? [
        ...dados.itens.map((i) => ({ ...i, clsSim: classes[i.id] ?? i.classificacao })),
        ...(cenario === 'novo'
          ? [{
              id: '__item_novo__', description: 'Item novo', faltaCents: itemNovoCents,
              targetCents: itemNovoCents, classificacao: itemNovoCls,
              startMonth: proximoMes, pronto: false, clsSim: itemNovoCls,
            }]
          : []),
      ]
    : [];

  const mesesVisiveis = resultado
    ? resultado.meses.filter((m, idx) =>
        m.capacidadeCents > 0 || m.alocadoCents > 0 ||
        resultado.meses.slice(0, idx).some((x) => x.capacidadeCents > 0))
    : [];
  const maiorCapacidade = Math.max(1, ...mesesVisiveis.map((m) => m.capacidadeCents));

  const footer = (
    <View style={s.result}>
      <View>
        <Text style={s.resultSmall}>LISTA INTEIRA PRONTA EM</Text>
        <Text style={s.resultBig}>
          {!resultado ? '…' : resultado.listaProntaEm ? mesCurto(resultado.listaProntaEm) : 'não fecha'}
        </Text>
      </View>
      <View style={s.resultSide}>
        <Text style={s.resultSideTx}>
          total <Text style={s.resultSideB}>{resultado ? formatBRL(resultado.totalFaltaCents) : '—'}</Text>
        </Text>
        <Text style={s.resultSideTx}>
          sobra <Text style={s.resultSideB}>
            {resultado?.sobraFinalCents != null ? formatBRL(resultado.sobraFinalCents) : '—'}
          </Text>
        </Text>
      </View>
    </View>
  );

  return (
    <Screen hero={hero} footerArea={footer}>
      <Text style={s.sec}>CENÁRIO</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
        {CENARIOS.map((c) => (
          <Pressable
            key={c.id}
            onPress={() => escolherCenario(c.id)}
            accessibilityRole="button"
            accessibilityLabel={`Cenário ${c.label}`}
            style={[s.chip, cenario === c.id && s.chipOn]}
          >
            <Text style={[s.chipTx, cenario === c.id && s.chipTxOn]}>{c.label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {cenario === 'novo' ? (
        <View style={s.card}>
          <MoneyInput label={`Item novo entrando em ${mesCurto(proximoMes)}`} cents={itemNovoCents} onChangeCents={setItemNovoCents} />
        </View>
      ) : null}
      {cenario === 'gasto' ? (
        <View style={s.card}>
          <MoneyInput label={`Gasto extra em ${mesCurto(proximoMes)}`} cents={gastoCents} onChangeCents={setGastoCents} />
        </View>
      ) : null}

      <Text style={s.sec}>PRIORIDADE — TOQUE PRA TROCAR</Text>
      <View style={s.card}>
        {!dados ? (
          <Text style={s.muted}>Calculando a sobra real dos próximos meses…</Text>
        ) : itensVisiveis.length === 0 ? (
          <Text style={s.muted}>Lista vazia — cadastre itens na Programação ou teste o cenário Item novo.</Text>
        ) : itensVisiveis.map((i, idx) => (
          <View key={i.id} style={[s.item, idx === itensVisiveis.length - 1 && s.semBorda]}>
            <View style={s.top}>
              <Text style={s.name} numberOfLines={1}>{i.description}</Text>
              <Text style={s.val}>{formatBRL(i.faltaCents)}</Text>
            </View>
            <View style={s.seg}>
              {CLASSES.map((cls) => {
                const on = i.clsSim === cls;
                return (
                  <Pressable
                    key={cls}
                    onPress={() => {
                      if (i.id === '__item_novo__') setItemNovoCls(cls);
                      else setClasses((cur) => ({ ...cur, [i.id]: cls }));
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`${i.description} como ${CLASS_LABELS[cls]}`}
                    style={[s.segBtn, on && { backgroundColor: COR[cls] }]}
                  >
                    <Text style={[s.segTx, on && s.segTxOn]}>{CLASS_LABELS[cls]}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </View>

      <Text style={s.sec}>MEXER NO MÊS</Text>
      <View style={s.card}>
        <View style={s.lever}>
          <View style={{ flex: 1 }}>
            <Text style={s.leverB}>Orçamento +R$ 300/mês</Text>
            <Text style={s.leverSpan}>a partir de {dados ? mesCurto(proximoMes) : '…'}</Text>
          </View>
          <Pressable
            onPress={() => setOrcamentoExtra((v) => !v)}
            accessibilityRole="switch"
            accessibilityLabel="Orçamento mais 300 por mês"
            accessibilityState={{ checked: orcamentoExtra }}
            style={[s.tog, orcamentoExtra && s.togOn]}
          >
            <View style={[s.togDot, orcamentoExtra && s.togDotOn]} />
          </Pressable>
        </View>
        <View style={[s.lever, s.semBorda]}>
          <View style={{ flex: 1 }}>
            <Text style={s.leverB}>Poupança R$ 500/mês</Text>
            <Text style={s.leverSpan}>concorre com a lista</Text>
          </View>
          <Pressable
            onPress={() => setPoupancaExtra((v) => !v)}
            accessibilityRole="switch"
            accessibilityLabel="Poupança de 500 por mês"
            accessibilityState={{ checked: poupancaExtra }}
            style={[s.tog, poupancaExtra && s.togOn]}
          >
            <View style={[s.togDot, poupancaExtra && s.togDotOn]} />
          </Pressable>
        </View>
      </View>

      {resultado && itensVisiveis.length > 0 ? (
        <>
          <Text style={s.sec}>PRONTO QUANDO</Text>
          <View style={s.card}>
            {itensVisiveis.map((i, idx) => (
              <View key={i.id} style={[s.ready, idx === itensVisiveis.length - 1 && s.semBorda]}>
                <View style={[s.dot, { backgroundColor: COR_BARRA[i.clsSim] }]} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.readyNm} numberOfLines={1}>{i.description}</Text>
                  <Text style={s.readySpan}>{CLASS_LABELS[i.clsSim]} · {formatBRL(i.faltaCents)}</Text>
                </View>
                <View style={s.badge}>
                  <Text style={s.badgeTx}>
                    {resultado.prontoEm[i.id] ? mesCurto(resultado.prontoEm[i.id]!) : 'não fecha'}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          <Text style={s.sec}>MÊS A MÊS — SOBRA DEPOIS DO ORÇAMENTO</Text>
          <View style={s.card}>
            {mesesVisiveis.map((m, idx) => {
              const livre = Math.max(0, m.capacidadeCents - m.alocadoCents);
              return (
                <View key={m.month} style={[s.month, idx === mesesVisiveis.length - 1 && s.semBorda]}>
                  <View style={s.mlab}>
                    <Text style={s.mlabB}>{MESES[Number(m.month.slice(5, 7)) - 1]}</Text>
                    <Text style={s.mlabSpan}>{m.month.slice(0, 4)}</Text>
                  </View>
                  <View style={s.bar}>
                    {CLASSES.map((cls) => m.porClasse[cls] > 0 ? (
                      <View
                        key={cls}
                        style={{
                          height: '100%',
                          width: `${(m.porClasse[cls] / maiorCapacidade) * 100}%`,
                          backgroundColor: COR_BARRA[cls],
                        }}
                      />
                    ) : null)}
                    {livre > 0 ? (
                      <View style={{ height: '100%', width: `${(livre / maiorCapacidade) * 100}%`, backgroundColor: '#cfe3d6' }} />
                    ) : null}
                  </View>
                  <Text style={s.mval}>{formatBRL(m.capacidadeCents)}</Text>
                </View>
              );
            })}
          </View>
          <View style={s.legend}>
            {CLASSES.map((cls) => (
              <View key={cls} style={s.legendItem}>
                <View style={[s.legendDot, { backgroundColor: COR_BARRA[cls] }]} />
                <Text style={s.legendTx}>{CLASS_LABELS[cls]}</Text>
              </View>
            ))}
            <View style={s.legendItem}>
              <View style={[s.legendDot, { backgroundColor: '#cfe3d6' }]} />
              <Text style={s.legendTx}>sobra</Text>
            </View>
          </View>
        </>
      ) : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  back: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center', justifyContent: 'center',
  },
  backTx: { fontSize: 26, fontWeight: '700', color: '#fff', lineHeight: 30 },
  heroTitle: { fontSize: 25, fontWeight: '900', color: '#fff' },
  heroSub: { marginTop: 3, color: '#bfe3d2', fontSize: 14.5, fontWeight: '600' },
  sec: { marginTop: 2, color: '#66766b', fontSize: 13.5, fontWeight: '800', letterSpacing: 0.7 },
  chips: { gap: 8, paddingRight: 4 },
  chip: {
    backgroundColor: '#fff', borderRadius: 999, paddingVertical: 9, paddingHorizontal: 14,
    shadowColor: '#073d2b', shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  chipOn: { backgroundColor: '#0a5c40' },
  chipTx: { fontSize: 14.5, fontWeight: '800', color: '#42544a' },
  chipTxOn: { color: '#fff' },
  card: {
    backgroundColor: '#fff', borderRadius: 22, paddingVertical: 6, paddingHorizontal: 18,
    shadowColor: '#073d2b', shadowOpacity: 0.06, shadowRadius: 18, shadowOffset: { width: 0, height: 5 },
    elevation: 1,
  },
  muted: { color: '#66766b', fontSize: 14.5, fontWeight: '600', paddingVertical: 10 },
  item: { paddingTop: 8, paddingBottom: 9, borderBottomWidth: 1, borderBottomColor: '#e7ede8' },
  semBorda: { borderBottomWidth: 0 },
  top: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  name: { fontSize: 17.5, fontWeight: '800', color: '#1b2a20', flex: 1 },
  val: { fontSize: 16.5, fontWeight: '900', color: '#1b2a20' },
  seg: { flexDirection: 'row', backgroundColor: '#eef4ef', borderRadius: 999, padding: 3, marginTop: 7 },
  segBtn: { flex: 1, alignItems: 'center', paddingVertical: 6, paddingHorizontal: 2, borderRadius: 999 },
  segTx: { fontSize: 13.5, fontWeight: '800', color: '#66766b' },
  segTxOn: { color: '#fff' },
  lever: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9,
    borderBottomWidth: 1, borderBottomColor: '#e7ede8',
  },
  leverB: { fontSize: 16, fontWeight: '800', color: '#1b2a20' },
  leverSpan: { color: '#66766b', fontSize: 13.5, fontWeight: '600' },
  tog: { width: 52, height: 30, borderRadius: 999, backgroundColor: '#d8e2da' },
  togOn: { backgroundColor: '#0a5c40' },
  togDot: {
    position: 'absolute', top: 3, left: 3, width: 24, height: 24, borderRadius: 12,
    backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  togDotOn: { left: 25 },
  ready: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9,
    borderBottomWidth: 1, borderBottomColor: '#e7ede8',
  },
  dot: { width: 12, height: 12, borderRadius: 6 },
  readyNm: { fontSize: 17, fontWeight: '800', color: '#1b2a20' },
  readySpan: { color: '#66766b', fontSize: 13, fontWeight: '600' },
  badge: { backgroundColor: '#e3f2e8', borderRadius: 999, paddingVertical: 7, paddingHorizontal: 13 },
  badgeTx: { color: '#074f37', fontSize: 14.5, fontWeight: '900' },
  month: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 7,
    borderBottomWidth: 1, borderBottomColor: '#e7ede8',
  },
  mlab: { width: 52 },
  mlabB: { fontSize: 15.5, fontWeight: '800', color: '#1b2a20' },
  mlabSpan: { color: '#66766b', fontSize: 12, fontWeight: '700' },
  bar: {
    flex: 1, height: 14, backgroundColor: '#eef4ef', borderRadius: 999,
    overflow: 'hidden', flexDirection: 'row',
  },
  mval: { width: 86, textAlign: 'right', fontSize: 14.5, fontWeight: '900', color: '#1b2a20' },
  legend: { flexDirection: 'row', gap: 14, paddingHorizontal: 2 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 10, height: 10, borderRadius: 3 },
  legendTx: { color: '#66766b', fontSize: 13, fontWeight: '700' },
  result: {
    backgroundColor: '#074f37', borderRadius: 24, paddingVertical: 14, paddingHorizontal: 22,
    flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between',
    shadowColor: '#073d2b', shadowOpacity: 0.35, shadowRadius: 30, shadowOffset: { width: 0, height: 12 },
    elevation: 6,
  },
  resultSmall: { color: '#bfe3d2', fontSize: 12.5, fontWeight: '800', letterSpacing: 0.6 },
  resultBig: { color: '#fff', fontSize: 27, fontWeight: '900', lineHeight: 30 },
  resultSide: { alignItems: 'flex-end', paddingBottom: 4 },
  resultSideTx: { color: '#bfe3d2', fontSize: 14, fontWeight: '700' },
  resultSideB: { color: '#fff', fontSize: 16, fontWeight: '900' },
});
