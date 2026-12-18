# GitHub Actions y Cloudflare Worker

El repositorio de origen es `osva604-creator/MyCAMPO_D_MAPA`, rama `main`. El nombre no distingue mayúsculas y minúsculas en GitHub; corresponde al destino `osva604-creator/mycampo-d-mapa` informado por el Worker `mycampo-d-mapa`.

La PWA compila en `dist/` desde la raíz. `wrangler.jsonc` configura esa carpeta como assets estáticos y resuelve rutas de la PWA con el fallback de una sola página. El demo de integración se compila en `apps/host-demo/dist/` y no se publica.

El workflow `.github/workflows/deploy-cloudflare-worker.yml` instala el lockfile, compila la PWA, comprueba el manifiesto y el service worker y despliega con `wrangler deploy --config wrangler.jsonc`. Configurá `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID` como secretos de Actions. El token necesita permiso de edición de Workers Scripts. También se puede publicar localmente con `npm run deploy` tras autenticar Wrangler.

No hay credenciales en el frontend ni en Git. El deployment independiente de Cloudflare Pages ya no se usa para este Worker.
