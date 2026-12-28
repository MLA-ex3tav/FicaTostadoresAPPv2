use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use super::{db_kv_set, unix_secs, Store, DB_FILE};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::path::Path;
use tauri::{AppHandle, Manager, State};

fn copy_documents(source: &Path, target: &Path) -> Result<(), String> {
    if !source.exists() { return Ok(()); }
    std::fs::create_dir_all(target).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(source).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_symlink() { return Err("No se respaldan enlaces externos en documentos.".into()); }
        if kind.is_dir() { copy_documents(&entry.path(), &target.join(entry.file_name()))?; }
        else { std::fs::copy(entry.path(), target.join(entry.file_name())).map_err(|e| e.to_string())?; }
    }
    Ok(())
}

#[tauri::command]
pub fn get_full_backup_dir(app: AppHandle) -> Result<String, String> {
    let path = app.path().app_data_dir().map_err(|e| e.to_string())?.join("backups");
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn full_backup_save(app: AppHandle, state: State<'_, Store>, payload: Value) -> Result<i64, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("No se encontró la carpeta de la aplicación: {e}"))?;
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    write_backup(&base, &conn, payload)
}

/// Respaldos locales que se conservan; al superarlos se eliminan los más antiguos.
const MAX_LOCAL_BACKUPS: usize = 30;

/// Fecha (segundos) de una carpeta `local-<segundos>-<uuid>`. Cualquier otro
/// nombre (nube, incompletos o carpetas del usuario) devuelve None y no se toca.
fn local_backup_time(name: &str) -> Option<u64> {
    let (secs, id) = name.strip_prefix("local-")?.split_once('-')?;
    uuid::Uuid::parse_str(id).ok()?;
    secs.parse().ok()
}

fn prune_local_backups(root: &Path) -> std::io::Result<()> {
    let mut backups = Vec::new();
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        if !entry.file_type()?.is_dir() { continue; }
        if let Some(time) = entry.file_name().to_str().and_then(local_backup_time) {
            backups.push((time, entry.path()));
        }
    }
    backups.sort_by(|a, b| b.cmp(a));
    for (_, path) in backups.into_iter().skip(MAX_LOCAL_BACKUPS) {
        std::fs::remove_dir_all(path)?;
    }
    Ok(())
}

fn write_backup(base: &Path, conn: &Connection, mut payload: Value) -> Result<i64, String> {
    let root = base.join("backups");
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let now = unix_secs();
    let source = if payload["source"] == "local" { "local" } else { "cloud" };
    let name = format!("{}-{}-{}", source, now, uuid::Uuid::new_v4());
    let staging = root.join(format!(".{}-incompleto", name));
    let target = root.join(&name);
    let documents = payload["database"]["documents"].as_object().ok_or("Faltan los datos remotos del respaldo.")?;
    let total = documents.len();
    std::fs::create_dir(&staging).map_err(|e| e.to_string())?;
    // La carpeta permanece marcada como incompleta ante cualquier fallo; nunca reemplaza otra copia.
    let db_path = staging.join(DB_FILE);
    conn.execute("VACUUM INTO ?1", [db_path.to_string_lossy().as_ref()]).map_err(|e| e.to_string())?;
    let backup_db = Connection::open(&db_path).map_err(|e| e.to_string())?;
    let integrity: String = backup_db.query_row("PRAGMA integrity_check", [], |row| row.get(0)).map_err(|e| e.to_string())?;
    if integrity != "ok" { return Err("La copia de la base local no pasó la verificación.".into()); }
    drop(backup_db);
    // Extrae archivos binarios con nombres controlados; datos.json conserva sus rutas y metadatos.
    for (pointer, folder, extension) in [("/database/assets", "Imagenes", "bin"), ("/pdfCache", "PDF-cache", "pdf")] {
        let entries = payload.pointer_mut(pointer).and_then(Value::as_array_mut).ok_or("Falta una sección de archivos del respaldo.")?;
        std::fs::create_dir_all(staging.join(folder)).map_err(|e| e.to_string())?;
        for (index, entry) in entries.iter_mut().enumerate() {
            let encoded = entry["base64"].as_str().ok_or("Archivo sin contenido.")?;
            let bytes = B64.decode(encoded).map_err(|e| e.to_string())?;
            let ext = entry["name"].as_str().and_then(|name| name.rsplit('.').next())
                .filter(|ext| ext.len() <= 8 && ext.chars().all(|c| c.is_ascii_alphanumeric())).unwrap_or(extension);
            let relative = format!("{}/{:06}.{}", folder, index, ext);
            std::fs::write(staging.join(&relative), &bytes).map_err(|e| e.to_string())?;
            let object = entry.as_object_mut().ok_or("Metadatos inválidos.")?;
            object.remove("base64");
            object.insert("file".into(), json!(relative));
            object.insert("bytes".into(), json!(bytes.len()));
        }
    }
    std::fs::write(staging.join("datos.json"), serde_json::to_vec_pretty(&payload).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    copy_documents(&base.join("Cotizaciones"), &staging.join("Cotizaciones"))?;
    copy_documents(&base.join("OT"), &staging.join("OT"))?;
    std::fs::write(staging.join("LEEME.txt"), "Respaldo Fica APPv2\nDatos incluidos, origen (local/nube), última sincronización de solicitudes y preferencias: datos.json\nDatos locales, borradores e historial: fica-store.db\nPDF guardados: Cotizaciones/ y OT/\nLas credenciales del Administrador de credenciales de Windows requieren configurarse nuevamente en otro PC.\nImagenes/: archivos del almacenamiento de la web. PDF-cache/: documentos de la caché. Las URL originales se conservan en datos.json.\n").map_err(|e| e.to_string())?;
    std::fs::write(staging.join("manifest.json"), serde_json::to_vec_pretty(&json!({"schemaVersion":1,"complete":true,"createdAt":now,"source":source,"lastSyncAt":payload["lastSyncAt"],"documents":total,"sqliteIntegrity":"ok","externalFiles":if source == "local" { "Local files only; remote URLs not downloaded" } else { "Blob store and local uploads included" },"credentials":"Windows keyring excluded"})).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&staging, &target).map_err(|e| e.to_string())?;
    db_kv_set(&conn, "pc_master_last_backup_at", &now.to_string())?;
    db_kv_set(&conn, "full_backup_total", &total.to_string())?;
    // La copia nueva ya está completa: si la limpieza falla se reintenta en la próxima.
    if let Err(error) = prune_local_backups(&root) {
        eprintln!("[respaldo] no se pudieron eliminar copias antiguas: {error}");
    }
    Ok(now)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup() -> (std::path::PathBuf, Connection) {
        let root = std::env::temp_dir().join(format!("fica-backup-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let conn = Connection::open(root.join(DB_FILE)).unwrap();
        conn.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL); INSERT INTO kv VALUES ('draft', 'pending', 1);").unwrap();
        (root, conn)
    }
    fn payload() -> Value {
        json!({"database":{"documents":{"quotes/1":{"folio":"CO 00001"}},"assets":[{"name":"a.png","base64":"YQ=="}]},"pdfCache":[]})
    }
    #[test]
    fn snapshot_includes_wal_data_and_binary_files() {
        let (root, conn) = setup();
        write_backup(&root, &conn, payload()).unwrap();
        let folder = std::fs::read_dir(root.join("backups")).unwrap().next().unwrap().unwrap().path();
        let backup = Connection::open(folder.join(DB_FILE)).unwrap();
        let draft: String = backup.query_row("SELECT value FROM kv WHERE key='draft'", [], |row| row.get(0)).unwrap();
        assert_eq!(draft, "pending");
        assert_eq!(std::fs::read(folder.join("Imagenes/000000.png")).unwrap(), b"a");
        assert!(folder.join("manifest.json").exists());
        drop(backup); drop(conn);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn keeps_the_last_30_local_backups_and_nothing_else_is_deleted() {
        let (root, conn) = setup();
        let backups = root.join("backups");
        let named = |prefix: &str, secs: u64| backups.join(format!("{prefix}-{secs}-{}", uuid::Uuid::new_v4()));
        let old: Vec<_> = (1..=35).map(|secs| named("local", secs)).collect();
        let others = [named("cloud", 1), backups.join("local-1-mi-copia"), backups.join("Notas"), backups.join(".local-1-incompleto")];
        for folder in old.iter().chain(&others) { std::fs::create_dir_all(folder.join("OT")).unwrap(); }
        let mut data = payload();
        data["source"] = json!("local");
        write_backup(&root, &conn, data).unwrap();
        // Quedan la copia nueva y las 29 más recientes de las anteriores.
        assert!(old[..6].iter().all(|folder| !folder.exists()));
        assert!(old[6..].iter().all(|folder| folder.exists()));
        assert!(others.iter().all(|folder| folder.exists()));
        assert_eq!(std::fs::read_dir(&backups).unwrap().count(), 30 + others.len());
        drop(conn); std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn failed_copy_never_publishes_a_complete_folder_or_timestamp() {
        let (root, conn) = setup();
        let mut data = payload();
        data["database"]["assets"][0]["base64"] = json!("invalid!");
        assert!(write_backup(&root, &conn, data).is_err());
        let folder = std::fs::read_dir(root.join("backups")).unwrap().next().unwrap().unwrap().path();
        assert!(folder.file_name().unwrap().to_string_lossy().ends_with("incompleto"));
        assert!(!folder.join("manifest.json").exists());
        assert_eq!(super::super::db_kv_get(&conn, "pc_master_last_backup_at").unwrap(), None);
        drop(conn); std::fs::remove_dir_all(root).unwrap();
    }
}
