# Starts the Build & Deploy portal and opens it in the browser.
# Asks for Jenkins credentials if JENKINS_USER / JENKINS_TOKEN are not already set.
# Pass -Check to only print the build projects and the deploy job's application / environment choices from Jenkins.
# The UI is a React app (web/) built into dist/. It is built automatically when dist/ is missing; pass -Build to rebuild
# it after changing anything under web/src.
param([switch]$Check, [switch]$Build)

$web = Join-Path $PSScriptRoot 'web'
$dist = Join-Path $PSScriptRoot 'dist\index.html'
if (-not $Check -and ($Build -or -not (Test-Path $dist)) -and (Test-Path (Join-Path $web 'package.json'))) {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Write-Warning 'npm was not found, so the UI could not be built. Falling back to the old single-file UI (install Node.js to get the new one).'
    } else {
        Write-Host 'Building the UI (first run or -Build)...'
        Push-Location $web
        try {
            if (-not (Test-Path 'node_modules')) { npm install --no-audit --no-fund; if ($LASTEXITCODE) { throw 'npm install failed' } }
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
