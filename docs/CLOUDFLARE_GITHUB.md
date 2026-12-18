# GitHub y Cloudflare Worker

El repositorio conectado al Worker `mycampo-d-mapa` es `osva604-creator/MyCAMPO_D_MAPA`, rama `main`. GitHub no distingue mayúsculas y minúsculas en el nombre del repositorio.

Cloudflare Workers Builds debe usar la raíz `/`, con estos comandos:

- Build: `npm run build --workspace @mycampo/map-pwa`
- Deploy: `npx wrangler deploy --config wrangler.jsonc`

El build produce la PWA en `dist/`, y `wrangler.jsonc` publica esos assets con fallback de aplicación de una sola página. El demo de integración se compila en `apps/host-demo/dist/` para verificar el montaje del módulo; esa salida no se publica en el Worker.

El Worker está conectado directamente al repositorio mediante Workers Builds. Wrangler puede publicar desde una terminal autenticada con `npm run deploy`. Las credenciales de Cloudflare se guardan en el panel o en el entorno de ejecución; nunca en el frontend ni en Git.

La integración con Cloudflare Pages ya no se usa para este Worker.
