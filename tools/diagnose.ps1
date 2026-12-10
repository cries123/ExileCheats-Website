Write-Host "=== Exile RR Diagnostic v1 ===" -ForegroundColor Cyan
Write-Host ""

# 1. ci.dll version (kernel blocklist)
Write-Host "[1] ci.dll version:" -ForegroundColor Yellow
$ci = Get-Item "$env:SystemRoot\System32\ci.dll" -ErrorAction SilentlyContinue
if ($ci) {
    Write-Host "  Version: $($ci.VersionInfo.FileVersion)"
    Write-Host "  Modified: $($ci.LastWriteTime)"
    Write-Host "  Size: $($ci.Length) bytes"
} else {
    Write-Host "  NOT FOUND"
}
Write-Host ""

# 2. Driver blocklist policy file
Write-Host "[2] Driver blocklist policy files:" -ForegroundColor Yellow
$paths = @(
    "$env:SystemRoot\System32\CodeIntegrity\driversipolicy.p7b",
    "$env:SystemRoot\System32\CodeIntegrity\SiPolicy.p7b",
    "$env:SystemRoot\System32\CodeIntegrity\CiPolicies\Active\*.cip"
)
foreach ($p in $paths) {
    $items = Get-Item $p -ErrorAction SilentlyContinue
    if ($items) {
        foreach ($item in $items) {
            Write-Host "  FOUND: $($item.FullName)"
            Write-Host "    Modified: $($item.LastWriteTime)"
            Write-Host "    Size: $($item.Length) bytes"
        }
    } else {
        Write-Host "  NOT FOUND: $p"
    }
}
Write-Host ""

# 3. CiTool if available
Write-Host "[3] CiTool --list-policies:" -ForegroundColor Yellow
$citool = Get-Command CiTool.exe -ErrorAction SilentlyContinue
if ($citool) {
    CiTool.exe --list-policies 2>&1 | ForEach-Object { Write-Host "  $_" }
} else {
    Write-Host "  CiTool not available on this build"
}
Write-Host ""

# 4. Registry blocklist keys
Write-Host "[4] Registry blocklist keys:" -ForegroundColor Yellow
$keys = @(
    @("HKLM:\SYSTEM\CurrentControlSet\Control\CI\Config", "VulnerableDriverBlocklistEnable"),
    @("HKLM:\SYSTEM\CurrentControlSet\Control\CI", "VulnerableDriverBlocklistEnable"),
    @("HKLM:\SYSTEM\CurrentControlSet\Control\DeviceGuard", "EnableVirtualizationBasedSecurity"),
    @("HKLM:\SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity", "Enabled"),
    @("HKLM:\SOFTWARE\Policies\Microsoft\Windows\DeviceGuard", "EnableVirtualizationBasedSecurity"),
    @("HKLM:\SOFTWARE\Policies\Microsoft\Windows\DeviceGuard", "HypervisorEnforcedCodeIntegrity")
)
foreach ($k in $keys) {
    try {
        $val = Get-ItemProperty -Path $k[0] -Name $k[1] -ErrorAction Stop
        Write-Host "  $($k[0])\$($k[1]) = $($val.$($k[1]))"
    } catch {
        Write-Host "  $($k[0])\$($k[1]) = (not set)"
    }
}
Write-Host ""

# 5. Code Integrity event logs (last 20)
Write-Host "[5] Recent Code Integrity events (last 20):" -ForegroundColor Yellow
try {
    $events = Get-WinEvent -LogName "Microsoft-Windows-CodeIntegrity/Operational" -MaxEvents 20 -ErrorAction Stop
    foreach ($e in $events) {
        Write-Host "  [$($e.TimeCreated)] ID=$($e.Id) Level=$($e.LevelDisplayName): $($e.Message.Substring(0, [Math]::Min(200, $e.Message.Length)))"
    }
} catch {
    Write-Host "  No Code Integrity events found or log not available"
}
Write-Host ""

# 6. Defender state
Write-Host "[6] Defender state:" -ForegroundColor Yellow
try {
    $def = Get-MpComputerStatus -ErrorAction Stop
    Write-Host "  RealTimeProtection: $($def.RealTimeProtectionEnabled)"
    Write-Host "  TamperProtection: $($def.IsTamperProtected)"
    Write-Host "  AntivirusEnabled: $($def.AntivirusEnabled)"
    Write-Host "  AMEngineVersion: $($def.AMEngineVersion)"
    Write-Host "  AntivirusSignatureLastUpdated: $($def.AntivirusSignatureLastUpdated)"
} catch {
    Write-Host "  Could not query Defender status"
}
Write-Host ""

# 7. Defender exclusions
Write-Host "[7] Defender exclusions:" -ForegroundColor Yellow
try {
    $exc = Get-MpPreference -ErrorAction Stop
    Write-Host "  ExclusionPath: $($exc.ExclusionPath -join ', ')"
    Write-Host "  ExclusionProcess: $($exc.ExclusionProcess -join ', ')"
} catch {
    Write-Host "  Could not query exclusions"
}
Write-Host ""

# 8. Running security processes
Write-Host "[8] Security processes running:" -ForegroundColor Yellow
$secProcs = @("MsMpEng","MpCmdRun","SecurityHealthService","smartscreen",
              "mfehcs","mcshield","mfetp","mfewc","mcuicnt",
              "avp","avpui","avgnt","avscan","bdagent","vsserv",
              "NortonSecurity","ns","ccSvcHst",
              "SentinelAgent","SentinelServiceHost",
              "CrowdStrike","CSFalconService","csfalconcontainer",
              "CylanceSvc","CylanceUI",
              "SophosHealth","SAVAdminService",
              "EasyAntiCheat","BEService","BEDaisy","vgc","vgtray")
$found = Get-Process | Where-Object { $secProcs -contains $_.ProcessName }
if ($found) {
    foreach ($p in $found) {
        Write-Host "  $($p.ProcessName) (PID: $($p.Id))"
    }
} else {
    Write-Host "  None of the known security processes detected"
}
Write-Host ""

# 9. Loaded kernel drivers with security keywords
Write-Host "[9] Loaded security-related kernel drivers:" -ForegroundColor Yellow
try {
    $drivers = Get-CimInstance Win32_SystemDriver | Where-Object {
        $_.State -eq "Running" -and (
            $_.DisplayName -match "defender|malware|antivirus|ci|integrity|guard|crowdstrike|sentinel|norton|mcafee|sophos|eset|kaspersky|bitdefender|avast|avg|cylance|carbon|falcon" -or
            $_.Name -match "^(Wdfilter|WdNisDrv|WdBoot|MpKsl|CI|SiRep|skci|hvci|Wof)"
        )
    }
    foreach ($d in $drivers) {
        Write-Host "  $($d.Name) | $($d.DisplayName) | State=$($d.State)"
    }
    if (-not $drivers) { Write-Host "  None found" }
} catch {
    Write-Host "  Could not enumerate drivers"
}
Write-Host ""

# 10. Windows build detail
Write-Host "[10] Windows build detail:" -ForegroundColor Yellow
$os = Get-CimInstance Win32_OperatingSystem
Write-Host "  Caption: $($os.Caption)"
Write-Host "  Version: $($os.Version)"
Write-Host "  BuildNumber: $($os.BuildNumber)"
Write-Host "  UBR: $((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').UBR)"
Write-Host ""

# 11. Admin check
Write-Host "[11] Running as admin:" -ForegroundColor Yellow
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Write-Host "  $isAdmin"
Write-Host ""

Write-Host "=== Done. Copy all output above and send it back ===" -ForegroundColor Cyan
