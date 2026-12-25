/**
 * Foto de mês já visitado (otimização rodada 5, 2026-12-25 — mesmo
 * desenho da foto do Fluxo): voltar a um mês pintado custa ZERO
 * consultas. A chave leva cartão + mês + dataVersion + dia:
 *  · qualquer gravação dá bump (dataVersion muda) e a foto velha
 *    nunca é lida de novo — número velho não volta;
 *  · virada de dia também invalida (status da fatura e limite
 *    dependem de "hoje"), mesmo sem gravação nenhuma.
 * Teto com LRU igual ao Fluxo (24): mês menos usado sai e, se
 * pedido de novo, recarrega o mesmo valor do banco.
 */
export class MonthSnapshotCache<T> {
  private map = new Map<string, T>();

  constructor(private maxEntries = 24) {}

  static key(id: string, month: string, dataVersion: number, day: string): string {
    return `${id}|${month}|${dataVersion}|${day}`;
  }

  /** Acerto renova a posição (LRU) e devolve a foto guardada. */
  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (hit === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  set(key: string, value: T): void {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  get size(): number {
    return this.map.size;
  }
}
