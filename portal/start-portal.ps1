# Starts the Build & Deploy portal and opens it in the browser.
# Asks for Jenkins credentials if JENKINS_USER / JENKINS_TOKEN are not already set.
# Pass -Check to only print the build projects and the deploy job's application / environment choices from Jenkins.
# The UI is a React app (web/) built into dist/. It is built automatically when dist/ is missing or older than web/src (the script also runs `git pull --ff-only` on a clean tree); pass -Build to rebuild
# it after changing anything under web/src.
param([switch]$Check, [switch]$Build)

$web = Join-Path $PSScriptRoot 'web'
$dist = Join-Path $PSScriptRoot 'dist\index.html'

# Pick up the latest code: fast-forward from origin when the working tree is clean (never overwrites local edits).
if (-not $Check -and (Get-Command git -ErrorAction SilentlyContinue)) {
    Push-Location $PSScriptRoot
    try {
        if (-not (git status --porcelain)) {
            Write-Host 'Checking for the latest code (git pull --ff-only)...'
            git pull --ff-only
        } else { Write-Host 'Local changes present: skipping git pull.' }
    } catch { Write-Warning "git pull skipped: $_" } finally { Pop-Location }
}

# Rebuild the UI when anything under web/src (or package.json) is newer than the built dist/, so a restart always serves the latest UI.
$stale = $false
if (Test-Path $dist) {
    $built = (Get-Item $dist).LastWriteTime
    $newest = Get-ChildItem (Join-Path $web 'src'), (Join-Path $web 'index.html'), (Join-Path $web 'package.json') -Recurse -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($newest -and $newest.LastWriteTime -gt $built) { $stale = $true; Write-Host 'UI source is newer than dist/: rebuilding.' }
}
if (-not $Check -and ($Build -or $stale -or -not (Test-Path $dist)) -and (Test-Path (Join-Path $web 'package.json'))) {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Write-Warning 'npm was not found, so the UI could not be built. Falling back to the old single-file UI (install Node.js to get the new one).'
    } else {
        Write-Host 'Building the UI (first run or -Build)...'
        Push-Location $web
        try {
            if (-not (Test-Path 'node_modules')) { npm install --no-audit --no-fund; if ($LASTEXITCODE) { throw 'npm install failed' } }
            if ((Test-Path 'package.json') -and ((Get-Item 'package.json').LastWriteTime -gt (Get-Item 'node_modules').LastWriteTime)) { npm install --no-audit --no-fund }
            npm run build
            if ($LASTEXITCODE) { throw 'UI build failed' }
        } finally { Pop-Location }
    }
}

if (-not $env:JENKINS_USER) { $env:JENKINS_USER = Read-Host 'Jenkins username' }
if (-not $env:JENKINS_TOKEN) {
    $secure = Read-Host 'Jenkins API token' -AsSecureString
    $env:JENKINS_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
}

# Skooner tokens (deployed versions on the Health check page). Optional: press Enter to skip a cluster.
# Set SKOONER_TOKEN_UAT / _DEV / _QA beforehand to avoid the prompt.
if (-not $Check) {
    foreach ($c in 'UAT', 'UAT6', 'DEV', 'QA') {
        $var = "SKOONER_TOKEN_$c"
        if (-not (Get-Item "env:$var" -ErrorAction SilentlyContinue) -and -not $env:SKOONER_TOKEN) {
            $secure = Read-Host "Skooner $c token (Enter to skip)" -AsSecureString
            $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
            if ($plain) { Set-Item "env:$var" $plain }
        }
    }
}

$server = Join-Path $PSScriptRoot 'server.js'
if ($Check) {
    node $server --check
    return
}

$port = (Get-Content (Join-Path $PSScriptRoot 'portal.config.json') -Raw | ConvertFrom-Json).port
Start-Process "http://localhost:$port"
node $server
