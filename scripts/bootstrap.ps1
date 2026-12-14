# Web Bridge bootstrapper. Keep this short-running: no long health-check loop.
param(
    [int]$Port = 18999,
    [string]$BaseUrl = 'https://testingcf.jsdelivr.net/gh/silencestarrystarry/web_bridge@workstation-rebuild/',
    [switch]$LoopbackOnly
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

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
$py = Find-Python

# Reuse an existing Web Bridge instance; never kill an unrelated listener.
try {
    $existing = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/v1/health" -f $Port) -TimeoutSec 2
    if ($existing.ok) {
        Write-Output ("WB_ALREADY_RUNNING=http://127.0.0.1:{0}/" -f $Port)
        exit 0
    }
} catch {}

# Download exactly one self-contained server bundle, not a directory of loose assets.
$asset = 'dist/wb_server.py'
$bases = @(
    $BaseUrl.TrimEnd('/') + '/',
    'https://fastly.jsdelivr.net/gh/silencestarrystarry/web_bridge@workstation-rebuild/'
) | Select-Object -Unique
$tmp = $server + '.download'
$downloaded = $false
foreach ($base in $bases) {
    $uri = $base + $asset
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    try {
        $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
        if ($curl) {
            & curl.exe -fsSL --connect-timeout 4 --max-time 10 --ssl-no-revoke $uri -o $tmp 2>$null
            if ($LASTEXITCODE -ne 0) { throw 'curl download failed' }
        } else {
            Invoke-WebRequest -Uri $uri -OutFile $tmp -UseBasicParsing -TimeoutSec 10
        }
        if ((Test-Path -LiteralPath $tmp) -and (Get-Item -LiteralPath $tmp).Length -gt 20000) {
            $signature = Get-Content -LiteralPath $tmp -TotalCount 1 -ErrorAction SilentlyContinue
            $bundleText = Get-Content -LiteralPath $tmp -Raw -ErrorAction SilentlyContinue
            if ($signature -match 'python3' -and $bundleText.Contains('UI_BUNDLE_B64')) { $downloaded = $true; break }
        }
    } catch {}
}
if (-not $downloaded) {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    throw 'Could not download the standalone server bundle. Check CDN/network access and retry.'
}
Move-Item -LiteralPath $tmp -Destination $server -Force

# A random token is mandatory because the default bootstrap binds for MuMu/LAN access.
$token = ''
$bindHost = '0.0.0.0'
if ($LoopbackOnly) {
    $bindHost = '127.0.0.1'
} else {
    $bytes = New-Object byte[] 24
    $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $token = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
}

# WMI starts the daemon outside the TaskManager request process tree where available.
# The fallback is Start-Process without -Wait; neither path waits for serve_forever().
$argLine = '"' + $server + '" --host ' + $bindHost + ' --port ' + $Port
if ($token) { $argLine += ' --token "' + $token + '"' }
$argLine += ' --log-file "' + $log + '"'
$commandLine = '"' + $py + '" ' + $argLine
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
    # Try a native detached process outside the TaskManager job object.
    try {
        if (-not ('WbNativeLauncher' -as [type])) {
            Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class WbNativeLauncher {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO {
        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
        public int dwX; public int dwY; public int dwXSize; public int dwYSize;
        public int dwXCountChars; public int dwYCountChars; public int dwFillAttribute;
        public int dwFlags; public short wShowWindow; public short cbReserved2;
        public IntPtr lpReserved2; public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess; public IntPtr hThread; public int dwProcessId; public int dwThreadId;
    }
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode, EntryPoint="CreateProcessW")]
    static extern bool CreateProcessW(string app, StringBuilder command, IntPtr pa, IntPtr ta,
        bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO startup, out PROCESS_INFORMATION info);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool CloseHandle(IntPtr handle);
    public static int Spawn(string command, string cwd) {
        uint[] sets = new uint[] {
            0x01000000u | 0x00000008u | 0x00000200u | 0x08000000u,
            0x00000008u | 0x00000200u | 0x08000000u
        };
        foreach (uint flags in sets) {
            STARTUPINFO si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            PROCESS_INFORMATION pi;
            if (CreateProcessW(null, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero,
                false, flags, IntPtr.Zero, cwd, ref si, out pi)) {
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
                return pi.dwProcessId;
            }
        }
        return 0;
    }
}
"@
        }
        $nativePid = [WbNativeLauncher]::Spawn($commandLine, $root)
        if ($nativePid -gt 0) {
            $processId = [int]$nativePid
            $method = 'CreateProcessW'
        }
    } catch {}
}

if (-not $processId) {
    $process = Start-Process -FilePath $py -ArgumentList $argLine -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru
    $processId = $process.Id
    $method = 'Start-Process'
}

Write-Output 'WB_START_REQUEST_ACCEPTED=1'

$healthOk = $false
for ($i = 0; $i -lt 5; $i++) {
    Start-Sleep -Milliseconds 200
    try {
        $health = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/v1/health" -f $Port) -TimeoutSec 1
        if ($health.ok) { $healthOk = $true; break }
    } catch {}
}
if ($healthOk) {
    Write-Output 'WB_HEALTH=OK'
} else {
    Write-Output 'WB_HEALTH=PENDING'
    if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 12 }
    if (Test-Path -LiteralPath $errLog) { Get-Content -LiteralPath $errLog -Tail 12 }
}
Write-Output ("WB_PID={0}" -f $processId)
Write-Output ("WB_METHOD={0}" -f $method)
Write-Output ("WB_URL_PC=http://127.0.0.1:{0}/" -f $Port)
Write-Output ("WB_URL_MUMU=http://10.0.2.2:{0}/" -f $Port)
if ($token) { Write-Output ("WB_TOKEN={0}" -f $token) }
Write-Output ("WB_LOG={0}" -f $log)
Write-Output 'The server starts independently. Open the URL above and enter WB_TOKEN in Settings when prompted.'
