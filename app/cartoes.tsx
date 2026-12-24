/** Tela CARTÕES DE CRÉDITO (v8→v70) — lista de cartões com botão "+".
 *  v70 (MELHORIA 2.4): a tela se chama "Cartões de Crédito" em todo o app
 *  (título, menu do Cadastro, seção da tela Início); o "＋" abre a TELA DE
 *  CADASTRAMENTO /cartao-novo (antes o formulário abria embaixo da lista —
 *  MELHORIA 2.3); campos "Dia do fechamento" e "Dia do vencimento" (sem
 *  "(1-31)") ficam na tela de cadastro e no detalhe do cartão.
 *  Cada cartão mostra limite e fatura aberta; tocar abre o detalhe (editar,
 *  limite, arquivar). Arquivados ficam numa seção separada e saem das escolhas.
 *  Regra de ciclo de vida: excluir só sem movimentações (no detalhe do cartão). */

import React from 'react';
import { View, Text,  Pressable } from 'react-native';
import { router } from 'expo-router';
import { Screen, Card, EmptyState } from '../src/components/ui';
import { BankLogo } from '../src/components/BankWallet';
import { bankByName } from '../src/lib/banks';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../lib/toast';
import { formatBRL } from '../src/lib/money';
import { CardRepo } from '../src/repos/accounts';
import { ICONS } from '../src/theme/icons';

interface CardItem {
  id: string;
  name: string;
  last_four_digits: string | null;
  closing_day: number;
  due_day: number;
  limit_cents: number | null;
  bank_code: string | null;
  archived: boolean;
}

export default function CartoesScreen() {
  const services = useServices();
  const bump = useAppStore((st) => st.bump);
  const [cards, setCards] = React.useState<CardItem[]>([]);
  const [archivedOpen, setArchivedOpen] = React.useState(false);

  useDataEffect(async (svc) => {
    // v94: a lista mora no CardRepo.
    const rows = await new CardRepo(svc.db).listWithArchived();
    const items: CardItem[] = rows.map((card) => ({
      id: card.id,
      name: card.name,
      last_four_digits: card.last_four_digits,
      closing_day: card.closing_day,
      due_day: card.due_day,
      limit_cents: card.limit_cents,
      bank_code: card.bank_code ?? bankByName(card.name)?.code ?? null,
      archived: !!card.archived_at,
    }));
    setCards(items);
  }, [], 'cartoes', 0);

  const active = cards.filter((c) => !c.archived);
  const archived = cards.filter((c) => c.archived);

  const doUnarchive = async (card: CardItem) => {
    try {
      await new CardRepo(services.db).setArchivedAt(card.id, null);
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const renderRow = (card: CardItem, i: number) => (
    <Pressable
      key={card.id}
      onPress={() => router.push({ pathname: '/cartao-novo', params: { edit: card.id } })}
      accessibilityRole="button"
      accessibilityLabel={`Editar cartão ${card.name}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
      className={`flex-row items-center gap-3 px-4 py-3.5 ${i > 0 ? 'border-t border-slate-100' : ''}`}
    >
      <View className="border border-slate-100 rounded-xl overflow-hidden">
        <BankLogo code={card.bank_code} width={58} />
      </View>
      <View className="flex-1 min-w-0">
        <Text className={`font-bold text-[15px] ${card.archived ? 'text-slate-500' : 'text-slate-900'}`} numberOfLines={1}>
          {card.name}{card.last_four_digits ? ` ••${card.last_four_digits}` : ''}
        </Text>
        <Text className="text-[13px] text-slate-500" numberOfLines={1}>
          Fecha dia {card.closing_day} · vence dia {card.due_day}
          {card.limit_cents != null ? ` · limite ${formatBRL(card.limit_cents)}` : ''}
        </Text>
      </View>
    </Pressable>
  );

  // Hero verde-escuro do esboço aprovado (mesmo do Catálogo).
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
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Cartões de Crédito</Text>
      {/* ＋ no cabeçalho, no mesmo nível do título (a pedido de Tiago, vídeo 2026-12-09): abre a tela de novo cartão sem precisar rolar até o botão do fim da lista. */}
      <Pressable
        onPress={() => router.push('/cartao-novo')}
        accessibilityRole="button"
        accessibilityLabel="Novo cartão"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">＋</Text>
      </Pressable>
    </View>
  );
  return (
    <Screen hero={hero}>
      {active.length === 0 && archived.length === 0 ? (
        <EmptyState icon={ICONS.cartoes} title="Nenhum cartão de crédito" hint="Toque no ＋ para cadastrar o primeiro." />
      ) : null}

      {active.length > 0 ? (
        <Card className="!p-0 overflow-hidden">{active.map(renderRow)}</Card>
      ) : null}

      {archived.length > 0 ? (
        <Card className="!p-0 overflow-hidden">
          <Pressable
            onPress={() => setArchivedOpen((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={`Arquivados, ${archived.length} cartões`}
            style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
            className="flex-row items-center gap-3 px-4 py-3.5"
          >
            <View className="relative">
              <View className="w-[52px] h-[52px] rounded-full bg-[#E6F2EC] items-center justify-center">
                <Text className="text-[22px]">{ICONS.arquivar}</Text>
              </View>
              <View className="absolute -top-1 -right-1 bg-[#D97706] rounded-full min-w-[22px] h-[22px] px-1 items-center justify-center">
                <Text className="text-white text-xs font-bold">{archived.length}</Text>
              </View>
            </View>
            <View className="flex-1 min-w-0">
              <Text className="font-bold text-slate-900 text-[15px]">Arquivados</Text>
              <Text className="text-[13px] text-slate-500">Fora das escolhas</Text>
            </View>
          </Pressable>
          {archivedOpen
            ? archived.map((card) => (
                <View key={card.id} className="flex-row items-center border-t border-slate-100 pr-4">
                  <View className="flex-1">{renderRow(card, 0)}</View>
                  <Pressable
                    onPress={() => doUnarchive(card)}
                    accessibilityRole="button"
                    accessibilityLabel={`Desarquivar cartão ${card.name}`}
                    style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
                    className="bg-emerald-50 rounded-full px-3 py-1.5"
                  >
                    <Text className="text-emerald-700 font-semibold text-[13px]">{ICONS.check} Desarquivar</Text>
                  </Pressable>
                </View>
              ))
            : null}
        </Card>
      ) : null}

    </Screen>
  );
}
