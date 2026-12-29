@echo off
setlocal
pushd "%~dp0.." || exit /b 1
set "CARGO_TARGET_DIR=%CD%\.harness\tauri-target"
cargo build --locked --manifest-path src-tauri\Cargo.toml
if errorlevel 1 goto :failed
copy /b /y "%CARGO_TARGET_DIR%\debug\rulegraph-preview.exe" ".harness\Rulegraph-Barebone.exe" >nul
if errorlevel 1 goto :failed
copy /b /y "%CARGO_TARGET_DIR%\debug\gamerules.exe" ".harness\gamerules.exe" >nul
if errorlevel 1 goto :failed
echo Ready: "%CD%\.harness\gamerules.exe"
echo Ready: "%CD%\.harness\Rulegraph-Barebone.exe"
popd
exit /b 0
:failed
popd
exit /b 1
