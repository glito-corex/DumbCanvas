use napi_derive::napi;
use windows::core::*;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::WindowsAndMessaging::*;

// Définition de la classe de fenêtre (une seule fois)
unsafe fn register_window_class(hinstance: HINSTANCE) -> Result<()> {
    let class_name = w!("WinNativeClass");
    
    let wc = WNDCLASSW {
        style: CS_HREDRAW | CS_VREDRAW,
        lpfnWndProc: Some(window_proc),
        hInstance: hinstance,
        hCursor: LoadCursorW(None, IDC_ARROW)?,
        hbrBackground: (COLOR_WINDOW + 1) as HBRUSH,
        lpszClassName: class_name,
        ..Default::default()
    };

    if RegisterClassW(&wc) == 0 {
        return Err(Error::from_win32());
    }
    Ok(())
}

// Procédure de fenêtre : gère les messages (fermeture, etc.)
extern "system" fn window_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_DESTROY => {
                PostQuitMessage(0);
                LRESULT(0)
            }
            // Ici tu peux ajouter tes propres messages pour le design (WM_PAINT, WM_COMMAND...)
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }
}

#[napi]
pub fn run_window(title: String) -> napi::Result<()> {
    unsafe {
        let hinstance = GetModuleHandleW(None)?;
        
        // Enregistre la classe (si déjà fait, on ignore l'erreur)
        let _ = register_window_class(hinstance);

        let title_wide: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
        let class_name = w!("WinNativeClass");

        // Crée la fenêtre
        let hwnd = CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            class_name,
            PCWSTR(title_wide.as_ptr()),
            WS_OVERLAPPEDWINDOW | WS_VISIBLE,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            800,
            600,
            None,
            None,
            hinstance,
            None,
        )?;

        if hwnd.0 == 0 {
            return Err(napi::Error::from_reason("Échec de la création de la fenêtre"));
        }

        // Boucle de messages (bloquant pour Node)
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    Ok(())
}