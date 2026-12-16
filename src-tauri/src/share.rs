use tauri::{Manager, WebviewWindow};

#[tauri::command]
pub async fn share_pdf(window: WebviewWindow, file_name: String, base64_data: String) -> Result<(), String> {
    #[cfg(not(windows))]
    { let _ = (window, file_name, base64_data); Err("Compartir archivos no está disponible en este sistema.".into()) }
    #[cfg(windows)]
    {
        use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
        use windows::core::HSTRING;
        use windows::Storage::StorageFile;
        if file_name.is_empty() || file_name.contains(['/', '\\', ':']) || !file_name.to_lowercase().ends_with(".pdf") {
            return Err("Nombre de PDF inválido.".into());
        }
        let bytes = B64.decode(base64_data).map_err(|e| e.to_string())?;
        if !bytes.starts_with(b"%PDF-") { return Err("El archivo no es un PDF válido.".into()); }
        let folder = window.app_handle().path().app_cache_dir().map_err(|e| e.to_string())?
            .join("shared-pdfs").join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let path = folder.join(&file_name);
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path.to_string_lossy().as_ref()))
            .map_err(|e| e.to_string())?.get().map_err(|e| e.to_string())?;
        let file = windows::core::AgileReference::new(&file).map_err(|e| e.to_string())?;
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        let (tx, rx) = std::sync::mpsc::channel();
        window.run_on_main_thread(move || { let _ = tx.send(show_share(hwnd, file_name, file).map_err(|e| e.to_string())); }).map_err(|e| e.to_string())?;
        rx.recv().map_err(|e| e.to_string())?
    }
}

#[cfg(windows)]
fn show_share(hwnd: isize, title: String, file: windows::core::AgileReference<windows::Storage::StorageFile>) -> windows::core::Result<()> {
    use windows::{ApplicationModel::DataTransfer::{DataTransferManager, DataRequestedEventArgs}, Foundation::TypedEventHandler, Win32::{Foundation::HWND, UI::Shell::IDataTransferManagerInterop}};
    use windows::core::{HSTRING, Interface};
    thread_local! { static ACTIVE: std::cell::RefCell<Option<(DataTransferManager, i64)>> = const { std::cell::RefCell::new(None) }; }
    let interop: IDataTransferManagerInterop = windows::core::factory::<DataTransferManager, IDataTransferManagerInterop>()?;
    let hwnd = HWND(hwnd as *mut _);
    let manager: DataTransferManager = unsafe { interop.GetForWindow(hwnd)? };
    ACTIVE.with(|active| {
        if let Some((old, token)) = active.borrow_mut().take() { let _ = old.RemoveDataRequested(token); }
    });
    let token = manager.DataRequested(&TypedEventHandler::<DataTransferManager, DataRequestedEventArgs>::new(move |_, args| {
        let args = args.as_ref().ok_or_else(|| windows::core::Error::new(windows::core::HRESULT(0x80004003u32 as i32), "No se recibió la solicitud de compartir"))?;
        let data = args.Request()?.Data()?;
        data.Properties()?.SetTitle(&HSTRING::from(&title))?;
        let files: windows_collections::IIterable<windows::Storage::IStorageItem> = vec![Some(file.resolve()?.cast()?)].into();
        data.SetStorageItemsReadOnly(&files)?;
        Ok(())
    }))?;
    ACTIVE.with(|active| *active.borrow_mut() = Some((manager, token)));
    unsafe { interop.ShowShareUIForWindow(hwnd) }
}
