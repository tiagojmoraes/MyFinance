/** Teclado acompanhando a folha de Novo lançamento (react-native-keyboard-controller).
 *
 *  IMPORT PROTEGIDO — o mesmo JS vai por EAS Update para a APK antiga, que
 *  NÃO tem o módulo nativo: importar a lib direto quebraria o app de quem
 *  ainda não instalou a APK nova (sem o nativo, o import lança erro de
 *  linking). Por isso: primeiro confere se o TurboModule existe na APK;
 *  só então faz o require, ainda dentro de try/catch. Sem o nativo,
 *  `lib` fica null e os dois componentes abaixo viram o comportamento
 *  atual (provider transparente, folha em View comum, Android em "pan").
 *  O import de TIPO é apagado na compilação e não executa nada. */

import React from 'react';
import { TurboModuleRegistry, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type * as KeyboardControllerLib from 'react-native-keyboard-controller';

const lib: typeof KeyboardControllerLib | null = (() => {
  try {
    if (!TurboModuleRegistry.get('KeyboardController')) return null;
    return require('react-native-keyboard-controller') as typeof KeyboardControllerLib;
  } catch {
    return null;
  }
})();

/** Provider na raiz (app/_layout.tsx). Na APK antiga, só repassa os filhos. */
export function TecladoProvider({ children }: { children: React.ReactNode }) {
  if (!lib) return <>{children}</>;
  const { KeyboardProvider } = lib;
  return <KeyboardProvider>{children}</KeyboardProvider>;
}

/** Folha de Novo lançamento: o rodapé (Salvar) e a área do formulário
 *  sobem junto com o teclado, quadro a quadro, sem o pulo do "pan".
 *  Visual com o teclado fechado é o mesmo (padding 0). O modo de entrada
 *  do Android só vira "resize" com esta tela em foco — as outras telas
 *  seguem no "pan" do app.json — e volta ao padrão ao sair dela.
 *  Na APK antiga, é uma View comum: comportamento de hoje, intacto. */
export function FolhaComTeclado({ children }: { children: React.ReactNode }) {
  useFocusEffect(
    React.useCallback(() => {
      if (!lib) return undefined;
      lib.KeyboardController.setInputMode(lib.AndroidSoftInputModes.SOFT_INPUT_ADJUST_RESIZE);
      return () => lib.KeyboardController.setDefaultMode();
    }, []),
  );
  if (!lib) return <View style={{ flex: 1 }}>{children}</View>;
  const { KeyboardAvoidingView } = lib;
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      {children}
    </KeyboardAvoidingView>
  );
}
