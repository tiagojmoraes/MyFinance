/**
 * Barreira 2026-12-25: tela não fala com o banco.
 * Falha se app/ usar driver cru (services.db/svc.db) ou escrever SQL.
 * Exceção temporária conhecida: validação de arquivo de restauração em
 * Ajustes (segunda conexão), removida na rodada do contrato do driver.
 */
const fs = require('fs');
const path = require('path');

const ALLOW = [
  { file: 'app/(tabs)/ajustes.tsx', pattern: /PRAGMA quick_check|sqlite_master/ },
];
let bad = 0;
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(e.name)) {
      const rel = p.replace(/\\/g, '/');
      fs.readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
        const hit = /\b(services|svc)\.db\b|\b(SELECT|INSERT INTO|DELETE FROM|PRAGMA)\b/.test(line);
        if (!hit) return;
        if (ALLOW.some((a) => rel.endsWith(a.file) && a.pattern.test(line))) return;
        console.error(`${rel}:${i + 1}: ${line.trim()}`);
        bad++;
      });
    }
  }
}
walk(path.join(__dirname, '..', 'app'));
if (bad) {
  console.error(`Barreira furada em ${bad} lugar(es): tela pede serviço, não banco.`);
  process.exit(1);
}
console.log('Barreira ok: nenhuma tela usa driver nem escreve SQL.');
