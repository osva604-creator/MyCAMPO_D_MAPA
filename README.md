# MyCAMPO · Mapa

PWA independiente y paquete React reutilizable para el módulo de mapas. El proyecto se mantiene separado de `MyCAMPO_D`; comparte su identidad visual y contratos GIS, pero su autenticación, inventario, permisos y datos viven en un proyecto Supabase independiente. El paquete `packages/map-module` no depende de Supabase ni del router de la PWA.

## Arrancar en PowerShell

```powershell
cd C:\Users\dmoya\Documents\GitHub\MyCAMPO_Mapa
npm.cmd install
npm.cmd run dev
```

Abrir `http://localhost:5173`. Para ensamblaje en el host simulado: ejecutar `npm.cmd run dev:host` y abrir `http://localhost:5174/mapa`. Build y pruebas: `npm.cmd run build` y `npm.cmd test`.

La PWA productiva usa Supabase para autenticación, inventario oficial, historial de labores y roles; recorridos y registros personales permanecen en IndexedDB `mycampo-mapa-pwa-v1`. El mapa base usa mosaicos Esri y requiere conexión; capas GIS y registros guardados pueden seguirse consultando offline después de la primera carga. GPS web requiere permiso y página activa. El modo navegador no garantiza registro con pantalla bloqueada. Para build local, copiá `apps/pwa/.env.example` como `apps/pwa/.env.local` y configurá la URL y publishable key del proyecto separado. No uses una `service_role` key en Vite.

Contrato y matriz de paridad: [docs/INTEGRACION.md](docs/INTEGRACION.md).
