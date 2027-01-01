import React from 'react';
import { Text, View } from 'react-native';

/** Selo pill único (Dentro/Fora, Aberto/Fechado): fundo claro, texto forte. */
export function Seal({ label, bg, color }: { label: string; bg: string; color: string }) {
  return (
    <View className="rounded-full" style={{ paddingHorizontal: 8, paddingVertical: 2, backgroundColor: bg }}>
      <Text className="font-extrabold" style={{ fontSize: 11, color }}>{label}</Text>
    </View>
  );
}
