# Adal Keep - install over the internet, without the USB.
# Fetched by:  irm '<link>' | iex   (the link comes from publish-install.mjs).
# Downloads the installers, Node.js and the server packages ready-made for
# Windows (nothing is built on this PC) and Adal Browser, runs the
# installer, then removes the downloaded files: the installers hold the licence
# key, so they must not stay on the PC.
function Install-AdalKeep {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $Url = '__BUNDLE_URL__'
    $Sha = '__BUNDLE_SHA__'
    $NodeUrl = '__NODE_URL__'
    $NodeSha = '__NODE_SHA__'
    $ModuleParts = @(__MODULE_URLS__)
    $ModulesSha = '__MODULES_SHA__'
    $BrowserParts = @(__BROWSER_URLS__)
    $BrowserSha = '__BROWSER_SHA__'
    $Dir = Join-Path $env:LOCALAPPDATA 'AdalKeepSetup'

    Write-Host ''
    Write-Host '  ADAL KEEP - install from the internet' -ForegroundColor Cyan
    Write-Host '    1 = Main PC (holds the data)'
    Write-Host '    2 = Companion PC (an employee PC)'
    $role = (Read-Host '  Type 1 or 2, then press Enter').Trim()
    if ($role -ne '1' -and $role -ne '2') { Write-Host '  Nothing was installed: type 1 or 2.' -ForegroundColor Red; return }

    $curl = (Get-Command curl.exe -ErrorAction SilentlyContinue).Source
    if (-not $curl) { Write-Host '  curl.exe is missing: Windows 10 version 1803 or newer is needed.' -ForegroundColor Red; return }
    function Get-File($from, $to) {
        & $curl -L --fail --progress-bar --retry 5 --retry-delay 3 -C - -o $to $from
        return ($LASTEXITCODE -eq 0)
    }
    function Test-Sha($file, $want) {
        if ((Get-FileHash $file -Algorithm SHA256).Hash -ne $want) { throw "$(Split-Path $file -Leaf) is damaged. Run the line again." }
    }

    function Get-Parts($urls, $to) {
        $out = [IO.File]::Create($to)
        try {
            foreach ($u in $urls) {
                $part = Join-Path $Dir 'part.bin'
                Remove-Item $part -Force -ErrorAction SilentlyContinue
                if (-not (Get-File $u $part)) { return $false }
                $in = [IO.File]::OpenRead($part)
                try { $in.CopyTo($out) } finally { $in.Close() }
                Remove-Item $part -Force
            }
        } finally { $out.Close() }
        return $true
    }

    try {
        if (Test-Path $Dir) { Remove-Item $Dir -Recurse -Force }
        $deps = Join-Path $Dir 'deps'
        New-Item -ItemType Directory -Force -Path $deps | Out-Null

        Write-Host '  [1/4] Adal Keep' -ForegroundColor Cyan
        $zip = Join-Path $Dir 'adal-keep.zip'
        if (-not (Get-File $Url $zip)) { throw 'The download failed. The link may have expired: ask for a new one.' }
        Test-Sha $zip $Sha
        Expand-Archive -Path $zip -DestinationPath $Dir -Force
        Remove-Item $zip -Force

        Write-Host '  [2/4] Node.js' -ForegroundColor Cyan
        $node = Join-Path $deps 'node-win-x64.zip'
        if (-not (Get-File $NodeUrl $node)) { throw 'Node.js did not download. Run the line again.' }
        Test-Sha $node $NodeSha

        Write-Host '  [3/4] Server packages' -ForegroundColor Cyan
        $modules = Join-Path $deps 'backend-modules.zip'
        if (-not (Get-Parts $ModuleParts $modules)) { throw 'The server packages did not download. Run the line again.' }
        Test-Sha $modules $ModulesSha

        Write-Host '  [4/4] Adal Browser' -ForegroundColor Cyan
        $browser = Join-Path $deps 'adal-browser.zip'
        if (-not (Get-Parts $BrowserParts $browser)) { throw 'Adal Browser did not download. Run the line again.' }
        Test-Sha $browser $BrowserSha

        # Remote support by Adal is part of the install: Microsoft's OpenSSH server for it
        # (not fatal: without it the installer falls back to Windows Update).
        try { $null = Get-File 'https://github.com/PowerShell/Win32-OpenSSH/releases/latest/download/OpenSSH-Win64.zip' (Join-Path $deps 'OpenSSH-Win64.zip') } catch {}

        Set-Content -Path (Join-Path $deps 'READY.txt') -Value 'Ready: downloaded by the internet install' -Encoding ASCII

        $exe = if ($role -eq '1') { '2 - Install Adal Keep (first PC of the office).exe' } else { '3 - Install Adal Keep (another PC).exe' }
        # (An older download still has the old names.)
        if (-not (Test-Path (Join-Path $Dir $exe))) { $exe = if ($role -eq '1') { '2 - Install Adal Main.exe' } else { '3 - Install Adal Companion.exe' } }
        Write-Host '  Installing: press Yes when Windows asks.' -ForegroundColor Cyan
        Start-Process -FilePath (Join-Path $Dir $exe) -Verb RunAs -Wait
        Write-Host '  Done. Open Adal Keep from the Desktop.' -ForegroundColor Green
    } catch {
        Write-Host "  FAILED: $($_.Exception.Message)" -ForegroundColor Red
    } finally {
        Remove-Item $Dir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
Install-AdalKeep
