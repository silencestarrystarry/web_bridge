# Web Bridge public-key bootstrap. The TaskManager call returns quickly; the Python
# agent is launched as a separate process and owns normal runtime operations.
param(
    [int]$Port = 18999,
    [string]$BaseUrl = 'https://testingcf.jsdelivr.net/gh/silencestarrystarry/web_bridge@workstation-rebuild/',
    [string]$AuthorizedKeys = '',
    [switch]$LoopbackOnly
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$authorizedKeyLines = @($AuthorizedKeys -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($authorizedKeyLines.Count -lt 1) {
    throw 'No SSH public keys supplied. Generate the deployment command from Web Bridge.'
}
foreach ($keyLine in $authorizedKeyLines) {
    if ($keyLine -notmatch '^ecdsa-sha2-nistp256 [A-Za-z0-9+/=]+(?: [A-Za-z0-9._: -]{1,80})?
        throw 'Invalid key. Expected an SSH ecdsa-sha2-nistp256 public key.'
    }
}

function Find-Python {
    $candidates = @()
    $cmd = Get-Command python.exe -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) { $candidates += $cmd.Source }
    $candidates += @(
        (Join-Path $HOME 'scoop\apps\python\current\python.exe'),
        'D:\python37\python.exe',
        'C:\Python313\python.exe',
        'C:\Python312\python.exe',
        'C:\Python311\python.exe',
        'C:\Python310\python.exe'
    )
    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
        try {
            $version = & $candidate -c "import sys; print(sys.version_info[0])" 2>$null
            if ($LASTEXITCODE -eq 0 -and $version -and $version.Trim() -eq '3') { return $candidate }
        } catch {}
    }
    throw 'Python 3 was not found. Install Python 3 or set it on PATH.'
}

$root = Join-Path $env:LOCALAPPDATA 'WebBridge'
New-Item -ItemType Directory -Force -Path $root | Out-Null
$server = Join-Path $root 'wb_server.py'
$log = Join-Path $root 'server.log'
$outLog = Join-Path $root 'server-stdout.log'
$errLog = Join-Path $root 'server-stderr.log'
$authFile = Join-Path $root 'authorized_keys'
$py = Find-Python

# Health is public. Never reuse a legacy token server as if it supported SSH keys.
try {
    $existing = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/v1/health" -f $Port) -TimeoutSec 2
    if ($existing.ok) {
        if ($existing.authMode -eq 'ssh-p256-ecdsa-sha256') {
            Write-Output ("WB_ALREADY_RUNNING=http://127.0.0.1:{0}/" -f $Port)
            Write-Output 'Use 部署与授权 > 添加公钥 to authorize another device without restarting.'
            exit 0
        }
        throw ("An older Web Bridge or another service is using port {0}. Stop it manually (PID {1}), then rerun." -f $Port, $existing.pid)
    }
} catch {
    if ($_.Exception.Message -like 'An older Web Bridge*') { throw }
}

$asset = 'dist/wb_server-pubkey.py'
$assetRef = 'workstation-rebuild'
$branch = 'workstation-rebuild'
$urls = @(
    ($BaseUrl.TrimEnd('/') + '/' + $asset + '?v=pubkey-v3'),
    ('https://testingcf.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $branch + '/' + $asset + '?v=pubkey-v3'),
    ('https://fastly.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $branch + '/' + $asset),
    ('https://testingcf.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $assetRef + '/' + $asset + '?v=pubkey-v3'),
    ('https://fastly.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $assetRef + '/' + $asset + '?v=pubkey-v3'),
    ('https://cdn.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $assetRef + '/' + $asset + '?v=pubkey-v3'),
    ('https://gcore.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $assetRef + '/' + $asset + '?v=pubkey-v3'),
    ('https://raw.githubusercontent.com/silencestarrystarry/web_bridge/' + $assetRef + '/' + $asset + '?v=pubkey-v3')
) | Select-Object -Unique

$tmp = $server + '.download'
$downloaded = $false
$downloadErrors = New-Object System.Collections.Generic.List[string]
$curl = Get-Command curl.exe -ErrorAction SilentlyContinue
foreach ($uri in $urls) {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    $ok = $false
    if ($curl) {
        try {
            & $curl.Source --location --fail --silent --show-error --connect-timeout 5 --max-time 18 $uri --output $tmp 2>$null
            if ($LASTEXITCODE -eq 0) { $ok = $true }
        } catch {}
    }
    if (-not $ok) {
        try {
            Invoke-WebRequest -Uri $uri -OutFile $tmp -UseBasicParsing -TimeoutSec 18
            $ok = $true
        } catch {
            $downloadErrors.Add($_.Exception.Message)
        }
    }
    if ($ok -and (Test-Path -LiteralPath $tmp)) {
        $length = (Get-Item -LiteralPath $tmp).Length
        if ($length -gt 30000) {
            $text = [System.IO.File]::ReadAllText($tmp, [System.Text.Encoding]::UTF8)
            if ($text.Contains('UI_BUNDLE_B64 = "') -and $text.Contains('ssh-p256-ecdsa-sha256')) {
                $downloaded = $true
                Write-Output ("WB_DOWNLOAD_SOURCE={0}" -f $uri)
                Write-Output ("WB_DOWNLOAD_BYTES={0}" -f $length)
                break
            }
        }
    }
}
if (-not $downloaded) {
    foreach ($entry in $downloadErrors) { Write-Output ("WB_DOWNLOAD_ERROR={0}" -f $entry) }
    throw 'Could not download a valid public-key Web Bridge bundle.'
}
Move-Item -LiteralPath $tmp -Destination $server -Force

$bindHost = '0.0.0.0'
if ($LoopbackOnly) { $bindHost = '127.0.0.1' }

# All values here are public keys. The browser private key is never copied to this host.
$argLine = '"' + $server + '" --host ' + $bindHost + ' --port ' + $Port
$argLine += ' --authorized-keys-file "' + $authFile + '" --replace-authorized-keys'
foreach ($keyLine in $authorizedKeyLines) {
    $argLine += ' --authorized-key "' + $keyLine + '"'
}
$argLine += ' --log-file "' + $log + '"'
$commandLine = '"' + $py + '" ' + $argLine

# WMI creates the daemon outside the TaskManager request process tree where available.
$processId = 0
$method = ''
try {
    $processClass = [wmiclass]'Win32_Process'
    $startupClass = [wmiclass]'Win32_ProcessStartup'
    $startup = $startupClass.CreateInstance()
    $startup.ShowWindow = 0
    $result = $processClass.Create($commandLine, $root, $startup)
    if ($result -and $result.ReturnValue -eq 0 -and $result.ProcessId) {
        $processId = [int]$result.ProcessId
        $method = 'WMI'
    }
} catch {}

if (-not $processId) {
    $process = Start-Process -FilePath $py -ArgumentList $argLine -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru
    $processId = $process.Id
    $method = 'Start-Process'
}

$healthOk = $false
for ($i = 0; $i -lt 5; $i++) {
    Start-Sleep -Milliseconds 200
    try {
        $health = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/v1/health" -f $Port) -TimeoutSec 1
        if ($health.ok -and $health.authMode -eq 'ssh-p256-ecdsa-sha256') { $healthOk = $true; break }
    } catch {}
}
Write-Output ("WB_PID={0}" -f $processId)
Write-Output ("WB_METHOD={0}" -f $method)
Write-Output ("WB_HEALTH={0}" -f $(if ($healthOk) { 'OK' } else { 'PENDING' }))
Write-Output ("WB_URL_PC=http://127.0.0.1:{0}/" -f $Port)
if (-not $LoopbackOnly) { Write-Output ("WB_URL_MUMU=http://10.0.2.2:{0}/" -f $Port) }
Write-Output 'WB_AUTH_MODE=ssh-p256-ecdsa-sha256'
Write-Output ("WB_AUTHORIZED_KEYS={0}" -f $authorizedKeyLines.Count)
Write-Output ("WB_KEYS_FILE={0}" -f $authFile)
Write-Output ("WB_LOG={0}" -f $log)
) {
        throw 'Invalid key. Expected an SSH ecdsa-sha2-nistp256 public key.'
    }
}

function Find-Python {
    $candidates = @()
    $cmd = Get-Command python.exe -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) { $candidates += $cmd.Source }
    $candidates += @(
        (Join-Path $HOME 'scoop\apps\python\current\python.exe'),
        'D:\python37\python.exe',
        'C:\Python313\python.exe',
        'C:\Python312\python.exe',
        'C:\Python311\python.exe',
        'C:\Python310\python.exe'
    )
    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
        try {
            $version = & $candidate -c "import sys; print(sys.version_info[0])" 2>$null
            if ($LASTEXITCODE -eq 0 -and $version -and $version.Trim() -eq '3') { return $candidate }
        } catch {}
    }
    throw 'Python 3 was not found. Install Python 3 or set it on PATH.'
}

$root = Join-Path $env:LOCALAPPDATA 'WebBridge'
New-Item -ItemType Directory -Force -Path $root | Out-Null
$server = Join-Path $root 'wb_server.py'
$log = Join-Path $root 'server.log'
$outLog = Join-Path $root 'server-stdout.log'
$errLog = Join-Path $root 'server-stderr.log'
$authFile = Join-Path $root 'authorized_keys'
$py = Find-Python

# Health is public. Never reuse a legacy token server as if it supported SSH keys.
try {
    $existing = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/v1/health" -f $Port) -TimeoutSec 2
    if ($existing.ok) {
        if ($existing.authMode -eq 'ssh-p256-ecdsa-sha256') {
            Write-Output ("WB_ALREADY_RUNNING=http://127.0.0.1:{0}/" -f $Port)
            Write-Output 'Use 部署与授权 > 添加公钥 to authorize another device without restarting.'
            exit 0
        }
        throw ("An older Web Bridge or another service is using port {0}. Stop it manually (PID {1}), then rerun." -f $Port, $existing.pid)
    }
} catch {
    if ($_.Exception.Message -like 'An older Web Bridge*') { throw }
}

$asset = 'dist/wb_server-pubkey.py'
$assetRef = 'workstation-rebuild'
$branch = 'workstation-rebuild'
$urls = @(
    ($BaseUrl.TrimEnd('/') + '/' + $asset + '?v=pubkey-v3'),
    ('https://testingcf.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $branch + '/' + $asset + '?v=pubkey-v3'),
    ('https://fastly.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $branch + '/' + $asset),
    ('https://testingcf.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $assetRef + '/' + $asset + '?v=pubkey-v3'),
    ('https://fastly.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $assetRef + '/' + $asset + '?v=pubkey-v3'),
    ('https://cdn.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $assetRef + '/' + $asset + '?v=pubkey-v3'),
    ('https://gcore.jsdelivr.net/gh/silencestarrystarry/web_bridge@' + $assetRef + '/' + $asset + '?v=pubkey-v3'),
    ('https://raw.githubusercontent.com/silencestarrystarry/web_bridge/' + $assetRef + '/' + $asset + '?v=pubkey-v3')
) | Select-Object -Unique

$tmp = $server + '.download'
$downloaded = $false
$downloadErrors = New-Object System.Collections.Generic.List[string]
$curl = Get-Command curl.exe -ErrorAction SilentlyContinue
foreach ($uri in $urls) {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    $ok = $false
    if ($curl) {
        try {
            & $curl.Source --location --fail --silent --show-error --connect-timeout 5 --max-time 18 $uri --output $tmp 2>$null
            if ($LASTEXITCODE -eq 0) { $ok = $true }
        } catch {}
    }
    if (-not $ok) {
        try {
            Invoke-WebRequest -Uri $uri -OutFile $tmp -UseBasicParsing -TimeoutSec 18
            $ok = $true
        } catch {
            $downloadErrors.Add($_.Exception.Message)
        }
    }
    if ($ok -and (Test-Path -LiteralPath $tmp)) {
        $length = (Get-Item -LiteralPath $tmp).Length
        if ($length -gt 30000) {
            $text = [System.IO.File]::ReadAllText($tmp, [System.Text.Encoding]::UTF8)
            if ($text.Contains('UI_BUNDLE_B64 = "') -and $text.Contains('ssh-p256-ecdsa-sha256')) {
                $downloaded = $true
                Write-Output ("WB_DOWNLOAD_SOURCE={0}" -f $uri)
                Write-Output ("WB_DOWNLOAD_BYTES={0}" -f $length)
                break
            }
        }
    }
}
if (-not $downloaded) {
    foreach ($entry in $downloadErrors) { Write-Output ("WB_DOWNLOAD_ERROR={0}" -f $entry) }
    throw 'Could not download a valid public-key Web Bridge bundle.'
}
Move-Item -LiteralPath $tmp -Destination $server -Force

$bindHost = '0.0.0.0'
if ($LoopbackOnly) { $bindHost = '127.0.0.1' }

# All values here are public keys. The browser private key is never copied to this host.
$argLine = '"' + $server + '" --host ' + $bindHost + ' --port ' + $Port
$argLine += ' --authorized-keys-file "' + $authFile + '" --replace-authorized-keys'
foreach ($keyLine in $authorizedKeyLines) {
    $argLine += ' --authorized-key "' + $keyLine + '"'
}
$argLine += ' --log-file "' + $log + '"'
$commandLine = '"' + $py + '" ' + $argLine

# WMI creates the daemon outside the TaskManager request process tree where available.
$processId = 0
$method = ''
try {
    $processClass = [wmiclass]'Win32_Process'
    $startupClass = [wmiclass]'Win32_ProcessStartup'
    $startup = $startupClass.CreateInstance()
    $startup.ShowWindow = 0
    $result = $processClass.Create($commandLine, $root, $startup)
    if ($result -and $result.ReturnValue -eq 0 -and $result.ProcessId) {
        $processId = [int]$result.ProcessId
        $method = 'WMI'
    }
} catch {}

if (-not $processId) {
    $process = Start-Process -FilePath $py -ArgumentList $argLine -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru
    $processId = $process.Id
    $method = 'Start-Process'
}

$healthOk = $false
for ($i = 0; $i -lt 5; $i++) {
    Start-Sleep -Milliseconds 200
    try {
        $health = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/v1/health" -f $Port) -TimeoutSec 1
        if ($health.ok -and $health.authMode -eq 'ssh-p256-ecdsa-sha256') { $healthOk = $true; break }
    } catch {}
}
Write-Output ("WB_PID={0}" -f $processId)
Write-Output ("WB_METHOD={0}" -f $method)
Write-Output ("WB_HEALTH={0}" -f $(if ($healthOk) { 'OK' } else { 'PENDING' }))
Write-Output ("WB_URL_PC=http://127.0.0.1:{0}/" -f $Port)
if (-not $LoopbackOnly) { Write-Output ("WB_URL_MUMU=http://10.0.2.2:{0}/" -f $Port) }
Write-Output 'WB_AUTH_MODE=ssh-p256-ecdsa-sha256'
Write-Output ("WB_AUTHORIZED_KEYS={0}" -f $authorizedKeyLines.Count)
Write-Output ("WB_KEYS_FILE={0}" -f $authFile)
Write-Output ("WB_LOG={0}" -f $log)
