import React from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import {
  nfceWebEngine,
  decideCaptureAction,
  isGenuineWebViewUa,
  CHALLENGE_MAX_WAITS,
  UNKNOWN_MAX_WAITS,
  type NfceWebEngineDriver,
  type NfceWebEngineResult,
} from '../services/NfceWebEngine';
import { nfceLog, nfceHtmlSummary, nfceStep, nfceTimer, nfceClip, NFCE_STEP, type NfceStepTimer } from '../lib/nfcelog';

const INJECT_CHUNKED_CAPTURE = `(function(){
  try {
    var h = document.documentElement.outerHTML;
    var N = 200000;
    var total = Math.max(1, Math.ceil(h.length / N));
    for (var i = 0; i < total; i++) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(
        JSON.stringify({ t: 'chunk', i: i, n: total, c: h.substr(i * N, N) })
      );
    }
  } catch (e) {}
  true;
})();`;

const SETTLE_MS = 1200;
const MIN_HTML_CHARS = 80;

const INJECT_UA_SNAPSHOT = `(function(){
  try {
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(
      JSON.stringify({ t: 'ua', ua: navigator.userAgent })
    );
  } catch (e) {}
  true;
})();`;

/** v124 — abre a "Consulta Completa" ("Visualizar em Abas"): só ela traz o
 *  EAN no detalhamento do item. Avisa se achou e clicou ou não. */
const INJECT_OPEN_ABAS = `(function(){
  try {
    var el = null;
    var cands = document.querySelectorAll('a, button, input[type=button], input[type=submit]');
    for (var i = 0; i < cands.length; i++) {
      var t = ((cands[i].textContent || cands[i].value || '') + '').trim();
      if (/Visualizar em Abas/i.test(t)) { el = cands[i]; break; }
    }
    if (!el) {
      var all = document.querySelectorAll('*');
      for (var j = 0; j < all.length; j++) {
        var t2 = (all[j].textContent || '').trim();
        if (/^Visualizar em Abas\\s*$/i.test(t2)) { el = all[j]; break; }
      }
    }
    if (el) {
      el.click();
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ t: 'abas', clicked: true }));
    } else {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ t: 'abas', clicked: false }));
    }
  } catch (e) {}
  true;
})();`;

/** v124 — a página JÁ é a consulta completa? Só ela traz "Código EAN". */
const hasFullConsultation = (html: string): boolean => /C[oó]digo\s+EAN/i.test(html);

/** v201.1 — identidade de computador para a SEGUNDA passagem (só SEFAZ-SP,
 *  só para pegar o EAN): a resumida de celular não tem "Visualizar em
 *  Abas" e o layout é decidido pelo User-Agent, não pelo tamanho da tela
 *  (provado no HTML capturado no aparelho). A leitura principal continua
 *  com a identidade genuína da WebView; se o firewall barrar esta, a
 *  resumida guardada é entregue e nada piora. */
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** v201.1 — na consulta completa, o EAN só aparece com o item expandido na
 *  aba "Produtos / Serviços": clica na aba, espera assentar e clica em
 *  todos os [+] de detalhe. */
const INJECT_EXPAND_ITEMS = `(function(){
  try {
    var cands = document.querySelectorAll('a, button, li, span, div');
    for (var i = 0; i < cands.length; i++) {
      var t = (cands[i].textContent || '').trim();
      if (/^Produtos\\s*\\/\\s*Servi/i.test(t) && t.length < 30) { cands[i].click(); break; }
    }
    setTimeout(function() {
      var clicked = 0;
      var all = document.querySelectorAll('a, button, img, span, td');
      for (var j = 0; j < all.length; j++) {
        var el = all[j];
        var txt = (el.textContent || '').trim();
        var alt = (el.getAttribute && (el.getAttribute('alt') || el.getAttribute('title') || '')) || '';
        if (txt === '+' || /expandir|detalhe/i.test(alt)) { el.click(); clicked++; }
      }
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ t: 'expandir', clicked: clicked }));
    }, 900);
  } catch (e) {}
  true;
})();`;

interface ActiveJob {
  url: string;
  resolve: (result: NfceWebEngineResult | null) => void;
  timer: ReturnType<typeof setTimeout>;
  challengeWaits: number;
  unknownWaits: number;
  /** v98 — quantas recapturas já foram para esperar os itens renderizarem. */
  itemsWaits: number;
  renderGone: number;
  /** v124 — já tentou abrir "Visualizar em Abas" neste trabalho (só 1 vez). */
  abasTried: boolean;
  /** v201.1 — fase da busca pela consulta completa (EAN). */
  phase: 'normal' | 'desktop' | 'abas' | 'expandir';
  /** v201.1 — recapturas extras esperando a completa assentar. */
  phaseWaits: number;
  /** v201.1 — resumida guardada: se a completa falhar, entrega ela. */
  fallbackHtml: string | null;
}

export function NfceWebEngineView() {
  const webRef = React.useRef<React.ComponentRef<typeof WebView>>(null);
  const jobRef = React.useRef<ActiveJob | null>(null);
  const canalTimerRef = React.useRef<NfceStepTimer | null>(null);
  const captureTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const uaSentRef = React.useRef(false);
  const bufferRef = React.useRef<{ total: number; parts: Map<number, string> }>({ total: 0, parts: new Map() });
  const [jobUrl, setJobUrl] = React.useState<string | null>(null);
  /** v201.1 — segunda passagem como computador (só para o EAN, SEFAZ-SP). */
  const [desktopUa, setDesktopUa] = React.useState(false);

  const finishJob = React.useCallback((result: NfceWebEngineResult | null) => {
    const job = jobRef.current;
    if (!job) return;
    if (captureTimer.current) {
      clearTimeout(captureTimer.current);
      captureTimer.current = null;
    }
    clearTimeout(job.timer);
    jobRef.current = null;
    bufferRef.current = { total: 0, parts: new Map() };
    setJobUrl(null);
    setDesktopUa(false);
    job.resolve(result);
  }, []);

  const scheduleCapture = React.useCallback((delayMs: number, motivo: string) => {
    if (captureTimer.current) clearTimeout(captureTimer.current);
    captureTimer.current = setTimeout(() => {
      if (!jobRef.current) return;
      nfceLog(`motor: injetando captura do DOM (${motivo})…`);
      webRef.current?.injectJavaScript(INJECT_CHUNKED_CAPTURE);
    }, delayMs);
  }, []);

  const onCapturedHtml = React.useCallback((html: string) => {
    const job = jobRef.current;
    if (!job) return;
    if (html.length < MIN_HTML_CHARS) return;
    if (canalTimerRef.current) {
      canalTimerRef.current.ok(`página chegou (${nfceHtmlSummary(html)})`);
      canalTimerRef.current = null;
    }
    const decision = decideCaptureAction(html);
    // v98 — log amigável: se a página chegou inteira antes da hora, só
    // mencionamos a ação do `wait-items` para o usuário entender o que
    // estamos esperando (sem isso, o log "aguardar" pode confundir quando
    // a SEFAZ-SP renderiza o cabeçalho antes dos itens).
    nfceLog(
      `motor: página capturada → ${nfceHtmlSummary(html)} · decisão=` +
        (decision.action === 'deliver' ? 'É A NOTA — entregar'
          : decision.action === 'hand-over' ? `rejeição do firewall (${decision.kind}) — passar ao canal seguinte`
          : decision.action === 'wait-items' ? `página da nota SEM itens ainda — aguardar ${decision.delayMs / 1000}s e tentar de novo (${decision.triesLeft} restantes)`
          : `aguardar (${decision.kind})`)
    );
    if (decision.action === 'deliver') {
      nfceStep(NFCE_STEP.HTML, 'ok', 'página da NOTA reconhecida — entregando ao serviço');
    } else if (decision.action === 'hand-over') {
      nfceStep(NFCE_STEP.HTML, 'warn', `rejeição do firewall (${decision.kind}) — o serviço passa ao canal seguinte`);
    } else if (decision.action === 'wait-items') {
      nfceStep(NFCE_STEP.HTML, 'info', `página da NOTA chegou sem itens ainda — aguardando render (${decision.triesLeft} restantes)`);
    } else {
      nfceStep(NFCE_STEP.HTML, 'info', `aguardando (${decision.kind}) — recaptura em ${Math.round(decision.delayMs / 100) / 10}s`);
    }
    // v98 — renderização lenta: a página é a nota MAS os itens não chegaram
    // ainda (alguns layouts do portal demoram para popular a tabela). Aguarda
    // até `triesLeft` recapturas antes de devolver o que tiver.
    if (decision.action === 'wait-items') {
      if (decision.triesLeft <= 0) {
        nfceLog(`motor: cabeçalho OK mas itens não renderizaram — entregando o que temos (a revisão pode pedir uma 2ª leitura)`);
        finishJob({ html, url: job.url });
        return;
      }
      scheduleCapture(decision.delayMs, `recaptura p/ pegar os itens (restam ${decision.triesLeft})`);
      // atualiza o contador para a próxima rodada
      job.itemsWaits = (job.itemsWaits ?? 0) + 1;
      return;
    }
    // v201.1 — busca pela consulta completa (EAN): a resumida de celular
    // nem tem o botão "Visualizar em Abas" e o layout é decidido pelo
    // User-Agent. Segunda passagem como computador (SEFAZ-SP) só para o
    // EAN; a resumida fica guardada e é entregue se algo falhar.
    if (job.phase === 'desktop') {
      if (hasFullConsultation(html)) {
        finishJob({ html, url: job.url });
        return;
      }
      if (/Visualizar em Abas/i.test(html)) {
        job.phase = 'abas';
        job.phaseWaits = 0;
        nfceLog('motor: layout de computador chegou — abrindo "Visualizar em Abas"…');
        webRef.current?.injectJavaScript(INJECT_OPEN_ABAS);
        scheduleCapture(3500, 'consulta completa (abas)');
        return;
      }
      if (job.phaseWaits < 3) {
        job.phaseWaits += 1;
        scheduleCapture(2500, `aguardando o layout de computador (${job.phaseWaits}/3)`);
        return;
      }
      nfceLog('motor: layout de computador não veio — entregando a resumida guardada');
      finishJob({ html: job.fallbackHtml ?? html, url: job.url });
      return;
    }
    if (job.phase === 'abas') {
      // Sem entregar antes de expandir: o desconto do item ("Valor do
      // Desconto") só aparece no detalhe expandido, igual ao EAN.
      if (/Produtos\s*\/\s*Servi/i.test(html)) {
        job.phase = 'expandir';
        job.phaseWaits = 0;
        nfceLog('motor: consulta completa aberta — expandindo itens para revelar o EAN…');
        webRef.current?.injectJavaScript(INJECT_EXPAND_ITEMS);
        scheduleCapture(3500, 'itens expandidos (EAN)');
        return;
      }
      if (job.phaseWaits < 2) {
        // Postback ainda assentando: a captura pode ser a resumida velha.
        job.phaseWaits += 1;
        scheduleCapture(2500, `aguardando a consulta completa (${job.phaseWaits}/2)`);
        return;
      }
      nfceLog('motor: consulta completa não abriu — entregando a resumida guardada');
      finishJob({ html: job.fallbackHtml ?? html, url: job.url });
      return;
    }
    if (job.phase === 'expandir') {
      if (hasFullConsultation(html) && decision.action === 'deliver') {
        nfceLog('motor: EAN capturado na consulta completa');
        finishJob({ html, url: job.url });
      } else if (job.phaseWaits < 2) {
        job.phaseWaits += 1;
        scheduleCapture(2500, `aguardando o EAN nos itens (${job.phaseWaits}/2)`);
      } else if (/Produtos\s*\/\s*Servi/i.test(html)) {
        // Sem EAN, mas com itens expandidos: entrega a completa mesmo assim
        // para não perder o desconto de item já capturado.
        nfceLog('motor: itens expandidos sem EAN — entregando a consulta completa');
        finishJob({ html, url: job.url });
      } else {
        nfceLog('motor: EAN não apareceu nos itens expandidos — entregando a resumida guardada');
        finishJob({ html: job.fallbackHtml ?? html, url: job.url });
      }
      return;
    }
    if (decision.action === 'deliver' && !hasFullConsultation(html) && !job.abasTried) {
      job.abasTried = true;
      job.fallbackHtml = html;
      job.phaseWaits = 0;
      // A completa leva mais capturas: estica o prazo do trabalho e, se
      // estourar, entrega a resumida guardada em vez de falhar.
      clearTimeout(job.timer);
      job.timer = setTimeout(() => {
        nfceLog('motor: tempo esgotado na consulta completa — entregando a resumida guardada');
        finishJob(job.fallbackHtml ? { html: job.fallbackHtml, url: job.url } : null);
      }, 28000);
      if (/nfce\.fazenda\.sp\.gov\.br/i.test(job.url)) {
        // SEFAZ-SP: segunda passagem como computador (a resumida de
        // celular não tem o botão das abas). Trocar a identidade remonta
        // a WebView e relê a mesma URL já no layout de computador.
        job.phase = 'desktop';
        uaSentRef.current = false;
        nfceLog('motor: resumida sem EAN — relendo como computador para abrir a consulta completa…');
        setDesktopUa(true);
      } else {
        job.phase = 'abas';
        nfceLog('motor: resumida sem EAN — abrindo "Visualizar em Abas" para ler a consulta completa…');
        webRef.current?.injectJavaScript(INJECT_OPEN_ABAS);
        scheduleCapture(3500, 'consulta completa (abas)');
      }
      return;
    }
    if (decision.action === 'deliver' || decision.action === 'hand-over') {
      finishJob({ html, url: job.url });
      return;
    }
    const max = decision.kind === 'challenge' ? CHALLENGE_MAX_WAITS : UNKNOWN_MAX_WAITS;
    const done = decision.kind === 'challenge' ? job.challengeWaits : job.unknownWaits;
    if (done >= max) {
      nfceLog(`motor: esperas esgotadas (${decision.kind} ${done}/${max}) — entregando o que temos ao serviço`);
      finishJob({ html, url: job.url });
      return;
    }
    if (decision.kind === 'challenge') job.challengeWaits += 1;
    else job.unknownWaits += 1;
    scheduleCapture(decision.delayMs, `recaptura pós-${decision.kind}`);
  }, [finishJob, scheduleCapture]);

  const assemble = React.useCallback((msg: { i: number; n: number; c: string }): string | null => {
    const buf = bufferRef.current;
    if (msg.n !== buf.total) {
      buf.total = msg.n;
      buf.parts = new Map();
    }
    buf.parts.set(msg.i, msg.c);
    if (buf.parts.size < buf.total) return null;
    let out = '';
    for (let i = 0; i < buf.total; i++) out += buf.parts.get(i) ?? '';
    buf.total = 0;
    buf.parts = new Map();
    return out;
  }, []);

  const readJob = React.useCallback(
    (url: string, timeoutMs: number): Promise<NfceWebEngineResult | null> => {
      return new Promise((resolve) => {
        if (jobRef.current) {
          nfceLog('motor: já há uma consulta em andamento — pedido devolvido (o serviço segue a cadeia)');
          resolve(null);
          return;
        }
        canalTimerRef.current = nfceTimer(NFCE_STEP.NAVEGADOR);
        nfceStep(NFCE_STEP.NAVEGADOR, 'run', `abrindo a página no motor do aparelho (WebView Chrome): ${nfceClip(url, 120)}`);
        const timer = setTimeout(() => {
          nfceLog('motor: TEMPO ESGOTADO esperando a página (timeout do trabalho)');
          canalTimerRef.current?.fail(`timeout de ${Math.round(timeoutMs / 1000)}s esperando a página`);
          canalTimerRef.current = null;
          finishJob(null);
        }, timeoutMs);
        jobRef.current = { url, resolve, timer, challengeWaits: 0, unknownWaits: 0, itemsWaits: 0, renderGone: 0, abasTried: false, phase: 'normal', phaseWaits: 0, fallbackHtml: null };
        uaSentRef.current = false;
        bufferRef.current = { total: 0, parts: new Map() };
        setJobUrl(url);
      });
    },
    [finishJob]
  );

  React.useEffect(() => {
    const driver: NfceWebEngineDriver = { read: (url, timeoutMs) => readJob(url, timeoutMs) };
    nfceWebEngine.attach(driver);
    return () => {
      nfceWebEngine.detach(driver);
      const job = jobRef.current;
      if (job) {
        clearTimeout(job.timer);
        jobRef.current = null;
        job.resolve(null);
      }
      if (captureTimer.current) {
        clearTimeout(captureTimer.current);
        captureTimer.current = null;
      }
    };
  }, [readJob]);

  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', width: 1, height: 1, opacity: 0.01, overflow: 'hidden' }}
    >
      {jobUrl ? (
        <WebView
          // v201.1 — trocar a identidade remonta a WebView (sessão nova) e
          // relê a mesma URL: é a segunda passagem como computador (EAN).
          key={desktopUa ? 'desktop' : 'genuine'}
          ref={webRef}
          source={{ uri: jobUrl }}
          userAgent={desktopUa ? DESKTOP_UA : undefined}
          // v201.1 — viewport largo para o layout de computador renderizar
          // inteiro na segunda passagem. O contêiner de 1×1 com overflow
          // hidden recorta a exibição; a página se renderiza larga por dentro.
          style={{ width: 1280, height: 800 }}
          javaScriptEnabled
          domStorageEnabled
          thirdPartyCookiesEnabled
          sharedCookiesEnabled
          // v100 — sessão zero-cookie por consulta: o contador de consultas do
          // firewall F5 é por SESSÃO (cookies TS* persistem entre montagens e a
          // 2ª leitura cruzava o limite). Com incognito, cada trabalho nasce
          // limpo — sessão nova lê de novo imediatamente (comprovado 20/11/2026).
          incognito
          originWhitelist={['*']}
          setSupportMultipleWindows={false}
          injectedJavaScript={INJECT_CHUNKED_CAPTURE}
          onMessage={(event: { nativeEvent: { data: string } }) => {
            if (!jobRef.current) return;
            try {
              const msg = JSON.parse(event.nativeEvent.data);
              if (msg?.t === 'chunk' && typeof msg.c === 'string') {
                const full = assemble(msg);
                if (full) onCapturedHtml(full);
              } else if (msg?.t === 'ua' && typeof msg.ua === 'string') {
                if (isGenuineWebViewUa(msg.ua)) {
                  nfceLog(`motor: identidade ENVIADA ao portal (WebView genuína — confere com o app que funciona): ${msg.ua}`);
                } else {
                  nfceLog(`motor: identidade Chrome Mobile (APK) enviada: ${msg.ua}`);
                }
              } else if (msg?.t === 'abas') {
                // v124 — só diagnóstico: a recaptura agendada decide a entrega.
                nfceLog(`motor: "Visualizar em Abas" ${msg.clicked ? 'aberto — aguardando a consulta completa' : 'não achado — entregando a resumida'}`);
              } else if (msg?.t === 'expandir') {
                nfceLog(`motor: itens expandidos na consulta completa (${msg.clicked ?? 0} clique(s))`);
              }
            } catch {}
          }}
          onLoadEnd={() => {
            if (!jobRef.current) return;
            if (!uaSentRef.current) {
              uaSentRef.current = true;
              webRef.current?.injectJavaScript(INJECT_UA_SNAPSHOT);
            }
            scheduleCapture(SETTLE_MS, 'página assentada');
          }}
          onError={(e: { nativeEvent: { code?: number; description?: string } }) => {
            if (!jobRef.current) return;
            const ne = (e?.nativeEvent ?? {}) as { description?: string; code?: number };
            nfceLog(`motor: ERRO de carregamento — descrição="${ne.description ?? '(sem descrição)'}" código=${ne.code ?? '?'}`);
            canalTimerRef.current?.fail(`ERRO de carregamento: "${ne.description ?? '(sem descrição)'}" código=${ne.code ?? '?'}`);
            canalTimerRef.current = null;
            finishJob(null);
          }}
          onRenderProcessGone={() => {
            const job = jobRef.current;
            if (!job) return;
            if (job.renderGone < 2) {
              job.renderGone += 1;
              nfceLog('motor: engine do navegador morreu — recarregando');
              webRef.current?.reload();
            } else {
              nfceLog('motor: engine morreu de novo — trabalho devolvido como falha');
              finishJob(null);
            }
          }}
          renderError={() => <View />}
        />
      ) : null}
    </View>
  );
}