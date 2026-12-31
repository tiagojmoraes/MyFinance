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
import { View, Text, Pressable, Switch, TextInput } from 'react-native';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import * as LocalAuthentication from 'expo-local-authentication';
import { router } from 'expo-router';
import { Screen, Button, KeyValue } from '../../src/components/ui';
import { Feather, Ionicons, MaterialCommunityIcons } from '../../src/components/icons';
import { ConfirmDialog } from '../../src/components/ConfirmDialog';
import { useDataEffect, useServices } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { showToast } from '../../lib/toast';
import { SETTING_KEYS } from '../../src/services/SettingsService';
import { spFileStamp } from '../../src/lib/dates';
import {
  getDriveBackupState,
  connectDriveBackup,
  runDriveBackup,
  restoreDriveBackup,
  getDriveProgress,
  subscribeDriveProgress,
  type DriveBackupState,
  type DriveProgress,
} from '../../src/lib/driveBackup';

/** v39.2: versão 100% DINÂMICA — número e etiqueta derivados SEMPRE do app.json
 *  (expo-constants). Subiu a versão no app.json? O SOBRE acompanha sozinho,
 *  sem tocar em nada aqui. */
const APP_VERSION = Constants.expoConfig?.version ?? '—';

/** v139 (item 56): nome do arquivo de backup
 *  ("myfinance-backup-2026-12-26T22-53-45-03.db") vira data legível
 *  ("26/12 às 22:53"); fora do padrão, mostra o nome cru.
 *  Também formata "pre-restore-..." (mesmo carimbo de data).
 *  Carimbo novo já nasce na hora de São Paulo, com sufixo -03;
 *  backup antigo, sem sufixo, era UTC e é convertido pra SP. */
function formatBackupName(name: string): string {
  const m = name.match(/^(?:myfinance-backup|pre-restore)-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})(-03)?\.db$/);
  if (!m) return name;
  if (m[7]) return `${m[3]}/${m[2]} às ${m[4]}:${m[5]}`;
  const when = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(when);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('day')}/${get('month')} às ${get('hour')}:${get('minute')}`;
}

/** Último backup pela DATA do nome do arquivo — não pela posição na lista:
 *  `listBackups` ordena por nome, e "pre-restore-..." vem antes de
 *  "myfinance-backup-..." por ordem alfabética. */
function latestBackupName(backups: string[]): string | null {
  let best: string | null = null;
  let bestWhen = -Infinity;
  for (const b of backups) {
    // Só o backup regular: pre-restore é rede de segurança, não é a cópia
    // que ele compartilha/confere como última. Compara pelo instante:
    // nome novo é hora de São Paulo (-03), antigo sem sufixo é UTC —
    // ordenar pelo texto cru colocaria o antigo 3h na frente.
    const m = b.match(/^myfinance-backup-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})(-03)?\.db$/);
    if (!m) continue;
    const when = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
      + (m[7] ? 3 * 3600 * 1000 : 0);
    if (when > bestWhen) { bestWhen = when; best = b; }
  }
  return best;
}

/** Compartilhar backup (2026-12-31, Tiago): o chat não aceita .db e ele
 *  renomeava na mão. A cópia compartilhada sai .zip (conteúdo continua o
 *  banco SQLite, sem compactar); o backup guardado no aparelho segue .db,
 *  um só. A cópia mora no cache, fora da pasta de backups, e restaurar
 *  aceita o .zip de volta porque a validação é pelo conteúdo. */
async function shareBackupZip(dbPath: string): Promise<void> {
  const name = dbPath.split('/').pop() ?? 'myfinance-backup.db';
  const zipPath = `${FileSystem.cacheDirectory}${name.replace(/\.db$/, '.zip')}`;
  await FileSystem.deleteAsync(zipPath, { idempotent: true });
  await FileSystem.copyAsync({ from: dbPath, to: zipPath });
  await Sharing.shareAsync(zipPath, { mimeType: 'application/zip', dialogTitle: 'Backup do MyFinance' });
}

/** Ajustes "melhor 3" aprovado por Tiago em 2026-12-24 (a opção 3 de
 *  cabeçalho bege ficou feia no aparelho): card branco por grupo, areia só
 *  no quadradinho do ícone de linha e na pílula da quantidade à direita
 *  ("9 de 10", versão) — sem faixa bege, sem pontilhada âmbar e sem
 *  selo sobre o ícone. Recolher/expandir igual ao de antes. */
function Group({ icon, title, summary, pill, children }: {
  icon: React.ReactNode;
  title: string;
  summary?: string;
  /** Quantidade/versão na pílula areia à direita, sem repetir no resumo. */
  pill?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <View
      className="mt-3 bg-white border rounded-[18px] overflow-hidden"
      style={{ borderColor: '#E7E0CF' }}
    >
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} ${title}`}
        accessibilityState={{ expanded: open }}
        className="flex-row items-center gap-[11px] px-[14px] py-[13px] active:opacity-70"
      >
        <View
          className="w-10 h-10 rounded-[13px] items-center justify-center"
          style={{ backgroundColor: '#F7ECD4' }}
        >
          {icon}
        </View>
        <View className="flex-1 min-w-0">
          <Text className="text-[15px] font-bold text-slate-900">{title}</Text>
          {summary ? (
            <Text className="text-xs font-semibold text-slate-500 mt-px" numberOfLines={1}>{summary}</Text>
          ) : null}
        </View>
        {pill ? (
          <View className="rounded-full px-[9px] py-1" style={{ backgroundColor: '#F7ECD4' }}>
            <Text className="text-[11.5px] font-extrabold" style={{ color: '#92600A' }}>{pill}</Text>
          </View>
        ) : null}
      </Pressable>
      {open ? (
        <View
          className="px-[14px] pb-[13px] border-t"
          style={{ borderColor: '#EEF2F6' }}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}

/** Título de seção dentro de Preferências (print aprovado: areia, caixa
 *  alta pequena). */
function SectionTitle({ children }: { children: string }) {
  return (
    <Text
      className="text-[10.5px] font-extrabold uppercase mt-3"
      style={{ color: '#A07C3A', letterSpacing: 0.8 }}
    >
      {children}
    </Text>
  );
}

/** Linha de preferência do print aprovado: nome em negrito, interruptor à
 *  direita e divisória fina embaixo (a última da seção fica sem). */
function PrefToggle({ label, description, value, onChange, last = false }: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  last?: boolean;
}) {
  return (
    <View className={`flex-row items-center justify-between gap-3 py-2 ${last ? '' : 'border-b border-slate-100'}`}>
      <View className="flex-1">
        <Text className="text-[13.5px] font-semibold text-slate-800">{label}</Text>
        {description ? <Text className="text-xs text-slate-500 leading-4 mt-0.5">{description}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: '#cbd5e1', true: '#059669' }}
        thumbColor="#ffffff"
        accessibilityLabel={label}
      />
    </View>
  );
}

export default function AjustesScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const bumpHomePrefs = useAppStore((s) => s.bumpHomePrefs);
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
  const [relatoriosOn, setRelatoriosOn] = React.useState(true);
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
  /** Backup automático Google Drive (2026-12-25): estado + senha da cópia. */
  const [driveState, setDriveState] = React.useState<DriveBackupState | null>(null);
  const [drivePassword, setDrivePassword] = React.useState('');
  const [driveAction, setDriveAction] = React.useState<
    'connect' | 'copy' | 'restore' | null
  >(null);
  /** Andamento da cópia (manual ou automática): etapa + % + segundos no
   *  botão, nunca spinner sem número (pedido dele em 2026-12-26). */
  const [driveProgress, setDriveProgress] = React.useState<DriveProgress | null>(
    () => getDriveProgress()
  );
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  /** Card Backup enxuto (2026-12-26): frente só estado + restaurar da
   *  nuvem; manual/compartilhar/JSON moram em Opções avançadas recolhido,
   *  e o campo de senha só aparece ao restaurar (ou ao conectar). */
  const [backupAdvancedOpen, setBackupAdvancedOpen] = React.useState(false);
  const [restoreOpen, setRestoreOpen] = React.useState(false);

  React.useEffect(
    () =>
      subscribeDriveProgress((p) => {
        setDriveProgress(p);
        // Terminou (100% ou erro): carimbo/erro da linha de estado atualiza
        // e a lista local recarrega, para as duas datas ficarem frescas.
        if (!p || p.percent === 100) {
          void getDriveBackupState()
            .then(setDriveState)
            .catch(() => {});
          bump();
        }
      }),
    []
  );

  React.useEffect(() => {
    if (!driveProgress || driveProgress.percent === 100) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [driveProgress]);

  const load = React.useCallback(async () => {
    const backupSvc = makeBackupService(services);
    const [row, backups, showDaily, budgetsOn, savingsOn, ofxOn, despensaOn, relatoriosOn, mensagensOn, wishlistOn, sincronizarBancoOn, biometricOn] =
      await Promise.all([
        services.panel.schemaVersion(),
        backupSvc.listBackups(),
        services.settings.getBool(SETTING_KEYS.fluxoSaldoPorDia, false),
        services.settings.getBool(SETTING_KEYS.budgetsAtivado, false),
        services.settings.getBool(SETTING_KEYS.poupancaAtivado, false),
        services.settings.getBool(SETTING_KEYS.ofxNaHome, false),
        services.settings.getBool(SETTING_KEYS.despensaNaHome, false),
        services.settings.getBool(SETTING_KEYS.relatoriosNaHome, true),
        services.settings.getBool(SETTING_KEYS.mensagensNaHome, false),
        services.settings.getBool(SETTING_KEYS.wishlistNaHome, false),
        services.settings.getBool(SETTING_KEYS.sincronizarBancoNaHome, true),
        services.settings.getBool(SETTING_KEYS.biometricLock, true),
      ]);
    setSchemaVersion(row);
    setBackups(backups);
    setShowDaily(showDaily);
    setBudgetsOn(budgetsOn);
    setSavingsOn(savingsOn);
    setOfxOn(ofxOn);
    setDespensaOn(despensaOn);
    setRelatoriosOn(relatoriosOn);
    setMensagensOn(mensagensOn);
    setWishlistOn(wishlistOn);
    setSincronizarBancoOn(sincronizarBancoOn);
    setBiometricOn(biometricOn);
    setDriveState(await getDriveBackupState().catch(() => null));
  }, [services]);

  useDataEffect(load);

  const makeBackupService = (svc: typeof services) =>
    svc.makeBackup({
      databasePath: `${FileSystem.documentDirectory}SQLite/myfinance.db`,
      backupsDir: `${FileSystem.documentDirectory}backups/`,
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
      writeFile: async (p, content) => {
        await FileSystem.writeAsStringAsync(p, content);
      },
      deleteFile: async (p) => {
        await FileSystem.deleteAsync(p, { idempotent: true });
      },
      // Validação do arquivo de restauração: método do driver (makeBackup).
    });

  /** v139 (item 56): criar o backup mostra "Backup criado" com as opções
   *  Guardar (fica no aparelho) e Compartilhar — antes abria o compartilhar
   *  sozinho, sem dizer que o backup foi criado. Sem compartilhar no
   *  aparelho, só avisa que foi criado. */
  const backupNow = async () => {
    try {
      const backupSvc = makeBackupService(services);
      const path = await backupSvc.createBackup();
      bump(); // recarrega pelo useDataEffect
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
      await shareBackupZip(createdBackupPath);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** Estrutura 2026-12-25: backup fora do aparelho sem integração nova —
   *  compartilhar o último backup pelo Android (Drive, OneDrive etc.) e
   *  exportação legível completa em JSON, também pelo compartilhar. */
  const shareLastBackup = async () => {
    // Relê a pasta na hora: compartilhar tem que pegar o backup manual
    // mais novo do aparelho, não o que a tela carregou antes.
    const fresh = await makeBackupService(services).listBackups().catch(() => backups);
    setBackups(fresh);
    const last = latestBackupName(fresh);
    if (!last) return;
    try {
      await shareBackupZip(`${FileSystem.documentDirectory}backups/${last}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** Dados crus da sincronização (2026-12-27, Tiago): o botão que era
   *  "dados legíveis" agora exporta o retorno da API como veio, para a
   *  regra de data ser auditada no cru. Sem sincronização com rede depois
   *  da atualização, ainda não há cru guardado. */
  const exportRawSync = async () => {
    try {
      const content = await services.pluggy.getLastRawSyncJson();
      if (!content) {
        showToast(
          'Ainda não há dados crus guardados — sincronize o banco ou abra o app amanhã e exporte de novo',
          'err'
        );
        return;
      }
      const path = `${FileSystem.documentDirectory}myfinance-sincronizacao-crua-${spFileStamp()}.json`;
      await FileSystem.writeAsStringAsync(path, content);
      await Sharing.shareAsync(path, {
        mimeType: 'application/json',
        dialogTitle: 'Dados crus da sincronização',
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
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

  /** Backup automático: conectar = conta Google + senha da cópia; a
   *  primeira cópia já sobe para provar. Restaurar pede digital antes,
   *  conta Google e senha (segurança em camadas, pedido dele). */
  const refreshDriveState = async () =>
    setDriveState(await getDriveBackupState().catch(() => null));

  const connectDrive = async () => {
    setDriveAction('connect');
    try {
      const res = await connectDriveBackup(services, drivePassword);
      if (res.ok) {
        setDrivePassword('');
        showToast('Cópia automática ligada — primeira cópia no Google Drive ✓');
      } else {
        showToast(res.error ?? 'Não foi possível ligar a cópia automática', 'err');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setDriveAction(null);
      void refreshDriveState();
    }
  };

  const driveCopyNow = async () => {
    setDriveAction('copy');
    try {
      const res = await runDriveBackup(services, { force: true, interactive: true });
      showToast(
        res.ok ? 'Cópia enviada ao Google Drive ✓' : res.error ?? 'Cópia não enviada',
        res.ok ? undefined : 'err'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setDriveAction(null);
      void refreshDriveState();
    }
  };

  const restoreDrive = async () => {
    if (!(await confirmWithFingerprint('Confirme sua digital para restaurar da nuvem'))) return;
    setDriveAction('restore');
    try {
      const res = await restoreDriveBackup(services, drivePassword || undefined);
      if (res.ok) {
        setDrivePassword('');
        setRestoreOpen(false);
        showToast('Restauração concluída — feche e reabra o app (banco anterior guardado)');
      } else {
        showToast(res.error ?? 'Não foi possível restaurar da nuvem', 'err');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setDriveAction(null);
      void refreshDriveState();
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
    bumpHomePrefs();
  };
  const setDespensaOnPref = async (value: boolean) => {
    setDespensaOn(value);
    await services.settings.setBool(SETTING_KEYS.despensaNaHome, value);
    bumpHomePrefs();
  };
  const setRelatoriosOnPref = async (value: boolean) => {
    setRelatoriosOn(value);
    await services.settings.setBool(SETTING_KEYS.relatoriosNaHome, value);
    bumpHomePrefs();
  };
  /** v69: grava os novos atalhos da tela inicial. */
  const setMensagensOnPref = async (value: boolean) => {
    setMensagensOn(value);
    await services.settings.setBool(SETTING_KEYS.mensagensNaHome, value);
    bumpHomePrefs();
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
    bumpHomePrefs();
  };
  /** v201.1: grava o bloqueio por digital (persistido no banco). */
  const setBiometricOnPref = async (value: boolean) => {
    setBiometricOn(value);
    await services.settings.setBool(SETTING_KEYS.biometricLock, value);
  };

  /** 2026-12-24 (Tiago): excluir tudo e limpar lançamentos exigem digital
   *  (ou PIN do aparelho) DEPOIS da confirmação — sem confirmar, nada apaga.
   *  Sem trava no aparelho, bloqueia e avisa em vez de apagar direto. */
  const confirmWithFingerprint = async (promptMessage: string): Promise<boolean> => {
    try {
      const res = await LocalAuthentication.authenticateAsync({
        promptMessage,
        fallbackLabel: 'Usar PIN do aparelho',
        cancelLabel: 'Cancelar',
        disableDeviceFallback: false,
      });
      if (!res.success) showToast('Digital não confirmada — nada foi apagado', 'err');
      return res.success;
    } catch {
      showToast('Não foi possível pedir a digital — nada foi apagado', 'err');
      return false;
    }
  };

  /** v86: "Começar do zero AGORA" — apaga os dados do usuário (sem esperar o
   *  próximo boot). v88: NÃO recria as categorias padrão (o app não cria mais
   *  categorias sozinho). Só executa após CONFIRMAÇÃO. */
  const resetAllNow = async () => {
    if (!(await confirmWithFingerprint('Confirme sua digital para apagar tudo'))) {
      setResetConfirmOpen(false);
      return;
    }
    setResetting(true);
    try {
      const { resetUserData } = require('../../src/db/seed') as typeof import('../../src/db/seed');
      await services.data.resetUserData();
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
    if (!(await confirmWithFingerprint('Confirme sua digital para limpar os lançamentos'))) {
      setClearConfirmOpen(false);
      return;
    }
    setResetting(true);
    try {
      await services.data.clearLancamentos();
      bump();
      showToast('Limpeza concluída — lançamentos, movimentações e NFC-e salvas apagados');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setResetting(false);
      setClearConfirmOpen(false);
    }
  };

  const totalToggles = [showDaily, budgetsOn, savingsOn, ofxOn, despensaOn, relatoriosOn, mensagensOn, wishlistOn, sincronizarBancoOn, biometricOn].filter(Boolean).length;
  const lastBackup = latestBackupName(backups);
  /** Última cópia em cada lugar, separadas (2026-12-26, Tiago): aparelho
   *  e nuvem têm carimbo próprio, para ele saber qual foi a última vez. */
  const cloudLabel = driveState?.lastOkIso
    ? new Date(driveState.lastOkIso).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  /** Rótulo do botão da cópia durante o envio: etapa, % e segundos
   *  correndo — prova de que está acontecendo, sem spinner mudo. */
  const driveProgressLabel = driveProgress
    ? driveProgress.percent === 100
      ? `${driveProgress.label} 100%`
      : `${driveProgress.label}… ${driveProgress.percent}% · ${Math.max(0, Math.floor((nowMs - driveProgress.startedAt) / 1000))}s`
    : null;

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
        icon={<Feather name="settings" size={21} color="#92600A" />}
        title="Preferências"
        pill={`${totalToggles} de 10`}
        summary="Atalhos, Fluxo e segurança"
      >
        <SectionTitle>Atalhos na tela inicial</SectionTitle>
        <PrefToggle label="Importar extrato (OFX)" value={ofxOn} onChange={setOfxOnPref} />
        <PrefToggle label="Despensa" value={despensaOn} onChange={setDespensaOnPref} />
        <PrefToggle label="Relatórios" value={relatoriosOn} onChange={setRelatoriosOnPref} />
        <PrefToggle label="Notificações do banco" value={mensagensOn} onChange={setMensagensOnPref} />
        <PrefToggle label="Sincronizar banco" value={sincronizarBancoOn} onChange={setSincronizarBancoOnPref} last />

        <SectionTitle>Tela de Fluxo</SectionTitle>
        <PrefToggle label="Exibir Saldo do dia" value={showDaily} onChange={setShowDailyPref} />
        <PrefToggle label="Orçamento" value={budgetsOn} onChange={setBudgetsOnPref} />
        <PrefToggle label="Poupança" value={savingsOn} onChange={setSavingsOnPref} />
        <PrefToggle label="Programação de Compra" value={wishlistOn} onChange={setWishlistOnPref} last />

        <SectionTitle>Segurança</SectionTitle>
        <PrefToggle
          label="Pedir digital para entrar"
          description="Digital ou PIN do aparelho"
          value={biometricOn}
          onChange={setBiometricOnPref}
          last
        />
      </Group>

      {/* v105 — BANCOS (OPEN FINANCE): sincronização gratuita para 1 usuário
          via Meu Pluggy (até 5 bancos). Configuração e vínculo de contas na
          tela própria; o segredo da Pluggy fica só no Worker. */}
      <Group
        icon={<MaterialCommunityIcons name="bank" size={21} color="#92600A" />}
        title="Bancos (Open Finance)"
        summary="Sincronizar contas e cartão"
      >
        <View className="mt-3">
          <Button label="Conectar bancos" onPress={() => router.push('/bancos-conectar')} />
        </View>
        <Text className="text-[11.5px] text-slate-500 leading-4 mt-[9px]">
          Sincronização gratuita, até 5 bancos. Aqui você liga cada conta ao MyFinance.
        </Text>
      </Group>

      {/* BACKUP enxuto (2026-12-26, Tiago): uma rotina só — a cópia
          automática criptografada sobe sozinha e o JSON legível vai na
          mesma rotina (mensal, também criptografado). Frente do card:
          estado com carimbo/andamento + Restaurar da nuvem. Manual,
          compartilhar, exportar e fazer cópia agora moram em Opções
          avançadas recolhido; senha só aparece ao restaurar/conectar.
          Nenhuma função apagada, só aglutinada. */}
      <Group
        icon={<Feather name="download" size={21} color="#92600A" />}
        title="Backup"
        summary={
          lastBackup || cloudLabel
            ? `Aparelho ${lastBackup ? formatBackupName(lastBackup).replace(' às ', ' ') : '—'} · Nuvem ${cloudLabel?.replace(', ', ' ') ?? '—'}`
            : 'Nenhum backup ainda'
        }
      >
        <Text className="text-[12.5px] font-semibold text-slate-700 mt-3">
          {driveProgressLabel ??
            (driveState?.connected
              ? driveState.lastOkIso
                ? `No Google Drive: ${cloudLabel} ✓`
                : 'Cópia automática ligada — primeira cópia pendente'
              : driveState && !driveState.nativeAvailable
                ? 'Cópia automática: aguardando a APK nova'
                : 'Cópia automática: não ligada')}
        </Text>
        <Text className="text-[12.5px] font-semibold text-slate-700 mt-1">
          {lastBackup
            ? `No aparelho: ${formatBackupName(lastBackup)} ✓`
            : 'No aparelho: nenhuma cópia ainda'}
        </Text>
        {driveState?.lastError && !driveProgress ? (
          <Text className="text-[11.5px] leading-4 mt-1" style={{ color: '#92600A' }}>
            Última tentativa: {driveState.lastError}
          </Text>
        ) : null}
        {!driveState?.connected ? (
          <>
            <Text className="text-[12.5px] text-slate-600 leading-[18px] mt-2">
              Cópia automática no seu Google Drive, criptografada com a sua
              senha. Restaurar pede digital, conta Google e senha.
            </Text>
            <TextInput
              className="border border-slate-200 rounded-xl px-3 py-2.5 mt-3 text-slate-900"
              value={drivePassword}
              onChangeText={setDrivePassword}
              placeholder="Crie a senha da cópia"
              placeholderTextColor="#94a3b8"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Senha da cópia automática"
            />
            <View className="mt-[9px]">
              <Button
                label={driveProgressLabel ?? 'Conectar Google Drive'}
                onPress={connectDrive}
                busy={driveAction !== null || driveProgress !== null}
              />
            </View>
          </>
        ) : null}
        <View className="mt-[9px]">
          <Button
            label={restoreOpen ? 'Cancelar restauração' : 'Restaurar da nuvem'}
            variant="outline"
            onPress={() => setRestoreOpen((v) => !v)}
            busy={driveAction === 'restore' || driveProgress !== null}
          />
        </View>
        {restoreOpen ? (
          <>
            <TextInput
              className="border border-slate-200 rounded-xl px-3 py-2.5 mt-3 text-slate-900"
              value={drivePassword}
              onChangeText={setDrivePassword}
              placeholder="Senha da cópia (aparelho novo)"
              placeholderTextColor="#94a3b8"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Senha da cópia automática"
            />
            <View className="mt-[9px]">
              <Button
                label={driveAction === 'restore' ? 'Restaurando…' : 'Confirmar restauração'}
                onPress={restoreDrive}
                busy={driveAction !== null || driveProgress !== null}
              />
            </View>
          </>
        ) : null}
        {/* Aparelho é manual (2026-12-26, Tiago): automática cuida da
            nuvem na primeira abertura do dia; quando ele quiser uma no
            aparelho, gera aqui e compartilha — um só, novo apaga anterior. */}
        <View className="flex-row gap-[9px] mt-[9px]">
          <View className="flex-1">
            <Button label="Gerar no aparelho" variant="outline" onPress={backupNow} />
          </View>
          {lastBackup ? (
            <View className="flex-1">
              <Button label="Compartilhar" variant="outline" onPress={shareLastBackup} />
            </View>
          ) : null}
        </View>
        <View className="mt-[9px]">
          <Button
            label={backupAdvancedOpen ? 'Fechar opções avançadas' : 'Opções avançadas'}
            variant="ghost"
            onPress={() => setBackupAdvancedOpen((v) => !v)}
          />
        </View>
        {backupAdvancedOpen ? (
          <View className="gap-[9px] mt-[9px]">
            {driveState?.connected ? (
              <Button
                label={driveProgressLabel ?? 'Fazer cópia na nuvem agora'}
                variant="outline"
                onPress={driveCopyNow}
                busy={driveAction !== null || driveProgress !== null}
              />
            ) : null}
            <Button label="Restaurar de arquivo" variant="outline" onPress={restore} />
            <Button label="Exportar dados crus da sincronização (JSON)" variant="outline" onPress={exportRawSync} />
            <Text className="text-[11.5px] text-slate-500 leading-4">
              Automática só na nuvem, na primeira abertura do dia. No
              aparelho é manual: um backup só, gerar um novo apaga o
              anterior. Restaurar troca os dados atuais; depois, feche e
              reabra o app.
            </Text>
          </View>
        ) : null}
      </Group>

      {/* v68/v69 — DADOS: limpeza com confirmação.
          v70 (MELHORIA 2.8): texto em LINGUAGEM DE USUÁRIO, claro e sucinto. */}
      <Group
        icon={<Ionicons name="folder-outline" size={21} color="#92600A" />}
        title="Dados"
        summary="Limpar lançamentos · começar do zero"
      >
        {/* 2026-12-24 (Tiago): os dois botões lado a lado quebravam o texto
            e ficavam desiguais — empilhados, largura cheia, uma linha só. */}
        <View className="gap-[9px] mt-3">
          <Button label="Limpar lançamentos" variant="outline" onPress={() => setClearConfirmOpen(true)} loading={resetting} />
          <Button
            label="Começar do zero"
            variant="outline"
            outlineClass="bg-white border border-red-200"
            outlineTextClass="text-red-700"
            onPress={() => setResetConfirmOpen(true)}
            loading={resetting}
          />
        </View>
        <Text className="text-[11.5px] text-slate-500 leading-4 mt-[9px]">
          Não dá para desfazer — crie um backup antes.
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

      {/* v21 (bug 4): confirmação da limpeza total */}
      <ConfirmDialog
        visible={clearConfirmOpen}
        title="Limpar lançamentos e movimentações?"
        message="TUDO será apagado de vez: transações, faturas, pagamentos, parcelas, recorrências, OFX e as NFC-e salvas. Cartões, Contas e Categorias permanecem. Recomendado: crie um backup antes. Será pedida sua digital."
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
        message="TUDO será apagado de vez: lançamentos, contas, cartões, NFC-e, despensa e produtos. As categorias que você cadastrou continuam — o app não cria categoria nenhuma sozinho. Recomendado: crie um backup antes. Será pedida sua digital."
        buttons={[
          { label: 'Apagar tudo', color: 'red', onPress: resetAllNow },
          { label: 'Cancelar', color: 'gray', onPress: () => setResetConfirmOpen(false) },
        ]}
        onClose={() => setResetConfirmOpen(false)}
      />

      <Group
        icon={<Feather name="info" size={21} color="#92600A" />}
        title="Sobre"
        summary="MyFinance"
        pill={APP_VERSION}
      >
        <View className="mt-3">
          <KeyValue k="Versão do banco de dados" v={schemaVersion != null ? String(schemaVersion) : '—'} />
        </View>
      </Group>
    </Screen>
  );
}
