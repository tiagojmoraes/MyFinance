package expo.modules.googledriveauth

import android.app.Activity
import android.content.IntentSender
import android.os.Handler
import android.os.Looper
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.auth.api.identity.RevokeAccessRequest
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Escopo único: pasta oculta do app (appDataFolder) no Drive do usuário. */
private const val DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata"

/** requestCode do consentimento — volta pelo OnActivityResult do módulo. */
private const val REQUEST_CODE_AUTHORIZE = 0x7A11

/**
 * Prazo máximo da autorização: se o Play Services não responder (nem
 * tela de consentimento, nem erro), a promise resolve unavailable e a
 * pendência limpa — sem isso os botões do card Backup giram para
 * sempre e toda nova tentativa bate em "já existe uma em andamento"
 * (visto no aparelho em 2026-12-26).
 */
private const val AUTHORIZE_TIMEOUT_INTERACTIVE_MS = 90_000L
private const val AUTHORIZE_TIMEOUT_QUIET_MS = 20_000L

/**
 * GoogleDriveAuthModule — ponte JS ↔ Google Identity AuthorizationClient
 * (Play Services), escopo drive.appdata, sem redirect/custom scheme.
 *
 * Funções expostas ao app (ver index.ts do módulo):
 *  · isAvailable()          — Play Services presente e utilizável?
 *  · authorize(interactive) — access token; sem consentimento prévio,
 *                             interactive=false resolve needsConsent sem UI e
 *                             interactive=true abre a tela do Play Services;
 *  · revoke()               — revoga o acesso e limpa o token em cache.
 *
 * authorize() nunca rejeita: cancelamento vira needsConsent e qualquer outra
 * falha vira unavailable (com message quando há detalhe útil).
 */
class GoogleDriveAuthModule : Module() {

  /** Promise aguardando o retorno da tela de consentimento (interactive). */
  private var pendingPromise: Promise? = null

  /** Promise da autorização em curso, do início ao desfecho (prazo). */
  private var activePromise: Promise? = null

  private val mainHandler = Handler(Looper.getMainLooper())
  private var timeoutRunnable: Runnable? = null

  /** Arma o prazo: estourando sem desfecho, resolve e limpa a pendência. */
  private fun armTimeout(promise: Promise, interactive: Boolean) {
    disarmTimeout()
    val runnable = Runnable {
      if (activePromise === promise) {
        if (pendingPromise === promise) pendingPromise = null
        resolveUnavailable(
          promise,
          "O Google não respondeu à autorização. Feche e reabra o app e tente de novo."
        )
      }
    }
    timeoutRunnable = runnable
    mainHandler.postDelayed(
      runnable,
      if (interactive) AUTHORIZE_TIMEOUT_INTERACTIVE_MS
      else AUTHORIZE_TIMEOUT_QUIET_MS
    )
  }

  private fun disarmTimeout() {
    timeoutRunnable?.let { mainHandler.removeCallbacks(it) }
    timeoutRunnable = null
  }

  /** Resolve uma única vez: desfecho tardio (após o prazo) é ignorado. */
  private fun resolveOnce(promise: Promise, value: Map<String, Any?>) {
    if (activePromise !== promise) return
    activePromise = null
    if (pendingPromise === promise) pendingPromise = null
    disarmTimeout()
    try {
      promise.resolve(value)
    } catch (_: Exception) {
      // app em teardown — nada a fazer
    }
  }

  /** Último token entregue — usado só para limpar o cache no revoke(). */
  private var lastAccessToken: String? = null

  override fun definition() = ModuleDefinition {
    Name("GoogleDriveAuth")

    OnDestroy {
      // Não deixar promise pendurada se o módulo morrer com a tela aberta.
      val promise = activePromise
      if (promise != null) {
        resolveUnavailable(promise, "Autorização interrompida.")
      }
    }

    /** Play Services disponível neste aparelho? (síncrono, sem UI) */
    Function("isAvailable") {
      val ctx = appContext.reactContext ?: return@Function false
      try {
        GoogleApiAvailability.getInstance()
          .isGooglePlayServicesAvailable(ctx) == ConnectionResult.SUCCESS
      } catch (_: Exception) {
        false
      }
    }

    AsyncFunction("authorize") { interactive: Boolean, promise: Promise ->
      if (activePromise != null) {
        // Outra autorização em curso: esta resolve já, sem virar a ativa.
        try {
          promise.resolve(
            mapOf<String, Any?>(
              "status" to "unavailable",
              "message" to "Já existe uma autorização em andamento."
            )
          )
        } catch (_: Exception) {
          // app em teardown — nada a fazer
        }
        return@AsyncFunction
      }
      activePromise = promise
      armTimeout(promise, interactive)
      val activity = appContext.currentActivity
      val ctx = activity ?: appContext.reactContext
      if (ctx == null) {
        resolveUnavailable(promise, "Sem contexto Android disponível.")
        return@AsyncFunction
      }
      if (interactive && activity == null) {
        resolveUnavailable(promise, "Sem tela ativa para pedir o consentimento.")
        return@AsyncFunction
      }

      val request = AuthorizationRequest.builder()
        .setRequestedScopes(listOf(Scope(DRIVE_APPDATA_SCOPE)))
        .build()

      try {
        val client =
          if (activity != null) Identity.getAuthorizationClient(activity)
          else Identity.getAuthorizationClient(ctx)
        client.authorize(request)
          .addOnSuccessListener { result ->
            onAuthorizeResult(result, interactive, activity, promise)
          }
          .addOnFailureListener { e ->
            onAuthorizeFailure(e, promise)
          }
      } catch (e: Exception) {
        resolveUnavailable(promise, e.message)
      }
    }

    AsyncFunction("revoke") { promise: Promise ->
      val ctx = appContext.currentActivity ?: appContext.reactContext
      if (ctx == null) {
        promise.resolve(false)
        return@AsyncFunction
      }
      try {
        val client = Identity.getAuthorizationClient(ctx)
        val request = RevokeAccessRequest.builder()
          .setScopes(listOf(Scope(DRIVE_APPDATA_SCOPE)))
          .build()
        client.revokeAccess(request)
          .addOnSuccessListener {
            clearCachedToken()
            promise.resolve(true)
          }
          .addOnFailureListener {
            // Revogação não confirmada: limpa o cache local mesmo assim,
            // mas o retorno continua false (não afirmar o que não houve).
            clearCachedToken()
            promise.resolve(false)
          }
      } catch (_: Exception) {
        promise.resolve(false)
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != REQUEST_CODE_AUTHORIZE) {
        return@OnActivityResult
      }
      val promise = pendingPromise ?: return@OnActivityResult

      if (payload.resultCode != Activity.RESULT_OK) {
        // Usuário cancelou/fechou a tela de consentimento.
        resolveNeedsConsent(promise)
        return@OnActivityResult
      }
      val data = payload.data
      val ctx = appContext.currentActivity ?: appContext.reactContext
      if (data == null || ctx == null) {
        resolveNeedsConsent(promise)
        return@OnActivityResult
      }
      try {
        val result = Identity.getAuthorizationClient(ctx)
          .getAuthorizationResultFromIntent(data)
        resolveFromResult(result, promise)
      } catch (e: ApiException) {
        onAuthorizeFailure(e, promise)
      } catch (e: Exception) {
        resolveUnavailable(promise, e.message)
      }
    }
  }

  /** Desfecho do authorize() do Play Services (antes de qualquer UI). */
  private fun onAuthorizeResult(
    result: AuthorizationResult,
    interactive: Boolean,
    activity: Activity?,
    promise: Promise
  ) {
    if (!result.hasResolution()) {
      // Consentimento já existia: token direto, sem tela.
      resolveFromResult(result, promise)
      return
    }
    if (!interactive) {
      // Falta consentimento e a chamada não pode abrir UI.
      resolveNeedsConsent(promise)
      return
    }
    val pendingIntent = result.pendingIntent
    if (activity == null || pendingIntent == null) {
      resolveUnavailable(promise, "Sem tela ativa para pedir o consentimento.")
      return
    }
    pendingPromise = promise
    try {
      activity.startIntentSenderForResult(
        pendingIntent.intentSender,
        REQUEST_CODE_AUTHORIZE,
        null,
        0,
        0,
        0
      )
    } catch (e: IntentSender.SendIntentException) {
      resolveUnavailable(promise, e.message)
    } catch (e: Exception) {
      resolveUnavailable(promise, e.message)
    }
  }

  /** Token presente = granted; sem token = ainda falta consentimento. */
  private fun resolveFromResult(result: AuthorizationResult, promise: Promise) {
    val token = result.accessToken
    if (token.isNullOrEmpty()) {
      resolveNeedsConsent(promise)
      return
    }
    lastAccessToken = token
    resolveOnce(
      promise,
      mapOf<String, Any?>(
        "status" to "granted",
        "accessToken" to token
      )
    )
  }

  /** Cancelamento é needsConsent; o resto é unavailable com o detalhe. */
  private fun onAuthorizeFailure(e: Exception, promise: Promise) {
    if (e is ApiException && e.statusCode == CommonStatusCodes.CANCELED) {
      resolveNeedsConsent(promise)
      return
    }
    val detail = if (e is ApiException) {
      e.message ?: "Play Services recusou a autorização (código ${e.statusCode})."
    } else {
      e.message
    }
    resolveUnavailable(promise, detail)
  }

  private fun resolveNeedsConsent(promise: Promise) {
    resolveOnce(promise, mapOf<String, Any?>("status" to "needsConsent"))
  }

  private fun resolveUnavailable(promise: Promise, message: String?) {
    val out = mutableMapOf<String, Any?>("status" to "unavailable")
    if (!message.isNullOrEmpty()) {
      out["message"] = message
    }
    resolveOnce(promise, out)
  }

  /** Limpa o token do cache local do Play Services (best-effort). */
  private fun clearCachedToken() {
    val token = lastAccessToken ?: return
    lastAccessToken = null
    val ctx = appContext.currentActivity ?: appContext.reactContext ?: return
    try {
      Identity.getAuthorizationClient(ctx)
        .clearToken(ClearTokenRequest.builder().setToken(token).build())
    } catch (_: Exception) {
      // cache expira sozinho — nada a fazer
    }
  }
}
