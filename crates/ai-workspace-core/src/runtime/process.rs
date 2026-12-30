//! Starting the programs the app runs (Ollama, Podman) and stopping what they start.

use std::process::Command;

/// A command for a program the app starts (Ollama, Podman) that passes on only its standard
/// input, output and error. Without this, the child also inherits any file the app's process
/// holds open without close-on-exec: the desktop app's WebKitGTK keeps the graphics card's
/// render device open, so rootless Podman's network helper `pasta` received it, and SELinux
/// raised an alert for an access nothing needed.
pub fn child_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    // On Windows, a console program started from the desktop app would open a console window
    // of its own; CREATE_NO_WINDOW keeps it hidden (spec 012, FR-007). Windows passes a child
    // only the handles marked inheritable, which std limits to the standard streams (FR-009).
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: the closure runs in the child, between fork and exec, and only makes system
        // calls that are safe there (close_range, fcntl); it allocates nothing and takes no
        // locks. It marks the inherited files close-on-exec rather than closing them, so the
        // pipe std uses to report a failed exec keeps working.
        unsafe {
            command.pre_exec(|| {
                mark_inherited_files_close_on_exec();
                Ok(())
            });
        }
    }
    command
}

/// Marks every file descriptor above standard error close-on-exec.
#[cfg(unix)]
fn mark_inherited_files_close_on_exec() {
    // One call on Linux 5.11 and later: close_range(3, max, CLOSE_RANGE_CLOEXEC).
    #[cfg(target_os = "linux")]
    {
        const CLOSE_RANGE_CLOEXEC: libc::c_uint = 1 << 2;
        // SAFETY: a plain system call with no pointers.
        let marked =
            unsafe { libc::syscall(libc::SYS_close_range, 3u32, u32::MAX, CLOSE_RANGE_CLOEXEC) }
                == 0;
        if marked {
            return;
        }
    }
    // Older kernels: one descriptor at a time, up to a limit far above what the app opens.
    for fd in 3..4096 {
        // SAFETY: fcntl on a descriptor number; one that is not open just returns an error.
        unsafe {
            let flags = libc::fcntl(fd, libc::F_GETFD);
            if flags >= 0 && flags & libc::FD_CLOEXEC == 0 {
                libc::fcntl(fd, libc::F_SETFD, flags | libc::FD_CLOEXEC);
            }
        }
    }
}

/// A Windows job object that ends every process in it when it is closed (spec 012, FR-007).
#[cfg(windows)]
pub mod windows_job {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::process::Child;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject,
    };

    /// A job object that ends every process in it when dropped: with KILL_ON_JOB_CLOSE,
    /// closing the last handle to the job ends them. An `OwnedHandle`, so the job (and the
    /// `RuntimeManager` and `Session` holding it) can move between threads, as the desktop's
    /// commands need, and the handle is closed exactly once.
    pub struct Job(OwnedHandle);

    impl Job {
        /// A new job holding `child`; processes `child` starts later join it too.
        pub fn holding(child: &Child) -> std::io::Result<Self> {
            // SAFETY: plain Win32 calls on a handle this function owns from the moment it is
            // created (closed by `OwnedHandle`, also on the error paths below) and on the
            // child's own process handle.
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return Err(std::io::Error::last_os_error());
                }
                let job = Job(OwnedHandle::from_raw_handle(handle));
                let raw = job.0.as_raw_handle() as HANDLE;
                let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                if SetInformationJobObject(
                    raw,
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                ) == 0
                {
                    return Err(std::io::Error::last_os_error());
                }
                if AssignProcessToJobObject(raw, child.as_raw_handle() as HANDLE) == 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(job)
            }
        }
    }
}
