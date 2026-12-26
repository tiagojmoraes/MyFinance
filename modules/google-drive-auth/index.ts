/**
 * Módulo nativo GOOGLE DRIVE AUTH — autorização do Google Drive (appDataFolder)
 * via Google Identity AuthorizationClient (Play Services), sem redirect e sem
 * custom scheme: a tela de consentimento é do próprio Android/Play Services.
 *
 * Módulo local (Expo Modules API) autolinkado pelo prebuild a partir da pasta
 * `modules/`. Escopo único: https://www.googleapis.com/auth/drive.appdata
 * (pasta oculta do app no Drive do usuário — nenhum outro arquivo é acessível).
 *
 * Este index.ts é o contrato do lado nativo. Quem chama deve degradar com
 * segurança onde o módulo não existe (Expo Go, iOS, web, testes) — aqui o
 * requireNativeModule lança se o módulo não estiver no binário.
 */
import { requireNativeModule } from 'expo-modules-core';

/** Resultado de authorize(). Nunca rejeita: erro/cancelamento viram status. */
export type GoogleDriveAuthResult =
  | { status: 'granted'; accessToken: string }
  | { status: 'needsConsent' }
  | { status: 'unavailable'; message?: string };

interface GoogleDriveAuthNativeModule {
  /** Play Services disponível neste aparelho? (síncrono, sem UI) */
  isAvailable(): boolean;
  /**
   * Pede o access token do escopo drive.appdata.
   * - interactive=false: só devolve token se o consentimento JÁ foi dado;
   *   se faltar consentimento, resolve needsConsent SEM abrir tela nenhuma.
   * - interactive=true: abre a tela de consentimento do Play Services
   *   (escolha de conta + permissão) e resolve com o desfecho.
   */
  authorize(interactive: boolean): Promise<GoogleDriveAuthResult>;
  /**
   * Revoga o acesso concedido (AuthorizationClient.revokeAccess) e limpa o
   * token em cache. Resolve true só se o Play Services confirmou a revogação.
   */
  revoke(): Promise<boolean>;
}

export default requireNativeModule<GoogleDriveAuthNativeModule>('GoogleDriveAuth');
