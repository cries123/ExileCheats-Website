# Renders tools/og-card.html to assets/og-card.jpg (1200x630, the link-preview
# picture). Needs Microsoft Edge and an internet connection (for the font).
#   powershell -ExecutionPolicy Bypass -File tools/og-card.ps1
param(
  [int]$Quality = 88
)
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$html = Join-Path $PSScriptRoot 'og-card.html'
$png  = Join-Path ([IO.Path]::GetTempPath()) ("og-card-" + [Guid]::NewGuid().ToString('N') + ".png")
$jpg  = Join-Path $root 'assets\og-card.jpg'

$edge = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Microsoft Edge was not found.' }

$url = ([Uri]$html).AbsoluteUri
$edgeArgs = @(
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
  '--window-size=1200,630', '--virtual-time-budget=8000',
  "--screenshot=$png", $url
)
$p = Start-Process -FilePath $edge -ArgumentList $edgeArgs -Wait -PassThru -WindowStyle Hidden
if (-not (Test-Path $png)) { throw "Edge did not write a screenshot (exit code $($p.ExitCode))." }

Add-Type -AssemblyName System.Drawing
$shot = [System.Drawing.Image]::FromFile($png)
try {
  # Always hand out exactly 1200x630, whatever size Edge captured.
  $card = New-Object System.Drawing.Bitmap 1200, 630
  $g = [System.Drawing.Graphics]::FromImage($card)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([System.Drawing.Color]::FromArgb(11, 11, 13))
  $g.DrawImage($shot, 0, 0, $shot.Width, $shot.Height)
  $g.Dispose()

  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $params = New-Object System.Drawing.Imaging.EncoderParameters 1
  $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$Quality)
  $card.Save($jpg, $codec, $params)
  $card.Dispose()
  Write-Output ("Captured {0}x{1}, wrote {2} ({3:N0} bytes)" -f $shot.Width, $shot.Height, $jpg, (Get-Item $jpg).Length)
}
finally {
  $shot.Dispose()
  Remove-Item $png -Force -ErrorAction SilentlyContinue
}
