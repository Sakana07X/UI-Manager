//! Responsive packing for a single twelve-column UI-Manager row.
//! Returned spans stay in declaration order. Each visual line sums to 12.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GridError {
    InvalidSpan,
    InvalidTotal,
    MismatchedBlocks,
}

/// Every grid the published project schema accepts, in schema order.
///
/// Validation and tablet defaults read this list, so a new pattern is added
/// once here; the prose list in `compose::GRAMMAR` is held in sync by the
/// compose tests, and the schema and clients keep the same order.
pub const SUPPORTED_GRIDS: [&str; 8] = ["12", "6+6", "8+4", "4+8", "3+9", "9+3", "4+4+4", "3+6+3"];

/// True only for a pattern this engine can render at every breakpoint.
pub fn supported_grid(grid: &str) -> bool {
    SUPPORTED_GRIDS.contains(&grid)
}

fn parse(grid: &str) -> Result<Vec<u8>, GridError> {
    let mut result = Vec::with_capacity(3);
    let mut sum = 0;
    for raw in grid.split('+') {
        if raw.starts_with('0') || !raw.bytes().all(|b| b.is_ascii_digit()) {
            return Err(GridError::InvalidSpan);
        }
        let span = raw.parse::<u8>().map_err(|_| GridError::InvalidSpan)?;
        if !(1..=12).contains(&span) {
            return Err(GridError::InvalidSpan);
        }
        sum += span;
        if sum > 12 {
            return Err(GridError::InvalidTotal);
        }
        result.push(span);
    }
    if sum != 12 {
        return Err(GridError::InvalidTotal);
    }
    if !supported_grid(grid) {
        return Err(GridError::InvalidSpan);
    }
    Ok(result)
}

/// Validate all declared widths, including overrides outside the current viewport.
/// An incomplete final line expands its last item to fill the remaining columns.
pub fn row_spans(
    desktop: &str,
    blocks: &[u8],
    tablet: Option<&str>,
    mobile: Option<&str>,
    width: u32,
) -> Result<Vec<u8>, GridError> {
    let spans = parse(desktop)?;
    if spans != blocks {
        return Err(GridError::MismatchedBlocks);
    }
    // Rows whose widest column is at most half the track keep two halves at
    // tablet width; wider rows stack into one full-width column instead.
    let middle = if spans.iter().all(|&span| span <= 6) {
        "6+6"
    } else {
        "12"
    };
    let tablet = parse(tablet.unwrap_or(middle))?;
    let mobile = parse(mobile.unwrap_or("12"))?;
    let pattern = match width {
        0..=639 => mobile,
        640..=1023 => tablet,
        _ => return Ok(spans),
    };
    let mut packed = Vec::with_capacity(blocks.len());
    for row in blocks.chunks(pattern.len()) {
        let end = row.len() - 1;
        packed.extend_from_slice(&pattern[..end]);
        packed.push(12 - pattern[..end].iter().sum::<u8>());
    }
    Ok(packed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edges_and_orphan_preserve_order() {
        let metrics = |w| row_spans("4+4+4", &[4, 4, 4], None, None, w).unwrap();
        assert_eq!(metrics(375), [12, 12, 12]);
        assert_eq!(metrics(639), [12, 12, 12]);
        assert_eq!(metrics(640), [6, 6, 12]);
        assert_eq!(metrics(768), [6, 6, 12]);
        assert_eq!(metrics(1023), [6, 6, 12]);
        assert_eq!(metrics(1024), [4, 4, 4]);
        assert_eq!(metrics(1280), [4, 4, 4]);
    }

    #[test]
    fn explicit_and_implicit_overrides() {
        let pair = |grid, spans: &[u8], t| row_spans(grid, spans, t, None, 768).unwrap();
        assert_eq!(pair("6+6", &[6, 6], None), [6, 6]);
        assert_eq!(pair("6+6", &[6, 6], Some("12")), [12, 12]);
        assert_eq!(pair("8+4", &[8, 4], None), [12, 12]);
        assert_eq!(pair("3+6+3", &[3, 6, 3], None), [6, 6, 12]);
        assert_eq!(pair("4+8", &[4, 8], None), [12, 12]);
        assert_eq!(pair("3+9", &[3, 9], None), [12, 12]);
        assert_eq!(pair("9+3", &[9, 3], None), [12, 12]);
        assert_eq!(pair("12", &[12], None), [12]);
        let mobile = row_spans("4+4+4", &[4, 4, 4], None, Some("6+6"), 375);
        assert_eq!(mobile.unwrap(), [6, 6, 12]);
    }

    #[test]
    fn nine_three_matches_widths_and_fallbacks() {
        let metrics = |w| row_spans("9+3", &[9, 3], None, None, w).unwrap();
        assert_eq!(metrics(375), [12, 12]);
        assert_eq!(metrics(768), [12, 12]);
        assert_eq!(metrics(1024), [9, 3]);
        assert_eq!(metrics(1280), [9, 3]);
    }

    #[test]
    fn supported_grids_match_the_single_whitelist() {
        for grid in SUPPORTED_GRIDS {
            assert!(supported_grid(grid), "{grid}");
            let spans = parse(grid).unwrap();
            assert_eq!(spans.iter().sum::<u8>(), 12, "{grid}");
            let joined = spans
                .iter()
                .map(u8::to_string)
                .collect::<Vec<_>>()
                .join("+");
            assert_eq!(joined, grid);
        }
        for bad in ["10+2", "4+4", "2+4+6", ""] {
            assert!(!supported_grid(bad), "{bad}");
        }
    }

    #[test]
    fn invalid_rows_fail_before_rendering() {
        for bad in [
            "1+11", "0+12", "12+", "13", "4+4", "8+6", "06+6", "1.5", "10+2", "",
        ] {
            assert!(parse(bad).is_err(), "{bad:?}");
        }
        let mismatch = row_spans("8+4", &[4, 8], None, None, 375);
        assert_eq!(mismatch, Err(GridError::MismatchedBlocks));
        let invalid_mobile = row_spans("12", &[12], None, Some("0"), 1280);
        assert_eq!(invalid_mobile, Err(GridError::InvalidSpan));
    }
}

/// Internal, non-interactive helpers only. Capturing pipes alone does not stop
/// Windows opening a console when the caller is a GUI or background worker.
#[doc(hidden)]
pub fn captured_command(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    let command = std::process::Command::new(program);
    #[cfg(windows)]
    let command = {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::{Console::GetConsoleWindow, Threading::CREATE_NO_WINDOW};

        let mut command = command;
        // SAFETY: queries only our own console; no pointers or handles are passed in.
        // Keep an attached terminal (including CLI Ctrl+C delivery) unchanged.
        if unsafe { GetConsoleWindow() }.is_null() {
            command.creation_flags(CREATE_NO_WINDOW);
        }
        command
    };
    command
}

#[cfg(all(test, windows))]
#[test]
fn hidden_host_keeps_helpers_windowless() {
    use std::os::windows::process::CommandExt;
    use windows_sys::Win32::{
        System::{Console::GetConsoleWindow, Threading::CREATE_NO_WINDOW},
        UI::WindowsAndMessaging::IsWindowVisible,
    };

    const ROLE: &str = "UI_MANAGER_TEST_CONSOLE_ROLE";
    let role = std::env::var(ROLE).unwrap_or_default();
    if !role.is_empty() {
        // SAFETY: only check this process's own console, if one exists.
        let window = unsafe { GetConsoleWindow() };
        assert!(window.is_null() || unsafe { IsWindowVisible(window) } == 0);
        if role == "helper" {
            println!("stdout probe");
            eprintln!("stderr probe");
            return;
        }
    }
    let mut command = captured_command(std::env::current_exe().unwrap());
    if role.is_empty() {
        // Simulate the GUI even when cargo test is run from an interactive shell.
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command
        .args(["--exact", "hidden_host_keeps_helpers_windowless"])
        .arg("--nocapture")
        .env(ROLE, if role.is_empty() { "host" } else { "helper" })
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    if role == "host" {
        assert!(String::from_utf8_lossy(&output.stdout).contains("stdout probe"));
        assert!(String::from_utf8_lossy(&output.stderr).contains("stderr probe"));
    } else {
        assert!(String::from_utf8_lossy(&output.stdout).contains("1 passed"));
    }
}

pub mod color;
pub mod commands;
pub mod compose;
pub mod history;
pub mod hooks;
pub mod overrides;
pub mod palettes;
pub mod projects;
pub mod registry;
pub mod rules;
pub mod search;
pub mod storage;
pub mod storage_retention;
pub mod target_html;
pub mod targets;
pub use palettes::{PaletteSeeds, oklch_scale, synthesize_palette};
pub mod tokens;

pub mod update;

pub mod workspace_checks;
