param(
  [string]$ExtensionId = ""
)

$ErrorActionPreference = "Stop"

if (-not $ExtensionId) {
  $ExtensionId = Read-Host "请输入 Chrome 扩展 ID（在扩展设置页或 chrome://extensions 查看，32位字母）"
}

$ExtensionId = $ExtensionId.Trim()
if ($ExtensionId -notmatch "^[a-p]{32}$") {
  Write-Warning "扩展 ID 格式通常为 32 位小写字母 (a-p)，当前输入为: $ExtensionId"
}

$HostName = "com.ai_router_hub.bridge"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BatPath = Join-Path $ScriptDir "native_host.bat"
$PyScriptPath = Join-Path $ScriptDir "native_host.py"
$ManifestPath = Join-Path $ScriptDir "$HostName.json"

function Find-Python {
  $candidates = @(
    "C:\Python315\python.exe",
    "C:\Python314\python.exe",
    "C:\Python313\python.exe",
    "$env:LOCALAPPDATA\Programs\Python\Python315\python.exe",
    "$env:LOCALAPPDATA\Programs\Python\Python314\python.exe",
    "$env:LOCALAPPDATA\Programs\Python\Python313\python.exe",
    "$env:ProgramFiles\Python315\python.exe"
  )
  foreach ($p in $candidates) {
    if ($p -and (Test-Path $p)) { return $p }
  }
  $cmd = Get-Command python -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source -and ($cmd.Source -notlike "*\WindowsApps\*")) { return $cmd.Source }
  $cmd = Get-Command py -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  return $null
}

$PythonExe = Find-Python
if (-not $PythonExe) {
  throw "未找到 python.exe。请先安装 Python 3，或把它加入 PATH 后再运行本脚本。"
}

$BatContent = "@echo off`r`n`"$PythonExe`" `"$PyScriptPath`" %*`r`n"
[System.IO.File]::WriteAllText($BatPath, $BatContent, [System.Text.Encoding]::ASCII)

$ManifestObj = [ordered]@{
  name = $HostName
  description = "AI Router Hub Native Messaging Host"
  path = $BatPath
  type = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
}

$ManifestJson = $ManifestObj | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($ManifestPath, $ManifestJson, (New-Object System.Text.UTF8Encoding($false)))

$RegPaths = @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName"
)
foreach ($RegPath in $RegPaths) {
  if (-not (Test-Path $RegPath)) {
    New-Item -Path $RegPath -Force | Out-Null
  }
  Set-ItemProperty -Path $RegPath -Name "(Default)" -Value $ManifestPath
}

Write-Host "安装完成！" -ForegroundColor Green
Write-Host "Python   : $PythonExe"
Write-Host "Manifest : $ManifestPath"
Write-Host "Registry : Chrome & Edge HKCU 已写入"
Write-Host "现在可以在扩展页面直接点击“📂 选择工作区”，Chrome 会自动拉起本地桥接脚本。"
