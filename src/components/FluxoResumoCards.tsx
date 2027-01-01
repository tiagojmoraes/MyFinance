import React from 'react';
import { useMountedWhileClosing, WISH_CLASS_ICONS } from './FluxoRows';
import { View, Text, Pressable, Keyboard, ScrollView, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import Animated, {
  cancelAnimation, Easing as ReanimatedEasing, runOnJS, useAnimatedScrollHandler,
  useAnimatedStyle, useSharedValue, withSpring, withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Screen, Button, EmptyState, FixedDot, InstallmentPill, ProgressBar, CountBadge, SlidingCollapse, SearchField, NameBalloon, useNameBalloon, useTruncatedName } from './ui';
import { CalendarioIcon, DinheiroIcon } from './CardMesMovimento';
import { Ionicons } from './icons';
import { ConfirmDialog } from './ConfirmDialog';
import { LancamentoRow } from './LancamentoRow'; // v67 (BUG 2): esqueleto ÚNICO das linhas
import { BudgetDeckCard } from './BudgetResumo';
import { budgetCategoryGroups, budgetMonthClosed } from '../lib/budgetSummaryView';
import { FlowSwipeRow, type SwipeAction } from './FlowSwipeRow'; // v68: swipe das linhas
import { showToast } from '../lib/toast';
import { MonthScroller, MONTH_SCROLLER_COLLAPSE_DELTA, MONTH_SCROLLER_COLLAPSE_RANGE, createSortDirStore, type SortDirStore } from './MonthScroller';
import {
  resumoMesInitial, resumoMesPress, resumoMesResetScroll,
  resumoMesHeight, resumoMesCap, type ResumoMesState,
} from '../lib/resumoMes';
import { useDataEffect, useServices } from './useDataEffect';
import {
  runMaintenanceOncePerDay,
  maintenanceCoveredThrough,
  markMaintenanceCovered,
} from '../lib/maintenanceGuard';

// FlashList animada (Reanimated): handler de rolagem na thread
// NATIVA, igual à Fatura — o progresso do Resumo é função contínua
// da posição, sem ponte JS por evento (era o "brigando com a tela").
const AnimatedFlashList = Animated.createAnimatedComponent(FlashList) as typeof FlashList;
// Curva macia do abrir/fechar do Resumo: sai e chega devagar, sem
// o arranque do out(cubic) (vídeo 2026-12-29, "nem soft").
const RESUMO_EASING = ReanimatedEasing.bezier(0.32, 0.72, 0, 1);
import { formatBRL } from '../lib/money';
import { mergeDailyAdjust } from '../lib/monthEndBalance';
import { todaySP, monthOf, ymdToBr, dayLabelExtenso, lastDayNumberOf, normalizeYmd, wasShiftedToBusinessDay, dayInMonth, monthAdd, addDays, daysBetween, addMonths } from '../lib/dates';
import {
  groupMonthDate,
  groupMonthTotals,
  groupStatusInfo,
  groupStatusItems,
  sortGroupItems,
  type FlowTx,
  type GroupMonth,
  type InstAgg,
  type GroupSortedItem,
} from '../lib/flowModel';
import { useAppStore } from '../store/appStore';
import { SETTING_KEYS } from '../services/SettingsService';
import type { BudgetMonthSummary } from '../services/BudgetService';
import type { SavingsMonthOverview } from '../services/SavingsService';
import type { WishlistClassView, WishlistProjection } from '../services/WishlistService';
import { projectionMonthPlan, monthEmpenho } from '../services/WishlistService'; // v95: plano do mês visto (card fixo + Saldo do dia)
import { ICONS } from '../theme/icons';
import type { AccountRepo } from '../repos/accounts';

type Filter = 'ALL' | 'INCOME' | 'EXPENSE';
export const WishlistResumoCard = React.memo(function WishlistResumoCard({
  wishClasses, wishMonthPlan, wishSeparadoMesCents = 0, month, open, classOpen,
  onToggle, onToggleClass, onConfigure,
}: {
  wishClasses: WishlistClassView[];
  wishMonthPlan: ReturnType<typeof projectionMonthPlan>;
  /** Reservas efetivadas dentro do mês visto (execução do empenho). */
  wishSeparadoMesCents?: number;
  month: string;
  open: boolean;
  classOpen: Record<string, boolean>;
  onToggle: () => void;
  onToggleClass: (cls: string) => void;
  onConfigure: () => void;
}) {
  // Itens visíveis por classificação, estáveis: filter novo a cada
  // desenho furava o memo da linha da classificação. v38: item 100%
  // reservado some do card nos meses seguintes ao da última reserva.
  const visByClass = React.useMemo(() => {
    const m = new Map<string, WishlistClassView['items']>();
    for (const c of wishClasses) {
      m.set(c.cls, c.items.filter(
        (it) => !(it.pronto && it.lastReserveMonth && it.lastReserveMonth < month)
      ));
    }
    return m;
  }, [wishClasses, month]);
  const visItems = wishClasses.flatMap((c) => visByClass.get(c.cls) ?? []);
  const totalItens = visItems.length;
  const totalCents = visItems.reduce((a, it) => a + it.target_cents, 0);
  // Empenho DAQUELE mês (2027-01-01): falta separar é o número
  // grande, total vira informação menor — nunca o total igual
  // em todo mês. Transferir move falta → separado.
  const empenho = monthEmpenho(wishMonthPlan.planoCents, wishSeparadoMesCents);
  const pct = empenho.pctSeparado;
  const mounted = useMountedWhileClosing(open);
  // Mês fechado: cinza e travado, só leitura (2027-01-01).
  const closed = budgetMonthClosed(month, monthOf(todaySP()));
  return (
    <View className="gap-1.5">
      <Pressable
        onPress={totalItens === 0 ? (closed ? onToggle : onConfigure) : onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={totalItens === 0
          ? 'Programação de Compra, nenhum item cadastrado. Cadastrar'
          : `Programação de Compra, ${totalItens} ${totalItens === 1 ? 'item' : 'itens'}. ${open ? 'Recolher' : 'Expandir'}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
      >
        <View
          className="rounded-3xl"
          style={{ backgroundColor: closed ? '#475569' : '#92400E', paddingHorizontal: 16, paddingVertical: 14 }}
        >
          <View className="flex-row items-center" style={{ gap: 7 }}>
            <CalendarioIcon />
            <Text
              className="font-extrabold text-white flex-1"
              style={{ fontSize: 14 }}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              Programação de Compra
            </Text>
            <View className="rounded-full" style={{ paddingHorizontal: 8, paddingVertical: 2, backgroundColor: closed ? '#E2E8F0' : '#FEF3C7' }}>
              <Text className="font-extrabold" style={{ fontSize: 11, color: closed ? '#475569' : '#92400E' }}>
                {totalItens} {totalItens === 1 ? 'item' : 'itens'}
              </Text>
            </View>
          </View>
          {totalItens === 0 ? (
            <Text className="font-extrabold text-white" style={{ fontSize: 12.5, marginTop: 8 }}>
              Nenhum item cadastrado
            </Text>
          ) : (
            <Text
              style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.88)', marginTop: 8 }}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              <Text className="font-extrabold">Empenho do mês</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(empenho.empenhoCents)}</Text>
              {' · '}
              <Text className="font-extrabold">total</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(totalCents)}</Text>
            </Text>
          )}
          <ProgressBar
            pct={pct}
            kind="meta"
            onColor
            leftLabel={`${pct}% separado`}
            rightLabel={`${Math.max(0, 100 - pct)}% faltando`}
            className="mt-2"
          />
          <View className="flex-row items-end justify-between" style={{ marginTop: 6 }}>
            <Text className="font-extrabold text-white" style={{ fontSize: 12.5 }}>
              {empenho.empenhoCents > 0 ? 'Falta separar' : 'Não cabe neste mês'}
            </Text>
            <Text className="font-extrabold text-white tabular-nums" style={{ fontSize: 18 }}>
              {formatBRL(empenho.faltaCents)}
            </Text>
          </View>
        </View>
      </Pressable>
      {mounted ? (
        <View className="gap-1.5">
          {wishClasses.map((cOrig) => {
            const items = visByClass.get(cOrig.cls) ?? [];
            if (items.length === 0) return null;
            const faltaGrupoCents = items.reduce((a, it) => a + it.faltaCents, 0);
            const cabeCents = wishMonthPlan.classes.find((x) => x.cls === cOrig.cls)?.abatidoCents ?? 0;
            return (
              <WishlistClassRow
                key={cOrig.cls}
                cls={cOrig.cls}
                label={cOrig.label}
                items={items}
                faltaGrupoCents={faltaGrupoCents}
                cabeCents={cabeCents}
                open={!!classOpen[cOrig.cls]}
                closed={closed}
                onToggleClass={onToggleClass}
              />
            );
          })}
          {!closed ? (
            <Button label="Cadastrar / alterar programação" variant="primary" bg="bg-[#064E3B]" onPress={onConfigure} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

/** Classificação da Programação memoizada: abrir uma não repinta as outras. */
export const WishlistClassRow = React.memo(function WishlistClassRow({
  cls, label, items, faltaGrupoCents, cabeCents, open, closed = false, onToggleClass,
}: {
  cls: string;
  label: string;
  items: WishlistClassView['items'];
  faltaGrupoCents: number;
  cabeCents: number;
  open: boolean;
  closed?: boolean;
  onToggleClass: (cls: string) => void;
}) {
  const handleToggle = React.useCallback(() => onToggleClass(cls), [onToggleClass, cls]);
  const totalCents = items.reduce((a, it) => a + it.target_cents, 0);
  const reservedCents = items.reduce((a, it) => a + it.reserved_cents, 0);
  const pct = totalCents > 0 ? Math.round((reservedCents / totalCents) * 100) : 0;
  return (
    <View
      className="rounded-2xl"
      style={{
        borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: closed ? '#F1F5F9' : '#FFFFFF',
        paddingHorizontal: 14, paddingVertical: 11,
      }}
    >
      <Pressable
        onPress={handleToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${label}, ${items.length} ${items.length === 1 ? 'item' : 'itens'}. ${open ? 'Recolher' : 'Expandir'}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
      >
        <View className="flex-row items-center" style={{ gap: 11 }}>
          <View
            className="items-center justify-center rounded-2xl"
            style={{ width: 42, height: 42, backgroundColor: closed ? '#E2E8F0' : '#FEF3C7' }}
          >
            <Text style={{ fontSize: 20, opacity: closed ? 0.55 : 1 }}>{WISH_CLASS_ICONS[cls] ?? '⭐'}</Text>
            <CountBadge count={items.length} variant="tile" grey={closed} />
          </View>
          <View className="flex-1">
            <Text className="font-extrabold text-slate-900" style={{ fontSize: 15 }} numberOfLines={1}>
              {label}
            </Text>
            <Text className="text-xs text-slate-500" style={{ marginTop: 2 }} numberOfLines={1}>
              Falta{' '}
              <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(faltaGrupoCents)}</Text>
              {cabeCents > 0 ? (
                <>
                  {' · cabe '}
                  <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(cabeCents)}</Text>
                  {' neste mês'}
                </>
              ) : ' · não cabe neste mês'}
            </Text>
          </View>
        </View>
        <ProgressBar pct={pct} kind="meta" grey={closed} leftWord="reservado" className="mt-2" />
      </Pressable>
      <SlidingCollapse open={open} contentStyle={{ paddingTop: 10 }}>
        <View className="gap-2">
          {items.map((it) => (
            <View key={it.id} className="gap-0.5">
              <View className="flex-row justify-between items-center gap-2">
                <Text className="text-xs font-bold text-slate-700 flex-1" numberOfLines={1}>
                  {it.description}{it.pronto ? ' · ✓ Pronto para comprar' : ''}
                </Text>
                <Text className="text-xs font-extrabold text-slate-800 tabular-nums">{formatBRL(it.target_cents)}</Text>
              </View>
              <Text className="text-xs text-slate-500">
                reservado{' '}
                <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(it.reserved_cents)}</Text>
                {' · falta '}
                <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(it.faltaCents)}</Text>
              </Text>
              <ProgressBar pct={it.pct} kind="meta" grey={closed} leftWord="reservado" />
            </View>
          ))}
        </View>
      </SlidingCollapse>
    </View>
  );
});

/** Poupança no Resumo (repaginada aprovada em print
 *  2026-12-29): card verde-azulado com programado, guardado,
 *  barra e falta guardar; tocar expande deslizando Mensal e
 *  Fechamento em mini-cards e recolhe em 2,5s pelo mecanismo
 *  do Resumo (um aberto por vez). Vazio, tocar cadastra.
 *  Dados do mesmo savingsSum; efetivar fechamento intacto. */
export const SAVINGS_GROUP_ICONS: Record<string, string> = {
  MONTHLY: '🗓️',
  CLOSING: '🌙',
};

export const SavingsGroupRow = React.memo(function SavingsGroupRow({
  mode, label, plans, subtitle, pct, open, closed = false, onToggle,
}: {
  mode: string;
  label: string;
  plans: SavingsMonthOverview['plans'];
  subtitle: React.ReactNode;
  pct: number;
  open: boolean;
  closed?: boolean;
  onToggle: (mode: string) => void;
}) {
  const handleToggle = React.useCallback(() => onToggle(mode), [onToggle, mode]);
  return (
    <View
      className="rounded-2xl"
      style={{
        borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: closed ? '#F1F5F9' : '#FFFFFF',
        paddingHorizontal: 14, paddingVertical: 11,
      }}
    >
      <Pressable
        onPress={handleToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${label}, ${plans.length} ${plans.length === 1 ? 'plano' : 'planos'}. ${open ? 'Recolher' : 'Expandir'}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
      >
        <View className="flex-row items-center" style={{ gap: 11 }}>
          <View
            className="items-center justify-center rounded-2xl"
            style={{ width: 42, height: 42, backgroundColor: closed ? '#E2E8F0' : '#CCFBF1' }}
          >
            <Text style={{ fontSize: 20, opacity: closed ? 0.55 : 1 }}>{SAVINGS_GROUP_ICONS[mode] ?? '🐷'}</Text>
            <CountBadge count={plans.length} variant="tile" grey={closed} />
          </View>
          <View className="flex-1">
            <Text className="font-extrabold text-slate-900" style={{ fontSize: 15 }} numberOfLines={1}>
              {label}
            </Text>
            <Text className="text-xs text-slate-500" style={{ marginTop: 2 }} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
        </View>
        <ProgressBar pct={pct} kind="meta" grey={closed} leftWord="guardado" className="mt-2" />
      </Pressable>
      <SlidingCollapse open={open} contentStyle={{ paddingTop: 10 }}>
        <View className="gap-2">
          {plans.map((p) => (
            <View key={p.planId} className="gap-0.5">
              <View className="flex-row justify-between items-center gap-2">
                <Text className="text-xs font-bold text-slate-700 flex-1" numberOfLines={1}>
                  {p.modalityLabel} · {p.name}
                </Text>
                <Text className="text-xs font-extrabold text-slate-800 tabular-nums">
                  {formatBRL(p.amountCents ?? p.guardadoCents + p.faltaCents)}
                </Text>
              </View>
              <Text className="text-xs text-slate-500">
                guardado{' '}
                <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(p.guardadoCents)}</Text>
                {' · falta '}
                <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(p.faltaCents)}</Text>
              </Text>
            </View>
          ))}
        </View>
      </SlidingCollapse>
    </View>
  );
});

export const SavingsResumoCard = React.memo(function SavingsResumoCard({
  savingsSum, month, open, efetivando, onToggle, onEfetivar, onConfigure,
}: {
  savingsSum: SavingsMonthOverview | null;
  month: string;
  open: boolean;
  efetivando: boolean;
  onToggle: () => void;
  onEfetivar: () => void;
  onConfigure: () => void;
}) {
  const mounted = useMountedWhileClosing(open);
  const closed = budgetMonthClosed(month, monthOf(todaySP()));
  // Grupo aberto dentro do card (Mensal/Fechamento): estado
  // local, o abrir/recolher do Resumo não muda.
  const [groupOpen, setGroupOpen] = React.useState<string | null>(null);
  const toggleGroup = React.useCallback(
    (mode: string) => setGroupOpen((cur) => (cur === mode ? null : mode)),
    []
  );
  const plans = savingsSum?.plans ?? [];
  const totalPlanos = plans.length;
  const programado = savingsSum?.programadoCents ?? 0;
  const guardado = savingsSum?.effectedCents ?? 0;
  const pct = programado > 0 ? Math.round((guardado / programado) * 100) : 0;
  const monthlyPlans = plans.filter((p) => p.mode === 'MONTHLY');
  const closingPlans = plans.filter((p) => p.mode === 'CLOSING');
  const groupPct = (list: SavingsMonthOverview['plans']) => {
    const g = list.reduce((a, p) => a + p.guardadoCents, 0);
    const f = list.reduce((a, p) => a + p.faltaCents, 0);
    return g + f > 0 ? Math.round((g / (g + f)) * 100) : 0;
  };
  return (
    <View className="gap-1.5">
      <Pressable
        onPress={totalPlanos === 0 ? (closed ? onToggle : onConfigure) : onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={totalPlanos === 0
          ? 'Poupança, nenhum plano de poupança. Cadastrar'
          : `Poupança, ${totalPlanos} ${totalPlanos === 1 ? 'plano' : 'planos'}. ${open ? 'Recolher' : 'Expandir'}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
      >
        <View
          className="rounded-3xl"
          style={{ backgroundColor: closed ? '#475569' : '#0F766E', paddingHorizontal: 16, paddingVertical: 14 }}
        >
          <View className="flex-row items-center" style={{ gap: 7 }}>
            <DinheiroIcon />
            <Text
              className="font-extrabold text-white flex-1"
              style={{ fontSize: 14 }}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              Poupança
            </Text>
            <View className="rounded-full" style={{ paddingHorizontal: 8, paddingVertical: 2, backgroundColor: closed ? '#E2E8F0' : '#CCFBF1' }}>
              <Text className="font-extrabold" style={{ fontSize: 11, color: closed ? '#475569' : '#0F766E' }}>
                {totalPlanos} {totalPlanos === 1 ? 'plano' : 'planos'}
              </Text>
            </View>
          </View>
          {totalPlanos === 0 ? (
            <Text className="font-extrabold text-white" style={{ fontSize: 12.5, marginTop: 8 }}>
              Nenhum plano de poupança
            </Text>
          ) : (
            <Text
              style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.88)', marginTop: 8 }}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              <Text className="font-extrabold">Programado</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(programado)}</Text>
              {' · '}
              <Text className="font-extrabold">Guardado</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(guardado)}</Text>
            </Text>
          )}
          <ProgressBar
            pct={pct}
            kind="meta"
            onColor
            leftLabel={`${pct}% guardado`}
            rightLabel={`${Math.max(0, 100 - pct)}% faltando`}
            className="mt-2"
          />
          <View className="flex-row items-end justify-between" style={{ marginTop: 6 }}>
            <Text className="font-extrabold text-white" style={{ fontSize: 12.5 }}>Falta guardar</Text>
            <Text className="font-extrabold text-white tabular-nums" style={{ fontSize: 18 }}>
              {formatBRL(savingsSum?.remainingCents ?? 0)}
            </Text>
          </View>
        </View>
      </Pressable>
      {mounted ? (
        totalPlanos > 0 ? (
          <View className="gap-1.5">
            {monthlyPlans.length > 0 ? (
              <SavingsGroupRow
                mode="MONTHLY"
                label="Mensal"
                plans={monthlyPlans}
                pct={groupPct(monthlyPlans)}
                open={groupOpen === 'MONTHLY'}
                closed={closed}
                onToggle={toggleGroup}
                subtitle={(
                  <>
                    <Text className="font-extrabold text-slate-700 tabular-nums">
                      {formatBRL(monthlyPlans.reduce((a, p) => a + (p.amountCents ?? 0), 0))}
                    </Text>
                    {monthlyPlans.every((p) => p.faltaCents === 0 && p.guardadoCents > 0)
                      ? ' · guardado neste mês ✓'
                      : ` · falta ${formatBRL(monthlyPlans.reduce((a, p) => a + p.faltaCents, 0))}`}
                  </>
                )}
              />
            ) : null}
            {closingPlans.length > 0 ? (
              <SavingsGroupRow
                mode="CLOSING"
                label="Fechamento de mês"
                plans={closingPlans}
                pct={groupPct(closingPlans)}
                open={groupOpen === 'CLOSING'}
                closed={closed}
                onToggle={toggleGroup}
                subtitle={(
                  <>
                    {'Estimativa '}
                    <Text className="font-extrabold text-slate-700 tabular-nums">
                      {formatBRL(savingsSum?.closingSuggestion?.amountCents ?? 0)}
                    </Text>
                    {' · você efetiva quando quiser'}
                  </>
                )}
              />
            ) : null}
            {!closed && ((savingsSum?.closingSuggestion && savingsSum.closingSuggestion.amountCents > 0) ||
            savingsSum?.entries.some((e) => e.kind === 'CLOSING' && !e.effected)) ? (
              <Button
                label={efetivando ? 'Efetivando…' : 'Efetivar fechamento'}
                variant="primary"
                onPress={onEfetivar}
                loading={efetivando}
              />
            ) : null}
            {!closed ? (
              <Button label="Cadastrar / alterar poupança" variant="primary" bg="bg-[#064E3B]" onPress={onConfigure} />
            ) : null}
          </View>
        ) : (
          <View className="gap-1.5">
            <Text className="text-xs text-center text-emerald-900/70 py-1">Nenhum plano de poupança — cadastre em Ações rápidas › Poupança.</Text>
            {!closed ? (
              <Button label="Cadastrar / alterar poupança" variant="primary" bg="bg-[#064E3B]" onPress={onConfigure} />
            ) : null}
          </View>
        )
      ) : null}
    </View>
  );
});

