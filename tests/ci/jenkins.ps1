# Run -Install from a reviewed checkout. Builds use the installed Python runner,
# never the copy of this installer in the revision being verified.
[CmdletBinding(DefaultParameterSetName='Gate')]
param(
    [Parameter(Mandatory,ParameterSetName='Install')][switch]$Install,
    [Parameter(Mandatory,ParameterSetName='Install')][string]$Runtime,
    [Parameter(Mandatory,ParameterSetName='Gate')][ValidatePattern('^[a-f0-9]{32}$')][string]$Ticket,
    [Parameter(Mandatory,ParameterSetName='Gate')][ValidatePattern('^[a-f0-9]{40}$')][string]$Revision,
    [Parameter(ParameterSetName='Gate')][int]$Build = 0
)
$ErrorActionPreference = 'Stop'
$jobName = 'Z3-Rulebook-Local-Main'
if (!$Install) {
    $Runtime = (Get-Content -LiteralPath "$PSScriptRoot\settings.json" -Raw -Encoding utf8 | ConvertFrom-Json).runtime
}
# The local operator helper validates the loopback listener and performs
# authenticated requests without exporting a token to Git, builds or scripts.
. $Runtime
if (!(Test-Controller) -or $url -ne 'http://127.0.0.1:8089') {
    throw 'Local Jenkins is not running or its identity cannot be confirmed.'
}
if ($Install) {
    $project = (git rev-parse --path-format=absolute --git-common-dir)
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath "$project\objects" -PathType Container)) {
        throw 'Git common directory unavailable'
    }
    $directory = Join-Path $project 'z3-main-ci'
    $python = (Get-Command python.exe -CommandType Application | Select-Object -First 1).Source
    $powershell = "$env:LOCALAPPDATA\Microsoft\WindowsApps\pwsh.exe"
    if (!(Test-Path -LiteralPath $powershell)) { $powershell = (Get-Command pwsh.exe).Source }
    $runner = Join-Path $directory 'jenkins_gate.py'
    if ("$python$runner" -match '[%!"&|<>^]') { throw 'Unsupported batch path' }
    $agent = Get-JenkinsData "/computer/$node/api/json?tree=offline,idle"
    if ($agent.offline) { throw 'Windows agent offline' }
    $existing = (Get-JenkinsData '/api/json?tree=jobs[name]').jobs.name -contains $jobName
    if ($existing) {
        $cfg = (Invoke-Jenkins "/job/$jobName/config.xml").Content
        if ($cfg -is [byte[]]) { $cfg = [Text.Encoding]::UTF8.GetString($cfg) }
        $previous = [xml]($cfg -replace '^<\?xml[^>]+\?>','')
        if (!$previous.project.builders.'hudson.tasks.BatchFile'.command.Contains('"' + $runner + '"')) {
            throw 'Job name already taken by another project.'
        }
        $state = Get-JenkinsData "/job/$jobName/api/json?tree=inQueue,lastBuild[building]"
        if ($state.inQueue -or $state.lastBuild.building) { throw 'Wait for this job to become idle.' }
    }
    $null = [IO.Directory]::CreateDirectory("$directory\requests")
    $tools = foreach ($exe in 'git.exe','uv.exe','node.exe','npm.cmd','cargo.exe','cargo-tauri.exe','rustc.exe','python.exe') {
        Split-Path -Parent (Get-Command $exe -CommandType Application | Select-Object -First 1).Source
    }
    $settings = @{
        runtime = (Resolve-Path -LiteralPath $Runtime).Path
        pwsh = $powershell
        paths = @($tools | Select-Object -Unique)
        store = Join-Path (Split-Path $project -Parent) '.harness\jenkins'
    }
    foreach ($file in 'jenkins_gate.py','jenkins.ps1') {
        $src = Join-Path $PSScriptRoot $file
        $dest = Join-Path $directory $file
        [IO.File]::Copy($src, $dest, $true)
        if ((Get-FileHash -LiteralPath $src).Hash -ne (Get-FileHash -LiteralPath $dest).Hash) {
            throw 'Jenkins runner copy mismatch'
        }
    }
    [IO.File]::WriteAllText("$directory\settings.json", ($settings | ConvertTo-Json))
    $payload = @"
<?xml version="1.0" encoding="UTF-8"?>
<project>
  <description>Z3 Rulebook | Local main merge check. Trigger with git jenkins-merge. Private local candidates only.</description>
  <keepDependencies>false</keepDependencies>
  <properties>
    <hudson.model.ParametersDefinitionProperty>
      <parameterDefinitions>
        <hudson.model.StringParameterDefinition><name>GATE_TICKET</name><defaultValue></defaultValue></hudson.model.StringParameterDefinition>
        <hudson.model.StringParameterDefinition><name>GATE_REVISION</name><defaultValue></defaultValue></hudson.model.StringParameterDefinition>
      </parameterDefinitions>
    </hudson.model.ParametersDefinitionProperty>
  </properties>
  <scm class="hudson.scm.NullSCM"/>
  <assignedNode>$node</assignedNode><canRoam>false</canRoam>
  <disabled>false</disabled><triggers/><concurrentBuild>false</concurrentBuild>
  <builders><hudson.tasks.BatchFile><command>@echo off
"$python" -I -B -u "$runner" build
exit /b %ERRORLEVEL%</command></hudson.tasks.BatchFile></builders>
  <publishers><hudson.tasks.ArtifactArchiver>
    <artifacts>evidence/PLACEHOLDER/gate.json</artifacts>
    <allowEmptyArchive>false</allowEmptyArchive><onlyIfSuccessful>false</onlyIfSuccessful>
    <fingerprint>false</fingerprint><followSymlinks>false</followSymlinks>
  </hudson.tasks.ArtifactArchiver></publishers>
  <buildWrappers/>
</project>
"@
    $xml = Join-Path $directory 'job.xml'
    [IO.File]::WriteAllText($xml, $payload.Replace('PLACEHOLDER','$'+'{BUILD_NUMBER}'))
    $endpoint = if ($existing) { "/job/$jobName/config.xml" } else { "/createItem?name=$jobName" }
    $response = Invoke-Jenkins $endpoint -XmlFile $xml -Post
    if ($response.StatusCode -ne 200) { throw 'Could not deploy Jenkins job' }
    Write-Output "Installed $url/job/$jobName/ ; activate only after checking the build"
    return
}

$deadline = [DateTime]::UtcNow.AddMinutes(68)
$prefix = "/job/$jobName"
if ($Build -eq 0) {
    if ((Get-JenkinsData "/computer/$node/api/json?tree=offline").offline) {
        throw 'Jenkins Windows agent is offline.'
    }
    $queued = Invoke-Jenkins "$prefix/buildWithParameters?delay=0sec&GATE_TICKET=$Ticket&GATE_REVISION=$Revision" -Post
    $location = [string]($queued.Headers.Location | Select-Object -First 1)
    if ($queued.StatusCode -ne 201 -or $location -notmatch '/queue/item/([0-9]+)/?$') {
        throw 'Controller returned no valid queue item.'
    }
    $item = $Matches[1]
    [Console]::Error.WriteLine("[Jenkins] Queued $Revision at $url/queue/item/$item/")
    do {
        if ([DateTime]::UtcNow -ge $deadline) { throw 'Queue timed out' }
        $waiting = Get-JenkinsData "/queue/item/$item/api/json?tree=cancelled,executable[number]"
        if ($waiting.cancelled) { throw 'Jenkins cancelled the queue item.' }
        $Build = [int]$waiting.executable.number
        if (!$Build) { Start-Sleep -Seconds 2 }
    } while (!$Build)
}
if ($Build -le 0) { throw 'Invalid build' }
[Console]::Error.WriteLine("[Jenkins] $url$prefix/$Build/")
do {
    if ([DateTime]::UtcNow -ge $deadline) { throw 'Jenkins build timed out' }
    $record = Get-JenkinsData "$prefix/$Build/api/json?tree=building,number,result,actions[parameters[name,value]]"
    if ([int]$record.number -ne $Build) { throw 'Unexpected build number.' }
    if (!$record.building -and $record.result) { break }
    Start-Sleep -Seconds 5
} while ($true)
$params = @{}
foreach ($pair in $record.actions.parameters) {
    if ($pair.name) { $params[$pair.name] = $pair.value }
}
if ($params.GATE_TICKET -cne $Ticket -or $params.GATE_REVISION -cne $Revision) {
    throw 'Jenkins built a different ticket or revision.'
}
if ($record.result -cne 'SUCCESS') { throw "Jenkins build #$Build ended with $($record.result)" }
$receipt = Get-JenkinsData "$prefix/$Build/artifact/evidence/$Build/gate.json"
@{number=$Build;result=$record.result;receipt=$receipt} | ConvertTo-Json -Depth 4 -Compress
