param(
  [Parameter(Mandatory = $true)]
  [string]$SourceFile,
  [string]$RunId = ""
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$ResolvedSource = Resolve-Path $SourceFile

$env:APV2_EARLY_API_MODEL = "moonshot-v1-32k"
$env:APV2_EARLY_NOVELTY_MODEL = "moonshot-v1-32k"
$env:APV2_EARLY_API_BASE_URL = "https://api.moonshot.cn/v1"
$env:APV2_EARLY_API_KEY_ENV = "KIMI_API_KEY"

$ArgsList = @(
  (Join-Path $Root "src\early_api_flow.py"),
  "--source-file",
  $ResolvedSource
)
if ($RunId.Trim()) {
  $ArgsList += @("--run-id", $RunId)
}

python @ArgsList
