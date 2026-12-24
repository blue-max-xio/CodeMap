<#
.SYNOPSIS
  Installs codemap from a GitHub release on Windows.

.DESCRIPTION
  Downloads the release archive, checks it against the release's SHA256SUMS and
  unpacks it into <Prefix>\lib\codemap, then writes <Prefix>\bin\codemap.cmd.
  Nothing is installed if the checksum does not match. Needs Node.js 20 or newer
  on the PATH, and network access to github.com.

.PARAMETER Version
  Release to install, v0.2.0 or 0.2.0. Defaults to the latest release.

.PARAMETER Prefix
  Install root. Defaults to %LOCALAPPDATA%\codemap.

.PARAMETER AddToPath
  Append <Prefix>\bin to the user PATH.

.EXAMPLE
  .\install.ps1
.EXAMPLE
  .\install.ps1 -Version v0.2.0 -Prefix C:\tools\codemap -AddToPath
#>
[CmdletBinding()]
param(
  [string]$Version = '',
  [string]$Prefix = '',
  [switch]$AddToPath
)

$ErrorActionPreference = 'Stop'
$repo = 'blue-max-xio/CodeMap'
$base = $env:CODEMAP_RELEASE_BASE

if (-not $base) { $base = "https://github.com/$repo/releases/download" }
if (-not $Prefix) {
  if ($env:LOCALAPPDATA) { $Prefix = Join-Path $env:LOCALAPPDATA 'codemap' }
  else { $Prefix = Join-Path $HOME '.local' }
}

function Fail([string]$Message) {
  [Console]::Error.WriteLine("install.ps1: $Message")
  exit 1
}

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {
  # Newer runtimes ignore this; it only matters on Windows PowerShell 5.1.
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail 'Node.js 20 or newer is required: https://nodejs.org' }
$nodeMajor = [int](& node -p 'process.versions.node.split(".")[0]')
if ($nodeMajor -lt 20) { Fail "Node.js 20 or newer is required, found $(& node -v)" }

if (-not $Version) {
  $headers = @{ 'User-Agent' = 'codemap-install' }
  try {
    $latest = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers $headers
    $Version = $latest.tag_name
  } catch {
    $Version = ''
  }
  if (-not $Version) {
    Fail "no published release found: $repo has none yet, or the GitHub API is unreachable. Pass -Version vX.Y.Z once a release exists."
  }
}
if ($Version -notlike 'v*') { $Version = "v$Version" }
$number = $Version.Substring(1)

$asset = "codemap-$number-windows.zip"
$url = "$base/$Version"
$work = Join-Path ([IO.Path]::GetTempPath()) ("codemap-install-" + [Guid]::NewGuid().ToString('N'))

try {
  New-Item -ItemType Directory -Path $work -Force | Out-Null

  Write-Host "downloading $asset"
  try {
    Invoke-WebRequest -Uri "$url/$asset" -OutFile (Join-Path $work $asset) -UseBasicParsing
    Invoke-WebRequest -Uri "$url/SHA256SUMS" -OutFile (Join-Path $work 'SHA256SUMS') -UseBasicParsing
  } catch {
    Fail "could not download from $url : $($_.Exception.Message)"
  }

  $expected = $null
  foreach ($line in Get-Content (Join-Path $work 'SHA256SUMS')) {
    if ($line -match '^([0-9a-fA-F]{64})\s+\*?(.+)$' -and $Matches[2].Trim() -eq $asset) {
      $expected = $Matches[1].ToLowerInvariant()
    }
  }
  if (-not $expected) { Fail "SHA256SUMS has no line for $asset; refusing to install" }

  $actual = (Get-FileHash -Algorithm SHA256 -Path (Join-Path $work $asset)).Hash.ToLowerInvariant()
  if ($expected -ne $actual) {
    Fail "$asset does not match SHA256SUMS`n  expected $expected`n  got      $actual"
  }

  $unpack = Join-Path $work 'unpack'
  Expand-Archive -Path (Join-Path $work $asset) -DestinationPath $unpack -Force
  $payload = Join-Path $unpack "codemap-$number"
  $entry = Join-Path (Join-Path $payload 'bin') 'codemap.js'
  if (-not (Test-Path $entry)) { Fail "the archive does not contain codemap-$number/bin/codemap.js" }

  $lib = Join-Path $Prefix 'lib'
  $binDir = Join-Path $Prefix 'bin'
  New-Item -ItemType Directory -Path $lib, $binDir -Force | Out-Null
  $target = Join-Path $lib 'codemap'
  if (Test-Path $target) { Remove-Item -Path $target -Recurse -Force }
  Move-Item -Path $payload -Destination $target

  $targetEntry = Join-Path (Join-Path $target 'bin') 'codemap.js'
  # cmd.exe wants CRLF; the payload path stays relative so the prefix can move.
  $shim = @(
    '@echo off'
    'setlocal'
    'where node >nul 2>nul'
    'if errorlevel 1 ('
    '  echo codemap needs Node.js 20 or newer on your PATH: https://nodejs.org 1>&2'
    '  exit /b 1'
    ')'
    'node "%~dp0..\lib\codemap\bin\codemap.js" %*'
    ''
  ) -join "`r`n"
  Set-Content -Path (Join-Path $binDir 'codemap.cmd') -Value $shim -Encoding ASCII -NoNewline

  $installed = & node $targetEntry --version
  if ($installed -ne $number) { Fail "installed $number but codemap reports $installed" }

  Write-Host "installed codemap $installed in $target"
  if ($AddToPath) {
    try {
      $userPath = [Environment]::GetEnvironmentVariable('PATH', 'User')
      $parts = @()
      if ($userPath) { $parts = $userPath -split ';' | Where-Object { $_ } }
      if ($parts -notcontains $binDir) {
        [Environment]::SetEnvironmentVariable('PATH', ((@($parts) + $binDir) -join ';'), 'User')
        Write-Host "added $binDir to the user PATH; open a new terminal to use it"
      } else {
        Write-Host "$binDir is already on the user PATH"
      }
    } catch {
      Write-Warning "could not update the user PATH: $($_.Exception.Message)"
      Write-Host "add $binDir to PATH yourself"
    }
  } else {
    Write-Host ""
    Write-Host "$binDir is not on your PATH. Add it with:"
    Write-Host "  setx PATH `"%PATH%;$binDir`""
    Write-Host "or run this installer again with -AddToPath"
  }
  Write-Host 'try: codemap scan ..\my-platform'
} finally {
  if (Test-Path $work) { Remove-Item -Path $work -Recurse -Force -ErrorAction SilentlyContinue }
}
