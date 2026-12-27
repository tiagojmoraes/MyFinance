/**
 * Backup automático no Google Drive (2026-12-25, autorizado por Tiago).
 *
 * Segurança em camadas, como ele pediu (double check):
 *  1) digital/PIN do app para abrir (BiometricLock, já existia);
 *  2) conta Google autorizada no Android (AuthorizationClient, escopo
 *     drive.appdata — só a pasta oculta do app);
 *  3) senha da cópia: o arquivo sobe criptografado do aparelho
 *     (AES-256-GCM, chave da senha) — o Drive só guarda embaralhado.
 * Restaurar exige as três: digital na tela, conta Google e senha.
 *
 * Gatilho: primeira abertura do dia depois da digital, ou banco alterado
 * desde a última cópia. Falha nunca trava a abertura nem apaga dado:
 * registra o erro para a linha de estado e tenta na próxima abertura.
 * Sem o módulo nativo (APK atual), tudo degrada para "indisponível" e o
 * backup manual continua valendo.
 */

import * as FileSystem from 'expo-file-system/legacy';
import type { Services } from '../services';
import { todaySP } from './dates';
import {
  DriveBackupService,
  encryptBytesAsync,
  utf8ToBytes,
  monthlyJsonName,
  DRIVE_JSON_PREFIX,
} from '../services/DriveBackupService';

const KEY_PASSWORD = 'drive_backup_password';
const KEY_CONNECTED = 'drive_backup_connected';
const KEY_LAST_OK = 'drive_backup_last_ok';
const KEY_LAST_ERROR = 'drive_backup_last_error';

type SecureStoreLike = {
  getItemAsync: (k: string) => Promise<string | null>;
  setItemAsync: (k: string, v: string) => Promise<void>;
  deleteItemAsync: (k: string) => Promise<void>;
};

function secureStore(): SecureStoreLike {
  return require('expo-secure-store') as SecureStoreLike;
}

type NativeAuth = {
  isAvailable: () => boolean;
  authorize: (interactive: boolean) => Promise<
    | { status: 'granted'; accessToken: string }
    | { status: 'needsConsent' }
    | { status: 'unavailable'; message?: string }
  >;
  revoke: () => Promise<boolean>;
};

type AuthResult = Awaited<ReturnType<NativeAuth['authorize']>>;

/**
 * A autorização nativa é o único passo sem prazo próprio: se o Play
 * Services não responder (nem tela de consentimento, nem erro), a
 * promise nunca resolve e os botões do card ficam girando para sempre
 * (visto no aparelho em 2026-12-26). Prazo aqui garante desfecho com
 * mensagem, em qualquer aparelho/APK — o nativo também tem prazo e
 * limpa a autorização pendente para a nova tentativa não travar.
 */
async function authorizeWithTimeout(
  auth: NativeAuth,
  interactive: boolean
): Promise<AuthResult> {
  const timeoutMs = interactive ? 100_000 : 25_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      auth.authorize(interactive),
      new Promise<AuthResult>((resolve) => {
        timer = setTimeout(
          () =>
            resolve({
              status: 'unavailable',
              message:
                'O Google não respondeu à autorização. Feche e reabra o app e tente de novo.',
            }),
          timeoutMs
        );
      }),
    ]);
  } catch (err) {
    return {
      status: 'unavailable',
      message: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

let nativeCache: NativeAuth | null | undefined;
function nativeAuth(): NativeAuth | null {
  if (nativeCache !== undefined) return nativeCache;
  try {
    const { requireNativeModule } = require('expo-modules-core');
    nativeCache = requireNativeModule('GoogleDriveAuth') as NativeAuth;
  } catch {
    nativeCache = null; // APK sem o módulo: backup manual segue valendo
  }
  return nativeCache;
}

export interface DriveBackupState {
  nativeAvailable: boolean;
  connected: boolean;
  lastOkIso: string | null;
  lastError: string | null;
}

export async function getDriveBackupState(): Promise<DriveBackupState> {
  const store = secureStore();
  const [connected, lastOk, lastError] = await Promise.all([
    store.getItemAsync(KEY_CONNECTED),
    store.getItemAsync(KEY_LAST_OK),
    store.getItemAsync(KEY_LAST_ERROR),
  ]);
  return {
    nativeAvailable: !!nativeAuth()?.isAvailable(),
    connected: connected === '1',
    lastOkIso: lastOk,
    lastError,
  };
}

function backupsDir(): string {
  return `${FileSystem.documentDirectory}backups/`;
}

function localBackup(services: Services) {
  return services.makeBackup({
    databasePath: `${FileSystem.documentDirectory}SQLite/myfinance.db`,
    backupsDir: backupsDir(),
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
  });
}

function driveService(): DriveBackupService {
  return new DriveBackupService({
    getAccessToken: async (interactive) => {
      const auth = nativeAuth();
      if (!auth) return null;
      const res = await authorizeWithTimeout(auth, interactive);
      return res.status === 'granted' ? res.accessToken : null;
    },
    readFileBase64: (path) =>
      FileSystem.readAsStringAsync(path, { encoding: FileSystem.EncodingType.Base64 }),
    writeFileBase64: (path, b64) =>
      FileSystem.writeAsStringAsync(path, b64, { encoding: FileSystem.EncodingType.Base64 }),
    deleteFile: async (path) => {
      await FileSystem.deleteAsync(path, { idempotent: true });
    },
    hojeSP: () => todaySP(),
  });
}

async function recordError(message: string | null): Promise<void> {
  const store = secureStore();
  if (message) await store.setItemAsync(KEY_LAST_ERROR, message);
  else await store.deleteItemAsync(KEY_LAST_ERROR);
}

/** Banco alterado desde a última cópia? (mtime do .db e do -wal) */
async function databaseChangedSince(iso: string | null): Promise<boolean> {
  if (!iso) return true;
  const since = Date.parse(iso) / 1000;
  for (const suffix of ['', '-wal']) {
    try {
      const info = await FileSystem.getInfoAsync(
        `${FileSystem.documentDirectory}SQLite/myfinance.db${suffix}`
      );
      if (info.exists && (info.modificationTime ?? 0) > since) return true;
    } catch {
      // sem leitura, assume que mudou: copiar a mais não quebra nada
      return true;
    }
  }
  return false;
}

export interface DriveRunResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

/**
 * Andamento da cópia em curso, para o card Backup mostrar número em vez
 * de spinner mudo (pedido dele em 2026-12-26: "copiado cinco, dez,
 * quinze por cento... senão não sei se está acontecendo"). O fetch do
 * aparelho não expõe bytes enviados, então a % é por etapa concluída —
 * honesta, sem fingir precisão de upload. Vale para a cópia manual e
 * para a automática da abertura: quem estiver olhando o card vê.
 */
export type DriveStage =
  | 'preparando'
  | 'autorizando'
  | 'criptografando'
  | 'enviando'
  | 'organizando'
  | 'dados'
  | 'concluida';

export interface DriveProgress {
  stage: DriveStage;
  label: string;
  percent: number;
  startedAt: number;
}

const STAGE_INFO: Record<DriveStage, { label: string; percent: number }> = {
  preparando: { label: 'Preparando a cópia', percent: 5 },
  autorizando: { label: 'Autorizando o Google', percent: 20 },
  criptografando: { label: 'Criptografando', percent: 45 },
  enviando: { label: 'Enviando ao Google Drive', percent: 75 },
  organizando: { label: 'Organizando cópias antigas', percent: 90 },
  dados: { label: 'Dados legíveis do mês', percent: 95 },
  concluida: { label: 'Cópia enviada ✓', percent: 100 },
};

let currentProgress: DriveProgress | null = null;
let progressStartedAt = 0;
let clearProgressTimer: ReturnType<typeof setTimeout> | undefined;
const progressListeners = new Set<(p: DriveProgress | null) => void>();

export function getDriveProgress(): DriveProgress | null {
  return currentProgress;
}

export function subscribeDriveProgress(
  listener: (p: DriveProgress | null) => void
): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

function emitProgress(stage: DriveStage | null): void {
  if (clearProgressTimer) {
    clearTimeout(clearProgressTimer);
    clearProgressTimer = undefined;
  }
  if (stage === null) {
    currentProgress = null;
  } else {
    // Cópia nova depois do 100% da anterior recomeça do zero.
    if (!currentProgress || (currentProgress.stage === 'concluida' && stage !== 'concluida')) {
      progressStartedAt = Date.now();
      currentProgress = null;
    }
    // Nunca anda para trás: conectar autoriza (20%) antes de preparar (5%).
    const percent = Math.max(currentProgress?.percent ?? 0, STAGE_INFO[stage].percent);
    currentProgress = { stage, label: STAGE_INFO[stage].label, percent, startedAt: progressStartedAt };
    if (stage === 'concluida') {
      // 100% fica um instante na tela; depois o carimbo assume.
      clearProgressTimer = setTimeout(() => emitProgress(null), 2000);
    }
  }
  for (const listener of progressListeners) listener(currentProgress);
}

let inFlightRun: Promise<DriveRunResult> | null = null;

/**
 * Roda a cópia automática se devida (ou forçada). Nunca lança: erro vira
 * estado para a linha do card Backup e a próxima abertura tenta de novo.
 * Cópia já em andamento (automática da abertura × botão manual) é uma
 * só: quem chega depois acompanha a mesma, com o mesmo andamento.
 */
export async function runDriveBackup(
  services: Services,
  opts: { force?: boolean; interactive?: boolean } = {}
): Promise<DriveRunResult> {
  if (inFlightRun) {
    if (currentProgress) return inFlightRun;
    // Ainda só conferindo se é devida: espera e decide com estado fresco.
    await inFlightRun.catch(() => {});
    if (inFlightRun && currentProgress) return inFlightRun;
  }
  const run = runDriveBackupOnce(services, opts);
  inFlightRun = run;
  try {
    return await run;
  } finally {
    if (inFlightRun === run) inFlightRun = null;
  }
}

async function runDriveBackupOnce(
  services: Services,
  opts: { force?: boolean; interactive?: boolean } = {}
): Promise<DriveRunResult> {
  try {
    const store = secureStore();
    const [connected, password, lastOk] = await Promise.all([
      store.getItemAsync(KEY_CONNECTED),
      store.getItemAsync(KEY_PASSWORD),
      store.getItemAsync(KEY_LAST_OK),
    ]);
    if (connected !== '1' || !password) return { ok: false, skipped: true };
    if (!nativeAuth()?.isAvailable()) return { ok: false, skipped: true };

    if (!opts.force) {
      const lastDay = lastOk ? lastOk.slice(0, 10) : null;
      const dueToday = lastDay !== todaySP();
      if (!dueToday && !(await databaseChangedSince(lastOk))) {
        return { ok: true, skipped: true };
      }
    }

    emitProgress('preparando');
    // Automática é só nuvem (2026-12-26, Tiago): arquivo temporário para
    // criptografar/subir, apagado depois. O backup do aparelho é manual,
    // um só, gerado quando ele quiser — a automática não mexe nele, e a
    // data local no card é a da última vez que ele gerou.
    const tmpPath = await localBackup(services).createBackup('drive-upload-tmp.db');
    const drive = driveService();
    try {
      await drive.backupFile(tmpPath, password, {
        interactive: !!opts.interactive,
        onStage: emitProgress,
      });
    } finally {
      await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
    }

    // JSON legível do mês, também criptografado, uma vez por mês.
    emitProgress('dados');
    try {
      const { dados } = await drive.listMyCopies(false);
      const monthName = monthlyJsonName(todaySP()).replace(/\.json$/, '.enc');
      if (!dados.some((d) => d.name === monthName)) {
        const jsonPath = await localBackup(services).exportReadable();
        const json = await FileSystem.readAsStringAsync(jsonPath, {
          encoding: FileSystem.EncodingType.UTF8,
        });
        const tokenRes = await authorizeWithTimeout(nativeAuth()!, false);
        if (tokenRes.status === 'granted') {
          const blob = await encryptBytesAsync(utf8ToBytes(json), password);
          await drive.uploadEncrypted(tokenRes.accessToken, monthName, blob);
          await drive.rotate(tokenRes.accessToken);
        }
        await FileSystem.deleteAsync(jsonPath, { idempotent: true }).catch(() => {});
      }
    } catch {
      // JSON mensal é acessório: a cópia do banco já subiu, não derruba.
    }

    await store.setItemAsync(KEY_LAST_OK, new Date().toISOString());
    await recordError(null);
    emitProgress('concluida');
    return { ok: true };
  } catch (err) {
    emitProgress(null);
    const message = err instanceof Error ? err.message : String(err);
    await recordError(message).catch(() => {});
    return { ok: false, error: message };
  }
}

/**
 * Conecta: conta Google (tela do Android) + senha da cópia guardada no
 * cofre do aparelho. Já faz a primeira cópia para provar ponta a ponta.
 */
export async function connectDriveBackup(
  services: Services,
  password: string
): Promise<DriveRunResult> {
  const auth = nativeAuth();
  if (!auth?.isAvailable()) {
    return { ok: false, error: 'Google Drive indisponível neste aparelho/APK.' };
  }
  if (password.trim().length < 6) {
    return { ok: false, error: 'A senha da cópia precisa de pelo menos 6 caracteres.' };
  }
  emitProgress('autorizando');
  const res = await authorizeWithTimeout(auth, true);
  if (res.status !== 'granted') {
    emitProgress(null);
    return {
      ok: false,
      error:
        res.status === 'unavailable'
          ? res.message ?? 'Não foi possível autorizar a conta Google.'
          : 'Autorização do Google não concluída.',
    };
  }
  try {
    const store = secureStore();
    await store.setItemAsync(KEY_PASSWORD, password);
    await store.setItemAsync(KEY_CONNECTED, '1');
  } catch (err) {
    emitProgress(null);
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  return runDriveBackup(services, { force: true, interactive: true });
}

/**
 * Restaura a cópia mais nova da nuvem. Quem chama já pediu a digital;
 * aqui entram a conta Google (interativa) e a senha da cópia.
 * Descriptografa e valida antes de trocar qualquer dado (restoreFrom
 * guarda cópia de segurança do estado atual).
 */
export async function restoreDriveBackup(
  services: Services,
  passwordOverride?: string
): Promise<{ ok: boolean; error?: string }> {
  const tmpPath = `${backupsDir()}drive-restore-tmp.db`;
  try {
    const store = secureStore();
    const password = passwordOverride?.trim() || (await store.getItemAsync(KEY_PASSWORD));
    if (!password) {
      return { ok: false, error: 'Digite a senha da cópia para restaurar.' };
    }
    const drive = driveService();
    const { auto } = await drive.listMyCopies(true);
    const latest = auto[0];
    if (!latest) return { ok: false, error: 'Nenhuma cópia automática no Google Drive.' };
    await FileSystem.makeDirectoryAsync(backupsDir(), { intermediates: true }).catch(() => {});
    await drive.restoreToFile(latest.id, password, tmpPath, true);
    await localBackup(services).restoreFrom(tmpPath);
    // Aparelho novo: a senha digitada passa a ser a da rotina automática.
    await store.setItemAsync(KEY_PASSWORD, password);
    await store.setItemAsync(KEY_CONNECTED, '1');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    await FileSystem.deleteAsync(tmpPath, { idempotent: true }).catch(() => {});
  }
}

export { DRIVE_JSON_PREFIX };
