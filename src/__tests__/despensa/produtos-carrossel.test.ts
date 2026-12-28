/**
 * v103 — Tela Catálogo de Produto (carrossel com 3 abas + sub-seletor Com/Sem).
 *
 * Lê o fonte de `app/produtos.tsx` e verifica as abas e os campos da regra
 * (origin, stock_control, status) — sem renderizar React (teste barato, sem
 * React Native Testing Library). v101 tinha 4 abas; a v103 reuniu Com/Sem
 * dentro de CLASSIFICADOS (v106 transformou a separação em sub-seletor).
 */
import * as fs from 'fs';
import * as path from 'path';

const root = path.join(__dirname, '..', '..', '..');
const src = fs.readFileSync(path.join(root, 'app', 'produtos.tsx'), 'utf8');

describe('v103 — app/produtos.tsx: carrossel com 3 abas', () => {
  test('renderiza Segmented<Tab> com as 3 abas', () => {
    expect(src).toMatch(/<Segmented<Tab> options=\{tabOptions\} value=\{tab\} onChange=\{\(t\) => \{ resetWindow\(\); setTab\(t\); \}\}/);
    expect(src).toContain("value: 'PENDENTES'");
    expect(src).toContain("value: 'CLASSIFICADOS'");
    expect(src).toContain("value: 'INATIVO'");
  });
  test('rótulos das 3 abas estão escritos em português', () => {
    expect(src).toMatch(/Pendentes\s*\(/);
    expect(src).toMatch(/Classificados\s*\(/);
    expect(src).toMatch(/Inativos \(\$\{/);
  });
  test('Classificados é lista única, sem Com/Sem estoque (catálogo não envolve estoque)', () => {
    expect(src).not.toContain("<Segmented<'COM' | 'SEM'>");
    expect(src).toContain('Classificados');
    expect(src).toContain('é uma lista única (sem o Com/Sem Estoque da v106)');
  });
  test('filtro exige origin=USER e ativo (AUTO-NFCE não entra em Classificados)', () => {
    expect(src).toContain("(p.origin ?? 'NFCE') === 'USER'");
    expect(src).toContain("if ((p.status ?? 'ATIVO') === 'INATIVO') inactive.push(p);");
    expect(src).toContain('else if ((p.origin ?? \'NFCE\') === \'USER\') classified.push(p);');
  });
  test('ProductRow declarado com campo origin (v101)', () => {
    expect(src).toMatch(/origin\?:\s*'USER'\s*\|\s*'NFCE'\s*\|\s*null/);
  });
});
