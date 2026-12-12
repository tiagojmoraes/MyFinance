/** Tela Ajustes — v69:
 *  · v68: TUDO que o usuário pode selecionar ficou AGLUTINADO em grupos com
 *    setinha (PREFERENCIAS · BACKUP · DADOS · SOBRE) — mesmo padrão do app.
 *  · v69 (pedido do usuário): a SETA DE EXPANSÃO passou para ANTES do nome
 *    do grupo (ex.: "> PREFERENCIAS") e o SOBRE ficou SEMPRE ABERTO, sem seta.
 *  · v69: LAYOUT MELHORADO — cada grupo virou um cabeçalho próprio (barra com
 *    pictograma + título em caixa alta + seta), com resumo do conteúdo, cartão
 *    do corpo com divisórias e rodapé informativo; nada de lista chapada.
 *  · PREFERENCIAS: Exibir Saldo do dia · Orçamento · Poupança · OFX ·
 *    Despensa · MENSAGENS BANCÁRIAS · PROGRAMAÇÃO DE COMPRA (os quatro últimos
 *    controlam o atalho na tela inicial — "AÇÕES RÁPIDAS" some se todos
 *    estiverem desligados).
 *  · BACKUP: "Criar Backup agora" e "Restaurar Dados" (v68).
 *  · DADOS: Limpar lançamento e movimentações (texto de sempre).
 *  · SOBRE: App · Versão (só o número) · Versão do Schema.
 *  Backup (VACUUM INTO), restore, preferências persistidas no banco e info do
 *  schema seguem como estavam (v9/v21/v39.2/v62).
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import * as SQLite from 'expo-sqlite';
import { router } from 'expo-router';
import { Screen, Card, Button, KeyValue, ToggleRow } from '../src/components/ui';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { useDataEffect } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../lib/toast';
import { BackupService } from '../src/services/BackupService';
import { CleanupService, cleanupReportText, type CleanupReport } from '../src/services/CleanupService';
import { SETTING_KEYS } from '../src/services/SettingsService';
import { clearLancamentos } from '../src/db/seed';
import { ICONS } from '../src/theme/icons';

/** v39.2: versão 100% DINÂMICA — número e etiqueta derivados SEMPRE do app.json
 *  (expo-constants). Subiu a versão no app.json? O SOBRE acompanha sozinho,
 *  sem tocar em nada aqui. */
const APP_VERSION = Constants.expoConfig?.version ?? '—';

/** v139 (item 56): nome do arquivo de backup
 *  ("myfinance-backup-2026-12-05T14-06-23.db") vira data legível
 *  ("05/12 às 14:06"); fora do padrão, mostra o nome cru.
 *  Também formata "pre-restore-..." (mesmo carimbo de data). */
function formatBackupName(name: string): string {
  const m = name.match(/^(?:myfinance-backup|pre-restore)-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-\d{2}\.db$/);
  return m ? `${m[3]}/${m[2]} às ${m[4]}:${m[5]}` : name;
}

/** Último backup pela DATA do nome do arquivo — não pela posição na lista:
 *  `listBackups` ordena por nome, e "pre-restore-..." vem antes de
 *  "myfinance-backup-..." por ordem alfabética. */
function latestBackupName(backups: string[]): string | null {
  let best: string | null = null;
  let bestKey = '';
  for (const b of backups) {
    const m = b.match(/(?:myfinance-backup|pre-restore)-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})\.db$/);
    if (!m) continue;
    const key = `${m[1]}${m[2]}${m[3]}${m[4]}${m[5]}${m[6]}`;
    if (key > bestKey) { bestKey = key; best = b; }
  }
  return best;
}

/** v69 — GRUPO EXPANSÍVEL (esboço aprovado): cartão com quadrado de ícone,
 *  título, resumo e setinha à direita (› fechado / ⌄ aberto). */
function Group({ icon, title, summary, children, defaultOpen = false }: {
  icon: string;
  title: string;
  /** Resumo curto mostrado no cabeçalho (some quando expandido). */
  summary?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <View className="mt-3">
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} ${title}`}
        className="flex-row items-center gap-3 bg-white border border-slate-200 rounded-2xl px-3 py-3"
      >
        <View className="w-12 h-12 rounded-xl bg-emerald-50 items-center justify-center">
          <Text className="text-2xl">{icon}</Text>
        </View>
        <View className="flex-1">
          <Text className="text-sm font-bold uppercase tracking-wide text-slate-800">{title}</Text>
          {!open && summary ? (
            <Text className="text-xs text-slate-500 mt-0.5" numberOfLines={1}>{summary}</Text>
          ) : null}
        </View>
        <Text className="text-slate-400 text-lg">{open ? '⌄' : '›'}</Text>
      </Pressable>
      {open ? <Card className="gap-2 mt-1.5">{children}</Card> : null}
    </View>
  );
}

/** v69 — bloco SOBRE SEMPRE ABERTO (mesmo padrão visual do Group). */
function AboutBlock({ children }: { children: React.ReactNode }) {
  return (
    <View className="mt-3">
      <View className="flex-row items-center gap-3 bg-white border border-slate-200 rounded-2xl px-3 py-3">
        <View className="w-12 h-12 rounded-xl bg-emerald-50 items-center justify-center">
          <Text className="text-2xl">ℹ️</Text>
        </View>
        <Text className="text-sm font-bold uppercase tracking-wide text-slate-800 flex-1">Sobre</Text>
        <Text className="text-slate-400 text-lg">✓</Text>
      </View>
      <Card className="gap-1 mt-1.5">{children}</Card>
    </View>
  );
}

export default function AjustesScreen() {
  const services = useDataEffect();
  const bump = useAppStore((s) => s.bump);
  const [backups, setBackups] = React.useState<string[]>([]);
  const [schemaVersion, setSchemaVersion] = React.useState<number | null>(null);
  const [resetting, setResetting] = React.useState(false);
  /** v21 (bug 4): confirmação antes de LIMPAR tudo (exclusão em massa). */
  const [clearConfirmOpen, setClearConfirmOpen] = React.useState(false);
  /** v9: preferência — exibir saldo por dia nos agrupamentos do Fluxo. */
  const [showDaily, setShowDaily] = React.useState(false);
  /** v42: flags ORÇAMENTOS e POUPANÇA — ligam as ações na tela inicial e os cards no Fluxo. */
  const [budgetsOn, setBudgetsOn] = React.useState(false);
  const [savingsOn, setSavingsOn] = React.useState(false);
  /** v68: atalhos OFX / Despensa na tela inicial (toggles daqui).
   *  v72: o NFC-e SAIU das preferências — a entrada para ler notas é o botão
   *  QR dentro do Novo Lançamento (e o atalho da tela inicial foi embora).
   *  v88: o padrão passou a DESLIGADO — na primeira abertura NENHUM atalho
   *  vem ligado; quem quiser, liga aqui (e a escolha fica salva). */
  const [ofxOn, setOfxOn] = React.useState(false);
  const [despensaOn, setDespensaOn] = React.useState(false);
  /** v69: atalhos Mensagens bancárias / Programação de Compra na tela inicial. */
  const [mensagensOn, setMensagensOn] = React.useState(false);
  const [wishlistOn, setWishlistOn] = React.useState(false);
  /** v158: atalho "Sincronizar banco" na tela inicial — LIGADO por padrão
   *  (exceção ao v88, pedido do usuário). */
  const [sincronizarBancoOn, setSincronizarBancoOn] = React.useState(true);
  const [biometricOn, setBiometricOn] = React.useState(true);
  /** v86: confirmação do "Começar do zero agora". */
  const [resetConfirmOpen, setResetConfirmOpen] = React.useState(false);
  /** v139 (item 56): diálogo "Backup criado" — Guardar ou Compartilhar
   *  (antes abria o compartilhar sozinho, sem dizer que o backup foi criado). */
  const [backupCreatedOpen, setBackupCreatedOpen] = React.useState(false);
  const [createdBackupPath, setCreatedBackupPath] = React.useState<string | null>(null);
  /** v201.1 TEMPORÁRIO: limpeza da base (manutenção pontual; remover depois). */
  const [cleaning, setCleaning] = React.useState(false);
  const [cleanupPreview, setCleanupPreview] = React.useState<CleanupReport | null>(null);
  const [cleanupConfirmOpen, setCleanupConfirmOpen] = React.useState(false);
  const [cleanupResult, setCleanupResult] = React.useState<CleanupReport | null>(null);
  const [cleanupResultOpen, setCleanupResultOpen] = React.useState(false);

  const load = React.useCallback(async () => {
    const row = await services.db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    setSchemaVersion(row?.user_version ?? null);
    const backupSvc = makeBackupService(services);
    setBackups(await backupSvc.listBackups());
    setShowDaily(await services.settings.getBool(SETTING_KEYS.fluxoSaldoPorDia, false));
    // v42: flags dos novos módulos
    setBudgetsOn(await services.settings.getBool(SETTING_KEYS.budgetsAtivado, false));
    setSavingsOn(await services.settings.getBool(SETTING_KEYS.poupancaAtivado, false));
    // v68: atalhos da tela inicial — v88: o padrão é DESLIGADO (nada vem
    // ligado na primeira abertura; a escolha do usuário fica salva).
    setOfxOn(await services.settings.getBool(SETTING_KEYS.ofxNaHome, false));
    setDespensaOn(await services.settings.getBool(SETTING_KEYS.despensaNaHome, false));
    // v69: novos atalhos (padrão = desligado, o usuário liga em Ajustes)
    setMensagensOn(await services.settings.getBool(SETTING_KEYS.mensagensNaHome, false));
    setWishlistOn(await services.settings.getBool(SETTING_KEYS.wishlistNaHome, false));
    // v158: atalho "Sincronizar banco" (padrão = ligado, pedido do usuário)
    setSincronizarBancoOn(await services.settings.getBool(SETTING_KEYS.sincronizarBancoNaHome, true));
    // v201.1: bloqueio por digital (padrão = ligado, pedido do usuário)
    setBiometricOn(await services.settings.getBool(SETTING_KEYS.biometricLock, true));
    // v88: a preferência "Começar do zero a cada abertura" foi REMOVIDA — os
    // dados nunca são apagados sozinhos ao abrir o app.
  }, [services]);

  useDataEffect(load);

  const makeBackupService = (svc: typeof services) =>
    new BackupService(svc.db, {
      databasePath: `${FileSystem.documentDirectory}SQLite/myfinance.db`,
      backupsDir: `${FileSystem.documentDirectory}backups/`,
      vacuumInto: async (target) => {
        const driver = svc.db as unknown as { vacuumInto?: (p: string) => Promise<void> };
        if (typeof driver.vacuumInto !== 'function') throw new Error('Driver não suporta VACUUM INTO');
        // v32: o SQLite abre o destino por caminho COMUM, mas o que vem de documentDirectory
        // é um endereço file:// com caracteres codificados (no Expo Go a pasta do app é algo
        // como %40anonymous%2F...). Decodifica UMA vez para virar o caminho real do disco;
        // no APK instalado não há nada codificado e o resultado é o mesmo caminho.
        let destino = target;
        try {
          destino = decodeURIComponent(target);
        } catch {
          /* mantém o caminho original */
        }
        try {
          await driver.vacuumInto(destino);
        } catch (e) {
          // inclui o caminho tentado para diagnosticar sem adivinhar
          throw new Error(`${e instanceof Error ? e.message : String(e)} [destino: ${destino}]`);
        }
      },
      listFiles: async (dir) => {
        try {
          return await FileSystem.readDirectoryAsync(dir);
        } catch {
          return [];
        }
      },
      ensureDir: async (dir) => {
        await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      },
      copyFile: async (from, to) => {
        await FileSystem.copyAsync({ from, to });
      },
      deleteFile: async (p) => {
        await FileSystem.deleteAsync(p, { idempotent: true });
      },
      /**
       * v87 (BUG ALTA): valida o arquivo escolhido ANTES de tocar no banco.
       * Sem isso, restaurar um PDF/foto por engano APAGAVA o banco e deixava
       * o arquivo inválido no lugar (perda total). Aqui o arquivo é aberto
       * numa conexão separada: tem que ser SQLite íntegro E ter as tabelas
       * do MyFinance.
       */
      validateFile: async (p) => {
        const raw = p.replace('file://', '');
        const cut = raw.lastIndexOf('/');
        const dir = raw.slice(0, cut);
        const name = raw.slice(cut + 1);
        let probe: SQLite.SQLiteDatabase | null = null;
        try {
          probe = await SQLite.openDatabaseAsync(name, {}, dir);
          const check = await probe.getAllAsync<{ quick_check: string }>('PRAGMA quick_check');
          if (!check[0] || check[0].quick_check !== 'ok') return false;
          const tables = await probe.getAllAsync<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type='table'"
          );
          const names = tables.map((t) => t.name);
          return names.includes('transactions') && names.includes('accounts');
        } catch {
          return false;
        } finally {
          try {
            await probe?.closeAsync();
          } catch {
            // best effort
          }
        }
      },
    });

  /** v139 (item 56): criar o backup mostra "Backup criado" com as opções
   *  Guardar (fica no aparelho) e Compartilhar — antes abria o compartilhar
   *  sozinho, sem dizer que o backup foi criado. Sem compartilhar no
   *  aparelho, só avisa que foi criado. */
  const backupNow = async () => {
    try {
      const backupSvc = makeBackupService(services);
      const path = await backupSvc.createBackup();
      bump();
      await load();
      if (await Sharing.isAvailableAsync()) {
        setCreatedBackupPath(path);
        setBackupCreatedOpen(true);
      } else {
        showToast('Backup criado com sucesso');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v139 (item 56): compartilha o backup recém-criado (botão do diálogo
   *  "Backup criado"). */
  const shareCreatedBackup = async () => {
    setBackupCreatedOpen(false);
    if (!createdBackupPath) return;
    try {
      await Sharing.shareAsync(createdBackupPath, { mimeType: 'application/x-sqlite3', dialogTitle: 'Backup do MyFinance' });
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v201.1 TEMPORÁRIO: prévia da limpeza da base (contagens reais, sem
   *  mexer em nada). Base já limpa = só avisa. */
  const openCleanup = async () => {
    try {
      const preview = await new CleanupService(services.db).preview();
      if (preview.total === 0) {
        showToast('Base já limpa — nada para limpar');
        return;
      }
      setCleanupPreview(preview);
      setCleanupConfirmOpen(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v201.1 TEMPORÁRIO: backup automático ANTES; se o backup falhar, não
   *  limpa nada. Depois mostra o relatório do que saiu. */
  const runCleanup = async () => {
    setCleanupConfirmOpen(false);
    setCleaning(true);
    try {
      await makeBackupService(services).createBackup();
      const result = await new CleanupService(services.db).run();
      bump();
      await load();
      setCleanupResult(result);
      setCleanupResultOpen(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setCleaning(false);
    }
  };

  const restore = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.length) return;
      const backupSvc = makeBackupService(services);
      const out = await backupSvc.restoreFrom(res.assets[0].uri);
      if (out.needsRestart) {
        showToast(
          out.safetyCopy
            ? 'Restauração concluída — feche e reabra o app (banco anterior guardado)'
            : 'Restauração concluída — feche e reabra o aplicativo'
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v9: grava a preferência "Exibir saldo por dia" (persistida no banco). */
  const setShowDailyPref = async (value: boolean) => {
    setShowDaily(value);
    await services.settings.setBool(SETTING_KEYS.fluxoSaldoPorDia, value);
    bump();
  };

  /** v42: grava a flag ORÇAMENTOS (persistida no banco). */
  const setBudgetsOnPref = async (value: boolean) => {
    setBudgetsOn(value);
    await services.settings.setBool(SETTING_KEYS.budgetsAtivado, value);
    bump();
  };

  /** v42: grava a flag POUPANÇA (persistida no banco). */
  const setSavingsOnPref = async (value: boolean) => {
    setSavingsOn(value);
    await services.settings.setBool(SETTING_KEYS.poupancaAtivado, value);
    bump();
  };

  /** v68: grava os atalhos da tela inicial (persistidos no banco). */
  const setOfxOnPref = async (value: boolean) => {
    setOfxOn(value);
    await services.settings.setBool(SETTING_KEYS.ofxNaHome, value);
    bump();
  };
  const setDespensaOnPref = async (value: boolean) => {
    setDespensaOn(value);
    await services.settings.setBool(SETTING_KEYS.despensaNaHome, value);
    bump();
  };
  /** v69: grava os novos atalhos da tela inicial. */
  const setMensagensOnPref = async (value: boolean) => {
    setMensagensOn(value);
    await services.settings.setBool(SETTING_KEYS.mensagensNaHome, value);
    bump();
  };
  const setWishlistOnPref = async (value: boolean) => {
    setWishlistOn(value);
    await services.settings.setBool(SETTING_KEYS.wishlistNaHome, value);
    bump();
  };
  /** v158: grava o atalho "Sincronizar banco" da tela inicial. */
  const setSincronizarBancoOnPref = async (value: boolean) => {
    setSincronizarBancoOn(value);
    await services.settings.setBool(SETTING_KEYS.sincronizarBancoNaHome, value);
    bump();
  };
  /** v201.1: grava o bloqueio por digital (persistido no banco). */
  const setBiometricOnPref = async (value: boolean) => {
    setBiometricOn(value);
    await services.settings.setBool(SETTING_KEYS.biometricLock, value);
    bump();
  };

  /** v86: "Começar do zero AGORA" — apaga os dados do usuário (sem esperar o
   *  próximo boot). v88: NÃO recria as categorias padrão (o app não cria mais
   *  categorias sozinho). Só executa após CONFIRMAÇÃO. */
  const resetAllNow = async () => {
    setResetting(true);
    try {
      const { resetUserData } = require('../src/db/seed') as typeof import('../src/db/seed');
      await resetUserData(services.db);
      bump();
      showToast('Dados apagados — o app está vazio (só as categorias que você cadastrou)');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setResetting(false);
      setResetConfirmOpen(false);
    }
  };

  /** v10 (Req 1): LIMPAR LANÇAMENTOS E MOVIMENTAÇÕES — zera as movimentações
   *  do banco e MANTÉM intocados os cadastros base (Cartões, Contas, Categorias),
   *  além de despensa e catálogo.
   *  v19 (pedido do usuário): LIMPA TAMBÉM AS NFC-e SALVAS (documentos e itens
   *  guardados no banco, inclusive o vínculo de estoque vindo delas).
   *  v21 (bug 4): só executa após CONFIRMAÇÃO (modal). */
  const clearMovements = async () => {
    setResetting(true);
    try {
      await clearLancamentos(services.db);
      bump();
      showToast('Limpeza concluída — lançamentos, movimentações e NFC-e salvas apagados');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setResetting(false);
      setClearConfirmOpen(false);
    }
  };

  const totalToggles = [showDaily, budgetsOn, savingsOn, ofxOn, despensaOn, mensagensOn, wishlistOn, sincronizarBancoOn, biometricOn].filter(Boolean).length;
  const lastBackup = latestBackupName(backups);

  // Hero verde-escuro do esboço aprovado (mesmo do Catálogo/Cadastro).
  const hero = (
    <View>
      <Text className="text-2xl font-bold text-white">Ajustes</Text>
      <Text className="text-sm text-white/70 mt-0.5">Preferências salvas no aparelho</Text>
    </View>
  );
  return (
    <Screen hero={hero}>
      {/* v90 — PREFERENCIAS reorganizadas em DUAS sub-seções dentro do grupo
          Preferencias:
          · "Atalhos na tela inicial" — o que aparece em AÇÕES RÁPIDAS
            (OFX, Despensa, Notificações do banco, Sincronizar banco).
            Só esses quatro, como na tela inicial.
          · "Tela de Fluxo" — o que aparece como CARD no Fluxo
            (Saldo do dia, Orçamento, Poupança, Programação de Compra).
          A mensagem "As preferências ficam salvas..." saiu (a explicação longa
          e desatualizada da v68 confundia — agora a tela só mostra o que é). */}
      <Group
        icon={ICONS.ajustes}
        title="Preferências"
        summary={`${totalToggles} de 9 opções ativadas`}
      >
        {/* 1) ATALHOS NA TELA INICIAL — seção AÇÕES RÁPIDAS da tela inicial. */}
        <Text className="text-xs font-semibold uppercase tracking-wide text-slate-400">
          Atalhos na tela inicial
        </Text>
        <Text className="text-xs text-slate-500 -mt-1">
          Escolha o que aparece na seção AÇÕES RÁPIDAS da tela inicial:
        </Text>
        {/* v72: o toggle NFC-e SAIU — ler nota é só pelo Novo Lançamento (botão QR).
            v88: o padrão dos atalhos é DESLIGADO (exceto o Sincronizar banco,
            v158, ligado por padrão a pedido do usuário). v90: nesta seção ficam
            só os atalhos que a tela inicial expõe REALMENTE. */}
        <ToggleRow
          label="Importar extrato (OFX)"
          description="Importar o extrato do banco e conciliar por data + valor."
          value={ofxOn}
          onChange={setOfxOnPref}
        />
        <ToggleRow
          label="Despensa"
          description="Estoque de produtos comprados nas NFC-e."
          value={despensaOn}
          onChange={setDespensaOnPref}
        />
        <ToggleRow
          label="Notificações do banco"
          description="Captura as notificações do banco: você decide Lançar ou Excluir."
          value={mensagensOn}
          onChange={setMensagensOnPref}
        />
        <ToggleRow
          label="Sincronizar banco"
          description="Abre a Revisão para classificar os lançamentos novos do banco."
          value={sincronizarBancoOn}
          onChange={setSincronizarBancoOnPref}
        />

        <View className="border-t border-dashed border-slate-100" />

        {/* 2) TELA DE FLUXO — cards que aparecem no topo do Fluxo.
            v90 (MELHORIA): antes essa seção vinha misturada com os atalhos,
            dando a impressão (errada) de que todos os toggles controlavam a
            tela inicial. Agora a separação é clara. */}
        <Text className="text-xs font-semibold uppercase tracking-wide text-slate-400 -mt-0">
          Tela de Fluxo
        </Text>
        <Text className="text-xs text-slate-500 -mt-1">
          Escolha o que aparece como card na tela do Fluxo:
        </Text>
        <ToggleRow
          label="Exibir Saldo do dia"
          description="Mostra o saldo acumulado das contas incluídas no fim de cada dia, dentro de cada agrupamento de datas do Fluxo."
          value={showDaily}
          onChange={setShowDailyPref}
        />
        <ToggleRow
          label="Orçamento"
          description="Mostra o card de orçamento no Fluxo."
          value={budgetsOn}
          onChange={setBudgetsOnPref}
        />
        <ToggleRow
          label="Poupança"
          description="Mostra o card de poupança no Fluxo."
          value={savingsOn}
          onChange={setSavingsOnPref}
        />
        <ToggleRow
          label="Programação de Compra"
          description="Itens para comprar por Prioridade, Necessário e Desejo."
          value={wishlistOn}
          onChange={setWishlistOnPref}
        />

        <View className="border-t border-dashed border-slate-100" />

        {/* 3) SEGURANÇA — bloqueio por digital na abertura do app. */}
        <Text className="text-xs font-semibold uppercase tracking-wide text-slate-400 -mt-0">
          Segurança
        </Text>
        <ToggleRow
          label="Pedir digital para entrar"
          description="O app só abre com a sua digital (ou o PIN do aparelho, se a digital falhar)."
          value={biometricOn}
          onChange={setBiometricOnPref}
        />
      </Group>

      {/* v105 — BANCOS (OPEN FINANCE): sincronização gratuita para 1 usuário
          via Meu Pluggy (até 5 bancos). Configuração e vínculo de contas na
          tela própria; o segredo da Pluggy fica só no Worker. */}
      <Group
        icon="🏦"
        title="Bancos (Open Finance)"
        summary="Sincronizar contas e cartão com o banco"
      >
        <Button label="Conectar bancos" onPress={() => router.push('/bancos-conectar')} />
        <Text className="text-xs text-slate-500">
          Gratuito para você, pela sincronização (até 5 bancos). Os bancos são conectados fora do app; aqui você cola os códigos e liga cada conta ao MyFinance.
        </Text>
      </Group>

      {/* v68/v69 — BACKUP: seta antes, resumo com a quantidade de backups.
          v70 (MELHORIA 2.7): lembrete SUCCINTO e claro abaixo do botão. */}
      <Group
        icon="💾"
        title="Backup"
        summary={backups.length > 0 ? `${backups.length} backup(s) no dispositivo` : 'Nenhum backup ainda'}
      >
        <Button label="Criar Backup agora" onPress={backupNow} />
        <Text className="text-xs text-slate-500">
          Copia todos os dados do app para um arquivo seguro que você pode guardar ou levar para outro aparelho.
        </Text>
        <View className="border-t border-dashed border-slate-100" />
        {/* v139 (item 55): "Restaurar Dados" deixa de ser vermelho — é neutro
            (outline); vermelho é só para ação destrutiva. */}
        <Button label="Restaurar Dados" variant="outline" onPress={restore} />
        <Text className="text-xs text-slate-500">
          A restauração substitui o banco atual: depois de concluir, feche e reabra o app.
        </Text>
        {/* Só o ÚLTIMO backup (pedido do usuário): a lista completa era feia
            e não servia para restaurar — o restaurar usa o seletor de arquivo.
            Os arquivos continuam todos no aparelho; nada é apagado. */}
        {lastBackup ? (
          <View className="gap-0.5 border-t border-dashed border-slate-100 pt-1.5">
            <KeyValue k="Último backup" v={formatBackupName(lastBackup)} bold />
            <Text className="text-xs text-slate-400">{backups.length} backup(s) guardados no dispositivo</Text>
          </View>
        ) : null}
      </Group>

      {/* v68/v69 — DADOS: limpeza com confirmação.
          v70 (MELHORIA 2.8): texto em LINGUAGEM DE USUÁRIO, claro e sucinto. */}
      <Group
        icon="🗂️"
        title="Dados"
        summary="Limpeza da base · limpar lançamentos · começar do zero"
      >
        {/* v201.1 TEMPORÁRIO: manutenção pontual da base (remover depois). */}
        <Button label="🧹 Limpeza da base" variant="outline" onPress={openCleanup} loading={cleaning} />
        <Text className="text-xs text-slate-500">
          Remove só o lixo acumulado (páginas das notas guardadas, movimentos anulados, categorias nunca usadas) e repara itens de nota. Mostra a prévia antes e faz backup automático. Seus lançamentos, contas e produtos não são tocados.
        </Text>

        <Button label={`${ICONS.excluir} Limpar lançamento e movimentações`} variant="outline" onPress={() => setClearConfirmOpen(true)} loading={resetting} />
        <Text className="text-xs text-slate-500">
          Apaga TODOS os lançamentos e movimentações (inclusive as NFC-e salvas). Cartões, Contas e Categorias continuam guardados. Não dá para desfazer — crie um backup antes.
        </Text>

        {/* v86: "começar do zero" virou BOTÃO — antes o app apagava tudo sozinho
            em toda abertura e não guardava histórico nenhum.
            v88: o toggle "a cada abertura" foi REMOVIDO (confuso); os dados
            NUNCA são apagados sozinhos — só pelo botão abaixo. */}
        <Button
          label="🗑️ Começar do zero agora"
          variant="danger"
          onPress={() => setResetConfirmOpen(true)}
          loading={resetting}
        />
        <Text className="text-xs text-slate-500">
          Apaga TUDO na hora (lançamentos, contas, cartões, NFC-e, despensa). As categorias que você cadastrou continuam — o app não cria categoria nenhuma sozinho. Não dá para desfazer.
        </Text>
      </Group>

      {/* v139 (item 56): "Backup criado" — Guardar (fica no aparelho) ou
          Compartilhar. */}
      <ConfirmDialog
        visible={backupCreatedOpen}
        title="Backup criado"
        message="O backup já está salvo no aparelho. Guarde-o aqui ou compartilhe para levar para outro lugar."
        buttons={[
          { label: 'Guardar', color: 'gray', onPress: () => setBackupCreatedOpen(false) },
          { label: 'Compartilhar', color: 'green', onPress: shareCreatedBackup },
        ]}
        onClose={() => setBackupCreatedOpen(false)}
        hint={null}
      />

      {/* v201.1 TEMPORÁRIO: prévia da limpeza da base */}
      <ConfirmDialog
        visible={cleanupConfirmOpen}
        title="Limpeza da base"
        message={
          cleanupPreview
            ? `Vai limpar:\n${cleanupReportText(cleanupPreview)}\n\nUm backup automático é criado antes. Seus lançamentos, contas e produtos não são tocados.`
            : ''
        }
        buttons={[
          { label: 'Limpar', color: 'green', onPress: runCleanup },
          { label: 'Cancelar', color: 'gray', onPress: () => setCleanupConfirmOpen(false) },
        ]}
        onClose={() => setCleanupConfirmOpen(false)}
      />

      {/* v201.1 TEMPORÁRIO: relatório da limpeza da base */}
      <ConfirmDialog
        visible={cleanupResultOpen}
        title="Base limpa"
        message={
          cleanupResult
            ? `Saiu da base:\n${cleanupReportText(cleanupResult)}\n\nO backup de antes da limpeza ficou guardado no aparelho.`
            : ''
        }
        buttons={[{ label: 'Entendi', color: 'green', onPress: () => setCleanupResultOpen(false) }]}
        onClose={() => setCleanupResultOpen(false)}
        hint={null}
      />

      {/* v21 (bug 4): confirmação da limpeza total */}
      <ConfirmDialog
        visible={clearConfirmOpen}
        title="Limpar lançamentos e movimentações?"
        message="TUDO será apagado de vez: transações, faturas, pagamentos, parcelas, recorrências, OFX e as NFC-e salvas. Cartões, Contas e Categorias permanecem. Recomendado: crie um backup antes."
        buttons={[
          { label: 'Limpar tudo', color: 'red', onPress: clearMovements },
          { label: 'Cancelar', color: 'gray', onPress: () => setClearConfirmOpen(false) },
        ]}
        onClose={() => setClearConfirmOpen(false)}
      />

      {/* v86: confirmação do "Começar do zero agora" */}
      <ConfirmDialog
        visible={resetConfirmOpen}
        title="Começar do zero agora?"
        message="TUDO será apagado de vez: lançamentos, contas, cartões, NFC-e, despensa e produtos. As categorias que você cadastrou continuam — o app não cria categoria nenhuma sozinho. Recomendado: crie um backup antes."
        buttons={[
          { label: 'Apagar tudo', color: 'red', onPress: resetAllNow },
          { label: 'Cancelar', color: 'gray', onPress: () => setResetConfirmOpen(false) },
        ]}
        onClose={() => setResetConfirmOpen(false)}
      />

      {/* v69 — SOBRE: SEMPRE ABERTO, SEM SETA */}
      <AboutBlock>
        {/* Opção A sem o logo (escolhida pelo usuário): nome centralizado e
            versão em pílula verde. */}
        <View className="items-center py-2">
          <Text className="text-xl font-extrabold text-slate-900">MyFinance</Text>
          <View className="bg-emerald-100 rounded-full px-3 py-1 mt-2">
            <Text className="text-sm font-bold text-emerald-800">Versão {APP_VERSION}</Text>
          </View>
        </View>
      </AboutBlock>
    </Screen>
  );
}
