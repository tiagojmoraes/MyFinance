/** Layout raiz — bootstrap do banco, migrações e navegação (expo-router). */

import React from 'react';
import { View, Image, Text, AppState } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import '../global.css';
import { getServices } from '../src/services';
import { SETTING_KEYS } from '../src/services/SettingsService';
import { showToast } from '../src/lib/toast';
// v201.1: tela de bloqueio por digital na abertura do app.
import { BiometricLock } from '../src/components/BiometricLock';
// v19 (zero popups): host único dos avisos não-bloqueantes (substitui Alert.alert)
import { ToastHost } from '../src/components/Toast';
// v35: WebView OCULTA (1×1 px) que executa o 1º degrau da leitura NFC-e com
// o processo real do aparelho — montada no raiz para servir a tela NFC-e E o
// botão QR do Lançamento, em qualquer rota aberta.
import { NfceWebEngineView } from '../src/components/NfceWebEngineView';
// v81 (ROBUSTEZ): erro de render em QUALQUER tela não derruba mais o app —
// boundary global montado na raiz, cobre a carga E a árvore de telas.
import { GlobalErrorBoundary } from '../src/components/ErrorBoundary';
import { Footer } from '../src/components/Footer';
import { runDriveBackup } from '../src/lib/driveBackup';

export default function RootLayout() {
  const services = getServices();
  const [ready, setReady] = React.useState(false);
  const [bootstrapError, setBootstrapError] = React.useState<string | null>(null);
  // v201.1: bloqueio por digital — 'checking' enquanto lê a preferência,
  // 'locked' atrás da digital, 'open' liberado.
  const [lock, setLock] = React.useState<'checking' | 'locked' | 'open'>('checking');
  const lockEnabledRef = React.useRef(false);
  // A capivara da abertura fica pelo menos 1s na tela: sem isso ela só
  // pisca quando o banco abre rápido, antes de jogar para a próxima tela.
  const [splashMinDone, setSplashMinDone] = React.useState(false);

  React.useEffect(() => {
    const timer = setTimeout(() => setSplashMinDone(true), 1000);
    return () => clearTimeout(timer);
  }, []);

  React.useEffect(() => {
    // v81 (DESEMPENHO): as rotinas do arranque (recorrências vencidas, previsão
    // das contas fixas, promoção de pendências e previsão da poupança) vivem
    // APENAS no bootstrap dos services (runStartupRoutines — em background,
    // DEPOIS que o ready libera a UI). Aqui era a execução redundante das
    // mesmas rotinas no boot.
    void services.ready.then(() => setReady(true)).catch((err) => {
      setBootstrapError(err instanceof Error ? err.message : String(err));
    });
  }, [services]);

  // v201.1: lê a preferência do bloqueio quando o banco está pronto — a tela
  // de carga fica até decidir, para o conteúdo nunca piscar antes da digital.
  React.useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void services.settings
      .getBool(SETTING_KEYS.biometricLock, true)
      .then((on) => {
        if (cancelled) return;
        lockEnabledRef.current = on;
        setLock(on ? 'locked' : 'open');
      })
      .catch(() => {
        if (cancelled) return;
        setLock('open');
      });
    return () => {
      cancelled = true;
    };
  }, [ready, services]);

  // v201.1: ao sair do app, tranca de novo — ao voltar, pede a digital outra vez.
  // Só 'background': 'inactive' também dispara com a cortina de notificações e
  // com diálogos do sistema (inclusive o do PIN), e trancava à toa.
  React.useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' && lockEnabledRef.current) {
        setLock((cur) => (cur === 'open' ? 'locked' : cur));
      }
    });
    return () => sub.remove();
  }, []);

  const handleUnlocked = React.useCallback(() => setLock('open'), []);

  // Backup automático Google Drive: depois da digital e da tela pintada,
  // em segundo plano, uma vez por abertura. Falha é silenciosa aqui (fica
  // registrada na linha de estado do card Backup) e nunca trava o app.
  const driveBackupRanRef = React.useRef(false);
  React.useEffect(() => {
    if (!ready || lock !== 'open' || driveBackupRanRef.current) return;
    driveBackupRanRef.current = true;
    const timer = setTimeout(() => {
      void runDriveBackup(services).catch(() => {});
    }, 3000);
    return () => clearTimeout(timer);
  }, [ready, lock, services]);
  const handleBioNotAvailable = React.useCallback(() => {
    setLock('open');
    showToast('Nenhuma digital cadastrada — cadastre uma nas configurações do celular para o bloqueio valer');
  }, []);

  // Atualização automática do preview (2026-12-08, a pedido de Tiago):
  // ao abrir o app, se houver update novo publicado, baixa e recarrega
  // sozinho — não precisa mais reinstalar o APK nem abrir Updates e tocar
  // no update. Qualquer falha (sem rede, sem update) fica na versão atual,
  // sem incomodar. Não recarrega ao voltar do segundo plano, para não
  // perder o que ele estiver preenchendo — a próxima abertura a frio pega
  // o update.
  // v201 — o `updateId` NÃO pode ser exigido: o APK instalado roda o código
  // embutido (não um update publicado), então `updateId` não está presente
  // e o efeito retornava antes de checar — o app nunca buscava update no
  // servidor e nada mudava, mesmo com update publicado. Basta `isEnabled`
  // (falso no Metro, verdadeiro no APK) para distinguir desenvolvimento de
  // produção.
  React.useEffect(() => {
    let cancelled = false;
    const applyUpdate = async () => {
      try {
        if (!Updates.isEnabled) return;
        const res = await Updates.checkForUpdateAsync();
        if (cancelled || !res.isAvailable) return;
        await Updates.fetchUpdateAsync();
        if (cancelled) return;
        await Updates.reloadAsync();
      } catch {
        // Fica na versão atual.
      }
    };
    void applyUpdate();
    return () => {
      cancelled = true;
    };
  }, []);

  // Abertura: se precisar carregar, só a capivara — sem mensagem, sem
  // progresso e sem nome. O texto só aparece se o banco falhar de verdade,
  // para a tela não ficar muda num erro que impede o app de abrir.
  const carga = (
    <View
      className="items-center justify-center gap-5 bg-hero"
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 60, elevation: 60 }}
    >
      <Image
        source={require('../assets/capivara.webp')}
        style={{ width: 176, height: 176, borderRadius: 40 }}
        resizeMode="contain"
        accessibilityIgnoresInvertColors
      />
      {bootstrapError ? (
        <Text className="text-sm text-rose-100 text-center px-6">
          Não foi possível preparar o banco de dados: {bootstrapError}
        </Text>
      ) : null}
    </View>
  );

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <GlobalErrorBoundary>
        {/* Desempenho: capivara/digital são camada OPACA por cima; o app
            fica montado atrás (carrega durante a capivara e não desmonta
            ao sair/voltar — desmontar recarregava todas as telas). Coberto:
            sem toque e fora da acessibilidade. */}
        <View
          style={{ flex: 1 }}
          pointerEvents={!splashMinDone || !ready || lock !== 'open' ? 'none' : 'auto'}
          importantForAccessibility={!splashMinDone || !ready || lock !== 'open' ? 'no-hide-descendants' : 'auto'}
        >
          <View style={{ flex: 1 }}>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: '#f3f5f8' },
                // v24 (DESEMPENHO): o Stack mantém as telas anteriores montadas;
                // congelar as que estão fora de foco evita re-render por baixo.
                freezeOnBlur: true,
              }}
            >
          {/* Abas principais montadas (app/(tabs)): trocar de aba não
              destrói nem remonta tela; internas abrem por cima daqui. */}
          <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
          {/* "+" do rodapé troca de aba principal: sem deslize, igual às
              outras abas — deslizar fazia o rodapé ir e voltar (vibração). */}
          <Stack.Screen name="lancamento" options={{ animation: 'none' }} />
          <Stack.Screen name="contas" />
          {/* v70 (MELHORIA 2.3): telas de CADASTRAMENTO próprias — o "＋" das
              telas Contas e Cartões de Crédito abre tela de verdade (não mais
              formulário embaixo da lista) */}
          <Stack.Screen name="conta-nova" />
          <Stack.Screen name="cartao-novo" />
          <Stack.Screen name="cartoes" />
          <Stack.Screen name="categorias" />
          {/* v70 (MELHORIA 2.3): cadastro/edição de categoria em TELA PRÓPRIA */}
          <Stack.Screen name="categoria-nova" />
          {/* Alterar/novo orçamento em TELA À PARTE: formulário não
              abre mais no topo da lista perdendo o lugar. */}
          <Stack.Screen name="orcamento-editar" />
          <Stack.Screen name="despensa" />
          {/* v104: lista de compra — tela própria para MONTAR nova lista (＋ da aba Lista de Compra). */}
          <Stack.Screen name="lista-compra-nova" />
          <Stack.Screen name="nfce" />
          <Stack.Screen name="ofx" />
        </Stack>
            </View>
            {/* Rodapé ÚNICO e fixo, fora do Stack: não desliza na troca de
                tela nem nasce de novo a cada tela (era a vibração do "+"). */}
            <Footer />
        <ToastHost />
        {/* v35: motor do aparelho para a leitura NFC-e — invisível e ocioso
            até o NfceService pedir uma página pela ponte (NfceWebEngine). */}
        <NfceWebEngineView />
        </View>
        {!splashMinDone || !ready || lock === 'checking' ? carga : lock === 'locked' ? (
          <BiometricLock onUnlocked={handleUnlocked} onNotAvailable={handleBioNotAvailable} />
        ) : null}
        </GlobalErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
