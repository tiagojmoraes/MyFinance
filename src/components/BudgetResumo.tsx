/**
 * Resumo menor do Orçamento (aprovado 2026-12-21; ajuste no
 * vídeo da mesma noite):
 *  · no Fluxo, só as categorias principais sumarizadas — subitem
 *    não expande mais dentro do Resumo (tomava a tela);
 *  · sem flechinha: tocar no Orçamento abre/recolhe as
 *    categorias; tocar numa categoria abre a folha rolável só
 *    dela (subitens), fecha arrastando para baixo ou tocando fora.
 * Eficiência: a folha só monta aberta (fechada = zero hosts) e
 * lê o resumo já calculado pelo Fluxo — nenhuma consulta nova.
 */

import React from 'react';
import {
  Animated, Modal, PanResponder, Pressable, ScrollView, Text, View,
  useWindowDimensions,
} from 'react-native';
import { Button, ProgressBar } from './ui';
import { LancamentoRow } from './LancamentoRow';
import { formatBRL } from '../lib/money';
import { orcadoGastoLinha } from '../lib/fluxoFormat';
import type { BudgetCategoryGroup } from '../lib/budgetSummaryView';

/** Categorias principais no card pequeno — sem subitem, sem
 *  setinha; tocar numa abre a folha só dela. */
// Linha memoizada por grupo estável: closure/footer novos por render
// quebravam o memo do LancamentoRow e repintavam todas as categorias.
const BudgetCategoryRow = React.memo(function BudgetCategoryRow({
  g,
  onPress,
}: {
  g: BudgetCategoryGroup;
  onPress: (name: string) => void;
}) {
  const handlePress = React.useCallback(() => onPress(g.name), [g.name, onPress]);
  const footer = React.useMemo(() => <ProgressBar pct={g.pct} />, [g.pct]);
  return (
    <LancamentoRow
      dashed
      muted
      onBodyPress={handlePress}
      title={g.icon ? `${g.icon} ${g.name}` : g.name}
      subtitle={orcadoGastoLinha(g.amountCents, g.spentCents)}
      amount={`falta ${formatBRL(g.remainingCents)}`}
      amountClass={g.remainingCents < 0 ? 'text-rose-600' : 'text-slate-700'}
      footer={footer}
    />
  );
});

export const BudgetCategoryRows = React.memo(function BudgetCategoryRows({
  groups,
  onPress,
}: {
  groups: BudgetCategoryGroup[];
  onPress: (name: string) => void;
}) {
  return (
    <View className="gap-1.5">
      {groups.map((g) => (
        <BudgetCategoryRow key={g.name} g={g} onPress={onPress} />
      ))}
    </View>
  );
});

const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function monthNameLong(month: string): string {
  return MONTHS_LONG[parseInt(month.slice(5, 7), 10) - 1] ?? '';
}

export const BudgetSheet = React.memo(function BudgetSheet({
  group,
  month,
  onClose,
  onConfigure,
}: {
  group: BudgetCategoryGroup;
  month: string;
  onClose: () => void;
  onConfigure: () => void;
}) {
  const { height: windowH } = useWindowDimensions();
  const translateY = React.useRef(new Animated.Value(windowH)).current;
  const closingRef = React.useRef(false);

  React.useEffect(() => {
    Animated.timing(translateY, {
      toValue: 0,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [translateY]);

  const close = React.useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    Animated.timing(translateY, {
      toValue: windowH,
      duration: 180,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) onClose();
    });
  }, [onClose, translateY, windowH]);

  // Arrastar só pela faixa do pegador/cabeçalho: a rolagem do
  // conteúdo continua dona do gesto dela, sem briga.
  // Criado uma vez: useRef(PanResponder.create(...)) avaliava a
  // criação a cada desenho e jogava o responder novo fora.
  const panRef = React.useRef<ReturnType<typeof PanResponder.create> | null>(null);
  if (panRef.current === null) {
    panRef.current = PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_e, g) => {
        translateY.setValue(Math.max(0, g.dy));
      },
      onPanResponderRelease: (_e, g) => {
        if (g.dy > 80 || g.vy > 0.6) {
          closeRef.current();
        } else {
          Animated.spring(translateY, {
            toValue: 0,
            useNativeDriver: true,
            bounciness: 0,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(translateY, {
          toValue: 0,
          useNativeDriver: true,
          bounciness: 0,
        }).start();
      },
    });
  }
  const pan = panRef.current;
  const closeRef = React.useRef(close);
  closeRef.current = close;

  return (
    <Modal transparent visible animationType="none" onRequestClose={close}>
      <View className="flex-1 justify-end">
        <Pressable
          className="absolute inset-0 bg-black/40"
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel="Fechar orçamento"
        />
        <Animated.View
          className="bg-white rounded-t-3xl overflow-hidden"
          style={{
            maxHeight: windowH * 0.84,
            transform: [{ translateY }],
          }}
        >
          <View {...pan.panHandlers} className="pt-2.5 pb-1 px-5">
            <View className="self-center w-12 h-1.5 rounded-full bg-slate-300 mb-3" />
            <Text className="text-2xl font-bold text-emerald-950" numberOfLines={1}>
              {group.icon ? `${group.icon} ` : ''}{group.name} · {monthNameLong(month)}
            </Text>
            <Text className="text-sm text-slate-500 mt-0.5">
              {orcadoGastoLinha(group.amountCents, group.spentCents)}
              {' · falta '}
              {formatBRL(group.remainingCents)}
            </Text>
          </View>
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 28, gap: 12 }}
          >
            <ProgressBar pct={group.pct} />
            {group.subs.length > 0 ? (
              <View className="border border-slate-200 rounded-2xl px-4 py-3 gap-2">
                {group.subs.map((sub) => (
                  <BudgetSheetSubRow key={sub.key} sub={sub} />
                ))}
              </View>
            ) : null}
            <Button
              label="Cadastrar / alterar orçamento ›"
              variant="primary"
              bg="bg-[#064E3B]"
              onPress={onConfigure}
            />
            <Text className="text-xs text-center text-slate-400">
              arraste a folha para baixo ou toque fora para fechar
            </Text>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
});

/** Sublinha da folha memoizada por sub estável do grupo derivado. */
const BudgetSheetSubRow = React.memo(function BudgetSheetSubRow({
  sub,
}: {
  sub: BudgetCategoryGroup['subs'][number];
}) {
  return (
    <View className="gap-0.5">
      <View className="flex-row justify-between items-start gap-2">
        <Text className="font-semibold text-slate-700 flex-1" numberOfLines={1}>
          {sub.name}
        </Text>
        <Text className={`font-semibold ${sub.remainingCents < 0 ? 'text-rose-600' : 'text-slate-700'}`}>
          falta {formatBRL(sub.remainingCents)}
        </Text>
      </View>
      <Text className="text-xs text-slate-500">
        {orcadoGastoLinha(sub.budgetCents, sub.spentCents)}
      </Text>
    </View>
  );
});
