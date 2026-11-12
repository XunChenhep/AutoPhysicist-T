[CmdletBinding()]
param([switch]$RequirePdf, [switch]$Json, [switch]$FunctionsOnly)

$ErrorActionPreference = 'Stop'

function Resolve-PdfCommand {
  param([string]$Name)
  $command = Get-Command $Name -ErrorAction SilentlyContinue
  if ($null -eq $command) { return $null }
  return $command.Source
}

function Invoke-PdfProbe {
  param([string]$Executable, [string[]]$Arguments)
  # Arguments are fixed options or validated package filenames, never authored TeX or shell commands.
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = $Executable
  $start.Arguments = $Arguments -join ' '
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $start
  try {
    if (-not $process.Start()) { throw 'The environment probe could not start.' }
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit(10000)) {
      $process.Kill()
      throw 'The owned read-only environment probe exceeded ten seconds and was stopped.'
    }
    return [pscustomobject]@{ ExitCode = $process.ExitCode; Output = $stdout.Result.Trim(); Error = $stderr.Result.Trim() }
  } finally { $process.Dispose() }
}

function Get-AutoPhysicistPdfEnvironment {
  param([string]$ProjectRoot)
  $contract = Get-Content -LiteralPath (Join-Path $ProjectRoot 'environment-contract.json') -Raw | ConvertFrom-Json
  if ($contract.schemaVersion -ne 'autophysicist-environment-contract-v1' -or $contract.pdf.engine -ne 'xelatex' -or $contract.pdf.packageLocator -ne 'kpsewhich' -or $contract.pdf.automaticSystemInstallation -ne $false) {
    throw 'Unsupported PDF environment contract; no tool or installer was run.'
  }
  $issues = New-Object 'System.Collections.Generic.List[string]'
  $files = New-Object 'System.Collections.Generic.List[object]'
  $engine = Resolve-PdfCommand 'xelatex'
  $locator = Resolve-PdfCommand 'kpsewhich'
  $version = $null
  if (-not $engine) { $issues.Add('xelatex is required by the v4 renderer; pdflatex alone is not a substitute.') }
  else {
    try {
      $probe = Invoke-PdfProbe $engine @('--version')
      if ($probe.ExitCode -ne 0) { throw 'xelatex --version failed.' }
      $version = ($probe.Output -split '\r?\n')[0]
    } catch { $issues.Add($_.Exception.Message) }
  }
  if (-not $locator) { $issues.Add('kpsewhich is required to inspect the actual TeX package files without compiling or installing.') }
  foreach ($name in $contract.pdf.requiredFiles) {
    if ($name -notmatch '^[A-Za-z0-9_-]+\.(cls|sty|tfm|rtx)$') { throw 'Unsafe PDF package name; no package lookup was performed for it.' }
    $available = $false
    if ($locator) {
      try {
        $found = Invoke-PdfProbe $locator @($name)
        $available = $found.ExitCode -eq 0 -and $found.Output -and (Test-Path -LiteralPath $found.Output -PathType Leaf)
      } catch { $issues.Add($_.Exception.Message) }
    }
    $files.Add([pscustomobject]@{ Name = $name; Available = [bool]$available })
    if (-not $available) { $issues.Add("Missing required renderer file: $name") }
  }
  $optional = @($contract.pdf.optionalTools | ForEach-Object {
    if ($_ -notmatch '^[A-Za-z0-9_-]+$') { throw 'Unsafe optional tool name.' }
    [pscustomobject]@{ Name = $_; Available = [bool](Resolve-PdfCommand $_) }
  })
  return [pscustomobject]@{
    SchemaVersion = 'autophysicist-pdf-environment-check-v1'; ContractId = $contract.id
    Ready = $issues.Count -eq 0; ReadOnly = $true; Engine = 'xelatex'; EngineVersion = $version
    RequiredFiles = @($files.ToArray()); OptionalTools = $optional; Issues = @($issues.ToArray())
    CompilationValidated = $false; VisualQualityValidated = $false; AutomaticSystemInstallation = $false
    Notice = $contract.pdf.validation; Scope = $contract.pdf.scope
  }
}

if (-not $FunctionsOnly) {
  try { $result = Get-AutoPhysicistPdfEnvironment (Split-Path -Parent $PSScriptRoot) }
  catch { $result = [pscustomobject]@{ Ready = $false; ReadOnly = $true; Issues = @($_.Exception.Message) } }
  if ($Json) { $result | ConvertTo-Json -Depth 8 }
  elseif ($result.Ready) { Write-Host 'PDF tools and baseline package files are available. This is not compilation or visual QA.' }
  else { Write-Host ('PDF environment is not ready: ' + ($result.Issues -join '; ')) }
  if ($RequirePdf -and -not $result.Ready) { exit 1 }
  exit 0
}
