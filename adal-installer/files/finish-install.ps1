# =====================================================================
#  Adal Keep - second half of "Install Adal Keep (first PC of the office).exe"
#  Unpacks the Windows dependencies that PREPARE put on the USB:
#     deps\node-win-x64.zip     -> <install>\runtime
#     deps\backend-modules.zip  -> <install>\backend\node_modules
#     deps\adal-browser.zip     -> <install>\browser
#  and checks that the server's native modules load.
#  Exit code 0 = ready. A log is kept in <install>\install.log.
# =====================================================================
param(
    [Parameter(Mandatory = $true)][string]$InstDir,
    [Parameter(Mandatory = $true)][string]$Deps,
    [switch]$NoBrowser   # an Adal Companion's server in waiting: its browser is beside it already
)
$ErrorActionPreference = 'Stop'
$log = Join-Path $InstDir 'install.log'
Start-Transcript -Path $log -Append | Out-Null


$code = 0
try {
    Write-Host "Adal Keep install - $(Get-Date -Format 'yyyy-MM-dd HH:mm')  from $Deps"

    # --- Node.js runtime
    $tmp = Join-Path $InstDir '_unpack'
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Path $tmp | Out-Null
    tar.exe -xf (Join-Path $Deps 'node-win-x64.zip') -C $tmp
    if ($LASTEXITCODE -ne 0) { throw 'could not unpack node-win-x64.zip' }
    $nodeDir = Get-ChildItem $tmp -Directory | Select-Object -First 1
    if (-not $nodeDir) { throw 'node-win-x64.zip is empty' }
    $runtime = Join-Path $InstDir 'runtime'
    if (Test-Path $runtime) { Remove-Item $runtime -Recurse -Force }
    Move-Item $nodeDir.FullName $runtime
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host 'OK  Node.js runtime'

    # --- server packages (built for Windows by PREPARE)
    $backend = Join-Path $InstDir 'backend'
    $modules = Join-Path $backend 'node_modules'
    if (Test-Path $modules) { Remove-Item $modules -Recurse -Force }
    tar.exe -xf (Join-Path $Deps 'backend-modules.zip') -C $backend
    if ($LASTEXITCODE -ne 0) { throw 'could not unpack backend-modules.zip' }
    Write-Host 'OK  server packages'

    # --- Adal Browser: ready at the first start, nothing to download. If it is
    # missing or locked the launcher fetches it, so this never stops the install.
    $browserZip = Join-Path $Deps 'adal-browser.zip'
    if ((Test-Path $browserZip) -and -not $NoBrowser) {
        tar.exe -xf $browserZip -C $InstDir
        if ($LASTEXITCODE -eq 0) { Write-Host 'OK  Adal Browser' } else { Write-Host 'WARN Adal Browser not unpacked: it is fetched at the first start' }
    }

    # --- the server cannot start without these, so check now, not at first use
    Push-Location $backend
    try {
        & (Join-Path $runtime 'node.exe') --input-type=module -e "await import('sqlite3'); await import('sharp'); console.log('native modules load')"
        if ($LASTEXITCODE -ne 0) { throw 'sqlite3/sharp do not load - run PREPARE again on a 64-bit Windows PC' }
    } finally { Pop-Location }
    Write-Host 'OK  native modules load'

} catch {
    Write-Host "FAILED: $($_.Exception.Message)"
    $code = 1
} finally {
    Stop-Transcript | Out-Null
}
exit $code
