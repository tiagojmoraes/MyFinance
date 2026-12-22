/**
 * ToastHost — renderizador dos avisos não-bloqueantes (v19, "zero popups").
 *
 * Montado UMA VEZ no layout raiz (app/_layout.tsx). Recebe os avisos enviados
 * por showToast() (src/lib/toast.ts) e mostra um pill discreto na parte de
 * baixo da tela, acima do rodapé — some sozinho, sem botão, sem interrupção.
 *
 * Regras do requisito:
 *  · NENHUMA ação pede confirmação: os popups foram removidos de todo o app.
 *  · Este aviso NÃO rouba o foco e NÃO bloqueia o toque na interface.
 *  · Erros de validação/execução também vêm aqui (estilo vermelho), nunca em
 *    Alert.alert.
 */

import React from 'react';
import { Animated, Text, View } from 'react-native';
import { setToastListener, type ToastKind } from '../lib/toast';

interface Item {
  id: number;
  message: string;
  kind: ToastKind;
}

let nextId = 1;

export function ToastHost() {
  // v138 (item 65): FILA de avisos — um não apaga o anterior; cada um some
  // no seu tempo (erro fica 6 s, antes 3,5 s) e o próximo aparece em seguida.
  const [items, setItems] = React.useState<Item[]>([]);
  const opacityRef = React.useRef<Animated.Value | null>(null);
  if (opacityRef.current === null) opacityRef.current = new Animated.Value(0);
  const opacity = opacityRef.current;
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    setToastListener((message, kind) => {
      setItems((cur) => [...cur, { id: nextId++, message, kind }]);
    });
    return () => setToastListener(null);
  }, []);

  const item = items[0] ?? null;

  React.useEffect(() => {
    if (!item) return;
    Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true }).start();
    // Erro fica 6 s na tela (antes sumia em 3,5 s, sem dar tempo de ler).
    const ms = item.kind === 'err' ? 6000 : 3500;
    timer.current = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: 240, useNativeDriver: true }).start(() => {
        setItems((cur) => cur.filter((it) => it.id !== item.id));
      });
    }, ms);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [item, opacity]);

  if (!item) return null;
  const isErr = item.kind === 'err';
  return (
    <View pointerEvents="none" className="absolute left-0 right-0 bottom-24 items-center z-50">
      <Animated.View
        style={{ opacity }}
        className={`max-w-[85%] rounded-full px-4 py-2.5 shadow-lg ${isErr ? 'bg-rose-600' : 'bg-slate-900'}`}
      >
        <Text className={`text-sm font-semibold text-center ${isErr ? 'text-white' : 'text-white'}`} numberOfLines={3}>
          {isErr ? `⚠ ${item.message}` : `✓ ${item.message}`}
        </Text>
      </Animated.View>
    </View>
  );
}
