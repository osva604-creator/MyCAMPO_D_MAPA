# Integración del módulo de mapas

## Matriz de paridad con MyCAMPO_D

| Capacidad | Comportamiento de referencia | Requisitos / diferencia de plataforma | Verificación en esta PWA (resultado) |
|---|---|---|---|
| Mapa base | Satélite inicial y calles/relieve; centro `[-26.8871222, -64.9985944]`, zoom 12 | Esri/ArcGIS requiere internet; mosaicos no se descargan. Igual en navegador/PWA y Capacitor | Implementado; ambos builds pasan. No fue posible inspección UI: browser host no disponible |
| Mi ubicación | Geolocation web foreground, alta precisión | HTTPS y permiso del navegador. Capacitor usa plugin nativo; pantalla bloqueada requiere plugin background en dispositivo real | Manejo de permiso implementado; GPS foreground no ejecutado por falta de navegador targetable/dispositivo |
| GIS | GeoJSON/JSON, KML, KMZ, Shapefile ZIP; WGS84, puntos y polígonos | En esta app: navegador web y bibliotecas togeojson/shpjs/fflate. CRS alternativo debe preconvertirse | Test unitario confirma importación GeoJSON/atributos/orden de coordenadas. KML/KMZ/ZIP implementados; carga manual pendiente |
| Entidades | Parcelas, puntos y publicación con selección/atributos | Publicaciones remotas necesitan backend e identidad; el módulo no conoce Supabase | Selección/atributos implementados. Host compilado con semilla compartida; navegación UI no inspeccionada |
| Superficie | Dibujo manual, cierre, hectáreas Turf; recorridos de perímetro y labor | Perímetro requiere GPS preciso y tramo continuo; labor usa ancho en metros; todo es estimado | Unit tests calculan polígono y labor. Dibujo/GPS en pantalla pendientes de prueba manual |
| Registro GPS | Activo/pausado/finalizado, distancia filtrada, precisión, segmentos, recuperación sin inventar continuidad | Browser/PWA no promete segundo plano; MyCAMPO_D usa Capacitor background plugin en móvil nativo. Esta entrega no contiene adaptador Capacitor | Persistencia/recuperación y filtro de fixes implementados; pantalla bloqueada requiere adaptador nativo y teléfono real |
| KMZ/compartir | KMZ con geometría, atributos y superficie; compartir nativo Capacitor o Web Share/download | Web Share requiere navegador compatible; de lo contrario descarga. Capacitor puede pasar su propio adaptador `sharing` | Test valida ZIP y `doc.kml`; Web Share/download implementados; adaptador Capacitor futuro |
| Persistencia | IndexedDB separada de backend y cola remota | MyCAMPO_D usa DB `mycampo-d-map-v1`, outbox idempotente y ámbitos de usuario/organización/permisos. Esta app crea `mycampo-mapa-pwa-v1`, no la modifica | Test confirma registros y borradores en IndexedDB entre instancias. Recarga offline en navegador no ejecutada |
| Permisos/sync | UI filtrada por rol/equipo; servidor valida autorización; operaciones pendientes reintentan idempotentes | En referencia, cambios de equipo y datos compartidos dependen de sesión, RLS y RPC Supabase. La PWA standalone no publica ni sincroniza | UI respeta props y demo tiene editor/solo lectura; builds pasan. La ruta no pudo verificarse en browser; remote sync es contrato futuro |

### Diferencias restantes de esta primera versión

Esta versión no reemplaza aún la pantalla productiva: faltan adjuntar/ver fotos privadas, publicaciones remotas, selector de equipos y miembros responsables, edición arrastrando vértices existentes y filtros administrativos del historial. Los atributos GIS, cultivo/campaña, selección, edición de ficha, capas visibles, fecha del historial, lotes/puntos locales y guardar el resultado de perímetro como lote sí están incluidos. La integración remota debe conectar la cola/outbox de MyCAMPO_D y no marcar compartidos los recorridos.

## Interfaz pública

`MapModule` recibe solo `context`, `adapters` y `onNavigate` opcional. Importar también `@mycampo/map-module/style.css` para aplicar la identidad del módulo; los hosts no dependen del CSS, router ni service worker de la PWA:

```jsx
<MapModule
  context={{
    user: { id: session.user.id, name: profile.name },
    organization: { id: org.id, name: org.name },
    teamId,
    permissions: { view: true, edit: true, manageParcels: canManageMap }
  }}
  adapters={{ storage, location, sharing, sync }}
/>
```

- `storage`: `list(context): Promise<Record[]>`, `save(record, context): Promise<void>`, `remove(id, context): Promise<void>`. El módulo pasa usuario, organización y permisos al adaptador para que el host aísle sus ámbitos.
- `location`: `getCurrentPosition(options)`, `watchPosition(onPosition,onError)`, `clearWatch(id)`. El adaptador nativo puede implementar seguimiento background; el módulo no llama Capacitor directamente.
- `sharing`: `share(file): Promise<'shared'|'downloaded'|'cancelled'>`; `file` es KMZ MIME `application/vnd.google-earth.kmz`.
- `sync` queda reservado para el host. El backend debe revalidar sesión, organización y permisos, y usar operation IDs idempotentes; permisos de UI no son autorización remota.

## Montaje de ruta MyCAMPO_D

Construir/publicar `packages/map-module` como paquete interno versionado; añadirlo a MyCAMPO_D como dependencia local/workspace y montar dentro de su router existente:

```jsx
<Route path="mapa" element={<MapModule
  context={{ user: team.user, organization: team.info.organization,
    teamId, permissions: { view: true, edit: canEdit, manageParcels: canManage(team.access, team.orgId, teamId) } }}
  adapters={{ storage: myCampoStorage, location: myCampoLocation,
    sharing: myCampoShare, sync: myCampoMapSync }}
/>} />
```

Mapeo de referencia: `useMapData` + `mapApi` son el futuro adaptador remoto/sync; `mapStore` y su DB `mycampo-d-map-v1` son almacenamiento local/outbox; `mapRecorder`/`mapTracking` y `nativeLocation` implementan captura/recuperación nativa; `mapGis` y `mapGeometry` corresponden a GIS/superficies. Mantener IDs, GeoJSON [lng,lat], hectáreas, `measurement_type`, estados `active|paused|finished`, identificadores de muestra/operación y `shared:false` de recorridos.

No abrir una nueva DB sobre la existente ni borrar filas para migrar. El adaptador MyCAMPO debe leer los stores `records`, `outbox`, `points` en transacción, preservar operation IDs, secuencias/segmentos y Blob, migrar con copia/verificación/reintento transaccional, y dejar intacto el origen hasta que conteos, hashes de adjuntos y pendientes coincidan. La PWA independiente nunca accede a esa base ni importa datos privados automáticamente. Mantener separación de ámbitos usuario/organización/membresía y los registros de recorridos privados.

Antes de reemplazar pantalla existente: comparar conteos y hashes de DB/outbox, permisos de todos los roles y límites de equipo, foto privada/KMZ, idempotencia tras fallo, recuperación tras cerrar app, RLS del backend, URLs y rutas mobile, GPS foreground/background en Android/iOS reales, service worker único y backups/restauración. No convertir un permiso cacheado en autorización del servidor.

## Añadir una herramienta reutilizable

Implementar la herramienta en `packages/map-module/src/tools/`, exponer un componente/hook pequeño desde el entrypoint y recibir datos/acciones por props o adaptador. Registrar su botón y estado en `MapModule`, guardar sus borradores vía `storage`, añadir permiso explícito si escribe, y probarla desde PWA y demo. Nunca depender de router, contexto de autenticación ni service worker del host.

## Demo de ensamblaje

`apps/host-demo` tiene `BrowserRouter` propio, ruta `/mapa`, adaptador en memoria y control de rol. No importa `vite.config.js` de PWA, manifest ni plugin Workbox: no registra service worker.

## Pruebas manuales de dispositivo

En PWA HTTPS, conceder permiso GPS y registrar en primer plano; comprobar puntos nuevos y precisión. Denegar el permiso para validar mensaje/estado pausado. Cerrar la pestaña durante una captura y reabrir: debe recuperarse como pausada, nunca como activa. La verificación con app minimizada/pantalla bloqueada está pendiente de conectar el adaptador Capacitor y usar teléfono real; el navegador no garantiza esa ejecución.
## Respaldo local

Desde la interfaz se puede descargar un archivo `mycampo-mapa-respaldo-AAAA-MM-DD.json` con formato versionado (`mycampo-mapa-backup`, versión 1), fecha de exportación, ámbito de origen y registros del adaptador activo. Se excluyen borradores del editor y consentimiento interno; los recorridos siempre se serializan como privados. La restauración/importación del respaldo queda pendiente.

## Historial de labores desde Google Drive

El punto de integración es el adaptador del host: `adapters.storage.list(context)` puede combinar los registros locales con una lectura de historial, y `adapters.sync.sync({context, records})` puede actualizar capas desde el backend que controle el host. El paquete no accede directamente a Google Drive y no debe recibir credenciales de Drive.

Para sumar el historial de **Plantación**, **Pulverización con dron** y **Pulverización con máquinas**, incorporar un adaptador del host que normalice las hojas de cálculo a registros GeoJSON con ámbito de organización/equipo, fecha, tipo de labor, lote y atributos de origen. Antes de conectar la carpeta compartida, la oficina debe confirmar el acceso autorizado, los nombres y tipos de columnas, los identificadores de lote y cómo se versionan las planillas. Hasta validar esos archivos y permisos, no hay conexión ni importación automática. Conservar `ID_UNICO` como atributo del registro al importar y exportar KMZ ayuda a reconciliar los lotes con ese historial.
