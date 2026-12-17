# MyCAMPO · Mapa

PWA independiente y paquete React reutilizable para el módulo de mapas. El proyecto se mantiene separado de `MyCAMPO_D`; usa el mismo estilo visual y lógica/modelos GIS como referencia. No incluye credenciales ni configuración de backend.

## Arrancar en PowerShell

```powershell
cd C:\Users\dmoya\Documents\GitHub\MyCAMPO_Mapa
npm.cmd install
npm.cmd run dev
```

Abrir `http://localhost:5173`. Para ensamblaje en el host simulado: ejecutar `npm.cmd run dev:host` y abrir `http://localhost:5174/mapa`. Build y pruebas: `npm.cmd run build` y `npm.cmd test`.

La PWA independiente guarda datos en IndexedDB `mycampo-mapa-pwa-v1`, en modo local sin login/backend. El mapa base usa mosaicos Esri y requiere conexión; capas GIS y registros guardados pueden seguirse consultando offline después de la primera carga. GPS web requiere permiso y página activa. El modo navegador no garantiza registro con pantalla bloqueada.

Contrato y matriz de paridad: [docs/INTEGRACION.md](docs/INTEGRACION.md).
