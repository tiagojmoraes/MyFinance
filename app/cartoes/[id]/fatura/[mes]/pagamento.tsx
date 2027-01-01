/** Tela/modal "Registrar Pagamento" (v10 — Req 7; v16):
 *  Aberta pelo botão "Registrar Pagamento" da fatura. Segue RIGOROSAMENTE os
 *  padrões visuais e as cores do aplicativo (mesmos Screen/Card/Button).
 *  Contém APENAS:
 *   1. "Conta de pagamento" — obrigatória (mesma regra de contas do app:
 *      não arquivadas, ordenadas por nome);
 *   2. "Valor" — já vem PREENCHIDO com o saldo devido.
 *  v16 (melhoria 3): a mensagem de instrução da máscara de digitação
 *  ("digitação da direita para a esquerda...") foi REMOVIDA.
 *  v16 (bug 4): pagamento adicional é ACEITO — o excedente segue a regra
 *  padrão de cartão pela data de corte e vai para a fatura em aberto; se isso
 *  acontecer, o usuário é avisado na confirmação.
 *  Ao confirmar: salva, fecha e VOLTA para a tela da fatura. SEM alertas de
 *  sucesso quando o pagamento fica na própria fatura (v10).
 */

import React from 'react';
import { View, Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '../../../../../src/components/icons';
import { Screen, Card, Button, Select, KeyValue, Badge, HeaderAction } from '../../../../../src/components/ui';
import { MoneyInput } from '../../../../../src/components/MoneyInput';
import { useDataEffect, useServices } from '../../../../../src/components/useDataEffect';
import { useAppStore } from '../../../../../src/store/appStore';
import { formatBRL } from '../../../../../src/lib/money';
import { monthLabel } from '../../../../../src/lib/dates';
import { showToast } from '../../../../../src/lib/toast';

export default function RegistrarPagamentoScreen() {
  const { id, mes } = useLocalSearchParams<{ id: string; mes: string }>();
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [invoiceId, setInvoiceId] = React.useState<string | null>(null);
  const [dueCents, setDueCents] = React.useState(0);
  const [payCents, setPayCents] = React.useState(0);
  const [accountId, setAccountId] = React.useState<string | null>(null);
  const [accounts, setAccounts] = React.useState<Array<{ id: string; label: string }>>([]);
  // Saldo efetivado de hoje por conta (para o projetado após o pagamento).
  const [balances, setBalances] = React.useState<Array<{ accountId: string; name: string; type: string; balanceCents: number }>>([]);
  const [liveStatus, setLiveStatus] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);

  useDataEffect(async (svc) => {
    // Resumo leve (sem itens/pagamentos da fatura) + contas + saldos juntos.
    const [d, bals] = await Promise.all([
      svc.invoices.getInvoiceSummaryByCardMonth(id, mes),
      svc.balance.listAccountBalances(),
    ]);
    // Opções do Select = mesmas contas não-arquivadas dos saldos.
    setAccounts(bals.map((b) => ({ id: b.accountId, label: b.name })));
    setBalances(bals);
    if (d) {
      setInvoiceId(d.invoice.id);
      setDueCents(d.dueCents);
      // v10 (Req 7): valor já vem preenchido com o SALDO DEVIDO da fatura
      setPayCents(d.dueCents);
      setLiveStatus(d.liveStatus);
    }
    setLoaded(true);
  }, [id, mes], 'pagamento-fatura', 0);

  const confirmar = async () => {
    try {
      if (!invoiceId) throw new Error('Fatura não encontrada');
      if (!accountId) throw new Error('Selecione a conta de pagamento');
      if (payCents <= 0) throw new Error('Informe um valor maior que zero');
      setSaving(true);
      const r = await services.invoices.payInvoice({
        invoiceId,
        fromAccountId: accountId,
        amountCents: payCents,
      });
      bump();
      // v16 (bug 4): quando o EXCEDENTE foi roteado pela regra de corte para a
      // fatura em aberto, o usuário é avisado (o valor saiu da fatura vista).
      if (r.routedMonth) {
        // v19: regra de corte avisada sem popup — aviso discreto
        showToast(
          `Regra de corte: excedente (${formatBRL(r.surplusCents)}) aplicado à fatura ${monthLabel(r.routedMonth)}`
        );
      }
      // v10: sem alerta de sucesso — fecha o modal e volta para a FATURA (que
      // mostra o pictograma de confirmação com data e valor)
      router.back();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setSaving(false);
    }
  };

  /** Voltar — o hero não tem o botão padrão do cabeçalho. */
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.navigate('/');
  };

  // Conta do projetado: a escolhida; sem escolha, a única corrente (se houver
  // exatamente uma) — senão traço, sem inventar saldo.
  const checking = balances.filter((b) => b.type === 'CHECKING');
  const shownBalance =
    balances.find((b) => b.accountId === accountId) ??
    (checking.length === 1 ? checking[0] : null);
  const projectedCents = shownBalance ? shownBalance.balanceCents - payCents : null;

  return (
    <Screen
      hero={(
        <View className="gap-1">
          <View className="flex-row items-center gap-2">
            <HeaderAction onPress={goBack} accessibilityLabel="Voltar">
              <Ionicons name="chevron-back" size={22} color="#ffffff" />
            </HeaderAction>
            <Text className="text-xl font-bold text-white flex-1" numberOfLines={1}>Registrar Pagamento</Text>
          </View>
          <View className="flex-row items-center justify-between mt-2">
            <Text className="text-sm font-semibold text-brand-200">Fatura {monthLabel(mes)}</Text>
            {liveStatus ? <Badge status={liveStatus} /> : null}
          </View>
        </View>
      )}
    >
      {!loaded ? (
        <Card><Text className="text-slate-500">Carregando...</Text></Card>
      ) : (
        <>
          <Card>
            <KeyValue k="Saldo devido da fatura" v={formatBRL(dueCents)} bold />
            <View className="border-t border-slate-200 mt-1 pt-1">
              <KeyValue
                k={shownBalance ? `Saldo em conta (${shownBalance.name})` : 'Saldo em conta'}
                v={shownBalance ? formatBRL(shownBalance.balanceCents) : '—'}
                bold
              />
              <View className="flex-row justify-between py-1">
                <Text className="text-slate-500 text-sm">Depois do pagamento</Text>
                <Text
                  className={`font-bold text-sm ${
                    projectedCents === null
                      ? 'text-slate-900'
                      : projectedCents >= 0
                        ? 'text-emerald-600'
                        : 'text-rose-600'
                  }`}
                >
                  {projectedCents === null ? '—' : formatBRL(projectedCents)}
                </Text>
              </View>
            </View>
          </Card>

          <Card className="gap-3">
            <Select
              label="Conta de pagamento"
              items={accounts}
              selectedId={accountId}
              onSelect={setAccountId}
            />
            <Text className="text-xs text-slate-500 -mt-1">
              Obrigatória — o pagamento debita esta conta na data de hoje.
            </Text>

            <MoneyInput
              label="Valor do pagamento"
              cents={payCents}
              onChangeCents={setPayCents}
            />

            {/* v150: previsão em tempo real — quanto vai ficar para pagar. */}
            {(() => {
              const remaining = dueCents - payCents;
              if (remaining > 0) {
                return (
                  <Text className="text-base font-bold text-rose-600">
                    Vai ficar {formatBRL(remaining)} para pagar
                  </Text>
                );
              }
              if (remaining === 0) {
                return <Text className="text-base font-bold text-emerald-600">Fatura quitada</Text>;
              }
              return (
                <Text className="text-base font-bold text-amber-700">
                  Excedente de {formatBRL(-remaining)} vai para a próxima fatura
                </Text>
              );
            })()}

            <Button label="Registrar Pagamento" onPress={confirmar} loading={saving} disabled={saving} />
          </Card>
        </>
      )}
    </Screen>
  );
}
