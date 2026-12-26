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

  For zip installs only. When Bots is configured as an opencode package in the global opencode.jsonc/opencode.json,
  this script refuses before any network query or download (even with -Force), because a zip copy next to the package
  would silently take over from it. If both a zip folder and the package are present, it reports that the zip copy is
  the one running and how to move to the package. -Check still reports installed and latest versions.

.PARAMETER PluginsDir
  The Rune plugins folder. Default: %APPDATA%\rune-opencode\plugins

.PARAMETER Repo
  GitHub repository. Default: anak1n-twelf/rune-bots

.PARAMETER Check
  Only print the installed and latest versions. Also reports a configured package or a zip copy beside one.

.PARAMETER Force
  Replace even when the installed version looks current, or when the target is a junction. Never overrides the
  configured-package guard.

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
$dataDir = Join-Path (Split-Path $PluginsDir -Parent) "plugin-data\bots"
$headers = @{ "User-Agent" = "rune-bots-updater"; "Accept" = "application/vnd.github+json" }

# Bots can also be installed as an opencode package (opencode plugin add). That copy lives in OpenCode's cache and is
# listed in the global opencode.json(c); creating a zip copy beside it makes the zip folder take over silently.
# Only an active config entry counts: comments are ignored, and the npm cache is never consulted because
# 'opencode plugin remove' leaves the cached package on disk.
function Remove-JsonComments {
  param([string]$Text)
  $sb = New-Object System.Text.StringBuilder
  $inString = $false
  $escape = $false
  $i = 0
  while ($i -lt $Text.Length) {
    $c = $Text[$i]
    if ($inString) {
      [void]$sb.Append($c)
      if ($escape) { $escape = $false }
      elseif ($c -eq '\') { $escape = $true }
      elseif ($c -eq '"') { $inString = $false }
      $i++
      continue
    }
    if ($c -eq '"') { $inString = $true; [void]$sb.Append($c); $i++; continue }
    if ($c -eq '/' -and $i + 1 -lt $Text.Length) {
      $next = $Text[$i + 1]
      if ($next -eq '/') {
        $i += 2
        while ($i -lt $Text.Length -and $Text[$i] -ne [char]10 -and $Text[$i] -ne [char]13) { $i++ }
        continue
      }
      if ($next -eq '*') {
        $i += 2
        while ($i + 1 -lt $Text.Length -and -not ($Text[$i] -eq '*' -and $Text[$i + 1] -eq '/')) { $i++ }
        $i += 2
        continue
      }
    }
    [void]$sb.Append($c)
    $i++
  }
  return $sb.ToString()
}

function Test-BotsPackageEntry {
  param([string]$Entry)
  $value = $Entry.Trim()
  if ($value -match '^github:(?:[^#?]*/)?rune-bots(?:[#?].*)?$') { return $true }
  if ($value -match '^git\+[^#?]*/rune-bots(?:\.git)?(?:[#?].*)?$') { return $true }
  if ($value -match '^rune-bots(?:@[^/]+)?$') { return $true }
  return $false
}

function Get-BotsPackageConfig {
  $configDir = if ($env:XDG_CONFIG_HOME) { Join-Path $env:XDG_CONFIG_HOME "opencode" } else { Join-Path $env:USERPROFILE ".config\opencode" }
  $hits = @()
  foreach ($name in @("opencode.jsonc", "opencode.json")) {
    $file = Join-Path $configDir $name
    if (-not (Test-Path -LiteralPath $file)) { continue }
    $text = Get-Content -LiteralPath $file -Raw -ErrorAction SilentlyContinue
    if (-not $text) { continue }
    $clean = Remove-JsonComments $text
    foreach ($array in [regex]::Matches($clean, '(?s)"plugins?"\s*:\s*\[(.*?)\]')) {
      foreach ($entry in [regex]::Matches($array.Groups[1].Value, '"((?:\\.|[^"\\])*)"')) {
        $raw = $entry.Groups[1].Value
        try { $value = [regex]::Unescape($raw) } catch { $value = $raw }
        if (Test-BotsPackageEntry $value) { $hits += "$file -> $value" }
      }
    }
  }
  return $hits
}

$configuredPackages = @(Get-BotsPackageConfig)
$zipPresent = Test-Path -LiteralPath $target
if ($configuredPackages.Count -gt 0) {
  $listing = $configuredPackages -join "; "
  if ($zipPresent) {
    $msg = "Both a zip copy at $target and a package install ($listing) are present. The zip copy is the one running and takes precedence over the package. To move to the package: copy any call data from $target\call to $dataDir (see README), remove $target, restart Rune, and update the package with 'opencode plugin update' (or remove it with 'opencode plugin remove github:anak1n-twelf/rune-bots#main'). This script will not update the zip copy while the package is configured."
    if (-not $Check) { throw $msg }
    Write-Host $msg
  } else {
    $msg = "Bots is installed as an opencode package ($listing) and there is no zip copy at $target. This script only installs or updates zip copies under $PluginsDir; creating a zip copy next to the package would silently take over from it. Update the package with 'opencode plugin update' (or remove it with 'opencode plugin remove github:anak1n-twelf/rune-bots#main'). Nothing was changed."
    if (-not $Check) { throw $msg }
    Write-Host $msg
  }
}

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
if (Test-Path -LiteralPath $dataDir) { Write-Host "Call data lives in $dataDir." }
