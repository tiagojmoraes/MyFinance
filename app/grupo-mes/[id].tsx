/**
 * Card consolidado SÓ daquele mês (v120, referencial aprovado em
 * 2026-12-29): linhas dentro, ＋ Nova linha (À vista ou Parcelado) e
 * Desfazer consolidado. O Alterar do cabeçalho no Fluxo abre aqui —
 * a edição do grupo permanente continua em /lancamento.
 */

import React from 'react';
import { View, Text, Pressable, Alert } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Screen, Card, TextField, Button, Segmented } from '../../src/components/ui';
import { MoneyInput } from '../../src/components/MoneyInput';
import { useDataEffect, useServices } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { showToast } from '../../src/lib/toast';
import { formatBRL } from '../../src/lib/money';
import { ICONS } from '../../src/theme/icons';
import type { MonthGroupDetail } from '../../src/services/MonthGroupService';

export default function GrupoMesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [detail, setDetail] = React.useState<MonthGroupDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [novaAberta, setNovaAberta] = React.useState(false);
  const [modo, setModo] = React.useState<'AVISTA' | 'PARCELADO'>('AVISTA');
  const [tipo, setTipo] = React.useState<'EXPENSE' | 'INCOME'>('EXPENSE');
  const [nome, setNome] = React.useState('');
  const [cents, setCents] = React.useState(0);
  const [parcelas, setParcelas] = React.useState('3');

  const reload = React.useCallback(async () => {
    const d = await services.monthGroup.getDetail(String(id));
    setDetail(d);
    setLoading(false);
  }, [id, services]);

  useDataEffect(async () => { await reload(); }, [id], 'grupo-mes', 0);

  const adicionar = async () => {
    setSaving(true);
    try {
      if (modo === 'AVISTA') {
        await services.monthGroup.addAvistaLine(String(id), {
          description: nome, amountCents: cents, type: tipo,
        });
      } else {
        await services.monthGroup.addAgreementLine(String(id), {
          description: nome, amountCents: cents,
          count: parseInt(parcelas, 10), type: tipo,
        });
      }
      bump();
      setNome('');
      setCents(0);
      setNovaAberta(false);
      await reload();
      showToast('Linha adicionada ao card', 'ok');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setSaving(false);
    }
  };

  const desfazer = () => {
    Alert.alert(
      'Desfazer consolidado?',
      'A parcela volta a ser unitária e as linhas extras saem do card (continuam como lançamentos unitários).',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Desfazer',
          style: 'destructive',
          onPress: async () => {
            try {
              await services.monthGroup.undo(String(id));
              bump();
              router.navigate('/fluxo');
            } catch (err) {
              showToast(err instanceof Error ? err.message : String(err), 'err');
            }
          },
        },
      ]
    );
  };

  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.navigate('/fluxo'); }}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">{ICONS.voltar}</Text>
      </Pressable>
      <View className="flex-1 min-w-0">
        <Text className="text-2xl font-bold text-white" numberOfLines={1}>Consolidado do mês</Text>
        <Text className="text-sm text-white/85 mt-0.5" numberOfLines={1}>
          {detail ? `${detail.description} · só este mês` : 'Carregando…'}
        </Text>
      </View>
    </View>
  );

  return (
    <Screen hero={hero}>
      {loading ? (
        <Card><Text className="text-slate-500">Carregando...</Text></Card>
      ) : !detail ? (
        <Card><Text className="text-slate-500">Card não encontrado.</Text></Card>
      ) : (
        <>
          <Card bare style={{ borderWidth: 1.5, borderColor: '#E3C98F', borderRadius: 16, overflow: 'hidden', backgroundColor: '#FBF7EE' }}>
            <View style={{ backgroundColor: '#F6E7BE', padding: 14 }}>
              <View className="flex-row justify-between gap-3">
                <Text className="text-base font-extrabold text-slate-700 flex-1" numberOfLines={1}>
                  {detail.description}
                </Text>
                <Text className={`text-base font-extrabold ${detail.netCents > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {detail.netCents > 0 ? '+' : '−'}{formatBRL(Math.abs(detail.netCents))}
                </Text>
              </View>
              <Text className="text-sm text-slate-500 mt-0.5">
                Saldo do grupo · {detail.lines.length} {detail.lines.length === 1 ? 'item' : 'itens'}
              </Text>
            </View>
            {detail.lines.map((l) => (
              <View
                key={`${l.kind}-${l.id}`}
                className="flex-row justify-between gap-3 px-3.5 py-3"
                style={{ borderTopWidth: 1, borderTopColor: '#E3C98F', borderStyle: 'dashed' }}
              >
                <Text className="text-sm font-bold text-slate-700 flex-1" numberOfLines={1}>
                  {l.sequenceNumber != null ? `${l.sequenceNumber}/${l.totalInstallments} · ` : ''}
                  {l.description}
                </Text>
                <Text className={`text-sm font-extrabold ${l.type === 'INCOME' ? 'text-emerald-600' : 'text-slate-700'}`}>
                  {l.type === 'INCOME' ? '+' : '−'}{formatBRL(l.amountCents)}
                </Text>
              </View>
            ))}
          </Card>

          {novaAberta ? (
            <Card className="gap-3 mt-3">
              <Text className="text-sm font-semibold text-slate-900">Nova linha</Text>
              <Segmented<'AVISTA' | 'PARCELADO'>
                value={modo}
                onChange={setModo}
                options={[
                  { value: 'AVISTA', label: 'À vista' },
                  { value: 'PARCELADO', label: 'Parcelado' },
                ]}
                activeBg="bg-[#064E3B]"
              />
              <Text className="text-xs text-slate-500">
                {modo === 'AVISTA'
                  ? 'Só este mês: juros, multa ou reembolso.'
                  : 'Acordo andando junto: cada mês nasce consolidado até acabar.'}
              </Text>
              <TextField label="Nome da linha" value={nome} onChangeText={setNome} placeholder="Ex.: Juros por atraso" />
              <MoneyInput
                label={modo === 'PARCELADO' ? 'Valor da parcela (R$)' : 'Valor (R$)'}
                cents={cents}
                onChangeCents={setCents}
              />
              {modo === 'PARCELADO' ? (
                <TextField label="Quantidade de parcelas" value={parcelas} onChangeText={setParcelas} keyboardType="numeric" placeholder="Ex.: 3" />
              ) : null}
              <Segmented<'EXPENSE' | 'INCOME'>
                value={tipo}
                onChange={setTipo}
                options={[
                  { value: 'EXPENSE', label: 'Despesa' },
                  { value: 'INCOME', label: 'Receita' },
                ]}
                activeBg={tipo === 'INCOME' ? 'bg-emerald-600' : 'bg-rose-600'}
              />
              <Button label="Adicionar ao card" onPress={adicionar} loading={saving} bg="bg-[#064E3B]" />
              <Button label="Cancelar" variant="outline" onPress={() => setNovaAberta(false)} />
            </Card>
          ) : (
            <View className="mt-4 gap-2">
              <Button label="＋ Nova linha" onPress={() => setNovaAberta(true)} bg="bg-[#064E3B]" />
              <Button label="Desfazer consolidado" variant="outline" onPress={desfazer} />
            </View>
          )}
        </>
      )}
    </Screen>
  );
}
