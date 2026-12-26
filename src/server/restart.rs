//! 进程重启调度：由后台/首次部署页的「重启引擎」按钮调用。
//!
//! - 在 systemd / PM2 / 容器等进程守护下：只退出当前进程，交给守护策略拉起；
//! - 在本地直接用二进制运行时：直接用同一可执行文件与参数拉起新进程（通过环境变量
//!   `MOLECULE_RESTART_DELAY_MS` 让新进程延迟绑定端口），再退出自己；这样不依赖
//!   shell 引号/进程管理器，Windows 与非守护 Linux 上点按钮也能自动重启。
//!
//! Windows 注意：Rust 标准库的 `Command::spawn` 会以可继承句柄方式创建子进程，
//! 子进程会继承父进程的监听套接字，导致自己再绑定同一端口时报 10048/10013。
//! 因此 Windows 本地重启改为直接调用 `CreateProcessW` 且 `bInheritHandles = FALSE`。
use std::time::Duration;

fn is_supervised() -> bool {
    // systemd 会为服务进程注入 INVOCATION_ID；PM2 注入 PM2_HOME；容器常注入 container。
    std::env::var_os("INVOCATION_ID").is_some()
        || std::env::var_os("JOURNAL_STREAM").is_some()
        || std::env::var_os("PM2_HOME").is_some()
        || std::env::var_os("container").is_some()
        || std::env::var_os("KUBERNETES_SERVICE_HOST").is_some()
}

fn spawn_log(msg: &str) {
    use std::io::Write;
    let dir = std::env::current_dir().unwrap_or_default().join("logs");
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("engine-restart.log"))
    {
        let _ = writeln!(
            f,
            "{} [pid {}] {}",
            chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
            std::process::id(),
            msg
        );
    }
}

#[cfg(windows)]
fn spawn_self_with_delay() -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, CREATE_BREAKAWAY_FROM_JOB, CREATE_NEW_PROCESS_GROUP,
        CREATE_UNICODE_ENVIRONMENT, DETACHED_PROCESS, PROCESS_INFORMATION, STARTUPINFOW,
    };

    fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn quote_arg(s: &std::ffi::OsStr) -> String {
        let t = s.to_string_lossy();
        if !t.is_empty() && !t.chars().any(|c| c == ' ' || c == '\t' || c == '"') {
            t.into_owned()
        } else {
            format!("\"{}\"", t.replace('"', "\\\""))
        }
    }

    let exe = std::env::current_exe().map_err(|e| format!("无法定位引擎程序路径: {e}"))?;
    let cwd = std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    let args: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
    spawn_log(&format!(
        "准备重启（无句柄继承）：exe={} cwd={} args={:?}",
        exe.display(),
        cwd.display(),
        args
    ));

    let mut cmdline = format!("\"{}\"", exe.display());
    for arg in &args {
        cmdline.push(' ');
        cmdline.push_str(&quote_arg(arg));
    }
    let mut cmdline_w: Vec<u16> = cmdline.encode_utf16().chain(std::iter::once(0)).collect();
    let exe_w = wide(exe.as_os_str());
    let cwd_w = wide(cwd.as_os_str());

    // 子进程环境块：继承当前环境 + 延迟绑定端口变量（Windows 环境块需按名称排序、双 NUL 结尾）。
    let mut vars: Vec<(String, String)> = std::env::vars_os()
        .filter_map(|(k, v)| {
            let k = k.to_string_lossy().into_owned();
            if k.eq_ignore_ascii_case("MOLECULE_RESTART_DELAY_MS") {
                return None;
            }
            Some((k, v.to_string_lossy().into_owned()))
        })
        .collect();
    vars.push(("MOLECULE_RESTART_DELAY_MS".to_string(), "1800".to_string()));
    vars.sort_by(|a, b| a.0.to_uppercase().cmp(&b.0.to_uppercase()));
    let mut env_w: Vec<u16> = Vec::new();
    for (k, v) in &vars {
        env_w.extend(format!("{k}={v}").encode_utf16());
        env_w.push(0);
    }
    env_w.push(0);

    let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
    si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
    let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
    let base_flags = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_UNICODE_ENVIRONMENT;
    let mut ok = unsafe {
        CreateProcessW(
            exe_w.as_ptr(),
            cmdline_w.as_mut_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            0, // bInheritHandles = FALSE：不继承监听套接字等句柄
            base_flags | CREATE_BREAKAWAY_FROM_JOB,
            env_w.as_ptr() as *const _,
            cwd_w.as_ptr(),
            &si,
            &mut pi,
        )
    };
    if ok == 0 {
        // 当前 Job 不允许 breakaway 时退回普通标志（仍不继承句柄）。
        let first_err = std::io::Error::last_os_error();
        ok = unsafe {
            CreateProcessW(
                exe_w.as_ptr(),
                cmdline_w.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                0,
                base_flags,
                env_w.as_ptr() as *const _,
                cwd_w.as_ptr(),
                &si,
                &mut pi,
            )
        };
        if ok == 0 {
            let err = std::io::Error::last_os_error();
            spawn_log(&format!("拉起新进程失败: {err}（breakaway: {first_err}）"));
            return Err(format!("启动新引擎进程失败: {err}"));
        }
    }
    let pid = pi.dwProcessId;
    unsafe {
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    }
    spawn_log(&format!("已拉起新进程 pid={pid}"));
    Ok(())
}

#[cfg(not(windows))]
fn spawn_self_with_delay() -> Result<(), String> {
    use std::process::{Command, Stdio};

    let exe = std::env::current_exe().map_err(|e| format!("无法定位引擎程序路径: {e}"))?;
    let cwd = std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    let args: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
    spawn_log(&format!(
        "准备重启：exe={} cwd={} args={:?}",
        exe.display(),
        cwd.display(),
        args
    ));
    let mut cmd = Command::new(&exe);
    for arg in &args {
        cmd.arg(arg);
    }
    cmd.current_dir(&cwd)
        .env("MOLECULE_RESTART_DELAY_MS", "1800")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let child = cmd.spawn().map_err(|e| {
        spawn_log(&format!("拉起新进程失败: {e}"));
        format!("启动新引擎进程失败: {e}")
    })?;
    spawn_log(&format!("已拉起新进程 pid={}", child.id()));
    Ok(())
}

/// 请求重启引擎：立即返回，延迟 600ms 后让当前进程退出（确保 HTTP 响应先发出去）。
pub fn schedule_restart() -> Result<(), String> {
    if !is_supervised() {
        spawn_self_with_delay()?;
    }
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(600));
        std::process::exit(0);
    });
    Ok(())
}

/// 当前进程的唯一启动标识：前端用它判断「重启后已经连到新进程」。
pub fn boot_id() -> &'static str {
    static BOOT_ID: once_cell::sync::Lazy<String> = once_cell::sync::Lazy::new(|| {
        format!(
            "{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_millis()
        )
    });
    &BOOT_ID
}