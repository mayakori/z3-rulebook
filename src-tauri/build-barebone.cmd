@echo off
setlocal
pushd "%~dp0.." || exit /b 1
set "CARGO_TARGET_DIR=%CD%\.harness\tauri-target"
cargo build --locked --manifest-path src-tauri\Cargo.toml
if errorlevel 1 goto :failed
copy /b /y "%CARGO_TARGET_DIR%\debug\rulegraph-preview.exe" ".harness\Z3 Rulebook.exe" >nul
if errorlevel 1 goto :failed
echo Ready: "%CD%\.harness\Z3 Rulebook.exe"
popd
exit /b 0
:failed
popd
exit /b 1
