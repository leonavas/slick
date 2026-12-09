//! The launcher entry and the app icon. On Omarchy the icon is a template in
//! the papercraft icon set, so it is drawn in the theme's colors.

use std::path::Path;

const ENTRY: &str = include_str!("../assets/slick.desktop");
const SVG: &str = include_str!("../assets/slick.svg");
const TEMPLATE: &str = include_str!("../assets/slick.svg.tpl");

pub fn install() {
    let (Some(data), Some(config)) = (
        crate::config::data_dir().parent().map(Path::to_path_buf),
        crate::config::config_dir().parent().map(Path::to_path_buf),
    ) else {
        return;
    };
    let omarchy = config.join("omarchy");
    let on_omarchy = omarchy.is_dir() || Path::new("/usr/share/omarchy").is_dir();

    let entry = data.join("applications/slick.desktop");
    if !entry.exists() {
        let text = if on_path("xdg-terminal-exec") {
            ENTRY.to_string()
        } else {
            ENTRY
                .lines()
                .map(|l| match l {
                    l if l.starts_with("Exec=") => "Exec=slick",
                    l if l.starts_with("Terminal=") => "Terminal=true",
                    l => l,
                })
                .collect::<Vec<_>>()
                .join("\n")
                + "\n"
        };
        write(&entry, &text);
    }

    let svg = data.join("icons/hicolor/scalable/apps/slick.svg");
    if !on_omarchy {
        if std::fs::symlink_metadata(&svg).is_err() {
            write(&svg, SVG);
        }
        return;
    }
    if std::fs::symlink_metadata(&svg).is_ok_and(|m| m.is_file())
        && std::fs::read_to_string(&svg).is_ok_and(|s| s == SVG)
    {
        let _ = std::fs::remove_file(&svg);
    }
    let template = omarchy.join("icons/papercraft/slick.svg.tpl");
    let drawn = std::fs::symlink_metadata(&svg).is_ok();
    if std::fs::read_to_string(&template).ok().as_deref() != Some(TEMPLATE) {
        write(&template, TEMPLATE);
    } else if drawn {
        return;
    }
    let _ = std::process::Command::new("omarchy-theme-set-icons")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

fn write(path: &Path, text: &str) {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, text);
}

fn on_path(bin: &str) -> bool {
    std::env::var_os("PATH").is_some_and(|p| std::env::split_paths(&p).any(|d| d.join(bin).is_file()))
}
