/**
 * Resumo menor do Orçamento (aprovado 2026-12-21):
 *  · no Fluxo, só as categorias principais sumarizadas — subitem
 *    não expande mais dentro do Resumo (tomava a tela);
 *  · tocar no Orçamento abre a folha rolável no meio da tela com
 *    o detalhe (categoria + subitens), fecha arrastando para
 *    baixo ou tocando fora.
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
import type { BudgetMonthSummary } from '../services/BudgetService';

/** Categorias principais no card pequeno — sem subitem, sem setinha. */
export const BudgetCategoryRows = React.memo(function BudgetCategoryRows({
  groups,
}: {
  groups: BudgetCategoryGroup[];
}) {
  return (
    <View className="gap-1.5">
      {groups.map((g) => (
        <LancamentoRow
          key={g.name}
          dashed
          muted
          title={g.icon ? `${g.icon} ${g.name}` : g.name}
          subtitle={orcadoGastoLinha(g.amountCents, g.spentCents)}
          amount={`falta ${formatBRL(g.remainingCents)}`}
          amountClass={g.remainingCents < 0 ? 'text-rose-600' : 'text-slate-700'}
          footer={<ProgressBar pct={g.pct} />}
        />
      ))}
      <Text className="text-xs text-center font-semibold text-emerald-800 py-0.5">
        toque no Orçamento para detalhar
      </Text>
    </View>
  );
});

function monthNameLong(month: string): string {
  const [y, m] = month.split('-').map((x) => parseInt(x, 10));
  return new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m - 1, 1)));
}

export const BudgetSheet = React.memo(function BudgetSheet({
  summary,
  groups,
  month,
  onClose,
  onConfigure,
}: {
  summary: BudgetMonthSummary | null;
  groups: BudgetCategoryGroup[];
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
  const pan = React.useRef(
    PanResponder.create({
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
    })
  ).current;
  const closeRef = React.useRef(close);
  closeRef.current = close;

  const hasItems = !!summary && summary.items.length > 0;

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
            <Text className="text-2xl font-bold text-emerald-950">
              Orçamento · {monthNameLong(month)}
            </Text>
            {hasItems ? (
              <Text className="text-sm text-slate-500 mt-0.5">
                {orcadoGastoLinha(summary.budgetedCents, summary.spentCents)}
                {' · falta '}
                {formatBRL(summary.remainingCents)}
              </Text>
            ) : null}
          </View>
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 28, gap: 12 }}
          >
            {hasItems ? (
              groups.map((g) => (
                <View key={g.name} className="border border-slate-200 rounded-2xl px-4 py-3 gap-2">
                  <View className="flex-row justify-between items-start gap-2">
                    <Text className="font-bold text-slate-900 flex-1" numberOfLines={1}>
                      {g.icon ? `${g.icon} ` : ''}{g.name}
                    </Text>
                    <Text className={`font-bold ${g.remainingCents < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                      falta {formatBRL(g.remainingCents)}
                    </Text>
                  </View>
                  <Text className="text-xs text-slate-500 -mt-1">
                    {orcadoGastoLinha(g.amountCents, g.spentCents)}
                  </Text>
                  <ProgressBar pct={g.pct} />
                  {g.subs.map((sub) => (
                    <View key={sub.key} className="ml-4 gap-0.5">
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
                  ))}
                </View>
              ))
            ) : (
              <Text className="text-sm text-center text-emerald-900/70 py-2">
                Nenhum orçamento ativo — cadastre em Ações rápidas › Orçamento.
              </Text>
            )}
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
