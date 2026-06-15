param(
  [string]$Source = "arXiv:2512.01836",
  [ValidateSet("arxiv", "pdf", "tex", "url", "freeform")]
  [string]$SourceType = "arxiv",
  [string]$RunId = ""
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$Script = Join-Path $Root "src\skeleton_flow.py"

$ArgsList = @($Script, "--source", $Source, "--source-type", $SourceType)
if ($RunId.Trim()) {
  $ArgsList += @("--run-id", $RunId)
}

python @ArgsList
