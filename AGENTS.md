# Reglas del proyecto (agentes)

## Clave de firma de actualizaciones (OBLIGATORIO — NO CAMBIAR)

- **NUNCA** regenerar, eliminar ni cambiar la clave de firma de actualizaciones de Tauri (minisign).
- La clave pública (`pubkey` en `src-tauri/tauri.conf.json`) debe permanecer siempre igual.
- La clave privada está respaldada en `C:\Users\esold\.mlahub\fica-appv2-signing.key` y en el Credential Manager de MLAHUB.
- Si la clave se pierde o cambia, todos los clientes instalados pierden la actualización automática y hay que reinstalarlos a mano. Evitarlo siempre.
- Si se necesita firmar en otra máquina, **copiar la clave desde el respaldo**; nunca generar una nueva.

## Actualizaciones

- El `latest.json` (manifiesto del updater) debe subirse a cada release junto al instalador y las firmas `.sig`.
- Mantener los endpoints del updater estables.

## Interfaz

- **Sin pills para nada**: ningún estado, etiqueta, folio, dato ni versión se muestra dentro de una cápsula (fondo redondeado tipo pill, borde cerrado o `border-radius: 999px`). Se usa texto plano con color semántico y, si acaso, una flecha o separador.
- Esta regla aplica a toda la app y está detallada en `design.md`.

