/**
 * Tela ORÇAMENTO — tela cheia repaginada (aprovada 2026-12-28):
 *  · selo Aberto/Fechado do mês, uma vez só: aberto recebe valor
 *    e a falta de quem está dentro fica segurada no Previsto;
 *    virando o mês passa a régua, libera o saldo que não gastou
 *    e vira Fechado (a liberação já é do livro — mês fechado não
 *    carrega reserva; aqui é só o selo, derivado do mês);
 *  · selo Dentro/Fora em cada orçamento e suborçamento, valendo
 *    também depois de fechado (retroativo recalcula);
 *  · composição visível sem abrir: orçado, gasto, saldo e
 *    percentual — estourou mostra só o quanto passou (+8%,
 *    +52%), nunca 108%/152%;
 *  · "Lista completa" é por suborçamento (Proteína tem a sua,
 *    FVL tem a sua): pílula vermelha se estourou, verde se tem
 *    saldo, bolinha com a quantidade de itens em cima, perto do
 *    "ta". A contagem bate com a lista que abre (mesma junção).
 * Cadastro continua o mesmo: um orçamento por categoria, com
 * vigência do mês visto para frente. "Alterar" fica direto em
 * cada suborçamento, sempre visível, verde-escuro do padrão —
 * o grupo é soma dos subs, sem botão próprio. Estourou troca
 * "Falta" negativa por "Estourou" com o valor que passou.
 * Grupo recolhido/expandido (aprovado 2026-12-28): começa
 * recolhido, bolinha no tile com quantas subcategorias orçadas
 * tem dentro, tocar expande (um grupo aberto por vez) e dentro
 * do expandido entra "＋ Nova subcategoria" — telinha travada
 * na categoria do grupo, só nome e valor; cria a subcategoria
 * se não existir (ou aproveita a de mesmo nome) e já orça.
 * Expandido recolhe sozinho em 2,5s parado (tocar dentro renova)
 * e abrir um grupo fecha o outro (Tiago, 2026-12-28).
 * Recolhimento tipo cartão de crédito (aprovado em vídeo,
 * 2026-12-29): cada subcard desliza e entra atrás do de cima,
 * a pilha junta e entra atrás do cabeçalho do grupo — nada
 * esmaece, nada surge na frente. Com um grupo aberto, o card
 * verde do mês recolhe para uma faixa breve (título, selo,
 * percentual, Estourou/Falta e barrinha) e sobra tela para os
 * cards; recolheu o grupo, o verde volta a expandir.
 * Mês fechado (2027-01-01): mesmo desenho e números, tudo em
 * cinza e travado — sem ＋, sem Alterar/Nova subcategoria;
 * expandir e Lista completa continuam (só leitura).
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, EmptyState, ProgressBar, CountBadge } from '../src/components/ui';
import { Seal } from '../src/components/Seal';
import { BarrinhasIcon, CardMesMovimento, CardStackCollapse } from '../src/components/CardMesMovimento';
import { ICONS } from '../src/theme/icons';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { todaySP, monthOf } from '../src/lib/dates';
import {
  budgetCategoryGroups, budgetMonthClosed, budgetOver,
  type BudgetSubRow,
} from '../src/lib/budgetSummaryView';
import type { BudgetRow, BudgetMonthSummary } from '../src/services/BudgetService';

const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Saldo com sinal explícito: +R$ 208,74 dentro, -R$ 49,98 fora. */
function saldoLabel(cents: number): string {
  return cents > 0 ? `+${formatBRL(cents)}` : formatBRL(cents);
}

/** Mini-card de composição de um suborçamento, com a Lista
 *  completa dele: pílula pela cor do saldo e bolinha da
 *  quantidade em cima, perto do "ta". */
const SubCard = React.memo(function SubCard({
  sub, count, closed, onList, onEdit,
}: {
  sub: BudgetSubRow;
  count: number | undefined;
  closed: boolean;
  onList: (sub: BudgetSubRow) => void;
  onEdit: (sub: BudgetSubRow) => void;
}) {
  const over = budgetOver(sub.pct);
  return (
    <View
      className="rounded-2xl"
      style={{
        borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: closed ? '#F1F5F9' : '#F8FAFC',
        paddingHorizontal: 14, paddingVertical: 11,
      }}
    >
      <View className="flex-row items-center" style={{ gap: 7 }}>
        <Text className={`font-bold flex-1 ${closed ? 'text-slate-600' : 'text-slate-900'}`} style={{ fontSize: 15 }} numberOfLines={1}>
          {sub.icon ? `${sub.icon} ` : ''}{sub.name}
        </Text>
        <Seal label={over ? 'Fora' : 'Dentro'} bg={closed ? '#E2E8F0' : over ? '#FFE4E6' : '#D1FAE5'} color={closed ? '#475569' : over ? '#9F1239' : '#065F46'} />
        <View className="items-end">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>SALDO</Text>
          <Text
            className="font-extrabold tabular-nums"
            style={{ fontSize: 15, color: closed ? '#475569' : over ? '#E11D48' : '#047857' }}
          >
            {saldoLabel(sub.remainingCents)}
          </Text>
        </View>
      </View>
      <View className="flex-row" style={{ marginTop: 7 }}>
        <View className="flex-1">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>ORÇADO</Text>
          <Text className="font-extrabold text-slate-700 tabular-nums" style={{ fontSize: 13.5 }}>
            {formatBRL(sub.budgetCents)}
          </Text>
        </View>
        <View className="flex-1">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>GASTO</Text>
          <Text className="font-extrabold text-slate-700 tabular-nums" style={{ fontSize: 13.5 }}>
            {formatBRL(sub.spentCents)}
          </Text>
        </View>
      </View>
      <ProgressBar pct={sub.pct} grey={closed} className="mt-2" />
      <View className="flex-row items-center justify-between" style={{ marginTop: 10 }}>
        <Pressable
          onPress={() => onList(sub)}
          accessibilityRole="button"
          accessibilityLabel={`Lista completa de ${sub.name}${count != null ? `, ${count} itens` : ''}`}
          className="rounded-full"
          style={{
            paddingHorizontal: 18, paddingVertical: 8,
            borderWidth: 1.5,
            borderColor: closed ? '#CBD5E1' : over ? '#FDA4AF' : '#6EE7B7',
            backgroundColor: closed ? '#F1F5F9' : over ? '#FFF1F2' : '#ECFDF5',
          }}
        >
          <Text className="font-extrabold" style={{ fontSize: 14, color: closed ? '#475569' : over ? '#BE123C' : '#047857' }}>
            Lista completa
          </Text>
          {count != null ? (
            <View
              className="absolute items-center justify-center rounded-full"
              style={{
                top: -12, right: -8, minWidth: 21, height: 21, paddingHorizontal: 5,
                backgroundColor: closed ? '#64748B' : over ? '#E11D48' : '#047857',
                borderWidth: 2, borderColor: '#FFFFFF',
              }}
            >
              <Text className="font-extrabold text-white" style={{ fontSize: 11 }}>{count}</Text>
            </View>
          ) : null}
        </Pressable>
        {!closed ? (
        <Pressable
          onPress={() => onEdit(sub)}
          accessibilityRole="button"
          accessibilityLabel={`Alterar orçamento de ${sub.name}`}
          className="rounded-full items-center justify-center"
          style={{ backgroundColor: '#D97706', paddingHorizontal: 26, paddingVertical: 9 }}
        >
          <Text className="font-extrabold text-white" style={{ fontSize: 14 }}>Alterar</Text>
        </Pressable>
        ) : null}
      </View>
    </View>
  );
});

/** Card do mês no movimento padrão (CardMesMovimento):
 *  cheio no topo, faixa breve fixa rolando ou com grupo
 *  aberto. Cor comunica o estado (Tiago, 2026-12-29):
 *  estourou, vermelho-escuro inteiro; dentro, verde. */
function TotalCard({ summary, pct, over, brief, closed }: {
  summary: BudgetMonthSummary;
  pct: number;
  over: boolean;
  brief: boolean;
  closed: boolean;
}) {
  const shown = Math.round(pct);
  return (
    <CardMesMovimento
      bg={closed ? '#475569' : over ? '#7F1D1D' : '#064E3B'}
      title="Orçamento do mês"
      briefTitle="Orçamento"
      icon={<BarrinhasIcon />}
      seal={<Seal label={over ? 'Fora' : 'Dentro'} bg={closed ? '#E2E8F0' : over ? '#FFE4E6' : '#D1FAE5'} color={closed ? '#475569' : over ? '#9F1239' : '#065F46'} />}
      sub={(
        <>
          <Text className="font-extrabold">Orçado</Text>{' '}
          <Text className="font-extrabold text-white tabular-nums">{formatBRL(summary.budgetedCents)}</Text>
          {' · '}
          <Text className="font-extrabold">Gasto</Text>{' '}
          <Text className="font-extrabold text-white tabular-nums">{formatBRL(summary.spentCents)}</Text>
        </>
      )}
      pct={pct}
      leftText={shown > 100 ? `+${shown - 100}% acima` : `${Math.max(0, shown)}% consumido`}
      rightText={shown > 100 ? 'estourou' : `${Math.max(0, 100 - shown)}% sobrando`}
      rightExitsBrief
      footLabel={summary.remainingCents < 0 ? 'Estourou' : 'Falta'}
      footValueCents={summary.remainingCents}
      brief={brief}
    />
  );
}

export default function OrcamentoScreen() {
  const services = useServices();

  const [list, setList] = React.useState<BudgetRow[]>([]);
  const [summary, setSummary] = React.useState<BudgetMonthSummary | null>(null);
  const [counts, setCounts] = React.useState<Record<string, number>>({});
  // Grupo aberto (nome da categoria): começa tudo recolhido e
  // só um expande por vez; tocar de novo recolhe.
  const [expandedGroup, setExpandedGroup] = React.useState<string | null>(null);
  // Rolou, o card do mês encolhe para a faixa resumida e fica
  // fixo no topo (Tiago, vídeo 2026-12-29); voltou ao topo,
  // abre inteiro. Histerese para não piscar no limiar.
  const [scrolled, setScrolled] = React.useState(false);
  const expandedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const armExpandedTimer = React.useCallback((name?: string) => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
    // Fecha só o grupo que armou: timer velho não mata grupo novo.
    expandedTimer.current = setTimeout(
      () => setExpandedGroup((cur) => (name == null || cur === name ? null : cur)),
      2500
    );
  }, []);
  // Dedo pousado dentro segura o recolhimento; soltar rearma os
  // 2,5s parados (antes o relógio corria com o dedo na tela).
  const holdExpandedTimer = React.useCallback(() => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
  }, []);
  React.useEffect(() => () => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
  }, []);
  // Mês visto no Fluxo é a fonte única desta tela: selo, total,
  // composição, lista e qualquer alteração usam o MESMO mês do
  // card que abriu a tela. Sem parâmetro, cai no mês de hoje.
  const { month: fluxoMonthParam } = useLocalSearchParams<{ month?: string }>();
  const month =
    typeof fluxoMonthParam === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(fluxoMonthParam)
      ? fluxoMonthParam
      : monthOf(todaySP());
  const closed = budgetMonthClosed(month, monthOf(todaySP()));

  const load = React.useCallback(async (_svc?: unknown, _isCurrent?: unknown, dataVersion?: number) => {
    const [list, summary] = await Promise.all([
      services.budgets.list(month),
      services.budgets.getMonthSummary(month, dataVersion),
    ]);
    setList(list);
    setSummary(summary);
    // Bolinha da Lista completa de cada suborçamento, em lote.
    const groups = budgetCategoryGroups(summary);
    const ids = groups.flatMap((g) =>
      g.subs.length > 0 ? g.subs.map((s) => s.categoryId) : [g.categoryId]
    ).filter(Boolean);
    setCounts(ids.length > 0 ? await services.budgets.countBudgetItems(ids, month) : {});
  }, [services, month]);

  useDataEffect(load);

  const groups = React.useMemo(() => budgetCategoryGroups(summary), [summary]);
  const inactive = list.filter((b) => b.is_active !== 1);

  /** Alterar/novo abre tela à parte (orcamento-editar): a lista
   *  fica onde estava e voltar cai no mesmo lugar. */
  const startEdit = React.useCallback((b: BudgetRow) => {
    router.push({ pathname: '/orcamento-editar', params: { month, edit: b.id } });
  }, [month]);

  const openList = React.useCallback((sub: BudgetSubRow) => {
    router.push({
      pathname: '/orcamento-detalhe',
      params: { categoryId: sub.categoryId, month, title: sub.name },
    });
  }, [month]);

  const editSub = React.useCallback((sub: BudgetSubRow) => {
    const row = list.find((b) => b.category_id === sub.categoryId && b.is_active === 1)
      ?? list.find((b) => b.category_id === sub.categoryId);
    if (row) startEdit(row);
  }, [list, startEdit]);

  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.navigate('/'); }}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">{ICONS.voltar}</Text>
      </Pressable>
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Orçamento</Text>
      {!closed ? (
        <Pressable onPress={() => router.push({ pathname: '/orcamento-editar', params: { month } })} className="bg-white/20 rounded-full w-11 h-11 items-center justify-center">
          <Text className="text-2xl font-bold text-white leading-7">＋</Text>
        </Pressable>
      ) : null}
    </View>
  );

  const totalPct = summary && summary.budgetedCents > 0
    ? Math.round((summary.spentCents / summary.budgetedCents) * 100)
    : 0;
  const totalOver = budgetOver(totalPct);

  return (
    <Screen
      hero={hero}
      onScroll={(e) => {
        const y = e.nativeEvent.contentOffset.y;
        setScrolled((cur) => (cur ? y > 8 : y > 40));
      }}
      headerArea={summary && summary.items.length > 0 && list.length > 0 ? (
        <TotalCard
          summary={summary}
          pct={totalPct}
          over={totalOver}
          closed={closed}
          brief={expandedGroup != null || scrolled}
        />
      ) : undefined}
    >
      {/* Mês + selo Aberto/Fechado, uma vez só. */}
      <View className="flex-row items-center" style={{ gap: 8, marginTop: 2 }}>
        <Text className="font-extrabold" style={{ fontSize: 13, letterSpacing: 0.6, color: '#475569' }}>
          {(MONTHS_LONG[parseInt(month.slice(5, 7), 10) - 1] ?? '').toUpperCase()} DE {month.slice(0, 4)}
        </Text>
        <View
          className="rounded-full"
          style={{
            paddingHorizontal: 8, paddingVertical: 2,
            backgroundColor: closed ? '#E2E8F0' : '#FDE68A',
          }}
        >
          <Text className="font-extrabold" style={{ fontSize: 11, color: closed ? '#64748B' : '#92400E' }}>
            {closed ? '● Fechado' : '● Aberto'}
          </Text>
        </View>
      </View>

      {list.length === 0 ? (
        <EmptyState icon="📊" title="Nenhum orçamento" />
      ) : (
        <>
          {groups.map((g) => {
            const over = budgetOver(g.pct);
            const subs: BudgetSubRow[] = g.subs.length > 0 ? g.subs : [{
              key: g.categoryId,
              categoryId: g.categoryId,
              name: g.name,
              icon: g.icon,
              budgetCents: g.amountCents,
              spentCents: g.spentCents,
              remainingCents: g.remainingCents,
              pct: g.pct,
            }];
            const expanded = expandedGroup === g.name;
            // Pai do grupo para a Nova subcategoria: orçamento de
            // sub traz parent_id; orçamento na categoria toda é
            // ele mesmo o pai.
            const parentRow = list.find(
              (b) => b.is_active === 1 && (b.parent_name ?? b.category_name) === g.name
            );
            const parentId = parentRow ? (parentRow.parent_id ?? parentRow.category_id) : g.categoryId;
            return (
              <Card key={g.name} muted={closed} className="!py-3.5" style={{ overflow: 'hidden' }}>
                <Pressable
                  onPress={() => {
                    if (expanded) {
                      if (expandedTimer.current) clearTimeout(expandedTimer.current);
                      setExpandedGroup(null);
                    } else {
                      setExpandedGroup(g.name);
                      armExpandedTimer(g.name);
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  accessibilityLabel={`${g.name}, ${subs.length} subcategoria${subs.length === 1 ? '' : 's'} orçada${subs.length === 1 ? '' : 's'}. ${expanded ? 'Recolher' : 'Expandir'}`}
                  style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
                >
                  <View className="flex-row items-center" style={{ gap: 11 }}>
                  <View
                    className="items-center justify-center rounded-2xl"
                    style={{
                      width: 48, height: 48,
                      backgroundColor: closed ? '#E2E8F0' : over ? '#FFF1F2' : g.pct > 60 ? '#FEF3C7' : '#ECFDF5',
                    }}
                  >
                    <Text style={{ fontSize: 24, opacity: closed ? 0.55 : 1 }}>{g.icon ?? ICONS.orcamento}</Text>
                    <CountBadge count={subs.length} variant="tile" grey={closed} />
                  </View>
                  <View className="flex-1">
                    <Text className={`font-extrabold ${closed ? 'text-slate-600' : 'text-slate-900'}`} style={{ fontSize: 17 }} numberOfLines={1}>
                      {g.name}
                    </Text>
                    <Text className="text-xs text-slate-500" style={{ marginTop: 3 }}>
                      Orçado{' '}
                      <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(g.amountCents)}</Text>
                      {' · Gasto '}
                      <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(g.spentCents)}</Text>
                    </Text>
                  </View>
                  <Seal label={over ? 'Fora' : 'Dentro'} bg={closed ? '#E2E8F0' : over ? '#FFE4E6' : '#D1FAE5'} color={closed ? '#475569' : over ? '#9F1239' : '#065F46'} />
                  </View>
                  {/* Barra dentro do alvo: o card inteiro parece
                      tocável, então o card inteiro toca. */}
                  <ProgressBar pct={g.pct} grey={closed} className="mt-2" overRightLabel={`estourou ${formatBRL(Math.abs(g.remainingCents))}`} />
                </Pressable>
                {/* Recolhe tipo cartão: subcards entram atrás um
                    do outro e a pilha atrás do cabeçalho; o timer
                    de 2,5s e o toque no grupo só mudam o open. */}
                <CardStackCollapse
                  open={expanded}
                  fallbackHeights={closed ? subs.map(() => 160) : [...subs.map(() => 160), 46]}
                  onTouchStart={holdExpandedTimer}
                  onTouchEnd={() => armExpandedTimer(g.name)}
                  items={[
                    ...subs.map((sub) => (
                      <SubCard
                        key={sub.key}
                        sub={sub}
                        closed={closed}
                        count={counts[sub.categoryId]}
                        onList={openList}
                        onEdit={editSub}
                      />
                    )),
                    ...(!closed ? [
                    <Pressable
                      key="nova-subcategoria"
                      onPress={() => router.push({
                        pathname: '/orcamento-editar',
                        params: { month, parentId },
                      })}
                      accessibilityRole="button"
                      accessibilityLabel={`Nova subcategoria em ${g.name}`}
                      className="items-center justify-center rounded-2xl"
                      style={{
                        paddingVertical: 13,
                        borderWidth: 1.8, borderStyle: 'dashed', borderColor: '#34D399',
                        backgroundColor: '#ECFDF5',
                      }}
                    >
                      <Text className="font-extrabold" style={{ fontSize: 14, color: '#065F46' }}>
                        ＋ Nova subcategoria
                      </Text>
                    </Pressable>,
                    ] : []),
                  ]}
                />
              </Card>
            );
          })}

          {inactive.map((b) => (
            <Card key={b.id} muted={closed} className="!py-3">
              <View className="flex-row justify-between items-center gap-2">
                <View className="flex-1">
                  <Text className="font-semibold text-slate-500" numberOfLines={1}>
                    {b.parent_name ? `${b.parent_name} ▸ ${b.category_name}` : b.category_name} · inativo
                  </Text>
                  <Text className="text-xs text-slate-400">{formatBRL(b.amount_cents)} por mês</Text>
                </View>
                {!closed ? (
                <Pressable
                  onPress={() => startEdit(b)}
                  className="rounded-full items-center justify-center"
                  style={{ backgroundColor: '#D97706', paddingHorizontal: 26, paddingVertical: 9 }}
                >
                  <Text className="font-extrabold text-white" style={{ fontSize: 14 }}>Alterar</Text>
                </Pressable>
                ) : null}
              </View>
            </Card>
          ))}
        </>
      )}

    </Screen>
  );
}
