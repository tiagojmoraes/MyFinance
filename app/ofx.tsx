/** Tela OFX — importação batch (Fase 5) e histórico de conciliações. */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { showToast } from '../lib/toast';
import { router } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Screen, Card, Select, Button, EmptyState, SectionTitle, Badge } from '../src/components/ui';
import { ICONS } from '../src/theme/icons';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { formatBRL } from '../src/lib/money';
import { ymdToBr } from '../src/lib/dates';
import { pareceLatin1, textoOfx } from '../src/lib/ofxEncoding';
import { loadAccounts } from '../src/lib/formOptions';

interface ImportRow {
  id: string;
  account_id: string;
  account_name: string | null;
  imported_at: string;
  lines_processed: number;
}

export default function OfxScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [imports, setImports] = React.useState<ImportRow[]>([]);
  const [accountId, setAccountId] = React.useState<string | null>(null);
  const [accounts, setAccounts] = React.useState<Array<{ id: string; label: string }>>([]);
  const [busy, setBusy] = React.useState(false);
  const [lastSummary, setLastSummary] = React.useState<string | null>(null);

  useDataEffect(async (svc) => {
    const [list, accs] = await Promise.all([
      svc.ofx.listImports(),
      loadAccounts(svc.db),
    ]);
    setImports(list as unknown as ImportRow[]);
    setAccounts(accs);
  });

  const pickAndImport = async () => {
    try {
      if (!accountId) throw new Error('Selecione a conta do extrato');
      const res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.length) return;
      const file = res.assets[0];
      // v87 (BUG MÉDIA): o OFX dos bancos BR vem em Latin-1/CP1252 — lido
      // como UTF-8, os acentos viravam "�" (e o parser trocava por espaço:
      // "AÇOUGUE" → "A OUGUE"). Agora: lê em UTF-8 e, se aparecer byte
      // inválido, relê em base64 e decodifica como Latin-1.
      const utf8 = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.UTF8 });
      let base64: string | null = null;
      if (pareceLatin1(utf8)) {
        try {
          base64 = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 });
        } catch {
          base64 = null;
        }
      }
      const content = textoOfx(utf8, base64);
      setBusy(true);
      const summary = await services.ofx.importOfx(accountId, content);
      setLastSummary(
        `${summary.totalLines} linhas · ${summary.matchedAuto} conciliadas · ${summary.ambiguous} ambíguas · ${summary.newTransactions} novas`
      );
      bump();
      // v19: sem popup — o resumo já fica na tela; toque em "Revisar" quando quiser
      showToast(`Importação concluída: ${summary.totalLines} linhas · ${summary.newTransactions} novas`);
      router.push(`/ofx/${summary.importId}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  // Hero verde-escuro do esboço aprovado (mesmo do Catálogo).
  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/'); }}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">{ICONS.voltar}</Text>
      </Pressable>
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Importar OFX</Text>
    </View>
  );

  return (
    <Screen hero={hero}>
      <Card className="gap-3">
        <Select label="Conta do extrato" items={accounts} selectedId={accountId} onSelect={setAccountId} />
        <Button label="Selecionar arquivo .ofx/.qfx" onPress={pickAndImport} loading={busy} bg="bg-[#064E3B]" />
      </Card>

      {lastSummary ? (
        <View className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3">
          <Text className="text-sm font-semibold text-emerald-700">{lastSummary}</Text>
        </View>
      ) : null}

      <SectionTitle>Importações</SectionTitle>
      {imports.length === 0 ? (
        <EmptyState icon="📥" title="Nenhuma importação" hint="Exporte o OFX do seu banco e importe aqui." />
      ) : (
        imports.map((imp) => (
          <Pressable key={imp.id} onPress={() => router.push(`/ofx/${imp.id}`)}>
            <Card className="!py-3 mb-1">
              <View className="flex-row justify-between items-center">
                <View>
                  <Text className="font-semibold text-slate-900">{imp.account_name ?? 'Conta'}</Text>
                  <Text className="text-xs text-slate-500">
                    {ymdToBr(imp.imported_at.slice(0, 10))} · {imp.lines_processed} linhas
                  </Text>
                </View>
                <Text className="text-emerald-700 font-semibold text-sm">Revisar ›</Text>
              </View>
            </Card>
          </Pressable>
        ))
      )}
    </Screen>
  );
}
