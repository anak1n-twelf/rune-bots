<#
.SYNOPSIS
  Installs or updates the Bots plugin from its GitHub releases.

.DESCRIPTION
  Rune does not update plugins; it only updates the app. This script downloads the latest release asset
  (bots-<version>.zip), backs up the installed folder, and replaces it. Bot memory and agent files live under
  %USERPROFILE%\.config\opencode, outside the plugin folder, so they are never touched.

  It refuses to replace a junction (the development setup); update that checkout with git instead.
  Call data kept by an older zip install (call\.env, callsettings.json, projects.json, jobs.json) is copied first to
  plugin-data\bots, without overwriting files already there, so replacing the plugin folder never loses it.

.PARAMETER PluginsDir
  The Rune plugins folder. Default: %APPDATA%\rune-opencode\plugins

.PARAMETER Repo
  GitHub repository. Default: anak1n-twelf/rune-bots

.PARAMETER Check
  Only print the installed and latest versions.

.PARAMETER Force
  Replace even when the installed version looks current, or when the target is a junction.

.EXAMPLE
  pwsh dev/update.ps1 -Check

.EXAMPLE
  pwsh dev/update.ps1
#>
param(
  [string]$PluginsDir = "$env:APPDATA\rune-opencode\plugins",
  [string]$Repo = "anak1n-twelf/rune-bots",
  [switch]$Check,
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$target = Join-Path $PluginsDir "bots"
$headers = @{ "User-Agent" = "rune-bots-updater"; "Accept" = "application/vnd.github+json" }

function Get-InstalledVersion {
  $manifest = Join-Path $target "plugin.toml"
  if (-not (Test-Path $manifest)) { return $null }
  $m = Select-String -Path $manifest -Pattern '^\s*version\s*=\s*"([^"]+)"' | Select-Object -First 1
  if ($m) { return $m.Matches[0].Groups[1].Value }
  return "unknown"
}

Write-Host "Querying https://github.com/$Repo/releases/latest ..."
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers $headers
$asset = $release.assets | Where-Object { $_.name -match '^bots-.*\.zip$' } | Select-Object -First 1
if (-not $asset) { throw "The latest release ($($release.tag_name)) has no bots-*.zip asset." }

$installed = Get-InstalledVersion
Write-Host "Installed: $(if ($installed) { $installed } else { 'none' })"
Write-Host "Latest:    $($release.tag_name)  ($($asset.name), $([math]::Round($asset.size / 1KB)) KB)"

if ($Check) { return }

if ($installed -eq $release.tag_name.TrimStart("v") -and -not $Force) {
  Write-Host "Already up to date. Use -Force to reinstall."
  return
}

if (Test-Path $target) {
  $item = Get-Item $target -Force
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -and -not $Force) {
    throw "$target is a junction (development setup). Update that checkout with git, or pass -Force to replace the junction with a copy."
  }
}

$tmp = Join-Path $env:TEMP ("rune-bots-update-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force $tmp | Out-Null
$zip = Join-Path $tmp $asset.name
Write-Host "Downloading $($release.tag_name) ..."
Invoke-WebRequest -Uri $asset.browser_download_url -Headers @{ "User-Agent" = "rune-bots-updater" } -OutFile $zip
if ($asset.digest -and $asset.digest -match '^sha256:([0-9a-fA-F]{64})$') {
  $expected = $Matches[1].ToLowerInvariant()
  $actual = (Get-FileHash -Path $zip -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $expected) {
    throw "SHA-256 mismatch for $($asset.name): expected $expected, got $actual."
  }
  Write-Host "Verified SHA-256: $actual"
}
Expand-Archive -Path $zip -DestinationPath $tmp -Force

$staged = Join-Path $tmp "bots"
if (-not (Test-Path (Join-Path $staged "plugin.toml"))) { throw "The release does not contain bots/plugin.toml." }
if (-not (Test-Path (Join-Path $staged "init.js"))) { throw "The release does not contain bots/init.js." }

# Earlier zip installs kept call keys and settings in the plugin's call folder. Preserve them outside the folder
# before it is replaced (never overwrite a file already in the data folder). A failed copy stops the update here,
# while the old folder is still intact.
$dataDir = Join-Path (Split-Path $PluginsDir -Parent) "plugin-data\bots"
$callDir = Join-Path $target "call"
if (Test-Path -LiteralPath $callDir) {
  foreach ($name in '.env', 'callsettings.json', 'projects.json', 'jobs.json') {
    $from = Join-Path $callDir $name
    $to = Join-Path $dataDir $name
    if ((Test-Path -LiteralPath $from -PathType Leaf) -and -not (Test-Path -LiteralPath $to)) {
      New-Item -ItemType Directory -Force $dataDir | Out-Null
      $temp = "$to.$PID.migrate.tmp"
      try {
        Copy-Item -LiteralPath $from -Destination $temp
        Move-Item -LiteralPath $temp -Destination $to
      } catch {
        Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
        throw
      }
      Write-Host "Preserved $name in $dataDir"
    }
  }
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backups = Join-Path (Split-Path $PluginsDir -Parent) "plugin-backups"
if (Test-Path $target) {
  New-Item -ItemType Directory -Force $backups | Out-Null
  $backup = Join-Path $backups ("bots-" + $stamp)
  Copy-Item $target $backup -Recurse -Force
  Write-Host "Backup: $backup"
  if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    Remove-Item $target -Recurse -Force
  } else {
    # Remove the junction itself, not its contents.
    cmd /c rmdir "$target" | Out-Null
  }
}

New-Item -ItemType Directory -Force $PluginsDir | Out-Null
Move-Item $staged $target
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Installed $($release.tag_name) at $target"
Write-Host "Reload it in Rune: Settings > Extensions > Plugins > Bots > Reload, or restart Rune."
Write-Host "Bots and memory in $env:USERPROFILE\.config\opencode were not touched."
Write-Host "Call data already in $dataDir was kept; nothing in the old call folder was migrated if a destination existed."
