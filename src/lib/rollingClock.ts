/** Relógio único do número correndo (otimização rodada 6, 2026-12-25).
 *
 * Antes cada valor da Visão Geral (saldo, grupos, contas, cartões) tinha
 * seu próprio requestAnimationFrame e chamava setState a cada quadro por
 * ~1,15s, mesmo quando o valor arredondado não mudava. Agora um relógio só
 * atende todos os valores que correm juntos e só entrega quando o valor
 * arredondado muda — mesmo desenho, mesma duração, mesma curva (easeOut
 * cúbico), sem redesenhar valor igual.
 *
 * Lógica pura (rAF injetável) para a prova contar quadros/entregas. */

export interface RollingAnimation {
  from: number;
  to: number;
  duration: number;
  /** Último valor já desenhado: igual a ele não entrega de novo. */
  last: number;
  onValue: (cents: number) => void;
}

/** Valor no quadro `now` — fórmula idêntica à do rAF individual antigo. */
export function rollingValueAt(
  from: number,
  to: number,
  start: number,
  now: number,
  duration: number
): { value: number; done: boolean } {
  const p = Math.min(1, (now - start) / duration);
  const eased = 1 - Math.pow(1 - p, 3);
  return { value: Math.round(from + (to - from) * eased), done: p >= 1 };
}

export interface RollingClock {
  /** Registra a animação; devolve o cancelamento dela. */
  subscribe: (anim: RollingAnimation) => () => void;
}

export function createRollingClock(
  raf: (cb: (now: number) => void) => number,
  cancel: (id: number) => void
): RollingClock {
  // Animação -> instante do primeiro quadro dela (null até o relógio tickar,
  // igual ao `start` que o rAF individual marcava no primeiro quadro).
  const active = new Map<RollingAnimation, number | null>();
  let rafId: number | null = null;

  const tick = (now: number) => {
    rafId = null;
    for (const [anim, start] of [...active]) {
      const startedAt = start ?? now;
      if (start == null) active.set(anim, startedAt);
      const { value, done } = rollingValueAt(anim.from, anim.to, startedAt, now, anim.duration);
      if (value !== anim.last) {
        anim.last = value;
        anim.onValue(value);
      }
      if (done) active.delete(anim);
    }
    if (active.size > 0 && rafId == null) rafId = raf(tick);
  };

  return {
    subscribe(anim) {
      active.set(anim, null);
      if (rafId == null) rafId = raf(tick);
      return () => {
        active.delete(anim);
        if (active.size === 0 && rafId != null) {
          cancel(rafId);
          rafId = null;
        }
      };
    },
  };
}

/** O relógio compartilhado da tela (um rAF para todos os valores). */
export const rollingClock: RollingClock = createRollingClock(
  (cb) => requestAnimationFrame(cb),
  (id) => cancelAnimationFrame(id)
);
