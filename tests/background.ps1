[CmdletBinding()]
param([switch]$Wait)

# Only run the windowless harness. No application, interactive E2E or browser launch.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$uv = (Get-Command uv.exe -CommandType Application -ErrorAction Stop).Source
$run = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$output = Join-Path $root ".harness\background\$run"
$null = New-Item -ItemType Directory -Path $output -Force
$report = Join-Path $output 'result.json'
$errors = Join-Path $output 'stderr.log'
$options = @{
    FilePath = $uv
    ArgumentList = @('run', '--locked', 'harness', 'verify')
    WorkingDirectory = $root
    WindowStyle = 'Hidden'
    RedirectStandardOutput = $report
    RedirectStandardError = $errors
    PassThru = $true
}
$process = Start-Process @options
if ($Wait) {
    $process.WaitForExit()
    Get-Content -LiteralPath $report -Raw -Encoding UTF8
    if ($process.ExitCode -ne 0) {
        Get-Content -LiteralPath $errors -Raw -Encoding UTF8 | Write-Output
    }
    exit $process.ExitCode
}
[PSCustomObject]@{
    ProcessId = $process.Id
    Result = $report
    Stderr = $errors
}
