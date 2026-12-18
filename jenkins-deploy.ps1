<#
.SYNOPSIS
  One-shot Jenkins build + deploy:
    1. Triggers the build job for a project/branch
    2. Waits for it to finish (fails fast if it is not SUCCESS)
    3. Reads the snapshot version from the build
    4. Triggers the deploy job with project + environment + snapshot
    5. Waits for the deploy to finish

.EXAMPLE
  .\jenkins-deploy.ps1 -Project payments -Branch feature/ABC-123 -Environment dev

.EXAMPLE
  # Skip the build and redeploy a snapshot you already have
  .\jenkins-deploy.ps1 -Project payments -Environment qa -Snapshot 1.4.0-SNAPSHOT-57

.NOTES
  Credentials come from environment variables (never put them in the config):
    $env:JENKINS_USER  = 'your.username'
    $env:JENKINS_TOKEN = '<API token from Jenkins > your profile > Configure > API Token>'
#>
param(
    [Parameter(Mandatory = $true)][string]$Project,
    [string]$Branch,
    [Parameter(Mandatory = $true)][string]$Environment,
    [string]$Snapshot,
    [string]$ConfigPath = (Join-Path $PSScriptRoot 'jenkins-deploy.config.json'),
    [int]$PollSeconds = 15,
    [int]$TimeoutMinutes = 60
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Write-Step([string]$Message) {
    Write-Host ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $Message)
}

# ---------- config & auth ----------

if (-not (Test-Path $ConfigPath)) { throw "Config not found: $ConfigPath" }
$config = Get-Content $ConfigPath -Raw | ConvertFrom-Json

$projectCfg = $config.projects.$Project
if (-not $projectCfg) {
    $known = ($config.projects.PSObject.Properties.Name) -join ', '
    throw "Unknown project '$Project'. Configured projects: $known"
}
if ($projectCfg.allowedEnvs -and ($projectCfg.allowedEnvs -notcontains $Environment)) {
    throw "Environment '$Environment' is not allowed for '$Project'. Allowed: $($projectCfg.allowedEnvs -join ', ')"
}
if (-not $Snapshot -and -not $Branch) { throw "Pass -Branch to build, or -Snapshot to deploy an existing snapshot." }

if (-not $env:JENKINS_USER -or -not $env:JENKINS_TOKEN) {
    throw "Set `$env:JENKINS_USER and `$env:JENKINS_TOKEN before running."
}
$baseUrl = $config.jenkinsUrl.TrimEnd('/')
$pair = "{0}:{1}" -f $env:JENKINS_USER, $env:JENKINS_TOKEN
$authHeader = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($pair))
$deadline = (Get-Date).AddMinutes($TimeoutMinutes)

# ---------- helpers ----------

function Invoke-Jenkins([string]$Method, [string]$PathOrUrl, $Body = $null) {
    $uri = if ($PathOrUrl -match '^https?://') { $PathOrUrl } else { "$baseUrl/$($PathOrUrl.TrimStart('/'))" }
    $params = @{ Uri = $uri; Method = $Method; Headers = @{ Authorization = $authHeader }; UseBasicParsing = $true }
    if ($Body) { $params.Body = $Body }
    Invoke-WebRequest @params
}

function Get-JenkinsJson([string]$Url) {
    (Invoke-Jenkins 'GET' "$($Url.TrimEnd('/'))/api/json").Content | ConvertFrom-Json
}

# Replaces {project} {branch} {env} {snapshot}. In job paths a branch like "feature/x" must be
# double-encoded (multibranch job name is "feature%2Fx", which in a URL becomes "feature%252Fx").
function Expand-Template([string]$Text, [bool]$ForPath) {
    $branchValue = if ($ForPath -and $Branch) { [uri]::EscapeDataString([uri]::EscapeDataString($Branch)) } else { $Branch }
    $Text.Replace('{project}', $Project).Replace('{branch}', $branchValue).Replace('{env}', $Environment).Replace('{snapshot}', $Snapshot)
}

function Convert-Params($ParamObject) {
    $result = @{}
    if ($ParamObject) {
        foreach ($p in $ParamObject.PSObject.Properties) { $result[$p.Name] = Expand-Template ([string]$p.Value) $false }
    }
    $result
}

function Assert-NotTimedOut([string]$What) {
    if ((Get-Date) -gt $deadline) { throw "Timed out after $TimeoutMinutes min waiting for $What" }
}

# Triggers a job and returns the build URL once it has left the queue.
function Start-JenkinsJob([string]$JobPath, [hashtable]$JobParams) {
    # Parameterized jobs reject a plain /build ("Nothing is submitted"); an empty buildWithParameters uses their defaults.
    $job = Get-JenkinsJson "$JobPath"
    $isParameterized = @($job.property | Where-Object { $_.parameterDefinitions }).Count -gt 0
    $endpoint = if ($JobParams.Count -gt 0 -or $isParameterized) { 'buildWithParameters' } else { 'build' }
    $resp = Invoke-Jenkins 'POST' "$($JobPath.TrimEnd('/'))/$endpoint" $JobParams
    $queueUrl = $resp.Headers['Location']
    if (-not $queueUrl) { throw "Jenkins did not return a queue location for $JobPath" }

    Write-Step "Queued: $queueUrl"
    while ($true) {
        $item = Get-JenkinsJson $queueUrl
        if ($item.cancelled) { throw "Queued build for $JobPath was cancelled" }
        if ($item.executable) { return $item.executable.url }
        Assert-NotTimedOut "queue item $queueUrl"
        Start-Sleep -Seconds 5
    }
}

function Wait-JenkinsBuild([string]$BuildUrl, [string]$Label) {
    Write-Step "$Label started: $BuildUrl"
    $lastState = ''
    while ($true) {
        $build = Get-JenkinsJson $BuildUrl
        $state = if ($build.building) { 'RUNNING' } else { $build.result }
        if ($state -ne $lastState) { Write-Step "$Label #$($build.number): $state"; $lastState = $state }
        if (-not $build.building -and $build.result) {
            if ($build.result -ne 'SUCCESS') { throw "$Label failed with $($build.result): ${BuildUrl}console" }
            return $build
        }
        Assert-NotTimedOut "$Label $BuildUrl"
        Start-Sleep -Seconds $PollSeconds
    }
}

function Get-Snapshot($Build, [string]$BuildUrl) {
    $source = if ($projectCfg.snapshot) { $projectCfg.snapshot.from } else { 'number' }
    if ($source -eq 'number') { return [string]$Build.number }
    if ($source -eq 'template') {
        # {branchSlug} = branch with "/" replaced by "-", e.g. feature/PM-42507 -> feature-PM-42507
        $branchSlug = if ($Branch) { $Branch.Replace('/', '-') } else { '' }
        return $projectCfg.snapshot.format.Replace('{branchSlug}', $branchSlug).Replace('{branch}', $Branch).Replace('{number}', [string]$Build.number)
    }

    $text = switch ($source) {
        'displayName' { $Build.displayName }
        'description' { $Build.description }
        'console'     { (Invoke-Jenkins 'GET' "$($BuildUrl.TrimEnd('/'))/consoleText").Content }
        default       { throw "Unknown snapshot.from '$source' (use number, template, displayName, description or console)" }
    }
    $match = [regex]::Match([string]$text, $projectCfg.snapshot.regex)
    if (-not $match.Success) { throw "Snapshot regex '$($projectCfg.snapshot.regex)' found nothing in build $source" }
    if ($match.Groups.Count -gt 1) { $match.Groups[1].Value } else { $match.Value }
}

# ---------- main ----------

$started = Get-Date

if (-not $Snapshot) {
    $buildJob = Expand-Template $projectCfg.buildJob $true
    Write-Step "BUILD  $Project @ $Branch  ->  $buildJob"
    $buildUrl = Start-JenkinsJob $buildJob (Convert-Params $projectCfg.buildParams)
    $build = Wait-JenkinsBuild $buildUrl 'Build'
    $Snapshot = Get-Snapshot $build $buildUrl
    Write-Step "Snapshot: $Snapshot"
}
else {
    Write-Step "Skipping build, using snapshot $Snapshot"
}

$deployJob = Expand-Template $projectCfg.deployJob $true
$deployParams = Convert-Params $projectCfg.deployParams
Write-Step "DEPLOY $Project $Snapshot -> $Environment  ($deployJob)"
$deployUrl = Start-JenkinsJob $deployJob $deployParams
$null = Wait-JenkinsBuild $deployUrl 'Deploy'

$elapsed = (Get-Date) - $started
Write-Step ("DONE: {0} snapshot {1} deployed to {2} in {3:mm\:ss}" -f $Project, $Snapshot, $Environment, $elapsed)
