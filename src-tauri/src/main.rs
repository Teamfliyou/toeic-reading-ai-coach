// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Évite la console supplémentaire sous Windows en release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    lernoviq_lib::run()
}
