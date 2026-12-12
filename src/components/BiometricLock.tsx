/** Tela de bloqueio por digital — o app só abre depois da digital (ou do PIN do aparelho). */

import React from 'react';
import { View, Text, ActivityIndicator, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as LocalAuthentication from 'expo-local-authentication';

export function BiometricLock({ onUnlocked, onNotAvailable }: {
  onUnlocked: () => void;
  onNotAvailable: () => void;
}) {
  const [failed, setFailed] = React.useState(false);

  const authenticate = React.useCallback(async () => {
    setFailed(false);
    try {
      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const enrolled = hasHardware ? await LocalAuthentication.isEnrolledAsync() : false;
      // Sem sensor ou sem digital cadastrada não há o que pedir — entra sem
      // travar (o aviso vai por toast) em vez de trancar o usuário para fora
      // do próprio app.
      if (!hasHardware || !enrolled) {
        onNotAvailable();
        return;
      }
      const res = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Confirme sua digital para entrar',
        fallbackLabel: 'Usar PIN do aparelho',
        cancelLabel: 'Cancelar',
        disableDeviceFallback: false,
      });
      if (res.success) onUnlocked();
      else setFailed(true);
    } catch {
      setFailed(true);
    }
  }, [onUnlocked, onNotAvailable]);

  React.useEffect(() => {
    void authenticate();
  }, [authenticate]);

  return (
    <View className="flex-1 items-center justify-center gap-5 bg-hero px-8">
      <Ionicons name="finger-print-outline" size={72} color="#a7f3d0" />
      <Text className="text-3xl font-bold text-white">MyFinance</Text>
      <Text className="text-sm text-emerald-200 text-center">
        {failed ? 'Não foi possível confirmar. Tente de novo.' : 'Toque no sensor para entrar'}
      </Text>
      {failed ? (
        <Pressable
          onPress={() => void authenticate()}
          className="mt-2 rounded-full bg-white/15 px-6 py-3"
        >
          <Text className="text-base font-bold text-white">Tentar de novo</Text>
        </Pressable>
      ) : (
        <ActivityIndicator size="large" color="#a7f3d0" />
      )}
    </View>
  );
}
