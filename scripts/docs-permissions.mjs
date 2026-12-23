#!/usr/bin/env node
// Génère docs/permissions.md depuis packages/types (source de vérité des rôles) :
//   pnpm --filter @fasorent/types build && node scripts/docs-permissions.mjs
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const t = createRequire(import.meta.url)('../packages/types/dist/rbac.js');
const perms = Object.values(t.Permission);
const yes = (b) => (b ? '✔' : '');
let md = `# Rôles et permissions\n\n> Généré par \`node scripts/docs-permissions.mjs\` depuis \`packages/types/src/rbac.ts\` (source de vérité recopiée en base par le seed et utilisée par les décorateurs de l'API). Ne pas modifier à la main.\n\n`;
md += `## Rôles de plateforme (équipes FasoRent et partenaires)\n\nUn compte sans rôle est un utilisateur ordinaire, à la fois locataire et propriétaire ; ses droits viennent de la propriété des ressources et de ses organisations. \\* = second facteur (TOTP) obligatoire : sans lui, toute route protégée répond \`MFA_ENROLLMENT_REQUIRED\`.\n\n`;
md += `| Rôle | Nom | MFA |\n|---|---|---|\n`;
for (const r of t.ROLES) md += `| \`${r.key}\` | ${r.name} | ${r.requiresMfa ? 'obligatoire' : ''} |\n`;
md += `\n## Matrice permissions × rôles\n\n| Permission | Description | ${t.ROLES.map((r) => `\`${r.key}\`${r.requiresMfa ? '\\*' : ''}`).join(' | ')} |\n|---|---|${t.ROLES.map(() => ':-:').join('|')}|\n`;
for (const p of perms)
  md += `| \`${p}\` | ${t.PERMISSION_DESCRIPTIONS[p] ?? ''} | ${t.ROLES.map((r) => yes(r.permissions.includes(p))).join(' | ')} |\n`;
const caps = Object.values(t.OrgCapability);
const orgRoles = Object.keys(t.ORG_ROLE_CAPABILITIES);
md += `\n## Rôles dans une organisation (espace professionnel)\n\nUn membre rattaché à une agence ne voit et ne gère que les annonces et réservations de son agence.\n\n| Capacité | ${orgRoles.map((r) => `\`${r}\``).join(' | ')} |\n|---|${orgRoles.map(() => ':-:').join('|')}|\n`;
for (const c of caps)
  md += `| \`${c}\` | ${orgRoles.map((r) => yes(t.ORG_ROLE_CAPABILITIES[r].includes(c))).join(' | ')} |\n`;
md += `\n## Règles transverses\n\n- Toute décision du back-office porte une justification (10 à 500 caractères) et est inscrite au journal d'administration, immuable en base (trigger).\n- Un agent ne valide jamais sa propre demande (versement, remboursement) : contrôlé côté serveur.\n- La consultation d'une pièce d'identité est journalisée (qui, quand, quel document).\n- Le menu du back-office n'affiche que les écrans permis ; le serveur refuse de toute façon le reste (403).\n`;
writeFileSync(new URL('../docs/permissions.md', import.meta.url), md);
console.log('docs/permissions.md écrit');
