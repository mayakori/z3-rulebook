fn main() {
    // Mock-only tests must not generate native resources or src-tauri/gen.
    #[cfg(feature = "desktop")]
    {
        println!("cargo:rerun-if-changed=../src");
        tauri_build::build();
    }
}
