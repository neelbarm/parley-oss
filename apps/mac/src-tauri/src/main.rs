// Desktop entrypoint for Parley Mac.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    parley_mac_lib::run();
}
