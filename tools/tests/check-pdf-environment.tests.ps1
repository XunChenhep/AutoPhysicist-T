$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
. (Join-Path $root 'tools/check_pdf_environment.ps1') -FunctionsOnly
$script:MissingEngine = $false
$script:MissingFile = $null
$script:ProbeCalls = New-Object 'System.Collections.Generic.List[string]'
function Resolve-PdfCommand {
  param([string]$Name)
  if ($script:MissingEngine -and $Name -eq 'xelatex') { return $null }
  return 'synthetic-' + $Name
}
function Invoke-PdfProbe {
  param([string]$Executable, [string[]]$Arguments)
  $script:ProbeCalls.Add($Executable + ' ' + ($Arguments -join ' '))
  if ($Arguments[0] -eq '--version') { return [pscustomobject]@{ ExitCode = 0; Output = 'Synthetic XeLaTeX'; Error = '' } }
  if ($script:MissingFile -and $Arguments[0] -eq $script:MissingFile) { return [pscustomobject]@{ ExitCode = 1; Output = ''; Error = '' } }
  # Existing source fixture stands in for found package bytes. No files or real processes are created.
  return [pscustomobject]@{ ExitCode = 0; Output = (Join-Path $root 'environment-contract.json'); Error = '' }
}
$ready = Get-AutoPhysicistPdfEnvironment $root
if (-not $ready.Ready -or -not $ready.ReadOnly -or $ready.CompilationValidated -or $ready.VisualQualityValidated -or $ready.AutomaticSystemInstallation) { throw 'Ready means presence only, never compilation, visual QA or installation.' }
$requiredFiles = @((Get-Content -LiteralPath (Join-Path $root 'environment-contract.json') -Raw | ConvertFrom-Json).pdf.requiredFiles)
if ($ready.RequiredFiles.Count -ne $requiredFiles.Count -or @($ready.RequiredFiles.Name | Sort-Object -Unique).Count -ne $requiredFiles.Count) { throw 'All current deterministic renderer requirements must be inspected exactly once.' }
foreach ($name in @('revtex4-2.cls', 'aps4-2.rtx', 'aps10pt4-2.rtx', 'textcase.sty', 'natbib.sty', 'revsymb4-2.sty', 'url.sty', 'fontspec.sty', 'fontspec-xetex.sty', 'xparse.sty', 'expl3.sty', 'fontenc.sty')) {
  if ($requiredFiles -notcontains $name -or $script:ProbeCalls -notcontains ('synthetic-kpsewhich ' + $name)) { throw "PRD/REVTeX dependency was not inspected: $name" }
}
$script:MissingEngine = $true
$missing = Get-AutoPhysicistPdfEnvironment $root
if ($missing.Ready -or ($missing.Issues -join ' ') -notmatch 'pdflatex alone is not a substitute') { throw 'An alternate engine must not silently satisfy the v4 XeLaTeX contract.' }
$script:MissingEngine = $false
foreach ($name in $requiredFiles) {
  $script:MissingFile = $name
  $missing = Get-AutoPhysicistPdfEnvironment $root
  if ($missing.Ready -or $missing.Issues -notcontains "Missing required renderer file: $name") { throw "Missing required renderer dependency must be reported: $name" }
}
$script:MissingFile = $null
if (($script:ProbeCalls -join ' ') -match 'install|report.tex|bootstrap|shell-escape') { throw 'A presence probe must not install or compile.' }
Write-Host "4 PDF environment cases passed ($($requiredFiles.Count) required files, including PRD/REVTeX)."
