#!/usr/bin/env bash
# LCP et scores Lighthouse des pages publiques (§15.1, REC-027), profil mobile par défaut
# (4G lente simulée, processeur ralenti 4×), 3 passages par page ; l'API doit avoir les données de démonstration.
#   SITE=http://localhost:3001 API=http://localhost:3000 CHROME_PATH=/chemin/chrome infra/perf/lighthouse.sh
set -euo pipefail
SITE="${SITE:-http://localhost:3001}"
API="${API:-http://localhost:3000}"
RUNS="${RUNS:-3}"
out="$(mktemp -d)"
id=$(curl -s "$API/api/v1/search?q=chapiteau" | node -e "process.stdin.on('data',d=>console.log(JSON.parse(d).items[0].id))")
owner=$(curl -s "$API/api/v1/listings/$id" | node -e "process.stdin.on('data',d=>console.log(JSON.parse(d).owner.id))")
for page in "/" "/recherche?q=chaises" "/annonces/$id" "/proprietaires/$owner" "/connexion"; do
  for run in $(seq 1 "$RUNS"); do
    npx -y lighthouse@13 "$SITE$page" --quiet --chrome-flags="--headless=new --no-sandbox" \
      --output=json --output-path="$out/r.json" >/dev/null 2>&1
    node -e "
      const d=require('$out/r.json'),a=d.audits;
      const s=Object.entries(d.categories).map(([k,v])=>k+'='+Math.round(v.score*100)).join(' ');
      console.log('$page'.split('?')[0], $run, 'LCP='+Math.round(a['largest-contentful-paint'].numericValue)+'ms',
        'TBT='+Math.round(a['total-blocking-time'].numericValue)+'ms', 'CLS='+a['cumulative-layout-shift'].numericValue.toFixed(3), s)"
  done
done
