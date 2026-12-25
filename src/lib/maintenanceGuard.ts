/**
 * Guarda ÚNICA da manutenção (otimização rodada 3, 2026-12-25).
 *
 * Arranque (services/index) e Fluxo faziam o mesmo trabalho — promover
 * pendências, gerar previsão da poupança, materializar fixas/parcelas —
 * cada um com sua guarda, e o arranque fora da fila de cargas: os dois
 * podiam rodar juntos na mesma conexão SQLite e, no mínimo, o segundo
 * repetia as consultas do primeiro em toda abertura.
 *
 * Agora quem chega primeiro faz; o outro lê a guarda e pula:
 *  · rotina global (promoção, poupança, recorrências vencidas): uma vez
 *    por DIA, com voo único se os dois chamarem ao mesmo tempo. Falha
 *    não marca como feita — o próximo chamador tenta de novo (antes, se
 *    o arranque falhasse, o Fluxo repetia; isso continua valendo).
 *  · cobertura de materialização: maior mês já materializado hoje
 *    (previsão de fixa, ciclo anual e parcela são "até o mês"). O
 *    arranque cobre até o horizonte (mês atual + 2); o Fluxo, até o mês
 *    visto. Quem pede mês já coberto não refaz.
 *
 * A guarda é só de sessão (memória): fechar e abrir o app refaz a
 * manutenção uma vez, como antes. Virada de dia rearma sozinha pela
 * chave do dia — o Fluxo não precisa resetar nada aqui.
 */

import { todaySP } from './dates';

interface RotinaFeita {
  day: string;
  /** Promessa em voo ou já resolvida com o resultado da rotina. */
  promise: Promise<unknown>;
}

const rotinas = new Map<string, RotinaFeita>();

/**
 * Roda `fn` uma vez por dia por chave; chamador seguinte no mesmo dia
 * recebe o resultado da primeira (sem rodar de novo). Se `fn` falhar, a
 * marca sai e o erro sobe para quem chamou — a próxima chamada tenta.
 */
export function runMaintenanceOncePerDay<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const day = todaySP();
  const feita = rotinas.get(key);
  if (feita && feita.day === day) return feita.promise as Promise<T>;
  const promise = (async () => fn())();
  rotinas.set(key, { day, promise });
  // Falha não fica marcada: sem isso, um erro transitório do arranque
  // impediria o Fluxo de tentar a mesma rotina na mesma abertura.
  promise.catch(() => {
    if (rotinas.get(key)?.promise === promise) rotinas.delete(key);
  });
  return promise;
}

let cobertura: { month: string; day: string } | null = null;

/** Maior mês já materializado hoje (previsão/ciclo/parcela), ou null. */
export function maintenanceCoveredThrough(): string | null {
  return cobertura && cobertura.day === todaySP() ? cobertura.month : null;
}

/** Registra materialização feita até `month` (só avança, nunca volta). */
export function markMaintenanceCovered(month: string): void {
  const day = todaySP();
  if (!cobertura || cobertura.day !== day || month > cobertura.month) {
    cobertura = { month, day };
  }
}

/**
 * Rodada 5: a Fatura materializa parcela/fixa até o mês visto sem
 * marcar a cobertura acima (ela não faz ciclo anual — marcar faria
 * o Fluxo pular o ciclo). Sem esta marca, a poda do arranque
 * (previsão além do horizonte) podia apagar, sem bump, item que a
 * Fatura acabou de materializar e fotografar — número velho na
 * foto. Com a marca, a poda fica para o próximo arranque, igual à
 * guarda do Fluxo que materializou além do horizonte.
 */
let alemDoHorizonteDay: string | null = null;

export function marcarMaterializadoAlemDoHorizonte(): void {
  alemDoHorizonteDay = todaySP();
}

export function materializadoAlemDoHorizonte(): boolean {
  return alemDoHorizonteDay === todaySP();
}
