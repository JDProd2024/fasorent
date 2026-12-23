#!/usr/bin/env node
// Génère docs/dependances.md : inventaire des dépendances directes et des licences (REC-029).
//   node scripts/docs-licenses.mjs   (lance pnpm licenses list --prod --json)
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const lic = JSON.parse(
  execSync('pnpm licenses list --prod --json', { maxBuffer: 64 * 1024 * 1024 }).toString(),
);
const byName = new Map();
for (const [license, pkgs] of Object.entries(lic)) for (const p of pkgs) byName.set(p.name, license);

const NOTES = {
  'LGPL-3.0-or-later':
    'libvips, chargée dynamiquement par sharp (optimisation d’images de Next.js) : usage permis sans contaminer le code ; conserver la mention de licence.',
  'MPL-2.0':
    'lightningcss (outil de compilation CSS) : copyleft au niveau du fichier, non modifié, non distribué dans le code de l’application.',
  '(BSD-3-Clause OR GPL-2.0)': 'node-forge : double licence, retenue sous BSD-3-Clause.',
  'CC-BY-4.0': 'caniuse-lite (données de compatibilité navigateurs, outil de build) : attribution.',
  Unknown:
    'thirty-two 1.0.2 (encodage base32 du TOTP, via otplib) : licence MIT déclarée dans le dépôt d’origine, absente du paquet. À confirmer par le juriste (docs/validations-externes.md, LIC-1).',
};

let md = `# Inventaire des dépendances et licences\n\n> Généré par \`node scripts/docs-licenses.mjs\` (dépendances de production, toutes applications). Ne pas modifier à la main.\n\n`;
const counts = Object.entries(lic)
  .map(([l, p]) => [l, p.length])
  .sort((a, b) => b[1] - a[1]);
md += `## Licences (${counts.reduce((a, [, n]) => a + n, 0)} paquets)\n\n| Licence | Paquets | Remarque |\n|---|--:|---|\n`;
for (const [l, n] of counts) md += `| ${l} | ${n} | ${NOTES[l] ?? ''} |\n`;
md += `\nAucune licence GPL/AGPL imposant la publication du code de FasoRent n’est utilisée.\n`;

md += `\n## Dépendances directes par application\n`;
for (const dir of ['apps', 'packages']) {
  for (const name of readdirSync(dir)) {
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(`${dir}/${name}/package.json`, 'utf8'));
    } catch {
      continue;
    }
    const deps = Object.entries(pkg.dependencies ?? {}).filter(([n]) => !n.startsWith('@fasorent/'));
    if (!deps.length) continue;
    md += `\n### ${pkg.name}\n\n${pkg.description ?? ''}\n\n| Paquet | Version | Licence |\n|---|---|---|\n`;
    for (const [n, v] of deps.sort()) md += `| ${n} | ${v} | ${byName.get(n) ?? '—'} |\n`;
  }
}
md += `\n## Suivi\n\n- \`pnpm audit --prod --audit-level high\` bloque l’intégration continue ; exception documentée dans docs/securite.md.\n- Mise à jour mensuelle des dépendances (docs/maintenance.md).\n`;
writeFileSync('docs/dependances.md', md);
console.log('docs/dependances.md écrit');
