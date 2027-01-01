[CmdletBinding()]
param(
    [string]$Executable = (Join-Path $PSScriptRoot '..\.harness\Rulegraph.exe'),
    [switch]$Interactive,
    [switch]$ShowComparison,
    [string]$IsolatedDesktop,
    [string]$Profile
)

# ShowComparison is an explicitly requested visual demo, never a test result.
if (!$Interactive -and !$ShowComparison) {
    Write-Error 'Use -Interactive for an isolated Win32 desktop, or uv run --locked harness verify for windowless tests.' -ErrorAction Continue
    exit 2
}

if (!$ShowComparison) {
    if (!$IsolatedDesktop) {
        $candidate = (Resolve-Path -LiteralPath $Executable -ErrorAction Stop).Path
        Push-Location (Join-Path $PSScriptRoot '..')
        try {
            uv run --locked python -m tests.ci.win_dev --preview $candidate
            exit $LASTEXITCODE
        } finally { Pop-Location }
    }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class RulegraphDesktop {
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint id);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr handle);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h, int k, StringBuilder value, int size, out uint needed);
  static string Name(IntPtr handle) {
    var value = new StringBuilder(256);
    uint n;
    return GetUserObjectInformation(handle, 2, value, 512, out n) ? value.ToString() : null;
  }
  public static bool IsInactive(string expected) {
    var input = OpenInputDesktop(0, false, 1);
    if (input == IntPtr.Zero) return false;
    try {
      var active = Name(input);
      return active != null && active != expected && Name(GetThreadDesktop(GetCurrentThreadId())) == expected;
    } finally { CloseDesktop(input); }
  }
}
'@
    if (!$Profile -or $IsolatedDesktop -notmatch '^RGTest-[a-f0-9]{12}$' -or ![RulegraphDesktop]::IsInactive($IsolatedDesktop)) {
        Write-Error 'INACTIVE_DESKTOP_REQUIRED' -ErrorAction Continue
        exit 2
    }
}

# Check native Windows handles. Do not enumerate or close any other app's windows.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$automation = [System.Windows.Automation.AutomationElement]
$desktop = $automation::RootElement

function Wait-RulegraphItem([scriptblock]$Probe, [string]$Description) {
    $end = [DateTime]::UtcNow.AddSeconds(25)
    do {
        if ($process.HasExited) { throw "Z3 Rulebook exited before $Description" }
        $result = & $Probe
        if ($result) { return $result }
        Start-Sleep -Milliseconds 120
    } while ([DateTime]::UtcNow -lt $end)
    throw "Timed out waiting for $Description"
}

function Get-RulegraphWindow([string]$Title) {
    foreach ($window in $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $ownProcess)) {
        if ($window.Current.Name -eq $Title) { return $window }
    }
}

function Get-RulegraphControls($Window) {
    $Window.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern)
}

$path = (Resolve-Path -LiteralPath $Executable).Path
$start = @{ FilePath = $path; WorkingDirectory = (Split-Path -LiteralPath $path); PassThru = $true; ArgumentList = '--compare' }
$oldProfile = $env:WEBVIEW2_USER_DATA_FOLDER
$keep = $false
try {
    if (!$ShowComparison) {
        $env:WEBVIEW2_USER_DATA_FOLDER = $Profile
    }
    if ($ShowComparison) {
        $process = Start-Process @start -WindowStyle Normal
    } else {
        $info = [System.Diagnostics.ProcessStartInfo]::new($path, '--compare')
        $info.UseShellExecute = $false
        $info.WorkingDirectory = $start.WorkingDirectory
        $process = [System.Diagnostics.Process]::Start($info)
    }
} finally {
    $env:WEBVIEW2_USER_DATA_FOLDER = $oldProfile
}

try {
    $ownProcess = [System.Windows.Automation.PropertyCondition]::new($automation::ProcessIdProperty, $process.Id)
    $main = Wait-RulegraphItem { Get-RulegraphWindow 'Z3 Rulebook — 발전 설비' } 'dashboard'
    $left = Wait-RulegraphItem { Get-RulegraphWindow '출력 상한 — Z3 Rulebook' } 'power limit'
    $right = Wait-RulegraphItem { Get-RulegraphWindow '강화 효과 — Z3 Rulebook' } 'upgrade'
    $handles = @($main, $left, $right) | ForEach-Object { $_.Current.NativeWindowHandle }
    if ($handles -contains 0 -or ($handles | Sort-Object -Unique).Count -ne 3) {
        throw 'Expected three distinct top-level window handles.'
    }
    $null = Wait-RulegraphItem {
        $a = $left.Current.BoundingRectangle
        $b = $right.Current.BoundingRectangle
        $a.Width -gt 0 -and $b.Width -gt 0 -and $a.Right -le $b.Left + 2
    } 'side-by-side windows'
    Write-Output "PASS dashboard and two comparison windows (PID $($process.Id), HWND $handles)"
    if ($ShowComparison) { $keep = $true; return }

    $leftControls = Get-RulegraphControls $left
    $rightControls = Get-RulegraphControls $right
    $leftControls.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Minimized)
    $null = Wait-RulegraphItem { $leftControls.Current.WindowVisualState -eq 'Minimized' } 'minimize'
    if ($rightControls.Current.WindowVisualState -eq 'Minimized') { throw 'Peer window minimized.' }
    $leftControls.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Normal)
    $null = Wait-RulegraphItem { $leftControls.Current.WindowVisualState -eq 'Normal' } 'restore'
    $leftControls.Close()
    $null = Wait-RulegraphItem { -not (Get-RulegraphWindow '출력 상한 — Z3 Rulebook') } 'closing one window'
    (Get-RulegraphControls $main).Close()
    $null = Wait-RulegraphItem { -not (Get-RulegraphWindow 'Z3 Rulebook — 발전 설비') } 'closing dashboard'
    if ($right.Current.NativeWindowHandle -ne $handles[2]) { throw 'Other detail window lost.' }
    Write-Output 'PASS independent minimize, restore, close, and detail window surviving dashboard close'
} finally {
    if (!$keep -and !$process.HasExited) {
        foreach ($window in $desktop.FindAll([System.Windows.Automation.TreeScope]::Children, $ownProcess)) {
            try {
                if ($window.Current.Name -like '*Z3 Rulebook*') { (Get-RulegraphControls $window).Close() }
            } catch { Write-Verbose $_ }
        }
        if (!$process.WaitForExit(10000)) { $process.Kill(); throw 'Preview failed to exit normally.' }
    }
    if (!$keep -and $process.ExitCode -ne 0) { throw "Preview exited with $($process.ExitCode)" }
}
