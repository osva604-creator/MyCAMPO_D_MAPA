# GitHub + Cloudflare Pages

## Estado

El código está preparado para alojarse como sitio estático. La PWA compila en la carpeta `dist` de la raíz del repositorio. El proyecto `MyCAMPO Mapa` creado en ChatGPT Sites tiene un repositorio Git propio; no es una conexión con la cuenta personal de Cloudflare.

## Conectar el repositorio

1. Crear en GitHub un repositorio privado llamado `MyCAMPO_Mapa_Cloudflare` bajo la cuenta `osva604-creator`.
2. Subir la rama `main` de este proyecto.
3. En el dashboard de Cloudflare, abrir **Workers & Pages → Create application → Pages → Connect to Git** y autorizar la instalación de Cloudflare para ese repositorio.
4. Configurar el build:
   - Rama de producción: `main`
   - Directorio raíz: `/`
   - Comando de build: `npm ci && npm run build --workspace @mycampo/map-pwa`
   - Directorio de salida: `dist`
5. Guardar y desplegar. Cloudflare Pages publicará automáticamente cada nuevo push a `main` y podrá crear previews para otras ramas.

La cuenta de Cloudflare debe ser la del propietario que va a administrar el sitio. No compartas tokens en el repositorio ni en el chat; la integración GitHub de Pages gestiona la autorización desde el dashboard.

## Bloqueo actual

El conector GitHub disponible permite leer repositorios y enviar cambios a repos existentes, pero no crear repositorios. El navegador integrado no está disponible en esta sesión. Cuando el repo privado exista, pasar su URL para subir esta copia y seguir con la conexión de Pages.
## Publicación automática con GitHub Actions

El workflow `.github/workflows/deploy-cloudflare-pages.yml` construye la PWA y despliega `dist` en Cloudflare Pages cada vez que cambia `main`. Antes del primer despliegue, crear en la cuenta de Cloudflare un proyecto Pages llamado `mycampo-mapa` y agregar estos secretos en **GitHub → Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_ACCOUNT_ID`: identificador de la cuenta Cloudflare.
- `CLOUDFLARE_API_TOKEN`: token de cuenta con permiso **Cloudflare Pages: Edit**.

El token queda en los secretos del repositorio y el workflow solo publica desde `main`. También puede iniciarse manualmente desde la pestaña **Actions**. Esta vía de GitHub Actions usa Direct Upload; el dashboard del proyecto Pages debe crearse primero en la cuenta del usuario.
